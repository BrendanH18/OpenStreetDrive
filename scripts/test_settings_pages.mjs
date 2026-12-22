// The Settings sheet without a browser: its pages and tabs agree, every setting that has ever been saved or
// linked by id is still there, and the small rules its modules follow (ui/settings-sheet.js,
// ui/choice-group.js, ui/agents-page.js, ui/settings-search.js).
// node --experimental-default-type=module scripts/test_settings_pages.mjs
import { readFileSync } from "node:fs";
import { agentDefinitions } from "../static/js/brain/registry.js";
import { agentLine } from "../static/js/ui/agents-page.js";
import { nextChoice } from "../static/js/ui/choice-group.js";
import { splitSoundLevels } from "../static/js/ui/controls-settings.js";
import { SETTINGS_TABS } from "../static/js/ui/hud-layout.js";
import { searchSettings } from "../static/js/ui/settings-search.js";
import { pendingText } from "../static/js/ui/settings-sheet.js";
import assert from "./safe_assert.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = read("static/index.html");
const sheet = page.slice(page.indexOf('<section id="settings"'), page.indexOf('id="keys-help"'));
const all = (pattern, text = sheet) => [...text.matchAll(pattern)].map((match) => match[1]);

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};

test("every page has its row in the list, in the same order, under the same name", () => {
  const tabs = all(/data-settings-tab="([^"]+)"/g);
  assert.deepEqual(tabs, [...SETTINGS_TABS]);
  assert.deepEqual(all(/data-settings-panel="([^"]+)"/g), tabs);
  const names = all(/data-settings-tab="[^"]+"[^>]*>([^<]+)</g);
  const titles = all(/class="settings-page-title"[^>]*>([^<]+)</g);
  assert.equal(titles.length, tabs.length);
  // (Backup's own page also says it resets)
  names.forEach((name, i) => assert.ok(titles[i].startsWith(name), `${name} opens a page called ${titles[i]}`));
  for (const name of tabs)
    assert.ok(new RegExp(`id="settings-tab-${name}"[^>]*aria-controls="settings-panel-${name}"`).test(sheet), name);
});

// Every control the sheet had when it was one column (2026-12-20), and those added since. Links, checks, saved choices and other
// modules find them by these ids: moving one to another page is fine, renaming or losing one is not.
const KEPT = `settings-search settings-inspect settings-close weather time quality clock-rate traffic-density
  world-seed randomize-seed copy-drive-link share-drive-link device-check-link garage-random drive-volume
  gamepad-deadzone touch-setting letter-shortcuts left-handed-touch wipers camera-motion hud-theme hud-scale
  hud-surface hud-opacity speed-units clock-style show-inputs show-clock show-fps pause-veil-setting keep-awake
  focus-pause large-targets strong-focus notice-level notice-time notice-position caption-position caption-size
  voice-name voice-test voice-rate voice-volume voice-guidance voice-alerts turn-chime speed-limiter speed-steer
  adaptive-resolution prefs-export prefs-import prefs-import-file prefs-reset reset-hud-layout feature-switches-filter
  feature-switches-filter-clear feature-switches-all feature-switches-none feature-switches-reset
  feature-switches-apply restart-world`.split(/\s+/);

test("no setting has gone or changed its id", () => {
  const ids = all(/<(?:select|input|button|textarea|a)\b[^>]*?\bid="([^"]+)"/g);
  assert.deepEqual(
    KEPT.filter((id) => ids.filter((other) => other === id).length !== 1),
    [],
  );
});

test("each kind of setting built in script has one place on the page", () => {
  const slots = all(/data-settings-slot="([^"]+)"/g);
  assert.equal(new Set(slots).size, slots.length);
  const built = [
    ...all(/^ {6}(\w+): \[/gm, read("static/js/ui/controls-settings.js")),
    ...all(/^ {6}(\w+): \[/gm, read("static/js/ui/a11y-settings.js")),
    "monitor",
  ];
  assert.deepEqual([...slots].sort(), built.sort());
});

test("a list shown as a short row of buttons is short", () => {
  const rows = [...sheet.matchAll(/<select id="([^"]+)"[^>]*\bdata-choices\b[^>]*>(.*?)<\/select>/gs)];
  assert.ok(rows.length >= 8);
  for (const [, id, options] of rows) {
    const names = all(/<option[^>]*>([^<]+)</g, options);
    assert.ok(names.length >= 2 && names.length <= 4, `${id} has ${names.length} choices`);
    assert.ok(names.join("").length <= 34, `${id}: ${names.join(", ")}`);
  }
});

test("arrow keys move along a row of choices and round its ends", () => {
  assert.equal(nextChoice(0, 4, "ArrowRight"), 1);
  assert.equal(nextChoice(3, 4, "ArrowDown"), 0);
  assert.equal(nextChoice(0, 4, "ArrowLeft"), 3);
  assert.equal(nextChoice(2, 4, "Home"), 0);
  assert.equal(nextChoice(2, 4, "End"), 3);
  assert.equal(nextChoice(2, 4, "Tab"), -1);
  assert.equal(nextChoice(0, 0, "ArrowRight"), -1);
});

test("what waits for a new world is said in one sentence", () => {
  assert.equal(pendingText([]), "");
  assert.equal(pendingText([], 1), "Start a new world to apply 1 city life switch.");
  assert.equal(pendingText(["seed 7"]), "Start a new world to apply seed 7.");
  assert.equal(
    pendingText(["traffic Busy · 80", "seed 7"], 3),
    "Start a new world to apply traffic Busy · 80, seed 7 and 3 city life switches.",
  );
});

test("every driver in the list says what it is, and why it can't drive when it can't", () => {
  for (const definition of agentDefinitions()) {
    const { name, help } = agentLine(definition);
    assert.equal(name, definition.label);
    assert.ok(help.length > 20 && /\.$/.test(help), `${definition.id}: ${help}`);
  }
  assert.deepEqual(agentLine({ id: "x", label: "X", description: "Drives.", available: false, note: "needs a key" }), {
    name: "X",
    help: "Drives. Needs a key.",
  });
  assert.equal(agentLine({ id: "x", label: "X", available: false }).help, "Not ready.");
  assert.deepEqual(agentLine(undefined), {});
});

test("the search puts a setting's own name above another word for it", () => {
  const index = [
    { name: "Colour theme", detail: "" },
    { name: "Dark roads", detail: "" },
    { name: "Snowbanks", detail: "dark" },
  ];
  assert.deepEqual(
    searchSettings(index, "dark").map((entry) => entry.name),
    ["Dark roads", "Colour theme", "Snowbanks"],
  );
});

test("a saved engine and road volume, which once set the street and the weather too, still does the first time", () => {
  const key = (name) => `jev-fsd-ui-${name}-volume`;
  const open = (saved) => {
    const entries = new Map(Object.entries(saved));
    splitSoundLevels({ getItem: (k) => entries.get(k) ?? null, setItem: (k, v) => entries.set(k, v) });
    return ["ambience", "street", "weather"].map((name) => entries.get(key(name)));
  };
  assert.deepEqual(open({ [key("ambience")]: "0" }), ["0", "0", "0"], "turned off");
  assert.deepEqual(open({ [key("ambience")]: "40" }), ["40", "40", "40"], "turned down");
  assert.deepEqual(open({}), [undefined, "100", "100"], "never touched");
  assert.deepEqual(
    open({ [key("ambience")]: "0", [key("street")]: "100", [key("weather")]: "100" }),
    ["0", "100", "100"],
    "turned down since: each is its own",
  );
});

console.log(`${passed} passed`);
