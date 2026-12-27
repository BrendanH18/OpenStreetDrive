import { crossingGap, laneChangeBodyGap, laneChangeGap, pathLine, pickSpawnLane } from "./traffic-geometry.js";
import { inspectTraffic } from "./traffic-inspection.js";
import { releaseSlot, reserveSlot } from "./parking.js";
import { rightKerbBays } from "./placement.js";
// Traffic: NPC cars that follow lanes, pick turns at junctions, keep gaps with the Intelligent
// Driver Model, and obey lights and stop signs. They also react to the ego car. Now and then a car
// parked up ahead of the ego signals, waits for a gap, and pulls out into the lane. Nobody enters a
// signalled junction without room past it (sim/junction-box.js). At a
// construction site, follow its temporary controls. Where a road crew
// closes one of two lanes, drivers zipper merge: both lanes up to the merge point, then one from each
// in turn.

import { TrafficVehicle } from "./traffic-vehicle.js";
import { CAR, BIKE, comfort } from "./vehicle.js";
import { lookahead, purePursuit, speedControl } from "./controller.js";
import { cumulative, pointAt, headingAt, projectPoint, joinLanes, JUNCTION_LINK_M as LINK_M } from "../map/mapdata.js";
import { lengthOver, polylineIndex } from "../map/polyline-index.js";
import { CLOSE_M, LOOK_M, WIDEST_M, closeBeside, parkedBeside } from "./parked-beside.js";
import { advanceHolds, approachPhase, movementSignal, STOP_ZONE_M, StopMemory } from "./signals.js";
import { rng } from "../common.js";
import { wrap } from "./world.js";
import { obbOverlap, pointBoxDist } from "./collision.js";
import { ringBusy } from "./roundabout.js";
import { crossersOf, crosswalkConflict, kerbConflict } from "./pedestrians.js";
import { current as weather } from "./weather.js";
import { approachTo, outranks } from "./priority.js";
import { ZONE_LIMIT_MPS, zoneAt } from "./speed-zones.js";
import { boxHold, boxStart } from "./junction-box.js";
import { wayOf } from "./path-way.js";
import {
  anyHook,
  controlAt,
  buildFleetFeatures,
  featureObstacle,
  applyTrafficPathPolicy,
  firstHookResult,
  hooks,
  isParkingTraffic,
  phaseBansRedTurns,
} from "./features/index.js";

// How traffic takes the registered features (sim/features/index.js): spotted on its way each step, a
// re-plan round them, a move inside its lane, and where it stops for them; each where that feature's own
// code used to be. (With `geese` on, say, drivers and cyclists slow for a gaggle of Canada geese coming up
// to the kerb ahead and stop short of their way across until the last goose is off the roadway.)
const TRAFFIC_MANAGE = hooks("trafficManage"),
  TRAFFIC_MANAGE_BUSES = hooks("trafficManage", "buses"),
  TRAFFIC_MANAGE_SCHOOL_BUSES = hooks("trafficManage", "schoolBuses"),
  TRAFFIC_LANE_CHANGE = hooks("trafficLaneChange"),
  TRAFFIC_RECOVER = hooks("trafficRecover"),
  TRAFFIC_MANAGE_BEFORE_PLOWS = hooks("trafficManage", "beforePlows"),
  TRAFFIC_MANAGE_AFTER_PLOWS = hooks("trafficManage", "afterPlows"),
  TRAFFIC_MANAGE_BEFORE_TRANSIT = hooks("trafficManage", "beforeTransit"),
  TRAFFIC_SPAWN_BLOCKED = hooks("trafficSpawnBlocked"),
  TRAFFIC_RELEASE_CONTROL = hooks("trafficReleaseControl"),
  TRAFFIC_CORRIDOR = hooks("trafficCorridor"),
  TRAFFIC_DRIVER = hooks("trafficDriver"),
  TRAFFIC_MANEUVER = hooks("trafficManeuver"),
  TRAFFIC_SPECIAL = hooks("trafficManeuver", "beforeSpecial"),
  TRAFFIC_STOP = hooks("trafficStop"),
  TRAFFIC_HOLD = hooks("trafficHold"),
  TRAFFIC_HOLD_BUSES = hooks("trafficHold", "buses"),
  TRAFFIC_STANDING = hooks("trafficStanding"),
  TRAFFIC_INDICATOR = hooks("trafficIndicator"),
  AFTER_MERGE = hooks("trafficStop", "afterMerge"),
  TRAFFIC_LEADER_HOLD = hooks("trafficLeaderHold"),
  TRAFFIC_KEEP_BACK = hooks("trafficKeepBack"),
  TRAFFIC_PARKING_PLAN = hooks("trafficParkingPlan"),
  TRAFFIC_START = hooks("trafficStart"),
  TRAFFIC_CONTROL_START = hooks("trafficStart", "beforeControl"),
  TRAFFIC_CONTROL = hooks("trafficControl"),
  TRAFFIC_REPLAN = hooks("trafficReplan"),
  TRAFFIC_BEFORE_CORNER = hooks("trafficReplan", "beforeCorner"),
  TRAFFIC_CORNER = hooks("trafficReplan", "corner"),
  TRAFFIC_TURN_BLOCKED = hooks("trafficTurnBlocked"),
  RED_TURN_BLOCKED = hooks("turnOnRedBlocked"),
  TRAFFIC_PARKING_REACH = hooks("trafficParkingReach");
const TRAFFIC_BYPASS = hooks("trafficBypass"),
  TRAFFIC_ACTORS = hooks("trafficActors"),
  BEFORE_LANE_MOVES = hooks("trafficLane", "beforeLaneMoves"),
  TRAFFIC_LANE = hooks("trafficLane", "laneMoves"),
  TRAFFIC_KEEP = hooks("trafficLane", "late"),
  TRAFFIC_YIELD = hooks("trafficYield"),
  EDGE_TRAFFIC_SPEED = hooks("trafficSpeed", "limit"),
  FOLLOWING_TRAFFIC_SPEED = hooks("trafficSpeed", "following"),
  ORDINARY_TRAFFIC_SPEED = hooks("trafficSpeed", "ordinary"),
  APPROACH_TRAFFIC_SPEED = hooks("trafficSpeed", "beforeControl"),
  CLEARING_TRAFFIC_SPEED = hooks("trafficSpeed", "clearing"),
  SIGNAL_PROCEED = hooks("trafficSignalProceed"),
  SIGNAL_HOLD = hooks("trafficSignalHold"),
  SIGNAL_POLICY = hooks("trafficSignalPolicy"),
  SIGNAL_DECISION = hooks("trafficSignalDecision"),
  TRAFFIC_LANE_INTO = hooks("trafficLaneInto"),
  TRAFFIC_SUCCESSOR_POOL = hooks("trafficSuccessorPool"),
  TRAFFIC_SPAWN_LANE_BLOCKED = hooks("trafficSpawnLaneBlocked"),
  TRAFFIC_LANE_DIRECTION = hooks("trafficLaneDirection"),
  RED_TURN_LANE = hooks("trafficRedTurnLane"),
  PRIORITY_JUNCTION = hooks("priorityJunction"),
  PRIORITY_TRAFFIC_OUTSIDE = hooks("priorityTrafficOutside"),
  TRAFFIC_SPEED = hooks("trafficSpeed"),
  TRAFFIC_PULL_OUT = hooks("trafficPullOut");

const TRAFFIC_OVERTAKING = hooks("trafficOvertaking");
const TRAFFIC_LANE_CONTROL = hooks("trafficLaneControl");
const TRAFFIC_DISPATCH = hooks("trafficManage", "dispatch");
const SPECIAL_LEADER = hooks("trafficFollowingLeader");
const TRAFFIC_LEAD_POLICY = hooks("trafficLeadPolicy");
const PASSING_LANE_BLOCKED = hooks("trafficPassingLaneBlocked");
const MERGE_GAP = hooks("trafficMergeGap");
// (a driver giving way: its call, its move toward the kerb, where it stops; one stood down rejoining its
// lane's line; and hanging back behind a vehicle with right of way)
const TRAFFIC_GIVE_WAY = hooks("trafficGiveWay"),
  TRAFFIC_PULL_OVER = hooks("trafficPullOver"),
  TRAFFIC_REJOIN = hooks("trafficRejoin"),
  TRAFFIC_STOP_AT = hooks("trafficStopAt"),
  TRAFFIC_HANG_BACK = hooks("trafficHangBack");

// What one driver's step has found so far (NpcFleet.stepVehicle), each stage leaving what the later ones need.
// (A class, where an object literal would do: V8 copies a literal's fields as they were first written, whole
// numbers and all, and then converted every driver's object, every step, once one held a fraction.)
class DriverStep {
  constructor(path, kind, proj, edge, spec, front, leaderHold) {
    this.path = path;
    this.kind = kind;
    this.proj = proj;
    this.edge = edge;
    this.spec = spec;
    this.front = front;
    this.leaderHold = leaderHold;
    // chooseLane
    this.giveWay = null;
    this.laneControl = null;
    this.featureStop = Infinity;
    this.keepRight = 0;
    this.pullShift = 0;
    // laneOffset
    this.corridor = null;
    this.bypass = null;
    this.bypassShift = 0;
    this.overtaking = null;
    this.offset = 0;
    this.earlyMoves = null;
    this.featureLimit = Infinity;
    this.driverOverride = null;
    this.parkingPlan = null;
    this.keepMoves = null;
    this.keptBy = undefined;
    this.ownLine = false;
    // how many vehicles are around it (lookAround), what is parked there, what it follows and how far off that is
    this.around = 0;
    this.beside = null;
    this.gap = Infinity;
    this.vehicleGap = Infinity;
    this.leadV = 0;
    this.leader = null;
    // controlAhead and stopLines
    this.stopAt = null;
    this.controlCap = Infinity;
    this.signalCap = Infinity;
    this.approachSpeed = Infinity;
    this.heldAtControl = false;
    // junctionWaits
    this.cur = undefined;
    // featureHolds
    this.featureControls = null;
  }
}

export const IDM = { aMax: 1.5, b: 2.0, s0: 2.0, T: 1.2 };

export function featureTrafficSpeed(world, n, front, speeds = TRAFFIC_SPEED, context) {
  let limit = Infinity;
  for (let i = 0; i < speeds.length; i++) limit = Math.min(limit, speeds[i](world, n, front, context));
  return limit;
}
const UNSIGNED_NEAR_M = 15;
// A driver backing up (`backOff`) stops with this much room left behind it.
const BACK_CLEAR_M = 1.5;

// Seeded per-driver IDM and lane-change temperament so adding NPCs does not shift spawn points.
function driverProfile(random, bike = false) {
  const r = random();
  const assertive = r < 0.2,
    timid = r > 0.85;
  const pick = (lo, hi) => lo + random() * (hi - lo);
  return {
    aMax: bike ? pick(0.7, 1.1) : assertive ? pick(1.8, 2.4) : timid ? pick(1.0, 1.3) : pick(1.3, 1.8),
    b: assertive ? pick(2.4, 3.0) : timid ? pick(1.5, 1.9) : pick(1.8, 2.4),
    T: assertive ? pick(0.8, 1.05) : timid ? pick(1.5, 2.0) : pick(1.05, 1.5),
    s0: assertive ? pick(1.5, 2.0) : pick(2.0, 3.0),
    react: pick(0.4, 1.1) + (timid ? 0.4 : 0),
    lcRate: assertive ? 2.5 : timid ? 0.3 : 1,
  };
}
// Real-world paint mix: mostly white, grey, silver, and black, some blue and red.
const PALETTE = [
  0xeeeeea, 0x8d9299, 0x1a1c20, 0xc4c8cc, 0x2b3a55, 0x9b1e1e, 0xf2f2ee, 0x4a4f57, 0x0f1114, 0x6b7f5e, 0xb9b3a5,
];
export { LOOK_M }; // (sim/parked-beside.js)
const ZONE_AHEAD_M = 15;
export const BIKES = 12;
const BIKE_COLORS = [0x2b6cb0, 0xc53030, 0x2f855a, 0xd69e2e, 0x553c9a, 0x1a202c, 0xdd6b20];
// Mirrors SHARP_TURN in jev/routing.py: a turn of exactly this much is still allowed.
const SHARP_TURN = (130 * Math.PI) / 180;
// A driver starts a lane change no later than LC_END_M before its street ends, nor within LC_END_M
// before a control line (maybeChangeLane), so a turn from the wrong lane needs this much stretch
// before that, per lane to cross, to find a gap in (NpcPath.reachesTurnLane).
const LC_END_M = 30;
const LC_ROOM_M = 20;
const BOX_M = 9;
export const LEADER_MARGIN_M = 0.3; // beyond two half-widths: anything closer to the path is in the way
const ROUNDING_M = 1e-6; // more than any sum of distances along a path, worked out two ways, can differ by
// Turning right on red (where the map allows it), from the curb lane after a full stop: the gap a
// driver accepts is this much longer than at a stop sign, since the car pulls away from rest into
// traffic that has a green; nobody may be about to step onto a crosswalk it crosses within 4 s.
const RTOR_EXTRA_GAP_S = 1.5;
const RTOR_WALK_S = 4;
// Giving way at a junction without a sign or signal: from this far before its node, a driver gives
// way to traffic with the right of way due there before it, or up to 2 s after it, within 8 s.
const GIVE_WAY_LOOK_M = 40;
const GIVE_WAY_AFTER_S = 2;
const GIVE_WAY_HORIZON_S = 8;
// Cyclists keep right. A street's parking lane at least 1.5 m wide is ridden where nothing is parked
// in it: the rider's centre 0.75 m into it, and at least 2.6 m right of the traffic lane's centre (a
// metre and a quarter clear of a 2 m wide car in the middle of the lane). Parking stops short of
// every corner, so riders come up beside cars waiting or turning there. A rider takes the parking
// lane when it is empty to the end of the block and carries on past the junction, or for at least
// 60 m mid-block; it moves back into the traffic lane 20 m plus 2 s before the next parked car (on
// the next block, once it is crossing the junction), or before a junction where it turns left or the next
// street has no parking lane. It moves across at up to 0.8 m/s, and 0.3 m/s for every 1 m/s it
// rides plus 0.1 m/s (a bicycle moves sideways only as it rolls forward), and back into the lane
// only with no car beside it in the lane or closing from behind (4 m plus 2.5 s of closing speed);
// until then it waits 6 m behind the parked car, room to pull out round it from rest. Stopped within 6 m
// of something, a rider shuffles the bicycle sideways at 0.3 m/s, and round toward its way at 0.5 rad/s,
// into free space.
const STRIP_MIN_M = 1.5;
const STRIP_INSET_M = 0.75;
const STRIP_SIDE_M = 2.6;
const STRIP_ENTER_M = 60;
const STRIP_LEAVE_M = 20;
const STRIP_LEAVE_S = 2;
const SIDE_MPS = 0.8;
const SIDE_PER_MPS = 0.3;
const STRIP_HOLD_M = 6;
const SHUFFLE_GAP_M = 6;
const SHUFFLE_MPS = 0.3;
const SHUFFLE_TURN = 0.5;
const SHUFFLE_TOLERANCE_M = 0.05;
const riderLeftOfLine = (n, line) => n.side < line - ROUNDING_M;
const MERGE_GAP_M = 4;
const MERGE_GAP_S = 2.5;
// Turning right, from 50 m before the junction, a driver waits short of the corner for a cyclist on
// its right (clear of its line, so not one following it, and within 6 m of it, on its street) going
// its way that would reach the corner before the car is round it
// (its front at the junction's centre plus the car's length, at its speed but no faster than the 6 m/s
// it slows to for the turn, and no slower than 2.5 m/s) plus 1.5 s.
const HOOK_LOOK_M = 50;
const HOOK_SIDE_M = 6;
const HOOK_MARGIN_S = 1.5;
const HOOK_TURN_MPS = 6;
const BODY_LOOK_M = 8;
const BODY_AHEAD_M = 2;
// A long, heavy vehicle (a bus, say) also stops for any part of a body in its way over this many
// metres ahead at least.
const LONG_BODY_LOOK_M = 6;
// Passing a vehicle standing at the kerb (a bus at its stop, pulled in toward the curb, say), a driver
// eases left in its lane at 0.5 m/s, from 40 m before it, as far as it must to clear it by the usual
// margin (LEADER_MARGIN_M) if its lane leaves room for that 0.1 m inside its left edge; else it waits
// behind.
const NUDGE_MPS = 0.5;
const NUDGE_LOOK_M = 40;
const NO_BAYS = Object.freeze([]);
const NO_MOVES = Object.freeze([]);
// What a registered feature is told as it moves a driver over inside its lane (the hook `trafficLane`). There is one,
// for each driver in turn: most have no move to make, and 60 times a second.
const laneAsk = {
  n: null,
  offset: NaN,
  moves: NO_MOVES,
  pursuit: () => laneAsk.n.path.s + lookahead(laneAsk.n.v),
};
// The cars parked outside a bay (a challenge's, say, or a tow truck at the roadside), looked for again
// when the set of parked cars changes.
const looseLists = new WeakMap(); // ParkedCars.list -> { revision, length, cars }
function looseCars({ list, revision }) {
  let kept = looseLists.get(list);
  if (!kept || kept.revision !== revision || kept.length !== list.length) {
    kept = { revision, length: list.length, cars: list.filter((c) => !c.slot) };
    looseLists.set(list, kept);
  }
  return kept.cars;
}
// Where each vehicle of the scene was when it was last stepped. Every driver looks at all the others several
// times a step, most of them far off: those are passed over on this, and only the rest looked at themselves.
let placesX = new Float64Array(64),
  placesY = new Float64Array(64);
