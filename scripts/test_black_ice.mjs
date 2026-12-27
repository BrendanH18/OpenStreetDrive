// The same grip must reach the driven car, traffic, cyclists and candidate simulations. Rail vehicles
// are exempt.
// node --experimental-default-type=module scripts/test_black_ice.mjs [--write-snapshot]
import assert, { assertFields } from "./safe_assert.mjs";
import { fixtureMap, names } from "./drive_lab_maps.mjs";
import { testAsync as test } from "./named_checks.mjs";
const { pointAt, headingAt, projectPoint } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { Vehicle, CAR, BIKE, STREETCAR, ROAD, G } = await import("../static/js/sim/vehicle.js");
const { StopMemory } = await import("../static/js/sim/signals.js");
const { step, drive, advance, runUntil } = await import("./drive_steps.mjs");
const { setWeather } = await import("../static/js/sim/weather.js");
const { applyLaw } = await import("../static/js/sim/controller.js");
const { rng } = await import("../static/js/common.js");
const ICE = await import("../static/js/sim/black-ice.js");
const { DriveScore } = await import("../static/js/sim/drive-score.js");
const { DriveMetrics, failures } = await import("../static/js/bench/metrics.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { toJevState, situationClauses, buildQuestions } = await import("../static/js/brain/state.js");
const { SYSTEM_PROMPT } = await import("../static/js/brain/llm-prompt.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { setupChallenge, evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { assertChallengeRoster, assertCheckpointReplay, assertNoDriveMetric, driveIgnoringHazard } = await import(
  "./challenge_drives.mjs"
);
const { DriveRecorder } = await import("../static/js/lab/recorder.js");
const { Route } = await import("../static/js/map/route.js");
const { routeFromLanes } = await import("../static/js/demo/routing.js");
const { getVehicleModel } = await import("../static/js/sim/vehicle-models.js");

const SK = fixtureMap(names.saskatoon, { utc: -6 });
const idle = { enabled: false, step() {} };
const lesson = CHALLENGES.find((c) => c.id === "bridges-freeze-first");
const COMPACT = getVehicleModel("compact").spec;
// The Traffic Bridge's deck northbound (226 m, one lane each way, 50 km/h), and 3rd Avenue South past it.
const DECK = "e572",
  lane = SK.lane(DECK, 0),
  NEXT = "e475";
const deckStation = (point) => projectPoint(lane.pts, lane.cum, point).s;
const axleStation = (car) => deckStation([car.x, car.y]);
const MORNING = { hour: 6.5, sun_deg: -4, day: 340 };
const AFTERNOON = { hour: 15.5, sun_deg: 30, day: 340 };

// From s on the first lane to goal on the last. Null patches keep the world's own placement.
function rig({
  lanes = [lane, SK.lane(NEXT, 0)],
  goal = 20,
  patches = null,
  ice = true,
  potholes = false,
  weather = "snow",
  s = 10,
  v = 0,
  brain = "rules",
  night = 0,
  clock = MORNING,
} = {}) {
  setWeather(weather);
  const world = new World(SK, { seed: 3, parked: 0, pedestrians: 0, weather, vehicleSpec: COMPACT, ice, potholes });
  world.setClock(clock);
  world.visibility.setNight(night);
  if (ice) world.ice.refresh(world);
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 5 });
  world.placeOnLane(lanes[0], s);
  world.ego.v = v;
  world.route = new Route(routeFromLanes(SK, lanes, s, goal), SK, world.ego.spec);
  if (ice && patches)
    world.ice.setList(
      patches.map(({ edge, from, to, ...patch }, i) =>
        ICE.patchOn(SK, edge, from, to, { id: `r${i + 1}`, kind: "shade", shape: 3 + i, ...patch }),
      ),
    );
  let autopilot = idle;
  if (brain) {
    autopilot = new Autopilot(world, {});
    autopilot.setBrain(brain);
    autopilot.setEnabled(true);
  }
  return { world, fleet, autopilot };
}
function deck({ from = 140, to = 200, mu = 0.11, ...options } = {}) {
  const patch = { edge: DECK, from, to, id: "p1", kind: "bridge", name: "Traffic Bridge", mu, shape: 7 };
  return rig({ weather: "dry", s: 40, brain: null, patches: from === null ? null : [patch], ...options });
}

function trafficCar({ world, fleet }, s, v, { spec = CAR, id = "npc", start = lane, next = NEXT } = {}) {
  const p = pointAt(start.pts, start.cum, s),
    car = new Vehicle(p[0], p[1], headingAt(start.pts, start.cum, s), v, spec);
  Object.assign(car, {
    id,
    kind: spec === BIKE ? "bike" : "car",
    color: 0x777777,
    v0: spec === BIKE ? 5 : 13.9,
    driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.8, lcRate: 0 },
    stopMem: new StopMemory(),
    path: new NpcPath(SK, rng(9), { bike: spec === BIKE }),
    frozen: 0,
    waiting: 0,
  });
  car.path.start(start.edge, start.idx, s, [[next, 0]]);
  fleet.vehicles.push(car);
  world.npcs = fleet.vehicles;
  return car;
}

