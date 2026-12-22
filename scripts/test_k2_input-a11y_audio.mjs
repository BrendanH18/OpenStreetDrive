// Sound design (static/js/ui/audio-cues.js and drive-audio.js) against a fake Web Audio graph: wind,
// tyre squeal, the Doppler shift on the siren, the parking sensor and its gap, relay ticks panned to
// their side, the handover, arrival, shutter and test cues, the car volume, mono output, a pause that
// silences the world and not an arrival, and frames that make no new nodes. The engine, the street and
// the short sounds are in test_audio_voices.mjs, test_audio_scene.mjs and test_audio_bank.mjs.
//   node --experimental-default-type=module scripts/test_k2_input-a11y_audio.mjs
import assert from "node:assert/strict";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.hidden = false;
document.querySelector = () => null;

const cues = await import("../static/js/ui/audio-cues.js");
const { DriveAudio } = await import("../static/js/ui/drive-audio.js");
const { SoundScene, SOURCES } = await import("../static/js/ui/audio-scene.js");
const { fakeAudio, fakeButton, reaches } = await import("./audio_test_helpers.mjs");
const { RangeRate, dopplerRatio, indicatorPan, parkingInterval, rearGap, tyreSqueal, windGain } = cues;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

// Wind and squeal.
assert.equal(windGain(10), 0, "no wind under 36 km/h");
assert.ok(windGain(20) > 0 && windGain(30) > windGain(20) * 2, "wind grows faster than speed");
assert.ok(windGain(1000) <= 0.12);
assert.equal(tyreSqueal({ v: 10, slipping: 0, latAccel: 2, ax: 0 }), 0);
assert.ok(tyreSqueal({ v: 10, slipping: 0.6 }) > 0, "a slide squeals");
assert.ok(tyreSqueal({ v: 10, ax: -9 }) > 0, "hard braking squeals");
assert.equal(tyreSqueal({ v: 1, ax: -9 }), 0, "not at walking pace");
assert.ok(tyreSqueal({ slipping: 5, latAccel: 50 }) <= 0.16);
// Doppler and the range tracker.
assert.ok(dopplerRatio(-20) > 1 && dopplerRatio(20) < 1 && dopplerRatio(0) === 1);
assert.ok(dopplerRatio(-1e6) <= 1.19 && dopplerRatio(1e6) >= 0.84);
assert.equal(dopplerRatio(NaN), 1);
const range = new RangeRate(1);
range.update(200, 0);
assert.equal(range.update(180, 1), -20);
assert.equal(range.trend(), "approaching");
assert.equal(range.update(180, 1), -20, "the same moment (paused) keeps the rate");
range.update(200, 2);
assert.equal(range.trend(), "leaving");
range.update(100, 10);
assert.equal(range.rate, 0, "a long gap starts afresh");
range.update(Infinity, 11);
assert.equal(range.distance, null);
// The parking sensor.
assert.equal(parkingInterval(2.5), null);
assert.equal(parkingInterval(0.3), 0);
assert.ok(parkingInterval(0.6) < parkingInterval(1.5), "faster as the gap closes");
near(parkingInterval(1.8), 0.6);
assert.equal(parkingInterval(NaN), null);
const ego = { x: 0, y: 0, psi: 0, spec: { rearOverhang: 0.9, width: 1.9 } };
assert.equal(rearGap(ego, []), null);
near(rearGap(ego, [{ x: -2, y: 0 }]), 1.1, 1e-9);
assert.equal(rearGap(ego, [{ x: -2, y: 3 }]), null, "beside, not behind");
assert.equal(rearGap(ego, [{ x: 3, y: 0 }]), null, "ahead is not behind");
// a parked car behind, facing the same way: its front bumper is the nearest part
const parked = { x: -6, y: 0, psi: 0, spec: { length: 4.5, width: 1.9, rearOverhang: 0.9 } };
near(rearGap(ego, [parked]), 6 - 0.9 - (4.5 - 0.9), 1e-9);
assert.equal(rearGap(ego, [{ ...parked, x: -9 }]), null, "beyond the sensor's range");
// turned round, the car's own frame is used
near(rearGap({ ...ego, psi: Math.PI }, [{ x: 2, y: 0 }]), 1.1, 1e-9);
assert.equal(indicatorPan("left"), -0.6);
assert.equal(indicatorPan("right"), 0.6);
assert.equal(indicatorPan(null), 0);