function note(i, o) {
  if (i >= placesX.length) {
    const x = new Float64Array(2 * i),
      y = new Float64Array(2 * i);
    x.set(placesX);
    y.set(placesY);
    placesX = x;
    placesY = y;
  }
  placesX[i] = o.x;
  placesY[i] = o.y;
}
const MOVED_M = 10; // more than a vehicle goes in a step
// The scene's vehicles (their places in `all`) within `far` of (x, y) along both axes, wherever this step took them:
// left in `around`, in order, for as long as one driver is being stepped. Returns how many there are.
let around = new Int32Array(64);
function lookAround(count, x, y, far) {
  if (around.length < count) around = new Int32Array(2 * count);
  const out = around,
    xs = placesX,
    ys = placesY,
    reach = far + MOVED_M;
  let n = 0;
  for (let i = 0; i < count; i++) if (!(Math.abs(xs[i] - x) > reach || Math.abs(ys[i] - y) > reach)) out[n++] = i;
  return n;
}
// Whether `o` is further than `far` from (x, y) along either axis.
const apart = (o, x, y, far) => Math.abs(o.x - x) > far || Math.abs(o.y - y) > far;

// (a long one is looked for all along its body)
const isLong = (o) => !!featureObstacle(o)?.long;
const ordinaryCar = (n) => (n.kind ?? n.spec.kind) === CAR.kind && !featureObstacle(n)?.noParking?.(n);
const extraTrafficFor = (world) => TRAFFIC_ACTORS.flatMap((actors) => actors(world) ?? []);

// Where a cyclist is about to ride: its own body, and the points every half metre along the next 8 m of
// its path, where it is `from` metres right of its path now and heads for `side` metres right of it over
// those 8 m, with the box round them. (There is one, for the cyclist looked at last: bodyOnPath is asked about it
// before any other is.)
const ride = {
  own: null,
  ux: NaN,
  uy: NaN,
  m: NaN,
  points: new Float64Array(2 * (BODY_LOOK_M / 0.5 + 1)), // x and y in turn
  minX: NaN,
  minY: NaN,
  maxX: NaN,
  maxY: NaN,
};
function rideAhead(n, front, from, side) {
  const { path, psi } = n,
    { points } = ride,
    index = polylineIndex(path.pts, path.cum);
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    at = index.own;
  for (let d = 0, k = 0; d <= BODY_LOOK_M; d += 0.5, k += 2) {
    const right = from + ((side - from) * d) / BODY_LOOK_M;
    at = index.offsetPoint(Math.min(path.length, front + d), right, points, k, at);
    minX = Math.min(minX, points[k]);
    minY = Math.min(minY, points[k + 1]);
    maxX = Math.max(maxX, points[k]);
    maxY = Math.max(maxY, points[k + 1]);
  }
  ride.own = n.obb();
  ride.ux = Math.cos(psi);
  ride.uy = Math.sin(psi);
  ride.m = n.spec.width / 2 + 0.1;
  ride.minX = minX;
  ride.minY = minY;
  ride.maxX = maxX;
  ride.maxY = maxY;
  return ride;
}

// An oncoming leader has negative speed along the driver's heading, so both speeds close the gap.
function followBody(n, t, o, gap, alignment = Math.cos(o.psi - n.psi)) {
  t.gap = gap;
  t.leadV = o.v * alignment;
  t.leader = o;
}

// How far ahead of a cyclist's front wheel any part of another vehicle's body is in its way (`ride`:
// rideAhead), or null: within its own body (and 0.05 m) moving straight on as it is heading for the next
// 2 m, or within half its width plus 0.1 m of its path over the next 8 m.
function bodyOnPath(ride, o) {
  const b = o.obb(),
    { own, ux, uy, m, points } = ride,
    [bx, by] = b.center;
  // (further apart than both bodies and the 2 m reach: no need to lay them over each other)
  const apart = own.halfLength + b.halfLength + BODY_AHEAD_M + 0.1;
  if (!(Math.abs(own.center[0] - bx) > apart || Math.abs(own.center[1] - by) > apart)) {
    const moved = { ...own, center: [NaN, NaN] };
    for (let d = 0; d <= BODY_AHEAD_M; d += 0.25) {
      moved.center[0] = own.center[0] + ux * d;
      moved.center[1] = own.center[1] + uy * d;
      if (obbOverlap(moved, b, 0.05)) return d;
    }
  }
  const near = b.halfLength + b.halfWidth + 2 * m + 0.1;
  if (bx < ride.minX - near || bx > ride.maxX + near || by < ride.minY - near || by > ride.maxY + near) return null;
  const c = Math.cos(b.heading),
    s = Math.sin(b.heading);
  for (let k = 0; k < points.length; k += 2) {
    const dx = points[k] - bx,
      dy = points[k + 1] - by;
    if (Math.abs(dx * c + dy * s) <= b.halfLength + m && Math.abs(dy * c - dx * s) <= b.halfWidth + m) return k * 0.25;
  }
  return null;
}

// A long vehicle's nose swings outside its rear axle's lane through a turn. Predict the body
// with the same steering and vehicle model it drives with, rather than laying it on the lane's
// tangent. Look far enough to brake, including actuator response, even on a slippery road.
export const bodySweepLook = (n, least) => Math.max(least, n.v * 0.8 + (n.v * n.v) / (2 * comfort().decel));
function sweepObstacle(n, obstacle, reach) {
  if (lengthOver(obstacle.x - n.x, obstacle.y - n.y, reach) >= 0) return null;
  const body = obstacle.obb();
  return obbOverlap(n.obb(), body, 0.05) ? null : body;
}

// One obstacle or a group. All share the same predicted trajectory, so test their
// boxes together and return the first gap without driving the model once per box.
export function sweptBodyGap(n, obstacle, offset, least, margin = 0.1) {
  const look = bodySweepLook(n, least),
    reach = n.spec.length + look + 6;
  let bodies;
  if (Array.isArray(obstacle)) {
    bodies = obstacle.map((o) => sweepObstacle(n, o, reach)).filter(Boolean);
    if (!bodies.length) return null;
  } else {
    const body = sweepObstacle(n, obstacle, reach);
    if (!body) return null;
    bodies = [body];
  }
  const index = polylineIndex(n.path.pts, n.path.cum);
  const car = n.clone(),
    speed = Math.max(1, n.v),
    dt = Math.min(0.1, 0.5 / speed);
  for (let d = 0; d <= look; d += speed * dt) {
    if (d > 0) {
      const box = car.obb();
      for (const body of bodies) if (obbOverlap(box, body, margin)) return Math.max(0, d - speed * dt);
    }
    index.find(car.x, car.y, 0, index.segments, index.own);
    // Hold the observation speed: braking must not shorten the path we check for a reason to brake.
    car.v = speed;
    car.a = 0;
    car.step(dt, { steer: purePursuit(car, n.path, index.s, offset), accel: 0 });
  }
  return null;
}

// How far right of a lane's centre a cyclist rides in the street's parking lane, or null when the
// lane is not beside the right curb or has no parking lane wide enough.
export function stripOffset(e, laneIdx) {
  if (!e || e.ring || !e.parking || laneIdx !== e.lanes - 1) return null;
  const edge = e.lane_offsets[laneIdx] + e.lane_width / 2,
    room = e.asphalt[1] - edge;
  if (room < STRIP_MIN_M) return null;
  return Math.min(
    e.lane_width / 2 + room - BIKE.width / 2 - 0.3,
    Math.max(e.lane_width / 2 + STRIP_INSET_M, STRIP_SIDE_M),
  );
}

export class NpcPath {
  // (where the car is along it, the blocks closed for an event and the rule about bus lanes: the fleet sets them)
  s;
  closures;
  busLanePolicy;
  blockedTurn = false;

  // A path is a chain of lane polylines; we keep the current lane and the next one joined.
  // (`classes`: preferred street classes, when available)
  constructor(map, random, { bike = false, world = null, classes = null } = {}) {
    this.constraintsWorld = world;
    this.map = map;
    this.random = random;
    this.bike = bike;
    this.classes = classes;
    this.edges = [];
    this.pts = [];
    this.cum = [0];
    this.length = 0;
  }
  start(edgeId, laneIdx, s, planned = []) {
    this.edges = [];
    this.pts = [];
    this.cum = [0];
    this.length = 0;
    this.append(edgeId, laneIdx);
    for (const [id, lane] of planned) this.append(id, lane);
    this.s = s;
    this.extend();
  }
  // The car has parked: its way can still be read, but nothing plans on from it (a car pulling out gets
  // a new one). The World and the random stream change in every step, and a rewind checkpoint copies
  // again whatever holds them: for a parked car, the slots, the list and the grid as well.
  end() {
    this.constraintsWorld = this.closures = this.random = null;
  }
  // Move onto another lane of the current edge, keeping the edges already planned after it. Their
  // lanes follow from the new one, as when they were planned: carrying on straight in the lane it
  // had planned would take the car back across, in the junction.
  switchLane(laneIdx, s) {
    const i = this.edges.indexOf(this.currentEdge());
    const cur = this.edges[i];
    if (!cur || !this.map.lane(cur.id, laneIdx)) return;
    let prev = [cur.id, laneIdx];
    const planned = this.edges.slice(i + 1).map(({ id }) => {
      prev = [id, this.laneInto(prev[0], prev[1], id)];
      return prev;
    });
    this.start(cur.id, laneIdx, s, planned);
  }
  // The lane taken onto edge `next` from lane `lane` of edge `from`: turns into the nearest lane (left
  // turns into the leftmost, right into the rightmost), going straight keeps the same lane, and a
  // cyclist rides the curb lane.
  laneInto(from, lane, next) {
    const edge = this.map.edges.get(next),
      turn = this.map.classifyTurn(this.map.turnAngle(from, next));
    const laneOverride = firstHookResult(TRAFFIC_LANE_INTO, this, edge, turn, lane);
    if (laneOverride) return laneOverride.index;
    return this.bike
      ? edge.lanes - 1
      : turn === "left"
        ? 0
        : turn === "right"
          ? edge.lanes - 1
          : Math.min(lane, edge.lanes - 1);
  }
  append(edgeId, laneIdx) {
    const lane = this.map.lane(edgeId, laneIdx) || this.map.lane(edgeId, 0);
    // the turn between the two edges decides whether the corner is rounded, as in the router
    const previous = this.edges.length ? this.edges[this.edges.length - 1].id : null;
    this.pts = joinLanes(this.pts, lane.pts, { turn: previous === null ? null : this.map.turnAngle(previous, edgeId) });
    this.cum = cumulative(this.pts);
    this.length = this.cum[this.cum.length - 1];
    const edge = this.map.edges.get(edgeId);
    const sStart = this.edges.length ? this.edges[this.edges.length - 1].sEnd : 0;
    this.edges.push({
      id: edgeId,
      lane: laneIdx,
      sStart,
      sEnd: this.length,
      control: edge.control || null,
      to: edge.to,
      limit: edge.limit,
    });
  }
  // Look beyond the plan without choosing a turn for the driver or consuming the fleet's next draw.
  // append replaces pts and cum, but pushes onto the existing list of edges.
  previewTo(s) {
    if (this.length >= s || !this.random) return this;
    const preview = Object.assign(Object.create(NpcPath.prototype), this);
    preview.edges = this.edges.slice();
    preview.random = this.random.clone?.() ?? (() => 0);
    preview.extend(s - this.s);
    return preview;
  }
  extend(ahead = LOOK_M * 2.5) {
    this.blockedTurn = false;
    if (!this.edges.length) return false;
    // bounded: joining a very short lane after a rounded corner can add almost no length
    for (let guard = 0; guard < 24 && this.length - this.s < ahead; guard++) {
      const last = this.edges[this.edges.length - 1],
        exits = this.map.successors(last.id);
      if (!exits.length) return false;
      const succ = exits
        .filter((id) => !TRAFFIC_TURN_BLOCKED.some((blocked) => blocked(this.constraintsWorld, last.id, id, this.bike)))
        // (never into a block closed for an event: sim/road-closures.js)
        .filter((id) => !this.closures?.closed.has(id));
      // no U-turns, nor turns so sharp they double back (the tip of a traffic island)
      const noU = succ.filter((e) => Math.abs(this.map.turnAngle(last.id, e)) <= SHARP_TURN);
      let pool = noU.length ? noU : succ;
      for (const filter of TRAFFIC_SUCCESSOR_POOL) pool = filter(this, pool);
      // No turn across a lane it cannot reach. Wait short of the junction until a way opens.
      pool = pool.filter((id) => this.reachesTurnLane(last, id));
      if (!pool.length) {
        this.blockedTurn = true;
        return false;
      }
      if (this.classes) {
        const kept = pool.filter((id) => this.classes.has(this.map.edges.get(id).cls));
        if (kept.length) pool = kept;
      }
      // cyclists keep to bike routes where they can
      if (this.bike) {
        const routes = pool.filter((id) => this.map.edges.get(id).bike);
        if (routes.length && this.random() < 0.85) pool = routes;
      }
      const next = pool[Math.floor(this.random() * pool.length)];
      this.append(next, this.laneInto(last.id, last.lane, next));
    }
    return true;
  }
  // Whether a car in lane `last.lane` of the last planned edge can be in the lane for turning onto
  // `next` (the leftmost for a left, the curb lane for a right) by the junction: it is in it already,
  // or the planned edges up to there leave room to change lanes. maybeChangeLane changes lanes on an
  // edge up to LC_END_M before its end and its control line, for a turn at its end or beyond short
  // links that go straight on, so only that edge and such links count.
  reachesTurnLane(last, next) {
    const e = this.map.edges.get(last.id),
      turn = this.map.classifyTurn(this.map.turnAngle(last.id, next));
    const want = turn === "left" ? 0 : turn === "right" ? e.lanes - 1 : last.lane;
    if (this.bike || want === last.lane) return true;
    let room = 0;
    for (let k = this.edges.length - 1; k >= 0; k--) {
      const x = this.edges[k],
        xe = this.map.edges.get(x.id);
      let end = x.sEnd - LC_END_M;
      if (x.control) end = Math.min(end, pathLine(x, xe.length, x.control.s_line) - LC_END_M);
      // (a street with fewer lanes than the turn's has none to change into)
      if (xe.lanes >= e.lanes) room += Math.max(0, end - Math.max(x.sStart, this.s ?? 0));
      const before = this.edges[k - 1];
      if (!before || xe.length >= LINK_M || this.map.classifyTurn(this.map.turnAngle(before.id, x.id)) !== "straight")
        break;
    }
    return room >= LC_ROOM_M * Math.abs(want - last.lane);
  }
  trim() {
    // drop edges fully behind us to keep the polyline short
    while (this.edges.length > 2 && this.edges[1].sStart + 30 < this.s) {
      const cut = this.cum.findIndex((c) => c >= this.edges[0].sEnd);
      if (cut < 0) break;
      this.edges.shift();
      // A previous trim may already have removed this short edge's geometry.
      if (cut === 0) break;
      const removed = this.cum[cut];
      this.pts = this.pts.slice(cut);
      this.cum = cumulative(this.pts);
      this.length = this.cum[this.cum.length - 1];
      this.s -= removed;
      for (const e of this.edges) {
        e.sStart -= removed;
        e.sEnd -= removed;
      }
    }
  }
  currentEdge() {
    const { edges, s } = this;
    for (let i = 0; i < edges.length; i++) if (s < edges[i].sEnd) return edges[i];
    return edges[edges.length - 1];
  }
  offsetPointAt(s, d) {
    const out = [NaN, NaN],
      index = polylineIndex(this.pts, this.cum);
    index.offsetPoint(s, d, out, 0, index.own);
    return out;
  }
  pointAt(s) {
    const { pts, cum } = this;
    return pts.length > 1 && !Number.isNaN(s) ? polylineIndex(pts, cum).pointAt(s) : pointAt(pts, cum, s);
  }
  headingAt(s) {
    const { pts, cum } = this;
    if (!(pts.length > 1) || Number.isNaN(s)) return headingAt(pts, cum, s);
    const index = polylineIndex(pts, cum);
    return index.headings[index.segmentAt(Math.max(0, Math.min(s, this.length)), index.own)];
  }
}

