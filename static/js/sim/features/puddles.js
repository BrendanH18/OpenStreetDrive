// Puddles at the kerb (sim/puddles.js) as a feature record (sim/features/index.js, docs/feature-interface.md).
import { puddleNotice } from "../puddles.js";
import { r1 } from "../../common.js";
import { laneOffset, offsetText, wheelOutcome } from "../lane-hazards.js";
import { current as weather } from "../weather.js";
import { wheelPoints } from "../potholes.js";
import {
  NPC_SHIFT_MPS,
  Puddles,
  auditPuddles,
  lawSlows,
  npcPuddle,
  puddleLimit,
  puddlesAhead,
  simSplashes,
  splashTargets,
} from "../puddles.js";

const furtherPuddles = (h, ahead) => ahead?.filter((a) => a.s_route > h.s_route).length || 0;

// A puddle in the car's lane ahead with someone within splash reach of it, for models.
function puddleClause(h, ahead) {
  const where = h.starts_in_m > 0 ? `${Math.round(h.starts_in_m)} m ahead` : "under the car";
  const what = h.kind === "pothole" ? `A pothole full of rain water \`${h.id}\`` : `A puddle \`${h.id}\` by the kerb`;
  const who = h.people === 1 ? "Someone is" : `${h.people} people are`;
  const lead = `${what} ${where}, ${h.width_m} m wide and about ${h.depth_cm} cm deep, reaches ${offsetText(h.lateral_m)} of the middle of the car's lane. ${who} on the sidewalk or at the kerb beside it. A wheel through it faster than ${Math.round(h.splash_mps * 3.6)} km/h throws water over them, which is careless driving.`;
  const count = furtherPuddles(h, ahead);
  const more = count ? ` ${count} more with people near ${count > 1 ? "are" : "is"} further along the lane.` : "";
  if (h.room && !h.detour) return `${lead}${more}`;
  if (h.room)
    return `${lead} There is room to keep the wheels out of it inside the lane. Choose \`ease_round_puddle\` to ease ${offsetText(h.shift_m)}, then return to the middle. Never cross a lane line to avoid a puddle.${more}`;
  return `${lead} There is no room to keep the wheels out of it without leaving the lane. If driving through it, slow to ${Math.round(h.speed_mps * 3.6)} km/h or less before the front wheels reach it and stay at or below that speed until the rear wheels are through.${more}`;
}

const PUDDLE_COACH =
  "People beside standing water. Keep your wheels clear within your lane, or slow right down to avoid splashing them.";

