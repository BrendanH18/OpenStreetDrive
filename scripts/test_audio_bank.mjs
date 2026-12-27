import assert from "node:assert/strict";
import {
  BANK_RATE,
  MOTIFS,
  SOUNDS,
  SoundBank,
  noiseSamples,
  renderSound,
  wanderSamples,
} from "../static/js/ui/audio-bank.js";
import { CUES } from "../static/js/ui/audio-mix.js";
import { fakeAudio } from "./audio_test_helpers.mjs";

const peakOf = (x) => x.reduce((top, v) => Math.max(top, Math.abs(v)), 0);
// The power of `x` at `f` Hz (Goertzel).
function power(x, f) {
  const c = 2 * Math.cos((2 * Math.PI * f) / BANK_RATE);
  let a = 0,
    b = 0;
  for (const v of x) [a, b] = [v + c * a - b, a];
  return a * a + b * b - c * a * b;
}

const began = performance.now();
for (const [name, sound] of Object.entries(SOUNDS)) {
  const channels = renderSound(name);
  assert.equal(channels.length, sound.channels ?? 1, name);
  const top = Math.max(...channels.map(peakOf));
  assert.ok(Math.abs(top - 0.9) < 1e-3, `${name} peaks at ${top}`);
  for (const x of channels) {
    assert.ok(
      x.every((v) => Number.isFinite(v)),
      `${name} has a sample that is not a number`,
    );
    let steepest = 0;
    for (let i = 1; i < x.length; i++) steepest = Math.max(steepest, Math.abs(x[i] - x[i - 1]));
    if (sound.loop) assert.ok(Math.abs(x[0] - x.at(-1)) <= steepest, `${name} steps where it loops`);
    else {
      assert.ok(Math.abs(x[0]) < 0.02 && x.at(-1) === 0, `${name} starts at ${x[0]} and ends at ${x.at(-1)}`);
      const tail = x.subarray(x.length - 32);
      assert.ok(peakOf(tail) < 0.02, `${name} is cut off at ${peakOf(tail)}`);
    }
    assert.ok(steepest < 0.95, `${name} jumps by ${steepest}`);
  }
  assert.ok(sound.seconds <= 6, `${name} is ${sound.seconds} s long`);
}
const ms = performance.now() - began;
assert.ok(ms < 4000, `all of them took ${ms.toFixed(0)} ms`);

// The same sound is the same samples on every visit, and a loop's two sides differ.
const [left, right] = renderSound("rainRoof");
assert.deepEqual(renderSound("rainRoof")[0], left);
assert.ok(left.some((v, i) => Math.abs(v - right[i]) > 0.05));
assert.throws(() => renderSound("klaxon"), RangeError);
assert.throws(() => renderSound("constructor"), RangeError);

// Each rings where it should.
const ringsAt = (name, f) => {
  const [x] = renderSound(name),
    there = Math.max(...[-6, -3, 0, 3, 6].map((d) => power(x, f + d))),
    beside = Math.max(power(x, f * 0.9), power(x, f * 1.11));
  assert.ok(
    there > 8 * beside,
    `${name} is only ${(there / beside).toFixed(1)} times stronger at ${f} Hz than beside it`,
  );
};
ringsAt("notice", 440);
ringsAt("bike", 2090);
ringsAt("gong", 742);
ringsAt("crossing", 905);
ringsAt("reverse", 988);
// a horn is two notes a third apart
ringsAt("hornMid", 415);
ringsAt("hornMid", 523);

// The player's tones: one scale, none high or harsh, told apart by shape.
const PENTATONIC = [0, 2, 4, 7, 9]; // (steps above D)
for (const [name, notes] of Object.entries(MOTIFS)) {
  assert.ok(name in CUES, `${name} has no place in the queue of tones`);
  for (const [f, at, level] of notes) {
    const step = Math.round(12 * Math.log2(f / 293.66));
    assert.ok(PENTATONIC.includes(((step % 12) + 12) % 12), `${name}: ${f} Hz is off the scale`);
    assert.ok(f >= 290 && f <= 1200 && level <= 1 && at < 0.5, `${name}: ${f} Hz at ${at} s`);
  }
}
const pitches = (name) => MOTIFS[name].map(([f]) => f);
assert.ok(pitches("limitUp")[1] > pitches("limitUp")[0] && pitches("limitDown")[1] < pitches("limitDown")[0]);
assert.ok(pitches("autopilotOn")[1] > pitches("autopilotOn")[0]);
assert.ok(pitches("autopilotOff")[1] < pitches("autopilotOff")[0]);
assert.ok(Math.max(...pitches("incident")) < Math.min(...pitches("notice")), "trouble is the lowest");
assert.ok(MOTIFS.finish.length > MOTIFS.arrival.length, "a clean finish is fuller than an arrival");

// The noise is flat and its two sides share nothing; the wander is slow, bounded and seamless.
const [a, b] = noiseSamples(16000, 1);
for (const channel of [a, b]) {
  const meanSquare = channel.reduce((sum, v) => sum + v * v, 0) / channel.length;
  assert.ok(Math.abs(meanSquare - 1 / 3) < 0.03, `uniform noise power: ${meanSquare}`);
}
let together = 0;
for (let i = 0; i < a.length; i++) together += a[i] * b[i];
assert.ok(Math.abs(together / a.length) < 0.01);
const wander = wanderSamples(4000);
assert.ok(peakOf(wander) <= 1 && peakOf(wander) > 0.5);
for (let i = 0; i < wander.length; i++) assert.ok(Math.abs(wander[(i + 1) % wander.length] - wander[i]) < 0.01);

// A bank makes each buffer once, and can be warmed while the page is idle.
const { Context } = fakeAudio();
const bank = new SoundBank(new Context());
assert.equal(bank.get("tick"), bank.get("tick"));
bank.warm(["tick", "tock"]);
await new Promise((resolve) => setTimeout(resolve, 200));
assert.equal(bank.buffers.size, 2);
// One that can wait is made in slices, a channel at a time, and is the same sound.
let slices = 0;
globalThis.requestIdleCallback = (then) => setTimeout(then, 0, slices++);
bank.warm(["bike", "gong"]);
assert.equal(bank.ready("rainRoof"), null);
assert.equal(bank.ready("rainRoof"), null, "asked for twice, made once");
await new Promise((resolve) => setTimeout(resolve, 1000));
assert.equal(slices, 4);
assert.equal([...bank.buffers.keys()].join(), "tick,tock,rainRoof,bike,gong", "what is waited for goes first");
const roof = bank.ready("rainRoof");
assert.equal(roof.numberOfChannels, 2);
for (const [i, direct] of [left, right].entries()) {
  const warmed = roof.getChannelData(i);
  assert.equal(warmed.length, direct.length);
  assert.ok(
    warmed.every((v, j) => v === direct[j]),
    `rainRoof channel ${i} matches the direct render`,
  );
}
assert.equal(bank.get("rainRoof") === roof, true);
delete globalThis.requestIdleCallback;

console.log(`${Object.keys(SOUNDS).length} short sounds passed (made in ${ms.toFixed(0)} ms).`);
