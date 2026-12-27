import assert, { assertFields } from "./safe_assert.mjs";
import { testAsync as test } from "./named_checks.mjs";
const { drive, run, state } = await import("./k2_sim_brain_fixture.mjs");
const I = await import("../static/js/brain/introspect.js");
const O = await import("../static/js/brain/overlay-data.js");
const { desiredSpeed, hazardFlags } = await import("../static/js/brain/sensors.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { QUESTION_CHAR_TARGET } = await import("../static/js/brain/model-contract.js");
const { buildQuestions } = await import("../static/js/brain/state.js");

const read = drive(),
  twin = drive();
const seen = { decisions: 0, rejected: 0, stops: 0, lineStops: 0, binding: 0 };
let lastSnap = null,
  lastSeq = null;
await run(read, 22, () => {
  const ap = read.autopilot;
  const d = ap.lastDecision;
  if (!d || d === lastSeq) return;
  lastSeq = d;
  seen.decisions++;
  const table = I.candidateTable(d.candidates, d.chosenId);
  assert.equal(table.length, d.candidates.length);
  assert.equal(table.filter((r) => r.status === "executed").length, d.chosenId ? 1 : 0);
  const groups = I.rejectionGroups(d.candidates);
  const summary = I.offerSummary(d.candidates);
  assert.equal(summary.total, d.candidates.length);
  assert.equal(summary.eligible + summary.flagged + summary.rejected + summary.unsimulated, summary.total);
  assert.equal(
    Object.values(groups.reasons).reduce((n, ids) => n + ids.length, 0),
    summary.rejected,
  );
  seen.rejected += summary.rejected;
  const snap = ap.snap;
  for (const [i, c] of d.candidates.entries()) {
    const words = I.explainCandidate(c);
    assert.ok(words.startsWith(`${c.id} is a ${c.law.kind} manoeuvre`));
    if (c.id === "stop_at_line" && snap.routeProj.s > 1) {
      const distance = c.law.stopAtRoute - snap.routeProj.s;
      assert.equal(table[i].stopInM, Math.round(distance * 100) / 100);
      assert.ok(words.includes(`stopping ${distance.toFixed(1)} m on`));
      seen.lineStops++;
    }
  }
  if (d.chosenId && d.candidates.some((c) => c.id === d.chosenId)) {
    const alts = I.alternatives(d.candidates, d.chosenId);
    assert.equal(alts.length, groups.eligible.filter((id) => id !== d.chosenId).length);
  }
  const brief = I.snapshotBrief(snap);
  assert.deepEqual(brief.hazards, hazardFlags(snap));
  assert.equal(brief.speedMps, Math.round(snap.ego.v * 100) / 100);
  const target = I.speedTargetBreakdown(snap);
  assert.deepEqual(target.reasons, snap.target.reasons);
  if (target.binding) {
    seen.binding++;
    assert.ok(target.reasons.includes(target.binding));
  }
  if (lastSnap) {
    const diff = I.snapshotDiff(lastSnap, snap);
    assert.ok(diff.t && diff.tick, "time moves between decisions");
  }
  lastSnap = snap;
  const frame = O.overlayFrame(ap);
  JSON.stringify(frame);
  assert.equal(frame.paths.length, d.candidates.filter((c) => c.trace?.length > 1).length);
  for (const p of frame.paths) assert.equal(p.points.length, 31);
  seen.stops += frame.stops.length;
  if (seen.decisions === 1) assert.ok(frame.paths.some((p) => p.status === "executed"));
  for (let i = 1; i < frame.stops.length; i++) assert.ok(frame.stops[i - 1].s <= frame.stops[i].s);
});
await run(twin, 22);

await test("reading every decision leaves the drive exactly as its unread twin", () => {
  assert.equal(state(read), state(twin));
  assert.ok(seen.decisions > 30, `${seen.decisions} decisions read`);
});

await test("tables, words, groups, summaries and alternatives agree with the candidates", () => {
  assert.ok(seen.rejected > 0, "some manoeuvre was ruled out on the way");
  assert.ok(seen.lineStops > 0, "a sampled stop at a line after the car moved");
  const c = {
    id: "lane_keep",
    law: { kind: "lane", vTarget: 8, stopAtRoute: 40, s0: 10 },
    sim: {
      progress_m: 20,
      end_speed: 7,
      min_gap_m: 3,
      min_clearance_m: 0.4,
      max_decel: 2,
      stays_on_road: true,
      collision: null,
    },
    reject: "runs_red",
    eligible: false,
  };
  const words = I.explainCandidate(c);
  assert.equal(I.candidateTable([c])[0].stopInM, 30);
  assert.match(words, /lane_keep is a lane manoeuvre at up to 8.0 m\/s stopping 30.0 m on\./);
  assert.match(words, /closest gap ahead 3.0 m, side clearance 0.4 m, braking up to 2.0 m\/s²/);
  assert.match(words, /Ruled out: runs_red: it crosses the stop line where the signal requires the car to stop\./);
  assert.equal(I.candidateStatus({ id: "x", law: {} }), "unsimulated");
  assert.throws(() => I.candidateTable([{ id: 3 }]), /Manoeuvre 0 has no id or law/);
  assert.throws(() => I.alternatives([c], "missing"), /No manoeuvre "missing"/);
  assert.throws(() => I.explainCandidate(null), /one sampled manoeuvre/);
});

await test("the speed target names the reason that set it", () => {
  assert.ok(seen.binding > 0, "a reason held the target below the limit at some decision");
  const zone = { limit: 30 / 3.6, ego: { v: 3 }, speed_zone: { kind: "school", in_zone: true } };
  const breakdown = (snap) => I.speedTargetBreakdown({ ...snap, target: desiredSpeed(snap) });
  setWeather("rain");
  assert.deepEqual(breakdown(zone), {
    targetMps: 7.33,
    limitMps: 8.33,
    belowLimitMps: 1,
    reasons: ["rain", "school zone"],
    binding: "rain",
  });
  const stop = breakdown({ ...zone, intersection: { control: "stop", bumper_to_line_m: 1 } });
  assertFields(stop, { targetMps: 0, binding: "stop sign" });
  setWeather("dry");
  assert.equal(breakdown(zone).binding, null);
  assert.throws(() => I.speedTargetBreakdown({}), /snapshot with a target/);
});

await test("snapshot differences go one level down and compare lists by length", () => {
  const a = { t: 1, ego: { x: 1, v: 2 }, traffic: [1, 2], route: {}, nav: null },
    b = { t: 2, ego: { x: 1, v: 3 }, traffic: [1], route: { other: true }, nav: { next_turn: "left" } };
  assert.deepEqual(I.snapshotDiff(a, b), {
    t: { from: 1, to: 2 },
    "ego.v": { from: 2, to: 3 },
    "traffic.length": { from: 2, to: 1 },
    nav: { from: null, to: "object" },
  });
  assert.throws(() => I.snapshotDiff(a, null), /two snapshots/);
});

await test("the question budget measures each question against the target", () => {
  const snap = read.autopilot.snap;
  const d = read.autopilot.lastDecision;
  const { questions } = buildQuestions(
    snap,
    d.candidates.filter((c) => c.eligible),
  );
  const budget = I.questionBudget(questions);
  assert.equal(budget.target, QUESTION_CHAR_TARGET);
  assert.equal(budget.questions.length, Object.keys(questions).length);
  for (const q of budget.questions) assert.equal(q.chars, [...questions[q.id].instructions].length);
  const long = I.questionBudget({ motion: { instructions: "x".repeat(4500), criteria: { stop: "s", drive: "d" } } });
  assert.deepEqual(long.questions[0], {
    id: "motion",
    chars: 4500,
    choices: 2,
    criteriaChars: 2,
    overTarget: true,
    overLimit: false,
  });
  assert.equal(long.headroom, -500);
  assert.throws(() => I.questionBudget([]), /questions a decision asked/);
});

await test("what lies ahead along the route: controls, turns and limits, nearest first", () => {
  const route = {
    length: 100,
    controls: [10, 36, 58, 62].map((sRoute) => ({ sRoute, edge: `e${sRoute}`, control: { type: "stop" } })),
    turns: [12, 38, 61, 64].map((at_m, i) => ({ at_m, dir: i % 2 ? "left" : "right" })),
    limitMarks: [15, 40, 55, 65].map((at, i) => ({ at, limit: 8 + i })),
    limitsAhead: read.world.route.limitsAhead,
  };
  const ahead = I.routeAhead(route, 30, { horizon: 31 });
  assert.equal(ahead.remainingM, 70);
  assert.deepEqual(
    ahead.controls.map((c) => [c.kind, c.edge, c.inM]),
    [
      ["stop", "e36", 6],
      ["stop", "e58", 28],
    ],
  );
  assert.deepEqual(ahead.turns, [
    { dir: "left", inM: 8 },
    { dir: "right", inM: 31 },
  ]);
  assert.deepEqual(ahead.limits, [
    { limitMps: 9, inM: 10 },
    { limitMps: 10, inM: 25 },
  ]);
  const first = I.routeAhead(route, 30, { horizon: 31, count: 1 });
  for (const kind of ["controls", "turns", "limits"]) assert.deepEqual(first[kind], [ahead[kind][0]]);
  assert.throws(() => I.routeAhead(null, 0), /built route/);
  assert.throws(() => I.routeAhead(route, Number.NaN), /finite distance/);
  assert.throws(() => I.routeAhead(route, 0, { horizon: 0 }), /positive distance/);
});

await test("overlay data: paths, stops, the leader and the observed, JSON-ready", () => {
  assert.ok(seen.stops > 0, "some stop line lay ahead");
  assert.equal(O.overlayFrame({ snap: null }), null);
  const contact = O.candidatePaths([
    {
      id: "go",
      law: { kind: "lane" },
      trace: Array.from({ length: 31 }, (_, k) => [k, 0]),
      sim: { collision: { id: "npc_1", t: 1.2, kind: "crossing" } },
      eligible: false,
      reject: "collision",
    },
  ]);
  assert.deepEqual(contact[0].contact, { at: [12, 0], with: "npc_1", kind: "crossing" });
  assert.equal(contact[0].status, "rejected");
  assert.deepEqual(O.stopMarks({ ego: {}, route: null }), []);
  assert.throws(() => O.leaderLink(null), /sensing snapshot/);
  const car = { id: "npc_3", kind: "car", x: 12, y: 0.5, psi: 0, v: 3 };
  const { leader, observed } = O.overlayFrame({
    snap: {
      ego: { x: 2, y: -1 },
      following: { id: car.id, kind: car.kind, gap_m: 7.456, closing_mps: 1.2, vehicle: car },
      observed: [car, { id: "p1", kind: "pedestrian", x: 8, y: -3, psi: 1.5, v: 1 }],
    },
  });
  assert.deepEqual(leader, { id: "npc_3", kind: "car", from: [2, -1], to: [12, 0.5], gapM: 7.46, closingMps: 1.2 });
  assert.deepEqual(observed, [
    { id: "npc_3", kind: "car", at: [12, 0.5], heading: 0, speedMps: 3 },
    { id: "p1", kind: "pedestrian", at: [8, -3], heading: 1.5, speedMps: 1 },
  ]);
  assert.equal(O.leaderLink({ ego: {}, following: null }), null);
  assert.throws(() => O.candidatePaths(null), /list of sampled manoeuvres/);
});

process.exit(0);
