// The mixing desk behind the drive's sounds (ui/drive-audio.js). Four groups, each with its own level:
//
//   car      the engine, tyres, wind, wipers and bumps   ┐
//   street   other vehicles, bells, doors                ├─ cabin ─ world ─┐
//   weather  rain, wind in the trees, birds, the city    ┘                 ├─ master ─ limiter ─ out
//   signals  chimes, sirens, the indicator, horn, crashes ─────────────────┘
//
// The world falls silent while the drive is paused; the signals do not, so an arrival is heard under the
// report it opens. From the driver's seat a filter in each world group shuts the street out, as glass and
// steel do. Everything ends in a limiter and a soft ceiling, so no pile-up of sounds can clip.

// One parameter turned smoothly. It writes to the audio thread only when the value has moved by an amount
// that could be heard, so a steady drive costs next to nothing.
export class Dial {
  constructor(param, tau = 0.08) {
    this.param = param;
    this.tau = tau;
    this.value = param.value;
    this.writes = 0;
  }
  to(value, t, tau = this.tau) {
    if (!Number.isFinite(value)) return;
    const moved = Math.abs(value - this.value);
    if (moved === 0 || (value !== 0 && moved <= 0.006 * Math.abs(this.value))) return;
    this.value = value;
    this.writes++;
    this.param.setTargetAtTime(value, t, tau);
  }
}

// A filter or an oscillator whose settings step once a block (about 3 ms) in place of once a sample: far less
// arithmetic, and nothing that can be heard. (A browser without the setting works them out every sample.)
export function steady(node) {
  for (const param of [node.frequency, node.detune, node.Q, node.gain])
    if (param && "automationRate" in param) param.automationRate = "k-rate";
  return node;
}

export function voiceNodes(c) {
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
  return { gain, filter };
}

// The end of a chain of nodes that is plugged in only while it sounds, and for `linger` seconds after: the
// browser works nothing out for a chain that leads nowhere.
export class Plug {
  constructor(node, output, linger = 1) {
    this.node = node;
    this.output = output;
    this.linger = linger;
    this.on = false;
    this.quietAt = 0;
  }
  set(sounding, t) {
    if (sounding) {
      this.quietAt = t;
      if (!this.on) this.node.connect(this.output);
      this.on = true;
    } else if (this.on && t - this.quietAt > this.linger) {
      this.node.disconnect();
      this.on = false;
    }
  }
}

// A band of a noise with a level: `to` sets the level, `hz` the band's frequency.
export class Band {
  constructor(context, input, output, type, frequency, q, tau = 0.09) {
    this.filter = steady(context.createBiquadFilter());
    this.level = context.createGain();
    this.filter.type = type;
    this.filter.frequency.value = frequency;
    this.filter.Q.value = q;
    this.level.gain.value = 0;
    input.connect(this.filter);
    this.filter.connect(this.level);
    this.gain = new Dial(this.level.gain, tau);
    this.hz = new Dial(this.filter.frequency, 0.09);
    this.plug = new Plug(this.level, output, Math.max(1, tau * 8));
  }
  to(value, t) {
    this.gain.to(value, t);
    this.plug.set(value > 0, t);
  }
}

// The gain for a 0 to 1 volume setting: loudness is perceived roughly logarithmically, so a squared
// curve makes the slider's midpoint sound like half volume rather than nearly full.
export function perceivedGain(volume) {
  if (!Number.isFinite(volume)) return 0;
  const v = Math.max(0, Math.min(1, volume));
  return v * v;
}

export const GROUPS = Object.freeze(["car", "street", "weather", "signals"]);

// How far each group drops while the voice speaks, so its words carry over everything.
export const VOICE_DUCK = Object.freeze({ car: 0.36, street: 0.3, weather: 0.3, signals: 0.5 });
// ... and under a siren at its loudest (0 to 1): the car and the weather make room, the street less.
export const SIREN_DUCK = Object.freeze({ car: 0.5, street: 0.7, weather: 0.45, signals: 1 });

export function groupGain(group, level = 1, speaking = false, siren = 0) {
  const near = Number.isFinite(siren) ? Math.max(0, Math.min(1, siren)) : 0;
  return perceivedGain(level) * (speaking ? VOICE_DUCK[group] : 1) * (1 - (1 - SIREN_DUCK[group]) * near);
}

