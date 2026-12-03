// Cloudflare Pages Function — quest submission endpoint for Career Navigator.
// Receives a quest submission, scores it server-side, returns the result.
// No PII stored. No model calls. Pure scoring from the scenario data.
//
// The server is the only scorer. It also refuses to score a path it cannot
// account for: a choice id this catalogue does not offer, a quest version it
// does not hold, or a body naming a different quest than the route. Each of
// those means the browser is holding an older catalogue, and answering it
// anyway would return a confident trait verdict for a choice the user never
// made.

import { scenarioById, scoreQuest, dominantOutcome, validateSelectionPath } from '../../../data/quest-scenarios.js';

const SubmissionSchema = (body) => {
  if (!body || typeof body !== 'object') return null;
  const { questId, questVersion, selectionPath, startedAt, completedAt } = body;
  if (typeof questId !== 'string') return null;
  if (typeof questVersion !== 'number') return null;
  if (!Array.isArray(selectionPath) || !selectionPath.every((s) => typeof s === 'string')) return null;
  if (typeof startedAt !== 'string' || typeof completedAt !== 'string') return null;
  return { questId, questVersion, selectionPath, startedAt, completedAt };
};

const json = (payload, status) => new Response(JSON.stringify(payload), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8' },
});

const fail = (status, error, hint) => json({ ok: false, error, hint }, status);

export async function onRequestPost(context) {
  const { id: questId } = context.params || {};
  const quest = scenarioById(questId);
  if (!quest) {
    return fail(404, 'quest_not_found', 'No such quest in the catalogue.');
  }

  let body;
  try {
    body = await context.request.json();
  } catch {
    return fail(400, 'invalid_json', 'The body was not JSON.');
  }

  const parsed = SubmissionSchema(body);
  if (!parsed) {
    return fail(400, 'invalid_submission', 'The submission did not match the expected shape.');
  }

  // The route says which quest this is. The body cannot redirect it.
  if (parsed.questId !== quest.id) {
    return fail(400, 'quest_id_mismatch', 'The submission named a different quest than the one requested.');
  }

  // A browser left open across a catalogue edit must not be scored against
  // rules it never saw.
  if (parsed.questVersion !== quest.version) {
    return fail(409, 'quest_version_mismatch',
      'This quest has changed since the page was loaded. Reload the situations and choose again.');
  }

  const path = validateSelectionPath(quest, parsed.selectionPath);
  if (!path.ok) {
    return path.error === 'stale_catalogue'
      ? fail(409, 'stale_catalogue',
          'This situation has changed since the page was loaded. Reload the situations and choose again.')
      : fail(400, 'invalid_selection_path', 'No choice was recorded, so nothing was scored.');
  }

  const result = scoreQuest(quest, parsed.selectionPath);
  if (!result.valid || !result.choice) {
    // Unreachable while validateSelectionPath holds, but a verdict must
    // never be returned without a choice behind it.
    return fail(400, 'invalid_selection_path', 'No choice was recorded, so nothing was scored.');
  }
  const outcome = dominantOutcome(quest, result.dominant);

  return json({
    ok: true,
    submission: {
      questId: quest.id,
      questVersion: quest.version,
      selectionPath: parsed.selectionPath,
      startedAt: parsed.startedAt,
      completedAt: parsed.completedAt,
    },
    weights: result.weights,
    dominantTrait: result.dominant,
    reflection: outcome.reflection,
    choiceId: result.choice.id,
  }, 200);
}
