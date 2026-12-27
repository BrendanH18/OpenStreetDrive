// Feedback and assists around manual driving, kept out of main.js: the Controls, Sound
// and Accessibility settings, the driving keys (with the keyboard help kept in step), the
// steering wheel and tilt sources, haptic, sound, caption and screen-reader feedback for incidents,
// the speeding chime, spoken guidance and the spoken status. Display and input only: nothing here
// writes simulation state (the world is only read: the car, its road and what is near it).

import { $, h } from "../common.js";
import { accessibilitySettings } from "./a11y-settings.js";
import { Announcer, incidentsReadout, statusReadout } from "./announcer.js";
import { RangeRate, parkingInterval, rearGap } from "./audio-cues.js";
import { SoundScene } from "./audio-scene.js";
import { Captions, soundCaption } from "./captions.js";
import { controlsSettings, tiltPreference } from "./controls-settings.js";
import { SpeedingCue } from "./drive-audio.js";
import { BUTTON, BUTTON_ACTIONS, PAD_ACTION_LABELS, buttonName, deviceName, getPedalLayout } from "./gamepad.js";
import { usableBindings } from "./guidance.js";
import { HelpView } from "./help-view.js";
import { SHORTCUT_KEYS } from "./input.js";
import { InputMonitor } from "./input-monitor.js";
import { bindingKeys, bindingsPreference, copyBindings } from "./key-bindings.js";
import { Narrator } from "./narrator.js";
import { t } from "./strings.js";
import { TiltSteering } from "./tilt.js";
import { WheelInput, isWheel } from "./wheel.js";

// The physical and spoken feedback for a drive event: gamepad rumble (strength, ms), a phone
// vibration (ms), an impact sound (strength), an assertive announcement and a caption. Null for
// other events.
export function incidentFeedback(ev) {
  if (ev?.type === "collision") {
    const what = String(ev.kind || "object").replace(/_/g, " ");
    return { rumble: [1, 260], buzz: 120, impact: 1, say: t("incident.collision", { what }), caption: "collision" };
  }
  if (ev?.type === "kerb_strike")
    return { rumble: [0.45, 120], buzz: 50, impact: 0.35, say: t("incident.kerb"), caption: "kerb" };
  return null;
}

// The things in the sound scene worth a caption (ui/audio-scene.js).
const CAPTIONED = new Set(["bike", "doorOpen", "tram", "air", "goose", "bump"]);
// A new limit is sounded once it has held this long, so a corner clipped past another street is not one.
const LIMIT_HOLD_S = 0.8;

// The vehicles within earshot of the car (for the city's background hum). Read only.
export function trafficNear(world, radius = 80) {
  const ego = world?.ego;
  if (!ego || !Array.isArray(world.npcs)) return 0;
  let n = 0;
  for (const v of world.npcs) if (Math.abs(v.x - ego.x) < radius && Math.abs(v.y - ego.y) < radius) n++;
  return n;
}

// A second press of the status key within this long reads the drive's incidents.
export const STATUS_REPEAT_MS = 3000;

// Extra keyboard help rows (the static list in index.html covers the rest).
const HELP_ROWS = [
  ["K", "Read out speed, limit, street, heading, guidance and conditions; press again for the drive's incidents"],
  ["+ / −", "Zoom the focused driving view; double-click or double-tap recentres it"],
];

