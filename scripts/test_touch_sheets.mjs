// The sheets of a small screen (ui/sheet.js, ui/hud-layout.js): how a drag follows the finger and closes one,
// what holds the drive while one is open, and that the stylesheets switch at the widths the scripts do.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CLOSE_PX,
  CLOSE_SHARE,
  FLICK_PX_MS,
  NARROW_SHEET,
  SLOP_PX,
  closesAt,
  dragOffset,
  dragToClose,
} from "../static/js/ui/sheet.js";
import { COMPACT_HUD, HUD_DEFAULTS, createStore, holdUnderSheets } from "../static/js/ui/hud-layout.js";

const css = (name) => readFileSync(new URL(`../static/css/${name}.css`, import.meta.url), "utf8");

// A sheet follows a finger down, and only leans when pulled up.
assert.equal(dragOffset(40), 40);
assert.ok(dragOffset(-80) < 0 && dragOffset(-80) > -20);
assert.equal(dragOffset(NaN), 0);

// It closes past a share of its height, or a fixed distance for a tall one, or at a flick.
assert.equal(closesAt(200 * CLOSE_SHARE + 1, 0, 200), true);
assert.equal(closesAt(200 * CLOSE_SHARE - 1, 0, 200), false);
assert.equal(closesAt(CLOSE_PX + 1, 0, 900), true);
assert.equal(closesAt(SLOP_PX + 4, FLICK_PX_MS, 900), true);
assert.equal(closesAt(SLOP_PX, 9, 900), false, "a tap is not a flick");
assert.equal(closesAt(-300, 9, 200), false, "a pull upwards never closes");

// The stylesheets change where the scripts do.
const flat = (text) => text.replace(/\s+/g, " ");
for (const name of ["hud", "touch", "replay"]) assert.ok(flat(css(name)).includes(`@media ${COMPACT_HUD} {`), name);
assert.ok(flat(css("touch")).includes(`@media ${NARROW_SHEET} {`));

// A sheet with a header to drag and a list that scrolls.
class Part extends EventTarget {
  constructor(kind) {
    super();
    this.kind = kind;
    this.dataset = {};
    this.style = { removeProperty: (name) => delete this.style[name] };
    this.offsetHeight = 400;
  }
  closest(selector) {
    return selector.split(", ").includes(this.kind) ? this : null;
  }
  getBoundingClientRect() {
    return { top: 100 };
  }
  setPointerCapture() {}
}
const sheet = new Part("sheet");
let closed = 0;
let small = true;
const letGo = dragToClose(sheet, { handle: ".head", close: () => closed++, enabled: () => small });
let clock = 0;
function send(type, x, y, target = new Part(".head"), id = 1) {
  clock += 100;
  const event = new Event(type);
  const now = clock;
  Object.defineProperties(event, { target: { value: target }, timeStamp: { value: now } });
  Object.assign(event, { button: 0, pointerId: id, clientX: x, clientY: y });
  sheet.dispatchEvent(event);
}
const drag = (dy, { dx = 0, target, end = "pointerup" } = {}) => {
  send("pointerdown", 50, 110, target);
  for (const share of [0.25, 0.5, 0.75, 1]) send("pointermove", 50 + dx * share, 110 + dy * share, target);
  const held = sheet.style.translate;
  send(end, 50 + dx, 110 + dy, target);
  return held;
};
assert.equal(drag(200), "0 200.0px");
assert.equal(closed, 1);
assert.equal(sheet.style.translate, undefined, "it lets go of the sheet");
assert.equal(sheet.dataset.dragging, undefined);
drag(60);
assert.equal(closed, 1, "a short, slow drag springs back");
drag(200, { end: "pointercancel" });
assert.equal(closed, 1, "a cancelled drag closes nothing");
drag(200, { dx: 400 });
assert.equal(closed, 1, "a slide sideways belongs to the tabs");
drag(200, { target: new Part("list") });
assert.equal(closed, 1, "a drag in the list scrolls it");
drag(200, { target: new Part("input") });
assert.equal(closed, 1);
// (a second finger does not take the drag over)
send("pointerdown", 50, 110);
send("pointermove", 50, 400, undefined, 2);
assert.equal(sheet.style.translate, undefined);
send("pointerup", 50, 110);
small = false;
drag(200);
assert.equal(closed, 1, "beside the road it is not a sheet");
small = true;
letGo();
drag(200);
assert.equal(closed, 1);

// A drive by hand waits under a sheet and goes on after it. The autopilot, and a drive already paused, are left alone.
const compact = { matches: true };
const store = createStore({ ...HUD_DEFAULTS, touch: true });
let driving = true;
const holds = [];
holdUnderSheets(store, { compact, byHand: () => driving, hold: (on) => holds.push(on) });
for (const sheetName of ["tools", "insights", "mapOverview", "settings", "keys"]) {
  store.set({ [sheetName]: true });
  store.set({ [sheetName]: false });
  assert.deepEqual(holds.splice(0), [true, false], sheetName);
}
store.set({ tools: true });
store.set({ settings: true });
store.set({ tools: false });
assert.deepEqual(holds.splice(0), [true], "one sheet over another is one wait");
store.set({ settings: false });
assert.deepEqual(holds.splice(0), [false]);
driving = false;
store.set({ tools: true });
store.set({ tools: false });
assert.deepEqual(holds, []);
driving = true;
compact.matches = false;
store.set({ insights: true });
store.set({ insights: false });
store.set({ touch: false });
compact.matches = true;
store.set({ tools: true });
assert.deepEqual(holds, [], "only by touch, and only where the sheet covers the pedals");

console.log("touch sheets ok");
