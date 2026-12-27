// What a recorded drive holds along its length (ui/replay-timeline.js): how fast the car went, who was
// driving, and the moments worth going back to. Pure functions of the recorder's checkpoints and incident
// markers (lab/recorder.js); nothing here writes to either.

const HARD_BRAKE = 4.5; // m/s² held between two checkpoints: well past an ordinary stop
const LONG_STOP_S = 8;
const SAME_MOMENT_S = 1.5; // marks of one kind closer than this are one moment
const STILL = 0.3; // m/s

const NAMES = {
  collision: "Collision",
  red_light: "Ran a red light",
  stop_sign: "Missed a stop sign",
  failed_to_yield: "Failed to yield",
  safety: "Safety brake",
  brake_check: "Brake check",
};
const sentence = (type) => {
  const words = String(type).replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

// One reading a checkpoint: time, speed (m/s) and whether the autopilot was driving.
export const replayTrace = (frames) =>
  frames.map(({ t, state }) => ({
    t,
    speed: Math.abs(state?.world?.ego?.v ?? 0),
    autopilot: !!state?.pilot?.enabled,
  }));

// Who was driving, as runs along the drive.
export function driverRuns(trace) {
  const runs = [];
  for (const { t, autopilot } of trace) {
    const last = runs.at(-1);
    if (last) last.to = t;
    if (last?.autopilot !== autopilot) runs.push({ autopilot, from: t, to: t });
  }
  return runs;
}

// The moments worth seeing, in order: { t, kind, label }. `lead` is how long before one a replay of it
// should start.
export function momentsOf(trace, markers = []) {
  const found = [];
  const add = (t, kind, label, lead) => {
    const same = found.findLast((m) => m.label === label);
    if (!same || t - same.last > SAME_MOMENT_S) found.push({ t, last: t, kind, label, lead });
    else same.last = t;
  };
  const first = trace[0]?.t ?? 0;
  for (const { t, type } of markers.filter((m) => m.t >= first).sort((a, b) => a.t - b.t))
    add(t, "incident", NAMES[type] ?? sentence(type), 3);
  let stopped = null;
  for (const [i, now] of trace.entries()) {
    const before = trace[i - 1];
    const dt = before ? now.t - before.t : 0;
    if (dt > 0 && (before.speed - now.speed) / dt >= HARD_BRAKE) add(before.t, "brake", "Hard braking", 2);
    if (before && before.autopilot !== now.autopilot)
      add(now.t, "handover", now.autopilot ? "Autopilot took over" : "You took over", 2);
    const still = now.speed < STILL;
    if (still) stopped ??= now.t;
    if (stopped !== null && (!still || i === trace.length - 1)) {
      // (the drive's own start, before it first moves, is not a stop)
      if (now.t - stopped >= LONG_STOP_S && stopped > first)
        add(stopped, "stop", `Stopped for ${Math.round(now.t - stopped)} s`, 3);
      stopped = null;
    }
  }
  // (a hard brake just before an incident is part of it)
  return found
    .filter((m) => m.kind !== "brake" || !found.some((o) => o.kind === "incident" && Math.abs(o.t - m.t) < 3))
    .map(({ last, ...moment }) => moment)
    .sort((a, b) => a.t - b.t);
}

// Where to go for the moment after or before time `t`: the start of its lead-in. A lead-in already
// running counts as here, so Next goes on and Previous goes back.
export const momentStart = (moment, first) => Math.max(first, moment.t - moment.lead);
// Lead-ins can start in a different order from the events on the timeline.
function nearestMoment(moments, first, from, direction) {
  let nearest = null,
    distance = Infinity;
  for (const moment of moments) {
    const delta = direction * (momentStart(moment, first) - from);
    if (delta > 0 && delta < distance) {
      nearest = moment;
      distance = delta;
    }
  }
  return nearest;
}
export const nextMoment = (moments, t, first) => nearestMoment(moments, first, t + 0.05, 1);
export const previousMoment = (moments, t, first) => nearestMoment(moments, first, t - 0.75, -1);

// The moment under way at `t`: from its lead-in until a second after it.
export const momentAt = (moments, t) => moments.findLast((m) => t >= m.t - m.lead && t <= m.t + 1) ?? null;

// The checkpoint a time falls in and how far past it, for a replay that shows the time between two.
export function checkpointAt(trace, t) {
  if (!trace.length) return { index: 0, elapsed: 0, alpha: 0 };
  const index = Math.max(
    0,
    trace.findLastIndex((frame) => frame.t <= t + 1e-9),
  );
  if (index === trace.length - 1) return { index, elapsed: 0, alpha: 0 };
  const span = trace[index + 1].t - trace[index].t;
  const elapsed = Math.max(0, t - trace[index].t);
  return { index, elapsed, alpha: span > 0 ? Math.min(1, elapsed / span) : 0 };
}

export const clockText = (seconds) => {
  const whole = Math.max(0, Math.floor(seconds + 1e-6));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};
