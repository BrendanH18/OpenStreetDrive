// Check HUD tokens and the markup for tabs, drawers and controls (ROADMAP R3).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { INSIGHTS_TABS, SETTINGS_TABS } from "../static/js/ui/hud-layout.js";
import { test } from "./named_checks.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const app = read("static/css/app.css");
const settings = read("static/css/settings.css");
const lab = read("static/css/lab.css");
const a11y = read("static/css/a11y.css");
// (the HUD's second token layer: sign art, lamps and the minimap palette)
const hud = read("static/css/hud.css");
const html = read("static/index.html");
const COLOUR = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi;

// Custom properties a stylesheet declares, and those the scripts set on elements.
const declared = new Set(
  [...`${app}\n${lab}\n${a11y}\n${hud}\n${settings}\n${html}`.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map(
    (match) => match[1],
  ),
);
for (const name of ["--progress", "--vehicle-paint", "--steer", "--city-accent"]) declared.add(name);
const rootBlock = app.slice(app.indexOf(":root {"), app.indexOf("}", app.indexOf(":root {")));

test("the token layer names surfaces, text, accent, status, lab, shape and stacking", () => {
  for (const token of [
    "--bg",
    "--panel",
    "--panel-solid",
    "--surface-sunken",
    "--fill",
    "--border",
    "--text",
    "--text-soft",
    "--muted",
    "--accent",
    "--accent-soft",
    "--accent-line",
    "--good",
    "--warn",
    "--bad",
    "--lab",
    "--lab-text",
    "--gold",
    "--rose",
    "--radius",
    "--radius-pill",
    "--shadow-panel",
    "--z-hud",
    "--z-sheet",
    "--z-alert",
  ])
    assert.ok(rootBlock.includes(`${token}:`), `${token} is missing from app.css :root`);
});

test("higher contrast lifts the soft, lab and line tokens", () => {
  const contrast = app.slice(app.indexOf("@media (prefers-contrast: more)"));
  const block = contrast.slice(0, contrast.indexOf("}\n}") + 3);
  for (const token of ["--text-soft", "--lab-text", "--lab-dim", "--lab-line", "--border", "--accent-line"])
    assert.ok(block.includes(`${token}:`), `${token} keeps its normal value under higher contrast`);
});

test("the page declares its dark scheme and explains a page without JavaScript", () => {
  assert.ok(/color-scheme:\s*dark/.test(rootBlock));
  assert.ok(/<meta name="color-scheme" content="dark">/.test(html));
  assert.ok(/<meta name="theme-color" content="#[0-9a-f]{6}">/i.test(html));
  assert.ok(/<noscript><p class="noscript-note">[^<]*JavaScript/.test(html));
});

test("lab.css draws only with tokens: no colour literal", () => {
  const literals = lab.match(COLOUR) || [];
  assert.equal(literals.length, 0, `lab.css colour literals: ${literals.join(", ")}`);
});

test("settings.css draws only with tokens, but for the glass and tyres of the garage's drawings", () => {
  const drawn = settings.replace(/^\.(profile-[a-z]+|garage-panel) \{[^}]*\}$/gm, "");
  assert.deepEqual(drawn.match(COLOUR) || [], []);
});

test("a dropdown keeps its arrow under the pointer", () => {
  // (the arrow is a background image: the `background` shorthand would take it away)
  for (const css of [app, settings])
    for (const [rule] of css.matchAll(/[^{}]*select[^{}]*:hover[^{}]*\{[^}]*\}/g))
      assert.equal(/background\s*:/.test(rule), false, rule.trim());
});

test("every var() in the app, lab and settings stylesheets resolves to a declared token", () => {
  const used = new Set([...`${app}\n${lab}\n${settings}`.matchAll(/var\((--[a-z0-9-]+)/gi)].map((match) => match[1]));
  const missing = [...used].filter((name) => !declared.has(name));
  assert.deepEqual(missing, []);
});

test("the accent and status tints come from tokens outside :root", () => {
  // (every `:root { … }` block is the token layer, including its higher-contrast values)
  const body = app.replace(/:root\s*\{[^}]*\}/g, "");
  for (const literal of ["rgba(76, 194, 255", "rgba(87, 210, 127", "rgba(242, 184, 75", "#4cc2ff", "#b9c9da"])
    assert.equal(body.includes(literal), false, `${literal} appears outside the token layer`);
});