// From the driver's seat: what is left of each world group, and the highest frequency (Hz) that gets in.
export const CABIN = Object.freeze({
  car: { level: 1, cut: 5200 },
  street: { level: 0.5, cut: 950 },
  weather: { level: 0.42, cut: 1150 },
});
const OPEN_HZ = 16000;
// Falling and lying snow soaks up the street: less of it carries, and less of its top.
export const SNOW = Object.freeze({
  car: { level: 0.92, cut: 7000 },
  street: { level: 0.6, cut: 2600 },
  weather: { level: 0.8, cut: 6000 },
});
// What a world group keeps of its level, and its highest frequency (Hz), `inside` the car (0 to 1) and in
// `snow` (0 to 1).
export const groupLevel = (group, inside, snow) =>
  (1 + (CABIN[group].level - 1) * inside) * (1 + (SNOW[group].level - 1) * snow);
export const groupCut = (group, inside, snow) =>
  OPEN_HZ * (CABIN[group].cut / OPEN_HZ) ** inside * (SNOW[group].cut / OPEN_HZ) ** snow;

const LIMIT = { threshold: -9, knee: 6, ratio: 20, attack: 0.002, release: 0.16 };
// A DynamicsCompressor raises everything by a fixed amount that follows from its settings (the Web Audio
// specification's makeup gain: the full-range reduction to the power 0.6). This takes it back out.
export const LIMITER_TRIM = 10 ** (((LIMIT.threshold * (1 - 1 / LIMIT.ratio) + LIMIT.knee * 0.25) * 0.6) / 20);
// The last ceiling: straight up to 0.8, then bending so that nothing passes 0.97.
export function ceilingCurve(points = 2049) {
  return Float32Array.from({ length: points }, (_, i) => {
    const x = (i / (points - 1)) * 2 - 1,
      a = Math.abs(x);
    return Math.sign(x) * (a <= 0.8 ? a : 0.8 + 0.17 * Math.tanh((a - 0.8) / 0.17));
  });
}

export class Mix {
  constructor(context) {
    const c = (this.context = context);
    this.master = c.createGain();
    this.master.gain.value = 0;
    const limiter = c.createDynamicsCompressor?.();
    if (limiter) {
      for (const [name, value] of Object.entries(LIMIT)) limiter[name].value = value;
      const trim = c.createGain();
      trim.gain.value = LIMITER_TRIM;
      this.master.connect(limiter);
      limiter.connect(trim);
      const ceiling = c.createWaveShaper?.();
      if (ceiling) {
        ceiling.curve = ceilingCurve();
        trim.connect(ceiling);
        ceiling.connect(c.destination);
      } else trim.connect(c.destination);
      this.limiter = limiter;
    } else this.master.connect(c.destination);
    this.world = c.createGain();
    this.world.gain.value = 0;
    this.world.connect(this.master);
    this.open = false;
    // what the desk is set to: each group's level (0 to 1), and what is going on
    this.levels = { car: 1, street: 1, weather: 1, signals: 1 };
    this.speaking = false;
    this.siren = 0;
    this.inside = 0;
    this.snow = 0;
    this.filters = {};
    this.ends = {}; // (where each group leaves the desk for the master)
    this.dials = {};
    for (const group of GROUPS) {
      const level = c.createGain();
      if (group === "signals") {
        level.connect(this.master);
        this.ends[group] = level;
      } else {
        const filter = steady(c.createBiquadFilter());
        filter.type = "lowpass";
        filter.frequency.value = OPEN_HZ;
        filter.Q.value = 0.3;
        level.connect(filter);
        filter.connect(this.world);
        this.ends[group] = filter;
        this.filters[group] = new Dial(filter.frequency, 0.09);
      }
      this[group] = level;
      this.dials[group] = new Dial(level.gain, 0.12);
    }
  }

  // Open or shut the world's sounds (a pause). Quick, but never a cut.
  setWorld(open, t) {
    if (open === this.open) return;
    this.open = open;
    this.world.gain.setTargetAtTime(open ? 1 : 0, t, open ? 0.1 : 0.05);
  }

  // Once a frame. Ducking goes down fast and comes back slowly.
  update(t) {
    const { speaking, siren, inside, snow } = this;
    for (const group of GROUPS) {
      let gain = groupGain(group, this.levels[group], speaking, siren);
      if (group !== "signals") {
        gain *= groupLevel(group, inside, snow);
        this.filters[group].to(groupCut(group, inside, snow), t);
      }
      const dial = this.dials[group];
      dial.to(gain, t, gain < dial.value ? 0.07 : 0.3);
    }
  }
}

