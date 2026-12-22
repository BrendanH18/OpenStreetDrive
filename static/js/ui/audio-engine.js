// The driven car's drivetrain, heard: which gear it is in, how fast its engine turns and how hard it
// pulls, and the sound of that. The simulation has no gearbox and no engine (a car has power, drag and an
// acceleration), so the gears here are for the ear alone: worked out from the speed and from the force the
// car's motion needs, and never read by anything that drives.
//
// An engine's note is the pattern of its cylinders firing over one cycle, two turns of the crank. That
// pattern is written as one wave a cycle long: evenly firing cylinders leave only the firing note and its
// multiples, and the uneven ones (a V8's two exhausts, a flat four's long header) leave the half orders
// between them, which is what makes one engine burble and another hum. Each engine has two waves, pulling
// and coasting, and the load moves between them.

import { VEHICLE_MODELS } from "../sim/vehicle-models.js";
import { Dial, Plug, steady } from "./audio-mix.js";

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, u) => a + (b - a) * u;
const even = (n, levels = [1]) => Array.from({ length: n }, (_, i) => [i / n, levels[i % levels.length]]);

// Each garage model's engine. `fires`: when in the cycle each cylinder fires (0 to 1) and how loudly;
// `gears`: engine rpm at 1 m/s in each; `shift`: the rpm it changes up at, cruising and flat out; `soft` and
// `bright`: how many orders of the cycle carry before the note falls away, coasting and pulling; `boom`
// (exhaust) and `intake`: where the pipes ring, Hz; `horn`: its horn's name in audio-bank.js.
export const ENGINES = Object.freeze({
  // three cylinders: a light, uneven thrum
  compact: {
    fires: even(3, [1, 0.86, 1.08]),
    idle: 900,
    top: 6200,
    gears: [452, 246, 166, 124, 97],
    shift: [2250, 5600],
    soft: 7,
    bright: 19,
    boom: 128,
    intake: 560,
    level: 0.92,
    horn: "hornSmall",
  },
  // four in a row: smooth and quiet
  sedan: {
    fires: even(4, [1, 0.95, 1.03, 0.97]),
    idle: 780,
    top: 6000,
    gears: [410, 228, 152, 112, 87, 71],
    shift: [2050, 5300],
    soft: 8,
    bright: 20,
    boom: 104,
    intake: 470,
    level: 0.85,
    horn: "hornMid",
  },
  // six in a row, high-revving: a hard, even howl
  sport: {
    fires: even(6, [1, 0.98, 1.03, 0.96, 1.02, 0.99]),
    idle: 830,
    top: 7200,
    gears: [445, 282, 202, 156, 126, 103],
    shift: [2700, 6700],
    soft: 11,
    bright: 38,
    boom: 118,
    intake: 690,
    level: 1.05,
    horn: "hornBright",
  },
  // a flat four with one long exhaust header: two pairs of beats, an off-beat rumble
  wagon: {
    fires: [
      [0, 1],
      [0.25, 0.94],
      [0.536, 0.74],
      [0.786, 0.7],
    ],
    idle: 750,
    top: 5900,
    gears: [390, 220, 147, 108, 84, 68],
    shift: [2000, 5000],
    soft: 8,
    bright: 19,
    boom: 92,
    intake: 430,
    level: 0.95,
    horn: "hornWide",
  },
  // a V6, one bank louder than the other
  suv: {
    fires: even(6, [1, 0.8]),
    idle: 700,
    top: 5900,
    gears: [362, 212, 140, 104, 82, 66],
    shift: [1900, 4900],
    soft: 10,
    bright: 25,
    boom: 86,
    intake: 400,
    level: 0.98,
    horn: "hornWide",
  },
  // a V8 with a pipe for each bank, whose cylinders do not take turns evenly: the burble
  pickup: {
    fires: [1, 0.62, 0.62, 1, 0.62, 1, 1, 0.62].map((level, i) => [i / 8, level]),
    idle: 640,
    top: 5400,
    gears: [318, 186, 128, 97, 74, 60],
    shift: [1740, 4400],
    soft: 11,
    bright: 26,
    boom: 74,
    intake: 330,
    level: 1.08,
    horn: "hornDeep",
  },
});

// The engine of a car, by its spec (a garage model's own spec object); any other car is the sedan.
export function engineOf(spec) {
  const model = VEHICLE_MODELS.find((m) => m.spec === spec);
  return ENGINES[model?.id] ?? ENGINES.sedan;
}

