// What the drive's voices are told to do (static/js/ui/audio-engine.js, audio-street.js, audio-road.js,
// audio-nature.js, audio-mix.js), in numbers: each garage car's gearbox and note, how loudly tyres roll,
// what passes by, who sings when, how the groups make room for each other, and which tone may sound.
//   node --experimental-default-type=module scripts/test_audio_voices.mjs
import { ENGINES, Drivetrain, engineLoad, engineOf, engineWave } from "../static/js/ui/audio-engine.js";
import { Band, CABIN, CueGate, Dial, GROUPS, LIMITER_TRIM, Loop, SNOW, Shots } from "../static/js/ui/audio-mix.js";
import { ceilingCurve, groupCut, groupGain, groupLevel } from "../static/js/ui/audio-mix.js";
import { birdFor, birdRate, cityHum, cricketLevel } from "../static/js/ui/audio-nature.js";
import { brakeRub, rolling } from "../static/js/ui/audio-road.js";
import { cityOf, falloff } from "../static/js/ui/audio-scene.js";
import { TRAFFIC_WAVES, VehicleVoice, trafficGear, trafficPitch } from "../static/js/ui/audio-street.js";
import { VEHICLE_MODELS } from "../static/js/sim/vehicle-models.js";
import { fakeAudio } from "./audio_test_helpers.mjs";
import assert from "./safe_assert.mjs";

const DT = 1 / 60;

// Every garage car has an engine of its own, and any other car the sedan's.
assert.equal(new Set(VEHICLE_MODELS.map((m) => engineOf(m.spec))).size, VEHICLE_MODELS.length);
for (const { id, spec } of VEHICLE_MODELS) assert.equal(engineOf(spec) === ENGINES[id], true, id);
assert.equal(engineOf({}) === ENGINES.sedan, true);

// Drive one: gently to 50 km/h, hold it, flat out, then brake to a stop.
function run(spec, plan, seconds) {
  const drive = new Drivetrain(engineOf(spec));
  let v = 0;
  const log = [];
  for (let i = 0; i < seconds / DT; i++) {
    const most = Math.min(spec.maxAccel, spec.power / spec.mass / Math.max(1, v)),
      ax = Math.min(plan(i * DT, v), most),
      now = Math.max(0, v + ax * DT);
    const load = engineLoad({ spec, v, ax: now > 0 ? ax : 0 });
    v = now;
    drive.step(DT, v, load, ax > 0 ? Math.max(0, load) : 0);
    log.push({ t: i * DT, v, gear: drive.gear, rpm: drive.rpm, load: drive.load });
  }
  return log;
}
for (const { id, spec } of VEHICLE_MODELS) {
  const e = ENGINES[id];
  const gentle = run(spec, (_, v) => Math.min(1.7, 13.9 - v), 20);
  const shifts = gentle.filter((s, i) => i && s.gear !== gentle[i - 1].gear);
  assert.ok(gentle.every((s) => s.rpm >= e.idle * 0.95 && s.rpm <= e.top));
  assert.ok(
    shifts.every((s, i) => s.gear === i + 2),
    `${id} goes up one gear at a time`,
  );
  assert.ok(gentle.at(-1).gear >= 4, `${id} holds 50 km/h in gear ${gentle.at(-1).gear}`);
  assert.ok(gentle.at(-1).rpm < 2300, `${id} holds 50 km/h at ${gentle.at(-1).rpm.toFixed(0)} rpm`);
  assert.ok(Math.max(...gentle.map((s) => s.rpm)) < e.shift[0] + 1300, `${id} is not revved out in traffic`);
  const hard = run(spec, () => 9, 12);
  assert.ok(Math.max(...hard.map((s) => s.rpm)) > e.shift[1] * 0.88, `${id} revs out when it is floored`);
  const stop = run(spec, (t, v) => (t < 8 ? Math.min(1.7, 13.9 - v) : v > 0 ? -3 : 0), 16);
  assert.equal(stop.at(-1).gear, 1);
  assert.ok(Math.abs(stop.at(-1).rpm - e.idle) < 40, `${id} settles to its idle`);
  // (coasting down through the gears, the note falls: it never climbs back by more than a little)
  const falling = stop.filter((s) => s.t > 9);
  let low = Infinity,
    rise = 0;
  for (const s of falling) {
    low = Math.min(low, s.rpm);
    rise = Math.max(rise, s.rpm - low);
  }
  assert.ok(rise < 350, `${id} rises ${rise.toFixed(0)} rpm as it slows`);
}
const { spec } = VEHICLE_MODELS[0];
const back = new Drivetrain(ENGINES.sedan);
for (let i = 0; i < 60; i++) back.step(DT, -2, 0.2);
assert.equal(back.gear, 1);
assert.equal(back.reverse, true);
back.step(NaN, NaN, NaN, NaN);
assert.ok(Number.isFinite(back.rpm));
// The pedal is heard before the car has moved.
const revved = new Drivetrain(ENGINES.sedan);
for (let i = 0; i < 30; i++) revved.step(DT, 0, 0, 1);
assert.ok(revved.rpm > ENGINES.sedan.idle * 1.5);
assert.ok(engineLoad({ spec, v: 15, ax: 0 }) > 0.02 && engineLoad({ spec, v: 15, ax: 0 }) < 0.3, "a cruise is light");
assert.ok(engineLoad({ spec, v: 15, ax: -4 }) < 0);
assert.ok(engineLoad({ spec, v: 10, ax: 9 }) === 1);
assert.ok(engineLoad({ spec, v: -2, ax: -1 }) > 0, "pulling backwards is pulling");

