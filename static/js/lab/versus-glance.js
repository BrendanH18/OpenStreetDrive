// Where you and the AI drivers differed on the same drive, for the drive report (ui/versus.js): the one sentence
// to read first, each driver's place on every measure, and the two speeds along the route. Pure functions of
// lab/versus.js `versusModel` and of two recordings; the verdicts and scores are only ever the ones already there.
import { cumulative, projectPoint } from "../map/mapdata.js";
import { deltaWords, driveArrived } from "./versus.js";

const finite = Number.isFinite;
// The driver the sentence compares you with: a model before Rules, whichever has a matching published drive.
const RIVALS = ["jev", "llm:claude-haiku-5-5", "rules"];
export const rivalOf = (model) =>
  RIVALS.map((id) => model.rows.find((row) => row.id === id && row.matched)).find(Boolean) ?? null;

// `span` is the least the scale covers, so that a small difference looks small. The time and the smoothness of a
// drive that never arrived say nothing beside those of one that did: `whole` leaves such a driver out.
const MEASURES = [
  {
    key: "time",
    name: "Time",
    span: 12,
    whole: true,
    lowerBetter: true,
    of: (row) => row.time_s,
    text: (v) => `${v.toFixed(1)} s`,
  },
  { key: "comfort", name: "Smoothness", span: 30, whole: true, of: (row) => row.parts?.comfort },
  { key: "margin", name: "Room to others", span: 30, of: (row) => row.parts?.margin },
  { key: "score", name: "Benchmark score", span: 30, of: (row) => row.score },
];
const rounded = (v) => String(Math.round(v));

// Each measure you have a value for and at least one published driver does: `at` runs from 0 to 1, further along
// being better, and `gap` is how much better you were than the rival, as a share of the scale (negative: worse).
export function versusMeasures(model) {
  const rival = rivalOf(model);
  return MEASURES.map(({ key, name, span, lowerBetter, of, text = rounded, whole }) => {
    const drivers = [...model.rows.filter((row) => row.matched), model.you]
      .filter((row) => !whole || driveArrived(row))
      .map((row) => ({ id: row.id, label: row.label, value: of(row) }))
      .filter((entry) => finite(entry.value));
    const you = drivers.find((entry) => entry.id === "you");
    if (!you || drivers.length < 2) return null;
    const values = drivers.map((entry) => entry.value);
    const low = Math.min(...values),
      high = Math.max(...values),
      pad = Math.max(0, span - (high - low)) / 2,
      width = high - low + 2 * pad;
    const at = (value) => {
      const share = (value - low + pad) / width;
      return lowerBetter ? 1 - share : share;
    };
    const theirs = drivers.find((entry) => entry.id === rival?.id);
    return {
      key,
      name,
      drivers: drivers.map((entry) => ({ ...entry, text: text(entry.value), at: at(entry.value) })),
      gap: theirs ? at(you.value) - at(theirs.value) : null,
      words: theirs ? deltaWords(you.value - theirs.value, key === "time" ? "time" : "score", rival.label) : null,
    };
  }).filter(Boolean);
}

const POINTS = {
  comfort: (n, label) => `Your ride was ${Math.abs(n)} points ${n > 0 ? "smoother" : "rougher"} than ${label}’s`,
  margin: (n, label) => `You left ${n > 0 ? "more" : "less"} room than ${label}, by ${Math.abs(n)} points`,
};
// The biggest difference in a sentence: the verdict when only one of you arrived cleanly, else the measure where
// you were furthest apart. Null without a matching published drive.
export function versusLine(model) {
  const rival = rivalOf(model);
  if (!rival) return null;
  if (model.you.pass !== null && rival.pass !== null && model.you.pass !== rival.pass)
    return model.you.pass ? `You passed where ${rival.label} failed.` : `${rival.label} passed where you did not.`;
  const widest = versusMeasures(model)
    .filter((m) => m.key !== "score" && m.gap !== null)
    .sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))[0];
  const both = model.you.pass ? `You and ${rival.label} both passed.` : `Neither you nor ${rival.label} passed.`;
  if (!widest || Math.abs(widest.gap) < 0.05) return model.you.pass === null ? null : both;
  if (widest.key === "time") return `You were ${widest.words}.`;
  const of = (row) => Math.round(row.parts[widest.key]);
  return `${POINTS[widest.key](of(model.you) - of(rival), rival.label)}.`;
}

// ---- Speed along the route

const STEP_M = 2,
  STRETCH_M = 16;

// Samples `{ x, y, kmh }` as the speed at every other metre of the route, null where the recording has none. A car
// standing still counts with the slowest speed it had there.
export function speedAlong(samples, route) {
  const cum = cumulative(route);
  const speeds = Array(Math.floor(cum.at(-1) / STEP_M) + 1).fill(null);
  let hint = null,
    before = null;
  for (const { x, y, kmh } of samples) {
    const p = projectPoint(route, cum, [x, y], hint);
    if (!p || p.distance > 12) {
      hint = before = null;
      continue;
    }
    hint = p.index;
    const i = Math.round(p.s / STEP_M);
    // (frames lie several metres apart at speed: what is between them is filled in evenly)
    if (before && i > before.i + 1 && i - before.i < 20)
      for (let j = before.i + 1; j < i; j++)
        speeds[j] ??= before.kmh + ((kmh - before.kmh) * (j - before.i)) / (i - before.i);
    if (i >= 0 && i < speeds.length) speeds[i] = speeds[i] === null ? kmh : Math.min(speeds[i], kmh);
    before = { i, kmh };
  }
  return speeds;
}

// Both drives' speeds and the stretch of road where they were furthest apart. Null when the recordings share too
// little of the route to compare.
export function speedDifference(mine, theirs, route) {
  const you = speedAlong(mine, route),
    rival = speedAlong(theirs, route);
  const gaps = you.map((v, i) => (v !== null && rival[i] !== null ? Math.abs(v - rival[i]) : null));
  const shared = gaps.filter(finite);
  if (shared.length * STEP_M < 40) return null;
  // Quote the largest measured gap and highlight the stretch around it with the most separation.
  const peak = Math.max(...shared);
  const n = STRETCH_M / STEP_M;
  let widest = null;
  for (let i = 0; i + n < gaps.length; i++) {
    const part = gaps.slice(i, i + n + 1);
    const at = part.indexOf(peak);
    if (at === -1) continue;
    const total = part.reduce((sum, d) => sum + (d ?? 0), 0);
    if (!widest || total > widest.total) widest = { from: i, to: i + n, at: i + at, total };
  }
  return {
    step_m: STEP_M,
    you,
    rival,
    top: Math.max(20, ...you.filter(finite), ...rival.filter(finite)),
    widest: {
      from_m: widest.from * STEP_M,
      to_m: widest.to * STEP_M,
      at_m: widest.at * STEP_M,
      gap: peak,
      you: Math.round(you[widest.at]),
      rival: Math.round(rival[widest.at]),
    },
  };
}
export const speedDifferenceText = ({ widest }, label) =>
  widest.gap < 5
    ? `You and ${label} kept much the same speed all the way.`
    : `Furthest apart ${widest.at_m} m in: you at ${widest.you} km/h, ${label} at ${widest.rival}.`;
