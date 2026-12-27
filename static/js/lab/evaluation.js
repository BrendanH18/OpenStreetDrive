import { World } from "../sim/world.js";
import { NpcFleet } from "../sim/npc.js";
import { Route } from "../map/route.js";
import { Autopilot } from "../brain/brain.js";
import { stepWorld } from "../sim/step.js";
import { DriveScore } from "../sim/drive-score.js";
import { DriveMetrics, failures } from "../bench/metrics.js";
import { drivenMetricSnapshot } from "../brain/sensors.js";
import { challengeScoreInputs } from "./score-inputs.js";
import { getVehicleModel } from "../sim/vehicle-models.js";
import { challengeScenario, installChallenge } from "./challenges.js";
import { yieldNow } from "../bench/runner.js";
import { EvaluationTrace } from "./trace.js";
import { RoadTestObserver } from "./examiner.js";
import { mapClock } from "../sim/speed-zones.js";
import { parseHour } from "../sim/world-clock.js";
import { dayOfYear } from "../sim/sun-glare.js";
import { FEATURE_OPTIONS } from "../sim/features/index.js";

// A sun glare challenge's date ("MM-DD") and UTC offset, for the clock (sim/sun-glare.js).
const sunClock = (challenge) => ({
  ...(challenge.date ? { day: dayOfYear(challenge.date) } : {}),
  ...(Number.isFinite(challenge.utcOffset) ? { utc_offset: challenge.utcOffset } : {}),
});

// (3: school and playground zones apply in every challenge, so earlier runs no longer compare)
export const EVALUATION_ENGINE_VERSION = "drive-lab-3";

export const challengeFeatureOptions = (challenge) =>
  Object.fromEntries(
    FEATURE_OPTIONS.filter((key) => Object.hasOwn(challenge, key)).map((key) => [key, challenge[key]]),
  );

export function setupChallenge(
  map,
  challenge,
  { brain = "rules", onDecision = () => {}, onEvent = () => {}, tape = null, track = "guarded" } = {},
) {
  const world = new World(map, {
    ...challengeFeatureOptions(challenge),
    // Older challenges call the hazards option "hidden".
    ...(Object.hasOwn(challenge, "hidden") ? { hazards: !!challenge.hidden } : {}),
    seed: challenge.seed,
    weather: challenge.weather,
    parked: 0,
    pedestrians: 0,
    vehicleSpec: getVehicleModel("compact").spec,
  });
  world.visibility.setNight(challenge.time === "night" || challenge.nightFlash ? 1 : 0);
  // (school and playground zones go by the challenge's time of day)
  // (and, for low sun glare, its date and time zone: sim/sun-glare.js)
  world.setClock({ ...mapClock(parseHour(challenge.time), map), ...(challenge.sunGlare ? sunClock(challenge) : {}) });
  const scenario = challengeScenario(map, challenge);
  world.placeOnLane(map.lane(scenario.start.edge, scenario.start.lane), scenario.start.s);
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: challenge.seed });
  const autopilot = new Autopilot(world, { onDecision, onEvent });
  // (a model recording records or replays the driver's answers: brain/recording.js)
  if (tape)
    autopilot.brains[brain] = tape.brainFor(
      autopilot,
      brain,
      brain !== "__proto__" && Object.hasOwn(autopilot.brains, brain) ? autopilot.brains[brain] : null,
    );
  // (an unknown driver used to leave the default one driving under the unknown one's name)
  if (!autopilot.setBrain(brain))
    throw new Error(
      `Unknown driver "${brain}": this drive can use ${Object.keys(autopilot.brains)
        .filter((name) => autopilot.brains[name])
        .join(", ")}.`,
    );
  autopilot.track = track;
  world.route = new Route(scenario.route, map, world.ego.spec);
  world.destination = scenario.goal;
  installChallenge(world, fleet, challenge, scenario);
  autopilot.setEnabled(true);
  return { world, fleet, autopilot, scenario };
}

