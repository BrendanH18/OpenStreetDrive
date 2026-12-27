import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readPalette } from "../static/js/render/street-map.js";
import { test } from "./named_checks.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const app = read("static/css/app.css");
const lab = read("static/css/lab.css");
const a11y = read("static/css/a11y.css");
const hud = read("static/css/hud.css");
const html = read("static/index.html");
const COLOUR = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi;
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

test("the page links hud.css after the app and lab stylesheets", () => {
  const links = [...html.matchAll(/<link\b(?=[^>]*\srel="stylesheet")[^>]*\shref="\/css\/([^"]+)"/g)].map((m) => m[1]);
  const hudIndex = links.indexOf("hud.css");
  for (const name of ["app.css", "lab.css"]) {
    const index = links.indexOf(name);
    assert.ok(index >= 0 && index < hudIndex, `${name} must load before hud.css`);
  }
});

// Every `:root… { … }` rule is the token layer; colour literals belong there only.
const blocks = [...strip(hud).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
const rulesFor = (selector) =>
  blocks
    .filter((b) => b.selector === selector)
    .map((b) => b.body)
    .join("\n");
const palette = readPalette({ getPropertyValue: (token) => token });

test("hud.css draws with tokens: colour literals only in :root token rules", () => {
  const stray = blocks
    .filter((b) => !b.selector.split("\n").at(-1).trim().startsWith(":root"))
    .flatMap((b) => (b.body.match(COLOUR) || []).map((c) => `${b.selector}: ${c}`));
  assert.deepEqual(stray, []);
});

test("every var() in hud.css resolves to a declared token or one a script sets", () => {
  const declared = new Set(
    [...`${app}\n${lab}\n${a11y}\n${hud}\n${html}`.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((m) => m[1]),
  );
  // (set from scripts: guidance's approach bar, route progress)
  for (const name of ["--approach", "--progress", "--hud-zoom"]) declared.add(name);
  for (const match of read("static/js/ui/a11y-settings.js").matchAll(/\.setProperty\(\s*["'](--[a-z0-9-]+)["']/g))
    declared.add(match[1]);
  const used = new Set([...hud.matchAll(/var\((--[a-z0-9-]+)/gi)].map((m) => m[1]));
  assert.deepEqual(
    [...used].filter((name) => !declared.has(name)),
    [],
  );
});

const IS_COLOUR = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i;
const colourTokens = (css) =>
  [...css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].filter(([, , value]) => IS_COLOUR.test(value)).map((m) => m[1]);

test("both themes define the minimap palette and light redraws each dark colour", () => {
  const darkApp = app.slice(app.indexOf(":root {"), app.indexOf("}", app.indexOf(":root {")));
  const darkHud = rulesFor(":root");
  const light = rulesFor(':root[data-hud-theme="light"]');
  const tokens = Object.values(palette).filter((token) => token.startsWith("--map-"));
  assert.ok(tokens.length >= 18);
  for (const theme of [darkHud, light]) {
    const declared = new Set([...theme.matchAll(/(--map-[a-z-]+)\s*:/g)].map((m) => m[1]));
    assert.deepEqual(
      tokens.filter((token) => !declared.has(token)),
      [],
      theme === darkHud ? "dark" : "light",
    );
  }
  // (the limit sign is sign art: it keeps its white, ink and zone yellow in either theme)
  const missing = [...new Set([...colourTokens(darkApp), ...colourTokens(darkHud)])].filter(
    (token) => !token.startsWith("--sign-") && !light.includes(`${token}:`),
  );
  assert.deepEqual(missing, []);
  assert.ok(/color-scheme:\s*light/.test(light));
});

test("app.css's component colours come from tokens", () => {
  const body = app.replace(/:root\s*\{[^}]*\}/g, "");
  for (const literal of ["#f4f5f2", "#c5d6e6", "#2c3a33", "#71e69e", "#cfd8e3", "#11151c", "#29171e"])
    assert.equal(body.includes(literal), false, `${literal} appears outside the token layer`);
});

test("every element hud.js looks up is in the page", () => {
  const source = read("static/js/ui/hud.js");
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const wanted = [...source.matchAll(/find\("#([a-z0-9-]+)/g)].map((m) => m[1]);
  assert.ok(wanted.length > 60);
  assert.deepEqual(
    wanted.filter((id) => !ids.has(id)),
    [],
  );
});

test("the new Settings controls and help pieces are in the page", () => {
  for (const id of [
    "hud-scale",
    "hud-surface",
    "hud-theme",
    "notice-level",
    "copy-drive-link",
    "feature-switches-filter",
    "feature-switches-reset",
    "insights-tab-log",
    "notice-log",
    "map-north-up",
    "map-collapse",
    "map-hover",
    "loading-meter",
    "copy-startup-details",
    "nav-pick",
  ])
    assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(/viewport-fit=cover/.test(html), "the page opts into the safe-area insets");
  assert.ok(/<ol class="keys-start"/.test(html), "the shortcut help starts with getting started");
  assert.ok(html.includes('id="notice-log-alerts"') && html.includes('id="gear"'));
});

test("reduced transparency draws panels and notices solid", () => {
  const rule = strip(hud).match(/@media \(prefers-reduced-transparency: reduce\) \{([\s\S]*?)\n\}/);
  assert.ok(rule, "hud.css has no reduced-transparency rule");
  assert.ok(/--panel:\s*var\(--panel-solid\)/.test(rule[1]));
  assert.ok(/\.badge\s*\{[^}]*backdrop-filter:\s*none/.test(rule[1]));
});

test("the full map's key marks each kind with the minimap's own colour", () => {
  for (const key of ["ego", "traffic", "transit", "emergency", "bike", "destination"]) {
    assert.ok(html.includes(`<i class="key-${key}"></i>`), key);
    const property = key === "destination" ? "border" : "background";
    assert.match(rulesFor(`.map-legend .key-${key}`), new RegExp(`${property}: [^;]*var\\(${palette[key]}\\)`), key);
  }
});