// What is in a driver's way along its path (leaderOnPath), and the nearest of it found so far. There is one, for
// each driver in turn: closures for it would be made afresh for every driver, 60 times a second.
class PathAhead {
  constructor() {
    this.from = this.to = this.nudge = NaN;
    this.gap = this.leadV = NaN;
    this.laneChange = null;
    this.first = this.last = 0;
    this.hasExtra = false;
    this.done();
  }
  // (nothing of a driver, nor of its world, is kept once it has been looked after)
  done() {
    this.n = this.t = this.index = this.leader = null;
  }

  // Start looking for `n`, along its path's `index`, within LOOK_M. `hasExtra`: there are actors outside the fleet.
  look(n, t, index, hasExtra) {
    this.n = n;
    this.t = t;
    this.index = index;
    this.hasExtra = hasExtra;
    this.gap = Infinity;
    this.leadV = n.v0;
    this.leader = null;
    this.nudge = n.nudge || 0;
    this.laneChange = n.lc ? n.lc.dir * n.lc.width : null;
    this.from = t.path.s + 0.5;
    this.to = t.path.s + LOOK_M;
    this.first = index.segmentAt(this.from - ROUNDING_M, index.own);
    this.last = index.segmentAt(this.to + ROUNDING_M, this.first) + 1;
  }

  // Whether what `index` found last is ahead, within LOOK_M, and in the way there: on the current lane, or on the
  // target lane of a lane change, closer to the path than the two half-widths plus a margin (`reach`).
  // The pursuit line moves with the corridor and kerb clearance.
  inWay(reach) {
    const { index, t, laneChange } = this,
      at = index.s;
    if (!(at > this.from && at <= this.to)) return false;
    const { corridor, laneControl, bypass, keepMoves, keptBy, offset } = t;
    let lat = index.lateral;
    if (corridor?.lineAt) lat -= corridor.lineAt(at);
    if (laneControl?.lineAt) lat -= laneControl.lineAt(at);
    // (between snowbanks, say, the line it will keep to where `o` is)
    for (let i = 0; i < keepMoves.length; i++) if (keepMoves[i].lineAt) lat -= keepMoves[i].lineAt(at);
    // (the line for going round an obstruction moves over; what is at the curb stays there)
    const round = bypass?.lineAt ? lat - bypass.lineAt(at) : lat;
    if (Math.abs(round - offset) <= reach) return true;
    if (laneChange !== null && Math.abs(lat - laneChange) <= reach) return true;
    // (a registered feature's line, between snowbanks say, is its own: `kept`)
    if (t.ownLine) return Math.abs(lat - offset) <= reach;
    if (keptBy) return keptBy.kept(lat) <= reach;
    let kept = lat - t.keepRight - this.nudge - t.bypassShift - (t.overtaking?.shift ?? 0);
    for (let i = 0; i < keepMoves.length; i++) kept -= keepMoves[i].now;
    return Math.abs(kept) <= reach;
  }

  // Whether (x, y) projects onto the path ahead and is in the way there: `index.s` is then where. Only the
  // segments ahead are looked at to begin with; the nearest of them all has the last word.
  meets(x, y, reach) {
    const { index } = this;
    index.find(x, y, this.first, this.last);
    if (!this.inWay(reach)) return false;
    index.find(x, y, 0, index.segments, index.at);
    return this.inWay(reach);
  }

  // Follow `o` (`kind`: its registered feature's obstacle record, or null) if it is in the way and nearer than
  // the leader so far.
  follow(o, kind) {
    const { n, t, index } = this,
      { overtaking, spec } = t;
    if (this.hasExtra && kind?.oncoming?.(o, n)) return;
    // Obstacles bypassed by the temporary corridor.
    if (o === t.corridor?.ignore) return;
    // (nor, from the closed lane, the lane closure's)
    if (o === t.laneControl?.ignore) return;
    if (o === t.bypass?.ignore) return;
    // (a cyclist it is passing, until it is the minimum passing distance clear of it, near enough)
    const os = o.spec || CAR,
      reach = (spec.width + os.width) / 2 + (o === overtaking?.vehicle ? overtaking.clearance : LEADER_MARGIN_M);
    if (this.meets(o.x, o.y, reach)) {
      // rear axle to rear axle, less our axle-to-front-bumper and its near end: its rear overhang, or,
      // facing us (coming the other way in our lane, say), its axle-to-front-bumper
      const alignment = Math.cos(o.psi - n.psi);
      const near = alignment < 0 ? os.length - os.rearOverhang : os.rearOverhang;
      const g = index.s - t.path.s - (spec.length - spec.rearOverhang) - near;
      if (g < this.gap) followBody(n, this, o, g, alignment);
    }
    // a long vehicle (a bus, say) is in the way wherever along its body it crosses the path: its middle
    // and front are looked for too
    if (kind?.long)
      for (const d of [os.length / 2 - os.rearOverhang, os.length - os.rearOverhang - 1]) {
        if (!this.meets(o.x + Math.cos(o.psi) * d, o.y + Math.sin(o.psi) * d, reach)) continue;
        const g = index.s - t.path.s - (spec.length - spec.rearOverhang) - os.width / 2;
        if (g < this.gap) followBody(n, this, o, g);
      }
  }
}
const pathAhead = new PathAhead();

const smooth = (u) => {
  const x = Math.max(0, Math.min(1, u));
  return x * x * (3 - 2 * x);
};

const BEND = 0.02; // rad in 12 m: less is not a bend
const STRAIGHT = BEND - 1e-6; // (less than this in all: no bend, however its parts are added up)

// Fastest speed from which a driver can brake comfortably to every bend's cornering speed over the
// next 40 m of the path. NPCs corner a little harder than the ego's comfort target.
// (kept with the path's index: a driver standing still asks for the same again each step)
export function curveSpeed(path, s) {
  const { lat, decel } = comfort();
  const index = polylineIndex(path.pts, path.cum),
    { headings, bends } = index;
  if (bends.s === s && bends.lat === lat && bends.decel === decel && bends.length === path.length) return bends.speed;
  let best = Infinity,
    behind = index.segmentAt(Math.max(0, s - 6), index.own),
    ahead = behind;
  // (a street that stays straight has nothing to slow for)
  const bendy = index.swing(behind, index.segmentAt(Math.min(path.length, s + 46), behind)) > STRAIGHT;
  for (let d = 0; bendy && d <= 40 && s + d < path.length; d += 3) {
    const at = s + d;
    behind = index.segmentAt(Math.max(0, at - 6), behind);
    ahead = index.segmentAt(Math.min(path.length, at + 6), Math.max(ahead, behind));
    if (ahead === behind) continue;
    const dh = Math.abs(wrap(headings[ahead] - headings[behind]));
    if (dh < BEND) continue;
    const vc = Math.sqrt((lat * 1.25 * 12) / dh);
    best = Math.min(best, Math.sqrt(vc * vc + 2 * decel * d));
  }
  bends.s = s;
  bends.lat = lat;
  bends.decel = decel;
  bends.length = path.length;
  bends.speed = best;
  return best;
}

// A detour can put the driver nearer the return leg of a future U-turn. Search the segments
// around the last station first. path.s survives both a fresh index after extend and a rewind.
const RECOVER_M = 6;
export function locate(n, path) {
  const index = polylineIndex(path.pts, path.cum),
    { x, y } = n;
  let { stood } = index;
  if (!stood || stood.x !== x || stood.y !== y || stood.found.s !== path.s) {
    const first = index.segmentNear(path.s - RECOVER_M, index.own),
      last = index.segmentAt(path.s + RECOVER_M, first) + 1;
    index.find(x, y, first, last, index.own);
    // A long segment can reach far beyond the search window. Reacquire on the whole path
    // if the driver has moved well along it or away from it.
    if (Math.abs(index.s - path.s) > RECOVER_M || lengthOver(index.ex, index.ey, RECOVER_M) > 0)
      index.find(x, y, 0, index.segments, index.at);
    index.own = index.at;
    stood = index.stood = { x, y, found: index.spot() };
  }
  path.s = stood.found.s;
  return stood.found;
}

// The sampled position is the rear axle. Keep a valid draw, but if the nose would already
// cross the line or enter the junction, start at the usual standstill gap instead.
function spawnStation(map, lane, spec, sampled) {
  const edge = lane.edgeRef;
  if (!edge.control) return sampled;
  const line = pathLine({ sStart: 0, sEnd: lane.length }, edge.length, edge.control.s_line);
  const last = Math.min(line, boxStart(map, lane.edge, lane.length)) - (spec.length - spec.rearOverhang);
  return sampled <= last ? sampled : last - IDM.s0;
}

export class NpcFleet {
  constructor(world, { count = 40, bikes = BIKES, seed = 7, ...features } = {}) {
    this.world = world;
    this.map = world.map;
    this.random = rng(seed);
    this.drivers = rng(seed * 7919 + 3);
    this.events = rng(seed * 104729 + 17);
    this.nextPull = 10 + this.events() * 12;
    this.pulled = 0;
    this.parkingEvents = rng(seed * 65537 + 31);
    this.nextPark = 12 + this.parkingEvents() * 15;
    this.target = count;
    this.vehicles = [];
    this.spawn(count);
    this.spawnBikes(bikes);
    const makePath = (map, random, options) => new NpcPath(map, random, { ...options, world: this.world });
    buildFleetFeatures(this, features, seed, makePath, "early");
    buildFleetFeatures(this, features, seed, makePath);
    world.npcs = this.vehicles;
  }

  inspectTraffic() {
    return inspectTraffic(this);
  }

  // Cyclists start on bike routes, in the curb lane, riding its right-hand side.
  spawnBikes(count) {
    const lanes = this.map.laneList.filter(
      (l) =>
        l.length > 25 &&
        l.edgeRef.bike &&
        l.idx === l.edgeRef.lanes - 1 &&
        !l.edgeRef.ring &&
        !TRAFFIC_SPAWN_LANE_BLOCKED.some((blocked) => blocked(this.world, l, "bicycle")),
    );
    if (!lanes.length) return;
    const totalLen = lanes.reduce((a, l) => a + l.length, 0);
    let made = 0,
      attempts = 0;
    while (made < count && attempts++ < count * 20) {
      const lane = pickSpawnLane(lanes, totalLen, this.random);
      const sampled = 5 + this.random() * (lane.length - 10);
      const s = spawnStation(this.map, lane, BIKE, sampled);
      if (s < 5) continue;
      const p = pointAt(lane.pts, lane.cum, s);
      if (Math.hypot(p[0] - this.world.ego.x, p[1] - this.world.ego.y) < 30) continue;
      if (this.vehicles.some((v) => Math.hypot(v.x - p[0], v.y - p[1]) < 10)) continue;
      const v = new TrafficVehicle(p[0], p[1], headingAt(lane.pts, lane.cum, s), 0, BIKE);
      v.id = `bike_${++made}`;
      v.kind = "bike";
      v.color = BIKE_COLORS[made % BIKE_COLORS.length];
      v.path = new NpcPath(this.map, this.random, { bike: true });
      applyTrafficPathPolicy(this.world, v.path);
      // Plan from the original draw so moving back cannot shorten the path and skip a random turn.
      v.path.start(lane.edge, lane.idx, sampled);
      v.path.s = s;
      v.v0 = 4.2 + this.random() * 2.3;
      v.driver = driverProfile(this.drivers, true);
      v.stopMem = new StopMemory();
      v.frozen = 0;
      v.waiting = 0;
      this.vehicles.push(v);
    }
  }

  spawn(count) {
    const lanes = this.map.laneList.filter(
      (l) => l.length > 25 && !TRAFFIC_SPAWN_LANE_BLOCKED.some((blocked) => blocked(this.world, l, "car")),
    );
    if (!lanes.length) return;
    const totalLen = lanes.reduce((a, l) => a + l.length, 0);
    let attempts = 0;
    let random = this.random;
    while (this.vehicles.length < count && attempts++ < count * 20) {
      const lane = pickSpawnLane(lanes, totalLen, random);
      const sampled = 5 + random() * (lane.length - 10);
      const s = spawnStation(this.map, lane, CAR, sampled);
      if (s < 5) continue;
      const p = pointAt(lane.pts, lane.cum, s);
      if (Math.hypot(p[0] - this.world.ego.x, p[1] - this.world.ego.y) < 30) continue;
      if (this.vehicles.some((v) => Math.hypot(v.x - p[0], v.y - p[1]) < 14)) continue;
      const v = new TrafficVehicle(p[0], p[1], headingAt(lane.pts, lane.cum, s), 0);
      v.id = `car_${this.vehicles.length + 1}`;
      v.color = PALETTE[this.vehicles.length % PALETTE.length];
      v.path = new NpcPath(this.map, random, { world: this.world });
      applyTrafficPathPolicy(this.world, v.path);
      v.path.start(lane.edge, lane.idx, sampled);
      const speedDraw = random();
      // Use the blocked car's speed draw to seed its retries, leaving the next car's draws alone.
      if (v.path.blockedTurn) {
        random = rng(speedDraw * 2 ** 32);
        continue;
      }
      v.path.s = s;
      v.v0 = lane.edgeRef.limit * (0.85 + speedDraw * 0.2);
      random = this.random;
      v.path.random = this.random;
      v.driver = driverProfile(this.drivers);
      v.stopMem = new StopMemory();
      v.frozen = 0;
      v.waiting = 0;
      this.vehicles.push(v);
    }
  }

  manageTraffic(dt) {
    const world = this.world;
    this.nextPull -= dt;
    if (this.nextPull <= 0) {
      this.nextPull = 14 + this.events() * 18;
      this.maybePullOut();
    }
    this.nextPark -= dt;
    if (this.nextPark <= 0) {
      this.nextPark = 15 + this.parkingEvents() * 20;
      this.maybePark();
    }
    for (const manage of TRAFFIC_MANAGE_BEFORE_TRANSIT) manage(world, this, dt);
    for (const manage of TRAFFIC_MANAGE_BUSES) manage(world, this, dt);
    for (const manage of TRAFFIC_MANAGE_SCHOOL_BUSES) manage(world, this, dt);
    for (const manage of TRAFFIC_MANAGE_BEFORE_PLOWS) manage(world, this, dt);
    for (const manage of TRAFFIC_DISPATCH) manage(world, this, dt);
    for (const manage of TRAFFIC_MANAGE_AFTER_PLOWS) manage(world, this, dt);
    for (const manage of TRAFFIC_MANAGE) manage(world, this, dt);
  }

  spawnBlocked(x, y) {
    return TRAFFIC_SPAWN_BLOCKED.some((blocked) => blocked(this.world, x, y));
  }

  step(dt) {
    const world = this.world;
    this.manageTraffic(dt);
    const drivers = [...this.vehicles],
      all = [world.ego, ...drivers];
    const extraTraffic = extraTrafficFor(world);
    // (what stands at the kerb that drivers ease past: buses at their stops, say)
    const standing = TRAFFIC_STANDING.flatMap((list) => list(world, this) ?? []);
    // (nobody steps onto a crosswalk, or off one, while the drivers move: sim/pedestrians.js Crowd.step)
    const crossing = world.crowd ? crossersOf(world.crowd.list) : null;
    const scene = { all, kinds: all.map(featureObstacle), extraTraffic, standing, crossing };
    for (let i = 0; i < all.length; i++) note(i, all[i]);
    for (let i = 0; i < drivers.length; i++) {
      this.stepVehicle(drivers[i], dt, scene, scene.kinds[i + 1]);
      note(i + 1, drivers[i]);
    }
  }

