import { decisionContext } from "../brain/decision-trace.js";
import { featureDecisionFields, stopAtLineDrive, firstHookResult, hooks } from "../sim/features/index.js";

// The first applicable hook wins. The policy trace records its reason, or the
// candidate id for the initial emergency override.
const choices = [
  ["first", null],
  ["beforeBusLanes", "feature_before_bus_lanes"],
  ["reservedLane", "feature_reserved_lane"],
  ["afterBusLanes", "feature_after_bus_lanes"],
  ["parking", "parking"],
  ["passing", "feature_passing"],
  ["afterPassing", "feature_after_passing"],
  ["end", "feature"],
  ["beforeAmber", "feature_before_amber"],
  ["signalStop", "approach_signal"],
  ["afterAmber", "feature_after_amber"],
].map(([slot, reason]) => ({ list: hooks("cautious", slot), reason }));
const FEATURE_STOP = hooks("cautiousStop");
const FEATURE_DRIVE = hooks("cautiousDrive");
const PLANNED_STOP = hooks("cautiousDrive", "plannedStop");

function bestCandidate(eligible, target, scores) {
  let best;
  let lowest = Infinity;
  for (const candidate of eligible) {
    const s = candidate.sim;
    const speedError = Math.abs(s.end_speed - target) * 2;
    const lateralError = Math.abs(s.lane_err_end) * 3;
    const clearance = Math.max(0, 5 - s.min_gap_m) * 6;
    const progress = s.progress_m * 0.3;
    const cost = speedError + lateralError + clearance - progress;
    scores?.push({
      id: candidate.id,
      targetSpeed: target,
      cost,
      terms: { speed_error: speedError, lateral_error: lateralError, clearance, progress: -progress },
    });
    if (!best || cost < lowest) {
      best = candidate;
      lowest = cost;
    }
  }
  return best;
}

// Copy this module to build your own agent. The harness has already rejected unsafe candidates. On the
// open track (brain/tracks.js) `eligible` also holds manoeuvres that failed a road-rule check, each with
// `flagged` true and the check in `reject`; this agent keeps to the others, as Rules does.
export class CautiousAgent {
  constructor() {
    this.name = "cautious";
  }
  explain(snap, offered) {
    const policy = {};
    const result = this.decideSync(snap, offered, policy);
    return { ...policy, candidateId: result.candidateId, motion: result.motion };
  }

  decideSync(snap, offered, policy) {
    // (the autopilot brakes without asking it when nothing unflagged is left: brain/brain.js)
    const eligible = offered.filter((c) => !c.flagged);
    // Shared sensing and candidate safety enforce flashing-red stops and amber caution/yields.
    // A legal left on red uses the shared target: zero until stopped and clear.
    const featureStop = FEATURE_STOP.some((shouldStop) => shouldStop(snap));
    const target = featureStop ? 0 : Math.min(snap.target?.v ?? snap.limit, snap.limit * 0.8);
    const scores = policy ? [] : null;
    let candidate,
      selection = null;
    for (const { list, reason } of choices) {
      candidate = firstHookResult(list, snap, eligible, target);
      if (candidate) {
        selection = reason ?? candidate.id;
        break;
      }
    }
    if (!candidate) {
      candidate = bestCandidate(eligible, target, scores);
      if (candidate) selection = "score";
    }

    const fields = featureDecisionFields(snap);
    // A parking manoeuvre, or a feature's own (a pull-over, say), brings the car to a stop at the planned location.
    let motionReason = "moving_prediction";
    if (!candidate) motionReason = "no_candidate";
    else if (stopAtLineDrive(snap, candidate)) motionReason = "approach_signal";
    else if (candidate.sim.end_speed < 0.3) {
      if (PLANNED_STOP.some((planned) => planned(candidate, snap))) motionReason = "planned_stop";
      else if (FEATURE_DRIVE.some((drive) => drive(candidate, snap))) motionReason = "feature_planned_stop";
      else motionReason = "stationary_prediction";
    }
    const motion = motionReason === "stationary_prediction" ? "stop" : "drive";
    if (policy)
      Object.assign(policy, {
        driver: this.name,
        desiredSpeed: target,
        targetReason: featureStop
          ? "feature_stop"
          : (snap.target?.v ?? snap.limit) <= snap.limit * 0.8
            ? "sensing_target"
            : "cautious_speed_cap",
        flagged: offered.filter((c) => c.flagged).map((c) => c.id),
        selection,
        motionReason,
        scores,
      });
    return {
      ...fields,
      motion,
      candidateId: candidate?.id ?? null,
      meta: { source: this.name, model: this.name, latency_ms: 0, input_tokens: 0, cost_usd: 0 },
    };
  }
  async decide(snap, eligible, request) {
    const policy = decisionContext(request)?.policy;
    const result = this.decideSync(snap, eligible, policy);
    if (policy) Object.assign(policy, { candidateId: result.candidateId, motion: result.motion });
    return result;
  }
}

export default { id: "cautious-example", label: "My cautious agent", create: () => new CautiousAgent() };
