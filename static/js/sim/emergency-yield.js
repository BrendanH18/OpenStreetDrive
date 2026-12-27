// The car giving way to an emergency vehicle (sim/emergency.js), as it senses it: the sensing side of the
// emergency record (sim/features/emergency.js), `snap.emergency` and `snap.emergency_ahead`.

import { wrap } from "./world.js";
import { hooks } from "./features/index.js";
import { applyLaw } from "./controller.js";
import { obbOverlap } from "./collision.js";
import {
  CALL_M,
  EMERGENCY_NAMES,
  EV_BOX_M,
  EV_PULLED_M,
  FOLLOW_M,
  IN_WAY_M,
  closestOnPath,
  emergencyLead,
  kerbCars,
  parkedRoom,
  isEmergency,
  isJunction,
  nearestCall,
  pullOverOffset,
} from "./emergency.js";

// (where a registered feature has the car stop short of, pulling over: a one-car corridor between
// snowbanks, say)
const EV_STOP = hooks("evStop");

// Giving way to an emergency vehicle (sim/emergency.js) calling on the car: it hears the siren
// within 100 m whether or not it can see the vehicle. When the call comes it picks where to stop:
// its stopping distance braking at 1.5 m/s^2 (at least 8 m on, leaving room to steer over even from
// rest, and 12 m more for each lane it crosses into the curb lane; chosen again from where it is if it
// could no longer stop there even braking at 6 m/s^2), or short of the next junction (2.5 m short
// of the crossing street, or of the stop line) if it can stop there braking at up to 3.5 m/s^2,
// else past it, leaving 8 m to finish steering once its rear clears the junction. It pulls over
// to the right as it stops (across into the curb lane where there are several, as far as the stop
// leaves room to change lanes, then into an empty parking lane beside it, see pullOverOffset)
// and waits there until the vehicle has gone by. If the vehicle is stuck behind the car for 3 s,
// going its way, the car drives on ahead of it instead. Once one has gone by, the car stays 150 m behind it.
export const EV_STOP_DECEL = 1.5;
const EV_FIRM_DECEL = 3.5;
const EV_SHORT_M = 2.5;
const ALONGSIDE_M = 4; // an emergency vehicle this close beside the car, going round it
const EV_STEER_M = 8;
const EV_LATE_S = 1; // a pull-over not begun this long after it was planned has started late
// More room to stop in for each lane it crosses into the curb lane to pull over: the sharpest lane change
// offered (MIN_CHANGE_M, brain/candidates.js). With 8 m in all, a car crossing from the inner lane of
// West Broadway reached its stop at an angle, short of the curb lane's middle, and one standing in the
// left lane of three on 11 Avenue SW (Calgary) stood across the middle one, in a fire truck's way.
const EV_CROSS_M = 12;
const EV_CLEAR_MPS = 10 / 3.6; // keep moving slowly enough to yield while finishing the lateral move
const EV_HARD_DECEL = 6;
// Turning across the path of one coming the other way to clear a junction, the car gets across at up to this speed
// (the least its call lets it drive at), speeding up at this rate, and needs this long to spare before it comes.
const EV_TURN_MPS = 2;
const EV_TURN_ACCEL = 1.5;
const EV_TURN_MARGIN_S = 2;
// Below this and not speeding up, a car on its way across is held to a crawl (by a queue in the street it turns into,
// say): it gets across no faster than it is going, not at EV_TURN_MPS as its decision to clear the junction counted on.
const EV_CRAWL_MPS = EV_TURN_MPS / 2;
const EV_OVERSHOOT_M = 1.5; // how far a short stop overshoots
// (standing still this far or more short of its stop, the car pulls over from where it is: see parkedReach)
const STILL_MPS = 0.3;
const STILL_RUN_M = 0.3;

const PARKED_STEP_M = 0.05;
const PARKED_MARGIN_M = 0.3;
const PARKED_HORIZON_S = 3;
const PARKED_DT = 0.1;

