import assert, { assertFields } from "./safe_assert.mjs";
import { strictMap } from "./drive_lab_maps.mjs";
import { testAsync as test } from "./named_checks.mjs";
import { resample, stopPack } from "./junction_fixtures.mjs";
import { approachingCar } from "./junction_drives.mjs";
import { MapData, joinLanes, headingAt, projectPoint } from "../static/js/map/mapdata.js";
import { Route } from "../static/js/map/route.js";
import { World } from "../static/js/sim/world.js";
import { Vehicle, CAR, BIKE, DELIVERY_VAN } from "../static/js/sim/vehicle.js";
import { segmentHitsBox } from "../static/js/sim/crosswalk.js";
import { stepWorld } from "../static/js/sim/step.js";
import * as T from "../static/js/sim/hidden-traffic.js";
import { DriveScore } from "../static/js/sim/drive-score.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { toJevState, situationClauses } from "../static/js/brain/state.js";
import { SYSTEM_PROMPT } from "../static/js/brain/llm-prompt.js";
import { CHALLENGES, challengeScenario } from "../static/js/lab/challenges.js";
import { setupChallenge, evaluateChallenge } from "../static/js/lab/evaluation.js";

const KITS = strictMap("kitsilano");
const DT = 1 / 60;
const BLIND = CHALLENGES.find((c) => c.id === "blind-left");

// Two-way streets crossing at the origin, one lane each way 3.2 m wide, a stop sign on the arm from the
// west (line 8 m before the centre). The car comes from the west along y = -1.6, going straight on.
const ARM = 150,
  LINE = ARM - 8,
  HALF = 1.6;
function junction() {
  return new MapData(stopPack(ARM, LINE, { stops: ["w"] }));
}
// The car stopped with its front at x = `front` on the arm from the west, its stop made, and its route
// straight on across.
function atStop(map, { hazards = true, front = -6.6 } = {}) {
  const world = new World(map, { parked: 0, pedestrians: 0, hazards });
  const FRONT = world.ego.spec.length - world.ego.spec.rearOverhang;
  Object.assign(world.ego, { x: front - FRONT, y: -HALF, psi: 0, v: 0 });
  world.route = new Route(
    {
      id: "r",
      polyline: resample(joinLanes(map.lane("w_in", 0).pts, map.lane("e_out", 0).pts)),
      edges: ["w_in", "e_out"],
      turns: [],
      start_s: 0,
      goal_s: 250,
    },
    map,
  );
  world.route.project(world.ego.x, world.ego.y);
  world._road = world.roadInfo();
  world.egoStop = { controlId: "stop_w", completed: true };
  return world;
}
const car = (id, x, y, psi, v = 0, spec = CAR) => Object.assign(new Vehicle(x, y, psi, v, spec), { id });

function laneSightRef(world, observer, lane, from, far) {
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const along = (n) => {
    const L = lane.cum[lane.cum.length - 1],
      pr = projectPoint(lane.pts, lane.cum, [n.x, n.y]);
    if (pr.s > 0 && pr.s < L - 0.01) return { s: pr.s, side: Math.abs(pr.lateral), heading: pr.heading };
    const boundary = pr.s === 0 ? 0 : L,
      h = headingAt(lane.pts, lane.cum, boundary),
      end = boundary === 0 ? lane.pts[0] : lane.pts.at(-1),
      ex = n.x - end[0],
      ey = n.y - end[1];
    return {
      s: boundary + ex * Math.cos(h) + ey * Math.sin(h),
      side: Math.abs(ex * Math.sin(h) - ey * Math.cos(h)),
      heading: h,
    };
  };
  const L = lane.cum[lane.cum.length - 1],
    covers = [];
  for (const n of world.npcs) {
    if (
      n === observer ||
      n.kind === "bike" ||
      n.kind === "pedestrian" ||
      Math.abs(n.v) > 0.5 ||
      Math.hypot(n.x - observer.x, n.y - observer.y) > far + 40
    )
      continue;
    const a = along(n);
    const front = a ? a.s + (n.spec || CAR).length - (n.spec || CAR).rearOverhang : Infinity;
    if (a.side > 1.6 || front > L + 1 || Math.abs(wrap(n.psi - a.heading)) > Math.PI / 6) continue;
    if (world.sees(observer, n)) covers.push(Math.max(0, L - front));
  }
  const first = covers.length ? Math.min(...covers) : Infinity;
  let last = from;
  for (let back = from; back <= far; back += T.SAMPLE_M) {
    if (back >= first) return null;
    const p = T.laneBack(lane, back);
    if (Math.hypot(p[0] - observer.x, p[1] - observer.y) > world.visibility.rangeAt(observer, ...p)) return null;
    let by = null;
    for (const v of T.blockersNear(world, observer, p[0], p[1]))
      if (segmentHitsBox([observer.x, observer.y], [p[0], p[1]], v.obb())) {
        by = v;
        break;
      }
    if (by) return { sight_m: Math.max(0, last), hidden_by: by.id, at: p, back };
    last = back;
  }
  return null;
}

