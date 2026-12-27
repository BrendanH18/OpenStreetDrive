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
const CLEAN_GAP_M = 20;

const box = (body, kind) => {
  const { center, heading, halfLength, halfWidth } = body.obb();
  return { id: body.id ?? null, kind, x: center[0], y: center[1], psi: heading, half: [halfLength, halfWidth] };
};
const near = (a, b, reach) => Math.abs(a.x - b.x) < reach && Math.abs(a.y - b.y) < reach;
const actorBox = (npc) => box(npc, npc.spec?.kind ?? npc.kind ?? "car");

// These actors are placed at setup. Their road encounter starts later and ends before
// the reversing car joins ordinary traffic. Read the recorded phase, even on a manual drive.
function stagedActors({ challenge, geese, driveways }) {
  if (challenge?.gaggleId) {
    const group = geese?.gaggles.find((g) => g.id === challenge.gaggleId);
    return group?.phase === "crossing" ? group.geese : [];
  }
  if (challenge?.reverserId) {
    const car = driveways?.cars.find((c) => c.id === challenge.reverserId);
    return car?.phase === "out" || car?.phase === "pause" ? [car] : [];
  }
  return null;
}

function movingBodies(world, staged = null) {
  const ego = world.ego;
  const moving = staged ? world.npcs.concat(staged) : world.npcs;
  return [
    ...moving.filter((n) => near(n, ego, SCENE_REACH_M + 6)).map(actorBox),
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

// Find the closest approach during the recorded encounter. Ordinary triggers have a short
// search window and a two-second fallback. A staged encounter must show its own actors.
export function situationTime(frames) {
  let at = null,
    until = Infinity,
    closest = Infinity;
  for (const frame of frames) {
    if (frame.t > until) break;
    const { state } = frame;
    const staged = stagedActors(state.world);
    if (staged ? !staged.length : !state.world.challenge?.triggered) continue;
    if (frame === frames[0]) return null; // the recording may have lost the start
    if (!staged && at === null) {
      until = frame.t + UNFOLDS_S;
      at = state.drive.elapsed + 2;
    }
    const actors = staged
      ? staged.map(actorBox)
      : movingBodies(state.world).filter((b) => String(b.id).startsWith("challenge"));
    const ego = box(state.world.ego, "car");
    for (const actor of actors) {
      const gap = gapBetween(ego, actor);
      if (gap < closest && (!staged || gap < CLEAN_GAP_M)) {
        closest = gap;
        at = state.drive.elapsed;
      }
    }
  }
  return at;
}

const elapsed = (frame) => frame.state.drive.elapsed;

function checkpointNear(frames, at) {
  const distance = (frame) => Math.abs(elapsed(frame) - at);
  const nearest = frames.reduce((best, frame) => (distance(frame) < distance(best) ? frame : best));
  return distance(nearest) <= 0.6 ? nearest : null;
}

// The moment as data: the car, its way there and what came next, and everyone near it. Null when this
// session's recording does not hold it.
export function momentScene(recorder, report, moment) {
  if (!moment || reportIncidentTarget(recorder, report, moment.incident ?? undefined) === null) return null;
  const { frames } = recorder;
  let at = moment.incident?.at_s ?? null;
  if (moment.kind === "end") at = elapsed(frames.at(-1));
  if (moment.kind === "clean") at = situationTime(frames);
  const checkpoint = at === null ? null : checkpointNear(frames, at);
  if (!checkpoint) return null;
  const { world } = checkpoint.state;
  const place = (body) => [body.x, body.y];
  const span = (from, to) => frames.filter((frame) => elapsed(frame) >= from - 1e-6 && elapsed(frame) <= to + 1e-6);
  const middle = (frame) => frame.state.world.ego.center;
  const you = box(world.ego, "car");
  const staged = stagedActors(world);
  const others = [
    ...world.parked.list
      .filter((c) => near(c, world.ego, SCENE_REACH_M + 6))
      .map((c) => ({ ...actorBox(c), parked: true })),
    ...movingBodies(world, staged),
  ].map((other) => ({ ...other, gap: gapBetween(you, other) }));
  // (the one it was about: the closest that moves or was hit, when it is close enough to matter)
  const clean = moment.kind === "clean";
  const subjects = others.filter((o) =>
    clean && staged ? staged.some((a) => a.id === o.id) : !o.parked || o.gap < 0.4,
  );
  const closest = subjects.sort((a, b) => a.gap - b.gap)[0];
  const about = closest && closest.gap < (clean ? CLEAN_GAP_M : 8) ? closest : null;
  const trail = [];
  if (about?.id != null)
    for (const frame of span(at - BEFORE_S, at)) {
      const w = frame.state.world;
      const same = [...w.npcs, ...w.crowd.list, ...(stagedActors(w) ?? [])].find((body) => body.id === about.id);
      if (same) trail.push(same.center ?? place(same));
    }
  return {
    at_s: at,
    you,
    braking: world.ego.a < -1.5,
    speed: Math.abs(world.ego.v),
    hit: moment.incident?.type === failureIncidentType("collision"),
    before: span(at - BEFORE_S, at).map(middle),
    after: span(at, at + AFTER_S).map(middle),
    others: others.map((other) => ({ ...other, about: other === about })),
    trail,
    night: checkpoint.night,
    weather: world.weather,
  };
}

// The last planned route and the car's recorded positions near timed events. The odometer also
// counts reversing and driving on earlier routes, so it cannot locate a missing checkpoint.
export function routeScene(recorder, report) {
  if (reportIncidentTarget(recorder, report) === null) return null;
  // (the route is put away once the car has arrived)
  const { frames } = recorder;
  const world = frames.findLast((frame) => frame.state.world.route?.pts?.length > 1)?.state.world;
  if (!world) return null;
  const last = frames.at(-1);
  const marks = (report.incidents ?? []).flatMap((incident, i) => {
    if (!eventful(incident) || reportIncidentTarget(recorder, report, incident) === null) return [];
    const checkpoint = checkpointNear(frames, incident.at_s);
    return checkpoint ? [{ number: i + 1, position: checkpoint.state.world.ego.center }] : [];
  });
  return {
    route: world.route.pts,
    end: last.state.world.ego.center,
    arrived: report.status === "arrived",
    marks,
    night: last.night,
    weather: last.state.world.weather,
  };
}
