import test from 'node:test';
import assert from 'node:assert/strict';
import main from '../chat-worker/src/main.js';
import { KEY } from '../chat-worker/src/gdelt.js';
import { BROADCAST_KEY } from '../chat-worker/src/broadcasts.js';
import { enabledStations, radioAllowed, television } from '../functions/data/broadcast-policy.js';
import { onRequestGet } from '../functions/api/stations.js';

const url = 'https://radio.mizzima.com/listen';
const name = 'Mizzima FM';
test('only named station hosts and exact TV playlists can become players, and expire after one hour', () => {
  for (const value of ['http://mizzima.com/','https://mizzima.com.fake.org/',url+'?token=a',
    'https://user@mizzima.com/', 'https://127.0.0.1/', 'https://mizzima.com:8443/']) {
    assert.equal(radioAllowed(name,value),false);
  }
  const now = Date.now();
  const result = { completedAt:new Date(now).toISOString(),directory:[
    {name,verifiedUrl:url},{name:'MRTV streams',verifiedUrl:'https://mrtvott.com/other'},
  ] };
  assert.equal(enabledStations(result,now).length,1);
  assert.deepEqual(enabledStations(result,now+3600000),[]);
});

test('cron alone checks six leads, promotes confirmed players and retracts them on failure', async t => {
  const now = Date.now();
  const saved = new Map([[KEY,{schedule:{slot:new Date(now+86400000).toISOString()}}]]);
  const env = {UPLOADS:{
    get: async key => saved.has(key) ? {json:async()=>saved.get(key)} : null,
    put: async (key,data) => saved.set(key,JSON.parse(data)),
  }};
  const run = async scheduledTime => {
    const jobs=[];
    await main.scheduled({cron:'*/5 * * * *',scheduledTime},env,{waitUntil:p=>jobs.push(p)});
    await Promise.all(jobs);
  };
  const calls=[];
  let working = true;
  const cors = {'access-control-allow-origin':'*'};
  t.mock.method(globalThis,'fetch',async (target,opts)=>{
    calls.push(target);
    if (target.includes('radio-browser')) return Response.json([url,'https://example.org/'].map(u=>({
      countrycode:'MM',name,url:u,lastcheckok:1,
    })));
    if (target.includes('iptv-org')) return new Response('#EXTM3U\n#EXTINF:-1,MRTV\nhttps://example.org/');
    if (target === url) {
      assert.equal(opts.method,'HEAD');
      assert.equal(opts.redirect,'manual');
      return new Response(null,{headers:{'content-type':working?'audio/mpeg':'text/html','icy-name':name}});
    }
    if (target === television[0].url) return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500\nvideo.m3u8',
      {headers:{...cors,'content-type':'application/vnd.apple.mpegurl'}});
    if (target.endsWith('/video.m3u8')) return new Response('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\na.ts\n#EXTINF:6,\nb.ts',
      {headers:{...cors,'content-type':'application/vnd.apple.mpegurl'}});
    if (target.endsWith('/a.ts')) {
      assert.equal(opts.method,'HEAD');
      return new Response(null,{headers:{...cors,'content-type':'video/mp2t'},status:working?200:404});
    }
    if (target.endsWith('/api/broadcast-checks')) return main.fetch(new Request(target),env,{});
    return new Response('unavailable',{status:503});
  });
  await run(now);
  const count = calls.length;
  assert.equal(saved.get(BROADCAST_KEY).directory.length,6);
  assert.ok(!calls.includes('https://example.org/'));
  await run(now+300000);
  assert.equal(calls.length,count);
  const first=await (await onRequestGet()).json();
  assert.equal(first.unreachable.length,4);
  assert.ok(first.radio.some(r=>r.url===url && r.playable && r.nameMy));
  assert.ok(first.tv.some(r=>r.url===television[0].url && r.playable));
  working=false;
  await run(now+1800000);
  const second=await (await onRequestGet()).json();
  assert.equal(second.unreachable.length,6);
  assert.equal(second.count,first.count-2);
  assert.equal(calls.filter(x=>x.includes('radio-browser')).length,2);
});
