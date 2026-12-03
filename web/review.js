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
  var storageWarning = '';

  // The stored value is the reviewer's work. If it cannot be read, it must
  // not be overwritten by the next save — the old code reset to {} and the
  // first mark of the next session destroyed everything.
  try {
    var raw = localStorage.getItem(STORE);
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') marks = parsed;
    }
  } catch (e) {
    try { localStorage.setItem(STORE + '.unreadable', localStorage.getItem(STORE) || ''); } catch (e2) {}
    marks = {};
    storageWarning = 'The saved marks in this browser could not be read. A copy was kept under '
      + STORE + '.unreadable — tell the team before marking anything else.';
  }

  var MARK_LABEL = { ok: '✓ OK', fix: '✎ Fix', reject: '✗ Reject' };

  var warningEl = document.getElementById('storageWarning');
  function showWarning(text) {
    if (text) storageWarning = storageWarning ? storageWarning + ' ' + text : text;
    renderWarning();
  }
  function renderWarning() {
    if (!warningEl) return;
    warningEl.textContent = storageWarning;
    warningEl.hidden = !storageWarning;
  }

  function save() {
    try {
      localStorage.setItem(STORE, JSON.stringify(marks));
    } catch (e) {
      // A failed write must not look like a saved mark.
      showWarning('This browser refused to save your marks (private mode, or storage full). ' +
        'Use Export JSON now — your work is only in this page until it does.');
    }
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
          // The new status must win. The old code put the stored mark
          // second, so a reviewer's own status overwrote the one they had
          // just chosen: clicking "✓ OK" on a row marked "fix" left it
          // marked "fix", and the export said so.
          marks[it.id] = Object.assign({}, marks[it.id] || {}, { status: k });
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

  // The catalogue's item ids are derived from the string being reviewed, so
  // a mark belongs to a string. A mark whose id no longer appears in the
  // catalogue refers to text that has changed or been withdrawn — it is
  // kept in storage, but it is not counted and it is not exported as if it
  // were an approval of something that still ships.
  var currentIds = {};
  data.items.forEach(function (it) { currentIds[it.id] = true; });

  function liveMarks() {
    var out = {};
    Object.keys(marks).forEach(function (k) {
      if (currentIds[k]) out[k] = marks[k];
    });
    return out;
  }

  function orphanCount() {
    var n = 0;
    Object.keys(marks).forEach(function (k) { if (!currentIds[k]) n++; });
    return n;
  }

  function exportPayload() {
    return {
      exportedAt: new Date().toISOString(),
      fingerprint: data.sourceFingerprint,
      marks: liveMarks(),
    };
  }

  function download() {
    var blob = new Blob([JSON.stringify(exportPayload(), null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'pirchchat-review-marks.json';
    // The anchor has to be in the document for the click to reach the
    // browser, and the object URL has to outlive the click: revoking it in
    // the same tick cancelled the download, and the marks existed only in
    // this browser.
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 800);
  }
  document.getElementById('exportBtn').addEventListener('click', download);

  document.getElementById('copyBtn').addEventListener('click', function () {
    var txt = JSON.stringify(exportPayload());
    if (!navigator.clipboard || !navigator.clipboard.writeText) {
      showWarning('This browser will not copy to the clipboard. Use Export JSON instead.');
      return;
    }
    navigator.clipboard.writeText(txt).then(function () {
      document.getElementById('copyBtn').textContent = 'Copied ✓';
      setTimeout(function () { document.getElementById('copyBtn').textContent = 'Copy JSON'; }, 1500);
    }, function () {
      showWarning('The clipboard was refused. Use Export JSON instead — the marks are still here.');
    });
  });

  document.getElementById('importBtn').addEventListener('click', function () {
    var txt = window.prompt('Paste a previously exported JSON to merge:');
    if (!txt) return;
    var parsed;
    try {
      parsed = JSON.parse(txt);
      if (!parsed || typeof parsed.marks !== 'object') throw new Error('no marks');
    } catch (e) {
      window.alert('Could not parse that JSON.');
      return;
    }
    // The export names the catalogue it was made against. If that is not
    // this one, the ids mean different things — say so instead of merging
    // quietly.
    if (parsed.fingerprint && parsed.fingerprint !== data.sourceFingerprint) {
      showWarning('That export was made against a different catalogue (fingerprint '
        + parsed.fingerprint + ', this one is ' + data.sourceFingerprint + '). '
        + 'Only marks that still match a current row were merged.');
    }
    var merged = 0, skipped = 0;
    Object.keys(parsed.marks).forEach(function (k) {
      if (!currentIds[k]) { skipped++; return; }
      marks[k] = parsed.marks[k];
      merged++;
    });
    save();
    if (skipped) {
      showWarning(skipped + ' mark' + (skipped === 1 ? '' : 's') + ' in that export did not match '
        + 'any current row and were not merged.');
    }
    window.location.reload();
  });

  var orphans = orphanCount();
  if (orphans) {
    showWarning(orphans + ' saved mark' + (orphans === 1 ? '' : 's') + ' refer'
      + (orphans === 1 ? 's' : '') + ' to text that has changed or been withdrawn. '
      + 'They are not counted and are not exported.');
  }
  renderWarning();

  updateProgress();
})();