await test("conditions: snow at any hour, freezing fog, rain and frost by night and early morning in the cold season, only snow without a winter date", () => {
  const at = (w, hour, day = 340) => ICE.iceConditions(w, hour === null ? null : { hour, day })?.kind ?? null;
  // (free drives' clock has no day, and keeps the sky's late-September sun: only snow; nor in September)
  assert.equal(ICE.iceConditions("dry", { hour: 6.5 }), null);
  assert.equal(ICE.iceConditions("rain", { hour: 5 }), null);
  assert.equal(at("dry", 6.5, 265), null);
  assert.equal(at("fog", 7, 200), null);
  assert.equal(at("snow", 14, 200), "snow");
  assert.equal(at("dry", 6.5, 20), "frost");
  assert.equal(at("dry", 6.5, 305), "frost");
  assert.equal(at("dry", 6.5, 91), null);
  assert.equal(at("snow", 14), "snow");
  assert.equal(at("snow", null), "snow");
  assert.equal(at("dry", 6.5), "frost");
  assert.equal(at("dry", 23), "frost");
  assert.equal(at("dry", 15.5), null);
  assert.equal(at("dry", null), null);
  assert.equal(at("fog", 7), "freezing_fog");
  assert.equal(at("fog", 13), null);
  assert.equal(at("rain", 5), "freezing_rain");
  assert.equal(at("rain", 12), null);
  // (the safe speed: about 29 km/h on a glaze of 0.12, a little less on a slipperier one)
  assert.equal(Math.round(ICE.safeSpeed({ mu: 0.12 }) * 3.6), 29);
  assert.equal(ICE.safeSpeed({ mu: 0.1 }) < ICE.safeSpeed({ mu: 0.15 }), true);
});

await test("placement: from its own stream, on the bridges and in the shade of tall buildings, lying on the road only while conditions favour ice", () => {
  setWeather("dry");
  const mk = (seed, hour = 6.5) => {
    const w = new World(SK, { seed, parked: 0, pedestrians: 0, ice: true });
    w.setClock({ hour, sun_deg: 0, day: 340 });
    w.ice.refresh(w);
    return w;
  };
  const a = mk(3),
    b = mk(3),
    c = mk(4);
  assert.equal(a.ice.enabled, true);
  assert.equal(
    JSON.stringify(a.ice.all.map((p) => [p.edge, p.from, p.to, p.mu])),
    JSON.stringify(b.ice.all.map((p) => [p.edge, p.from, p.to, p.mu])),
  );
  assert.notEqual(JSON.stringify(a.ice.all.map((p) => p.from)), JSON.stringify(c.ice.all.map((p) => p.from)));
  const bridges = new Set(SK.bridges.map((sp) => sp.edge));
  const kinds = { bridge: 0, shade: 0 };
  for (const p of a.ice.all) {
    kinds[p.kind]++;
    assert.equal(p.mu >= ICE.MU_MIN && p.mu <= ICE.MU_MAX, true, p.id);
    if (p.kind === "bridge")
      assert.equal(
        bridges.has(p.edge) ||
          SK.bridges.some(
            (sp) =>
              SK.edges.get(sp.edge).from === SK.edges.get(p.edge).to &&
              SK.edges.get(sp.edge).to === SK.edges.get(p.edge).from,
          ),
        true,
        p.id,
      );
    else assert.equal(bridges.has(p.edge), false, p.id);
    const e = SK.edges.get(p.edge);
    assert.equal(p.from >= 0 && p.to <= e.length + 1e-6 && p.to > p.from, true, p.id);
  }
  assert.equal(kinds.bridge >= 1, true, JSON.stringify(kinds));
  assert.equal(kinds.shade >= 1, true, JSON.stringify(kinds));
  // Frost thaws in the afternoon. Snow brings the patches back.
  assert.equal(a.ice.list.length, a.ice.all.length);
  const pm = mk(3, 15.5);
  assert.equal(pm.ice.list.length, 0);
  assert.equal(pm.ice.conditions, null);
  pm.weather = setWeather("snow").name;
  pm.ice.refresh(pm);
  assert.equal(pm.ice.list.length, pm.ice.all.length);
  setWeather("dry");
  // (a point on a patch is on it, one beside the road is not)
  const p = a.ice.all.find((x) => x.kind === "bridge"),
    q = pointAt(p.pts, p.cum, p.len / 2);
  assert.equal(a.ice.at(q[0], q[1])?.id, p.id);
  assert.equal(a.ice.at(q[0] + 40, q[1] + 40), null);
  console.log(`  (Saskatoon, seed 3: ${kinds.bridge} patches on bridges, ${kinds.shade} in the shade)`);
});

await test("off: nothing placed, drawn, computed or reported; the grip hook is cleared; every vehicle steps exactly as before", async () => {
  const ctx = deck({ ice: false, s: 100, v: 11, brain: "rules" }),
    w = ctx.world;
  assert.equal(w.ice.enabled, false);
  assert.equal(w.ice.list.length, 0);
  assert.equal(ROAD.gripAt, null);
  await drive(ctx, 6);
  assert.equal(w.iceSeen, false);
  assert.equal("ice_overspeed" in w.violations, false);
  const snap = buildSnapshot(w);
  for (const key of ["black_ice", "black_ice_ahead", "ice_caution", "ice_limit_mps"])
    assert.equal(key in snap, false, key);
  const cands = sampleCandidates(snap, w);
  assert.equal(
    cands.some((c) => c.id === "slow_for_ice"),
    false,
  );
  assertNoDriveMetric(w, snap, "ice_overspeed");
  const score = new DriveScore(w, {});
  score.record(w, w.roadInfo(), 1 / 60);
  assert.equal("ice_overspeed" in score.snapshot(), false);
  assert.equal(toJevState(snap, cands, {}).black_ice, undefined);
  assert.equal(toJevState(snap, cands, {}).ice_caution, undefined);
  assertChallengeRoster("ice", ["bridges-freeze-first"]);
  // (free traffic, with cyclists, steps bit for bit the same with ice off, and with ice on in the
  // afternoon, when none lies on the road and the hook is installed but finds none)
  const mk = (ice) => {
    setWeather("dry");
    const world = new World(SK, { seed: 9, pedestrians: 10, ice });
    world.setClock({ hour: 15.5, sun_deg: 30 });
    const fleet = new NpcFleet(world, { count: 16, bikes: 3, seed: 15 });
    return { world, fleet, autopilot: idle };
  };
  const motion = ({ fleet }) => fleet.vehicles.map((n) => [n.id, n.x, n.y, n.v, n.psi, n.r, n.vy]);
  const a = mk(false);
  for (let k = 0; k < 900; k++) step(a);
  const withoutIce = motion(a);
  const b = mk(true);
  assert.equal(typeof ROAD.gripAt, "function");
  assert.equal(b.world.ice.list.length, 0);
  for (let k = 0; k < 900; k++) step(b);
  assert.deepEqual(motion(b), withoutIce);
  // (and a world without ice, built after one with it, clears the hook)
  new World(SK, { seed: 1, parked: 0, pedestrians: 0 });
  assert.equal(ROAD.gripAt, null);
});

