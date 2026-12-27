// A driver who stopped before the call may already be at the look point beyond the line, with no room
// to pull over.
import assert from "node:assert/strict";
import { junctionPack, resample } from "./junction_fixtures.mjs";
import { MapData, joinLanes, cumulative } from "../static/js/map/mapdata.js";
import { auditEmergency } from "../static/js/sim/emergency-audit.js";
import { Route } from "../static/js/map/route.js";
import { World } from "../static/js/sim/world.js";
import { Vehicle, AMBULANCE } from "../static/js/sim/vehicle.js";

// West Street (residential, one 3.2 m lane each way) meets the wide North Street (secondary, 9 m of
// asphalt either side of its centre) at the origin; neither has a sign, so West Street gives way.
// The car comes from the west (travel +x, its lane at y = -1.6) and goes straight on.
const ARM = 150,
  HALF = 1.6;
function junction(stopAt = null) {
  const pack = junctionPack(ARM, (arm, id) => {
    if (arm === "n" || arm === "s") return { cls: "secondary", asphalt: [-9, 9] };
    if (stopAt !== null && id === "w_in")
      return { control: { type: "stop", id: "stop_w", s_line: stopAt, all_way: false } };
    return {};
  });
  return new MapData(pack);
}
let MAP = junction();
function straight() {
  const polyline = resample(joinLanes(MAP.lane("w_in", 0).pts, MAP.lane("e_out", 0).pts));
  return { id: "straight", polyline, edges: ["w_in", "e_out"], turns: [], start_s: 0, goal_s: 120 };
}

// The car's front `front` metres along its route at `v` m/s when an ambulance coming up behind it, in
// the other lane, calls on it.
function setup(front, v = 0) {
  const world = new World(MAP, { parked: 0, pedestrians: 0 });
  world.route = new Route(straight(), MAP);
  const FRONT = world.ego.spec.length - world.ego.spec.rearOverhang;
  Object.assign(world.ego, { x: front - ARM - FRONT, y: -HALF, psi: 0, v });
  const pts = [
    [-ARM, HALF],
    [ARM, HALF],
  ];
  const ev = Object.assign(new Vehicle(world.ego.x - 40, HALF, 0, 12, AMBULANCE), {
    id: "ambulance",
    kind: "ambulance",
    siren: true,
    path: { pts, cum: cumulative(pts), length: 2 * ARM, s: 0 },
  });
  ev.path.s = ev.x + ARM;
  world.npcs.push(ev);
  auditEmergency(world, world.roadInfo());
  return { world, ev, FRONT };
}
// (the car's front `front` metres along its route, stopped)
function moveTo(world, FRONT, front, t) {
  Object.assign(world.ego, { x: front - ARM - FRONT, v: 0 });
  world.t = t;
  auditEmergency(world, world.roadInfo());
}
// The ambulance's middle passes the car's middle 10 s after the call.
function pass(world, ev) {
  const middle = world.ego.spec.length / 2 - world.ego.spec.rearOverhang;
  for (const [t, ahead] of [
    [9.9, -0.1],
    [10, 0.1],
  ]) {
    ev.x = world.ego.x + middle + ahead - (ev.spec.length / 2 - ev.spec.rearOverhang);
    ev.path.s = ev.x + ARM;
    world.t = t;
    auditEmergency(world, world.roadInfo());
  }
}

const control = new Route(straight(), MAP).controls[0];
assert.deepEqual([control?.control.type, control?.control.rule], ["uncontrolled", "minor"], "West Street gives way");
const line = control.sRoute,
  peek = control.sPeek;
assert.ok(peek - line > 2, `it looks from ${(peek - line).toFixed(1)} m past its line`);
assert.ok(ARM - peek > 8.5, "where it looks from is outside the junction box the audit measures");

