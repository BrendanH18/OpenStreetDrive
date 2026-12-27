// The map that fills Explore (ui/explorer.js): one neighbourhood, drawn by render/street-map.js, that can be
// moved and zoomed, and a place chosen on it with a pointer or from corner to corner with the arrow keys.
// It draws what it is given (`show`, `setTrip`) and reports what was picked; it knows nothing of routing.
import { h } from "../common.js";
import {
  fitView,
  paintRoute,
  paintStreets,
  readPalette,
  routeStrokes,
  toMetres,
  toPixels,
  zoomView,
} from "../render/street-map.js";

const NEAREST_PX = 26; // a corner this close to the pointer is the one meant
const DRAG_PX = 5;
const MAX_ZOOM = 9;
const SETTLE_MS = 110; // the names come back once the map has stood still this long
const STEP = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

// The corner to go to from `at` ([x, y], metres) when an arrow key is pressed: the nearest one that way,
// counting a sideways step twice.
export function nextCorner(corners, at, key) {
  const step = STEP[key];
  if (!step || !at) return null;
  let best = null,
    least = Infinity;
  for (const corner of corners) {
    const dx = corner.point[0] - at[0],
      dy = corner.point[1] - at[1];
    const ahead = dx * step[0] + dy * step[1],
      aside = Math.abs(dx * step[1]) + Math.abs(dy * step[0]);
    if (ahead < 8 || aside > ahead * 1.6) continue;
    const cost = ahead + 2 * aside;
    if (cost < least) [best, least] = [corner, cost];
  }
  return best;
}

export class AtlasMap {
  constructor({ onPick, onPoint }) {
    this.onPick = onPick;
    this.onPoint = onPoint;
    this.canvas = h("canvas", { class: "atlas-map", tabindex: 0, role: "application" });
    this.ctx = this.canvas.getContext("2d");
    this.insets = { left: 0, top: 0, right: 0, bottom: 0 };
    this.source = null; // { extent, layers, corners, street(x, y) }
    this.trip = null; // { from, to, routes: [{ pts, cum, turns }], chosen }
    this.view = null;
    this.home = null;
    this.cursor = null; // the corner under the pointer or the keyboard
    this.pointers = new Map();
    this.settled = true;
    this.paintMs = 0;
    const on = (type, act, options) => this.canvas.addEventListener(type, act, options);
    on("pointerdown", (ev) => this.press(ev));
    on("pointermove", (ev) => this.move(ev));
    on("pointerup", (ev) => this.release(ev));
    on("pointercancel", (ev) => this.release(ev, true));
    on("pointerleave", () => !this.pointers.size && this.point(null));
    on("wheel", (ev) => this.wheel(ev), { passive: false });
    on("keydown", (ev) => this.key(ev));
    on("focus", () => this.canvas.matches(":focus-visible") && this.point(this.cursor ?? this.middle()));
    on("blur", () => this.point(null));
    // (a press from a gamepad or assistive technology, with no pointer behind it)
    on("click", (ev) => !ev.detail && this.cursor && this.onPick(this.cursor));
  }

  // ---- What it shows

  show(source) {
    const other = this.source?.id !== source.id;
    this.source = source;
    this.cursor = null;
    if (other) {
      this.stopGlide();
      this.fit();
    }
    this.repaint();
  }

  setTrip(trip) {
    this.trip = trip;
    this.framed = null;
    this.painted = null; // (the names keep off the route)
    this.schedule();
  }

  resize(insets) {
    const { clientWidth: w, clientHeight: tall } = this.canvas;
    if (!w || !tall) return;
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    const same =
      this.width === w &&
      this.height === tall &&
      this.ratio === ratio &&
      Object.keys(this.insets).every((side) => Math.abs(this.insets[side] - insets[side]) < 2);
    if (same) return;
    const moved = this.isMoved();
    const framed = this.framed;
    this.stopGlide();
    Object.assign(this, { width: w, height: tall, ratio, insets });
    this.canvas.width = Math.round(w * ratio);
    this.canvas.height = Math.round(tall * ratio);
    this.picture ??= document.createElement("canvas");
    this.picture.width = this.canvas.width;
    this.picture.height = this.canvas.height;
    if (!moved) this.fit();
    else {
      this.home = this.homeView();
      this.view = { ...this.view, width: w, height: tall };
    }
    this.repaint();
    // (a phone turned on its side still shows the trip)
    if (framed) this.frame(framed);
  }