  // One driver's step, in stages that share `t`, what this step has found so far: where it is on its path,
  // the line it keeps to in its lane, what it follows, where it stops, and then the pedals and the wheel.
  // (The hook lists are gone through by index: they are frozen, and V8 makes an object for every turn of a
  // for...of over a frozen array.)
  // `scene` is what every driver sees this step: `all` the moving vehicles and `kinds` the obstacle record
  // of each one's registered feature (or null), `extraTraffic` the actors outside the fleet, `standing` what
  // stands at the kerb. `kind`: this driver's own obstacle record.
  stepVehicle(n, dt, scene, kind = featureObstacle(n)) {
    // A shuffle lasts one step. Even a rider held in place can have moved on the last step.
    if (n.kind === "bike") n.shuffleMps = undefined;
    // (with road closures on, say, every driver's way keeps out of a closed block)
    for (let i = 0; i < TRAFFIC_START.length; i++) TRAFFIC_START[i](this.world, n);
    if (this.heldInPlace(n, dt, scene)) return;
    const t = this.placeOnPath(n, kind);
    this.chooseLane(n, dt, t, scene);
    this.laneOffset(n, dt, t, scene);
    this.leaderOnPath(n, t, scene);
    this.leaderByBody(n, t, scene);
    this.leaderHolds(n, dt, t);
    this.controlAhead(n, dt, t, scene);
    this.stopLines(n, t, scene);
    this.junctionWaits(n, t);
    this.unstick(n, dt, t);
    this.featureHolds(n, dt, t, scene);
    this.drive(n, dt, t);
  }

  // A driver that is not driving its lane this step: frozen, waiting at the kerb to pull out, parking,
  // in a registered feature's manoeuvre, backing off or holding still. True when it has been stepped.
  heldInPlace(n, dt, { all, extraTraffic }) {
    const world = this.world;
    if (n.frozen > 0) {
      n.frozen -= dt;
      n.v = 0;
      return true;
    }
    if (anyHook(TRAFFIC_SPECIAL, world, this, n, dt, all, extraTraffic)) return true;
    if (n.pull && n.pull.wait > 0) {
      n.signal = n.pull.lat > 0 ? "left" : "right";
      if (this.pullClear(n, extraTraffic)) n.pull.wait -= dt;
      n.v = 0;
      return true;
    }
    // Still at the curb (a parked car close in front, or the driver slow to move off): look again
    // until the car is actually moving, and go back to waiting if someone is coming now.
    if (n.pull && !n.pull.moving) {
      if (n.v > 0.3) n.pull.moving = true;
      else if (!this.pullClear(n, extraTraffic)) {
        n.pull.t = 0;
        n.pull.wait = 0.5;
        n.v = 0;
        return true;
      }
    }
    if (n.parking) {
      this.parkStep(n, dt);
      return true;
    }
    if (anyHook(TRAFFIC_MANEUVER, world, this, n, dt)) return true;
    if (n.backoff) {
      this.backOff(n, dt);
      return true;
    }
    if (n.holdFor > 0) {
      n.holdFor -= dt;
      n.step(dt, { steer: n.delta, accel: -3 });
      if (n.v < 0) n.v = 0;
      return true;
    }
    return false;
  }

  // Where the driver is on its path: a finished lane change moves the path onto the new lane, the path is
  // recovered or re-planned where it needs to be, then extended and trimmed. Starts this step's `t`.
  placeOnPath(n, kind) {
    const world = this.world;
    const path = n.path;
    // (a registered feature's vehicle can keep a path of its own: a streetcar keeps to its track)
    const pathKind = kind?.pathPolicy?.(n);
    if (pathKind !== false) applyTrafficPathPolicy(world, path, pathKind ?? null);
    if (n.lc && n.lc.t >= n.lc.T) {
      const lane = this.map.lane(n.lc.edge, n.lc.to);
      if (lane && path.currentEdge().id === n.lc.edge)
        path.switchLane(n.lc.to, projectPoint(lane.pts, lane.cum, [n.x, n.y], null).s);
      n.lc = null;
      n.lcCooldown = 6;
    }
    let proj = locate(n, path);
    if (proj.beyond(RECOVER_M)) {
      this.recoverPath(n);
      proj = locate(n, path);
    }
    for (let i = 0; i < TRAFFIC_BEFORE_CORNER.length; i++)
      if (TRAFFIC_BEFORE_CORNER[i](world, n)) proj = locate(n, path);
    // (a long vehicle whose next turn would sweep its body over a car parked by the corner goes
    // another way: a school bus, say)
    for (let i = 0; i < TRAFFIC_CORNER.length; i++) if (TRAFFIC_CORNER[i](world, n, this)) proj = locate(n, path);
    // (a way through a block closed for an event, say, is re-planned while there is room)
    for (let i = 0; i < TRAFFIC_REPLAN.length; i++) if (TRAFFIC_REPLAN[i](world, n)) proj = locate(n, path);
    path.extend();
    path.trim();
    const edge = path.currentEdge();
    const spec = n.spec;
    const front = path.s + (spec.length - spec.rearOverhang);
    let leaderHold = null;
    for (let i = 0; i < TRAFFIC_LEADER_HOLD.length; i++) {
      const hold = TRAFFIC_LEADER_HOLD[i](world, n, path, front);
      if (hold && (!leaderHold || hold.gap < leaderHold.gap)) leaderHold = hold;
    }
    return new DriverStep(path, kind, proj, edge, spec, front, leaderHold);
  }

  // Lane changes, a call to give way, the stops registered features plan, a cyclist's place toward the
  // kerb, pulling over, and easing past what stands at the kerb.
  chooseLane(n, dt, t, { standing }) {
    const world = this.world;
    const { path, proj, edge, front, kind } = t;
    // lane change in progress: the lateral offset eases over the maneuver, then the path moves
    // onto the new lane
    // a call on this driver to give way, an emergency vehicle's, say: null, or `yielding`, the call it
    // pulls over and stops for
    const giveWay = firstHookResult(TRAFFIC_GIVE_WAY, world, this, n, proj, dt);
    const laneControl = firstHookResult(TRAFFIC_LANE_CONTROL, world, n, path, front);
    if (n.lc) {
      n.lc.t += dt;
      if (n.lc.edge !== edge.id) n.lc = null; // ran out of edge: the next junction's join takes over
    } else {
      n.lcCooldown = Math.max(0, (n.lcCooldown || 0) - dt);
      // (a registered feature's vehicle can change lanes its own way: a bus moves across to the curb lane
      // for its next stop, and otherwise only for a turn; a streetcar, on its track, never does)
      if (!anyHook(TRAFFIC_LANE_CHANGE, world, this, n, edge, front) && !laneControl) {
        if (!giveWay) this.maybeChangeLane(n, edge, front);
        else if (giveWay.yielding && n.kind !== "bike") this.maybeChangeLane(n, edge, front, true);
      }
    }
    let featureStop = Infinity;
    if (path.blockedTurn) featureStop = path.length - front - this.map.crossingHalfWidth(path.edges.at(-1).id);
    for (let i = 0; i < TRAFFIC_STOP.length; i++)
      featureStop = Math.min(featureStop, TRAFFIC_STOP[i](world, this, n, front, dt, proj) ?? Infinity);
    // a cyclist rides the right-hand side of the lane, clear of the car doors, or the empty parking
    // lane beside it: `keepRight` is where it is heading, `n.side` where it is now
    const keepRight = n.kind === "bike" ? this.curbside(n, edge, front, dt, proj) : 0;
    // pulling over to give way
    let pullShift = 0;
    for (let i = 0; i < TRAFFIC_PULL_OVER.length; i++)
      pullShift += TRAFFIC_PULL_OVER[i](world, this, n, edge, front, dt, giveWay);
    // Ease left to pass vehicles standing at the kerb (buses at their stops, say) and leave room beside
    // the kerb when needed.
    const parkedClearance = kind?.parkedClearance?.(n);
    if ((standing.length || parkedClearance) && n.kind !== "bike" && !kind?.ownLane) {
      const to = this.standingNudge(n, edge, standing, parkedClearance);
      n.nudge = (n.nudge || 0) + Math.max(-NUDGE_MPS * dt, Math.min(NUDGE_MPS * dt, to - (n.nudge || 0)));
    }
    t.giveWay = giveWay;
    t.laneControl = laneControl;
    t.featureStop = featureStop;
    t.keepRight = keepRight;
    t.pullShift = pullShift;
  }

  // The line the driver keeps to across its lane (`offset`, right of the path positive): its place in the
  // lane, a temporary corridor, going round an obstruction, a controlled lane, overtaking a cyclist, the
  // moves registered features have it make inside its lane, a parking manoeuvre, pulling out from the kerb
  // and rejoining its line.
  laneOffset(n, dt, t, { all }) {
    const world = this.world;
    const { path, edge, front, kind, giveWay, laneControl, keepRight, pullShift } = t;
    const corridor = firstHookResult(TRAFFIC_CORRIDOR, world, n, path, front);
    const corridorShift = corridor?.shift ?? 0;
    const bypass = firstHookResult(TRAFFIC_BYPASS, world, n, front, all, IDM),
      bypassShift = bypass?.shift ?? 0;
    const controlledShift = laneControl?.shift ?? 0;
    const overtaking = firstHookResult(
      TRAFFIC_OVERTAKING,
      world,
      n,
      edge,
      all,
      dt,
      !!(giveWay?.yielding || bypass || laneControl || corridor),
      IDM,
    );
    let offset =
      (n.kind === "bike" ? n.side : keepRight) +
      pullShift +
      (kind?.laneShift?.(n) ?? 0) +
      (n.nudge || 0) +
      (n.lc ? n.lc.dir * n.lc.width * smooth(n.lc.t / n.lc.T) : 0) +
      corridorShift +
      bypassShift +
      controlledShift;
    if (overtaking) offset += overtaking.shift;
    laneAsk.n = n;
    let earlyMoves = NO_MOVES;
    for (let i = 0; i < BEFORE_LANE_MOVES.length; i++) {
      laneAsk.offset = offset;
      laneAsk.moves = earlyMoves;
      const move = BEFORE_LANE_MOVES[i](world, n, front, false, dt, laneAsk);
      if (!move) continue;
      if (move.shift !== undefined) offset += move.shift;
      if (earlyMoves === NO_MOVES) earlyMoves = [];
      earlyMoves.push(move);
    }
    // what a registered feature moves it over for inside its lane, a pothole in its lane ahead, say (not
    // while changing lanes or going round something), and its speed ceiling for it; each is handed where
    // it keeps in the lane so far and the earlier moves (where each is heading, `aim`, and has got to, `now`)
    const laneBusy = !!(n.lc || corridorShift || bypassShift || controlledShift || overtaking || n.pull);
    let featureLimit = Infinity,
      laneMoves = NO_MOVES;
    for (let i = 0; i < TRAFFIC_LANE.length; i++) {
      laneAsk.offset = offset;
      laneAsk.moves = laneMoves;
      const r = TRAFFIC_LANE[i](world, n, front, laneBusy, dt, laneAsk);
      if (!r) continue;
      if (r.shift !== undefined) offset += r.shift;
      if (r.result?.limit != null) featureLimit = Math.min(featureLimit, r.result.limit);
      if (laneMoves === NO_MOVES) laneMoves = [];
      laneMoves.push(r);
    }
    const driverOverride = firstHookResult(TRAFFIC_DRIVER, world, n);
    if (driverOverride?.offset) offset += driverOverride.offset;
    const parkingPlan = firstHookResult(TRAFFIC_PARKING_PLAN, n, (n.driver || IDM).s0);
    if (parkingPlan) offset += parkingPlan.shift;
    // the line a registered feature has it keep to in its lane, over toward the middle between snowbanks
    // that push the parked cars out from the kerb, say: where it stops (`hold`), the move along its way
    // (`lineAt`) and the line it keeps to (`kept`) for what is in its way, and what it has moved so far
    let keepMoves = NO_MOVES,
      keptBy;
    for (let i = 0; i < TRAFFIC_KEEP.length; i++) {
      laneAsk.offset = offset;
      laneAsk.moves = keepMoves;
      const r = TRAFFIC_KEEP[i](world, n, front, laneBusy, dt, laneAsk);
      if (!r) continue;
      if (r.shift !== undefined) offset += r.shift;
      if (r.result?.limit != null) featureLimit = Math.min(featureLimit, r.result.limit);
      if (keepMoves === NO_MOVES) keepMoves = [];
      keepMoves.push(r);
      if (r.kept) keptBy ??= r;
    }
    laneAsk.n = null;
    laneAsk.moves = NO_MOVES;
    // The merge eases the path out to the lane, which also frees a car boxed in by the one parked
    // in front. It ends only once the car is moving, so a car still at the curb keeps signalling
    // and checking for a gap.
    if (n.pull) {
      n.pull.t += dt;
      offset += n.pull.lat * (1 - smooth(n.pull.t / n.pull.T));
      if (n.pull.t >= n.pull.T && n.pull.moving) n.pull = null;
    }

    // A line it keeps to on its way back into its lane (an emergency vehicle stood down, say), and whether
    // that line is still its own.
    const rejoin = firstHookResult(TRAFFIC_REJOIN, world, this, n, offset, dt);
    if (rejoin) offset = rejoin.offset;
    t.corridor = corridor;
    t.bypass = bypass;
    t.bypassShift = bypassShift;
    t.overtaking = overtaking;
    t.offset = offset;
    t.earlyMoves = earlyMoves;
    t.featureLimit = featureLimit;
    t.driverOverride = driverOverride;
    t.parkingPlan = parkingPlan;
    t.keepMoves = keepMoves;
    t.keptBy = keptBy;
    t.ownLine = !!rejoin?.own;
  }

  // Leader: nearest vehicle ahead on our path within LOOK_M (parked cars only when they
  // stick into the lane). Starts `t.gap`, `t.leadV` and `t.leader`.
  leaderOnPath(n, t, { all, kinds, extraTraffic }) {
    const { path, spec, corridor, laneControl, bypass, overtaking, keepMoves, offset, keptBy, keepRight } = t;
    const { parked } = this.world,
      index = polylineIndex(path.pts, path.cum);
    const { x, y } = n,
      far = LOOK_M + 5;
    const ahead = pathAhead;
    ahead.look(n, t, index, extraTraffic.length > 0);
    const { from, to, nudge, laneChange } = ahead;
    t.around = lookAround(all.length, x, y, far);
    for (let k = 0; k < t.around; k++) {
      const i = around[k],
        o = all[i];
      if (o !== n && !apart(o, x, y, far)) ahead.follow(o, kinds[i]);
    }
    // How far from the path anything can be in the way, beyond `reach`, unless a line of its own moves over
    // along the way: what is parked further out than that is passed over on what was measured before.
    let aside = Infinity;
    if (!corridor?.lineAt && !laneControl?.lineAt && !bypass?.lineAt && !keptBy && !keepMoves.some((m) => m.lineAt)) {
      let kept = Math.abs(keepRight) + Math.abs(nudge) + Math.abs(t.bypassShift) + Math.abs(overtaking?.shift ?? 0);
      for (let i = 0; i < keepMoves.length; i++) kept += Math.abs(keepMoves[i].now);
      aside = Math.max(kept, Math.abs(offset), Math.abs(laneChange ?? 0)) + ROUNDING_M;
    }
    const beside = parkedBeside(index, parked, x, y, LOOK_M, true);
    const ownWidth = spec.width,
      // (most stand well to the side of its path, too far for any vehicle this wide keeping to its lane)
      close =
        (ownWidth + WIDEST_M) / 2 + LEADER_MARGIN_M + aside < CLOSE_M ? closeBeside(index, featureObstacle) : beside;
    for (let i = 0; i < close.length; i++) {
      const b = close[i],
        { car, s } = b;
      if (b.kind === undefined) b.kind = featureObstacle(car);
      const { kind } = b;
      if (kind === null || !kind.long) {
        if (!(s > from && s <= to)) continue;
        if (Math.abs(b.lateral) > (ownWidth + b.width) / 2 + LEADER_MARGIN_M + aside) continue;
      }
      if (car === n || (b.cx - x) ** 2 + (b.cy - y) ** 2 > LOOK_M * LOOK_M || apart(car, x, y, far)) continue;
      ahead.follow(car, kind);
    }
    if (parked.activeDoors.length)
      for (const door of parked.doorsNear(x, y, LOOK_M))
        if (!apart(door, x, y, far)) ahead.follow(door, featureObstacle(door));
    for (const o of extraTraffic) if (o !== n && !apart(o, x, y, far)) ahead.follow(o, featureObstacle(o));
    t.beside = beside;
    t.gap = ahead.gap;
    t.leadV = ahead.leadV;
    t.leader = ahead.leader;
    ahead.done();
  }

