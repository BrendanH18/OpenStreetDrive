// Driving with a steering wheel and pedals through the browser Gamepad API. Input only: like the
// gamepad (ui/gamepad.js) the wheel feeds the manual-drive path (ui/input.js), steering -1 to 1 and
// pedals 0 to 1.
//
// Wheels are recognised by name or USB id and left out of the gamepad source. The wheel's own
// rotation and the steering lock (how far it turns for the car's full lock) set the steering; a
// small dead zone hides sensor noise. Browsers report pedals as axes whose resting value differs
// from wheel to wheel, so pedals are learned once per wheel: press the accelerator, then the brake
// (a wheel that reports both on one axis is learned the same way). Until then a wheel with the
// standard layout uses its triggers, and any other wheel steers only. The paddles work the
// indicators.

import { IDLE, deadZone, padId, pressedEdges } from "./gamepad.js";

const NAME =
  /\b(?:wheel(?:base)?|driving force|g2[579]|g92[03]|dfgt|t300(?:rs)?|t150|tmx|t248|t500(?:rs)?|thrustmaster tx|t-gt|csl dd|gt dd pro|podium dd[12]|moza (?:racing )?r(?:3|5|9|12|16|21)|simagic (?:alpha|m10))\b/i;
// Vendor and product together: the same vendors also make controllers and accessories.
const IDS =
  /\b(?:046d[^0-9a-f]*(?:c24f|c260|c261|c262|c266|c267|c268|c29b|c298|c294|c299|c29a|c29c)|044f[^0-9a-f]*b66e)\b/i;

export function isWheel(pad) {
  const id = String(pad?.id || "");
  return !!id && (NAME.test(id) || IDS.test(id.replace(/(?:vendor|product):\s*/gi, "")));
}

// The wheel's full rotation (degrees lock to lock) and the steering lock: degrees of wheel turn
// for the car's full steering.
export const WHEEL_ROTATIONS = Object.freeze([270, 540, 900, 1080]);
export const STEERING_LOCKS = Object.freeze([90, 180, 270, 450, 900]);
export const WHEEL_DEAD_ZONE = 0.004;

// Steering from the wheel's axis (-1 to 1 over its rotation): turning `lock` degrees reaches full
// lock; past that it stays at ±1.
export function wheelSteer(axis, rotation = 900, lock = 270) {
  const turn = deadZone(axis, WHEEL_DEAD_ZONE);
  const r = WHEEL_ROTATIONS.includes(rotation) ? rotation : 900;
  const l = STEERING_LOCKS.includes(lock) ? lock : 270;
  return Math.max(-1, Math.min(1, (turn * r) / Math.min(r, l)));
}

// A pedal's travel from a learned axis: 0 at its rest value, 1 when pressed fully, whichever way the
// axis moves.
export function pedalValue(axes, pedal) {
  if (!pedal || !Number.isInteger(pedal.axis)) return 0;
  const v = axes?.[pedal.axis];
  if (!Number.isFinite(v) || !Number.isFinite(pedal.rest) || !Number.isFinite(pedal.full)) return 0;
  const span = pedal.full - pedal.rest;
  if (Math.abs(span) < 0.2) return 0;
  const u = (v - pedal.rest) / span;
  return u < 0.03 ? 0 : Math.min(1, u);
}

const validPedal = (p) =>
  p &&
  Number.isInteger(p.axis) &&
  p.axis >= 0 &&
  p.axis < 16 &&
  Number.isFinite(p.rest) &&
  Number.isFinite(p.full) &&
  Math.abs(p.full - p.rest) >= 0.2;
export const validPedals = (m) => !!m && validPedal(m.throttle) && validPedal(m.brake);

