// node --experimental-default-type=module scripts/test_geese.mjs [--write-snapshot]
import assert, { assertFields } from "./safe_assert.mjs";
import { fixtureMap } from "./drive_lab_maps.mjs";
import { testAsync as test } from "./named_checks.mjs";
import { pointAt, headingAt } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { Vehicle, CAR, BIKE } from "../static/js/sim/vehicle.js";
import { StopMemory } from "../static/js/sim/signals.js";
import { step, runUntil } from "./drive_steps.mjs";
import { setWeather } from "../static/js/sim/weather.js";
import { applyLaw } from "../static/js/sim/controller.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import { ParkedCars } from "../static/js/sim/parking.js";
import { Crowd } from "../static/js/sim/pedestrians.js";
import * as G from "../static/js/sim/geese.js";
import { DriveMetrics, failures } from "../static/js/bench/metrics.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { sampleCandidates, simulateAll } from "../static/js/brain/candidates.js";
import { toJevState, situationClauses, buildQuestions } from "../static/js/brain/state.js";
import { SYSTEM_PROMPT } from "../static/js/brain/llm-prompt.js";
import { CHALLENGES, challengeScenario } from "../static/js/lab/challenges.js";
import { setupChallenge } from "../static/js/lab/evaluation.js";
import {
  assertCheckpointReplay,
  assertChallengeRoster,
  assertNoDriveMetric,
  recordChallenge,
} from "./challenge_drives.mjs";
import { keyMoment, momentScene } from "../static/js/lab/key-moment.js";
import { momentPicture } from "../static/js/ui/moment-picture.js";
import { Route } from "../static/js/map/route.js";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { DriveScore } from "../static/js/sim/drive-score.js";

const OTT = fixtureMap("d25b07def0d2");
const idle = { enabled: false, step() {} };
const lesson = CHALLENGES.find((c) => c.id === "goose-crossing");
const scenario = challengeScenario(OTT, lesson);
const SITE = scenario.geese; // { edge, s, sigma }
const FRONT = CAR.length - CAR.rearOverhang;

function world({ geese = true, seed = 3, traffic = 0, parked = 0, pedestrians = 0, weather = "dry" } = {}) {
  const w = new World(OTT, { seed, parked, pedestrians, geese, weather });
  const fleet = new NpcFleet(w, { count: traffic, bikes: 0, seed: 5 });
  w.parked.nextDoor = 1e9;
  fleet.nextPark = 1e9;
  fleet.nextPull = 1e9;
  if (geese) w.geese.target = 0;
  return { world: w, fleet, autopilot: idle };
}
// The driven car in the lane of the challenge's street, `back` metres short of the crossing, with a route
// along it (from the edge before) past it.
function egoAt(ctx, back, v = 0) {
  const e = OTT.edges.get(SITE.edge),
    lane = OTT.lane(e.id, 0),
    k = lane.length / e.length;
  const before = OTT.edges.get(scenario.start.edge),
    laneB = OTT.lane(before.id, 0),
    kB = laneB.length / before.length;
  const w = ctx.world;
  let route;
  if (back <= SITE.s - 1) {
    const s = (SITE.s - back) * k - FRONT;
    w.placeOnLane(lane, s);
    route = routeFromLanes(OTT, [lane], s, (SITE.s + 30) * k);
  } else {
    const s = (before.length - (back - SITE.s)) * kB - FRONT;
    w.placeOnLane(laneB, s);
    route = routeFromLanes(OTT, [laneB, lane], s, (SITE.s + 30) * k);
  }
  w.ego.v = v;
  w.route = new Route(route, OTT, w.ego.spec);
  return lane;
}
// A gaggle of `n` adults walking at `pace`, on the challenge's site, from its side, at once (no trigger).
const file = (n, pace = 0.6, extra = {}) =>
  Array.from({ length: n }, (_, i) => ({ gosling: false, pace, spacing: i ? 1.2 : 0, ...(extra[i] || {}) }));
// (the file moved up so that the lead stands a step short of the kerb, as in the challenge)
function atKerb(w, g) {
  const shift = g.geo.uIn - 1.2 - g.geese[0].u;
  for (const o of g.geese) {
    o.u += shift;
    w.geese.pose(g, o);
  }
  return g;
}

