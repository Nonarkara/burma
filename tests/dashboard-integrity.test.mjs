// Dashboard and map integrity — the parts a person only notices once
// something has already gone wrong.
//
// What this guards:
//   1. A transient status message must not destroy the permanent contents of
//      the status bar. The flash used to overwrite the item's text, which
//      took the connection LED and the basemap label element with it — and
//      the basemap name could then never be updated again.
//   2. A conflict zone is an area. The modal used to print one hard-coded
//      coordinate for every zone, which put the Deep South Security Belt a
//      thousand kilometres from where it is, under a label that read like a
//      survey point.
//   3. A layer button must not look pressed while its layer is off, and a
//      layer that ships pressed must actually be loaded on open.
//   4. The ASEAN news filter must be able to match a live story. It could
//      only ever match the demonstration corpus, so it always said "no
//      items".
//   5. The radio map marker must carry the fields the player reads, so it
//      shows the same place, genre and measurement date as the list row.
//   6. Two guide tabs must not share one key.
//   7. Rebuilding the TV panel must pause the players it removes.
//   8. Every new message must be checked for a mention, not only the last.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('..', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');
const dashboardJs = read('web/dashboard.js');
const chromeJs = read('web/chrome.js');
const dashboardHtml = read('web/dashboard.html');
const moduleUrl = (source) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const webJsFiles = fs.readdirSync(new URL('web/', root)).filter((f) => f.endsWith('.js')).sort();

// Pull one named function out of a browser script so the real source can be
// executed against a stub, instead of asserted about with a regex.
function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  if (start === -1) throw new Error('function not found: ' + name);
  let depth = 0, i = source.indexOf('{', start);
  const from = i;
  for (; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') { depth--; if (depth === 0) break; }
  }
  return source.slice(start, i + 1);
}

// ---------- 1. the status bar ----------

test('a status flash leaves the LED and the basemap label in place', () => {
  const led = { tagName: 'span', className: 'led' };
  const mapStatus = { tagName: 'span', id: 'mapStatus', textContent: 'Esri imagery · Asia', hidden: false };
  const mapFlash = { tagName: 'span', id: 'mapFlash', textContent: '', hidden: false };
  const byId = { mapStatus, mapFlash };
  const timers = [];
  const ctx = {
    document: { getElementById: (id) => byId[id] || null },
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: () => {},
    window: {},
  };
  vm.runInNewContext(
    extractFunction(dashboardJs, 'setStatusSlot')
    + extractFunction(dashboardJs, 'flashStatusbar')
    + '\nglobalThis.flash = flashStatusbar;', ctx);

  ctx.flash('Click on the map to drop a pin.');
  assert.equal(mapFlash.textContent, 'Click on the map to drop a pin.');
  // The permanent contents must survive the flash.
  assert.equal(mapStatus.textContent, 'Esri imagery · Asia');
  assert.equal(mapStatus.hidden, true, 'the label steps aside while the flash speaks');
  assert.ok(led, 'the LED element still exists in the page');

  // When the flash clears, the label comes back — with whatever text it
  // holds now, so a basemap change during the flash is not lost.
  mapStatus.textContent = 'Esri dark canvas · Esri';
  timers.forEach((fn) => fn());
  assert.equal(mapStatus.hidden, false);
  assert.equal(mapStatus.textContent, 'Esri dark canvas · Esri');
  assert.equal(mapFlash.textContent, '');
});

test('the flash is written into a slot of its own, never over the status item', () => {
  // The old pattern replaced the item's whole text content.
  assert.ok(!/sb\.textContent = text/.test(dashboardJs), 'dashboard.js must not write text into the status-bar item');
  assert.ok(!/sb\.textContent = text/.test(chromeJs), 'chrome.js must not write text into the status-bar item');
  assert.ok(/__pirchFlashStatus/.test(chromeJs), 'chrome.js must use the one owner of the flash');
  assert.ok(dashboardHtml.includes('id="mapFlash"'), 'the page needs a slot for the flash');
  // The LED and the label must be siblings of the slot, not its children.
  const item = dashboardHtml.match(/<span class="statusbar__item"><span class="led led--on"[^>]*><\/span><span id="mapStatus">[^<]*<\/span>(<span id="mapFlash"[^>]*><\/span>)?<\/span>/);
  assert.ok(item, 'the status bar must keep the LED, the label and the flash slot side by side');
});

