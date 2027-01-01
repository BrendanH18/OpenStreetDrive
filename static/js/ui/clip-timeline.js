// Only the labels count from the drive's zero. Seeking, trimming and the cuts all use recorder
// time, even when the ruler shows only a few seconds of a two-minute recording.
import { actionButton, clamp, h, svgNode } from "../common.js";
import { edgeTime, MAX_CLIP_SECONDS, trimEdit, WEBM_FPS } from "./clip-edit.js";
import { clipIcon } from "./clip-icons.js";
import { speedAt } from "./clip-picture.js";
import { pathIcon } from "./drive-icons.js";
import { clockText } from "./replay-moments.js";
import { speedFactor, spokenUnit, unitLabel, unitsPreference } from "./units.js";

const percent = (share) => `${share * 100}%`;
const seconds = (t) => Number(t.toFixed(3));
export const clipTime = (t) => {
  const hundredths = Math.max(0, Math.round(t * 100));
  return `${clockText(hundredths / 100)}.${String(hundredths % 100).padStart(2, "0")}`;
};

// An arbitrary scrub can land between two frames. Step to the neighbouring sample on
// the same grid as the WebM export, including when stepping back past the in point.
const EPS = 1e-9;
export function stepFrame({ from, to, rate }, t, direction, first, last) {
  const offset = ((t - from + direction * EPS) * WEBM_FPS) / rate;
  const index = direction > 0 ? Math.floor(offset) + 1 : Math.ceil(offset) - 1;
  const at = clamp(from + (index * rate) / WEBM_FPS, first, last);
  // Set in can shift the grid by a rounding error. Keep the out point inside the clip.
  return Math.abs(at - to) <= EPS ? to : at;
}

// Rewind plays a moment's lead-in. The editor needs the exact instant marked on the ruler.
export function stepMoment(moments, t, direction) {
  const mark = direction > 0 ? moments.find((m) => m.t > t + EPS) : moments.findLast((m) => m.t < t - EPS);
  return mark?.t ?? t;
}

// One path for the life of the editor. It stretches with the ruler, but its stroke stays the
// same weight on a phone as on a desktop.
function speedTrace(trace, share) {
  const svg = svgNode("svg", { class: "clip-trace", viewBox: "0 0 1000 100", preserveAspectRatio: "none" });
  if (trace[0]?.t === trace.at(-1)?.t) return svg;
  const peak = trace.reduce((top, { speed }) => Math.max(top, speed), 8);
  const points = trace.map(({ t, speed }) => `${share(t) * 1000},${94 - (speed / peak) * 76}`);
  svg.append(svgNode("polyline", { points: `0,100 ${points.join(" ")} 1000,100` }));
  return svg;
}

function slider(name, edge) {
  return h("div", {
    class: !edge ? "clip-scrub" : Number(edge) ? "clip-cut" : "clip-handle",
    "data-edge": edge,
    role: "slider",
    tabindex: 0,
    "aria-label": name,
    "aria-description": "Arrows adjust by a tenth of a second. Hold Shift for whole seconds.",
  });
}

