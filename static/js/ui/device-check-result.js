// What the device check (ui/device-check.js) measures on which device, what counts as meeting the goal, and
// how its result reads. Pure: no page, no clock, no drive (scripts/test_device_check.mjs).
import { describeCauses } from "./drive-timing.js";

// The goals of graphicsoverhaul.md step 7: each kind of device is judged on one graphics setting.
export const DEVICES = Object.freeze({
  mobile: Object.freeze({ name: "phone or tablet", quality: "low", fps: 30, p95_ms: 35 }),
  desktop: Object.freeze({ name: "computer", quality: "high", fps: 60, p95_ms: 20 }),
});

// Simulated seconds driven before each timed drive, so every one starts at the same place on the route.
export const WARM_UP_S = 10;
// A drive whose car covered less than this in a minute did not show the streets it was meant to.
const MIN_M_PER_MINUTE = 60;

// An iPad's browser calls itself a Mac; only its touch points tell.
export function deviceKind({ coarse = false, platform = "", touchPoints = 0 } = {}) {
  return coarse || (/^Mac/.test(platform) && touchPoints > 1) ? "mobile" : "desktop";
}

// Low and High see the same minute of the same drive; the ten minutes are on the setting the device is judged on.
export function checkLegs(kind, { warm = WARM_UP_S, short = 60, long = 600 } = {}) {
  return [
    { id: "low", quality: "low", seconds: short, warm },
    { id: "high", quality: "high", seconds: short, warm },
    { id: "long", quality: DEVICES[kind].quality, seconds: long, warm },
  ];
}

export const legSeconds = (leg) => leg.warm + leg.seconds;

const capital = (text) => text[0].toUpperCase() + text.slice(1);
function lengthText(seconds) {
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}
export const legName = (leg) => `${capital(leg.quality)} graphics, ${lengthText(leg.seconds)}`;

// "9 min" from a minute and a half up, then seconds: what changes rarely on screen costs the drive least.
export function timeLeft(seconds) {
  const left = Math.max(0, Math.ceil(seconds));
  return left >= 90 ? `${Math.round(left / 60)} min` : `${left} s`;
}

// WebGL drawn by the processor. The frame times then describe the processor, not the device's graphics.
export const softwareRenderer = (name) => /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name ?? "");

// A 60 Hz display delivers 59.9 frames a second, so the rate counts once it rounds to the goal.
export function judge(timing, goal) {
  const fps = Math.round(timing.fps) >= goal.fps;
  const p95 = timing.p95_ms <= goal.p95_ms;
  return { met: fps && p95, fps, p95 };
}

const ms = (value) => `${value.toFixed(1)} ms`;

export function legNumbers({ timing }) {
  const stalls = timing.stalls_over_50_ms;
  return [
    `${timing.fps.toFixed(1)} frames a second`,
    `Median ${ms(timing.median_ms)} · p95 ${ms(timing.p95_ms)} · p99 ${ms(timing.p99_ms)}`,
    stalls ? `${stalls} ${stalls === 1 ? "stall" : "stalls"} over 50 ms` : "No stalls over 50 ms",
    describeCauses(timing.spikes),
  ].filter(Boolean);
}

function missed(timing, goal, verdict) {
  const parts = [];
  if (!verdict.fps) parts.push(`${timing.fps.toFixed(1)} frames a second, below ${goal.fps}`);
  if (!verdict.p95) parts.push(`p95 ${ms(timing.p95_ms)}, above ${goal.p95_ms} ms`);
  return parts.join("; ");
}

// Why a finished drive cannot be used as evidence, in the reader's words.
function doubts(record, { software }) {
  const out = [];
  if (record.graphics ? softwareRenderer(record.graphics) : software)
    out.push("This browser draws with the processor instead of a graphics chip.");
  if (record.shortened) out.push("The drive was shortened for a test.");
  if (record.drive.distance_m < (MIN_M_PER_MINUTE * record.timing.elapsed_s) / 60) out.push("The car hardly moved.");
  return out;
}

