// The short sounds of a drive, worked out in code: bird calls, bells, horns, thumps, the relay, the
// wipers, and the loops of rain, crickets and snow. Each is a function that fills an array with samples,
// so it can be measured without an audio device (scripts/test_audio_bank.mjs); SoundBank turns one into
// an AudioBuffer the first time it is played and keeps it. Nothing here is a recording.
//
// Every one-shot starts and ends at zero, so it never clicks, and every loop's last sample runs into its
// first. Random detail comes from a private stream seeded by the sound's name: the same sound is the same
// samples on every visit.

import { rng } from "../common.js";

export const BANK_RATE = 32000;
const TAU = Math.PI * 2;

const seedOf = (name) => [...name].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);
const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const edge = (since, left, fade) => (since >= fade && left >= fade ? 1 : smooth(since / fade) * smooth(left / fade));

// A tone from `at` for `seconds`: `pitch(u)` in Hz and `level(u)` over its life (u from 0 to 1), with
// `harmonics` [[multiple, level], ...]. Its edges are faded over `fade` seconds. One cycle is worked out
// once and read round and round, so many harmonics cost no more than one, and the pitch and level are
// looked at every STEP samples with straight lines between.
const CYCLE = 2048,
  STEP = 16;
const SINE = Float32Array.from({ length: CYCLE + 1 }, (_, i) => Math.sin((TAU * i) / CYCLE));
function cycleOf(harmonics, highest, rate) {
  if (!harmonics) return SINE;
  const cycle = new Float32Array(CYCLE + 1);
  for (const [multiple, amount] of harmonics)
    if (highest * multiple < rate * 0.46)
      for (let i = 0; i <= CYCLE; i++) cycle[i] += amount * SINE[(multiple * i) % CYCLE];
  return cycle;
}
function tone(out, rate, { at = 0, seconds, pitch, level = () => 1, harmonics = null, gain = 1, fade = 0.006 }) {
  const start = Math.round(at * rate),
    n = Math.min(out.length - start, Math.round(seconds * rate));
  let highest = 0;
  for (let i = 0; harmonics && i <= 32; i++) highest = Math.max(highest, pitch(i / 32));
  const cycle = cycleOf(harmonics, highest, rate);
  let phase = 0,
    f = pitch(0),
    a = level(0) * gain;
  for (let from = 0; from < n; from += STEP) {
    const u = Math.min(1, (from + STEP) / n),
      up = (pitch(u) - f) / STEP,
      grow = (level(u) * gain - a) / STEP;
    for (let i = from; i < from + STEP && i < n; i++) {
      phase += f / rate;
      phase -= Math.floor(phase);
      const t = i / rate,
        x = phase * CYCLE,
        k = Math.floor(x);
      out[start + i] += (cycle[k] + (cycle[k + 1] - cycle[k]) * (x - k)) * a * edge(t, seconds - t, fade);
      f += up;
      a += grow;
    }
  }
}

// One dying ring at `f` Hz added to `out` from sample `start`, falling to 1/e in `decay` seconds. Each sample
// follows from the two before it, so thousands of raindrops cost a few milliseconds. With `wrap` it runs on
// from the end of `out` into its start.
function ring(out, rate, start, f, level, decay, { attack, turn = 0, lives = 7, wrap = false }) {
  const n = Math.min(wrap ? out.length : out.length - start, Math.round(decay * lives * rate)),
    fall = Math.exp(-1 / (decay * rate)),
    w = (TAU * f) / rate,
    c = 2 * fall * Math.cos(w),
    d = fall * fall,
    rise = attack * rate;
  let y2 = Math.sin(turn - w) / fall,
    y1 = Math.sin(turn);
  for (let i = 0, at = start; i < n; i++, at++) {
    if (at === out.length) at = 0;
    out[at] += i < rise ? level * y1 * smooth(i / rise) : level * y1;
    const y = c * y1 - d * y2;
    y2 = y1;
    y1 = y;
  }
}

// A struck thing: partials [[Hz, level, seconds to fall to 1/e], ...] rung together at `at`.
function strike(out, rate, at, partials, gain = 1, attack = 0.0015) {
  const start = Math.round(at * rate);
  for (const [f, level, decay] of partials) ring(out, rate, start, f, gain * level, decay, { attack });
}

