// Resolution that follows the device: when frames take longer than the device's goal (60 a second on
// a computer, 30 on a phone or tablet), the renderer's pixel ratio steps down from the quality
// preset's, and once frames have been quick again for a while it steps back up. Only the size of the
// drawing buffer changes: the scene, its level of detail and every effect stay as the preset has them,
// and the HUD, which the page draws, stays sharp.
//
// Fewer pixels help only a graphics chip that is behind. When two steps down leave frames about as long
// as before (the page thread is busy, or the browser is holding the frame rate down to save power), the
// full resolution comes back and the next try waits. One slow frame (a shader compile, a garbage
// collection) changes nothing, and a pause or a hidden tab (a gap of a second or more) is ignored.
import { QUALITY } from "./post.js";

// The frame rates the device check judges a device by (ui/device-check-result.js DEVICES).
export const GOAL_FPS = Object.freeze({ mobile: 30, desktop: 60 });

export const ADAPTIVE = {
  goalMs: 1000 / GOAL_FPS.desktop,
  scales: [1, 0.85, 0.7, 0.6], // the shares of the preset's pixel ratio: about 100, 72, 49 and 36% of its pixels
  slow: 1.25, // an average frame this many times the goal is running long
  fast: 0.8, // and one this share of it has room for more pixels
  frameMs: 18, // (a 60 Hz display shows no frame sooner than 16.7 ms: on one, this is quick)
  startS: 5, // seconds of frames after the street opens, or a new preset, that decide nothing
  settleS: 0.5, // and after each change, while the new buffers are made
  slowS: 2, // seconds of running long before a step down
  fastS: 8, // seconds of quick frames before a step up
  smoothingS: 0.5, // how far back the average looks
  worth: 0.9, // two steps down must bring frames to this share of their length, or they are undone
  stepWorth: 0.85, // (or the second alone to this share, on a street that grew busier meanwhile)
  retryS: 10, // a step up undone within this long counts as a failed try
  maxFastS: 256, // the longest wait before another try up, after failed ones doubled it
  restS: 60, // the wait after steps down that did not help, doubled each time
  maxRestS: 960,
  log: 20, // how many of the latest changes are kept (snapshot)
};

// The pixel ratio a preset asks for on this display (as SceneView.setQuality sets it).
export function presetPixelRatio(quality, dpr = globalThis.devicePixelRatio) {
  const q = QUALITY[quality] ?? QUALITY.high;
  return Number.isFinite(dpr) && dpr > 0 ? Math.min(dpr, q.pixelRatio) : 1;
}

// Whether a drive follows the device: as the link says (`?adaptive=1` or `0`), or as the setting does.
// A timed drive (`?stats=1`), a recorded comparison and a browser driven by a script stay as they are.
export function followsDevice({ link = null, setting = true, timed = false, recorded = false, scripted = false }) {
  if (link === "1") return true;
  return link !== "0" && setting && !timed && !recorded && !scripted;
}

export class AdaptiveResolution {
  constructor(view, options = {}) {
    this.view = view;
    this.options = { ...ADAPTIVE, ...options };
    this.enabled = true;
    this.held = false;
    this.changes = [];
    this.clock = 0; // seconds of frames seen
    this.reset();
    // (reachable from the view: `__jev.view.adaptive.snapshot()` in the console)
    if (view) view.adaptive = this;
  }

  get scale() {
    return this.options.scales[this.level];
  }

  // `ms`: how long the last frame took. Call it before drawing: a change clears the canvas. Returns
  // the scale now in use.
  update(ms) {
    const o = this.options;
    if (!this.enabled || this.held || !(ms > 0) || ms >= 1000) return this.scale;
    // Another preset, or something else that set the pixel ratio itself: start again from the preset.
    const ratio = this.view.renderer.getPixelRatio();
    if (this.quality !== this.view.quality || (this.applied !== null && ratio !== this.applied)) this.reset();
    this.clock += ms / 1000;
    if (this.clock < this.quietUntil) return this.scale;
    // (a single long frame counts as four of the goal's at most, or as twice the average of a device that
    // is always slower than that: it must still show whether fewer pixels help)
    const length = Math.min(ms, Math.max(o.goalMs * 4, (this.average ?? 0) * 2)),
      s = length / 1000;
    this.average =
      this.average === null ? length : this.average + (length - this.average) * (1 - Math.exp(-s / o.smoothingS));
    if (this.average > o.goalMs * o.slow) {
      this.slowFor += s;
      this.fastFor = 0;
    } else if (this.average < Math.max(o.goalMs * o.fast, o.frameMs)) {
      this.fastFor += s;
      this.slowFor = 0;
    } else this.slowFor = this.fastFor = 0;
    if (this.slowFor >= o.slowS) this.runningLong();
    else if (this.slowFor === 0 && this.clock > this.quietUntil + o.slowS) this.trial = null; // (it helped)
    if (this.fastFor >= this.wait && this.level > 0) {
      this.set(this.level - 1);
      this.raisedAt = this.clock;
    } else if (this.raisedAt !== null && this.clock - this.raisedAt > o.retryS) {
      // (the step up held: the next one waits the usual time again)
      this.raisedAt = null;
      this.wait = o.fastS;
    }
    return this.scale;
  }