// One leg as { leg, state, title, why }. `state`: met, missed, compared (its setting has no goal on this kind of
// device), invalid, or open (not finished).
function readLeg(leg, record, reason, kind, conditions) {
  const goal = DEVICES[kind];
  const name = legName(leg);
  if (!record) return { leg, state: "open", title: `${name}: not finished`, why: reason ? [reason] : [] };
  const why = doubts(record, conditions);
  if (why.length) return { leg, state: "invalid", title: `${name}: not valid evidence`, why };
  const verdict = judge(record.timing, goal);
  if (leg.quality !== goal.quality) {
    const would = verdict.met ? "It would have met" : "It would have missed";
    const text = `The goal for a ${goal.name} is on ${capital(goal.quality)}. ${would} that goal here.`;
    return { leg, state: "compared", title: `${name}: for comparison`, why: [text] };
  }
  return verdict.met
    ? { leg, state: "met", title: `${name}: met the goal`, why: [] }
    : { leg, state: "missed", title: `${name}: missed the goal`, why: [missed(record.timing, goal, verdict)] };
}

export const goalText = (kind) => {
  const { name, quality, fps, p95_ms } = DEVICES[kind];
  return `The goal for a ${name} is ${fps} frames a second on ${capital(quality)}, with 95 of every 100 frames within ${p95_ms} ms.`;
};

// These comparisons concern the drives themselves. The phone may have turned before Start.
export const slowerThanRealTime = (r) => r.timing.sim_per_wall < 0.95;
export function sameDriveSize(a, b) {
  return (
    a.timing.width === b.timing.width &&
    a.timing.height === b.timing.height &&
    a.timing.quality.pixel_ratio === b.timing.quality.pixel_ratio &&
    a.viewport?.width === b.viewport?.width &&
    a.viewport?.height === b.viewport?.height &&
    a.viewport?.pixel_ratio === b.viewport?.pixel_ratio
  );
}

// The whole result. `records`: leg id to its finished run; `reasons`: leg id to why it has none.
export function readResult({ kind, legs, records, reasons = {}, software = false }) {
  const goal = DEVICES[kind];
  const read = legs.map((leg) => readLeg(leg, records[leg.id], reasons[leg.id], kind, { software }));
  const judged = read.filter(({ leg }) => leg.quality === goal.quality);
  const on = `the goal on ${capital(goal.quality)}`;
  const is = (state) => judged.filter((r) => r.state === state).length;
  let verdict, headline;
  if (read.some((r) => r.state === "invalid")) [verdict, headline] = ["invalid", "Not valid evidence"];
  // (one missed drive settles it, whatever is unfinished)
  else if (is("missed") === judged.length) [verdict, headline] = ["missed", `Missed ${on}`];
  else if (is("missed")) {
    const long = judged.find((r) => r.state === "missed").leg.id === "long";
    const other = judged.find((r) => r.state !== "missed").state === "met";
    const text = long ? "Missed the goal over the long drive" : "Missed the goal in the short drive";
    [verdict, headline] = ["missed", other ? `${text}, met it in the ${long ? "short" : "long"} one` : text];
  } else if (is("open")) [verdict, headline] = ["open", "Not finished"];
  else [verdict, headline] = ["met", `Met ${on}`];
  const notes = [];
  const done = legs.map((leg) => records[leg.id]).filter(Boolean);
  if (done.some((r) => !sameDriveSize(r, done[0])))
    notes.push("The drives were drawn at different sizes, so compare them with care.");
  if (done.some(slowerThanRealTime))
    notes.push("The car drove slower than real time, because the device could not keep up.");
  return { verdict, headline, goal: goalText(kind), legs: read, notes };
}

// The result as lines of plain text, at the top of the exported file.
export function summaryLines(result, records) {
  return [
    result.headline,
    result.goal,
    ...result.legs.map(({ leg, title, why }) => {
      const record = records[leg.id];
      return [title, ...why, ...(record ? legNumbers(record) : [])].join(" · ");
    }),
    ...result.notes,
  ];
}

// The Drive timing export (openstreetdrive-timing/1, docs/render-performance.md) with the check's own record
// beside it. `runs` holds only finished drives, as scripts/frame_spikes.py expects.
export function checkExport({ kind, legs, records, reasons, software, startup, notes, about }) {
  const result = readResult({ kind, legs, records, reasons, software });
  return {
    format: "openstreetdrive-timing/1",
    summary: summaryLines(result, records),
    check: {
      version: 1,
      ...about,
      device: kind,
      goal: { ...DEVICES[kind] },
      verdict: result.verdict,
      legs: result.legs.map(({ leg, state, why }) => ({ ...leg, state, why })),
    },
    startup: startup ? { ...startup, notes } : null,
    runs: legs
      .map((leg) => records[leg.id])
      .filter(Boolean)
      .map((record) => ({ ...record, notes })),
  };
}
