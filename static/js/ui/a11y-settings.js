// Settings > Accessibility: text size, contrast, a colour-blind-safe palette, motion, text spacing, spoken
// guidance and mono sound, with sound captions on the Notices page and two driving assists (a sticky
// accelerator and smooth keyboard steering) on the Driving page. Every choice is a display or input
// preference (ui/preferences.js) applied as a class or custom property on <body>; none changes the
// simulation.

import { h } from "../common.js";
import { choiceGroup } from "./choice-group.js";
import { preference } from "./preferences.js";
import { settingHeading, settingRow } from "./setting-row.js";

export const TEXT_SIZES = Object.freeze([100, 115, 130, 150, 200]);
export const MOTION_CHOICES = Object.freeze(["system", "reduce", "full"]);
export const PALETTES = Object.freeze(["standard", "cvd"]);
// Smooth keyboard steering: seconds from centre to full lock (0: off, keys steer at once).
export const STEER_RAMPS = Object.freeze({ off: 0, short: 0.25, long: 0.5 });

const choice = (name, fallback, list) => preference(name, fallback, undefined, { valid: (v) => list.includes(v) });
export const a11yPreferences = Object.freeze({
  textSize: preference("text-size", 100, undefined, { valid: (v) => TEXT_SIZES.includes(v) }),
  contrast: preference("high-contrast", false),
  palette: choice("palette", "standard", PALETTES),
  motion: choice("ui-motion", "system", MOTION_CHOICES),
  spacing: preference("text-spacing", false),
  captions: preference("sound-captions", false),
  guidance: preference("spoken-guidance", false),
  mono: preference("mono-sound", false),
  sticky: preference("sticky-accelerator", false),
  steerRamp: choice("keyboard-steer-ramp", "off", Object.keys(STEER_RAMPS)),
});

// The <body> classes and custom properties for a set of display choices. `systemReduced` is the
// operating system's reduced-motion preference.
export function displayState(
  { textSize = 100, contrast = false, palette = "standard", motion = "system", spacing = false } = {},
  systemReduced = false,
) {
  const scale = TEXT_SIZES.includes(textSize) ? textSize / 100 : 1;
  return {
    classes: {
      "ui-scaled": scale !== 1,
      "high-contrast": !!contrast,
      "cvd-palette": palette === "cvd",
      "reduce-motion": motion === "reduce" || (motion === "system" && !!systemReduced),
      "full-motion": motion === "full",
      "text-spacing": !!spacing,
    },
    scale,
  };
}

export function applyDisplay(state, body = document.body) {
  for (const [name, on] of Object.entries(state.classes)) body.classList.toggle(name, on);
  body.style.setProperty("--ui-scale", String(state.scale));
}

let count = 0;

// Build the sections: { accessibility, captions, assists }, each a list of nodes. `onChange(name, value)`
// hears every change after it is saved and applied.
export function accessibilitySettings({ onChange = () => {}, systemMotion = null, body = document.body } = {}) {
  const id = `a11y-${++count}`;
  const prefs = a11yPreferences;
  const values = Object.fromEntries(Object.entries(prefs).map(([name, p]) => [name, p.read()]));
  const reducedSystem = () => !!systemMotion?.matches;
  const apply = () => applyDisplay(displayState(values, reducedSystem()), body);
  const set = (name, value) => {
    values[name] = value;
    prefs[name].write(value);
    apply();
    onChange(name, value);
  };
  const list = (setting, suffix, options, name, help, parse = (v) => v) => {
    const el = h(
      "select",
      { id: `${id}-${suffix}`, onchange: (ev) => set(setting, parse(ev.target.value)) },
      options.map(([value, label]) => h("option", { value: String(value) }, label)),
    );
    el.value = String(values[setting]);
    const row = settingRow(el, name, help);
    if (options.length <= 3) choiceGroup(el);
    return row;
  };
  const check = (setting, suffix, name, help) =>
    settingRow(
      h("input", {
        type: "checkbox",
        id: `${id}-${suffix}`,
        checked: values[setting],
        onchange: (ev) => set(setting, ev.target.checked),
      }),
      name,
      help,
    );
  apply();
  systemMotion?.addEventListener?.("change", apply);
  return {
    sections: {
      accessibility: [
        settingHeading("Text and colour"),
        list(
          "textSize",
          "text",
          TEXT_SIZES.map((v) => [v, `${v}%`]),
          "Text size",
          "Enlarges the menus, settings, help, reports, captions and photo controls. The driving panels stop at 150%, so the road stays in view.",
          Number,
        ),
        check("spacing", "spacing", "Wider text spacing", "More space between letters, words and lines."),
        check(
          "contrast",
          "contrast",
          "High contrast",
          "Solid panels, brighter secondary text, stronger borders and thicker focus rings.",
        ),
        list(
          "palette",
          "palette",
          [
            ["standard", "Standard"],
            ["cvd", "Colour-blind safe"],
          ],
          "Status colours",
          "Colour-blind safe uses blue, orange and yellow for good, bad and caution, with shapes on notices.",
        ),
        list(
          "motion",
          "motion",
          [
            ["system", "Follow the system"],
            ["reduce", "Reduced"],
            ["full", "Full"],
          ],
          "Interface motion",
          "Reduced turns off interface animations and the collision flash, and camera motion unless you set it.",
        ),
        settingHeading("Sound and speech"),
        check(
          "guidance",
          "guidance",
          "Spoken guidance",
          "Screen readers announce turns, speed limits, autopilot changes and the indicators.",
        ),
        check("mono", "mono", "Mono sound", "Plays both channels in each ear."),
      ],
      captions: [
        check("captions", "captions", "Sound captions", "Shows a caption for each sound, even with sound off."),
      ],
      assists: [
        check(
          "sticky",
          "sticky",
          "Sticky accelerator",
          "Tap an accelerator key once to hold it; tap it again or brake to let go.",
        ),
        list(
          "steerRamp",
          "ramp",
          [
            ["off", "Instant"],
            ["short", "Smooth"],
            ["long", "Very smooth"],
          ],
          "Keyboard steering",
          "Steering keys turn the wheel gradually instead of at once.",
        ),
      ],
    },
    values,
    reducedMotion: () => displayState(values, reducedSystem()).classes["reduce-motion"],
    steerRamp: () => STEER_RAMPS[values.steerRamp] ?? 0,
  };
}
