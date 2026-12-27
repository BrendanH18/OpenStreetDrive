import assert, { assertFields } from "./safe_assert.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as kit from "../static/js/agents/kit.js";
import { validAgentChoice } from "../static/js/brain/registry.js";
import { buildQuestions } from "../static/js/brain/state.js";
import { tempTree } from "./check_support.mjs";
import { parseModule } from "./import_graph.mjs";

const c = (id, sim = {}, extra = {}) => ({
  id,
  sim: { progress_m: 10, end_speed: 8, min_gap_m: 6, lane_err_end: 0, max_decel: 1, max_lateral_accel: 0.5, ...sim },
  ...extra,
});
const slow = c("keep_lane_slow", { progress_m: 8, end_speed: 4, min_gap_m: 9, max_decel: 0.4, max_lateral_accel: 0.2 });
const target = c("keep_lane_target", { progress_m: 15, end_speed: 8, min_gap_m: 4, lane_err_end: -0.5, max_decel: 2 });
const fast = c(
  "keep_lane_fast",
  { progress_m: 30, end_speed: 14, min_gap_m: 2 },
  { flagged: true, reject: "exceeds_limit" },
);
const brake = c("hard_brake", { progress_m: 2, end_speed: 0, min_gap_m: 7, max_decel: 8 });
const offer = [slow, target, fast, brake];
const ids = (list) => list.map((candidate) => candidate.id).join(",");
const frozen = JSON.stringify(offer);

