// The design law, applied to every file that can carry it.
//
// The old guard read one stylesheet (dashboard.css) and checked three
// properties in it. Everything else — style.css, room.css, research.css,
// review.css, watch-stage.css, and the scripts that build the UI — was
// unchecked, so a rounded corner or a dropped rule could land anywhere
// else and the guard would still be green.
//
// What this guards:
//   1. CSS has no line comments. A header written with "//" is not a
//      comment: the parser reads it as the prelude of the next rule and
//      drops that rule whole. It happened — the watch stage's own rule
//      was swallowed, so the stage never became a fixed overlay.
//   2. Sharp corners only: border-radius may be 0 and nothing else.
//   3. No drop shadows, no gradients, no glass.
//   4. No reflex motion: transition: all / transition-all.
//   5. The house face comes first in every font stack. Inter, Roboto,
//      system-ui and Sarabun are never the primary face.
//   6. No emoji code points in any interface file. Typographic marks
//      (✓ ✗ ★) are house symbols; emoji are not.
//   7. Every stylesheet a page loads is loaded by a page that wires it.
//      A stylesheet nothing references, or a stage markup on a page
//      whose script never touches it, is dead weight shipped to readers.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = new URL('..', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');
const webDir = new URL('web/', root);

const cssFiles = fs.readdirSync(webDir).filter((f) => f.endsWith('.css')).sort();
const jsFiles = fs.readdirSync(webDir).filter((f) => f.endsWith('.js')).sort();
const htmlFiles = fs.readdirSync(webDir).filter((f) => f.endsWith('.html')).sort();

assert.ok(cssFiles.length >= 6, 'the guard must see every stylesheet, found ' + cssFiles.join(', '));

// Strip /* */ comments so a rule mentioned in prose is not read as a rule.
const withoutComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '');

// Emoji blocks, plus a dingbat that carries the emoji presentation
// selector (U+FE0F). A plain ✓ or ★ is a typographic mark and stays.
const EMOJI = /[\u{1F000}-\u{1FAFF}]|[\u{2600}-\u{27BF}]\u{FE0F}/u;

const values = (src, prop) =>
  [...src.matchAll(new RegExp(prop + ':\\s*([^;]+);', 'g'))].map((m) => m[1].trim());

test('no stylesheet uses // line comments — CSS has none, and the parser drops the rule', () => {
  for (const file of cssFiles) {
    const stripped = withoutComments(read('web/' + file));
    const bad = stripped.split('\n')
      .map((line, i) => [i + 1, line])
      .filter(([, line]) => /(^|[^:])\/\//.test(line));
    assert.equal(bad.length, 0, file + ' has a // line comment, which the CSS parser reads as a selector:\n' +
      bad.map(([n, l]) => '  line ' + n + ': ' + l.trim()).join('\n'));
  }
});

test('every stylesheet keeps sharp corners', () => {
  let declared = 0;
  for (const file of cssFiles) {
    for (const v of values(read('web/' + file), 'border-radius')) {
      declared++;
      assert.match(v, /^0(px|%)?(\s*!important)?$/, file + ': a rounded corner crept in: ' + v);
    }
  }
  assert.ok(declared > 0, 'no radius declarations found — the law is not being applied');
});

test('no stylesheet carries a drop shadow or a gradient', () => {
  for (const file of cssFiles) {
    const css = read('web/' + file);
    for (const v of values(css, 'box-shadow')) {
      assert.match(v, /^none(\s*!important)?$/, file + ': a drop shadow crept in: ' + v);
    }
    assert.ok(!/linear-gradient|radial-gradient|conic-gradient/.test(css), file + ': a gradient crept in');
    assert.ok(!/backdrop-filter/.test(css), file + ': glass crept in');
  }
});

test('no stylesheet uses reflex motion', () => {
  for (const file of cssFiles) {
    const css = read('web/' + file);
    assert.ok(!/transition\s*:\s*all/i.test(css), file + ': transition: all is banned');
    assert.ok(!/animation\s*:\s*[a-z-]*\binfinite/i.test(css), file + ': an endless animation is banned');
  }
});

test('the house face comes first in every font stack', () => {
  const banned = /^(inter|roboto|system-ui|sarabun)$/i;
  let stacks = 0;
  for (const file of cssFiles) {
    for (const v of values(read('web/' + file), 'font-family')) {
      const first = v.split(',')[0].trim().replace(/^['"]|['"]$/g, '');
      stacks++;
      assert.ok(!banned.test(first), file + ': the primary face must not be ' + first);
    }
  }
  assert.ok(stacks > 0, 'no font stacks found — the guard is not looking at anything');
});

test('no interface file carries an emoji', () => {
  for (const file of [...jsFiles, ...htmlFiles, ...cssFiles]) {
    const src = read('web/' + file);
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const hit = EMOJI.exec(lines[i]);
      assert.equal(hit, null, file + ':' + (i + 1) + ' carries an emoji (' + hit?.[0] + ')');
    }
  }
});

test('the watch stage exists only where it is wired', () => {
  // The stage markup and the script that fills it must live on the same
  // page. An orphan stage is a dead overlay: markup and a stylesheet
  // shipped to readers, wired to nothing.
  const pagesWithStage = htmlFiles.filter((f) => read('web/' + f).includes('id="watchStage"'));
  assert.deepEqual(pagesWithStage, ['dashboard.html'], 'the stage markup is on a page that does not wire it');
  for (const file of pagesWithStage) {
    const html = read('web/' + file);
    assert.ok(/src="chat-client\.js/.test(html), file + ': the stage needs the script that fills it');
  }
  // And the stylesheet is referenced by exactly the pages that carry the
  // stage — no page loads rules it never uses.
  const pagesWithCss = htmlFiles.filter((f) => read('web/' + f).includes('watch-stage.css'));
  assert.deepEqual(pagesWithCss.sort(), pagesWithStage.sort(), 'watch-stage.css is loaded by a page with no stage');
});

test('the stage ships in both languages', () => {
  const html = read('web/dashboard.html');
  const stage = html.slice(html.indexOf('id="watchStage"'), html.indexOf('</section>', html.indexOf('id="watchStage"')));
  for (const sel of ['watch-stage__title', 'watch-stage__note', 'watch-stage__link']) {
    const tag = stage.slice(stage.indexOf(sel));
    const line = tag.slice(0, tag.indexOf('>') + 1);
    assert.ok(/data-en="[^"]+"/.test(line), sel + ' has no English text');
    assert.ok(/data-my="[^"]*[က-႟]/.test(line), sel + ' has no Burmese text');
  }
});

test('the full-screen watch player stays hidden until the room starts watching', () => {
  assert.match(read('web/dashboard.html'), /<section[^>]+id="watchStage"[^>]+\bhidden\b/);
  assert.match(read('web/watch-stage.css'), /\.watch-stage\[hidden\]\s*\{\s*display:\s*none\s*;/);
});