export class DriveAssists {
  constructor({
    input,
    audio,
    getTouch = () => null,
    settingsRoot = $("#settings"),
    keysHelp = $("#keys-help"),
    blocked = () => false,
    onFirstDrive = null,
  }) {
    Object.assign(this, { input, audio, getTouch });
    this.pad = null;
    this.hooks = { blocked, badge: null, lost: null };
    this.announcer = new Announcer();
    this.captions = new Captions();
    this.narrator = new Narrator();
    this.speeding = new SpeedingCue();
    this.ears = new SoundScene();
    this.struck = null; // (what the car hit in this step, if anything)
    this.limit = null; // (the limit last sounded, and one waiting to be)
    this.nextLimit = null;
    this.limitSince = 0;
    this.kerbStrikes = 0;
    this.lastStatusAt = -Infinity;
    this.wasAutopilot = null;
    this.wasFinished = false;
    this.lastSide = null;
    this.ranges = new Map();
    this.keyPreference = bindingsPreference(SHORTCUT_KEYS);
    input.setBindings(this.keyPreference.read());
    // A steering wheel and tilt steering are input sources of their own (ui/wheel.js, ui/tilt.js).
    this.wheel = input.addSource(
      new WheelInput({
        actions: input.actions,
        blocked: () => input.isBlocked() || this.hooks.blocked(),
        onConnect: (pad, { pedals }) => {
          const name = deviceName(pad, "wheel");
          this.hooks.badge?.(
            `STEERING WHEEL CONNECTED · ${name} · ${pedals ? "paddles indicate" : "set up its pedals in Settings › Controls"}`,
          );
        },
        onDisconnect: (_id, { driving }) => this.hooks.lost?.(driving, "STEERING WHEEL"),
      }),
    );
    this.tilt = input.addSource(new TiltSteering());
    if (tiltPreference.read()) this.tilt.enable(true);
    this.controls = controlsSettings({
      getBindings: () => input.bindings,
      setBindings: (bindings) => this.setBindings(bindings),
      shortcutKeys: SHORTCUT_KEYS,
      onTouchRange: (px) => this.getTouch()?.setRange(px),
      onAlertVolume: (value) => audio.setAlertVolume(value),
      onAmbienceVolume: (value) => audio.setAmbienceVolume?.(value),
      onStreetVolume: (value) => audio.setStreetVolume?.(value),
      onWeatherVolume: (value) => audio.setWeatherVolume?.(value),
      onPadButtons: (table) => {
        this.pad?.setButtonActions(table);
        this.labelPad(this.padFamily);
      },
      onTouch: () => this.applyTouch(),
      padFamily: () => this.pad?.family() ?? "xbox",
      wheel: this.wheel,
      tilt: this.tilt,
      testSound: () => {
        if (!audio.enabled) return false;
        if (audio.volume === 0) return "muted";
        if (audio.levels.car === 0 && audio.levels.signals === 0) return "levels";
        return audio.test?.() === false ? "unavailable" : true;
      },
    });
    audio.setAlertVolume(this.controls.alertVolume());
    audio.setAmbienceVolume?.(this.controls.ambienceVolume());
    audio.setStreetVolume?.(this.controls.streetVolume());
    audio.setWeatherVolume?.(this.controls.weatherVolume());
    this.monitor = new InputMonitor({ describe: () => input.describe() });
    this.a11y = accessibilitySettings({
      systemMotion: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null,
      onChange: (name) => this.applyAccessibility(name),
    });
    this.applyAccessibility();
    // (index.html keeps a place for each section on its page of Settings)
    const sections = { ...this.controls.sections, ...this.a11y.sections, monitor: [this.monitor.el] };
    for (const [name, nodes] of Object.entries(sections))
      settingsRoot?.querySelector(`[data-settings-slot="${name}"]`)?.replaceWith(...nodes);
    this.extendHelp(keysHelp);
    this.showBindings();
    if (keysHelp?.querySelector(".keys-section-heading"))
      this.help = new HelpView(keysHelp, {
        getBindings: () => input.bindings,
        shortcutsEnabled: input.actions.shortcutsEnabled,
        onFirstDrive,
      });
    $("#letter-shortcuts")?.addEventListener("change", () => this.showBindings());
    input.onDevice = () => this.monitor.update();
    this.autostart();
  }

  // The gamepad source (main.js creates it): wheels are left to the wheel source, and the saved
  // button table applies.
  get gamepad() {
    return this.pad;
  }
  set gamepad(pad) {
    this.pad = pad;
    if (!pad) return;
    pad.ignore = isWheel;
    pad.setButtonActions?.(this.controls.padButtons());
    this.labelPad(pad.family());
  }

  // main.js's notices: `badge(text)` for a connection, `lost(driving, what)` when a device goes.
  connect({ badge, lost }) {
    Object.assign(this.hooks, { badge, lost });
  }

  // The touch steering slide the settings ask for (for TouchControls).
  touchRange() {
    return this.controls.touchRange();
  }

  // Apply the touch options to the controls once they exist (and whenever they change).
  applyTouch(touch = this.getTouch()) {
    if (!touch) return;
    const { analog, size, opacity, actions } = this.controls.touchOptions();
    touch.setAnalogPedals?.(analog);
    touch.setSize?.(size);
    touch.setOpacity?.(opacity);
    touch.showActions?.(actions);
    touch.haptics = this.controls.vibration();
  }

  applyAccessibility(name = null) {
    const v = this.a11y.values;
    if (!name || name === "captions") this.captions.setEnabled(v.captions);
    if (!name || name === "mono") this.audio.setMono?.(v.mono);
    if (!name || name === "sticky") this.input.setSticky?.(v.sticky);
    if (!name || name === "steerRamp") this.input.setSteerRamp?.(this.a11y.steerRamp());
    if (!name || name === "guidance") this.narrator.reset();
    if (name === "motion") this.onMotionChange?.();
  }

