import assert, { assertFields } from "./safe_assert.mjs";
import { MapData } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { stepWorld } from "../static/js/sim/step.js";
import { singleLanePack } from "./junction_fixtures.mjs";

function fixture(type = "stop") {
  const control = { id: type, type, s_line: 2, all_way: false, group: type === "signal" ? "A" : null };
  const pack = singleLanePack({
    bbox: [0, 0, 1, 1],
    extent: [-60, -60, 60, 60],
    nodes: { a: [-50, 0], b: [0, 0], c: [50, 0] },
    links: { before: ["a", "b"], controlled: ["b", "c", { control }] },
    road: { asphalt: [-4, 4], limit: 11.2 },
  });
  const map = new MapData(pack);
  const world = new World(map, { parked: 0, pedestrians: 0 });
  world.placeOnLane(map.lane("before", 0), 47.4);
  world.route = {
    project(x) {
      return { s: x + 50, distance: 0, heading: 0 };
    },
    headingAt() {
      return 0;
    },
    controls: [{ edge: "controlled", control, sRoute: 52 }],
  };
  return world;
}
function tick(world, dt = 1 / 60) {
  return stepWorld({ world, fleet: { step() {} }, autopilot: { enabled: false }, input: {} }, dt, world.t * 1000);
}

{
  const world = fixture();
  assert.equal(world.roadInfo().edge.id, "before");
  assert.equal(world.roadInfo().edge.control, undefined);
  for (let i = 0; i < 60; i++) tick(world);
  assertFields(world.egoStop, { controlId: "stop", completed: true });
  world.ego.v = 2;
  tick(world, 1);
  assert(world.ego.front[0] > 2);
  assert.equal(world.violations.stop_signs_run, 0);
}
{
  const world = fixture();
  tick(world);
  world.ego.v = 5;
  tick(world, 0.5);
  assert(world.ego.front[0] > 2);
  assert.equal(world.violations.stop_signs_run, 1);
  tick(world);
  assert.equal(world.violations.stop_signs_run, 1);
}
{
  const world = fixture();
  world.route = null;
  world.placeOnLane(world.map.lane("controlled", 0), 0.2);
  tick(world);
  assert.equal(world.egoStop.controlId, "stop");
}
for (const phase of ["red", "green"]) {
  const world = fixture("signal");
  world.phase = () => ({ A: phase });
  tick(world);
  world.ego.v = 5;
  tick(world, 0.5);
  tick(world);
  assert.equal(world.violations.red_lights_run, phase === "red" ? 1 : 0);
}
{
  const world = fixture();
  world.route.project = (x) => ({ s: x + 50, distance: 100, heading: 0 });
  for (let i = 0; i < 60; i++) tick(world);
  assert.equal(world.egoStop.controlId, null);
  world.ego.v = 5;
  tick(world, 0.5);
  assert.equal(world.violations.stop_signs_run, 0);
  // An active route elsewhere must also leave physical-lane traffic control in charge.
  world.placeOnLane(world.map.lane("controlled", 0), 0.2);
  tick(world);
  assert.equal(world.egoStop.controlId, "stop");
}
{
  const world = fixture();
  world.route.project = (x) => ({ s: x + 50, distance: 0, heading: Math.PI });
  for (let i = 0; i < 60; i++) tick(world);
  assert.equal(world.egoStop.controlId, null);
  world.ego.v = 5;
  tick(world, 0.5);
  assert.equal(world.violations.stop_signs_run, 0);
}