// Noise through a resonance that may move: `pitch(u)` and `width(u)` in Hz, looked at every STEP samples.
function hiss(out, rate, random, { at = 0, seconds, pitch, width, level = () => 1, gain = 1, fade = 0.004 }) {
  const start = Math.round(at * rate),
    n = Math.min(out.length - start, Math.round(seconds * rate));
  let y1 = 0,
    y2 = 0,
    a = level(0) * gain;
  for (let from = 0; from < n; from += STEP) {
    const u = from / n,
      r = Math.exp((-Math.PI * width(u)) / rate),
      c = 2 * r * Math.cos((TAU * pitch(u)) / rate),
      grow = (level(Math.min(1, (from + STEP) / n)) * gain - a) / STEP;
    for (let i = from; i < from + STEP && i < n; i++) {
      const t = i / rate,
        y = (1 - r) * (random() * 2 - 1) * 2 + c * y1 - r * r * y2;
      y2 = y1;
      y1 = y;
      out[start + i] += y * a * edge(t, seconds - t, fade);
      a += grow;
    }
  }
}

// One soft note of the interface's voice, a felt mallet on a wooden bar: a strong fundamental, a quiet
// octave and two higher partials that die at once.
function note(out, rate, at, f, gain = 1, decay = 0.2) {
  strike(
    out,
    rate,
    at,
    [
      [f, 1, decay],
      [f * 2, 0.2, decay * 0.5],
      [f * 3.01, 0.06, decay * 0.3],
      [f * 5.4, 0.035, 0.025],
    ],
    gain,
    0.005,
  );
}

// The signals to the player: one instrument and one scale (D major pentatonic), told apart by shape. Good
// news rises, trouble falls low, a new limit steps the way the limit went, and a turn is two level taps.
// [Hz, start in seconds, level, decay in seconds]
const D4 = 293.66,
  FS4 = 369.99,
  A4 = 440,
  B4 = 493.88,
  D5 = 587.33,
  E5 = 659.26,
  FS5 = 739.99,
  A5 = 880,
  D6 = 1174.66;
export const MOTIFS = Object.freeze({
  notice: [[A4, 0, 0.8, 0.22]],
  limitUp: [
    [D5, 0, 0.55, 0.1],
    [FS5, 0.1, 0.6, 0.18],
  ],
  limitDown: [
    [FS5, 0, 0.55, 0.1],
    [D5, 0.1, 0.6, 0.18],
  ],
  turn: [
    [A5, 0, 0.6, 0.09],
    [A5, 0.17, 0.75, 0.2],
  ],
  speeding: [
    [B4, 0, 0.8, 0.09],
    [B4, 0.13, 0.8, 0.09],
    [E5, 0.26, 0.85, 0.2],
  ],
  autopilotOn: [
    [D5, 0, 0.7, 0.14],
    [A5, 0.12, 0.7, 0.26],
  ],
  autopilotOff: [
    [A5, 0, 0.6, 0.14],
    [D5, 0.14, 0.8, 0.28],
  ],
  arrival: [
    [D5, 0, 0.7, 0.2],
    [FS5, 0.15, 0.7, 0.2],
    [A5, 0.3, 0.8, 0.42],
  ],
  finish: [
    [D5, 0, 0.62, 0.2],
    [FS5, 0.12, 0.62, 0.2],
    [A5, 0.24, 0.66, 0.24],
    [D6, 0.38, 0.75, 0.55],
    [A5, 0.38, 0.35, 0.5],
    [D5, 0.38, 0.35, 0.5],
  ],
  incident: [
    [FS4, 0, 0.8, 0.2],
    [D4, 0.17, 1, 0.38],
  ],
});
const motif = (name) => {
  const notes = MOTIFS[name];
  return {
    seconds: Math.max(...notes.map(([, at, , decay]) => at + decay * 6)),
    render: (out, rate) => {
      for (const [f, at, level, decay] of notes) note(out, rate, at, f, level, decay);
    },
  };
};

