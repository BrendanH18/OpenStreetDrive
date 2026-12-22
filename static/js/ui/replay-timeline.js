// The timeline of a recorded drive, under the street while it is reviewed: how fast the car went, who was
// driving, and a mark for each moment worth seeing. Drag anywhere on it and the street follows between the
// half-second checkpoints. The slider underneath steps from checkpoint to checkpoint for the keyboard and
// screen readers; it covers the drawing without taking the pointer.
import { h } from "../common.js";
import { speedFactor, unitLabel, unitsPreference } from "./units.js";
import {
  checkpointAt,
  clockText,
  driverRuns,
  momentAt,
  momentStart,
  momentsOf,
  nextMoment,
  previousMoment,
  replayTrace,
} from "./replay-moments.js";

export class ReplayTimeline {
  // `slider` is the checkpoint slider; `marks` is given the moments' buttons; `onScrub(t)` shows a time
  // and `onHold(holding)` says when a drag starts and ends.
  constructor({ slider, marks, onScrub, onHold, units = () => unitsPreference().read() }) {
    Object.assign(this, { slider, marks, onScrub, onHold, units });
    this.trace = [];
    this.moments = [];
    this.canvas = h("canvas", { class: "replay-trace", "aria-hidden": "true" });
    this.head = h("div", { class: "replay-head", "aria-hidden": "true" });
    this.bubble = h("div", { class: "replay-bubble", "aria-hidden": "true", hidden: true });
    this.el = h(
      "div",
      {
        class: "replay-timeline",
        onpointerdown: (ev) => this.press(ev),
        onpointermove: (ev) => this.move(ev),
        onpointerup: () => this.let(),
        onpointercancel: () => this.let(),
        onpointerleave: () => {
          if (!this.held) this.bubble.hidden = true;
        },
      },
      this.canvas,
      slider,
      marks,
      this.head,
      this.bubble,
    );
    this.sizes = globalThis.ResizeObserver && new ResizeObserver(() => this.draw());
    this.sizes?.observe(this.canvas);
  }

  get first() {
    return this.trace[0]?.t ?? 0;
  }
  get span() {
    return Math.max(0.001, (this.trace.at(-1)?.t ?? 0) - this.first);
  }

  // Takes up a recording as a review opens on it.
  open(frames, markers) {
    this.trace = replayTrace(frames);
    this.runs = driverRuns(this.trace);
    this.moments = momentsOf(this.trace, markers);
    // Drive time where the drive counts it, or time since the oldest checkpoint.
    const elapsed = frames[0]?.state?.drive?.elapsed;
    this.zero = Number.isFinite(elapsed) ? this.first - elapsed : this.first;
    this.held = false;
    this.at = null;
    // (the keyboard reaches the same moments with the buttons, so the marks stay out of the tab order)
    this.marks.replaceChildren(
      ...this.moments.map((moment) =>
        h("button", {
          type: "button",
          tabindex: "-1",
          class: "replay-tick",
          "data-kind": moment.kind,
          style: { left: `${this.share(moment.t) * 100}%` },
          title: `${moment.label} at ${clockText(moment.t - this.zero)}`,
          onclick: () => this.onScrub(momentStart(moment, this.first)),
        }),
      ),
    );
    this.draw();
  }

  share(t) {
    return Math.min(1, Math.max(0, (t - this.first) / this.span));
  }

  // The playhead at time `t`, and the moment it is in.
  show(t) {
    if (t === this.at) return;
    this.at = t;
    this.head.style.left = `${this.share(t) * 100}%`;
    this.canvas.style.setProperty("--played", `${this.share(t) * 100}%`);
    const now = momentAt(this.moments, t);
    for (const [i, mark] of [...this.marks.children].entries()) mark.classList.toggle("now", this.moments[i] === now);
  }

  timeAt(clientX) {
    const box = this.canvas.getBoundingClientRect();
    return this.first + Math.min(1, Math.max(0, (clientX - box.left) / Math.max(1, box.width))) * this.span;
  }

  press(ev) {
    if (ev.button || !this.trace.length || ev.target.closest?.(".replay-tick")) return;
    ev.preventDefault();
    this.el.setPointerCapture?.(ev.pointerId);
    this.held = true;
    this.onHold?.(true);
    this.slider.focus({ preventScroll: true });
    this.move(ev);
  }

  move(ev) {
    if (!this.trace.length) return;
    const t = this.timeAt(ev.clientX);
    if (this.held) this.onScrub(t);
    // What is under the pointer, held or not.
    const near = this.moments.find((m) => Math.abs(this.share(m.t) - this.share(t)) < 0.012);
    const frame = this.trace[checkpointAt(this.trace, t).index];
    const units = this.units();
    this.bubble.textContent = [
      clockText(t - this.zero),
      near?.label ?? `${Math.round(frame.speed * speedFactor(units))} ${unitLabel(units)}`,
    ].join("  ");
    this.bubble.hidden = false;
    const width = this.canvas.clientWidth,
      half = this.bubble.offsetWidth / 2;
    this.bubble.style.left = `${Math.min(width - half, Math.max(half, this.share(t) * width))}px`;
  }

  let() {
    if (!this.held) return;
    this.held = false;
    this.bubble.hidden = true;
    this.onHold?.(false);
  }

  next(t) {
    const moment = nextMoment(this.moments, t, this.first);
    return moment && momentStart(moment, this.first);
  }
  previous(t) {
    const moment = previousMoment(this.moments, t, this.first);
    return moment && momentStart(moment, this.first);
  }

  // The speed along the drive as a filled line, over a rule that says who was driving.
  draw() {
    const { canvas, trace } = this;
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    const g = width && height && canvas.getContext?.("2d");
    if (!g || trace.length < 2) return;
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    g.scale(ratio, ratio);
    const css = getComputedStyle(canvas);
    const colour = (name) => css.getPropertyValue(name).trim();
    const rule = 3,
      floor = height - rule - 3,
      top = Math.max(8, ...trace.map(({ speed }) => speed));
    const x = (t) => this.share(t) * width,
      y = (speed) => floor - (speed / top) * (floor - 4);
    g.beginPath();
    g.moveTo(0, floor);
    for (const { t, speed } of trace) g.lineTo(x(t), y(speed));
    g.lineTo(width, floor);
    g.closePath();
    g.fillStyle = colour("--trace-fill");
    g.fill();
    g.beginPath();
    for (const [i, { t, speed }] of trace.entries()) g[i ? "lineTo" : "moveTo"](x(t), y(speed));
    g.strokeStyle = colour("--trace-line");
    g.lineWidth = 1.5;
    g.lineJoin = "round";
    g.stroke();
    for (const { autopilot, from, to } of this.runs) {
      g.fillStyle = colour(autopilot ? "--trace-autopilot" : "--trace-driver");
      g.fillRect(x(from), height - rule, Math.max(1, x(to) - x(from)), rule);
    }
  }
}