await test("with hazards on, a vehicle in traffic hides a car or a cyclist behind it; a parked car does not, a double-parked van does; with hazards off nothing hides them", () => {
  const map = junction();
  for (const hazards of [true, false]) {
    const world = atStop(map, { hazards }),
      ego = world.ego;
    // straight ahead along West Street: a van stopped in the car's lane 15 m ahead, a car and a cyclist 30 m ahead behind it
    const van = car("van", ego.x + 15, -HALF, 0, 0, DELIVERY_VAN),
      hidden = car("hidden", ego.x + 30, -HALF, Math.PI, 8),
      bike = Object.assign(car("bike", ego.x + 26, -HALF, 0, 4, BIKE), { kind: "bike" });
    world.npcs.push(van, hidden, bike);
    assert.equal(world.sees(ego, hidden), !hazards, `hidden car, hazards ${hazards}`);
    assert.equal(world.sees(ego, bike), !hazards, `hidden cyclist, hazards ${hazards}`);
    assert.equal(world.sees(ego, van), true);
    // (the audit's `unseen`: hidden by a vehicle's body, not just out of sight)
    assert.equal(world.hiddenByVehicle(hidden), hazards);
    const far = car("far", ego.x + 140, -HALF, Math.PI, 8);
    world.npcs.push(far);
    assert.equal(world.sees(ego, far), false);
    assert.equal(world.hiddenByVehicle(far), false);
    world.npcs.splice(world.npcs.indexOf(far), 1);
    // (a cyclist hides nothing)
    world.npcs.splice(world.npcs.indexOf(van), 1);
    const small = Object.assign(car("bike2", ego.x + 15, -HALF, 0, 4, BIKE), { kind: "bike" });
    world.npcs.push(small);
    assert.equal(world.sees(ego, hidden), true, "behind a cyclist");
    // (nor does a car parked at the kerb; a van double-parked does)
    world.npcs.splice(world.npcs.indexOf(small), 1);
    const parked = car("parked", ego.x + 15, -HALF, 0);
    world.parked.add(parked);
    assert.equal(world.sees(ego, hidden), true, "behind a parked car");
    world.parked.remove(parked);
    const dp = Object.assign(car("dp", ego.x + 15, -HALF, 0, 0, DELIVERY_VAN), { doubleParked: true });
    world.parked.add(dp);
    assert.equal(world.sees(ego, hidden), !hazards, "behind a double-parked van");
    // (and a nose that shows past it is seen)
    hidden.y = -HALF + 2.2;
    assert.equal(world.sees(ego, hidden), true, "showing past it");
  }
});

await test("along a lane, a standing vehicle covers what is behind it, but one coming along it does not", () => {
  const map = junction(),
    world = atStop(map),
    ego = world.ego,
    lane = map.lane("s_in", 0);
  // a van stopped in the southbound lane (from the north) hides the northbound lane from the south behind it
  const van = car("van", -HALF, -13, -Math.PI / 2, 0, DELIVERY_VAN);
  world.npcs.push(van);
  const seen = T.laneSight(world, ego, lane, 6, 60);
  assert.ok(
    seen && seen.hidden_by === "van" && seen.sight_m >= 6 && seen.sight_m < 20,
    JSON.stringify(seen && { ...seen, at: null }),
  );
  // a car standing in that lane, in view, short of the shadow: nothing behind it can come first
  const queued = car("queued", HALF, -12, Math.PI / 2, 0);
  world.npcs.push(queued);
  assert.equal(T.laneSight(world, ego, lane, 6, 60), null);
  // coming along it instead: what follows it must be seen too
  queued.v = 8;
  assert.ok(T.laneSight(world, ego, lane, 6, 60), "a moving car covers nothing");
  // A queue beyond the start of a short lane cannot cover the nearer shadow.
  queued.v = 0;
  queued.y = -35;
  assert.ok(world.sees(ego, queued));
  const short = {
    pts: [
      [HALF, -10],
      [HALF, 0],
    ],
    cum: [0, 10],
  };
  const shadow = T.laneSight(world, ego, short, 6, 60);
  assert.equal(shadow?.hidden_by, "van");
  assertFields(shadow, { sight_m: 12, back: 15 });
});

