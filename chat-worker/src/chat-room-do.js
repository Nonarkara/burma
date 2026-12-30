/**
 * ChatRoomDO — Durable Object class for Pirchchat.
 *
 * One instance per room (created via idFromName(roomId)). Holds the
 * live WebSocket fan-out and writes through to D1 for persistence.
 *
 * WebSockets use the Hibernation API (`ctx.acceptWebSocket`). The object
 * can be evicted while clients stay connected, so billable duration does
 * not accrue between messages. In-memory fields reset on wake. Per-socket
 * identity lives on the socket attachment. The room-row flag and the
 * message rate window live in DO storage.
 *
 * Endpoints:
 *   WS /            — upgrade to WebSocket, send/receive live messages
 *   GET /history    — return last N messages from D1 (or in-memory cache)
 *   POST /message   — body: {author_name, body_text, image_url?, link_preview?, topics?}
 *                      verifies spam, persists, broadcasts
 */

export const HISTORY_LIMIT = 50;
export const RATE_LIMIT_PER_MIN = 12;
const MAX_JSON_BYTES = 16 * 1024;
// Hibernation-era session caps. Numeric caps are NOT re-exported from the
// worker entry (workerd rejects non-handler exports).
export const MAX_ROOM_SESSIONS = 200;
export const MAX_SESSIONS_PER_IP = 5;

const ROOM_ROW_KEY = 'ensured_room';
const RATE_WINDOW_KEY = 'message_times';

// Enforce actual streamed bytes; Content-Length alone is not trustworthy.
export async function readLimitedBody(request, maxBytes) {
  if (Number(request.headers.get('content-length')) > maxBytes) {
    throw Object.assign(new Error('payload_too_large'), { status: 413 });
  }
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw Object.assign(new Error('payload_too_large'), { status: 413 });
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

async function readJson(request) {
  const bytes = await readLimitedBody(request, MAX_JSON_BYTES);
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch { throw Object.assign(new Error('invalid_json'), { status: 400 }); }
}

// Watch-together embeds. The page CSP frame-src mirrors this list — a host
// allowed here must be allowed there, or the client shows a dead frame.
// Anything else gets invalid_watch_url (honest rejection, surfaced in chat).
const WATCH_HOSTS = new Set([
  'www.youtube.com',
  'youtube.com',
  'www.youtube-nocookie.com',
  'vimeo.com',
  'player.vimeo.com',
  // The two measured Burmese-language streams. Their manifests use relative
  // segment paths, so the segments come from these same hosts. Without them
  // the TV card's "watch together" button could only ever be refused.
  'live-stream.dvb.no',
  'thaipbs-live.cdn.byteark.com',
]);

function publicWatchUrl(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.href.length > 2048) throw new Error();
    const broadcast = /^https:\/\/mrtvott\.com\/cache\/MRTV-(HD|NEWS-HD|Ent-HD|HLUTTAW|FARMER|NRC-HD|SPORT)\/master\.m3u8$/.test(u.href);
    if (!WATCH_HOSTS.has(u.hostname) && !broadcast) throw new Error();
    return u.href;
  } catch { throw Object.assign(new Error('invalid_watch_url'), { status: 400 }); }
}

/**
 * sanitizeBody — the stored message is TEXT, never HTML.
 * Decode entities, strip tags, re-escape, then wrap Burmese-script runs in
 * our own span for rendering. Kills the &-entity bypass (<img onerror>
 * decodes to a live tag if stored verbatim) at the source, for all viewers.
 */