// Learns the pedal axes: `start()` with the wheel at rest, then `sample(axes)` each frame. The first
// axis pressed well away from rest becomes the accelerator, the next the brake (the same axis the
// other way for combined pedals). `step` is "throttle", "brake" or "done".
export class PedalLearner {
  start(axes) {
    this.rest = Array.from(axes || [], (v) => (Number.isFinite(v) ? v : 0));
    this.step = "throttle";
    this.result = {};
    this.peak = null;
  }
  sample(axes) {
    if (!this.step || this.step === "done") return this.step;
    let best = null;
    for (let i = 1; i < (axes?.length || 0); i++) {
      const v = axes[i];
      if (!Number.isFinite(v) || !Number.isFinite(this.rest[i])) continue;
      const moved = v - this.rest[i];
      if (
        this.step === "brake" &&
        i === this.result.throttle.axis &&
        Math.sign(moved) === Math.sign(this.result.throttle.full - this.result.throttle.rest)
      )
        continue;
      if (Math.abs(moved) >= 0.6 && (!best || Math.abs(moved) > Math.abs(best.moved))) best = { axis: i, moved, v };
    }
    if (best)
      this.peak =
        !this.peak || this.peak.axis !== best.axis || Math.abs(best.moved) > Math.abs(this.peak.moved)
          ? best
          : this.peak;
    // (the pedal is taken once it comes back up from the press)
    if (this.peak && Math.abs((axes[this.peak.axis] ?? 0) - this.rest[this.peak.axis]) < 0.25) {
      this.result[this.step] = { axis: this.peak.axis, rest: this.rest[this.peak.axis], full: this.peak.v };
      this.peak = null;
      this.step = this.step === "throttle" ? "brake" : "done";
    }
    return this.step;
  }
}

