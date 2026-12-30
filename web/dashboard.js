// Pirchchat — dashboard.js
// Modules: identity, mobile tabs, map (Esri + RainViewer + city markers),
// news (with Dr Non digest + source chips + topic tags), chat rooms (with
// topic sub-tabs + image attachments + URL preview cards), modal,
// clock. Persists identity + recent image to localStorage.

(function () {
'use strict';

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

const escapeHtml = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const timeNow = () => {
  const d = new Date();
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
};

const timeNowICT = () => {
  const d = new Date();
  return d.toLocaleString('en-GB', {
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Asia/Bangkok',
  }) + ' ICT';
};

const ago = (iso) => {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const diff = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (diff < 1) return 'just now';
  if (diff < 60) return diff + ' min ago';
  const h = Math.floor(diff / 60);
  if (h < 24) return h + ' h ago';
  return Math.floor(h / 24) + ' d ago';
};

const debounce = (fn, ms) => {
  let t = null;
  return function (...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(null, args), ms);
  };
};

// =====================================================
// IDENTITY
// =====================================================

const IDENTITY_KEY = 'pirchchat.identity';
// "Browse without a name" is a decision, not a transient dismissal. It is
// remembered on this browser so the gate does not ask again on every reload.
const IDENTITY_SKIP_KEY = 'pirchchat.identitySkipped';

const CITIES = [
  { name: 'Yangon',     lat: 16.8409, lng: 96.1735, country: 'MM', pop: '5.3M', note: 'Commercial capital' },
  { name: 'Mandalay',   lat: 21.9747, lng: 96.0839, country: 'MM', pop: '1.7M', note: 'Cultural capital' },
  { name: 'Naypyidaw',  lat: 19.7633, lng: 96.0785, country: 'MM', pop: '0.9M', note: 'Administrative capital' },
  { name: 'Monywa',     lat: 22.1083, lng: 95.1354, country: 'MM', pop: '0.4M', note: 'Sagaing Region' },
  { name: 'Pathein',    lat: 16.7833, lng: 94.7333, country: 'MM', pop: '0.3M', note: 'Delta capital' },
  { name: 'Bagan',      lat: 21.1717, lng: 94.8583, country: 'MM', pop: '—',    note: 'Heritage zone' },
  { name: 'Myitkyina',  lat: 25.3867, lng: 97.395,  country: 'MM', pop: '0.3M', note: 'Kachin State' },
  { name: 'Taunggyi',   lat: 20.7825, lng: 97.0367, country: 'MM', pop: '0.3M', note: 'Shan State' },
  { name: 'Tachileik',  lat: 20.4531, lng: 99.879,  country: 'MM', pop: '0.05M', note: 'Thai border' },
  { name: 'Myanaung',   lat: 21.3,    lng: 96.5,   country: 'MM', pop: '—',    note: 'Ayeyarwaddy Region' },
  { name: 'Meikhtila',  lat: 20.8667, lng: 95.8667, country: 'MM', pop: '0.2M', note: 'Mandalay Region' },
  { name: 'Mae Sot',    lat: 16.7456, lng: 98.5473, country: 'TH', pop: '0.05M', note: 'Myanmar border · west' },
  { name: 'Mae Sai',    lat: 20.4267, lng: 99.8817, country: 'TH', pop: '0.02M', note: 'Myanmar border · north' },
  { name: 'Chiang Mai', lat: 18.7883, lng: 98.9853, country: 'TH', pop: '0.13M', note: 'Northern diaspora hub' },
  { name: 'Chiang Rai', lat: 19.9105, lng: 99.8406, country: 'TH', pop: '0.07M', note: 'Northern trade gateway' },
  { name: 'Bangkok',    lat: 13.7563, lng: 100.5018, country: 'TH', pop: '10.5M', note: 'Diaspora capital' },
];

// Hand-curated Burmese TV channels. Streams largely link out to source pages
// because public embed feeds are intermittent; the marker is the catalog, not
// the playback. Sources are real, up-to-date at compile time.
const BURMESE_TV = [
  { name: 'Mizzima TV',          lat: 16.8409, lng: 96.1735, place: 'Yangon',       kind: 'news',     href: 'https://mizzimaburmese.com/', note: 'Burmese-language news · social' },
  { name: 'DVB TV',              lat: 16.8409, lng: 96.1735, place: 'Yangon',       kind: 'news',     href: 'https://www.dvb.no/',          note: 'Democratic Voice of Burma' },
  { name: 'BBC Burmese',        lat: 51.5074, lng: -0.1278, place: 'London',      kind: 'news',     href: 'https://www.bbc.com/burmese',   note: 'BBC News Burmese — London' },
  { name: 'The Irrawaddy',       lat: 16.8409, lng: 96.1735, place: 'Yangon',       kind: 'news',     href: 'https://www.irrawaddy.com/',   note: 'Independent reporting' },
  { name: 'Khit Thit Media',     lat: 16.8409, lng: 96.1735, place: 'Yangon',       kind: 'news',     href: 'https://www.facebook.com/khitthitmedia', note: 'Khit Thit Facebook live' },
  { name: 'Frontier Myanmar',    lat: 16.8409, lng: 96.1735, place: 'Yangon',       kind: 'news',     href: 'https://frontiermyanmar.net/', note: 'Independent Burmese reporting' },
  { name: 'DMRTV',               lat: 19.7633, lng: 96.0785, place: 'Naypyidaw',    kind: 'news',     href: 'https://www.youtube.com/@DMRTV',           note: 'YouTube channel' },
  { name: '4.5 News Channel',    lat: 16.8409, lng: 96.1735, place: 'Yangon',       kind: 'news',     href: 'https://www.youtube.com/@4dot5news',       note: 'YouTube news' },
  { name: 'People Channel',      lat: 16.8409, lng: 96.1735, place: 'Yangon',       kind: 'culture',  href: 'https://www.youtube.com/@PeopleChannel',  note: 'YouTube general' },
  { name: 'Cherry TV',           lat: 16.8409, lng: 96.1735, place: 'Yangon',       kind: 'culture',  href: 'https://akiyaresearch.com/cherryfm/', note: 'Lifestyle + music' },
];

let radioStations = [];
let radioMarkers = [];
let tvMarkers = [];

// ===== MEDIA — TV and radio =====
//
// Both lists come from /api/stations: a Pages Function that probes every
// stream and reports what actually answered, with the date it ran. The
// browser never calls a third-party radio index — that host is flaky, and it
// would leak the visitor's IP on every page load. Nothing here claims a
// stream works without a measurement behind it.

const STATIONS_API = '/api/stations';
let mediaCatalogue = null;

function mediaText(en, my) {
  return window.__pirchLang === 'en' ? en : my;
}

function mediaLabel(s, field) {
  const myKey = field + 'My';
  const en = s[field] || '';
  const my = s[myKey] || '';
  return (window.__pirchLang === 'en' ? (en || my) : (my || en));
}

async function loadMediaCatalogue() {
  const row = document.getElementById('tvpanelRow');
  const list = document.getElementById('radioList');
  try {
    const r = await fetch(STATIONS_API, { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error('http ' + r.status);
    // Pages answers an unknown /api/* path with the app shell: HTTP 200 and
    // an HTML body. Checking the status alone would swallow that, so the
    // content type is checked too.
    const ctype = (r.headers.get('content-type') || '').toLowerCase();
    if (!ctype.includes('application/json')) throw new Error('not json: ' + (ctype || 'no content-type'));
    const data = await r.json();
    if (!data || !Array.isArray(data.radio) || !Array.isArray(data.tv)) {
      throw new Error('unexpected payload shape');
    }
    mediaCatalogue = data;
    statusNotice('');
    buildTvPanel();
    renderRadio(data);
    radioStations = (data.radio || [])
      .filter((s) => s.playable && s.url)
      .map((s) => ({
        id: s.id,
        name: s.name,
        nameMy: s.nameMy || '',
        url: s.url,
        codec: s.codec || '',
        bitrate: s.bitrate || 0,
        geo: s.geo || null,
        country: 'MM',
        homepage: s.watch || '',
        // The map marker opens the same player as the list row, so it needs
        // the same fields. Without them the marker showed the English name,
        // no place, no genre and no measurement date — while the row beside
        // it showed all four.
        place: s.place || '',
        placeMy: s.placeMy || '',
        genre: s.genre || '',
        genreMy: s.genreMy || '',
        status: s.status || '',
        checked: s.checked || '',
      }));
    if (state.radioLayerOn) renderRadioMarkers();
  } catch (e) {
    const msg = 'Media list unavailable — /api/stations did not answer.';
    if (row) {
      row.innerHTML = '<p class="mediapanel__empty">' + escapeHtml(msg) +
        ' <a href="/api/stations" target="_blank" rel="noopener">Retry the probe ↗</a></p>';
    }
    if (list) list.innerHTML = '<p class="mediapanel__empty">' + escapeHtml(msg) + '</p>';
    // The standing notice goes in the flash slot. Writing it into the
    // status-bar item itself would destroy the connection LED and the
    // basemap label — and nothing would put them back.
    statusNotice(msg);
  }
}

function renderRadioList(stations) {
  const list = document.getElementById('radioList');
  if (!list) return;
  list.innerHTML = '';
  if (!stations.length) {
    list.innerHTML = '<p class="mediapanel__empty">No radio stations measured yet.</p>';
    return;
  }
  stations.forEach((s) => {
    const row = document.createElement('div');
    row.className = 'radio__row';
    row.setAttribute('data-radio-id', s.id);

    // Playability follows the recorded verdict and the presence of a stream,
    // never the edge probe alone: some hosts refuse datacentre ranges and
    // still play fine from a home connection (Cherry FM is the known case).
    const playable = Boolean(s.playable && s.url);
    const confirmed = s.edgeProbe === 'live';
    const statusClass = confirmed ? 'radio__status--live' :
      (playable || s.edgeProbe === 'portal' ? 'radio__status--portal' : 'radio__status--down');
    const statusText = confirmed ? mediaText('LIVE', 'တိုက်ရိုက်') :
      playable ? mediaText('Try audio', 'စမ်းနားထောင်ရန်') :
      s.edgeProbe === 'portal' ? mediaText('Website', 'ဝက်ဘ်ဆိုက်') : mediaText('Unconfirmed', 'မသေချာပါ');

    const nameHtml = s.watch
      ? '<a href="' + escapeHtml(s.watch) + '" target="_blank" rel="noopener">' + escapeHtml(mediaLabel(s, 'name')) + '</a>'
      : escapeHtml(mediaLabel(s, 'name'));

    row.title = s.note || '';
    row.innerHTML =
      (playable ? '<button type="button" class="radio__play" aria-label="' + escapeHtml(mediaLabel(s, 'name')) +
        '" data-radio-play="' + escapeHtml(s.id) + '">▶</button>' :
        s.watch ? '<a class="radio__play" target="_blank" rel="noopener noreferrer" aria-label="' +
          escapeHtml(mediaLabel(s, 'name')) + '" href="' + escapeHtml(s.watch) + '">↗</a>' : '') +
      '<span class="radio__name">' + nameHtml + '</span>' +
      '<span class="radio__place">' + escapeHtml(mediaLabel(s, 'place')) + '</span>' +
      '<span class="radio__genre">' + escapeHtml(mediaLabel(s, 'genre')) + '</span>' +
      '<span class="radio__spacer"></span>' +
      '<span class="radio__status ' + statusClass + '">' + escapeHtml(statusText) + '</span>';

    list.appendChild(row);
  });

  list.querySelectorAll('[data-radio-play]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-radio-play');
      const s = stations.find((x) => x.id === id);
      if (s) playStation(s, btn);
    });
  });
}

function renderRadio(data) {
  renderRadioList(data.radio || []);
  renderRadioGap(data);
  renderRadioNote(data);
}

// Unverified legacy names are kept for transparency, without dead links.
function renderRadioGap(data) {
  const list = document.getElementById('radioList');
  const missing = data.unreachable || [];
  if (!list || !missing.length) return;
  const group = document.createElement('div');
  group.className = 'radio__gap';
  group.innerHTML = '<p class="radio__gaphead">' +
    mediaText('No verified direct stream', 'အတည်ပြုထားသော တိုက်ရိုက်ထုတ်လွှင့်မှု မရှိပါ') + '</p>' +
    missing.map(m => '<div class="radio__gaprow">' + escapeHtml(m.name) + '</div>').join('');
  list.appendChild(group);
}