await test("the near end of a long closure blocks both direct rays and the pooled lane query", () => {
  const world = atStop(junction());
  const observer = Object.assign(world.ego, { x: 0, y: 0 });
  const lane = {
    pts: [
      [10, 0],
      [16, 0],
    ],
    cum: [0, 6],
  };
  const closure = Object.assign(
    car("closure", 7.7, 0, Math.PI / 4, 0, {
      ...CAR,
      kind: "lane_closure",
      length: 24,
      width: 2.95,
      rearOverhang: 0,
    }),
    { closure: true },
  );
  const hit = (c) => segmentHitsBox([0, 0], [10, 0], c.obb());
  const check = (id) => {
    const expected = world.parked.list.filter(T.standsInRoad).find(hit)?.id;
    assert.equal(expected, id);
    assert.equal(T.blockersNear(world, observer, 10, 0).find(hit)?.id, expected);
    assert.equal(T.laneSight(world, observer, lane, 6, 6)?.hidden_by, expected);
  };
  check(undefined);
  world.parked.add(closure);
  check("closure");
  world.parked.remove(closure);
  check(undefined);
});

await test("laneSight skips blocker pooling when coverage or visibility ends the lane immediately", () => {
  const map = junction(),
    world = atStop(map),
    lane = map.lane("s_in", 0),
    covered = car("covered", HALF, -6, Math.PI / 2);
  world.npcs.push(covered);
  world.sees = () => true;
  let nearQueries = 0;
  const near = world.parked.near.bind(world.parked);
  world.parked.near = (...args) => {
    nearQueries++;
    return near(...args);
  };
  assert.equal(T.laneSight(world, world.ego, lane, 6, 60), laneSightRef(world, world.ego, lane, 6, 60));
  assert.equal(nearQueries, 0);

  const outOfRange = atStop(map);
  outOfRange.visibility.rangeAt = () => 0;
  let rangeNearQueries = 0;
  const rangeNear = outOfRange.parked.near.bind(outOfRange.parked);
  outOfRange.parked.near = (...args) => {
    rangeNearQueries++;
    return rangeNear(...args);
  };
  assert.equal(T.laneSight(outOfRange, outOfRange.ego, lane, 6, 60), null);
  assert.equal(rangeNearQueries, 0);
});

await test("laneSight's pooled blockers match per-sample blockers across seeded traffic", () => {
  let seed = 0x5eed1234;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const map = junction(),
    lanes = ["w_in", "e_in", "n_in", "s_in"].map((edge) => map.lane(edge, 0)),
    ranges = [
      [6, 48],
      [6, 90],
      [12, 60],
    ];
  let hidden = 0,
    clear = 0;
  for (let trial = 0; trial < 200; trial++) {
    const world = atStop(map),
      observer = world.ego,
      lane = lanes[trial % lanes.length];
    for (let i = 0; i < 100; i++) {
      const kind = random(),
        spec = kind < 0.08 ? BIKE : kind < 0.38 ? DELIVERY_VAN : CAR,
        x = observer.x + (random() - 0.5) * 100,
        y = observer.y + (random() - 0.5) * 100,
        psi = (random() - 0.5) * Math.PI * 2,
        v = random() < 0.5 ? 0 : 2 + random() * 10;
      const n = car(`npc_${trial}_${i}`, x, y, psi, v, spec);
      if (spec === BIKE) n.kind = "bike";
      world.npcs.push(n);
    }
    for (let i = 0; i < 20; i++) {
      const x = observer.x + (random() - 0.5) * 100,
        y = observer.y + (random() - 0.5) * 100,
        van = Object.assign(car(`parked_${trial}_${i}`, x, y, (random() - 0.5) * Math.PI * 2, 0, DELIVERY_VAN), {
          doubleParked: true,
        });
      world.parked.add(van);
    }
    if (trial % 2 === 0) {
      const p = T.laneBack(lane, 48),
        dx = p[0] - observer.x,
        dy = p[1] - observer.y,
        heading = Math.atan2(dy, dx),
        offset = DELIVERY_VAN.length / 2 - DELIVERY_VAN.rearOverhang,
        van = car(
          `line_van_${trial}`,
          (observer.x + p[0]) / 2 - Math.cos(heading) * offset,
          (observer.y + p[1]) / 2 - Math.sin(heading) * offset,
          heading,
          0,
          DELIVERY_VAN,
        );
      world.npcs.push(van);
    }
    for (const [from, far] of ranges) {
      const got = T.laneSight(world, observer, lane, from, far),
        expected = laneSightRef(world, observer, lane, from, far),
        shape = (sight) =>
          JSON.stringify(
            sight && { hidden_by: sight.hidden_by, sight_m: sight.sight_m, back: sight.back, at: sight.at },
          );
      assert.equal(shape(got), shape(expected), `trial ${trial}, ${lane.edge}, ${from}–${far} m`);
      if (got) hidden++;
      else clear++;
    }
  }
  assert.ok(hidden > 0, `expected hidden lane results, got ${hidden}`);
  assert.ok(clear > 0, `expected clear lane results, got ${clear}`);
});

