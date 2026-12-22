// Settings > Garage: six cars to look at, one of them on a turntable to drag or turn with keys, its lamps to
// switch on, and what it would be like to drive. Choosing a car only shows it; Drive this car puts it on the
// street by main.js's rules. The turntable (render/garage-stage.js) exists while this page is open and no
// longer; until it is ready, and where there is no 3D, the cars are drawings (render/car-profile.js).

import { h } from "../common.js";
import { profilePicture } from "../render/car-profile.js";
import { FEEL, FIRST_TURN, driveShare, facing, garageFigures, paintName, specDelta, turnFor } from "./garage.js";

const DRAG_DEG = 0.45; // a drag's degrees a pixel
const COAST = 3.2; // how quickly a flick runs out (1/s)
const SHOW_AFTER_S = 1.6; // the turntable turns by itself from here, until someone takes hold of it
const SHOW_DEG_S = 9;
const PORTRAIT_GAP_S = 0.05; // (the tiles' pictures are drawn one at a time, so the page stays smooth)
const RAD = Math.PI / 180;

const setText = (node, text) => {
  if (node && node.textContent !== text) node.textContent = text;
};
const wrap = (deg) => ((deg % 360) + 360) % 360;

export class GaragePage {
  // `current()` is the { model, paint } being driven. `choose(model)` and `paint(hex)` change it, `choose`
  // returning whether it did; `moving()` says it can't now, and `locked` why it never can. `view` is the
  // street's SceneView, `relight()` puts its lamps back, and `still()` is true where motion is unwanted.
  constructor(
    root,
    { models, current, choose, paint, locked = "", moving = () => false, routed = () => false, ...on },
  ) {
    Object.assign(this, { models, current, choose, locked, moving, routed });
    this.view = on.view ?? null;
    this.relight = on.relight ?? (() => {});
    this.still = on.still ?? (() => false);
    this.loadStage = on.loadStage ?? (() => import("../render/garage-stage.js"));
    const find = (selector) => root.querySelector(selector);
    this.el = {
      stage: find("#garage-stage"),
      canvas: find("#garage-view"),
      picture: find("#garage-picture"),
      name: find("#garage-name"),
      feel: find("#garage-feel"),
      lamps: find("#garage-lamps"),
      vehicles: find("#vehicle-options"),
      paints: find("#paint-options"),
      paintName: find("#garage-paint-name"),
      apply: find("#garage-apply"),
      mode: find("#garage-mode"),
      figures: find("#garage-figures"),
      spec: find("#vehicle-spec"),
    };
    this.tiles = [...this.el.vehicles.querySelectorAll("[data-vehicle]")].map((button) => {
      const model = models.find((m) => m.id === button.dataset.vehicle);
      const tag = h("small", { class: "vehicle-driving", hidden: true }, "Driving");
      const picture = button.querySelector(".vehicle-picture");
      button.append(tag);
      picture.replaceChildren(profilePicture(model));
      return { model, button, tag, picture, photo: null };
    });
    this.lamps = { head: false, brake: false, signal: false };
    this.shown = current().model;
    this.turn = FIRST_TURN;
    this.speed = 0;
    this.open = false;
    this.stage = null;
    this.buildFigures();
    this.bind(paint);
    this.refresh();
  }