  // Any part of a body in the driver's way, not only one whose middle is on its path: for a cyclist, a
  // registered feature's heavy vehicle, and every motor vehicle for the driven car.
  leaderByBody(n, t, scene) {
    const { kind } = t;
    if (n.kind === "bike") this.riderFollows(n, t, scene);
    if (kind?.heavy) this.heavyFollows(n, t, scene);
    if (n.kind === "bike") return;
    // Ordinary cars can swing across a stopped car too, especially through a wet-road turn:
    // forecast every motor vehicle's real body through the stopping distance.
    const { ego } = this.world,
      nose = n.spec.length - n.spec.rearOverhang - 1;
    if (kind?.noseFirst && n.toLocal(ego.x, ego.y).ahead < nose) return;
    const g = sweptBodyGap(n, ego, t.offset, LONG_BODY_LOOK_M);
    if (g !== null && g < t.gap) followBody(n, t, ego, g);
  }

  // A cyclist also stops for any part of a body across its way just ahead (a car turning across it, say), not
  // only for one whose middle is in its path, along the way it will actually ride: moving across, it lags the
  // line it steers for.
  riderFollows(n, t, { all, extraTraffic }) {
    const { parked } = this.world,
      { beside } = t,
      { x, y } = n,
      near = BODY_LOOK_M + 6;
    let ride = null;
    const check = (o) => {
      if (o === n || apart(o, x, y, near)) return;
      ride ??= rideAhead(n, t.front, t.proj.lateral, t.offset);
      const g = bodyOnPath(ride, o);
      if (g !== null && g < t.gap) followBody(n, t, o, g);
    };
    // (nearer than leaderOnPath looked)
    for (let k = 0; k < t.around; k++) check(all[around[k]]);
    for (let i = 0; i < beside.length; i++) {
      const { car, cx, cy } = beside[i];
      if ((cx - x) ** 2 + (cy - y) ** 2 <= near * near) check(car);
    }
    if (parked.activeDoors.length) for (const door of parked.doorsNear(x, y, near)) check(door);
    for (const o of extraTraffic) check(o);
  }

  // A registered feature's heavy vehicle (a bus, say), long and slow to stop, also stops for any part of a body
  // in its way over the next few metres (a car turning or crossing in front of it), its own body laid along its
  // path there (`noseFirst`: a school bus, say, not for anything already beside it, short of its front: a cyclist
  // that stopped by its side as it turned would wait for it in turn).
  heavyFollows(n, t, { all, extraTraffic }) {
    const { path, spec, kind, offset, beside } = t,
      { x, y } = n,
      body = n.obb(),
      reach = spec.length + LONG_BODY_LOOK_M + 6,
      nose = spec.length - spec.rearOverhang - 1,
      close = [],
      boxes = [];
    const look = (o) => {
      if (o === n || !(Math.abs(o.x - x) < reach && Math.abs(o.y - y) < reach)) return;
      const box = o.obb();
      if (obbOverlap(body, box, 0.05) || (kind.noseFirst && n.toLocal(o.x, o.y).ahead < nose)) return;
      close.push(o);
      boxes.push(box);
    };
    // (what leaderOnPath found around it, unless this one is long enough to look further)
    if (reach <= LOOK_M) for (let k = 0; k < t.around; k++) look(all[around[k]]);
    else for (let i = 0; i < all.length; i++) look(all[i]);
    if (reach <= LOOK_M) {
      for (let i = 0; i < beside.length; i++) {
        const { car, cx, cy } = beside[i];
        if ((cx - x) ** 2 + (cy - y) ** 2 <= reach * reach) look(car);
      }
    } else for (const o of this.world.parked.near(x, y, reach)) look(o);
    for (const o of extraTraffic) look(o);
    if (!close.length) return;
    const laid = { ...body };
    for (let d = 0.5; d <= LONG_BODY_LOOK_M && d < t.gap; d += 0.5) {
      const mid = Math.min(path.length, path.s + spec.length / 2 - spec.rearOverhang + d);
      laid.center = path.offsetPointAt(mid, offset);
      laid.heading = path.headingAt(mid);
      for (let k = 0; k < boxes.length; k++)
        if (obbOverlap(laid, boxes[k], 0.05)) {
          followBody(n, t, close[k], d - 0.5);
          return;
        }
    }
  }

  // What registered features have the driver keep back from or follow as a leader, its following policy,
  // and the lead it then has (`n.lead`).
  leaderHolds(n, dt, t) {
    const world = this.world;
    const { path, edge, front, offset, leaderHold, driverOverride } = t;
    let { gap, leadV, leader } = t;
    // (what a registered feature has traffic keep back from: the room the driven car reverses into
    // while it parks at its destination, say, sim/features/destination-parking.js)
    for (let i = 0; i < TRAFFIC_KEEP_BACK.length; i++) {
      const hold = TRAFFIC_KEEP_BACK[i](world, n, path, { dt, look: LOOK_M, isLong });
      if (hold && hold.gap < gap) {
        gap = Math.max(0.05, hold.gap);
        leadV = 0;
        leader = hold.vehicle;
      }
    }
    if (leaderHold && leaderHold.gap < gap) {
      gap = Math.max(0.05, leaderHold.gap);
      leadV = 0;
      leader = leaderHold.vehicle;
    }
    const specialLeader = firstHookResult(SPECIAL_LEADER, this, n, path, front, offset, edge.limit, LOOK_M);
    if (specialLeader && specialLeader.gap < gap) {
      gap = specialLeader.gap;
      leadV = specialLeader.vehicle.v;
      leader = specialLeader.vehicle;
    }
    const leadPolicy = firstHookResult(TRAFFIC_LEAD_POLICY, n, leader, edge.limit, (n.driver || IDM).s0);
    if (leadPolicy?.extraGap !== undefined) gap = Math.max(0.05, gap - leadPolicy.extraGap);
    if (driverOverride?.leadSpeed) leadV = driverOverride.leadSpeed(leader, leadV);
    // Back off only for the same physical leader, at its actual gap before any virtual hold.
    const id = leader?.id ?? null;
    if (n.standoff && n.lead?.id !== id) n.standoff = 0;
    t.vehicleGap = leader === t.leader ? t.gap : Infinity;
    n.lead = gap < Infinity ? { id, gap, v: leadV, ...leadPolicy?.fields } : null;
    t.gap = gap;
    t.leadV = leadV;
    t.leader = leader;
  }

  // The first traffic control ahead on the driver's path (a signal, a roundabout's yield line or a stop
  // sign): where it stops for it (`stopAt`), the speed ceilings coming up to it and through it, and
  // whether a registered feature holds it there.
  controlAhead(n, dt, t, { all }) {
    const world = this.world;
    const { path, front } = t;
    let stopAt = null,
      controlCap = Infinity;
    const approachSpeed = featureTrafficSpeed(world, n, front, APPROACH_TRAFFIC_SPEED);
    let signalCap = featureTrafficSpeed(world, n, front, CLEARING_TRAFFIC_SPEED);
    let heldAtControl = false,
      approach = null;
    for (let i = 0; i < TRAFFIC_CONTROL_START.length; i++) TRAFFIC_CONTROL_START[i](world, n);
    const way = wayOf(path),
      controls = way.controls();
    for (let c = 0; c < controls.length; c++) {
      const i = controls[c],
        e = path.edges[i];
      if (e.sEnd < path.s) continue;
      const ctl = controlAt(world, e.control, e.id);
      const lineS = pathLine(e, this.map.edges.get(e.id).length, ctl.s_line);
      const bumperToLine = lineS - front;
      if (bumperToLine < -1) continue;
      if (bumperToLine > 70) break;
      approach = ctl.id;
      // A short loop can put the same control back in view as soon as its line is behind us.
      if (bumperToLine >= STOP_ZONE_M && n.stopMem.state !== "approaching") n.stopMem.reset();
      const direction = ctl.type === "signal" ? firstHookResult(TRAFFIC_CONTROL, world, n, e.id) : null;
      if (direction) {
        heldAtControl = direction === "stop";
        if (heldAtControl) stopAt = bumperToLine;
      } else if (ctl.type === "signal") {
        // (the light for the way it goes: under a left arrow, only a left turn has a green)
        const st = movementSignal(
          approachPhase(this.map.intersections.get(e.control.id), e.id, world.t),
          way.turn(this.map, i),
        );
        const policy = firstHookResult(SIGNAL_POLICY, this, n, e, st);
        if (policy) {
          controlCap = policy.speed;
          if (policy.hold) stopAt = Math.max(0, bumperToLine);
        }
        const decision = firstHookResult(SIGNAL_DECISION, world, n, e, ctl, st, bumperToLine);
        const canStop = decision
          ? decision.stop
          : bumperToLine > (n.v * n.v) / (2 * Math.min(4, comfort().hardDecel)) + 1;
        if (decision && !decision.stop) signalCap = Math.min(signalCap, decision.speed_mps);
        const proceed = firstHookResult(SIGNAL_PROCEED, world, this, n, e, ctl, st, bumperToLine, canStop);
        if (st === "red" && this.rightOnRed(n, e, bumperToLine, front, dt)) stopAt = null;
        else if (!proceed && (st === "red" || (st === "yellow" && canStop))) stopAt = bumperToLine;
        else if (!proceed && st === "green" && firstHookResult(SIGNAL_HOLD, world, n, e, ctl, bumperToLine, all))
          stopAt = Math.max(0, bumperToLine);
      } else if (ctl.type === "yield") {
        // roundabout entry: wait at the line while someone in the ring would arrive first
        if (bumperToLine < 12 && ringBusy(this.map.roundabouts.get(ctl.roundabout), this.map.nodes.get(e.to), all, n))
          stopAt = bumperToLine;
      } else {
        const state = n.stopMem.update(ctl, bumperToLine, n.v, dt);
        if (anyHook(TRAFFIC_RELEASE_CONTROL, world, n, e, ctl, state, bumperToLine)) break;
        if (ctl.all_way) world.allWay.note(n, ctl, e.id, way.turn(this.map, i), bumperToLine, n.v, world);
        if (state !== "completed") stopAt = bumperToLine;
        // stopped: go when the junction is clear and, at a two-way stop, when nothing on the
        // through road would get there first; at an all-way stop, when it is its turn, and nothing
        // coming in on a street without a sign there (which does not stop) would get there first
        else if (
          this.boxBusy(n, e) ||
          (ctl.all_way
            ? world.allWay.status(n, world)?.go === false || this.unsignedComing(n, e.id)
            : // (a stop standing in for a grouped junction gives way there, as at an uncontrolled minor approach)
              firstHookResult(PRIORITY_JUNCTION, world, ctl)
              ? this.givesWay(n, e.id, e.sEnd - front)
              : this.crossComing(n, e.to))
        )
          stopAt = Math.max(0, bumperToLine);
      }
      break;
    }
    if (n.stopMem.controlId !== null && n.stopMem.controlId !== approach) n.stopMem.reset();
    t.stopAt = stopAt;
    t.controlCap = controlCap;
    t.signalCap = signalCap;
    t.approachSpeed = approachSpeed;
    t.heldAtControl = heldAtControl;
  }

  // The other lines it stops at: short of people on a crosswalk, a cyclist where the parking lane ends,
  // where it gives way and where it parks; then stopping there, and hanging back.
  stopLines(n, t, { crossing }) {
    const world = this.world;
    const { path, spec, front, proj, offset, giveWay, parkingPlan } = t;
    let { stopAt, gap, leadV } = t;
    // crowd.pxo keeps a PXO occupied until the far curb, in every lane (sim/pxo.js).
    const cw = crosswalkConflict(
      path.pts,
      path.cum,
      front - 2,
      front + 35,
      world.crowd,
      spec.width / 2 + 0.9 + (n.kind === "bike" ? Math.abs(n.side) : 0),
      crossing,
    );
    // A cyclist whose nose has already crossed the walk clears it; stopping with the
    // bicycle across it traps a pedestrian beside its rear. People in front still have priority.
    const clearingWalk =
      n.kind === "bike" &&
      cw &&
      cw.s < front &&
      n.toLocal(cw.ped.x, cw.ped.y).ahead < spec.length - spec.rearOverhang &&
      bodyOnPath(rideAhead(n, front, proj.lateral, offset), cw.ped) === null;
    if (cw && !clearingWalk) stopAt = stopAt === null ? cw.s - front - 2 : Math.min(stopAt, cw.s - front - 2);
    // a cyclist that cannot move back into the lane yet waits where the parking lane ends
    if (n.kind === "bike" && n.stripHold != null)
      stopAt = stopAt === null ? n.stripHold - front : Math.min(stopAt, n.stripHold - front);
    // giving way: stop where it chose to when the call came
    for (let i = 0; i < TRAFFIC_STOP_AT.length; i++) {
      const at = TRAFFIC_STOP_AT[i](world, this, n, front, giveWay);
      if (at !== null) stopAt = stopAt === null ? at : Math.min(stopAt, at);
    }
    if (parkingPlan?.stop != null) stopAt = stopAt === null ? parkingPlan.stop : Math.min(stopAt, parkingPlan.stop);
    if (stopAt !== null && stopAt < gap) {
      gap = Math.max(0.05, stopAt);
      leadV = 0;
    }
    // hanging back from what it must not follow closely (an emergency vehicle ahead going its way, say),
    // as from a car nearer than it is
    for (let i = 0; i < TRAFFIC_HANG_BACK.length; i++) {
      const back = TRAFFIC_HANG_BACK[i](world, this, n, path, front);
      if (back && back.gap < gap) {
        gap = Math.max(0.05, back.gap);
        leadV = back.v;
      }
    }
    t.stopAt = stopAt;
    t.gap = gap;
    t.leadV = leadV;
  }

  // The turn coming up: its indicator, and waiting at the junction for oncoming traffic, a cyclist on the
  // right, traffic with the right of way and a busy junction box. Sets `t.cur`, the edge it is on.
  junctionWaits(n, t) {
    const world = this.world;
    const { path, edge, front, parkingPlan, stopAt } = t;
    let { gap, leadV } = t;
    const { edges } = path;
    let ji = 0;
    while (ji < edges.length && !(edges[ji].sEnd > front)) ji++;
    const cur = ji < edges.length ? edges[ji] : undefined;
    const toNode = cur ? cur.sEnd - front : Infinity;
    // (past the end of its path, `cur` is gone: no turn)
    const turn = cur ? wayOf(path).turn(this.map, ji) : "straight";
    n.signal = n.pull
      ? n.pull.lat > 0
        ? "left"
        : "right"
      : n.lc
        ? n.lc.dir < 0
          ? "left"
          : "right"
        : toNode < 35 && (turn === "left" || turn === "right")
          ? turn
          : null;
    const indicated = firstHookResult(TRAFFIC_INDICATOR, n);
    if (indicated) n.signal = indicated.signal;
    if (parkingPlan) n.signal = parkingPlan.signal;
    // turning left: yield to oncoming traffic before crossing its lane
    if (stopAt === null && turn === "left" && toNode > 3 && toNode < 25 && this.oncoming(n, cur.to)) {
      gap = Math.min(gap, Math.max(0.05, toNode - 5));
      leadV = 0;
    }
    // Yield to a cyclist on the right when crossing its line or turning left into the same lane.
    if (n.kind !== "bike" && (turn === "right" || turn === "left") && toNode < HOOK_LOOK_M) {
      const half = this.map.crossingHalfWidth(cur.id),
        hold = toNode - half - 1,
        leftExit = turn === "left" ? edges[ji + 1] : null;
      if (hold > (n.v * n.v) / (2 * comfort().decel) - 0.5 && this.cyclistOnRight(n, cur.to, toNode, half, leftExit)) {
        gap = Math.min(gap, Math.max(0.05, hold));
        leadV = 0;
      }
    }
    // junction with no sign or signal ahead: yield to anyone already crossing it, and give way
    // at the line to traffic with the right of way (sim/priority.js) that would get there first
    if (stopAt === null) {
      const next = cur; // the first edge that ends ahead
      // (and, coming in on a street without a sign to an all-way stop, to one pulling away from its line)
      // A ring's entry vertices are not crossing junctions: circulating traffic has priority.
      // Its leader checks above still hold it behind any vehicle obstructing its own lane.
      if (
        next &&
        !next.control &&
        !this.map.edges.get(next.id).ring &&
        toNode > 5 &&
        toNode < 25 &&
        this.isJunction(next.to) &&
        (this.boxBusy(n, next) || this.allWayLeaving(n, next.to))
      ) {
        gap = Math.min(gap, Math.max(0.05, toNode - 6));
        leadV = 0;
      }
      const rule = next && !next.control ? this.map.priorityOf(next.id) : null;
      if (rule && rule.rule !== "major" && toNode < GIVE_WAY_LOOK_M) {
        const toLine = pathLine(next, this.map.edges.get(next.id).length, rule.s_line) - front;
        if (toLine > -1 && this.givesWay(n, next.id, toNode)) {
          gap = Math.min(gap, Math.max(0.05, toLine));
          leadV = 0;
        }
      }
    }
    // intersection box rule for signals too: don't enter while a crossing car is inside
    if (stopAt === null && edge.control && controlAt(world, edge.control, edge.id).type === "signal") {
      const lineS = pathLine(edge, this.map.edges.get(edge.id).length, edge.control.s_line);
      const b = lineS - front;
      if (b > -1 && b < 6 && this.boxBusy(n, edge)) {
        gap = Math.min(gap, Math.max(0.05, b));
        leadV = 0;
      }
    }
    t.gap = gap;
    t.leadV = leadV;
    t.cur = cur;
  }

