// Settings and garage helpers without a browser: the free-drive switch list uses each feature's own
// query flag (ui/hud.js), City life's groups, labels, sentences, presets, filter and counts
// (ui/feature-groups.js), and the garage's spec line and comparisons (ui/garage.js).
// node --experimental-default-type=module scripts/test_k2_hud-ui_settings.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FEATURES } from "../static/js/sim/features/index.js";
import { VEHICLE_MODELS, getVehicleModel, PAINT_COLORS } from "../static/js/sim/vehicle-models.js";
import { freeDriveSwitchList } from "../static/js/ui/hud.js";
import {
  CITY_PRESETS,
  FEATURE_GROUPS,
  SWITCH_HELP,
  SWITCH_LABELS,
  groupCount,
  groupSwitches,
  presetFlags,
  presetOf,
  presetSuits,
  switchMatches,
  switchTip,
} from "../static/js/ui/feature-groups.js";
import { PAINT_NAMES, paintName, specDelta, specLine } from "../static/js/ui/garage.js";

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};

const switches = freeDriveSwitchList();
const flags = switches.map(([flag]) => flag);
const featureFlags = new Set(FEATURES.map((f) => f.flag ?? f.key.toLowerCase()));

test("every switch is a feature's own query flag, listed once", () => {
  assert.equal(new Set(flags).size, flags.length);
  assert.deepEqual(
    flags.filter((flag) => !featureFlags.has(flag)),
    [],
  );
  // (cyclist passing and scramble crossings declare their flags; their key-derived spellings did nothing)
  assert.equal(flags.includes("passcyclists"), false);
  assert.equal(flags.includes("scrambles"), false);
  assert.ok(flags.includes("cyclistpass") && flags.includes("scramble"));
  assert.deepEqual(
    [...featureFlags].filter((flag) => !flags.includes(flag)),
    [],
  );
});

test("every registry switch has a readable name, not its split option key", () => {
  const labels = new Map(switches);
  for (const feature of FEATURES) {
    const flag = feature.flag ?? feature.key.toLowerCase();
    const split = feature.key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (ch) => ch.toUpperCase());
    assert.ok(labels.get(flag)?.length > 2, flag);
    if (split.includes(" ")) assert.notEqual(labels.get(flag), split, `${flag} shows its option key`);
  }
  assert.equal(labels.get("ice"), SWITCH_LABELS.ice);
  assert.equal(labels.get("roadclosures"), "Road closures");
});

test("every switch falls in a named group, and groups keep their order", () => {
  const groups = groupSwitches(switches);
  assert.deepEqual(
    groups.map((g) => g.id),
    FEATURE_GROUPS.map((g) => g.id),
  );
  assert.equal(
    groups.reduce((n, g) => n + g.items.length, 0),
    switches.length,
  );
  const grouped = new Set(FEATURE_GROUPS.flatMap((g) => g.flags));
  assert.equal(new Set(FEATURE_GROUPS.flatMap((g) => g.flags)).size, FEATURE_GROUPS.flatMap((g) => g.flags).length);
  assert.deepEqual(
    flags.filter((flag) => !grouped.has(flag)),
    [],
  );
  // (an unknown switch goes under More, after the named groups)
  const more = groupSwitches([...switches, ["newthing", "New thing"]]);
  assert.equal(more.at(-1).id, "more");
  assert.deepEqual(more.at(-1).items, [["newthing", "New thing"]]);
  assert.deepEqual(groupSwitches([]), []);
});

test("the filter matches every word, in the label, flag or group", () => {
  assert.equal(switchMatches("", "Snowbanks snowbanks Weather and light"), true);
  assert.equal(switchMatches("  ", "anything"), true);
  assert.equal(switchMatches("snow", "Snowbanks snowbanks Weather and light"), true);
  assert.equal(switchMatches("WEATHER snow", "Snowbanks snowbanks Weather and light"), true);
  assert.equal(switchMatches("snow bus", "Snowbanks snowbanks Weather and light"), false);
  assert.equal(switchMatches("cyclistpass", "Cyclist passing", "cyclistpass"), true);
});