// The coefficients of an engine's wave at a load (0 coasting, 1 flat out): `partials` orders of the cycle.
export function engineWave(engine, load = 0, partials = 128) {
  const real = new Float32Array(partials + 1),
    imag = new Float32Array(partials + 1),
    cut = lerp(engine.soft, engine.bright, clamp01(load));
  for (let k = 1; k <= partials; k++) {
    // (one exhaust pulse: it rolls off above `cut`, and its parts are spread in time so that the wave is a
    // hum with a beat in it and not a row of clicks)
    const level = (k / (k + 1.5)) * (1 / (1 + (k / cut) ** 2.4)),
      spread = 0.55 * k ** 1.35;
    for (const [at, loud] of engine.fires) {
      const angle = 2 * Math.PI * k * at + spread;
      real[k] += level * loud * Math.cos(angle);
      imag[k] += level * loud * Math.sin(angle);
    }
  }
  return { real, imag };
}

const G = 9.81,
  AIR = 1.2;

// How hard the engine pulls, from the car's motion: the force its acceleration, drag and rolling need, as a
// share of the most it has at that speed. -1 (slowing hard on the overrun or the brakes) to 1 (flat out).
export function engineLoad(ego) {
  const spec = ego?.spec,
    v = Number.isFinite(ego?.v) ? ego.v : 0,
    ax = Number.isFinite(ego?.ax) ? ego.ax : 0;
  if (!spec?.mass || !(spec.power > 0)) return Math.max(-1, Math.min(1, ax / 3));
  const speed = Math.abs(v),
    pull = v < -0.05 ? -ax : ax;
  const force = spec.mass * pull + (speed > 0.2 ? spec.mass * G * spec.crr + 0.5 * AIR * spec.cdA * speed * speed : 0);
  const most = Math.min(spec.mass * spec.maxAccel, spec.power / Math.max(1, speed));
  return Math.max(-1, Math.min(1, force / most));
}

export const SHIFT_S = 0.26;
const SHIFT_AGAIN_S = 0.9;

// The gearbox and the engine's speed, stepped by the time since the last frame. `gear` counts from 1;
// `rpm`, `load` (0 to 1) and `shifting` (1 as a change begins, 0 when done) are what is heard.
export class Drivetrain {
  constructor(engine = ENGINES.sedan) {
    this.use(engine);
  }
  use(engine) {
    this.engine = engine;
    this.gear = 1;
    this.rpm = engine.idle;
    this.load = 0;
    this.since = SHIFT_AGAIN_S;
    this.reverse = false;
  }
  // `v` m/s (negative: reversing), `load` from engineLoad, `throttle` the pedal (0 to 1), which is felt at
  // once, before the car has begun to move.
  step(dt, v, load, throttle = 0) {
    const e = this.engine,
      span = Math.max(0, Math.min(0.25, Number.isFinite(dt) ? dt : 0)),
      speed = Math.abs(Number.isFinite(v) ? v : 0),
      pedal = clamp01(Number.isFinite(throttle) ? throttle : 0);
    const cruise = Math.max(0, Number.isFinite(load) ? load : 0) ** 0.62; // (a cruising car is in a tall gear)
    const wanted = Math.max(cruise, pedal * 0.7);
    this.load += (wanted - this.load) * (1 - Math.exp(-span / (wanted > this.load ? 0.09 : 0.16)));
    this.since += span;
    this.reverse = v < -0.15;
    const rpmIn = (gear) => speed * e.gears[gear - 1];
    if (this.reverse) this.gear = 1;
    else if (this.since >= SHIFT_AGAIN_S) {
      const up = lerp(e.shift[0], e.shift[1], this.load ** 3),
        down = lerp(1050, e.shift[0] * 0.95, this.load);
      if (this.gear < e.gears.length && rpmIn(this.gear) > up && rpmIn(this.gear + 1) > e.idle * 1.25) this.change(1);
      else if (this.gear > 1 && rpmIn(this.gear) < down && rpmIn(this.gear - 1) < up * 0.9) {
        // (slowing to a stop it drops through the gears unheard)
        this.gear--;
        this.since = this.load > 0.35 ? 0 : SHIFT_AGAIN_S - 0.25;
      }
    }
    // The torque converter lets the engine run ahead of the wheels as the car pulls away, and settle to its
    // idle as the car rolls to a stop.
    const slip = e.idle + (450 + e.shift[1] * 0.22) * this.load * Math.max(0, 1 - speed / 7),
      held = clamp01(speed / 9 + 2.5 * this.load);
    const target = Math.min(e.top, Math.max(e.idle, slip, e.idle + (rpmIn(this.gear) - e.idle) * held));
    this.rpm += (target - this.rpm) * (1 - Math.exp(-span / (this.shifting > 0 ? 0.075 : 0.11)));
  }
  change(by) {
    this.gear += by;
    this.since = 0;
  }
  // The gap in the pull while a gear changes: 1 at its start to 0 at its end.
  get shifting() {
    return Math.max(0, 1 - this.since / SHIFT_S);
  }
}