await test("Ottawa's park spans reference real streets and place Clemow Avenue between two parks", () => {
  assert.equal(OTT.parks.length > 10, true);
  assert.equal(OTT.parkSpans.length > 50, true);
  const areas = new Set(OTT.parks.map((a) => a.id));
  const spans = OTT.servedPack.parks.spans;
  for (const sp of spans) {
    assert.equal(OTT.edges.has(sp.edge), true, sp.edge);
    assert.equal(!!(sp.left || sp.right), true);
    for (const side of [sp.left, sp.right]) if (side) assert.equal(areas.has(side), true, side);
  }
  assert.equal(OTT.parkSpans.length, spans.length);
  // (the challenge's street, Clemow Avenue, between Central Park and Patterson's Creek Park)
  const e = OTT.edges.get(SITE.edge);
  assert.equal(e.name, "Clemow Avenue");
  const sp = OTT.parkSpans.find((x) => x.edge === e.id && x.from <= SITE.s && x.to >= SITE.s);
  const names = [sp.left, sp.right].map((id) => OTT.parks.find((a) => a.id === id).name).sort();
  assert.deepEqual(names, ["Central Park", "Patterson's Creek Park"]);
});

await test("where they cross: from the grass beyond the sidewalk, kerb to kerb, across both directions' lanes", () => {
  const geo = G.crossingGeometry(OTT, SITE.edge, SITE.s, SITE.sigma, 0),
    e = geo.e;
  // (the kerb faces: the roadway's width apart, the start on the grass beyond the sidewalk)
  const road = e.asphalt[1] - e.asphalt[0] + 0.6;
  assert.equal(Math.abs(geo.uOut - geo.uIn - road) < 1e-6, true);
  assert.equal(geo.uIn > 3, true);
  assert.equal(geo.uEnd > geo.uOut + geo.uIn, true);
  // (it runs straight across: perpendicular to the street)
  assert.equal(Math.abs(Math.cos(geo.heading - geo.h)) < 1e-6, true);
  // (the corridor crosses this lane and the oncoming one)
  const twin = [...OTT.edges.values()].find((o) => o.from === e.to && o.to === e.from);
  const g = { geo, phase: "crossing" };
  for (const lane of [OTT.lane(e.id, 0), OTT.lane(twin.id, 0)]) {
    const c = G.geeseConflict(g, lane, { front: 0, look: 200 });
    assert.equal(c.kind, "crossing");
  }
  // (a street it does not cross is not in its way)
  const other = OTT.lane(scenario.start.edge, 0);
  assert.equal(G.geeseConflict(g, { pts: other.pts.slice(0, 5), cum: other.cum.slice(0, 5) }, { front: 0 }), null);
});

await test("free drives: a gaggle now and then beside a park or water on the route, by day, not in snow, from its own stream", () => {
  const ctx = world({ seed: 4 }),
    w = ctx.world;
  w.geese.target = 1;
  assert.equal(typeof w.geese.random, "function");
  egoAt(ctx, 150);
  w.setClock({ hour: 14, sun_deg: 40 });
  const g = w.geese.spawn();
  assert.equal(!!g, true);
  assert.equal(g.phase, "waiting");
  // (on a span of the parks layer, with a park or water on the side it comes from)
  const sp = OTT.parkSpans.find((x) => x.edge === g.geo.edge && x.from - 0.01 <= g.geo.s && x.to + 0.01 >= g.geo.s);
  assert.equal(!!sp, true);
  assert.equal(!!(g.geo.sigma > 0 ? sp.right : sp.left), true);
  assert.equal(g.geese.length >= G.GAGGLE[0] && g.geese.length <= G.GAGGLE[1], true);
  for (const o of g.geese) assert.equal(o.pace >= 0.4 && o.pace <= 0.8, true, `pace ${o.pace}`);
  w.geese.retire(g);
  // (many draws: every one beside a park or water, goslings now and then with adults)
  let young = 0,
    stoppers = 0;
  for (let k = 0; k < 40; k++) {
    const x = w.geese.spawn();
    if (!x) continue;
    assert.equal(
      OTT.parkSpans.some((sp2) => sp2.edge === x.geo.edge && sp2.from - 0.01 <= x.geo.s && sp2.to + 0.01 >= x.geo.s),
      true,
    );
    if (x.geese.some((o) => o.gosling)) {
      young++;
      assert.equal(x.geese[0].gosling, false);
      assert.equal(x.geese.at(-1).gosling, false);
    }
    if (x.geese.some((o) => o.stopAt !== null)) stoppers++;
    w.geese.retire(x);
  }
  assert.equal(young > 3 && young < 37, true, `young ${young}`);
  assert.equal(stoppers > 3 && stoppers < 37, true, `stoppers ${stoppers}`);
  // (not at night, nor in snow)
  w.setClock({ hour: 23, sun_deg: -30 });
  assert.equal(w.geese.spawn(), null);
  const snowy = world({ seed: 4, weather: "snow" });
  egoAt(snowy, 150);
  snowy.world.setClock({ hour: 14, sun_deg: 40 });
  assert.equal(snowy.world.geese.spawn(), null);
  setWeather("dry");
  // (and none on a street with no park or water beside it)
  const bare = [...OTT.edges.values()].find(
    (e) => !e.ring && e.length > 150 && !OTT.parkSpans.some((sp2) => sp2.edge === e.id),
  );
  const lane = OTT.lane(bare.id, 0);
  w.placeOnLane(lane, 2);
  w.setClock({ hour: 14, sun_deg: 40 });
  w.route = new Route(routeFromLanes(OTT, [lane], 2, lane.length - 2), OTT, w.ego.spec);
  assert.equal(w.geese.spawn(), null);
});