await test("the grip hook: a car, a cyclist and a forward sim on the ice have about its grip; a streetcar's steel wheels do not feel it", () => {
  const ctx = deck({ s: 20, from: 40, to: 200 }),
    w = ctx.world;
  const decelOver = (spec, s, seconds = 1) => {
    const p = pointAt(lane.pts, lane.cum, s),
      v = new Vehicle(p[0], p[1], headingAt(lane.pts, lane.cum, s), spec === BIKE ? 6 : 12, spec);
    const v0 = v.v;
    for (let k = 0; k < seconds * 60; k++) v.step(1 / 60, { steer: 0, accel: -8 });
    return (v0 - v.v) / seconds;
  };
  // A second of full braking should at least deliver the 70% of grip assumed for a safe stop.
  const grip = 0.11 * G;
  for (const [spec, dryMin] of [
    [CAR, 4],
    [BIKE, 2.5],
  ]) {
    const on = decelOver(spec, 100),
      off = decelOver(spec, 2);
    assert.ok(on >= 0.7 * grip && on < 1.15 * grip, `${spec.kind} on ice: ${on}`);
    assert.ok(off > dryMin, `${spec.kind} off ice: ${off}`);
  }
  // (rail vehicles)
  const mid = pointAt(lane.pts, lane.cum, 100);
  assert.equal(w.ice.muAt(mid[0], mid[1], CAR), 0.11);
  assert.equal(w.ice.muAt(mid[0], mid[1], STREETCAR), null);
  // (a forward sim braking hard on the ice slows only as the ice lets it)
  w.placeOnLane(lane, 90);
  w.ego.v = 10;
  const snap = buildSnapshot(w),
    brake = { id: "hard_brake", law: { kind: "hard_brake", offset: 0, center: 0 } };
  simulateAll([brake], snap, w);
  assert.ok(brake.sim.max_decel >= 0.7 * grip && brake.sim.max_decel < 1.2 * grip, `${brake.sim.max_decel}`);
  // (and steering hard on it, the tyres slide: the car turns less than its wheels ask)
  const p = pointAt(lane.pts, lane.cum, 100),
    car = new Vehicle(p[0], p[1], headingAt(lane.pts, lane.cum, 100), 10, CAR),
    dry = car.clone();
  dry.x = pointAt(lane.pts, lane.cum, 2)[0];
  dry.y = pointAt(lane.pts, lane.cum, 2)[1];
  for (let k = 0; k < 30; k++) {
    car.step(1 / 60, { steer: 0.15, accel: 0 });
    dry.step(1 / 60, { steer: 0.15, accel: 0 });
  }
  assert.equal(Math.abs(car.r) < Math.abs(dry.r) * 0.6, true, `yaw ${car.r} vs ${dry.r}`);
  assert.equal(car.slipping > 0, true);
});

await test("sensing: a patch is seen late, by day close up and at night in the headlights; the bridge caution caps the speed first", () => {
  // (36 m ahead: not yet by day; at night, yes)
  const day = deck({ s: 100, v: 11 }),
    sd = buildSnapshot(day.world);
  assert.equal(sd.black_ice, null);
  assert.equal(sd.ice_caution.bridge.on, true);
  assert.equal(sd.ice_caution.kind, "frost");
  assert.equal(sd.limit <= ICE.CAUTION_MPS + 1e-6, true, `${sd.limit}`);
  const night = deck({ s: 100, v: 11, night: 1 }),
    sn = buildSnapshot(night.world);
  assert.equal(sn.black_ice?.id, "p1");
  assert.equal(
    Math.abs(sn.black_ice.starts_in_m - (140 - 100 - (COMPACT.length - COMPACT.rearOverhang))) < 1,
    true,
    `${sn.black_ice.starts_in_m}`,
  );
  // (16 m ahead by day: seen, and the speed comes down to cross it at)
  const near = deck({ s: 120, v: 11 }),
    w = near.world,
    s = buildSnapshot(w);
  assert.equal(s.black_ice?.id, "p1");
  assert.equal(s.black_ice.on_ice, false);
  assert.equal(Math.abs(s.black_ice.length_m - 60) < 2, true);
  assert.equal(s.limit < 11, true);
  assert.equal(s.target.reasons.includes("black ice ahead"), true, s.target.reasons.join());
  const cands = sampleCandidates(s, w),
    { eligible } = simulateAll(cands, s, w);
  assert.equal(
    eligible.some((c) => c.id === "slow_for_ice"),
    true,
  );
  assert.equal(
    cands.filter((c) => c.law.kind === "lane" && c.law.vTarget > 0.1).every((c) => c.law.slowTo?.length >= 1),
    true,
  );
  const start = deck({ s: 2, v: 13, from: null });
  assert.equal(buildSnapshot(start.world).ice_caution.bridge.on, true);
});

