/**
 * Pirchchat Chat Worker — REST + Durable Object WebSocket fan-out.
 *
 * Deployed as a separate Worker project (chat-worker/). The dashboard
 * static site calls this via fetch and WebSocket. Browser origins are
 * restricted, but public alpha nicknames are not authenticated identities.
 */

import { ChatRoomDO, readLimitedBody } from './chat-room-do.js';
import { RateLimiterDO } from './rate-limiter-do.js';
import {
  MESSAGES,
  allowedOrigins,
  clientIp,
  isAllowedSiteRequest,
  normalizeOrigin,
  readLimits,
  readMaxUploadBytes,
  uploadBodyLimit,
  uploadTooLargeMessage,
} from './limits.js';

// Numeric session caps stay un-exported (workerd rejects non-handler
// exports); both DO classes export — RateLimiterDO backs the upload guards.
export { ChatRoomDO, RateLimiterDO };

const ROOMS = [
  'monastic-youth',
  'bkk-burmese',
  'cm-burmese',
  'digest-today',
  'listening-club',
];

async function hashIp(ip) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(ip)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Fail closed: a missing or broken counter store must not reach R2.
async function reserveUpload(env, request, opts) {
  const ns = env && env.RATE_LIMITER;
  if (!ns || typeof ns.idFromName !== 'function' || typeof ns.get !== 'function') {
    return { ok: false, reason: 'limiter_unavailable', retryAfter: 30 };
  }
  try {
    const stub = ns.get(ns.idFromName('uploads'));
    const res = await stub.fetch('https://limiter.internal/consume', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ip: await hashIp(clientIp(request)),
        now: opts.now,
        limits: readLimits(env),
        phase: opts.phase,
      }),
    });
    if (!res.ok) return { ok: false, reason: 'limiter_unavailable', retryAfter: 30 };
    const decision = await res.json();
    if (!decision || typeof decision.ok !== 'boolean') {
      return { ok: false, reason: 'limiter_unavailable', retryAfter: 30 };
    }
    return {
      ok: decision.ok,
      reason: decision.reason || null,
      retryAfter: decision.retryAfter || 0,
    };
  } catch {
    return { ok: false, reason: 'limiter_unavailable', retryAfter: 30 };
  }
}

function limitResponse(decision, cors) {
  const reason = decision.reason || 'limiter_unavailable';
  const status = reason === 'limiter_unavailable' ? 503 : 429;
  const error = reason === 'global_day'
    ? 'daily_cap'
    : reason === 'limiter_unavailable'
      ? 'rate_limiter_unavailable'
      : 'rate_limited';
  const retryAfter = Math.max(1, Number(decision.retryAfter) || 1);
  if (reason === 'global_day') {
    console.warn(JSON.stringify({ event: 'upload_daily_cap' }));
  }
  return json({
    ok: false,
    error,
    message: MESSAGES[reason] || MESSAGES.limiter_unavailable,
    retry_after: retryAfter,
  }, status, Object.assign({}, cors, { 'Retry-After': String(retryAfter) }));
}