function renderRadioNote(data) {
  const note = document.getElementById('radioNote');
  if (!note) return;
  const live = data.radio.filter(s => s.edgeProbe === 'live').length;
  note.textContent = mediaText(live + ' radio streams confirmed', 'ရေဒီယို ' + live + ' ခု အတည်ပြုပြီး') +
    ' · ' + data.checkedAt.slice(0, 10);
}

function playStation(s, btn) {
  const audio = document.getElementById('audioEl');
  const now = document.getElementById('radioNow');
  const name = document.getElementById('radioNowName');
  const meta = document.getElementById('radioNowMeta');
  if (!audio || !now || !name || !meta) return;
  if (!s.url) return;

  const wasSame = audio.src && audio.src.indexOf(s.url) !== -1;
  if (wasSame && !audio.paused) {
    stopRadio();
    return;
  }

  now.hidden = false;
  name.textContent = mediaLabel(s, 'name');
  meta.textContent = [
    mediaLabel(s, 'place'),
    mediaLabel(s, 'genre'),
    s.codec,
    s.bitrate ? s.bitrate + 'kbps' : '',
    s.edgeProbe === 'live' ? s.checked : '',
  ].filter(Boolean).join(' · ');

  audio.src = s.url;
  audio.play().catch((error) => {
    if (error.name === 'AbortError' || audio.src !== s.url) return;
    meta.textContent = error.name === 'NotAllowedError'
      ? mediaText('Press play below.', 'အောက်ရှိ ဖွင့်ရန်ခလုတ်ကို နှိပ်ပါ။')
      : mediaText('Audio unavailable on this network.', 'ဤကွန်ရက်တွင် နားထောင်၍ မရပါ။');
    if (s.watch || s.homepage) {
      const link = document.createElement('a');
      link.href = s.watch || s.homepage;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = mediaText('Open channel', 'ချန်နယ်ဖွင့်ရန်');
      meta.append(' ', link);
    }
  });

  document.querySelectorAll('.radio__play').forEach((b) => b.classList.remove('is-playing'));
  if (btn) btn.classList.add('is-playing');
}

function stopRadio() {
  const audio = document.getElementById('audioEl');
  const now = document.getElementById('radioNow');
  if (audio) { try { audio.pause(); audio.src = ''; } catch (e) {} }
  if (now) now.hidden = true;
  document.querySelectorAll('.radio__play').forEach((b) => b.classList.remove('is-playing'));
}

function setMediaTab(tab) {
  const name = tab === 'radio' ? 'radio' : 'tv';
  $$('.mediapanel__tab').forEach((b) => {
    const on = b.getAttribute('data-media-tab') === name;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const tvPane = document.getElementById('tvPane');
  const radioPane = document.getElementById('radioPane');
  if (tvPane) tvPane.hidden = name !== 'tv';
  if (radioPane) radioPane.hidden = name !== 'radio';
  const filters = document.getElementById('tvpanelFilters');
  const muteAll = document.getElementById('tvpanelMuteAll');
  const unmuteAll = document.getElementById('tvpanelUnmuteAll');
  if (filters) filters.hidden = name !== 'tv';
  if (muteAll) muteAll.hidden = name !== 'tv';
  if (unmuteAll) unmuteAll.hidden = name !== 'tv';
}

function toggleRadio() {
  state.radioLayerOn = !state.radioLayerOn;
  $$('.toolbar__btn[data-layer-toggle="radio"]').forEach((b) => b.classList.toggle('is-pressed', state.radioLayerOn));
  renderRadioMarkers();
}

function renderRadioMarkers() {
  if (!map) return;
  radioMarkers.forEach((m) => { try { m.remove(); } catch (e) {} });
  radioMarkers = [];
  if (!state.radioLayerOn) return;
  radioStations.forEach((s) => {
    let lat = s.geo && s.geo.lat;
    let lng = s.geo && s.geo.lng;
    if (!lat || !lng) {
      const fromName = pickCityCoordFromName(s.name);
      if (fromName) { lat = fromName.lat; lng = fromName.lng; }
    }
    if (!lat || !lng) return;
    const el = document.createElement('div');
    el.className = 'pirch-marker pirch-marker--radio';
    el.title = s.name + (s.codec ? ' · ' + s.codec : '') + (s.bitrate ? ' · ' + s.bitrate + 'kbps' : '') + (s.geo ? '' : ' · position approximate');
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      playStation(s, null);
    });
    const m = new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(map);
    radioMarkers.push(m);
  });
}

function pickCityCoordFromName(name) {
  const n = (name || '').toLowerCase();
  if (n.includes('mandalay')) return CITIES.find((c) => c.name === 'Mandalay');
  if (n.includes('yangon')) return CITIES.find((c) => c.name === 'Yangon');
  if (n.includes('naypyidaw') || n.includes('pyinmana')) return CITIES.find((c) => c.name === 'Naypyidaw');
  if (n.includes('myitkyina')) return CITIES.find((c) => c.name === 'Myitkyina');
  if (n.includes('taunggyi')) return CITIES.find((c) => c.name === 'Taunggyi');
  return null;
}

function toggleTv() {
  state.tvLayerOn = !state.tvLayerOn;
  $$('.toolbar__btn[data-layer-toggle="tv"]').forEach((b) => b.classList.toggle('is-pressed', state.tvLayerOn));
  renderTvMarkers();
}

function renderTvMarkers() {
  if (!map) return;
  tvMarkers.forEach((m) => { try { m.remove(); } catch (e) {} });
  tvMarkers = [];
  if (!state.tvLayerOn) return;
  BURMESE_TV.forEach((tv) => {
    if (typeof tv.lat !== 'number') return;
    const el = document.createElement('div');
    el.className = 'pirch-marker pirch-marker--tv';
    el.title = tv.name + (tv.kind ? ' · ' + tv.kind : '');
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      openTvModal(tv);
    });
    const m = new maplibregl.Marker({ element: el }).setLngLat([tv.lng, tv.lat]).addTo(map);
    tvMarkers.push(m);
  });
}

function openTvModal(tv) {
  const modal = $('#incidentModal');
  const titleEl = $('#incidentTitle');
  const bodyEl = $('#incidentBody');
  if (!modal || !titleEl || !bodyEl) return;
  titleEl.textContent = tv.name;
  bodyEl.innerHTML =
    '<h3>' + escapeHtml(tv.name) + '</h3>' +
    '<p><em>' + escapeHtml(tv.note) + '</em></p>' +
    '<p>Map marker: ' + escapeHtml(tv.place) + '. The marker shows the publisher’s city; it is not a stream origin.</p>' +
    '<p style="margin-top:12px"><a href="' + escapeHtml(tv.href) + '" target="_blank" rel="noopener">Open source channel ↗</a></p>' +
    '<div class="modal__meta">' +
      '<div>Kind: ' + escapeHtml(tv.kind || '') + '</div>' +
      '<div>Live embed runs in the TV panel at the bottom of the map. This modal opens the source page.</div>' +
    '</div>';
  modal.hidden = false;
}

// ===== Live TV panel — one real inline stream + honest watch-links =====
//
// The channel list lives in the measured catalogue (functions/data/stations.js)
// and arrives with /api/stations, so every card knows whether its stream
// answered a probe and on what date. A channel whose host is unreachable is
// shown as a portal link with the reason, never as a player that will fail.
//
// What we learned Sept 2026: YouTube's /embed/live_stream endpoint needs a
// numeric channel ID (not an @handle) AND the owner must allow embedding —
// most Burmese news channels disallow it, so iframes render dead. Instead:
//   - DVB TV and Thai PBS ASEAN play INLINE via their own public HLS.
//   - Every other channel gets a Watch card that opens its live page in a
//     new tab. Invented @handles do not resolve; these were measured.

let tvPlayers = [];

function filterTvCategory(cat) {
  state.tvCategoryFilter = cat || 'all';
  $$('.tvpanel__filter-btn').forEach((b) => b.classList.toggle('is-active', (b.dataset.tvFilter || 'all') === state.tvCategoryFilter));
  buildTvPanel();
}