await test("candidates: onto the ice too fast is rejected; braking hard on it is rejected; hard_brake stays", () => {
  const near = deck({ s: 128, v: 11 }),
    w = near.world,
    s = buildSnapshot(w);
  const blind = { id: "blind", law: { kind: "lane", offset: 0, center: 0, vTarget: 11 } };
  simulateAll([blind], s, w);
  assert.equal(blind.reject, "crosses_ice_too_fast");
  const on = deck({ s: 160, v: 7 }),
    wo = on.world,
    so = buildSnapshot(wo);
  assert.equal(so.black_ice.on_ice, true);
  const stop = { id: "stop", law: { kind: "lane", offset: 0, center: 0, vTarget: 0 } },
    brake = { id: "hard_brake", law: { kind: "hard_brake", offset: 0, center: 0 } };
  simulateAll([stop, brake], so, wo);
  assert.equal(stop.reject, "brakes_on_ice");
  assert.equal(brake.eligible, true);
  // (on the ice, too fast: the car only eases off, no candidate brakes)
  const late = deck({ s: 150, v: 10 }),
    wl = late.world,
    sl = buildSnapshot(wl);
  assert.equal(sl.black_ice.on_ice, true);
  assert.equal(Math.abs(sl.black_ice.slow.mps - (10 - ICE.EASE_MPS)) < 1e-6, true);
  const cl = sampleCandidates(sl, wl),
    rl = simulateAll(cl, sl, wl);
  const state = toJevState(sl, rl.eligible, {});
  const easing = state.candidates.find((c) => c.id === "slow_for_ice");
  assert.ok(easing !== undefined, JSON.stringify(rl.rejected));
  assert.ok(easing.end_speed > state.black_ice.cross_at, easing.outcome);
  assert.ok(easing.outcome.includes(`7.4 m/s or less and ends at ${easing.end_speed} m/s`), easing.outcome);
});

await test("the driven car (Rules) eases off before the ice and crosses it steadily, at its speed, without braking on it", async () => {
  for (const night of [0, 1]) {
    const ctx = deck({ s: 30, v: 11, brain: "rules", night }),
      w = ctx.world,
      p = w.ice.list[0];
    const { entry, hardest, slip } = await watch(ctx, 30);
    assert.equal(entry <= ICE.safeSpeed(p) + 0.3, true, `onto it at ${entry} (safe ${ICE.safeSpeed(p)})`);
    assert.equal(hardest < ICE.HARD_SHARE * p.mu * G, true, `${hardest}`);
    assert.equal(slip <= ICE.SKID, true);
    assert.equal(w.violations.ice_overspeed ?? 0, 0);
    assert.equal(w.iceSeen, true);
    console.log(
      `  (${night ? "night" : "day"}: onto it at ${(entry * 3.6).toFixed(1)} km/h, safe ${(ICE.safeSpeed(p) * 3.6).toFixed(1)}; hardest input on it ${hardest.toFixed(2)} m/s²)`,
    );
  }
});

await test("traffic and cyclists slow for the ice and the bridge, and cross it steadily", () => {
  for (const spec of [CAR, BIKE]) {
    const ctx = deck({ s: 10, from: 120, to: 200 }),
      w = ctx.world,
      p = w.ice.list[0];
    w.placeOnLane(SK.lane("e157", 0), 20);
    const car = trafficCar(ctx, 30, spec === BIKE ? 5 : 11, { spec });
    let entry = null,
      slip = 0,
      maxOnBridge = 0;
    for (let k = 0; k < 40 * 60; k++) {
      step(ctx);
      if (ICE.patchesUnder(w.ice, car).has(p.id)) {
        entry ??= car.v;
        slip = Math.max(slip, car.slipping || 0);
      }
      if (car.path.currentEdge().id === DECK && car.path.s > 20) maxOnBridge = Math.max(maxOnBridge, car.v);
    }
    assert.equal(entry !== null && entry <= ICE.safeSpeed(p) + 0.3, true, `onto it at ${entry}`);
    assert.equal(slip <= ICE.SKID, true);
    assert.equal(maxOnBridge <= ICE.CAUTION_MPS + 0.6, true, `${maxOnBridge}`);
  }
});

await test("traffic eases the wheel on the ice: a car changing lanes on world seed 3's patch on 3rd Avenue North does not skid", () => {
  // (the free drive's own patch, in snow: a traffic car coming down 3rd Avenue North in the inner lane
  // moves over to the outer lane across it; on the ice it takes the lane change wider, and in bends no
  // faster than the ice's sideways grip allows)
  const ctx = rig({ brain: null, clock: AFTERNOON }),
    w = ctx.world;
  const p = w.ice.list.find((x) => x.edge === "e401");
  assert.equal(!!p, true);
  w.placeOnLane(SK.lane("e157", 0), 20);
  const start = SK.lane("e478", 0),
    outer = SK.lane(p.edge, 1),
    car = trafficCar(ctx, start.length - 40, 9, { start, next: p.edge });
  let slip = 0,
    ticks = 0,
    changing = false,
    completed = false;
  for (let k = 0; k < 30 * 60; k++) {
    step(ctx);
    const under = ICE.patchesUnder(w.ice, car);
    if (under.size) slip = Math.max(slip, car.slipping);
    if (!under.has(p.id)) continue;
    ticks++;
    const edge = car.path.currentEdge();
    if (edge.id !== p.edge) continue;
    const distance = projectPoint(outer.pts, outer.cum, [car.x, car.y]).distance;
    changing ||= edge.lane === 0 && car.lc?.to === 1 && distance > outer.edgeRef.lane_width / 2;
    completed ||= changing && edge.lane === 1 && !car.lc && distance < 1;
  }
  assert.equal(ticks > 60, true, `${ticks}`);
  assert.ok(changing, "moving from the inner lane to the outer lane on the e401 patch");
  assert.ok(completed, "settled in the outer lane on e401");
  assert.equal(slip <= ICE.SKID, true, `peak slip ${slip}`);
  setWeather("dry");
});

