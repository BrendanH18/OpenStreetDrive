import { FIRST_STEPS, FirstDriveSteps, firstDrivePreference, holds, placeHint } from "../static/js/ui/first-drive.js";
import { KEY_WORDS, keyboardCaps } from "../static/js/ui/help-view.js";
import { SHORTCUT_KEYS } from "../static/js/ui/input.js";
import { BINDING_PRESETS, DEFAULT_BINDINGS } from "../static/js/ui/key-bindings.js";
import { test } from "./named_checks.mjs";
import assert from "./safe_assert.mjs";

const drive = (more = {}) => ({
  speed: 0,
  steer: 0,
  braking: false,
  autopilot: false,
  route: true,
  reviewing: false,
  recorded: 0,
  ...more,
});
// Holds a reading for `seconds` and returns the steps that finished.
const hold = (steps, now, seconds) => {
  const done = [];
  for (let tick = 0; tick < seconds * 10; tick++) done.push(...steps.watch(now, 0.1));
  return done;
};

test("a newcomer goes through the four steps in order, one at a time", () => {
  const steps = new FirstDriveSteps();
  assert.equal(steps.next(drive()), "go");
  assert.deepEqual(hold(steps, drive({ speed: 6 }), 4), []); // (rolling is not steering)
  assert.equal(steps.next(drive({ speed: 6 })), "go");
  assert.deepEqual(hold(steps, drive({ speed: 8, steer: 0.1 }), 1), ["go"]);
  assert.equal(steps.next(drive({ speed: 1 })), "autopilot"); // (nothing to brake for yet)
  assert.equal(steps.next(drive({ speed: 8 })), "brake");
  assert.deepEqual(hold(steps, drive({ speed: 2, braking: true }), 0.1), ["brake"]);
  assert.deepEqual(hold(steps, drive({ autopilot: true, speed: 5 }), 0.4), []);
  assert.deepEqual(hold(steps, drive({ autopilot: true, speed: 5 }), 0.5), ["autopilot"]);
  assert.equal(steps.next(drive({ autopilot: true, recorded: 5 })), null);
  assert.equal(steps.next(drive({ autopilot: true, recorded: 40 })), "rewind");
  assert.deepEqual(steps.watch(drive({ reviewing: true }), 0.1), ["rewind"]);
  assert.deepEqual(steps.left, []);
  assert.equal(steps.next(drive({ recorded: 40 })), null);
});

test("steering alone cannot finish the first hint until the car travels over 12 m", () => {
  const steps = new FirstDriveSteps();
  const steering = drive({ speed: 2, steer: 0.1 });
  assert.deepEqual(steps.watch(steering, 1), []);
  assert.equal(steps.next(steering), "go");
  assert.deepEqual(steps.watch(steering, 5), []); // exactly 12 m
  assert.deepEqual(steps.watch(steering, 0.1), ["go"]);
});

test("what is done unprompted, or while watching, is never asked for", () => {
  const steps = new FirstDriveSteps();
  hold(steps, drive({ autopilot: true, speed: 9, steer: 0.2 }), 5);
  assert.deepEqual(steps.left, ["go", "brake", "rewind"]); // (the autopilot's own steering is not the player's)
  assert.equal(steps.next(drive({ autopilot: true, recorded: 0 })), null);
  assert.equal(new FirstDriveSteps(FIRST_STEPS).next(drive({ recorded: 99 })), null);
});

test("coasting to a stop is not braking, and handing over needs a route", () => {
  const steps = new FirstDriveSteps(["go"]);
  hold(steps, drive({ speed: 9 }), 1);
  assert.deepEqual(hold(steps, drive({ speed: 0.2 }), 2), []);
  assert.equal(steps.next(drive({ speed: 1, route: false })), null);
});

test("a hint stays up while its step is being done, so it can say so", () => {
  assert.equal(holds("brake", drive({ speed: 1, braking: true })), true);
  assert.equal(holds("brake", drive({ autopilot: true })), false);
  assert.equal(holds("autopilot", drive({ autopilot: true, recorded: 40 })), true);
  assert.equal(holds("autopilot", drive({ route: false })), false);
  for (const more of [{ quiet: true }, { reviewing: true }])
    assert.equal(holds("autopilot", drive({ autopilot: true, ...more })), false);
  assert.equal(holds("go", drive()), false);
  assert.equal(holds(null, drive()), false);
});

test("what is remembered survives a reload, and nonsense in storage starts afresh", () => {
  const kept = new Map();
  const storage = {
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, v) => kept.set(k, v),
    removeItem: (k) => kept.delete(k),
  };
  firstDrivePreference(storage).write(["go", "brake"]);
  assert.deepEqual(new FirstDriveSteps(firstDrivePreference(storage).read()).left, ["autopilot", "rewind"]);
  for (const bad of ['{"a":1}', "null", '["fly"]', "7"]) {
    kept.set([...kept.keys()][0], bad);
    assert.deepEqual(firstDrivePreference(storage).read(), []);
  }
});

test("a hint stands beside its target, inside the window, with its pointer on it", () => {
  const view = { width: 1000, height: 800 },
    size = { width: 300, height: 90 };
  const low = placeHint({ left: 450, top: 700, width: 100, height: 60 }, size, view);
  assert.deepEqual(low, { left: 350, top: 598, above: true, arrow: 150 });
  const corner = placeHint({ left: 10, top: 10, width: 60, height: 30 }, size, view);
  assert.deepEqual(corner, { left: 12, top: 52, above: false, arrow: 28 });
  const right = placeHint({ left: 960, top: 740, width: 40, height: 40 }, size, view);
  assert.equal(right.left, 688);
  assert.equal(right.left + right.arrow <= 980, true);
  // It stands over the speed, and over a notice above that, rather than on them.
  const speed = { left: 400, right: 600, top: 630, bottom: 690 };
  const notice = { left: 380, right: 620, top: 590, bottom: 622 };
  const pedal = { left: 450, top: 700, width: 100, height: 60 };
  assert.equal(placeHint(pedal, size, view, 12, [speed]).top, 630 - size.height - 12);
  assert.equal(placeHint(pedal, size, view, 12, [notice, speed]).top, 590 - size.height - 12);
  assert.equal(placeHint(pedal, size, view, 12, [{ ...speed, left: 0, right: 300 }]).top, 598);
});

test("the drawn keyboard names every one-key shortcut, and marks the driving keys in use", () => {
  const letters = SHORTCUT_KEYS.filter((key) => key.length === 1 && !"/+=-_".includes(key));
  assert.deepEqual(Object.keys(KEY_WORDS).sort(), letters.sort());
  const caps = ({ rows, space, arrows }) => [...rows.flat(), space, ...arrows];
  const drawn = caps(keyboardCaps(DEFAULT_BINDINGS));
  assert.deepEqual(
    drawn.filter((cap) => cap.driving).map((cap) => `${cap.key}:${cap.words}`),
    [
      "w:Go",
      "a:Left",
      "s:Brake",
      "d:Right",
      " :Stop hard",
      "arrowup:Go",
      "arrowleft:Left",
      "arrowdown:Brake",
      "arrowright:Right",
    ],
  );
  for (const key of letters)
    assert.equal(
      drawn.some((cap) => cap.key === key && cap.words),
      true,
      key,
    );
  const arrows = caps(keyboardCaps(BINDING_PRESETS.arrows.bindings));
  assert.equal(arrows.find((cap) => cap.key === "w").driving, false);
});

process.exit(0);
