import assert, { assertFields } from "./safe_assert.mjs";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { registerAgent, removeAgent, setAgentAvailability, updateAgent } from "../static/js/brain/registry.js";
import { tracePilots } from "./drive_setup.mjs";

const { make } = await tracePilots();
const fire = (pilot, simMs) => pilot.fire(buildSnapshot(pilot.world), simMs, ["test"]);

// 1. The autopilot exposes the running capture and says whether a driver switch took.
{
  const pilot = make("rules");
  assert.equal(pilot.decisionTrace, null);
  const trace = pilot.startDecisionTrace(4);
  assert.equal(pilot.decisionTrace, trace);
  assertFields(trace, { capacity: 4, size: 0 });
  assert.equal(pilot.setBrain("no_such_driver"), false);
  assert.equal(pilot.brainName, "rules");
  const epoch = pilot.epoch;
  assert.equal(pilot.setBrain("cautious"), true);
  assert.equal(pilot.epoch, epoch + 1);
  pilot.stopDecisionTrace();
  assert.equal(pilot.decisionTrace, null);
}

// 2. Switch points, explanations, export, the new filters and the override counts.
{
  let pick = 0;
  // (alternate the first and the last unflagged manoeuvre on offer)
  const alternate = (_snap, eligible) => ({
    motion: "drive",
    candidateId: eligible[pick++ % 2 ? eligible.length - 1 : 0].id,
  });
  const pilot = make("custom", alternate);
  const trace = pilot.startDecisionTrace(3);
  const epoch = pilot.epoch;
  await fire(pilot, 100);
  pilot.track = "open";
  await fire(pilot, 200);
  pilot.track = "guarded";
  pilot.world.highBeams = true; // The driver leaves the headlight question unanswered.
  await fire(pilot, 300);
  pilot.world.highBeams = false;
  pilot.bumpEpoch();
  await fire(pilot, 400);
  assert.equal(trace.size, 3, "the oldest decision is dropped at capacity");
  const kept = trace.entries();
  assert.equal(kept[0].sequence, 2);
  const executed = kept.map((e) => e.executedId);
  assert.notEqual(executed[0], executed[1], "the fixture offers two different manoeuvres");
  const switches = trace.switches();
  assert.equal(switches.length, 2);
  assertFields(switches[0], { sequence: 3, from: executed[0], to: executed[1] });
  assertFields(switches[0], { simMs: 300, decidedBy: "model" });
  assert.equal(trace.switches({ sinceMs: 400 }).length, 0, "one decision has nothing to switch from");
  const sequences = (filters) => trace.entries(filters).map((e) => e.sequence);
  assert.deepEqual(sequences({ executed: executed[1] }), [3]);
  assert.deepEqual(sequences({ executed: "missing" }), []);
  assert.deepEqual(sequences({ partial: false }), [2, 4]);
  assert.deepEqual(sequences({ partial: true }), [3]);
  assert.throws(() => trace.entries({ partial: "yes" }), /partial must be true or false/);
  assert.deepEqual(sequences({ track: "guarded" }), [3, 4]);
  assert.deepEqual(sequences({ track: "open" }), [2]);
  assert.deepEqual(sequences({ epoch }), [2, 3]);
  assert.deepEqual(sequences({ epoch: epoch + 1 }), [4]);

  const text = trace.explain();
  assert.match(text, /^Decision 4 at 0\.40 s: custom on the guarded track, decided model \(driver_choice\)\./);
  assert.match(text, new RegExp(`Executed ${trace.latest.executedId} \\(drive\\)\\.`));
  assert.match(text, /Offered \d+ of \d+ manoeuvres: /);
  assert.match(text, /Hazards: test\./);
  assert.match(trace.explain(2), /^Decision 2 at 0\.20 s/);
  assert.equal(trace.explain(1), null, "a dropped decision cannot be explained");
  assert.throws(() => trace.explain(1.5), /whole number/);

  const saved = trace.export({ sinceMs: 300 });
  assertFields(saved, { format: "jev-decision-trace", version: 1, capacity: 3 });
  assert.equal(saved.entries.length, 2);
  assert.equal(JSON.parse(JSON.stringify(saved)).entries[1].sequence, 4, "the export is plain data");
  saved.entries[0].executedId = "changed";
  assert.notEqual(trace.entries()[1].executedId, "changed", "the export is a copy");
  const summary = trace.summarize();
  assertFields(summary, { overridden: 0, substituted: 0 });
}

// 3. Replacing an unknown pick and braking instead of executing a valid pick count separately.
{
  const pilot = make("custom", () => ({ motion: "drive", candidateId: "unknown_pick" }));
  const trace = pilot.startDecisionTrace();
  await fire(pilot, 125);
  const entry = trace.latest;
  assert.equal(entry.requestedId, "unknown_pick");
  const fallback = trace.summarize();
  assertFields(fallback, { substituted: 1, overridden: 0 });
  assert.match(
    trace.explain(),
    new RegExp(`The driver asked for unknown_pick; ${entry.selectedId} was taken instead\\.`),
  );
  // Rules' scores are explained by their standing
  const rules = make("rules");
  const rulesTrace = rules.startDecisionTrace();
  await fire(rules, 50);
  assert.match(rulesTrace.explain(), /It scored -?\d+\.\d\d, (tied with|-?\d+\.\d\d better than|the only)/);
}

// 4. The agent registry says what is wrong with an agent, and reports unknown ids.
{
  const create = () => ({ decide() {} });
  assert.throws(
    () => registerAgent({ id: "Bad Id", label: "x", create }),
    /^Error: Agent needs a unique id, a label and a create\(\) factory: its id "Bad Id"/,
  );
  assert.throws(() => registerAgent({ id: "fine_id", label: "x", create: 1 }), /create is not a function/);
  assert.throws(() => registerAgent({ id: "fine_id", label: "", create }), /it has no label/);
  assert.throws(() => registerAgent({ id: "rules", label: "Rules again", create }), /rules is already registered/);
  registerAgent({ id: "trace_test_agent", label: "Trace test", create });
  assert.equal(setAgentAvailability("trace_test_agent", false, "off"), true);
  assert.equal(setAgentAvailability("not_registered", true), false);
  assert.equal(updateAgent("trace_test_agent", { label: "Renamed", field: "llm", endpoint: null }), true);
  assert.equal(updateAgent("not_registered", { label: "x", field: "decision", endpoint: null }), false);
  assert.throws(
    () => updateAgent("trace_test_agent", { label: "x", field: "label", endpoint: {} }),
    /must be "llm" or "decision"/,
  );
  assert.equal(removeAgent("trace_test_agent"), true);
}
process.exit(0);