export async function evaluateChallenge(
  map,
  challenge,
  {
    brain = "rules",
    mode = "lockstep",
    shouldStop = () => false,
    limit = challenge?.limit_s || 180,
    tape = null,
    track = "guarded",
    onStep = null,
    onScoreInputs = null,
    // (an AbortSignal stops the drive as shouldStop does; onProgress hears the drive's sim time about
    // twice a second of it. Neither enters a result.)
    signal = null,
    onProgress = null,
  } = {},
) {
  if (!map?.pack || typeof map.lane !== "function")
    throw new Error("evaluateChallenge needs the challenge's loaded map (a MapData).");
  if (!challenge || typeof challenge !== "object" || typeof challenge.map !== "string")
    throw new Error("evaluateChallenge needs a challenge definition (lab/challenges.js).");
  if (!["lockstep", "realtime"].includes(mode) || !Number.isFinite(limit) || limit <= 0)
    throw new Error("Choose a valid evaluation clock and time limit.");
  if (tape && mode !== "lockstep") throw new Error("Model recordings record and replay only on the lockstep clock.");
  const isStopped = () => signal?.aborted || shouldStop();
  let arrived = false,
    arrival = null;
  // Arena tapes hash the trace. Older tapes folded choices without their checks.
  const header = tape?.recording?.header;
  if (track === "open" && header && tape.mode === "record") header.versions = { ...header.versions, chosen_check: 1 };
  const keepChecks = track === "open" && (tape?.mode !== "replay" || header?.versions?.chosen_check === 1);
  // A saved result without the per-drive marker was hashed with world timestamps.
  const recorded = tape?.mode === "replay" && tape.recording?.results?.[tape.driveId];
  const latencies = [];
  const ctx = setupChallenge(map, challenge, {
    brain,
    tape,
    track,
    onEvent: (event) => {
      if (event.type === "arrived") {
        arrived = true;
        arrival = event;
      }
      if (event.type === "fallback") return; // Record the fallback when its replacement decision executes below.
      const messages = {
        arrived: event.parked ? "Parked at the destination" : "Reached the destination",
        safety: "Shared emergency brake intervened",
        deadlock: "Deadlock recovery started",
        reroute: "Route recalculated",
      };
      trace.event(event.type, messages[event.type] || event.error || event.type, ctx.world.t);
    },
    onDecision: (decision) => {
      if (Number.isFinite(decision.meta?.latency_ms)) latencies.push(decision.meta.latency_ms);
      trace.decision(decision, ctx.world.t);
      if (decision.meta?.source === "rules_fallback")
        trace.event(
          "fallback",
          `Rules fallback executed: ${decision.meta.error || decision.meta.fallback || "invalid agent response"}`,
          ctx.world.t,
        );
    },
  });
  const { world, fleet, autopilot } = ctx,
    trace = new EvaluationTrace({ keepChecks, origin: recorded && recorded.elapsed_trace !== 1 ? 0 : world.t }),
    score = new DriveScore(world, { title: challenge.title, map: challenge.map, driver: brain, route: world.route });
  if (challenge.roadTest) score.observer = new RoadTestObserver();
  const metrics = new DriveMetrics(world.route.length),
    start = performance.now();
  metrics.latencies = latencies;
  let comparison = onScoreInputs ? new DriveMetrics(world.route.length) : null;
  let hazardRecorded = false,
    simulationError = null;
  onStep?.(ctx);
  const halt = () => autopilot.setEnabled(false);
  signal?.addEventListener("abort", halt, { once: true });
  try {
    // Authored signal cues can advance world.t before the drive starts.
    while (metrics.t < limit && autopilot.enabled && !isStopped()) {
      const road = stepWorld({ world, fleet, autopilot }, 1 / 60, world.t * 1000);
      if (comparison) {
        try {
          comparison.record(world, drivenMetricSnapshot(world), road, 1 / 60);
        } catch (error) {
          comparison = null;
          console.warn("Benchmark score unavailable", error);
        }
      }
      score.record(world, road, 1 / 60);
      metrics.record(world, autopilot.snap, road, 1 / 60);
      if (!hazardRecorded && world.challenge.triggered) {
        trace.event("hazard", "Authored hazard triggered", world.t);
        hazardRecorded = true;
      }
      trace.measurements(world, score);
      if (mode === "lockstep" && autopilot.firing) await autopilot.firing;
      // (and a route round a closed road, so the detour comes at the same step every run: sim/road-closures.js)
      if (mode === "lockstep" && autopilot.detourRouting) await autopilot.detourRouting;
      onStep?.(ctx);
      if (onProgress && world.tick % 30 === 0) onProgress({ time_s: metrics.t, limit_s: limit });
      if (mode === "realtime") {
        const ahead = metrics.t * 1000 - (performance.now() - start);
        if (ahead > 4) await new Promise((resolve) => setTimeout(resolve, ahead));
      }
      if (world.tick % 120 === 0) await yieldNow();
    }
    // (a decision that failed during the last wait never reached stepWorld: it still fails the drive)
    if (autopilot.stepFailure) throw autopilot.stepFailure.error;
  } catch (error) {
    simulationError = String(error?.message || error || "Unknown simulation error").slice(0, 240);
    trace.event("simulation_error", simulationError, world.t);
    score.incident("simulation_error", simulationError);
  } finally {
    signal?.removeEventListener("abort", halt);
  }
  const stopped = !simulationError && !arrived && isStopped();
  const status = simulationError ? "error" : arrived ? "arrived" : stopped ? "stopped" : "timeout";
  if (!arrived && !simulationError)
    trace.event(status, stopped ? "Evaluation stopped before arrival" : "Time limit reached before arrival", world.t);
  halt(); // Abort outstanding decisions before saving this completed attempt.
  const summary = metrics.summary(world, autopilot, arrived);
  if (simulationError) {
    summary.simulation_error = simulationError;
    summary.failures = failures(summary);
    summary.pass = false;
  }
  // (a challenge that parks at the destination is passed only once the car is parked, within 30 cm
  // of the kerb: sim/parallel-park.js)
  if (world.parkAtGoal) {
    if (arrival) score.noteArrival(arrival);
    summary.parked = !!arrival?.parked && !!arrival.within_kerb;
    summary.failures = failures(summary);
    summary.pass = summary.failures.length === 0;
  }
  const report = score.finish(status);
  if (simulationError) report.simulation_error = simulationError;
  if (comparison?.jerkN && !simulationError && !stopped)
    onScoreInputs(challengeScoreInputs(comparison.summary(world, autopilot, arrived), report.hard_brakes));
  return {
    challenge: challenge.id,
    version: challenge.version || 1,
    map: challenge.map,
    pack: map.pack.pack_version,
    seed: challenge.seed,
    weather: challenge.weather,
    time: challenge.time,
    car: "compact",
    brain,
    mode,
    engine_version: EVALUATION_ENGINE_VERSION,
    limit_s: limit,
    ...summary,
    hard_brakes: report.hard_brakes,
    pass: !stopped && summary.pass,
    report,
    ...trace.export(),
    ...(tape && trace.origin ? { elapsed_trace: 1 } : {}),
    stopped,
    ...(tape
      ? {
          model_recording: { mode: tape.mode, ...tape.stats, ...(tape.mode === "replay" ? { exact: tape.exact } : {}) },
        }
      : {}),
    wall_ms: Math.round(performance.now() - start),
  };
}