  // Getting out of a standoff: backing up for someone nose to nose with it, and giving up a stop it has
  // waited at long enough with the way clear.
  unstick(n, dt, t) {
    const { leader, stopAt, heldAtControl, cur } = t;
    let { gap, leadV } = t;
    // nose to nose with someone stopped in our path who is waiting for us in turn (a car turning
    // across our lane, say): after a few seconds, back up and let them through
    if (
      leader &&
      !leader.parked &&
      n.v < 0.2 &&
      t.vehicleGap < 5 &&
      Math.abs(leader.v) < 0.3 &&
      Math.abs(wrap(leader.psi - n.psi)) > 2.2
    ) {
      n.standoff = (n.standoff || 0) + dt;
      if (n.standoff > 3) {
        n.standoff = 0;
        n.backoff = { left: 6, t: 0 };
      }
    } else n.standoff = 0;
    // After ~15 s stopped at a clear control with no vehicle blocking, abandon the virtual leader.
    if (n.v < 0.2 && gap < 3) n.waiting += dt;
    else n.waiting = 0;
    if (
      n.waiting > 15 &&
      stopAt !== null &&
      stopAt < 1 &&
      n.stripHold == null &&
      leadV === 0 &&
      !heldAtControl &&
      !this.blockedByVehicle(n) &&
      !(cur && this.crossComing(n, cur.to))
    ) {
      gap = Infinity;
      leadV = n.v0;
      n.waiting = 0;
    }
    t.gap = gap;
    t.leadV = leadV;
  }

  // Where registered features, the junction box, a corridor, going round an obstruction and a controlled
  // lane have it stop, after the checks above, which still hold on the way there; and the speed ceiling
  // and the handling registered features give it (`t.featureControls`).
  featureHolds(n, dt, t, { all }) {
    const world = this.world;
    const { front, featureStop, corridor, bypass, laneControl, earlyMoves, keepMoves } = t;
    let { gap, leadV, featureLimit } = t;
    // where a registered feature has it stop, after the checks above, which still hold on the way there:
    // behind a bus signalling to pull out from its stop, letting it out, or for a school bus with its
    // reds flashing, say
    for (let i = 0; i < TRAFFIC_HOLD_BUSES.length; i++) {
      const at = TRAFFIC_HOLD_BUSES[i](world, this, n, front, all);
      if (at != null && at < gap) {
        gap = Math.max(0.05, at);
        leadV = 0;
      }
    }
    if (featureStop < gap) {
      gap = Math.max(0.05, featureStop);
      leadV = 0;
    }
    // where a registered feature has it stop: not passing a streetcar with its doors open on the side its
    // riders use, or short of a level crossing's tracks for a train coming, say
    for (let i = 0; i < TRAFFIC_HOLD.length; i++) {
      const at = TRAFFIC_HOLD[i](world, this, n, front, all);
      if (at != null && at < gap) {
        gap = Math.max(0.05, at);
        leadV = 0;
      }
    }
    // at a signal: at the line, while traffic past the junction leaves no room to clear it
    // (sim/junction-box.js; not a cyclist)
    const forBox = boxHold(this.map, n, front, all);
    if (forBox !== null && forBox < gap) {
      gap = Math.max(0.05, forBox);
      leadV = 0;
    }
    const corridorStop = corridor?.stop?.();
    if (corridorStop != null && corridorStop < gap) {
      gap = Math.max(0.05, corridorStop);
      leadV = 0;
    }
    if (bypass?.waitGap != null && bypass.waitGap < gap) {
      gap = Math.max(0.05, bypass.waitGap);
      leadV = 0;
    }
    const controlledStop = laneControl?.stop();
    if (controlledStop && controlledStop.gap < gap) {
      gap = Math.max(0.05, controlledStop.gap);
      leadV = controlledStop.v;
    }
    for (let i = 0; i < AFTER_MERGE.length; i++) {
      const stop = AFTER_MERGE[i](world, this, n, front, dt);
      if (stop !== null && stop < gap) {
        gap = Math.max(0.05, stop);
        leadV = 0;
      }
    }
    // where a registered feature's line has it stop: between snowbanks, say, short of the one-car stretch
    // until it is its turn (once it could stop there: otherwise it has the way)
    for (let i = 0; i < earlyMoves.length + keepMoves.length; i++) {
      const { hold } = i < earlyMoves.length ? earlyMoves[i] : keepMoves[i - earlyMoves.length];
      if (hold == null) continue;
      const g = hold - front;
      if (g > -1 && g < gap && g > (n.v * n.v) / (2 * Math.min(4, comfort().hardDecel)) - 1) {
        gap = Math.max(0.05, g);
        leadV = 0;
      }
    }
    // where a registered feature has it stop, and its speed ceiling: for Canada geese, say, slowing while a
    // gaggle comes up to the kerb ahead and stopping short of their way across until the last is off the
    // roadway (once it could stop there, `canStop`: otherwise it carries on); or short of the barricade
    // across a block closed for an event, on a way that could not be changed in time; and how it has the
    // driver handle the car (`controls`)
    let featureControls = null;
    for (let i = 0; i < TRAFFIC_YIELD.length; i++) {
      const y = TRAFFIC_YIELD[i](world, n, front);
      if (!y) continue;
      if (y.limit != null) featureLimit = Math.min(featureLimit, y.limit);
      if (y.controls) featureControls ||= y.controls;
      if (y.hold == null) continue;
      const g = y.hold - front;
      if (g > -1 && g < gap && (!y.canStop || g > (n.v * n.v) / (2 * Math.min(4, comfort().hardDecel)) - 1)) {
        gap = Math.max(0.05, g);
        leadV = 0;
      }
    }
    t.gap = gap;
    t.leadV = leadV;
    t.featureLimit = featureLimit;
    t.featureControls = featureControls;
  }

  // The driver's speed (the Intelligent Driver Model toward the lowest ceiling, behind what it follows) and
  // its wheel (pure pursuit of its line), then the step; or, wedged at an angle to its lane, a new path.
  drive(n, dt, t) {
    const world = this.world;
    const { path, edge, front, proj, offset, corridor, bypass, laneControl, leader, driverOverride } = t;
    const { controlCap, signalCap, approachSpeed, featureLimit, featureControls, gap, leadV, kind } = t;
    // curvature-limited desired speed: slow in time for every bend in the next 40 m
    const vCurve = curveSpeed(path, path.s);
    const limit = Math.min(
      edge.limit,
      this.zoneLimit(path, front),
      featureTrafficSpeed(world, n, front, EDGE_TRAFFIC_SPEED, edge.limit),
      corridor?.limit ?? Infinity,
      bypass?.limit ?? Infinity,
      laneControl?.limit ?? Infinity,
    );
    const vFollow = featureTrafficSpeed(world, n, front, FOLLOWING_TRAFFIC_SPEED, {
      leader,
      skipFollowing: driverOverride?.skipFollowing,
    });
    const v0 = Math.min(
      kind?.fixedCruise ? n.v0 : n.v0 * weather.speed,
      limit * (kind?.heavy ? 0.95 : (driverOverride?.speedFactor ?? 1.05)) * weather.speed,
      vCurve,
      controlCap,
      signalCap,
      approachSpeed,
      n.pull ? 5 : Infinity,
      vFollow,
      featureTrafficSpeed(world, n, front, ORDINARY_TRAFFIC_SPEED),
      featureLimit,
      featureTrafficSpeed(world, n, front),
    );
    const D = n.driver || IDM;
    let a;
    if (v0 <= 0) a = -Math.min(6, comfort().hardDecel * 1.1);
    else if (gap === Infinity) a = D.aMax * (1 - (n.v / v0) ** 4);
    else {
      const dv = n.v - leadV;
      // on a slippery road drivers leave more room and brake more gently
      const grip = Math.min(1, comfort().decel / 2.5);
      const b = D.b * grip,
        T = D.T / Math.max(0.5, grip);
      const sStar = D.s0 + Math.max(0, n.v * T + (n.v * dv) / (2 * Math.sqrt(D.aMax * b)));
      a = D.aMax * (1 - (n.v / v0) ** 4 - (sStar / Math.max(gap, 0.1)) ** 2);
    }
    if (driverOverride?.brake) a = driverOverride.brake(leader, gap, a);
    a = Math.max(-Math.min(6, comfort().hardDecel * 1.1), Math.min(D.aMax, a));
    // standing still, a driver takes a moment to notice the way is clear and move off
    if (n.v < 0.3 && a > 0.2) {
      n.ready = (n.ready || 0) + dt;
      if (n.ready < (D.react || 0)) a = -1;
    } else if (n.v > 1) n.ready = 0;
    if (n.v < 0.05 && a < 0) a = -1; // stopped: hold the brakes rather than creep
    // wedged at an angle to its lane (a turn taken wide, then blocked): rebase its path
    if (n.waiting > 10 && Math.abs(wrap(n.psi - path.headingAt(path.s))) > 0.35) {
      this.recoverPath(n);
      return;
    }
    // stopped close behind something it is moving out round, a cyclist puts a foot down and
    // shuffles the bicycle across rather than rolling forward into it
    if (n.kind === "bike" && n.v < 0.3 && gap < SHUFFLE_GAP_M) {
      const turn = wrap(path.headingAt(path.s) - n.psi);
      if (Math.abs(offset - proj.lateral) > SHUFFLE_TOLERANCE_M || Math.abs(turn) > 0.02)
        this.shuffle(n, offset - proj.lateral, turn, dt);
    }
    const steer = purePursuit(n, path, path.s, offset);
    // (where a registered feature has the driver ease the pedals and the wheel, on or coming up to black
    // ice, say, short of braking harder than it ever does but in an emergency)
    if (featureControls && a > -D.b) n.step(dt, featureControls(n, steer, a, dt));
    else n.step(dt, { steer, accel: a });
    if (n.v < 0) n.v = 0;
  }

  // How far left of its usual line (negative) a driver eases to pass a vehicle standing at the kerb
  // just ahead or beside it (`standing`: a bus at its stop, say; see NUDGE_MPS), or around a car parked
  // inside its usual leader margin.
  standingNudge(n, pe, standing, parkedClearance, line = 0) {
    const e = this.map.edges.get(pe.id),
      path = n.path,
      spec = n.spec;
    const rider = n.kind === "bike",
      room = rider ? line : e.lane_width / 2 - spec.width / 2 - 0.1,
      index = polylineIndex(path.pts, path.cum);
    let nudge = 0;
    const look = rider ? SHUFFLE_GAP_M : NUDGE_LOOK_M,
      reach = look + 15;
    for (const o of parkedClearance ? standing.concat(this.world.parked.near(n.x, n.y, reach)) : standing) {
      if (Math.abs(o.x - n.x) > reach || Math.abs(o.y - n.y) > reach) continue;
      if (rider && (!o.parked || o.edge !== pe.id || o.curb !== "right")) continue;
      // A rider starts only for its own blocker. Once clear of its line the blocker stops being a leader.
      if (rider && !riderLeftOfLine(n, line) && o.id !== n.lead?.id) continue;
      if (!o.parked && !featureObstacle(o)?.standing?.(o)) continue;
      const [cx, cy] = o.center,
        bs = o.spec;
      index.find(cx, cy);
      // (until the car's rear is past its front)
      if (
        index.s - path.s < -(bs.length / 2 + spec.rearOverhang) ||
        index.s - path.s > look + bs.length ||
        index.lateral <= 0
      )
        continue;
      // (clear of it all along its body, where the leader check looks for it: it may stand at an angle)
      const ux = Math.cos(o.psi),
        uy = Math.sin(o.psi),
        middle = bs.length / 2 - bs.rearOverhang,
        nose = bs.length - bs.rearOverhang - 1;
      index.find(o.x, o.y);
      let { lateral } = index;
      index.find(o.x + ux * middle, o.y + uy * middle);
      lateral = Math.min(lateral, index.lateral);
      index.find(o.x + ux * nose, o.y + uy * nose);
      lateral = Math.min(lateral, index.lateral);
      const need = (spec.width + bs.width) / 2 + LEADER_MARGIN_M + 0.01 - (lateral - line);
      if (need > 0 && need <= room) {
        // A stopped rider can finish its shuffle this far short of the line it steers for.
        const shift = rider ? Math.min(room, need + SHUFFLE_TOLERANCE_M) : need;
        nudge = Math.min(nudge, -shift);
      }
    }
    return nudge;
  }

  // The limit of a school or playground zone in effect at the front of a vehicle on `path`, or one
  // that starts within ZONE_AHEAD_M of it, so that it slows on the way in (sim/speed-zones.js);
  // Infinity when there is none.
  zoneLimit(path, front) {
    const clock = this.world.clock;
    if (!clock || !this.map.zoneSpans.size) return Infinity;
    const { edges, zoneSpans } = this.map,
      way = wayOf(path);
    if (way.zonedOf !== zoneSpans) {
      way.zonedOf = zoneSpans;
      way.zoned = path.edges.some((pe) => zoneSpans.has(pe.id));
    }
    if (!way.zoned) return Infinity;
    for (let i = 0, s = front; i < path.edges.length; i++) {
      const pe = path.edges[i];
      // (its front, then the point ahead of it, on the first edge that ends past each)
      while (s < pe.sEnd) {
        const e = zoneSpans.has(pe.id) ? edges.get(pe.id) : null;
        if (
          e &&
          zoneAt(zoneSpans, pe.id, (Math.max(0, s - pe.sStart) * e.length) / Math.max(1e-6, pe.sEnd - pe.sStart), clock)
        )
          return ZONE_LIMIT_MPS;
        if (s !== front) return Infinity;
        s = front + ZONE_AHEAD_M;
      }
    }
    return Infinity;
  }

  // Reverse slowly, straight back, until clear by `left` meters, blocked behind, or out of time;
  // then hold a few seconds while the other vehicle goes.
  backOff(n, dt) {
    const b = n.backoff;
    b.t += dt;
    b.left -= Math.abs(n.v) * dt;
    let behind = Infinity,
      swept = false;
    // (the room it reverses into: its body moved BACK_CLEAR_M straight back. A car stopped behind it at
    // an angle, or off to one side, has its centre outside the strip straight behind but its corner in
    // that room.)
    const box = n.obb(),
      c = Math.cos(n.psi),
      s = Math.sin(n.psi);
    const room = {
      ...box,
      center: [box.center[0] - (c * BACK_CLEAR_M) / 2, box.center[1] - (s * BACK_CLEAR_M) / 2],
      halfLength: box.halfLength + BACK_CLEAR_M / 2,
    };
    // obstaclesNear lists the rest of the world, not the driven car.
    for (const o of this.world.obstaclesNear(n.x, n.y, 12).concat(this.world.ego)) {
      if (o === n) continue;
      const l = n.toLocal(o.x, o.y);
      if (l.ahead < 0 && Math.abs(l.right) < 1.6)
        behind = Math.min(
          behind,
          -l.ahead - n.spec.rearOverhang - (o.spec ? o.spec.length - o.spec.rearOverhang : 3.6),
        );
      if (!swept && l.ahead < 0 && o.obb && obbOverlap(room, o.obb(), 0)) swept = true;
    }
    const done = b.left <= 0 || b.t > 7 || behind < BACK_CLEAR_M || swept;
    n.step(dt, { steer: 0, accel: done ? (n.v < -0.05 ? 3 : 0) : Math.max(-1.5, (-1.5 - n.v) * 1.5), reverse: true });
    n.signal = null;
    if (done && n.v > -0.05) {
      n.v = 0;
      n.backoff = null;
      n.holdFor = 5;
    }
  }

