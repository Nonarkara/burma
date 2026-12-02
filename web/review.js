// Pirchchat — native-reviewer kit (noindex; not linked from any nav).
// Marks live in this browser's localStorage; Export produces a JSON blob to
// paste back to the team. No network calls, no PII, nothing leaves the page
// until the reviewer chooses Export.
(function () {
  'use strict';

  var data = window.PIRCH_REVIEW;
  if (!data || !Array.isArray(data.items)) return;

  var STORE = 'pirchchat.review.marks.v1';
  var marks = {};
  try { marks = JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { marks = {}; }

  var MARK_LABEL = { ok: '✓ OK', fix: '✎ Fix', reject: '✗ Reject' };

  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(marks)); } catch (e) {}
    updateProgress();
  }

  function statusOf(id) {
    var m = marks[id];
    return m && m.status ? m.status : null;
  }

  // ---------- header + progress ----------
  var counts = data.counts || {};
  document.getElementById('genStamp').textContent =
    'generated ' + data.generatedAt.slice(0, 10) + ' · fp ' + data.sourceFingerprint +
    ' · A:' + (counts.A || 0) + ' B:' + (counts.B || 0) + ' C:' + (counts.C || 0) + ' G:' + (counts.G || 0);

  function updateProgress() {
    var total = data.items.length, done = 0;
    data.items.forEach(function (it) { if (statusOf(it.id)) done++; });
    var el = document.getElementById('progress');
    el.innerHTML = 'Reviewed <strong>' + done + '</strong> / ' + total +
      (done === total ? ' — complete. Export below and send the JSON back.' : '');
  }

  // ---------- crisis tester (the real matcher, not a paraphrase) ----------
  var testerInput = document.getElementById('testerInput');
  var testerOut = document.getElementById('testerOut');
  function runTester() {
    var text = testerInput.value || '';
    var hit = window.PirchSurvival && window.PirchSurvival.checkCrisis(text);
    var matched = [];
    if (hit) {
      data.items.forEach(function (it) {
        if (it.priority !== 'A') return;
        try { if (new RegExp(it.my, 'i').test(text)) matched.push(it.my); } catch (e) {}
      });
    }
    testerOut.className = 'tester__result ' + (hit ? 'tester__result--hit' : 'tester__result--miss');
    testerOut.textContent = hit
      ? 'CRISIS BANNER WOULD FIRE — matched: ' + (matched.join('  |  ') || '(pattern not isolated)')
      : 'no referral — matcher stays silent for this text';
  }
  document.getElementById('testerRun').addEventListener('click', runTester);
  testerInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') runTester(); });

  // ---------- rows ----------
  var root = document.getElementById('rows');
  var PRIORITIES = [
    { p: 'A', title: 'Crisis keywords', note: 'PRIORITY A — safety-critical. Each pattern is shown exactly as it ships. Test sentences in the box above. Known gap A12: no verified Burmese suicide term — if you know the right term(s), write them in the Fix note so the matcher can be corrected.' },
    { p: 'B', title: 'Hotlines', note: 'PRIORITY B — numbers shown to people in crisis. Confirm number, language and honesty of the note.' },
    { p: 'C', title: 'Survival cards + safety points', note: 'PRIORITY C — health-critical guidance first. The Burmese must read naturally and say what the English says.' },
    { p: 'G', title: 'Career Navigator scenarios', note: 'PRIORITY G — machine-drafted. Watch for: generic fillers replacing domain nouns, broken transliterations (ဝိန်က်), honorifics misused on verbs (ဒေါ်ယူ), non-words (သူဘိုရင်း, လိမ်မံ).' },
  ];

  function el(tag, cls, content) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (content !== undefined && content !== null) e.textContent = content;
    return e;
  }

  function buildRow(it) {
    var row = el('div', 'row');
    row.id = 'row-' + it.id;

    var head = el('div', 'row__head');
    head.appendChild(el('span', 'row__section', it.id + ' · ' + it.section));
    var st = el('span', 'row__status', '');
    head.appendChild(st);
    row.appendChild(head);

    var pair = el('div', 'row__pair');
    var cellEN = el('div', 'row__cell');
    cellEN.appendChild(el('h4', null, 'EN'));
    if (it.kind === 'pattern') cellEN.appendChild(el('div', 'row__cell--pattern', it.en));
    else cellEN.appendChild(el('div', null, it.en));
    pair.appendChild(cellEN);

    var cellMY = el('div', 'row__cell row__cell--my');
    cellMY.setAttribute('lang', 'my');
    cellMY.appendChild(el('h4', null, 'MY (ships)'));
    cellMY.appendChild(el('div', it.kind === 'pattern' ? 'row__cell--pattern' : null, it.my));
    pair.appendChild(cellMY);
    row.appendChild(pair);

    if (it.myBody) {
      var body = el('div', 'row__body');
      var bm = el('div', null, it.myBody);
      bm.setAttribute('lang', 'my');
      body.appendChild(bm);
      var note = el('div', 'row__note', it.note || '');
      body.appendChild(note);
      row.appendChild(body);
    } else if (it.note) {
      var n = el('div', 'row__body row__note', it.note);
      row.appendChild(n);
    }

    var actions = el('div', 'row__actions');
    var editor = el('div', 'row__editor');
    var ta = el('textarea');
    ta.setAttribute('lang', 'my');
    ta.placeholder = 'Corrected Burmese (what should ship instead)';
    var inp = el('input');
    inp.placeholder = 'Why (short note for the team)';
    editor.appendChild(ta);
    editor.appendChild(inp);

    function paint() {
      var s = statusOf(it.id);
      st.textContent = s ? MARK_LABEL[s] : '';
      st.className = 'row__status' + (s ? ' row__status--' + s : '');
      ['ok', 'fix', 'reject'].forEach(function (k) {
        btn[k].setAttribute('aria-pressed', String(s === k));
      });
      row.classList.toggle('is-open', s === 'fix' || s === 'reject');
      if (marks[it.id]) {
        ta.value = marks[it.id].corrected || '';
        inp.value = marks[it.id].note || '';
      }
    }

    var btn = {};
    ['ok', 'fix', 'reject'].forEach(function (k) {
      var b = el('button', null, MARK_LABEL[k]);
      b.setAttribute('data-mark', k);
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', function () {
        var cur = statusOf(it.id);
        if (cur === k) { delete marks[it.id]; } else {
          marks[it.id] = Object.assign({ status: k }, marks[it.id] || {});
        }
        save(); paint();
      });
      btn[k] = b;
      actions.appendChild(b);
    });

    ta.addEventListener('input', function () {
      if (!marks[it.id]) marks[it.id] = { status: 'fix' };
      marks[it.id].corrected = ta.value;
      if (statusOf(it.id) == null) { marks[it.id].status = 'fix'; }
      save();
    });
    inp.addEventListener('input', function () {
      if (!marks[it.id]) marks[it.id] = { status: 'fix' };
      marks[it.id].note = inp.value;
      save();
    });

    row.appendChild(actions);
    row.appendChild(editor);
    paint();
    return row;
  }

  PRIORITIES.forEach(function (pr) {
    var items = data.items.filter(function (i) { return i.priority === pr.p; });
    if (!items.length) return;
    var head = el('div', 'phead');
    var tag = el('span', 'phead__tag', pr.p);
    head.appendChild(tag);
    head.appendChild(el('h2', null, pr.title));
    head.appendChild(el('span', 'phead__count', items.length + ' items'));
    root.appendChild(head);
    root.appendChild(el('p', 'phead__note', pr.note));
    items.forEach(function (it) { root.appendChild(buildRow(it)); });
  });

  // ---------- export / import ----------
  function download() {
    var blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), fingerprint: data.sourceFingerprint, marks: marks }, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'pirchchat-review-marks.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }
  document.getElementById('exportBtn').addEventListener('click', download);

  document.getElementById('copyBtn').addEventListener('click', function () {
    var txt = JSON.stringify({ exportedAt: new Date().toISOString(), fingerprint: data.sourceFingerprint, marks: marks });
    navigator.clipboard.writeText(txt).then(function () {
      document.getElementById('copyBtn').textContent = 'Copied ✓';
      setTimeout(function () { document.getElementById('copyBtn').textContent = 'Copy JSON'; }, 1500);
    });
  });

  document.getElementById('importBtn').addEventListener('click', function () {
    var txt = window.prompt('Paste a previously exported JSON to merge:');
    if (!txt) return;
    try {
      var parsed = JSON.parse(txt);
      if (!parsed || typeof parsed.marks !== 'object') throw new Error('no marks');
      Object.assign(marks, parsed.marks);
      save();
      window.location.reload();
    } catch (e) {
      window.alert('Could not parse that JSON.');
    }
  });

  updateProgress();
})();