  // Whether the interface should hold still (for the camera motion default in main.js).
  reducedMotion() {
    return this.a11y.reducedMotion();
  }

  // Turn sound on at the first key press or tap when the setting asks (browsers need a gesture).
  // The sound key and button are left alone: they toggle sound themselves.
  autostart() {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    const start = (ev) => {
      if (!this.controls.autostart()) return;
      const key = typeof ev.key === "string" ? ev.key.toLowerCase() : "";
      if (key === "m" || ev.target?.closest?.("#drive-sound")) return;
      window.removeEventListener("keydown", start, true);
      window.removeEventListener("pointerdown", start, true);
      if (!this.audio.enabled) void this.audio.toggle();
    };
    window.addEventListener("keydown", start, true);
    window.addEventListener("pointerdown", start, true);
  }

  setBindings(bindings) {
    this.input.setBindings(copyBindings(bindings));
    this.keyPreference.write(this.input.bindings);
    this.showBindings();
  }

  extendHelp(keysHelp) {
    const lists = keysHelp?.querySelectorAll("dl");
    if (!lists?.length) return;
    const rows = (items) =>
      items.flatMap(([keys, text]) => [
        h("dt", {}, ...keys.split(" / ").flatMap((k, i) => [i ? " / " : "", h("kbd", {}, k)])),
        h("dd", {}, text),
      ]);
    lists[0].append(...rows(HELP_ROWS));
    const pad = lists[lists.length - 1];
    const position = (kbd) => BUTTON[kbd.textContent.toUpperCase()];
    pad.append(...rows([["LS / RS", ""]]));
    this.padRows = [];
    for (const term of pad.querySelectorAll("dt")) {
      const buttons = [...term.querySelectorAll("kbd")].map(position);
      if (buttons.some((button) => Object.hasOwn(BUTTON_ACTIONS, button)))
        this.padRows.push({ buttons, detail: term.nextElementSibling });
    }
    this.padNavigation = h("dd");
    pad.append(
      h("dt", {}, "Right stick"),
      h("dd", {}, "Turn the 360° camera"),
      h("dt", {}, "In dialogs"),
      this.padNavigation,
      ...rows([["LB / RB", "In dialogs: previous / next tab"]]),
      h("dt", {}, "Steering wheel"),
      h(
        "dd",
        {},
        "Steer and use the pedals; the paddles work the indicators. Set up the pedals in Settings › Controls.",
      ),
    );
    // (the static rows name Xbox buttons: mark them so they follow the pad in use)
    for (const kbd of pad.querySelectorAll("kbd")) kbd.dataset.padButton = String(position(kbd));
    this.padHelp = pad;
    this.labelPad("xbox");
  }

  // Driving follows the button table. Dialog navigation always uses the same physical buttons.
  labelPad(family) {
    this.padFamily = family;
    this.pedalLayout = getPedalLayout();
    if (!this.padHelp) return;
    const actions = this.pad?.buttonActions ?? this.controls.padButtons();
    const action = (button) => (button === BUTTON.A ? "Hard brake (hold)" : PAD_ACTION_LABELS[actions[button]]);
    for (const { buttons, detail } of this.padRows) detail.textContent = buttons.map(action).join(" / ");
    const select = buttonName(BUTTON.A, family);
    const back = buttonName(BUTTON.B, family);
    this.padNavigation.textContent = `D-pad or left stick moves, ← → adjust, ${select} selects, ${back} goes back`;
    for (const kbd of this.padHelp.querySelectorAll("kbd[data-pad-button]")) {
      let button = Number(kbd.dataset.padButton);
      if (this.pedalLayout === "swapped" && (button === BUTTON.LT || button === BUTTON.RT))
        button = button === BUTTON.LT ? BUTTON.RT : BUTTON.LT;
      const name = buttonName(button, family);
      if (kbd.textContent !== name) kbd.textContent = name;
    }
  }

  // Keep the keyboard help's driving rows on the keys in use.
  showBindings() {
    const shortcuts = this.input.actions.shortcutsEnabled?.() !== false;
    const b = usableBindings(this.input.bindings, shortcuts);
    const drive = ["throttle", "left", "brake", "right"];
    $("#keyboard-drive-keys")?.replaceChildren(
      ...(drive.every((action) => b[action].length) ? bindingKeys(b, drive) : ["Set keys in Settings › Controls"]),
    );
    $("#keyboard-hard-brake-keys")?.replaceChildren(...(b.hardBrake.length ? bindingKeys(b, ["hardBrake"]) : ["Off"]));
    this.controls.refreshKeys();
    this.help?.refresh();
  }

