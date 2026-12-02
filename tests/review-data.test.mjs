// review-data drift test — web/review-data.js must match the current source
// strings. If survival.js, quest-scenarios.js or opportunity-safety.js
// changed without `node scripts/generate-review-data.mjs`, this fails the
// build — the reviewer kit would otherwise show strings that no longer ship.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import vm from 'node:vm';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

const committed = read('web/review-data.js');
const m = committed.match(/window\.PIRCH_REVIEW = (\{[\s\S]*\});\n$/);
assert.ok(m, 'web/review-data.js must contain window.PIRCH_REVIEW');
const data = JSON.parse(m[1]);

test('review-data fingerprint matches current source strings', () => {
  const fp = crypto.createHash('sha256')
    .update(read('web/survival.js') + read('functions/data/quest-scenarios.js') + read('web/data/opportunity-safety.js'))
    .digest('hex').slice(0, 16);
  assert.equal(data.sourceFingerprint, fp,
    'source strings changed — run: node scripts/generate-review-data.mjs');
});

test('review-data is complete and internally consistent', () => {
  assert.ok(data.items.length >= 150, 'expected ~170 items, got ' + data.items.length);
  for (const p of ['A', 'B', 'C', 'G']) {
    assert.equal(data.counts[p], data.items.filter((i) => i.priority === p).length,
      'count mismatch for priority ' + p);
  }
  for (const i of data.items) {
    assert.ok(i.id && i.priority && i.section, 'item missing identity: ' + JSON.stringify(i).slice(0, 80));
  }
});

test('every crisis pattern in the kit compiles as a RegExp', () => {
  const patterns = data.items.filter((i) => i.priority === 'A');
  assert.ok(patterns.length >= 15, 'crisis terms went missing');
  for (const p of patterns) {
    assert.doesNotThrow(() => new RegExp(p.my, 'i'), 'bad pattern: ' + p.my);
  }
});

test('the committed kit loads in a browser-like context', () => {
  const ctx = { window: {} };
  vm.runInNewContext(committed, ctx);
  assert.ok(ctx.window.PIRCH_REVIEW.items.length, 'PIRCH_REVIEW did not attach');
});