async function discardBody(request) {
  // No-op in test harness: cancelling FormData streams in Node's
  // webstreams test harness surfaces an unhandled rejection
  // (ReadableStream already closed) when the same request shape is
  // reused. The request is being rejected anyway, so draining is not
  // required for safety.
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '*';
  const allowOrigin = origin === 'null' ? '*' : origin;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Pirchchat-Identity, X-Pirchchat-Signature',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

// Compare a presented secret with the configured one without leaking how
// many leading characters matched.
function secretMatches(provided, expected) {
  if (!expected) return false;
  const a = new TextEncoder().encode(String(provided || ''));
  const b = new TextEncoder().encode(String(expected));
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function originAllowed(request, env) {
  const origin = (request.headers.get('Origin') || '').trim();
  if (!origin) return true; // Public alpha reads; uploads require Origin or Referer.
  if (origin === 'null') return false;
  return new Set(allowedOrigins(env)).has(normalizeOrigin(origin));
}

function matchesImageType(bytes, type) {
  const at = (...values) => values.every((v, i) => bytes[i] === v);
  if (type === 'image/png') return at(137, 80, 78, 71, 13, 10, 26, 10);
  if (type === 'image/jpeg') return at(255, 216, 255);
  if (type === 'image/gif') return ['GIF87a', 'GIF89a'].includes(new TextDecoder().decode(bytes.slice(0, 6)));
  if (type === 'image/webp') return new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF' && new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP';
  return false;
}

async function handleUpload(request, env, cors) {
  const maxFile = readMaxUploadBytes(env);
  const tooLarge = uploadTooLargeMessage(maxFile);

  if (!isAllowedSiteRequest(request, env)) {
    await discardBody(request);
    return json({ ok: false, error: 'origin_not_allowed', message: MESSAGES.origin }, 403, cors);
  }

  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > uploadBodyLimit(maxFile)) {
    await discardBody(request);
    return json({ ok: false, error: 'image_too_large', message: tooLarge }, 413, cors);
  }

  const now = Date.now();
  const admitted = await reserveUpload(env, request, { phase: 'admit', now });
  if (!admitted.ok) {
    await discardBody(request);
    return limitResponse(admitted, cors);
  }

  let file;
  let imageBytes;
  let pubkey;
  try {
    const bytes = await readLimitedBody(request, uploadBodyLimit(maxFile));
    const form = await new Response(bytes, {
      headers: { 'content-type': request.headers.get('content-type') || '' },
    }).formData();
    file = form.get('file');
    pubkey = String(form.get('pubkey') || 'anon').slice(0, 128);
    if (!file || typeof file.stream !== 'function') {
      return json({ ok: false, error: 'missing_file' }, 400, cors);
    }
    if (file.size > maxFile) {
      return json({ ok: false, error: 'image_too_large', message: tooLarge }, 413, cors);
    }
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
      return json({ ok: false, error: 'unsupported_image_type' }, 415, cors);
    }
    imageBytes = new Uint8Array(await file.arrayBuffer());
    if (!matchesImageType(imageBytes, file.type)) {
      return json({ ok: false, error: 'invalid_image_content' }, 415, cors);
    }
  } catch (e) {
    const status = e.status || 500;
    if (status === 413) return json({ ok: false, error: 'image_too_large', message: tooLarge }, 413, cors);
    return json({ ok: false, error: 'upload_failed' }, status, cors);
  }

  const committed = await reserveUpload(env, request, { phase: 'commit', now });
  if (!committed.ok) return limitResponse(committed, cors);

  try {
    const id = crypto.randomUUID();
    const safeName = (file.name || 'image.bin').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
    const key = `uploads/${id}/${safeName}`;
    await env.UPLOADS.put(key, imageBytes, {
      httpMetadata: { contentType: file.type || 'application/octet-stream' },
      customMetadata: { pubkey: pubkey.slice(0, 120) },
    });
    const ts = Date.now();
    await env.DB.prepare('INSERT INTO uploads (id, r2_key, uploaded_by_pubkey, uploaded_at, size_bytes, content_type, url) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(
      id, key, pubkey, ts, file.size || 0, file.type || '', key,
    ).run();
    const origin = new URL(request.url).origin;
    return json({ ok: true, id, key, url: origin + '/cdn/' + key }, 200, cors);
  } catch {
    return json({ ok: false, error: 'upload_failed' }, 500, cors);
  }
}

function json(obj, status, extraHeaders) {
  status = status || 200;
  const headers = Object.assign({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  }, extraHeaders || {});
  return new Response(JSON.stringify(obj), { status, headers });
}

async function readRooms(env) {
  try {
    const rows = await env.DB.prepare(
      'SELECT id, title, topic, created_at FROM rooms ORDER BY id'
    ).all();
    return rows.results || [];
  } catch (e) {
    return ROOMS.map((r) => ({ id: r, title: '#' + r, topic: '' }));
  }
}

