// The driving HUD's shared parts without a browser: the component classes later screens reuse, the
// toolbar's icons and names, tooltips, the speed dial, the full map's shape and the pilot's reason.
// node --experimental-default-type=module scripts/test_hud_components.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { overviewSize } from "../static/js/render/minimap.js";
import { decisionWhy } from "../static/js/ui/decision-why.js";
import { describe, dialShare, headline } from "../static/js/ui/hud.js";
import { tipKey, tipLabel, tipPlace } from "../static/js/ui/tooltip.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const html = read("static/index.html");
const app = read("static/css/app.css");
const docs = read("docs/reference/drive-coach-and-hud.md");
let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};

test("every shared component is styled in app.css and documented", () => {
  const section = docs.split("## Interface components")[1]?.split("\n## ")[0] ?? "";
  for (const name of [
    ".button",
    ".button.primary",
    ".button.quiet",
    ".icon-button",
    ".segmented",
    ".switch",
    ".slider",
    ".field",
    ".card",
    ".sheet",
    ".tab-strip",
    ".tooltip",
    ".list-row",
    "kbd",
  ]) {
    const selector = new RegExp(`(^|[\\s,(])${name.replaceAll(".", "\\.")}(?![\\w-])`, "m");
    assert.ok(selector.test(app), `app.css has no ${name}`);
    assert.ok(section.includes(`\`${name.replace("kbd", "<kbd>")}\``), `the reference page does not name ${name}`);
  }
});

const buttons = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attributes, body]) => ({
  id: attributes.match(/\bid="([^"]+)"/)?.[1],
  attributes,
  text: body
    .split(/<[^>]+>/)
    .join("")
    .trim(),
}));