await test("the file: the lead looks at the kerb, they keep their spacing, pause, and one stops in the road; then across onto the grass", () => {
  const ctx = world();
  egoAt(ctx, 95); // (the car well away: nothing for the lead to wait for)
  const w = ctx.world;
  const geo = G.crossingGeometry(OTT, SITE.edge, SITE.s, SITE.sigma, 0);
  const stopAt = (geo.uIn + geo.uOut) / 2;
  const g = w.geese.place(SITE, file(6, 0.6, { 3: { stopFor: 6, stopAt } }));
  assert.equal(g.phase, "coming");
  const seen = new Set();
  const previous = g.geese.map((o) => o.u);
  const peak = g.geese.map(() => 0);
  const atPace = g.geese.map(() => 0);
  let minSpacing = Infinity,
    looked = false,
    stoodStill = 0;
  runUntil(
    ctx,
    () => {
      seen.add(g.phase);
      for (const [i, o] of g.geese.entries()) {
        if (G.onRoadway(g, o)) {
          const speed = (o.u - previous[i]) * 60;
          peak[i] = Math.max(peak[i], speed);
          if (Math.abs(speed - 0.6) < 0.01) atPace[i]++;
        }
        previous[i] = o.u;
      }
      if (g.phase === "look") looked = g.geese[0].u <= geo.uIn;
      for (let i = 1; i < g.geese.length; i++) minSpacing = Math.min(minSpacing, g.geese[i - 1].u - g.geese[i].u);
      const st = g.geese[3];
      if (G.onRoadway(g, st) && st.v === 0 && g.phase === "crossing") stoodStill++;
      return g.phase === "across";
    },
    120,
  );
  assert.deepEqual([...seen], ["coming", "look", "crossing", "across"]);
  assert.equal(looked, true);
  assert.equal(minSpacing > 1.0, true, `spacing ${minSpacing}`);
  assert.equal(stoodStill / 60 > 5.5, true, `stood ${stoodStill / 60} s`);
  // (all off the roadway, on the far side)
  assert.equal(
    g.geese.every((o) => o.u > geo.uOut + G.OFF_M),
    true,
  );
  runUntil(ctx, () => false, 20);
  assert.equal(
    g.geese.every((o) => o.v < 0.05 && o.u <= geo.uEnd + 0.05),
    true,
    JSON.stringify(g.geese.map((o) => [o.u, o.v])),
  );
  for (const [i, speed] of peak.entries()) {
    assert.ok(speed < 0.61, `walked at ${speed} m/s`);
    assert.ok(atPace[i] >= 60, `goose ${i} walked at 0.6 m/s for ${atPace[i]} ticks`);
  }
});

await test("a long file: the lead walks on far enough past the far kerb for the last goose to get off the road", () => {
  const ctx = world();
  egoAt(ctx, 95);
  const w = ctx.world,
    geo = G.crossingGeometry(OTT, SITE.edge, SITE.s, SITE.sigma, 0);
  const g = w.geese.place(
    SITE,
    Array.from({ length: 9 }, (_, i) => ({ gosling: false, pace: 0.6, spacing: i ? 1.4 : 0 })),
  );
  assert.equal(geo.uEnd - geo.uOut - G.OFF_M < 8 * 1.4, true, "the site leaves room for the whole file anyway");
  assert.equal(
    runUntil(ctx, () => g.phase === "across", 300),
    true,
    JSON.stringify(g.geese.map((o) => Math.round(o.u * 10) / 10)),
  );
  assert.equal(
    g.geese.every((o) => o.u > geo.uOut + G.OFF_M),
    true,
  );
});

await test("the lead waits for a car too close to stop, and steps off ahead of one that can", () => {
  const ctx = world(),
    w = ctx.world;
  egoAt(ctx, 18, 11);
  const g = w.geese.place(SITE, file(4));
  g.phase = "look";
  g.waited = 5;
  assert.equal(w.geese.roadClear(g), false);
  egoAt(ctx, 70, 11);
  assert.equal(w.geese.roadClear(g), true);
  egoAt(ctx, 9, 0);
  assert.equal(w.geese.roadClear(g), true);
});