  runningLong() {
    const o = this.options,
      last = o.scales.length - 1;
    const tried = this.trial ? this.level - this.trial.level : 0;
    if (tried > 0 && (tried >= 2 || this.level === last)) {
      const { level, average, before } = this.trial;
      this.trial = null;
      if (this.average > average * o.worth && this.average > before * o.stepWorth) {
        // Fewer pixels did not make frames shorter: give them back, and leave it for a while.
        this.set(level);
        this.restUntil = this.clock + this.rest;
        this.rest = Math.min(o.maxRestS, this.rest * 2);
        return;
      }
      this.rest = o.restS;
    }
    if (this.level === last || this.clock < this.restUntil) {
      this.slowFor = 0;
      return;
    }
    // A step up that had to be undone this soon was one step too many for this device: wait twice as
    // long before trying it again, so the resolution does not flip back and forth.
    if (this.raisedAt !== null && this.clock - this.raisedAt <= o.retryS)
      this.wait = Math.min(o.maxFastS, this.wait * 2);
    this.raisedAt = null;
    this.trial ??= { level: this.level, average: this.average, before: 0 };
    this.trial.before = this.average;
    this.set(this.level + 1);
  }

  // The preset's own resolution while something needs it (a photo, a replay, a timed drive); the
  // resolution in use before comes back afterwards.
  hold(on) {
    if (this.quality !== this.view?.quality) this.reset();
    if (this.held === !!on) return;
    this.held = !!on;
    if (this.held) {
      this.heldLevel = this.level;
      this.trial = null;
      if (this.level) this.set(0);
    } else if (this.heldLevel && this.enabled) this.set(this.heldLevel);
  }

  // Turned off, the preset's resolution comes back at once.
  setEnabled(on) {
    if (this.enabled === !!on) return;
    if (this.level) this.set(0);
    this.enabled = !!on;
    this.reset();
  }

  // The state as plain data: the scale, the smoothed frame time, how long frames have run slow or
  // quick, the waits before the next step up and the next try down, and the latest changes (seconds of
  // frames seen, from, to).
  snapshot() {
    return {
      enabled: this.enabled,
      held: this.held,
      scale: this.scale,
      goal_ms: this.options.goalMs,
      average_ms: this.average,
      slow_for_s: this.slowFor,
      fast_for_s: this.fastFor,
      step_up_wait_s: this.wait,
      rest_s: Math.max(0, this.restUntil - this.clock),
      changes: this.changes.map((change) => ({ ...change })),
    };
  }

  set(level) {
    const from = this.scale;
    this.level = level;
    if (this.options.log > 0) {
      this.changes.push({ at_s: Number(this.clock.toFixed(3)), from, to: this.scale });
      if (this.changes.length > this.options.log) this.changes.shift();
    }
    this.slowFor = this.fastFor = 0;
    this.average = null; // (the new size's frames decide the next step)
    this.quietUntil = this.clock + this.options.settleS;
    this.view.resolutionScale = this.scale;
    this.view.renderer.setPixelRatio(presetPixelRatio(this.view.quality) * this.scale);
    this.applied = this.view.renderer.getPixelRatio();
    this.view.resize();
  }

  reset() {
    this.quality = this.view?.quality;
    this.level = 0; // (in options.scales)
    this.heldLevel = 0;
    this.applied = null; // the pixel ratio this set last
    this.average = null;
    this.slowFor = this.fastFor = 0;
    this.wait = this.options.fastS; // seconds of quick frames the next step up needs
    this.raisedAt = null; // when the last step up was made
    this.trial = null; // the steps down being judged: where they began, and the average before the latest
    this.rest = this.options.restS;
    this.restUntil = 0;
    this.quietUntil = this.clock + this.options.startS;
    if (this.view) this.view.resolutionScale = 1;
  }
}
