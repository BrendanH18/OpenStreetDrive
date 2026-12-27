// A detour can put the turn in the next lane after the car has begun pulling over.
// On West Broadway (Kitsilano city fog s1-4), the car must stop square for the
// ambulance without getting too close to the junction to return to the route.
import assert, { assertFields } from "./safe_assert.mjs";
import { decide, withFleet } from "./drive_checks.mjs";
import { drive } from "./drive_steps.mjs";
import { drivePullOver } from "./emergency_fixtures.mjs";
import { kitsilano } from "./progress_helpers.mjs";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { Route } from "../static/js/map/route.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { World } from "../static/js/sim/world.js";

const map = kitsilano();
const left = map.lane("e249", 0);
const right = map.lane("e249", 1);
const vine = map.lane("e375", 0);

function alongside(world, s) {
  const [x, y] = world.route.pointAt(s);
  world.npcs.push(Object.assign(new Vehicle(x, y, world.ego.psi, world.ego.v), { id: "alongside", kind: "car" }));
}

async function turnAfterYield(start, speed, { early = false, blockReturn = false } = {}) {
  const world = new World(map, { parked: 0, pedestrians: 0, weather: "fog" });
  world.route = new Route(routeFromLanes(map, [left, map.lane("e584", 0)]), map);
  world.placeOnLane(left, start);
  world.ego.v = speed;
  world.t = 110.25;
  const fleet = withFleet(world);
  const ambulance = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 90 });
  assert.equal(ambulance?.kind, "ambulance");
  await drivePullOver(world, 2 / 3, { fleet });
  assert.ok(world.roadInfo().lateral > 0, "already pulling right in the left lane");

  // Replace the left turn with a right turn, as a closure does.
  world.route = new Route(routeFromLanes(map, [right, vine], world.roadInfo().s), map);
  world.destination = world.route.endPoint();
  const { snap } = decide(world);
  assert.equal(snap.lane.delta, -1);

  const { autopilot } = await drivePullOver(world, 0, { fleet });
  const ctx = { world, fleet, autopilot };
  let returned = false;
  await drive(ctx, 4, () => {
    const c = autopilot.executing.candidate;
    if (returned || c.change?.offer !== "return") return;
    assert.ok(world.ego.v > 0, "start the return while still moving");
    returned = true;
  });
  const road = world.roadInfo();
  assert.equal(world.ego.v, 0);
  assert.equal(road.lane.idx, 0);
  assert.ok(road.lateral >= 0.2 && Math.abs(road.heading_error) < 0.1, "stopped square and pulled over");
  assert.equal(returned, early);
  let passed = false;
  let blocker, greenSince;
  await drive(
    ctx,
    55,
    () => {
      const ahead = world.ego.toLocal(ambulance.x, ambulance.y).ahead;
      if (ahead > world.ego.spec.length + ambulance.spec.rearOverhang) passed = true;
      if (!passed) assert.equal(world.ego.v, 0, "hold while the ambulance squeezes past");
      // The gap can close while waiting. Keep it blocked on green longer than
      // the deadlock timer, then check the driver can finish the same return.
      if (blockReturn && !blocker && !autopilot.snap.emergency) {
        alongside(world, autopilot.snap.routeProj.s);
        blocker = world.npcs.at(-1);
        blocker.frozen = 60;
      }
      if (blocker && world.npcs.includes(blocker)) {
        assert.equal(world.ego.v, 0, "wait for a gap even on green");
        if (autopilot.snap.intersection?.signal === "green") greenSince ??= world.t;
        if (greenSince && world.t - greenSince > 13) world.npcs.splice(world.npcs.indexOf(blocker), 1);
      }
      const change = autopilot.executing?.candidate.change;
      if (change?.offer === "return") {
        assert.ok(passed, "wait for the ambulance before returning");
        assertFields(change, { gap_ok: true, too_late: false });
        returned = true;
      }
      const margin = returned && passed ? 0.3 : 0.1;
      assert.equal(obbOverlap(world.ego.obb(), ambulance.obb(), margin), false, "clear while stopped and turning");
    },
    () => world._road.edge.id === vine.edge && world._road.s > 15,
  );
  assert.ok(passed && returned, "the ambulance passes and the car returns");
  if (blockReturn) assert.ok(greenSince, "a car alongside held the return on green");
  assert.equal(world._road.edge.id, vine.edge, "reached Vine Street");
  assert.ok(world._road.s > 15 && Math.abs(world._road.lateral) < 0.5, "settled in the exit lane");
  assert.equal(world.violations.failed_to_yield, 0);
  assert.equal(world.violations.collisions, 0);
  assert.equal(world.violations.red_lights_run, 0);
  assert.equal(world.violations.off_road_s, 0);
  assert.equal(world.violations.deadlock_overrides, 0);
}

await turnAfterYield(139.4, 7.3);
await turnAfterYield(142, 7.3, { early: true });
await turnAfterYield(142, 6.5, { early: true, blockReturn: true });

process.exit(0);