await test("the conflict test: slow while they come up to the kerb, stop until the last is off the road", () => {
  const ctx = world(),
    w = ctx.world;
  egoAt(ctx, 60);
  const g = w.geese.place(SITE, file(5));
  const route = w.route,
    front = route.project(w.ego.x, w.ego.y).s + FRONT;
  const coming = G.geeseConflict(g, route, { front });
  assert.equal(coming.kind, "coming");
  assert.equal(coming.gap_m > 50 && coming.gap_m < 60, true, `gap ${coming.gap_m}`);
  g.phase = "crossing";
  const crossing = G.geeseConflict(g, route, { front });
  assert.equal(crossing.kind, "crossing");
  const ahead = G.geeseAhead(w, route, { front, spec: CAR, x: w.ego.x, y: w.ego.y });
  assert.equal(Math.abs(ahead.hold - (crossing.at - G.STOP_BACK_M)) < 1e-9, true);
  g.phase = "across";
  assert.equal(G.geeseConflict(g, route, { front }), null);
  g.phase = "waiting";
  assert.equal(G.geeseConflict(g, route, { front }), null);
  // (the caution speed: CAUTION_MPS by CAUTION_AT_M short of them, more further off)
  assert.equal(Math.abs(G.cautionSpeed(G.CAUTION_AT_M) - G.CAUTION_MPS) < 1e-9, true);
  assert.equal(G.cautionSpeed(40) > G.cautionSpeed(20), true);
});