await test("giving way at a two-way stop, the car waits where it looks from for a vehicle hiding the street to move, up to 8 s", () => {
  const map = junction(),
    world = atStop(map),
    ego = world.ego;
  const van = car("van", -HALF, -13, -Math.PI / 2, 0, DELIVERY_VAN);
  world.npcs.push(van);
  // at the line: creep up to look
  let g = buildSnapshot(world).intersection.give_way;
  assertFields(g, { view_clear: false, hidden_by: "van" });
  assert.ok(!g.go);
  // stopped where it looks from: it waits there for the van to move
  const peekFront = world.route.controls[0].sPeek;
  ego.x = -ARM + peekFront - (ego.spec.length - ego.spec.rearOverhang) - 0.2;
  world.route.project(ego.x, ego.y);
  world.egoPeek = "stop_w";
  world.egoPeekAt = world.t;
  g = buildSnapshot(world).intersection.give_way;
  assertFields(g, { waiting_to_see: true, go: false });
  const clause = situationClauses(buildSnapshot(world)).join(" ");
  assert.ok(clause.includes("`van` hides") && clause.includes("hold still until it moves"), clause);
  assert.match(
    T.trafficNotice(world, buildSnapshot(world)).text,
    /THE VAN HIDES THE CROSS STREET · WAIT UNTIL YOU CAN SEE/,
  );
  world.t = world.egoPeekAt + 7.999;
  g = buildSnapshot(world).intersection.give_way;
  assertFields(g, { hidden_by: "van", waiting_to_see: true, go: false });
  world.t = world.egoPeekAt + 8;
  g = buildSnapshot(world).intersection.give_way;
  assertFields(g, { hidden_by: "van", waiting_to_see: undefined, peeked: true, go: true });
  const early = atStop(map, { front: -ARM + peekFront - 0.2 });
  early.npcs.push(van);
  early.egoPeek = "stop_w";
  early.egoPeekAt = 0;
  early.t = 1;
  assert.ok(buildSnapshot(early).intersection.give_way.waiting_to_see);
  early.npcs.pop();
  assert.ok(buildSnapshot(early).intersection.give_way.go, "goes as soon as the view clears");
  // without hazards it sees through the van
  const off = atStop(map, { hazards: false });
  off.npcs.push(van);
  assert.equal(buildSnapshot(off).intersection.give_way.view_clear, true);
});

