import assert from "node:assert/strict";
import { test } from "node:test";
import { Element } from "./k3_you-vs-models_dom.mjs";

const { CATEGORIES, examine } = await import("../static/js/lab/examiner.js");
const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const { examinerSheet } = await import("../static/js/ui/road-test.js");

const test0 = ROAD_TESTS[0];
const arrived = {
  status: "arrived",
  parking: { result: "parked", within_kerb: true },
  collisions: 0,
  red_lights: 0,
  stop_signs: 0,
  failed_to_yield: 0,
  off_road_s: 0,
  resets: 0,
  incidents: [],
  config: { version: test0.version || 1 },
};
const event = (type, at_s = 1) => ({ type, at_s, at_m: 10, message: type });

test("A clean sheet shows its allowance to spare, every category clean, and the actions", (t) => {
  const node = examinerSheet(test0, arrived, () => new Element("li"));
  const sheet = examine(test0, arrived);
  assert.equal(sheet.pass, true);
  assert.match(node.textContent, new RegExp(`${sheet.max_demerits} demerits to spare`));
  assert.equal(node.one("examiner-clean").textContent, `Clean: ${Object.values(CATEGORIES).join(", ")}`);
  const meter = node.find((n) => n.tag === "meter");
  assert.equal(meter.attributes.value, 0);
  assert.equal(meter.attributes.max, sheet.max_demerits);
  assert.equal(typeof node.button("Copy sheet").listeners.click, "function");

  const classes = new Set();
  document.body.classList = { add: (name) => classes.add(name), remove: (name) => classes.delete(name) };
  globalThis.window = new EventTarget();
  const printed = [];
  window.print = () => printed.push(classes.has("print-examiner-sheet"));
  t.mock.method(globalThis, "setTimeout", () => {}); // Leave the fallback idle while testing afterprint.
  node.button("Print sheet").listeners.click();
  assert.deepEqual(printed, [true]);
  assert.ok(classes.has("print-examiner-sheet"));
  window.dispatchEvent(new Event("afterprint"));
  assert.equal(classes.has("print-examiner-sheet"), false);
});

test("Past the allowance the meter stops at its end and the sheet says by how much", () => {
  const report = {
    ...arrived,
    speeding_s: 9,
    close_following_s: 12,
    // (as scripts/test_5k_lab_examiner.mjs: repeated errors add up to three demerits each)
    incidents: Array.from({ length: 3 }, () => event("lane_position")).concat(
      Array.from({ length: 3 }, () => event("turn_no_signal")),
    ),
  };
  const sheet = examine(test0, report);
  assert.ok(sheet.demerits > sheet.max_demerits, String(sheet.demerits));
  const node = examinerSheet(test0, report, () => new Element("li"));
  assert.match(node.textContent, new RegExp(`${sheet.demerits - sheet.max_demerits} over the allowance`));
  assert.equal(node.find((n) => n.tag === "meter").attributes.value, sheet.max_demerits);
  // (the verdict is the examiner's)
  assert.equal(node.attributes["data-result"], sheet.pass ? "pass" : "fail");
});
