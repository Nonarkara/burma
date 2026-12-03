// Generate web/review-data.js — the native-reviewer kit's data.
//
// Extracts every machine-drafted Burmese string from source at build time:
//   PRIORITY A — crisis-matcher terms (web/survival.js CRISIS_RE)
//   PRIORITY B — hotlines (web/survival.js HOTLINES)
//   PRIORITY C — survival cards (web/survival.js GUIDE) + safety points
//   PRIORITY G — quest scenarios (functions/data/quest-scenarios.js)
//
// The reviewer walks web/review.html; marks are stored in that browser and
// exported as JSON. This file is committed; tests/review-data.test.mjs
// fails the build if source strings drift without a regeneration.
//
// Usage: node scripts/generate-review-data.mjs

import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';

const read = (p) => fs.readFileSync(p, 'utf8');

// ---------- PRIORITY A: crisis terms ----------
// Parse the CRISIS_RE source line and split top-level alternations so the
// reviewer sees exactly the terms that ship, not a paraphrase.
const survivalSrc = read('web/survival.js');
const m = survivalSrc.match(/const CRISIS_RE = \/(.*)\/i;/);
if (!m) throw new Error('CRISIS_RE not found in web/survival.js');
let body = m[1];
if (body.startsWith('^') || body.endsWith('$')) body = body.replace(/^\^/, '').replace(/\$$/, '');
// The whole alternation is wrapped in one outer paren; strip exactly that
// pair, then split top-level (depth-0) alternations.
body = body.replace(/^\(/, '').replace(/\)$/, '');
const terms = [];
let depth = 0, cur = '';
for (const ch of body) {
  if (ch === '\\') { cur += ch; continue; } // keep escape pairs intact (next char handled below)
  if (ch === '(') { depth++; cur += ch; continue; }
  // Never let the depth go negative: an unbalanced ')' would make every
  // later '|' look like it was nested, and the whole tail of the list
  // would collapse into one term.
  if (ch === ')') { if (depth > 0) depth--; cur += ch; continue; }
  if (ch === '|' && depth === 0) { if (cur.trim()) terms.push(cur.trim()); cur = ''; continue; }
  cur += ch;
}
if (cur.trim()) terms.push(cur.trim());
// merge escaped pipes back (there are none today, but stay safe)
for (let i = terms.length - 1; i >= 0; i--) {
  if (/\\$/.test(terms[i]) && terms[i + 1]) { terms.splice(i, 2, terms[i].slice(0, -1) + '|' + terms[i + 1]); }
}

// Known meanings (English gloss for the reviewer's orientation — the
// reviewer's job is to confirm or correct, not to translate blind).
const GLOSS = {
  'suicide': 'EN — self-harm intent',
  'kill myself': 'EN — self-harm intent',
  'self[- ]?harm': 'EN — self-harm (self or self-harm / self-harm hyphen variants)',
  'ฆ่าตัวตาย': 'TH — suicide',
  'မိမိကိုယ်': 'MY — provisional self-pronoun fallback (A12: NOT a real suicide term; needs native replacement)',
  'traffick': 'EN — trafficking stem',
  'exploit': 'EN — exploitation stem',
  'လူ\\s*ကုန်\\s*ကူး': 'MY — human trafficking (requires လူ prefix so commerce ကုန်ကူးလုပ်ငန်း does not trigger)',
  'ล่อลวง': 'TH — lure/deceive',
  'deport': 'EN — deportation stem',
  'เนรเทศ': 'TH — deport/exile',
  'နေရပ်ပြန်.*အတင်း': 'MY — forced return home (pattern)',
  '\\b(?:rape[ds]?|raping|rapists?)\\b': 'EN — rape, whole-word only (grape/scrape/drape safe)',
  'ข่มขืน': 'TH — rape',
  'မုဒိမ်း': 'MY — rape',
  'abuse': 'EN — abuse',
  'ทำร้าย': 'TH — assault/harm',
  'အနိုင်ကျင့်': 'MY — abuse/oppress',
};

// ---------- PRIORITY B/C: survival data via vm (browser script) ----------
const ctx = { window: {} };
vm.runInNewContext(survivalSrc, ctx);
const S = ctx.window.PirchSurvival;
if (!S) throw new Error('PirchSurvival not produced by web/survival.js');

let safetyPoints = [];
try {
  const safetyCtx = { window: {} };
  vm.runInNewContext(read('web/data/opportunity-safety.js'), safetyCtx);
  safetyPoints = safetyCtx.window.PirchOpportunitySafety.points || [];
} catch (e) { safetyPoints = []; }

