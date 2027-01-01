// Follow the real reference lanes with the ordinary Rules driver and seeded crowd.
// A fresh pack or simulation change may require new stills and clips.
import assert, { assertFields } from "./safe_assert.mjs";
import { setupScenario } from "../static/js/bench/runner.js";
import { appUrl } from "../static/js/common.js";
import { driveLink } from "../static/js/lab/share.js";
import { WEATHER } from "../static/js/sim/weather.js";
import { TIME_PRESETS } from "../static/js/sim/world-clock.js";
import { graphicsDrive } from "../static/js/ui/graphics-drive.js";
import { SCENES, showcaseUrl } from "../static/js/ui/showcase-picker.js";
import { load } from "./drive_lab_maps.mjs";
import { advance } from "./drive_steps.mjs";

const map = load("kitsilano");
assert.equal(graphicsDrive(new URLSearchParams("showcase=toString")), null);
const makeTurn = graphicsDrive(new URLSearchParams("showcase=turn"));
assert.throws(() => makeTurn({ lane: () => undefined }), /reference lane e297:0/);
const turn = makeTurn(map);
assertFields(turn.scenario.route.turns[0], { dir: "right", street: "West Broadway" });
const stop = graphicsDrive(new URLSearchParams("showcase=stop&time=night&weather=rain"))(map);
assertFields(stop, { hour: 22.5, weather: "rain" });
assert.equal(graphicsDrive(new URLSearchParams("showcase=turn&weather=unknown"))(map).weather, "dry");
assert.equal(graphicsDrive(new URLSearchParams("showcase=crossing&time=night"))(map).hour, 22.5);
const shared = new URL(
  driveLink({ showcase: "crossing", time: "22:30", weather: "rain" }, "https://example.org/OpenStreetDrive/"),
);
assert.equal(shared.pathname, "/OpenStreetDrive/");
const sharedDrive = graphicsDrive(shared.searchParams)(map);
assert.equal(sharedDrive.scenario.traffic_seed, 116);
assertFields(sharedDrive, { weather: "rain", hour: 22.5 });

// A scene link keeps page settings, leaving behind anything that could select another drive.
const settings = { quality: "high", touch: "1", adaptive: "0", units: "mph", modules: "1", stats: "1", pseudo: "1" };
const current = new URLSearchParams({ ...settings, map: "toronto", challenge: "amber", replay: "1", time: "night" });
assert.deepEqual(SCENES.map(({ id }) => id).sort(), ["crossing", "stop", "turn"]);
for (const { id } of SCENES) {
  for (const weather of Object.keys(WEATHER)) {
    for (const [time, hour] of Object.entries(TIME_PRESETS)) {
      const url = new URL(showcaseUrl(id, weather, time, current));
      assert.deepEqual(Object.fromEntries(url.searchParams), { ...settings, showcase: id, weather, time });
      assertFields(graphicsDrive(url.searchParams)(map), { weather, hour });
      url.search = "";
      assert.equal(url.href, appUrl());
    }
  }
}

for (const [weather, expectedBrake, expectedClear] of [
  ["dry", 512, 1076],
  ["rain", 407, 1047],
  ["fog", 621, 1076],
  ["snow", 773, 1145],
]) {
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
  assert.ok(person !== undefined, "the reference pedestrian is missing");
  let entry, brake, clear;
  for (let frame = 1; frame <= 60 * 45 && autopilot.enabled; frame++) {
    await advance(run);
    if (person.crossing?.marked === "x8523090445") entry ??= frame;
    if (entry && !person.crossing) clear ??= frame;
    if (world.ego.ax < -0.6) brake ??= frame;
  }
  console.log(weather, { entry, brake, clear });
  assert.ok(entry && entry <= brake && brake < clear, `${weather} crossing and braking sequence`);
  assert.equal(entry, 398, `${weather} pedestrian entry`);
  assert.equal(clear, expectedClear, `${weather} pedestrian clears`);
  assert.equal(brake, expectedBrake, `${weather} first tick below -0.6 m/s²`);
  const arrival = run.events.find((e) => e.type === "arrived");
  assert.ok(!autopilot.enabled && arrival && !arrival.blocked_by, `${weather} reached the goal`);
  assert.equal(world.violations.collisions, 0, `${weather} collisions`);
}
process.exit(0);
