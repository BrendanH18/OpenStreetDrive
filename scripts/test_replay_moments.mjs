import "./k3_you-vs-models_dom.mjs";
import { DriveLab } from "../static/js/ui/lab.js";
import {
  checkpointAt,
  clockText,
  driverRuns,
  momentAt,
  momentStart,
  momentsOf,
  nextMoment,
  previousMoment,
  replayTrace,
} from "../static/js/ui/replay-moments.js";
import { test } from "./named_checks.mjs";
import assert from "./safe_assert.mjs";

// A speed every half second. `auto(i)` says when the autopilot drives.
const recording = (speeds, auto = () => false, start = 100) =>
  speeds.map((v, i) => ({
    t: start + i / 2,
    state: { world: { ego: { v } }, pilot: { enabled: auto(i) }, drive: { elapsed: 40 + i / 2 } },
  }));
const traceOf = (speeds, auto) => replayTrace(recording(speeds, auto));
const names = (moments) => moments.map((m) => `${m.kind} ${m.t} ${m.label}`);

test("a trace reads speed and driver from each checkpoint, and survives one that holds neither", () => {
  assert.deepEqual(replayTrace([...recording([-3], () => true), { t: 101, state: {} }]), [
    { t: 100, speed: 3, autopilot: true },
    { t: 101, speed: 0, autopilot: false },
  ]);
});

test("who was driving comes out as runs that meet", () => {
  assert.deepEqual(driverRuns(traceOf([5, 5, 5, 5, 5], (i) => i >= 2)), [
    { autopilot: false, from: 100, to: 101 },
    { autopilot: true, from: 101, to: 102 },
  ]);
});

test("hard braking, a handover and a long stop are moments; an ordinary stop is not", () => {
  const speeds = [10, 10, 7, 4, 1, 0, ...Array(20).fill(0), 2, 5];
  assert.deepEqual(names(momentsOf(traceOf(speeds, (i) => i < 2))), [
    "brake 100.5 Hard braking",
    "handover 101 You took over",
    "stop 102.5 Stopped for 11 s",
  ]);
  const gentle = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0, 0, 0, 1, 2];
  assert.deepEqual(names(momentsOf(traceOf(gentle))), []);
});

test("waiting at the start of the recording is not a stop", () => {
  assert.deepEqual(names(momentsOf(traceOf([...Array(30).fill(0), 3, 6]))), []);
});

test("incidents take their plain names, repeats join, and the braking beside one is part of it", () => {
  const trace = traceOf([10, 10, 6, 2, 0, 0, 3, 6, 9, 9, 9, 9, 9, 9, 9, 9]);
  const markers = [
    { t: 106, type: "failed_to_yield" },
    { t: 101, type: "collision" },
    { t: 101.4, type: "collision" },
    { t: 102.6, type: "collision" },
    { t: 104, type: "pothole_hit" },
  ];
  assert.deepEqual(names(momentsOf(trace, markers)), [
    "incident 101 Collision",
    "incident 104 Pothole hit",
    "incident 106 Failed to yield",
  ]);
  assert.equal(markers[0].t, 106); // (the recorder's own list keeps its order)
});

test("next and previous step from lead-in to lead-in and stop at the ends", () => {
  const moments = [
    { t: 110, lead: 3, label: "a" },
    { t: 120, lead: 2, label: "b" },
  ];
  assert.equal(nextMoment(moments, 100, 100).label, "a");
  assert.equal(nextMoment(moments, 107, 100).label, "b"); // (the lead-in to a: go on)
  assert.equal(nextMoment(moments, 118, 100), null);
  assert.equal(previousMoment(moments, 130, 100).label, "b");
  assert.equal(previousMoment(moments, 118.2, 100).label, "a"); // (b's lead-in has only just begun)
  assert.equal(previousMoment(moments, 107, 100), null);
  assert.equal(momentStart({ t: 101, lead: 3 }, 100), 100);
  assert.equal(momentAt(moments, 108).label, "a");
  assert.equal(momentAt(moments, 111.5), null);
});

test("a time lands between the checkpoints either side of it", () => {
  const trace = traceOf([1, 2, 3]);
  assert.deepEqual(checkpointAt(trace, 100.6), { index: 1, elapsed: 0.09999999999999432, alpha: 0.19999999999998863 });
  assert.deepEqual(checkpointAt(trace, 90), { index: 0, elapsed: 0, alpha: 0 });
  assert.deepEqual(checkpointAt(trace, 900), { index: 2, elapsed: 0, alpha: 0 });
  assert.deepEqual(checkpointAt([], 5), { index: 0, elapsed: 0, alpha: 0 });
  assert.equal(clockText(83.99), "1:23");
  assert.equal(clockText(-2), "0:00");
});

// The deck's own scrubbing, with stand-ins for what it draws on.
function deck(playing = false) {
  const frames = recording(Array(20).fill(5));
  return Object.assign(Object.create(DriveLab.prototype), {
    recorder: { frames, markers: [] },
    reviewing: true,
    playing,
    lastTick: 0,
    replayElapsed: 0,
    replayAlpha: 0,
    scrubTo: null,
    replay: {},
    slider: { value: 0, max: frames.length - 1, setAttribute() {} },
    branchCandidate: { replaceChildren() {} },
    tryCandidate: {},
    replayStatus: {},
    play: {},
    replayClock: {},
    replayMoment: {},
    timeline: { trace: replayTrace(frames), moments: [], zero: 60, held: false, show() {} },
    seeks: [],
    onSeek(index, continuous) {
      this.seeks.push([index, continuous]);
    },
  });
}

test("a drag restores at most one checkpoint a frame, and none while it stays between two", () => {
  const lab = deck();
  lab.timeline.held = true;
  lab.holdScrub(true);
  for (const t of [101, 103, 104.75]) lab.scrub(t);
  assert.deepEqual(lab.seeks, []);
  lab.update(lab.recorder, 10);
  assert.deepEqual(lab.seeks, [[9, false]]);
  assert.equal(lab.replayAlpha, 0.5);
  lab.scrub(104.9);
  lab.update(lab.recorder, 20);
  assert.equal(lab.seeks.length, 1);
  lab.scrub(105.1);
  lab.update(lab.recorder, 30);
  assert.deepEqual(lab.seeks.at(-1), [10, true]); // (the next one along carries on, camera and all)
  assert.equal(lab.replayClock.textContent, "0:45 / 0:49");
});

test("letting go lands on the last place dragged to, and playback goes on if it was playing", () => {
  const lab = deck(true);
  lab.timeline.held = true;
  lab.holdScrub(true);
  assert.equal(lab.playing, false);
  lab.scrub(102.25);
  lab.timeline.held = false;
  lab.holdScrub(false);
  const cursor = () => [lab.slider.value, lab.replayElapsed, lab.replayAlpha, lab.playing];
  assert.deepEqual(cursor(), [4, 0.25, 0.5, true]);
  lab.stepFrame(1);
  assert.deepEqual(lab.seeks.at(-1), [5, false]);
  assert.deepEqual(cursor(), [5, 0, 0, false]);
});

process.exit(0);