// ---------- PRIORITY G: quest catalogue ----------
const questB64 = Buffer.from(read('functions/data/quest-scenarios.js')).toString('base64');
const quest = await import('data:text/javascript;base64,' + questB64);
const { SCENARIOS, TRAIT_LABELS } = quest;

// ---------- assemble ----------
//
// Item ids are derived from the string being reviewed, not from its position
// in the list. Positional ids (A-001, A-002, …) meant that adding one crisis
// term shifted every later id: a reviewer's saved "✓ OK" landed on a
// different string the next time the kit was generated, and the kit still
// reported "complete". A content-derived id stays with its string.
const items = [];
const id = (priority, key) => priority + '-' + crypto.createHash('sha256')
  .update(String(priority) + '|' + String(key)).digest('hex').slice(0, 10);
const usedIds = new Map();
const push = (priority, section, my, extra) => {
  // The id follows the string being reviewed. If two rows carry the same
  // string, the second gets a suffix — but both still refer to that string.
  const base = id(priority, my);
  let key = base, n = 1;
  while (usedIds.has(key)) key = base + '-' + (++n);
  usedIds.set(key, true);
  items.push(Object.assign({
    id: key,
    priority, section, my,
  }, extra));
};

for (const t of terms) {
  push('A', 'Crisis-matcher term', t, {
    en: GLOSS[t] || 'EN/TH — confirm this pattern fires correctly and has no false positives',
    kind: 'pattern', note: 'Validates: fires when it should, silent when it should not. Known gap: no real Burmese suicide term (A12).',
  });
}
for (const h of S.HOTLINES || []) {
  push('B', 'Hotline listing', h.name + (h.num ? ' — ' + h.num : ''), {
    en: (h.lang || '') + ' · ' + (h.note || ''),
    kind: 'fact', note: 'Validates: number, language, and the honesty of the note.',
  });
}
for (const g of S.GUIDE || []) {
  push('C', 'Survival card — ' + (g.title_en || g.title || ''), g.title_my || '', {
    en: g.body_en || '',
    myBody: g.body_my || '', kind: 'pair',
    note: 'Validates: Burmese title + body read naturally and say what the English says.',
  });
}
for (const p of safetyPoints) {
  push('C', 'Safety point — ' + (p.title_en || ''), p.title_my || '', {
    en: p.summary_en || '',
    myBody: p.summary_my || '', kind: 'pair',
    note: 'Validates: Burmese summary reads naturally; source honesty kept.',
  });
}
for (const [k, v] of Object.entries(TRAIT_LABELS)) {
  push('G', 'Trait label — ' + k, v.my, {
    en: v.en, kind: 'pair',
    note: 'Names a practice, never a person (AGENTS.md §1.4 discovery-not-diagnosis).',
  });
}
for (const s of SCENARIOS) {
  const pushScenario = (what, en, my, note) => push('G', s.id + ' — ' + what, my || '', {
    en: en || '', kind: 'pair', note: note || 'Machine-drafted Burmese — correct word choice, register, naturalness.',
  });
  pushScenario('title', s.title.en, s.title.my);
  pushScenario('role', s.role.en, s.role.my);
  pushScenario('premise', s.premise.en, s.premise.my);
  (s.constraints?.en || []).forEach((e, i) => pushScenario('constraint ' + (i + 1), e, (s.constraints?.my || [])[i]));
  (s.choices || []).forEach((c, i) => pushScenario('choice ' + (i + 1) + ' (' + c.id + ')', c.label.en, c.label.my));
  (s.outcomes || []).forEach((o) => pushScenario('reflection (' + o.trait + ')', o.reflection.en, o.reflection.my));
}

const data = {
  generatedAt: new Date().toISOString(),
  sourceFingerprint: crypto.createHash('sha256')
    .update(survivalSrc + read('functions/data/quest-scenarios.js') + read('web/data/opportunity-safety.js'))
    .digest('hex').slice(0, 16),
  counts: Object.fromEntries(['A', 'B', 'C', 'G'].map((p) => [p, items.filter((i) => i.priority === p).length])),
  items,
};

const out = '// GENERATED by scripts/generate-review-data.mjs — do not hand-edit.\n'
  + '// Regenerate: node scripts/generate-review-data.mjs\n'
  + 'window.PIRCH_REVIEW = ' + JSON.stringify(data, null, 2) + ';\n';
fs.writeFileSync('web/review-data.js', out);
console.log('review-data: ' + items.length + ' items — A:' + data.counts.A + ' B:' + data.counts.B + ' C:' + data.counts.C + ' G:' + data.counts.G);