function buildTvPanel() {
  const row = document.getElementById('tvpanelRow');
  if (!row) return;

  // Destroy previous Hls instances to free memory and decoders
  (tvPlayers || []).forEach((p) => {
    try {
      // Pause before detaching. On the native-HLS path there is no hls
      // instance to destroy, so the element kept playing its audio after
      // the card was removed — a channel you could still hear but not see.
      if (p.video) p.video.pause();
      if (p.hls) p.hls.destroy();
    } catch (e) {}
  });
  tvPlayers = [];
  // The row is emptied wholesale, so any player still inside it would go on
  // playing with nothing on screen.
  row.querySelectorAll('video').forEach((v) => { try { v.pause(); } catch (e) {} });
  row.innerHTML = '';

  if (!mediaCatalogue) {
    row.innerHTML = '<p class="mediapanel__empty">Checking the streams…</p>';
    return;
  }

  let list = mediaCatalogue.tv || [];
  const cat = (state.tvCategoryFilter || 'all').toLowerCase();
  if (cat !== 'all') {
    list = list.filter((ch) => (ch.category || '').toLowerCase() === cat);
  }
  if (!list.length) {
    row.innerHTML = '<p class="mediapanel__empty">No channel in this filter.</p>';
    return;
  }

  // Low-end phones: 10 simultaneous HLS buffers blow the data budget.
  // Auto-attach the first 3; the rest wait for a tap.
  const isSmall = window.innerWidth < 900;
  const httpsPage = location.protocol === 'https:';
  let attached = 0;

  list.forEach((ch) => {
    const card = document.createElement('div');
    card.className = 'tv-card';
    card.id = 'tv-card-' + ch.id;

    // Mixed content: an http:// stream never plays on an https page. Render
    // it as a watch card instead of a dead player.
    const playable = ch.playable && ch.url && !(httpsPage && ch.url.startsWith('http:'));

    if (playable) {
      const lazy = isSmall && attached >= 3;
      if (!lazy) attached++;
      card.innerHTML =
        '<header class="tv-card__bar">' +
          '<span class="dot dot--muted" aria-hidden="true"></span>' +
          '<span class="tv-card__name" title="' + escapeHtml(ch.name + ' · ' + (ch.note || '')) + '">' + escapeHtml(mediaLabel(ch, 'name')) + '</span>' +
          '<span class="tv-card__probe" title="' + escapeHtml('Probe result: ' + (ch.edgeDetail || ch.status || 'unknown') + ' · checked ' + (ch.checked || '—')) + '">' +
            escapeHtml(ch.edgeProbe === 'live' ? mediaText('LIVE', 'တိုက်ရိုက်') : mediaText('Try', 'စမ်းရန်')) +
          '</span>' +
          '<button type="button" class="tv-card__mute" data-mute-for="' + escapeHtml(ch.id) + '">Unmute</button>' +
        '</header>' +
        '<div class="tv-card__frame">' +
          '<video controls preload="metadata" playsinline style="position:absolute;inset:0;width:100%;height:100%;background:#000;object-fit:contain"></video>' +
          '<div class="tv-card__fallback" style="display:none">Connecting stream…</div>' +
        '</div>';
      row.appendChild(card);

      const video = card.querySelector('video');
      const share = document.createElement('button');
      share.type = 'button';
      share.className = 'tv-card__watch-together';
      share.dataset.room = ch.id;
      share.textContent = mediaText('Watch together', 'အတူကြည့်ရန်');
      card.appendChild(share);
      const fb = card.querySelector('.tv-card__fallback');
      const muteBtn = card.querySelector('.tv-card__mute');

      const attach = () => {
        video.muted = true; // start muted for browser autoplay policies
        const dotEl = card.querySelector('.tv-card__bar .dot');
        if (dotEl) dotEl.className = 'dot dot--muted';
        let hlsInstance = null;
        if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = ch.url;
          video.addEventListener('playing', () => {
            const dotEl2 = card.querySelector('.tv-card__bar .dot');
            if (dotEl2) dotEl2.className = 'dot dot--live';
          }, { once: true });
          video.play().catch(() => {});
        } else if (window.Hls && window.Hls.isSupported()) {
        hlsInstance = new window.Hls({ maxBufferLength: 15, enableWorker: true });
        hlsInstance.loadSource(ch.url);
        hlsInstance.attachMedia(video);
        hlsInstance.on(window.Hls.Events.MANIFEST_PARSED, () => {
          if (dotEl) dotEl.className = 'dot dot--live';
          video.play().catch(() => {});
        });
        hlsInstance.on(window.Hls.Events.ERROR, (_, data) => {
          if (data && data.fatal) {
            if (dotEl) dotEl.className = 'dot dot--muted';
            if (fb) {
              fb.style.display = 'block';
              fb.innerHTML = 'Stream standby · <a href="' + escapeHtml(ch.watch) + '" target="_blank" rel="noopener">portal ↗</a>';
            }
            switch (data.type) {
              case window.Hls.ErrorTypes.NETWORK_ERROR:
                hlsInstance.startLoad();
                break;
              case window.Hls.ErrorTypes.MEDIA_ERROR:
                hlsInstance.recoverMediaError();
                break;
              default:
                hlsInstance.destroy();
                break;
            }
          }
        });
        } else if (fb) {
          fb.style.display = 'block';
          fb.innerHTML = 'HLS unsupported · <a href="' + escapeHtml(ch.watch) + '" target="_blank" rel="noopener">portal ↗</a>';
        }
        const existing = tvPlayers.find((p) => p.id === ch.id);
        if (existing) existing.hls = hlsInstance;
        else tvPlayers.push({ id: ch.id, video, hls: hlsInstance, ch });
      };

      if (lazy) {
        fb.style.display = 'flex';
        fb.innerHTML = 'Tap to load — saves data<br><a href="' + escapeHtml(ch.watch) + '" target="_blank" rel="noopener">portal ↗</a>';
        card.addEventListener('click', () => {
          fb.style.display = 'none';
          attach();
        }, { once: true });
      } else {
        attach();
      }

      if (muteBtn) {
        muteBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          video.muted = !video.muted;
          muteBtn.textContent = video.muted ? 'Unmute' : 'Mute';
          if (!video.muted) video.play().catch(() => {});
        });
      }
    } else {
      const confirmed = ch.edgeProbe === 'portal';
      const label = confirmed && ch.noteMy ? mediaLabel(ch, 'note') :
        mediaText('Open channel', 'ချန်နယ်ဖွင့်ရန်');
      card.innerHTML =
        '<header class="tv-card__bar">' +
          '<span class="dot dot--muted" aria-hidden="true"></span>' +
          '<span class="tv-card__name">' + escapeHtml(mediaLabel(ch, 'name')) + '</span>' +
        '</header>' +
        '<div class="tv-card__watch">' +
          '<p>' + (confirmed ? escapeHtml(new URL(ch.watch).hostname) :
            mediaText('Access unconfirmed', 'ဝင်ရောက်နိုင်မှု မသေချာပါ')) + '</p>' +
          '<a class="tv-card__go" href="' + escapeHtml(ch.watch) +
          '" target="_blank" rel="noopener noreferrer">' + escapeHtml(label) + ' ↗</a>' +
        '</div>';
      row.appendChild(card);
    }
  });

  const muteAll = document.getElementById('tvpanelMuteAll');
  if (muteAll) {
    muteAll.onclick = () => {
      tvPlayers.forEach((p) => {
        if (p.video) {
          p.video.muted = true;
          const btn = document.querySelector(`[data-mute-for="${p.id}"]`);
          if (btn) btn.textContent = 'Unmute';
        }
      });
    };
  }
  const togetherBtns = document.querySelectorAll('.tv-card__watch-together');
  if (togetherBtns.length > 0) {
    togetherBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const channel = list.find((ch) => ch.id === btn.dataset.room);
        if (!channel || !window.__pirchchatClient) return;
        // The catalogue's stream field is `url`; `watch` is the broadcaster's
        // own page, which cannot be watched together. Sharing that page used
        // to be refused by the server, so every card failed.
        const stream = channel.url || '';
        if (!stream) {
          flashStatusbar('No public stream for ' + (channel.name || 'this channel') +
            ' — open the broadcaster\'s page instead.');
          return;
        }
        window.__pirchchatClient.watchTogether(stream, channel.name);
      });
    });
  }

  const unmuteAll = document.getElementById('tvpanelUnmuteAll');
  if (unmuteAll) {
    unmuteAll.onclick = () => {
      tvPlayers.forEach((p) => {
        if (p.video) {
          p.video.muted = false;
          p.video.play().catch(() => {});
          const btn = document.querySelector(`[data-mute-for="${p.id}"]`);
          if (btn) btn.textContent = 'Mute';
        }
      });
    };
  }
}

// Chat status indicator — surface the WS connection state in the status bar.
function startChatStatusIndicator() {
  const statusEl = document.getElementById('chatStatus');
  const ledEl = document.getElementById('chatLed');
  const membersEl = document.getElementById('chatMembers');
  if (!statusEl) return;

  // Poll window.__pirchchatClient every 2s for WS state and member count.
  setInterval(() => {
    const client = window.__pirchchatClient;
    const conn = client && client.state;
    if (conn && conn.ws && conn.ws.readyState === 1) {
      statusEl.textContent = 'Chat · live · ' + (conn.currentRoom || '—');
      statusEl.style.color = 'var(--positive)';
      if (ledEl) ledEl.className = 'led led--on';
    } else {
      statusEl.textContent = 'Chat · reconnecting…';
      statusEl.style.color = 'var(--ink-muted)';
      if (ledEl) ledEl.className = 'led';
    }
  }, 2000);
}

const ROOMS = {
  'monastic-youth': {
    title: '#monastic-youth',
    topic: 'Monastic education, novice monks, transitioning out, Burmese diaspora in Mae Sot and Chiang Mai. Open to anyone passing through.',
    topic_my: 'ဘုန်းတော်ကြီးကျောင်း ပညာရေး၊ သာမဏေ၊ အသွင်ကူးပြောင်းရေး၊ မဲဆောက်နှင့် ချင်းမိုင် မြန်မာများ။ လူတိုင်း ဝင်ရောက်နိုင်သည်။',
    members: [
      { nick: 'aung_myo', op: true },
      { nick: 'nilar' },
      { nick: 'kyaw_zin' },
      { nick: 'thazin', voice: true },
      { nick: 'min_thu' },
      { nick: 'phyo', away: true },
      { nick: 'htun', away: true },
    ],
    seed: [
      { ts: '14:18', nick: 'aung_myo', op: true, topic: 'learning', body_html: '<span lang="my">မင်္ဂလာပါ</span> — wellcome for new here.' },
      { ts: '14:19', nick: 'nilar', topic: 'sharing', body_html: '<span lang="my">ကျေးဇူးတင်ပါတယ်</span>. ma nyunt paw lar?' },
      { ts: '14:20', nick: 'aung_myo', op: true, topic: 'learning', body_html: '<span lang="my">မြန်မာပြည်က လာတာလား။ စာရေးတတ်လား</span>?' },
      { ts: '14:21', nick: 'nilar', topic: 'sharing', body_html: '<span lang="my">မန္တလေးကပါ။ ရွှေတောင်ကြား</span>.' },
      { ts: '14:22', nick: 'kyaw_zin', topic: 'ideas', body_html: 'does the Mae Sot monastery accept people without thamanya yet?' },
      { ts: '14:24', nick: 'aung_myo', op: true, topic: 'learning', body_html: '<span lang="my">သာမဏယာ မလိုအပ်ဘူး</span> — but you do need thadowint.' },
      { ts: '14:31', nick: 'thazin', voice: true, topic: 'housing', body_html: 'hi brothers. <span lang="my">ပျော်ရွှင်စရာ</span> — looking for roommate in Chiang Mai, can split ฿3500/month.' },
      { ts: '14:33', nick: 'kyaw_zin', topic: 'housing', body_html: 'PM sent. <span lang="my">နေရပါတယ်</span>.' },
      { ts: '14:40', nick: 'aung_myo', op: true, topic: 'sharing', body_html: 'reminder: please use Bur-Myan where you can.' },
      { type: 'mode', body_html: 'aung_myo sets +m (moderated)' },
      { ts: '14:55', nick: 'min_thu', topic: 'ideas', body_html: '<span lang="my">မင်္ဂလာပါ</span>. today bkk immigration patrol at 11. ok?' },
      // Seeded operator-DM copy is a social-engineering vector for this audience — keep it honest.
      { ts: '14:58', nick: 'aung_myo', op: true, topic: 'sharing', body_html: 'if your visa is expiring in 30 days — ask here in the channel. someone will point you to the official desk. no broker, no money.' },
    ],
  },
  'bkk-burmese': {
    title: '#bkk-burmese',
    topic: 'Bangkok diaspora. Housing, paperwork, food, work, school, language. Burmese-first.',
    topic_my: 'ဘန်ကောက် မြန်မာများ။ အိုးအိမ်၊ စာရွက်၊ အစားအသောက်၊ အလုပ်၊ ကျောင်း။ မြန်မာစကား အရင်။',
    members: [
      { nick: 'admin', op: true },
      { nick: 'yamin' },
      { nick: 'thiri' },
      { nick: 'aung_khant' },
      { nick: 'su_myat' },
    ],
    seed: [
      { ts: '09:12', nick: 'admin', op: true, topic: 'sharing', body_html: '<span lang="my">မင်္ဂလာပါ</span> — channel for BKK.' },
      { ts: '09:14', nick: 'yamin', topic: 'housing', body_html: 'clinic near Khlong Toei open late?' },
      { ts: '09:15', nick: 'thiri', topic: 'housing', body_html: 'KMUTT Bang Na — open until 21:00. walk-in ok.' },
      { ts: '09:20', nick: 'aung_khant', topic: 'sharing', body_html: '<span lang="my">ကျေးဇူးပါ</span>.' },
    ],
  },
  'cm-burmese': {
    title: '#cm-burmese',
    topic: 'Chiang Mai diaspora. Lanna, language exchange, weekend meetups.',
    topic_my: 'ချင်းမိုင် မြန်မာများ။ ဘာသာစကား လဲလှယ်ရေး၊ ရုံးသွင် တွေ့ဆုံရေး။',
    members: [
      { nick: 'admin', op: true },
      { nick: 'thazin', voice: true },
      { nick: 'htun' },
      { nick: 'may' },
    ],
    seed: [
      { ts: '11:02', nick: 'thazin', voice: true, topic: 'activities', body_html: 'Saturday meetup at Tha Pae Gate 16:00. noodle walk.' },
      { ts: '11:04', nick: 'htun', topic: 'learning', body_html: 'bringing my sister, she is new to CM.' },
      { ts: '11:05', nick: 'may', topic: 'activities', body_html: 'see you there.' },
    ],
  },
  'digest-today': {
    title: '#digest-today',
    topic: 'Today\'s Burmese-language news digest. Auto-posted 06:00 ICT. Discussion welcome.',
    topic_my: 'ယနေ့ မြန်မာဘာသာ သတင်းအကျဉ်းချုပ်။ နေ့တိုင်း ၀၆:၀၀ ICT။ ဆွေးနွေးကြည့်ပါ။',
    members: [
      { nick: 'digest-bot', op: true, status: '@bot' },
      { nick: 'aung_myo' },
      { nick: 'thiri' },
      { nick: 'min_thu' },
    ],
    seed: [
      { ts: '06:00', type: 'topic', body_html: 'Today digest: 28 items across MM / diaspora / ASEAN / world. <span lang="my">ယနေ့ သတင်းအကျဉ်းချုပ်</span>.' },
      { ts: '06:00', nick: 'digest-bot', op: true, topic: 'sharing', body_html: 'Open the news pane on the right or click any item to fly on the map.' },
    ],
  },
  'listening-club': {
    title: '#listening-club',
    topic: 'What people are saying across Burmese-language sources. Surfaced trends only.',
    topic_my: 'မြန်မာဘာသာ အရင်းအမြစ်များတွင် လူများ ဘာပြောနေကြသလဲ။ ပေါ်လာသော လမ်းကြောင်းများသာ။',
    members: [
      { nick: 'listening-bot', op: true, status: '@bot' },
      { nick: 'thiri' },
      { nick: 'kyaw_zin' },
    ],
    seed: [
      { ts: '08:00', type: 'topic', body_html: 'Surface 3 not yet shipping. Today is a placeholder.' },
      { ts: '08:00', nick: 'listening-bot', op: true, topic: 'sharing', body_html: 'The map on the left is the prototype. — listening-club' },
    ],
  },
};