// A car's horn: two notes a third apart, each a buzzing diaphragm heard through a short trumpet, which is
// strongest around `bell` Hz.
const horn = (low, high, bell) => ({
  seconds: 0.42,
  render: (out, rate) => {
    for (const f of [low, high]) {
      const harmonics = Array.from({ length: 13 }, (_, i) => {
        const k = i + 1,
          x = Math.log2((f * k) / bell);
        return [k, (0.5 / k ** 0.7) * (0.35 + Math.exp(-x * x * 1.4))];
      });
      tone(out, rate, { seconds: 0.4, pitch: (u) => f * (1 - 0.015 * Math.exp(-u * 30)), harmonics, fade: 0.018 });
    }
  },
});

// A crow's caw: a rough buzz that opens and closes, twice or three times.
function caw(out, rate, random, at, seconds, f) {
  const harmonics = Array.from({ length: 18 }, (_, i) => {
    const k = i + 1,
      x = Math.log2((f * k) / 1500);
    return [k, Math.exp(-x * x * 1.1) + 0.05 / k];
  });
  tone(out, rate, {
    at,
    seconds,
    pitch: (u) => f * (1 + 0.1 * Math.sin(Math.PI * u) - 0.12 * u + 0.03 * (random() - 0.5)),
    level: (u) => Math.sin(Math.PI * Math.min(1, u * 1.15) ** 0.7) * (0.75 + 0.25 * Math.sin(u * seconds * TAU * 62)),
    harmonics,
    gain: 0.3,
    fade: 0.02,
  });
}

// Drops falling at random over a loop of `out`, each a tiny damped ring; those near the end run on into the
// start, so the loop has no seam.
function drops(out, rate, random, { perSecond, low, high, short, long, gain }) {
  const n = Math.round((perSecond * out.length) / rate);
  for (let d = 0; d < n; d++) {
    const start = Math.floor(random() * out.length),
      f = low * (high / low) ** random(),
      decay = short + (long - short) * random() ** 2,
      level = gain * random() ** 3;
    ring(out, rate, start, f, level, decay, { attack: 0.0004, turn: random() * TAU, lives: 6, wrap: true });
  }
}

const BELL = [
  [1, 1, 1],
  [1.52, 0.55, 0.7],
  [2.27, 0.42, 0.5],
  [2.98, 0.24, 0.36],
  [4.1, 0.14, 0.2],
];
const bell = (f, ring) => BELL.map(([ratio, level, decay]) => [f * ratio, level, ring * decay]);

