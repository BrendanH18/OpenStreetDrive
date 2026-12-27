import {
  HOLD_FOREVER_MS,
  NOTICE_TIMES,
  filterLog,
  holdFor,
  isShouting,
  logFilename,
  logSummary,
  logText,
  sentenceCase,
  waitingLabel,
} from "../static/js/ui/notice-tools.js";
import {
  BACKUP_KIND,
  BACKUP_MAX_BYTES,
  PREFERENCE_PREFIX,
  backupNote,
  backupText,
  clearPreferences,
  collectPreferences,
  parseBackup,
  restorePreferences,
} from "../static/js/ui/prefs-backup.js";
import { SYNONYMS, searchSettings } from "../static/js/ui/settings-search.js";
import { test } from "./named_checks.mjs";
import assert, { assertFields } from "./safe_assert.mjs";
import { memoryStorage as memory } from "../static/tests/storage-fixtures.js";

test("the notice time keeps a notice as long, 2.5 times as long, or until dismissed", () => {
  assert.deepEqual([...NOTICE_TIMES], ["standard", "longer", "hold"]);
  assert.equal(holdFor(1900), 1900);
  assert.equal(holdFor(1900, "standard"), 1900);
  assert.equal(holdFor(1900, "longer"), 4750);
  assert.equal(holdFor(1900, "hold"), HOLD_FOREVER_MS);
  assert.equal(holdFor(NaN, "longer"), 0);
  assert.equal(holdFor(-5, "standard"), 0);
  // (a timer this long is one every browser accepts: under 2^31 ms)
  assert.equal(HOLD_FOREVER_MS < 2 ** 31, true);
});

test("a notice in capitals gets a sentence-case reading, and other text is unchanged", () => {
  assert.equal(isShouting("RAN A RED LIGHT"), true);
  assert.equal(isShouting("Ran a red light"), false);
  assert.equal(isShouting("OK"), false);
  assert.equal(sentenceCase("RAN A RED LIGHT"), "Ran a red light");
  assert.equal(sentenceCase("SPEEDING · 62 KM/H IN A 50"), "Speeding · 62 km/h in a 50");
  assert.equal(sentenceCase("STEERING WHEEL CONNECTED: PRESS A"), "Steering wheel connected: Press a");
  assert.equal(sentenceCase("JEV TIMED OUT. RULES TOOK OVER"), "JEV timed out. Rules took over");
  assert.equal(sentenceCase("Autopilot on"), "Autopilot on");
  assert.equal(sentenceCase("WHEEL CONNECTED · G29 Racing Wheel"), "Wheel connected · G29 Racing Wheel");
  assert.equal(sentenceCase(null), "");
});

test("the count of notices waiting shows as +N, to nine", () => {
  assert.equal(waitingLabel(0), "");
  assert.equal(waitingLabel(2), "+2");
  assert.equal(waitingLabel(14), "+9");
  assert.equal(waitingLabel(1.5), "");
  assert.equal(waitingLabel(undefined), "");
});

const LOG = [
  { t: 95, kind: "alert", text: "RAN A RED LIGHT", count: 1 },
  { t: 61, kind: "info", text: "Autopilot on", count: 3 },
  { t: 30, kind: "safety", text: "Pedestrian crossing ahead" },
  { t: 12, kind: "alert", text: "Speeding on Yew Street", count: 2 },
];

test("the log filter keeps the rows that hold every typed word", () => {
  const times = (query) => filterLog(LOG, query).map((e) => e.t);
  assert.deepEqual(times("red"), [95]);
  assert.deepEqual(times("LIGHT ran"), [95]);
  assert.deepEqual(times("yew speeding"), [12]);
  assert.deepEqual(times("red speeding"), []);
  assert.deepEqual(times("  "), [95, 61, 30, 12]);
  assert.deepEqual(times("tram"), []);
  assert.deepEqual(filterLog(null, "red"), []);
});

test("the log summary counts notices, alerts and safety notices with repeats", () => {
  assert.equal(logSummary(LOG), "7 notices · 3 alerts · 1 safety");
  assert.equal(logSummary([{ t: 1, kind: "info", text: "Autopilot on" }]), "1 notice");
  assert.equal(logSummary([{ t: 1, kind: "alert", text: "x" }]), "1 notice · 1 alert");
  assert.equal(logSummary([]), "");
});

