// Settings > World and Graphics as things to look at: the day as a strip of sky to drag, the weather as
// four pictures of one street, and each graphics preset with what it does. The lists themselves (#time,
// #weather, #quality, ...) stay in the page and hold the settings (ui/choice-group.js).

import { h } from "../common.js";
import { WEATHER } from "../sim/weather.js";
import { TIME_PRESETS, formatClock, parseHour } from "../sim/world-clock.js";
import { choiceGroup } from "./choice-group.js";
import { describeClock } from "./readouts.js";
import { restyleClock } from "./units.js";

// How much longer a stop takes than on a dry road, from the grip the car model uses.
const longerStop = (name) => (WEATHER.dry.mu / WEATHER[name].mu).toFixed(1);
export const WEATHER_LINES = Object.freeze({
  dry: "Full grip and a clear view.",
  rain: `Wet road. Stopping takes ${longerStop("rain")} times as far.`,
  fog: `You see about ${WEATHER.fog.visibility} m ahead.`,
  snow: `Packed snow. Stopping takes ${longerStop("snow")} times as far.`,
});

// What render/post.js and the detail tables do with each preset, in a line.
export const QUALITY_LINES = Object.freeze({
  low: "The quickest. Plainer light and simpler trees and cars, for phones and older laptops.",
  high: "Glow around lamps and richer light, with full detail. Right for most computers.",
  ultra: "Shade where things meet, sharper shadows and twice the pixels. For a strong graphics card.",
});

// Minutes of the day between the places the sky can be dragged to.
export const TIME_STEP_MIN = 5;
// While the sky is dragged the street follows this often at most.
const LIVE_MS = 120;

// The words for an hour: the preset at that very time, or the part of the day it falls in.
export function dayPart(hour) {
  const h24 = ((hour % 24) + 24) % 24;
  if (h24 < 5 || h24 >= 21) return "night";
  if (h24 < 8) return "dawn";
  if (h24 < 12) return "morning";
  if (h24 < 14) return "midday";
  if (h24 < 17.5) return "afternoon";
  if (h24 < 19) return "golden hour";
  return "dusk";
}

export class WorldPage {
  // `hud` holds the lists and hears their changes; `visible()` says whether the page is on show.
  constructor(hud, { visible = () => true } = {}) {
    const { time, weather, quality, clockRate, traffic } = hud.el;
    Object.assign(this, { hud, visible });
    this.pictures = null;
    this.painted = null;
    this.marked = null;
    if (time) this.buildTime(time);
    if (weather) {
      this.weather = choiceGroup(weather, {
        kind: "choices weather-choices",
        name: "Weather",
        describe: (option) => ({
          help: WEATHER_LINES[option.value],
          picture: h("canvas", { class: "weather-picture", "aria-hidden": "true" }),
        }),
      });
      this.weather.onSync = () => this.draw();
    }
    if (quality)
      choiceGroup(quality, {
        kind: "choices choice-lines",
        name: "Graphics quality",
        describe: (option) => ({ help: QUALITY_LINES[option.value] }),
      });
    if (clockRate) choiceGroup(clockRate, { name: "Daylight clock" });
    if (traffic)
      choiceGroup(traffic, {
        name: "Traffic cars",
        describe: (option) => {
          const [name, cars] = option.textContent.split(" · ");
          return cars ? { name: h("span", {}, name, h("small", {}, ` ${cars}`)) } : {};
        },
      });
  }

