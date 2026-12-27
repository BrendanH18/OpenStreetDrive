// Settings > Controls and Sound: driving keys, the gamepad (steering response, pedals, buttons, rumble and
// camera), a steering wheel (rotation, lock and pedals), touch and tilt steering, vibration, the sound
// levels and the cues. Every choice is a display or input preference (ui/preferences.js); none changes the
// simulation. The parts go into the places index.html keeps for them (ui/drive-assists.js).

import { h } from "../common.js";
import {
  BUTTON_ACTIONS,
  LOOK_SPEEDS,
  PAD_ACTION_LABELS,
  REMAPPABLE_BUTTONS,
  RUMBLE_LEVELS,
  assignButton,
  buttonName,
  getLookInvert,
  getLookSpeed,
  getPedalLayout,
  getRumbleLevel,
  getSteerResponse,
  setLookInvert,
  setLookSpeed,
  setPedalLayout,
  setRumbleLevel,
  setSteerResponse,
  validateButtonActions,
} from "./gamepad.js";
import { drivingKeysSettings } from "./key-bindings.js";
import { preference } from "./preferences.js";
import { settingActions, settingButton, settingHeading, settingRow, settingStatus } from "./setting-row.js";
import { t } from "./strings.js";
import { requestTilt } from "./tilt.js";
import { STEER_RANGES, TOUCH_SIZES } from "./touch.js";
import { STEERING_LOCKS, WHEEL_ROTATIONS, wheelSettings } from "./wheel.js";

const RANGE_LABELS = { quick: "Quick (short slide)", standard: "Standard", gentle: "Gentle (long slide)" };

export const vibrationPreference = preference("vibration", true);
export const speedingChimePreference = preference("speeding-chime", true);
export const touchRangePreference = preference("touch-steer-range", "standard", undefined, {
  valid: (v) => Object.hasOwn(STEER_RANGES, v),
});
const volumePreference = (name) =>
  preference(name, 100, undefined, {
    valid: (v) => Number.isInteger(v) && v >= 0 && v <= 100,
  });
export const alertVolumePreference = volumePreference("alert-volume");
export const ambienceVolumePreference = volumePreference("ambience-volume");
export const streetVolumePreference = volumePreference("street-volume");
export const weatherVolumePreference = volumePreference("weather-volume");
// "Engine and road volume" once set the street and the weather too. Give both its level the first time, so that
// someone who had turned it down does not find them loud; from then on each is its own.
export function splitSoundLevels(storage = undefined) {
  const levels = ["street-volume", "weather-volume"].map((name) => preference(name, -1, storage));
  if (levels.some((level) => level.read() >= 0)) return;
  const before = preference("ambience-volume", 100, storage).read();
  for (const level of levels) level.write(Math.max(0, Math.min(100, Math.round(before))));
}
export const toneCuesPreference = preference("tone-cues", true);
export const parkingSensorPreference = preference("parking-sensor", true);
export const soundAutostartPreference = preference("sound-autostart", false);
export const tiltPreference = preference("tilt-steering", false);
export const analogPedalsPreference = preference("analog-pedals", false);
export const touchSizePreference = preference("touch-size", "standard", undefined, {
  valid: (v) => TOUCH_SIZES.includes(v),
});
export const touchOpacityPreference = preference("touch-opacity", 100, undefined, {
  valid: (v) => Number.isInteger(v) && v >= 40 && v <= 100,
});
export const touchActionsPreference = preference("touch-actions", true);
export const padButtonsPreference = preference("gamepad-buttons", {}, undefined, {
  valid: (v) => !!v && typeof v === "object" && !Array.isArray(v),
});
// The saved gamepad button table, validated (the defaults when missing or broken).
export const readPadButtons = () => validateButtonActions(padButtonsPreference.read()).actions;

let sectionCount = 0;
const title = (name) => name[0].toUpperCase() + name.slice(1);

