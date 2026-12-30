// Keep the trend refresh separate from the digest's public room post.
import { BROADCAST_KEY, refreshBroadcasts } from './broadcasts.js';
import chat from './index.js';
import { KEY, refresh } from './gdelt.js';
import seed from '../../functions/data/trends-seed.js';
export { ChatRoomDO, RateLimiterDO } from './index.js';

export default {
  async scheduled(controller, env, ctx) {
    if (controller.cron === '0 23 * * *') return chat.scheduled(controller, env, ctx);
    if (controller.cron === '*/5 * * * *') {
      ctx.waitUntil(refreshBroadcasts(env.UPLOADS, controller.scheduledTime));
    }
    if (controller.cron === '*/5 * * * *' || controller.cron === '25 5,11,17,23 * * *') {
      ctx.waitUntil(refresh(env.UPLOADS, seed, Date.now(), fetch, controller.scheduledTime)
        .then(result => { if (!result.skipped) console.log('[trends]', result); }));
    }
  },
  async fetch(request, env, ctx) {
    if (request.method === 'GET' && new URL(request.url).pathname === '/api/broadcast-checks') {
      const snapshot = await env.UPLOADS.get(BROADCAST_KEY);
      return Response.json(snapshot ? await snapshot.json() : { directory: [], pending: true },
        { headers: { 'cache-control': 'no-store' } });
    }
    if (request.method !== 'GET' || new URL(request.url).pathname !== '/api/trends')
      return chat.fetch(request, env, ctx);
    try {
      const data = await env.UPLOADS.get(KEY);
      return Response.json(data ? await data.json() : { archive: seed }, {
        headers: { 'cache-control': 'public, max-age=300' },
      });
    } catch {
      return Response.json({ archive: seed, storageUnavailable: true });
    }
  },
};