  buildTime(time) {
    const presets = choiceGroup(time, { kind: "segmented time-presets", name: "Time of day" });
    this.day = h("canvas", { class: "time-day", "aria-hidden": "true" });
    this.mark = h("canvas", { class: "time-day", "aria-hidden": "true" });
    this.now = h("output", { class: "time-now" });
    this.slider = h("input", {
      type: "range",
      class: "time-slider",
      min: 0,
      max: 24 * 60 - TIME_STEP_MIN,
      step: TIME_STEP_MIN,
      "aria-label": "Any time of day",
      "aria-describedby": "time-help",
    });
    // While the sky is dragged the street only shows the light; the world's own clock moves once, where the
    // drag ends (which a drag back to its start tells by letting go alone).
    this.slider.addEventListener("input", () => this.drag());
    this.slider.addEventListener("change", (event) => {
      event.stopPropagation();
      this.settle();
    });
    for (const type of ["pointerup", "pointercancel", "blur"]) this.slider.addEventListener(type, () => this.settle());
    const strip = h("div", { class: "time-strip" }, this.day, this.mark, this.slider);
    presets.el.before(strip);
    const label = time.parentElement.querySelector(".label");
    label?.after(this.now);
    presets.onSync = () => this.sync();
    this.sync();
  }

  hour() {
    const { time } = this.hud.el;
    return parseHour(time.value === "custom" ? this.hud.customTime.textContent : time.value);
  }

  drag() {
    this.dragged = true;
    this.show(Number(this.slider.value) / 60);
    const wait = LIVE_MS - (performance.now() - (this.applied ?? -Infinity));
    if (wait <= 0) this.apply(true);
    else this.timer ??= setTimeout(() => this.apply(true), wait);
  }

  settle() {
    if (this.dragged) this.apply(false);
  }

  apply(preview) {
    clearTimeout(this.timer);
    this.timer = null;
    this.applied = performance.now();
    if (!preview) this.dragged = false;
    this.hud.chooseTime(formatClock(Number(this.slider.value) / 60), { preview });
  }

  // A running clock moves the strip along with the day.
  follow(hour) {
    if (this.dragged || !Number.isFinite(hour) || !this.visible()) return;
    const name = describeClock(hour, TIME_PRESETS);
    if (name === this.followed) return;
    this.followed = name;
    if (formatClock(this.hour()) !== formatClock(hour)) this.hud.setTime(name);
  }

  show(hour) {
    const clock = restyleClock(formatClock(hour), this.hud.clockStyle);
    this.now.textContent = clock;
    this.slider.setAttribute("aria-valuetext", `${clock}, ${dayPart(hour)}`);
    this.markAt(hour);
  }

  markAt(hour) {
    if (!this.pictures || !this.visible() || this.marked === `${hour}:${this.mark.clientWidth}`) return;
    if (this.pictures.drawTimeMark(this.mark, hour)) this.marked = `${hour}:${this.mark.clientWidth}`;
  }

  // The list changed (a preset, a link, the running clock): the strip and the pictures follow it.
  sync() {
    if (!this.slider || !this.visible()) return;
    const hour = this.hour();
    this.slider.disabled = this.hud.el.time.disabled;
    // (the thumb is left alone while it is held)
    if (!this.dragged) this.slider.value = String(Math.round((hour * 60) / TIME_STEP_MIN) * TIME_STEP_MIN);
    this.show(hour);
    this.draw();
  }

  // The pictures use the street's own sky (sky-pictures.js), so their code comes once someone looks.
  load() {
    this.loading ??= import("./sky-pictures.js").then((pictures) => {
      this.pictures = pictures;
      this.draw();
    });
  }

  // Paints what has changed since the last time, while someone can see it.
  draw() {
    if (!this.visible() || !this.day) return;
    if (!this.pictures) return this.load();
    const { paintDay, paintWeather } = this.pictures;
    const weather = this.hud.el.weather?.value || "dry";
    const hour = this.hour();
    const day = `${weather}:${this.day.clientWidth}`;
    if (day !== this.painted && paintDay(this.day, weather)) this.painted = day;
    this.marked = null;
    this.markAt(hour);
    // (a running clock moves a minute at a time: the pictures follow every quarter of an hour)
    const street = `${Math.round(hour * 4)}:${this.day.clientWidth}`;
    if (street === this.streets) return;
    this.streets = street;
    for (const button of this.weather?.buttons ?? [])
      paintWeather(button.querySelector("canvas"), button.dataset.value, hour);
  }
}
