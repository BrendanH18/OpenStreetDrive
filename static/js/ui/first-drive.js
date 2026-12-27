// A newcomer's first minutes at the wheel: set off and steer, slow down, hand over to the autopilot, rewind.
// Each is shown once, on its own, beside the thing it is about, and goes when it has been done, which may
// be before it was ever shown. Skip passes over one and Skip all the rest; what is done or skipped is
// remembered in this browser. Display only: it reads the drive and writes nothing to it.
import { $, h } from "../common.js";
import { readPadButtons } from "./controls-settings.js";
import { driveIcon } from "./drive-icons.js";
import { BUTTON, REMAPPABLE_BUTTONS, buttonName, getPedalLayout } from "./gamepad.js";
import { usableBindings } from "./guidance.js";
import { keyLabel } from "./key-bindings.js";
import { preference } from "./preferences.js";

export const FIRST_STEPS = Object.freeze(["go", "brake", "autopilot", "rewind"]);
const REST_MS = 1600; // between one hint and the next
const DONE_MS = 1100; // how long a finished hint says so
const RECORDED = 24; // checkpoints worth rewinding over: twelve seconds

export const firstDrivePreference = (storage) =>
  preference("first-drive", [], storage, {
    valid: (value) => Array.isArray(value) && value.every((step) => FIRST_STEPS.includes(step)),
  });

// What each step waits for, and when it can be shown. `now` is main.js's reading of the drive:
// { speed, steer, braking, autopilot, route, reviewing, recorded }, speeds in m/s and `steer` in radians.
export class FirstDriveSteps {
  constructor(done = []) {
    this.done = new Set(done);
    this.rolled = this.steered = this.peak = this.handed = 0;
  }

  get left() {
    return FIRST_STEPS.filter((step) => !this.done.has(step));
  }

  // Takes in `dt` seconds of the drive and returns the steps it finished.
  watch(now, dt) {
    const speed = Math.abs(now.speed) || 0;
    const mine = !now.autopilot && !now.reviewing;
    if (mine) {
      this.rolled += speed * dt;
      if (speed > 1.5 && Math.abs(now.steer) > 0.04) this.steered += dt;
      this.peak = now.braking ? this.peak : Math.max(speed, this.peak * (1 - Math.min(1, dt)));
    } else this.peak = 0;
    this.handed = now.autopilot && !now.reviewing ? this.handed + dt : 0;
    const finished = {
      go: this.rolled > 12 && this.steered > 0.3,
      brake: mine && now.braking && this.peak > 4 && speed < this.peak * 0.4,
      autopilot: this.handed > 0.6,
      rewind: now.reviewing,
    };
    return this.finish(this.left.filter((step) => finished[step]));
  }

  finish(steps) {
    for (const step of steps) this.done.add(step);
    return steps;
  }

  // The step to show now, or null when none of those left fits what is going on.
  next(now) {
    if (now.reviewing) return null;
    const fits = {
      go: !now.autopilot,
      brake: !now.autopilot && Math.abs(now.speed) > 5,
      autopilot: !now.autopilot && now.route,
      rewind: now.recorded >= RECORDED,
    };
    return this.left.find((step) => fits[step]) ?? null;
  }
}

// A hint stays up while its step is being done: braking through the braking, and the autopilot's through the
// moment it takes to count.
export function holds(shown, now) {
  if (now.quiet || now.reviewing) return false;
  return shown === "brake" ? !now.autopilot : shown === "autopilot" && now.autopilot;
}

// Where a hint of `size` stands by its target: over one in the lower half of the window, under one in the
// upper half, kept `gap` inside the window. `arrow` is how far along the hint its pointer stands.
// `keep` is what it must not cover (the speed and the notices): it stands above those instead.
export function placeHint(target, size, view, gap = 12, keep = []) {
  const middle = target.left + target.width / 2;
  const left = Math.max(gap, Math.min(view.width - size.width - gap, middle - size.width / 2));
  const above = target.top + target.height / 2 > view.height / 2;
  let top = above ? target.top - size.height - gap : target.top + target.height + gap;
  for (const part of above ? [...keep].sort((a, b) => b.top - a.top) : [])
    if (left < part.right && left + size.width > part.left && top < part.bottom && top + size.height > part.top)
      top = part.top - size.height - gap;
  return {
    left,
    top: Math.max(gap, Math.min(view.height - size.height - gap, top)),
    above,
    arrow: Math.max(18, Math.min(size.width - 18, middle - left)),
  };
}

