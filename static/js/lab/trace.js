import { FEATURE_METRICS, featureMetrics } from "../sim/features/index.js";

const round = (value) => Math.round(value * 1000) / 1000;
const auditPair = ({ name, label }) => [name, label];
const COUNTER_AUDITS = FEATURE_METRICS.filter(({ trace, traceType }) => trace !== false && !traceType);
const countersAt = (slot) => COUNTER_AUDITS.filter(({ at }) => at === slot).map(auditPair);
const THRESHOLD_AUDITS = FEATURE_METRICS.filter(({ traceType }) => traceType);
const CORE_AUDITS = {
  ...Object.fromEntries(countersAt("afterRedLights")),
  collisions: "Collision",
  red_lights_run: "Red light",
  stop_signs_run: "Missed stop",
  failed_to_yield: "Failed to yield",
  ...Object.fromEntries(countersAt("vehiclePassing")),
  ...Object.fromEntries(countersAt("afterRestrictions")),
  ...Object.fromEntries(countersAt("afterCalming")),
  ...Object.fromEntries(countersAt("guards")),
  ...Object.fromEntries(countersAt("pxo")),
  ...Object.fromEntries(countersAt("turns")),
};

const AUDITS = [
  ...Object.entries(CORE_AUDITS),
  ...countersAt("beforeRunner"),
  ...COUNTER_AUDITS.filter(
    ({ at }) =>
      ![
        "afterRedLights",
        "vehiclePassing",
        "beforeRunner",
        "afterCalming",
        "afterRestrictions",
        "guards",
        "pxo",
        "turns",
      ].includes(at),
  ).map(auditPair),
];
export const MAX_TRACE_DECISIONS = 600;
// A stop can execute hard_brake even when going ahead with that candidate would be flagged.
export function chosenCheck(d) {
  if (d.motion === "stop") return null;
  return d.candidates ? d.candidates.find((c) => c.id === d.chosen_id && c.eligible)?.reject : d.chosen_check;
}

// A decision no event links to is kept as a compact choice record: its id, time, choice, motion and
// source, and its failed check, fallback error and hazard flags when it has any. A run of such records
// with the same choice, check, motion, source, error and flags is kept as the first of them, with how
// many it stands for (`repeats`) and when the last was made (`until_s`). Most of a drive is the same
// choice made again every few hundred milliseconds, so this keeps a run of every challenge small enough
// for saved history (lab/history.js).
const same = (a, b) =>
  a.chosen_id === b.chosen_id &&
  a.chosen_check === b.chosen_check &&
  a.motion === b.motion &&
  a.headlights === b.headlights &&
  a.source === b.source &&
  (a.error || null) === (b.error || null) &&
  (a.flags || []).join("\n") === (b.flags || []).join("\n");
export function compactDecision(d, keepChecks = true) {
  const out = { id: d.id, at_s: d.at_s, chosen_id: d.chosen_id, motion: d.motion, source: d.source };
  const check = keepChecks && chosenCheck(d);
  if (check) out.chosen_check = check;
  if (d.headlights) out.headlights = d.headlights;
  if (d.error) out.error = d.error;
  if (d.flags?.length) out.flags = d.flags;
  if (d.repeats > 1) {
    out.repeats = d.repeats;
    out.until_s = d.until_s;
  }
  return out;
}
export class EvaluationTrace {
  constructor({ keepChecks = true, origin = 0 } = {}) {
    this.keepChecks = keepChecks;
    this.origin = origin;
    this.decisions = [];
    this.events = [];
    this.latest = null;
    this.truncated = false;
    this.nextId = 1;
    this.audit = {};
    this.thresholdAudits = new Set();
    this.hardBrakes = 0;
    this.offRoadRecorded = false;
  }
  // The latest decision, once a newer one replaces it: compact unless an event links to it, and folded
  // into the record before it when it repeats it.
  settle(decisions = this.decisions) {
    const d = this.latest;
    if (!d || d.context_recorded) return;
    decisions.pop();
    const before = decisions.at(-1),
      choice = compactDecision(d, this.keepChecks);
    if (before && !before.context_recorded && same(before, choice))
      decisions[decisions.length - 1] = { ...before, repeats: (before.repeats || 1) + 1, until_s: d.at_s };
    else decisions.push(choice);
  }
  decision(decision, at) {
    // Keep full snapshots for event-linked decisions; the remaining choices form a compact log.
    this.settle();
    const observation = { ...(decision.state || {}) };
    // Candidate predictions are already represented below; duplicating them makes a default suite exceed localStorage.
    delete observation.candidates;
    delete observation.rejected;
    const d = {
      id: this.nextId++,
      at_s: round(at - this.origin),
      chosen_id: decision.chosenId,
      motion: decision.motion,
      ...(decision.headlights ? { headlights: decision.headlights } : {}),
      source: decision.meta?.source || "unknown",
      error: decision.meta?.error || decision.meta?.fallback || null,
      context_recorded: false,
      flags: [...(decision.flags || [])],
      state: JSON.parse(JSON.stringify(observation)),
      candidates: (decision.candidates || []).map((c) => ({
        id: c.id,
        eligible: c.eligible,
        reject: c.reject || null,
        target_mps: Number.isFinite(c.law?.vTarget) ? c.law.vTarget : null,
      })),
    };
    if (this.decisions.length < MAX_TRACE_DECISIONS) {
      this.decisions.push(d);
      this.latest = d;
    } else {
      this.latest = null;
      this.truncated = true;
    }
  }
  event(type, message, at, extra = {}) {
    if (this.events.length >= 1000) {
      this.truncated = true;
      return;
    }
    if (this.latest) this.latest.context_recorded = true;
    const elapsed = at - this.origin;
    this.events.push({
      ...extra,
      type,
      message: String(message).slice(0, 240),
      at_s: round(elapsed),
      decision_id: this.latest?.id ?? null,
      decision_age_s: this.latest ? round(Math.max(0, elapsed - this.latest.at_s)) : null,
    });
  }
  measurements(world, score) {
    // Read counters directly: the coaching report's 100-incident limit must not hide later failures.
    for (const [key, message] of AUDITS) {
      const count = (world.violations[key] || 0) - (this.audit[key] || 0);
      if (count > 0) this.event(key, message, world.t, { count });
      this.audit[key] = world.violations[key] || 0;
    }
    for (const { at, name, label, threshold, traceType } of THRESHOLD_AUDITS) {
      if (
        world.violations[name] > 0 &&
        !this.thresholdAudits.has(name) &&
        featureMetrics(world, world.violations, at)[name] > threshold
      ) {
        this.event(traceType, label, world.t);
        this.thresholdAudits.add(name);
      }
    }
    if (score.followingEnabled && score.closeFollowing >= 1 && !this.followingRecorded) {
      this.event("following_gap", "Following gap remained short after time to react", world.t);
      this.followingRecorded = true;
    }
    if (score.hardBrakes > this.hardBrakes)
      this.event("hard_brake", "Hard braking", world.t, { count: score.hardBrakes - this.hardBrakes });
    this.hardBrakes = score.hardBrakes;
    if (!this.offRoadRecorded && world.violations.off_road_s >= 1) {
      this.event("off_road", "One second off-road: evaluation failed", world.t);
      this.offRoadRecorded = true;
    }
  }
  export() {
    // (the latest decision too, unless an event links to it, leaving the trace as it is)
    const decisions = [...this.decisions];
    this.settle(decisions);
    return { decisions_trace: decisions, events: this.events, trace_truncated: this.truncated };
  }
}