await test("the audit: onto the ice too fast, or braking hard on it, is counted once a crossing, in the metrics, coaching and failures", () => {
  for (const [v, brakeAt, reason] of [
    [13, null, "fast"],
    [7, 70, "brake"],
    [7, null, null],
  ]) {
    const ctx = deck({ s: 80, from: 140, to: 200 }),
      w = ctx.world;
    w.ego.v = v;
    const score = new DriveScore(w, { title: "test" }),
      metrics = new DriveMetrics(w.route.length);
    for (let k = 0; k < 60 * 12; k++) {
      const p = w.route.project(w.ego.x, w.ego.y);
      if (brakeAt !== null && p.s > brakeAt) w.ego.step(1 / 60, { steer: w.ego.delta, accel: -7 });
      else applyLaw(w.ego, { kind: "lane", offset: 0, vTarget: v, s0: p.s }, w.route, p.s, 1 / 60, w);
      const road = step(ctx);
      score.record(w, road, 1 / 60);
      metrics.record(w, null, road, 1 / 60);
    }
    const sum = metrics.summary(w, { totals: { decisions: 0, calls: 0, tokens: 0, cost: 0 } }, true),
      report = score.snapshot();
    assert.equal(w.iceSeen, true);
    if (reason) {
      assert.equal(w.violations.ice_overspeed, 1, `${reason}: ${w.violations.ice_overspeed}`);
      assert.equal(sum.ice_overspeed, 1);
      assert.ok(failures(sum).includes("crossed black ice too fast, or braked or steered hard on it"));
      assert.equal(report.ice_overspeed, 1);
      assert.ok(
        report.incidents.some((x) => x.type === "ice_overspeed" && x.reason === reason),
        reason,
      );
      assert.ok(report.tips.some((t) => /black ice/.test(t)));
    } else {
      assert.equal(w.violations.ice_overspeed ?? 0, 0);
      assert.equal(sum.ice_overspeed, 0);
      assert.equal(report.ice_overspeed, 0);
    }
  }
});

await test("models and the HUD are told: the state, the situation, the outcome labels, the prompt", () => {
  const near = deck({ s: 122, v: 10 }),
    w = near.world;
  const snap = buildSnapshot(w),
    cands = sampleCandidates(snap, w),
    { eligible } = simulateAll(cands, snap, w);
  const state = toJevState(snap, cands, {});
  assertFields(state.black_ice, { id: "p1", on: "a bridge deck" });
  assert.equal(state.black_ice.ahead_m > 0, true);
  assert.equal(state.black_ice.cross_at > 6, true);
  assert.equal(state.ice_caution.bridge.on_it, true);
  const text = situationClauses(snap).join(" ");
  assert.match(text, /slow_for_ice/);
  assert.match(text, /bridges, overpasses and shaded stretches/);
  const { questions } = buildQuestions(snap, eligible);
  assert.match(questions.vector.criteria.slow_for_ice, /without braking on it/);
  assert.match(SYSTEM_PROMPT, /slow_for_ice/);
  assert.equal(ICE.iceNotice(w, snap).text.startsWith("BLACK ICE AHEAD"), true);
  const on = deck({ s: 160, v: 7 }),
    so = buildSnapshot(on.world);
  assert.equal(toJevState(so, sampleCandidates(so, on.world), {}).black_ice.under_car, true);
  assert.match(situationClauses(so).join(" "), /Do not brake/);
  assert.equal(ICE.iceNotice(on.world, so).text.startsWith("ON BLACK ICE"), true);
  const far = deck({ s: 2, v: 11, from: null }),
    sf = buildSnapshot(far.world);
  // (driving by hand, with no snapshot, the HUD says the same, and the car's route position is untouched)
  for (const [world, sn] of [
    [w, snap],
    [on.world, so],
    [far.world, sf],
  ]) {
    const hint = world.route.hint;
    assert.equal(ICE.iceNotice(world, null)?.text, ICE.iceNotice(world, sn)?.text);
    assert.equal(world.route.hint, hint);
  }
  assert.match(ICE.iceNotice(far.world, sf).text, /BRIDGES FREEZE FIRST/);
});

