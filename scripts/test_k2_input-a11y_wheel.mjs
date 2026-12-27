import assert, { near } from "./safe_assert.mjs";
import { memoryStorage as memory } from "../static/tests/storage-fixtures.js";

const storage = memory();
globalThis.localStorage = storage;
const { map: store } = storage;
const unavailable = () => {
  throw new Error("Storage unavailable");
};
globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.querySelector = () => null;

const {
  PedalLearner,
  WheelInput,
  isWheel,
  pedalValue,
  savePedals,
  savedPedals,
  validPedals,
  wheelSettings,
  wheelSteer,
} = await import("../static/js/ui/wheel.js");

// Recognising wheels by name or USB id, and not pads.
for (const id of [
  "G29 Driving Force Racing Wheel (Vendor: 046d Product: c24f)",
  "Logitech G920 Driving Force Racing Wheel for Xbox One (Vendor: 046d Product: c262)",
  "046d-c266-Logitech G923",
  "Thrustmaster T300RS Racing wheel (Vendor: 044f Product: b66e)",
  "FANATEC CSL Elite Wheel Base",
  "Fanatec CSL DD",
  "MOZA R5",
  "Simagic Alpha",
  "Unknown device (Vendor: 044f Product: b66e)",
  "Unknown device (Vendor: 046d Product: c24f)",
])
  assert.equal(isWheel({ id }), true, id);
for (const id of [
  "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)",
  "Logitech Dual Action (Vendor: 046d Product: c216)",
  "DualSense Wireless Controller",
  "Thrustmaster Gamepad",
  "Racing Gamepad",
  "Fanatec CSL Pedals",
  "MOZA Racing Handbrake",
  "Simagic P1000 Pedals",
  "Unknown device (044f:0001)",
  "Unknown device (0eb7:0001)",
  "Unknown device (346e:0001)",
  "",
])
  assert.equal(isWheel({ id }), false, id);

// Steering: the lock reaches full steering, clamped beyond; a tiny dead zone; exact at the ends.
assert.equal(wheelSteer(0), 0);
assert.equal(wheelSteer(0.003), 0, "sensor noise reads centred");
near(wheelSteer(1, 900, 900), 1);
near(wheelSteer(-1, 900, 900), -1);
near(wheelSteer(0.5, 900, 900), (0.5 - 0.004) / 0.996);
assert.equal(wheelSteer(0.35, 900, 270), 1, "157° of a 900° wheel is past a 270° lock (135° each way)");
near(wheelSteer(0.1, 900, 270), Math.min(1, (((0.1 - 0.004) / 0.996) * 900) / 270));
assert.ok(wheelSteer(0.1, 900, 90) > wheelSteer(0.1, 900, 450), "a shorter lock steers quicker");
near(wheelSteer(0.5, 270, 900), (0.5 - 0.004) / 0.996, 1e-9);
assert.equal(wheelSteer(NaN), 0);
assert.equal(wheelSteer(7, 900, 270), 1);

// Pedal travel from a learned axis, whichever way it moves.
assert.equal(pedalValue([0, 1], { axis: 1, rest: 1, full: -1 }), 0);
near(pedalValue([0, 0], { axis: 1, rest: 1, full: -1 }), 0.5);
assert.equal(pedalValue([0, -1], { axis: 1, rest: 1, full: -1 }), 1);
assert.equal(pedalValue([0, 0.98], { axis: 1, rest: 1, full: -1 }), 0, "a resting pedal's noise reads 0");
assert.equal(pedalValue([0, 1], null), 0);
assert.equal(pedalValue([0, 1], { axis: 1, rest: 0.1, full: 0.2 }), 0, "a span too small to trust");

// Learning separate pedals: the accelerator first, then the brake.
const learner = new PedalLearner();
const rest = [0, 1, 1, 1];
learner.start(rest);
assert.equal(learner.sample([1, 1, 1, 1]), "throttle");
assert.equal(learner.sample(rest), "throttle", "full steering lock and back does not teach a pedal");
assert.equal(learner.sample([0, 1, -0.9, 1]), "throttle", "pressed: waiting for the release");
learner.sample([0, 1, -1, 1]);
assert.equal(learner.sample([0, 1, 0.95, 1]), "brake");
learner.sample([0, 1, 1, -1]);
assert.equal(learner.sample([0, 1, 1, 1]), "done");
assert.deepEqual(learner.result, { throttle: { axis: 2, rest: 1, full: -1 }, brake: { axis: 3, rest: 1, full: -1 } });
assert.ok(validPedals(learner.result));
// Combined pedals: one axis, the accelerator one way and the brake the other.
const combined = new PedalLearner();
combined.start([0, 0]);
combined.sample([0, -1]);
combined.sample([0, 0]);
combined.sample([0, -1]);
assert.equal(combined.sample([0, 0]), "brake", "the same direction again is not the brake");
combined.sample([0, 1]);
assert.equal(combined.sample([0, 0]), "done");
assert.equal(combined.result.throttle.axis, 1);
assert.equal(combined.result.brake.axis, 1);
near(pedalValue([0, -0.5], combined.result.throttle), 0.5);
assert.equal(pedalValue([0, -0.5], combined.result.brake), 0);
near(pedalValue([0, 0.5], combined.result.brake), 0.5);

