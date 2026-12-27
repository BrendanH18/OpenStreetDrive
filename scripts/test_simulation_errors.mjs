// A broken step fails its own drive, preserves its error, and leaves the next drive runnable.
import assert, { assertFields } from "./safe_assert.mjs";
import { strictMap } from "./drive_lab_maps.mjs";
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { runScenario } = await import("../static/js/bench/runner.js");
const { CHALLENGES, CHALLENGE_VERSION, challengeScenario } = await import("../static/js/lab/challenges.js");
const { evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { EVALUATION_SCHEMA, validateEvaluation, saveEvaluation, readEvaluations } = await import(
  "../static/js/lab/history.js"
);
const { failures } = await import("../static/js/bench/metrics.js");

const map = strictMap("kitsilano"),
  challenge = CHALLENGES.find((c) => c.id === "door-zone");
const route = challengeScenario(map, challenge);
const scenario = { ...route, id: "broken-step", traffic_seed: challenge.seed, tags: { length_m: 400 } };
const realStep = NpcFleet.prototype.step;
let benchmark, evaluation, longError;
try {
  NpcFleet.prototype.step = () => {
    throw new TypeError("Injected parking-slot failure");
  };
  benchmark = await runScenario(map, scenario, { npcs: 0 });
  assertFields(benchmark, { pass: false, simulation_error: "Injected parking-slot failure" });
  assert.equal(benchmark.failures.includes("simulation error"), true);
  assert.equal(benchmark.failures.includes("timeout"), false);
  assert.equal(
    benchmark.events.some((e) => e.type === "simulation_error" && e.message === benchmark.simulation_error),
    true,
  );
  evaluation = await evaluateChallenge(map, challenge);
  assertFields(evaluation, { pass: false, stopped: false });
  assertFields(evaluation.report, { status: "error", simulation_error: evaluation.simulation_error, qualified: false });
  assert.equal(evaluation.simulation_error, "Injected parking-slot failure");
  assert.equal(evaluation.failures.includes("simulation error"), true);
  assert.equal(
    evaluation.events.some((e) => e.type === "simulation_error" && e.message === evaluation.simulation_error),
    true,
  );
  assert.equal(
    evaluation.report.incidents.some((e) => e.type === "simulation_error" && e.message === evaluation.simulation_error),
    true,
  );
  NpcFleet.prototype.step = () => {
    throw "x".repeat(1000);
  };
  longError = await evaluateChallenge(map, challenge);
  assert.equal(longError.simulation_error, "x".repeat(240));
  assert.equal(longError.report.incidents.at(-1).message.length, 240);
} finally {
  NpcFleet.prototype.step = realStep;
}
const run = {
  schema: EVALUATION_SCHEMA,
  challenge_version: CHALLENGE_VERSION,
  created_at: new Date().toISOString(),
  status: "complete",
  results: [evaluation, longError],
};
const imported = validateEvaluation(run).results[0];
assertFields(imported, { pass: false, simulation_error: evaluation.simulation_error });
const values = new Map(),
  storage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) };
saveEvaluation(run, storage);
const [saved, savedLong] = readEvaluations(storage)[0].results;
assert.equal(saved.report.status, "error");
assert.equal(saved.simulation_error, evaluation.simulation_error);
assert.equal(savedLong.simulation_error, longError.simulation_error);
assert.equal(savedLong.events.at(-1).message, longError.simulation_error);
assert.throws(() => validateEvaluation({ ...run, results: [{ ...evaluation, simulation_error: {} }] }));
assert.deepEqual(failures({ arrived: true, simulation_error: "broken" }), ["simulation error"]);
const followingBenchmark = await runScenario(map, { ...scenario, id: "after-error" }, { npcs: 0 });
assert.equal(Object.hasOwn(followingBenchmark, "simulation_error"), false);
assert.equal(followingBenchmark.arrived, true);
const followingEvaluation = await evaluateChallenge(map, challenge);
assert.equal(followingEvaluation.pass, true);
assert.equal(followingEvaluation.report.status, "arrived");
assert.equal(Object.hasOwn(followingEvaluation, "simulation_error"), false);
process.exit(0);
