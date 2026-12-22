// The title screen (ui/lab-title.js, title-view.js, title-backdrop.js): the line of cities against the map
// catalogue, what a returning player is offered, city links, and the borrowed camera going back.
// node --experimental-default-type=module scripts/test_title_screen.mjs
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "./safe_assert.mjs";

const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { PLACES } = await import("../static/js/lab/practice.js");
const { cityUrl, comeBack } = await import("../static/js/ui/lab-title.js");
const { TitleView, titleFraming } = await import("../static/js/ui/title-view.js");
const { backdropPoint, showDone } = await import("../static/js/ui/title-backdrop.js");
const { SKILLS } = await import("../static/js/ui/lab-library.js");

test("the line of cities has every bundled map once, west to east", () => {
  const maps = readFileSync(new URL("../jev/maps.py", import.meta.url), "utf8");
  const catalog = maps.slice(maps.indexOf("MAP_CATALOG = ("), maps.indexOf("\n)", maps.indexOf("MAP_CATALOG = (")));
  const ids = [...catalog.matchAll(/"id": "([a-z_]+)"/g)].map((m) => m[1]);
  assert.ok(ids.length >= 12);
  assert.deepEqual(PLACES.map((p) => p.id).sort(), ids.sort());
  const config = readFileSync(new URL("../jev/config.py", import.meta.url), "utf8");
  const west = (id) => {
    const at = config.match(new RegExp(`"${id}": \\((-[\\d.]+),`)) ?? config.match(/DEFAULT_BBOX[^=]*= \((-[\d.]+),/);
    return Number(at[1]);
  };
  const order = PLACES.map(({ id }) => west(id));
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
});

test("the library has a place for every challenge's skill", () => {
  assert.deepEqual([...new Set(CHALLENGES.map((c) => c.difficulty))].sort(), Object.keys(SKILLS).sort());
});

test("a returning player is offered what they left unfinished, then the next new one", () => {
  const [first, second, third] = CHALLENGES;
  const record = (c, completed, last_at = "2026-12-01T10:00:00Z") => ({
    [c.id]: { version: c.version || 1, attempts: 1, completed, best_score: completed ? 90 : null, last_at },
  });
  assert.equal(comeBack(CHALLENGES, {}), null);
  const unfinished = comeBack(CHALLENGES, { ...record(first, true), ...record(third, false) });
  assert.equal(unfinished.drive.id, third.id);
  assert.equal(unfinished.unfinished, true);
  assert.equal(unfinished.progress.completed, 1);
  const next = comeBack(CHALLENGES, record(first, true));
  assert.equal(next.drive.id, second.id);
  assert.equal(next.unfinished, false);
  assert.equal(comeBack(CHALLENGES, Object.assign({}, ...CHALLENGES.map((c) => record(c, true)))), null);
});

test("the line and the streets move in steps, not with every slice of work", () => {
  const values = new Map();
  let written = 0;
  const style = {
    getPropertyValue: (name) => values.get(name) ?? "",
    setProperty: (name, value) => {
      values.set(name, value);
      written++;
    },
  };
  let moved = 0;
  for (let slice = 0; slice <= 2000; slice++) moved += showDone({ style }, slice / 2000);
  assert.equal(moved, 101);
  assert.equal(written, 202);
  assert.deepEqual(
    [...values],
    [
      ["--done", "1"],
      ["--lit", "1"],
    ],
  );
  showDone({ style }, 0.07);
  assert.deepEqual(
    [...values],
    [
      ["--done", "0.07"],
      ["--lit", "0.04"],
    ],
  );
});

test("a city link keeps the conditions and the device, and drops what belongs to the old city", () => {
  const url = new URL(
    cityUrl(
      "halifax",
      "http://localhost:8322/?map=toronto&weather=rain&quality=low&challenge=amber&drive=rules&bbox=1,2,3,4#x",
    ),
  );
  assert.equal(url.searchParams.get("map"), "halifax");
  assert.equal(url.searchParams.get("weather"), "rain");
  assert.equal(url.searchParams.get("quality"), "low");
  for (const gone of ["challenge", "drive", "bbox"]) assert.equal(url.searchParams.has(gone), false, gone);
  assert.equal(url.hash, "");
});

// The parts of render/view.js the title borrows.
function fakeView({ aspect = 1.6, cameraMotion = true, mode = "chase" } = {}) {
  let orbit = { azimuth: 1, elevation: 0.5, distance: 12 };
  return {
    mode,
    cameraMotion,
    photoFov: null,
    snapCamera: true,
    camera: { aspect, view: null, updateProjectionMatrix() {} },
    orbit: {
      turntable: true,
      state: () => ({ ...orbit }),
      restore: (to) => {
        orbit = { azimuth: to.azimuth, elevation: to.elevation, distance: to.distance };
      },
      setTurntable(on) {
        this.turntable = on;
      },
    },
    setCamera(to) {
      this.mode = to;
    },
  };
}

test("the title borrows the camera and gives everything back", () => {
  let now = 0;
  const hidden = [];
  const view = fakeView();
  const title = new TitleView(view, { hide: (on) => hidden.push(on), now: () => now });
  title.set("title");
  title.update({});
  assert.equal(view.mode, "orbit");
  assert.ok(view.photoFov > 0 && view.camera.view.enabled);
  title.set("library"); // (further in, the camera stays where it is)
  assert.equal(view.mode, "orbit");
  title.set(null);
  assert.equal(view.mode, "chase");
  assert.equal(view.photoFov, null);
  assert.deepEqual(view.orbit.state(), { azimuth: 1, elevation: 0.5, distance: 12 });
  assert.equal(view.orbit.turntable, true);
  assert.deepEqual(hidden, [true, false]);
  // The picture slides back to the middle as the camera flies to the driving view.
  now += 200;
  title.update({});
  assert.ok(view.camera.view.offsetX < 0);
  now += 2000;
  title.update({});
  assert.equal(view.camera.view, null);
});

test("the drift draws about thirty pictures a second, and stops when it should", () => {
  let now = 0;
  const run = (options, gap, frames) => {
    const title = new TitleView(fakeView(options), { now: () => now });
    title.set("title");
    const due = [];
    for (let i = 0; i < frames; i++) {
      now += gap;
      due.push(title.due());
    }
    return { title, due };
  };
  const smooth = run({}, 16.7, 60).due;
  assert.equal(smooth.filter(Boolean).length, 30);
  assert.equal(smooth.includes(null), false);
  // A machine that takes a tenth of a second a picture gets a still one instead.
  assert.equal(run({}, 100, 30).due.at(-1), null);
  assert.equal(run({}, 16.7, 6000).due.at(-1), null); // (left alone)
  assert.equal(run({ cameraMotion: false }, 16.7, 3).due[0], null); // (reduced motion)
  const { title } = run({}, 16.7, 3);
  title.set("library");
  assert.equal(title.due(), null);
});

test("the car sits right of the words on a wide window and above them on a tall one", () => {
  const wide = titleFraming(1.6),
    tall = titleFraming(0.46, 0.35);
  assert.ok(wide.shift[0] < -0.1);
  assert.equal(tall.shift[0], 0);
  assert.ok(tall.shift[1] > 0.15);
  assert.ok(titleFraming(0.46, 0.2).shift[1] > tall.shift[1]); // (longer words push it further up)
});

test("the loading picture puts the map right of the words, near streets below far ones", () => {
  const extent = [-500, -500, 500, 500];
  const [middle] = backdropPoint(0, 0, extent, 1440, 900);
  assert.ok(middle > 720 && middle < 1200);
  const near = backdropPoint(0, -400, extent, 1440, 900),
    far = backdropPoint(0, 400, extent, 1440, 900);
  assert.ok(near[1] > far[1] && near[2] < far[2]);
  assert.equal(Math.round(backdropPoint(0, 0, extent, 390, 844)[0]), 195);
});
