// The loading page (ui/loading.js): the place it names, its progress line and steps, the slow-start note, the
// hint for a failed start, the copyable report and how it leaves, with fake elements and timers; and the main.js
// messages and pieces of work it follows.
// node --experimental-default-type=module scripts/test_k2_hud-ui_loading.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  LOADING_STEPS,
  SLOW_START_MS,
  STREET_DONE,
  causesOf,
  followLoading,
  leaveLoading,
  loadingStep,
  placeLines,
  startupHint,
  slowNote,
  startupReport,
} from "../static/js/ui/loading.js";

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};

test("each loading message maps to its step, the longest matching start winning", () => {
  assert.equal(loadingStep("Checking simulator status…"), 1);
  assert.equal(loadingStep("Loading streets and traffic controls for Vancouver · Kitsilano…"), 2);
  assert.equal(loadingStep("Building 1,204 road segments…"), 3);
  assert.equal(loadingStep("Starting 3D graphics…"), 4);
  assert.equal(loadingStep("Building the neighbourhood…"), 5);
  assert.equal(loadingStep("Preparing the drive…"), 6);
  assert.equal(loadingStep("Loading map…"), 0);
  assert.equal(loadingStep(null), 0);
});

const main = readFileSync(new URL("../static/js/main.js", import.meta.url), "utf8");
test("main.js still says each step, so the page follows the real startup", () => {
  const said = [...main.matchAll(/loadingText\.textContent\s*=[^;]*?["`]([^"`$]+)/g)].map((m) => m[1]);
  for (const start of LOADING_STEPS)
    assert.ok(
      said.some((text) => text.startsWith(start)),
      `main.js no longer says "${start}…"`,
    );
});

test("the line reports every piece of the street as it is finished, in order, and never goes back", () => {
  const boot = main.slice(main.indexOf("export async function boot("));
  const reported = [...boot.matchAll(/\b(?:pause|progress)\(\s*"(\w+)"\s*\)/g)].map((match) => match[1]);
  assert.deepEqual(reported, Object.keys(STREET_DONE));
  const shares = [0, ...Object.values(STREET_DONE), 1];
  for (const [i, share] of shares.entries()) assert.ok(!i || share > shares[i - 1], `${reported[i - 1]} at ${share}`);
});

test("the page names the neighbourhood, and says so when there is no real map", () => {
  const map = { id: "mount_pleasant", label: "Mount Pleasant, Vancouver", city: "Vancouver" };
  const known = placeLines({ ...map, province: "British Columbia", description: "Main Street traffic." });
  assert.deepEqual(known, {
    name: "Mount Pleasant",
    where: "Vancouver, British Columbia",
    about: "Main Street traffic.",
  });
  assert.deepEqual(placeLines({ id: "custom", label: "Custom neighbourhood" }), {
    name: "Custom neighbourhood",
    where: "",
    about: "",
  });
  assert.equal(placeLines({ ...map, synthetic: true }).name, "Practice grid");
  assert.equal(placeLines(undefined).name, "");
  const html = readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  for (const line of Object.keys(known)) assert.ok(html.includes(`<p id="loading-${line}"`), line);
});

test("the page fades off the street's first picture, or goes at once for a script", () => {
  const make = () => {
    const streets = { drawn: 2, replaceChildren: () => (streets.drawn = 0) };
    return { hidden: false, dataset: {}, streets, querySelector: () => streets };
  };
  const slow = make();
  let gone = null;
  leaveLoading(slow, { wait: (fn) => (gone = fn) });
  assert.deepEqual([slow.hidden, "leaving" in slow.dataset, slow.streets.drawn], [false, true, 2]);
  gone();
  assert.deepEqual([slow.hidden, slow.streets.drawn], [true, 0], "its pictures are let go");
  const quick = make();
  leaveLoading(quick, { fade: false });
  assert.deepEqual([quick.hidden, quick.streets.drawn], [true, 0]);
});

const where = { href: "http://127.0.0.1:8322/?challenge=x&weather=rain" };

test("a graphics failure offers Low graphics, keeping the rest of the drive's address", () => {
  const error = new Error("3D graphics could not start. Check that WebGL is enabled in your browser.", {
    cause: new Error("WebGL context lost"),
  });
  const hint = startupHint(error, where);
  assert.equal(hint.label, "Try Low graphics");
  const url = new URL(hint.href, where.href);
  assert.equal(url.searchParams.get("quality"), "low");
  assert.equal(url.searchParams.get("weather"), "rain");
});

test("a lost server and an unknown challenge get their own hints; other errors none", () => {
  assert.match(startupHint(new TypeError("Failed to fetch"), where).text, /server/);
  // (nobody visiting the public demo has a server to look at)
  const demo = startupHint(new TypeError("Failed to fetch"), { href: "https://example.org/drive/" }, true).text;
  assert.ok(/connection/.test(demo) && !/server/.test(demo), demo);
  const lab = startupHint(new Error("Unknown challenge."), where);
  assert.equal(lab.href, "/");
  assert.equal(lab.label, "Open Drive Lab");
  assert.equal(startupHint(new Error("The map contains no drivable streets."), where), null);
  assert.equal(startupHint(null, where), null);
});

test("the copied report has the message, its causes, the page and the browser", () => {
  const error = new Error("outer", { cause: new Error("middle", { cause: "inner" }) });
  assert.deepEqual(causesOf(error), ["middle", "inner"]);
  const report = startupReport(error, { href: where.href, userAgent: "TestBrowser/1" }).split("\n");
  assert.deepEqual(report, [
    "Could not start the simulator: outer",
    "Cause: middle",
    "Cause: inner",
    `Page: ${where.href}`,
    "Browser: TestBrowser/1",
  ]);
  assert.equal(startupReport(undefined, { href: "", userAgent: "" }), "Could not start the simulator: loading failed");
});

test("the slow-start note names the step still running", () => {
  assert.equal(slowNote(2).split(".")[0], "Still loading streets (step 2 of 6)");
  assert.equal(slowNote(3).split(".")[0], "Still building (step 3 of 6)");
  assert.equal(slowNote(0).split(".")[0], "Still working");
  assert.match(slowNote(2), /slow connection/);
  assert.match(slowNote(3), /software graphics/);
});

test("following the message names the step and shows the slow note on time", () => {
  const text = { textContent: "Starting 3D graphics…" };
  const step = { textContent: "" };
  const slow = { hidden: true };
  let fire = null,
    delay = null,
    cleared = false;
  const stop = followLoading({
    text,
    step,
    slow,
    setTimer: (fn, ms) => {
      fire = fn;
      delay = ms;
      return 7;
    },
    clearTimer: (id) => {
      cleared = id === 7;
    },
  });
  assert.equal(step.textContent, `Step 4 of ${LOADING_STEPS.length}`);
  assert.equal(delay, SLOW_START_MS);
  fire();
  assert.equal(slow.hidden, false);
  assert.equal(
    slow.textContent,
    "Still starting 3D graphics (step 4 of 6). Large maps and software graphics can take a minute to start.",
  );
  stop();
  assert.equal(cleared, true);
  assert.equal(slow.hidden, true);
  assert.doesNotThrow(() => followLoading({})());
});

console.log(`${passed} passed`);