// Observe both axles after each step, including the last one before the pilot switches off.
async function watch(ctx, seconds = 60, each) {
  const w = ctx.world,
    [x, y] = w.route.endPoint(),
    out = { events: [], hardest: 0, slip: 0, entry: null, patches: new Set() };
  await drive(
    ctx,
    seconds,
    () => {
      for (const e of w.events) if (e.type === "ice_overspeed") out.events.push(`${e.reason} ${e.kmh} km/h`);
      const under = ICE.patchesUnder(w.ice, w.ego);
      if (under.size) {
        for (const id of under) out.patches.add(id);
        out.entry ??= w.ego.v;
        if (w.ego.v > ICE.HARD_MIN_MPS) out.hardest = Math.max(out.hardest, Math.abs(w.ego.a));
        out.slip = Math.max(out.slip, w.ego.slipping);
      }
      each?.(w, out);
    },
    () => !ctx.autopilot.enabled,
  );
  assert.ok(out.entry > 0, "the car drove onto the ice");
  out.arrived = w.route === null && Math.abs(w.ego.v) < 0.3 && Math.hypot(w.ego.x - x, w.ego.y - y) < 3.5;
  return out;
}

await test("gentle on seen ice: the pedals eased to half its grip, the wheel turned slowly, braking before it left alone", () => {
  const { world: w } = deck({ lanes: [lane], s: 125, goal: 155, mu: 0.12 });
  const car = w.ego;
  const lim = ICE.GENTLE_SHARE * 0.12 * G;
  // (on it)
  w.placeOnLane(lane, 160);
  car.delta = 0;
  let out = ICE.gentleOnIce(car, 0.2, -6, 1 / 60);
  assert.equal(Math.abs(out.accel + lim) < 1e-9, true);
  assert.equal(Math.abs(out.steer - ICE.ICE_STEER_RATE / 60) < 1e-9, true);
  assert.equal(ICE.gentleOnIce(car, 0, 4, 1 / 60).accel, lim);
  // (on the dry road just before it: speeding up is eased, braking is not)
  w.placeOnLane(lane, 134);
  car.v = 6;
  out = ICE.gentleOnIce(car, 0.2, -6, 1 / 60);
  assert.equal(out.accel, -6);
  assert.equal(ICE.gentleOnIce(car, 0, 4, 1 / 60).accel, lim);
  // (well clear of it: as asked)
  w.placeOnLane(lane, 60);
  out = ICE.gentleOnIce(car, 0.2, -6, 1 / 60);
  assertFields(out, { accel: -6, steer: 0.2 });
  // (every lane manoeuvre on seen ice is marked gentle, and plans its stops as gently)
  w.placeOnLane(lane, 125);
  car.v = 4;
  const cands = sampleCandidates(buildSnapshot(w), w);
  assert.equal(
    cands.filter((c) => c.law.kind === "lane").every((c) => c.law.ice === true),
    true,
  );
  assert.equal(cands.find((c) => c.law.kind === "hard_brake").law.ice, undefined);
  const stop = cands.find((c) => c.id === "stop_at_destination")?.law;
  assert.equal(stop?.kind, "lane");
  assert.equal(stop.stopAtRoute, w.route.length - 1);
  assert.ok(Math.abs(stop.stopDecel - 0.7 * lim) < 1e-9, `planned deceleration ${stop.stopDecel}`);
});

await test("regression: slower than the ice's speed as it comes into sight, the car speeds up only gently and never brakes on it", async () => {
  const patches = [{ edge: DECK, from: 128, to: 200, mu: 0.128 }];
  // (sensing: no faster than the ice's speed from now, and within its slowing window only a little faster
  // than now)
  for (const [s0, v0] of [
    [106, 4],
    [122, 4],
  ]) {
    const ctx = rig({ s: s0, v: v0, patches });
    const snap = buildSnapshot(ctx.world),
      a = snap.black_ice;
    assert.equal(!!a && !a.on_ice, true);
    assert.equal(a.slow.from <= snap.routeProj.s, true);
    assert.equal(a.slow.mps <= a.speed_mps + 1e-9, true);
    if (snap.routeProj.s >= a.s_from - COMPACT.wheelbase - 4)
      assert.equal(a.slow.mps <= v0 + ICE.EASE_MPS + 1e-9, true);
  }
  // (closed loop: crawling behind a slow car that turns off just as the ice comes into sight, as in the
  // soak on 4th Avenue North, it speeds up gently and does not brake on the ice)
  for (const brain of ["rules", "cautious"]) {
    const ctx = rig({ s: 60, v: 5.2, patches, brain });
    const slow = trafficCar(ctx, 75, 5.2, { id: "slow" });
    slow.v0 = 5.2;
    let removedAt = null;
    const r = await watch(ctx, 40, (w, out) => {
      const index = ctx.fleet.vehicles.indexOf(slow);
      if (index < 0 || !w.route) return;
      const s = w.route.project(w.ego.x, w.ego.y, w.route.hint).s;
      if (!w.ice.at(...w.route.pointAt(s + 17 + COMPACT.length - COMPACT.rearOverhang))) return;
      assert.equal(out.entry, null, "lead left before the first axle reached the patch");
      removedAt = deckStation(w.ego.front);
      ctx.fleet.vehicles.splice(index, 1);
      w.npcs = ctx.fleet.vehicles;
    });
    assert.ok(Math.abs(removedAt - 111) < 0.5, `${brain}: bumper at ${removedAt} m, 17 m short of the ice`);
    const station = axleStation(ctx.world.ego);
    assert.ok(station > 200, `${brain}: rear axle reached ${station} m, ice ends at 200 m`);
    assert.deepEqual(r.events, [], brain);
    assert.equal(r.hardest < ICE.HARD_SHARE * 0.128 * G, true, `${brain}: ${r.hardest}`);
    console.log(`  (${brain}: hardest input on the ice ${r.hardest.toFixed(2)} m/s²)`);
  }
});