test("the saved log is a text file, oldest first, with a dated name", () => {
  const lines = logText(LOG, "Notices · Kitsilano").split("\n");
  assert.equal(lines[0], "Notices · Kitsilano");
  assert.equal(lines[1], "0:12\talert\tSpeeding on Yew Street ×2");
  assert.equal(lines[4], "1:35\talert\tRan a red light");
  assert.equal(lines[5], "");
  assert.equal(logText([]), "Notices\n");
  assert.equal(
    logFilename("Vancouver · Kitsilano", new Date(2026, 11, 3, 15, 30)),
    "notices-vancouver-kitsilano-20261203-1530.txt",
  );
  assert.equal(logFilename("", new Date(2026, 0, 9, 7, 5)), "notices-drive-20260109-0705.txt");
});

const INDEX = [
  { name: "Speed units", detail: "Kilometres or miles per hour", tab: "controls" },
  { name: "Clock", detail: "24-hour or 12-hour times", tab: "controls" },
  { name: "Weather", detail: "Clear, rain, snow or fog", tab: "world" },
  { name: "HUD theme", detail: "Dark, light, system or by the time of day", tab: "controls" },
  { name: "Sound captions", detail: "Words for the sounds that matter", tab: "controls" },
  { name: "Vehicle", detail: "The car you drive", tab: "garage" },
  { name: "Notice time", detail: "How long a notice stays on screen", tab: "controls" },
  { name: "Time of day", detail: "The hour the drive starts", tab: "world" },
];
const names = (query, limit) => searchSettings(INDEX, query, limit).map((e) => e.name);

test("the settings search finds a setting by its name, its description and its tab", () => {
  assert.deepEqual(names("speed"), ["Speed units"]);
  assert.deepEqual(names("12-hour"), ["Clock"]);
  assert.deepEqual(names("garage"), ["Vehicle"]);
  assert.deepEqual(names(""), []);
  assert.deepEqual(names("tram"), []);
  assert.deepEqual(searchSettings(null, "speed"), []);
});

test("a word in the name ranks above one in the description, and every word must match", () => {
  // ("time" is in two names and two descriptions)
  assert.deepEqual(names("time"), ["Time of day", "Notice time", "Clock", "HUD theme"]);
  assert.deepEqual(names("time notice"), ["Notice time"]);
  assert.deepEqual(names("time", 1), ["Time of day"]);
});

test("everyday words find settings whose labels use other words", () => {
  assert.deepEqual(names("mph"), ["Speed units"]);
  assert.deepEqual(names("snow"), ["Weather"]);
  assert.deepEqual(names("subtitles"), ["Sound captions"]);
  assert.deepEqual(names("dark"), ["HUD theme"]);
  assert.equal(names("car")[0], "Vehicle");
  assert.equal(typeof SYNONYMS.fps, "string");
});

const STORED = {
  [`${PREFERENCE_PREFIX}speed-units`]: '"mph"',
  [`${PREFERENCE_PREFIX}hud-theme`]: '"light"',
  [`${PREFERENCE_PREFIX}odometer-m`]: "12345",
  [`${PREFERENCE_PREFIX}damaged`]: "{not json",
  "other-site-key": '"kept"',
};

test("a settings backup holds every readable choice of the app and nothing else", () => {
  const values = collectPreferences(memory(STORED));
  assert.deepEqual(values, { "hud-theme": "light", "speed-units": "mph" });
  assert.equal(backupNote(values), "2 saved choices on this device");
  assert.equal(backupNote({ a: 1 }), "1 saved choice on this device");
  assert.equal(backupNote({}), "No saved choices yet");
  const file = JSON.parse(backupText(values, new Date("2026-12-03T15:30:00Z")));
  assert.equal(file.kind, BACKUP_KIND);
  assertFields(file, { version: 1, saved: "2026-12-03T15:30:00.000Z" });
  assert.deepEqual(file.preferences, values);
  assert.deepEqual(collectPreferences(null), {});
});

test("the graphics preset, kept as bare text under an older key, is backed up, restored and reset", () => {
  const storage = memory({ "jev-fsd-quality": "ultra", "jev-fsd-decision": "jev" });
  assert.deepEqual(collectPreferences(storage), { quality: "ultra" });
  const { preferences } = parseBackup(backupText({ quality: "ultra" }));
  const fresh = memory({});
  assert.equal(restorePreferences(preferences, fresh), 1);
  assert.equal(fresh.getItem("jev-fsd-quality"), "ultra");
  assert.equal(restorePreferences({ quality: 3 }, fresh), 0);
  assert.equal(clearPreferences(storage), 1);
  assert.equal(storage.getItem("jev-fsd-quality"), null);
  assert.equal(storage.getItem("jev-fsd-decision"), "jev");
});

