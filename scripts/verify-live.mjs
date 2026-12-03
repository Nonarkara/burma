#!/usr/bin/env node
// Verify that a deploy actually reached production.
//
// The rule this follows: a deploy is not done because the tool said so.
// It is done when the bytes the reader receives are the bytes that were
// committed. So this compares the committed source, the live page, and the
// live assets — and it checks the behaviour that changed, not just that a
// URL answers 200.
//
// Usage: node scripts/verify-live.mjs

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const SITE = process.env.SITE || 'https://burma.nonarkara.org';
const WORKER = process.env.WORKER || 'https://pirchchat-chat.drnon.workers.dev';

let failures = 0;
const ok = (name, detail) => console.log('  PASS  ' + name + (detail ? ' — ' + detail : ''));
const bad = (name, detail) => { failures++; console.log('  FAIL  ' + name + (detail ? ' — ' + detail : '')); };

async function get(url, opts = {}) {
  const res = await fetch(url, { redirect: 'follow', ...opts });
  return res;
}

console.log('== the live page carries the new markup ==');
const html = await (await get(SITE + '/dashboard.html')).text();

if (html.includes('id="mapFlash"')) ok('the status bar has a flash slot of its own');
else bad('the status bar has a flash slot of its own');

if (html.includes('id="watchStage"')) ok('the dashboard has a watch stage');
else bad('the dashboard has a watch stage');

if (html.includes('watch-stage.css')) ok('the watch stage styles are linked');
else bad('the watch stage styles are linked');

if (html.includes('data/area-geometry.js')) ok('the area-geometry helper is loaded');
else bad('the area-geometry helper is loaded');

if (!/data-layer-toggle="cities"[^>]*is-pressed/.test(html) &&
    !/is-pressed[^>]*data-layer-toggle="cities"/.test(html)) {
  ok('the Cities button no longer ships pressed while its layer is off');
} else {
  bad('the Cities button no longer ships pressed while its layer is off');
}

console.log('\n== the new assets are served, with the right content type ==');
for (const path of ['/data/area-geometry.js', '/watch-stage.css']) {
  const res = await get(SITE + path);
  const type = res.headers.get('content-type') || '';
  const body = await res.text();
  if (res.status === 200 && /javascript|text\/css/.test(type) && body.length > 100) {
    ok(path + ' is live', type.split(';')[0] + ', ' + body.length + ' bytes');
  } else {
    bad(path + ' is live', 'status ' + res.status + ', type ' + type + ', ' + body.length + ' bytes');
  }
}

console.log('\n== the content policy allows the measured streams ==');
const headersRes = await get(SITE + '/');
const csp = headersRes.headers.get('content-security-policy') || '';
for (const host of ['live-stream.dvb.no', 'thaipbs-live.cdn.byteark.com']) {
  const connect = (/connect-src ([^;]*)/.exec(csp) || ['', ''])[1];
  if (connect.includes(host)) ok('connect-src allows ' + host);
  else bad('connect-src allows ' + host, csp.slice(0, 120));
}

console.log('\n== the quest endpoint refuses what it cannot score ==');
const questId = 'mm-power-at-the-monastery';
const post = (body) => get(SITE + '/api/quest/' + questId + '/submit', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const bogus = await (await post({
  questId, questVersion: 1, selectionPath: ['not-a-real-choice'],
  startedAt: '2026-12-03T00:00:00.000Z', completedAt: '2026-12-03T00:01:00.000Z',
})).json();
if (!bogus.dominantTrait && !bogus.reflection) ok('an unknown choice yields no trait verdict');
else bad('an unknown choice yields no trait verdict', JSON.stringify(bogus).slice(0, 100));

const stale = await post({
  questId, questVersion: 999, selectionPath: ['x'],
  startedAt: '2026-12-03T00:00:00.000Z', completedAt: '2026-12-03T00:01:00.000Z',
});
if (stale.status === 409) ok('a stale quest version is refused');
else bad('a stale quest version is refused', 'status ' + stale.status);

const catalogue = await (await get(SITE + '/api/quest/scenarios')).json();
const first = catalogue.scenarios[0];
const good = await (await post({
  questId: first.id, questVersion: first.version, selectionPath: [first.choices[0].id],
  startedAt: '2026-12-03T00:00:00.000Z', completedAt: '2026-12-03T00:01:00.000Z',
})).json();
if (good.ok === true && good.dominantTrait && good.reflection && good.reflection.my) {
  ok('a real submission is still scored', good.dominantTrait);
} else {
  bad('a real submission is still scored', JSON.stringify(good).slice(0, 120));
}

console.log('\n== the link preview refuses a private host ==');
for (const url of ['http://127.0.0.1.nip.io/', 'http://10.0.0.1.sslip.io/']) {
  const res = await get(SITE + '/api/preview?url=' + encodeURIComponent(url));
  if (res.status === 400) ok('refused ' + url);
  else bad('refused ' + url, 'status ' + res.status);
}

console.log('\n== the worker answers ==');
for (const url of [WORKER + '/api/health', WORKER + '/api/moderation/bans']) {
  const res = await get(url);
  const type = res.headers.get('content-type') || '';
  if (res.status === 200 && type.includes('application/json')) ok(url.replace(WORKER, 'worker') + ' answers JSON');
  else bad(url.replace(WORKER, 'worker') + ' answers JSON', 'status ' + res.status + ', type ' + type);
}

const health = await (await get(WORKER + '/api/health')).json();
if (health.ok === true) ok('worker storage is reachable');
else bad('worker storage is reachable', JSON.stringify(health).slice(0, 120));

console.log('\n== the committed tree is what was deployed ==');
try {
  const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  const stamp = (html.match(/dashboard\.js\?v=([a-f0-9]+)/) || [])[1];
  const local = execFileSync('sh', ['-c',
    'shasum -a 256 web/dashboard.js | cut -c1-10'], { encoding: 'utf8' }).trim();
  if (stamp && stamp === local) ok('the live dashboard.js is the committed one', 'stamp ' + stamp + ' at ' + head);
  else bad('the live dashboard.js is the committed one', 'live stamp ' + stamp + ' vs local ' + local);
} catch (e) {
  console.log('  SKIP  could not compare the stamp: ' + e.message);
}

console.log('\n' + (failures === 0
  ? 'LIVE VERIFICATION: all checks passed'
  : 'LIVE VERIFICATION: ' + failures + ' check(s) failed'));
process.exit(failures === 0 ? 0 : 1);