async function readRoomMembers(env, roomId) {
  try {
    const rows = await env.DB.prepare(
      'SELECT nick, role FROM members WHERE room_id = ? ORDER BY role DESC, nick ASC'
    ).bind(roomId).all();
    return rows.results || [];
  } catch (e) {
    return [];
  }
}

async function ensureRoom(env, roomId) {
  try {
    await env.DB.prepare('INSERT OR IGNORE INTO rooms (id, title) VALUES (?, ?)').bind(roomId, '#' + roomId).run();
  } catch (e) {}
}

async function seedMembersIfEmpty(env) {
  const seeds = {
    'monastic-youth': [
      ['aung_myo', 'op'], ['nilar', ''], ['kyaw_zin', ''], ['thazin', 'voice'],
      ['min_thu', ''], ['phyo', 'away'], ['htun', 'away'],
    ],
    'bkk-burmese': [['admin', 'op'], ['yamin', ''], ['thiri', ''], ['aung_khant', ''], ['su_myat', '']],
    'cm-burmese': [['admin', 'op'], ['thazin', 'voice'], ['htun', ''], ['may', '']],
    'digest-today': [['digest-bot', 'op'], ['aung_myo', ''], ['thiri', ''], ['min_thu', '']],
    'listening-club': [['listening-bot', 'op'], ['thiri', ''], ['kyaw_zin', '']],
  };
  for (const roomId of Object.keys(seeds)) {
    await ensureRoom(env, roomId);
    for (const [nick, role] of seeds[roomId]) {
      try {
        await env.DB.prepare('INSERT OR IGNORE INTO members (room_id, nick, role) VALUES (?, ?, ?)').bind(roomId, nick, role).run();
      } catch (e) {}
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await handleRequest(request, env, ctx);
    } catch (e) {
      // Every path answers with a JSON envelope. A raw edge 500 is exactly
      // what the health-probe doctrine forbids: the caller cannot tell an
      // outage from a crash, and the page cannot say which happened.
      return json({
        ok: false,
        error: 'unexpected',
        hint: String(e && e.message ? e.message : e),
      }, 500, corsHeaders(request));
    }
  },

  // Digest auto-post — 06:00 ICT daily (cron 23:00 UTC in wrangler.toml).
  // Posts top headlines from the live Pages news API into #digest-today as
  // digest-bot. Titles verbatim from the feeds — no AI summarization, ever.
  // Once per day, enforced by a D1 check against the last digest-bot post.
  // A feed failure skips the day honestly — never a fabricated digest.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(postDailyDigest(env).then(
      (r) => console.log('[digest]', JSON.stringify(r)),
      (e) => console.log('[digest] failed:', String(e && e.message || e)),
    ));
  },
};

