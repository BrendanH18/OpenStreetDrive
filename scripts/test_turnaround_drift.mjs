// Server turn distances sum edge lengths. Rounded corners shorten the actual route, shifting a U-turn
// away from its dead end.
import assert, { assertFields } from "./safe_assert.mjs";
const { junctionPack } = await import("./junction_fixtures.mjs");
const { deadEnd } = await import("./straight_roads.mjs");
const { MapData } = await import("../static/js/map/mapdata.js");
const { Route } = await import("../static/js/map/route.js");
const { World } = await import("../static/js/sim/world.js");
const { driveStationaryTraffic } = await import("./drive_checks.mjs");
const { turnaroundStopS } = await import("../static/js/sim/turnaround.js");

const { map, END, LANE } = deadEnd();
const DRIFT = 15,
  GOAL_X = 15;
const polyline = [];
for (let x = 0; x <= END; x++) polyline.push([x, -LANE]);
for (let x = END; x >= GOAL_X; x--) polyline.push([x, LANE]);
// (the U-turn given DRIFT metres past where the polyline turns, as summed edge lengths put it after
// rounded corners earlier on a long route; another turn stays as it was given)
const data = {
  id: "r",
  polyline,
  edges: ["in", "out"],
  start_s: 0,
  goal_s: END - GOAL_X,
  turns: [
    { at_m: 20, dir: "right", street: "Dead End" },
    { at_m: END + DRIFT, dir: "uturn", street: "Dead End" },
  ],
};

{
  const route = new Route(data, map);
  const uturn = route.turns.find((t) => t.dir === "uturn");
  assert.ok(
    Math.abs(uturn.at_m - END) < LANE + 0.1,
    `the U-turn is where the polyline turns round (${uturn.at_m.toFixed(1)} m)`,
  );
  assert.equal(route.turns[0].at_m, 20, "other turns are as the router gave them");
  assert.equal(data.turns[1].at_m, END + DRIFT, "the route data is left as it was");
  assert.ok(turnaroundStopS(route, uturn) < END - 6, "the car stops to turn round well short of the dead end");
}
{
  // Cross the same junction on both legs. Only the middle edge boundary is the dead end.
  const half = END / 2;
  const split = new MapData(junctionPack(half, () => ({})));
  const route = new Route(
    {
      edges: ["w_in", "e_out", "e_in", "w_out"],
      polyline: polyline.map(([x, y]) => [x - half, y]),
      turns: [{ at_m: END + 8, dir: "left", street: "Side Street" }, data.turns[1]],
    },
    split,
  );
  assert.deepEqual(
    route.turnsAfter(END - 20).map(({ dir, at_m }) => [dir, at_m]),
    [
      ["uturn", END + LANE],
      ["left", END + 8],
    ],
    "navigation announces the relocated U-turn before the later turn",
  );
}
{
  // closed loop: Rules drives up to the dead end, turns round and drives back to its destination
  const world = new World(map, { parked: 0, pedestrians: 0 });
  Object.assign(world.ego, { x: 20, y: -LANE, psi: 0, v: 5, delta: 0 });
  world.route = new Route(data, map);
  world.destination = [GOAL_X, LANE];
  world._road = world.roadInfo();
  let turned = false;
  driveStationaryTraffic(world, 90, () => {
    if (world.turnaround) turned = true;
  });
  assert.ok(turned, "the car turns round");
  assert.ok(world.route === null, `arrived (car at ${world.ego.x.toFixed(1)}, ${world.ego.y.toFixed(1)})`);
  assertFields(world.violations, { collisions: 0, deadlock_overrides: 0, off_road_s: 0 });
}
console.log("A U-turn given past where the route's polyline turns is turned at the polyline's turn");
process.exit(0);