  bind(paint) {
    const { el } = this;
    el.vehicles.addEventListener("click", (event) => {
      const button = event.target.closest("[data-vehicle]");
      if (button) this.look(button.dataset.vehicle);
    });
    el.paints.addEventListener("click", (event) => {
      const button = event.target.closest("[data-paint]");
      if (!button || button.dataset.paint === this.current().paint) return;
      paint(button.dataset.paint);
      this.stage?.watchStreet();
      this.refresh();
    });
    el.apply.addEventListener("click", () => {
      if (!this.choose(this.shown)) return;
      this.stage?.watchStreet();
      this.refresh();
      // (the button has done its work and rests: focus goes to the car it was about)
      el.vehicles.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    });
    el.lamps.addEventListener("click", (event) => {
      const button = event.target.closest("[data-lamp]");
      if (!button) return;
      const on = button.getAttribute("aria-pressed") !== "true";
      button.setAttribute("aria-pressed", String(on));
      this.lamps[button.dataset.lamp] = on;
      this.dirty = true;
    });
    // Take hold of the turntable: its near side follows the pointer, and a flick runs on for a moment.
    const { canvas } = el;
    canvas.addEventListener("pointerdown", (event) => {
      if (event.button) return;
      canvas.setPointerCapture?.(event.pointerId);
      this.held = { id: event.pointerId, x: event.clientX, at: event.timeStamp };
      this.takeHold();
    });
    canvas.addEventListener("pointermove", (event) => {
      if (this.held?.id !== event.pointerId) return;
      const by = (event.clientX - this.held.x) * DRAG_DEG,
        dt = (event.timeStamp - this.held.at) / 1000;
      if (!by) return;
      this.held.x = event.clientX;
      this.held.at = event.timeStamp;
      if (dt > 0) this.speed += (by / dt - this.speed) * 0.35;
      this.turnTo(this.turn + by);
    });
    const letGo = (event) => {
      if (this.held?.id !== event.pointerId) return;
      // (a pointer that stopped before it let go leaves the car where it is)
      if (event.timeStamp - this.held.at > 80 || event.type !== "pointerup" || this.still()) this.speed = 0;
      this.speed = Math.max(-420, Math.min(420, this.speed));
      this.held = null;
      this.sayTurn();
    };
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) canvas.addEventListener(type, letGo);
    canvas.addEventListener("keydown", (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const next = turnFor(event.key, this.aim ?? Math.round(this.turn));
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      this.takeHold();
      this.aim = next;
      if (this.still()) this.turnTo(next);
      this.sayTurn(next);
    });
    canvas.addEventListener("focus", () => {
      this.takeHold();
      this.sayTurn();
    });
    this.view?.renderer?.domElement?.addEventListener("webglcontextlost", () => this.noStage());
    if (globalThis.ResizeObserver) new ResizeObserver(() => this.measure()).observe(el.stage);
  }

  buildFigures() {
    const bar = (others) =>
      h(
        "span",
        { class: "figure-bar", "aria-hidden": "true" },
        h("i"),
        Array.from({ length: others }, () => h("b")),
      );
    // (the two axles as the cars above stand: the rear on the left, lit where the engine drives them)
    const axles = () => h("span", { class: "figure-bar axles", "aria-hidden": "true" }, h("i"), h("i"));
    const row = (id, name, drawing) =>
      h(
        "div",
        { class: "garage-figure", "data-figure": id },
        h("dt", {}, name),
        h("dd", {}, h("span", { class: "figure-value" }), drawing),
      );
    const others = this.models.length - 1;
    const names = garageFigures(this.models[0], this.models).map(({ id, name }) => row(id, name, bar(others)));
    this.el.figures.replaceChildren(...names, row("drive", "Driven by", axles()));
  }

  // Puts a car on the turntable. It takes the street car's place only with Drive this car.
  look(id) {
    const model = this.models.find((m) => m.id === id);
    if (!model) return;
    this.shown = model;
    this.refresh();
  }

  // The page as the car on show, the one being driven and the paint have it.
  refresh() {
    const { el, shown } = this;
    const { model, paint } = this.current();
    el.vehicles.style.setProperty("--vehicle-paint", `#${paint}`);
    el.stage.style.setProperty("--vehicle-paint", `#${paint}`);
    for (const { button, tag, model: one } of this.tiles) {
      button.setAttribute("aria-pressed", String(one === shown));
      tag.hidden = one.id !== model.id;
    }
    for (const button of el.paints.querySelectorAll("[data-paint]"))
      button.setAttribute("aria-pressed", String(button.dataset.paint === paint));
    setText(el.paintName, paintName(paint));
    setText(el.name, shown.name);
    setText(el.feel, FEEL[shown.id] ?? shown.description);
    for (const { id, text, share, others } of garageFigures(shown, this.models)) {
      const row = el.figures.querySelector(`[data-figure="${id}"]`);
      setText(row.querySelector(".figure-value"), text);
      row.querySelector("i").style.setProperty("--share", share.toFixed(4));
      row.querySelectorAll("b").forEach((tick, i) => {
        tick.style.setProperty("--at", `${(100 * others[i]).toFixed(2)}%`);
      });
    }
    const drive = driveShare(shown);
    const row = el.figures.querySelector('[data-figure="drive"]');
    setText(row.querySelector(".figure-value"), drive.text);
    const [rear, front] = row.querySelectorAll("i");
    rear.dataset.driven = String(drive.front < 1);
    front.dataset.driven = String(drive.front > 0);
    if (el.picture.dataset.vehicle !== shown.id) {
      el.picture.dataset.vehicle = shown.id;
      el.picture.replaceChildren(profilePicture(shown));
    }
    if (paint !== this.painted) {
      this.painted = paint;
      this.portraits = [...this.tiles];
    }
    this.dirty = true;
    this.sayMode();
  }

  // What Drive this car would do now, and how the car on show compares with the one being driven.
  sayMode() {
    const { el, shown } = this;
    const { model } = this.current();
    const same = shown.id === model.id;
    setText(el.spec, same ? "You are driving this one." : `${specDelta(shown, model)}.`);
    setText(el.apply, same ? "Your car" : "Drive this car");
    el.apply.disabled = same || !!this.locked;
    el.apply.classList.toggle("primary", !el.apply.disabled);
    let text = "Paint changes straight away.";
    if (this.locked) text = `${this.locked} keeps its car. Paint changes straight away.`;
    else if (!same && this.moving()) text = "Stop the car first, and then it can change.";
    else if (!same && this.routed()) text = "You will choose your destination again in the new car.";
    setText(el.mode, text);
  }

  turnTo(turn) {
    this.turn = wrap(turn);
    this.dirty = true;
  }

  // (said where a turn ends, not all the way round)
  sayTurn(turn = this.turn) {
    this.el.canvas.setAttribute("aria-valuenow", String(Math.round(turn) % 360));
    this.el.canvas.setAttribute("aria-valuetext", `Showing its ${facing(turn)}`);
  }

  takeHold() {
    this.aim = null;
    this.speed = 0;
    this.idle = -Infinity;
  }

  // The page came into view or left it.
  show(on) {
    if (on === this.open) return;
    this.open = on;
    if (!on) return this.close();
    this.shown = this.current().model;
    this.idle = 0;
    this.speed = 0;
    this.aim = null;
    this.portraits = [...this.tiles];
    this.turnTo(FIRST_TURN);
    this.sayTurn();
    this.refresh();
    this.measure();
    if (!this.view) return;
    this.view.beforeFrame = (dt) => this.frame(dt);
    this.loadStage().then(
      ({ GarageStage }) => {
        this.Stage = GarageStage;
      },
      () => this.noStage(),
    );
  }

  close() {
    this.held = null;
    this.release();
  }

  // Gives back everything 3D: the turntable, the pictures and the frames they were drawn in.
  release() {
    if (this.view) this.view.beforeFrame = null;
    const { stage } = this;
    this.stage = null;
    this.Stage = null;
    this.drawnFor = null;
    const { canvas, picture, lamps } = this.el;
    canvas.hidden = lamps.hidden = true;
    picture.hidden = false;
    canvas.width = canvas.height = 0;
    for (const button of lamps.querySelectorAll("button")) button.setAttribute("aria-pressed", "false");
    this.lamps = { head: false, brake: false, signal: false };
    for (const tile of this.tiles) {
      if (!tile.photo) continue;
      tile.photo.width = tile.photo.height = 0;
      tile.picture.replaceChildren(profilePicture(tile.model));
      tile.photo = null;
    }
    try {
      stage?.dispose();
    } catch (error) {
      console.warn("garage: the turntable did not close cleanly", error);
    }
  }

  // Drawings from here on: the browser took the graphics away, or never had them.
  noStage() {
    if (!this.open) return;
    const focused = document.activeElement === this.el.canvas;
    this.release();
    if (focused) this.el.vehicles.querySelector('[aria-pressed="true"]')?.focus();
  }

  measure() {
    if (!this.open) return;
    const { stage } = this.el;
    // (larger text enlarges the whole sheet, and the picture is drawn for what it covers)
    const zoom = stage.getBoundingClientRect().width / stage.clientWidth || 1;
    this.box = { width: stage.clientWidth, height: stage.clientHeight, zoom };
    this.dirty = true;
  }

  // Once a frame, before the street's own. `dt` in seconds.
  frame(dt = 0) {
    if (!this.open) return;
    this.sayMode();
    try {
      this.drawFrame(Math.min(0.1, Math.max(0, Number(dt) || 0)));
    } catch (error) {
      console.warn("garage: showing drawings instead of the turntable", error);
      this.noStage();
    }
  }

  drawFrame(dt) {
    if (!this.Stage || !this.box?.width) return;
    const { canvas, picture, lamps } = this.el;
    if (!this.stage) {
      this.stage = new this.Stage(this.view, { relight: this.relight });
      return; // (one long step a frame)
    }
    const { paint } = this.current();
    const still = this.still();
    this.move(dt, still);
    const scale = Math.min(2, (globalThis.devicePixelRatio || 1) * this.box.zoom);
    const width = Math.round(this.box.width * scale),
      height = Math.round(this.box.height * scale);
    // (the street changed how it draws, or its paint: everything here is drawn again)
    const looks = `${this.view.quality}:${width}x${height}`;
    if (looks !== this.drawnFor) {
      this.drawnFor = looks;
      this.dirty = true;
    }
    if (this.dirty) {
      this.dirty = false;
      this.stage.show(this.shown.id, paint);
      const ink = getComputedStyle(this.el.stage).color;
      const options = { width, height, turn: this.turn * RAD, lamps: this.lamps, dt, still, ink };
      if (this.stage.draw(canvas, options)) this.dirty = true;
      if (canvas.hidden) {
        canvas.hidden = lamps.hidden = false;
        picture.hidden = true;
        this.idle = 0;
      }
    }
    this.wait = (this.wait ?? 0) - dt;
    if (this.portraits?.length && this.wait <= 0) {
      this.wait = PORTRAIT_GAP_S;
      this.portrait(this.portraits.shift(), paint, scale);
    }
  }

  portrait(tile, paint, scale) {
    const { clientWidth, clientHeight } = tile.picture;
    if (!clientWidth || !clientHeight) return;
    const photo = tile.photo ?? h("canvas", { class: "vehicle-photo" });
    this.stage.portrait(photo, tile.model.id, paint, {
      width: Math.round(clientWidth * scale),
      height: Math.round(clientHeight * scale),
      turn: FIRST_TURN * RAD,
    });
    if (!tile.photo) tile.picture.replaceChildren(photo);
    tile.photo = photo;
    this.dirty = true;
  }

  move(dt, still) {
    if (this.held || !dt) return;
    if (this.aim !== null) {
      // (the shorter way round to where the keys sent it)
      const left = ((this.aim - this.turn + 540) % 360) - 180;
      if (still || Math.abs(left) < 0.2) {
        this.turnTo(this.aim);
        this.aim = null;
      } else this.turnTo(this.turn + left * Math.min(1, dt * 12));
      return;
    }
    if (still) return;
    if (this.speed) {
      this.turnTo(this.turn + this.speed * dt);
      this.speed *= Math.exp(-COAST * dt);
      if (Math.abs(this.speed) > 1.5) return;
      this.speed = 0;
      this.sayTurn();
      return;
    }
    this.idle += dt;
    if (this.idle > SHOW_AFTER_S && !this.el.canvas.hidden) {
      const eased = Math.min(1, (this.idle - SHOW_AFTER_S) / 1.5);
      this.turnTo(this.turn + SHOW_DEG_S * eased * dt);
    }
  }
}