// Compare steering laws from the same pose, against the same parked bodies. A corner of
// the car can swing into their clearance margin even when its final position fits.
function pullOverSweep(world, p, run, center, vMax, laneWidth = Infinity) {
  const { ego, route } = world;
  const reach = Math.max(0, run) + ego.spec.length + 2 * Math.max(0, ego.v) * PARKED_HORIZON_S;
  const kerb = kerbCars(world, ego.x, ego.y, reach + 6).filter((c) => typeof c?.obb === "function");
  const stayInLane = Number.isFinite(laneWidth);
  const boxes = kerb.map((c) => c.obb());
  const sweep = (offset, tight, dt, seconds = PARKED_HORIZON_S) => {
    const car = ego.clone();
    const law = {
      kind: "lane",
      offset: center + offset,
      vTarget: Math.max(0, vMax),
      s0: p.s,
      stopAt: Math.max(0, run) - 0.5,
      stopDecel: EV_STOP_DECEL,
      ...(tight ? { steerAtStop: true } : {}),
    };
    let q = p;
    for (let k = 1; k <= Math.round(seconds / dt); k++) {
      applyLaw(car, law, route, q.s, dt, world);
      q = route.project(car.x, car.y, q.index);
      if (stayInLane) {
        for (const [x, y] of car.corners()) {
          const corner = route.project(x, y, q.index);
          if (Math.abs(corner.lateral + route.frameMove(p.s, corner.s) - center) > laneWidth / 2) return null;
        }
      }
      if (boxes.length) {
        const box = car.obb();
        if (boxes.some((b) => obbOverlap(box, b, PARKED_MARGIN_M))) return null;
      }
    }
    return { car, lateral: q.lateral + route.frameMove(p.s, q.s) - center };
  };
  return { sweep, open: !boxes.length && !stayInLane };
}

// How far right of its lane's centre the car can pull over beside parked cars in the
// run to its stop. A pedestrian hold can also require staying within this lane.
export function parkedReach(
  world,
  want,
  run,
  { center = 0, tight = false, vMax = EV_CLEAR_MPS, laneTarget = want, laneWidth = Infinity, beyond = null } = {},
) {
  const { ego, route } = world;
  if (!route || !Number.isFinite(want) || !Number.isFinite(run)) return want;
  const p = route.project(ego.x, ego.y, route.hint);
  if (!p || !Number.isFinite(p.s)) return want;
  const { sweep, open } = pullOverSweep(world, p, run, center, vMax, laneWidth);
  if (open) return want;
  const stayInLane = Number.isFinite(laneWidth);
  // Match the candidates' clearance check. Steering reverses quickly in a short stop,
  // so check the lane and compare final axle positions at the drive's 60 Hz.
  const clear = (offset) =>
    sweep(offset, tight, stayInLane ? 1 / 60 : PARKED_DT) &&
    (beyond === null || sweep(offset, tight, 1 / 60)?.lateral > beyond);
  const here = p.lateral - center;
  // Try the exact kerb limit first. Keep the audit's grid anchored at the lane target.
  // In a short run between lane lines, a 5 cm step can skip the last reachable centimetres.
  if (want < laneTarget && clear(want)) return want;
  const step = stayInLane ? 0.01 : PARKED_STEP_M;
  const lower = Math.max(Math.max(0, here) - 1e-9, beyond ?? -Infinity);
  for (let offset = laneTarget; offset > lower; offset -= step) {
    if (offset <= want && clear(offset)) return offset;
  }
  return Math.max(0, Math.min(want, here));
}

// A rounded right turn can use up the steering room after a junction. Ordinary
// pursuit then straightens early and leaves the rear axle short of the target.
// Check both paths through the stop at 60 Hz and the candidate's usual 3 s sweep.
function finishRightTurn(world, p, run, center, offset, vMax) {
  const { sweep } = pullOverSweep(world, p, run, center, vMax);
  const stopped = (tight) => {
    const car = sweep(offset, tight, 1 / 60, run / vMax + PARKED_HORIZON_S)?.car;
    return car?.v === 0 ? world.map.nearestLane(car.x, car.y, car.psi) : null;
  };
  const ordinary = stopped(false);
  if (!ordinary || ordinary.lateral >= EV_PULLED_M || !sweep(offset, true, PARKED_DT)) return false;
  const tight = stopped(true);
  return tight?.lane === ordinary.lane && tight.lateral >= EV_PULLED_M;
}