export class ClipTimeline {
  constructor({ first, last, zero, trace, moments, units, onSeek, onTrim }) {
    Object.assign(this, { first, last, zero, trace, onSeek, onTrim });
    this.moments = moments.filter(({ t }) => t >= first && t <= last);
    this.left = first;
    this.right = last;
    this.span = last - first;
    this.units = units ?? unitsPreference().read();
    this.scrub = slider("Recording time");
    this.range(this.scrub, this.first, this.last);
    this.start = slider("Clip start", "from");
    this.end = slider("Clip end", "to");
    this.ruler = h("div", { class: "clip-ruler" });
    this.cuts = h("div", { class: "clip-cuts" });
    this.head = h("div", { class: "clip-head" });
    this.tip = h("div", { class: "clip-readout", hidden: true });
    this.graph = speedTrace(trace, (t) => this.share(t));
    this.markers = this.moments.map(({ t, kind }) =>
      h("i", { class: "clip-moment", "data-kind": kind, style: { left: percent(this.share(t)) } }),
    );
    this.navigation = this.navigationButtons();
    if (this.span > MAX_CLIP_SECONDS) {
      this.zoom = actionButton(clipIcon("zoomIn"), () => this.toggleZoom(), {
        class: "icon-button",
        "aria-label": "Zoom to clip",
        "data-tip": true,
      });
    }
    this.track = h(
      "div",
      { class: "clip-track" },
      h(
        "div",
        { "aria-hidden": "true" },
        this.ruler,
        h("div", { class: "clip-wave" }, this.graph, h("div", { class: "clip-selection" }), this.markers),
        this.head,
        this.tip,
      ),
      this.scrub,
      this.start,
      this.cuts,
      this.end,
    );
    this.el = h("div", { class: "clip-timeline", role: "group", "aria-label": "Recorded drive" }, this.track);
    this.events = new AbortController();
    const listen = (type, action) => this.el.addEventListener(type, action, { signal: this.events.signal });
    // Pointer events do the dragging. A fast swipe must not start a browser fling that
    // consumes the next tap on Undo, even when the timeline itself cannot scroll.
    this.el.addEventListener("touchstart", (ev) => ev.preventDefault(), { passive: false, signal: this.events.signal });
    listen("pointerdown", (ev) => this.press(ev));
    listen("pointermove", (ev) => this.move(ev));
    listen("pointerleave", () => {
      if (!this.drag) this.tip.hidden = true;
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      listen(type, (ev) => {
        if (ev.pointerId !== this.drag?.id) return;
        if (type === "pointerup" && ev.clientX !== this.drag.x) this.move(ev);
        this.release();
      });
    }
    listen("keydown", (ev) => this.key(ev));
    listen("focusin", (ev) => {
      if (!this.drag && ev.target.matches(":focus-visible")) this.readControl(ev.target.dataset.edge);
    });
    listen("focusout", () => {
      this.tip.hidden = true;
    });
    this.graduate(240);
    this.sizes = globalThis.ResizeObserver && new ResizeObserver(([entry]) => this.graduate(entry.contentRect.width));
    this.sizes?.observe(this.track);
  }

  share(t) {
    return this.span ? clamp((t - this.left) / this.span, 0, 1) : 0;
  }

  navigationButtons() {
    this.steps = new Map();
    const shortcuts = document.querySelector("#letter-shortcuts")?.checked !== false;
    const step = (direction, moment, key) => {
      const name = `${direction < 0 ? "Previous" : "Next"} ${moment ? "moment" : "frame"}`;
      const icon = pathIcon(moment ? "M4 6l6 6-6 6M16 8l4 4-4 4-4-4Z" : "M6 5v14l10-7ZM19 5v14");
      if (direction < 0) icon.style.transform = "scaleX(-1)";
      const edge = direction < 0 ? this.first : this.last;
      const limit = moment ? this.moments.at(direction < 0 ? 0 : -1).t : edge;
      const button = actionButton(icon, () => this.navigate(direction, moment), {
        class: "icon-button",
        "aria-label": name,
        "aria-keyshortcuts": shortcuts && key,
        "data-tip": true,
      });
      this.steps.set(key, { button, direction, limit });
      return button;
    };
    this.status = h("span", { class: "sr-only", role: "status" });
    const marked = this.moments.length > 0;
    return h(
      "div",
      { class: "studio-navigation", role: "group", "aria-label": "Step through recording" },
      marked && step(-1, true, "["),
      step(-1, false, ","),
      step(1, false, "."),
      marked && step(1, true, "]"),
      this.status,
    );
  }

  navigate(direction, moment) {
    if (this.drag) return;
    const target = moment
      ? stepMoment(this.moments, this.at, direction)
      : stepFrame(this.edit, this.at, direction, this.first, this.last);
    if (Math.abs(target - this.at) <= EPS) return;
    this.onSeek(target);
    this.readControl();
    this.status.textContent = this.scrub.getAttribute("aria-valuetext");
  }

  navigateKey(ev) {
    if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey || this.drag) return false;
    const button = this.steps.get(ev.key)?.button;
    if (!button?.hasAttribute("aria-keyshortcuts")) return false;
    if (ev.target.isContentEditable || ev.target.closest("input, textarea, select")) return false;
    ev.preventDefault();
    button.click();
    return true;
  }

  toggleZoom() {
    this.release();
    const { edit, at } = this;
    this.scale(!this.zoomed);
    // If the playhead was elsewhere in the recording, bring it into the selection.
    if (at < this.left || at > this.right) this.onSeek(clamp(at, edit.from, edit.to));
    else this.update(edit, at);
  }

  // Freeze the scale through a drag. Leave a little room to extend either end.
  scale(zoomed) {
    this.zoomed = zoomed;
    const { from, to } = this.edit;
    const pad = Math.min(1, (to - from) / 8);
    this.left = zoomed ? Math.max(this.first, from - pad) : this.first;
    this.right = zoomed ? Math.min(this.last, to + pad) : this.last;
    this.span = this.right - this.left;
    const x = (t) => (1000 * t) / (this.last - this.first);
    this.graph.setAttribute("viewBox", `${x(this.left - this.first)} 0 ${x(this.span)} 100`);
    this.markers.forEach((marker, i) => {
      const { t } = this.moments[i];
      marker.hidden = t < this.left || t > this.right;
      marker.style.left = percent(this.share(t));
    });
    this.zoom.setAttribute("aria-label", zoomed ? "Show full recording" : "Zoom to clip");
    this.zoom.replaceChildren(clipIcon(zoomed ? "zoomOut" : "zoomIn"));
    this.graduate(this.track.clientWidth);
    this.edit = this.at = null;
  }