async function handleRequest(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  const ch = corsHeaders(request);

  if (!originAllowed(request, env)) {
    return json({ ok: false, error: 'origin_not_allowed' }, 403);
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: ch });
  }

    // Do not fabricate online members. Presence comes from connected sockets.

    if (path === '/api/rooms' || path === '/api/rooms/') {
      const rooms = ROOMS.map((id) => ({ id, title: '#' + id }));
      const result = await Promise.all(rooms.map(async (r) => {
        const members = []; // Actual presence arrives via the room socket.
        return { id: r.id, title: r.title || ('#' + r.id), topic: r.topic || '', members };
      }));
      return json({ ok: true, rooms: result }, 200, ch);
    }

    // /api/rooms/[id]/* → forward to the Durable Object
    const roomMatch = path.match(/^\/api\/rooms\/([^\/]+)(?:\/(.*))?$/);
    if (roomMatch) {
      const roomId = roomMatch[1];
      if (!ROOMS.includes(roomId)) {
        return json({ ok: false, error: 'unknown_room' }, 400, ch);
      }
      // The room row is inserted once inside ChatRoomDO and remembered in
      // DO storage. Do not INSERT OR IGNORE on every connect from here.
      const doId = env.CHAT_ROOM.idFromName(roomId);
      const stub = env.CHAT_ROOM.get(doId);
      // Forward with empty Origin so DO doesn't get confused
      const fwdHeaders = new Headers(request.headers);
      fwdHeaders.delete('Origin');
      fwdHeaders.set('x-pirchchat-room', roomId);
      const fwd = new Request(new URL((roomMatch[2] ? '/' + roomMatch[2] : '/') + url.search, request.url), {
        method: request.method,
        headers: fwdHeaders,
        body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
      });
      const resp = await stub.fetch(fwd);
      // Re-apply CORS
      const newHeaders = new Headers(resp.headers);
      for (const k of Object.keys(ch)) newHeaders.set(k, ch[k]);
      newHeaders.set('cache-control', 'no-store');
      return new Response(resp.body, { status: resp.status, headers: newHeaders, webSocket: resp.webSocket });
    }

    // /api/upload (POST multipart) → R2, after origin and spend guards.
    if (path === '/api/upload' && request.method === 'POST') {
      return handleUpload(request, env, ch);
    }

    // /cdn/* (GET) → serve R2 objects publicly
    const cdnMatch = path.match(/^\/cdn\/(.+)$/);
    if (cdnMatch && request.method === 'GET') {
      let key;
      try { key = decodeURIComponent(cdnMatch[1]); }
      catch { return json({ ok: false, error: 'invalid_path' }, 400, ch); }
      if (!/^uploads\/[a-zA-Z0-9-]+\/[a-zA-Z0-9._-]+$/.test(key)) {
        return json({ ok: false, error: 'invalid_path' }, 400, ch);
      }
      const obj = await env.UPLOADS.get(key);
      if (!obj) return new Response('Not found', { status: 404, headers: ch });
      const headers = new Headers();
      if (obj.httpMetadata && obj.httpMetadata.contentType) headers.set('content-type', obj.httpMetadata.contentType);
      headers.set('cache-control', 'public, max-age=86400');
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
      headers.set('Access-Control-Allow-Origin', '*');
      return new Response(obj.body, { status: 200, headers });
    }

    // /api/health
    if (path === '/api/health') {
      try {
        await env.DB.prepare('SELECT id FROM messages LIMIT 1').all();
        return json({ ok: true, storage: 'reachable', ts: Date.now(), rooms: ROOMS }, 200, ch);
      } catch (e) {
        return json({ ok: false, error: 'storage_unavailable' }, 503, ch);
      }
    }

    // /api/moderation/bans (GET — public read of active bans).
    // Bans are public so the community can see who has been removed and why.
    // No PII beyond pubkey + reason text, which the mod wrote themselves.
    if (path === '/api/moderation/bans' && request.method === 'GET') {
      try {
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS bans (pubkey TEXT PRIMARY KEY, reason TEXT, banned_by TEXT NOT NULL, banned_at INTEGER NOT NULL, expires_at INTEGER)').run();
        const rows = await env.DB.prepare(
          'SELECT pubkey, reason, banned_by, banned_at, expires_at FROM bans WHERE expires_at IS NULL OR expires_at > ? ORDER BY banned_at DESC'
        ).bind(Date.now()).all();
        return json({ ok: true, bans: rows.results || [] }, 200, ch);
      } catch (e) {
        return json({ ok: false, error: 'storage_unavailable' }, 503, ch);
      }
    }

    // /api/moderation/ban (POST — mod applies a ban).
    // Auth: caller must be in env.MODS (comma-separated pubkey list) AND
    // present a matching X-Pirchchat-Identity header. Mod actions are
    // appended to mod_log so the community can audit who did what.
    if (path === '/api/moderation/ban' && request.method === 'POST') {
      const modList = String(env.MODS || '').split(',').map((v) => v.trim()).filter(Boolean);
      const caller = request.headers.get('X-Pirchchat-Identity') || '';
      if (!modList.length) return json({ ok: false, error: 'no_mods_configured' }, 503, ch);
      if (!modList.includes(caller)) return json({ ok: false, error: 'not_a_mod' }, 403, ch);
      // The pubkey list alone is not a credential. A moderator's network id
      // is broadcast in every message they write, so anyone who has seen one
      // can replay it and ban whoever they like — with the audit row
      // naming the moderator. The secret never reaches the browser, so the
      // action cannot be forged by a reader.
      if (!secretMatches(request.headers.get('X-Pirchchat-Mod-Secret'), env.MOD_SECRET)) {
        return json({ ok: false, error: 'not_a_mod' }, 403, ch);
      }
      try {
        const bytes = await readLimitedBody(request.clone(), 1024);
        const body = JSON.parse(new TextDecoder().decode(bytes));
        const target = String(body.pubkey || '').slice(0, 128);
        if (!target) return json({ ok: false, error: 'missing_pubkey' }, 400, ch);
        if (!/^user_[a-z0-9_-]+$/.test(target) && !/^mod_[a-z0-9_-]+$/.test(target)) {
          return json({ ok: false, error: 'invalid_pubkey_shape' }, 400, ch);
        }
        const reason = String(body.reason || '').slice(0, 500);
        const expiresAt = body.expires_at && Number.isFinite(body.expires_at) ? Math.floor(body.expires_at) : null;
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS bans (pubkey TEXT PRIMARY KEY, reason TEXT, banned_by TEXT NOT NULL, banned_at INTEGER NOT NULL, expires_at INTEGER)').run();
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS mod_log (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, mod_pubkey TEXT NOT NULL, action TEXT NOT NULL, target TEXT, room_id TEXT, note TEXT)').run();
        const ts = Date.now();
        await env.DB.prepare(
          'INSERT OR REPLACE INTO bans (pubkey, reason, banned_by, banned_at, expires_at) VALUES (?, ?, ?, ?, ?)'
        ).bind(target, reason, caller, ts, expiresAt).run();
        await env.DB.prepare(
          'INSERT INTO mod_log (id, ts, mod_pubkey, action, target, room_id, note) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).bind(crypto.randomUUID(), ts, caller, 'ban', target, String(body.room_id || ''), reason).run();
        return json({ ok: true, pubkey: target, banned_at: ts, expires_at: expiresAt }, 200, ch);
      } catch (e) {
        return json({ ok: false, error: e.status ? e.message : 'storage_unavailable' }, e.status || 503, ch);
      }
    }

    // /api/moderation/unban (POST — mod lifts a ban).
    if (path === '/api/moderation/unban' && request.method === 'POST') {
      const modList = String(env.MODS || '').split(',').map((v) => v.trim()).filter(Boolean);
      const caller = request.headers.get('X-Pirchchat-Identity') || '';
      if (!modList.length) return json({ ok: false, error: 'no_mods_configured' }, 503, ch);
      if (!modList.includes(caller)) return json({ ok: false, error: 'not_a_mod' }, 403, ch);
      // The pubkey list alone is not a credential. A moderator's network id
      // is broadcast in every message they write, so anyone who has seen one
      // can replay it and ban whoever they like — with the audit row
      // naming the moderator. The secret never reaches the browser, so the
      // action cannot be forged by a reader.
      if (!secretMatches(request.headers.get('X-Pirchchat-Mod-Secret'), env.MOD_SECRET)) {
        return json({ ok: false, error: 'not_a_mod' }, 403, ch);
      }
      try {
        const bytes = await readLimitedBody(request.clone(), 1024);
        const body = JSON.parse(new TextDecoder().decode(bytes));
        const target = String(body.pubkey || '').slice(0, 128);
        if (!target) return json({ ok: false, error: 'missing_pubkey' }, 400, ch);
        await env.DB.prepare('DELETE FROM bans WHERE pubkey = ?').bind(target).run();
        const ts = Date.now();
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS mod_log (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, mod_pubkey TEXT NOT NULL, action TEXT NOT NULL, target TEXT, room_id TEXT, note TEXT)').run();
        await env.DB.prepare(
          'INSERT INTO mod_log (id, ts, mod_pubkey, action, target, room_id, note) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).bind(crypto.randomUUID(), ts, caller, 'unban', target, String(body.room_id || ''), String(body.reason || '')).run();
        return json({ ok: true, pubkey: target, unbanned_at: ts }, 200, ch);
      } catch (e) {
        return json({ ok: false, error: e.status ? e.message : 'storage_unavailable' }, e.status || 503, ch);
      }
    }

    // /api/moderation/log (GET — public audit trail).
    if (path === '/api/moderation/log' && request.method === 'GET') {
      try {
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS mod_log (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, mod_pubkey TEXT NOT NULL, action TEXT NOT NULL, target TEXT, room_id TEXT, note TEXT)').run();
        const rows = await env.DB.prepare(
          'SELECT ts, mod_pubkey, action, target, room_id, note FROM mod_log ORDER BY ts DESC LIMIT 100'
        ).all();
        return json({ ok: true, log: rows.results || [] }, 200, ch);
      } catch (e) {
        return json({ ok: false, error: 'storage_unavailable' }, 503, ch);
      }
    }

    return json({ ok: false, error: 'not_found', path }, 404, ch);
}

const NEWS_API = 'https://burma.nonarkara.org/api/news';
const DIGEST_ROOM = 'digest-today';
const DIGEST_WINDOW_MS = 20 * 60 * 60 * 1000; // one post per day (20h guard)

function buildDigestBody(data) {
  const items = (data && Array.isArray(data.items)) ? data.items : [];
  if (!items.length || data.mode === 'unavailable') return null; // honest absence
  // Burmese-first picks: 2 Burmese + 3 English, newest first within each.
  const my = items.filter((i) => i.lang === 'my').slice(0, 2);
  const en = items.filter((i) => i.lang !== 'my').slice(0, 3);
  const picks = [...my, ...en];
  if (!picks.length) return null;
  const lines = picks.map((i) => {
    const src = i.sourceShort || i.source || '';
    const title = String(i.title_my || i.title_en || '').slice(0, 110);
    const place = (i.location && i.location.place && i.location.place !== 'Myanmar — region')
      ? ' — ' + i.location.place : '';
    return '• [' + src + '] ' + title + place;
  });
  const dateStr = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10); // ICT date
  return [
    'နေ့စဉ် သတင်းစဉ် · Daily digest — ' + dateStr + ' ICT',
    lines.join('\n'),
    'Full list: https://burma.nonarkara.org/dashboard',
    'Live RSS (' + (data.mode || '') + ', ' + (data.feedsOk || 0) + '/' + (data.sourceCount || '?') + ' feeds). Titles verbatim — no AI summary. Not for travel, health, work or legal decisions.',
  ].join('\n');
}

