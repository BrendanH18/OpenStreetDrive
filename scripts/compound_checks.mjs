// Forced choices, track parity, saved history and model budgets for the two compound drives.
import { fileURLToPath } from "node:url";
import { failures } from "../static/js/bench/metrics.js";
import { questionBudget } from "../static/js/brain/introspect.js";
import { setupChallenge } from "../static/js/lab/evaluation.js";
import { EVALUATION_SCHEMA, validateEvaluation } from "../static/js/lab/history.js";
import { auditRecording, DEFAULT_INPUT_TOKEN_TARGET } from "./audit_jev_tokens.mjs";
import { advance } from "./drive_steps.mjs";
import { readRecordingJson } from "./recording_artifacts.mjs";
import assert from "./safe_assert.mjs";

export function checkTracks(test, results) {
  return test("the built-in drivers drive the open track exactly as the guarded one", () => {
    const strip = ({ track, flagged_choices, flagged_by_check, decisions_trace, wall_ms, report, ...rest }) => rest;
    for (const brain of ["rules", "cautious"]) {
      const open = results[`${brain}:open`];
      assert.equal(JSON.stringify(strip(open)), JSON.stringify(strip(results[`${brain}:guarded`])), brain);
      assert.equal(open.flagged_choices, 0, brain);
    }
  });
}

// Override Rules only when the requested manoeuvre is eligible during the window.
export async function forcedChoice(map, lesson, id, from, to) {
  const ctx = setupChallenge(map, lesson),
    { world, autopilot } = ctx,
    start = world.t;
  const rules = autopilot.brains.rules,
    original = rules.decideSync.bind(rules);
  let taken = 0,
    early = null,
    arrived = false;
  rules.decideSync = (snap, eligible) => {
    const r = original(snap, eligible),
      chosen = r.motion === "stop" ? "hard_brake" : r.candidateId,
      t = world.t - start;
    if (t >= from && t < to && chosen !== id && eligible.some((c) => c.id === id)) {
      taken++;
      Object.assign(r, { motion: "drive", candidateId: id });
    }
    return r;
  };
  autopilot.onEvent = (e) => {
    if (e.type === "arrived") arrived = true;
  };
  while (world.t - start < lesson.limit_s && autopilot.enabled) {
    await advance(ctx);
    for (const event of world.events) if (event.type === "pxo_early_go") early = event.crossing;
  }
  const { red_lights_run, stop_signs_run, ...rest } = world.violations;
  return {
    taken,
    early,
    failed: failures({ ...rest, arrived, red_lights: red_lights_run, stop_signs: stop_signs_run }),
  };
}

export function checkHistory(test, results, lesson, date) {
  return test("two saved runs fit the history budget and survive validation", () => {
    const run = {
      schema: EVALUATION_SCHEMA,
      challenge_version: 2,
      created_at: `${date}T00:00:00Z`,
      status: "complete",
      results: [results["rules:guarded"], results["cautious:guarded"]],
    };
    const bytes = JSON.stringify([run, run]).length * 2;
    const cap = 9 * 1024 * 1024;
    assert.equal(validateEvaluation(JSON.parse(JSON.stringify(run))).results.length, 2);
    assert.ok(bytes < 0.05 * cap, String(bytes));
    console.log(
      `  ${lesson.id} history: ${bytes} bytes, ${((bytes / cap) * 100).toFixed(1)}% of the 9 MB fallback cap`,
    );
  });
}

export function checkBudget({ state, questions, expect }, lesson) {
  const budget = questionBudget(questions);
  const sizes = budget.questions.map((q) => `${q.id} ${q.chars}`).join(", ");
  assert.ok(
    budget.questions.every((q) => !q.overTarget),
    `question instructions: ${sizes}`,
  );
  const combined = Object.values(questions).reduce((sum, q) => sum + JSON.stringify(q).length, 0);
  const request = JSON.stringify({ state, questions }).length;
  console.log(
    `  model case: instructions ${sizes} characters (${combined} with criteria), ${request} request characters (offline estimate ~${Math.round(request / 4)} tokens), expect ${JSON.stringify(expect)}`,
  );
  // Only the recorded drives have measured input usage.
  for (const repeat of [1, 2, 3]) {
    const url = new URL(`../data/recordings/jev-compound-open-${repeat}-2026-12-11.json.gz`, import.meta.url);
    const tape = readRecordingJson(fileURLToPath(url));
    const usage = auditRecording(tape, DEFAULT_INPUT_TOKEN_TARGET, { driveIds: [lesson.id] }).summary;
    assert.ok(usage.provider_usage > 0 && usage.provider_usage === usage.responses, url.pathname);
    assert.ok(usage.max_input_tokens < DEFAULT_INPUT_TOKEN_TARGET, `${url.pathname}: ${usage.max_input_tokens} tokens`);
  }
}
