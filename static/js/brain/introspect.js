// Read-only views of one decision cycle's inputs: the sensing snapshot, the sampled and simulated
// manoeuvres and the questions a model is asked. Each function returns plain data (or words) and changes
// nothing it is handed, so it can run on a paused drive's `window.__jev.autopilot.snap` or on the
// candidates of `autopilot.lastDecision`:
//
//   const url = new URL("js/brain/introspect.js", document.baseURI);
//   const i = await import(url);
//   console.table(i.candidateTable(window.__jev.autopilot.lastDecision.candidates))

import { MAX_QUESTION_CHARS, QUESTION_CHAR_TARGET, characterCount } from "./model-contract.js";
import { hazardFlags } from "./sensors.js";
import { flagText } from "./tracks.js";

const measured = (x) => (Number.isFinite(x) ? x : null);
const round = (x, places = 2) => (Number.isFinite(x) ? Math.round(x * 10 ** places) / 10 ** places : null);

function requireCandidates(candidates) {
  if (!Array.isArray(candidates)) throw new TypeError("Pass the list of sampled manoeuvres (candidates)");
  candidates.forEach((c, i) => {
    if (!c || typeof c.id !== "string" || !c.law || typeof c.law !== "object")
      throw new TypeError(`Manoeuvre ${i} has no id or law; pass sampled candidates`);
  });
  return candidates;
}

// Execution takes priority. Among simulated offers, a flag takes priority over eligibility.
export function candidateStatus(c, executedId = null) {
  if (c.id === executedId) return "executed";
  if (!c.sim) return "unsimulated";
  if (c.flagged) return "flagged";
  if (c.eligible) return "eligible";
  return c.reject ? "rejected" : "unsimulated";
}

function stopInM({ law, sim }) {
  const start = sim?.start_s ?? law.s0;
  return Number.isFinite(law.stopAtRoute) && Number.isFinite(start) ? law.stopAtRoute - start : null;
}

// One row per manoeuvre, for console.table: its law and what its prediction found.
export function candidateTable(candidates, executedId = null) {
  return requireCandidates(candidates).map((c) => ({
    id: c.id,
    kind: c.law.kind,
    status: candidateStatus(c, executedId),
    rejectedBy: c.reject ?? null,
    ceilingMps: round(c.law.vTarget),
    stopInM: round(stopInM(c)),
    lateralM: round(c.law.offset),
    laneChange: c.change ? `${c.change.offer ?? "change"}${c.change.dir ? ` ${c.change.dir}` : ""}` : null,
    progressM: round(c.sim?.progress_m),
    endMps: round(c.sim?.end_speed),
    minGapM: round(c.sim?.min_gap_m),
    clearanceM: round(c.sim?.min_clearance_m),
    brakeMps2: round(c.sim?.max_decel),
    collision: c.sim?.collision
      ? `${c.sim.collision.kind ?? "hit"} ${c.sim.collision.id} @${c.sim.collision.t}s`
      : null,
  }));
}

// One manoeuvre in words: what it does, how its prediction went and, if it was ruled out, why.
export function explainCandidate(c) {
  if (!c || typeof c.id !== "string" || !c.law) throw new TypeError("Pass one sampled manoeuvre (candidate)");
  const law = c.law;
  const does = [`${c.id} is a ${law.kind} manoeuvre`];
  if (Number.isFinite(law.vTarget)) does.push(`at up to ${law.vTarget.toFixed(1)} m/s`);
  const stop = stopInM(c);
  if (stop !== null) does.push(`stopping ${stop.toFixed(1)} m on`);
  if (c.change) does.push(`changing lanes (${c.change.offer ?? "change"}${c.change.dir ? `, ${c.change.dir}` : ""})`);
  if (law.detour) does.push("moving round an obstruction");
  const lines = [`${does.join(" ")}.`];
  const sim = c.sim;
  if (!sim) lines.push("It has not been simulated yet.");
  else {
    const went = [`${sim.progress_m.toFixed(1)} m on in 3 s`, `ending at ${sim.end_speed.toFixed(1)} m/s`];
    if (Number.isFinite(sim.min_gap_m)) went.push(`closest gap ahead ${sim.min_gap_m.toFixed(1)} m`);
    if (Number.isFinite(sim.min_clearance_m)) went.push(`side clearance ${sim.min_clearance_m.toFixed(1)} m`);
    if (sim.max_decel > 0.05) went.push(`braking up to ${sim.max_decel.toFixed(1)} m/s²`);
    if (!sim.stays_on_road) went.push("leaving the road surface");
    lines.push(`Predicted: ${went.join(", ")}.`);
    if (sim.collision)
      lines.push(
        `It would meet ${sim.collision.id} (${sim.collision.kind ?? "collision"}) after ${sim.collision.t} s${sim.collision.static ? ", scenery" : ""}.`,
      );
  }
  if (c.eligible && c.flagged)
    lines.push(`Eligible on the open track. Flagged by ${c.reject} because ${flagText(c.reject)}.`);
  else if (c.reject) lines.push(`Ruled out: ${c.reject}: ${flagText(c.reject)}.`);
  else if (c.eligible) lines.push("Eligible.");
  return lines.join("\n");
}