// Against a fake device.
const { Context, nodes, count, played } = fakeAudio();
globalThis.window.AudioContext = Context;
const audio = new DriveAudio(fakeButton());
const toggles = [];
audio.onToggle = (on) => toggles.push(on);
await audio.toggle();
assert.deepEqual(toggles, [true], "the toggle callback hears sound going on");
const c = audio.context,
  { mix } = audio;
assert.ok(reaches(audio.engine.level, mix.car), "the engine is the car's");
for (const quiet of [audio.road.wind.level, audio.sensorTone.level])
  assert.equal(quiet.out.length, 0, "what makes no sound yet is unplugged");
const spec = { mass: 1600, power: 120000, maxAccel: 3.5, crr: 0.012, cdA: 0.7 };
const scene = new SoundScene();
// One frame, a sixtieth of a second on.
const frame = (ego, { weather = "dry", paused = false, hood = false, ...extra } = {}) => {
  c.currentTime += 1 / 60;
  audio.update(
    { spec, ...ego },
    weather,
    paused,
    hood,
    Object.assign(scene, { throttle: 0, rearGap: undefined }, extra),
  );
};

// The engine's note follows its speed; pulling brightens it; the view from the seat dulls the street.
for (let i = 0; i < 60; i++) frame({ v: 0 });
const idle = audio.engine.pull.osc.frequency.value;
near(idle, audio.drive.engine.idle / 120, 0.2);
for (let i = 0; i < 60; i++) frame({ v: 9, ax: 2 }, { throttle: 0.8 });
assert.ok(audio.engine.pull.osc.frequency.value > idle * 1.8, "it revs as the car pulls away");
const open = audio.engine.top.frequency.value,
  pulling = audio.engine.pull.mix.gain.value;
for (let i = 0; i < 60; i++) frame({ v: 9, ax: -0.3 });
assert.ok(
  audio.engine.top.frequency.value < open && audio.engine.pull.mix.gain.value < pulling / 2,
  "lifting off dulls it",
);
frame({ v: 30 });
const outside = { roar: audio.road.roar.level.gain.value, street: mix.ends.street.frequency.value };
assert.ok(audio.road.wind.level.gain.value > 0 && reaches(audio.road.wind.level, mix.car), "wind at speed");
frame({ v: 30 }, { hood: true });
assert.ok(
  audio.road.roar.level.gain.value < outside.roar && mix.ends.street.frequency.value < outside.street / 4,
  "the cabin muffles",
);
frame({ v: 10, slipping: 0.7 });
assert.ok(audio.road.squeal[0].level.gain.value > 0, "a slide squeals");
// The car's volume scales its group (on top of any duck), and leaves the rest alone.
audio.setAmbienceVolume(0.5);
frame({ v: 10 });
near(mix.car.gain.value, 0.25);
assert.equal(mix.street.gain.value, 1);
audio.setAmbienceVolume(1);
audio.setStreetVolume(0);
audio.setWeatherVolume(0.5);
frame({ v: 10 });
assert.equal(mix.street.gain.value, 0);
near(mix.weather.gain.value, 0.25);
audio.setStreetVolume(1);
audio.setWeatherVolume(1);
audio.setVoiceDuck(true);
frame({ v: 10 });
assert.ok(mix.car.gain.value <= 0.4 && mix.street.gain.value <= 0.4, "all of it drops under the voice");
audio.setVoiceDuck(false);
frame({ v: 10 });
// Mono folds everything to one channel before the limiter.
audio.setMono(true);
assert.equal(audio.master.channelCount, 1);
assert.equal(audio.master.channelCountMode, "explicit");
audio.setMono(false);
assert.equal(audio.master.channelCount, 2);
// The indicator ticks from its own side.
const last = () => {
  const channels = audio.shots.signals.channels;
  return channels.reduce((a, b) => (b.until > a.until ? b : a));
};
audio.tick("left");
assert.ok(last().pan.pan.value < 0 && reaches(last().pan, mix.signals), "the left indicator ticks on the left");
c.currentTime += 1;
audio.tock("right");
assert.ok(last().pan.pan.value > 0, "and clacks on the right for the right");

// The siren's pitch: higher approaching than receding, and it comes from its own side.
Object.assign(scene.siren, { distance: 150, pan: -0.5, kind: "ambulance" });
audio.siren(200, 0, false);
audio.siren(150, 1, false);
const approaching = audio.sirenTone.oscillator.frequency.value;
assert.equal(audio.sirenTone.pan.pan.value, -0.5);
audio.siren(Infinity, 2, false);
audio.siren(150, 4, false);
audio.siren(200, 5, false);
const leaving = audio.sirenTone.oscillator.frequency.value;
assert.ok(approaching > leaving, `approaching ${approaching} > leaving ${leaving}`);
audio.siren(Infinity, 6, false);
assert.equal(audio.sirenTone.level.gain.value, 0);