test("gamepad and wheel settings are backed up, restored and reset", () => {
  const stored = { "jev-gamepad-dead-zone": "0.2", "jev-wheel-steering": '{"range":900}' };
  const storage = memory(stored);
  const values = collectPreferences(storage);
  assert.deepEqual(values, { "gamepad-dead-zone": "0.2", "wheel-steering": '{"range":900}' });
  const fresh = memory({});
  assert.equal(restorePreferences(parseBackup(backupText(values)).preferences, fresh), 2);
  for (const [key, value] of Object.entries(stored)) assert.equal(fresh.getItem(key), value);
  assert.equal(clearPreferences(storage), 2);
  assert.equal(storage.map.size, 0);
});

test("a backup never replaces saved places or the odometer", () => {
  const read = parseBackup(backupText({ places: {}, "odometer-m": 5, "speed-units": "mph" }));
  assert.deepEqual(read.preferences, { "speed-units": "mph" });
  assert.equal(read.skipped, 2);
});

test("blocked browser storage leaves no preferences to collect, restore or clear", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new Error("Storage blocked");
    },
  });
  try {
    assert.deepEqual(collectPreferences(), {});
    assert.equal(restorePreferences({ "speed-units": "mph" }), 0);
    assert.equal(clearPreferences(), 0);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  }
});

test("the backup size limit counts UTF-8 bytes and accepts the exact limit", () => {
  const text = backupText({ label: "界" });
  const boundary = text + " ".repeat(BACKUP_MAX_BYTES - Buffer.byteLength(text));
  assert.equal(parseBackup(boundary).preferences.label, "界");
  for (const oversized of [
    `${boundary} `,
    backupText({ label: "界".repeat(100_000) }),
    `${" ".repeat(BACKUP_MAX_BYTES)}{}`,
  ])
    assert.equal(parseBackup(oversized).error, "The file is too large to be a settings backup.");
});

test("a backup file restores on another browser, and a wrong file is refused with a reason", () => {
  const values = collectPreferences(memory(STORED));
  const read = parseBackup(backupText(values));
  assertFields(read, { error: "", skipped: 0 });
  const fresh = memory({ "other-site-key": '"kept"' });
  assert.equal(restorePreferences(read.preferences, fresh), 2);
  assert.deepEqual(collectPreferences(fresh), values);
  assert.equal(fresh.getItem("other-site-key"), '"kept"');

  assert.equal(parseBackup("").error, "The file is empty.");
  assert.equal(parseBackup("{oops").error, "The file is not JSON.");
  const valid = { kind: BACKUP_KIND, version: 1, preferences: values };
  for (const change of [
    { kind: "something-else" },
    { preferences: null },
    { preferences: [true] },
    ...[undefined, null, "1", 0, -1, 0.5, 1.5].map((version) => ({ version })),
  ]) {
    const invalid = parseBackup(JSON.stringify({ ...valid, ...change }));
    assert.equal(invalid.error, "Choose an OpenStreetDrive settings backup.");
    assert.deepEqual(invalid.preferences, {});
  }
  assert.equal(
    parseBackup(JSON.stringify({ ...valid, version: 2 })).error,
    "The backup was made by a newer version of the app.",
  );
  // (a name that could not be a preference is skipped, never written)
  const odd = parseBackup(
    JSON.stringify({ kind: BACKUP_KIND, version: 1, preferences: { "speed-units": "kmh", "../x": 1, UPPER: 2 } }),
  );
  assert.deepEqual(odd.preferences, { "speed-units": "kmh" });
  assert.equal(odd.skipped, 2);
  const target = memory();
  assert.equal(restorePreferences({ "ok-name": 1, "Bad Name": 2 }, target), 1);
  assert.equal(target.map.size, 1);
  // (a full store says how far it got)
  let writes = 0;
  const full = {
    setItem: () => {
      if (++writes > 1) throw new Error("QuotaExceededError");
    },
  };
  assert.equal(restorePreferences({ a: 1, b: 2, c: 3 }, full), 1);
});

test("Reset all settings forgets the app's choices and leaves other site data", () => {
  const storage = memory(STORED);
  assert.equal(clearPreferences(storage), 3);
  assert.equal(storage.map.size, 2);
  assert.equal(storage.getItem(`${PREFERENCE_PREFIX}odometer-m`), "12345");
  assert.equal(storage.getItem("other-site-key"), '"kept"');
  assert.equal(clearPreferences(storage), 0);
  assert.equal(clearPreferences(null), 0);
});