const key = (name) => h("kbd", {}, name);
// (on a phone's side the speed and the notices stand at the top, where a hint cannot go over them)
const lower = (rect) => rect.height > 0 && rect.top > window.innerHeight / 2;

export class FirstDrive {
  // `active` is false for a player who already knows the way round: nothing shows until restart().
  // `read()` gives the drive as FirstDriveSteps wants it, with `quiet` while something else has the
  // screen and `device`, what the player last drove with. `targets` lists where the thing each step is about
  // may be: the first of them on screen is pointed at. `keep` lists what a hint must leave in view.
  constructor({
    root,
    read,
    targets,
    bindings,
    keep = [],
    padFamily = () => "xbox",
    padButtons = readPadButtons,
    shortcutsEnabled = () => $("#letter-shortcuts")?.checked !== false,
    active = true,
    storage,
  }) {
    Object.assign(this, { read, targets, bindings, keep, padFamily, padButtons, shortcutsEnabled, active });
    this.saved = firstDrivePreference(storage);
    this.steps = new FirstDriveSteps(this.saved.read());
    this.shown = null;
    this.restUntil = 0;
    this.text = h("p", { class: "first-hint-text", role: "status", "aria-live": "polite" });
    this.count = h("span", { class: "first-hint-count" });
    this.actions = h(
      "div",
      { class: "first-hint-actions" },
      this.count,
      h("button", { type: "button", class: "first-hint-skip", onclick: () => this.skip() }, "Skip"),
      h("button", { type: "button", class: "first-hint-skip", onclick: () => this.skip(true) }, "Skip all"),
    );
    this.el = h(
      "div",
      { class: "first-hint", role: "group", "aria-label": "First drive", hidden: true },
      this.text,
      this.actions,
    );
    root.append(this.el);
  }

  // Another drive on this street (main.js): the steps still to learn, or none for who knows the way round.
  newDrive(active) {
    this.active = active;
    this.steps = new FirstDriveSteps(this.saved.read());
    this.hide(performance.now());
    this.restUntil = 0;
  }

  // What a step says, for the keys, pad or touch controls in use. `folded` is a control inside the menu, or
  // behind the touch controls' More.
  words(step, device, folded = false) {
    const shortcuts = this.shortcutsEnabled();
    const keys = usableBindings(this.bindings(), shortcuts);
    const pad = (button) => key(buttonName(button, this.padFamily()));
    const first = (action) => key(keyLabel(keys[action][0]));
    const swapped = getPedalLayout() === "swapped";
    if (step === "go") {
      if (device === "touch") return ["Hold ", h("b", {}, "Go"), " to set off. Slide the wheel to steer."];
      if (device === "wheel") return ["Press the accelerator to set off, and steer."];
      if (device === "gamepad") return [pad(swapped ? BUTTON.LT : BUTTON.RT), " to set off, left stick to steer"];
      if (!keys.throttle.length || !keys.left.length || !keys.right.length)
        return ["Choose Arrows only in Settings › Controls to set off and steer with the arrow keys."];
      return [first("throttle"), " to set off, ", first("left"), first("right"), " to steer"];
    }
    if (step === "brake") {
      if (device === "touch") return ["Hold ", h("b", {}, "Brake"), " to slow down and stop."];
      if (device === "wheel") return ["Press the brake to slow down and stop."];
      if (device === "gamepad") return [pad(swapped ? BUTTON.RT : BUTTON.LT), " to slow down and stop"];
      if (!keys.brake.length) return ["Choose Arrows only in Settings › Controls to brake with the down arrow."];
      return [first("brake"), " to slow down and stop"];
    }
    if (step === "autopilot") {
      let how;
      if (device === "gamepad") {
        const actions = this.padButtons();
        const button = REMAPPABLE_BUTTONS.find((id) => actions[id] === "autopilot");
        if (button != null) how = [pad(button)];
      } else if (device !== "touch" && shortcuts) how = [key("J")];
      if (!how) {
        if (folded) how = ["Open ", h("b", {}, "Menu"), ", then ", h("b", {}, "Autopilot"), ","];
        else how = device === "touch" ? ["Tap ", h("b", {}, "Auto")] : ["Select ", h("b", {}, "Autopilot")];
      }
      return [...how, " and it drives for you. Steer or brake to take back the wheel."];
    }
    const where = folded ? ["Tap ", h("b", {}, "More"), ", then "] : [];
    return [
      ...where,
      h("b", {}, "Rewind"),
      " goes back over the last two minutes, and you can drive on from any moment.",
    ];
  }