// Saved per wheel, validated on load.
assert.equal(savePedals("wheel-a", learner.result), true);
assert.deepEqual(savedPedals("wheel-a"), learner.result);
assert.equal(savedPedals("wheel-b"), null);
assert.equal(savePedals("wheel-b", { throttle: { axis: 1 } }), false, "a broken set-up is not saved");
store.set("jev-wheel-pedals", "{not json");
assert.equal(savedPedals("wheel-a"), null, "a corrupt store reads as none");
store.delete("jev-wheel-pedals");
assert.deepEqual(wheelSettings(), { rotation: 900, lock: 270 });
store.set("jev-wheel-steering", JSON.stringify({ rotation: 33, lock: 450 }));
assert.deepEqual(wheelSettings(), { rotation: 900, lock: 450 }, "an unknown rotation falls back");

// The source: connects waiting for released pedals, steers, learns, uses the paddles, reports a loss.
let clock = 0;
const fired = [];
const events = [];
const axes = [0, 1, 1, 1];
const buttons = Array.from({ length: 12 }, () => ({ value: 0, pressed: false }));
const wheel = {
  id: "G29 Driving Force Racing Wheel (Vendor: 046d Product: c24f)",
  index: 0,
  mapping: "",
  connected: true,
  axes,
  buttons,
};
let pads = [wheel];
let blocked = false;
const source = new WheelInput({
  getPads: () => pads,
  actions: {
    signalLeft: () => fired.push("left"),
    signalRight: () => fired.push("right"),
    pause: () => fired.push("pause"),
  },
  blocked: () => blocked,
  onConnect: (_pad, info) => events.push(["connect", info.pedals]),
  onDisconnect: (_id, info) => events.push(["lost", info.driving]),
  now: () => clock,
});
source.setSteering({ rotation: 900, lock: 900 });
assert.equal(source.kind, "wheel");
assert.equal(source.poll().steer, 0);
assert.deepEqual(events[0], ["connect", false], "no pedals yet: the notice asks to set them up");
axes[0] = 0.5;
assert.ok(source.poll().steer > 0.49, "a wheel without pedals still steers");
assert.equal(source.state.throttle, 0);
// learn the pedals through the source
function cyclePedal(axis) {
  axes[axis] = -1;
  source.poll();
  axes[axis] = 1;
  source.poll();
}
const steps = [];
assert.equal(
  source.learnPedals((s) => steps.push(s)),
  true,
);
cyclePedal(2);
cyclePedal(3);
assert.deepEqual(steps, ["throttle", "brake", "done"]);
assert.ok(savedPedals(wheel.id), "the set-up is saved for this wheel");
source.poll();
axes[2] = 0;
clock = 100;
const driving = source.poll();
assert.ok(Math.abs(driving.throttle - 0.5) < 1e-9 && driving.brake === 0);
// the paddles
buttons[4] = { value: 1, pressed: true };
source.poll();
buttons[4] = { value: 0, pressed: false };
source.poll();
buttons[5] = { value: 1, pressed: true };
source.poll();
assert.deepEqual(fired, ["left", "right"]);
buttons[5] = { value: 0, pressed: false };
// blocked: nothing drives, and pedals held through it wait for a release
blocked = true;
assert.equal(source.poll().throttle, 0);
assert.ok(Math.abs(source.preview().throttle - 0.5) < 1e-9, "the controls test still reads the pedal");
blocked = false;
assert.equal(source.poll().throttle, 0, "a pedal held through a dialog waits");
axes[2] = 1;
source.poll();
axes[2] = 0;
assert.ok(source.poll().throttle > 0);
// Forget stops learning both before the first press and between pedals.
axes[2] = 1;
for (const between of [false, true]) {
  const heard = [];
  assert.equal(
    source.learnPedals((step) => heard.push(step)),
    true,
  );
  if (between) cyclePedal(2);
  assert.equal(source.clearPedals(), true);
  cyclePedal(2);
  cyclePedal(3);
  assert.deepEqual(heard, between ? ["throttle", "brake"] : ["throttle"], "no calibration callbacks after Forget");
  assert.equal(savedPedals(wheel.id), null, "forgotten pedals stay forgotten");
  assert.ok(source.poll().steer > 0, "steering resumes after cancellation");
}
// unplugged mid-drive: reported as driving
clock = 500;
pads = [];
source.poll();
assert.deepEqual(events.at(-1), ["lost", true]);
assert.equal(source.learnPedals(), false, "no wheel, nothing to learn");
assert.equal(source.clearPedals(), null, "no wheel, nothing to forget");

// A failed deletion leaves the saved mapping on disk but inactive on reconnect.
assert.ok(savePedals(wheel.id, learner.result));
pads = [wheel];
source.poll();
globalThis.localStorage = { ...storage, removeItem: unavailable };
assert.equal(source.clearPedals(), false);
globalThis.localStorage = storage;
pads = [];
source.poll();
pads = [wheel];
source.poll();
assert.deepEqual(events.at(-1), ["connect", false]);
assert.equal(source.clearPedals(), true);
assert.equal(savedPedals(wheel.id), null);

// A standard wheel must see each trigger released after connecting or forgetting a mapping.
for (const [index, pedal] of [
  [7, "throttle"],
  [6, "brake"],
]) {
  const pad = {
    id: "Racing Wheel (STANDARD GAMEPAD)",
    index: 2,
    mapping: "standard",
    connected: true,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })),
  };
  const std = new WheelInput({ getPads: () => [pad] });
  const trigger = pad.buttons[index];
  trigger.value = 0.6;
  for (const gate of ["connect", "forget"]) {
    if (gate === "forget") assert.equal(std.clearPedals(), true);
    for (let k = 0; k < 4; k++) assert.equal(std.poll()[pedal], 0, `${pedal} held through ${gate}`);
    trigger.value = 0;
    assert.equal(std.poll()[pedal], 0);
    trigger.value = 0.6;
    assert.equal(std.poll()[pedal], 0.6, `${pedal} works after release`);
  }
}

process.exit(0);