// A few channels for one-shot sounds, each a level and a place between the ears. A new sound takes a free
// channel, or the one nearest its end; only the source itself, which the browser allows one use, is new.
export class Shots {
  constructor(context, output, count) {
    this.context = context;
    this.channels = Array.from({ length: count }, () => {
      const level = context.createGain(),
        pan = context.createStereoPanner?.() ?? null;
      level.gain.value = 0;
      if (pan) {
        level.connect(pan);
        pan.connect(output);
      } else level.connect(output);
      return { level, pan, until: 0, source: null };
    });
    this.played = 0;
  }
  // Play `buffer` at `gain`, `delay` seconds from now. Returns its channel, or null when every channel is
  // busy with something `keep` seconds or more from done.
  play(buffer, gain, { pan = 0, rate = 1, delay = 0, keep = 0.4 } = {}) {
    const now = this.context.currentTime,
      seconds = buffer.duration / rate;
    let channel = null;
    for (const c of this.channels) if (!channel || c.until < channel.until) channel = c;
    if (channel.until - now > keep || !(gain > 0.0002)) return null;
    const at = this.clear(channel, now) + delay;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    if (source.playbackRate) source.playbackRate.value = rate;
    channel.level.gain.setValueAtTime(gain, at);
    if (channel.pan) channel.pan.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), at);
    source.connect(channel.level);
    source.onended = () => {
      source.disconnect();
      if (channel.source === source) channel.source = null;
    };
    source.start(at);
    channel.source = source;
    channel.until = at + seconds;
    this.played++;
    return channel;
  }
  // Take a channel over: what it was playing fades in a few milliseconds. When it will be free.
  clear(channel, now) {
    if (!channel.source || channel.until <= now) return now;
    channel.level.gain.cancelScheduledValues?.(now);
    channel.level.gain.setTargetAtTime(0, now, 0.004);
    channel.source.stop(now + 0.028);
    channel.source = null;
    channel.until = now + 0.03;
    return now + 0.03;
  }
}

// A sound that goes on and on (rain, crickets): made when it is first wanted and let go once it has been
// silent a while, so weather that is not here costs nothing.
export class Loop {
  constructor(context, output, make, tau = 0.6) {
    this.context = context;
    this.output = output;
    this.make = make;
    this.tau = tau;
    this.source = null;
    this.level = null;
    this.quietAt = 0;
  }
  to(value, t, rate = null) {
    if (!(value > 0) && !this.source) return;
    if (!this.source) {
      const buffer = this.make();
      if (!buffer) return; // (still being made: it fades in when it is ready)
      const level = this.context.createGain(),
        source = this.context.createBufferSource();
      level.gain.value = 0;
      source.buffer = buffer;
      source.loop = true;
      source.connect(level);
      level.connect(this.output);
      source.start();
      this.level = level;
      this.source = source;
      this.dial = new Dial(level.gain, this.tau);
      this.speed = source.playbackRate ? new Dial(source.playbackRate, 0.1) : null;
    }
    this.dial.to(Math.max(0, value), t);
    if (rate !== null) this.speed?.to(rate, t);
    if (value > 0) this.quietAt = t;
    else if (t - this.quietAt > this.tau * 8) {
      this.source.stop();
      this.source.disconnect();
      this.level.disconnect();
      this.source = this.level = null;
    }
  }
}

// Which signal may sound now. Each keeps its distance from its own last time, and one worth less stays
// quiet for a moment after one worth more, so the tones stay rare enough to mean something.
export const CUES = Object.freeze({
  finish: { worth: 6, gap: 1 },
  arrival: { worth: 6, gap: 1 },
  incident: { worth: 5, gap: 3 },
  autopilotOn: { worth: 4, gap: 0.4 },
  autopilotOff: { worth: 4, gap: 0.4 },
  speeding: { worth: 3, gap: 8 },
  turn: { worth: 3, gap: 2 },
  notice: { worth: 2, gap: 12 },
  limitUp: { worth: 1, gap: 6 },
  limitDown: { worth: 1, gap: 6 },
});
const HUSH_S = 1.4;
export class CueGate {
  constructor() {
    this.last = new Map();
    this.at = -Infinity;
    this.worth = 0;
  }
  allow(name, now) {
    const cue = CUES[name];
    if (!cue) return false;
    // (the two ways a limit can go share one clock)
    const key = name.startsWith("limit") ? "limit" : name;
    if (now - (this.last.get(key) ?? -Infinity) < cue.gap) return false;
    if (now - this.at < HUSH_S && cue.worth < this.worth) return false;
    this.last.set(key, now);
    this.at = now;
    this.worth = cue.worth;
    return true;
  }
}
