// The moment that decided a drive, for the drive report (ui/drive-report.js): which recorded event mattered
// most, and that moment as plain data to draw from above (ui/moment-picture.js). It reads the finished report
// and the recorder's checkpoints (lab/recorder.js) and changes neither.
import { clock, failureAdvice, failureExplanation, failureMoments } from "./debrief.js";
import { examine, failureIncidentType } from "./examiner.js";
import { reportIncidentTarget } from "./playback.js";
import { challengeFailures } from "./practice.js";

const finite = Number.isFinite;
// What matters most first; any other event after these, in the order it happened.
const WEIGHT = ["collision", "red light", "failed to yield", "stop sign", "off road"];
const weightOf = (reason) => {
  const i = WEIGHT.indexOf(reason);
  return i < 0 ? WEIGHT.length : i;
};
const reasonOf = (incident) => WEIGHT.find((reason) => failureIncidentType(reason) === incident?.type) ?? null;
// (parking is how a drive ended, not something that went wrong)
const eventful = (incident) => incident && finite(incident.at_s) && incident.type !== "parking";

// { kind, incident, title, text, advice }. `kind` is "fail" for what kept the drive from a clean arrival or a
// pass, "note" for an event on a drive that has no failure, "end" where a drive stopped short without one,
// and "clean" when nothing went wrong. Null when the report cannot say.
export function keyMoment(challenge, report) {
  const incidents = (Array.isArray(report?.incidents) ? report.incidents : []).filter(eventful);
  const ranked = [...incidents].sort((a, b) => weightOf(reasonOf(a)) - weightOf(reasonOf(b)) || a.at_s - b.at_s);
  const about = (kind, incident) => {
    const reason = reasonOf(incident);
    return {
      kind,
      incident,
      title: incident.message,
      text: reason ? failureExplanation(reason) : null,
      advice: reason ? failureAdvice(reason) : null,
    };
  };
  if (challenge?.roadTest) {
    const sheet = examine(challenge, report);
    if (!sheet.available) return null;
    const marks = [...sheet.fails, ...[...sheet.minors].sort((a, b) => b.points - a.points)];
    const mark = marks.find((m) => eventful(m.incident));
    if (mark) {
      const failed = sheet.fails.includes(mark);
      const moment = about(failed ? "fail" : "note", mark.incident);
      return { ...moment, title: mark.remark, text: failed ? moment.text : null, points: failed ? null : mark.points };
    }
    const fail = sheet.fails.find((m) => m.reason !== "demerits");
    return fail ? { kind: "end", incident: null, title: fail.remark, text: null, advice: null } : { kind: "clean" };
  }
  if (challenge) {
    const reasons = challengeFailures(challenge, report);
    if (reasons === null) return null;
    // (a car put back in its lane arrives, but not cleanly: lab/practice.js practiceEligible)
    if (!reasons.length && report.resets > 0)
      return {
        kind: "fail",
        incident: incidents.find((i) => i.type === "reset") ?? null,
        title: "Returned the car to its lane",
        text: "A drive with a reset does not count as a clean arrival.",
        advice: "If you leave the lane, slow down and steer back instead of resetting.",
      };
    if (!reasons.length)
      return { kind: "clean", incident: null, title: "What it came down to", text: challenge.lesson };
    const moments = failureMoments(report, reasons).sort((a, b) => weightOf(a.reason) - weightOf(b.reason));
    const first = moments.find((m) => m.incident) ?? moments[0];
    return {
      kind: first.incident ? "fail" : "end",
      incident: first.incident,
      title: first.incident?.message ?? "Where the drive ended",
      text: failureExplanation(first.reason),
      advice: failureAdvice(first.reason),
    };
  }
  return ranked.length ? about("note", ranked[0]) : { kind: "clean" };
}

export const momentTime = (moment) => (moment?.incident ? clock(moment.incident.at_s) : null);

// ---- The moment in the recording

const BEFORE_S = 5,
  AFTER_S = 2.5;
// How far from the car anything can be and still be in the picture.
export const SCENE_REACH_M = 48;
// After a challenge springs its situation, how long to look for the closest you came to its actors.
const UNFOLDS_S = 12;

const box = (body, kind) => {
  const { center, heading, halfLength, halfWidth } = body.obb();
  return { id: body.id ?? null, kind, x: center[0], y: center[1], psi: heading, half: [halfLength, halfWidth] };
};
const near = (a, b, reach) => Math.abs(a.x - b.x) < reach && Math.abs(a.y - b.y) < reach;
const kindOf = (npc) => npc.spec?.kind ?? npc.kind ?? "car";

