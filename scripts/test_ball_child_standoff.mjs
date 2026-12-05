// A child who picks the ball up beside a stopped car's side walks straight back to the kerb, away from
// it (Kitsilano city dry, seed 1, s1-9, West 5th Avenue). The ball came to rest against the side of an
// oncoming car that had stopped for the child; the child picked it up there, their body 0.04 m from the
// car. Before the fix, the moment the pickup ended the child planned a walk round that car
// (sim/ball-chase.js `walkRound`), because their way back started within its margin, though it led away
// from it. The way round ran along the car's side, which the crowd's `threat` (sim/pedestrians.js)
// would not let them take, so they stood there for good. The car waited for the child, the driven car
// waited for the child, and traffic queued behind both until the drive timed out. Now the child walks
// round only once a standing vehicle has actually held them up for BACK_HELD_S, and a way round from
// beside a body first steps out from its side.
// node --experimental-default-type=module scripts/test_ball_child_standoff.mjs
import assert from "./safe_assert.mjs";
import fs from "node:fs";
globalThis.document = { querySelector: () => null };
const { MapData, pointAt, headingAt } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { Vehicle, CAR } = await import("../static/js/sim/vehicle.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { curbOffset } = await import("../static/js/sim/roadside.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const { CHALLENGES, challengeScenario } = await import("../static/js/lab/challenges.js");

const root = new URL("../data/maps/", import.meta.url);
const KITS = new MapData(JSON.parse(fs.readFileSync(new URL("623b012bc8b5.v6.pack.json", root))));
const scenario = challengeScenario(
  KITS,
  CHALLENGES.find((c) => c.id === "chasing-the-ball"),
);
const E = KITS.edges.get(scenario.ball.edge),
  AT = scenario.ball.at;
const lane = KITS.lane(E.id, E.lanes - 1),
  k = lane.length / E.length;

// `side`: how far the child's centre is from the side of the car stood beside them once they have the
// ball (metres), or null for no car. The car faces the other way along the street, as oncoming traffic
// stopped for them would. With `side` > 0 it is on the far side of them from the gap, so their way back
// leads away from it; with `side` < 0 it stands between them and the gap, across their way back.
function run(side) {
  setWeather("dry");
  const world = new World(KITS, { seed: 3, parked: 0, pedestrians: 0, balls: true });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 5 });
  world.parked.nextDoor = 1e9;
  fleet.nextPark = 1e9;
  fleet.nextPull = 1e9;
  world.balls.target = 0;
  const ctx = { world, fleet, autopilot: { enabled: false, step() {} } };
  world.placeOnLane(lane, (AT - 140) * k);
  const lat = curbOffset(E, CAR);
  for (const rear of [AT + 1.1, AT + 6.9, AT + 12.7, AT - 5.5, AT - 11.3, AT - 17.1, AT - 22.9]) {
    const s = rear + CAR.rearOverhang,
      p = pointAt(E.pts, E.cum, s),
      h = headingAt(E.pts, E.cum, s);
    world.parked.add(
      Object.assign(new Vehicle(p[0] + Math.sin(h) * lat, p[1] - Math.cos(h) * lat, h, 0), {
        id: `kerb_${rear}`,
        curb: "right",
        edge: E.id,
        stay: true,
      }),
    );
  }
  const b = world.balls.place(
    { edge: E.id, s: AT, lat: lat - CAR.width / 2 + 0.6, side: 1 },
    { speed: 4.4, drift: 0, delay: 1.2, childSpeed: 2.5 },
  );
  let placed = null,
    home = null,
    touched = false,
    stoodBeside = false;
  for (let i = 0; i < 60 * 60 && home === null; i++) {
    stepWorld(ctx, 1 / 60, world.t * 1000);
    const ped = b.child;
    if (b.phase === "carried" && placed === null && ped?.pause > 0) {
      placed = world.t;
      if (side !== null) {
        // (the car beside them, its middle level with them, its side `side` metres from their centre)
        const h = headingAt(E.pts, E.cum, AT),
          n = b.gap.n,
          off = Math.sign(side) * (CAR.width / 2 + Math.abs(side)),
          mid = CAR.length / 2 - CAR.rearOverhang,
          psi = h + Math.PI;
        world.placeOnLane(lane, AT * k);
        world.ego.x = ped.x + n[0] * off - Math.cos(psi) * mid;
        world.ego.y = ped.y + n[1] * off - Math.sin(psi) * mid;
        world.ego.psi = psi;
        // (beside it, not in it)
        stoodBeside = !obbOverlap(ped.obb(), world.ego.obb()) && obbOverlap(ped.obb(), world.ego.obb(), 0.2);
      }
    }
    if (ped && placed !== null) touched ||= obbOverlap(ped.obb(), world.ego.obb());
    if (b.childState === "gone" || b.childState === "clear") home = world.t;
  }
  return {
    placed,
    home,
    touched,
    stoodBeside,
    rounds: b.child?.rounds || 0,
    collisions: world.violations.collisions,
  };
}

const free = run(null);
assert.ok(free.placed !== null && free.home !== null, "the child picks the ball up and gets home");
assert.equal(free.rounds, 0, "with nothing in the way, straight back");
const beside = run(0.34);
assert.equal(beside.stoodBeside, true, "the child stands just beside the car's side");
assert.ok(beside.home !== null, "the child gets home instead of standing beside the car for good");
assert.equal(beside.rounds, 0, "their way back leads away from the car: no walking round it");
assert.ok(beside.home - beside.placed < free.home - free.placed + 1, "as soon as with the way clear");
assert.equal(beside.touched, false, "never walking into it");
assert.equal(beside.collisions, 0);
// Stood just beside its side with the car across their way back, they wait BACK_HELD_S, then step out from
// its side and walk round its nearer end, never brushing along it.
const across = run(-0.34);
assert.equal(across.stoodBeside, true, "the child stands just beside the car's side");
assert.ok(across.home !== null, "the child gets round the car and home");
assert.ok(across.rounds >= 1, "round the car");
assert.equal(across.touched, false, "never walking into it");
assert.equal(across.collisions, 0);
console.log(
  `A child beside a stopped car's side walks straight home with the ball (${(beside.home - beside.placed).toFixed(1)} s after picking it up, ${(free.home - free.placed).toFixed(1)} s with no car), and round one across their way (${(across.home - across.placed).toFixed(1)} s)`,
);
process.exit(0);
