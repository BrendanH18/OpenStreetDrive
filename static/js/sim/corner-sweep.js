// Long vehicles at corners: a bus, school bus, snow plow, garbage truck or stood-down fire truck whose
// next turn would sweep its body over a vehicle waiting at the line where it turns waits short of the
// corner until that vehicle has gone. Pulling in, it would stop part way round with its nose across
// the other's lane, where neither could move. Every registered feature with such a vehicle calls
// `cornerWait` from its traffic stop hook (`trafficStop`), so the check is the same for all of them.
//
// Its next turn (left or right), looked for over the streets ahead, is checked from CORNER_LOOK_M
// before the line it would stop at:
// - At a signal, on its green, it waits at its own line while the turn would sweep over a vehicle
//   standing at, or coming up to, the line of another of the signal's approaches, each taken where it
//   will stop (CORNER_SHORT_M short of that line, or where it stands still more than CORNER_STILL_M
//   short of it). The one at its line waits for its own green, not for the vehicle (Kitsilano city
//   rain s1-5, a school bus).
// - At a stop sign or an all-way stop, the same, and also for a vehicle standing still anywhere off
//   its way. It holds at its line after its stop. At an all-way stop it lets the vehicle it would
//   sweep over go first (`AllWayStops.defer`): that one waits for its turn, and its turn would not
//   come while the long vehicle that stopped first held its own.
// - With no sign or signal on its approach, it waits where a stop line would be (MapData.priorityOf),
//   while it can still stop there braking at comfort().decel, for a vehicle standing still off its way
//   (Mount Pleasant city covering row 7 s1-1, a school bus turning right across a car at a stop sign
//   17 m short of Main Street), and for one at the line of a controlled approach to that junction,
//   moving or not: one creeping off its stop line to go, and stopping again as the bus came on, would
//   otherwise drop out of the check while the bus came too close to stop short (Mount Pleasant city
//   s2-2, a bus turning from East Broadway into Guelph Street).
// An emergency vehicle with its siren on is not held: everyone near its way gives way to it and stays
// where they are, so it would wait for them until it was stood down. Its own body checks stop it short
// of anything in its way (sim/emergency-traffic.js). Stood down, it drives as traffic and is held as
// the others are.

import { headingAt } from "../map/mapdata.js";
import { lengthOver, polylineIndex } from "../map/polyline-index.js";
import { obbOverlap } from "./collision.js";
import { purePursuit } from "./controller.js";
import { controlAt } from "./features/index.js";
import { pathLine } from "./traffic-geometry.js";
import { wayOf } from "./path-way.js";
import { CAR, comfort } from "./vehicle.js";
import { wrap } from "./world.js";

// From this far before its line; the vehicles at another approach's line (their fronts up to
// CORNER_PAST_LINE_M past it) or coming up to it (up to CORNER_COMING_M short of it), taken where they
// stop: CORNER_SHORT_M short of the line, or, standing still (slower than CORNER_STILL_MPS) more than
// CORNER_STILL_M short of it, where they stand.
export const CORNER_LOOK_M = 40;
const CORNER_PAST_LINE_M = 1.5;
const CORNER_COMING_M = 30;
const CORNER_SHORT_M = 1;
export const CORNER_STILL_MPS = 0.3;
const CORNER_STILL_M = 8;

// The first of `bodies` ({ obb(), ... }) that a long vehicle following its path through the turn out of
// `cur` (one of its path's edges) would sweep its body over beyond the corner, rolled on its own model
// from where it is to `end` along its path (by default a body length past the corner) at `speed`; or
// null. Its nose swings out over the parking lane beyond, and over the line where traffic waits on the
// street it turns into, wider than any corner rounding can take back (a school bus's front corner sweeps
// an 11.5 m circle), and the faster it turns the wider.
export function sweptBody(n, cur, bodies, speed = 2.5, end = cur.sEnd + n.spec.length + 5) {
  if (!bodies.length) return null;
  const path = n.path,
    nose = n.spec.length - n.spec.rearOverhang;
  end = Math.min(path.length, end);
  const car = n.clone(),
    boxes = bodies.map((o) => o.obb()),
    index = polylineIndex(path.pts, path.cum),
    dt = 0.1;
  let at = index.own;
  for (let i = 0, steps = Math.max(600, Math.ceil((end - path.s) / (speed * dt)) + 50); i < steps; i++) {
    index.find(car.x, car.y, 0, index.segments, at);
    const { s } = index;
    ({ at } = index);
    if (s >= end) return null;
    if (s + nose > cur.sEnd) {
      const own = car.obb(),
        hit = boxes.findIndex((box) => obbOverlap(own, box, 0.1));
      if (hit >= 0) return bodies[hit];
    }
    car.v = speed;
    car.a = 0;
    car.step(dt, { steer: purePursuit(car, path, s, 0), accel: 0 });
  }
  return null;
}