function bodies({ world }) {
  const ego = world.ego;
  return [
    ...world.parked.list
      .filter((c) => near(c, ego, SCENE_REACH_M + 6))
      .map((c) => ({ ...box(c, kindOf(c)), parked: true })),
    ...world.npcs.filter((n) => near(n, ego, SCENE_REACH_M + 6)).map((n) => box(n, kindOf(n))),
    ...world.crowd.list.filter((p) => near(p, ego, SCENE_REACH_M)).map((p) => box(p, "person")),
  ];
}
// The gap between two boxes' outlines, near enough for a picture: corners and middles against the other box.
export function gapBetween(a, b) {
  const points = ({ x, y, psi, half: [l, w] }) => {
    const c = Math.cos(psi),
      s = Math.sin(psi);
    return [
      [l, w],
      [l, -w],
      [-l, -w],
      [-l, w],
      [l, 0],
      [-l, 0],
      [0, w],
      [0, -w],
    ].map(([u, v]) => [x + u * c - v * s, y + u * s + v * c]);
  };
  const reach = (p, { x, y, psi, half: [l, w] }) => {
    const c = Math.cos(psi),
      s = Math.sin(psi),
      dx = p[0] - x,
      dy = p[1] - y;
    return Math.hypot(Math.max(0, Math.abs(dx * c + dy * s) - l), Math.max(0, Math.abs(dy * c - dx * s) - w));
  };
  return Math.min(...points(a).map((p) => reach(p, b)), ...points(b).map((p) => reach(p, a)));
}

// When a clean challenge drive met its situation, in seconds of the drive: the closest the car came to one of
// the challenge's own actors soon after they were set off, or two seconds after when it has none. Null when
// the recording does not hold that moment.
export function situationTime(frames) {
  const start = frames.findIndex((frame) => frame.state.world.challenge?.triggered);
  if (start < 1) return null;
  const t0 = frames[start].t;
  let best = null;
  for (const { t, state } of frames.slice(start)) {
    if (t > t0 + UNFOLDS_S) break;
    const actors = bodies(state).filter((b) => !b.parked && String(b.id).startsWith("challenge"));
    const ego = box(state.world.ego, "car");
    const gap = Math.min(...actors.map((actor) => gapBetween(ego, actor)));
    if (finite(gap) && (!best || gap < best.gap)) best = { gap, at_s: state.drive.elapsed };
  }
  return best?.at_s ?? frames[start].state.drive.elapsed + 2;
}

// The moment as data: the car, its way there and what came next, and everyone near it. Null when this
// session's recording does not hold it.
export function momentScene(recorder, report, moment) {
  if (!moment || reportIncidentTarget(recorder, report) === null) return null;
  const { frames } = recorder;
  const elapsed = (frame) => frame.state.drive.elapsed;
  let at = moment.incident?.at_s ?? null;
  if (moment.kind === "end") at = elapsed(frames.at(-1));
  if (moment.kind === "clean") at = situationTime(frames);
  if (at === null || at < elapsed(frames[0]) - 0.6 || at > elapsed(frames.at(-1)) + 0.6) return null;
  const index = frames.reduce((best, frame, i) => {
    return Math.abs(elapsed(frame) - at) < Math.abs(elapsed(frames[best]) - at) ? i : best;
  }, 0);
  const { state, night } = frames[index];
  const place = (body) => [body.x, body.y];
  const span = (from, to) => frames.filter((frame) => elapsed(frame) >= from - 1e-6 && elapsed(frame) <= to + 1e-6);
  const middle = (frame) => frame.state.world.ego.center;
  const you = box(state.world.ego, "car");
  const others = bodies(state).map((other) => ({ ...other, gap: gapBetween(you, other) }));
  // (the one it was about: the closest that moves or was hit, when it is close enough to matter)
  const closest = others.filter((o) => !o.parked || o.gap < 0.4).sort((a, b) => a.gap - b.gap)[0];
  const about = closest && closest.gap < (moment.kind === "clean" ? 20 : 8) ? closest : null;
  const trail = [];
  if (about?.id != null)
    for (const frame of span(at - BEFORE_S, at)) {
      const { npcs, crowd } = frame.state.world;
      const same = [...npcs, ...crowd.list].find((body) => body.id === about.id);
      if (same) trail.push(same.center ?? place(same));
    }
  return {
    at_s: at,
    you,
    braking: state.world.ego.a < -1.5,
    speed: Math.abs(state.world.ego.v),
    hit: moment.incident?.type === failureIncidentType("collision"),
    before: span(at - BEFORE_S, at).map(middle),
    after: span(at, at + AFTER_S).map(middle),
    others: others.map((other) => ({ ...other, about: other === about })),
    trail,
    night,
    weather: state.world.weather,
  };
}

// The whole drive from above: the route, and where along it each timed event happened. Null without the
// recording of this session (a saved report keeps no route).
export function routeScene(recorder, report) {
  if (reportIncidentTarget(recorder, report) === null) return null;
  // (the route is put away once the car has arrived)
  const world = recorder.frames.findLast((frame) => frame.state.world.route?.pts?.length > 1)?.state.world;
  if (!world) return null;
  return {
    route: world.route.pts,
    end: world.ego.center,
    arrived: report.status === "arrived",
    marks: (report.incidents ?? []).filter(eventful).map(({ type, at_m, at_s }) => ({ type, at_m, at_s })),
    cum: world.route.cum,
    night: recorder.frames.at(-1).night,
    weather: world.weather,
  };
}