// name -> { seconds, channels (1 when left out), loop, render(out, rate, random, channel) }, `peak` the
// level its loudest sample is brought to.
export const SOUNDS = Object.freeze({
  ...Object.fromEntries(Object.keys(MOTIFS).map((name) => [name, motif(name)])),
  // the parking sensor and the reversing beeper: short, round-edged tones
  sensor: {
    seconds: 0.09,
    render: (out, rate) =>
      tone(out, rate, {
        seconds: 0.085,
        pitch: () => 988,
        harmonics: [
          [1, 1],
          [2, 0.12],
        ],
        fade: 0.012,
      }),
  },
  reverse: {
    seconds: 0.3,
    render: (out, rate) =>
      tone(out, rate, {
        seconds: 0.28,
        pitch: () => 988,
        harmonics: [
          [1, 1],
          [2, 0.12],
          [3, 0.05],
        ],
        fade: 0.03,
      }),
  },
  // the indicator relay: the armature landing, and letting go
  tick: {
    seconds: 0.05,
    render: (out, rate) =>
      strike(
        out,
        rate,
        0,
        [
          [2650, 1, 0.0035],
          [1480, 0.7, 0.006],
          [310, 0.5, 0.007],
        ],
        1,
        0.0004,
      ),
  },
  tock: {
    seconds: 0.05,
    render: (out, rate) =>
      strike(
        out,
        rate,
        0,
        [
          [1950, 0.8, 0.0035],
          [1080, 0.8, 0.007],
          [240, 0.6, 0.008],
        ],
        1,
        0.0005,
      ),
  },
  // one wiper stroke: rubber dragged over wet glass, then the blade turning
  wiper: {
    seconds: 0.62,
    render: (out, rate, random) => {
      hiss(out, rate, random, {
        seconds: 0.5,
        pitch: (u) => 480 + 420 * Math.sin(Math.PI * u),
        width: () => 420,
        level: (u) => Math.sin(Math.PI * u) ** 1.3 * (0.85 + 0.15 * Math.sin(u * 70)),
        gain: 1,
        fade: 0.06,
      });
      strike(
        out,
        rate,
        0.5,
        [
          [105, 0.5, 0.02],
          [430, 0.12, 0.008],
        ],
        0.4,
        0.003,
      );
    },
  },
  // an axle going over something: the tyre's slap, the body's low thud and the trim's rattle
  thump: {
    seconds: 0.4,
    render: (out, rate, random) => {
      tone(out, rate, {
        seconds: 0.36,
        pitch: (u) => 48 + 52 * Math.exp(-u * 9),
        level: (u) => Math.exp(-u * 6),
        harmonics: [
          [1, 1],
          [2, 0.35],
          [3, 0.12],
        ],
        fade: 0.004,
      });
      hiss(out, rate, random, {
        seconds: 0.09,
        pitch: () => 210,
        width: () => 300,
        level: (u) => Math.exp(-u * 5),
        gain: 1.5,
        fade: 0.002,
      });
      for (let k = 0; k < 5; k++)
        strike(out, rate, 0.03 + 0.05 * k * (0.7 + 0.6 * random()), [[700 + 900 * random(), 0.07, 0.006]], 0.5 ** k);
    },
  },
  // a wheel against a kerb: harder and higher
  knock: {
    seconds: 0.3,
    render: (out, rate, random) => {
      tone(out, rate, {
        seconds: 0.24,
        pitch: (u) => 88 + 90 * Math.exp(-u * 12),
        level: (u) => Math.exp(-u * 7),
        fade: 0.003,
      });
      hiss(out, rate, random, {
        seconds: 0.07,
        pitch: () => 620,
        width: () => 700,
        level: (u) => Math.exp(-u * 6),
        gain: 1.1,
        fade: 0.001,
      });
    },
  },
  // a collision: a low boom, metal folding in uneven bursts, and bits settling
  crash: {
    seconds: 1.2,
    render: (out, rate, random) => {
      tone(out, rate, {
        seconds: 0.5,
        pitch: (u) => 38 + 66 * Math.exp(-u * 8),
        level: (u) => Math.exp(-u * 5),
        harmonics: [
          [1, 1],
          [2, 0.4],
        ],
        gain: 1.1,
        fade: 0.003,
      });
      for (let k = 0; k < 9; k++) {
        const at = 0.004 + 0.3 * random() ** 1.6 * (k ? 1 : 0);
        const f = 260 + 1500 * random() ** 1.5;
        hiss(out, rate, random, {
          at,
          seconds: 0.06 + 0.13 * random(),
          pitch: (u) => f * (1 - 0.25 * u),
          width: () => f * 0.55,
          level: (u) => Math.exp(-u * 4),
          gain: 1.1 * (1 - at * 1.9),
          fade: 0.0015,
        });
      }
      for (let k = 0; k < 14; k++) {
        const at = 0.12 + 0.75 * random();
        strike(out, rate, at, [[1500 + 2600 * random(), 0.09 * (1.1 - at), 0.012 + 0.02 * random()]]);
      }
    },
  },
  // a parked car's door: the latch letting go, then shutting
  doorOpen: {
    seconds: 0.2,
    render: (out, rate) => {
      strike(
        out,
        rate,
        0,
        [
          [340, 0.7, 0.012],
          [1250, 0.4, 0.005],
        ],
        1,
        0.001,
      );
      strike(
        out,
        rate,
        0.07,
        [
          [230, 0.8, 0.018],
          [900, 0.3, 0.006],
        ],
        1,
        0.001,
      );
    },
  },
  doorShut: {
    seconds: 0.35,
    render: (out, rate, random) => {
      tone(out, rate, {
        seconds: 0.26,
        pitch: (u) => 72 + 58 * Math.exp(-u * 10),
        level: (u) => Math.exp(-u * 6),
        harmonics: [
          [1, 1],
          [2, 0.35],
        ],
        fade: 0.003,
      });
      hiss(out, rate, random, {
        seconds: 0.05,
        pitch: () => 480,
        width: () => 600,
        level: (u) => Math.exp(-u * 5),
        gain: 0.9,
        fade: 0.001,
      });
      strike(out, rate, 0.012, [[1700, 0.18, 0.004]], 1, 0.0008);
    },
  },
  // a bus letting its air brakes go
  air: {
    seconds: 0.95,
    render: (out, rate, random) => {
      hiss(out, rate, random, {
        seconds: 0.9,
        pitch: (u) => 3300 - 1500 * u,
        width: () => 2600,
        level: (u) => Math.exp(-u * 4.2) * (0.9 + 0.1 * Math.sin(u * 180)),
        fade: 0.012,
      });
      strike(out, rate, 0, [[190, 0.25, 0.02]], 1, 0.004);
    },
  },
  shutter: {
    seconds: 0.2,
    render: (out, rate, random) => {
      for (const [at, f, gain] of [
        [0, 2600, 1],
        [0.075, 1800, 0.8],
      ])
        hiss(out, rate, random, {
          at,
          seconds: 0.045,
          pitch: () => f,
          width: () => f * 0.7,
          level: (u) => Math.exp(-u * 5),
          gain,
          fade: 0.001,
        });
      strike(out, rate, 0.075, [[420, 0.3, 0.01]], 1, 0.001);
    },
  },
  // bells: a bicycle's, a streetcar's gong (struck twice) and a level crossing's
  bike: {
    seconds: 1.5,
    render: (out, rate) => {
      for (const [at, gain] of [
        [0, 1],
        [0.16, 0.8],
      ])
        strike(
          out,
          rate,
          at,
          [
            [2090, 1, 0.24],
            [2104, 0.5, 0.2],
            [5330, 0.22, 0.09],
            [7900, 0.06, 0.03],
          ],
          gain,
          0.001,
        );
    },
  },
  gong: {
    seconds: 2.2,
    render: (out, rate) => {
      strike(out, rate, 0, bell(742, 0.42), 1, 0.002);
      strike(out, rate, 0.3, bell(742, 0.42), 0.85, 0.002);
    },
  },
  crossing: { seconds: 0.9, render: (out, rate) => strike(out, rate, 0, bell(905, 0.17), 1, 0.002) },
  // horns, one for each garage car (audio-engine.js names them)
  hornSmall: horn(466, 587, 2400),
  hornMid: horn(415, 523, 2100),
  hornBright: horn(440, 554, 2700),
  hornWide: horn(370, 466, 1900),
  hornDeep: horn(311, 392, 1600),
  // birds
  chickadee: {
    seconds: 1.1,
    render: (out, rate) => {
      tone(out, rate, {
        seconds: 0.4,
        pitch: (u) => 3950 - 60 * u,
        level: (u) => Math.sin(Math.PI * u) ** 0.6,
        fade: 0.05,
      });
      tone(out, rate, {
        at: 0.5,
        seconds: 0.45,
        pitch: () => 3380,
        level: (u) => Math.sin(Math.PI * u) ** 0.6 * (1 - 0.7 * Math.exp(-(((u - 0.45) / 0.07) ** 2))),
        fade: 0.05,
      });
    },
  },
  robin: {
    seconds: 2.6,
    render: (out, rate, random) => {
      let at = 0;
      while (at < 2.2) {
        const seconds = 0.13 + 0.1 * random(),
          f = 2150 + 900 * random(),
          swing = (random() < 0.5 ? -1 : 1) * (180 + 380 * random()),
          turn = random() * 3;
        tone(out, rate, {
          at,
          seconds,
          pitch: (u) => f + swing * Math.sin(Math.PI * (u * 1.6) + turn),
          level: (u) => Math.sin(Math.PI * u),
          harmonics: [
            [1, 1],
            [2, 0.06],
          ],
          fade: 0.02,
        });
        at += seconds + (random() < 0.25 ? 0.3 : 0.06);
      }
    },
  },
  sparrow: {
    seconds: 0.8,
    render: (out, rate, random) => {
      for (let k = 0; k < 3; k++) {
        const top = 4500 + 500 * random();
        tone(out, rate, {
          at: 0.24 * k + 0.05 * random(),
          seconds: 0.075,
          pitch: (u) => top - 1500 * Math.sin(Math.PI * u),
          level: (u) => Math.sin(Math.PI * u),
          harmonics: [
            [1, 1],
            [2, 0.12],
          ],
          fade: 0.01,
        });
      }
    },
  },
  crow: {
    seconds: 1.35,
    render: (out, rate, random) => {
      for (let k = 0; k < 3; k++) caw(out, rate, random, 0.44 * k, 0.27 + 0.05 * random(), 520 - 12 * k);
    },
  },
  gull: {
    seconds: 1.8,
    render: (out, rate) => {
      for (let k = 0; k < 3; k++)
        tone(out, rate, {
          at: 0.56 * k,
          seconds: 0.44,
          pitch: (u) =>
            (1 - 0.05 * k) * (880 + 420 * Math.sin(Math.PI * Math.min(1, u * 1.8)) * (1 - u) + 60 * (1 - u)),
          level: (u) => Math.sin(Math.PI * u ** 0.6) * (1 - 0.18 * k),
          harmonics: [
            [1, 0.7],
            [2, 1],
            [3, 0.45],
            [4, 0.18],
          ],
          gain: 0.5,
          fade: 0.03,
        });
    },
  },
  goose: {
    seconds: 0.75,
    render: (out, rate) => {
      const harmonics = Array.from({ length: 10 }, (_, i) => {
        const x = Math.log2((430 * (i + 1)) / 1150);
        return [i + 1, Math.exp(-x * x * 1.2) + 0.08];
      });
      for (const [at, f] of [
        [0, 400],
        [0.34, 425],
      ])
        tone(out, rate, {
          at,
          seconds: 0.27,
          pitch: (u) => f * (u < 0.35 ? 1 : 1.34 - 0.12 * u),
          level: (u) => Math.sin(Math.PI * Math.min(1, u * 1.05) ** 0.6),
          harmonics,
          gain: 0.35,
          fade: 0.015,
        });
    },
  },
  // loops
  crickets: {
    seconds: 6,
    channels: 2,
    loop: true,
    render: (out, rate, _random, channel) => {
      // (three insects: each has its place, its note and its own pace, a whole number of chirps a loop)
      for (const [f, chirps, level, side] of [
        [4350, 14, 0.7, 0.25],
        [4620, 11, 0.5, 0.75],
        [4110, 17, 0.35, 0.55],
      ]) {
        const gain = level * (channel ? side : 1 - side),
          every = 6 / chirps;
        for (let c = 0; c < chirps; c++)
          for (let p = 0; p < 4; p++)
            tone(out, rate, {
              at: 0.05 + c * every + p * 0.027,
              seconds: 0.019,
              pitch: () => f,
              level: (u) => Math.sin(Math.PI * u) * (0.6 + 0.1 * p),
              gain,
              fade: 0.006,
            });
      }
    },
  },
  rainRoof: {
    seconds: 4,
    channels: 2,
    loop: true,
    render: (out, rate, random) => {
      drops(out, rate, random, { perSecond: 110, low: 260, high: 1100, short: 0.004, long: 0.02, gain: 1 });
      drops(out, rate, random, { perSecond: 420, low: 900, high: 2600, short: 0.0015, long: 0.005, gain: 0.35 });
    },
  },
  rainRoad: {
    seconds: 4,
    channels: 2,
    loop: true,
    render: (out, rate, random) => {
      drops(out, rate, random, { perSecond: 900, low: 1700, high: 6200, short: 0.0007, long: 0.004, gain: 0.8 });
      drops(out, rate, random, { perSecond: 24, low: 900, high: 2200, short: 0.004, long: 0.012, gain: 0.8 });
    },
  },
  // packed snow giving way under a tyre: grains, many small and a few large
  crunch: {
    seconds: 3,
    channels: 1,
    loop: true,
    render: (out, rate, random) => {
      drops(out, rate, random, { perSecond: 1300, low: 380, high: 1900, short: 0.0008, long: 0.005, gain: 0.8 });
      drops(out, rate, random, { perSecond: 90, low: 180, high: 700, short: 0.004, long: 0.012, gain: 1 });
    },
  },
});

