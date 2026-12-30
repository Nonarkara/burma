// Readers never wait on GDELT or initiate a refresh. The Worker cron publishes
// daily aggregate percentages and the build contains a verified cold start.
import seed from '../data/trends-seed.js';

const DAY = 86400000;
export function chooseTrend(snapshot, now = Date.now()) {
  const today = new Date(now).toISOString().slice(0, 10);
  for (const [kind, data, origin] of [
    ['doc', snapshot?.doc, 'worker'],
    ['events', snapshot?.archive, 'worker'],
    ['events', seed, 'build'],
  ]) {
    const rows = data?.series;
    if (!Array.isArray(rows) || rows.length < 2 || rows.length > 14) continue;
    if (rows.some((p,i) => !p || !/^\d{4}-\d\d-\d\d$/.test(p.date) ||
        !Number.isFinite(Date.parse(p.date)) || !Number.isFinite(p.value) || p.value < 0 || p.value > 100 ||
        (i && Date.parse(p.date) - Date.parse(rows[i-1].date) !== DAY))) continue;
    const through = rows.at(-1).date;
    const age = (Date.parse(today) - Date.parse(through)) / DAY;
    if (age < 0 || age > (kind === 'doc' ? 2 : 7)) continue;
    return {
      ok: true, kind, source: kind === 'doc' ? 'GDELT DOC 2.0' : 'GDELT 1.0 Events',
      metric: kind === 'doc' ? 'Myanmar share of global news coverage (%)'
        : 'Share of distinct event source URLs reporting an event in Myanmar (%)',
      spanDays: rows.length, through, updatedAt: data.updatedAt, stale: age > 1,
      fallback: kind !== 'doc', origin, series: rows,
    };
  }
  return { ok: false, error: 'no_recent_timeline' };
}

export async function onRequestGet() {
  let snapshot;
  try {
    const response = await fetch('https://pirchchat-chat.drnon.workers.dev/api/trends', {
      signal: AbortSignal.timeout(1800),
    });
    if (response.ok) snapshot = await response.json();
  } catch { /* use the dated build snapshot, subject to the same expiry */ }
  return Response.json(chooseTrend(snapshot), { headers: {
    'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300, s-maxage=600',
  } });
}
