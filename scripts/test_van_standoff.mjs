// A double-parked van and a car coming the other way: traffic that has started round the van and a car
// coming toward it never stand nose to nose for good (Kitsilano city dry `s1-9`, 3 December: a car
// turned in at the junction ahead after another had started round the van, the two stopped face to
// face, both backed off at once, came on again, and so on until the drive timed out behind them).
// Whoever comes the other way waits short of the way round while someone goes round
// (sim/double-parked-traffic.js oncomingHold); one already past that line stays still and backs off
// over it, and the way round counts a car waiting there as coming (sim/double-parked.js arrival).
// node --experimental-default-type=module scripts/test_van_standoff.mjs
import assert from "./safe_assert.mjs";
import fs from "node:fs";
globalThis.document = { querySelector: () => null };
const { MapData, pointAt, headingAt, projectPoint } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { Vehicle, CAR } = await import("../static/js/sim/vehicle.js");
const { StopMemory } = await import("../static/js/sim/signals.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const { goingRound, wayRound } = await import("../static/js/sim/double-parked.js");

let checks = 0;
async function test(name, fn) {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
}
const root = new URL("../data/maps/", import.meta.url);
const KEY = "4a96d42cb3f2";
const pack = JSON.parse(fs.readFileSync(new URL(`${KEY}.v6.pack.json`, root)));
for (const name of ["transit", "crossings", "zones", "rail"]) {
  const url = new URL(`${KEY}.${name}.v1.json`, root);
  if (fs.existsSync(url)) pack[name] = JSON.parse(fs.readFileSync(url));
}
pack.utc_offset = -4;
const TOR = new MapData(pack);
const idle = { enabled: false, step() {} };
const FRONT = CAR.length - CAR.rearOverhang;
// Brunswick Avenue, The Annex (as in scripts/test_double_parked.mjs): two-way, one lane each way. The
// van stands in the lane of its northbound edge, its rear 120 m along it.
const EDGE = "e137",
  REAR = 120;
const BRUNSWICK = TOR.edges.get(EDGE);

function setup() {
  setWeather("dry");
  const world = new World(TOR, { seed: 3, parked: 0.6, pedestrians: 0 });
  const van = world.doubleParked.place({ edge: EDGE, rear: REAR });
  van.held = true;
  // (the driven car well out of the way, on the van's street behind everyone)
  const lane = TOR.lane(EDGE, 0);
  world.placeOnLane(lane, 5);
  world.resetContactHistory();
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 5 });
  return { world, van, fleet };
}
// A car of the traffic: on the van's edge with its front `back` metres short of the van's rear, or
// coming the other way with its front `past` metres past the van's front.
function npc(world, fleet, { back = null, past = null, v = 0, id }) {
  const own = back !== null,
    edge = own ? BRUNSWICK : TOR.edges.get(world.doubleParked.vans[0].opposite),
    lane = TOR.lane(edge.id, 0),
    d = world.doubleParked.vans[0];
  const sE = own ? REAR - back - FRONT : edge.length - (d.front + past) + FRONT;
  const s = (sE * lane.length) / edge.length,
    p = pointAt(lane.pts, lane.cum, s);
  const n = new Vehicle(p[0], p[1], headingAt(lane.pts, lane.cum, s), v);
  Object.assign(n, {
    id,
    color: 0x8d9299,
    v0: 8.3,
    driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.5, lcRate: 0 },
    stopMem: new StopMemory(),
    path: new NpcPath(TOR, fleet.random),
    frozen: 0,
    waiting: 0,
  });
  n.path.start(edge.id, 0, s);
  fleet.vehicles.push(n);
  return n;
}
const along = (v) => projectPoint(BRUNSWICK.pts, BRUNSWICK.cum, [v.x, v.y], null);
// Where a car's front is along the van's street: going its way, or coming the other way.
const frontOn = (v) => along(v).s + FRONT;
const oncomingFront = (v) => along(v).s - FRONT;
const gone = (fleet, v) => !fleet.vehicles.includes(v);
function touching(list) {
  for (let a = 0; a < list.length; a++)
    for (let b = a + 1; b < list.length; b++)
      if (Math.hypot(list[a].x - list[b].x, list[a].y - list[b].y) < 12 && obbOverlap(list[a].obb(), list[b].obb(), 0))
        return `${list[a].id}|${list[b].id}`;
  return null;
}

// Drive until `done` or `limit` seconds; whether it got there, when, and any contact between the cars.
function run(world, fleet, cars, done, limit) {
  let hit = null;
  for (let i = 0; i < limit * 60; i++) {
    stepWorld({ world, fleet, autopilot: idle }, 1 / 60, world.t * 1000);
    if (i % 3 === 0 && !hit) hit = touching(cars.filter((c) => !gone(fleet, c)));
    if (done()) return { done: true, t: world.t, hit };
  }
  return { done: false, t: world.t, hit };
}

