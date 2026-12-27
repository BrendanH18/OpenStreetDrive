import { r1 } from "../../common.js";
import {
  DrivewayReversers,
  auditReversers,
  boxGap,
  needsReverserClearance,
  reverserBoxAt,
  reverserHidden,
  reverserNotice,
  reverserYield,
  reversingVehicle,
} from "../driveway-reversers.js";

const REVERSING_PHASE = {
  backing_out: "backing out toward the lane, across the sidewalk",
  backing_into_lane: "backing into the car's lane",
  stopped_in_lane: "stopped in the car's lane, about to drive off",
  returning_to_driveway: "driving forward back into the driveway",
};
const returning = (rv) => rv.phase === "returning_to_driveway";

// A car backing out of a driveway ahead (sim/driveway-reversers.js).
function reversingClause(r) {
  const w = Math.max(0, Math.round(r.bumper_to_stop_m ?? 0));
  if (returning(r)) {
    const lead = `Car \`${r.id}\` is ${REVERSING_PHASE[r.phase]} on the ${r.side}.`;
    if (!r.wait) return `${lead} Slow to ${r1(r.limit_mps)} m/s and leave at least ${r.min_pass_m} m of room.`;
    return `${lead} ${w < 2 ? "Hold still" : `Stop ${w} m ahead (\`yield_to_reversing\`)`} and wait until the lane is clear.`;
  }
  const lead = `Car \`${r.id}\` ahead, ${Math.round(r.gap_m)} m from where its way meets the car's, is ${REVERSING_PHASE[r.phase]} from a driveway on the ${r.side}${r.reverse_lights ? ", its reverse lights on" : ""}.`;
  if (r.wait)
    return `${lead} It is coming into the car's lane: give it room to finish. ${w < 2 ? "Hold still until it has driven off." : `Slow down and stop ${w} m ahead (\`yield_to_reversing\`), and stay stopped until it has driven off.`} Never squeeze past behind it.`;
  return `${lead} It may back out into the car's lane at any moment: slow to ${r1(r.limit_mps)} m/s, ready to stop (\`car.target_speed\` already does), and pass it no closer than ${r.min_pass_m} m.`;
}

export default {
  checkpoint(world) {
    if (world.driveways) world.driveways.world = world;
  },
  rulesStop: (snap) => snap.reversing_vehicle?.wait && snap.reversing_vehicle.bumper_to_stop_m < 1.5,
  legitimateStop: (snap) => snap?.reversing_vehicle?.wait && snap.reversing_vehicle.bumper_to_stop_m < 8,
  rulesCost: (c, snap) => (c.id === "yield_to_reversing" && snap.reversing_vehicle?.wait ? -6 : 0),
  cautious: (snap, eligible) =>
    snap.reversing_vehicle?.wait ? eligible.find((c) => c.id === "yield_to_reversing") : null,
  key: "driveways",
  view: () => import("../../render/driveway-reversers.js"),
  coach: {
    init: () => ({
      driveways: false,
      reversingConflicts: 0,
    }),
    seen: "driveways",
    events: {
      reversing_conflict(score, ev) {
        score.reversingConflicts++;
        score.incident(
          "reversing_conflict",
          ev.reason === "close_pass"
            ? "Squeezed past a car backing out of a driveway"
            : "Did not stop for a car backing out into the lane",
          { car: ev.with, clearance_m: ev.clearance_m },
        );
      },
    },
    reports: [
      {
        at: "end",
        order: 8,
        read: (score) => (score.driveways ? { reversing_conflicts: score.reversingConflicts } : {}),
      },
    ],
    deductions: [{ at: "safety", order: 5, counter: "reversingConflicts", weight: 20 }],
    tips: [
      {
        at: "afterMerge",
        order: 14,
        when: (score) => score.reversingConflicts,
        text: "Watch driveways for reversing lights. Slow down when a car is backing out ahead, and once it is coming into your lane, stop and give it room to finish; never try to squeeze past behind it.",
      },
    ],
  },
  notice: {
    at: "beforeLeftOnRed",
    order: 2,
    duration: 2500,
    read: (world, autopilot) =>
      world.driveways.enabled ? reverserNotice(autopilot.enabled ? autopilot.snap : null, world) : null,
    style: (line) => (line.wait ? "safety" : ""),
  },
  eventBadges: {
    reversing_conflict: (event) =>
      event.reason === "close_pass" ? "SQUEEZED PAST A CAR BACKING OUT" : "DID NOT STOP FOR A CAR BACKING OUT",
  },
  perceptionLine(snap) {
    const rv = snap.reversing_vehicle;
    if (!rv) return null;
    const action = returning(rv) ? "Car returning to driveway" : "Car backing out";
    const advice = rv.wait
      ? `give it room${rv.bumper_to_stop_m > 0.5 ? `, stop in ${Math.round(rv.bumper_to_stop_m)} m` : ""}`
      : `slow to ${Math.round(rv.limit_mps * 3.6)} km/h`;
    return { order: 21, label: "Driveway", text: `${action} ${Math.round(rv.gap_m)} m ahead: ${advice}` };
  },
  perceptionRejections: {
    passes_reversing_vehicle_too_close: "Car manoeuvring at driveway",
  },
  seen: "drivewaysSeen",
  calls: "drivewayCalls",
  build: (world, options) => new DrivewayReversers(world, options),
  obstacles: (world, x, y, r) => (world.driveways?.cars.length ? world.driveways.near(x, y, r) : null),
  obstacle: {
    test: (o) => !!o.reverser,
    traffic: true,
    predict: reverserBoxAt,
    visible: (world, observer, o) => !(world.hazards && reverserHidden(world, observer, o)),
  },
  stepAfterTraffic(world, fleet, dt) {
    if (world.driveways?.enabled) world.driveways.step(dt, fleet);
  },
  audit: {
    at: "driveways",
    run(world) {
      if (world.driveways.enabled) auditReversers(world);
    },
  },
  metric: {
    at: "driveways",
    name: "reversing_conflicts",
    failure: "squeezed past or failed to stop for a car backing out",
    label: "Squeezed past or failed to stop for a car backing out of a driveway",
    category: "observation",
  },
  sense: {
    at: "driveways",
    run(world, snap, { p, frontS, lane }) {
      if (world.driveways?.enabled)
        snap.reversing_vehicle = world.driveways.cars.length ? reversingVehicle(world, p, frontS, lane) : null;
    },
  },
  limit: {
    at: "driveways",
    run(snap) {
      if (snap.reversing_vehicle?.limit_mps != null)
        snap.limit = Math.min(snap.limit, snap.reversing_vehicle.limit_mps);
    },
  },
  target: {
    at: "driveways",
    run(snap, v, reasons, { decel, holdSpeed }) {
      const rv = snap.reversing_vehicle;
      if (rv?.wait) {
        const vr = holdSpeed(rv.bumper_to_stop_m, decel);
        if (vr < v) {
          v = vr;
          reasons.push(returning(rv) ? "car returning to a driveway" : "car backing out of a driveway");
        }
      } else if (rv?.limit_mps != null && rv.limit_mps <= v + 0.05)
        reasons.push(returning(rv) ? "car returning to a driveway" : "car backing out ahead");
      return v;
    },
  },
  hazard: { at: "driveways", run: (snap) => (snap.reversing_vehicle ? "reversing vehicle" : null) },
  candidates: {
    at: "driveways",
    run({ snap, laneUntil, inLane, approach, stopAt, FRONT }, out) {
      const rv = snap.reversing_vehicle;
      if (rv && (!rv.wait || rv.bumper_to_stop_m > 0.3)) {
        out.push({
          id: "yield_to_reversing",
          laneUntil,
          law: inLane({
            kind: "lane",
            vTarget: Math.min(approach, rv.limit_mps ?? approach),
            ...(rv.wait ? { stopAtRoute: stopAt(rv.stop_s_route - FRONT - 0.5) } : {}),
          }),
          steer: "hold lane",
          speed: returning(rv)
            ? rv.wait
              ? "stop until the car clears the lane"
              : "slow down and give the car room to return"
            : rv.wait
              ? "stop and give the car backing out room to finish"
              : "slow down, ready to stop for the car backing out",
        });
      }
    },
  },
  sim: {
    at: "driveways",
    run(_world, snap) {
      const rv = snap.reversing_vehicle;
      if (!rv) return null;
      const stop = rv.wait ? rv.stop_s_route : null;
      const clearance = rv.min_pass_m ?? null;
      let close = false;
      return {
        start() {
          close = false;
        },
        along(s, front) {
          if (stop !== null && s + front > stop + 1) close = true;
        },
        near(car, box, obstacle, predicted) {
          if (clearance !== null && needsReverserClearance(obstacle) && car.v > 1 && boxGap(box, predicted) < clearance)
            close = true;
        },
        reject(c) {
          return close && c.law.kind !== "hard_brake" ? "passes_reversing_vehicle_too_close" : null;
        },
      };
    },
  },
  state: {
    at: "driveways",
    run(snap, state) {
      if (snap.reversing_vehicle) {
        const r = snap.reversing_vehicle;
        state.reversing_vehicle = {
          id: r.id,
          [returning(r) ? "returning_to" : "backing_out_of"]: `a driveway on the ${r.side}`,
          reverse_lights: r.reverse_lights,
          now: REVERSING_PHASE[r.phase],
          gap_m: r1(r.gap_m),
          ...(r.wait ? { yield: true, wait_in_m: r1(Math.max(0, r.bumper_to_stop_m)) } : { slow_to: r1(r.limit_mps) }),
          min_passing_distance_m: r.min_pass_m,
        };
      }
    },
  },
  outcome: {
    at: "ids",
    run(c, snap, stopOutcome) {
      const rv = snap.reversing_vehicle;
      if (c.id !== "yield_to_reversing" || !rv) return null;
      const action = returning(rv) ? "returning to the driveway" : "backing out";
      return rv.wait
        ? stopOutcome(c, rv.bumper_to_stop_m, `the wait point for the car ${action}`)
        : `clear, slows for the car ${action}`;
    },
  },
  clause: { at: "driveways", run: (snap) => (snap.reversing_vehicle ? reversingClause(snap.reversing_vehicle) : null) },
  motion: (snap) => snap.reversing_vehicle?.wait,
  holdStill: {
    at: "driveways",
    run(snap) {
      const rv = snap.reversing_vehicle;
      if (!rv?.wait) return "";
      return returning(rv)
        ? ", when waiting for a car to clear the lane as it returns to a driveway (`reversing_vehicle.wait_in_m` under 2)"
        : ", when a car backing out of a driveway is coming into the car's lane and the car has reached the point where it stops for it (`reversing_vehicle.wait_in_m` under 2)";
    },
  },
  prompt: {
    at: "driveways",
    text: `- Watch driveways for reversing lights (\`reversing_vehicle\`). While a car backs out toward the car's lane, slow to \`reversing_vehicle.slow_to\`, ready to stop, and pass it no closer than \`reversing_vehicle.min_passing_distance_m\`. Choose \`yield_to_reversing\` when \`situation\` says it is coming into the car's lane: stop short of it and keep the car stopped until it has driven off. Never squeeze past behind it.`,
  },
  trafficYield(world, n, front) {
    const rv = world.driveways?.cars.length && !n.transit?.tram ? reverserYield(world, n, front) : null;
    return rv ? { hold: rv.hold, limit: rv.limit, canStop: true } : null;
  },
};
