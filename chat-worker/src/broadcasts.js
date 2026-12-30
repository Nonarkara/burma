import { UNREACHABLE_ORIGINS } from '../../functions/data/stations.js';
import { checkListings } from '../../functions/data/station-listings.js';
import { radioAllowed, television } from '../../functions/data/broadcast-policy.js';

export const BROADCAST_KEY = 'aggregates/broadcasts/v1.json';
const site = 'https://burma.nonarkara.org';
const cors = res => ['*', site].includes(res.headers.get('access-control-allow-origin'));
const request = (url, method, signal) => fetch(url, {
  method, signal, redirect: 'manual', headers: { Origin: site }, cache: 'no-store',
});

async function radio(name, url) {
  if (!radioAllowed(name, url)) return false;
  const res = await request(url, 'HEAD', AbortSignal.timeout(6000));
  const identity = res.headers.get('icy-name')?.toLowerCase().replace(/\s/g,'');
  const expected = name.toLowerCase().replace(/\s/g,'');
  return res.status === 200 && res.headers.get('content-length') !== '0' &&
    /^audio\/(mpeg|mp3|aac|aacp|ogg)(;|$)/i.test(res.headers.get('content-type')) &&
    (!identity || identity === expected || (name.startsWith('MNR ') && ['mnr','myanmarnationalradio'].includes(identity)));
}

// Read text playlists only. Follow one same-origin rendition and confirm
// a segment via HEAD. A portal, VOD playlist or blocked CORS cannot qualify.
async function hls(url) {
  const signal = AbortSignal.timeout(9000);
  const child = (value, base) => {
    const u = new URL(value, base);
    if (u.origin !== 'https://mrtvott.com' || u.username || u.password || !u.pathname.startsWith('/cache/')) throw Error();
    return u.href;
  };
  for (let level = 0; level < 2; level++) {
    const res = await request(url, 'GET', signal);
    if (res.status !== 200 || !cors(res) || Number(res.headers.get('content-length')) > 131072 ||
        !/mpegurl|text\/plain/i.test(res.headers.get('content-type'))) return false;
    let text = '';
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      text += decoder.decode(chunk, {stream:true});
      if (text.length > 131072) return false;
    }
    if (!text.startsWith('#EXTM3U') || /#EXT-X-ENDLIST|#EXT-X-KEY/.test(text)) return false;
    const variant = text.match(/^#EXT-X-STREAM-INF:.*\r?\n([^#\s]+)/m);
    if (variant) {
      url = child(variant[1], url);
      if (!new URL(url).pathname.endsWith('.m3u8')) return false;
      continue;
    }
    const segments = [...text.matchAll(/^#EXTINF:.*\r?\n([^#\s]+)/gm)];
    if (segments.length < 2 || !text.includes('#EXT-X-TARGETDURATION:')) return false;
    const head = await request(child(segments.at(-2)[1], url), 'HEAD', signal);
    return head.status === 200 && cors(head) && head.headers.get('content-length') !== '0' &&
      /^(video\/(mp2t|mp4)|application\/octet-stream)(;|$)/i.test(head.headers.get('content-type'));
  }
  return false;
}

export async function refreshBroadcasts(bucket, scheduledTime) {
  const prior = await bucket.get(BROADCAST_KEY);
  if (prior && scheduledTime - Date.parse((await prior.json()).triggeredAt) < 30 * 60000) return;
  const candidates = new Map();
  const directory = await checkListings(UNREACHABLE_ORIGINS, candidates);
  await Promise.all(directory.map(async row => {
    const tv = row.name === 'MRTV streams';
    const urls = tv ? television.map(t => t.url) :
      [...new Set(candidates.get(row.name))].filter(url => radioAllowed(row.name,url)).slice(0,2);
    const results = await Promise.all(urls.map(async url => {
      try { return tv ? await hls(url) : await radio(row.name,url); }
      catch { return false; }
    }));
    row.probed = urls.length;
    const verified = urls.find((_,i) => results[i]);
    if (verified) row.verifiedUrl = verified;
  }));
  await bucket.put(BROADCAST_KEY, JSON.stringify({
    triggeredAt: new Date(scheduledTime).toISOString(), completedAt: new Date().toISOString(), directory,
  }));
}
