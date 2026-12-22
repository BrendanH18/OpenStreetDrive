// The driven car on the road: the roar of its tyres, which the surface and the speed make, the wind over it,
// the rub of its brakes and the cry of a tyre at the end of its grip. All of it is the one looping noise
// through a few filters whose levels follow the car. The arithmetic is in the functions, which take plain
// numbers and are checked without a device; the vehicle model is only read.

import { surfaceMix, tyreSqueal, windGain } from "./audio-cues.js";
import { Band, Dial, Loop } from "./audio-mix.js";

const CITY_MPS = 13.9; // 50 km/h

// How loudly the tyres roll at `speed`, against 50 km/h on a dry road: it grows a little faster than the
// speed, as a real tyre's does, and snow swallows about half of it.
export function rolling(speed, weather = "dry") {
  const pace = Math.min(2.6, Math.max(0, Number.isFinite(speed) ? Math.abs(speed) : 0) / CITY_MPS);
  return pace ** 1.3 * surfaceMix(weather).muffle;
}

// The brakes' rub as the car slows for a stop: pads on discs, heard below about 35 km/h.
export function brakeRub(v, ax) {
  const speed = Number.isFinite(v) ? Math.abs(v) : 0,
    slowing = Number.isFinite(ax) ? Math.max(0, -Math.sign(v || 1) * ax) : 0;
  if (speed < 0.15 || speed > 10) return 0;
  return 0.03 * Math.min(1, Math.max(0, slowing - 0.8) / 3) * Math.min(1, speed / 1.2) * (1 - speed / 10);
}

export class RoadVoice {
  // `deep`: a second noise that shares nothing with `noise`, so the bands that overlap add up instead of
  // cutting a hole in each other.
  constructor(context, output, noise, deep, wander, bank) {
    const c = context;
    const layer = (type, frequency, q, input = noise) => new Band(c, input, output, type, frequency, q);
    this.boom = layer("lowpass", 170, 0.8, deep);
    this.roar = layer("bandpass", 760, 0.6);
    this.spray = layer("highpass", 2600, 0.5, deep);
    this.wind = layer("bandpass", 480, 0.5);
    this.brakes = layer("bandpass", 520, 1.6);
    // a tyre's cry: two narrow bands of the noise, near enough a note that wanders; on wet it only hisses
    this.squeal = [layer("bandpass", 960, 14), layer("bandpass", 1390, 18)];
    for (const band of this.squeal) band.gain.tau = 0.045;
    // gusts lift and drop the wind
    const gust = c.createGain();
    gust.gain.value = 0;
    wander.connect(gust);
    gust.connect(this.wind.level.gain);
    this.gust = new Dial(gust.gain, 0.3);
    this.crunch = new Loop(c, output, () => bank.ready("crunch"), 0.1);
  }

  update(ego, weather, inside, t) {
    const speed = Number.isFinite(ego?.v) ? Math.abs(ego.v) : 0,
      { wet, crunch } = surfaceMix(weather),
      pace = Math.min(2.6, speed / CITY_MPS),
      roll = rolling(speed, weather);
    this.boom.to(0.3 * roll * (1 + 0.55 * inside), t);
    this.boom.hz.to(130 + 70 * Math.min(1.5, pace), t);
    this.roar.to(0.105 * roll * (1 + 0.25 * wet) * (1 - 0.55 * inside), t);
    this.roar.hz.to((560 + 330 * Math.min(1.8, pace)) * (crunch ? 0.6 : 1), t);
    this.spray.to(0.045 * wet * pace ** 1.3 * (1 - 0.55 * inside), t);
    const wind = windGain(speed) * (1 - 0.35 * inside);
    this.wind.to(wind, t);
    this.wind.hz.to(340 + 15 * speed, t);
    this.gust.to(wind * 0.35, t);
    this.brakes.to(brakeRub(ego?.v, ego?.ax), t);
    const cry = tyreSqueal(ego),
      grips = crunch ? 0 : 1 - 0.75 * wet;
    this.squeal[0].to(cry * 3.4 * grips, t);
    this.squeal[1].to(cry * 2.4 * grips, t);
    this.squeal[0].hz.to(900 + 700 * cry, t);
    this.squeal[1].hz.to(1330 + 900 * cry, t);
    // (sliding on snow, or on standing water, sounds of the surface and not of the tyre)
    const slide = cry * (1 - grips);
    this.crunch.to(crunch * (0.1 * Math.min(1, speed / 7) + slide), t, 0.6 + 0.6 * Math.min(1, speed / 12));
  }
}