{
  // stopped between its line and where it looks from when the call comes
  const { world, ev } = setup((line + peek) / 2);
  pass(world, ev);
  assert.equal(world.violations.failed_to_yield, 0, "holding a give-way stop is yielding");
}
{
  // creeping up to where it looks from at 1.3 m/s, 1.5 m short of it, then stopping there (Winnipeg s1-1)
  const { world, ev, FRONT } = setup(peek - 1.5, 1.3);
  moveTo(world, FRONT, peek - 0.3, 2);
  pass(world, ev);
  assert.equal(world.violations.failed_to_yield, 0, "a crawl that stops where it looks from is yielding");
}
{
  // crawling at 2 m/s towards its line, a little further off than it could stop within 2 m of it at 1 m/s^2, with
  // less than a pull-over's 8 m before where it looks from: the car's plan stops it 1.6 m short of the line, more
  // gently than the audit's deceleration (Edmonton city s1-2, a crawl 4.7 m short that stopped 1.6 m short)
  const v = 2,
    far = v * 0.25 + (v * v) / 2 + 2 + 0.2;
  assert.ok(peek - line + far < 8, `${(peek - line + far).toFixed(1)} m from where it looks, under a pull-over's run`);
  const { world, ev, FRONT } = setup(line - far, v);
  moveTo(world, FRONT, line - 1.6, 3);
  pass(world, ev);
  assert.equal(world.violations.failed_to_yield, 0, "a crawl cut short by the junction that stops at its line yields");
}

{
  // stopped well short of the line: room to pull over
  const { world, ev } = setup(line - 30);
  pass(world, ev);
  assert.equal(world.violations.failed_to_yield, 1, "a stop with room to pull over is not a line stop");
}
{
  // 30 m back at 8 m/s when the call came: stopping at the junction later does not excuse it
  const { world, ev, FRONT } = setup(line - 30, 8);
  moveTo(world, FRONT, peek - 0.3, 5);
  pass(world, ev);
  assert.equal(world.violations.failed_to_yield, 1, "a stop made after the call was a chance to pull over");
}
{
  // stopped there, then backing off it before the ambulance passes (driving on would put its front in
  // the junction box, which the audit excuses on its own)
  const { world, ev, FRONT } = setup((line + peek) / 2);
  moveTo(world, FRONT, line - 3, 5);
  pass(world, ev);
  assert.equal(world.violations.failed_to_yield, 1, "leaving the stop ends the exception");
}

// A stop sign set back from its junction: 75 m along a 150 m street whose junction the car looks from at
// about 140 m. The street between the sign and where it looks from is room to pull over in.
MAP = junction(75);
const signed = new Route(straight(), MAP).controls[0];
assert.equal(signed.control.type, "stop");
assert.ok(
  signed.sPeek - signed.sRoute > 50,
  `${(signed.sPeek - signed.sRoute).toFixed(1)} m from its sign to where it looks`,
);
{
  // stopped in its lane halfway between the sign and the junction: it could have pulled over
  const { world, ev } = setup((signed.sRoute + signed.sPeek) / 2);
  pass(world, ev);
  assert.equal(world.violations.failed_to_yield, 1, "a stop mid-block is not a line stop");
}
{
  // stopped a few metres short of where it looks from, at the junction: as at a give-way line's look point
  const { world, ev } = setup(signed.sPeek - 3);
  pass(world, ev);
  assert.equal(world.violations.failed_to_yield, 0, "holding still where it looks from is yielding");
}
{
  // crawling mid-block 12.7 m short of where it looks from at 2.5 m/s, then rolling on to stop 7.7 m short of
  // it without pulling over: the crawl had room to pull over, so the later stop excuses nothing
  const { world, ev, FRONT } = setup(signed.sPeek - 12.7, 2.5);
  moveTo(world, FRONT, signed.sPeek - 7.7, 2);
  pass(world, ev);
  assert.equal(world.violations.failed_to_yield, 1, "a crawl mid-block that stops near the junction still fails");
}

// A crawl just over its stop line when the call comes, stopping between the line and where it looks from.
MAP = junction(136);
const near = new Route(straight(), MAP).controls[0];
assert.ok(near.sPeek - near.sRoute > 2 && near.sPeek - near.sRoute < 8, "the sign close to its junction");
{
  const { world, ev, FRONT } = setup(near.sRoute + 0.25, 1.3);
  moveTo(world, FRONT, near.sRoute + 1.8, 1.5);
  pass(world, ev);
  assert.equal(
    world.violations.failed_to_yield,
    0,
    "a crawl over the line that stops short of where it looks is yielding",
  );
}
process.exit(0);