// An even engine's wave has only its firing note and that note's multiples; the uneven ones burble.
const strength = (wave, k) => Math.hypot(wave.real[k], wave.imag[k]);
const between = (id, n) => {
  const wave = engineWave(ENGINES[id], 0.5);
  let off = 0,
    on = 0;
  for (let k = 1; k <= 24; k++)
    if (k % n) off += strength(wave, k);
    else on += strength(wave, k);
  return off / on;
};
assert.ok(between("sport", 6) < 0.1 && between("sedan", 4) < 0.12, "smooth");
assert.ok(between("pickup", 8) > 0.35 && between("wagon", 4) > 0.35, "a burble");
for (const id of Object.keys(ENGINES)) {
  const top = (load) => {
    const wave = engineWave(ENGINES[id], load);
    let sum = 0;
    for (let k = 20; k <= 60; k++) sum += strength(wave, k);
    return sum;
  };
  assert.ok(top(1) > 3 * top(0), `${id} is brighter pulling than coasting`);
}

// Tyres: louder with speed, about half on snow; brakes rub only on the way to a stop.
assert.equal(rolling(0), 0);
assert.ok(rolling(14) > 2 * rolling(7) && rolling(14, "snow") < 0.6 * rolling(14));
assert.ok(rolling(1000) < 5 && rolling(NaN) === 0);
assert.ok(brakeRub(4, -3) > 0 && brakeRub(4, 0) === 0 && brakeRub(0, -3) === 0 && brakeRub(20, -3) === 0);

// Passing vehicles: half as loud at twice the distance, nothing past earshot; traffic keeps its gear.
assert.ok(Math.abs(falloff(10) / falloff(20) - 2) < 0.01);
assert.equal(falloff(95), 0);
assert.equal(falloff(Infinity), 0);
assert.equal(falloff(1), falloff(5));
let gear = 0,
  changes = 0;
for (let i = 0; i < 600; i++) {
  const next = trafficGear("petrol", 12.4 + 0.6 * Math.sin(i / 9), gear);
  if (next !== gear) changes++;
  gear = next;
}
assert.ok(changes <= 4, `a car holding its speed changed gear ${changes} times`);
assert.ok(trafficPitch("diesel", 0) * 120 < 700 && trafficPitch("electric", 10) > trafficPitch("electric", 5));

// A voice fades one vehicle out before it takes the next, and unplugs itself from an empty street.
const { Context, nodes } = fakeAudio();
const c = new Context(),
  out = c.createGain(),
  noise = c.createBufferSource();
const voice = new VehicleVoice(c, out, noise, (kind) => c.createPeriodicWave(...Object.values(TRAFFIC_WAVES[kind]())));
const heard = { vehicle: {}, source: { level: 1, engine: "petrol" }, serial: 1 };
Object.assign(heard, { distance: 20, pan: 0.4, closing: 10, speed: 12, level: 0.25 });
const made = nodes.length;
assert.equal(voice.awake, false);
voice.update(heard, 0, 0, 1);
assert.ok(voice.awake && voice.level.gain.value > 0 && voice.pan.pan.value === 0.4);
const coming = voice.osc.frequency.value;
voice.update({ ...heard, closing: -10 }, 0, 0, 1.1);
assert.ok(voice.osc.frequency.value < coming, "lower once it has passed");
const next = { ...heard, serial: 2, pan: -0.7, vehicle: {} };
voice.update(next, 0, 0, 1.2);
assert.ok(voice.level.gain.value === 0 && voice.pan.pan.value === 0.4, "the last one goes first");
voice.update(next, 0, 0, 1.5);
assert.ok(voice.level.gain.value > 0 && voice.pan.pan.value === -0.7);
voice.update({ vehicle: null, level: 0 }, 0, 0, 1.6);
voice.update({ vehicle: null, level: 0 }, 0, 0, 4);
assert.equal(voice.awake, false);
assert.equal(voice.end.out.length, 0, "an idle voice is unplugged");
assert.equal(nodes.length, made, "and none of that made a node");

// Birds by day and most at dawn, crickets on warm nights, crows and gulls where they live.
const coast = cityOf("kitsilano"),
  inland = cityOf("toronto");