// How far right of its lane's centre a car held short has to be for a lane change to count as begun: past the 0.3 m
// a pull-over within the lane aims at.
const HELD_CROSSING_M = 0.5;

// The furthest lane right (by index) a run of `run` m to the stop leaves room to change into: EV_STEER_M to steer
// over and EV_CROSS_M for each lane crossed.
const laneReach = (lane, run) => lane.index + Math.floor(Math.max(0, run - EV_STEER_M) / EV_CROSS_M);

// An emergency vehicle calling on the car to give way (see EV_STOP_DECEL), or null: which one
// (`kind`), where it comes from relative to the car, how far away it is and when it gets to the
// car, whether the car can see it, and where the car stops (`stop_s_route`, front bumper) and how
// far right of its lane's centre it pulls over (`offset_m`); `clearing` when that is past a
// junction, and `lead` (no stop) when the vehicle is stuck behind the car. The stop is chosen once
// per call and remembered in `world.evYield`. `hold`: where the car's front must stop short of
// something standing in its way (a pedestrian in the road, a child after a ball, say), on its route,
// or null. Held short of its stop, the car pulls over within the room it has (`held`, `steer_at_stop`):
// on to its stop it would run into what holds it, and every forward simulation of the pull-over failed.
export function emergencyYield(world, p, frontS, lane, visible, intersection = null, executing = null, hold = null) {
  const { ego, route, map } = world;
  const evs = world.npcs.filter(isEmergency);
  if (!evs.length) {
    world.evYield = null;
    return null;
  }
  // where the car is and will be over the next 20 m, along its route
  const mid = ego.spec.length / 2 - ego.spec.rearOverhang;
  const pts = [0, 10, 20].map((d) => route.offsetPointAt(Math.min(route.length, p.s + mid + d), lane.center));
  pts[0] = [ego.x + Math.cos(ego.psi) * mid, ego.y + Math.sin(ego.psi) * mid];
  // Keep the obligation while the physical approach still leads into the siren's path.
  // A rounded route corner can already turn away while the car has not begun turning.
  for (const d of [10, 20]) pts.push([pts[0][0] + Math.cos(ego.psi) * d, pts[0][1] + Math.sin(ego.psi) * d]);
  const call = nearestCall(ego, evs, pts);
  if (!call) {
    world.evYield = null;
    return null;
  }
  const ev = call.ev;
  let plan = world.evYield;
  const v = Math.max(0, ego.v);
  // (a decision to wait for this vehicle, taken back from clearing the junction, outlasts a new plan: see `waits`)
  const withdrawn = plan?.id === ev.id && !!plan.withdrawn;
  // (and again if the car could no longer stop there, or within the 1.5 m a short stop overshoots,
  // even braking hard, having been slow to start)
  // (well past it is handled below)
  if (
    !plan ||
    plan.id !== ev.id ||
    plan.route !== route ||
    (frontS <= plan.stop + EV_OVERSHOOT_M && (plan.stop + EV_OVERSHOOT_M - frontS) * 2 * EV_HARD_DECEL < v * v)
  ) {
    const crossing = lane.shift ? 0 : Math.max(0, lane.lanes - 1 - lane.index) * EV_CROSS_M;
    let stop = frontS + Math.max(EV_STEER_M + crossing, (v * v) / (2 * EV_STOP_DECEL)),
      clearing = false;
    // junctions along the route from here to there: stop short of the first, or clear it
    // (from the street before this one: the car may still be in the junction it has just come through)
    // (where each node is along the polyline, not the summed edge lengths, which run metres ahead of it
    // past rounded corners: Route.laneEdgeStarts)
    const starts = route.laneEdgeStarts();
    for (let i = Math.max(0, route.laneEdgeAt(p.s) - 1); i < route.edges.length - 1; i++) {
      const e = map.edges.get(route.edges[i]),
        sNode = starts[i + 1];
      if (sNode - frontS > stop - frontS + 40) break;
      if (!isJunction(map, e.to)) continue;
      const half = map.crossingHalfWidth(e.id),
        line = route.controls.find((c) => c.edge === e.id);
      // (out of the box round its node, as the audit measures entering it)
      const short = Math.min(sNode - half - EV_SHORT_M, sNode - EV_BOX_M - 0.5, line ? line.sRoute - 0.5 : Infinity);
      const clear = sNode + half + ego.spec.length + 1 + EV_STEER_M;
      // At or past that stop but still out of the junction (the crossing street and the box), slow enough
      // to stop within the 1.5 m a short stop overshoots: stopped at its line or a little over it, or crept
      // past a stop sign's line to look. It is short of the junction, not in it, and stops there: not on
      // over its line (the audit takes holding a line stop as yielding, and moving on over the line as
      // giving that up), over a signal's line where it is, and over a stop sign's line using what room
      // there is up to the junction, and up to where it would wait to look, to pull over. Moving off
      // through a light that is not red, it is on its way through: it clears the junction, as below.
      // A rounded turn can pass well to one side of the node. The route still locates the crossing
      // street, but entry into the box depends on the physical front bumper's distance to the node.
      const [fx, fy] = ego.front,
        node = map.nodes.get(e.to),
        toBox = Math.hypot(fx - node.x, fy - node.y) - EV_BOX_M - 0.5;
      const inside = Math.min(sNode - half, sNode - EV_BOX_M - 0.5, frontS + toBox),
        halt = (v * v) / (2 * EV_FIRM_DECEL);
      const through =
        line?.control?.type === "signal" &&
        v > 0.5 &&
        intersection?.id === line.control.id &&
        intersection.signal !== "red";
      if (frontS > short && frontS + halt <= sNode - half && halt <= toBox && halt <= EV_OVERSHOOT_M && !through) {
        const over = !!line && frontS > line.sRoute;
        const room =
          over && line.control?.type === "signal"
            ? frontS
            : Math.min(stop, inside, line ? line.sPeek : Infinity, line && !over ? line.sRoute - 0.5 : Infinity);
        stop = Math.max(frontS + halt, room);
        break;
      }
      if (frontS > short && frontS < clear) {
        stop = Math.max(stop, clear);
        clearing = true;
        continue;
      }
      if (short >= stop || short < frontS) continue;
      if (short - frontS >= (v * v) / (2 * EV_FIRM_DECEL)) stop = Math.max(frontS + 0.3, short);
      else {
        stop = Math.max(stop, clear);
        clearing = true;
      }
      break;
    }
    // Finish steering after a corner, while remaining short of where a registered feature has the car keep
    // out (a one-car corridor between snowbanks, say, whose approach detour is no place to stop while
    // pulling right).
    for (const keepShort of EV_STOP) stop = keepShort(world, route, frontS, v, stop, EV_FIRM_DECEL);
    stop = Math.min(stop, route.length - 1);
    // (the furthest lane right the stop leaves room to change into: the curb lane, or short of a junction
    // perhaps only the one it is in)
    const reach = laneReach(lane, stop - frontS);
    plan = world.evYield = {
      id: ev.id,
      route,
      stop,
      speed: v,
      since: world.t,
      tight: stop - frontS < EV_STEER_M - 1e-6,
      clearing,
      reach,
      ...(withdrawn ? { withdrawn } : {}),
    };
  }
  // Waiting in a junction to turn across the path of one coming the other way (at a left turn's wait point,
  // say), clearing the junction would take the car across the vehicle's path in front of it: on Kitsilano city
  // snow, seed 1, s1-12 (West 4th Avenue), a car stopped at its wait point turned left in front of a fire truck
  // 40 m out to clear the junction, and they collided. Unless it has time to get across before the vehicle comes
  // (at the crawl its call holds it to, with EV_TURN_MARGIN_S to spare), still short of the vehicle's way and slow
  // enough to stop within what a short stop overshoots, it stops where it is instead, on its own side of the street,
  // and turns once the vehicle has gone by (`waits`, kept for the call). With time to spare it clears the junction,
  // as before, and keeps to that while it moves (`across`): one 100 m out, 10 s away, leaves a car crawling to its
  // turn time to get across (Kitsilano city snow s1-7). Standing still, it is going nowhere: held there (by
  // oncoming traffic, say) it checks again. On its way across it checks again only when it is held, and then only to
  // take the decision back: by a pedestrian in its path short of getting its body past the vehicle's path (it would
  // stand in the vehicle's way: no time is enough), or to a crawl (EV_CRAWL_MPS, not speeding up), with less than
  // half the margin left at the speed it is held to. Committed to clearing and held short by a pedestrian on the far
  // crosswalk, a car used to drive on and stand across a fire truck's lane, and the truck stood behind it until it
  // stood down. Taken back, the decision stays taken back for the call (`withdrawn`): the car is not told again to
  // clear the junction in front of that vehicle, so it cannot go back and forth between the two.
  // (still from the side it was called from: turning, the car's own bearing on the vehicle swings round to its side)
  if (plan.clearing && (call.relation === "ahead" || plan.across)) {
    const moving = !!plan.across && v >= STILL_MPS,
      crawl = moving && v < EV_CRAWL_MPS && ego.a <= 0,
      heldShort = Number.isFinite(hold) && hold < plan.stop;
    if (!moving || crawl || heldShort) {
      const halt = (v * v) / (2 * EV_FIRM_DECEL);
      const crossAt = halt <= EV_OVERSHOOT_M ? crossesPath(ev, ego, route, frontS, plan.stop, lane.center) : null;
      const evWidth = (ev.spec || ego.spec).width;
      if (crossAt !== null && frontS + halt <= crossAt - (evWidth + ego.spec.width) / 2) {
        // (where its front has to get to for its rear to be past the vehicle's path)
        const past = crossAt + evWidth / 2 + ego.spec.length;
        const need =
          plan.withdrawn || (heldShort && hold < past)
            ? Infinity
            : crawl
              ? (past - frontS) / v + EV_TURN_MARGIN_S / 2
              : moving
                ? 0
                : turnTime(v, past - frontS) + EV_TURN_MARGIN_S;
        if (call.eta_s < need)
          Object.assign(plan, { stop: frontS + halt, clearing: false, tight: true, waits: true, withdrawn: true });
        else plan.across = true;
      }
    }
  }
  // A pull-over still not begun a second after it was planned (its forward simulations kept rejecting it,
  // say), with less than half the steering distance left, finishes its move within the stop, as one
  // planned short does. With more room the ordinary pursuit still gets over (Kitsilano city rain s1-9,
  // begun 6.2 m short), and the shorter one can swing the car's nose into the parked cars' margin; with
  // less it stops short (06:30 s1-4 on Vine Street, begun 3.6 m short: 0.17 m over). Dropping a pull-over
  // for a moment does not make it a late start.
  const pulling = executing?.candidate?.id === "pull_over";
  if (pulling) plan.begun = true;
  if (!plan.tight && !plan.begun && world.t - plan.since >= EV_LATE_S && plan.stop - frontS < EV_STEER_M / 2)
    plan.tight = true;
  // well past the stop (overshot it, beyond what a short stop overshoots): stop where the car can,
  // braking firmly
  if (frontS > plan.stop + EV_OVERSHOOT_M)
    plan.stop = Math.min(route.length - 1, frontS + (v > 0.3 ? (v * v) / (2 * EV_FIRM_DECEL) : 0));
  // The physical call owns drive-on authorization, including whether the car yielded first.
  // A vehicle drawing alongside can turn across the car's nose even after authorizing it
  // to drive on. From rest, starting a pull-over can also swing the tail into one passing
  // from behind. Hold the car where it is until the vehicle clears it.
  const lead = emergencyLead(world, ev);
  const at0 = ego.toLocal(ev.x, ev.y),
    evSpec = ev.spec || ego.spec;
  const alongside =
    at0.ahead + evSpec.length - evSpec.rearOverhang > -ego.spec.rearOverhang &&
    at0.ahead - evSpec.rearOverhang < ego.spec.length - ego.spec.rearOverhang &&
    Math.abs(at0.right) < ALONGSIDE_M;
  if (alongside && (lead || (ego.v === 0 && call.relation === "behind"))) {
    return {
      id: ev.id,
      kind: EMERGENCY_NAMES[ev.kind] || ev.kind,
      from: call.relation,
      distance_m: call.distance_m,
      eta_s: call.eta_s,
      seen: visible.includes(ev),
      stop_s_route: frontS,
      bumper_to_stop_m: 0,
      offset_m: 0,
      steer_at_stop: false,
      max_speed_mps: EV_CLEAR_MPS,
      clearing: false,
      lead: false,
      alongside: true,
    };
  }
  // (held short of it: the plan stays, for once the way is clear)
  const held = Number.isFinite(hold) && hold < plan.stop,
    stop = held ? Math.max(frontS, hold) : plan.stop;
  // Let go with less than half the steering distance left to its stop (the child has crossed, say), it finishes its
  // move as it stops, as a pull-over begun late does: beside cars at the kerb it then aims at the reach the audit
  // asks of it for the run it has left (sim/emergency-audit.js), and gets there.
  if (held) plan.heldShort = true;
  else if (plan.heldShort) {
    plan.heldShort = false;
    plan.heldLane = null;
    if (plan.stop - frontS < EV_STEER_M / 2) plan.tight = true;
  }
  // pulled over: into the parking lane where nothing is parked (nor waiting to pull out) from 10 m
  // behind the stop to 5 m on
  const middle = Math.max(0, stop - ego.spec.length / 2),
    i = route.laneEdgeAt(middle),
    e = map.edges.get(route.edges[i]);
  const at = route.pointAt(stop),
    h = route.headingAt(stop);
  const free = !kerbCars(world, at[0], at[1], 20).some((c) => {
    const ahead = (c.x - at[0]) * Math.cos(h) + (c.y - at[1]) * Math.sin(h),
      right = (c.x - at[0]) * Math.sin(h) - (c.y - at[1]) * Math.cos(h);
    return (
      ahead > -10 - ego.spec.length &&
      ahead < 5 &&
      right - lane.center - (lane.shift ? 0 : Math.max(0, lane.lanes - 1 - lane.index) * e.lane_width) > 1
    );
  });
  // (from a lane further out, across into the curb lane and over in it, as far as the stop leaves room for
  // the lane changes; else over in the furthest lane it can reach. Held short of the stop, as far as the run the
  // pedestrian leaves has room for: a lane change aimed at the curb lane in the 5 m a child left stopped the car
  // turned toward the kerb, astride the lane line. Worked out when the hold is taken up or moves, and kept while it
  // stays where it is, as the call's reach is: the run shrinks as the car moves up. Once the car is on its way across
  // (further right of its lane's centre than a pull-over within the lane takes it), a hold never takes back the reach
  // it was crossing to, from the call or an earlier hold)
  if (held && (!plan.heldLane || Math.abs(plan.heldLane.stop - stop) > STILL_RUN_M)) {
    const reach = laneReach(lane, stop - frontS),
      before = plan.heldLane ? plan.heldLane.reach : (plan.reach ?? Infinity);
    plan.heldLane = { stop, reach: p.lateral - lane.center > HELD_CROSSING_M ? Math.max(reach, before) : reach };
  }
  const furthest = Math.min(lane.lanes - 1, plan.reach ?? Infinity, held ? plan.heldLane.reach : Infinity);
  const cross = lane.shift ? 0 : Math.max(0, furthest - lane.index);
  const across = cross * e.lane_width,
    curb = lane.shift || lane.index + cross >= lane.lanes - 1;
  const laneTarget = across + pullOverOffset(e, e.lanes - 1, ego.spec.width, curb && !lane.shift && free);
  let offset = laneTarget;
  // (beside cars parked close to a narrow lane's line, only as far over as they leave room: sim/emergency.js)
  if (plan.waits) offset = 0;
  else if (!free && !across) {
    const mid = route.offsetPointAt(middle, lane.center);
    offset = Math.max(0, Math.min(offset, parkedRoom(world, mid[0], mid[1], h, ego.spec)));
  }
  // Braking for a line or a queue can slow the car faster than planned. Keep that
  // speed reduction for the rest of the pull-over so it cannot accelerate back
  // to the old approach speed when the way clears.
  const startSpeed = plan.speed ?? v;
  const scheduled = startSpeed - EV_STOP_DECEL * Math.max(0, world.t - (plan.since ?? world.t));
  if (v < scheduled) plan.earlySpeedDrop = Math.max(plan.earlySpeedDrop ?? 0, scheduled - v);
  const maxSpeed = Math.min(Math.max(2, startSpeed), Math.max(EV_CLEAR_MPS, scheduled - (plan.earlySpeedDrop ?? 0)));
  // Recheck the reach as the car rolls up to a pedestrian. Steering to the same offset in the shrinking run
  // can swing a corner into a parked car's margin and rule out the pull-over. Also recheck when the car stands
  // still short of its stop or the stop moves. On Kitsilano city s1-3 a cap for a 4 m run to a child kept the
  // car 0.1 m over for the 5 m it then had to its own stop, too little to yield.
  const run = Math.max(0, stop - frontS);
  if (!lead && !across && !plan.waits) {
    const turning = plan.parked?.retry && pulling;
    const shorter =
      (held || turning || Math.abs(ego.v) < STILL_MPS) &&
      run > STILL_RUN_M &&
      run < (plan.parked?.run ?? 0) - STILL_RUN_M;
    if (!plan.parked || shorter || plan.parked.held !== held || Math.abs(plan.parked.stop - stop) > STILL_RUN_M) {
      const vMax = Math.min(Math.max(2, plan.speed ?? v), Math.max(EV_CLEAR_MPS, plan.speed ?? v));
      let reach = parkedReach(world, offset, run, {
        center: lane.center,
        tight: !!plan.tight || held,
        vMax,
        laneTarget,
        laneWidth: held && !curb ? e.lane_width : Infinity,
      });
      // Tight steering can swing the nose into a parked car's margin. If ordinary pursuit
      // also falls short, start the turn tight and try easing off once the car has moved.
      let retry = false;
      if (plan.tight && !held && (turning || (!plan.begun && run >= EV_STEER_M / 2)) && reach < offset - 1e-9) {
        const startTight = !turning && reach > p.lateral - lane.center && reach < EV_PULLED_M && offset > EV_PULLED_M;
        const beyond = startTight ? EV_PULLED_M : reach;
        const smooth = parkedReach(world, offset, run, { center: lane.center, vMax, laneTarget, beyond });
        if (smooth > reach) {
          reach = smooth;
          plan.tight = false;
        } else retry = startTight;
      }
      plan.parked = { run, stop, held, cap: reach < offset - 1e-9 ? reach : Infinity, retry };
    }
    offset = Math.min(offset, plan.parked.cap);
    // Recheck once if the last steering distance includes a right turn. Measure
    // the turn up to the rear axle's stop, not where the front bumper stops.
    const pursuing = pulling && !lane.shift && !executing.law?.detour && !executing.law?.steerAtStop;
    const finishing = plan.parked.run >= EV_STEER_M && run < EV_STEER_M && run > 0;
    if (plan.clearing && !held && !plan.tight && pursuing && finishing && offset >= EV_PULLED_M) {
      const end = p.s + run;
      if (map.classifyTurn(wrap(route.headingAt(end) - route.headingAt(end - EV_STEER_M))) === "right") {
        plan.parked.run = run;
        plan.tight = finishRightTurn(world, p, run, lane.center, offset, maxSpeed);
      }
    }
  }
  return {
    id: ev.id,
    kind: EMERGENCY_NAMES[ev.kind] || ev.kind,
    from: call.relation,
    distance_m: call.distance_m,
    eta_s: call.eta_s,
    seen: visible.includes(ev),
    stop_s_route: lead ? null : stop,
    bumper_to_stop_m: lead ? null : stop - frontS,
    offset_m: lead ? 0 : offset,
    steer_at_stop: !!plan.tight || held,
    ...(held && !lead ? { held: true } : {}),
    ...(plan.waits && !lead ? { waits: true } : {}),
    // Leave room to crawl forward and steer even when the call found the car stopped.
    max_speed_mps: maxSpeed,
    clearing: plan.clearing,
    lead,
  };
}