export default {
  checkpointShare(world, shared) {
    if (world.puddles?.enabled) shared.add(world.puddles);
  },
  rulesCost: (c, snap) => (c.id === "ease_round_puddle" && snap.puddle_splash?.room ? -1.5 : 0),
  cautious: {
    at: "afterAmber",
    run: (snap, eligible, target) =>
      snap.puddle_splash?.room
        ? eligible.find((c) => c.id === "ease_round_puddle" && Math.abs(c.sim.end_speed - target) < 1.5)
        : null,
  },
  key: "puddles",
  view: () => import("../../render/puddles.js"),
  coach: {
    init: () => ({
      puddles: false,
      splashes: 0,
    }),
    seen: "puddles",
    events: {
      pedestrian_splashed(score, ev) {
        score.splashes++;
        score.incident("pedestrian_splashed", `Splashed a pedestrian from a puddle at ${Math.round(ev.kmh)} km/h`, {
          puddle: ev.puddle,
          person: ev.person,
          kmh: ev.kmh,
          splash_kmh: ev.splash_kmh,
        });
      },
    },
    reports: [
      { at: "end", order: 16, read: (score) => (score.puddles ? { pedestrians_splashed: score.splashes } : {}) },
    ],
    deductions: [{ at: "post", order: 1, counter: "splashes", weight: 20, category: "legality" }],
    tips: [
      {
        at: "afterMerge",
        order: 5,
        when: (score) => score.splashes,
        text: "In the rain, watch for puddles by the kerb, at corners and over drains, and for people on the sidewalk or waiting at a bus stop beside them. Where your lane leaves room, ease over inside it so your wheels miss the water. Otherwise, slow right down, below about 20 km/h, until you're through. Splashing someone is careless driving.",
      },
    ],
    guidance: [
      {
        at: "beforeSample",
        order: 1,
        read: (score, { world, normal }) => (normal && score.lastTtc >= 1.5 && world.puddleWarn ? PUDDLE_COACH : ""),
      },
      { at: "afterSample", order: 1, read: (_score, { world }) => (world.puddleWarn ? PUDDLE_COACH : "") },
    ],
  },
  notice: {
    at: "beforeLeftOnRed",
    order: 10,
    duration: 2500,
    read: (world, autopilot, views) =>
      views.puddles ? puddleNotice(world, autopilot.enabled ? autopilot.snap : null) : null,
    style: (line) => (line.slow ? "safety" : ""),
  },
  eventBadges: {
    pedestrian_splashed: (event) => `SPLASHED A PEDESTRIAN AT ${Math.round(event.kmh)} KM/H`,
  },
  perceptionLine(snap) {
    const pd = snap.puddle_splash;
    if (!pd) return null;
    const what = pd.kind === "pothole" ? "Water-filled pothole" : "Puddle by the kerb";
    const text = `${what} ${pd.starts_in_m > 0 ? `${Math.round(pd.starts_in_m)} m ahead` : "under the car"}, ${pd.people === 1 ? "someone" : `${pd.people} people`} beside it: ${pd.room ? `ease ${offsetText(pd.shift_m)} in the lane` : `${Math.round(pd.speed_mps * 3.6)} km/h through it`}`;
    return { order: 23, label: "Puddle", text };
  },
  perceptionRejections: {
    splashes_pedestrian: "Puddle: would splash someone",
  },
  seen: "puddlesSeen",
  calls: "puddleCalls",
  // where they stand, whether it has rained this drive (they lie on until it snows), and who the car is
  // splashing now (the coach's warning)
  build(world, { enabled, seed, map }) {
    const puddles = new Puddles(map, { enabled, seed });
    world.puddlesRained = puddles.enabled && world.weather === "rain";
    world.puddleWarn = null;
    return puddles;
  },
  metric: {
    at: "rearTraffic",
    name: "pedestrians_splashed",
    failure: "splashed a pedestrian from a puddle",
    label: "Splashed a pedestrian from a puddle at the kerb",
    category: "speed",
  },
  priority: ["ease_round_puddle"],

  audit: {
    at: "rearTraffic",
    run(world) {
      if (world.puddles?.enabled) auditPuddles(world);
    },
  },

  // The car's sensing: puddles at the kerb with someone within splash reach, while they lie.
  sense: {
    at: "streetHazards",
    run(world, snap, { p, frontS, lane, road, visible }) {
      if (world.puddles?.enabled) {
        const pd = puddlesAhead(world, p, frontS, lane, road.limit, visible);
        snap.puddle_splash = pd?.puddle || null;
        snap.puddles_ahead = pd?.ahead || null;
      }
    },
  },
  // (coming up to a puddle with someone near it that it cannot ease round in its lane, and through it)
  limit: {
    at: "driveways",
    run(snap) {
      if (snap.puddles_ahead && snap.routeProj)
        for (const h of snap.puddles_ahead)
          if (!h.room) snap.limit = Math.min(snap.limit, puddleLimit(h, snap.routeProj.s));
    },
  },
  // (`limit` is already below its splash speed)
  target: {
    at: "driveways",
    run(snap, v, reasons) {
      const splashFor = snap.puddles_ahead?.find((h) => !h.room);
      if (
        splashFor &&
        snap.routeProj &&
        puddleLimit(splashFor, snap.routeProj.s) * Math.min(1, weather.speed) <= v + 0.05
      )
        reasons.push("puddle by the kerb: people on the sidewalk");
      return v;
    },
  },
  hazard: { at: "late", run: (snap) => (snap.puddle_splash ? "puddle by the kerb" : null) },

  // Over inside the lane, the wheels clear of it, and back.
  candidates: {
    at: "driveways",
    run({ snap, laneUntil, inLane, target, v, limit, shifting, detour, passing, speedLabel }, out) {
      const pd = snap.puddle_splash;
      if (pd?.room && pd.detour && !shifting && !detour.detour && !passing.detour) {
        out.push({
          id: "ease_round_puddle",
          laneUntil,
          law: { ...inLane({ kind: "lane", vTarget: target }), detour: pd.detour },
          steer: `ease ${offsetText(pd.shift_m)} within the lane, the wheels clear of the puddle, and back`,
          speed: speedLabel(target, v, limit),
        });
      }
    },
  },
  // Every lane manoeuvre whose wheels would go through a puddle with someone near it slows below its
  // splash speed, by then.
  adjust: {
    at: "streetHazards",
    run({ snap, world, s, lateralAt }, list) {
      if (snap.puddles_ahead && snap.route && snap.routeProj) {
        for (const c of list) {
          if (c.law.kind !== "lane") continue;
          const law = { ...c.law, s0: c.law.s0 ?? s };
          const slow = lawSlows(snap.puddles_ahead, (at) => lateralAt(law, at, snap.route), world.ego.spec);
          if (slow.length) c.law.slowTo = [...(c.law.slowTo || []), ...slow];
        }
      }
    },
  },
  // No manoeuvre may put a wheel through one faster than its splash speed, unless none can help it: a
  // splash no manoeuvre can help, someone stepping up to the kerb too late for the car to slow, is no
  // reason to brake hard, so those it would have rejected stay eligible.
  sim: {
    at: "end",
    run(world, snap) {
      const splashAt = splashTargets(world, snap.puddles_ahead);
      if (!splashAt) return null;
      let splashes = false;
      return {
        wheels: true,
        start() {
          splashes = false;
        },
        afterLaw(car, wheelsBefore) {
          if (!splashes) splashes = simSplashes(splashAt, wheelsBefore, wheelPoints(car), car.v);
        },
        reject: (c) => (splashes && c.law.kind !== "hard_brake" ? "splashes_pedestrian" : null),
        settle(candidates) {
          if (!candidates.some((c) => !c.reject && c.law.kind !== "hard_brake"))
            for (const c of candidates)
              if (c.reject === "splashes_pedestrian") {
                c.reject = null;
                c.eligible = true;
              }
        },
      };
    },
  },

  state: {
    at: "driveways",
    run(snap, state) {
      if (snap.puddle_splash) {
        const h = snap.puddle_splash;
        const more = furtherPuddles(h, snap.puddles_ahead);
        state.puddle = {
          id: h.id,
          ...(h.starts_in_m > 0 ? { ahead_m: r1(h.starts_in_m) } : { under_car: true }),
          ...(h.kind === "pothole" ? { pothole_full_of_water: true } : { by_the_kerb: true }),
          right_of_lane_centre_m: laneOffset(h.lateral_m),
          width_m: h.width_m,
          depth_cm: h.depth_cm,
          people_within_splash_reach: h.people,
          splash_speed: r1(h.splash_mps),
          ...(h.room
            ? { room_in_lane: true, ...(h.detour ? { ease_to_m: laneOffset(h.shift_m) } : {}) }
            : { room_in_lane: false, go_through_at: r1(h.speed_mps) }),
          ...(more ? { more_ahead: more } : {}),
        };
      }
    },
  },
  outcome: {
    at: "ids",
    run(c, snap) {
      if (c.id === "ease_round_puddle" && snap.puddle_splash)
        return `clear, eases ${offsetText(snap.puddle_splash.shift_m)} inside the lane so that its wheels miss the puddle by the kerb`;
      return null;
    },
  },
  slowOutcome: {
    at: "lane",
    run: (c, snap) => wheelOutcome(c, snap.puddles_ahead, "puddle"),
  },
  clause: {
    at: "driveways",
    run: (snap) => (snap.puddle_splash ? puddleClause(snap.puddle_splash, snap.puddles_ahead) : null),
  },
  prompt: {
    at: "snowbanks",
    text: `- In the rain, watch for puddles by the kerb with people beside them (\`puddle\`). Never splash a pedestrian. When \`puddle.room_in_lane\` is true and \`ease_to_m\` is given, choose \`ease_round_puddle\` to move over inside the lane so that the wheels miss it. When \`room_in_lane\` is false, prefer a candidate whose \`end_speed\` is at or below \`car.target_speed\`. If driving through the puddle, slow to \`puddle.go_through_at\` or less before the wheels reach it. Never cross a lane line to avoid a puddle. A puddle with nobody near is just water.`,
  },

  // Traffic: ease left inside the lane where that takes the wheels out of a puddle with someone within
  // splash reach (not while off the middle of the lane for anything else, `busy` or `offset`, or while an
  // earlier move inside the lane, round a pothole say, is under way), and otherwise slow below its splash
  // speed, wherever in the lane it is going (`moves`: where each earlier move is heading).
  trafficLane: {
    at: "laneMoves",
    run(world, n, front, busy, dt, { offset, moves }) {
      const asks = world.puddles?.enabled && n.kind !== "bike" && !n.transit?.tram;
      if (!asks && !n.pdShift) return null;
      const pdBusy = busy || moves.some((m) => m.easing) || Math.abs(offset) > 0.05;
      const pd = asks
        ? npcPuddle(
            world,
            n,
            front,
            offset,
            pdBusy,
            moves.reduce((h, m) => h + m.aim - m.now, offset),
          )
        : null;
      if (!(pd || n.pdShift)) return null;
      const to = pd && !pdBusy ? pd.shift : 0;
      n.pdShift = (n.pdShift || 0) + Math.max(-NPC_SHIFT_MPS * dt, Math.min(NPC_SHIFT_MPS * dt, to - (n.pdShift || 0)));
      return { result: pd, shift: n.pdShift };
    },
  },
};
