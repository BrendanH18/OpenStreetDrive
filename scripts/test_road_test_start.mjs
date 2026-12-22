// A road test starts and speaks like one (static/js/ui/road-test.js): the car waits on the start card until you
// press Start, pull away or resume, and the examiner's directions come up once each as subtitles, spoken with
// them, staying quiet while the game is paused.
// node --experimental-default-type=module scripts/test_road_test_start.mjs
import { test } from "node:test";
import assert from "./safe_assert.mjs";
import "./k3_you-vs-models_dom.mjs";

const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const { ExaminerPrompt, RoadTestStart } = await import("../static/js/ui/road-test.js");

const road = ROAD_TESTS[0];
const card = (best = null) => {
  const seen = { started: 0 };
  const start = new RoadTestStart(road, { length: 1742 }, { place: "Here", best, onStart: () => seen.started++ });
  return { start, seen };
};
const waiting = { paused: true, throttle: 0, finished: false };

test("The card says what the test asks and what you did before", () => {
  const { start } = card();
  const text = start.element.textContent;
  for (const words of [road.title, road.style, "1.7 km route", "demerits allowed", "Your examiner", "Start the test"])
    assert.ok(text.includes(words), words);
  assert.match(text, /The clock starts when you do\./);
  assert.match(card({ pass: true, demerits: 1 }).start.element.textContent, /Your best so far: pass, 1 demerit\./);
});

test("The test waits, then starts once: from the button, the pedal, resuming or finishing", () => {
  const { start, seen } = card();
  for (let i = 0; i < 5; i++) start.frame(waiting);
  assert.equal(seen.started, 0);
  start.button.listeners.click();
  start.button.listeners.click();
  start.frame({ ...waiting, throttle: 1 });
  assert.equal(seen.started, 1);
  for (const by of [{ throttle: 0.5 }, { paused: false }, { finished: true }]) {
    const other = card();
    other.start.frame({ ...waiting, ...by });
    assert.deepEqual([other.seen.started, other.start.waiting], [1, false]);
  }
});

// A straight street with one left turn near its end.
const route = {
  pts: [
    [0, 0],
    [200, 0],
    [200, 100],
  ],
  cum: [0, 200, 300],
  length: 300,
  steps: [],
  stops: [],
  turns: [],
};

test("Directions are said once each, shown for seven seconds, and never while paused", () => {
  const said = [];
  const prompt = new ExaminerPrompt(road, null, { say: (line) => said.push(line) });
  prompt.route = route;
  prompt.script = [{ from: 0, at: 0, s: 0, text: "Move off when you are ready." }];
  const world = { ego: { x: 5, y: 0 } };
  const away = { ego: { x: 5, y: 60 } };
  prompt.update(world, {}, 1000, { quiet: true });
  assert.deepEqual([said.length, prompt.subtitle.hidden], [0, true]);
  prompt.update(world, {}, 2000);
  assert.deepEqual([said.length, prompt.subtitle.hidden], [1, false]);
  assert.equal(prompt.subtitleText.textContent, prompt.text.textContent);
  prompt.update(world, {}, 3000);
  assert.equal(said.length, 1);
  prompt.update(world, {}, 9500);
  assert.equal(prompt.subtitle.hidden, true);
  prompt.update(away, {}, 10_000);
  assert.deepEqual([said.length, prompt.subtitle.hidden], [2, false]);
  assert.match(said[1], /^Return to the route/);
  // (the subtitle repeats the card's live region, so assistive technology hears each direction once)
  assert.equal(prompt.subtitle.attributes["aria-hidden"], "true");
  assert.equal(prompt.text.attributes["aria-live"], "polite");
});