test('no script may write text into the status-bar item itself', () => {
  // The item holds the LED and the basemap label. Assigning textContent to
  // it destroys both, and nothing puts them back. It happened twice: the
  // flash, and the media-probe failure notice. This guard catches the
  // third time.
  //
  // It reads every script in web/, not the two that were in the room when
  // the defect was found: a third writer could land in any file.
  const offenders = [];
  for (const file of webJsFiles) {
    const src = read('web/' + file);
    for (const anchor of ['.statusbar__item', '.led']) {
      let i = -1;
      while ((i = src.indexOf(anchor, i + 1)) !== -1) {
        const window = src.slice(i, i + 240);
        if (/textContent\s*=/.test(window)) {
          offenders.push(file + ': ' + window.split('\n').slice(0, 3).join(' ').trim());
        }
      }
    }
  }
  assert.equal(offenders.length, 0, 'the status-bar item must never be overwritten:\n' + offenders.join('\n'));
  assert.ok(webJsFiles.length >= 8, 'the guard must read every script in web/, saw ' + webJsFiles.join(', '));
});

test('a standing notice is not wiped by a flash that is still running', () => {
  // The flash restores whatever was in the slot when it ends. If a standing
  // notice arrived in the meantime, the restore put the old text back and
  // the notice was gone before anybody read it.
  const mapStatus = { id: 'mapStatus', textContent: 'Esri imagery · Asia', hidden: false };
  const mapFlash = { id: 'mapFlash', textContent: '', hidden: false };
  const byId = { mapStatus, mapFlash };
  const timers = [];
  const ctx = {
    document: { getElementById: (id) => byId[id] || null },
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: () => {},
    window: {},
  };
  vm.runInNewContext(
    extractFunction(dashboardJs, 'setStatusSlot')
    + extractFunction(dashboardJs, 'flashStatusbar')
    + extractFunction(dashboardJs, 'statusNotice')
    + '\nglobalThis.flash = flashStatusbar; globalThis.notice = statusNotice;', ctx);

  ctx.flash('Fetching USGS earthquakes…');
  // The standing notice arrives while the flash is still on screen.
  ctx.notice('Media probe failed — the TV list may be stale');
  timers.forEach((fn) => fn());

  assert.equal(mapFlash.textContent, 'Media probe failed — the TV list may be stale',
    'the notice must survive the end of the flash');
  assert.equal(mapStatus.hidden, true, 'the label stays aside while the slot speaks');
  assert.equal(mapStatus.textContent, 'Esri imagery · Asia', 'the label is never rewritten');
});

test('the basemap label element still exists after a flash, so it can be updated', () => {
  // setMapStyle writes into #mapStatus. If a flash had destroyed it, the
  // basemap name would freeze on whatever it said at the time.
  assert.ok(/const statusEl = \$\('#mapStatus'\)/.test(dashboardJs), 'the basemap label is still written by id');
  assert.ok(dashboardHtml.includes('id="mapStatus"'), 'the basemap label element exists');
});

// ---------- 2. conflict zones ----------

test('a conflict zone reports its own extent, not a fixed coordinate', () => {
  const geoJson = JSON.parse(read('web/data/conflict_zones.geojson'));
  const feature = geoJson.features.find((f) => f.properties.name === 'Deep South Security Belt');
  assert.ok(feature, 'the Deep South Security Belt must be in the data');

  let opened = null;
  const ctx = {
    window: { PirchAreaGeometry: null },
    openIncidentModal: (item) => { opened = item; },
    escapeHtml: (s) => String(s),
    Date,
  };
  // Load the real geometry helper, then the real modal builder.
  vm.runInNewContext(read('web/data/area-geometry.js'), ctx);
  vm.runInNewContext(extractFunction(dashboardJs, 'openConflictZoneModal'), ctx);

  ctx.openConflictZoneModal(feature.properties, feature.geometry);
  assert.ok(opened, 'the modal must open');
  const loc = opened.location;
  assert.ok(loc, 'the zone must carry its place');
  assert.equal(loc.lat, undefined, 'an area must not be printed as a survey point');
  assert.equal(loc.lng, undefined, 'an area must not be printed as a survey point');
  assert.ok(loc.area, 'the zone must carry its own bounds');

  // Those bounds must match the polygon that was clicked. GeoJSON orders a
  // coordinate as [longitude, latitude].
  const flat = JSON.stringify(feature.geometry.coordinates).match(/-?\d+\.\d+/g).map(Number);
  const lngs = flat.filter((_, i) => i % 2 === 0);
  const lats = flat.filter((_, i) => i % 2 === 1);
  assert.ok(Math.abs(loc.area.minLat - Math.min(...lats)) < 0.01, 'the latitude extent must come from the polygon');
  assert.ok(Math.abs(loc.area.maxLng - Math.max(...lngs)) < 0.01, 'the longitude extent must come from the polygon');
  assert.ok(!/16\.5/.test(dashboardJs), 'the hard-coded zone coordinate must be gone');
});