  homeView() {
    if (!this.source?.extent || !this.width) return null;
    return fitView(this.source.extent, this.width, this.height, this.insets);
  }
  isMoved() {
    return (
      !!this.view && !!this.home && ["scale", "ox", "oy"].some((k) => Math.abs(this.view[k] - this.home[k]) > 0.01)
    );
  }
  fit() {
    this.home = this.homeView();
    this.view = this.home && { ...this.home };
  }

  // Brings a route into view: the whole of it, no closer than the streets need to read.
  frame(points) {
    if (!this.home || !points?.length) return;
    const xs = points.map((p) => p[0]),
      ys = points.map((p) => p[1]);
    const box = [Math.min(...xs) - 70, Math.min(...ys) - 70, Math.max(...xs) + 70, Math.max(...ys) + 70];
    const view = fitView(box, this.width, this.height, this.insets);
    const factor = Math.min(1, (this.home.scale * 2.6) / view.scale);
    const { left, right, top, bottom } = this.insets;
    const centre = [left + (this.width - left - right) / 2, top + (this.height - top - bottom) / 2];
    this.goTo(view.scale < this.home.scale ? this.home : zoomView(view, factor, centre));
    this.framed = points;
  }

  stopGlide() {
    this.framed = null;
    cancelAnimationFrame(this.gliding);
  }

  // Moves there in one short step, or at once with reduced motion (ui/a11y-settings.js).
  goTo(view) {
    this.stopGlide();
    const from = this.view;
    const still = document.body.classList.contains("reduce-motion");
    if (!from || still || document.hidden) {
      this.view = { ...view };
      this.repaint();
      return;
    }
    const start = performance.now();
    const step = (now) => {
      const k = Math.min(1, Math.max(0, (now - start) / 180));
      const ease = 1 - (1 - k) ** 3;
      const mix = (a, b) => a + (b - a) * ease;
      this.view = { ...view, scale: mix(from.scale, view.scale), ox: mix(from.ox, view.ox), oy: mix(from.oy, view.oy) };
      this.stir();
      if (k < 1) this.gliding = requestAnimationFrame(step);
    };
    this.gliding = requestAnimationFrame(step);
  }

  zoomBy(factor, at = null) {
    if (!this.view) return;
    const { left, right, top, bottom } = this.insets;
    const centre = at ?? [left + (this.width - left - right) / 2, top + (this.height - top - bottom) / 2];
    this.goTo(this.kept(zoomView(this.view, factor, centre)));
  }

  // A view kept within reach: not far out, not too close, and with the neighbourhood still in it.
  kept(view) {
    const least = this.home.scale * 0.8,
      most = this.home.scale * MAX_ZOOM;
    let out = view;
    if (view.scale < least || view.scale > most) {
      const factor = Math.min(most, Math.max(least, view.scale)) / view.scale;
      out = zoomView(view, factor, [this.width / 2, this.height / 2]);
    }
    const [x0, y0, x1, y1] = this.source.extent;
    const { left, right, top, bottom } = this.insets;
    const middle = [left + (this.width - left - right) / 2, top + (this.height - top - bottom) / 2];
    const [cx, cy] = toMetres(out, middle);
    const [kx, ky] = [Math.min(x1, Math.max(x0, cx)), Math.min(y1, Math.max(y0, cy))];
    return { ...out, ox: out.ox + (cx - kx) * out.scale, oy: out.oy - (cy - ky) * out.scale };
  }

  // ---- Pointing