window.__pirchRooms = ROOMS;
window.__pirchCities = CITIES;

const state = {
  identity: null,
  news: [],
  communityBriefs: [],
  newsFilterRegion: 'all',
  newsSourceFilter: null,
  newsLayerOn: true,
  supportLayerOn: false,
  supportMarkers: [],
  diasporaLayerOn: false,
  diasporaMarkers: [],
  deskFilter: 'all',
  citiesLayerOn: false,
  radioLayerOn: true,
  tvLayerOn: true,
  rainLayerOn: true,
  rooms: ROOMS,
  currentRoom: 'monastic-youth',
  chatTopic: 'all',
  userPins: [],
  addPinMode: false,
  activeTab: 'map',
  nasaLayerOn: false,
  quakeLayerOn: false,
  bordersLayerOn: true,
  himawariLayerOn: false,
  gpmRainLayerOn: false,
  viirsFloodLayerOn: false,
  tvCategoryFilter: 'all',
  frontierGateMarkers: [],
  wxPick: false,
  quakeMarkers: [],
  citiesMarkers: [],
  citySourceId: null,
  rainSourceId: null,
  mapStyleKey: 'satellite',
  rainTileUrl: null,
  sourceChipsBuilt: false,
};

// =====================================================
// IDENTITY
// =====================================================

function getStoredIdentity() {
  try {
    const v = localStorage.getItem(IDENTITY_KEY);
    return v ? JSON.parse(v) : null;
  } catch (e) {
    return null;
  }
}

function saveIdentity(identity) {
  try { localStorage.setItem(IDENTITY_KEY, JSON.stringify(identity)); }
  catch (e) { /* ignore */ }
}

function showIdentityModal() {
  const modal = $('#identityModal');
  if (modal) modal.hidden = false;
  const nameInput = $('#identityName');
  if (nameInput) setTimeout(() => nameInput.focus(), 50);
}

function identitySkipped() {
  try { return localStorage.getItem(IDENTITY_SKIP_KEY) === '1'; }
  catch (e) { return false; }
}

function rememberIdentitySkip() {
  try { localStorage.setItem(IDENTITY_SKIP_KEY, '1'); } catch (e) {}
}

function forgetIdentitySkip() {
  try { localStorage.removeItem(IDENTITY_SKIP_KEY); } catch (e) {}
}

function hideIdentityModal() {
  const modal = $('#identityModal');
  if (modal) modal.hidden = true;
}

function applyIdentity(identity) {
  state.identity = identity;
  const label = $('#chatUserLabel');
  if (label) label.textContent = identity.name + ' · unverified nickname';
}

// =====================================================
// MOBILE TABS
// =====================================================

function setActiveTab(name) {
  state.activeTab = name;
  document.body.setAttribute('data-tab', name);
  $$('.tabs-top__btn').forEach((b) => {
    b.classList.toggle('tabs-top__btn--active', b.dataset.tab === name);
    b.setAttribute('aria-selected', String(b.dataset.tab === name));
  });
  if (name === 'map' && map) requestAnimationFrame(() => map.resize());
}

window.__pirchSetActiveTab = setActiveTab;

// =====================================================
// MAP
// =====================================================

// Esri World Dark Gray Canvas (from FloodDash) provides a balanced, high-contrast
// slate background for markers and vector layers without Carto's pitch-black void.
// Both Dark and Satellite basemaps are paired with Esri's boundary/places reference overlays.
const MAP_STYLES = {
  satellite: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  streets:   'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
  dark:      'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
  light:     'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
};

const MAP_REF_STYLES = {
  satellite: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
  dark:      'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
};

const MAP_ATTRIBUTIONS = {
  satellite: 'Esri World Imagery & Places',
  streets:   'Esri World Street Map',
  dark:      'Esri Dark Gray Canvas · © OpenStreetMap',
  light:     'Esri World Topo Map',
};

// Bangkok date for GIBS daily products (midnight rollover, no stale tiles)
function bangkokDate(offsetDays = 0) {
  const d = new Date(Date.now() + 7 * 3600_000 - offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

const GIBS_BEST = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';

let map;
let newsMarkers = [];

function initMap() {
  const isDark = state.mapStyleKey === 'dark';
  const isSat = state.mapStyleKey === 'satellite';

  map = new maplibregl.Map({
    container: 'map',
    style: {
      version: 8,
      sources: {
        basemap: {
          type: 'raster',
          tiles: [MAP_STYLES[state.mapStyleKey]],
          tileSize: 256,
          attribution: MAP_ATTRIBUTIONS[state.mapStyleKey],
          maxzoom: 19,
        },
        'basemap-ref': {
          type: 'raster',
          tiles: [MAP_REF_STYLES[state.mapStyleKey] || MAP_REF_STYLES.satellite],
          tileSize: 256,
          maxzoom: 19,
        },
      },
      layers: [
        { id: 'basemap', type: 'raster', source: 'basemap' },
        {
          id: 'basemap-ref',
          type: 'raster',
          source: 'basemap-ref',
          layout: { visibility: (isSat || isDark) ? 'visible' : 'none' },
          paint: { 'raster-opacity': isDark ? 0.9 : 0.85 },
        },
      ],
    },
    center: [96.16, 21.0],
    zoom: 5,
    minZoom: 3,
    maxZoom: 15,
    attributionControl: false,
  });

  try { window.__pirchMap = map; } catch (e) {}
  map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: false }), 'top-right');
  new ResizeObserver(() => map.resize()).observe(document.getElementById('map'));
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
  map.on('move', syncMapStatus);
  map.on('zoom', syncMapStatus);


  map.on('click', (e) => {
    if (state.wxPick) {
      state.wxPick = false;
      $$('.toolbar__btn[data-action="wx"]').forEach((b) => b.classList.remove('is-pressed'));
      map.getCanvas().style.cursor = '';
      fetchWeather(e.lngLat.lat, e.lngLat.lng);
      return;
    }
    if (!state.addPinMode) return;
    state.addPinMode = false;
    map.getCanvas().style.cursor = '';
    const pin = {
      id: 'pin-' + Date.now(),
      kind: 'user-pin',
      title_en: 'Manual pin',
      body_en: 'Dropped at ' + e.lngLat.lat.toFixed(4) + ', ' + e.lngLat.lng.toFixed(4),
      location: { lat: e.lngLat.lat, lng: e.lngLat.lng, place: 'manual' },
      region: 'manual', ts: new Date().toISOString(), source: 'manual', sourceLabel: 'You',
    };
    state.userPins.push(pin);
    refreshMarkers();
  });
}

async function loadRainTiles() {
  try {
    const r = await fetch('https://api.rainviewer.com/public/weather-maps.json');
    if (!r.ok) throw new Error('rainviewer http ' + r.status);
    const j = await r.json();
    const host = j.host;
    const path = j && j.rain && j.rain.nowcast && j.rain.nowcast[0] && j.rain.nowcast[0].path;
    if (!host || !path) throw new Error('no rain tiles');
    state.rainTileUrl = host + path + '/256/{z}/{x}/{y}/2/1_1.png';
  } catch (e) {
    state.rainTileUrl = null;
  }
}

function setMapStyle(key) {
  if (!map || !MAP_STYLES[key]) return;
  state.mapStyleKey = key;
  const src = map.getSource('basemap');
  if (src) src.setTiles([MAP_STYLES[key]]);

  const refSrc = map.getSource('basemap-ref');
  const refUrl = MAP_REF_STYLES[key];
  if (refSrc && refUrl) {
    refSrc.setTiles([refUrl]);
    if (map.getLayer('basemap-ref')) {
      map.setLayoutProperty('basemap-ref', 'visibility', 'visible');
      map.setPaintProperty('basemap-ref', 'raster-opacity', key === 'dark' ? 0.9 : 0.85);
    }
  } else if (map.getLayer('basemap-ref')) {
    map.setLayoutProperty('basemap-ref', 'visibility', 'none');
  }

  $$('.toolbar__btn[data-layer]').forEach((b) => b.classList.toggle('is-pressed', b.dataset.layer === key));
  const labels = { satellite: 'Esri imagery', streets: 'Esri streets', dark: 'Esri dark canvas', light: 'Esri topo' };
  const statusEl = $('#mapStatus');
  if (statusEl) statusEl.textContent = (labels[key] || key) + ' · ' + (MAP_ATTRIBUTIONS[key] || '');
}

function toggleRain() {
  state.rainLayerOn = !state.rainLayerOn;
  $$('.toolbar__btn[data-layer-toggle="rain"]').forEach((b) => b.classList.toggle('is-pressed', state.rainLayerOn));
  refreshRain();
}

function refreshRain() {
  if (!map) return;
  if (state.rainLayerOn && state.rainTileUrl) {
    if (!map.getSource('rain')) {
      map.addSource('rain', { type: 'raster', tiles: [state.rainTileUrl], tileSize: 256, attribution: 'RainViewer' });
      map.addLayer({ id: 'rain', type: 'raster', source: 'rain', paint: { 'raster-opacity': 0.65 } });
    } else {
      map.setLayoutProperty('rain', 'visibility', 'visible');
    }
  } else {
    if (map.getLayer('rain')) map.setLayoutProperty('rain', 'visibility', 'none');
  }
}

// ---------- Space Observation Layers (from FloodDash) ----------

function toggleHimawari() {
  state.himawariLayerOn = !state.himawariLayerOn;
  $$('.toolbar__btn[data-layer-toggle="himawari"]').forEach((b) => b.classList.toggle('is-pressed', state.himawariLayerOn));
  if (!map) return;
  const dateStr = bangkokDate(0);
  const tiles = [`${GIBS_BEST}/Himawari_AHI_Band13_Clean_Infrared/default/${dateStr}/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png`];
  if (state.himawariLayerOn) {
    if (!map.getSource('himawari')) {
      map.addSource('himawari', { type: 'raster', tiles, tileSize: 256, maxzoom: 6, attribution: 'JAXA/JMA Himawari-9' });
      const before = map.getLayer('rain') ? 'rain' : (map.getLayer('borders-line') ? 'borders-line' : undefined);
      map.addLayer({ id: 'himawari', type: 'raster', source: 'himawari', paint: { 'raster-opacity': 0.72 } }, before);
    } else {
      map.getSource('himawari').setTiles(tiles);
      map.setLayoutProperty('himawari', 'visibility', 'visible');
    }
    flashStatusbar('Himawari-9 Clean IR (10-min storm cloud tops) · JAXA/JMA · ' + dateStr);
  } else if (map.getLayer('himawari')) {
    map.setLayoutProperty('himawari', 'visibility', 'none');
  }
}

function toggleGpmRain() {
  state.gpmRainLayerOn = !state.gpmRainLayerOn;
  $$('.toolbar__btn[data-layer-toggle="gpmrain"]').forEach((b) => b.classList.toggle('is-pressed', state.gpmRainLayerOn));
  if (!map) return;
  const dateStr = bangkokDate(0);
  const tiles = [`${GIBS_BEST}/IMERG_Precipitation_Rate_30min/default/${dateStr}/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png`];
  if (state.gpmRainLayerOn) {
    if (!map.getSource('gpmrain')) {
      map.addSource('gpmrain', { type: 'raster', tiles, tileSize: 256, maxzoom: 6, attribution: 'JAXA/NASA GPM IMERG' });
      const before = map.getLayer('rain') ? 'rain' : (map.getLayer('borders-line') ? 'borders-line' : undefined);
      map.addLayer({ id: 'gpmrain', type: 'raster', source: 'gpmrain', paint: { 'raster-opacity': 0.65 } }, before);
    } else {
      map.getSource('gpmrain').setTiles(tiles);
      map.setLayoutProperty('gpmrain', 'visibility', 'visible');
    }
    flashStatusbar('GPM IMERG Space Rain rate · JAXA/NASA · ' + dateStr);
  } else if (map.getLayer('gpmrain')) {
    map.setLayoutProperty('gpmrain', 'visibility', 'none');
  }
}