const PEDALS_KEY = "jev-wheel-pedals";
const SETTINGS_KEY = "jev-wheel-steering";
function readJSON(key) {
  try {
    const raw = globalThis.localStorage.getItem(key);
    const value = raw == null ? {} : JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
function writeJSON(key, value) {
  try {
    const store = globalThis.localStorage;
    if (!store) return false;
    if (value == null) store.removeItem(key);
    else store.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
// The saved pedals of the wheel with `id`, validated (null when none or broken).
export function savedPedals(id) {
  const m = readJSON(PEDALS_KEY)?.[id];
  return validPedals(m) ? m : null;
}
export function savePedals(id, pedals) {
  const next = readJSON(PEDALS_KEY);
  if (!next) return false;
  if (pedals == null) delete next[id];
  else if (validPedals(pedals)) next[id] = pedals;
  else return false;
  return writeJSON(PEDALS_KEY, Object.keys(next).length ? next : null);
}
export function wheelSettings() {
  const s = readJSON(SETTINGS_KEY);
  return {
    rotation: WHEEL_ROTATIONS.includes(s?.rotation) ? s.rotation : 900,
    lock: STEERING_LOCKS.includes(s?.lock) ? s.lock : 270,
  };
}
export function saveWheelSettings({ rotation, lock }, current = wheelSettings()) {
  const next = { ...current };
  if (WHEEL_ROTATIONS.includes(rotation)) next.rotation = rotation;
  if (STEERING_LOCKS.includes(lock)) next.lock = lock;
  writeJSON(SETTINGS_KEY, next);
  return next;
}

// The paddles behind the wheel (in the standard layout's bumper positions) work the indicators.
export const WHEEL_BUTTON_ACTIONS = Object.freeze({ 4: "signalLeft", 5: "signalRight", 9: "pause" });
export const DRIVING_RECENT_MS = 2000;

export class WheelInput {
  constructor({
    actions = {},
    getPads = null,
    blocked = () => false,
    onConnect = null,
    onDisconnect = null,
    now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
  } = {}) {
    this.kind = "wheel";
    Object.assign(this, { actions, blocked, onConnect, onDisconnect, now });
    this.getPads =
      getPads || (() => (typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() : []));
    this.state = { ...IDLE };
    this.pad = null;
    // (pedals are stored by the wheel's own id, so they follow it to another slot; `pad` adds the slot)
    this.pedalsKey = null;
    this.pedals = null;
    this.sessionPedals = new Map();
    this.held = [];
    this.waitForNeutral = false;
    this.learner = null;
    this.lastDriveAt = -Infinity;
    this.settings = wheelSettings();
    this.rawAxes = [];
  }

  setSteering(next) {
    this.settings = saveWheelSettings(next, this.settings);
    return this.settings;
  }

  // Keep an unsaved change (including Forget) across reconnects for this session.
  setPedals(pedals) {
    this.pedals = pedals;
    const saved = savePedals(this.pedalsKey, pedals);
    if (saved) this.sessionPedals.delete(this.pedalsKey);
    else this.sessionPedals.set(this.pedalsKey, pedals);
    return saved;
  }

  // Start learning the pedals of the connected wheel. `onStep(step)` hears "throttle", "brake" and
  // "done". Returns false with no wheel connected.
  learnPedals(onStep = null) {
    const pad = this.current();
    if (!pad) return false;
    this.learner = new PedalLearner();
    this.learner.start(pad.axes);
    this.learner.onStep = onStep;
    onStep?.("throttle");
    return true;
  }
  // Null with no device, otherwise whether the change was saved.
  clearPedals() {
    this.learner = null;
    if (!this.pad) return null;
    this.release();
    return this.setPedals(null);
  }

  current() {
    try {
      return Array.from(this.getPads() || []).find((p) => p && p.connected !== false && isWheel(p)) || null;
    } catch {
      return null;
    }
  }

  release() {
    this.state = { ...IDLE };
    this.waitForNeutral = true;
  }

  raw() {
    return this.pad ? { axes: this.rawAxes.slice(0, 6) } : null;
  }

  // The controls the wheel gives now, read without driving anything (for the controls test, which is
  // open while the drive is blocked); null without a wheel.
  preview() {
    const pad = this.pad ? this.current() : null;
    return pad ? this.read(pad) : null;
  }

  // The controls a wheel gives now.
  read(pad) {
    const axes = pad.axes || [];
    const steer = wheelSteer(axes[0], this.settings.rotation, this.settings.lock);
    let throttle = 0,
      brake = 0;
    if (this.pedals) {
      throttle = pedalValue(axes, this.pedals.throttle);
      brake = pedalValue(axes, this.pedals.brake);
    } else if (pad.mapping === "standard") {
      const trigger = (i) => {
        const b = pad.buttons?.[i];
        const v = typeof b === "number" ? b : Number.isFinite(b?.value) ? b.value : Number(!!b?.pressed);
        return Math.max(0, Math.min(1, v || 0));
      };
      throttle = trigger(7);
      brake = trigger(6);
    }
    return { steer, throttle, brake, hardBrake: false };
  }

  poll(allowActions = true) {
    const now = this.now();
    const pad = this.current();
    const id = pad ? padId(pad) : null;
    this.rawAxes = pad ? Array.from(pad.axes || []) : [];
    if (id !== this.pad) {
      const before = this.pad;
      const driving = now - this.lastDriveAt < DRIVING_RECENT_MS;
      this.pad = id;
      this.pedalsKey = pad ? pad.id || id : null;
      this.pedals = this.sessionPedals.has(this.pedalsKey)
        ? this.sessionPedals.get(this.pedalsKey)
        : pad
          ? savedPedals(this.pedalsKey)
          : null;
      this.held = pad ? pressedEdges([], pad.buttons).held : [];
      this.waitForNeutral = true;
      this.learner = null;
      this.lastDriveAt = -Infinity;
      if (before && this.onDisconnect) this.onDisconnect(before, { driving });
      if (pad && this.onConnect) this.onConnect(pad, { pedals: !!this.pedals || pad.mapping === "standard" });
      this.state = { ...IDLE };
      return this.state;
    }
    if (!pad) return (this.state = { ...IDLE });
    if (this.learner) {
      const { step: before, onStep } = this.learner;
      const step = this.learner.sample(pad.axes);
      if (step === "done") {
        this.setPedals(this.learner.result);
        this.learner = null;
        this.waitForNeutral = true;
      }
      if (step !== before) onStep?.(step);
      return (this.state = { ...IDLE });
    }
    const { edges, held } = pressedEdges(this.held, pad.buttons);
    this.held = held;
    if (this.blocked()) {
      this.waitForNeutral = true;
      return (this.state = { ...IDLE });
    }
    const state = this.read(pad);
    // (pedals already pressed as the wheel appears, or through a dialog, wait for a release)
    if (this.waitForNeutral) {
      this.waitForNeutral = state.throttle > 0 || state.brake > 0;
      if (this.waitForNeutral) return (this.state = { ...IDLE, steer: state.steer });
    }
    this.state = state;
    if (state.throttle || state.brake || Math.abs(state.steer) > 0.05) this.lastDriveAt = now;
    if (!allowActions) return state;
    for (const i of edges) {
      const name = WHEEL_BUTTON_ACTIONS[i];
      if (name && typeof this.actions[name] === "function") this.actions[name]();
      if (this.blocked()) {
        this.release();
        break;
      }
    }
    return this.state;
  }
}