  local(ev) {
    const box = this.canvas.getBoundingClientRect();
    // (text scaling zooms the page: the picture's pixels are the element's own)
    return [((ev.clientX - box.left) * this.width) / box.width, ((ev.clientY - box.top) * this.height) / box.height];
  }

  // What is under a pixel: the nearest corner, or else the street there, or nothing.
  placeAt([px, py]) {
    const { source, view } = this;
    if (!source?.corners || !view) return null;
    let best = null,
      least = NEAREST_PX;
    for (const corner of source.corners) {
      const [x, y] = toPixels(view, corner.point);
      const gap = Math.hypot(x - px, y - py);
      if (gap < least) [best, least] = [corner, gap];
    }
    return best ?? source.street(...toMetres(view, [px, py]), Math.max(12, 16 / view.scale));
  }

  // The corner nearest the middle of the view, where the keyboard starts.
  middle() {
    if (!this.source?.corners?.length || !this.view) return null;
    const from =
      this.trip?.to?.point ?? this.trip?.from?.point ?? toMetres(this.view, [this.width / 2, this.height / 2]);
    const gap = ({ point }) => Math.hypot(point[0] - from[0], point[1] - from[1]);
    return this.source.corners.reduce((best, corner) => (gap(corner) < gap(best) ? corner : best));
  }

  point(place) {
    if (this.cursor === place || (place?.id != null && this.cursor?.id === place.id)) return;
    this.cursor = place;
    this.canvas.style.cursor = place ? "pointer" : "";
    this.onPoint?.(place);
    this.schedule();
  }

  press(ev) {
    if (ev.button) return;
    this.canvas.setPointerCapture?.(ev.pointerId);
    this.pointers.set(ev.pointerId, this.local(ev));
    this.drag = { from: this.local(ev), moved: this.pointers.size > 1 || !!this.drag?.moved };
  }

  move(ev) {
    const at = this.local(ev);
    const was = this.pointers.get(ev.pointerId);
    if (!was) {
      if (ev.pointerType !== "touch") this.point(this.placeAt(at));
      return;
    }
    if (!this.drag.moved && Math.hypot(at[0] - this.drag.from[0], at[1] - this.drag.from[1]) < DRAG_PX) return;
    this.drag.moved = true;
    const others = [...this.pointers].filter(([id]) => id !== ev.pointerId).map(([, p]) => p);
    this.pointers.set(ev.pointerId, at);
    if (!this.view) return;
    this.stopGlide();
    let next = { ...this.view, ox: this.view.ox + at[0] - was[0], oy: this.view.oy + at[1] - was[1] };
    if (others.length) {
      const [other] = others;
      const factor =
        Math.hypot(at[0] - other[0], at[1] - other[1]) / Math.max(1, Math.hypot(was[0] - other[0], was[1] - other[1]));
      next = zoomView(this.view, factor, other);
    }
    this.view = this.kept(next);
    this.canvas.style.cursor = "grabbing";
    this.stir();
  }

  release(ev, cancelled = false) {
    if (!this.pointers.delete(ev.pointerId)) return;
    const still = !this.drag.moved && !cancelled;
    if (!this.pointers.size) {
      this.drag = null;
      this.canvas.style.cursor = "";
    }
    if (!still) return;
    const place = this.placeAt(this.local(ev));
    if (place) this.onPick(place);
  }

  wheel(ev) {
    if (!this.view || ev.ctrlKey === undefined) return;
    ev.preventDefault();
    this.stopGlide();
    const lines = ev.deltaMode === 1 ? 20 : 1;
    this.view = this.kept(
      zoomView(this.view, Math.exp(-ev.deltaY * lines * (ev.ctrlKey ? 0.01 : 0.0016)), this.local(ev)),
    );
    this.stir();
  }