  // Called once a frame while there is a step left.
  update(now) {
    if (!this.active || (!this.steps.left.length && !this.shown)) return;
    const dt = Math.min(0.25, Math.max(0, (now - (this.last ?? now)) / 1000));
    this.last = now;
    const drive = this.read();
    const finished = drive.quiet && !drive.reviewing ? [] : this.steps.watch(drive, dt);
    if (finished.length) this.saved.write([...this.steps.done]);
    if (this.shown && finished.includes(this.shown)) this.finish(now);
    if (this.doneAt) {
      if (now - this.doneAt < DONE_MS) return;
      this.hide(now);
    }
    const step = drive.quiet || now < this.restUntil ? null : this.steps.next(drive);
    if (!holds(this.shown, drive) && step !== this.shown) this.show(step, drive.device, now);
    else if (this.shown && drive.device !== this.device) this.show(this.shown, drive.device, now);
    if (this.shown && !(now - this.placedAt < 250)) this.place(now);
  }

  show(step, device, now) {
    if (!step) return this.hide(now);
    this.shown = step;
    this.device = device;
    this.text.replaceChildren(...this.words(step, device, !!this.target()?.matches("#compact-menu, .touch-more")));
    this.count.textContent = `${FIRST_STEPS.indexOf(step) + 1} of ${FIRST_STEPS.length}`;
    this.el.classList.remove("done");
    this.actions.hidden = false;
    this.el.hidden = false;
    this.place(now);
  }

  finish(now) {
    this.doneAt = now;
    this.text.replaceChildren(driveIcon("arrived"), "Got it");
    this.actions.hidden = true;
    this.el.classList.add("done");
    this.place(now);
  }

  hide(now) {
    if (this.shown) this.restUntil = now + REST_MS;
    this.ring(null);
    this.shown = null;
    this.doneAt = 0;
    this.el.hidden = true;
  }

  target() {
    return this.targets(this.shown, this.device).find((el) => el?.getBoundingClientRect().width);
  }

  // A ring on the touch control a hint is about.
  ring(el) {
    if (this.ringed === el) return;
    this.ringed?.classList.remove("first-target");
    el?.classList.add("first-target");
    this.ringed = el;
  }

  place(now) {
    this.placedAt = now;
    const el = this.target();
    // (over all the touch controls, not over the row above the pedal it is about)
    const strip = el?.closest(".touch-controls");
    const own = el?.getBoundingClientRect();
    const top = strip?.getBoundingClientRect().top;
    const target = strip ? { left: own.left, width: own.width, top, height: own.bottom - top } : own;
    this.ring(strip && !this.doneAt ? el : null);
    if (!target) {
      this.el.hidden = true; // (the thing it points at is not on screen)
      return;
    }
    this.el.hidden = false;
    const at = placeHint(
      target,
      { width: this.el.offsetWidth, height: this.el.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      12,
      strip ? this.keep.map((part) => part.getBoundingClientRect()).filter(lower) : [],
    );
    Object.assign(this.el.style, { left: `${at.left}px`, top: `${at.top}px` });
    this.el.style.setProperty("--arrow", `${at.arrow}px`);
    this.el.dataset.side = at.above ? "above" : "below";
  }

  skip(all = false) {
    this.steps.finish(all ? this.steps.left : [this.shown].filter(Boolean));
    this.saved.write([...this.steps.done]);
    this.hide(performance.now());
  }

  // From the help: all of them again.
  restart() {
    this.active = true;
    this.steps = new FirstDriveSteps();
    this.saved.reset();
    this.hide(performance.now());
    this.restUntil = 0;
  }
}