  // Align the divisions to the drive clock even when Rewind has dropped its oldest checkpoints.
  graduate(width) {
    if (!width) return;
    const start = this.left - this.zero;
    if (!this.span) return this.ruler.replaceChildren(h("span", {}, clipTime(start)));
    // Reserve space for the longest label at the chosen text size and letter spacing.
    const css = this.ruler.isConnected && getComputedStyle(this.ruler);
    const glyph = css ? parseFloat(css.fontSize) * 0.62 + (parseFloat(css.letterSpacing) || 0) : 8;
    const end = this.right - this.zero;
    const digits = (this.span * 58 < width ? clipTime(end) : clockText(end)).length;
    const target = (this.span * Math.max(58, digits * glyph + 10)) / width;
    const step = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 20, 30, 60].find((s) => s >= target) ?? 60;
    const label = (t) =>
      clipTime(t)
        .replace(/\.00$/, "")
        .replace(/(\.\d)0$/, "$1");
    const edgeSpace = (Math.max(label(start).length, label(end).length) + digits / 2) * glyph - 6;
    const marks = [h("span", {}, label(start)), h("span", {}, label(end))];
    const minor = step / 5;
    for (let i = Math.ceil(start / minor); i <= (start + this.span) / minor; i++) {
      const share = (i * minor - start) / this.span;
      const major = i % 5 === 0;
      const space = Math.min(share, 1 - share) * width;
      marks.push(
        h(
          "i",
          { class: major ? "major" : "", style: { left: percent(share) } },
          major && space >= edgeSpace && h("span", {}, label(i * minor)),
        ),
      );
    }
    this.ruler.replaceChildren(...marks);
  }

  update(edit, t) {
    const { from, to, shots } = edit;
    // Keyboard navigation and undo can take the playhead or either trim off this ruler.
    if (this.zoomed && (from < this.left || to > this.right || t < this.left || t > this.right)) this.scale(false);
    const previous = this.edit;
    this.edit = edit;
    if (previous?.shots !== shots || previous.from !== from || previous.to !== to) {
      for (const control of [this.start, this.end]) {
        const edge = control.dataset.edge;
        this.track.style.setProperty(`--clip-${edge}`, percent(this.share(edit[edge])));
      }
      // Retain each control while it moves so a keyboard edit keeps focus.
      if (this.cuts.childElementCount !== shots.length - 1) {
        this.cuts.replaceChildren(...shots.slice(1).map((_, i) => slider(`Cut before shot ${i + 2}`, i + 1)));
      }
      for (const control of [this.start, ...this.cuts.children, this.end]) {
        const edge = control.dataset.edge;
        const at = edgeTime(edit, edge);
        const index = Number(edge);
        if (index) {
          control.style.left = percent(this.share(at));
          const gap = Math.min(at - shots[index - 1].at, (shots[index + 1]?.at ?? to) - at);
          control.style.width = `min(var(--clip-cut-size, 28px), ${percent(gap / this.span)})`;
        }
        // Use the edit operation itself for every handle's reachable limits.
        const limit = (t) => edgeTime(trimEdit(edit, edge, t, this.first, this.last), edge);
        this.range(control, limit(this.first), limit(this.last));
        this.value(control, at);
      }
    }
    if (this.at === t) return;
    // A keyboard readout describes one step. Space can start playback without moving focus.
    if (this.keyTip && !this.tip.hidden) this.tip.hidden = true;
    this.at = t;
    // Preserve button focus when reaching the end of the recording.
    for (const { button, direction, limit } of this.steps.values()) {
      const disabled = String(direction * (limit - t) <= EPS);
      if (button.getAttribute("aria-disabled") !== disabled) button.setAttribute("aria-disabled", disabled);
    }
    this.head.style.left = percent(this.share(t));
    this.value(this.scrub, t);
  }

  range(control, low, high) {
    control.setAttribute("aria-valuemin", seconds(low - this.zero));
    control.setAttribute("aria-valuemax", seconds(high - this.zero));
    control.setAttribute("aria-disabled", String(low === high));
    control.tabIndex = low === high ? -1 : 0;
  }

  value(control, t) {
    control.setAttribute("aria-valuenow", seconds(t - this.zero));
    const detail = control === this.scrub ? this.info(t, 0.05, spokenUnit(this.units)) : "";
    const elapsed = Math.round((t - this.zero) * 100) / 100;
    control.setAttribute("aria-valuetext", `${elapsed} seconds${detail ? `, ${detail}` : ""}`);
  }

  info(t, near = 0.05, unit = unitLabel(this.units)) {
    let label;
    for (const moment of this.moments) {
      const distance = Math.abs(moment.t - t);
      if (distance > near) continue;
      near = distance;
      label = moment.label;
    }
    if (label) return label;
    const speed = speedAt(this.trace, t);
    return speed === null ? "" : `${Math.round(speed * speedFactor(this.units))} ${unit}`;
  }

  show(edge, t, detail) {
    this.keyTip = false;
    const name = !edge ? "" : edge === "from" ? "In " : edge === "to" ? "Out " : `Cut ${edge} · `;
    this.tip.textContent = `${name}${clipTime(t - this.zero)}${detail ? ` · ${detail}` : ""}`;
    this.tip.style.setProperty("--clip-tip", percent(this.share(t)));
    this.tip.hidden = false;
  }

  readControl(edge) {
    this.show(edge, edge ? edgeTime(this.edit, edge) : this.at, edge ? "" : this.info(this.at));
    this.keyTip = true;
  }

  key(ev) {
    if (ev.altKey || ev.ctrlKey || ev.metaKey || this.drag) return;
    const edge = ev.target.dataset.edge;
    const at = edge ? edgeTime(this.edit, edge) : this.at;
    const step = ev.shiftKey ? 1 : 0.1;
    const next = {
      ArrowLeft: at - step,
      ArrowDown: at - step,
      ArrowRight: at + step,
      ArrowUp: at + step,
      PageDown: at - 5,
      PageUp: at + 5,
      Home: this.first,
      End: this.last,
    }[ev.key];
    if (!Number.isFinite(next)) return;
    ev.preventDefault();
    ev.stopPropagation();
    this.change(edge, next);
    this.readControl(edge);
  }

  change(edge, t) {
    if (edge) this.onTrim(edge, t);
    else this.onSeek(clamp(t, this.first, this.last));
  }

  press(ev) {
    if (ev.button || this.drag || !this.span) return;
    ev.preventDefault();
    const control = ev.target.closest("[data-edge]") ?? this.scrub;
    const edge = control.dataset.edge;
    const { left, width } = this.track.getBoundingClientRect();
    const scale = this.span / Math.max(1, width);
    const time = clamp(this.left + (ev.clientX - left) * scale, this.left, this.right);
    // ClipEditor uses this object's identity to keep a whole trim in one undo step.
    this.drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, time, scale, edge };
    if (ev.isTrusted) this.el.setPointerCapture(ev.pointerId);
    control.focus({ preventScroll: true });
    // A grip sits outside the cut. Grabbing it anywhere must leave the cut exactly where it was.
    if (edge) this.el.dataset.trimming = edge;
    else this.change(null, time);
    this.move(ev);
  }

  move(ev) {
    const drag = this.drag;
    if (!drag) {
      if (ev.pointerType === "touch") return;
      const edge = ev.target.closest("[data-edge]")?.dataset.edge;
      const { left, width } = this.track.getBoundingClientRect();
      const scale = this.span / Math.max(1, width);
      const t = edge
        ? edgeTime(this.edit, edge)
        : clamp(this.left + (ev.clientX - left) * scale, this.left, this.right);
      this.show(edge, t, edge ? "Shift-drag for precision" : this.info(t, 5 * scale));
      return;
    }
    if (ev.pointerId !== drag.id) return;
    // At two minutes across a phone screen one pixel can be half a second.
    const fine = ev.shiftKey || Math.abs(ev.clientY - drag.y) > 30;
    const at = () => (drag.edge ? edgeTime(this.edit, drag.edge) : this.at);
    const dx = ev.clientX - drag.x;
    // A finger can wobble on contact. Don't cut away a shot on a tap.
    if (dx && (drag.moved || fine || ev.pointerType !== "touch" || Math.abs(dx) > 3)) {
      drag.x = ev.clientX;
      drag.moved = true;
      // A grip responds immediately when reversing at a trim limit. A scrub stays aligned
      // with the ruler even if the pointer travels outside the recording and comes back.
      const base = drag.edge || fine ? at() : drag.time;
      drag.time = base + dx * drag.scale * (fine ? 0.1 : 1);
      this.change(drag.edge, clamp(drag.time, this.left, this.right));
    }
    const detail = drag.edge || !drag.moved ? "Slide up for precision" : this.info(at(), 5 * drag.scale);
    this.show(drag.edge, at(), fine ? "Fine" : detail);
  }

  release() {
    const id = this.drag?.id;
    this.drag = null;
    delete this.el.dataset.trimming;
    this.tip.hidden = true;
    if (id != null && this.el.hasPointerCapture(id)) this.el.releasePointerCapture(id);
  }

  destroy() {
    this.events.abort();
    this.sizes?.disconnect();
    this.release();
    this.el.remove();
  }
}