function toggleViirsFlood() {
  state.viirsFloodLayerOn = !state.viirsFloodLayerOn;
  $$('.toolbar__btn[data-layer-toggle="viirsflood"]').forEach((b) => b.classList.toggle('is-pressed', state.viirsFloodLayerOn));
  if (!map) return;
  const dateStr = bangkokDate(1);
  const tiles = [`${GIBS_BEST}/VIIRS_Combined_Flood_1-Day/default/${dateStr}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.png`];
  if (state.viirsFloodLayerOn) {
    if (!map.getSource('viirsflood')) {
      map.addSource('viirsflood', { type: 'raster', tiles, tileSize: 256, maxzoom: 9, attribution: 'NASA VIIRS Flood' });
      const before = map.getLayer('rain') ? 'rain' : (map.getLayer('borders-line') ? 'borders-line' : undefined);
      map.addLayer({ id: 'viirsflood', type: 'raster', source: 'viirsflood', paint: { 'raster-opacity': 0.75 } }, before);
    } else {
      map.getSource('viirsflood').setTiles(tiles);
      map.setLayoutProperty('viirsflood', 'visibility', 'visible');
    }
    flashStatusbar('NASA VIIRS 1-day satellite flood composite · ' + dateStr);
  } else if (map.getLayer('viirsflood')) {
    map.setLayoutProperty('viirsflood', 'visibility', 'none');
  }
}

function toggleNasa() {
  state.nasaLayerOn = !state.nasaLayerOn;
  $$('.toolbar__btn[data-layer-toggle="nasa"]').forEach((b) => b.classList.toggle('is-pressed', state.nasaLayerOn));
  if (!map) return;
  if (state.nasaLayerOn) {
    const dateStr = bangkokDate(1);
    const tiles = [`${GIBS_BEST}/MODIS_Terra_CorrectedReflectance_TrueColor/default/${dateStr}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`];
    if (!map.getSource('nasa')) {
      map.addSource('nasa', { type: 'raster', tiles, tileSize: 256, maxzoom: 9, attribution: 'NASA GIBS / MODIS Terra' });
      const before = map.getLayer('rain') ? 'rain' : undefined;
      map.addLayer({ id: 'nasa', type: 'raster', source: 'nasa', paint: { 'raster-opacity': 0.95 } }, before);
    } else {
      map.getSource('nasa').setTiles(tiles);
      map.setLayoutProperty('nasa', 'visibility', 'visible');
    }
    flashStatusbar('NASA Terra true-color · ' + dateStr + ' · JAXA Himawari + FIRMS under Layers menu.');
  } else if (map.getLayer('nasa')) {
    map.setLayoutProperty('nasa', 'visibility', 'none');
  }
}

function toggleCities() {
  state.citiesLayerOn = !state.citiesLayerOn;
  $$('.toolbar__btn[data-layer-toggle="cities"]').forEach((b) => b.classList.toggle('is-pressed', state.citiesLayerOn));
  renderCities();
}

// ---------- Borders & Frontier Gates (from Global Politics) ----------

async function loadBordersData() {
  if (!map) return;
  try {
    const [bordersRes, conflictRes, gatesRes] = await Promise.all([
      fetch('data/region_borders.geojson').then((r) => r.json()),
      fetch('data/conflict_zones.geojson').then((r) => r.json()),
      fetch('data/frontier_gates.geojson').then((r) => r.json()),
    ]);

    // 1. National sovereign borders
    if (!map.getSource('region-borders')) {
      map.addSource('region-borders', { type: 'geojson', data: bordersRes });
      map.addLayer({
        id: 'borders-glow',
        type: 'line',
        source: 'region-borders',
        paint: {
          'line-color': '#d4a017',
          'line-width': 4,
          'line-opacity': 0.35,
          'line-blur': 2,
        },
      });
      map.addLayer({
        id: 'borders-line',
        type: 'line',
        source: 'region-borders',
        paint: {
          'line-color': '#d4a017',
          'line-width': 2,
          'line-opacity': 0.95,
        },
      });
    }

    // 2. Conflict / Frontier corridors
    if (!map.getSource('conflict-zones')) {
      map.addSource('conflict-zones', { type: 'geojson', data: conflictRes });
      map.addLayer({
        id: 'conflict-fill',
        type: 'fill',
        source: 'conflict-zones',
        paint: {
          'fill-color': ['match', ['get', 'status'], 'active', '#a51931', '#b45309'],
          'fill-opacity': 0.16,
        },
      });
      map.addLayer({
        id: 'conflict-line',
        type: 'line',
        source: 'conflict-zones',
        paint: {
          'line-color': ['match', ['get', 'status'], 'active', '#a51931', '#b45309'],
          'line-width': 1.5,
          'line-dasharray': [3, 2],
        },
      });

      map.on('click', 'conflict-fill', (e) => {
        const f = e.features && e.features[0];
        if (f) openConflictZoneModal(f.properties, f.geometry);
      });
      map.on('mouseenter', 'conflict-fill', () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'conflict-fill', () => { map.getCanvas().style.cursor = ''; });
    }

    // 3. Frontier Gates & Checkpoints
    renderFrontierGates(gatesRes.features || []);
  } catch (err) {
    console.warn('Border data load error:', err);
  }
}

function renderFrontierGates(features) {
  (state.frontierGateMarkers || []).forEach((m) => { try { m.remove(); } catch (e) {} });
  state.frontierGateMarkers = [];
  if (!state.bordersLayerOn) return;

  features.forEach((feat) => {
    const coords = feat.geometry && feat.geometry.coordinates;
    if (!coords) return;
    const p = feat.properties || {};
    const el = document.createElement('div');
    el.className = 'pirch-marker pirch-marker--gate';
    el.title = p.name + ' (' + (p.counterpart || '') + ')';
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      openFrontierGateModal(p, coords);
    });
    const m = new maplibregl.Marker({ element: el }).setLngLat([coords[0], coords[1]]).addTo(map);
    state.frontierGateMarkers.push(m);
  });
}

function openFrontierGateModal(p, coords) {
  openIncidentModal({
    title_en: p.name + ' · ' + (p.counterpart || ''),
    title_my: p.name_my || '',
    body_en: p.summary + ' Status: ' + (p.status || 'active').toUpperCase() + '. Frontier theater: ' + (p.theater || 'myanmar-frontier') + '.',
    body_my: '',
    digest_en: 'Cross-border corridor monitor (Thailand Geopolitical Watch lineage).',
    digest_my: '',
    sourceLabel: 'Frontier Gate Intelligence',
    source: 'Global Politics',
    ts: new Date().toISOString(),
    url: 'https://burma.nonarkara.org/',
    location: { lat: coords[1], lng: coords[0], place: p.name },
  });
}

function openConflictZoneModal(p, geometry) {
  // The zone is an area. Its extent is read from the polygon that was
  // clicked; it was never a survey point, and one hard-coded coordinate for
  // every zone put the Deep South Security Belt a thousand kilometres from
  // where it is.
  const geo = window.PirchAreaGeometry || null;
  const bounds = geo ? geo.bounds(geometry) : null;
  openIncidentModal({
    title_en: p.name,
    title_my: '',
    body_en: p.summary + ' Status: ' + (p.status || '').toUpperCase() + ' · Theater: ' + (p.theaterId || 'frontier') + '.',
    body_my: '',
    digest_en: 'Monitored cross-border corridor from Thailand Geopolitical Watch.',
    digest_my: '',
    sourceLabel: 'Conflict Corridor',
    source: 'Global Politics',
    ts: new Date().toISOString(),
    url: 'https://burma.nonarkara.org/',
    location: bounds
      ? { place: p.name, area: bounds, extent: geo.extentLabel(bounds) }
      : { place: p.name },
  });
}

function toggleBorders() {
  state.bordersLayerOn = !state.bordersLayerOn;
  $$('.toolbar__btn[data-layer-toggle="borders"]').forEach((b) => b.classList.toggle('is-pressed', state.bordersLayerOn));
  if (!map) return;
  const vis = state.bordersLayerOn ? 'visible' : 'none';
  ['borders-line', 'borders-glow', 'conflict-fill', 'conflict-line'].forEach((id) => {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis);
  });
  if (state.bordersLayerOn) {
    loadBordersData();
  } else {
    (state.frontierGateMarkers || []).forEach((m) => { try { m.remove(); } catch (e) {} });
    state.frontierGateMarkers = [];
  }
}

// ---------- USGS earthquakes M4.5+, last 30 days ----------
async function toggleQuakes() {
  state.quakeLayerOn = !state.quakeLayerOn;
  $$('.toolbar__btn[data-layer-toggle="quakes"]').forEach((b) => b.classList.toggle('is-pressed', state.quakeLayerOn));
  if (!map) return;
  (state.quakeMarkers || []).forEach((m) => { try { m.remove(); } catch (e) {} });
  state.quakeMarkers = [];
  if (!state.quakeLayerOn) return;
  flashStatusbar('Fetching USGS earthquakes…');
  try {
    const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const url = 'https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson' +
      '&starttime=' + since + '&minmagnitude=4.5&latitude=21&longitude=96&maxradiuskm=2500&limit=100&orderby=time';
    const r = await fetch(url);
    if (!r.ok) throw new Error('usgs http ' + r.status);
    const gj = await r.json();
    (gj.features || []).forEach((f) => {
      const coords = f.geometry && f.geometry.coordinates;
      if (!coords) return;
      const mag = (f.properties && f.properties.mag) || 0;
      const el = document.createElement('div');
      el.className = 'pirch-marker pirch-marker--quake';
      const s = Math.max(10, Math.min(26, 6 + mag * 3));
      el.style.width = s + 'px';
      el.style.height = s + 'px';
      el.title = 'M' + mag.toFixed(1) + ' · ' + ((f.properties && f.properties.place) || '');
      el.addEventListener('click', (e) => { e.stopPropagation(); openQuakeModal(f); });
      state.quakeMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([coords[0], coords[1]]).addTo(map));
    });
    flashStatusbar((gj.features || []).length + ' quakes (USGS, 30d, M4.5+). Click one for depth + time.');
  } catch (e) {
    flashStatusbar('Quakes failed: ' + (e && e.message || e));
  }
}

function openQuakeModal(f) {
  const p = f.properties || {};
  const coords = (f.geometry && f.geometry.coordinates) || [0, 0, 0];
  const t = p.time ? new Date(p.time).toLocaleString('en-GB', { timeZone: 'Asia/Yangon' }) + ' MMT' : '—';
  openIncidentModal({
    title_en: 'M' + (p.mag != null ? Number(p.mag).toFixed(1) : '?') + ' — ' + (p.place || 'unknown'),
    title_my: '',
    body_en: 'Depth ' + coords[2] + ' km · ' + t + ' · tsunami flag ' + (p.tsunami ? 'YES' : 'no') + ' · felt reports ' + (p.felt != null ? p.felt : 0) + '. Discuss in #listening-club: did anyone feel it?',
    body_my: '',
    digest_en: '',
    digest_my: '',
    sourceLabel: 'USGS Earthquakes',
    source: 'USGS',
    ts: p.time ? new Date(p.time).toISOString() : '',
    url: p.url || 'https://earthquake.usgs.gov/',
    location: { lat: coords[1], lng: coords[0], place: p.place || '' },
  });
}

