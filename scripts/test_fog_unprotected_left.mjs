// Turning left across oncoming traffic in fog. With 28 m of sight the car cannot judge a gap in
// traffic coming at 11 m/s: from the wait point it needs about 3.5 s to clear the oncoming lane, in
// which that traffic covers about 40 m. It used to come up to an unprotected left at 9-10 m/s and
// turn at 6-7 m/s, so an oncoming car that came out of the fog found it already in its path
// (Kitsilano city fog at 23:30, s1-6, docs/validation/night-2026-11-12.md). Now, as at a roundabout
// it cannot see round (scripts/test_fog_approach_speed.mjs), a lane it cannot see along far enough
// holds it at the wait point from within stopping distance, and it comes up to the wait point at
// walking pace, turning from there once nothing it can see is coming (brain/sensors.js oncomingSight).
// node --experimental-default-type=module scripts/test_fog_unprotected_left.mjs
import assert from "./safe_assert.mjs";
globalThis.document = { querySelector: () => null };
const { MapData, joinLanes, cumulative, pointAt } = await import("../static/js/map/mapdata.js");
const { Route } = await import("../static/js/map/route.js");
const { World } = await import("../static/js/sim/world.js");
const { Vehicle } = await import("../static/js/sim/vehicle.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { Visibility } = await import("../static/js/sim/visibility.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");

// A four-way junction without a sign or signal at (0, 0); the car comes from the west on the major
// road and turns left to the north. One lane each way, 50 km/h.
const ARM = 150,
  LINE = ARM - 8,
  HALF = 1.6;
const right = (a, b) => {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    d = Math.hypot(dx, dy);
  return [dy / d, -dx / d];
};
function junction() {
  const arms = { w: 180, e: 0, n: 90, s: -90 },
    ends = { c: [0, 0] },
    edges = [],
    lanes = [];
  for (const [arm, deg] of Object.entries(arms))
    ends[arm] = [ARM * Math.cos((deg * Math.PI) / 180), ARM * Math.sin((deg * Math.PI) / 180)].map(
      (v) => Math.round(v * 1e6) / 1e6,
    );
  for (const arm of Object.keys(arms))
    for (const [id, from, to, incoming] of [
      [`${arm}_in`, arm, "c", true],
      [`${arm}_out`, "c", arm, false],
    ]) {
      const pts = [ends[from], ends[to]],
        [rx, ry] = right(...pts);
      const major = arm === "w" || arm === "e";
      edges.push({
        id,
        from,
        to,
        pts,
        length: ARM,
        lanes: 1,
        lane_width: 3.2,
        lane_offsets: [HALF],
        asphalt: [-3.2, 3.2],
        parking: [0, 0],
        cls: major ? "secondary" : "residential",
        limit: 13.9,
        oneway: false,
        name: major ? "West Street" : "North Street",
        ...(incoming
          ? { control: { type: "uncontrolled", id: "j", s_line: LINE, rule: major ? "major" : "minor" } }
          : {}),
      });
      lanes.push({ edge: id, idx: 0, pts: pts.map(([x, y]) => [x + rx * HALF, y + ry * HALF]) });
    }
  const map = new MapData({
    bbox: [0, 0, 1, 1],
    extent: [-ARM - 20, -ARM - 20, ARM + 20, ARM + 20],
    edges,
    lanes,
    nodes: Object.entries(ends).map(([id, [x, y]]) => ({ id, x, y })),
    intersections: [],
    stops: [],
    buildings: [],
  });
  const polyline = resample(joinLanes(map.lane("w_in", 0).pts, map.lane("n_out", 0).pts));
  return { map, route: { id: "left", polyline, edges: ["w_in", "n_out"], turns: [], start_s: 0, goal_s: 160 } };
}
function resample(pts) {
  const cum = cumulative(pts),
    out = [];
  for (let s = 0; s < cum.at(-1); s += 1) out.push(pointAt(pts, cum, s));
  out.push(pts.at(-1));
  return out;
}

const { map, route } = junction();
const round = (x) => Math.round(x * 100) / 100;

// The car's front bumper `back` metres west of the junction centre at `v` m/s; oncoming cars (x
// metres east of the junction, speed) come west in the far lane. One that `brakes` slows hard for
// the car's body in its lane once it is within the fog's 28 m, as a driver who sees it would; one
// that does not shows whether the car kept clear of its path by itself.
function setup(weather, { back = 60, v = 10, oncoming = [], brakes = false } = {}) {
  setWeather(weather);
  const world = new World(map, { parked: 0, pedestrians: 0, weather });
  const front = world.ego.spec.length - world.ego.spec.rearOverhang;
  Object.assign(world.ego, { x: -back - front, y: -HALF, psi: 0, v });
  world.route = new Route(route, map, world.ego.spec);
  world.destination = world.route.endPoint();
  world.npcs = oncoming.map(([x, speed], k) =>
    Object.assign(new Vehicle(x, HALF, Math.PI, speed), { id: `oncoming_${k}` }),
  );
  world._road = world.roadInfo();
  world.resetContactHistory();
  const autopilot = new Autopilot(world);
  const fleet = {
    step(dt) {
      for (const n of world.npcs) {
        if (brakes) {
          const ego = world.ego.obb(),
            ahead = n.x - (ego.center[0] + ego.halfLength);
          if (Math.abs(ego.center[1] - n.y) < 2.6 && ahead > 0 && ahead < 28) n.v = Math.max(0, n.v - 6 * dt);
        }
        n.x -= n.v * dt;
      }
    },
  };
  return { world, fleet, autopilot, front };
}
function decide(world) {
  const snap = buildSnapshot(world);
  const candidates = sampleCandidates(snap, world);
  return { snap, candidates, ...simulateAll(candidates, snap, world) };
}

// Closed loop with Rules until the car is 30 m up North Street, or 60 s.
async function drive(weather, options) {
  const ctx = setup(weather, options);
  const { world, autopilot, front } = ctx;
  autopilot.setBrain("rules");
  autopilot.setEnabled(true);
  const dt = 1 / 30;
  let slowest = Infinity;
  for (let i = 0; i < 60 / dt && world.ego.y < 30; i++) {
    stepWorld(ctx, dt, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    const frontX = world.ego.x + Math.cos(world.ego.psi) * front;
    if (frontX > -12 && frontX < -2) slowest = Math.min(slowest, world.ego.v);
  }
  return {
    t: world.t,
    through: world.ego.y >= 30,
    slowest,
    collisions: world.violations.collisions,
    failed: world.violations.failed_to_yield,
    crawling: world.sightCrawl !== null,
  };
}

let waitS = null;
{
  // Nobody about. 30 m short of the junction at 10 m/s in fog the car must be slowing by now to stop
  // at the wait point, and the oncoming lane beyond 28 m is out of sight.
  const { world } = setup("fog", { back: 30 });
  const { snap, candidates } = decide(world);
  const o = snap.intersection.oncoming;
  assert.equal(snap.intersection.control, "uncontrolled");
  assert.equal(snap.intersection.turn, "left");
  assert.equal(o !== null, true, "an oncoming lane it cannot see along is not an empty one");
  assert.equal(o.id, null);
  assert.equal(o.view.hidden_by, null, "nothing hides it but the fog");
  // (from 34 m back it sees none of it yet)
  assert.ok(o.view.sight_m >= 0 && o.view.sight_m < 1, `it sees ${round(o.view.sight_m)} m along it`);
  assert.ok(o.bumper_to_yield_m > 20 && o.bumper_to_yield_m < 30, `wait point ${round(o.bumper_to_yield_m)} m ahead`);
  waitS = o.yield_s_route;
  assert.ok(snap.target.v < 9, `slowing as for a stop there: ${round(snap.target.v)} m/s`);
  assert.ok(candidates.some((c) => c.id === "stop_for_oncoming" && !c.reject));
  assert.equal(snap.intersection.blind_approach, undefined, "the walking-pace ceiling starts 24 m out");
  // Nearer, the ceiling brings it down to walking pace where the stop zone starts.
  const nearer = setup("fog", { back: 18, v: 7 }).world;
  const n = decide(nearer);
  const ceiling = n.snap.intersection.blind_approach?.speed_mps;
  assert.ok(ceiling > 1.5 && ceiling < 7, `the walking-pace ceiling is on its way down: ${round(ceiling)} m/s`);
  assert.equal(n.snap.intersection.blind_approach.for, "oncoming");
  assert.equal(
    n.candidates.filter((c) => c.law.kind === "lane").every((c) => c.law.vTarget <= ceiling),
    true,
    "no lane law goes faster",
  );
  console.log("✓ within stopping distance in fog, an oncoming lane out of sight holds the car at its wait point");
}

{
  // Further back there is no need yet; inside the stop zone the hold gives way to a walking pace.
  const far = setup("fog", { back: 70 }).world;
  assert.equal(buildSnapshot(far).intersection?.oncoming ?? null, null, "not yet within stopping distance");
  const near = setup("fog", { back: 5, v: 1.5 }).world;
  const i = buildSnapshot(near).intersection;
  assert.equal(i.oncoming, null, "in the stop zone it goes by what it sees");
  assert.equal(i.blind_approach.speed_mps, 1.5, "at walking pace");
  assert.equal(near.sightCrawl, null, "reading a snapshot does not latch the approach");
  // In clear daylight nothing changes: no hold, no ceiling.
  for (const back of [70, 40, 30, 20, 10, 5]) {
    const { world } = setup("dry", { back, v: back > 10 ? 10 : 4 });
    const s = buildSnapshot(world).intersection;
    assert.equal(s?.oncoming ?? null, null, `dry, ${back} m`);
    assert.equal(s?.blind_approach, undefined, `dry, ${back} m`);
  }
  console.log("✓ not before the car must slow, not in the stop zone, and not in clear daylight");
}

{
  // A building between the car and the oncoming lane in clear daylight holds it the same way.
  const { world } = setup("dry", { back: 30 });
  const pts = [
    [10, -1.5],
    [12, -1.5],
    [12, 0.2],
    [10, 0.2],
  ];
  world.visibility = new Visibility({ pack: { buildings: [{ h: 6, pts }] } });
  const o = buildSnapshot(world).intersection.oncoming;
  assert.equal(o !== null && o.id === null && o.view.hidden_by === null, true, "a building hides the oncoming lane");
  console.log("✓ a building that hides the oncoming lane in daylight calls for slowing too");
}

// Closed loop: an oncoming car at 11.1 m/s, from x metres east, through the moment the car turns.
let alone = 0;
{
  const fog = await drive("fog", {});
  const dry = await drive("dry", {});
  assert.equal(fog.through, true);
  assert.equal(fog.collisions + fog.failed, 0);
  assert.ok(fog.slowest < 1.6, `in fog it comes up to the wait point at walking pace: ${round(fog.slowest)} m/s`);
  assert.equal(fog.crawling, false, "past the wait point the crawl is over");
  assert.ok(dry.slowest > 6, `in daylight it turns at ${round(dry.slowest)} m/s, as before`);
  alone = fog.t;
  console.log(
    `✓ with nothing coming it takes the fog left in ${round(fog.t)} s, ${round(fog.t - dry.t)} s longer than by day`,
  );
}
{
  // Without the fix the car collided with or cut off this car for 8 of these 24 starts.
  let waited = 0;
  for (let x = 60; x <= 129; x += 3) {
    const r = await drive("fog", { oncoming: [[x, 11.1]] });
    assert.equal(r.collisions, 0, `from ${x} m: collision`);
    assert.equal(r.failed, 0, `from ${x} m: cut off the oncoming car`);
    assert.equal(r.through, true, `from ${x} m: turned`);
    if (r.t > alone + 0.5) waited++;
  }
  assert.ok(waited >= 8, `it waited for the car it saw coming out of the fog (${waited} of 24)`);
  console.log("✓ an oncoming car coming out of the fog as the car reaches the turn is waited for");
}
{
  // What 28 m of sight leaves: a car just beyond it when the car turns from its creep. A driver who
  // sees the car in its path brakes, and no one collides.
  const r = await drive("fog", { oncoming: [[156, 11.1]], brakes: true });
  assert.equal(r.collisions, 0);
  assert.equal(r.through, true);
  console.log("✓ a car hidden just beyond the fog when the car turns has room to brake for it");
}

{
  // A decision still pending cannot carry speed up to the wait point: the ceiling applies to the law
  // the car is executing, physics step by physics step.
  const ctx = setup("fog", { back: 45, v: 9 });
  const { world, autopilot, front } = ctx;
  let calls = 0,
    release;
  autopilot.brains.delayed = {
    decide(_snap, eligible) {
      if (++calls === 1) {
        const cruise = eligible.find(({ law }) => law.kind === "lane" && law.vTarget > 6 && !law.stopAtRoute);
        assert.ok(cruise, "the first request offers a cruising law");
        return { motion: "drive", candidateId: cruise.id };
      }
      return new Promise((resolve) => {
        release = () => resolve({ motion: "drive", candidateId: eligible[0].id });
      });
    },
  };
  autopilot.setBrain("delayed");
  autopilot.setEnabled(true);
  stepWorld(ctx, 1 / 60, 0);
  await autopilot.firing;
  assert.ok(autopilot.executing.law.vTarget > 6, "the prior law is a cruise choice");
  let atWait = null;
  for (let k = 0; k < 30 * 60 && atWait === null; k++) {
    stepWorld(ctx, 1 / 60, world.t * 1000);
    const s = world.route.project(world.ego.x, world.ego.y, world.route.hint).s + front;
    if (s >= waitS) atWait = world.ego.v;
  }
  assert.equal(calls, 2);
  assert.ok(autopilot.inFlight, "the second reply is still pending");
  release();
  await autopilot.firing;
  assert.ok(atWait !== null && atWait < 1.6, `walking pace at the wait point: ${round(atWait)} m/s`);
  console.log("✓ a pending decision cannot carry cruising speed to the wait point");
}
process.exit(0);