// The parking sensor: beeps by gap while reversing, a continuous tone close up, the reversing
// beeper without a sensor reading.
const back = (at, gap) => {
  c.currentTime = at;
  audio.update({ v: -1, spec }, "dry", false, false, Object.assign(scene, { rearGap: gap }));
};
c.currentTime = 9;
frame({ v: 0 });
let before = played();
back(10, 1.5);
assert.equal(played(), before + 1, "a beep");
assert.equal(audio.sensorGap, 1.5);
back(10.1, 1.5);
assert.equal(played(), before + 1, "not before its interval");
back(10.7, 1.5);
assert.equal(played(), before + 2, "after it");
back(10.8, 0.2);
assert.ok(audio.sensorTone.level.gain.value > 0, "a steady tone when very close");
assert.ok(reaches(audio.sensorTone.level, mix.signals), "the parking tone is a signal");
back(10.9, null);
assert.equal(audio.sensorTone.level.gain.value, 0);
assert.equal(audio.sensorGap, null, "nothing behind: the reversing beeper instead");
frame({ v: 2 }, { rearGap: 0.2 });
assert.equal(audio.sensorTone.level.gain.value, 0, "only while reversing");

// The cues: handover, arrival, shutter and the test sample.
c.currentTime = 20;
before = played();
assert.equal(audio.handover(true), true);
assert.equal(audio.handover(false), true, "each way has its own tone");
assert.equal(played(), before + 2);
assert.equal(audio.arrival(), true);
assert.equal(audio.notice(), false, "a notice waits for the arrival to ring out");
c.currentTime = 30;
assert.equal(audio.notice(), true);
c.currentTime = 34;
assert.equal(audio.notice(), false, "notices keep their distance from each other");
before = played();
audio.shutter();
assert.equal(played(), before + 1, "the shutter");
assert.equal(audio.test(), true);

// A steady drive in traffic makes nothing new: the same nodes, turned.
Object.assign(scene.vehicles[0], {
  vehicle: {},
  source: SOURCES.car,
  serial: 1,
  distance: 20,
  pan: 0.3,
  closing: 5,
  speed: 10,
  level: 0.3,
});
c.currentTime = 40;
for (let i = 0; i < 90; i++) frame({ v: 12 }, { weather: "rain" });
before = nodes.length;
for (let i = 0; i < 300; i++) {
  scene.vehicles[0].distance = 20 + i / 10;
  frame({ v: 12 + Math.sin(i / 20), ax: Math.cos(i / 20) }, { weather: "rain", throttle: 0.3 });
}
const birds = nodes.slice(before);
assert.ok(birds.length <= 3 && birds.every((n) => n.kind === "source"), `${birds.length} new nodes in five seconds`);
assert.ok(count("gain") + count("filter") + count("oscillator") + count("panner") < 140, "a bounded desk");

// A pause silences the world at once, and an arrival is heard all the same.
frame({ v: 12 }, { paused: true });
assert.equal(mix.world.gain.value, 0);
assert.ok(audio.activeGain > 0);
c.currentTime += 5;
before = played();
assert.equal(audio.arrival(true), true);
assert.equal(played(), before + 1, "the clean finish, under the report");
await new Promise((resolve) => setTimeout(resolve, 700));
assert.equal(c.state, "running", "the device waits for it to ring out");
frame({ v: 12 });
assert.equal(mix.world.gain.value, 1, "and the world comes back");
document.hidden = true;
document.dispatchEvent(new Event("visibilitychange"));
assert.equal(audio.master.gain.value, 0, "a hidden page is silent");
assert.equal(audio.arrival(), false);
document.hidden = false;
document.dispatchEvent(new Event("visibilitychange"));

await audio.toggle();
assert.equal(audio.test(), false, "no test sample with sound off");
assert.deepEqual(toggles, [true, false]);
back(100, 0.2);
assert.equal(audio.sensorTone.level.gain.value, 0, "sound off silences the tone");

console.log(
  "Engine, wind, squeal, cabin, Doppler, parking sensor, panned relay, cues, group volumes, pause and mono passed.",
);
process.exit(0);
