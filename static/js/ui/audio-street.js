// The vehicles about the driven car, heard as they pass: each of a few voices takes one from the scene
// (ui/audio-scene.js) and gives it its tyres on the road and its engine, placed between the ears, louder and
// brighter as it nears, a little higher coming and lower going (Doppler), and duller far off, as air and
// houses take the top off a sound. A voice whose vehicle changes fades before it takes the next one, and one
// with nothing to play is unplugged, so an empty street costs nothing.

import { dopplerRatio } from "./audio-cues.js";
import { engineWave } from "./audio-engine.js";
import { Dial, steady } from "./audio-mix.js";
import { EARSHOT_M, falloff } from "./audio-scene.js";

// The waves traffic's engines share. `petrol` and `diesel` are four- and six-cylinder engines; `electric` is a
// traction motor's gears, a chord that climbs with speed.
export const TRAFFIC_WAVES = Object.freeze({
  petrol: () => engineWave({ fires: [0, 1, 2, 3].map((i) => [i / 4, i % 2 ? 0.92 : 1]), soft: 8, bright: 18 }, 0.4, 64),
  diesel: () =>
    engineWave({ fires: [0, 1, 2, 3, 4, 5].map((i) => [i / 6, i % 3 ? 0.8 : 1]), soft: 16, bright: 40 }, 0.6, 96),
  electric: () => {
    const real = new Float32Array(24),
      imag = new Float32Array(24);
    for (const [k, level] of [
      [4, 1],
      [8, 0.35],
      [11, 0.5],
      [15, 0.22],
      [22, 0.12],
    ])
      imag[k] = level;
    return { real, imag };
  },
});

// How much of a passing vehicle's Doppler shift is kept: a little under life, so a street of cars does not wail.
const DOPPLER = 0.85;

// Traffic's gears: the speed (m/s) each changes up at, reaching `rpm` there, and the idle.
const GEARING = Object.freeze({
  petrol: { tops: [4.5, 8, 12.4, 17.5, 24, Infinity], rpm: 2350, idle: 780 },
  diesel: { tops: [3, 5.4, 8.4, 12.2, 17, Infinity], rpm: 1750, idle: 620 },
});
// The gear for a speed, from the gear it was in: it changes down well below where it changes up, so a car
// holding a steady speed holds its note.
export function trafficGear(engine, speed, gear = 0) {
  const tops = GEARING[engine]?.tops;
  if (!tops) return 0;
  while (gear < tops.length - 1 && speed > tops[gear]) gear++;
  while (gear > 0 && speed < tops[gear - 1] * 0.8) gear--;
  return gear;
}
// The wave's pitch for a vehicle at `speed`: cycles of its engine (or turns of a motor's gears) a second, Hz.
export function trafficPitch(engine, speed, gear = trafficGear(engine, speed)) {
  const g = GEARING[engine];
  if (!g) return 9 + 7.5 * speed;
  const top = Number.isFinite(g.tops[gear]) ? g.tops[gear] : g.tops[gear - 1] * 1.4;
  return Math.max(g.idle, (g.rpm * speed) / top) / 120;
}

const FADE_S = 0.035;
const SWAP_S = 0.14;
const SLEEP_S = 0.9;