// A sound's samples, one array a channel, its loudest sample at `peak`. It stops for breath after each
// channel, so that a page can go on drawing between them.
function* renderSteps(name, rate, peak) {
  const sound = Object.hasOwn(SOUNDS, name) ? SOUNDS[name] : null;
  if (!sound) throw new RangeError(`No sound called "${String(name)}"`);
  const length = Math.max(1, Math.round(sound.seconds * rate));
  const random = rng(seedOf(name));
  const channels = [];
  for (let channel = 0; channel < (sound.channels ?? 1); channel++) {
    if (channel) yield;
    const out = new Float32Array(length);
    sound.render(out, rate, random, channel);
    channels.push(out);
  }
  let top = 0;
  for (const out of channels) for (const v of out) top = Math.max(top, Math.abs(v));
  const scale = top > 0 ? peak / top : 0;
  // (a one-shot also ends on silence, however long its last partial rings)
  const tail = sound.loop ? 0 : Math.min(length, Math.round(0.03 * rate));
  for (const out of channels)
    for (let i = 0; i < length; i++) out[i] *= scale * (length - i <= tail ? (length - i - 1) / tail : 1);
  return channels;
}
const finish = (steps) => {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
};
export const renderSound = (name, rate = BANK_RATE, peak = 0.9) => finish(renderSteps(name, rate, peak));

