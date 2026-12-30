// GDELT 1.0 daily single-file ZIP exports, 58 tab-separated columns.
// https://data.gdeltproject.org/documentation/GDELT-Data_Format_Codebook.pdf
// Count distinct source URLs, never retain individual records. ActionGeo uses
// FIPS BM (Myanmar), not ISO MM. This series is distinct from DOC TimelineVol.
export const DAY = 86400000;
export const iso = time => new Date(time).toISOString().slice(0, 10);
export const archiveUrl = date => 'https://data.gdeltproject.org/events/' + date.replaceAll('-', '') + '.export.CSV.zip';
export const DOC = 'https://api.gdeltproject.org/api/v2/doc/doc?query=Myanmar&mode=timelinevol&timespan=14d&format=json';

export async function aggregate(bytes, date) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = i => view.getUint16(i, true);
  const u32 = i => view.getUint32(i, true);
  const start = 30 + u16(26) + u16(28);
  const end = start + u32(18);
  const filename = new TextDecoder().decode(bytes.subarray(30, 30 + u16(26)));
  if (u32(0) !== 0x04034b50 || u16(8) !== 8 || u32(22) > 100000000 ||
      end > bytes.length || !archiveUrl(date).endsWith('/' + filename + '.zip')) throw Error('Invalid GDELT archive');
  // Wrap the raw DEFLATE member in gzip so workerd checks the ZIP CRC and
  // length and decompresses incrementally, without buffering the full CSV.
  const gzip = new Blob([new Uint8Array([31,139,8,0,0,0,0,0,0,3]), bytes.subarray(start,end),
    bytes.subarray(14,18), bytes.subarray(22,26)]);
  const stream = gzip.stream().pipeThrough(new DecompressionStream('gzip'));
  const decoder = new TextDecoder();
  const all = new Set(), myanmar = new Set();
  let tail = '', size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > u32(22)) throw Error('Invalid GDELT size');
    const rows = (tail + decoder.decode(chunk, { stream: true })).split('\n');
    tail = rows.pop();
    for (const row of rows) {
      // The final seven columns start at ActionGeo_CountryCode.
      const fields = row.split('\t');
      if (fields.length !== 58) continue;
      const url = fields[57].trim();
      if (!url) continue;
      all.add(url);
      if (fields[51] === 'BM') myanmar.add(url);
    }
  }
  if (tail.trim() || size !== u32(22) || !all.size) throw Error('Incomplete GDELT archive');
  return { date, articles: myanmar.size, total: all.size, value: 100 * myanmar.size / all.size };
}

// Isolated from uploads/ (the only public CDN prefix). The cron is the
// sole writer. Failed refreshes leave the last complete series intact.
export const KEY = 'aggregates/gdelt/v1.json';
export function parseTimeline(payload, now) {
  const rows = payload?.timeline?.[0]?.data;
  if (!Array.isArray(rows) || rows.length < 2) throw Error('no_timeline');
  const series = rows.map(({ date, value }) => {
    const day = String(date).slice(0, 8).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
    if (iso(Date.parse(day)) !== day || !Number.isFinite(value) || value < 0 || value > 100)
      throw Error('invalid_timeline');
    return { date: day, value };
  });
  if (series.some((r,i) => i && Date.parse(r.date) - Date.parse(series[i-1].date) !== DAY) ||
      series.at(-1).date > iso(now) || series.at(-1).date < iso(now - 2 * DAY)) throw Error('invalid_range');
  return { updatedAt: new Date(now).toISOString(), series: series.slice(-14) };
}

// Six-hour windows start at 05:25, 11:25, 17:25 and 23:25 UTC.
// Recheck the saved slot so a missed trigger never costs an entire window.
const interval = 6 * 3600000;
const offset = (5 * 60 + 25) * 60000;
export function slotStart(now) {
  return Math.floor((now - offset) / interval) * interval + offset;
}

export async function refresh(bucket, seed, now = Date.now(), request = fetch, scheduledTime = null) {
  const previous = await bucket.get(KEY);
  const state = previous ? await previous.json() : { archive: seed };
  const slot = slotStart(scheduledTime ?? now);
  if (scheduledTime !== null && (Date.parse(state.schedule?.slot) >= slot ||
      Date.parse(state.retryAfter) > now)) return { skipped: true };
  try {
    const res = await request(DOC, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw Error('http_' + res.status);
    const text = await res.text();
    if (/^please limit/i.test(text.trim())) throw Error('rate_limited');
    state.doc = parseTimeline(JSON.parse(text), now);
    state.docError = null;
  } catch (error) {
    state.docError = /^(http_\d+|rate_limited|no_timeline|invalid_range|invalid_timeline)$/.test(error.message)
      ? error.message : 'unavailable';
  }
  state.checkedAt = new Date(now).toISOString();
  // Do not mark an incomplete job successful. Bound retries if the
  // archive host is unavailable or an invocation is interrupted.
  if (scheduledTime !== null) state.retryAfter = new Date(now + 30 * 60000).toISOString();
  await bucket.put(KEY, JSON.stringify(state));

  // Keep the fallback warm even on a day the primary endpoint answers.
  // Limit catch-up to two files per invocation. Never join unlike metrics.
  // Revalidate the bundled last day once on the first automatic refresh.
  // This verifies decompression and storage even when today's export is pending.
  let recheck = scheduledTime !== null && !state.schedule && state.archive.series.at(-1).date === iso(now - DAY);
  for (let i = 0; i < 2; i++) {
    const series = state.archive.series;
    const date = recheck ? series.at(-1).date : iso(Math.max(Date.parse(series.at(-1).date) + DAY, now - 14 * DAY));
    if (date >= iso(now)) break;
    const res = await request(archiveUrl(date), { signal: AbortSignal.timeout(90000) });
    if (res.status === 404 && !recheck) break; // yesterday's file is still being published
    if (!res.ok || Number(res.headers.get('content-length')) > 16000000) throw Error('archive_unavailable');
    const point = await aggregate(new Uint8Array(await res.arrayBuffer()), date);
    recheck = false;
    const recent = series.filter(p => p.date >= iso(now - 14 * DAY) && p.date < date);
    state.archive = { updatedAt: new Date(now).toISOString(), series: [...recent, point].slice(-14) };
    await bucket.put(KEY, JSON.stringify(state));
  }
  if (scheduledTime !== null) {
    state.schedule = {
      slot: new Date(slot).toISOString(),
      triggeredAt: new Date(scheduledTime).toISOString(),
      completedAt: new Date().toISOString(),
    };
    delete state.retryAfter;
    await bucket.put(KEY, JSON.stringify(state));
  }
  return { docError: state.docError, through: state.archive.series.at(-1).date };
}