export class VehicleVoice {
  constructor(context, output, noise, waves) {
    const c = (this.context = context);
    this.output = output;
    this.waves = waves;
    const gain = (value, to) => {
      const node = c.createGain();
      node.gain.value = value;
      node.connect(to);
      return node;
    };
    const filter = (type, frequency, q, to) => {
      const node = steady(c.createBiquadFilter());
      node.type = type;
      node.frequency.value = frequency;
      node.Q.value = q;
      node.connect(to);
      return node;
    };
    this.pan = c.createStereoPanner?.() ?? null;
    this.end = this.pan ?? c.createGain();
    this.air = filter("lowpass", 6000, 0.3, this.end);
    this.level = gain(0, this.air);
    this.tyres = gain(0, this.level);
    this.hiss = filter("bandpass", 900, 0.55, this.tyres);
    noise.connect(this.hiss);
    this.engine = gain(0, this.level);
    this.osc = steady(c.createOscillator());
    this.osc.frequency.value = 7;
    this.osc.connect(this.engine);
    this.osc.start();
    this.dials = {
      level: new Dial(this.level.gain, 0.06),
      pan: this.pan ? new Dial(this.pan.pan, 0.06) : null,
      air: new Dial(this.air.frequency, 0.08),
      tyres: new Dial(this.tyres.gain, 0.08),
      hiss: new Dial(this.hiss.frequency, 0.08),
      engine: new Dial(this.engine.gain, 0.08),
      pitch: new Dial(this.osc.frequency, 0.05),
    };
    this.serial = 0;
    this.kind = null;
    this.gear = 0;
    this.swapAt = null;
    this.awake = false;
    this.quietAt = 0;
  }

  // `heard`: this voice's vehicle in the scene. `wet` and `snow`: the road, 0 to 1.
  update(heard, wet, snow, t) {
    const d = this.dials;
    if (!heard.vehicle || heard.level <= 0) {
      if (!this.awake) return;
      d.level.to(0, t, 0.12);
      if (d.level.value === 0 && t - this.quietAt > SLEEP_S) this.sleep();
      return;
    }
    if (heard.serial !== this.serial) {
      // (another vehicle: let the last one go first)
      this.serial = heard.serial;
      this.swapAt = this.awake && t - this.quietAt < SLEEP_S ? t + SWAP_S : t;
      d.level.to(0, t, FADE_S);
    }
    this.quietAt = t;
    if (!this.awake) this.wake();
    const { source, speed, distance } = heard;
    const shift = dopplerRatio(-heard.closing * DOPPLER),
      far = Math.min(1, distance / EARSHOT_M),
      pace = Math.min(1.6, speed / 13.9);
    let ramp;
    if (this.swapAt !== null) {
      if (t < this.swapAt) return;
      this.swapAt = null;
      ramp = 0.002; // (silent: everything can jump to its place)
      if (source.engine && source.engine !== this.kind) {
        this.kind = source.engine;
        this.osc.setPeriodicWave?.(this.waves(source.engine));
      }
    }
    const rolling = pace ** 1.4;
    if (source.engine) {
      this.gear = trafficGear(source.engine, speed, this.gear);
      d.pitch.to(trafficPitch(source.engine, speed, this.gear) * shift, t, ramp);
    }
    d.engine.to(
      source.engine === "electric"
        ? 0.06 * Math.min(1, speed / 4)
        : source.engine === "diesel"
          ? 0.15 + 0.08 * Math.min(1, pace)
          : source.engine
            ? 0.05 + 0.05 * Math.min(1, pace)
            : 0,
      t,
      ramp,
    );
    // (steel wheels rumble low; rubber hisses, higher and louder on a wet road and hardly at all on snow; a
    // plow's blade scrapes)
    const scrape = source.blade ? 0.35 * Math.min(1, speed / 3) : 0;
    d.tyres.to(
      (0.55 * rolling * (1 - 0.1 * wet) * (1 - 0.6 * snow) * (source.rail ? 1.3 : 1)) / source.level + scrape,
      t,
      ramp,
    );
    d.hiss.to(
      (source.rail ? 190 + 14 * speed : 640 + 22 * speed + 1100 * wet - 280 * snow + 900 * scrape) * shift,
      t,
      ramp,
    );
    d.air.to(1100 + 9500 * (1 - far) ** 2.2, t, ramp);
    d.pan?.to(heard.pan, t, ramp);
    d.level.to(0.6 * source.level * falloff(distance), t, ramp ? 0.07 : undefined);
  }

  wake() {
    this.end.connect(this.output);
    this.awake = true;
  }
  sleep() {
    this.end.disconnect();
    this.awake = false;
    this.serial = 0;
  }
}
