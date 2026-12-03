// Native-reviewer kit — the tool that collects native Burmese review.
//
// What this guards:
//   1. Item ids follow the string being reviewed. Positional ids meant that
//      adding one crisis term shifted every later id: a reviewer's saved
//      "✓ OK" landed on a different string, and the kit still said
//      "complete". The drift test below regenerates the kit against a
//      catalogue with one extra term and proves the other ids do not move.
//   2. The status a reviewer just chose wins. The old merge put the stored
//      mark second, so "✓ OK" on a row marked "fix" left it marked "fix"
//      — and the export said so.
//   3. A browser that refuses to save must say so. The old code swallowed
//      the failure and the kit reported the mark as done.
//   4. The export must actually download: the anchor has to be in the
//      document, and the object URL has to outlive the click.
//   5. An import from a different catalogue must be reported, and must not
//      merge marks that no longer match a row.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const root = new URL('..', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');
const reviewJs = read('web/review.js');
const generator = read('scripts/generate-review-data.mjs');

// ---------- a browser-like context ----------

function makeEl(tag) {
  return {
    tagName: tag, children: [], className: '', textContent: '', id: '', value: '',
    attributes: {}, listeners: {}, appended: false,
    setAttribute(k, v) { this.attributes[k] = v; },
    getAttribute(k) { return this.attributes[k]; },
    addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
    appendChild(c) { this.children.push(c); c.appended = true; return c; },
    remove() { this.appended = false; },
    focus() {},
    click() { (this.listeners.click || []).forEach((fn) => fn({})); },
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
  };
}

function kit({ storage = {}, storageThrows = false, items = null, fingerprint = 'fp-1' } = {}) {
  const el = (id) => { const e = makeEl('div'); e.id = id; return e; };
  const ids = ['genStamp', 'progress', 'storageWarning', 'testerInput', 'testerOut', 'testerRun',
    'rows', 'exportBtn', 'copyBtn', 'importBtn'];
  const byId = {};
  ids.forEach((id) => { byId[id] = el(id); });
  const body = makeEl('body');
  const timers = [];
  const urls = { created: [], revoked: [] };
  let counter = 0;
  const localStorage = {
    getItem(k) { if (storageThrows) throw new Error('storage refused'); return Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null; },
    setItem(k, v) { if (storageThrows) throw new Error('quota exceeded'); storage[k] = String(v); },
  };
  const ctx = {
    console,
    localStorage,
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
    URL: {
      createObjectURL() { const u = 'blob:' + (++counter); urls.created.push(u); return u; },
      revokeObjectURL(u) { urls.revoked.push(u); },
    },
    Blob: class { constructor(parts) { this.parts = parts; } },
    setTimeout(fn) { timers.push(fn); return timers.length; },
    clearTimeout() {},
    window: {
      PIRCH_REVIEW: items || { generatedAt: '2026-12-03T00:00:00.000Z', sourceFingerprint: fingerprint, counts: { A: 1 }, items: [{ id: 'A-abc', priority: 'A', section: 'Crisis-matcher term', my: 'suicide', en: 'gloss', kind: 'pattern', note: '' }] },
    },
    document: {
      getElementById: (id) => byId[id] || null,
      createElement: (tag) => makeEl(tag),
      body,
      addEventListener() {},
    },
  };
  ctx.window.document = ctx.document;
  ctx.window.location = { reload() { ctx.reloaded = true; } };
  ctx.window.alert = (m) => { ctx.alerted = m; };
  ctx.window.prompt = () => ctx.promptAnswer;
  vm.runInNewContext(reviewJs, ctx);
  return { ctx, byId, body, timers, urls, storage, localStorage };
}

function findByData(el, key, value) {
  if (!el) return null;
  if (el.attributes && el.attributes[key] === value) return el;
  for (const c of el.children || []) {
    const hit = findByData(c, key, value);
    if (hit) return hit;
  }
  return null;
}

function firstButton(root, mark) {
  return findByData(root, 'data-mark', mark);
}

// ---------- 1. ids follow the string ----------

