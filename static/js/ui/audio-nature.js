// The place around the car, heard: rain on the roof and on the road, wind in the trees, the city's far-off
// hum, crickets on a warm night, and birds by day, a call at a time from somewhere about. Which birds there
// are and how loud the hum is follow the city (ui/audio-scene.js); how much of it all follows the hour, the
// weather and the trees overhead. Times are the audio clock's and the choices come from a private stream.

import { rng } from "../common.js";
import { Band, Dial, Loop } from "./audio-mix.js";

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const between = (hour, from, to, edge) => {
  // (how far `hour` is inside a span that may cross midnight, with soft ends)
  const h = (hour - from + 24) % 24,
    length = (to - from + 24) % 24;
  return h >= length ? 0 : clamp01(Math.min(h, length - h) / edge);
};

// Bird calls a minute: a chorus at dawn, a scatter by day, none after dark, few in rain, fewest in snow.
export function birdRate(hour, night, weather, trees) {
  const light = clamp01(1.5 - 1.5 * night); // (they begin before the sun is up)
  const day = 4 + 9 * between(hour, 4.5, 9, 1) + 3 * between(hour, 17, 21, 1);
  const sky = weather === "rain" ? 0.25 : weather === "snow" ? 0.18 : weather === "fog" ? 0.6 : 1;
  return day * light * sky * (0.35 + 0.65 * clamp01(trees));
}

// Which bird calls, for a random number `u`: the city's crows and gulls, and small birds that keep to trees.
export function birdFor(u, city, weather, trees) {
  const crow = 0.32 * city.crows,
    gull = city.coast ? 0.22 : 0;
  if (u < crow) return "crow";
  if (u < crow + gull) return "gull";
  if (weather === "snow") return "chickadee";
  const v = (u - crow - gull) / (1 - crow - gull);
  if (v < 0.36 + 0.14 * clamp01(trees)) return "chickadee";
  return v < 0.72 ? "sparrow" : "robin";
}

// Crickets: warm, dry nights, more of them where it is green and quiet.
export function cricketLevel(hour, night, weather, trees, city) {
  if (weather !== "dry" && weather !== "fog") return 0;
  return (
    clamp01((night - 0.35) / 0.4) *
    (0.35 + 0.65 * clamp01(trees)) *
    (1.15 - 0.6 * city.hum) *
    (hour > 5.5 && hour < 12 ? 0.3 : 1)
  );
}

// The city's far-off hum: its size, its hour (quietest about four in the morning) and the traffic close by.
export function cityHum(hour, city, traffic = 0) {
  const awake = 0.38 + 0.62 * (0.5 - 0.5 * Math.cos(((hour - 4 + 24) % 24) * (Math.PI / 12))) ** 0.7;
  return city.hum * awake * (0.8 + 0.4 * Math.min(1, Math.sqrt(Math.max(0, traffic)) / 4));
}

const BIRD_LEVEL = Object.freeze({ crow: 0.14, gull: 0.085, chickadee: 0.055, sparrow: 0.06, robin: 0.055 });

export class NatureVoice {
  constructor(context, output, noise, wander, bank, shots, seed = 5) {
    const c = context;
    this.bank = bank;
    this.shots = shots;
    this.random = rng(seed);
    this.nextBird = null;
    const layer = (type, frequency, q) => new Band(c, noise, output, type, frequency, q, 0.8);
    this.hum = layer("lowpass", 210, 0.6);
    this.leaves = layer("bandpass", 2300, 0.45);
    this.fall = layer("highpass", 3200, 0.4);
    const gust = c.createGain();
    gust.gain.value = 0;
    wander.connect(gust);
    gust.connect(this.leaves.level.gain);
    this.gust = new Dial(gust.gain, 0.8);
    this.roof = new Loop(c, output, () => bank.ready("rainRoof"), 0.5);
    this.road = new Loop(c, output, () => bank.ready("rainRoad"), 0.5);
    this.crickets = new Loop(c, output, () => bank.ready("crickets"), 1.5);
  }

  update(scene, weather, inside, t) {
    const { hour, night, trees, city, traffic } = scene,
      rain = weather === "rain" ? 1 : 0,
      snow = weather === "snow" ? 1 : 0;
    this.hum.to(0.16 * cityHum(hour, city, traffic), t);
    const leaves = 0.028 * (0.25 + 0.75 * trees) * (rain ? 1.5 : snow ? 0.35 : 1);
    this.leaves.to(leaves, t);
    this.gust.to(leaves * 0.65, t);
    // (the seat hears the drops on the roof over its head; outside they fall on the road. The weather group's
    // cabin filter is meant for what comes through glass, so the roof is pushed up through it)
    this.fall.to(0.02 * rain * (1 - 0.5 * inside), t);
    this.road.to(0.11 * rain * (1 - 0.7 * inside), t);
    this.roof.to(rain * (0.03 + 0.62 * inside), t);
    this.crickets.to(0.03 * cricketLevel(hour, night, weather, trees, city), t);
    this.sing(birdRate(hour, night, weather, trees), city, weather, trees, t);
  }

  sing(perMinute, city, weather, trees, t) {
    const r = this.random;
    if (this.nextBird === null) this.nextBird = t + 2 + 5 * r();
    if (t < this.nextBird) return;
    if (!(perMinute > 0.2)) {
      this.nextBird = t + 5;
      return;
    }
    const bird = birdFor(r(), city, weather, trees),
      far = 0.3 + 0.7 * r(),
      call = this.bank.ready(bird);
    this.nextBird = t + 1.2 - (Math.log(1 - 0.98 * r()) * 60) / perMinute;
    if (!call) return;
    this.shots.play(call, BIRD_LEVEL[bird] * far, {
      pan: r() * 1.7 - 0.85,
      rate: 0.94 + 0.12 * r(),
      keep: 0.1,
    });
  }
}
