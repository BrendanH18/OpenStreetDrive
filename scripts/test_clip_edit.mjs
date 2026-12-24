// Replay Studio edits use absolute recording times. No renderer or checkpoint data needed.
// node --experimental-default-type=module scripts/test_clip_edit.mjs
import {
  MAX_CLIP_SECONDS,
  MAX_SHOTS,
  MIN_SHOT_SECONDS,
  autoEdit,
  canAutoEdit,
  canSplit,
  createEdit,
  edgeTime,
  joinShot,
  setCameraAt,
  shotAt,
  splitShot,
  trimEdit,
} from "../static/js/ui/clip-edit.js";
import assert, { near, same } from "./safe_assert.mjs";

const range = ({ from, to }) => [from, to];
const cuts = ({ shots }) => shots.map(({ at, camera }) => [at, camera]);
const trim = (edit, edge, time) => trimEdit(edit, edge, time, 100, 160);

// The oldest checkpoint has rolled off. The last eight seconds still fit when opening at the end.
assert.deepEqual(range(createEdit(100, 160, 100)), [100, 108]);
assert.deepEqual(range(createEdit(100, 160, 160)), [152, 160]);
assert.deepEqual(range(createEdit(100, 102, 101)), [100, 102]);
const edit = createEdit(100, 160, 124);
assert.deepEqual(edit, { from: 120, to: 128, rate: 1, shots: [{ at: 120, camera: "chase" }] });
assert.deepEqual(range(trim(edit, "from", 0)), [128 - MAX_CLIP_SECONDS, 128]);
assert.deepEqual(range(trim(edit, "to", 999)), [120, 120 + MAX_CLIP_SECONDS]);
assert.deepEqual(range(trim(edit, "from", 130)), [128 - MIN_SHOT_SECONDS, 128]);
assert.deepEqual(range(trim(edit, "to", 110)), [120, 120 + MIN_SHOT_SECONDS]);
assert.deepEqual(range(trim(createEdit(100, 160, 106), "from", 98)), [100, 110]);
assert.deepEqual(range(trim(createEdit(100, 160, 154), "to", 166)), [150, 160]);
same(trim(edit, "from", NaN), edit);
same(trim(edit, "to", edit.to - 1e-12), edit);
const justThree = createEdit(100, 103 - 1e-12);
assert.equal(canAutoEdit(justThree), true);
assert.equal(autoEdit(justThree).shots.length, 2);
assert.equal(canAutoEdit(createEdit(100, 102.999)), false);

// A partial checkpoint and even a lone frame still have one well-defined pose.
for (const end of [100, 100.1, 100.5]) {
  const tiny = createEdit(100, end, 100);
  assert.deepEqual(range(tiny), [100, end]);
  same(trimEdit(tiny, "from", end, 100, end), tiny);
  same(trimEdit(tiny, "to", 100, 100, end), tiny);
  same(splitShot(tiny, 100.25), tiny);
  same(autoEdit(tiny), tiny);
  assert.equal(shotAt(tiny, end).progress, end === 100 ? 0 : 1);
}

