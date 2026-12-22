// Audio mixing and cues (static/js/ui/drive-audio.js), photo-mode looks and guides (photo-mode.js),
// explorer grid keys (explorer.js), screen-reader readouts (announcer.js) and incident feedback
// (drive-assists.js), against a fake Web Audio graph.
//   node --experimental-default-type=module scripts/test_500_input-a11y_media.mjs
import assert from "node:assert/strict";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.hidden = false;
document.querySelector = () => null;

const { DriveAudio, MASTER_GAIN, SpeedingCue, perceivedGain, reversing } = await import(
  "../static/js/ui/drive-audio.js"
);
const { groupGain } = await import("../static/js/ui/audio-mix.js");
const { surfaceMix } = await import("../static/js/ui/audio-cues.js");
const { fakeAudio, fakeButton, reaches } = await import("./audio_test_helpers.mjs");
const { FOV_RANGE, GUIDES, LOOK_PRESETS, LOOK_RANGES, clampFov, matchPreset } = await import(
  "../static/js/ui/photo-mode.js"
);
const { gridMove } = await import("../static/js/ui/explorer.js");
const { statusReadout } = await import("../static/js/ui/announcer.js");
const { incidentFeedback } = await import("../static/js/ui/drive-assists.js");

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

// Perceptual volume, ducking, surfaces and the reversing test.
near(perceivedGain(0.5), 0.25);
assert.equal(perceivedGain(1), 1);
assert.equal(perceivedGain(2), 1);
assert.equal(perceivedGain(-1), 0);
assert.equal(perceivedGain(NaN), 0);
assert.equal(groupGain("car", 1, false, 0), 1);
near(groupGain("car", 1, false, 1), 0.5);
near(groupGain("car", 1, false, 5), 0.5);
assert.equal(groupGain("car", 1, false, undefined), 1);
assert.equal(groupGain("signals", 1, false, 1), 1, "a siren is itself a signal: it does not duck them");
assert.equal(surfaceMix("rain").wet, 1);
assert.equal(surfaceMix("snow").crunch, 1);
assert.ok(surfaceMix("snow").muffle < 1);
assert.deepEqual(surfaceMix("dry"), { wet: 0, muffle: 1, crunch: 0 });
assert.equal(reversing({ v: -1 }), true);
assert.equal(reversing({ v: -0.2 }), false);
assert.equal(reversing({ v: NaN }), false);

// The speeding chime sounds once per excursion over the limit and only by hand.
const cue = new SpeedingCue();
const limit = 50 / 3.6;
assert.equal(cue.check(limit * 1.05, limit), false, "5% over is tolerated");
assert.equal(cue.check(limit * 1.2, limit), true);
assert.equal(cue.check(limit * 1.3, limit), false, "once per excursion");
assert.equal(cue.check(limit * 1.02, limit), false, "still above the limit: not re-armed");
assert.equal(cue.check(limit * 0.9, limit), false);
assert.equal(cue.check(limit * 1.2, limit), true, "re-armed after dropping under");
assert.equal(new SpeedingCue().check(limit * 2, limit, false), false, "never under autopilot");
assert.equal(new SpeedingCue().check(3, 2), false, "at least 1 m/s over a low limit");
assert.equal(new SpeedingCue().check(20, undefined), false, "no limit, no chime");

// Against a fake device: the groups, the levels, ducking and the sounds a drive sets off.
const { Context, nodes, played } = fakeAudio();
globalThis.window.AudioContext = Context;
const soundButton = fakeButton();
const audio = new DriveAudio(soundButton);
assert.equal(nodes.length, 0, "nothing is made before sound is turned on");
await audio.toggle();
assert.equal(audio.enabled, true);
const c = audio.context;
const compressor = nodes.find((n) => n.kind === "compressor");
assert.ok(audio.master.out.includes(compressor) && reaches(compressor, c.destination), "master → limiter → output");
assert.ok(
  nodes.every((n) => n === c.destination || !n.out.includes(c.destination) || reaches(compressor, n)),
  "nothing gets round the limiter",
);
const { mix } = audio;
for (const group of ["car", "street", "weather"]) assert.ok(reaches(mix[group], mix.world), `${group} is the world's`);
assert.ok(mix.world.out.includes(audio.master) && mix.signals.out.includes(audio.master));
assert.ok(!reaches(mix.signals, mix.world), "the signals are heard while the world is paused");
assert.ok(reaches(audio.engine.level, mix.car), "the engine is the car's");
assert.equal(reaches(audio.sirenTone.level, mix.signals), false, "a siren that is not there is unplugged");
near(audio.activeGain, MASTER_GAIN);
audio.setVolume(0.5);
near(audio.activeGain, MASTER_GAIN / 4, 1e-9);
audio.setAlertVolume(0.5);
near(mix.signals.gain.value, 0.25);