// WCAG contrast of two tokens as one theme's block gives them, `under` a translucent fill over a surface.
const token = (block, name) => {
  const value = block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1] ?? "";
  if (value.startsWith("#")) return [1, 3, 5].map((i) => Number.parseInt(value.slice(i, i + 2), 16)).concat(1);
  return value.match(/[\d.]+/g).map(Number);
};
const over = ([r, g, b, a], under) => [r, g, b].map((v, i) => v * a + under[i] * (1 - a)).concat(1);
const light = (colour) => {
  const [r, g, b] = colour
    .slice(0, 3)
    .map((v) => (v / 255 <= 0.03928 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);

test("small words on a chosen control read as well as the rest: 4.5 to 1 in both themes", () => {
  const themes = { dark: rootBlock, light: hud.slice(hud.indexOf(':root[data-hud-theme="light"] {')) };
  for (const [theme, block] of Object.entries(themes))
    for (const surface of ["--bg", "--panel-solid"]) {
      const chosen = over(token(block, "--fill-selected"), token(block, surface));
      const pilot = over(token(block, "--accent-soft"), token(block, surface));
      for (const [ink, ground] of [
        ["--text-soft", chosen],
        ["--accent-hover", chosen],
        ["--accent-hover", pilot],
      ])
        assert.ok(contrast(token(block, ink), ground) >= 4.5, `${ink} in the ${theme} theme, on ${surface}`);
    }
  // (and these are the rules that put them there)
  assert.match(
    lab,
    /\.library-tabs \[aria-selected="true"\] span, [^{]*\.skill-count \{ color: var\(--text-soft\); \}/,
  );
  assert.match(settings, /button\[aria-checked="true"\][^{]*small[^{]*\{ color: var\(--text-soft\); \}/);
});

test("HUD stacking uses the z-index scale", () => {
  const raw = [...`${app}\n${lab}\n${settings}`.matchAll(/z-index:\s*(-?\d+)/g)].map((match) => Number(match[1]));
  // (0 and 1 order siblings inside one component; the touch strip and the photo panel keep theirs)
  assert.deepEqual(
    raw.filter((n) => n > 1 && ![11, 28, 30, 40].includes(n)),
    [],
  );
  for (const layer of ["--z-hud", "--z-drawer", "--z-sheet", "--z-map-overview", "--z-help", "--z-alert"])
    assert.ok(`${app}\n${settings}`.includes(`var(${layer})`), `${layer} is not used`);
});

test("no layout offset is computed with :has() in the HUD stylesheets", () => {
  assert.equal(/:has\(/.test(app), false);
  assert.equal(/:has\(/.test(lab), false);
  assert.equal(/:has\(/.test(settings), false);
  assert.equal(/--replay-h/.test(app), false);
});

const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));

test("every aria-controls, aria-labelledby and aria-describedby target exists in the page", () => {
  const missing = [];
  for (const [, attr, value] of html.matchAll(/\s(aria-controls|aria-labelledby|aria-describedby)="([^"]*)"/g))
    for (const id of value.split(/\s+/).filter(Boolean))
      if (!ids.has(id) && !["photo-panel", "panel-body"].includes(id)) missing.push(`${attr}=${id}`);
  assert.deepEqual(missing, []);
});

test("each settings and insights tab controls its own panel, labelled back by the tab", () => {
  for (const [kind, expected, panelPrefix] of [
    ["settings", SETTINGS_TABS, "settings-panel-"],
    ["insights", INSIGHTS_TABS, "insights-"],
  ]) {
    const tabs = [...html.matchAll(new RegExp(`<button\\b[^>]*\\sdata-${kind}-tab="([^"]+)"[^>]*>`, "g"))];
    assert.deepEqual(
      tabs.map(([, name]) => name),
      expected,
    );
    for (const [tab, name] of tabs) {
      const id = `${kind}-tab-${name}`,
        controls = `${panelPrefix}${name}`;
      const panel = html.match(new RegExp(`<[^>]+\\sdata-${kind}-panel="${name}"[^>]*>`))?.[0];
      assert.ok(tab.includes(`id="${id}"`) && tab.includes(`aria-controls="${controls}"`), id);
      assert.ok(panel?.includes(`id="${controls}"`) && panel.includes('role="tabpanel"'), controls);
      assert.ok(panel.includes(`aria-labelledby="${id}"`), `${controls} is labelled by its own tab`);
    }
  }
});

test("the default HUD hides settings, the drawer body and the trip card's extra rows", () => {
  for (const id of ["settings", "insights-body", "trip-more"])
    assert.ok(new RegExp(`id="${id}"[^>]*\\shidden[\\s>]`).test(html), `#${id} should start hidden`);
  assert.ok(/id="dock-bottom"[\s\S]*id="instrument-group"/.test(html), "the cluster is docked");
});

test("the settings sheet has a place for the vehicle, paint and feature choices", () => {
  const sheet = html.slice(html.indexOf('id="settings"'), html.indexOf('id="keys-help"'));
  for (const id of ["vehicle-options", "paint-options", "feature-switches-list"])
    assert.ok(sheet.includes(`id="${id}"`), `#${id} is not in the settings sheet`);
});