  // Feedback for this step's drive events.
  events(events) {
    this.struck = null;
    for (const ev of events || []) {
      const feedback = incidentFeedback(ev);
      if (!feedback) continue;
      this.struck = ev.type;
      if (ev.type === "kerb_strike") this.kerbStrikes++;
      if (this.controls.vibration()) {
        this.pad?.rumble(...feedback.rumble);
        this.getTouch()?.buzz(feedback.buzz);
      }
      this.audio.impact(feedback.impact);
      this.captions.show(feedback.caption, t(`caption.${feedback.caption}`), 1500);
      this.announcer.say(feedback.say, { assertive: true });
    }
  }

  // A new drive: incident counts start again.
  resetDrive() {
    this.kerbStrikes = 0;
    this.limit = null;
    this.ears.reset();
    this.lastStatusAt = -Infinity;
  }

  // Another drive on this street (main.js): nothing of the last one is news to it, its end included.
  newDrive() {
    this.resetDrive();
    this.captions.clear();
    this.struck = null;
    this.wasAutopilot = null;
    this.wasFinished = false;
    this.narrator.reset();
    this.speeding = new SpeedingCue();
    this.ranges.clear();
  }

  // The horn: plays with sound on and is captioned either way. Returns whether it sounded.
  horn() {
    this.captions.show("horn", t("caption.horn"), 900);
    if (!this.audio.enabled) return false;
    this.audio.horn();
    return true;
  }

  // The indicator relay, as the lamp lights (`on`) and goes out.
  blink(on, side) {
    if (on) this.lastSide = side;
    if (this.audio.enabled) {
      if (on) this.audio.tick(side);
      else this.audio.tock?.(this.lastSide);
    }
  }

  // A feature's sound this frame: `name` from its record, `distance` m (Infinity: none) at sim time
  // `t`; the caption says whether it is coming or going.
  sound(name, distance, t) {
    if (!this.captions.enabled) return;
    if (!this.ranges.has(name)) this.ranges.set(name, new RangeRate(0.2));
    const range = this.ranges.get(name);
    if (!Number.isFinite(distance) || distance >= 260) {
      range.reset();
      return this.captions.drop(`sound:${name}`);
    }
    range.update(distance, t);
    this.captions.show(`sound:${name}`, soundCaption(name, distance, range.trend()), 1200);
  }

  // Photo mode's shutter.
  shutter() {
    this.captions.show("shutter", t("caption.shutter"), 900);
    if (this.audio.enabled) this.audio.shutter?.();
  }

  // Where the drive is heard from (main.js): the camera, the city and the wipers (SoundScene.hear).
  hear(links) {
    this.ears.hear(links);
  }

  // A notice came up on the HUD (hud.js). One that asks something of the driver sounds a soft note, and its
  // words are on screen already, so it needs no caption. An alert (a rule broken, a crash) sounds the low
  // one: after the crash itself, and not at all for a kerb, whose knock is enough.
  notice(kind) {
    if (kind === "safety") {
      if (this.controls.toneCues()) this.audio.notice?.();
    } else if (kind === "alert" && this.struck !== "kerb_strike") {
      this.audio.incident?.(this.struck === "collision" ? 0.7 : 0);
      this.captions.show("incident", t("caption.incident"), 1300);
    }
  }

  // What there is to hear from the world this frame (read only, ui/audio-scene.js), with the pedal, the gap
  // behind while reversing with the sensor on, and the traffic within earshot.
  soundScene(world, throttle) {
    const ego = world?.ego,
      scene = this.ears;
    if (!world?.paused && (this.audio.enabled || this.captions.enabled)) {
      scene.read(world);
      if (this.captions.enabled) this.captionScene(scene);
    } else scene.eventCount = 0;
    scene.throttle = throttle;
    scene.traffic = trafficNear(world);
    scene.rearGap = undefined;
    if (ego && this.controls.parkingSensor() && Number.isFinite(ego.v) && ego.v < -0.1) {
      let near = [];
      try {
        near = world.obstaclesNear(ego.x, ego.y, 8);
      } catch {
        near = [];
      }
      scene.rearGap = rearGap(ego, near);
    }
    this.scene = scene;
    return scene;
  }