// Ducking under a near siren; snow crunch; reversing beeps once per period.
const spec = { mass: 1600, power: 120000, maxAccel: 3.5, crr: 0.012, cdA: 0.7 };
audio.siren(10, 0, false);
assert.ok(reaches(audio.sirenTone.level, mix.signals), "the siren is a signal");
audio.update({ v: 10, spec }, "dry", false, false);
near(mix.car.gain.value, groupGain("car", 1, false, audio.sirenLevel));
assert.ok(mix.car.gain.value < 1);
audio.siren(Infinity, 0, false);
audio.update({ v: 10, spec }, "snow", false, false);
assert.ok(mix.car.gain.value > 0.9, "and it comes back");
assert.equal(audio.road.crunch.source, null, "the crunch is made in idle time, and waited for");
audio.bank.get("crunch");
audio.update({ v: 10, spec }, "snow", false, false);
assert.ok(audio.road.crunch.level.gain.value > 0, "snow crunches under the tyres");
audio.update({ v: 0, spec }, "dry", false, false);
let before = played();
audio.update({ v: -1, spec }, "dry", false, false);
assert.equal(played(), before + 1, "reversing starts the beeper");
audio.update({ v: -1, spec }, "dry", false, false);
assert.equal(played(), before + 1, "within one period it beeps once");
c.currentTime = 2;
audio.update({ v: -1, spec }, "dry", false, false);
assert.equal(played(), before + 2);
audio.update({ v: 1, spec }, "dry", false, false);
before = played();
assert.equal(audio.chime(), true);
assert.equal(played(), before + 1, "the speeding chime");
before = played();
audio.impact(1);
assert.equal(played(), before + 1, "a collision crashes");
const loudest = () => Math.max(...audio.shots.signals.channels.map((channel) => channel.level.gain.value));
const crash = loudest();
c.currentTime = 10;
for (const channel of audio.shots.signals.channels) channel.level.gain.value = 0;
audio.impact(0.35);
assert.ok(loudest() > 0 && loudest() < crash / 2, "a kerb strike is a smaller knock");

// Muting suspends the device after the fade; unmuting resumes it.
await audio.toggle();
assert.equal(audio.enabled, false);
await new Promise((resolve) => setTimeout(resolve, 700));
assert.equal(c.suspends, 1);
assert.equal(c.state, "suspended");
audio.update({ v: 0 }, "dry", false, false);
await new Promise((resolve) => setTimeout(resolve, 700));
assert.equal(c.suspends, 1, "per-frame updates do not suspend again");
await audio.toggle();
assert.equal(c.state, "running");
assert.equal(audio.enabled, true);

// The system stopping the device: resumed when possible, else the button offers to resume.
c.state = "interrupted";
c.onstatechange();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(c.state, "running");
assert.equal(audio.enabled, true);
c.refuse = true;
c.state = "interrupted";
c.onstatechange();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(audio.enabled, false);
assert.equal(soundButton.textContent, "Resume sound");
assert.equal(soundButton.attrs.get("aria-pressed"), "false");
c.refuse = false;
await audio.toggle();
assert.equal(audio.enabled, true, "the button resumes it");
await audio.toggle();

// Photo looks: every preset is inside the slider ranges and recognised again.
for (const [name, preset] of Object.entries(LOOK_PRESETS)) {
  for (const [key, value] of Object.entries(preset.look)) {
    assert.ok(value >= LOOK_RANGES[key].min && value <= LOOK_RANGES[key].max, `${name}.${key}`);
  }
  assert.equal(matchPreset(preset.look), name);
}
assert.equal(matchPreset({ exposure: 0.4, contrast: 0, saturation: 0, vignette: 0 }), null);
assert.equal(matchPreset({}), "natural", "missing grades read as neutral");
assert.equal(Object.keys(GUIDES)[0], "none");
assert.equal(clampFov(0), 0);
assert.equal(clampFov("auto"), 0);
assert.equal(clampFov(5), FOV_RANGE.min);
assert.equal(clampFov(140), FOV_RANGE.max);
assert.equal(clampFov(54.6), 55);

// Explorer grid keys over a 3 + 2 layout.
const rects = [
  [0, 0],
  [100, 0],
  [200, 0],
  [0, 100],
  [100, 100],
].map(([left, top]) => ({ left, top, width: 90, height: 90 }));
assert.equal(gridMove(rects, 0, "ArrowRight"), 1);
assert.equal(gridMove(rects, 2, "ArrowRight"), 3, "right wraps into the next row in reading order");
assert.equal(gridMove(rects, 4, "ArrowRight"), 4);
assert.equal(gridMove(rects, 0, "ArrowLeft"), 0);
assert.equal(gridMove(rects, 1, "ArrowDown"), 4);
assert.equal(gridMove(rects, 2, "ArrowDown"), 4, "down from a column with no card below goes to the nearest");
assert.equal(gridMove(rects, 3, "ArrowUp"), 0);
assert.equal(gridMove(rects, 0, "ArrowUp"), 0);
assert.equal(gridMove(rects, 2, "Home"), 0);
assert.equal(gridMove(rects, 0, "End"), 4);
assert.equal(gridMove(rects, 0, "Enter"), 0);
assert.equal(gridMove([], 0, "End"), 0);

// The spoken status.
assert.equal(
  statusReadout({
    speedMps: 15,
    limitMps: 50 / 3.6,
    driver: "MANUAL",
    navDistance: "120 m",
    navText: "Turn left onto W 4th Ave",
    conditions: "Touring sedan · 14:30 · Rain · 180 m sight",
  }),
  "54 kilometres per hour, limit 50, over the limit. Manual driving. 120 m, Turn left onto W 4th Ave. Touring sedan, 14:30, Rain, 180 m sight.",
);
assert.equal(
  statusReadout({ speedMps: -2, paused: true, driver: "AUTOPILOT · RULES" }),
  "7 kilometres per hour in reverse. Paused. AUTOPILOT · RULES.",
);
assert.equal(statusReadout({}), "No driving status yet.");

// Incident feedback: collisions shake harder than kerb strikes; other events give none.
const crashed = incidentFeedback({ type: "collision", kind: "parked_car" });
const kerb = incidentFeedback({ type: "kerb_strike" });
assert.equal(crashed.say, "Collision with parked car.");
assert.ok(crashed.rumble[0] > kerb.rumble[0] && crashed.buzz > kerb.buzz && crashed.impact > kerb.impact);
assert.equal(incidentFeedback({ type: "red_light" }), null);
assert.equal(incidentFeedback(null), null);

console.log(
  "Audio mixing and cues, photo looks and guides, explorer grid keys, status readout and incident feedback passed.",
);
process.exit(0);