// ---------- Click-for-weather (Open-Meteo, no key) ----------
const WMO = { 0: 'Clear', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Icing fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Dense drizzle', 61: 'Slight rain', 63: 'Rain', 65: 'Heavy rain', 71: 'Slight snow', 73: 'Snow', 75: 'Heavy snow', 80: 'Slight showers', 81: 'Showers', 82: 'Violent showers', 95: 'Thunderstorm', 96: 'Storm + hail', 99: 'Storm + heavy hail' };

function toggleWx() {
  state.wxPick = !state.wxPick;
  $$('.toolbar__btn[data-action="wx"]').forEach((b) => b.classList.toggle('is-pressed', !!state.wxPick));
  if (map) map.getCanvas().style.cursor = state.wxPick ? 'crosshair' : '';
  if (state.wxPick) flashStatusbar('Click any point for live temperature / rain / wind. ESC cancels.');
}

async function fetchWeather(lat, lng) {
  flashStatusbar('Fetching weather for ' + lat.toFixed(2) + ', ' + lng.toFixed(2) + '…');
  try {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat.toFixed(3) + '&longitude=' + lng.toFixed(3) +
      '&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m&timezone=auto';
    const r = await fetch(url);
    if (!r.ok) throw new Error('weather http ' + r.status);
    const j = await r.json();
    const c = j.current || {};
    openIncidentModal({
      title_en: 'Weather at ' + lat.toFixed(2) + ', ' + lng.toFixed(2),
      title_my: '',
      body_en: (WMO[c.weather_code] || 'Code ' + c.weather_code) + ' · ' + c.temperature_2m + '°C · humidity ' + c.relative_humidity_2m + '% · rain ' + c.precipitation + ' mm · wind ' + c.wind_speed_10m + ' km/h · observed ' + (c.time || '').replace('T', ' ') + '. Screenshot this into the room and compare with the rain overlay.',
      body_my: '',
      digest_en: '',
      digest_my: '',
      sourceLabel: 'Open-Meteo',
      source: 'open-meteo',
      ts: new Date().toISOString(),
      url: 'https://open-meteo.com/',
      location: { lat, lng, place: lat.toFixed(2) + ', ' + lng.toFixed(2) },
    });
  } catch (e) {
    flashStatusbar('Weather failed: ' + (e && e.message || e));
  }
}

function renderCities() {
  if (!map) return;
  state.citiesMarkers.forEach((m) => { try { m.remove(); } catch (e) {} });
  state.citiesMarkers = [];
  if (!state.citiesLayerOn) return;
  CITIES.forEach((c) => {
    const el = document.createElement('div');
    el.className = 'pirch-marker pirch-marker--city';
    el.title = c.name + ' · ' + c.pop;
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      map.flyTo({ center: [c.lng, c.lat], zoom: 10, essential: true });
      openCityModal(c);
    });
    const m = new maplibregl.Marker({ element: el }).setLngLat([c.lng, c.lat]).addTo(map);
    state.citiesMarkers.push(m);
  });
}

function openCityModal(c) {
  const modal = $('#incidentModal');
  const titleEl = $('#incidentTitle');
  const bodyEl = $('#incidentBody');
  if (!modal || !titleEl || !bodyEl) return;
  titleEl.textContent = c.name;
  bodyEl.innerHTML =
    '<h3>' + escapeHtml(c.name) + '</h3>' +
    '<p><em>' + escapeHtml(c.note) + '</em></p>' +
    '<p>Population (metro): <strong>' + escapeHtml(c.pop) + '</strong></p>' +
    '<p>Country: ' + escapeHtml(c.country) + '</p>' +
    '<div class="modal__meta">' +
      '<div>Coordinates: ' + c.lat.toFixed(4) + ', ' + c.lng.toFixed(4) + '</div>' +
    '</div>';
  modal.hidden = false;
}

function syncMapStatus() {
  if (!map) return;
  const c = map.getCenter();
  const z = map.getZoom().toFixed(1);
  const coordEl = $('#mapCoord');
  if (coordEl) coordEl.textContent = 'lng ' + c.lng.toFixed(3) + ' · lat ' + c.lat.toFixed(3) + ' · zoom ' + z;
}

function clearNewsMarkers() {
  newsMarkers.forEach((m) => { try { m.remove(); } catch (e) {} });
  newsMarkers = [];
}

function renderNewsMarkers(items) {
  if (!map) return;
  clearNewsMarkers();
  items.forEach((it) => {
    if (!it.location || typeof it.location.lat !== 'number' || typeof it.location.lng !== 'number') return;
    const el = document.createElement('div');
    el.className = 'pirch-marker pirch-marker--news';
    el.title = it.title_en || it.title_my || it.location.place || 'Incident';
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      openIncidentModal(it);
    });
    const m = new maplibregl.Marker({ element: el }).setLngLat([it.location.lng, it.location.lat]).addTo(map);
    newsMarkers.push(m);
  });
}

function refreshMarkers() {
  let items = state.news;
  items = items.filter((item) => matchesNewsFilter(item, state.newsFilterRegion));
  if (state.newsSourceFilter) items = items.filter((x) => (x.sourceShort || x.source) === state.newsSourceFilter);
  if (state.newsLayerOn) renderNewsMarkers(items.concat(state.userPins));
  else clearNewsMarkers();
  const inc = document.getElementById('mapIncCount');
  if (inc) inc.textContent = (newsMarkers.length + state.supportMarkers.length) + ' markers';
}

function renderSupportMarkers() {
  state.supportMarkers.forEach((m) => { try { m.remove(); } catch (e) {} });
  state.supportMarkers = [];
  const points = (window.PirchOpportunitySafety && window.PirchOpportunitySafety.points) || [];
  if (!map || !state.supportLayerOn) { refreshMarkers(); return; }
  points.forEach((point) => {
    const el = document.createElement('div');
    el.className = 'pirch-marker pirch-marker--support';
    el.title = point.title_en + ' · ' + point.tier;
    el.addEventListener('click', (event) => { event.stopPropagation(); openSupportModal(point); });
    state.supportMarkers.push(new maplibregl.Marker({element: el}).setLngLat([point.lng, point.lat]).addTo(map));
  });
  refreshMarkers();
}

function openSupportModal(point) {
  const modal = $('#incidentModal'); const title = $('#incidentTitle'); const body = $('#incidentBody');
  if (!modal || !title || !body) return;
  title.textContent = point.title_en;
  body.innerHTML = '<h3 lang="my">' + escapeHtml(point.title_my) + '</h3><h3>' + escapeHtml(point.title_en) + '</h3>' +
    '<p lang="my">' + escapeHtml(point.summary_my) + '</p><p>' + escapeHtml(point.summary_en) + '</p>' +
    '<div class="modal__meta"><div>Source tier: ' + escapeHtml(point.tier) + '</div><div>Reviewed: ' + escapeHtml((window.PirchOpportunitySafety || {}).reviewedAt || '—') + '</div><div>Map precision: ' + escapeHtml(point.precision) + '</div><div><a target="_blank" rel="noopener" href="' + escapeHtml(point.source_url) + '">Open ' + escapeHtml(point.source_name) + ' ↗</a></div></div>';
  modal.hidden = false;
}

function toggleSupport() { state.supportLayerOn = !state.supportLayerOn; $$('.toolbar__btn[data-layer-toggle="support"]').forEach((b) => b.classList.toggle('is-pressed', state.supportLayerOn)); renderSupportMarkers(); }

// Diaspora names layer — every OSM object in Thailand with a name:my tag.
// Reference tier, deliberately excluded from the incident-marker count:
// city exonyms are not news. The popup carries the OSM object URL so any
// wrong name is correctable at the source (GSH: traceable pins only).
function renderDiasporaMarkers() {
  state.diasporaMarkers.forEach((m) => { try { m.remove(); } catch (e) {} });
  state.diasporaMarkers = [];
  const D = window.PirchDiaspora;
  if (!map || !state.diasporaLayerOn || !D || !Array.isArray(D.places)) { refreshMarkers(); return; }
  D.places.forEach((p) => {
    const el = document.createElement('div');
    el.className = 'pirch-marker pirch-marker--diaspora';
    const label = p.name_en || p.name_local || p.kind;
    el.title = (p.name_my || '') + ' · ' + label + ' · OSM ' + p.precision;
    el.setAttribute('lang', 'my');
    el.addEventListener('click', (event) => { event.stopPropagation(); openDiasporaModal(p, D); });
    state.diasporaMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(map));
  });
  refreshMarkers();
}

function openDiasporaModal(p, D) {
  const modal = $('#incidentModal'); const title = $('#incidentTitle'); const body = $('#incidentBody');
  if (!modal || !title || !body) return;
  title.textContent = p.name_en || p.name_local || 'OpenStreetMap';
  body.innerHTML = '<h3 lang="my">' + escapeHtml(p.name_my || '—') + '</h3><h3>' + escapeHtml(p.name_en || p.name_local || '') + '</h3>' +
    '<p>' + escapeHtml((D && D.layerNote_en) || '') + '</p>' +
    '<div class="modal__meta"><div>Kind: ' + escapeHtml(p.kind) + '</div><div>Map precision: ' + escapeHtml(p.precision) + '</div>' +
    '<div>OSM snapshot: ' + escapeHtml(D && D.retrievedAt || '—') + '</div>' +
    '<div><a target="_blank" rel="noopener" href="' + escapeHtml(p.osm_url) + '">OpenStreetMap object ↗</a></div></div>';
  modal.hidden = false;
}

function toggleDiaspora() { state.diasporaLayerOn = !state.diasporaLayerOn; $$('.toolbar__btn[data-layer-toggle="diaspora"]').forEach((b) => b.classList.toggle('is-pressed', state.diasporaLayerOn)); renderDiasporaMarkers(); }

function fitAllMarkers() {
  if (!map) return;
  const items = state.news.filter((x) => x.location && matchesNewsFilter(x, state.newsFilterRegion));
  const bounds = new maplibregl.LngLatBounds();
  items.forEach((it) => bounds.extend([it.location.lng, it.location.lat]));
  if (bounds.isEmpty()) return;
  map.fitBounds(bounds, { padding: 40, duration: 600, maxZoom: 9 });
}

function enableAddPin() {
  state.addPinMode = true;
  if (map) map.getCanvas().style.cursor = 'crosshair';
  flashStatusbar('Click on the map to drop a pin. ESC to cancel.');
  const esc = (e) => { if (e.key === 'Escape') { state.addPinMode = false; if (map) map.getCanvas().style.cursor = ''; document.removeEventListener('keydown', esc); } };
  document.addEventListener('keydown', esc);
}

// One owner for the transient status message.
//
// The flash used to overwrite the whole status-bar item's text. That item
// holds the connection LED and the basemap label, and assigning textContent
// to it destroyed both elements for good: the LED vanished, and the basemap
// name could never be updated again because its element no longer existed.
// The permanent contents now live in their own elements and the flash writes
// into a slot of its own, hiding the label only while it speaks.
function setStatusSlot(text) {
  const slot = document.getElementById('mapFlash');
  if (!slot) return;
  const status = document.getElementById('mapStatus');
  slot.textContent = text || '';
  // The label steps aside only while the slot is speaking. It is never
  // rewritten, so a basemap change during a flash is not lost.
  if (status) status.hidden = Boolean(text);
}

function flashStatusbar(text) {
  const slot = document.getElementById('mapFlash');
  if (!slot) return;
  const previous = slot.textContent;
  setStatusSlot(text);
  clearTimeout(flashStatusbar.timer);
  flashStatusbar.timer = setTimeout(() => {
    // Restore only if this flash is still the message on the screen. A
    // standing notice that arrived in the meantime owns the slot until it
    // is replaced or cleared — a transient message must not wipe it.
    const current = document.getElementById('mapFlash');
    if (current && current.textContent === text) setStatusSlot(previous);
  }, 2500);
}

// A standing notice in the status bar, until it is replaced or cleared.
function statusNotice(text) {
  setStatusSlot(text);
}
window.__pirchFlashStatus = flashStatusbar;

// =====================================================
// NEWS
// =====================================================