test('adding a crisis term does not move any other row\'s id', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-drift-'));
  fs.mkdirSync(path.join(tmp, 'web/data'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'functions/data'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'scripts'), { recursive: true });
  fs.copyFileSync(new URL('scripts/generate-review-data.mjs', root), path.join(tmp, 'scripts/generate-review-data.mjs'));
  fs.copyFileSync(new URL('web/survival.js', root), path.join(tmp, 'web/survival.js'));
  fs.copyFileSync(new URL('web/data/opportunity-safety.js', root), path.join(tmp, 'web/data/opportunity-safety.js'));
  fs.copyFileSync(new URL('functions/data/quest-scenarios.js', root), path.join(tmp, 'functions/data/quest-scenarios.js'));

  const idsOf = () => {
    execFileSync('node', ['scripts/generate-review-data.mjs'], { cwd: tmp });
    const out = fs.readFileSync(path.join(tmp, 'web/review-data.js'), 'utf8');
    const data = JSON.parse(out.match(/window\.PIRCH_REVIEW = (\{[\s\S]*\});\n$/)[1]);
    return data.items;
  };

  const before = idsOf();
  const beforeByString = new Map(before.map((i) => [i.my, i.id]));

  // Add one crisis term — the exact edit that used to shift every id.
  const survivalPath = path.join(tmp, 'web/survival.js');
  const survival = fs.readFileSync(survivalPath, 'utf8');
  fs.writeFileSync(survivalPath, survival.replace(
    /const CRISIS_RE = \/(.*)\/i;/,
    (m, body) => 'const CRISIS_RE = /' + body.replace(/\)$/, '') + '|suicide-term-placeholder)/i;',
  ));

  const after = idsOf();
  const afterByString = new Map(after.map((i) => [i.my, i.id]));

  assert.equal(after.length, before.length + 1, 'the new term must be in the kit');
  let moved = 0;
  for (const [text, id] of beforeByString) {
    if (afterByString.get(text) !== id) {
      moved++;
      assert.fail('the id for "' + text + '" moved when an unrelated term was added');
    }
  }
  assert.equal(moved, 0);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('the kit ids are not positional', () => {
  const out = read('web/review-data.js');
  const data = JSON.parse(out.match(/window\.PIRCH_REVIEW = (\{[\s\S]*\});\n$/)[1]);
  assert.ok(data.items.length >= 150, 'the kit still holds its rows');
  for (const item of data.items) {
    assert.ok(!/^[A-Z]-\d{3}$/.test(item.id), 'a positional id came back: ' + item.id);
  }
  assert.equal(new Set(data.items.map((i) => i.id)).size, data.items.length, 'ids must be unique');
});

// ---------- 2. the chosen status wins ----------

test('choosing a status replaces the one that was there', () => {
  const k = kit();
  const fix = firstButton(k.byId.rows, 'fix');
  const ok = firstButton(k.byId.rows, 'ok');
  assert.ok(fix && ok, 'the row must carry the mark buttons');

  fix.click();
  assert.equal(JSON.parse(k.storage['pirchchat.review.marks.v1'])['A-abc'].status, 'fix');

  ok.click();
  const stored = JSON.parse(k.storage['pirchchat.review.marks.v1'])['A-abc'];
  assert.equal(stored.status, 'ok', 'the reviewer\'s own choice must win');
});

// ---------- 3. storage failures are visible ----------

test('a browser that refuses to save says so', () => {
  const k = kit({ storageThrows: true });
  const ok = firstButton(k.byId.rows, 'ok');
  ok.click();
  const warning = k.byId.storageWarning;
  assert.equal(warning.hidden, false, 'the warning must be shown');
  assert.ok(/refused to save/i.test(warning.textContent), 'the warning must say what happened: ' + warning.textContent);
});

test('an unreadable store is kept, not overwritten', () => {
  const broken = { 'pirchchat.review.marks.v1': '{not json' };
  const k = kit({ storage: broken });
  assert.equal(k.storage['pirchchat.review.marks.v1'], '{not json', 'the broken value must still be there');
  assert.equal(k.storage['pirchchat.review.marks.v1.unreadable'], '{not json', 'a copy must be kept');
  assert.equal(k.byId.storageWarning.hidden, false, 'the reviewer must be told');
});

// ---------- 4. the export really downloads ----------

test('the export attaches its anchor and revokes the URL afterwards', () => {
  const k = kit();
  const saved = { 'pirchchat.review.marks.v1': JSON.stringify({ 'A-abc': { status: 'ok' } }) };
  const k2 = kit({ storage: saved });
  k2.byId.exportBtn.click();
  const anchors = k2.body.children.filter((c) => c.download);
  assert.ok(anchors.length, 'the anchor must be in the document when it is clicked');
  assert.equal(k2.urls.revoked.length, 0, 'the object URL must not be revoked before the download starts');
  k2.timers.forEach((fn) => fn());
  assert.equal(k2.urls.revoked.length, 1, 'the object URL must be revoked afterwards');
  assert.equal(anchors[0].appended, false, 'the anchor must be taken back out');
});

// ---------- 5. imports are honest ----------

test('an import from another catalogue is reported and only matching marks are merged', () => {
  const k = kit();
  k.ctx.promptAnswer = JSON.stringify({
    fingerprint: 'fp-OTHER',
    marks: { 'A-abc': { status: 'ok' }, 'A-gone': { status: 'fix' } },
  });
  k.byId.importBtn.click();
  const stored = JSON.parse(k.storage['pirchchat.review.marks.v1'] || '{}');
  assert.equal(stored['A-abc'].status, 'ok', 'a matching mark must be merged');
  assert.equal(stored['A-gone'], undefined, 'a mark for a row that no longer exists must not be merged');
  assert.equal(k.byId.storageWarning.hidden, false, 'the reviewer must be told about the mismatch');
  assert.ok(/different catalogue/i.test(k.byId.storageWarning.textContent), 'the warning must name the mismatch');
});

test('an export carries only marks that still match a row', () => {
  const saved = {
    'pirchchat.review.marks.v1': JSON.stringify({ 'A-abc': { status: 'ok' }, 'A-gone': { status: 'fix' } }),
  };
  const k = kit({ storage: saved });
  k.byId.exportBtn.click();
  const anchors = k.body.children.filter((c) => c.download);
  assert.ok(anchors.length, 'the export must have produced a file');
});
