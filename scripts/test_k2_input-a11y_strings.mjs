import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.querySelector = () => null;

const { MESSAGES, formatNumber, placeholders, pseudoLocalise, setLocale, setPseudo, t } = await import(
  "../static/js/ui/strings.js"
);
const { compassPoint, incidentsReadout, statusReadout } = await import("../static/js/ui/announcer.js");
const { compassPoint: displayPoint } = await import("../static/js/ui/guidance.js");
const { incidentFeedback } = await import("../static/js/ui/drive-assists.js");

setLocale("en-CA");
// Placeholders and unknown keys.
assert.equal(t("guide.limit", { limit: 50 }), "Speed limit 50");
assert.equal(t("no.such.key"), "no.such.key", "a missing string shows its key");
assert.equal(t("guide.limit"), "Speed limit {limit}", "an unfilled placeholder stays visible");
// Plurals follow Intl.PluralRules.
assert.equal(t("count.collisions", { count: 1 }), "1 collision");
assert.equal(t("count.collisions", { count: 2 }), "2 collisions");
assert.equal(t("count.collisions", { count: 0 }), "0 collisions");
assert.equal(t("photo.timer", { count: 1 }), "Saving in 1 second…");
// Numbers use the page's language.
assert.equal(formatNumber(1500), "1,500");
setLocale("de-DE");
assert.equal(formatNumber(1500.5), "1.500,5");
assert.equal(t("caption.siren", { distance: 1200 }), "Siren, 1.200 m");
assert.equal(setLocale("not a locale!"), "de-DE");
assert.equal(formatNumber(1500.5), "1.500,5", "a malformed locale keeps the last good one");
setLocale("en-CA");
assert.equal(formatNumber(NaN), "");
// Pseudo-localisation: accents, brackets, about 30% longer, placeholders intact.
const pseudo = pseudoLocalise("Speed limit {limit}");
assert.ok(pseudo.startsWith("[Spéééd".slice(0, 4)) && pseudo.endsWith("]"), pseudo);
assert.ok(pseudo.includes("{limit}") && !/[aeiou]/.test(pseudo.replace("{limit}", "")), pseudo);
assert.ok(pseudo.length >= "Speed limit {limit}".length * 1.2 + 2);
setPseudo(true);
assert.ok(t("guide.limit", { limit: 30 }).includes("30") && t("guide.limit", { limit: 30 }).startsWith("["));
setPseudo(false);

// The spoken status keeps its words and adds the street and heading.
assert.equal(
  statusReadout({ speedMps: 15, limitMps: 50 / 3.6, driver: "MANUAL", street: "W 4th Ave", heading: Math.PI / 2 }),
  "54 kilometres per hour, limit 50, over the limit. Manual driving. On W 4th Ave. Heading north.",
);
const compass = {
  E: "east",
  NE: "north-east",
  N: "north",
  NW: "north-west",
  W: "west",
  SW: "south-west",
  S: "south",
  SE: "south-east",
};
const points = Object.keys(compass);
assert.equal(compassPoint(Math.PI / 8), "east");
for (const [i, point] of points.entries()) {
  const tie = ((2 * i + 1) * Math.PI) / 8;
  for (const wrap of [-2 * Math.PI, 0, 2 * Math.PI]) {
    const heading = tie + wrap;
    assert.equal(compassPoint((i * Math.PI) / 4 + wrap), compass[point]);
    assert.equal(displayPoint(heading - 1e-8), point);
    assert.equal(displayPoint(heading + 1e-8), points[(i + 1) % 8]);
    for (const angle of [heading - 1e-8, heading, heading + 1e-8])
      assert.equal(compassPoint(angle), compass[displayPoint(angle)], String(angle));
  }
}
assert.equal(displayPoint(NaN), "");
assert.equal(compassPoint(NaN), "");
assert.equal(statusReadout({ heading: NaN }), "No driving status yet.");
// The incidents readout (a second K).
assert.equal(incidentsReadout({}), "No incidents this drive.");
assert.equal(
  incidentsReadout({ collisions: 1, red_lights_run: 2, stop_signs_run: 1, failed_to_yield: 1, off_road_s: 4.4 }, 3),
  "This drive: 1 collision, 3 kerb strikes, 2 red lights run, 1 missed stop, 1 failure to yield, 4 seconds off the road.",
);
assert.equal(
  incidentsReadout({ stop_signs_run: 0, off_road_s: 0.4 }),
  "No incidents this drive.",
  "under a second off the road is not read",
);

// Expand only the possible keys of each t() call. In particular, an incident cannot use any
// arbitrary caption, and a string elsewhere in the UI is not a translation request.
const family = (prefix, names) => names.map((name) => `${prefix}.${name}`);
const sides = ["left", "right"];
const dynamic = {
  compass: points.map((point) => `compass.${point.toLowerCase()}`),
  device: family("device", ["keyboard", "gamepad", "wheel", "touch", "tilt"]),
  turn: family("turn", ["left", "right", "slight left", "slight right", "sharp_left", "sharp_right", "uturn"]),
  "guide.signal": family("guide.signal", sides),
  "caption.indicator": family("caption.indicator", sides),
  caption: ["collision", "kerb_strike"].map((type) => `caption.${incidentFeedback({ type }).caption}`),
  "announcer.js:key": family("count", ["collisions", "redLights", "stops", "yields"]),
  "captions.js:key": ["caption.siren", "caption.siren.approaching", "caption.siren.leaving"],
  "captions.js:own": family("caption", ["gong", "crossing", "tram", "bike", "doorOpen", "air", "goose", "bump"]),
};
const uiDir = fileURLToPath(new URL("../static/js/ui/", import.meta.url));
const used = new Set();
const calls = /\bt\(\s*((?:[^,()`]|`[^`]+`)+?)\s*(?:,\s*(?:\{([^}]*)\}|(\w+)))?\s*,?\s*\)/g;
for (const file of readdirSync(uiDir)) {
  if (!file.endsWith(".js") || file === "strings.js") continue;
  const text = readFileSync(uiDir + file, "utf8");
  for (const [, expression, fields = "", variable] of text.matchAll(calls)) {
    // A missing argument supplies no names. Only a variable argument has unknown names.
    const given = fields.split(",").map((part) => part.split(":")[0].trim());
    for (const arg of expression.split("?").at(-1).split(":")) {
      const value = arg.trim();
      const prefix = value.match(/^`([\w.]+)\.\$\{/)?.[1];
      const keys = value.startsWith('"') ? [value.slice(1, -1)] : dynamic[prefix ?? `${file}:${value}`];
      assert.ok(keys, `${file}: enumerate the keys of ${value}`);
      for (const key of keys) {
        assert.ok(Object.hasOwn(MESSAGES, key), `${file} uses ${key}, which the catalog lacks`);
        used.add(key);
        if (!variable)
          for (const name of placeholders(key)) assert.ok(given.includes(name), `${file}: ${key} needs {${name}}`);
      }
    }
  }
}
assert.deepEqual([...used].sort(), Object.keys(MESSAGES).sort(), "exact catalog of reachable keys");

console.log(
  `Strings, plurals, numbers, pseudo-localisation, readouts and the ${Object.keys(MESSAGES).length}-key catalog check passed.`,
);
process.exit(0);