  key(ev) {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (STEP[ev.key]) {
      const next = this.cursor?.point
        ? nextCorner(this.source?.corners ?? [], this.cursor.point, ev.key)
        : this.middle();
      ev.preventDefault();
      if (!next) return;
      this.point(next);
      this.reveal(next.point);
    } else if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      if (this.cursor && !ev.repeat) this.onPick(this.cursor);
    } else if (ev.key === "+" || ev.key === "=") this.zoomBy(1.5);
    else if (ev.key === "-") this.zoomBy(1 / 1.5);
    else if (ev.key === "0" && this.home) this.goTo(this.home);
  }

  // Keeps a place the keyboard has moved to in the clear part of the window.
  reveal(point) {
    const [x, y] = toPixels(this.view, point);
    const { left, right, top, bottom } = this.insets;
    const pad = 40;
    const dx = Math.max(0, left + pad - x) - Math.max(0, x - (this.width - right - pad)),
      dy = Math.max(0, top + pad - y) - Math.max(0, y - (this.height - bottom - pad));
    if (dx || dy) this.goTo(this.kept({ ...this.view, ox: this.view.ox + dx, oy: this.view.oy + dy }));
  }

  // ---- Drawing

  // The view is moving: draw it without its names until it stands still.
  stir() {
    this.settled = false;
    clearTimeout(this.settling);
    this.settling = setTimeout(() => {
      this.settled = true;
      this.painted = null;
      this.schedule();
    }, SETTLE_MS);
    this.schedule();
  }

  repaint() {
    this.painted = null;
    clearTimeout(this.settling);
    this.settled = true;
    this.schedule();
  }

  schedule() {
    if (this.due) return;
    this.due = true;
    const run = () => {
      this.due = false;
      this.draw();
    };
    // (a page that is not on screen has no animation frames, and its pictures are still asked for)
    if (document.hidden) setTimeout(run, 0);
    else requestAnimationFrame(run);
  }

  draw() {
    const { ctx: c, view, source, ratio } = this;
    if (!c || !view || !source || !this.canvas.isConnected) return;
    this.palette ??= readPalette(getComputedStyle(this.canvas));
    const same = this.painted && ["scale", "ox", "oy"].every((k) => this.painted[k] === view[k]);
    // (on a slow machine a moving map slides the picture it has rather than drawing every street again)
    if (!same && (this.settled || !this.painted || this.paintMs < 14)) {
      const from = performance.now();
      const picture = this.picture.getContext("2d");
      paintStreets(picture, source.layers, view, this.palette, {
        ratio,
        names: this.settled,
        keep: this.settled ? this.occupied() : [],
        insets: {
          left: Math.max(0, this.insets.left - 20),
          top: Math.max(0, this.insets.top - 40),
          right: 0,
          bottom: Math.max(0, this.insets.bottom - 8),
        },
      });
      this.paintMs = performance.now() - from;
      this.painted = { ...view };
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = this.palette.ground;
    c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const k = view.scale / this.painted.scale;
    c.setTransform(k, 0, 0, k, (view.ox - this.painted.ox * k) * ratio, (view.oy - this.painted.oy * k) * ratio);
    c.drawImage(this.picture, 0, 0);
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.drawTrip(c);
    this.drawCursor(c);
  }

  // The pixels ([x, y, r]) of the trip, which the names keep off.
  occupied() {
    const { trip, view } = this;
    if (!trip) return [];
    const taken = [];
    for (const { pts } of trip.routes ?? []) {
      let last = null;
      for (const point of pts) {
        const [x, y] = toPixels(view, point);
        const steps = last ? Math.ceil(Math.hypot(x - last[0], y - last[1]) / 12) : 1;
        for (let i = 1; i <= steps; i++)
          taken.push(
            last ? [last[0] + ((x - last[0]) * i) / steps, last[1] + ((y - last[1]) * i) / steps, 5] : [x, y, 5],
          );
        last = [x, y];
      }
    }
    if (trip.from) taken.push([...toPixels(view, trip.from.point), 14]);
    if (trip.to) {
      const [x, y] = toPixels(view, trip.to.point);
      taken.push([x, y - 14, 20]);
    }
    return taken;
  }

  drawTrip(c) {
    const { trip, view, palette } = this;
    if (!trip) return;
    const strokes = (route) =>
      routeStrokes(
        route.pts,
        route.cum,
        (route.turns ?? []).map((turn) => turn.at_m),
        view,
      );
    for (const [i, route] of (trip.routes ?? []).entries()) {
      if (i === trip.chosen) continue;
      c.save();
      c.globalAlpha = 0.8;
      c.lineCap = "round";
      c.lineJoin = "round";
      c.setLineDash([2, 7]);
      c.beginPath();
      for (const [j, point] of route.pts.entries()) c[j ? "lineTo" : "moveTo"](...toPixels(view, point));
      c.strokeStyle = palette.text;
      c.lineWidth = 3;
      c.stroke();
      c.restore();
    }
    const chosen = trip.routes?.[trip.chosen];
    if (chosen) paintRoute(c, strokes(chosen), palette, { width: 4.5 });
    if (trip.from) this.drawStart(c, trip.from);
    if (trip.to) this.drawPin(c, chosen ? chosen.pts.at(-1) : trip.to.point);
  }

  // The car where it stands, or a ring where the trip begins.
  drawStart(c, from) {
    const { palette } = this;
    const [x, y] = toPixels(this.view, from.point);
    c.save();
    c.translate(x, y);
    c.lineJoin = "round";
    c.beginPath();
    if (Number.isFinite(from.heading)) {
      c.rotate(-from.heading);
      c.moveTo(12, 0);
      c.lineTo(-8, 7.5);
      c.lineTo(-4.5, 0);
      c.lineTo(-8, -7.5);
      c.closePath();
      c.lineWidth = 4;
      c.strokeStyle = palette.routeHalo;
      c.stroke();
      c.fillStyle = palette.ego;
      c.fill();
    } else {
      c.arc(0, 0, 6, 0, Math.PI * 2);
      c.lineWidth = 7;
      c.strokeStyle = palette.routeHalo;
      c.stroke();
      c.lineWidth = 3.5;
      c.strokeStyle = palette.route;
      c.stroke();
      c.fillStyle = palette.text;
      c.fill();
    }
    c.restore();
  }

  drawPin(c, point) {
    const { palette } = this;
    const [x, y] = toPixels(this.view, point);
    c.save();
    c.translate(x, y);
    c.beginPath();
    c.moveTo(0, 0);
    c.bezierCurveTo(-3, -8, -11, -11, -11, -20);
    c.arc(0, -20, 11, Math.PI, 0);
    c.bezierCurveTo(11, -11, 3, -8, 0, 0);
    c.closePath();
    c.lineWidth = 4;
    c.lineJoin = "round";
    c.strokeStyle = palette.routeHalo;
    c.stroke();
    c.fillStyle = palette.destination;
    c.fill();
    c.beginPath();
    c.arc(0, -20, 4, 0, Math.PI * 2);
    c.fillStyle = palette.routeHalo;
    c.fill();
    c.restore();
  }

  // A ring on the place that would be picked, with its name beside it.
  drawCursor(c) {
    const { cursor, palette } = this;
    if (!cursor) return;
    const [x, y] = toPixels(this.view, cursor.point);
    c.save();
    c.beginPath();
    c.arc(x, y, 9, 0, Math.PI * 2);
    c.lineWidth = 5;
    c.strokeStyle = palette.routeHalo;
    c.stroke();
    c.lineWidth = 2.5;
    c.strokeStyle = palette.text;
    c.stroke();
    c.font = "600 13px system-ui, -apple-system, sans-serif";
    c.textBaseline = "middle";
    const wide = c.measureText(cursor.name).width + 20;
    const left = x + 18 + wide > this.width - 12 ? x - 18 - wide : x + 18;
    c.fillStyle = palette.chip;
    c.beginPath();
    c.roundRect?.(left, y - 15, wide, 30, 8);
    c.fill();
    c.fillStyle = palette.text;
    c.fillText(cursor.name, left + 10, y + 0.5);
    c.restore();
  }
}