// White noise for the tyres, the wind and passing cars, two channels that share nothing.
export function noiseSamples(rate, seconds = 4, seed = 1) {
  const random = rng(seed);
  return [0, 1].map(() => {
    const out = new Float32Array(Math.round(rate * seconds));
    for (let i = 0; i < out.length; i++) out[i] = random() * 2 - 1;
    return out;
  });
}

// A slow random wander between -1 and 1 that loops, for gusts of wind and an engine that never holds quite
// still: smooth curves between random points `perSecond` apart.
export function wanderSamples(rate, seconds = 8, perSecond = 3, seed = 2) {
  const random = rng(seed),
    n = Math.round(seconds * perSecond),
    points = Array.from({ length: n }, () => random() * 2 - 1),
    out = new Float32Array(Math.round(rate * seconds));
  for (let i = 0; i < out.length; i++) {
    const at = (i / out.length) * n,
      k = Math.floor(at);
    out[i] = points[k] + (points[(k + 1) % n] - points[k]) * smooth(at - k);
  }
  return out;
}

export function bufferOf(context, channels, rate) {
  const buffer = context.createBuffer(channels.length, channels[0].length, rate);
  channels.forEach((samples, i) => buffer.getChannelData(i).set(samples));
  return buffer;
}

// The buffers of one audio context, each made once: while the page has nothing else to do if it is asked for
// ahead of time (`warm`, `ready`), or there and then (`get`).
export class SoundBank {
  constructor(context) {
    this.context = context;
    this.buffers = new Map();
    this.wanted = new Map(); // name -> its rendering, begun or not
    this.urgent = null; // (the one something is waiting for, made before the rest)
    this.busy = false;
  }
  get(name) {
    return (
      this.buffers.get(name) ?? this.keep(name, finish(this.wanted.get(name) ?? renderSteps(name, BANK_RATE, 0.9)))
    );
  }
  // The buffer if it is made, or null while it is being made, next of all: for what can wait a moment (rain, a
  // bird).
  ready(name) {
    const buffer = this.buffers.get(name);
    if (buffer) return buffer;
    this.urgent = name;
    this.warm([name]);
    return null;
  }
  // Make these a slice at a time in the page's idle moments, so that the first bump or shower does not hold
  // up a frame.
  warm(names) {
    for (const name of names)
      if (!this.buffers.has(name) && !this.wanted.has(name)) this.wanted.set(name, renderSteps(name, BANK_RATE, 0.9));
    if (this.busy || !this.wanted.size) return;
    this.busy = true;
    whenIdle(() => {
      this.busy = false;
      const name = this.wanted.has(this.urgent) ? this.urgent : this.wanted.keys().next().value;
      if (name === undefined) return;
      const step = this.wanted.get(name).next();
      if (step.done) this.keep(name, step.value);
      this.warm([]);
    });
  }
  keep(name, channels) {
    const buffer = bufferOf(this.context, channels, BANK_RATE);
    this.wanted.delete(name);
    this.buffers.set(name, buffer);
    return buffer;
  }
}
const whenIdle = (then) =>
  globalThis.requestIdleCallback ? requestIdleCallback(then, { timeout: 400 }) : setTimeout(then, 40);
