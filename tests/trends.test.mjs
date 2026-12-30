import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateRawSync, crc32 } from 'node:zlib';
import { aggregate, DAY, parseTimeline, refresh } from '../chat-worker/src/gdelt.js';
import seed from '../functions/data/trends-seed.js';
import { chooseTrend, onRequestGet } from '../functions/api/trends.js';
import main from '../chat-worker/src/main.js';

const now = Date.parse(seed.series.at(-1).date) + DAY;
const timeline = { timeline: [{ data: seed.series.map(p => ({
  date: p.date.replaceAll('-', '') + 'T000000Z', value: 0.5,
})) }] };

test('archive uses distinct source URLs and the action location, validating CRC', async () => {
  const row = (country, url) => {
    const fields = Array(58).fill('');
    fields[51] = country;
    fields[57] = url;
    return fields.join('\t') + '\n';
  };
  const data = Buffer.from(row('BM','a') + row('BM','a') + row('BU','b') + row('US','a'));
  const compressed = deflateRawSync(data);
  const name = Buffer.from('20261229.export.CSV');
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50);
  header.writeUInt16LE(8, 8);
  header.writeUInt32LE(crc32(data), 14);
  header.writeUInt32LE(compressed.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(name.length, 26);
  const bytes = Buffer.concat([header, name, compressed]);
  assert.deepEqual(await aggregate(bytes,'2026-12-29'), { date:'2026-12-29', articles:1, total:2, value:50 });
  await assert.rejects(aggregate(bytes,'2026-12-28'));
  bytes[14] ^= 1;
  await assert.rejects(aggregate(bytes,'2026-12-29'));
});

test('a throttled refresh preserves data and never mixes the DOC and event metrics', async () => {
  let saved;
  const bucket = {
    get: async () => saved && { json: async () => JSON.parse(saved) },
    put: async (_, value) => { saved = value; },
  };
  await refresh(bucket,seed,now,async () => Response.json(timeline));
  const doc = JSON.parse(saved).doc;
  for (const fail of [async () => new Response('', {status:429}),
    async () => new Response('Please limit requests'), async () => { throw Error('timeout'); }]) {
    await refresh(bucket,seed,now,fail);
    assert.deepEqual(JSON.parse(saved).doc,doc);
    assert.equal(chooseTrend(JSON.parse(saved),now).kind,'doc');
  }
  const fallback = chooseTrend(JSON.parse(saved),now+2*DAY);
  assert.equal(fallback.kind,'events');
  assert.equal(fallback.stale,true);
  assert.deepEqual(fallback.series,seed.series);
  assert.equal(chooseTrend(JSON.parse(saved),now+8*DAY).ok,false);
});

test('reject invalid dates, duplicate days and non-numeric values instead of filling zeroes', () => {
  for (const change of [{value:null},{date:'bogus'},{date:timeline.timeline[0].data[1].date}]) {
    const bad = structuredClone(timeline);
    Object.assign(bad.timeline[0].data[0], change);
    assert.throws(() => parseTimeline(bad,now));
  }
});

test('Pages only reads the aggregate endpoint, even when the Worker is offline', async t => {
  t.mock.method(Date,'now',()=>now);
  const calls=[];
  t.mock.method(globalThis,'fetch',async url=>{ calls.push(url); throw Error('offline'); });
  const response=await onRequestGet();
  const j=await response.json();
  assert.equal(response.status,200);
  assert.equal(j.kind,'events');
  assert.equal(j.spanDays,14);
  assert.deepEqual(calls,['https://pirchchat-chat.drnon.workers.dev/api/trends']);
});

test('the trend schedule does not post to a room and a cold Worker provides an aggregate', async t => {
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis,'fetch', async () => Response.json(timeline));
  let saved;
  const env = { UPLOADS: {
    get: async () => saved && { json: async () => JSON.parse(saved) },
    put: async (_, value) => { saved=value; },
  }};
  const get=async()=> (await main.fetch(new Request('https://worker.test/api/trends'),env,{})).json();
  assert.deepEqual((await get()).archive,seed);
  const jobs=[];
  await main.scheduled({cron:'25 5,11,17,23 * * *'},env,{waitUntil:p=>jobs.push(p)});
  await Promise.all(jobs);
  assert.equal(chooseTrend(await get(),now).kind,'doc');
});

test('automatic checks recover a missed slot, then skip upstream work until the next slot', async () => {
  let saved;
  const bucket = {
    get: async () => saved && { json: async () => JSON.parse(saved) },
    put: async (_, value) => { saved = value; },
  };
  let calls = 0;
  const request = async url => {
    calls++;
    if (url.includes('doc/doc')) return new Response('', { status: 429 });
    return new Response('', { status: 404 });
  };
  const run = time => refresh(bucket, seed, time, request, time);
  const at = now + DAY + 11 * 3600000 + 45 * 60000;
  await run(at);
  const snapshot = JSON.parse(saved);
  assert.equal(snapshot.schedule.slot.slice(11,16), '11:25');
  assert.equal(snapshot.docError,'http_429');
  assert.equal(calls,2);
  assert.ok((await run(at + 300000)).skipped);
  assert.equal(calls,2);
  await run(at + 6 * 3600000);
  assert.equal(JSON.parse(saved).schedule.slot.slice(11,16),'17:25');
  assert.equal(calls,4);
});

test('a broken archive preserves the prior series and spaces recovery attempts', async () => {
  let saved;
  const bucket = {get: async () => saved && {json: async () => JSON.parse(saved)},
    put: async (_,value) => {saved=value;}};
  const run = time => refresh(bucket, seed, time, async () => new Response('invalid'),time);
  await assert.rejects(run(now));
  assert.deepEqual(JSON.parse(saved).archive,seed);
  assert.equal(JSON.parse(saved).schedule,undefined);
  assert.ok((await run(now+300000)).skipped);
  await assert.rejects(run(now+1800000));
});