// The manoeuvres by what ruled them out, each reason in the order it first appears, and those left eligible.
export function rejectionGroups(candidates) {
  const reasons = new Map();
  const eligible = [];
  for (const c of requireCandidates(candidates)) {
    if (c.eligible) eligible.push(c.id);
    else if (c.reject) {
      if (!reasons.has(c.reject)) reasons.set(c.reject, []);
      reasons.get(c.reject).push(c.id);
    }
  }
  return { eligible, reasons: Object.fromEntries(reasons) };
}

// How many manoeuvres were on offer, how many of each kind, and how they fared.
export function offerSummary(candidates) {
  const out = { total: 0, eligible: 0, flagged: 0, rejected: 0, unsimulated: 0, kinds: {} };
  for (const c of requireCandidates(candidates)) {
    out.total++;
    out.kinds[c.law.kind] = (out.kinds[c.law.kind] ?? 0) + 1;
    out[candidateStatus(c)]++;
  }
  return out;
}

// The other eligible manoeuvres beside `chosenId`, the furthest-going first: what each would have given
// against the chosen one in progress, end speed and closest gap.
export function alternatives(candidates, chosenId) {
  const all = requireCandidates(candidates);
  const chosen = all.find((c) => c.id === chosenId);
  if (!chosen) throw new RangeError(`No manoeuvre "${String(chosenId)}" among the candidates`);
  const base = chosen.sim;
  return all
    .filter((c) => c !== chosen && c.eligible && c.sim)
    .map((c) => ({
      id: c.id,
      kind: c.law.kind,
      flagged: !!c.flagged,
      progressM: round(c.sim.progress_m),
      progressGainM: base ? round(c.sim.progress_m - base.progress_m) : null,
      endSpeedGainMps: base ? round(c.sim.end_speed - base.end_speed) : null,
      minGapM: round(c.sim.min_gap_m),
    }))
    .sort((a, b) => b.progressM - a.progressM || (a.id < b.id ? -1 : 1));
}

// Keep every label in sensing order, and identify the cap that lowered the target below the limit.
export function speedTargetBreakdown(snap) {
  if (!snap?.target || !Number.isFinite(snap.target.v)) throw new TypeError("Pass a sensing snapshot with a target");
  const reasons = [...(snap.target.reasons ?? [])];
  const below = snap.limit - snap.target.v;
  const { binding = reasons.at(-1) ?? null } = snap.target;
  return {
    targetMps: round(snap.target.v),
    limitMps: round(snap.limit),
    belowLimitMps: round(below),
    reasons,
    binding: below > 1e-9 ? binding : null,
  };
}

// The few facts a person checks first in a snapshot, as plain data.
export function snapshotBrief(snap) {
  if (!snap?.ego || !snap.road) throw new TypeError("Pass a sensing snapshot");
  const i = snap.intersection;
  const f = snap.following;
  return {
    t: measured(snap.t),
    tick: snap.tick ?? null,
    speedMps: round(snap.ego.v),
    ...speedTargetBreakdown(snap),
    onRoute: !!snap.onRoute,
    onRoad: !!snap.road.on_road,
    routeS: round(snap.routeProj?.s),
    lateralM: round(snap.lane ? snap.lane.lateral : snap.routeProj?.lateral),
    lane: snap.lane ? { index: snap.lane.route_index ?? null, delta: snap.lane.delta ?? 0 } : null,
    leader: f ? { id: f.id ?? null, kind: f.kind ?? null, gapM: round(f.gap_m), speedMps: round(f.speed) } : null,
    control: i
      ? {
          kind: i.control,
          signal: i.signal ?? null,
          lineInM: round(i.bumper_to_line_m),
          stopCompleted: i.stop_completed ?? null,
        }
      : null,
    nav: snap.nav
      ? { nextTurn: snap.nav.next_turn, turnInM: round(snap.nav.turn_in_m), remainingM: round(snap.nav.remaining_m) }
      : null,
    pedestrian: snap.pedestrian ? { inM: round(snap.pedestrian.bumper_to_crosswalk_m) } : null,
    visibleRoadUsers: snap.traffic?.length ?? 0,
    visibilityM: round(snap.visibility?.range_m),
    hazards: hazardFlags(snap),
  };
}