  // Reserve a vacant curb slot on a driver's current lane. The car indicates, slows, moves
  // smoothly into the bay and stops; it becomes a persistent parked obstacle at its actual pose.
  maybePark() {
    for (const n of this.vehicles) {
      if (!ordinaryCar(n) || n.pull || isParkingTraffic(n) || n.lc || n.backoff || n.frozen > 0) continue;
      const edge = n.path.currentEdge(),
        lane = this.map.lane(edge.id, edge.lane);
      const e = this.map.edges.get(edge.id);
      const choices = this.world.parked.slots.filter((slot) => {
        if (slot.edge !== edge.id || slot.occupant || slot.reserved) return false;
        if (edge.lane !== (slot.curb === "right" ? e.lanes - 1 : 0)) return false;
        const p = projectPoint(n.path.pts, n.path.cum, [slot.x, slot.y]);
        const ahead = p.s - n.path.s;
        return (
          ahead > Math.max(18, (n.v * n.v) / (2 * comfort().decel) + 8) &&
          ahead < 60 &&
          Math.abs(p.lateral) < 4.5 &&
          this.world
            .obstaclesNear(slot.x, slot.y, 14)
            .concat(this.world.ego)
            .every((o) => o === n || Math.hypot(o.x - slot.x, o.y - slot.y) > 13)
        );
      });
      if (!lane || !choices.length) continue;
      const slot = choices[Math.floor(this.parkingEvents() * choices.length)];
      const p = projectPoint(n.path.pts, n.path.cum, [slot.x, slot.y]);
      reserveSlot(this.map, slot, n);
      n.parking = { slot, start: n.path.s, end: p.s, lat: p.lateral, t: 0 };
      n.signal = slot.curb;
      return n;
    }
    return null;
  }

  parkStep(n, dt) {
    const park = n.parking;
    if (park.slot.reserved?.owner !== n) {
      n.parking = null;
      n.signal = null;
      return;
    }
    park.t += dt;
    const p = projectPoint(n.path.pts, n.path.cum, [n.x, n.y]);
    n.path.s = p.s;
    const room = park.end - p.s;
    const offset = park.lat * smooth((14 - room) / 9);
    const target = Math.min(3, Math.sqrt(2 * comfort().decel * Math.max(0, room - 0.2)));
    const box = n.obb();
    const defaultReach = n.v * 0.8;
    const reach = Math.max(0.5, firstHookResult(TRAFFIC_PARKING_REACH, this.world, n, defaultReach) ?? defaultReach);
    box.center = [box.center[0] + (Math.cos(n.psi) * reach) / 2, box.center[1] + (Math.sin(n.psi) * reach) / 2];
    box.halfLength += reach / 2;
    box.halfWidth += 0.15;
    const blocked = this.world
      .obstaclesNear(n.x, n.y, 12)
      .concat(this.world.ego)
      .some((o) => o !== n && obbOverlap(box, o.obb(), 0.2));
    n.step(dt, {
      steer: purePursuit(n, n.path, p.s, offset),
      accel: blocked ? -comfort().hardDecel : speedControl(n.v, target),
    });
    if (n.v < 0) n.v = 0;
    if (room < 0.6 && n.v < 0.2 && Math.abs(p.lateral - park.lat) < 0.45) {
      n.v = n.a = n.vy = n.r = 0;
      n.signal = null;
      n.edge = park.slot.edge;
      n.curb = park.slot.curb;
      n.slot = park.slot;
      n.parking = null;
      this.vehicles.splice(this.vehicles.indexOf(n), 1);
      this.world.parked.add(n);
    } else if (park.t > 35 || room < -2) {
      releaseSlot(park.slot, n);
      n.parking = null;
      n.signal = null;
    }
  }

  // A car parked 20 to 90 m ahead of the ego gets ready to pull out. It becomes traffic; to keep the
  // count steady, the traffic car farthest from the ego (well out of sight) leaves.
  maybePullOut() {
    const world = this.world,
      ego = world.ego;
    const cx = ego.x + Math.cos(ego.psi) * 55,
      cy = ego.y + Math.sin(ego.psi) * 55;
    const near = world.parked.near(cx, cy, 45).filter((c) => {
      const l = ego.toLocal(c.x, c.y);
      return l.ahead > 20 && l.ahead < 90 && c.edge && !c.door && !c.stay;
    });
    if (!near.length) return null;
    const car = near[Math.floor(this.events() * near.length)];
    return this.startPullOut(car);
  }

  // Authored challenges use the same transition, gap acceptance and merge physics as background traffic.
  startPullOut(car) {
    const world = this.world,
      ego = world.ego,
      map = this.map;
    const e = map.edges.get(car.edge);
    if (!e) return null;
    const laneIdx = car.curb === "right" ? e.lanes - 1 : 0;
    const lane = map.lane(e.id, laneIdx);
    if (!lane) return null;
    const proj = projectPoint(lane.pts, lane.cum, [car.x, car.y], null);
    if (!proj || proj.s < 6 || proj.s > lane.length - 20 || Math.abs(proj.lateral) > 4.5) return null;
    const v = new TrafficVehicle(car.x, car.y, car.psi, 0);
    v.path = new NpcPath(map, this.random, { world });
    // The kerb may be inside the barricades. Check the starting edge before giving up the bay.
    for (const start of TRAFFIC_START) start(world, v);
    if (v.path.closures?.closed.has(e.id)) return null;
    applyTrafficPathPolicy(world, v.path);
    v.path.start(e.id, laneIdx, proj.s);
    if (v.path.blockedTurn || !world.parked.remove(car)) return null;
    v.id = `car_p${++this.pulled}`;
    v.color = car.color;
    v.style = car.style;
    v.v0 = e.limit * (0.85 + this.events() * 0.2);
    v.driver = driverProfile(this.events);
    v.stopMem = new StopMemory();
    v.frozen = 0;
    v.waiting = 0;
    v.parked = false;
    v.pull = { lat: proj.lateral, t: 0, T: 3.5, wait: 1.5 + this.events() * 2.5 };
    this.vehicles.push(v);
    const cars = this.vehicles.filter(ordinaryCar);
    if (cars.length > this.target) {
      let far = null;
      for (const k of cars) {
        if (k.pull || isParkingTraffic(k)) continue;
        const d = Math.hypot(k.x - ego.x, k.y - ego.y);
        if (d > 150 && (!far || d > far.d)) far = { k, d };
      }
      if (far) this.vehicles.splice(this.vehicles.indexOf(far.k), 1);
    }
    return v;
  }

  // Nothing in the lane coming up behind within a few seconds (less for an assertive driver), and
  // nothing stopped right in front.
  pullClear(n, extraTraffic = extraTrafficFor(this.world)) {
    // (unless a registered feature has it wait: traffic in a one-car stretch between snowbanks, say)
    for (const may of TRAFFIC_PULL_OUT) if (!may(this.world, n)) return false;
    const path = n.path;
    const gap = Math.max(n.pull?.T || 3.5, n.driver && n.driver.T < 1.05 ? 3.5 : 5) + 1.5;
    const traffic = extraTraffic.length ? this.vehicles.concat(extraTraffic) : this.vehicles;
    for (let i = -1; i < traffic.length; i++) {
      const o = i < 0 ? this.world.ego : traffic[i];
      if (o === n || Math.abs(o.x - n.x) > 70 || Math.abs(o.y - n.y) > 70) continue;
      const dx = n.x - o.x,
        dy = n.y - o.y,
        distance = Math.hypot(dx, dy);
      const closing = dx * Math.cos(o.psi) + dy * Math.sin(o.psi);
      const side = Math.abs(dx * Math.sin(o.psi) - dy * Math.cos(o.psi));
      if (distance < 12 || (closing > 0 && side < 5.5 && distance < o.v * gap + 8)) return false;
      const p = projectPoint(path.pts, path.cum, [o.x, o.y], null);
      if (!p || Math.abs(p.lateral) > 3.5) continue;
      const ds = p.s - path.s;
      if (Math.abs(ds) < 9) return false;
      if (ds <= -1 && ds > -60 && o.v > 0.5 && (-ds - 5) / o.v < gap) return false;
    }
    return true;
  }

  // Where a cyclist rides across its lane (see STRIP_MIN_M): it takes the parking lane or moves back
  // into the traffic lane, eases `n.side` toward it and returns it. `n.stripHold` is where it must
  // stop, in the parking lane, while it waits to move back.
  curbside(n, pe, front, dt, proj) {
    const e = this.map.edges.get(pe.id);
    const inLane = Math.max(0, e.lane_width / 2 - 0.75),
      strip = stripOffset(e, pe.lane);
    if (n.side === undefined) n.side = inLane;
    const end = strip === null ? front : this.stripEnd(n.path, pe, front);
    n.stripHold = null;
    // (a parked car on the next street is passed only once the rider is crossing the junction, its
    // front at the crossing street, but where the street just carries on, as round a bend, it is
    // passed like one on this street)
    const across = end > pe.sEnd && this.isJunction(pe.to) && front < pe.sEnd - this.map.crossingHalfWidth(pe.id);
    const leave = strip === null || (end - front < STRIP_LEAVE_M + STRIP_LEAVE_S * n.v && !across);
    // A wide parked body can still block the rider's in-lane line. From rest, shuffle only
    // toward the lane centre and hold that line until the bicycle's rear has passed.
    const nudge =
      !n.strip && (riderLeftOfLine(n, inLane) || (n.v < 0.3 && n.lead?.gap < SHUFFLE_GAP_M))
        ? this.standingNudge(n, pe, NO_MOVES, true, inLane)
        : 0;
    if (n.strip) {
      if (leave) {
        if (this.laneClear(n, e)) n.strip = false;
        else if (strip === null) {
          n.stripHold = front;
          return n.side;
        } else n.stripHold = end - STRIP_HOLD_M;
      }
    } else if (!nudge && !leave && (across || end - front > STRIP_ENTER_M)) n.strip = true;
    const target = n.strip ? strip : inLane + nudge;
    if (nudge && target < proj.lateral) {
      // Check the whole sideways move, including anyone on foot alongside the rider.
      const box = n.obb(),
        half = (target - proj.lateral) / 2;
      box.center[0] += Math.sin(n.psi) * half;
      box.center[1] -= Math.cos(n.psi) * half;
      box.halfWidth -= half;
      if (
        !this.laneClear(n, e) ||
        this.world.obstaclesNear(n.x, n.y, BODY_LOOK_M).some((o) => o !== n && o.obb && obbOverlap(box, o.obb(), 0.1))
      ) {
        n.side = proj.lateral;
        return n.side;
      }
    }
    // (a bicycle moves across only as it rolls forward)
    const rate = Math.min(SIDE_MPS, SIDE_PER_MPS * Math.max(0, n.v) + SHUFFLE_MPS) * dt;
    n.side += Math.max(-rate, Math.min(rate, target - n.side));
    // The parked vehicle remains a leader until the rider has actually moved clear.
    return nudge ? Math.max(target, proj.lateral) : target;
  }

  // Where the parking lane a cyclist rides in ends ahead of it, as arc length along its path: at the
  // first car parked in it (or a bay a car is about to park in), or before a junction where it turns
  // left or the next street has no parking lane. Looked for along this street and the next two.
  stripEnd(path, pe, front) {
    const k = path.edges.indexOf(pe),
      way = wayOf(path);
    if (k < 0) return Infinity;
    for (let i = k; i < path.edges.length && i <= k + 2; i++) {
      const pi = path.edges[i],
        e = this.map.edges.get(pi.id),
        prev = path.edges[i - 1];
      if (i > k && stripOffset(e, pi.lane) === null) return prev.sEnd - this.map.crossingHalfWidth(prev.id);
      const scale = (pi.sEnd - pi.sStart) / Math.max(1, e.length);
      const s0 = this.firstParked(e, (s1) => pi.sStart + s1 * scale > front);
      if (s0 !== null) return Math.max(front, pi.sStart + s0 * scale);
      const turn = way.turn(this.map, i);
      if (turn === "left" || turn === "uturn") return pi.sEnd - this.map.crossingHalfWidth(pi.id);
    }
    return Infinity;
  }

  // The stretches of a street's right-hand parking lane taken by parked cars, or bays reserved by a
  // car about to park, as [start, end] along the street, in order.
  parkedAlong(e) {
    const { slots } = this.world.parked;
    const out = this.baysAlong(e)
      .filter((b) => slots[b.slot].occupant || slots[b.slot].reserved)
      .map((b) => [b.s, b.s + CAR.length]);
    for (const c of looseCars(this.world.parked)) {
      if (c.edge !== e.id || c.curb !== "right") continue;
      const s = projectPoint(e.pts, e.cum, [c.x, c.y], null).s - c.spec.rearOverhang;
      out.push([s, s + c.spec.length]);
    }
    return out.sort((a, b) => a[0] - b[0]);
  }

  // Where the first of those stretches whose end `past` accepts starts, or null.
  firstParked(e, past) {
    const { slots } = this.world.parked;
    const bay = this.baysAlong(e).find(
      (b) => (slots[b.slot].occupant || slots[b.slot].reserved) && past(b.s + CAR.length),
    );
    let first = bay ? bay.s : null;
    for (const c of looseCars(this.world.parked)) {
      if (c.edge !== e.id || c.curb !== "right") continue;
      const s = projectPoint(e.pts, e.cum, [c.x, c.y], null).s - c.spec.rearOverhang;
      if (past(s + c.spec.length) && (first === null || s < first)) first = s;
    }
    return first;
  }

  // The bays along a street's right-hand kerb, in order, each with where a car in it starts: `slot` is the
  // bay's place in world.parked.slots. The lists never change, so replay checkpoints share them.
  baysAlong(e) {
    this.bays ||= rightKerbBays(this.map, this.world.parked.slots);
    return this.bays.get(e.id) ?? NO_BAYS;
  }

  // Nothing in the traffic lane beside a cyclist, or coming up behind it, that it would move in front
  // of (see MERGE_GAP_M). Anything ahead of it is a leader once it is in the lane.
  laneClear(n, e) {
    const path = n.path,
      ns = n.spec;
    for (let i = -1; i < this.vehicles.length; i++) {
      const o = i < 0 ? this.world.ego : this.vehicles[i];
      if (o === n || Math.abs(o.x - n.x) > 60 || Math.abs(o.y - n.y) > 60) continue;
      const p = projectPoint(path.pts, path.cum, [o.x, o.y], null);
      if (!p || Math.abs(p.lateral) > e.lane_width / 2 + 0.3) continue;
      const os = o.spec || CAR,
        ds = p.s - path.s;
      if (ds - os.rearOverhang > ns.length - ns.rearOverhang + 0.5) continue;
      const behind = -ds - (os.length - os.rearOverhang) - ns.rearOverhang;
      if (behind < MERGE_GAP_M + Math.max(0, o.v - n.v) * MERGE_GAP_S) return false;
    }
    return true;
  }

  // Move a stopped cyclist up to `by` metres to its right (negative: left), at SHUFFLE_MPS, and turn it
  // up to `turn` radians toward its path at SHUFFLE_TURN, if nothing is in the way there.
  shuffle(n, by, turn, dt) {
    const d = Math.sign(by) * Math.min(SHUFFLE_MPS * dt, Math.abs(by)),
      x = n.x + Math.sin(n.psi) * d,
      y = n.y - Math.cos(n.psi) * d;
    const psi = n.psi + Math.sign(turn) * Math.min(SHUFFLE_TURN * dt, Math.abs(turn)),
      f = n.spec.length / 2 - n.spec.rearOverhang;
    const box = { ...n.obb(), heading: psi, center: [x + Math.cos(psi) * f, y + Math.sin(psi) * f] };
    // (to within 0.1 m of nothing new, and away from anything already that close)
    const near = this.world.obstaclesNear(x, y, 8).concat(this.world.ego),
      now = n.obb();
    const closer = (o) =>
      Math.hypot(box.center[0] - o.center[0], box.center[1] - o.center[1]) <
      Math.hypot(now.center[0] - o.center[0], now.center[1] - o.center[1]);
    if (
      near.some(
        (o) => o !== n && o.obb && obbOverlap(box, o.obb(), 0.1) && (!obbOverlap(now, o.obb(), 0.1) || closer(o)),
      )
    )
      return;
    n.x = x;
    n.y = y;
    n.psi = psi;
    if (d) n.shuffleMps = d / dt;
  }