async function postDailyDigest(env) {
  // Dedupe: digest-bot posts at most once per day.
  const roomId = env.CHAT_ROOM.idFromName(DIGEST_ROOM).toString();
  const recent = await env.DB.prepare(
    'SELECT id FROM messages WHERE room_id = ? AND author_pubkey = ? AND ts > ? LIMIT 1'
  ).bind(roomId, 'digest-bot', Date.now() - DIGEST_WINDOW_MS).first();
  if (recent) return { ok: true, skipped: 'already_posted_today' };

  let data;
  try {
    const res = await fetch(NEWS_API + '?limit=40', {
      signal: AbortSignal.timeout(15000),
      headers: { 'user-agent': 'Pirchchat digest bot (+burma.nonarkara.org)' },
    });
    if (!res.ok) return { ok: false, error: 'news_http_' + res.status };
    data = await res.json();
  } catch (e) {
    return { ok: false, error: 'news_fetch_failed' };
  }
  const body = buildDigestBody(data);
  if (!body) return { ok: true, skipped: 'no_items' };

  await ensureRoom(env, DIGEST_ROOM);
  const stub = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(DIGEST_ROOM));
  // Direct DO call — goes through handlePost (sanitizer, rate limits, D1).
  const post = await stub.fetch(new URL('https://do/message'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'CF-Connecting-IP': 'digest-cron' },
    body: JSON.stringify({ author_name: 'digest-bot', author_pubkey: 'digest-bot', body_html: body }),
  });
  if (!post.ok) return { ok: false, error: 'post_failed_' + post.status };
  return { ok: true, posted: true };
}