await test("the driven car's sensing, candidates, rejection and what models are told", () => {
  const ctx = world(),
    w = ctx.world;
  egoAt(ctx, 45, 8);
  const g = w.geese.place(SITE, file(5));
  let snap = buildSnapshot(w);
  assertFields(snap.geese_crossing, { wait: false, phase: "about_to_cross" });
  assert.equal(snap.limit <= snap.geese_crossing.limit_mps + 1e-9, true);
  g.phase = "crossing";
  egoAt(ctx, 32, 8);
  snap = buildSnapshot(w);
  const gc = snap.geese_crossing;
  assertFields(gc, { wait: true, geese: 5, from: "left" });
  assert.equal(gc.bumper_to_stop_m > 20 && gc.bumper_to_stop_m < 30, true, `stop in ${gc.bumper_to_stop_m}`);
  const cands = sampleCandidates(snap, w);
  const { eligible } = simulateAll(cands, snap, w);
  const wait = cands.find((c) => c.id === "wait_for_geese");
  assert.equal(!!wait && wait.eligible, true);
  assert.equal(Math.abs(wait.law.stopAtRoute - (gc.stop_s_route - FRONT - 0.5)) < 1e-6, true);
  // (driving on takes the car into their way)
  egoAt(ctx, 22, 8);
  const near = buildSnapshot(w),
    on = {
      id: "keep_on",
      law: { ...sampleCandidates(near, w).find((c) => c.id === "wait_for_geese").law, vTarget: 9 },
    };
  delete on.law.stopAtRoute;
  simulateAll([on], near, w);
  assert.equal(on.reject, "drives_into_geese");
  egoAt(ctx, 32, 8);
  // (geese are waited for as a gaggle, never followed or passed as traffic)
  assert.equal(snap.following?.vehicle?.goose ?? false, false);
  const state = toJevState(snap, eligible, {});
  assertFields(state.geese_crossing, { wait: true, geese: 5 });
  const crossing = { ...snap, geese_crossing: { ...gc, gap_m: 12, bumper_to_stop_m: 10 } };
  const predicted = { ...wait, sim: { ...wait.sim, progress_m: 9 } };
  assert.match(toJevState(crossing, [predicted], {}).candidates[0].outcome, /ends 3 m short of the geese's way across/);
  assert.equal(
    situationClauses(snap).some((c) => c.includes("`wait_for_geese`") && c.includes("last goose")),
    true,
  );
  const q = buildQuestions(snap, eligible).questions;
  assert.equal(!!q.motion, true);
  assert.equal(q.motion.criteria.stop.includes("geese_crossing.wait_in_m"), true);
  assert.equal(SYSTEM_PROMPT.includes("`wait_for_geese`"), true);
  // (it cannot see them, it does not know)
  w.sees = () => false;
  assert.equal(buildSnapshot(w).geese_crossing, null);
});

await test("a late stop short of the corridor still holds the car until the trailing goose clears", () => {
  const ctx = world();
  const w = ctx.world;
  const lane = egoAt(ctx, 2.5);
  w.route = new Route(routeFromLanes(OTT, [lane]), OTT, CAR);
  const g = w.geese.place(SITE, file(2));
  g.phase = "crossing";
  g.geese[0].u = g.geo.uOut + 1;
  g.geese[1].u = g.geo.uIn + 0.5;
  for (const bird of g.geese) w.geese.pose(g, bird);
  const snap = buildSnapshot(w);
  const gc = snap.geese_crossing;
  assert.equal(gc.on_road, 1);
  assert.ok(Math.abs(gc.gap_m - 0.5) < 1e-6, `gap ${gc.gap_m}`);
  assert.ok(gc.wait);
  assert.equal(gc.bumper_to_stop_m, 0);
  assert.equal(snap.target.v, 0);
  const wait = sampleCandidates(snap, w).find((c) => c.id === "wait_for_geese");
  const creep = { id: "creep", law: { kind: "lane", offset: 0, vTarget: 0.2 } };
  simulateAll([wait, creep], snap, w);
  assert.equal(wait.law.stopAtRoute, snap.routeProj.s);
  assert.ok(wait.eligible && wait.sim.end_speed === 0 && Math.abs(wait.sim.progress_m) < 1e-6);
  assert.ok(creep.sim.progress_m > 0 && creep.sim.progress_m < 1);
  assert.equal(creep.reject, "drives_into_geese");
  g.phase = "across";
  assert.equal(buildSnapshot(w).geese_crossing, null);
  g.phase = "crossing";
  egoAt(ctx, -10);
  assert.equal(buildSnapshot(w).geese_crossing, null);
});

await test("traffic and cyclists stop for them and wait for the last goose, then go on", () => {
  for (const kind of ["car", "bike"]) {
    const ctx = world(),
      w = ctx.world;
    egoAt(ctx, 95);
    const e = OTT.edges.get(SITE.edge),
      twin = [...OTT.edges.values()].find((o) => o.from === e.to && o.to === e.from);
    // (coming the other way, in the lane the geese reach first: from the far end of its block)
    const lane = OTT.lane(twin.id, 0),
      k = lane.length / twin.length,
      sTwin = twin.length - SITE.s;
    const s0 = Math.max(1, (sTwin - 45) * k),
      p = pointAt(lane.pts, lane.cum, s0);
    const spec = kind === "bike" ? BIKE : CAR;
    const n = new Vehicle(p[0], p[1], headingAt(lane.pts, lane.cum, s0), 4, spec);
    Object.assign(n, {
      id: `through_${kind}`,
      kind: kind === "bike" ? "bike" : n.kind,
      color: 0,
      v0: kind === "bike" ? 4.5 : 8,
      driver: { aMax: 1.3, b: 2, s0: 2, T: 1.4, react: 0.5, lcRate: 0 },
      stopMem: new StopMemory(),
      path: new NpcPath(OTT, ctx.fleet.random, { bike: kind === "bike" }),
      frozen: 0,
      waiting: 0,
    });
    n.path.start(twin.id, 0, s0);
    ctx.fleet.vehicles.push(n);
    const g = atKerb(
      w,
      w.geese.place(
        SITE,
        file(6, 0.6, { 2: { stopFor: 5, stopAt: G.crossingGeometry(OTT, SITE.edge, SITE.s, SITE.sigma).uIn + 2 } }),
      ),
    );
    // (stepping off as it comes up the block)
    g.phase = "crossing";
    let stopped = false,
      movedEarly = false,
      minGap = Infinity;
    runUntil(
      ctx,
      () => {
        const onRoad = g.geese.some((o) => G.onRoadway(g, o));
        if (g.phase === "crossing" && n.v < 0.05) stopped = true;
        if (stopped && onRoad && n.v > 0.3) movedEarly = true;
        for (const o of g.geese) if (G.onRoadway(g, o)) minGap = Math.min(minGap, Math.hypot(o.x - n.x, o.y - n.y));
        return g.phase === "across";
      },
      120,
    );
    assert.equal(g.phase, "across", kind);
    assert.equal(stopped, true, kind);
    assert.equal(movedEarly, false, kind);
    assert.equal(minGap > 2.5, true, `${kind} came within ${minGap}`);
    runUntil(ctx, () => false, 8);
    assert.equal(n.v > 1.5, true, `${kind} went on: ${n.v}`);
    assert.equal(w.violations.collisions, 0);
  }
});

await test("geese are small obstacles: in world.obstaclesNear, and hitting one is a collision and a wildlife conflict", () => {
  for (const speed of [4, 0]) {
    const drive = world();
    const { world: scene } = drive;
    egoAt(drive, 40);
    const gaggle = scene.geese.place(SITE, file(1));
    const goose = gaggle.geese[0];
    assert.ok(scene.obstaclesNear(goose.x, goose.y, 2).includes(goose));
    assert.equal(scene.npcs.includes(goose), false);
    assert.equal(goose.obb().halfLength * 2, G.GOOSE.length);
    gaggle.phase = "crossing";
    goose.u = gaggle.geo.uIn + 6.5;
    scene.geese.walk(gaggle, 1 / 60);
    const ego = scene.ego;
    ego.psi = goose.psi + Math.PI / 2;
    ego.v = speed;
    ego.x = goose.x - Math.cos(ego.psi) * (FRONT - 0.2);
    ego.y = goose.y - Math.sin(ego.psi) * (FRONT - 0.2);
    assert.ok(obbOverlap(ego.obb(), goose.obb()));
    const road = scene.roadInfo();
    scene.audit(1 / 60, road);
    const collision = scene.events.find((e) => e.type === "collision" && e.kind === "goose" && e.with === goose.id);
    const hit = scene.events.find((e) => e.type === "wildlife_conflict" && e.reason === "hit" && e.with === goose.id);
    assert.equal(collision?.ego_v, speed);
    assert.equal(hit?.speed_mps, collision.ego_v);
    assert.equal(ego.v, 0);
    scene.audit(1 / 60, road);
    assert.equal(scene.violations.collisions, 1);
    assert.equal(scene.violations.collisions_at_fault, speed ? 1 : 0);
    assert.equal(scene.violations.wildlife_conflicts, 1);
  }
});

await test("the audit: moving above a crawl near a goose on the road counts; standing back, or crawling, does not", () => {
  const ctx = world(),
    w = ctx.world;
  egoAt(ctx, 95);
  const g = w.geese.place(SITE, file(3));
  const o = g.geese[0];
  // (on the roadway, in the car's lane)
  const geo = g.geo;
  o.u = geo.uIn + 6.5;
  w.geese.pose(g, o);
  const placeEgo = (gap, v) => {
    const e = OTT.edges.get(SITE.edge),
      lane = OTT.lane(e.id, 0),
      k = lane.length / e.length;
    // (the car's front `gap` m short of the goose, along the lane)
    const sG = SITE.s * k,
      s = sG - gap - FRONT - G.GOOSE.length / 2;
    w.placeOnLane(lane, s);
    w.ego.v = v;
  };
  placeEgo(1.2, 0.5);
  w.audit(1 / 60, w.roadInfo());
  assert.equal(w.violations.wildlife_conflicts || 0, 0);
  placeEgo(5, 6);
  w.audit(1 / 60, w.roadInfo());
  assert.equal(w.violations.wildlife_conflicts || 0, 0);
  placeEgo(1.2, 2.5);
  w.audit(1 / 60, w.roadInfo());
  assert.equal(w.violations.wildlife_conflicts, 1);
  assert.equal(w.events[0].reason, "too_close");
  // (once per gaggle)
  w.audit(1 / 60, w.roadInfo());
  assert.equal(w.violations.wildlife_conflicts, 1);
});

for (const brain of ["rules", "cautious"])
  await test(`"Goose crossing", ${brain}: stops short, waits for the last goose, and arrives cleanly`, async () => {
    const ctx = setupChallenge(OTT, lesson, { brain }),
      { world: w, autopilot } = ctx;
    assert.equal(w.geese.enabled, true);
    let stopped = false,
      movedEarly = false,
      minGap = Infinity,
      lastAdult = false,
      stopperStood = false;
    for (let k = 0; k < 120 * 60 && autopilot.enabled; k++) {
      step(ctx);
      if (autopilot.firing) await autopilot.firing;
      const g = w.geese.gaggles.find((x) => x.id === "challenge_gaggle");
      if (!g) continue;
      const onRoad = g.geese.some((o) => G.onRoadway(g, o));
      if (g.phase === "crossing" && w.ego.v < 0.05) stopped = true;
      if (stopped && g.phase === "crossing" && w.ego.v > G.CRAWL_MPS) movedEarly = true;
      if (onRoad)
        for (const o of g.geese)
          if (G.onRoadway(g, o)) minGap = Math.min(minGap, Math.hypot(o.x - w.ego.x, o.y - w.ego.y) - FRONT);
      const st = g.geese[4];
      if (G.onRoadway(g, st) && st.v === 0 && g.geese[0].u > g.geo.uOut) stopperStood = true;
      if (!lastAdult && g.geese[6].u > g.geo.uOut + G.OFF_M && G.onRoadway(g, g.geese[7])) {
        assert.ok(g.geese[6].gosling && !g.geese[7].gosling);
        assert.match(lesson.description, /goslings walk between the adults/i);
        assert.match(lesson.lesson, /wait for the last goose to leave the road/i);
        const snap = buildSnapshot(w);
        assert.equal(snap.geese_crossing.on_road, 1);
        const notice = G.geeseNotice(snap);
        assert.ok(notice?.wait);
        assert.equal(notice.text, "GEESE CROSSING · WAIT FOR THE LAST ONE");
        assert.ok(Math.abs(w.ego.v) < 0.05);
        lastAdult = true;
      }
    }
    assert.equal(stopped, true);
    assert.equal(movedEarly, false);
    assert.equal(stopperStood, true);
    assert.ok(lastAdult, "waited after the last gosling left the road");
    assert.equal(minGap > G.NEAR_M, true, `gap ${minGap}`);
    const { result, report, recorder } = await recordChallenge(OTT, lesson, brain);
    assert.equal(result.pass, true, JSON.stringify(result.failures));
    assertFields(result, { wildlife_conflicts: 0, collisions: 0 });
    assert.equal(result.report.wildlife_conflicts, 0);
    const scene = momentScene(recorder, report, keyMoment(lesson, report));
    assert.equal(scene.others.filter((o) => o.kind === "goose").length, 8);
    assert.ok(scene.others.some((o) => o.about && o.kind === "goose" && o.gap < 10));
    assert.ok(scene.trail.length > 1);
    // Drawing a small bird as a car gives the windows a negative height.
    assert.doesNotMatch(momentPicture(OTT, scene), /(?:width|height)="-|NaN|Infinity/);
    console.log(`  (${brain}: arrived in ${Math.round(result.time_s ?? result.duration_s ?? 0)} s)`);
  });

await test(`"Goose crossing": a driver who goes once the first geese have crossed its lane fails, with wildlife_conflicts`, () => {
  const ctx = setupChallenge(OTT, lesson, { brain: "rules" }),
    w = ctx.world;
  ctx.autopilot.setEnabled(false);
  const blind = { ...ctx, autopilot: idle };
  const metrics = new DriveMetrics(w.route.length);
  const score = new DriveScore(w, {});
  const conflicts = [];
  assert.equal("wildlife_conflicts" in score.snapshot(), false);
  const g = w.geese.gaggles[0],
    geo = g.geo,
    e = geo.e;
  // (where the car's lane ends on the side they head for: past it, a goose is across the car's lane)
  const laneFar = geo.uIn + (-e.asphalt[0] + 0.3) + e.lane_offsets[0] + e.lane_width / 2;
  let went = false;
  for (let k = 0; k < 60 * 60; k++) {
    const p = w.route.project(w.ego.x, w.ego.y);
    const sensed = G.geeseAhead(w, w.route, { front: p.s + FRONT, spec: CAR, x: w.ego.x, y: w.ego.y });
    // (it slows and stops for them, and goes as soon as the lead is across its lane)
    if (!went && g.geese[0].u > laneFar + 0.5) went = true;
    const stopAt = !went && sensed?.hold != null ? sensed.hold - FRONT - p.s : undefined;
    const vTarget = went ? 8 : Math.min(8, sensed?.limit ?? 8);
    applyLaw(w.ego, { kind: "lane", offset: 0, vTarget, s0: p.s, stopAt }, w.route, p.s, 1 / 60, w);
    if (went && p.s > w.route.length - 8) break;
    const road = step(blind);
    metrics.record(w, null, road, 1 / 60);
    score.record(w, road, 1 / 60);
    conflicts.push(...w.events.filter((e) => e.type === "wildlife_conflict"));
  }
  assert.equal(went, true);
  assert.equal(w.geeseSeen, true);
  assert.deepEqual(
    conflicts.map((e) => e.reason),
    ["too_close", "hit"],
    "each reason once per gaggle",
  );
  assert.equal(w.violations.wildlife_conflicts, conflicts.length);
  const report = score.finish();
  assert.equal(report.wildlife_conflicts, conflicts.length);
  assert.deepEqual(
    report.incidents.filter((i) => i.type === "wildlife_conflict").map((i) => [i.gaggle, i.goose, i.message]),
    [
      [g.id, conflicts[0].with, "Drove on too close to geese crossing the road"],
      [g.id, conflicts[1].with, "Hit a goose crossing the road"],
    ],
  );
  const summary = metrics.summary(w, ctx.autopilot, true);
  assert.equal(summary.wildlife_conflicts, conflicts.length);
  assert.equal(failures(summary).includes("drove into or too close to geese crossing the road"), true);
  console.log(
    `  (the driver who went early: ${JSON.stringify({ wildlife_conflicts: w.violations.wildlife_conflicts, collisions: w.violations.collisions })})`,
  );
});

await test("the challenge's geese wait on the grass however long the driver takes to come along", () => {
  const ctx = { ...setupChallenge(OTT, lesson, { brain: "rules" }), autopilot: idle };
  for (let k = 0; k < 125 * 60; k++) step(ctx);
  const g = ctx.world.geese.gaggles.find((x) => x.id === "challenge_gaggle");
  assert.equal(!!g, true);
  assert.equal(g.phase, "waiting");
});

await test("checkpoints: a restored drive replays the geese exactly", async () => {
  const ctx = setupChallenge(OTT, lesson, { brain: "rules" });
  for (let k = 0; k < 12 * 60; k++) step(ctx);
  await assertCheckpointReplay(ctx, {
    run() {
      for (let k = 0; k < 900; k++) step(ctx);
    },
    signature: () => ({
      ego: [ctx.world.ego.x, ctx.world.ego.y, ctx.world.ego.v],
      geese: ctx.world.geese.list.map((o) => [o.id, o.u, o.v, o.pause]),
      phase: ctx.world.geese.gaggles.map((g) => g.phase),
      t: ctx.world.t,
    }),
  });
});

await test("with the option off nothing is built, drawn or reported", () => {
  const ctx = world({ geese: false, traffic: 10 }),
    w = ctx.world;
  assertFields(w.geese, { enabled: false, random: null, next: Infinity });
  egoAt(ctx, 60, 8);
  for (let k = 0; k < 300; k++) step(ctx);
  assert.equal(w.geese.gaggles.length, 0);
  assert.equal(w.geeseSeen, false);
  assert.equal("wildlife_conflicts" in w.violations, false);
  const snap = buildSnapshot(w);
  assert.equal("geese_crossing" in snap, false);
  assertNoDriveMetric(w, snap, "wildlife_conflicts");
  assertChallengeRoster("geese", ["goose-crossing"]);
  // Compare with streams constructed independently, before any goose could draw from them.
  const options = { geese: false, traffic: 10, seed: 9 };
  const baseline = world(options);
  baseline.world.geese = { enabled: false, gaggles: [] };
  const off = world(options);
  const on = world({ ...options, geese: true });
  const streams = ({ world: { crowd, parked }, fleet }) =>
    [
      parked.random,
      crowd.random,
      crowd.habits,
      crowd.marking,
      fleet.random,
      fleet.drivers,
      fleet.events,
      fleet.parkingEvents,
    ].map((r) => r.getState());
  const independent = {
    world: {
      crowd: new Crowd(baseline.world, { seed: options.seed, count: 0 }),
      parked: new ParkedCars(OTT, { seed: options.seed, density: 0 }),
    },
    fleet: baseline.fleet,
  };
  for (const drive of [baseline, off, on]) {
    assert.deepEqual(streams(drive), streams(independent));
    egoAt(drive, 150, 8);
  }
  on.world.geese.target = 1;
  on.world.geese.next = 0;
  for (let k = 0; k < 300; k++) {
    step(baseline);
    step(off);
    step(on);
  }
  assert.equal(on.world.geese.gaggles.length, 1);
  const positions = ({ world, fleet }) => [world.ego, ...fleet.vehicles].map((n) => [n.x, n.y]);
  for (const drive of [off, on]) {
    assert.deepEqual(streams(drive), streams(baseline));
    assert.deepEqual(positions(drive), positions(baseline));
  }
});

// Optional: the live-model case (`uv run scripts/verify_jev.py data/snapshots/goose_crossing.json`), from
// the challenge while the geese cross and the car comes up to where it waits for them, generated by the
// production pipeline.
if (process.argv.includes("--write-snapshot")) {
  const { findSnapshot, writeSnapshot } = await import("./snapshot_helpers.mjs");
  const decision = await findSnapshot(
    setupChallenge(OTT, lesson, { brain: "rules" }),
    40,
    ({ geese_crossing: g }) => g?.wait && g.on_road >= 2 && g.bumper_to_stop_m <= 25,
    (choices) => choices.some((c) => c.id === "wait_for_geese"),
  );
  const { snap, eligible } = decision;
  const stopping = eligible
    .filter(
      (c) => c.id === "wait_for_geese" || (c.sim.end_speed < snap.ego.v - 0.5 && Math.abs(c.sim.lane_err_end) < 0.8),
    )
    .map((c) => c.id);
  writeSnapshot("goose_crossing", decision, stopping);
  console.log(
    `wrote data/snapshots/goose_crossing.json (stop in ${snap.geese_crossing.bumper_to_stop_m.toFixed(1)} m, ${snap.geese_crossing.on_road} on the road, ${eligible.length} eligible)`,
  );
}
process.exit(0);