// Build the sections: { keyboard, gamepad, wheel, touch, levels, cues }, each a list of nodes. `getBindings` /
// `setBindings` and `shortcutKeys` drive the key rows; `onTouchRange(px)`, the volumes (0..1),
// `onPadButtons(table)` and `onTouch(options)` apply those settings at once; `padFamily()` names the pad in
// use; `wheel` is the steering wheel source and `tilt` the tilt steering source (either may be null);
// `testSound()` returns true for playback, false for sound off, or the reason playback is unavailable.
export function controlsSettings({
  getBindings,
  setBindings,
  shortcutKeys,
  onTouchRange,
  onAlertVolume,
  onAmbienceVolume = null,
  onStreetVolume = null,
  onWeatherVolume = null,
  onPadButtons = null,
  onTouch = null,
  padFamily = () => "xbox",
  wheel = null,
  tilt = null,
  testSound = null,
}) {
  const id = `controls-${++sectionCount}`;
  const select = (suffix, options, value, onchange) => {
    const el = h(
      "select",
      { id: `${id}-${suffix}`, onchange },
      options.map(([v, text]) => h("option", { value: String(v) }, text)),
    );
    el.value = String(value);
    return el;
  };
  const checkbox = (suffix, checked, onchange) =>
    h("input", { type: "checkbox", id: `${id}-${suffix}`, checked, onchange });
  // A slider with its readout in percent: { input, output }.
  const percent = (suffix, value, { min = 0, step = 1, onInput }) => {
    const output = h("output", { for: `${id}-${suffix}` });
    const show = () => {
      output.textContent = `${input.value}%`;
      input.setAttribute("aria-valuetext", `${input.value} percent`);
    };
    const input = h("input", {
      type: "range",
      id: `${id}-${suffix}`,
      min,
      max: 100,
      step,
      value,
      oninput: () => {
        show();
        onInput(Number(input.value));
      },
    });
    show();
    return { input, output };
  };

  // Gamepad: steering, pedals, rumble, the camera stick and the buttons.
  const response = select(
    "response",
    [
      ["linear", "Linear"],
      ["fine", "Fine centre"],
    ],
    getSteerResponse(),
    (ev) => {
      ev.target.value = setSteerResponse(ev.target.value);
    },
  );
  const pedals = select(
    "pedals",
    [
      ["standard", "RT accelerates, LT brakes"],
      ["swapped", "LT accelerates, RT brakes"],
    ],
    getPedalLayout(),
    (ev) => {
      ev.target.value = setPedalLayout(ev.target.value);
    },
  );
  const rumble = select(
    "rumble",
    Object.keys(RUMBLE_LEVELS).map((name) => [name, title(name)]),
    getRumbleLevel(),
    (ev) => {
      ev.target.value = setRumbleLevel(ev.target.value);
    },
  );
  const lookSpeed = select(
    "look",
    Object.keys(LOOK_SPEEDS).map((name) => [name, title(name)]),
    getLookSpeed(),
    (ev) => {
      ev.target.value = setLookSpeed(ev.target.value);
    },
  );
  const invert = checkbox("invert", getLookInvert(), (ev) => {
    ev.target.checked = setLookInvert(ev.target.checked);
  });
  const vibration = checkbox("vibration", vibrationPreference.read(), (ev) =>
    vibrationPreference.write(ev.target.checked),
  );
  let padButtons = readPadButtons();
  const buttonStatus = settingStatus();
  const buttonSelects = new Map();
  const buttonLabels = new Map();
  const showButtons = () => {
    const family = padFamily();
    for (const button of REMAPPABLE_BUTTONS) {
      const name = buttonName(button, family);
      buttonSelects.get(button).value = padButtons[button] ?? "none";
      buttonSelects.get(button).setAttribute("aria-label", `Action for ${name}`);
      buttonLabels.get(button).textContent = name;
    }
  };
  const setPadButtons = (table, message) => {
    padButtons = validateButtonActions(table).actions;
    const changes = Object.fromEntries(
      REMAPPABLE_BUTTONS.filter((b) => padButtons[b] !== (BUTTON_ACTIONS[b] ?? "none")).map((b) => [b, padButtons[b]]),
    );
    if (Object.keys(changes).length) padButtonsPreference.write(changes);
    else padButtonsPreference.reset();
    onPadButtons?.(padButtons);
    showButtons();
    if (message) buttonStatus.textContent = message;
  };
  const buttonRows = h(
    "div",
    { class: "pad-button-rows", role: "group", "aria-label": "Gamepad buttons" },
    REMAPPABLE_BUTTONS.map((button) => {
      const label = h("span", { class: "binding-action" });
      const choice = h(
        "select",
        {
          "data-pad-button": String(button),
          onchange: (ev) => {
            const before = padButtons[button];
            const action = ev.target.value;
            const next = assignButton(padButtons, button, action);
            const moved = REMAPPABLE_BUTTONS.find((b) => b !== button && next[b] !== padButtons[b]);
            const family = padFamily();
            setPadButtons(
              next,
              moved != null
                ? `${buttonName(button, family)}: ${PAD_ACTION_LABELS[action]}. ${buttonName(moved, family)} now does ${PAD_ACTION_LABELS[before ?? "none"].toLowerCase()}.`
                : `${buttonName(button, family)}: ${PAD_ACTION_LABELS[action]}.`,
            );
          },
        },
        Object.entries(PAD_ACTION_LABELS).map(([value, text]) => h("option", { value }, text)),
      );
      buttonSelects.set(button, choice);
      buttonLabels.set(button, label);
      return h("label", { class: "binding-row pad-button-row" }, label, choice);
    }),
  );
  showButtons();
  const resetButtons = settingButton("Reset gamepad buttons", () =>
    setPadButtons({ ...BUTTON_ACTIONS }, "Gamepad buttons reset."),
  );

  // Steering wheel: rotation, lock and pedals.
  const steering = wheel?.settings ?? wheelSettings();
  const wheelStatus = settingStatus();
  const rotation = select(
    "rotation",
    WHEEL_ROTATIONS.map((d) => [d, `${d}°`]),
    steering.rotation,
    (ev) => wheel?.setSteering({ rotation: Number(ev.target.value) }),
  );
  const lock = select(
    "lock",
    STEERING_LOCKS.map((d) => [d, `${d}°`]),
    steering.lock,
    (ev) => wheel?.setSteering({ lock: Number(ev.target.value) }),
  );
  const learn = settingButton("Set up pedals", () => {
    const started = wheel?.learnPedals((step) => {
      wheelStatus.textContent =
        step === "throttle"
          ? "Press the accelerator all the way, then let it up."
          : step === "brake"
            ? "Now press the brake all the way, then let it up."
            : "Pedals set up for this wheel.";
    });
    if (!started) wheelStatus.textContent = "Connect a steering wheel and turn it or press a pedal first.";
  });
  const forget = settingButton("Forget pedals", () => {
    const cleared = wheel?.clearPedals();
    wheelStatus.textContent =
      cleared == null
        ? "No steering wheel is connected."
        : cleared
          ? "Pedal set-up cleared for this wheel."
          : "Pedal set-up cleared for this session only. The saved set-up could not be removed.";
  });

  // Touch and tilt.
  const range = select(
    "range",
    Object.keys(STEER_RANGES).map((name) => [name, RANGE_LABELS[name]]),
    touchRangePreference.read(),
    (ev) => {
      touchRangePreference.write(ev.target.value);
      onTouchRange?.(STEER_RANGES[ev.target.value]);
    },
  );
  const touchOptions = () => ({
    analog: analog.checked,
    size: size.value,
    opacity: Number(opacity.input.value),
    actions: actions.checked,
  });
  const applyTouch = () => {
    analogPedalsPreference.write(analog.checked);
    touchSizePreference.write(size.value);
    touchOpacityPreference.write(Number(opacity.input.value));
    touchActionsPreference.write(actions.checked);
    onTouch?.(touchOptions());
  };
  const analog = checkbox("analog", analogPedalsPreference.read(), applyTouch);
  const size = select(
    "size",
    TOUCH_SIZES.map((name) => [name, title(name)]),
    touchSizePreference.read(),
    applyTouch,
  );
  const opacity = percent("opacity", touchOpacityPreference.read(), { min: 40, step: 5, onInput: applyTouch });
  const actions = checkbox("actions", touchActionsPreference.read(), applyTouch);
  const tiltStatus = settingStatus();
  const tiltCheck = checkbox("tilt", tiltPreference.read() && !!tilt, async (ev) => {
    if (!ev.target.checked) {
      tiltPreference.write(false);
      tilt?.enable(false);
      tiltStatus.textContent = "";
      level.disabled = true;
      return;
    }
    // (iOS grants motion data only from a tap, so the change itself asks)
    const answer = tilt ? await requestTilt() : "unavailable";
    if (answer !== "granted") {
      ev.target.checked = false;
      tiltStatus.textContent = t(answer === "denied" ? "tilt.denied" : "tilt.unavailable");
      return;
    }
    tiltPreference.write(true);
    tilt.enable(true);
    level.disabled = false;
    tiltStatus.textContent = "Tilt to steer. Hold the device straight and choose Set level here.";
  });
  const level = settingButton(
    "Set level here",
    () => {
      tiltStatus.textContent = tilt?.setLevel() ? t("tilt.level") : t("tilt.unavailable");
    },
    { disabled: !tiltCheck.checked },
  );

  // Sound: a level for each group under the master volume, and the cues.
  splitSoundLevels();
  const volume = (suffix, saved, apply) =>
    percent(suffix, saved.read(), {
      onInput: (value) => {
        saved.write(value);
        apply?.(value / 100);
      },
    });
  const ambience = volume("ambience", ambienceVolumePreference, onAmbienceVolume);
  const street = volume("street", streetVolumePreference, onStreetVolume);
  const weather = volume("weather", weatherVolumePreference, onWeatherVolume);
  const alerts = volume("alerts", alertVolumePreference, onAlertVolume);
  const saved = (suffix, choice) =>
    checkbox(suffix, choice.read(), (ev) => {
      choice.write(ev.target.checked);
    });
  const chime = saved("chime", speedingChimePreference);
  const tones = saved("tones", toneCuesPreference);
  const sensor = saved("sensor", parkingSensorPreference);
  const autostart = saved("autostart", soundAutostartPreference);
  const soundStatus = settingStatus();
  const test = settingButton("Play test sound", () => {
    const result = testSound?.();
    if (result === "muted") soundStatus.textContent = "Volume is at zero. Turn it up to hear the test sound.";
    else if (result === "levels") soundStatus.textContent = "Turn up Alert volume or Engine and road volume.";
    else if (result === "unavailable") soundStatus.textContent = "The audio device is unavailable. Try again.";
    else
      soundStatus.textContent = result
        ? "Playing a chime and an engine rev."
        : "Sound is off. Turn it on with Sound or M first.";
  });
  const keys = drivingKeysSettings({ getBindings, setBindings, shortcutKeys });
  const sliderRow = ({ input, output }, name, help) => settingRow(input, name, help, { output });

  return {
    sections: {
      keyboard: [settingHeading("Driving keys"), keys.el],
      gamepad: [
        settingRow(
          response,
          "Gamepad steering",
          "Fine centre makes small stick movements steer gently; full travel is still full lock.",
        ),
        settingRow(pedals, "Gamepad pedals", "Which trigger accelerates."),
        settingRow(rumble, "Rumble", "How strongly the gamepad shakes on collisions, kerb strikes and slides."),
        settingRow(
          vibration,
          "Vibration on collisions",
          "Shakes the gamepad, or the phone with touch controls, on a collision or kerb strike.",
        ),
        settingRow(lookSpeed, "Camera stick speed", "How fast the right stick turns the 360° camera."),
        settingRow(invert, "Invert camera up and down", "Pushing the right stick up looks down instead of up."),
        settingHeading("Gamepad buttons"),
        buttonRows,
        settingActions(resetButtons),
        buttonStatus,
      ],
      wheel: [
        settingRow(rotation, "Wheel rotation", "Your wheel's full turn from lock to lock, as set in its own software."),
        settingRow(lock, "Steering lock", "How far you turn the wheel for the car's full steering. Less is quicker."),
        settingActions(learn, forget),
        wheelStatus,
      ],
      touch: [
        settingRow(range, "Touch steering slide", "How far a finger slides on the steering pad for full lock."),
        settingRow(
          size,
          "Touch control size",
          "Larger pedals and steering pad are easier to hit; compact leaves more of the road visible.",
        ),
        sliderRow(opacity, "Touch control opacity", "Lower lets more of the road show through the touch controls."),
        settingRow(analog, "Analog pedals", "The higher your finger on a pedal, the harder it presses."),
        settingRow(
          actions,
          "Show action buttons",
          "The row of autopilot, indicator, camera and other buttons. The pedals and steering stay without it.",
        ),
        settingRow(
          tiltCheck,
          "Tilt to steer",
          "Steer by tilting the device like a wheel. The touch pedals still set the speed.",
        ),
        settingActions(level),
        tiltStatus,
      ],
      levels: [
        sliderRow(ambience, "Engine and road volume", "Your car's engine, tyres, wind and wipers."),
        sliderRow(street, "Street volume", "Passing vehicles, bicycle bells and car doors."),
        sliderRow(weather, "Weather and birds volume", "Rain, wind in the trees, birds, crickets and the city's hum."),
        sliderRow(alerts, "Alert volume", "Horn, indicators, sirens, the reversing beeper and chimes."),
        settingActions(test),
        soundStatus,
      ],
      cues: [
        settingRow(
          tones,
          "Notice and limit tones",
          "One soft note when the road asks for something, and two when the speed limit changes.",
        ),
        settingRow(chime, "Speeding chime", "Once when you drive more than 10% over the limit by hand."),
        settingRow(
          sensor,
          "Parking sensor",
          "Beeps faster as you reverse towards something, with a steady tone when very close.",
        ),
        settingHeading("When it starts"),
        settingRow(
          autostart,
          "Start sound with the first key or tap",
          "Browsers only start sound after you interact, so this turns it on at your first key press or tap.",
        ),
      ],
    },
    refreshKeys: keys.refresh,
    vibration: () => vibration.checked,
    speedingChime: () => chime.checked,
    touchRange: () => STEER_RANGES[range.value],
    alertVolume: () => Number(alerts.input.value) / 100,
    ambienceVolume: () => Number(ambience.input.value) / 100,
    streetVolume: () => Number(street.input.value) / 100,
    weatherVolume: () => Number(weather.input.value) / 100,
    toneCues: () => tones.checked,
    parkingSensor: () => sensor.checked,
    autostart: () => autostart.checked,
    touchOptions,
    tiltOn: () => tiltCheck.checked,
    padButtons: () => padButtons,
    refreshPad: showButtons,
  };
}