await test("turning right on red, a vehicle hiding the street to the left keeps the car waiting", async () => {
  const map = strictMap("calgary"),
    challenge = { ...CHALLENGES.find((c) => c.id === "right-on-red"), hidden: true };
  const { world, fleet, autopilot } = setupChallenge(map, challenge);
  let rtor = null;
  for (let k = 0; k < 40 / DT && !rtor?.stop_completed; k++) {
    stepWorld({ world, fleet, autopilot }, DT, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    rtor = autopilot.snap?.intersection?.right_on_red;
  }
  assert.ok(rtor?.stop_completed, "stopped at the red");
  // a van standing across the line of sight to the street to the left, 30 m along it
  const c = world.route.controls.find((x) => x.control.type === "signal"),
    inter = map.intersections.get(c.control.id);
  const from = inter.approaches
    .map((a) => map.edges.get(a.edge))
    .find(
      (e) =>
        e.id !== c.edge &&
        Math.abs(
          Math.atan2(
            Math.sin(map.headingIn(e.id) - world.route.headingAt(c.sJunction + 15)),
            Math.cos(map.headingIn(e.id) - world.route.headingAt(c.sJunction + 15)),
          ),
        ) <
          Math.PI / 4,
    );
  const p = T.laneBack(map.lane(from.id, from.lanes - 1), 30),
    mid = [(p[0] + world.ego.x) / 2, (p[1] + world.ego.y) / 2];
  const van = Object.assign(
    car("van", mid[0], mid[1], Math.atan2(p[1] - world.ego.y, p[0] - world.ego.x) + Math.PI / 2, 0, DELIVERY_VAN),
    { doubleParked: true },
  );
  world.parked.add(van);
  for (const n of [...fleet.vehicles]) fleet.vehicles.splice(fleet.vehicles.indexOf(n), 1);
  const snap = buildSnapshot(world),
    r = snap.intersection.right_on_red;
  assert.equal(r.wait_for?.kind, "view");
  assert.equal(r.wait_for.hidden_by, "van");
  assert.equal(r.go, false);
  assert.ok(situationClauses(snap).join(" ").includes("`van` hides the street to its left"));
  assert.match(T.trafficNotice(world, snap).text, /HIDES TRAFFIC FROM THE LEFT/);
});

// Blind left: drive it, every tick noting what holds the car, where it is, and whether it sees the car
// coming through behind the van.
async function blindLeft(hazards, brain = "rules") {
  const { world, fleet, autopilot, scenario } = setupChallenge(KITS, { ...BLIND, hidden: hazards }, { brain });
  const c = world.route.controls.find((x) => x.control.type === "signal");
  const edgeS = c.sJunction - KITS.crossingHalfWidth(c.edge),
    FRONT = world.ego.spec.length - world.ego.spec.rearOverhang;
  const out = {
    viewOnly: null,
    deepest: -Infinity,
    vanTurnedAt: null,
    egoTurnedAt: null,
    seenHiddenAt: null,
    state: null,
    notice: null,
  };
  for (let k = 0; k < 80 / DT && autopilot.enabled; k++) {
    stepWorld({ world, fleet, autopilot }, DT, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    if (!world.route) break;
    const snap = autopilot.snap,
      o = snap?.intersection?.oncoming,
      hidden = fleet.vehicles.find((v) => v.id === "challenge_hidden"),
      van = fleet.vehicles.find((v) => v.id === "challenge_van");
    const frontS = world.route.project(world.ego.x, world.ego.y).s + FRONT;
    if (van?.path.currentEdge().id === scenario.blindLeft.turn && van.v > 0.5 && out.vanTurnedAt === null)
      out.vanTurnedAt = world.t;
    if (o?.id === null && o.bumper_to_yield_m < 2 && hidden && !world.sees(world.ego, hidden) && !out.viewOnly) {
      // at its wait point, held only by what it cannot see: is the car coming through due?
      const node = KITS.nodes.get(KITS.edges.get(scenario.blindLeft.edge).to),
        d = Math.hypot(node.x - hidden.x, node.y - hidden.y);
      out.viewOnly = {
        eta: d / Math.max(0.1, hidden.v),
        need: o.need_s,
        t: world.t,
      };
      out.state = toJevState(snap, [], {});
      out.clauses = situationClauses(snap).join(" ");
      out.notice = T.trafficNotice(world, snap);
    }
    if (o?.id === null && o.view?.hidden_by === "challenge_van" && Math.abs(world.ego.v) < 0.05)
      out.deepest = Math.max(out.deepest, frontS - edgeS);
    if (hidden && out.seenHiddenAt === null && world.sees(world.ego, hidden))
      out.seenHiddenAt = Math.hypot(hidden.x - world.ego.x, hidden.y - world.ego.y);
    if (out.egoTurnedAt === null && frontS > c.sJunction) out.egoTurnedAt = world.t;
  }
  return { ...out, arrived: !autopilot.enabled, violations: { ...world.violations } };
}

await test("Blind left: the car waits at the edge of the cross street until it can see past the van, then turns once the van has gone", async () => {
  const r = await blindLeft(true);
  assert.ok(r.viewOnly, "held by the hidden lane alone");
  // (the car coming through is hidden then, and due before the car could have turned in front of it)
  assert.ok(r.viewOnly.eta < r.viewOnly.need, `${r.viewOnly.eta.toFixed(1)} s < ${r.viewOnly.need.toFixed(1)} s`);
  assert.ok(
    r.seenHiddenAt !== null && r.seenHiddenAt < 40,
    `seen only as it comes out from behind the van (${r.seenHiddenAt?.toFixed(0)} m)`,
  );
  assert.ok(Number.isFinite(r.deepest), "stopped while the van hid the oncoming lane");
  assert.ok(r.deepest <= 0.5, `waits no further in than the cross street's edge (${r.deepest.toFixed(1)} m)`);
  assert.ok(
    r.vanTurnedAt !== null && r.egoTurnedAt > r.vanTurnedAt + 1,
    `turns after the van (${r.vanTurnedAt?.toFixed(1)} s, ${r.egoTurnedAt?.toFixed(1)} s)`,
  );
  assertFields(r.violations, { collisions: 0, failed_to_yield: 0 });
  assert.equal(r.arrived, true);
  // what models are told, and the HUD
  assertFields(r.state.intersection.oncoming, { lane_hidden_by: "challenge_van", id: undefined });
  assert.ok(
    (r.clauses.includes("`challenge_van` hides the oncoming lane") && r.clauses.includes("`stop_for_oncoming`")) ||
      r.clauses.includes("Hold still until it can see"),
    r.clauses,
  );
  assert.match(r.notice.text, /THE VAN HIDES THE ONCOMING LANE · WAIT UNTIL YOU CAN SEE/);
  assert.ok(SYSTEM_PROMPT.includes("`intersection.oncoming.lane_hidden_by`"));
  process.stdout.write(
    `  (held by the hidden lane at ${r.viewOnly.t.toFixed(1)} s with the car ${r.viewOnly.eta.toFixed(1)} s out, seen at ${r.seenHiddenAt.toFixed(0)} m; van turned at ${r.vanTurnedAt.toFixed(1)} s, the car at ${r.egoTurnedAt.toFixed(1)} s)\n`,
  );
});

await test("Blind left without hidden hazards: the car sees through the van and waits for the car coming through as it would for any", async () => {
  const r = await blindLeft(false);
  assert.equal(r.viewOnly, null);
  assert.ok(r.seenHiddenAt > 60, `${r.seenHiddenAt}`);
  assertFields(r.violations, { collisions: 0, failed_to_yield: 0 });
  assert.equal(r.arrived, true);
});

await test("Blind left passes with Rules and the cautious agent", async () => {
  for (const brain of ["rules", "cautious"]) {
    const result = await evaluateChallenge(KITS, BLIND, { brain });
    assert.equal(result.pass, true, `${brain}: ${result.failures}`);
    assert.equal(result.collisions, 0);
    assert.equal(result.report.hidden_cutoffs, 0);
  }
  assert.ok(challengeScenario(KITS, BLIND).blindLeft, "a site on West 4th Avenue");
});

await test("coaching counts actual cutoffs of hidden vehicles, not visible failures to yield", () => {
  const map = junction();
  for (const crossing of [true, false]) {
    for (const [hazards, blocked] of [
      [true, true],
      [true, false],
      [false, true],
    ]) {
      const world = atStop(map, { front: HALF, hazards });
      world.ego.v = 5;
      const score = new DriveScore(world, { driver: "manual" });
      if (crossing) {
        const through = approachingCar(world, "through", "s", ARM - 14, { v: 10 });
        world.giveWay = { centre: [0, 0], node: "c", edge: "w_in", coming: new Set([through]), to: "through traffic" };
        if (blocked) world.npcs.push(car("van", -2, -7, 0, 0, DELIVERY_VAN));
        world.auditGiveWay();
      } else {
        world.ego.y = HALF;
        world.lastSignal = { centre: [0, 0], facing: Math.PI, exit: Math.PI / 2, edge: "w_in" };
        world.npcs.push(car("through", 14, HALF, Math.PI, 10));
        if (blocked) world.npcs.push(car("van", 5, HALF, 0, 0, DELIVERY_VAN));
        world.auditOncoming();
      }
      const hidden = hazards && blocked;
      assert.equal(world.sees(world.ego, world.npcs[0]), !hidden);
      assert.equal(world.violations.failed_to_yield, 1);
      const failure = world.events.find((e) => e.type === "failed_to_yield");
      assert.equal(failure?.with, "through");
      assert.equal(!!failure.unseen, hidden);
      score.record(world, world.roadInfo(), DT);
      const report = score.finish("arrived");
      assert.equal(report.hidden_cutoffs, hazards ? Number(hidden) : undefined);
      assert.equal(
        report.incidents.some((i) => i.type === "hidden_cutoff"),
        hidden,
      );
      assert.equal(
        report.tips.some((t) => t.includes("can hide traffic in the lane beside it")),
        hidden,
      );
    }
  }
});

process.exit(0);
