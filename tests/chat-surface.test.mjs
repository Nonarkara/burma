// Chat surface — the parts of the room that were quietly broken.
//
// What this guards:
//   1. "Watch together" must share the channel's actual stream. The button
//      sent the broadcaster's web page, which the worker refused by name —
//      so every TV card failed with "invalid_watch_url". The worker must
//      also allow the two measured streams, the page must carry a stage to
//      show them, and the content policy must let the browser fetch them.
//   2. A refusal from the server must reach the reader. The socket sent
//      {type:'error'} frames that the client dropped, so a rate-limited
//      writer saw nothing at all.
//   3. A crisis phrase that was said while you were away must still raise
//      the banner. Only the live path checked.
//   4. The greeting button must add to the draft, not replace it.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const root = new URL('..', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');
const chatClientJs = read('web/chat-client.js');
const dashboardJs = read('web/dashboard.js');
const dashboardHtml = read('web/dashboard.html');
const headers = read('web/_headers');
const roomJs = read('web/room.js');
const workerRoom = read('chat-worker/src/chat-room-do.js');
const stations = read('functions/data/stations.js');

// The same browser-like harness the existing chat regression uses.
function client(fetchImpl = async () => ({ ok: true, json: async () => ({ rooms: [], messages: [] }) })) {
  const elements = new Map();
  const el = (id) => {
    if (!elements.has(id)) elements.set(id, {
      value: '', textContent: '', innerHTML: '', placeholder: '', children: [],
      focus() {}, addEventListener() {}, querySelector() { return null; },
      appendChild(n) { this.children.push(n); },
      classList: { toggle() {}, add() {}, remove() {} },
    });
    return elements.get(id);
  };
  const timers = new Map(); let timerId = 0;
  class Socket {
    static all = [];
    constructor(url) { this.url = url; this.listeners = {}; Socket.all.push(this); }
    addEventListener(event, fn) { this.listeners[event] = fn; }
    close() { this.listeners.close?.(); }
    emit(event, data) { this.listeners[event]?.(data); }
  }
  const context = {
    window: {},
    document: {
      readyState: 'loading', addEventListener() {}, querySelectorAll() { return []; },
      querySelector() { return null; }, getElementById: el,
      createElement() { return { firstChild: {}, set innerHTML(v) { this.firstChild = { html: v }; } }; },
    },
    localStorage: { getItem() { return null; }, setItem() {} },
    crypto: webcrypto, URL, location: { protocol: 'https:' }, WebSocket: Socket,
    fetch: fetchImpl, console, setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); }, AbortSignal, FormData, Blob,
  };
  const source = chatClientJs.replace(/\}\)\(\);\s*$/,
    'window.testApi={state,handleWsMessage,renderWatchStage,watchTogether};})();');
  vm.runInNewContext(source, context);
  return { ...context.window.testApi, window: context.window, document: context.document, el, timers, Socket };
}

// ---------- 1. watch together ----------

test('the TV card shares the channel\'s stream, not the broadcaster\'s page', () => {
  assert.ok(/channel\.url/.test(dashboardJs), 'the card must send the catalogue stream');
  assert.ok(!/channel\.hls \|\| channel\.watch/.test(dashboardJs), 'the catalogue has no hls field, and the page is not a stream');
  assert.ok(/No public stream for/.test(dashboardJs), 'a channel with no stream must say so, not send a broken share');
});

test('the worker allows the two measured streams', () => {
  const hosts = [...workerRoom.matchAll(/'([a-z0-9.-]+\.[a-z]{2,})'/g)].map((m) => m[1]);
  assert.ok(hosts.includes('live-stream.dvb.no'), 'the DVB stream must be shareable');
  assert.ok(hosts.includes('thaipbs-live.cdn.byteark.com'), 'the ThaiPBS stream must be shareable');
  // Every stream the catalogue offers must be allowed, or its card fails.
  const streamUrls = [...stations.matchAll(/url: '(https:\/\/[^']+)'/g)].map((m) => m[1]);
  const tvStreams = streamUrls.filter((u) => u.includes('.m3u8'));
  assert.ok(tvStreams.length >= 2, 'the catalogue has measured streams');
  for (const u of tvStreams) {
    const host = new URL(u).hostname;
    assert.ok(hosts.includes(host), 'the worker must allow ' + host);
  }
});

test('the dashboard has a stage to watch on', () => {
  assert.ok(dashboardHtml.includes('id="watchStage"'), 'the stage must exist on the page that carries the chat');
  assert.ok(dashboardHtml.includes('class="watch-stage__video"'), 'the stage must carry a player');
  assert.ok(dashboardHtml.includes('watch-stage__stop'), 'there must be a way to stop watching');
});

test('the content policy lets the browser fetch the streams', () => {
  const csp = headers.split('\n').find((l) => l.includes('Content-Security-Policy')) || '';
  const connect = /connect-src ([^;]*)/.exec(csp);
  assert.ok(connect, 'the policy must have a connect-src');
  for (const host of ['live-stream.dvb.no', 'thaipbs-live.cdn.byteark.com']) {
    assert.ok(connect[1].includes(host), 'connect-src must allow ' + host + ' or the manifest cannot be fetched');
  }
});

test('the stage plays HLS through hls.js where the browser has no native support', () => {
  assert.ok(/window\.Hls/.test(chatClientJs), 'the stage must use hls.js off Safari');
  assert.ok(/canPlayType/.test(chatClientJs), 'Safari plays HLS natively');
});

// ---------- 2. refusals reach the reader ----------

test('a refusal from the server is shown, not dropped', () => {
  const c = client();
  c.state.currentRoom = 'bkk-burmese';
  const messages = c.el('messages');
  messages.children = [];
  c.handleWsMessage('bkk-burmese', { type: 'error', error: 'rate_limited' });
  // The refusal is appended to the message list as a system line. If the
  // frame was dropped, nothing appears at all.
  assert.ok(messages.children.length, 'the refusal must be shown to the reader');
  const text = messages.children.map((c) => c.textContent || '').join(' ');
  assert.ok(/Slow down|rate/i.test(text), 'the refusal must say what happened: ' + text);
});

// ---------- 3. the crisis banner on replayed history ----------

test('a crisis phrase in the loaded history still raises the banner', () => {
  const c = client();
  c.state.currentRoom = 'bkk-burmese';
  let raised = 0;
  c.window.__pirchShowCrisis = () => { raised++; };
  // The real matcher, stubbed to report a hit for the test phrase.
  c.window.PirchSurvival = { checkCrisis: (text) => /kill myself/i.test(String(text)) };
  c.handleWsMessage('bkk-burmese', {
    type: 'history',
    messages: [{ id: 'm1', ts: 1, body_html: 'I want to kill myself', author_name: 'anon' }],
  });
  assert.ok(raised > 0, 'a crisis phrase in the history must raise the banner');
});

// ---------- 4. the greeting keeps the draft ----------

test('the greeting is added to the draft, not put in place of it', () => {
  assert.ok(/input\.value = input\.value \?/.test(roomJs),
    'the greeting must be appended to whatever was written');
  assert.ok(!/input\.value = 'မင်္ဂလာပါ everyone/.test(roomJs),
    'the greeting must not overwrite the draft');
});