// The nodes that sound it: a few oscillators and filters, made once.
export class EngineVoice {
  constructor(context, output, noise, wander) {
    const c = (this.context = context);
    this.waves = new Map();
    const gain = (value, to) => {
      const node = c.createGain();
      node.gain.value = value;
      if (to) node.connect(to);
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
    this.level = gain(0, output);
    this.top = filter("lowpass", 700, 0.4, this.level);
    this.intake = filter("peaking", 470, 1.1, this.top);
    this.boom = filter("peaking", 104, 1.2, this.intake);
    this.boom.gain.value = 5;
    const jitter = gain(0);
    wander.connect(jitter);
    const oscillator = () => {
      const osc = steady(c.createOscillator()),
        mix = gain(0, this.boom);
      osc.frequency.value = 6.5;
      osc.connect(mix);
      if (osc.detune) jitter.connect(osc.detune);
      return { osc, mix };
    };
    this.pull = oscillator();
    this.coast = oscillator();
    // air drawn in and the valve gear: a breath of noise that rises with speed and load
    this.breathLevel = gain(0, this.level);
    this.breath = filter("bandpass", 1500, 0.7, this.breathLevel);
    noise.connect(this.breath);
    // reverse gear's straight-cut whine
    this.whine = c.createOscillator();
    this.whine.type = "triangle";
    this.whineLevel = gain(0);
    this.whinePlug = new Plug(this.whineLevel, output);
    this.whine.connect(this.whineLevel);
    // (started together, so the two waves stay in step and one fades into the other without a wobble)
    for (const osc of [this.pull.osc, this.coast.osc, this.whine]) osc.start();
    this.dials = {
      pullHz: new Dial(this.pull.osc.frequency, 0.03),
      coastHz: new Dial(this.coast.osc.frequency, 0.03),
      pull: new Dial(this.pull.mix.gain, 0.05),
      coast: new Dial(this.coast.mix.gain, 0.05),
      top: new Dial(this.top.frequency, 0.06),
      intake: new Dial(this.intake.gain, 0.08),
      jitter: new Dial(jitter.gain, 0.2),
      breath: new Dial(this.breathLevel.gain, 0.08),
      breathHz: new Dial(this.breath.frequency, 0.08),
      whine: new Dial(this.whineLevel.gain, 0.06),
      whineHz: new Dial(this.whine.frequency, 0.04),
      level: new Dial(this.level.gain, 0.05),
    };
    this.engine = null;
    this.swapAt = null;
  }

  // Change engines: fade the old one out, then swap its waves once it is silent.
  use(engine, t) {
    if (engine === this.engine) return;
    const first = !this.engine;
    this.engine = engine;
    this.swapAt = first ? t : t + 0.12;
    if (first) this.swap(t);
  }
  swap() {
    const { engine, context: c } = this;
    let waves = this.waves.get(engine);
    if (!waves) {
      const wave = (load) => {
        const { real, imag } = engineWave(engine, load);
        return c.createPeriodicWave(real, imag);
      };
      this.waves.set(engine, (waves = { pull: wave(1), coast: wave(0) }));
    }
    this.pull.osc.setPeriodicWave(waves.pull);
    this.coast.osc.setPeriodicWave(waves.coast);
    this.boom.frequency.value = engine.boom;
    this.intake.frequency.value = engine.intake;
    this.swapAt = null;
  }

  // `drive`: the Drivetrain. `inside`: 0 outside the car to 1 in its seat.
  update(drive, speed, inside, t) {
    const d = this.dials,
      e = drive.engine;
    this.use(e, t);
    if (this.swapAt !== null) {
      d.level.to(0, t, 0.02);
      if (t < this.swapAt) return;
      this.swap();
    }
    const revs = clamp01((drive.rpm - e.idle) / (e.top - e.idle)),
      cycle = drive.rpm / 120,
      gap = 1 - 0.75 * Math.sin(Math.PI * drive.shifting),
      load = drive.load * gap;
    d.pullHz.to(cycle, t);
    d.coastHz.to(cycle, t);
    // (a car holding its speed asks little of its engine, and its tyres are the louder)
    d.pull.to(0.9 * load ** 0.9, t);
    d.coast.to(0.62 * Math.sqrt(1 - 0.85 * load), t);
    d.top.to((420 + 1500 * revs + 2300 * load * (0.35 + revs)) * (1 - 0.35 * inside), t);
    d.intake.to(2 + 7 * load, t);
    d.jitter.to(5 + 16 * (1 - revs) ** 4, t);
    d.breath.to(0.05 * (0.15 + revs) * (0.3 + load) * (1 - 0.4 * inside), t);
    d.breathHz.to(900 + 2200 * revs, t);
    // (the wave itself grows twenty decibels from coasting to pulling, so the level needs little more)
    d.level.to(e.level * (0.068 + 0.008 * load) * (1 + 0.1 * inside), t);
    this.whinePlug.set(drive.reverse, t);
    d.whine.to(drive.reverse ? 0.006 * Math.min(1, speed) : 0, t);
    d.whineHz.to(140 + 230 * speed, t);
  }
}