  // Name what happens in the scene for those who cannot hear it.
  captionScene(scene) {
    for (let i = 0; i < scene.eventCount; i++) {
      const { name, distance, level } = scene.events[i];
      if (!CAPTIONED.has(name) || (name === "bump" && level < 0.6)) continue;
      this.captions.show(name, soundCaption(name, distance), 1500);
    }
    if (scene.crossing.distance < Infinity)
      this.captions.show("crossing", soundCaption("crossing", scene.crossing.distance), 900);
  }

  // Two notes for a new speed limit, up or down, once it has held a moment.
  limitChange(limit, now) {
    if (!(limit > 0)) return;
    if (this.limit === null) this.limit = this.nextLimit = limit;
    if (limit !== this.nextLimit) {
      this.nextLimit = limit;
      this.limitSince = now;
    }
    if (limit === this.limit || Math.abs(now - this.limitSince) < LIMIT_HOLD_S) return;
    const up = limit > this.limit;
    this.limit = limit;
    if (!this.controls.toneCues()) return;
    this.audio.limit?.(up);
    this.captions.show("limit", t(up ? "caption.limit.up" : "caption.limit.down"), 1300);
  }

  // Once a frame: the speeding chime while driving by hand, spoken guidance, captions for the
  // ongoing sounds, rumble while sliding, the controls test and the pad's button names.
  frame({
    speed,
    limit,
    units,
    manual,
    paused,
    ego = null,
    signal = null,
    nav = null,
    autopilot = false,
    finished = false,
    clean = false,
    reversing = false,
  }) {
    const chime = !paused && this.speeding.check(speed, limit, manual);
    if (chime && this.controls.speedingChime()) {
      if (this.audio.enabled) this.audio.chime();
      this.captions.show("chime", t("caption.chime"), 1200);
    }
    this.audio.nextTurn = nav?.next_turn ?? null;
    if (!manual)
      this.limit = null; // (the autopilot minds the limit, and the one it hands back on is not news)
    else if (!paused) this.limitChange(limit, this.ears.t ?? 0);
    if (this.wasAutopilot != null && autopilot !== this.wasAutopilot) {
      if (this.audio.enabled) this.audio.handover?.(autopilot);
      this.captions.show("autopilot", t(autopilot ? "caption.autopilot.on" : "caption.autopilot.off"), 1300);
    }
    this.wasAutopilot = autopilot;
    // (a drive given up, or replaced by another, ends without a tone)
    if (finished && !this.wasFinished && (finished === true || finished === "arrived" || finished === "finished")) {
      if (this.audio.enabled) this.audio.arrival?.(clean);
      this.captions.show("arrival", t(clean ? "caption.finish" : "caption.arrival"), 1600);
    }
    this.wasFinished = finished;
    if (this.a11y.values.guidance) {
      const lines = this.narrator.frame({
        nav,
        limitMps: limit,
        units,
        autopilot,
        paused,
        signal,
        finished,
        speeding: chime,
      });
      for (const line of lines) this.announcer.say(line.text, { assertive: line.assertive });
    }
    if (this.captions.enabled) {
      if (signal && !paused) this.captions.show("indicator", t(`caption.indicator.${signal}`), 1000);
      if (reversing && !paused) {
        const gap = this.scene?.rearGap;
        const interval = parkingInterval(gap);
        if (interval != null)
          this.captions.show(
            "reverse",
            interval === 0 ? t("caption.parking.close") : t("caption.parking", { distance: Math.round(gap * 10) / 10 }),
            700,
          );
        else this.captions.show("reverse", t("caption.reverse"), 1000);
      }
      if (ego && !paused && ego.slipping > 0.3) this.captions.show("tyres", t("caption.tyres"), 700);
      this.captions.tick();
    }
    if (ego && manual && !paused && this.controls.vibration()) this.pad?.slide(ego.slipping);
    const touch = this.getTouch();
    if (touch) touch.haptics = this.controls.vibration();
    const family = this.pad?.family() ?? "xbox";
    if (family !== this.padFamily || getPedalLayout() !== this.pedalLayout) {
      this.labelPad(family);
      this.controls.refreshPad?.();
    }
    this.monitor.update();
  }

  // The status key (K): read the driving status aloud; a second press soon after reads the
  // drive's incidents.
  speakStatus(state, now = Date.now()) {
    const again = now - this.lastStatusAt < STATUS_REPEAT_MS;
    this.lastStatusAt = again ? -Infinity : now;
    this.announcer.say(again ? incidentsReadout(state.violations, this.kerbStrikes) : statusReadout(state), {
      force: true,
    });
  }
}