test("each switch's tooltip names the link flag that turns it off", () => {
  assert.equal(switchTip("cyclistpass"), "Link flag: ?cyclistpass=0 turns this off");
  const page = readFileSync(new URL("../static/js/ui/city-life.js", import.meta.url), "utf8");
  assert.ok(/title:\s*switchTip\(flag\)/.test(page), "City life no longer gives switches their flag tooltip");
});

test("every switch says what it brings in one or two plain sentences", () => {
  assert.deepEqual(Object.keys(SWITCH_HELP).sort(), [...flags].sort());
  const labels = new Map(switches);
  for (const [flag, help] of Object.entries(SWITCH_HELP)) {
    assert.ok(/^[A-Z].*\.$/.test(help), `${flag}: ${help}`);
    assert.ok(help.length >= 30 && help.length <= 110, `${flag} says ${help.length} characters`);
    assert.notEqual(help.toLowerCase(), `${labels.get(flag)}.`.toLowerCase());
  }
});

test("each preset is its own set of switches, and is known again from them", () => {
  assert.equal(new Set(CITY_PRESETS.map((preset) => preset.id)).size, CITY_PRESETS.length);
  const sets = new Set();
  for (const preset of CITY_PRESETS) {
    // (a flag that is not a switch would leave the preset never matching what it set)
    assert.deepEqual(
      (preset.flags ?? []).filter((flag) => !flags.includes(flag)),
      [],
      preset.id,
    );
    const on = presetFlags(preset, flags);
    sets.add([...on].sort().join());
    assert.equal(presetOf(on, flags)?.id, preset.id);
    assert.equal(presetOf(on.slice(1), flags), null, `${preset.id} less a switch`);
  }
  assert.equal(sets.size, CITY_PRESETS.length);
  assert.equal(presetFlags(CITY_PRESETS[0], flags).length, flags.length);
});

test("a preset the weather or the hour would hide says so", () => {
  const find = (id) => CITY_PRESETS.find((preset) => preset.id === id);
  assert.equal(presetSuits(find("winter"), { weather: "dry", hour: 12 }), false);
  assert.equal(presetSuits(find("winter"), { weather: "snow", hour: 12 }), true);
  assert.equal(presetSuits(find("school"), { hour: 12 }), true);
  assert.equal(presetSuits(find("school"), { hour: 20 }), false);
  // (over midnight)
  for (const [hour, suits] of [
    [22, false],
    [23.5, true],
    [2, true],
    [6, false],
  ])
    assert.equal(presetSuits(find("late"), { hour }), suits, `${hour}:00`);
  assert.equal(presetSuits(find("everything"), { weather: "fog", hour: 3 }), true);
});

test("group counts say all, none or how many", () => {
  assert.equal(groupCount(8, 8), "all 8");
  assert.equal(groupCount(0, 5), "none of 5");
  assert.equal(groupCount(3, 8), "3 of 8");
});

test("the garage names its paints and compares cars by size, mass, power and drive", () => {
  assert.deepEqual(Object.keys(PAINT_NAMES).sort(), [...PAINT_COLORS].sort());
  assert.equal(paintName("a32932"), "Canyon red");
  assert.equal(paintName("123456"), "#123456");
  const sedan = getVehicleModel("sedan"),
    pickup = getVehicleModel("pickup"),
    compact = getVehicleModel("compact");
  assert.ok(specLine(sedan, "1f5fd6").startsWith("Touring sedan in Ocean blue · "));
  assert.ok(specLine(sedan, "1f5fd6").endsWith(" kW at wheels · FWD"));
  assert.ok(!specLine(sedan, null).includes(" in "));
  const delta = specDelta(pickup, sedan);
  assert.ok(/m longer/.test(delta) && /kg heavier/.test(delta) && delta.includes("RWD"), delta);
  assert.ok(delta.endsWith("than the Touring sedan · RWD"));
  assert.ok(/m shorter/.test(specDelta(compact, sedan)) && /lighter/.test(specDelta(compact, sedan)));
  assert.equal(specDelta(sedan, sedan), "");
  for (const model of VEHICLE_MODELS) assert.ok(specLine(model, PAINT_COLORS[0]).includes(model.name));
});

console.log(`${passed} passed`);
