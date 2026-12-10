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

// How far right of its lane's centre (`center`, a route offset) the car can pull over to a stop `run` m ahead of
// its front beside cars standing at the kerb (kerbCars) and keep the forward simulations' margin from them (brain/
// candidates.js: 0.3 m, over their 3 s): `want`, or the furthest of every PARKED_STEP_M less, down to where it is,
// that the controller steers it to clear of them, as the pull-over does (braking at EV_STOP_DECEL, finishing its
// move as it stops when `tight`, no faster than `vMax`). Moving over angles the body, and the shorter the run
// the more, so its corners swing out beyond where its middle goes: Kitsilano city, seed 1, s1-3 (West 8th
// Avenue), parked cars 0.73 m from the car's side left it 0.36 m of room (parkedRoom), and a pull-over aimed
// 0.3 m right swung into a parked car's margin from 7.9 m out at the call and from 3.8 m out where the car had
// stopped: every forward simulation of it was rejected, and the car stood unmoved in its lane as an ambulance
// passed. `want` itself with nothing at the kerb, or no route.
const PARKED_STEP_M = 0.05;
const PARKED_MARGIN_M = 0.3;
const PARKED_HORIZON_S = 3;
const PARKED_DT = 0.1;
export function parkedReach(world, want, run, { center = 0, tight = false, vMax = EV_CLEAR_MPS } = {}) {
  const { ego, route } = world;
  if (!route || !Number.isFinite(want) || !Number.isFinite(run)) return want;
  const reach = Math.max(0, run) + ego.spec.length + 2 * Math.max(0, ego.v) * PARKED_HORIZON_S;
  const kerb = kerbCars(world, ego.x, ego.y, reach + 6).filter((c) => typeof c?.obb === "function");
  if (!kerb.length) return want;
  const p = route.project(ego.x, ego.y, route.hint);
  if (!p || !Number.isFinite(p.s)) return want;
  const boxes = kerb.map((c) => c.obb());
  const clear = (offset) => {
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
    let s = p.s,
      hint = p.index;
    for (let k = 1; k <= Math.round(PARKED_HORIZON_S / PARKED_DT); k++) {
      applyLaw(car, law, route, s, PARKED_DT, world);
      const q = route.project(car.x, car.y, hint);
      hint = q.index;
      s = q.s;
      const box = car.obb();
      if (boxes.some((b) => obbOverlap(box, b, PARKED_MARGIN_M))) return false;
    }
    return true;
  };
  const here = p.lateral - center;
  for (let offset = want; offset > Math.max(0, here) - 1e-9; offset -= PARKED_STEP_M) if (clear(offset)) return offset;
  return Math.max(0, Math.min(want, here));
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
      const inside = Math.min(sNode - half, sNode - EV_BOX_M - 0.5),
        halt = (v * v) / (2 * EV_FIRM_DECEL);
      const through =
        line?.control?.type === "signal" &&
        v > 0.5 &&
        intersection?.id === line.control.id &&
        intersection.signal !== "red";
      if (frontS > short && frontS + halt <= inside && halt <= EV_OVERSHOOT_M && !through) {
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
  // less it stops short (06:30 s1-4 on Vine Street, begun 3.6 m short: 0.17 m over). One begun keeps its
  // ordinary pursuit, even if dropped for a moment.
  if (executing?.candidate?.id === "pull_over") plan.begun = true;
  if (!plan.tight && !plan.begun && world.t - plan.since >= EV_LATE_S && plan.stop - frontS < EV_STEER_M / 2)
    plan.tight = true;
  // well past the stop (overshot it, beyond what a short stop overshoots): stop where the car can,
  // braking firmly
  if (frontS > plan.stop + EV_OVERSHOOT_M)
    plan.stop = Math.min(route.length - 1, frontS + (v > 0.3 ? (v * v) / (2 * EV_FIRM_DECEL) : 0));
  // The physical call owns drive-on authorization, including whether the car yielded first.
  // (but one drawing alongside to go round after all can turn across the car's nose: until it is past, the
  // car keeps still where it is)
  const at0 = ego.toLocal(ev.x, ev.y),
    evSpec = ev.spec || ego.spec;
  const alongside =
    at0.ahead + evSpec.length - evSpec.rearOverhang > -ego.spec.rearOverhang &&
    at0.ahead - evSpec.rearOverhang < ego.spec.length - ego.spec.rearOverhang &&
    Math.abs(at0.right) < ALONGSIDE_M;
  if (emergencyLead(world, ev) && alongside) {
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
  const lead = emergencyLead(world, ev);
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
  const i = route.laneEdgeAt(stop - ego.spec.length / 2),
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
  let offset = across + pullOverOffset(e, e.lanes - 1, ego.spec.width, curb && !lane.shift && free);
  // (beside cars parked close to a narrow lane's line, only as far over as they leave room: sim/emergency.js)
  if (plan.waits) offset = 0;
  else if (!free && !across) {
    const mid = route.offsetPointAt(
      Math.max(0, stop - (ego.spec.length - ego.spec.rearOverhang) + ego.spec.length / 2),
      lane.center,
    );
    offset = Math.max(0, Math.min(offset, parkedRoom(world, mid[0], mid[1], h, ego.spec)));
  }
  // (and beside cars at the kerb its body passes on the way, only as far as it can get clear of them in the run it
  // has: worked out when the call comes, again from where it stands still short of its stop, held there, say, and
  // whenever the stop moves, as when a hold is taken up or let go: a cap worked out for a 4 m run to a child in the
  // road kept a car 0.1 m over for the 5 m it then had to its stop on Kitsilano city s1-3, too little to yield)
  const run = Math.max(0, stop - frontS);
  if (!lead && !across && !plan.waits) {
    const still = Math.abs(ego.v) < STILL_MPS && run > STILL_RUN_M && run < (plan.parked?.run ?? 0) - STILL_RUN_M;
    if (!plan.parked || still || plan.parked.held !== held || Math.abs(plan.parked.stop - stop) > STILL_RUN_M) {
      const vMax = Math.min(Math.max(2, plan.speed ?? v), Math.max(EV_CLEAR_MPS, plan.speed ?? v));
      const reach = parkedReach(world, offset, run, { center: lane.center, tight: !!plan.tight || held, vMax });
      plan.parked = { run, stop, held, cap: reach < offset - 1e-9 ? reach : Infinity };
    }
    offset = Math.min(offset, plan.parked.cap);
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
    // A car already slow or stopped only crawls forward to steer over; the extra steering room
    // must not make it hold its observation speed indefinitely. Slow at the stopping
    // deceleration to a crawl while steering over, even if clearing leaves a longer run.
    max_speed_mps: Math.min(
      Math.max(2, plan.speed ?? v),
      Math.max(EV_CLEAR_MPS, (plan.speed ?? v) - EV_STOP_DECEL * Math.max(0, world.t - (plan.since ?? world.t))),
    ),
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