// Scalar differences between two snapshots, by dotted path, top level and one level down. Lists are
// compared by length; the route and the observed road users are skipped as references.
const SKIPPED = new Set(["route", "observed"]);
export function snapshotDiff(a, b) {
  if (!a || !b || typeof a !== "object" || typeof b !== "object")
    throw new TypeError("snapshotDiff compares two snapshots");
  const out = {};
  const scalar = (x) => x === null || typeof x !== "object";
  const compare = (x, y, path) => {
    if (Array.isArray(x) || Array.isArray(y)) {
      const n = Array.isArray(x) ? x.length : null,
        m = Array.isArray(y) ? y.length : null;
      if (n !== m) out[`${path}.length`] = { from: n, to: m };
    } else if (scalar(x) || scalar(y)) {
      if (!Object.is(x, y))
        out[path] = { from: scalar(x) ? (x ?? null) : "object", to: scalar(y) ? (y ?? null) : "object" };
    } else return true;
    return false;
  };
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (SKIPPED.has(key)) continue;
    if (!compare(a[key], b[key], key)) continue;
    for (const sub of new Set([...Object.keys(a[key]), ...Object.keys(b[key])])) {
      const x = a[key][sub],
        y = b[key][sub];
      if ((x && typeof x === "object" && !Array.isArray(x)) || (y && typeof y === "object" && !Array.isArray(y))) {
        if ((x === undefined) !== (y === undefined))
          out[`${key}.${sub}`] = { from: x === undefined ? null : "object", to: y === undefined ? null : "object" };
        continue;
      }
      compare(x, y, `${key}.${sub}`);
    }
  }
  return out;
}

// From route distance `s`, list the controls, turns and speed-limit changes within `horizon` metres.
// The starting distance, distances ahead and distance left are all in metres along the route.
export function routeAhead(route, s, { horizon = 250, count = 5 } = {}) {
  if (!route || !Array.isArray(route.controls) || !Number.isFinite(route.length))
    throw new TypeError("routeAhead needs a built route");
  if (!Number.isFinite(s)) throw new RangeError("routeAhead needs a finite distance along the route");
  if (!Number.isFinite(horizon) || horizon <= 0) throw new RangeError("routeAhead horizon must be a positive distance");
  const within = (at) => at >= s - 1 && at <= s + horizon;
  return {
    s: round(s),
    remainingM: round(Math.max(0, route.length - s)),
    controls: route.controls
      .filter((c) => within(c.sRoute))
      .slice(0, count)
      .map((c) => ({
        kind: c.control?.type ?? null,
        rule: c.control?.rule ?? null,
        edge: c.edge,
        turn: c.turn ?? null,
        inM: round(c.sRoute - s),
      })),
    turns: (route.turns ?? [])
      .filter((t) => within(t.at_m))
      .slice(0, count)
      .map((t) => ({ dir: t.dir, inM: round(t.at_m - s) })),
    limits: (route.limitsAhead ? route.limitsAhead(s, horizon) : [])
      .slice(0, count)
      .map((l) => ({ limitMps: round(l.limit), inM: round(l.at - s) })),
  };
}

// City questions must stay under 4,000 characters. The server accepts up to 6,000.
export function questionBudget(questions) {
  if (!questions || typeof questions !== "object" || Array.isArray(questions))
    throw new TypeError("Pass the questions a decision asked (request.questions)");
  const rows = Object.entries(questions).map(([id, q]) => {
    const chars = typeof q?.instructions === "string" ? characterCount(q.instructions) : 0;
    const criteria = q?.criteria && typeof q.criteria === "object" ? q.criteria : {};
    const criteriaChars = Object.values(criteria).reduce(
      (n, text) => n + (typeof text === "string" ? characterCount(text) : 0),
      0,
    );
    return {
      id,
      chars,
      choices: Object.keys(criteria).length,
      criteriaChars,
      overTarget: chars >= QUESTION_CHAR_TARGET,
      overLimit: chars > MAX_QUESTION_CHARS,
    };
  });
  const longest = rows.reduce((best, row) => (!best || row.chars > best.chars ? row : best), null);
  return {
    target: QUESTION_CHAR_TARGET,
    limit: MAX_QUESTION_CHARS,
    questions: rows,
    longest: longest?.id ?? null,
    headroom: longest ? QUESTION_CHAR_TARGET - longest.chars : QUESTION_CHAR_TARGET,
  };
}