export const turnSweeps = (n, cur, bodies, speed, end) => sweptBody(n, cur, bodies, speed, end) !== null;

// How fast traffic takes the bend at `s` along `path`: sim/npc.js curveSpeed's speed for the heading
// change over the 12 m about it.
export function cornerSpeed(path, s) {
  const dh = Math.abs(wrap(path.headingAt(Math.min(path.length, s + 6)) - path.headingAt(Math.max(0, s - 6))));
  return dh < 0.02 ? Infinity : Math.sqrt((comfort().lat * 1.25 * 12) / dh);
}

// The junction a controlled approach leads to: a signal by its id, a stop sign by its junction.
function junctionOf(map, edge) {
  const c = edge.control;
  if (!c) return null;
  if (c.type === "signal") return `signal:${c.id}`;
  return `node:${c.junction ?? map.stops.get(c.id)?.junction ?? edge.to}`;
}

// The vehicles at, or coming up to, the line of another approach to the junction `cur` leads to, each
// as a body where it will stop (see CORNER_LOOK_M). (`atLine`: only those within CORNER_STILL_M of their
// line, moving or not: one creeping off it, to go or to see, still stands in the way.)
function atOtherLines(world, n, cur, reach, atLine = false) {
  const map = world.map,
    junction = cur.control ? junctionOf(map, cur) : `node:${cur.to}`,
    out = [];
  for (let i = -1; i < world.npcs.length; i++) {
    const o = i < 0 ? world.ego : world.npcs[i];
    if (!o || o === n || o.v < -0.1 || lengthOver(o.x - n.x, o.y - n.y, reach) > 0) continue;
    const at = map.nearestLane(o.x, o.y, o.psi, 3),
      oe = at?.lane.edgeRef;
    if (!oe?.control || oe.id === cur.id) continue;
    if (junctionOf(map, oe) !== junction && (cur.control || oe.to !== cur.to)) continue;
    const os = o.spec || CAR,
      L = at.lane.cum[at.lane.cum.length - 1],
      toItsLine = (oe.control.s_line * L) / Math.max(1, oe.length) - (at.s + os.length - os.rearOverhang);
    if (toItsLine < -CORNER_PAST_LINE_M || toItsLine > (atLine ? CORNER_STILL_M : CORNER_COMING_M)) continue;
    const still = Math.abs(o.v) < CORNER_STILL_MPS && toItsLine > CORNER_STILL_M,
      d = still ? 0 : Math.max(0, toItsLine - CORNER_SHORT_M),
      b = o.obb(),
      h = headingAt(at.lane.pts, at.lane.cum, Math.min(L, at.s + d));
    const body = { ...b, center: [b.center[0] + Math.cos(h) * d, b.center[1] + Math.sin(h) * d] };
    out.push({ id: o.id ?? "ego", vehicle: o, body, obb: () => body });
  }
  return out;
}

// The vehicles standing still off its way (not on a street of its own path: one ahead on its way it
// follows), as they stand.
function standingOffWay(world, n, reach) {
  const map = world.map,
    own = new Set(n.path.edges.map((pe) => pe.id)),
    out = [];
  for (let i = -1; i < world.npcs.length; i++) {
    const o = i < 0 ? world.ego : world.npcs[i];
    if (!o || o === n || Math.abs(o.v) >= CORNER_STILL_MPS || lengthOver(o.x - n.x, o.y - n.y, reach) > 0) continue;
    const at = map.nearestLane(o.x, o.y, o.psi, 3);
    if (at && own.has(at.lane.edge)) continue;
    const body = o.obb();
    out.push({ id: o.id ?? "ego", vehicle: o, body, obb: () => body });
  }
  return out;
}

