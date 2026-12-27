// The officer briefly holds all approaches between waves. Check that drivers agree on whose turn it is.
// node --experimental-default-type=module scripts/test_traffic_officers.mjs [--write-snapshot]
import assert, { assertFields } from "./safe_assert.mjs";
import { fixtureMap, names } from "./drive_lab_maps.mjs";
import { testAsync, checks } from "./named_checks.mjs";
const { pointAt, headingAt } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { Vehicle, CAR, BIKE } = await import("../static/js/sim/vehicle.js");
const { StopMemory, approachPhase } = await import("../static/js/sim/signals.js");
const { controlAt } = await import("../static/js/sim/features/index.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { advance } = await import("./drive_steps.mjs");
const { setWeather } = await import("../static/js/sim/weather.js");
const { applyLaw } = await import("../static/js/sim/controller.js");
const O = await import("../static/js/sim/traffic-officer.js");
const { DriveMetrics, failures } = await import("../static/js/bench/metrics.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { decideWithDriver: decide } = await import("./drive_checks.mjs");
const { CautiousAgent } = await import("../static/js/agents/cautious.js");
const { toJevState, situationClauses, buildQuestions } = await import("../static/js/brain/state.js");
const { assertWaitTravel, findSnapshot, writeSnapshot } = await import("./snapshot_helpers.mjs");
const { SYSTEM_PROMPT } = await import("../static/js/brain/llm-prompt.js");
const { CHALLENGES, challengeScenario } = await import("../static/js/lab/challenges.js");
const { setupChallenge, evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { assertCheckpointReplay } = await import("./challenge_drives.mjs");
const { practiceOutcome } = await import("../static/js/lab/practice.js");
const { failureCategory } = await import("../static/js/lab/examiner.js");
const { Route } = await import("../static/js/map/route.js");
const { routeFromLanes } = await import("../static/js/demo/routing.js");
const { DriveScore } = await import("../static/js/sim/drive-score.js");
const { mapClock } = await import("../static/js/sim/speed-zones.js");
const { DeadlockDetector } = await import("../static/js/brain/safety.js");
const { Autopilot } = await import("../static/js/brain/brain.js");

const only = process.env.ONLY;
function test(name, fn) {
  if (only && !name.includes(only)) return;
  return testAsync(name, fn);
}
const TOR = fixtureMap(names.toronto);
const lesson = CHALLENGES.find((c) => c.id === "follow-the-officer");
// Bloor Street West at Spadina (sig7): Spadina Avenue northbound (group B) and Bloor eastbound (group A).
const SIG = "sig7",
  BLOOR = ["e182", "e336", "e388", "e184", "e390", "e264"];
const DT = 1 / 60;
const idle = { enabled: false, step() {} };
const inter = TOR.intersections.get(SIG);
const lineOf = (id) => TOR.edges.get(id).control.s_line;
// The first time from 0 at which edge `edge`'s light is `state`, after `after`.
const firstAt = (edge, state, after = 0) => {
  for (let t = after; t < after + 200; t += 0.1) if (approachPhase(inter, edge, t) === state) return t;
  return null;
};

// A world with officers (or not) and the driven car `toLine` short of Spadina's line at Bloor, at `v`, on a
// route on up Spadina Road; the clock at `t`; no traffic but what a test puts there.
function world({ officers = true, toLine = 40, v = 8, t = 0, seed = 3, traffic = 0, extra = {} } = {}) {
  setWeather("dry");
  const w = new World(TOR, { seed, parked: 0, pedestrians: 0, weather: "dry", officers, ...extra });
  w.setClock(mapClock(15.5, TOR));
  const fleet = new NpcFleet(w, { count: traffic, bikes: 0, seed: 5 });
  w.parked.nextDoor = 1e9;
  fleet.nextPark = 1e9;
  fleet.nextPull = 1e9;
  const lanes = [TOR.lane("e177", 1), TOR.lane("e344", 0), TOR.lane("e221", 0), TOR.lane("e218", 0)];
  const s = lineOf("e344") - (CAR.length - CAR.rearOverhang) - toLine;
  w.placeOnLane(lanes[1], Math.max(1, s));
  w.ego.v = v;
  w.t = t;
  w.route = new Route(routeFromLanes(TOR, lanes.slice(1), Math.max(1, s), 20), TOR, w.ego.spec);
  w.destination = w.route.endPoint();
  return { world: w, fleet, autopilot: idle };
}
// A car or cyclist in the curb lane of the first street, `s` along it, at `v`.
function traffic(ctx, ids, s, v, id, spec = CAR) {
  const { fleet } = ctx,
    lane = TOR.lane(ids[0], TOR.edges.get(ids[0]).lanes - 1),
    p = pointAt(lane.pts, lane.cum, s);
  const n = new Vehicle(p[0], p[1], headingAt(lane.pts, lane.cum, s), v, spec);
  Object.assign(n, {
    id,
    kind: spec.kind,
    color: 0,
    v0: spec === BIKE ? 5 : TOR.edges.get(ids[0]).limit,
    driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.5, lcRate: 0 },
    stopMem: new StopMemory(),
    path: new NpcPath(TOR, fleet.random, { bike: spec === BIKE }),
    frozen: 0,
    waiting: 0,
    lcCooldown: 1e6,
  });
  n.path.start(
    ids[0],
    lane.idx,
    s,
    ids.slice(1).map((e) => [e, TOR.edges.get(e).lanes - 1]),
  );
  fleet.vehicles.push(n);
  return n;
}
// One step, the driven car on `law` (or holding still).
function step(ctx, law = { kind: "lane", vTarget: 0 }) {
  const w = ctx.world,
    p = w.route.project(w.ego.x, w.ego.y);
  if (!law.s0) law.s0 = p.s;
  applyLaw(w.ego, law, w.route, p.s, DT, w);
  return stepWorld(ctx, DT, w.t * 1000);
}
// Times at which Spadina (B) is green and Bloor (A) red, and the other way round.
const B_GREEN = firstAt("e344", "green") + 5,
  A_GREEN = firstAt("e184", "green", B_GREEN) + 3;

await test("the one test: the officer's direction for each approach, and people on foot", () => {
  const ctx = world({ t: B_GREEN }),
    w = ctx.world;
  assert.equal(O.officerDirection(w, w.ego, "e344"), null, "no officer yet");
  const o = O.placeOfficer(w, SIG, { phase: "A" });
  assert.equal(o?.inter, SIG);
  assert.equal(approachPhase(inter, "e344", w.t), "green");
  assert.equal(O.officerDirection(w, w.ego, "e344"), "stop", "held on the green");
  assert.equal(O.officerDirection(w, { id: "x" }, "e184"), "go", "Bloor waved on its red");
  assert.equal(O.officerDirection(w, w.ego, "e177"), null, "no signal there");
  assert.equal(O.officerDirection(w, w.ego, "e372"), null, "another junction (Huron)");
  o.committed.x = o.turn;
  assert.equal(O.officerDirection(w, { id: "x" }, "e344"), "go", "waved on as the officer turned");
  o.committed = {};
  assert.equal(O.officerWalk(w, SIG, "A"), true, "walk alongside the waved axis, early in the wave");
  assert.equal(O.officerWalk(w, SIG, "B"), false);
  assert.equal(O.officerWalk(w, "sig8", "A"), null, "no officer there");
  // (people on foot at a corner: across Spadina, alongside Bloor, yes; across Bloor, no)
  const node = TOR.edges.get("e344").to,
    info = w.crowd.legsAt.get(node);
  assert.equal(info?.inter?.id, SIG);
  const across = (group) =>
    w.crowd.mayCross({ node, leg: info.list.find((l) => l.group === group), from: [0, 0], to: [1, 1] }, w.t);
  assert.equal(across("B"), true, "crossing Spadina alongside waved Bloor");
  assert.equal(across("A"), false, "crossing Bloor in front of it");
  w.t += O.OFFICER_WALK_S + 1;
  assert.equal(across("B"), false, "not starting late in the wave");
  // (in a power cut the officer still governs: the junction stays a signal for everyone)
  w.outages.cut(SIG);
  assert.equal(controlAt(w, TOR.edges.get("e344").control, "e344").type, "signal");
  O.removeOfficer(w, o);
  assert.equal(
    controlAt(w, TOR.edges.get("e344").control, "e344").type,
    "stop",
    "a dark signal without one is an all-way stop",
  );
  assert.equal(O.officerSite(TOR, inter), true);
  assert.equal(O.officerSite(TOR, TOR.intersections.get("sig2")), false, "Bathurst's streetcar line");
});

// Follow a committed vehicle through the box. Its rear must be clear on the far side before the next wave.
function throughBox(w, o, vehicle, tick) {
  const start = o.phaseSince;
  let entered = false,
    minSpeed = vehicle.v;
  for (let k = 0; k < 20 * 60 && o.phase === "clear"; k++) {
    tick();
    if (Math.hypot(vehicle.x - o.x, vehicle.y - o.y) < o.boxR) entered = true;
    minSpeed = Math.min(minSpeed, vehicle.v);
  }
  const { ahead, right } = vehicle.toLocal(o.x, o.y);
  assert.ok(entered && ahead < 0 && Math.hypot(ahead + vehicle.spec.rearOverhang, right) >= o.boxR, "rear clear");
  assert.ok(w.t - start >= O.CLEAR_S);
  return minSpeed;
}

await test("phases: everyone held between waves until the box is empty, a car too close to stop waved on", () => {
  const ctx = world({ t: B_GREEN, toLine: 1, v: 0 }),
    w = ctx.world;
  const o = O.placeOfficer(w, SIG, { phase: "A" });
  o.phaseSince = w.t - O.GO_MIN_S - 1;
  // a car on Bloor, 9 m short of its line at 10 m/s, too close to stop for the officer turning: the officer
  // keeps waving while it can (before GO_MAX_S), then turns anyway and waves it on
  const s = TOR.lane("e388", 1).length + lineOf("e184") - 9 - (CAR.length - CAR.rearOverhang);
  const near = traffic(ctx, BLOOR.slice(2), s, 10, "near");
  assert.ok(Math.abs(O.approachOf(w, inter, near)?.toLine - 9) < 0.2);
  step(ctx);
  assert.equal(o.phase, "A", "not while a car is too close to stop, early in the wave");
  o.phaseSince = w.t - O.GO_MAX_S - 1;
  step(ctx);
  assert.equal(o.phase, "clear", "the car waits on Spadina: the officer turns");
  assert.equal(o.committed.near, o.turn, "waved on");
  assert.equal(O.officerDirection(w, near, "e184"), "go");
  assert.equal(O.officerDirection(w, w.ego, "e344"), "stop");
  assert.ok(throughBox(w, o, near, () => step(ctx)) > 5, "the waved-on car never stopped");
  assert.equal(o.phase, "B");
  assert.equal(O.officerDirection(w, w.ego, "e344"), "go");
  assert.equal(w.violations.collisions, 0);
});

await test("a vehicle in the box holds the switch however long the all-stop has lasted", () => {
  const ctx = world({ t: B_GREEN, toLine: 30, v: 0 }),
    w = ctx.world;
  const o = O.placeOfficer(w, SIG),
    start = [w.ego.x, w.ego.y];
  o.phaseSince = w.t - O.CLEAR_MAX_S - 5;
  // the driven car standing in the middle of the junction: the officer keeps everyone held
  w.ego.x = o.x;
  w.ego.y = o.y;
  for (let k = 0; k < 10; k++) O.stepOfficers(w, DT);
  assert.equal(o.phase, "clear", "never waves the next axis while the box is occupied");
  // out of the box, but a contraflow cyclist (not in world.npcs) is still in it: still held
  [w.ego.x, w.ego.y] = start;
  const rider = new Vehicle(o.x, o.y, 0, 4, BIKE),
    riders = w.contraflow.riders;
  w.contraflow.riders = [rider];
  O.stepOfficers(w, DT);
  assert.equal(o.phase, "clear", "a contraflow cyclist in the box holds the switch too");
  // the box empty: the next axis is waved
  w.contraflow.riders = riders;
  O.stepOfficers(w, DT);
  assert.notEqual(o.phase, "clear", "the next axis is waved once the box is empty");
});

await test("a lone contraflow cyclist requests a wave on Caron and is waved through at the timeout", () => {
  const map = fixtureMap(names.quebec_city);
  const w = new World(map, { seed: 3, parked: 0, pedestrians: 0, contraflow: true, officers: true });
  w.placeOnLane(map.lane("e560", 0), 80); // waiting on Charest, group A
  const o = O.placeOfficer(w, "sig15", { phase: "A" });
  w.t += O.GO_MIN_S + 1;
  O.stepOfficers(w, DT);
  assert.equal(o.phase, "A");
  const rider = w.contraflow.place({ edge: "e549", at: 36, v: 3 });
  const a = O.approachOf(w, map.intersections.get("sig15"), rider);
  assert.equal(a?.edge, "e746");
  assert.ok(a.toLine > 0 && a.toLine < 2, "approaching the rider's own line");
  O.stepOfficers(w, DT);
  assert.equal(o.phase, "clear");
  w.t += O.CLEAR_S;
  O.stepOfficers(w, DT);
  assert.equal(o.phase, "B");
  o.phaseSince = w.t - O.GO_MAX_S - 1;
  O.stepOfficers(w, DT);
  assert.equal(o.phase, "clear");
  assert.equal(o.committed[rider.id], o.turn);
  assert.equal(O.officerDirection(w, rider, "e746"), "go");
  throughBox(w, o, rider, () => {
    w.contraflow.ride(rider, DT);
    w.t += DT;
    O.stepOfficers(w, DT);
  });
  assert.equal(o.phase, "A");
});

for (const spec of [CAR, BIKE]) {
  await test(`a Spadina ${spec.kind} waits on green until waved, while Bloor crosses on red`, () => {
    const ctx = world({ t: B_GREEN, v: 0 }),
      w = ctx.world;
    const o = O.placeOfficer(w, SIG, { phase: "A", holdUntil: B_GREEN + 40 });
    const sp = traffic(ctx, ["e344", "e221", "e218"], 5, spec === BIKE ? 5 : 9, "spadina", spec);
    const bl = traffic(ctx, BLOOR, 5, 10, "bloor");
    let crossedOnRed = false,
      stoppedAt = null,
      toLine = O.approachOf(w, inter, sp)?.toLine;
    for (let k = 0; k < 55 * 60 && toLine >= 0; k++) {
      step(ctx);
      if (O.approachOf(w, inter, bl)?.toLine < 0 && approachPhase(inter, "e184", w.t) === "red") crossedOnRed = true;
      toLine = O.approachOf(w, inter, sp)?.toLine;
      if (w.t < o.holdUntil) assert.equal(o.phase, "A");
      if (o.phase === "B") continue;
      assert.ok(toLine >= 0, "still short of the line");
      const stopped = sp.officerHeld && sp.v < 0.2 && toLine < 3;
      if (stopped && approachPhase(inter, "e344", w.t) === "green") stoppedAt ??= w.t;
      if (stoppedAt !== null) assert.ok(stopped, "still waiting at the line");
    }
    assert.ok(crossedOnRed, "Bloor goes through on its red, waved");
    assert.ok(stoppedAt !== null && o.holdUntil - stoppedAt > 15, "held on green past the usual give-up time");
    assert.equal(o.phase, "B");
    assert.ok(toLine < 0, "Spadina crossed its line on the wave");
    assert.equal(w.violations.collisions, 0);
  });
}

await test("sensing, candidates, Rules and the cautious agent: stop when held on a green, go when waved on a red", () => {
  const held = world({ t: B_GREEN, toLine: 30, v: 8 }),
    w = held.world;
  O.placeOfficer(w, SIG, { phase: "A" });
  const d = decide(w);
  assert.equal(d.snap.traffic_officer?.direction, "stop");
  assertFields(d.snap.traffic_officer, { signal: "green", against_light: true });
  assert.equal(d.snap.intersection.officer.direction, "stop");
  assert.equal(d.mustStop, true);
  assert.equal(
    d.eligible.some((c) => c.id === "wait_for_officer"),
    true,
  );
  assert.equal(d.candidates.find((c) => c.id === "keep_lane_target")?.reject, "passes_officer_stop");
  assert.equal(d.choice.candidateId, "wait_for_officer");
  assert.equal(new CautiousAgent().decideSync(d.snap, d.eligible).candidateId, "wait_for_officer");
  const close = world({ t: B_GREEN, toLine: 10, v: 8 });
  O.placeOfficer(close.world, SIG, { phase: "A" });
  const cs = buildSnapshot(close.world);
  assert.equal(cs.target.v < 7, true, String(cs.target.v));
  assert.equal(cs.target.reasons.includes("police officer: stop"), true);
  // waved through, on a red: go, without stopping for the light, turning on red or an amber call
  const waved = world({
      t: A_GREEN,
      toLine: 25,
      v: 8,
      extra: { amberLights: true, leftOnRed: true, redRunners: true },
    }),
    x = waved.world;
  assert.equal(approachPhase(inter, "e344", x.t), "red");
  O.placeOfficer(x, SIG, { phase: "B" });
  const e = decide(x);
  assertFields(e.snap.traffic_officer, { direction: "go", signal: "red" });
  assert.equal(e.mustStop, false);
  assert.equal(e.snap.intersection.right_on_red, null);
  assert.equal("amber" in e.snap.intersection, false);
  assert.equal(e.snap.intersection.seconds_to_green, null);
  assert.equal(
    e.eligible.some((c) => c.id === "go_on_officer_wave"),
    true,
  );
  assert.equal(
    e.eligible.some((c) => c.id === "wait_for_officer"),
    false,
  );
  assert.equal(e.choice.motion, "drive");
  assert.equal(e.eligible.find((c) => c.id === e.choice.candidateId).sim.end_speed > 5, true, e.choice.candidateId);
  const cautious = new CautiousAgent().decideSync(e.snap, e.eligible);
  assert.equal(cautious.motion, "drive");
  assert.equal(e.eligible.find((c) => c.id === cautious.candidateId).sim.end_speed > 3, true);
  // (held at the line on a green is a reason to wait, not a deadlock: the recovery creep would take the car
  // over the line in front of the officer)
  const stalled = world({ t: B_GREEN, toLine: 2, v: 0 }),
    sw = stalled.world;
  O.placeOfficer(sw, SIG, { phase: "A" });
  const detector = new DeadlockDetector(),
    ss = buildSnapshot(sw);
  ss.target = { v: 11, reasons: [] };
  for (let k = 0; k < 20 * 60; k++) detector.update(sw, ss, DT);
  assert.equal(sw.stuckFor, 0);
  // and without the officer the same car stops for its red
  const plain = world({ officers: false, t: A_GREEN, toLine: 25, v: 8 }),
    f = decide(plain.world);
  assert.equal(f.mustStop, true);
  assert.equal("traffic_officer" in f.snap, false);
});

await test("the deadlock creep stops at the line where the officer holds the car, even with no decision coming", () => {
  // (a driver whose answer never comes: the car stands 18 m short of the line, held on its green, until the
  // recovery creep takes over; it must creep up to the line and stop there, not on into the junction)
  const ctx = world({ t: B_GREEN, toLine: 18, v: 0 }),
    w = ctx.world;
  const o = O.placeOfficer(w, SIG, { phase: "A", holdUntil: Infinity });
  const autopilot = new Autopilot(w);
  autopilot.brains.silent = { decide: () => new Promise(() => {}), timeoutMs: 1e9 };
  autopilot.setBrain("silent");
  autopilot.setEnabled(true);
  ctx.autopilot = autopilot;
  let crept = false,
    minToLine = Infinity;
  for (let k = 0; k < 45 * 60; k++) {
    stepWorld(ctx, DT, w.t * 1000);
    if (autopilot.executing?.candidate?.id === "creep") crept = true;
    const toLine = buildSnapshot(w).intersection?.bumper_to_line_m;
    if (toLine !== undefined) minToLine = Math.min(minToLine, toLine);
  }
  assert.equal(crept, true, "the creep took over");
  assert.equal(w.violations.deadlock_overrides >= 1, true);
  assert.equal(O.officerDirection(w, w.ego, "e344"), "stop");
  assert.equal(minToLine > 0, true, `crept over the line: ${minToLine.toFixed(2)} m`);
  assert.equal(minToLine < 2.5, true, `stopped ${minToLine.toFixed(2)} m short`);
  assert.equal(w.ego.v < 0.1, true);
  assert.equal(w.violations.officer_violations || 0, 0);
  // (the officer, free to turn, sees the car waiting at the held line and waves it on; the creep, still with
  // no decision, goes on through)
  o.holdUntil = 0;
  let wavedAt = null;
  for (let k = 0; k < 40 * 60; k++) {
    stepWorld(ctx, DT, w.t * 1000);
    if (wavedAt === null && o.phase === "B") wavedAt = w.t;
  }
  assert.notEqual(wavedAt, null, "the officer waved the waiting car on");
  assert.equal(O.approachOf(w, inter, w.ego) === null || O.approachOf(w, inter, w.ego).toLine < -5, true);
  assert.equal(w.violations.officer_violations || 0, 0);
  assert.equal(w.violations.collisions, 0);
});

await test("what models are told", () => {
  const held = world({ t: B_GREEN, toLine: 25, v: 5 }),
    w = held.world;
  O.placeOfficer(w, SIG, { phase: "A" });
  const d = decide(w),
    state = toJevState(d.snap, d.candidates, { rejected: d.rejected });
  assert.equal(state.traffic_officer.direction, "stop");
  assert.equal(state.traffic_officer.officer_waves, "the crossing street");
  assert.equal(state.traffic_officer.against_the_light, true);
  assertWaitTravel(
    { ...d.snap, intersection: { ...d.snap.intersection, bumper_to_line_m: 12 } },
    d.eligible,
    "wait_for_officer",
  );
  const said = situationClauses(d.snap).join(" ");
  assert.equal(
    said.includes("police officer") && said.includes("wait_for_officer") && said.includes("though its light is green"),
    true,
    said,
  );
  assert.equal(said.includes("m ahead is green"), false, "the light's own clause gives way to the officer's");
  assert.equal(SYSTEM_PROMPT.includes("traffic_officer") && SYSTEM_PROMPT.includes("go_on_officer_wave"), true);
  const { questions } = buildQuestions(d.snap, d.eligible);
  assert.equal(Object.keys(questions.vector.criteria).includes("wait_for_officer"), true);
  assert.equal(questions.motion.criteria.stop.includes("police officer"), true);
  assert.equal(O.officerNotice(w, d.snap).text, "OFFICER DIRECTING TRAFFIC · STOP");
  const waved = world({ t: A_GREEN, toLine: 25, v: 8 }),
    x = waved.world;
  O.placeOfficer(x, SIG, { phase: "B" });
  const e = decide(x);
  assert.equal(situationClauses(e.snap).join(" ").includes("though its light is red"), true);
  assert.equal(O.officerNotice(x, null).text, "OFFICER DIRECTING TRAFFIC · GO", "the HUD while driving by hand");
});

// Drive the car on through the line at `v`, whatever it is told, for `s` seconds.
function driveThrough(ctx, v = 8, s = 8) {
  const seen = [];
  for (let k = 0; k < s * 60; k++) {
    step(ctx, { kind: "lane", vTarget: v });
    seen.push(...ctx.world.events);
  }
  return seen;
}

await test("the audit: going on while held is an officer violation; going on when waved through a red is not a red light", () => {
  const held = world({ t: B_GREEN, toLine: 30, v: 8, extra: { amberLights: true, redRunners: true } }),
    w = held.world;
  O.placeOfficer(w, SIG, { phase: "A" });
  const events = driveThrough(held);
  assert.equal(w.officersSeen, true, "seen");
  assert.equal(w.violations.officer_violations, 1, JSON.stringify(w.violations));
  assert.equal(w.violations.red_lights_run, 0);
  assert.equal(
    events.some((e) => e.type === "officer_violation" && e.junction === SIG),
    true,
  );
  const waved = world({
      t: A_GREEN,
      toLine: 30,
      v: 8,
      extra: { amberLights: true, redRunners: true, leftOnRed: true },
    }),
    x = waved.world;
  O.placeOfficer(x, SIG, { phase: "B" });
  driveThrough(waved);
  assert.equal(x.violations.officer_violations || 0, 0);
  assert.equal(x.violations.red_lights_run, 0, "waved through the red");
  assert.equal(x.violations.amber_lights_run || 0, 0);
  assert.equal(x.violations.fresh_green_conflicts || 0, 0);
  assert.equal(x.violations.stop_signs_run, 0);
  // (the same drive without an officer runs the red)
  const plain = world({ officers: false, t: A_GREEN, toLine: 30, v: 8 });
  driveThrough(plain);
  assert.equal(plain.world.violations.red_lights_run, 1);
  // (and in a power cut, waved through, it owes no stop at the dark signal)
  const dark = world({ t: A_GREEN, toLine: 30, v: 8 }),
    y = dark.world;
  y.outages.cut(SIG);
  O.placeOfficer(y, SIG, { phase: "B" });
  driveThrough(dark);
  assert.equal(
    y.violations.stop_signs_run +
      y.violations.failed_to_yield +
      y.violations.red_lights_run +
      (y.violations.officer_violations || 0),
    0,
  );
});

await test("crossing an officer-controlled line clears the previous junction's give-way record", () => {
  const ctx = world({ t: B_GREEN, toLine: 2, v: 8 });
  const w = ctx.world;
  O.placeOfficer(w, SIG, { phase: "A" });
  w.giveWay = { centre: [w.ego.x, w.ego.y], counted: false, coming: new Set() };
  step(ctx, { kind: "lane", vTarget: 8 });
  assert.equal(w.giveWay !== null, true, "before reaching the new line");
  driveThrough(ctx, 8, 1);
  assert.equal(w.violations.officer_violations, 1, "crossed the new line");
  assert.equal(w.lastSignal?.edge, "e344", "keeps the ego's approach edge for the oncoming audit");
  assert.equal(w.giveWay === null, true, "the earlier junction is no longer audited");
});

await test("officer_violations reaches the metrics, the drive score, the practice verdict and the examiner only once the car has come up to an officer", () => {
  const ctx = world({ t: B_GREEN, toLine: 30, v: 8 }),
    w = ctx.world;
  const metrics = new DriveMetrics(w.route.length),
    score = new DriveScore(w, {});
  metrics.record(w, buildSnapshot(w), w.roadInfo(), DT);
  score.record(w, w.roadInfo(), DT);
  assert.equal("officer_violations" in metrics.summary(w, { totals: {} }, false), false);
  assert.equal("officer_violations" in score.snapshot(), false);
  w.officersSeen = true;
  w.violations.officer_violations = 1;
  w.events.push({ type: "officer_violation", officer: "officer_1", junction: SIG });
  score.record(w, w.roadInfo(), DT);
  const m = metrics.summary(w, { totals: {} }, true);
  assert.equal(m.officer_violations, 1);
  const reason = "went on when a police officer signalled stop";
  assert.equal(failures(m).includes(reason), true);
  assert.equal(failureCategory(reason), "right_of_way");
  const report = score.snapshot();
  assert.equal(report.officer_violations, 1);
  assert.equal(
    report.tips.some((t) => t.includes("police officer")),
    true,
  );
  assert.equal(
    report.incidents.some((i) => i.type === "officer_violation"),
    true,
  );
  const clean = {
    config: {
      version: lesson.version || 1,
      challenge: lesson.id,
      map: lesson.map,
      seed: lesson.seed,
      weather: lesson.weather,
      time: lesson.time,
      traffic: 0,
      car: "compact",
      clock: 0,
    },
    driver: "manual",
    branched: false,
    modified: false,
    started_at: "2026-11-08T10:00:00Z",
    status: "arrived",
    score: 95,
    qualified: true,
    collisions: 0,
    red_lights: 0,
    stop_signs: 0,
    failed_to_yield: 0,
    off_road_s: 0,
    resets: 0,
  };
  assert.equal(practiceOutcome(lesson, clean), "completed");
  assert.equal(practiceOutcome(lesson, { ...clean, officer_violations: 1 }), "attempted");
});

await test("a free drive's officer: from the feature's own stream, well ahead and out of sight, with a cruiser; leaving once the car is away", () => {
  setWeather("dry");
  const w = new World(TOR, { seed: 7, parked: 0, pedestrians: 0, weather: "dry", officers: true });
  w.setClock(mapClock(15.5, TOR));
  const fleet = new NpcFleet(w, { count: 0, bikes: 0, seed: 5 }),
    ctx = { world: w, fleet, autopilot: idle };
  const lanes = ["e174", "e175", "e176", "e177"]
    .map((id) => TOR.lane(id, 1))
    .concat([TOR.lane("e344", 0), TOR.lane("e221", 0)]);
  w.placeOnLane(lanes[0], 5);
  w.route = new Route(routeFromLanes(TOR, lanes, 5, 40), TOR, w.ego.spec);
  w.destination = w.route.endPoint();
  assert.equal(w.officers.random !== null && w.officers.next === O.OFFICER_FIRST_S, true);
  w.officers.next = 0;
  let k = 0;
  for (; k < 120 * 60 && !w.officers.list.length; k++) stepWorld(ctx, DT, w.t * 1000);
  const o = w.officers.list[0];
  assert.equal(o?.inter, SIG, "the signal 150 to 450 m ahead on the route");
  const c = w.route.controls.find((x) => x.control.id === SIG),
    ahead = c.sRoute - w.route.project(w.ego.x, w.ego.y).s;
  assert.equal(ahead >= O.SPAWN_M[0] && ahead <= O.SPAWN_M[1] + 10, true, String(ahead));
  assert.equal(w.visibility.canSee(w.ego, o.x, o.y), false);
  assert.equal(Number.isFinite(o.left) && o.left >= O.STAY_S[0] - 1 && o.left <= O.STAY_S[1], true);
  assert.equal(o.cruiser?.vehicle.kind, "police");
  assert.equal(o.cruiser.vehicle.flashing, true);
  assert.equal(o.cruiser.parked, false, "no parking bays on Spadina: up on the kerb");
  assert.equal(TOR.roadDistance(...o.cruiser.vehicle.center).distance > o.cruiser.vehicle.spec.width / 2, true);
  assert.equal(w.officersSeen, false);
  // (one at a time: no second)
  for (let j = 0; j < 30 * 60; j++) stepWorld(ctx, DT, w.t * 1000);
  assert.equal(w.officers.list.length, 1);
  // leaving: its time up, the car well away and out of sight, nobody near
  o.left = 0;
  w.placeOnLane(TOR.lane("e174", 1), 5);
  stepWorld(ctx, DT, w.t * 1000);
  assert.equal(w.officers.list.length, 0);
  assert.equal(w.officers.next >= w.t + O.OFFICER_COOLDOWN_S - 1, true);
});

await test("a cruiser in a parking bay is parked like any car, and goes with the officer", () => {
  // (Huron Street at Bloor has parking lanes)
  setWeather("dry");
  const w = new World(TOR, { seed: 3, weather: "dry", officers: true, pedestrians: 0 });
  const before = w.parked.list.length;
  const o = O.placeOfficer(w, "sig8", { phase: "A" });
  assert.equal(o.cruiser?.parked, true);
  assert.equal(w.parked.list.includes(o.cruiser.vehicle), true);
  assert.equal(o.cruiser.slot.reserved?.owner === o.cruiser.vehicle, true);
  assert.equal(w.obstaclesNear(o.cruiser.vehicle.x, o.cruiser.vehicle.y, 3).includes(o.cruiser.vehicle), true);
  O.removeOfficer(w, o);
  assert.equal(w.parked.list.includes(o.cruiser.vehicle), false);
  assert.equal(o.cruiser.slot.reserved, null);
  assert.equal(w.parked.list.length <= before, true);
});

await test('"Follow the officer": a stable scenario at Bloor and Spadina, the officer and the lights on cue', () => {
  const a = challengeScenario(TOR, lesson),
    b = challengeScenario(TOR, lesson);
  assert.deepEqual(a, b);
  assertFields(lesson, { seed: 57042, map: "toronto", difficulty: "Judgement" });
  assert.equal(TOR.edges.get(a.start.edge).name, "Spadina Avenue");
  assert.deepEqual(
    CHALLENGES.filter((c) => c.officers).map((c) => c.id),
    ["follow-the-officer"],
  );
  assert.equal(CHALLENGES.at(-1).id, "follow-the-officer");
  const ctx = setupChallenge(TOR, lesson);
  assert.equal(ctx.world.officers.enabled, true);
  assert.equal(ctx.world.officers.list.length, 1);
  assert.equal(ctx.world.officers.list[0].phase, "A");
  assert.equal(approachPhase(inter, "e344", ctx.world.t), "green");
});

for (const brain of ["rules", "cautious"])
  await test(`"Follow the officer", ${brain}: stops on the green when held, goes on the red when waved, a clean drive`, async () => {
    const ctx = setupChallenge(TOR, lesson, { brain }),
      { world: w, autopilot } = ctx;
    let heldOnGreen = false,
      wentOnRed = false,
      heldBraking = 0;
    for (let k = 0; k < 120 * 60 && autopilot.enabled; k++) {
      const v0 = w.ego.v;
      stepWorld(ctx, DT, w.t * 1000);
      if (autopilot.firing) await autopilot.firing;
      const s = autopilot.snap?.traffic_officer;
      // (stopping for the officer smoothly, right at the line: never a hard stop short of it)
      if (s?.direction === "stop" && s.bumper_to_line_m > 0) heldBraking = Math.max(heldBraking, (v0 - w.ego.v) / DT);
      if (
        s?.direction === "stop" &&
        s.signal === "green" &&
        s.bumper_to_line_m < 3 &&
        s.bumper_to_line_m > 0 &&
        w.ego.v < 0.2
      )
        heldOnGreen = true;
      if (s?.direction === "go" && s.signal === "red" && s.bumper_to_line_m < 0) wentOnRed = true;
    }
    assert.equal(w.challenge.triggered, true);
    assert.equal(heldOnGreen, true, "stopped at the line on its green");
    assert.equal(heldBraking < 3, true, `braked at ${heldBraking.toFixed(2)} m/s² for the officer`);
    assert.equal(wentOnRed, true, "went on its red when waved");
    assert.equal(w.violations.collisions, 0);
    assert.equal(w.violations.officer_violations || 0, 0);
    assert.equal(w.violations.deadlock_overrides, 0);
    const result = await evaluateChallenge(TOR, lesson, { brain });
    assert.equal(result.pass, true, JSON.stringify(result.failures));
    assertFields(result, { officer_violations: 0, red_lights: 0 });
    assert.equal(result.report.officer_violations, 0);
    assert.equal(
      result.events.some((e) => e.type === "hazard"),
      true,
    );
  });

await test('"Follow the officer": a driver who goes on the green while held fails', () => {
  const ctx = setupChallenge(TOR, lesson),
    { world: w, autopilot } = ctx;
  autopilot.setEnabled(false);
  for (let k = 0; k < 20 * 60; k++) step(ctx, { kind: "lane", vTarget: 8 });
  assert.equal(w.violations.officer_violations, 1);
  const m = new DriveMetrics(w.route.length);
  m.record(w, null, w.roadInfo(), DT);
  assert.equal(
    failures(m.summary(w, { totals: {} }, true)).includes("went on when a police officer signalled stop"),
    true,
  );
});

await test("checkpoints: a replay from a checkpoint repeats the officer exactly", async () => {
  const ctx = setupChallenge(TOR, lesson);
  await advance(ctx, 600);
  await assertCheckpointReplay(ctx, {
    run: () => advance(ctx, 30 * 60),
    signature: () => ({
      ego: [ctx.world.ego.x, ctx.world.ego.y, ctx.world.ego.v],
      cars: ctx.world.npcs.map((n) => [n.id, n.x, n.y, n.v, !!n.officerHeld]),
      officers: ctx.world.officers.list.map((o) => [
        o.id,
        o.phase,
        o.phaseSince,
        o.turn,
        o.committed,
        o.face,
        o.cruiser?.id,
      ]),
      seen: ctx.world.officersSeen,
      v: ctx.world.violations,
      t: ctx.world.t,
    }),
  });
});

await test("with the option off nothing is built, drawn or reported, and traffic runs exactly as before", () => {
  const run = (officers, hold = false) => {
    const ctx = world({ officers, t: B_GREEN, toLine: 120, v: 8, traffic: 25, seed: 9 }),
      w = ctx.world;
    if (hold) w.officers.next = Infinity;
    for (let k = 0; k < 40 * 60; k++) step(ctx, { kind: "lane", vTarget: 8 });
    return {
      w,
      sig: JSON.stringify([ctx.fleet.vehicles.map((n) => [n.id, n.x, n.y, n.v]), w.ego.x, w.ego.y, w.violations]),
    };
  };
  const off = run(false);
  assertFields(off.w.officers, { enabled: false, random: null, next: Infinity });
  assert.equal(off.w.officers.list.length, 0);
  assert.equal(off.w.officersSeen, false);
  assert.equal("officer_violations" in off.w.violations, false);
  const snap = buildSnapshot(off.w);
  assert.equal("traffic_officer" in snap, false);
  const metrics = new DriveMetrics(off.w.route.length);
  metrics.record(off.w, snap, off.w.roadInfo(), DT);
  assert.equal("officer_violations" in metrics.summary(off.w, { totals: {} }, false), false);
  assert.equal(
    off.w.npcs.some((n) => n.officerHeld !== undefined),
    false,
  );
  // (on, but never placing one: the other streams draw the same, since the officers have their own)
  assert.equal(run(true, true).sig, off.sig);
});

if (only && checks === 0) throw new Error(`No traffic officer checks matched ONLY=${JSON.stringify(only)}`);

// Optional: the live-model case (`uv run scripts/verify_jev.py data/snapshots/follow_the_officer.json`), from
// the challenge as the car comes up to the officer holding it on its green, generated by the production
// pipeline.
if (process.argv.includes("--write-snapshot")) {
  const decision = await findSnapshot(
    setupChallenge(TOR, lesson, { brain: "rules" }),
    30,
    ({ traffic_officer: o }) =>
      o?.direction === "stop" && o.signal === "green" && o.bumper_to_line_m <= 25 && o.bumper_to_line_m >= 12,
    (choices) => choices.some((c) => c.id === "wait_for_officer"),
  );
  const { snap, eligible } = decision;
  writeSnapshot("follow_the_officer", decision, ["wait_for_officer", "stop_at_line"]);
  console.log(
    `wrote data/snapshots/follow_the_officer.json (officer holding the car ${snap.traffic_officer.bumper_to_line_m} m short of the line on green, ${eligible.length} eligible)`,
  );
}
process.exit(0);