test('a zone with no usable geometry says nothing rather than guessing', () => {
  let opened = null;
  const ctx = { window: { PirchAreaGeometry: null }, openIncidentModal: (i) => { opened = i; }, escapeHtml: String, Date };
  vm.runInNewContext(read('web/data/area-geometry.js'), ctx);
  vm.runInNewContext(extractFunction(dashboardJs, 'openConflictZoneModal'), ctx);
  ctx.openConflictZoneModal({ name: 'Nowhere zone' }, null);
  assert.ok(opened.location, 'the place is still named');
  assert.equal(opened.location.area, undefined, 'no geometry means no invented area');
  assert.equal(opened.location.lat, undefined, 'no geometry means no invented point');
});

// ---------- 3. layer buttons ----------

test('a layer button does not look pressed while its layer is off', () => {
  const state = dashboardJs.match(/const state = \{[\s\S]*?\};/)[0];
  // The state keys are not a mechanical transform of the button names.
  const STATE_KEY = {
    borders: 'bordersLayerOn', news: 'newsLayerOn', support: 'supportLayerOn',
    diaspora: 'diasporaLayerOn', cities: 'citiesLayerOn', radio: 'radioLayerOn',
    tv: 'tvLayerOn', rain: 'rainLayerOn', himawari: 'himawariLayerOn',
    gpmrain: 'gpmRainLayerOn', viirsflood: 'viirsFloodLayerOn',
    nasa: 'nasaLayerOn', quakes: 'quakeLayerOn',
  };
  const buttons = dashboardHtml.match(/<button[^>]*data-layer-toggle="([a-z]+)"[^>]*>/g) || [];
  assert.ok(buttons.length >= 8, 'the toolbar has layer buttons');
  let checked = 0;
  for (const raw of buttons) {
    const name = /data-layer-toggle="([a-z]+)"/.exec(raw)[1];
    const key = STATE_KEY[name];
    if (!key) continue;
    const on = new RegExp(key + ':\\s*(true|false)').exec(state)[1] === 'true';
    const pressed = /class="[^"]*is-pressed/.test(raw);
    assert.equal(pressed, on, name + ': the button says ' + (pressed ? 'on' : 'off') +
      ' but the layer starts ' + (on ? 'on' : 'off'));
    checked++;
  }
  assert.ok(checked >= 8, 'every layer button was checked against its state');
});

test('a layer that ships pressed is actually loaded when the page opens', () => {
  const init = dashboardJs.split('DOMContentLoaded')[1] || '';
  assert.ok(/loadBordersData\(\);/.test(init),
    'the borders load at init, because the borders button ships pressed');
});

// ---------- 4. the region filters ----------

// One story, one bucket: mm (Myanmar), diaspora (the Thai side), asean
// (the wider bloc) or world (the rest). The rules are exercised through
// the real endpoint, so the code under test is the code that ships.
async function classify(title, description = 'Report.', region = 'all') {
  const dataUrl = moduleUrl(read('functions/data/news.js'));
  const briefsUrl = moduleUrl(read('functions/data/community-briefs.js'));
  const source = read('functions/api/news.js')
    .replace("'../data/news.js'", JSON.stringify(dataUrl))
    .replace("'../data/community-briefs.js'", JSON.stringify(briefsUrl));
  const { onRequestGet } = await import(moduleUrl(source));
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => String(url).includes('irrawaddy.com/feed')
      ? new Response('<rss><channel><item><title>' + title + '</title><link>https://irrawaddy.com/feed</link>' +
        '<pubDate>Thu, 22 Oct 2026 00:00:00 GMT</pubDate><description>' + description + '</description></item></channel></rss>', { status: 200 })
      : new Response('', { status: 503 });
    const body = await (await onRequestGet({
      request: new Request('https://site.test/api/news?region=' + region),
    })).json();
    return body;
  } finally { globalThis.fetch = original; }
}

test('a live story can be classified as ASEAN, so the filter is not dead', async () => {
  const body = await classify('Vietnam and Cambodia sign a new cross-border rail agreement', 'Regional trade story.', 'asean');
  assert.ok(body.items.length > 0, 'the ASEAN filter must be able to match a live story');
  assert.equal(body.items[0].region, 'asean');
});