// A right turn on Saskatoon's map, from one street of at least 60 m onto another of at least 40 m.
function rightTurn() {
  for (const a of SK.edges.values()) {
    if (a.length < 60 || a.lanes !== 1 || a.ring) continue;
    for (const id of SK.successors(a.id)) {
      const b = SK.edges.get(id);
      if (
        b.length >= 40 &&
        b.lanes === 1 &&
        !b.ring &&
        SK.classifyTurn(SK.turnAngle(a.id, id)) === "right" &&
        !a.control &&
        !b.control
      )
        return [a, b];
    }
  }
  return null;
}

await test("regression: a patch in a bend is crossed no faster than the ice's sideways grip allows, without a skid", async () => {
  const [a, b] = rightTurn();
  for (const brain of ["rules", "cautious"]) {
    const ctx = rig({
      lanes: [SK.lane(a.id, 0), SK.lane(b.id, 0)],
      s: a.length - 50,
      v: 6,
      goal: 35,
      patches: [
        { edge: b.id, from: 0, to: 30, mu: 0.11 },
        { edge: a.id, from: a.length - 12, to: a.length, mu: 0.11 },
      ],
      brain,
    });
    const r = await watch(ctx);
    assert.equal(r.patches.size, 2, `${brain} touched both sides of the icy bend`);
    assert.deepEqual(r.events, [], brain);
    assert.equal(r.slip <= ICE.SKID, true, `${brain}: ${r.slip}`);
    assert.equal(r.arrived, true);
    console.log(
      `  (${brain}, ${a.name || a.id} onto ${b.name || b.id}: onto the ice at ${(r.entry * 3.6).toFixed(1)} km/h, peak slip ${r.slip.toFixed(2)})`,
    );
  }
});

await test("regression: stopping on the ice for the destination, and for a car stopping ahead, is planned gently", async () => {
  for (const brain of ["rules", "cautious"]) {
    const ctx = rig({ lanes: [lane], s: 80, v: 7, goal: 175, patches: [{ edge: DECK, from: 140, to: 210 }], brain });
    const r = await watch(ctx);
    assert.deepEqual(r.events, [], `${brain}: ${r.events}`);
    assert.equal(r.arrived, true);
    assert.equal(ctx.world.ice.at(ctx.world.ego.x, ctx.world.ego.y)?.id, "r1", "stopped on the destination patch");
    assert.equal(r.hardest < ICE.HARD_SHARE * 0.12 * G, true, `${brain}: ${r.hardest}`);
  }
  // (a car ahead, on the ice, that stops: the car keeps back far enough to stop gently behind it)
  for (const brain of ["rules", "cautious"]) {
    const ctx = rig({ s: 95, v: 7, patches: [{ edge: DECK, from: 120, to: 224 }], brain });
    const lead = trafficCar(ctx, 125, 6, { id: "lead" });
    lead.v0 = 6;
    let held = 0,
      stoppedAt = null;
    const r = await watch(ctx, 41, ({ ego, ice }) => {
      if (stoppedAt !== null || lead.path.s <= 175) return;
      lead.v0 = 0;
      held = Math.abs(lead.v) < 0.05 ? held + 1 : 0;
      if (held < 6 * 60) return;
      const gap = -lead.toLocal(...ego.front).ahead - lead.spec.rearOverhang;
      assert.ok(gap >= 4 && gap < 4 + COMPACT.length, `${brain}: bumper gap ${gap} m`);
      assert.ok(Math.abs(ego.v) < 0.2, `${brain}: still moving at ${ego.v} m/s`);
      assert.equal(ice.at(ego.x, ego.y)?.id, "r1");
      assert.equal(ice.at(lead.x, lead.y)?.id, "r1");
      stoppedAt = axleStation(lead);
      lead.v0 = 6;
    });
    assert.notEqual(stoppedAt, null, `${brain}: lead held still for six seconds`);
    assert.ok(axleStation(lead) > stoppedAt, `${brain}: lead moved after release`);
    assert.ok(axleStation(ctx.world.ego) > stoppedAt, `${brain}: drove past the lead's stopping point`);
    assert.deepEqual(r.events, [], `${brain}: ${r.events}`);
    assert.equal(ctx.world.violations.collisions, 0, brain);
    assert.ok(r.hardest < ICE.HARD_SHARE * 0.12 * G, `${brain}: ${r.hardest}`);
    console.log(`  (${brain}, behind a car stopping on the ice: hardest input on it ${r.hardest.toFixed(2)} m/s²)`);
  }
});

await test("checkpoints: a restored drive replays exactly", async () => {
  const ctx = setupChallenge(SK, lesson, { brain: "rules" });
  await drive(ctx, 10);
  await assertCheckpointReplay(ctx, {
    run: () => drive(ctx, 10),
    signature: () => ({
      ego: [ctx.world.ego.x, ctx.world.ego.y, ctx.world.ego.v],
      t: ctx.world.t,
      n: ctx.fleet.vehicles.map((v) => [v.id, v.x, v.v]),
    }),
    checkRestored: () => assert.equal(ctx.world.ice.list.length, 1),
  });
});

await test("checkpoints: restoring a snowy moment after the weather turned dry puts its ice back at once, paused", () => {
  setWeather("snow");
  const world = new World(SK, { seed: 3, parked: 0, pedestrians: 0, weather: "snow", ice: true });
  world.ice.refresh(world);
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 5 }),
    autopilot = new Autopilot(world, {});
  const recorder = new DriveRecorder(),
    clock = {},
    ctx = { world, fleet, autopilot };
  const placed = world.ice.all.length;
  assert.equal(placed > 0 && world.ice.list.length === placed, true);
  recorder.record({ ...ctx, drive: null, clock }, true);
  world.weather = setWeather("dry").name;
  world.ice.refresh(world);
  assert.equal(world.ice.list.length, 0);
  recorder.restore(0, { ...ctx, clock, setDrive: () => {} });
  assert.equal(world.weather, "snow");
  assert.equal(world.ice.list.length, placed);
  setWeather("dry");
});