test("every tool on the toolbar and the map has an icon, a name and a tooltip", () => {
  const tools = buttons.filter(({ attributes }) => /class="(tool|icon-button)\b/.test(attributes));
  const named = tools.filter(({ id }) => !id?.startsWith("compact-"));
  assert.ok(named.length >= 14, `${named.length} tools found`);
  for (const { id, attributes, text } of named) {
    assert.ok(/data-drive-icon="/.test(attributes), `${id} has no icon`);
    assert.ok(/\bdata-tip\b/.test(attributes), `${id} has no tooltip`);
    assert.ok(text || /aria-label="[^"]+"/.test(attributes), `${id} has no name`);
  }
});

test("every icon the page asks for is drawn", () => {
  const drawn = read("static/js/ui/drive-icons.js");
  const names = [...html.matchAll(/data-drive-icon="([^"]+)"/g)].flatMap(([, value]) => value.split(" "));
  assert.ok(names.length > 15);
  for (const name of names) assert.ok(new RegExp(`^\\s+"?${name}"?:`, "m").test(drawn), `no icon named ${name}`);
});

const control = ({ text = "", tip, key, ...attributes }) => ({
  dataset: { tip: tip ?? "", ...(key ? { tipKey: key } : {}) },
  getAttribute: (name) => attributes[name] ?? null,
  textContent: text,
});

test("a tooltip repeats the control's own name and its first shortcut", () => {
  assert.equal(tipLabel(control({ text: " Sound\n off " })), "Sound off");
  assert.equal(tipLabel(control({ text: "Chase", "aria-label": "Camera view: chase" })), "Camera view: chase");
  assert.equal(tipLabel(control({ tip: "Explore cities", "aria-label": "Kitsilano" })), "Explore cities");
  assert.equal(tipKey(control({ "aria-keyshortcuts": "? /" })), "?");
  assert.equal(tipKey(control({ "aria-keyshortcuts": "ArrowDown ArrowUp" })), "");
  assert.equal(tipKey(control({ key: "T", "aria-keyshortcuts": "Escape" })), "T");
  assert.equal(tipKey(control({})), "");
});

test("a tooltip stays inside the window and moves above a control at the bottom", () => {
  const view = { width: 400, height: 300 };
  const tip = { width: 100, height: 24 };
  assert.deepEqual(tipPlace({ left: 180, width: 40, top: 20, bottom: 54 }, tip, view), { left: 150, top: 62 });
  assert.deepEqual(tipPlace({ left: 0, width: 30, top: 20, bottom: 54 }, tip, view), { left: 8, top: 62 });
  assert.deepEqual(tipPlace({ left: 370, width: 30, top: 260, bottom: 290 }, tip, view), { left: 292, top: 228 });
});

test("the dial fills from 0 to 100 km/h in half steps and stops there", () => {
  assert.equal(dialShare(0), 0);
  assert.equal(dialShare(-3), 0);
  assert.equal(dialShare(Number.NaN), 0);
  assert.equal(dialShare(50 / 3.6), 50);
  assert.equal(dialShare(50.2 / 3.6), 50);
  assert.equal(dialShare(200), 100);
});

test("the full map takes the neighbourhood's shape inside its box", () => {
  assert.deepEqual(overviewSize([0, 0, 640, 560]), [640, 560]);
  assert.deepEqual(overviewSize([-500, -250, 500, 250]), [640, 320]);
  assert.deepEqual(overviewSize([0, 0, 1000, 1000]), [560, 560]);
  assert.deepEqual(overviewSize([0, 0, 9000, 300]), [640, 280]);
  assert.deepEqual(overviewSize([0, 0, 0, 0]), [560, 560]);
});

const lane = (id, kmh, reject, more = {}) => ({
  id: `keep_lane_${id}`,
  law: { kind: "lane", vTarget: kmh / 3.6 },
  ...(reject ? { reject } : { eligible: true }),
  ...more,
});
const why = (chosenId, candidates, motion = "drive") => decisionWhy({ motion, chosenId, candidates });

test("the pilot's headline says what it is doing now", () => {
  assert.equal(headline(lane("target", 30)), "Driving at 30 km/h");
  assert.equal(headline(lane("slow", 20)), "Slowing to 20 km/h");
  assert.equal(headline(lane("faster", 40)), "Speeding up to 40 km/h");
  assert.equal(
    headline({ id: "left_1_target", law: { vTarget: 30 / 3.6, offset: -1 } }),
    "Driving at 30 km/h, 1 m to the left",
  );
  assert.equal(headline({ id: "hard_brake" }), "Brake hard");
  assert.equal(describe(lane("slow", 20)), "Slow to 20 km/h");
});

test("the pilot's reason comes only from what the decision recorded", () => {
  const slow = lane("slow", 20);
  assert.equal(
    why(slow.id, [slow, lane("target", 30, "hits_pothole_too_fast"), lane("limit", 50, "hits_pothole_too_fast")]),
    "Going faster was ruled out: it hits a pothole too fast.",
  );
  assert.equal(
    why("keep_lane_stop", [lane("stop", 0), lane("target", 30, "collision")], "stop"),
    "Moving on was ruled out: it would hit something in the way.",
  );
  const limit = lane("target", 50);
  assert.equal(why(limit.id, [limit, slow]), "The way is clear at the speed limit.");
  // (one faster choice passed, so nothing ruled the speed out)
  assert.match(why(slow.id, [slow, lane("target", 30), lane("limit", 50, "collision")]), /^The limit allows more/);
  const line = { id: "stop_line", law: { kind: "lane", vTarget: 3, stopAtRoute: 40 } };
  assert.equal(why(line.id, [line, limit]), "");
  assert.equal(why("missing", [slow]), "");
  assert.equal(decisionWhy(null), "");
  // (a lane change is another place, not another speed)
  assert.equal(
    why(limit.id, [limit, lane("change", 60, "lane_change_gap", { change: { dir: "left" } })]),
    "The way is clear at the speed limit.",
  );
});

console.log(`hud components: ${passed} checks passed`);
process.exit(0);