assert.equal(birdRate(23, 1, "dry", 1), 0);
assert.ok(birdRate(6, 0.2, "dry", 1) > birdRate(13, 0, "dry", 1));
assert.ok(birdRate(13, 0, "snow", 1) < 0.3 * birdRate(13, 0, "dry", 1));
assert.ok(birdRate(13, 0, "dry", 1) <= 8, "a call every several seconds, no more");
const chorus = (city, weather = "dry") =>
  new Set(Array.from({ length: 200 }, (_, i) => birdFor(i / 200, city, weather, 0.5)));
assert.ok(chorus(coast).has("gull") && !chorus(inland).has("gull"));
assert.equal(chorus(inland, "snow").has("robin"), false, "no robins in the snow");
assert.equal(cricketLevel(13, 0, "dry", 1, coast), 0);
assert.ok(cricketLevel(23, 1, "dry", 1, coast) > cricketLevel(23, 1, "dry", 0, coast));
assert.equal(cricketLevel(23, 1, "snow", 1, coast) + cricketLevel(23, 1, "rain", 1, coast), 0);
assert.ok(cityHum(17, inland) > cityHum(4, inland) && cityHum(17, inland) > cityHum(17, cityOf("victoria")));
assert.equal(cityOf("constructor") === cityOf("nowhere"), true);

// The desk: the seat and the snow shut out the street; the voice ducks everything; nothing passes 0.97.
for (const group of ["street", "weather"]) {
  assert.ok(groupLevel(group, 1, 0) < 0.6 && groupCut(group, 1, 0) < 1500);
  assert.ok(groupLevel(group, 0, 1) < 1 && groupCut(group, 0, 1) < groupCut(group, 0, 0));
}
assert.equal(groupLevel("car", 0, 0), 1);
assert.ok(CABIN.car.level > CABIN.street.level && SNOW.street.level < SNOW.car.level);
for (const group of GROUPS) {
  assert.equal(groupGain(group, 0), 0);
  assert.ok(groupGain(group, 1, true) < 0.6);
  assert.ok(groupGain(group, 1, true, 1) <= groupGain(group, 1, true, 0));
}
const ceiling = ceilingCurve();
assert.ok(ceiling.every((v, i) => Math.abs(v) <= 0.97 && (!i || v >= ceiling[i - 1])));
assert.ok(LIMITER_TRIM > 0.4 && LIMITER_TRIM < 0.8);

// A dial writes only what can be heard.
const gain = c.createGain().gain;
gain.value = 0;
const dial = new Dial(gain);
dial.to(0.5, 0);
for (let i = 0; i < 100; i++) dial.to(0.5 + 0.001 * Math.sin(i), 0);
assert.equal(gain.writes, 1);
dial.to(NaN, 0);
assert.equal(gain.value, 0.5);
dial.to(0, 0);
assert.equal(gain.value, 0, "and always reaches silence");

// A band of noise is plugged in while it sounds, and out again once it has faded.
const band = new Band(c, noise, out, "bandpass", 900, 1);
band.to(0, 1);
assert.equal(band.level.out.length, 0);
band.to(0.2, 2);
band.to(0.3, 2.1);
assert.equal(band.level.out.length, 1);
band.to(0, 2.5);
assert.ok(band.level.out.length === 1 && band.level.gain.value === 0, "not before its fade");
band.to(0, 4);
assert.equal(band.level.out.length, 0);

// Shots: no more at once than there are channels, and the oldest makes way only near its end.
const buffer = { duration: 2 };
const shots = new Shots(c, out, 2);
c.currentTime = 10;
assert.ok(shots.play(buffer, 0.5) && shots.play(buffer, 0.5));
assert.equal(shots.play(buffer, 0.5), null, "both are busy");
assert.ok(shots.play(buffer, 0.5, { keep: Infinity }), "unless this one matters more");
c.currentTime = 12.5;
assert.ok(shots.play(buffer, 0.5));
assert.equal(shots.play(buffer, 0), null, "nothing is not played");

// A loop is made when it is first wanted and let go once it has been silent a while.
let makes = 0,
  finished = false;
const loop = new Loop(c, out, () => (finished ? { duration: 1, makes: ++makes } : null), 0.5);
loop.to(0.4, 0);
assert.equal(loop.source, null, "it waits while its sound is being made");
finished = true;
loop.to(0, 1);
assert.equal(makes, 0);
loop.to(0.4, 1);
loop.to(0.4, 2);
assert.equal(makes, 1);
loop.to(0, 3);
assert.ok(loop.source !== null);
loop.to(0, 9);
assert.equal(loop.source, null);

// Which tone may sound: each keeps its distance, and a lesser one waits for a greater.
const gate = new CueGate();
assert.equal(gate.allow("notice", 0), true);
assert.equal(gate.allow("notice", 5), false);
assert.equal(gate.allow("limitUp", 6), true);
assert.equal(gate.allow("limitDown", 8), false, "the two share one clock");
assert.equal(gate.allow("incident", 20), true);
assert.equal(gate.allow("notice", 20.5), false);
assert.equal(gate.allow("arrival", 20.6), true);
assert.equal(gate.allow("notice", 23), true);
assert.equal(gate.allow("klaxon", 100), false);

console.log("Engines, tyres, passing vehicles, birds, the desk and the tones passed.");
