// Worker guards — the paths that must refuse, and the promises the worker
// makes to whoever is reading it.
//
// What this guards:
//   1. The ban list applies to the WebSocket as well as the REST path. It
//      used to be consulted only on the REST path, so a banned member could
//      post over the socket and the message was stored and broadcast.
//   2. An attachment must come from our own CDN. The old guard read only
//      the path, so any host could be named — and every reader's browser
//      would fetch it, handing that stranger their IP address.
//   3. Every path answers with a JSON envelope. An unexpected throw must
//      not become a raw edge 500 that a page cannot interpret.
//   4. A moderator's pubkey is not a credential on its own — it rides in
//      every message they write, so it can be replayed.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const sourceUrl = (source) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const limitsUrl = sourceUrl(fs.readFileSync('chat-worker/src/limits.js', 'utf8'));
const roomUrl = sourceUrl(fs.readFileSync('chat-worker/src/chat-room-do.js', 'utf8'));
const limiterSrc = fs.readFileSync('chat-worker/src/rate-limiter-do.js', 'utf8')
  .replaceAll("'./limits.js'", JSON.stringify(limitsUrl));
const limiterUrl = sourceUrl(limiterSrc);
const { ChatRoomDO } = await import(roomUrl);
const { RateLimiterDO } = await import(limiterUrl);
const workerSource = fs.readFileSync('chat-worker/src/index.js', 'utf8')
  .replaceAll("'./chat-room-do.js'", JSON.stringify(roomUrl))
  .replaceAll("'./rate-limiter-do.js'", JSON.stringify(limiterUrl))
  .replaceAll("'./limits.js'", JSON.stringify(limitsUrl));
const { default: worker } = await import(sourceUrl(workerSource));

// A D1 stub that can answer the ban query and record inserts.
function db({ banned = [] } = {}) {
  const inserted = [];
  return {
    inserted,
    prepare(sql) {
      const query = {
        bind(...args) { query.args = args; return query; },
        async run() { if (/^\s*INSERT/i.test(sql)) inserted.push({ sql, args: query.args }); },
        async all() {
          if (/FROM bans/i.test(sql)) {
            const key = query.args && query.args[0];
            return { results: banned.includes(key) ? [{ pubkey: key, expires_at: null }] : [] };
          }
          return { results: [] };
        },
        async first() { return null; },
      };
      return query;
    },
  };
}

function socket(identity = 'Aye') {
  const sent = [];
  return {
    sent,
    send(data) { sent.push(JSON.parse(data)); },
    deserializeAttachment() { return { sessionId: 's1', identity, rateKey: 'user_me', joinedAt: Date.now(), silent: false }; },
  };
}

test('a banned author is refused on the WebSocket as well as on REST', async () => {
  const DB = db({ banned: ['user_banned'] });
  const instance = new ChatRoomDO({ id: { toString: () => 'bkk-burmese' } }, { DB });
  const ws = socket('banned person');

  await instance.webSocketMessage(ws, JSON.stringify({
    type: 'message', author_pubkey: 'user_banned', body_html: 'still here',
  }));

  assert.ok(!DB.inserted.length, 'a banned author must not be able to store a message');
  assert.ok(ws.sent.some((m) => m.type === 'error' && m.error === 'banned'),
    'the socket must be told the message was refused');
});

test('an unbanned author still posts over the WebSocket', async () => {
  const DB = db({ banned: ['user_someone_else'] });
  const instance = new ChatRoomDO({ id: { toString: () => 'bkk-burmese' } }, { DB });
  const ws = socket('Aye');

  await instance.webSocketMessage(ws, JSON.stringify({
    type: 'message', author_pubkey: 'user_good', body_html: 'hello all',
  }));

  assert.ok(DB.inserted.length, 'an unbanned message must still be stored');
});

test('an attachment from another origin is refused', async () => {
  const DB = db();
  const instance = new ChatRoomDO({ id: { toString: () => 'bkk-burmese' } }, { DB });
  instance.publicOrigin = 'https://pirchchat-chat.drnon.workers.dev';

  await assert.rejects(
    () => instance.handlePost({
      author_name: 'Aye', author_pubkey: 'user_good',
      body_html: 'look', image_url: 'https://evil.example/cdn/uploads/tracker.png',
    }, 'user_good'),
    /invalid_image/,
    'an off-origin image must be refused',
  );
});

test('an attachment on our own CDN is accepted', async () => {
  const DB = db();
  const instance = new ChatRoomDO({ id: { toString: () => 'bkk-burmese' } }, { DB });
  instance.publicOrigin = 'https://pirchchat-chat.drnon.workers.dev';

  const msg = await instance.handlePost({
    author_name: 'Aye', author_pubkey: 'user_good',
    body_html: 'look', image_url: 'https://pirchchat-chat.drnon.workers.dev/cdn/uploads/ab/cd.png',
  }, 'user_good');
  assert.equal(msg.image_url, 'https://pirchchat-chat.drnon.workers.dev/cdn/uploads/ab/cd.png');
});

test('an unexpected failure still answers with a JSON envelope', async () => {
  const env = {
    MODS: '', ALLOWED_ORIGINS: 'https://test.local',
    DB: { prepare() { throw new Error('D1 is on fire'); } },
    UPLOADS: { get() { throw new Error('R2 is on fire'); } },
  };
  const res = await worker.fetch(new Request('https://worker.test/cdn/uploads/ab/cd.png'), env, { waitUntil() {} });
  assert.equal(res.status, 500);
  const type = res.headers.get('content-type') || '';
  assert.ok(type.includes('application/json'), 'a raw edge error must not be returned');
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(body.error, 'unexpected');
  assert.ok(body.hint, 'the envelope must say what happened');
});

test('a moderator pubkey alone cannot ban anybody', async () => {
  const env = {
    MODS: 'mod_alice', MOD_SECRET: 'the-secret',
    ALLOWED_ORIGINS: 'https://test.local', DB: db(),
  };
  const headers = {
    'Origin': 'https://test.local',
    'content-type': 'application/json',
    'X-Pirchchat-Identity': 'mod_alice',
  };
  const body = JSON.stringify({ pubkey: 'user_victim', reason: 'spam' });

  const withoutSecret = await worker.fetch(
    new Request('https://worker.test/api/moderation/ban', { method: 'POST', headers, body }),
    env, { waitUntil() {} },
  );
  assert.equal(withoutSecret.status, 403);
  assert.equal((await withoutSecret.json()).error, 'not_a_mod');

  const withSecret = await worker.fetch(
    new Request('https://worker.test/api/moderation/ban', {
      method: 'POST',
      headers: Object.assign({}, headers, { 'X-Pirchchat-Mod-Secret': 'the-secret' }),
      body,
    }),
    env, { waitUntil() {} },
  );
  assert.equal(withSecret.status, 200);
  assert.equal((await withSecret.json()).ok, true);
});