function sanitizeBody(value) {
  const text = String(value || '')
    .replace(/&#0*39;|'/gi, "'")
    .replace(/\u0026lt;/gi, '<')
    .replace(/\u0026gt;/gi, '>')
    .replace(/\u0026quot;/gi, '"')
    .replace(/\u0026amp;/gi, '&')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  const escaped = text
    .replace(/&/g, '\u0026amp;')
    .replace(/</g, '\u0026lt;')
    .replace(/>/g, '\u0026gt;')
    .replace(/"/g, '\u0026quot;');
  return escaped
    .replace(/[\u1000-\u109F][\u1000-\u109F\s]*/g, '<span lang="my">$&</span>')
    .replace(/\n/g, '<br>');
}

export class ChatRoomDO {
  constructor(ctx, env) {
    // `ctx` is the DurableObjectState. Kept under this name so hibernation
    // calls match `this.ctx.acceptWebSocket()`.
    this.ctx = ctx;
    this.env = env;
    this.history = [];
    this.messageTimes = new Map();
    this.rateWindowLoaded = false;
    this.ensuredRoom = null;
    this.started = false;
    this.watchState = null;      // {url, kind, name, by_name, by_pubkey, ts}
  }

  storageApi() {
    const storage = this.ctx && this.ctx.storage;
    if (!storage || typeof storage.get !== 'function' || typeof storage.put !== 'function') return null;
    return storage;
  }

  openSockets(except) {
    if (!this.ctx || typeof this.ctx.getWebSockets !== 'function') return [];
    return this.ctx.getWebSockets().filter((ws) => ws && ws !== except);
  }

  // Always fresh from D1 — a fresh tab on another device must see the
  // latest messages even while this DO instance is warm (main's behavior,
  // kept under hibernation; ensureStarted() only primes the cache).
  async loadHistory() {
    const roomId = this.ctx.id.toString();
    const rows = await this.env.DB.prepare(
      'SELECT id, author_name, author_pubkey, body_html, image_url, link_preview_json, topics, ts FROM messages WHERE room_id = ? ORDER BY ts DESC LIMIT ?'
    ).bind(roomId, HISTORY_LIMIT).all();
    return (rows.results || []).reverse();
  }

  async ensureStarted() {
    if (this.started) return;
    if (this.starting) return this.starting;
    this.starting = (async () => {
    try {
      // Schema once per DO lifetime — watch_state lives alongside messages.
      // .bind() is chained with no args to keep one uniform D1 call shape
      // (every stub in the suite implements prepare→bind→run/all).
      await this.env.DB.prepare(
        'CREATE TABLE IF NOT EXISTS watch_state (room_id TEXT PRIMARY KEY, url TEXT, kind TEXT, name TEXT, by_name TEXT, by_pubkey TEXT, ts TEXT)'
      ).bind().run();
      // Preload recent messages from D1.
      const roomId = this.ctx.id.toString();
      const rows = await this.env.DB.prepare(
        'SELECT id, author_name, author_pubkey, body_html, image_url, link_preview_json, topics, ts FROM messages WHERE room_id = ? ORDER BY ts DESC LIMIT ?'
      ).bind(roomId, HISTORY_LIMIT).all();
      this.history = (rows.results || []).reverse();
      this.started = true;
    } finally { this.starting = null; }
    })();
    return this.starting;
  }

  // One D1 INSERT OR IGNORE per room, then a DO-storage flag. Later connects
  // and wakes read storage instead of writing to D1 again.
  async ensureRoomRow(slug) {
    if (!slug) return;
    slug = String(slug).slice(0, 64);
    if (this.ensuredRoom === slug) return;
    const storage = this.storageApi();
    if (storage) {
      try {
        const cached = await storage.get(ROOM_ROW_KEY);
        if (cached === slug) {
          this.ensuredRoom = slug;
          return;
        }
      } catch (e) {}
    }
    try {
      await this.env.DB.prepare(
        'INSERT OR IGNORE INTO rooms (id, title) VALUES (?, ?)'
      ).bind(slug, '#' + slug).run();
    } catch (e) {
      return;
    }
    this.ensuredRoom = slug;
    if (storage) {
      try { await storage.put(ROOM_ROW_KEY, slug); } catch (e) {}
    }
  }

  sessionCapResponse(request) {
    const rateKey = request.headers.get('CF-Connecting-IP') || 'anonymous';
    const open = this.openSockets();
    if (open.length >= MAX_ROOM_SESSIONS) {
      return jsonResponse({ ok: false, error: 'room_full', limit: MAX_ROOM_SESSIONS }, 429);
    }
    const ipSessions = open.filter((ws) => attachmentOf(ws).rateKey === rateKey).length;
    if (ipSessions >= MAX_SESSIONS_PER_IP) {
      return jsonResponse({ ok: false, error: 'ip_session_cap', limit: MAX_SESSIONS_PER_IP }, 429);
    }
    return null;
  }

  async fetch(request) {
    await this.ensureRoomRow(request.headers.get('x-pirchchat-room'));
    const url = new URL(request.url);
    const path = url.pathname;
    const roomId = this.ctx.id.toString();
    // The origin the reader reached us on. Attachments must come back on
    // that same origin, so a stored image can never point at a stranger's
    // server.
    this.publicOrigin = url.origin;

    // Refuse a full room before the D1 history read. A rejected upgrade
    // should not keep the object busy loading messages it will not send.
    if (path === '/' || path === '') {
      if (request.headers.get('upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426 });
      }
      const capped = this.sessionCapResponse(request);
      if (capped) return capped;
    }

    try { await this.ensureStarted(); }
    catch (e) { return jsonResponse({ ok: false, error: 'storage_unavailable' }, 503); }

    if (path === '/' || path === '') {
      return this.handleWebSocket(request);
    }

    if (path === '/history' && request.method === 'GET') {
      const limit = Math.max(1, Math.min(Number(url.searchParams.get('limit')) || HISTORY_LIMIT, HISTORY_LIMIT));
      // Always read fresh from D1 for the GET endpoint, so a fresh tab on another device sees the latest.
      try {
        const roomId = this.ctx.id.toString();
        const rows = await this.env.DB.prepare(
          'SELECT id, author_name, author_pubkey, body_html, image_url, link_preview_json, topics, ts FROM messages WHERE room_id = ? ORDER BY ts DESC LIMIT ?'
        ).bind(roomId, limit).all();
        const history = (rows.results || []).reverse();
        return jsonResponse({ ok: true, room: roomId, messages: history });
      } catch (e) {
        return jsonResponse({ ok: false, error: 'storage_unavailable', messages: this.history.slice(-limit) }, 503);
      }
    }

    if (path === '/message' && request.method === 'POST') {
      try {
        const body = await readJson(request);
        const identity = String(body.author_pubkey || request.headers.get('x-pirchchat-identity') || '').slice(0, 128);
        if (identity && (await this.isBanned(identity))) {
          return jsonResponse({ ok: false, error: 'banned' }, 403);
        }
        const msg = await this.handlePost(body, request.headers.get('CF-Connecting-IP') || request.headers.get('x-pirchchat-identity') || 'anonymous');
        if (!msg) return jsonResponse({ ok: false, error: 'rate_limited' }, 429);
        return jsonResponse({ ok: true, id: msg.id, ts: msg.ts, message: msg });
      } catch (e) {
        return jsonResponse({ ok: false, error: e.status ? e.message : 'storage_unavailable' }, e.status || 503);
      }
    }

    if (path === '/pin' && request.method === 'POST') {
      try {
        const body = await readJson(request);
        if (!Number.isFinite(body.lat) || !Number.isFinite(body.lng) ||
            Math.abs(body.lat) > 90 || Math.abs(body.lng) > 180 ||
            (body.note != null && (typeof body.note !== 'string' || body.note.length > 500))) {
          return jsonResponse({ ok: false, error: 'invalid_pin' }, 400);
        }
        if (!(await this.allowMutation(request.headers.get('CF-Connecting-IP') || 'anonymous'))) return jsonResponse({ ok: false, error: 'rate_limited' }, 429);
        const id = crypto.randomUUID();
        const ts = Date.now();
        await this.env.DB.prepare(
          'INSERT INTO pinned_locations (id, pubkey, lat, lng, note, ts) VALUES (?, ?, ?, ?, ?, ?)'
        ).bind(id, String(body.pubkey || 'anon').slice(0, 128), body.lat, body.lng, body.note || '', ts).run();
        return jsonResponse({ ok: true, id });
      } catch (e) {
        return jsonResponse({ ok: false, error: e.status ? e.message : 'storage_unavailable' }, e.status || 503);
      }
    }

    if (path === '/pins' && request.method === 'GET') {
      try {
        const rows = await this.env.DB.prepare(
          'SELECT id, pubkey, lat, lng, note, ts FROM pinned_locations ORDER BY ts DESC LIMIT 200'
        ).all();
        return jsonResponse({ ok: true, pins: rows.results || [] });
      } catch (e) {
        return jsonResponse({ ok: false, error: 'storage_unavailable' }, 503);
      }
    }

    // ---- watch-together endpoints ----
    if (path === '/watch' && request.method === 'GET') {
      try {
        const row = await this.env.DB.prepare(
          'SELECT url, kind, name, by_name, by_pubkey, ts FROM watch_state WHERE room_id = ?'
        ).bind(roomId).first();
        return jsonResponse({ ok: true, state: row || null });
      } catch (e) {
        return jsonResponse({ ok: false, error: 'storage_unavailable' }, 503);
      }
    }

    if (path === '/watch' && request.method === 'POST') {
      try {
        const body = await readJson(request);
        if (body.stop !== true) publicWatchUrl(body.url);
        if (!(await this.allowMutation(request.headers.get('CF-Connecting-IP') || 'anonymous'))) return jsonResponse({ ok: false, error: 'rate_limited' }, 429);
        const stop = body.stop === true;
        if (stop) {
          // Clear watch state
          await this.env.DB.prepare(
            'DELETE FROM watch_state WHERE room_id = ?'
          ).bind(roomId).run();
          this.watchState = null;
          this.broadcast({ type: 'watch', state: null });
          return jsonResponse({ ok: true, stopped: true });
        }
        const url = publicWatchUrl(body.url);
        const kind = body.kind === 'hls' ? 'hls' : 'link';
        const name = String(body.name || 'Watch together').slice(0, 160);
        const { by_name, by_pubkey } = body;
        const identity = (by_name || by_pubkey || 'anon').toString().slice(0, 32);
        const ts = Date.now().toString();
        await this.env.DB.prepare(
          'INSERT OR REPLACE INTO watch_state (room_id, url, kind, name, by_name, by_pubkey, ts) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).bind(roomId, url, kind || 'hls', name || 'Watch together', identity, identity, ts).run();
        this.watchState = { url, kind: kind || 'hls', name: name || 'Watch together', by_name: identity, by_pubkey: identity, ts };
        this.broadcast({ type: 'watch', state: this.watchState });
        return jsonResponse({ ok: true, state: this.watchState });
      } catch (e) {
        return jsonResponse({ ok: false, error: e.status ? e.message : 'storage_unavailable' }, e.status || 503);
      }
    }

    return new Response('Not found', { status: 404 });
  }

  async handleWebSocket(request) {
    const upgrade = request.headers.get('upgrade');
    if (upgrade !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }
    // Hibernation-era caps: room total + per-IP, read from live sockets.
    const cap = this.sessionCapResponse(request);
    if (cap) return cap;
    await this.ensureStarted();
    const url = new URL(request.url);
    const identity = (url.searchParams.get('nick') || 'guest').slice(0, 32);
    const silent = url.searchParams.get('silent') === '1';
    const rateKey = request.headers.get('CF-Connecting-IP') || 'anonymous';
    const roomId = this.ctx.id.toString();
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    const sessionId = crypto.randomUUID();

    // Hibernation API. Calling accept() on the server socket would pin the
    // object in memory for the life of the socket and bill duration.
    server.serializeAttachment({
      sessionId,
      identity,
      rateKey,
      joinedAt: Date.now(),
      silent,
    });
    this.ctx.acceptWebSocket(server);
    const response = new Response(null, { status: 101, webSocket: client });

    // Silent sessions listen for unread badges only: no join/leave noise to
    // other users, no presence entry, no history payload.
    if (!silent) {
      this.broadcastPresence();
      try {
        this.history = await this.loadHistory();
        server.send(JSON.stringify({ type: 'history', room: roomId, messages: this.history }));
        this.broadcast({
          type: 'event',
          event: 'join',
          id: crypto.randomUUID(),
          room: roomId,
          identity,
          ts: Date.now(),
        });
      } catch (e) {}
    }
    return response;
  }

  async webSocketMessage(ws, raw) {
    const session = Object.assign({ ws }, attachmentOf(ws));
    try {
      await this.handleWsMessage(session, wsDataToString(raw));
    } catch (e) {
      try { ws.send(JSON.stringify({ type: 'error', error: 'message_not_saved' })); } catch (err) {}
    }
  }

  async webSocketClose(ws, code, reason, wasClean) {
    const att = attachmentOf(ws);
    try { ws.close(code || 1000, reason || 'Closed'); } catch (e) {}
    this.broadcastPresence(ws);
    try {
      this.broadcast({
        type: 'event',
        event: 'leave',
        id: crypto.randomUUID(),
        room: this.ctx.id.toString(),
        identity: att.identity || 'guest',
        ts: Date.now(),
      }, ws);
    } catch (e) {}
    void wasClean;
  }

  async webSocketError(ws, error) {
    // Close handling reports the departure. Do not schedule timers here;
    // a timer would keep the object awake.
    void ws;
    void error;
  }

  async handleWsMessage(session, raw) {
    if (typeof raw !== 'string' || new TextEncoder().encode(raw).byteLength > MAX_JSON_BYTES) {
      session.ws.send(JSON.stringify({ type: 'error', error: 'payload_too_large' }));
      return;
    }
    let data;
    try { data = JSON.parse(raw); } catch (e) { return; }
    if (!data || typeof data !== 'object') return;
    if (data.type !== 'message') return;
    // The ban list applies to every way of writing to a room. It used to be
    // consulted only on the REST path, so a banned member could post over
    // the socket and the message was stored and broadcast like any other.
    // The identity here is the one the socket claims, which is the same
    // value the REST path checks — the browser-generated network id, not a
    // signature. It is not proof of identity; it is the key the ban list
    // is written in.
    const claimed = String(data.author_pubkey || '').slice(0, 128);
    if (claimed && (await this.isBanned(claimed))) {
      session.ws.send(JSON.stringify({ type: 'error', error: 'banned' }));
      return;
    }
    const message = await this.handlePost({ ...data, author_name: session.identity }, session.rateKey);
    if (!message) session.ws.send(JSON.stringify({ type: 'error', error: 'rate_limited' }));
  }

  async loadRateWindow() {
    if (this.rateWindowLoaded) return;
    this.rateWindowLoaded = true;
    const storage = this.storageApi();
    if (!storage) return;
    try {
      const stored = await storage.get(RATE_WINDOW_KEY);
      if (!stored || typeof stored !== 'object') return;
      this.messageTimes = new Map(
        Object.entries(stored).map(([key, stamps]) => [key, Array.isArray(stamps) ? stamps.slice() : []])
      );
    } catch (e) {}
  }

  async saveRateWindow() {
    const storage = this.storageApi();
    if (!storage) return;
    const plain = {};
    for (const [key, stamps] of this.messageTimes) plain[key] = stamps.slice();
    try { await storage.put(RATE_WINDOW_KEY, plain); } catch (e) {}
  }

  // An attachment must live on our own CDN. The origin the reader reached
  // us on is the one the upload came back on, so the two must agree.
  isOwnCdnImage(value) {
    const v = String(value || '');
    if (v.startsWith('/cdn/uploads/')) return true;
    try {
      const u = new URL(v);
      if (u.protocol !== 'https:') return false;
      if (!u.pathname.startsWith('/cdn/uploads/')) return false;
      return Boolean(this.publicOrigin) && u.origin === this.publicOrigin;
    } catch (e) { return false; }
  }

  async handlePost(body, rateKey) {
    if (!body || typeof body !== 'object') throw Object.assign(new Error('invalid_message'), {status:400});
    const roomId = this.ctx.id.toString();
    const now = Date.now();

    const author = (body.author_name || '').toString().slice(0, 32) || 'guest';
    const pubkey = (body.author_pubkey || '').toString().slice(0, 128) || 'anon';

    rateKey = rateKey || pubkey;
    await this.loadRateWindow();
    for (const [key, entries] of this.messageTimes) {
      const fresh = entries.filter((t) => now - t < 60000);
      if (fresh.length === 0) this.messageTimes.delete(key);
      else if (fresh.length !== entries.length) this.messageTimes.set(key, fresh);
    }
    // Per-user rate limit (12/min per network ID — one spammer no longer
    // throttles the whole room). The window is in DO storage so a hibernation
    // wake does not hand the sender a fresh budget.
    let times = this.messageTimes.get(rateKey) || [];
    times = times.filter((t) => now - t < 60000);
    if (times.length >= RATE_LIMIT_PER_MIN) {
      this.messageTimes.set(rateKey, times);
      await this.saveRateWindow();
      return null;
    }
    times.push(now);
    this.messageTimes.set(rateKey, times);
    await this.saveRateWindow();
    const bodyHtml = sanitizeBody(body.body_html || body.body_text || '').slice(0, 4000);
    const imageUrl = body.image_url ? String(body.image_url).slice(0, 600) : '';
    const linkPreview = body.link_preview ? JSON.stringify(body.link_preview).slice(0, 4000) : '';
    const topics = (body.topics || '').toString().slice(0, 200);
    const id = crypto.randomUUID();
    const ts = now;

    if (!bodyHtml && !imageUrl) throw Object.assign(new Error('empty_message'), {status:400});
    if (imageUrl && !this.isOwnCdnImage(imageUrl)) {
      // An attachment must come from our own bucket. The old check only
      // looked at the path, so any host could be named — a reader's browser
      // would then fetch a stranger's server and hand it their IP address.
      throw Object.assign(new Error('invalid_image'), {status:400});
    }

    // Persist before acknowledgement or broadcast.
    await this.env.DB.prepare(
      'INSERT INTO messages (id, room_id, author_name, author_pubkey, body_html, image_url, link_preview_json, topics, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(id, roomId, author, pubkey, bodyHtml, imageUrl, linkPreview, topics, ts).run();

    const msg = { id, room: roomId, author_name: author, author_pubkey: pubkey, body_html: bodyHtml, image_url: imageUrl, link_preview_json: linkPreview, topics, ts };
    this.history.push(msg);
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
    this.broadcast({ type: 'message', message: msg });
    return msg;
  }

  // Storage-backed rate window, shared by the WS message path and the REST
  // pin/watch endpoints. Async because the window lives in DO storage so a
  // hibernation wake does not hand the sender a fresh budget.
  async allowMutation(rateKey) {
    const now = Date.now();
    await this.loadRateWindow();
    for (const [key, entries] of this.messageTimes) {
      const fresh = entries.filter((t) => now - t < 60000);
      if (fresh.length === 0) this.messageTimes.delete(key);
      else if (fresh.length !== entries.length) this.messageTimes.set(key, fresh);
    }
    let times = this.messageTimes.get(rateKey) || [];
    times = times.filter((t) => now - t < 60000);
    if (times.length >= RATE_LIMIT_PER_MIN) {
      this.messageTimes.set(rateKey, times);
      await this.saveRateWindow();
      return false;
    }
    times.push(now);
    this.messageTimes.set(rateKey, times);
    await this.saveRateWindow();
    return true;
  }

  // Moderation ban list. Cached per-instance for 30 s so message
  // rate doesn't translate to a D1 query per keystroke.
  async isBanned(pubkey) {
    if (!pubkey) return false;
    const now = Date.now();
    if (this._banCacheAt && now - this._banCacheAt < 30000 && this._banCache) {
      return this._banCache.has(pubkey);
    }
    try {
      const rows = await this.env.DB.prepare(
        'SELECT pubkey, expires_at FROM bans WHERE pubkey = ?'
      ).bind(pubkey).all();
      const active = (rows.results || []).some((r) => !r.expires_at || r.expires_at > now);
      if (!this._banCache) this._banCache = new Set();
      if (active) this._banCache.add(pubkey);
      this._banCacheAt = now;
      return active;
    } catch (e) {
      // Fail open: if the bans table isn't reachable, do not block messages.
      return false;
    }
  }

  broadcastPresence(except) {
    // Silent badge sockets are not members — only real sessions appear.
    // (allowMutation was superseded by the storage-backed rate window in
    // handlePost; its in-memory version is gone with the session array.)
    const members = this.openSockets(except)
      .map((ws) => attachmentOf(ws))
      .filter((att) => att && att.silent !== true)
      .map((att) => ({ nick: att.identity || 'guest', role: '' }));
    this.broadcast({ type: 'presence', members }, except);
  }

  broadcast(payload, except) {
    const data = JSON.stringify(payload);
    for (const ws of this.openSockets(except)) {
      try { ws.send(data); } catch (e) {}
    }
  }
}

function attachmentOf(ws) {
  if (!ws || typeof ws.deserializeAttachment !== 'function') return {};
  const value = ws.deserializeAttachment();
  if (!value || typeof value !== 'object') return {};
  return value;
}

function wsDataToString(raw) {
  if (typeof raw === 'string') return raw;
  if (raw instanceof ArrayBuffer) return new TextDecoder().decode(raw);
  if (ArrayBuffer.isView(raw)) return new TextDecoder().decode(raw);
  return '';
}

function jsonResponse(obj, status) {
  status = status || 200;
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
    },
  });
}
