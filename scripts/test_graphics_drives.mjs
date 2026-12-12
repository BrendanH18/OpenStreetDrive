// Follow the real reference lanes with the ordinary Rules driver and seeded crowd.
// A fresh pack or simulation change may require new stills and clips.
import assert from "node:assert/strict";
import { setupScenario } from "../static/js/bench/runner.js";
import { driveLink } from "../static/js/lab/share.js";
import { stepWorld } from "../static/js/sim/step.js";
import { graphicsDrive } from "../static/js/ui/graphics-drive.js";
import { load } from "./drive_lab_maps.mjs";

const map = load("kitsilano");
assert.equal(graphicsDrive(new URLSearchParams("showcase=toString")), null);
const makeTurn = graphicsDrive(new URLSearchParams("showcase=turn"));
assert.throws(() => makeTurn({ lane: () => undefined }), /reference lane e297:0/);
const turn = makeTurn(map);
assert.equal(turn.scenario.route.turns[0].dir, "right");
assert.equal(turn.scenario.route.turns[0].street, "West Broadway");
const stop = graphicsDrive(new URLSearchParams("showcase=stop&time=night&weather=rain"))(map);
assert.equal(stop.hour, 22.5);
assert.equal(stop.weather, "rain");
assert.equal(graphicsDrive(new URLSearchParams("showcase=turn&weather=unknown"))(map).weather, "dry");
assert.equal(graphicsDrive(new URLSearchParams("showcase=crossing&time=night"))(map).hour, 22.5);
const shared = new URL(
  driveLink({ showcase: "crossing", time: "22:30", weather: "rain" }, "https://example.org/OpenStreetDrive/"),
);
assert.equal(shared.pathname, "/OpenStreetDrive/");
const sharedDrive = graphicsDrive(shared.searchParams)(map);
assert.equal(sharedDrive.scenario.traffic_seed, 116);
assert.equal(sharedDrive.weather, "rain");
assert.equal(sharedDrive.hour, 22.5);

for (const [weather, expectedBrake] of Object.entries({ dry: 512, rain: 407, fog: 621, snow: 727 })) {
  const params = new URLSearchParams({
    showcase: "crossing",
    weather,
    time: weather === "rain" ? "night" : "afternoon",
  });
  const replay = graphicsDrive(params)(map);
  assert.equal(replay.brain, "rules");
  assert.equal(replay.scenario.start.edge, "e149");
  assert.equal(replay.weather, weather);
  const run = setupScenario(map, replay.scenario, replay);
  const { world, autopilot } = run;
  const person = world.crowd.list.find((p) => p.id === "ped_7");
  assert.ok(person, "the reference pedestrian is missing");
  let entry, brake, clear;
  for (let frame = 1; frame <= 60 * 45 && autopilot.enabled; frame++) {
    stepWorld(run, 1 / 60, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    if (person.crossing?.marked === "x8523090445") entry ??= frame;
    if (entry && !person.crossing) clear ??= frame;
    if (world.ego.ax < -0.6) brake ??= frame;
  }
  console.log(weather, { entry, brake, clear });
  assert.ok(entry && entry <= brake && brake < clear, `${weather} crossing and braking sequence`);
  assert.equal(entry, 398, `${weather} pedestrian entry`);
  assert.equal(clear, weather === "rain" ? 1047 : 1076, `${weather} pedestrian clears`);
  assert.equal(brake, expectedBrake, `${weather} first tick below -0.6 m/s²`);
  assert.ok(!autopilot.enabled && world.violations.collisions === 0, `${weather} completed drive`);
}
console.log("Graphics reference drives passed.");
process.exit(0);