test('a Thai-side story stays on the Thai side — not ASEAN, not world', async () => {
  // The bucket the product exists for. It must never be emptied by a rule
  // meant to fill another one: the first ASEAN rule moved every Thai
  // story into 'asean' and left the Thai side empty.
  const body = await classify('Thai police arrest two men in Mae Sot', 'A report from the border town.', 'diaspora');
  assert.ok(body.items.length > 0, 'the diaspora filter must match a Thai-side story');
  assert.equal(body.items[0].region, 'diaspora');
  assert.equal(body.items[0].location.country, 'TH', 'the story is placed in Thailand');
});

test('a Myanmar story stays Myanmar even when it names a neighbour', async () => {
  const body = await classify('Myanmar and Thailand discuss border trade with Laos', 'Report.');
  assert.equal(body.items[0].region, 'mm', 'a Myanmar story is not an ASEAN story');
});

test('a story that names the junta is a Myanmar story even when it names ASEAN', async () => {
  // The live wire carried this one: a story about Min Aung Hlaing that
  // mentioned ASEAN was filed as an ASEAN story, which is how the mm
  // bucket loses its own news.
  const body = await classify('မင်းအောင်လှိုင်၏ မိန့်ခွန်းစာ', 'အာဆီယံက သူ့အား ဖိတ်ကြားလာတော့မလားဟု မျှော်လင့်နေသည်။');
  assert.equal(body.items[0].region, 'mm', 'a story about the Myanmar junta is a Myanmar story');
});

// ---------- 5. the radio marker ----------

test('the radio marker carries the fields the player reads', () => {
  const map = dashboardJs.match(/radioStations = \(data\.radio \|\| \[\]\)[\s\S]*?\}\);/)[0];
  for (const field of ['nameMy', 'place', 'placeMy', 'genre', 'genreMy', 'status', 'checked']) {
    assert.ok(map.includes(field + ':'), 'the radio marker must carry ' + field);
  }
  // The player reads them.
  assert.ok(/mediaLabel\(s, 'place'\)/.test(dashboardJs), 'the player shows the place');
  assert.ok(/mediaLabel\(s, 'genre'\)/.test(dashboardJs), 'the player shows the genre');
  assert.ok(/s\.checked/.test(dashboardJs), 'the player shows the measurement date');
});

// ---------- 6. guide tabs ----------

test('no two guide tabs share a key', () => {
  const keys = [...dashboardHtml.matchAll(/data-guide="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(keys.length >= 8, 'the guide has several sections');
  assert.equal(new Set(keys).size, keys.length, 'two guide tabs share the key ' +
    keys.filter((k, i) => keys.indexOf(k) !== i).join(', '));
  // Both jobs views must still be reachable.
  assert.ok(keys.includes('jobs'), 'the job boards section must be reachable');
  assert.ok(keys.includes('jobs-cards'), 'the jobs guide cards must be reachable');
});

// ---------- 7. the TV panel ----------

test('rebuilding the TV panel pauses the players it removes', () => {
  const fn = extractFunction(dashboardJs, 'buildTvPanel');
  const pause = fn.indexOf('p.video.pause()');
  const clear = fn.indexOf("row.innerHTML = ''");
  assert.ok(pause !== -1, 'the player must be paused');
  assert.ok(clear !== -1, 'the row must still be cleared');
  assert.ok(pause < clear, 'the pause must come before the row is emptied');
  assert.ok(/querySelectorAll\('video'\)/.test(fn), 'any video left in the row must be paused too');
});

// ---------- 8. the mention beep ----------

test('every new message is checked for a mention, not only the last one', () => {
  const ctx = {
    window: {},
    beeped: [],
    Set,
    String,
  };
  ctx.beep = function () { ctx.beeped.push('beep'); };
  vm.runInNewContext(extractFunction(chromeJs, 'checkMentions'), ctx);

  const state = {
    currentRoom: 'bkk-burmese',
    identity: { name: 'Aye', network: 'user_me' },
    history: [
      { id: 'm1', author_pubkey: 'user_other', body_html: 'hello all' },
    ],
  };
  ctx.window.__pirchchatClient = { state };

  // First pass: the history is the baseline, nothing beeps.
  ctx.checkMentions();
  assert.equal(ctx.beeped.length, 0, 'messages that were already there must not beep');

  // Two messages land inside one polling window. Only the earlier one
  // mentions the reader — the later one does not.
  state.history.push({ id: 'm2', author_pubkey: 'user_other', body_html: 'hey Aye can you look at this' });
  state.history.push({ id: 'm3', author_pubkey: 'user_other', body_html: 'nevermind' });
  ctx.checkMentions();
  assert.equal(ctx.beeped.length, 1, 'the earlier mention must not be missed');
});