await test("a car that comes in after another has started round the van stops, backs off and lets it by; both get through", () => {
  const { world, van, fleet } = setup();
  const passer = npc(world, fleet, { back: 14, v: 5, id: "passer" });
  // (round it: committed and moving across, its front short of the van's rear)
  let started = false;
  for (let i = 0; i < 20 * 60 && !started; i++) {
    stepWorld({ world, fleet, autopilot: idle }, 1 / 60, world.t * 1000);
    started = passer.vanGo === van.id && along(passer).lateral < 0.5;
  }
  assert.ok(started, "the first car started round the van");
  assert.ok(goingRound(world, van) === passer, "and is the one going round");
  // The late one: already in the way round, 14 m past the van's front, coming at 3 m/s (as one that
  // has just turned in at the junction ahead).
  const late = npc(world, fleet, { past: 14, v: 3, id: "late" });
  const r = run(
    world,
    fleet,
    [passer, late],
    () =>
      (gone(fleet, passer) || frontOn(passer) > van.detour.to + 2) &&
      (gone(fleet, late) || oncomingFront(late) < van.detour.from - 2),
    180,
  );
  assert.ok(r.done, `both through the way round in ${r.t.toFixed(0)} s`);
  assert.ok(r.t < 90, `within 90 s (${r.t.toFixed(0)} s)`);
  assert.equal(r.hit, null, "no contact");
});

await test("one coming the other way while a car goes round waits short of the way round, then goes before the next in the queue", () => {
  const { world, van, fleet } = setup();
  const passer = npc(world, fleet, { back: 14, v: 5, id: "passer" });
  const next = npc(world, fleet, { back: 45, v: 5, id: "next" });
  let started = false;
  for (let i = 0; i < 20 * 60 && !started; i++) {
    stepWorld({ world, fleet, autopilot: idle }, 1 / 60, world.t * 1000);
    started = passer.vanGo === van.id && frontOn(passer) > van.rear - 2;
  }
  assert.ok(started, "the first car started round the van");
  // (40 m past the van's front at 8 m/s: room to stop short of the way round)
  const coming = npc(world, fleet, { past: 40, v: 8, id: "coming" });
  let deepest = Infinity,
    passerBack = null,
    comingBy = null,
    nextAcross = null,
    held = false,
    counted = false;
  const r = run(
    world,
    fleet,
    [passer, next, coming],
    () => {
      if (!gone(fleet, coming)) {
        const f = oncomingFront(coming);
        if (passerBack === null) deepest = Math.min(deepest, f);
        if (coming.vanHeld === van.id) {
          held = true;
          // (while it waits there the next in the queue counts it as coming)
          if (!counted && frontOn(next) < van.wait + 1.5)
            counted = !wayRound(
              world,
              van,
              frontOn(next),
              next.v,
              fleet.vehicles.filter((o) => o !== next),
            ).clear;
        }
        if (comingBy === null && f < van.detour.from) comingBy = world.t;
      }
      if (passerBack === null && (gone(fleet, passer) || frontOn(passer) > van.detour.to)) passerBack = world.t;
      if (nextAcross === null && !gone(fleet, next) && along(next).lateral < 0 && frontOn(next) > van.detour.from)
        nextAcross = world.t;
      return comingBy !== null && (gone(fleet, next) || frontOn(next) > van.detour.to + 2);
    },
    180,
  );
  assert.ok(r.done, `everyone through in ${r.t.toFixed(0)} s`);
  assert.ok(held, "it waited for the car going round");
  assert.ok(counted, "and the next in the queue counted it as coming");
  assert.ok(deepest >= van.detour.to, `it kept out of the way round (front at ${deepest.toFixed(1)} m)`);
  assert.ok(nextAcross === null || nextAcross > comingBy, "the next in the queue went round after it");
  assert.equal(r.hit, null, "no contact");
});

await test("with nobody going round, nobody coming the other way is held", () => {
  const { world, van, fleet } = setup();
  const coming = npc(world, fleet, { past: 40, v: 8, id: "coming" });
  let held = false;
  const r = run(
    world,
    fleet,
    [coming],
    () => {
      held ||= coming.vanHeld === van.id;
      return gone(fleet, coming) || oncomingFront(coming) < van.detour.from - 2;
    },
    30,
  );
  assert.ok(r.done && !held, "it drove straight by");
  assert.ok(goingRound(world, van) === null, "nobody going round");
});

console.log(`${checks} checks passed`);
process.exit(0);
