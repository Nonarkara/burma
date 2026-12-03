// Career Navigator submit contract — the server must not score a path that
// does not exist, and a stale browser catalogue must be told, not answered.
//
// What this guards:
//   1. A selection path the catalogue does not contain produces NO trait
//      verdict. The old code looked up the last id in the path, missed, left
//      every weight at zero and returned the first trait as the "dominant"
//      one — a confident systems-thinking reflection for a choice nobody
//      made. An honest product answers "this was not scored".
//   2. A quest version the server does not hold is rejected, so a browser
//      left open across a catalogue edit cannot be scored against rules it
//      never saw.
//   3. The quest id in the body must agree with the quest id in the route.
//      The response echoes the authoritative id, never the client's.
//   4. A valid submission still scores, and still returns the server's own
//      verdict — the browser never scores on its own.
//   5. The browser records when the quest OPENED, not when it submitted.
//      A startedAt stamped at submit time is always ~zero, so the duration
//      the platform reports is not the duration the user spent.
//   6. A stale catalogue is answered by reloading the catalogue, not by
//      retrying the same stale copy forever.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('..', import.meta.url);
const moduleUrl = (source) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');

const scenariosUrl = new URL('functions/data/quest-scenarios.js', root).href;
const submitSource = fs.readFileSync(new URL('functions/api/quest/[id]/submit.js', root), 'utf8')
  .replace("'../../../data/quest-scenarios.js'", JSON.stringify(scenariosUrl));
const { onRequestPost } = await import(moduleUrl(submitSource));

const { SCENARIOS } = await import(scenariosUrl);
const questJs = fs.readFileSync(new URL('web/quest.js', root), 'utf8');

const QUEST_ID = SCENARIOS[0].id;
const CHOICE_ID = SCENARIOS[0].choices[0].id;

function submit(body, id = QUEST_ID) {
  return onRequestPost({
    params: { id },
    request: new Request(`https://site.test/api/quest/${id}/submit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
}

function base(overrides = {}) {
  return {
    questId: QUEST_ID,
    questVersion: SCENARIOS[0].version,
    selectionPath: [CHOICE_ID],
    startedAt: '2026-12-03T09:00:00.000Z',
    completedAt: '2026-12-03T09:03:12.000Z',
    ...overrides,
  };
}

test('a choice id the catalogue does not hold produces no trait verdict', async () => {
  const res = await submit(base({ selectionPath: ['a-choice-that-was-never-offered'] }));
  assert.equal(res.status, 409, 'an unscorable path must not return 200');
  const body = await res.json();
  assert.notEqual(body.ok, true, 'a rejection must not carry a success flag');
  assert.equal(body.error, 'stale_catalogue');
  assert.equal(body.dominantTrait, undefined, 'no trait may be declared');
  assert.equal(body.reflection, undefined, 'no reflection may be shown');
  assert.equal(body.weights, undefined, 'no trait weights may be returned');
});

test('a selection path with an unknown step is reported as a stale catalogue', async () => {
  // The browser is holding an older catalogue whose choice id was renamed.
  const res = await submit(base({ selectionPath: ['step-one', 'step-two-that-was-renamed'] }));
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.error, 'stale_catalogue');
  assert.equal(body.dominantTrait, undefined);
});

test('an empty selection path is rejected', async () => {
  const res = await submit(base({ selectionPath: [] }));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_selection_path');
});

test('a quest version the server does not hold is refused, not silently rescored', async () => {
  const res = await submit(base({ questVersion: 999 }));
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.error, 'quest_version_mismatch');
  assert.equal(body.dominantTrait, undefined);
});

test('a body that names a different quest than the route is refused', async () => {
  const res = await submit(base({ questId: 'mm-rice-mill-decision' }), QUEST_ID);
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, 'quest_id_mismatch');
  assert.equal(body.dominantTrait, undefined);
});

test('a valid submission is scored by the server and echoes the authoritative quest id', async () => {
  const res = await submit(base());
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.submission.questId, QUEST_ID);
  assert.equal(body.choiceId, CHOICE_ID);
  assert.ok(body.dominantTrait, 'the server must return its own verdict');
  assert.ok(body.reflection && body.reflection.my, 'the server must return a Burmese reflection');
  assert.ok(body.weights, 'the server must return the raw trade-off weights');
});

test('the browser records when the quest opened, not when it submitted', () => {
  // startedAt stamped inside submit() is always ~zero, so the completion
  // time the platform reports is not the time the user actually spent.
  const submitFn = questJs.slice(questJs.indexOf('function submit('));
  const startedAtInSubmit = /startedAt:\s*new Date\(\)/.test(submitFn.slice(0, submitFn.indexOf('\n}')));
  assert.ok(!startedAtInSubmit, 'startedAt must not be stamped at submit time');
  assert.ok(/questStartedAt/.test(questJs), 'the quest must record its own start time');
});

test('a stale catalogue is answered by reloading the catalogue', () => {
  // Retrying the same stale copy loops forever: the user clicks "try again",
  // the same stale choice id is submitted, the same 409 comes back.
  assert.ok(/stale_catalogue/.test(questJs), 'the client must recognise a stale catalogue');
  assert.ok(/catalogue\s*=\s*null/.test(questJs), 'the client must drop the stale catalogue');
});