for (const brain of ["rules", "cautious"])
  await test(`"Bridges freeze first", ${brain}: eases off for the bridge and the ice, crosses it steadily, arrives cleanly`, async () => {
    const ctx = setupChallenge(SK, lesson, { brain }),
      w = ctx.world,
      p = w.ice.list[0];
    assert.equal(w.ice.enabled, true);
    assert.equal(w.ice.conditions?.kind, "frost");
    const { entry, hardest } = await watch(ctx, 70);
    assert.equal(entry <= ICE.safeSpeed(p) + 0.3, true, `onto it at ${entry}`);
    assert.equal(w.violations.ice_overspeed ?? 0, 0);
    const result = await evaluateChallenge(SK, lesson, { brain });
    assert.equal(result.pass, true, JSON.stringify(result.failures));
    assert.equal(result.ice_overspeed, 0);
    assert.equal(result.report.ice_overspeed, 0);
    console.log(
      `  (${brain}: onto the ice at ${(entry * 3.6).toFixed(1)} km/h, safe ${(ICE.safeSpeed(p) * 3.6).toFixed(1)}; hardest input on it ${hardest.toFixed(2)} m/s²)`,
    );
  });

function bridgeQueue() {
  const ctx = setupChallenge(SK, lesson),
    state = ctx.world.challenge.blackIce,
    lead = ctx.fleet.vehicles.find((v) => v.id === state.leadId),
    queue = ctx.fleet.vehicles.find((v) => v.id === state.queueId);
  return { ctx, state, lead, queue, braking: { ...ctx, input: { hardBrake: true } } };
}

await test('"Bridges freeze first": stopping on the approach or well back on the deck leaves the queue until 45 s', async () => {
  const { ctx, state, lead, queue, braking } = bridgeQueue(),
    { world, autopilot } = ctx;
  autopilot.setEnabled(false);
  await advance(braking, 5 * 60);
  assert.equal(world.ego.v, 0);
  assert.equal(world.iceSeen, false);
  assert.equal(world.challenge.triggered, false);
  assert.equal(state.stoppedAt, null);
  assert.ok(queue.frozen > 0);

  // Even once the local driver joins the queue, a stop back at the ice doesn't count.
  autopilot.setEnabled(true);
  assert.ok(await drive(ctx, 25, undefined, () => world.iceSeen));
  autopilot.setEnabled(false);
  assert.ok(runUntil(braking, () => state.released, 30));
  assert.ok(world.t >= 45 && world.t < 45.05, `queue released at ${world.t} s`);
  assert.equal(world._road.lane.edge, DECK);
  assert.equal(world.ego.v, 0);
  assert.ok(Math.abs(lead.v) < 0.1 && Math.hypot(lead.x - world.ego.x, lead.y - world.ego.y) > 100);
  assert.equal(state.stoppedAt, null);
  assert.equal(queue.frozen, 0);
});

await test('"Bridges freeze first": the queue moves after two continuous seconds stopped behind the local driver', async () => {
  const { ctx, state, lead, queue, braking } = bridgeQueue(),
    { world, autopilot } = ctx,
    [x, y] = world.route.endPoint(),
    toGoal = () => Math.hypot(world.ego.x - x, world.ego.y - y),
    stopped = () => Math.abs(world.ego.v) < 0.1;
  // Take over on dry pavement and reach 3rd Avenue while the local driver is still rolling.
  assert.ok(await drive(ctx, 42, undefined, () => toGoal() < 22));
  autopilot.setEnabled(false);
  assert.ok(runUntil({ ...ctx, input: { throttle: 0.3 } }, () => toGoal() < 12, 5));
  assert.ok(runUntil(braking, stopped, 2));
  assert.equal(world._road.lane.edge, NEXT);
  assert.ok(lead.v > 0.1);
  assert.ok(runUntil(braking, () => Math.abs(lead.v) < 0.1, 1));
  assert.equal(state.stoppedAt, null, "the wait cannot start before the local driver stops");

  // Creep forward a second into the wait. The next stop must last the full two seconds.
  await advance(braking, 60);
  assert.notEqual(state.stoppedAt, null);
  assert.ok(queue.frozen > 0);
  await advance({ ...ctx, input: { throttle: true } }, 30);
  assert.ok(world.ego.v > 0.1);
  assert.equal(state.stoppedAt, null);

  assert.ok(runUntil(braking, stopped, 1));
  const stoppedAgain = world.t;
  assert.ok(runUntil(braking, () => state.released, 3));
  const waited = world.t - stoppedAgain;
  assert.ok(waited >= 2 && waited < 2.05 && world.t < 45, `waited ${waited} s, released at ${world.t} s`);
  assert.equal(queue.frozen, 0);
  assert.ok(runUntil(braking, () => queue.v > 0.1, 2));
  assert.equal(world.violations.collisions, 0);
});

await test(`"Bridges freeze first": a driver who keeps to the limit goes onto the ice too fast, and fails`, () => {
  const { world: w, summary } = driveIgnoringHazard(SK, lesson, { seconds: 20, vTarget: 13.9 });
  assert.equal(w.violations.ice_overspeed >= 1, true, JSON.stringify(w.violations));
  assert.equal(failures(summary).includes("crossed black ice too fast, or braked or steered hard on it"), true);
});

process.exit(0);