// Forget a long vehicle's wait (and its place given up at an all-way stop): null.
function noWait(world, n) {
  if (n.cornerSweep?.allWay) world.allWay.defer(n, null);
  n.cornerSweep = null;
  return null;
}

// Where long vehicle `n` (its front `front` along its path) waits for its next turn, as metres from its
// front, or null (see the top of this file). Its state is `n.cornerSweep`: the id of the one it would
// sweep over (`hitId`, "ego" for the driven car; not the vehicle), the turn (`from`, `to`: edge ids) and
// the control on its approach (`control`: "signal", "stop" or null). The turn is rolled again only when it or one of the vehicles it checks has moved.
export function cornerWait(world, n, front) {
  const map = world.map,
    path = n.path;
  if (n.lc) return noWait(world, n);
  // (its next turn, looked for over the streets ahead whose ends are within reach)
  let i = path.edges.findIndex((pe) => pe.sEnd > front);
  if (i < 0) return noWait(world, n);
  const way = wayOf(path);
  for (; i + 1 < path.edges.length && path.edges[i].sEnd - front <= CORNER_LOOK_M + 30; i++) {
    const turn = way.turn(map, i);
    if (turn === "left" || turn === "right") break;
  }
  const cur = path.edges[i],
    next = path.edges[i + 1];
  if (!cur || !next) return noWait(world, n);
  const turn = way.turn(map, i);
  if (turn !== "left" && turn !== "right") return noWait(world, n);
  const e = map.edges.get(cur.id),
    control = cur.control ? controlAt(world, cur.control, cur.id) : null;
  // (a roundabout's yield line: those in the ring go first, and nobody waits at the line it turns into)
  if (control && control.type !== "signal" && control.type !== "stop") return noWait(world, n);
  const line = control
      ? control.s_line
      : (map.priorityOf(cur.id)?.s_line ?? e.length - map.crossingHalfWidth(cur.id) - 1),
    toLine = pathLine(cur, e.length, line) - front;
  const prefix = `${cur.id}:${next.id}:`,
    waiting = n.cornerSweep?.key?.startsWith(prefix) && n.cornerSweep.hit;
  if (toLine > CORNER_LOOK_M) return noWait(world, n);
  // (at a line it stops at anyway, from just past it; with none, one already waiting stays, and one that
  // could no longer stop short comfortably drives on)
  if (toLine < (control || waiting ? -0.5 : (n.v * n.v) / (2 * comfort().decel))) return noWait(world, n);
  const reach = toLine + 2 * n.spec.length + CORNER_COMING_M;
  const bodies = atOtherLines(world, n, cur, reach, !control);
  if (control?.type !== "signal") {
    const listed = new Set(bodies.map((b) => b.vehicle));
    for (const b of standingOffWay(world, n, reach)) if (!listed.has(b.vehicle)) bodies.push(b);
  }
  if (!bodies.length) return noWait(world, n);
  const key = `${prefix}${bodies.map((w) => `${w.id}@${w.body.center[0].toFixed(1)},${w.body.center[1].toFixed(1)}`).join(";")}`;
  if (n.cornerSweep?.key !== key || Math.hypot(n.cornerSweep.x - n.x, n.cornerSweep.y - n.y) >= 0.5) {
    // (at the speed it takes the corner, as traffic does, sim/npc.js curveSpeed: the faster, the wider it
    // swings)
    const hit = sweptBody(n, cur, bodies, Math.max(2.5, Math.min(n.v0, cornerSpeed(path, cur.sEnd))));
    if (n.cornerSweep?.allWay) world.allWay.defer(n, null);
    n.cornerSweep = {
      key,
      x: n.x,
      y: n.y,
      hit: !!hit,
      hitId: hit?.id ?? null,
      from: cur.id,
      to: next.id,
      allWay: false,
    };
  }
  // (as it is now: a signal can come back on with nobody moving)
  n.cornerSweep.control = control?.type ?? null;
  // (at an all-way stop, the one it would sweep over goes first)
  if (n.cornerSweep.hit && control?.type === "stop" && control.all_way) {
    world.allWay.defer(n, bodies.find((b) => b.id === n.cornerSweep.hitId)?.vehicle ?? null);
    n.cornerSweep.allWay = true;
  }
  return n.cornerSweep.hit ? Math.max(0, toLine) : null;
}