  // Turning at node `nodeId`, `toNode` metres ahead: a cyclist on the right (clear of the car's
  // line, so not one following it) going the car's way would reach the corner (the near side of the
  // crossing street, `half` metres short of the junction's centre) before the car is round it.
  cyclistOnRight(n, nodeId, toNode, half, leftExit) {
    const node = this.map.nodes.get(nodeId);
    if (!node) return false;
    const mine = (toNode + n.spec.length) / Math.max(2.5, Math.min(HOOK_TURN_MPS, n.v)) + HOOK_MARGIN_S;
    for (const o of this.vehicles) {
      if (o.kind !== "bike" || (o.v < 0.5 && !(o.v > 0.05 && o.a > 0.3))) continue;
      if (Math.abs(wrap(o.psi - n.psi)) > Math.PI / 6) continue;
      const local = n.toLocal(o.x, o.y);
      if (
        local.right < (n.spec.width + o.spec.width) / 2 + 0.1 ||
        local.right > HOOK_SIDE_M ||
        local.ahead < -HOOK_LOOK_M
      )
        continue;
      if (leftExit) {
        const exit = o.path?.edges.find((e) => e.sStart > o.path.s);
        if (exit?.id !== leftExit.id || exit.lane !== leftExit.lane) continue;
      }
      const along = (node.x - o.x) * Math.cos(o.psi) + (node.y - o.y) * Math.sin(o.psi);
      if (along < -1) continue; // past the corner
      if (Math.max(0, along - half - (o.spec.length - o.spec.rearOverhang)) / Math.max(0.5, o.v) < mine) return true;
    }
    return false;
  }

  // Start a lane change when the lane is wrong for the next turn (looking through a short link inside
  // the junction), or, now and then, to get past a
  // slow car. Only mid-block on multi-lane edges, and only into a gap that is free well behind and
  // ahead in the target lane.
  // Giving way (`curbward`), a driver moves a lane to the right whenever the gap allows, at any speed,
  // up to 15 m before the street ends.
  maybeChangeLane(n, edge, front, curbward = false) {
    const e = this.map.edges.get(edge.id);
    if (!e || e.lanes < 2 || (n.v < 3 && !curbward) || n.lcCooldown > 0 || n.kind === "bike" || n.pull) return;
    const toEnd = edge.sEnd - front;
    if (toEnd < (curbward ? 15 : LC_END_M)) return;
    if (edge.control && !curbward) {
      const lineS = pathLine(edge, e.length, edge.control.s_line);
      if (lineS - front < LC_END_M && lineS - front > -5) return;
    }
    const path = n.path,
      way = wayOf(path);
    // the turn at the next junction, looking through a short link that goes straight on inside it
    let k = path.edges.indexOf(edge),
      turn = "straight";
    for (; k + 1 < path.edges.length; k++) {
      const b = path.edges[k + 1];
      turn = way.turn(this.map, k);
      if (turn !== "straight" || this.map.edges.get(b.id).length >= LINK_M || k + 2 >= path.edges.length) break;
    }
    let dir = 0;
    if (curbward) dir = edge.lane < e.lanes - 1 ? 1 : 0;
    else if (turn === "left" && edge.lane > 0) dir = -1;
    else if (turn === "right" && edge.lane < e.lanes - 1) dir = 1;
    else if (
      turn === "straight" &&
      n.lead &&
      n.lead.gap < 35 &&
      n.lead.v < n.v0 - 2.5 &&
      this.random() < 0.02 * (n.driver ? n.driver.lcRate : 1)
    ) {
      dir = edge.lane > 0 ? -1 : 1;
      if (PASSING_LANE_BLOCKED.some((blocked) => blocked(this.world, n, dir))) dir = 0;
    }
    for (const choose of TRAFFIC_LANE_DIRECTION) dir = choose(this.world, n, edge, e, turn, toEnd, dir);
    if (!dir) return;
    const to = edge.lane + dir;
    if (to < 0 || to >= e.lanes) return;
    const lane = this.map.lane(edge.id, to);
    if (!lane) return;
    const me = projectPoint(lane.pts, lane.cum, [n.x, n.y], null);
    for (let i = -1; i < this.vehicles.length; i++) {
      const o = i < 0 ? this.world.ego : this.vehicles[i];
      if (o === n || Math.abs(o.x - n.x) > 60 || Math.abs(o.y - n.y) > 60) continue;
      const p = projectPoint(lane.pts, lane.cum, [o.x, o.y], null);
      if (!p || Math.abs(p.lateral) > 2.2) continue;
      const ds = p.s - me.s;
      let need = laneChangeGap(ds, n.v, o.v);
      for (const mergeGap of MERGE_GAP) need = Math.max(need, mergeGap(o, ds, e.limit));
      const ns = n.spec || CAR,
        os = o.spec || CAR;
      const bodyGap = laneChangeBodyGap(ds, ns, os);
      if (Math.abs(ds) < need + bodyGap) return;
    }
    n.lc = { dir, to, edge: edge.id, width: Math.abs(e.lane_offsets[to] - e.lane_offsets[edge.lane]), t: 0, T: 3.5 };
  }

  // At a red light: a right turn from the curb lane, or an enabled legal left from the
  // leftmost lane. Both require a full stop, a clear junction and a gap in crossing traffic.
  rightOnRed(n, e, bumperToLine, front, dt) {
    const path = n.path,
      i = path.edges.indexOf(e),
      next = path.edges[i + 1];
    const edge = this.map.edges.get(e.id);
    if (!e.control || !edge || i < 0 || !next) return false;
    const inter = this.map.intersections.get(e.control.id);
    let at = i + 1,
      turn = this.map.classifyTurn(this.map.turnAngle(e.id, next.id)),
      links;
    if (turn === "straight" && path.edges[i + 2] && this.map.edges.get(next.id).length < LINK_M) {
      const ids = path.edges.map((entry) => entry.id);
      ({ turn, at } = this.map.turnThrough(ids, i, this.map.junctionNodes(inter)));
      links = ids.slice(i + 1, at);
    }
    const extraTurn = firstHookResult(RED_TURN_LANE, this.world, e.id, path.edges[at].id, links);
    if (extraTurn ? e.lane !== extraTurn.lane : !this.map.rightOnRed || e.lane !== edge.lanes - 1 || turn !== "right")
      return false;
    for (let k = i; k < at; k++)
      if (anyHook(RED_TURN_BLOCKED, this.world, path.edges[k].id, path.edges[k + 1].id)) return false;
    if (n.stopMem.update(e.control, bumperToLine, n.v, dt) !== "completed") return false;
    // Do not enter across protected oncoming turns or under a phase that forbids turns on red.
    if (inter && (advanceHolds(inter, e.id, this.world.t) || phaseBansRedTurns(inter))) return false;
    for (let k = i; k < at; k++) {
      const approach = path.edges[k];
      if (this.boxBusy(n, approach) || this.crossComing(n, approach.to, RTOR_EXTRA_GAP_S)) return false;
    }
    const crowd = this.world.crowd;
    const lookTo = front + 30 + (path.edges[at - 1].sEnd - e.sEnd);
    return !kerbConflict(path.pts, path.cum, front - 2, lookTo, crowd, crowd.list, this.world.t, RTOR_WALK_S);
  }

  // A slow left turn needs a six-second gap. On a long vehicle's approach to this junction
  // the nose can arrive several seconds ahead of the rear axle.
  oncoming(n, nodeId) {
    const node = this.map.nodes.get(nodeId);
    if (!node) return false;
    for (let i = -1; i < this.vehicles.length; i++) {
      const o = i < 0 ? this.world.ego : this.vehicles[i];
      if (o === n || o.v < 1) continue;
      if (Math.abs(wrap(o.psi - n.psi)) < (Math.PI * 5) / 6) continue;
      const dx = node.x - o.x,
        dy = node.y - o.y;
      if (lengthOver(dx, dy, 80) > 0) continue;
      if (dx * Math.cos(o.psi) + dy * Math.sin(o.psi) < 0) continue;
      const approach = isLong(o) && approachTo(this.map, o, nodeId);
      if ((approach ? approach.to_node_m : Math.hypot(dx, dy)) < 6 * o.v) return true;
    }
    return false;
  }

  // Anyone moving who will reach this node before we could get across: within the driver's accepted
  // gap (4.5 to 6.5 s; the bolder the driver, the shorter).
  crossComing(n, nodeId, extra = 0) {
    const node = this.map.nodes.get(nodeId);
    if (!node) return false;
    const gapS = crossingGap(n.driver) + extra;
    for (let i = -1; i < this.vehicles.length; i++) {
      const o = i < 0 ? this.world.ego : this.vehicles[i];
      if (o === n || o.v < 1) continue;
      if (Math.abs(wrap(o.psi - n.psi)) < Math.PI / 6) continue; // going our way
      const dx = node.x - o.x,
        dy = node.y - o.y;
      if (lengthOver(dx, dy, 90) > 0) continue;
      const d = Math.hypot(dx, dy);
      if (d < 1) continue;
      const closing = (dx * Math.cos(o.psi) + dy * Math.sin(o.psi)) / d;
      if (closing > 0.7 && d / o.v < gapS) return true;
    }
    return false;
  }

  // At a junction without a sign or signal, whether someone with the right of way over this driver's
  // street (`edgeId`), coming in on another, would get there before it, or within 2 s after it
  // (in which case it could not clear the junction in time).
  givesWay(n, edgeId, toNode) {
    const edge = this.map.edges.get(edgeId);
    if (!edge) return false;
    const ctl = controlAt(this.world, edge.control, edgeId);
    // (a stop standing in for a grouped junction gives way at that junction)
    const node = (ctl && firstHookResult(PRIORITY_JUNCTION, this.world, ctl)) || this.map.nodes.get(edge.to);
    if (!node) return false;
    const mine = toNode / Math.max(1, n.v);
    for (let i = -1; i < this.vehicles.length; i++) {
      const o = i < 0 ? this.world.ego : this.vehicles[i];
      // (anything moving counts, however slowly: the ETA below decides whether it matters)
      if (o === n || o.v < 0.2) continue;
      const dx = node.x - o.x,
        dy = node.y - o.y;
      if (lengthOver(dx, dy, 90) > 0) continue;
      const d = Math.hypot(dx, dy);
      if (d < 1 || (dx * Math.cos(o.psi) + dy * Math.sin(o.psi)) / d < 0.7) continue;
      const a = approachTo(this.map, o, node.id);
      if (!a || !outranks(this.map, a.edge, edgeId, this.world)) continue;
      const eta = Math.max(0, a.to_node_m) / o.v;
      if (eta < Math.min(GIVE_WAY_HORIZON_S, mine + GIVE_WAY_AFTER_S)) return true;
    }
    return false;
  }

  // At an all-way stop on `edgeId`, whether someone crossing its way, coming in on a street without a
  // sign at the same junction (the link between two junctions close together, say), would get there
  // within a few seconds, or is moving within UNSIGNED_NEAR_M of it: it does not stop, and has the
  // right of way.
  unsignedComing(n, edgeId) {
    const nodeId = this.map.edges.get(edgeId)?.to,
      node = this.map.nodes.get(nodeId);
    if (!node) return false;
    const gapS = crossingGap(n.driver);
    for (let i = -1; i < this.vehicles.length; i++) {
      const o = i < 0 ? this.world.ego : this.vehicles[i];
      if (o === n || o.v < 0.3 || Math.abs(wrap(o.psi - n.psi)) < Math.PI / 6) continue;
      if (Math.abs(node.x - o.x) > 90 || Math.abs(node.y - o.y) > 90) continue;
      const a = approachTo(this.map, o, nodeId);
      if (!a || a.edge === edgeId || this.map.edges.get(a.edge)?.control) continue;
      // (moving at all, and close: one on a short link speeds up as it comes)
      if (a.to_node_m < UNSIGNED_NEAR_M || Math.max(0, a.to_node_m) / o.v < gapS) return true;
    }
    return false;
  }

  // Whether someone crossing this driver's way is pulling away from an all-way stop's line at junction
  // `nodeId`, within UNSIGNED_NEAR_M of it (for one coming in on a street without a sign there; see
  // unsignedComing, the other side of it).
  allWayLeaving(n, nodeId) {
    const node = this.map.nodes.get(nodeId);
    if (!node) return false;
    for (let i = -1; i < this.vehicles.length; i++) {
      const o = i < 0 ? this.world.ego : this.vehicles[i];
      if (o === n || o.v < 0.5 || Math.abs(wrap(o.psi - n.psi)) < Math.PI / 6) continue;
      if (Math.abs(node.x - o.x) > UNSIGNED_NEAR_M + 5 || Math.abs(node.y - o.y) > UNSIGNED_NEAR_M + 5) continue;
      const a = approachTo(this.map, o, nodeId);
      if (
        a &&
        a.to_node_m < UNSIGNED_NEAR_M &&
        controlAt(this.world, this.map.edges.get(a.edge)?.control, a.edge)?.all_way
      )
        return true;
    }
    return false;
  }

  isJunction(nodeId) {
    if (!this.junctions) this.junctions = new Map();
    if (!this.junctions.has(nodeId)) {
      const ids = [...(this.map.inn.get(nodeId) || []), ...(this.map.out.get(nodeId) || [])];
      const neighbors = new Set();
      for (const id of ids) {
        const e = this.map.edges.get(id);
        if (e) neighbors.add(e.from === nodeId ? e.to : e.from);
      }
      this.junctions.set(nodeId, neighbors.size >= 3);
    }
    return this.junctions.get(nodeId);
  }

  // Crossing traffic outside the axle radius counts if its body reaches the junction and overlaps
  // the approach's asphalt. With `onRoad`, even a nearby vehicle is clear once its tail leaves the road.
  boxBusy(n, e, onRoad = false) {
    const junction = firstHookResult(PRIORITY_JUNCTION, this.world, e.control, true);
    const node = junction ?? this.map.nodes.get(e.to);
    if (!node) return false;
    for (let i = -1; i < this.vehicles.length; i++) {
      const o = i < 0 ? this.world.ego : this.vehicles[i];
      if (o === n || apart(o, node.x, node.y, BOX_M + o.spec.length)) continue;
      if (anyHook(PRIORITY_TRAFFIC_OUTSIDE, this.world, e.control, o, null, true, junction)) continue;
      const diff = Math.abs(wrap(o.psi - n.psi));
      if (diff <= Math.PI / 6 || diff >= (Math.PI * 5) / 6) continue;
      const outside = lengthOver(o.x - node.x, o.y - node.y, BOX_M) > 0;
      if (!onRoad && !outside) return true;
      const box = o.obb();
      if (outside && pointBoxDist([node.x, node.y], box) > BOX_M) continue;
      const edge = this.map.edges.get(e.id);
      if (edge?.asphalt) {
        const h = this.map.headingIn(e.id),
          angle = box.heading - h;
        const right = (box.center[0] - node.x) * Math.sin(h) - (box.center[1] - node.y) * Math.cos(h);
        const half = Math.abs(Math.sin(angle)) * box.halfLength + Math.abs(Math.cos(angle)) * box.halfWidth;
        if (right + half < edge.asphalt[0] - 0.1 || right - half > edge.asphalt[1] + 0.1) continue;
      }
      return true;
    }
    return false;
  }

  blockedByVehicle(n) {
    for (let i = -1; i < this.vehicles.length; i++) {
      const o = i < 0 ? this.world.ego : this.vehicles[i];
      if (o === n) continue;
      const local = n.toLocal(o.x, o.y);
      if (local.ahead > 0 && local.ahead < 8 && Math.abs(local.right) < 2) return true;
    }
    return false;
  }

  // The successor of edge `from` closest to straight on, other than `not`, that traffic may take
  // (no banned turn, closed block or U-turn), or null.
  otherWay(path, from, not) {
    const ok = this.map
      .successors(from)
      .filter(
        (id) =>
          !not.has(id) &&
          Math.abs(this.map.turnAngle(from, id)) <= SHARP_TURN &&
          !TRAFFIC_TURN_BLOCKED.some((blocked) => blocked(this.world, from, id, false)) &&
          !path.closures?.closed.has(id),
      );
    ok.sort((a, b) => Math.abs(this.map.turnAngle(from, a)) - Math.abs(this.map.turnAngle(from, b)));
    return ok[0] ?? null;
  }

  recoverPath(n) {
    const near = this.map.nearestLane(n.x, n.y, n.psi, 40);
    if (!near) return;
    // Rebase the plan without teleporting the body or instantaneously stopping a moving car. (A
    // registered feature's vehicle back on its way keeps to it: a bus back on its run, say.)
    if (!TRAFFIC_RECOVER.some((recover) => recover(this.world, this, n, near)))
      n.path.start(near.lane.edge, near.lane.idx, near.s);
    n.stopMem.reset();
    n.lc = null;
  }
}