// Seconds for the car to cover `distance` turning across a junction at EV_TURN_MPS, speeding up to it from `v`.
function turnTime(v, distance) {
  const v0 = Math.min(Math.max(0, v), EV_TURN_MPS),
    t1 = (EV_TURN_MPS - v0) / EV_TURN_ACCEL,
    d1 = ((v0 + EV_TURN_MPS) / 2) * t1;
  return d1 >= distance
    ? (Math.sqrt(v0 * v0 + 2 * EV_TURN_ACCEL * distance) - v0) / EV_TURN_ACCEL
    : t1 + (distance - d1) / EV_TURN_MPS;
}

// Where the car's front, along its route (at `center`) from `frontS` to `toS`, first crosses the line of emergency
// vehicle `ev`'s path ahead of its front, from the side the car's front is on now; or null if it does not.
function crossesPath(ev, ego, route, frontS, toS, center) {
  const path = ev.path;
  if (!path?.pts || !ev.spec) return null;
  const from = path.s + ev.spec.length - ev.spec.rearOverhang,
    to = Math.min(path.length, path.s + CALL_M + 20);
  if (!(from < to)) return null;
  const on = (x, y) => {
    const q = closestOnPath(path, x, y, from, to);
    return q && q.s > from + 1e-6 && q.s < to - 1e-6 ? q : null;
  };
  const FRONT = ego.spec.length - ego.spec.rearOverhang;
  const here = on(ego.x + Math.cos(ego.psi) * FRONT, ego.y + Math.sin(ego.psi) * FRONT);
  if (!here || here.distance > IN_WAY_M) return null;
  const side = Math.sign(here.lateral);
  for (let s = frontS; s <= Math.min(toS, route.length); s += 0.5) {
    const q = on(...route.offsetPointAt(s, center));
    if (q && q.distance <= IN_WAY_M && Math.sign(q.lateral) !== side) return s;
  }
  return null;
}

// An emergency vehicle with its siren on ahead of the car, going its way along its route, within
// FOLLOW_M (one it has let go by): the car drops back that far.
export function emergencyAhead(world, p, frontS) {
  const { route } = world;
  let best = null;
  for (const ev of world.npcs) {
    if (!isEmergency(ev) || Math.hypot(ev.x - world.ego.x, ev.y - world.ego.y) > FOLLOW_M + 20) continue;
    const q = route.project(ev.x, ev.y, p.index);
    // (anywhere across the street: it drives along its middle)
    if (!q || q.distance > IN_WAY_M || Math.abs(wrap(ev.psi - q.heading)) > Math.PI / 4) continue;
    const gap = q.s - ev.spec.rearOverhang - frontS;
    if (gap < -1 || gap > FOLLOW_M) continue;
    if (!best || gap < best.gap_m)
      best = {
        id: ev.id,
        kind: EMERGENCY_NAMES[ev.kind] || ev.kind,
        gap_m: Math.max(0, gap),
        speed: Math.max(0, ev.v),
      };
  }
  return best;
}