let newsRequest = 0;
async function loadNews() {
  const requestId = ++newsRequest;
  try {
    const res = await fetch('/api/news?region=' + encodeURIComponent(state.newsFilterRegion), { cache: 'no-store' });
    if (!res.ok) throw new Error('news http ' + res.status);
    const data = await res.json();
    if (requestId !== newsRequest) return;
    state.sourceChipsBuilt = false;
    state.news = (data.items || []).map((it) => ({ ...it, kind: 'news' }));
    state.communityBriefs = Array.isArray(data.communityBriefs) ? data.communityBriefs : [];
    renderActionDesk();
    const sourceStatus = $('#newsSourceStatus');
    if (sourceStatus) sourceStatus.textContent = (data.feedsOk || 0) + ' / ' + (data.sourceCount || '?') + ' RSS';
    const sourceList = $('#newsSourceList');
    const sourceLabels = { available: ['Available', 'ရရှိသည်'], unavailable: ['Unavailable', 'မရရှိပါ'], no_matching_items: ['No relevant items', 'သက်ဆိုင်သည့်သတင်း မတွေ့ပါ'] };
    if (sourceList) sourceList.innerHTML = (data.sources || []).map((source) => {
      const label = sourceLabels[source.status] || sourceLabels.unavailable;
      return '<li>' + escapeHtml(source.name) + ' · <span data-en="' + label[0] + '" data-my="' + label[1] + '">' + (window.__pirchLang === 'en' ? label[0] : label[1]) + '</span> · ' + escapeHtml(source.newestPublishedAt ? source.newestPublishedAt.slice(0, 10) : '—') + '</li>';
    }).join('');
    buildSourceChips();
    renderNews();
    refreshMarkers();
    const agoEl = $('#newsAgo');
    if (agoEl) agoEl.textContent = (data.mode === 'unavailable' ? 'Live headlines unavailable · no sample replacements' : (data.mode || 'unavailable')) + (data.liveCount ? ' · ' + data.liveCount + ' live' : '');
    const lr = $('#mapLastRefresh');
    if (lr) lr.textContent = (data.mode === 'live' || data.mode === 'partial-live' ? 'RSS headlines · location inferred' : 'Live headlines unavailable') + ' · fetched ' + timeNow();
  } catch (e) {
    if (requestId !== newsRequest) return;
    const listEl = $('#newsList');
    if (listEl) listEl.innerHTML = '<div class="news-item" style="color:var(--negative)">news failed: ' + escapeHtml(String(e.message || e)) + '</div>';
  }
}

// ---------- Media-volume sparkline (GDELT, 14 days) ----------
// Dependency-free SVG bars. Labelled: source, metric, age (honest envelope).
// Hides entirely when the endpoint is unavailable — honest absence.
async function loadTrends() {
  const el = $('#sparkWire');
  if (!el) return;
  try {
    const res = await fetch('/api/trends', { cache: 'no-store' });
    if (!res.ok) throw new Error('trends http ' + res.status);
    const j = await res.json();
    if (!j.ok || !j.series || !j.series.length) throw new Error('no series');
    const title = el.querySelector('strong');
    const events = j.kind === 'events';
    title.dataset.en = events ? 'Myanmar share of event articles (%)' : 'Myanmar share of news (%)';
    title.dataset.my = events ? 'မြန်မာ့ဖြစ်ရပ် သတင်းအချိုး (%)' : 'မြန်မာသတင်း အချိုး (%)';
    title.textContent = mediaText(title.dataset.en, title.dataset.my);
    el.setAttribute('aria-label', title.textContent);
    renderSpark(j.series);
    const meta = $('#sparkMeta');
    if (meta) {
      meta.dataset.en = 'GDELT · ' + (j.stale ? 'Last available ' : '') + j.through;
      meta.dataset.my = 'GDELT · ' + (j.stale ? 'နောက်ဆုံးရက် ' : '') + j.through;
      meta.textContent = mediaText(meta.dataset.en, meta.dataset.my);
    }
    el.hidden = false;
  } catch (e) {
    if (el) el.hidden = true; // honest absence — no fake trend
  }
}

function renderSpark(series) {
  const el = document.getElementById('sparkBars');
  if (!el || !series || !series.length) return;
  const max = Math.max(...series.map((d) => d.value), 0.0001);
  const H = 42;
  const n = series.length;
  let svg = '<svg viewBox="0 0 100 ' + H + '" preserveAspectRatio="none" style="width:100%;height:' + H + 'px;display:block" role="img" aria-label="Daily media volume, ' + n + ' days">';
  series.forEach((d, i) => {
    const h = Math.max(1.5, (d.value / max) * (H - 2));
    const x = (i * (100 / n)).toFixed(2);
    const w = Math.max(0.6, (100 / n) - 0.8).toFixed(2);
    svg += '<rect x="' + x + '" y="' + (H - h).toFixed(2) + '" width="' + w + '" height="' + h.toFixed(2) + '" fill="#d4a017"><title>' + escapeHtml(d.date + ' · ' + d.value.toFixed(3) + '%') + '</title></rect>';
  });
  svg += '</svg>';
  el.innerHTML = svg;
}

function buildSourceChips() {
  if (state.sourceChipsBuilt) return;
  const sources = new Map();
  state.news.forEach((it) => {
    const key = it.sourceShort || it.source || it.sourceLabel;
    if (!key) return;
    if (!sources.has(key)) sources.set(key, 0);
    sources.set(key, sources.get(key) + 1);
  });
  const wrap = $('#sourceChips');
  if (!wrap) return;
  const chips = ['<button type="button" class="chip chip--active" data-source="">All sources</button>'];
  Array.from(sources.entries()).sort((a, b) => b[1] - a[1]).forEach(([name, n]) => {
    chips.push('<button type="button" class="chip" data-source="' + escapeHtml(name) + '">' + escapeHtml(name) + ' ' + n + '</button>');
  });
  wrap.innerHTML = chips.join('');
  if (state.newsSourceFilter && !sources.has(state.newsSourceFilter)) state.newsSourceFilter = null;
  $$('#sourceChips .chip').forEach((b) => b.classList.toggle('chip--active', (b.dataset.source || null) === state.newsSourceFilter));
  state.sourceChipsBuilt = true;
  $$('#sourceChips .chip').forEach((b) => {
    b.addEventListener('click', () => {
      $$('#sourceChips .chip').forEach((x) => x.classList.remove('chip--active'));
      b.classList.add('chip--active');
      state.newsSourceFilter = b.dataset.source || null;
      renderNews();
      refreshMarkers();
    });
  });
}

function matchesNewsFilter(item, filter) {
  if (filter === 'all') return true;
  if (filter === 'visa-jobs') return (item.topics || []).some((topic) => /job|visa|work|employment|migration|rights|learning/.test(topic));
  return item.region === filter;
}

function renderNews() {
  const listEl = $('#newsList');
  if (!listEl) return;
  let items = state.news;
  items = items.filter((item) => matchesNewsFilter(item, state.newsFilterRegion));
  if (state.newsSourceFilter) items = items.filter((x) => (x.sourceShort || x.source) === state.newsSourceFilter);
  if (!items.length) {
    listEl.innerHTML = '<div class="news-item"><em>No items in this filter.</em></div>';
    const c = $('#newsCount'); if (c) c.textContent = '0 items';
    return;
  }
  listEl.innerHTML = items.map((it) => {
    const titleMy = (it.title_my && it.title_my.trim())
      ? '<div class="news-item__title news-item__title--my" lang="my">' + escapeHtml(it.title_my) + '</div>' : '';
    const titleEn = (it.title_en && it.title_en.trim())
      ? '<div class="news-item__title">' + escapeHtml(it.title_en) + '</div>' : '';
    const bodyMy = (it.body_my && it.body_my.trim())
      ? '<div class="news-item__body news-item__body--my" lang="my">' + escapeHtml(it.body_my) + '</div>' : '';
    const bodyEn = (it.body_en && it.body_en.trim())
      ? '<div class="news-item__body">' + escapeHtml(it.body_en) + '</div>' : '';
    const digestEn = (it.digest_en && it.digest_en.trim())
      ? '<div class="news-item__digest"><span class="news-item__digest-label">Draft annotation · unreviewed</span><div class="news-item__digest-en">' + escapeHtml(it.digest_en) + '</div>' +
        ((it.digest_my && it.digest_my.trim()) ? '<div class="news-item__body news-item__body--my" lang="my">' + escapeHtml(it.digest_my) + '</div>' : '') +
        '</div>' : '';
    return (
      '<article class="news-item' + (it.tier === 'live-wire' ? ' news-item--live' : '') + '" data-id="' + escapeHtml(it.id) + '">' +
        '<div class="news-item__head">' +
          '<span class="news-item__ts">' + escapeHtml(it.publishedAt === null ? 'ရက်စွဲ မသိ · date unknown' : ago(it.ts)) + '</span>' +
          (it.tier === 'live-wire' ? '<span class="news-item__wire">RSS</span>' : '') +
          '<span class="news-item__src">' + escapeHtml(it.sourceLabel || it.source || '') + '</span>' +
          '<span class="news-item__loc">' + escapeHtml((it.location && it.location.place) || '') + '</span>' +
        '</div>' +
        titleMy + titleEn +
        bodyMy + bodyEn +
        digestEn +
        '<div class="news-item__meta">' +
          '<a href="' + escapeHtml(it.url || '#') + '" target="_blank" rel="noopener">Open source ↗</a>' +
          (it.location ? '<span>lat ' + it.location.lat.toFixed(2) + ' lng ' + it.location.lng.toFixed(2) + '</span>' : '<span>No geo</span>') +
        '</div>' +
      '</article>'
    );
  }).join('');

  $$('.news-item').forEach((el) => {
    el.addEventListener('click', () => {
      const id = el.dataset.id;
      const item = state.news.find((x) => x.id === id);
      if (item) focusOnItem(item);
    });
  });

  const c = $('#newsCount');
  if (c) c.textContent = items.length + (items.length === 1 ? ' item' : ' items');
}

const ACTION_DESK = [
  {kind:'action', badge:'DEMONSTRATIVE', verification:'illustrative-not-verified', title:'Thai paperwork: make a source checklist first', text:'Eligibility, cost and deadline are not confirmed by this static corpus. Check the official Thai channel and a trusted support organisation before paying anyone.', source:'Thailand Immigration Bureau', url:'https://www.immigration.go.th/', reviewed:'2026-09-22'},
  {kind:'signal', badge:'UNVERIFIED', verification:'unverified-no-primary-source', title:'Border-closure and amnesty posts', text:'Do not treat forwarded posts as a travel instruction. This desk has no live border feed and does not mark this claim Verified or Debunked without a dated primary source.', source:'Reference policy', url:'https://www.immigration.go.th/', reviewed:'2026-09-22'},
  {kind:'opportunity', badge:'ANNOUNCEMENT', verification:'pending-community-confirmation', title:'ASEAN Ahead · digital skills pathway', text:'ASEAN Foundation announced a two-year youth workforce programme in February 2026. Current enrolment is not confirmed. Read the official programme page for eligibility and application information.', source:'ASEAN Foundation', url:'https://aseanfoundation.org/advancing-future-skills-for-asean-youth-workforce-asean-foundation-and-linkedin-launch-asean-ahead-programme/', reviewed:'2026-09-22'}
];