// 1, 2: the clear manoeuvres, and the flagged ones with their checks
assert.equal(ids(kit.unflagged(offer)), "keep_lane_slow,keep_lane_target,hard_brake");
assert.equal(ids(kit.unflagged(null)), "");
assert.equal(JSON.stringify(kit.flaggedChecks(offer)), '[{"id":"keep_lane_fast","check":"exceeds_limit"}]');
assert.equal(kit.flaggedChecks([c("x", {}, { flagged: true })])[0].check, null);
// 3: lookups
assert.equal(kit.byId(offer, "keep_lane_target").id, "keep_lane_target");
assert.equal(kit.byId(offer, "missing"), null);
assert.equal(kit.brakeCandidate(offer).id, "hard_brake");
assert.equal(kit.brakeCandidate([slow]), null);
// 4-7: single-criterion picks; the first of equals wins and a missing field never does
assert.equal(kit.mostProgress(offer).id, "keep_lane_fast");
assert.equal(kit.mostProgress([c("a", { progress_m: 5 }), c("b", { progress_m: 5 })]).id, "a");
assert.equal(kit.mostProgress([{ id: "bare", sim: {} }]), null);
assert.equal(kit.mostProgress([]), null);
assert.equal(kit.widestGap(offer).id, "keep_lane_slow");
const clear = [c("first", { min_gap_m: Infinity }), c("second", { min_gap_m: Infinity })];
const invalid = [{ id: "missing" }, ...["99", NaN, -Infinity].map((min_gap_m) => c(String(min_gap_m), { min_gap_m }))];
assert.equal(kit.widestGap(invalid), null);
assert.equal(kit.widestGap([...invalid, slow, ...clear]).id, "first");
assert.equal(kit.widestGap(clear).id, "first");
assert.equal(kit.nearestSpeed(offer, 8.5).id, "keep_lane_target");
assert.equal(kit.nearestSpeed(offer, Number.NaN), null);
assert.equal(kit.gentlest(offer).id, "keep_lane_slow");
assert.equal(kit.gentlest([{ id: "bare", sim: {} }]), null);
// 8: predicted margins
assert.equal(ids(kit.safeOnly(offer, { minGap: 5 })), "keep_lane_slow,hard_brake");
assert.equal(ids(kit.safeOnly([c("off", { stays_on_road: false }), slow])), "keep_lane_slow");
assert.equal(ids(kit.safeOnly([c("off", { stays_on_road: false })], { onRoad: false })), "off");
assert.equal(ids(kit.safeOnly([c("drift", { stays_in_lane: false })], { inLane: true })), "");
assert.equal(ids(kit.safeOnly([{ id: "bare", sim: {} }], { minGap: 99 })), "bare");
// 9: ranking is stable and puts a non-finite cost last
const ranked = kit.rank(offer, (candidate) => (candidate.id === "keep_lane_target" ? Number.NaN : 1));
assert.equal(ids(ranked.map((row) => row.candidate)), "keep_lane_slow,keep_lane_fast,hard_brake,keep_lane_target");
assert.equal(ranked[3].cost, Infinity);
assert.throws(() => kit.rank(offer), /cost function/);
// 10: the cautious starter's terms, with weights
const best = kit.rank(kit.unflagged(offer), kit.weightedCost({ target: 9 }))[0];
assert.equal(best.candidate.id, "keep_lane_target");
assert.equal(best.cost, 5); // speed 2 + lane 1.5 + clearance 6 - progress 4.5
const cost = (weights) => kit.weightedCost({ target: 9, weights })(target);
assert.equal(cost({ speed_error: 1 }), 4);
assert.equal(cost({ lane_error: 5 }), 6);
assert.equal(cost({ clearance: 0 }), -1);
assert.equal(cost({ progress: 0 }), 9.5);
assert.equal(kit.weightedCost()({ id: "bare", sim: {} }), 0);
assert.throws(() => kit.weightedCost({ weights: { speed: 1 } }), /Unknown cost term "speed": use speed_error/);
assert.throws(() => kit.weightedCost({ weights: { progress: "1" } }), /finite number/);
// 11: measurements
assert.equal(
  JSON.stringify(kit.meta({ source: "mine", latency_ms: 3 })),
  '{"source":"mine","model":"mine","latency_ms":3,"input_tokens":0,"output_tokens":0,"cost_usd":0}',
);
assert.equal(kit.meta({ live_call: true }).live_call, true);
assert.throws(() => kit.meta({ cost_usd: -1 }), /meta.cost_usd must be a finite number of at least 0, not -1/);
assert.throws(() => kit.meta({ latency_ms: Number.NaN }), /meta.latency_ms/);
assert.throws(() => kit.meta({ live_call: "yes" }), /true or false/);
// 12, 13: decisions the harness accepts
assert.equal(JSON.stringify(kit.choice(target)), '{"motion":"drive","candidateId":"keep_lane_target"}');
assert.equal(kit.choice(brake).motion, "stop");
assert.equal(kit.choice(target, { motion: "stop" }).motion, "stop");
assert.equal(kit.choice(target, { meta: { source: "mine" } }).meta.cost_usd, 0);
assert.equal(kit.choice(null), null);
assert.throws(() => kit.choice(target, { motion: "park" }), /Unknown motion "park": use drive, stop, reverse/);
assert.throws(() => kit.choice({}), /offered candidates/);
assert.equal(validAgentChoice(kit.choice(target), offer), true);
assert.equal(JSON.stringify(kit.stopChoice(offer)), '{"motion":"stop","candidateId":"hard_brake"}');
assert.equal(kit.stopChoice([slow]), null);
// 14: the harness's refusal, in words; it agrees with the harness on every case
const cases = [
  [null, /returned nothing/],
  ["drive", /returned string/],
  [{ motion: "go", candidateId: "hard_brake" }, /motion "go" is not one of drive, stop, reverse/],
  [{ motion: "drive" }, /candidateId is null/],
  [{ motion: "drive", candidateId: "keep_lane_targte" }, /was not offered \(did you mean "keep_lane_target"\?\)/],
  [{ motion: "drive", candidateId: "zzz" }, /"zzz" was not offered\.$/],
];
for (const [result, text] of cases) {
  assert.match(kit.checkChoice(result, offer), text);
  assert.equal(validAgentChoice(result, offer), false);
}
assert.equal(kit.checkChoice(kit.choice(slow), offer), null);
// 15: policies in order
const prefer = kit.fallThrough(
  (eligible) => kit.byId(eligible, "pull_over"),
  (eligible) => kit.mostProgress(kit.unflagged(eligible)),
);
assert.equal(prefer(offer).id, "keep_lane_target");
assert.equal(prefer([c("pull_over"), target]).id, "pull_over");
assert.equal(prefer([]), null);
assert.throws(() => kit.fallThrough("x"), /policy functions/);
// 16: hysteresis, with separate memory per policy
const byProgress = (candidate) => -candidate.sim.progress_m;
const keep = kit.sticky(byProgress, { margin: 3 });
const a = (progress_m) => c("a", { progress_m });
const b = (progress_m) => c("b", { progress_m });
const close = [a(10), b(12)];
assert.equal(keep([a(10), b(9)]).id, "a");
assert.equal(kit.sticky(byProgress, { margin: 3 })(close).id, "b"); // a fresh policy has no preference
assert.equal(keep(close).id, "a"); // the first policy still remembers a
assert.equal(keep([a(10), b(14)]).id, "b"); // beyond it: switch
assert.equal(keep([a(15)]).id, "a"); // the kept one is gone
assert.equal(keep([]), null);
assert.equal(keep(close).id, "b"); // an empty offer cleared the preference
assert.throws(() => kit.sticky(byProgress, { margin: -1 }), /at least 0/);
// 17: measured latency with an injected clock
let clock = 100;
const timedDecide = kit.timed(
  async () => {
    clock += 42;
    return kit.choice(target, { meta: { source: "mine" } });
  },
  () => clock,
);
const timedResult = await timedDecide({}, offer);
assertFields(timedResult.meta, { latency_ms: 42, source: "mine" });
assert.equal(await kit.timed(async () => null)(), null);
// 18: stop waiting when the decision is cancelled
const controller = new AbortController();
const waiting = kit.abortable(new Promise(() => {}), controller.signal);
controller.abort();
await assert.rejects(waiting, { name: "AbortError" });
await assert.rejects(kit.abortable(Promise.resolve(1), controller.signal), { name: "AbortError" });
const leaked = (error) => assert.fail(`Unhandled driver rejection: ${error.message}`);
process.once("unhandledRejection", leaked);
await assert.rejects(kit.abortable(Promise.reject(new Error("late")), controller.signal), { name: "AbortError" });
await new Promise((resolve) => setImmediate(resolve));
process.off("unhandledRejection", leaked);
assert.equal(await kit.abortable(Promise.resolve(7), new AbortController().signal), 7);
assert.equal(await kit.abortable(Promise.resolve(8)), 8);
await assert.rejects(kit.abortable(Promise.reject(new Error("boom")), new AbortController().signal), /boom/);
// 19, 20: text and rows for logs
assert.equal(kit.describeCandidate(fast), "keep_lane_fast (30 m, ends at 14 m/s, gap 2 m, flagged: exceeds_limit)");
assert.equal(kit.describeCandidate({ id: "bare" }), "bare");
assert.equal(kit.describeCandidate(null), "(no candidate)");
const rows = kit.offerTable(offer);
assert.equal(rows.length, 4);
assert.equal(
  JSON.stringify(rows[2]),
  '{"id":"keep_lane_fast","progress_m":30,"end_speed":14,"min_gap_m":2,"lane_err_end":0,"flagged":"exceeds_limit"}',
);
assert.equal(rows[0].flagged, false);
// 21, 22: the snapshot's numbers
const snap = { limit: 13.9, target: { v: 9 }, ego: { v: 7.5 }, onRoute: true, intersection: {}, following: null };
assert.equal(
  JSON.stringify(kit.situation(snap)),
  '{"speed":7.5,"limit":13.9,"target":9,"on_route":true,"control_line_m":null,"at_intersection":true,"following":false}',
);
assert.equal(kit.situation({ limit: 10 }).target, 10);
assert.equal(kit.situation(undefined).speed, null);
assert.equal(kit.overTarget(fast, snap), 5);
assert.equal(kit.overTarget(slow, snap), -5);
assert.equal(kit.overTarget(slow, {}), null);
// 23: what a question-driven driver is asked
const request = buildQuestions(
  { ...snap, road: { on_road: true }, intersection: { control: "signal", signal: "red", bumper_to_line_m: 5 } },
  [slow, target].map((item) => ({ ...item, law: { kind: "lane" }, steer: "hold lane", speed: item.id })),
  { routeOptions: ["Main", "Oak"].map((id) => ({ id, summary: `via ${id}` })) },
);
assert.deepEqual(
  kit.questionOptions(request),
  ["motion", "vector", "route"].map((name) => ({ name, options: Object.keys(request.questions[name].criteria) })),
);
assert.equal(
  JSON.stringify(
    kit.questionOptions({ questions: { motion: { options: ["drive", "stop"] }, vector: { options: [{ id: "a" }] } } }),
  ),
  '[{"name":"motion","options":["drive","stop"]},{"name":"vector","options":["a"]}]',
);
assert.equal(kit.questionOptions({}).length, 0);
// 24: a repeatable random source
const [r1, r2, r3] = [kit.seededRandom(7), kit.seededRandom(7), kit.seededRandom(8)];
const draws = [r1(), r1(), r1()];
assert.equal(JSON.stringify(draws), JSON.stringify([r2(), r2(), r2()]));
assert.notEqual(draws[0], r3());
assert.ok(draws.every((value) => value >= 0 && value < 1));
assert.throws(() => kit.seededRandom("x"), /number as its seed/);
// 25: the last decisions, for debugging
const logged = kit.withLog(
  async (_snap, eligible) => {
    if (!eligible.length) throw new Error("nothing offered");
    return { motion: "drive", candidateId: eligible.length === 1 ? "invented" : eligible[0].id };
  },
  { limit: 2 },
);
await logged({}, offer);
await logged({}, [slow]);
await assert.rejects(logged({}, []), /nothing offered/);
assert.equal(logged.log.length, 2);
assert.match(logged.log[0].problem, /"invented" was not offered/);
assert.equal(logged.log[1].error, "nothing offered");
assert.throws(() => kit.withLog(() => {}, { limit: 0 }), /whole number above 0/);
// 26: build the documented driver with only the kit, outside the checkout.
const source = readFileSync(new URL("../static/js/agents/kit.js", import.meta.url), "utf8");
assert.deepEqual(parseModule(source).imports, []);
const folder = tempTree({ "kit.js": source });
const { choice, defineDriver, mostProgress, unflagged } = await import(pathToFileURL(join(folder, "kit.js")));
const definition = defineDriver({
  id: "kit-driver",
  label: "Kit driver",
  timeoutMs: 800,
  questionDriven: false,
  setup: () => ({ asked: 0 }),
  decide(_snap, eligible) {
    this.state.asked++;
    return choice(mostProgress(unflagged(eligible)));
  },
});
const [first, second] = [definition.create(), definition.create()];
assert.notEqual(first, second);
assert.equal((await first.decide(snap, offer, {}, undefined)).candidateId, "keep_lane_target");
assert.equal(first.state.asked, 1);
assert.equal(second.state.asked, 0);
assertFields(first, { timeoutMs: 800, questionDriven: false });
assert.equal(kit.defineDriver({ id: "plain", label: "Plain", decide: () => null }).create().timeoutMs, undefined);
for (const [options, text] of [
  [{ id: "Bad", label: "x", decide() {} }, /A driver id needs 1 to 40 lowercase.*got "Bad"/],
  [{ id: "ok", decide() {} }, /Driver ok needs a label/],
  [{ id: "ok", label: "x" }, /needs a decide/],
  [{ id: "ok", label: "x", decide() {}, timeoutMs: 0 }, /timeoutMs must be a number of milliseconds above 0/],
  [{ id: "ok", label: "x", decide() {}, questionDriven: 1 }, /questionDriven must be true or false/],
  [{ id: "ok", label: "x", decide() {}, setup: 1 }, /setup must be a function/],
]) {
  assert.throws(() => kit.defineDriver(options), text);
}

// Nothing above changed a candidate.
assert.equal(JSON.stringify(offer), frozen);
process.exit(0);