// Splitting copies the current camera. Retain the previous version for undo.
const slow = Object.freeze({ ...edit, rate: 0.5, shots: Object.freeze(edit.shots.map(Object.freeze)) });
const split = splitShot(slow, 125);
assert.deepEqual(cuts(split), [
  [120, "chase"],
  [125, "chase"],
]);
const final = setCameraAt(split, 126, "sweep");
const three = setCameraAt(splitShot(final, 122), 122, "wheel");
assert.equal(three.rate, 0.5);
assert.deepEqual(cuts(three), [
  [120, "chase"],
  [122, "wheel"],
  [125, "sweep"],
]);
assert.deepEqual(cuts(split), [
  [120, "chase"],
  [125, "chase"],
]);
assert.deepEqual(cuts(slow), [[120, "chase"]]);
assert.deepEqual(shotAt(three, 122), { at: 122, to: 125, camera: "wheel", index: 1, progress: 0 });
assert.equal(shotAt(three, 122 - 1e-12).camera, "wheel");
assert.equal(shotAt(three, 122 - 1e-5).camera, "chase");
assert.equal(shotAt(three, 123.5).progress, 0.5);
assert.equal(shotAt(three, 119).progress, 0);
assert.equal(shotAt(three, 129).progress, 1);
assert.deepEqual(joinShot(three, 124), final);
const shifted = trim(three, "1", 123);
assert.equal(edgeTime(shifted, "1"), 123);
assert.equal(edgeTime(three, 1), 122);
assert.deepEqual(cuts(shifted), [
  [120, "chase"],
  [123, "wheel"],
  [125, "sweep"],
]);
assert.equal(edgeTime(trim(three, "1", 0), 1), 120.5);
assert.equal(edgeTime(trim(three, "1", 200), 1), 124.5);
assert.equal(edgeTime(trim(three, "2", 200), 2), 127.5);
same(trim(three, "2", 125), three);
assert.deepEqual(cuts(joinShot(three, 128)), [
  [120, "chase"],
  [122, "wheel"],
]);
same(joinShot(three, 121), three);
same(setCameraAt(three, 125, "sweep"), three);

for (const t of [119, 120, 120.49, 122, 124.51, 127.51, 128, 129]) {
  assert.equal(canSplit(three, t), false);
  same(splitShot(three, t), three);
}
let full = edit;
for (let i = 1; i < MAX_SHOTS; i++) full = splitShot(full, 120 + i * MIN_SHOT_SECONDS);
assert.equal(full.shots.length, 8);
assert.equal(canSplit(full, 127), false);
same(splitShot(full, 127), full);
const one = createEdit(42.3, 43.3);
assert.equal(canSplit(one, 42.8), true);
near(shotAt(splitShot(one, 42.8), 43.05).progress, 0.5);

// Extending an edge preserves every interior cut. A half-second remnant survives at either
// edge, but any less is absorbed by the adjacent camera.
assert.deepEqual(cuts(trim(three, "from", 115)), [
  [115, "chase"],
  [122, "wheel"],
  [125, "sweep"],
]);
assert.deepEqual(cuts(trim(three, "to", 135)), cuts(three));
assert.deepEqual(cuts(trim(three, "from", 121.5)), [
  [121.5, "chase"],
  [122, "wheel"],
  [125, "sweep"],
]);
assert.deepEqual(cuts(trim(three, "from", 121.51)), [
  [121.51, "wheel"],
  [125, "sweep"],
]);
assert.deepEqual(cuts(trim(three, "from", 122)), [
  [122, "wheel"],
  [125, "sweep"],
]);
assert.deepEqual(cuts(trim(three, "from", 126)), [[126, "sweep"]]);
assert.deepEqual(cuts(trim(three, "to", 125.5)), cuts(three));
assert.deepEqual(cuts(trim(three, "to", 125.49)), [
  [120, "chase"],
  [122, "wheel"],
]);
assert.deepEqual(cuts(trim(three, "to", 122)), [[120, "chase"]]);
assert.equal(trim(three, "to", 122).rate, 0.5);

const automatic = autoEdit(three);
assert.deepEqual(range(automatic), range(three));
assert.equal(automatic.rate, 0.5);
assert.deepEqual(cuts(automatic), [
  [120, "crane"],
  [123, "wheel"],
  [125, "sweep"],
]);
same(autoEdit(automatic), automatic);
assert.equal(autoEdit(createEdit(121.1, 126.1 - 1e-12)).shots.length, 3);
assert.deepEqual(cuts(autoEdit(trim(three, "to", 123))), [
  [120, "crane"],
  [121.5, "sweep"],
]);
assert.deepEqual(cuts(autoEdit(trim(three, "from", 126))), [[126, "chase"]]);
console.log("Replay Studio timeline, trims and camera cuts passed");