function renderActionDesk() {
  const wrap = $('#actionDeskList'); if (!wrap) return;
  const statuses = {
    source_checked: ['Source checked · check eligibility', 'ရင်းမြစ် စစ်ပြီး · အရည်အချင်း စစ်ပါ'],
    needs_confirmation: ['Needs provider confirmation', 'စီစဉ်သူထံ အတည်ပြုရန်'],
    programme_reference: ['Programme reference', 'အစီအစဉ် ရင်းမြစ်'],
    project_record: ['Project record · not an application call', 'အစီအစဉ် မှတ်တမ်း · လျှောက်လွှာခေါ်စာ မဟုတ်'],
    announcement: ['Announcement · not permission', 'ကြေညာချက် · ခွင့်ပြုချက် မဟုတ်'],
    closed: ['Deadline passed', 'နောက်ဆုံးရက် ကျော်ပြီ'],
    review_due: ['Source recheck due', 'ရင်းမြစ် ပြန်စစ်ရန်'],
  };
  const checked = state.communityBriefs.map((item) => ({ ...item, badge: statuses[item.status]?.[0] || 'Reference', badge_my: statuses[item.status]?.[1] || 'ရင်းမြစ်' }));
  const items = checked.concat(ACTION_DESK).filter((item) => state.deskFilter === 'all' || item.kind === state.deskFilter);
  const bilingual = (en, my, tag = 'span') => '<' + tag + (my ? ' data-en="' + escapeHtml(en) + '" data-my="' + escapeHtml(my) + '"' : '') + '>' + escapeHtml(my && window.__pirchLang !== 'en' ? my : en) + '</' + tag + '>';
  wrap.innerHTML = items.map((item) => '<article class="desk-card"><div class="desk-card__meta">' + bilingual(item.badge, item.badge_my) + bilingual(item.kind, item.kind === 'opportunity' ? 'အခွင့်အလမ်း' : item.kind === 'signal' ? 'အချက်ပြ' : 'ရင်းမြစ်') + '<span>' + bilingual('Checked', 'စစ်ဆေးရက်') + ' ' + escapeHtml(item.reviewed) + '</span></div>' + bilingual(item.title, item.title_my, 'strong') + bilingual(item.text, item.text_my, 'div') + '<div class="desk-card__meta--small"><span class="desk-source">' + escapeHtml(item.source || '') + '</span><span class="desk-verification">' + (item.copyReview ? bilingual(item.copyReview, 'မြန်မာစာ မူကြမ်း · မိခင်ဘာသာစကားသုံးသူ စစ်ဆေးရန် ကျန်သည်') : escapeHtml(item.verification || '')) + '</span></div><a href="' + escapeHtml(item.url) + '" target="_blank" rel="noopener">မူရင်း · Open source ↗</a></article>').join('') || '<div class="desk-card">No entries in this view.</div>';
}

function focusOnItem(item) {
  if (!map || !item.location) return;
  // On mobile the map lives in its own tab — make the fly visible.
  const tab = document.body.getAttribute('data-tab');
  if (tab && tab !== 'map') setActiveTab('map');
  $$('.news-item').forEach((el) => el.classList.toggle('is-selected', el.dataset.id === item.id));
  map.flyTo({ center: [item.location.lng, item.location.lat], zoom: Math.max(map.getZoom(), 9), essential: true });
  openIncidentModal(item);
}

function openIncidentModal(item) {
  const modal = $('#incidentModal');
  const titleEl = $('#incidentTitle');
  const bodyEl = $('#incidentBody');
  if (!modal || !titleEl || !bodyEl) return;
  titleEl.textContent = (item.title_en || item.title_my || (item.location && item.location.place) || 'Incident').slice(0, 80);
  const titleMy = (item.title_my && item.title_my.trim())
    ? '<h3 lang="my">' + escapeHtml(item.title_my) + '</h3>' : '';
  const titleEn = '<h3>' + escapeHtml(item.title_en || '') + '</h3>';
  const bodyMy = (item.body_my && item.body_my.trim())
    ? '<p lang="my">' + escapeHtml(item.body_my) + '</p>' : '';
  const bodyEn = '<p>' + escapeHtml(item.body_en || '') + '</p>';
  const digestBlock = ((item.digest_en && item.digest_en.trim()) || (item.digest_my && item.digest_my.trim()))
    ? '<div class="modal__digest-block">' +
        '<span class="modal__digest-label">Draft annotation · unreviewed</span>' +
        ((item.digest_en && item.digest_en.trim()) ? '<p style="margin:0 0 6px;font-style:italic;">' + escapeHtml(item.digest_en) + '</p>' : '') +
        ((item.digest_my && item.digest_my.trim()) ? '<p style="margin:0;font-family:var(--font-burma);font-size:14px;line-height:1.7" lang="my">' + escapeHtml(item.digest_my) + '</p>' : '') +
      '</div>' : '';
  const meta = (
    '<div class="modal__meta">' +
      '<div>' + escapeHtml(item.sourceLabel || item.source || '') + '</div>' +
      '<div>' + escapeHtml(item.ts) + '</div>' +
      (item.location
        ? (item.location.area
            // An area is described by its extent, never by a point that was
            // never surveyed.
            ? '<div>' + escapeHtml(item.location.place) + ' · area ' + escapeHtml(item.location.extent || '') + '</div>'
            : '<div>' + escapeHtml(item.location.place) + ' (' + item.location.lat.toFixed(3) + ', ' + item.location.lng.toFixed(3) + ')</div>')
        : '') +
      (item.url ? '<div><a href="' + escapeHtml(item.url) + '" target="_blank" rel="noopener">Open source ↗</a></div>' : '') +
    '</div>'
  );
  bodyEl.innerHTML = titleMy + titleEn + bodyMy + bodyEn + digestBlock + meta;
  modal.hidden = false;
}

// =====================================================
// CHAT — rendering is owned by chat-client.js (window.__pirchchatClient).
// This module only exposes ROOMS (topics) and CITIES for it.
// =====================================================

// =====================================================
// CLOCK
// =====================================================

function tickClock() {
  const c = $('#newsClock'); if (c) c.textContent = timeNowICT();
}

// =====================================================
// INIT
// =====================================================

document.addEventListener('DOMContentLoaded', function () {
  // Identity
  state.identity = window.__pirchchatClient.identity;
  if (state.identity && state.identity.name) {
    applyIdentity(state.identity);
  } else if (identitySkipped()) {
    // The visitor already chose to browse without a name on this browser.
    applyIdentity({ name: 'guest', network: state.identity && state.identity.network });
  } else {
    showIdentityModal();
  }
  $('#identitySubmit').addEventListener('click', () => {
    const nameEl = $('#identityName');
    const langEl = $('#identityLang');
    const name = (nameEl && nameEl.value || '').trim() || 'guest';
    const id = window.__pirchchatClient.setIdentity(name);
    state.identity = id;
    forgetIdentitySkip();
    applyIdentity(id);
    // Language choice applies live and persists (Burmese-first default).
    if (langEl && window.__pirchApplyLang) window.__pirchApplyLang(langEl.value);
    hideIdentityModal();
  });

  $('#identityLang') && $('#identityLang').addEventListener('change', () => {
    const langEl = $('#identityLang');
    if (langEl && window.__pirchApplyLang) window.__pirchApplyLang(langEl.value);
  });

  $('#identitySkip').addEventListener('click', () => {
    rememberIdentitySkip();
    hideIdentityModal();
  });

  // Desktop reading mode keeps chat connected and restores the original split.
  const newsExpand = $('#newsExpand');
  if (newsExpand) newsExpand.addEventListener('click', () => {
    const expanded = $('.dash__right').classList.toggle('is-reading-news');
    newsExpand.setAttribute('aria-pressed', String(expanded));
  });

  // Mobile tabs
  $$('.tabs-top__btn').forEach((b) => b.addEventListener('click', () => setActiveTab(b.dataset.tab)));
  const requestedTab = new URLSearchParams(location.search).get('tab');
  setActiveTab(['map', 'news', 'chat'].includes(requestedTab) ? requestedTab : 'map');

  // Map
  try { initMap(); } catch (e) {
    const status = $('#mapStatus');
    if (status) status.textContent = 'Map unavailable — reload to retry. News and chat remain available.';
  }
  loadRainTiles().then(() => refreshRain());
  setMapStyle('satellite');
  // The borders button ships pressed, so the borders must actually be on the
  // map when the page opens. They were only ever loaded by the toggle, which
  // meant the first click switched a layer that was never there.
  loadBordersData();
  $$('.toolbar__btn[data-layer]').forEach((b) => b.addEventListener('click', () => setMapStyle(b.dataset.layer)));
  $$('.toolbar__btn[data-action]').forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.action;
    if (a === 'fit') fitAllMarkers();
    if (a === 'add') enableAddPin();
    if (a === 'wx') toggleWx();
  }));
  $$('.toolbar__btn[data-layer-toggle="borders"]').forEach((b) => b.addEventListener('click', toggleBorders));
  $$('.toolbar__btn[data-layer-toggle="himawari"]').forEach((b) => b.addEventListener('click', toggleHimawari));
  $$('.toolbar__btn[data-layer-toggle="gpmrain"]').forEach((b) => b.addEventListener('click', toggleGpmRain));
  $$('.toolbar__btn[data-layer-toggle="viirsflood"]').forEach((b) => b.addEventListener('click', toggleViirsFlood));
  $$('.toolbar__btn[data-layer-toggle="nasa"]').forEach((b) => b.addEventListener('click', toggleNasa));
  $$('.toolbar__btn[data-layer-toggle="quakes"]').forEach((b) => b.addEventListener('click', toggleQuakes));
  $$('.toolbar__btn[data-layer-toggle="news"]').forEach((b) => b.addEventListener('click', () => { state.newsLayerOn = !state.newsLayerOn; b.classList.toggle('is-pressed', state.newsLayerOn); refreshMarkers(); }));
  $$('.toolbar__btn[data-layer-toggle="support"]').forEach((b) => b.addEventListener('click', toggleSupport));
  $$('.toolbar__btn[data-layer-toggle="diaspora"]').forEach((b) => b.addEventListener('click', toggleDiaspora));
  $$('.toolbar__btn[data-layer-toggle="rain"]').forEach((b) => b.addEventListener('click', toggleRain));
  $$('.toolbar__btn[data-layer-toggle="cities"]').forEach((b) => b.addEventListener('click', toggleCities));
  $$('.toolbar__btn[data-layer-toggle="radio"]').forEach((b) => b.addEventListener('click', toggleRadio));
  $$('.toolbar__btn[data-layer-toggle="tv"]').forEach((b) => b.addEventListener('click', toggleTv));

  // TV panel category filter buttons
  $$('.tvpanel__filter-btn').forEach((b) => b.addEventListener('click', () => filterTvCategory(b.dataset.tvFilter)));

  // Media panel tabs (TV / radio)
  $$('.mediapanel__tab').forEach((b) => b.addEventListener('click', () => setMediaTab(b.getAttribute('data-media-tab'))));

  // Radio: stop the station that is playing
  const radioStop = document.getElementById('radioStop');
  if (radioStop) radioStop.addEventListener('click', stopRadio);

  // Media catalogue — measured once, then cached at the edge for 30 minutes.
  loadMediaCatalogue();
  renderTvMarkers();

  // The media rows carry Burmese and English names; re-render on a language
  // switch so the panel does not keep the language it was built in.
  document.addEventListener('pirch:lang', () => {
    if (mediaCatalogue) {
      renderRadio(mediaCatalogue);
      buildTvPanel();
    }
  });

  // Research briefing
  const researchButton = document.querySelector('[data-action="research"]');
  if (researchButton) researchButton.addEventListener('click', () => { window.location.href = 'research.html'; });

  // TV cards render from the measured catalogue; until it lands, say so.
  buildTvPanel();

  // Chat status indicator
  startChatStatusIndicator();

  // News filter region
  $$('button[data-news-filter]').forEach((b) => b.addEventListener('click', () => {
    $$('button[data-news-filter]').forEach((x) => x.classList.remove('menubar__item--active'));
    b.classList.add('menubar__item--active');
    state.newsFilterRegion = b.dataset.newsFilter;
    state.newsSourceFilter = null;
    loadNews();
  }));

  // News load + periodic refresh
  $$('#deskChips .chip').forEach((b) => b.addEventListener('click', () => { $$('#deskChips .chip').forEach((x) => x.classList.remove('chip--active')); b.classList.add('chip--active'); state.deskFilter = b.dataset.desk; renderActionDesk(); }));
  renderActionDesk();
  loadNews();
  setInterval(loadNews, 120000);
  loadTrends();
  setInterval(loadTrends, 600000);

  // Chat (room tabs, topic chips, composer, file attach) is owned by chat-client.js.
  // Identity modal here only writes the network ID + name; chat-client.js reads it.

  // Modal close
  $('#incidentClose').addEventListener('click', () => { $('#incidentModal').hidden = true; });
  $('#incidentModal').addEventListener('click', (e) => { if (e.target.id === 'incidentModal') $('#incidentModal').hidden = true; });
  $('#identityModal').addEventListener('click', (e) => { if (e.target.id === 'identityModal') { /* do not close by click */ } });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const im = $('#incidentModal'); if (im && !im.hidden) im.hidden = true;
    }
  });

  // Clock
  tickClock();
  setInterval(tickClock, 1000);
});

})();
