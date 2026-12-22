import { rng } from "../common.js";
import { onStreet, projectPoint } from "../map/mapdata.js";
import { detourAt, lookahead } from "./controller.js";
import { DECIDE_M, PASS_DECEL, PASS_MPS, VAN_LOOK_M, goingRound, queuedAhead, wayRound } from "./double-parked.js";
import { NpcPath } from "./npc.js";
import { StopMemory } from "./signals.js";
import { TrafficVehicle } from "./traffic-vehicle.js";
import { CAR, DELIVERY_VAN } from "./vehicle.js";
import { current as weather } from "./weather.js";

// A driver this far past its waiting point is too close to pull out round the van.
const WAIT_SLACK_M = 1.5;

// Coming the other way, a driver waits this far short of the end of the way round while someone goes
// round the van.
const HOLD_M = 2;
// Past that, it stops as soon as it can at this.
const HOLD_DECEL = 3;
// Waiting there, it keeps its turn until it moves off faster than this.
const MOVING_MPS = 1;

// Where driver `n`, its front `front` along its path, coming the other way along a van's street, waits
// for someone going round the van ahead of it (goingRound): HOLD_M short of the end of the way round,
// or, already past that (one that turned in at the junction after the other had started round, say),
// as soon as it can. Then the two never wait for each other nose to nose: the one coming the other way
// stays still, the usual backing off (sim/npc.js unstick) takes it back, and the other gets round.
// Metres from its front, or null. `n.vanHeld` is the van it waits for, which the way round counts as
// coming (sim/double-parked.js arrival).
function oncomingHold(world, vans, n, front) {
  const path = n.path,
    map = world.map;
  for (let i = 0; i < path.edges.length; i++) {
    const pe = path.edges[i];
    if (pe.sEnd < path.s) continue;
    if (pe.sStart - front > VAN_LOOK_M) break;
    for (let v = 0; v < vans.vans.length; v++) {
      const d = vans.vans[v],
        hold = d.opposite === pe.id ? holdFor(world, map, d, pe, n, front) : null;
      if (hold) return hold;
    }
  }
  return null;
}

// The same for the van `d` standing across street `pe` of its path.
function holdFor(world, map, d, pe, n, front) {
  const e = map.edges.get(d.edge),
    k = (pe.sEnd - pe.sStart) / Math.max(1, map.edges.get(pe.id).length),
    at = (s) => pe.sStart + (e.length - s) * k;
  // (its front already past the way round, or nobody going round it ahead of it)
  if (front > at(d.detour.from)) return null;
  const passer = goingRound(world, d);
  if (!passer || passer === n) return null;
  const on = onStreet(e, passer),
    ps = passer.spec || CAR;
  if (!on || at(on.s + ps.length - ps.rearOverhang) < front) return null;
  return { d, gap: Math.max(at(d.detour.to + HOLD_M) - front, (n.v * n.v) / (2 * HOLD_DECEL)) };
}

// A van in the driver's lane ahead, and the path arc lengths for going round it. A driver goes
// once it is close enough, nobody waits ahead of it, and there is time to clear the oncoming lane.
// Once it has started across it carries on round.
function vanAhead(world, vans, n, front, all, defaultDriver) {
  const path = n.path;
  for (let i = 0; i < path.edges.length; i++) {
    const e = path.edges[i];
    if (e.sEnd < path.s) continue;
    if (e.sStart - front > VAN_LOOK_M) break;
    for (let v = 0; v < vans.vans.length; v++) {
      const d = vans.vans[v],
        plan = d.edge === e.id ? roundVan(world, d, e, n, front, all, defaultDriver) : null;
      if (plan) return plan;
    }
  }
  return null;
}

// The same for the van `d` on street `e` of its path: null once past it, or still far from it.
function roundVan(world, d, e, n, front, all, defaultDriver) {
  const { path } = n,
    k = (e.sEnd - e.sStart) / Math.max(1, world.map.edges.get(e.id).length),
    at = (s) => e.sStart + s * k;
  if (front > at(d.detour.to) || at(d.rear) - front > VAN_LOOK_M) return null;
  const detour = {
    from: at(d.detour.from),
    full: at(d.detour.full),
    back: at(d.detour.back),
    to: at(d.detour.to),
    shift: d.detour.shift,
  };
  let go = n.vanGo === d.id;
  if (!go && at(d.rear) - front < DECIDE_M && front < at(d.wait) + WAIT_SLACK_M) {
    // A long vehicle needs time to get its extra length back into its own lane.
    const sFront = (front - e.sStart) / k,
      extra = Math.max(0, n.spec.length - CAR.length),
      D = n.driver || defaultDriver;
    const self = { accel: D.aMax, react: D.react || 0, vmax: n.v0 * weather.speed };
    if (
      !queuedAhead(world, d, sFront, n, all) &&
      wayRound(
        world,
        d,
        sFront - extra,
        n.v,
        all.filter((o) => o !== n),
        null,
        self,
      ).clear
    ) {
      go = true;
      if (path.s + lookahead(n.v) > detour.from + 2) n.vanGo = d.id;
    }
  }
  const shift = go ? detourAt(detour, path.s + lookahead(n.v)) : 0,
    waitGap = at(d.wait) - front;
  // Brake to PASS_MPS by the waiting point and stay at that speed until back in lane.
  return {
    shift,
    lineAt: go ? (s) => detourAt(detour, s) - shift : null,
    ignore: go ? d.van : null,
    waitGap: !go && waitGap > -1 ? waitGap : null,
    limit: front > detour.to + 2 ? Infinity : Math.sqrt(PASS_MPS * PASS_MPS + 2 * PASS_DECEL * Math.max(0, waitGap)),
  };
}

export const doubleParkedTraffic = {
  trafficManage: {
    at: "beforePlows",
    run(world, fleet) {
      const vans = world.doubleParked;
      if (!vans?.vans.length) return;
      // A van whose driver is back can depart in sight by joining traffic from where it stands.
      for (const d of vans.vans.filter((x) => x.leaving)) {
        const old = d.van,
          lane = fleet.map.lane(d.edge, 0);
        vans.retire(d);
        if (!lane) continue;
        const s = projectPoint(lane.pts, lane.cum, [old.x, old.y], null).s;
        const v = new TrafficVehicle(old.x, old.y, old.psi, 0, DELIVERY_VAN);
        Object.assign(v, {
          id: `${old.id}_away`,
          kind: "delivery_van",
          color: old.color,
          v0: lane.edgeRef.limit * 0.9,
          driver: { aMax: 1.2, b: 2, s0: 2.5, T: 1.4, react: 1.0, lcRate: 0 },
          stopMem: new StopMemory(),
          frozen: 0,
          waiting: 0,
        });
        // Keep its turns on their own stream.
        v.path = new NpcPath(fleet.map, rng(7919 * (Number(d.id.slice(4)) || 1) + 11));
        v.path.start(d.edge, 0, s);
        fleet.vehicles.push(v);
      }
    },
  },
  trafficBypass(world, n, front, all, defaultDriver) {
    const vans = world.doubleParked;
    // A cyclist using the empty parking lane goes by on the right.
    const plan =
      vans?.vans.length && !(n.kind === "bike" && n.side > 1.2)
        ? vanAhead(world, vans, n, front, all, defaultDriver)
        : null;
    if (!plan && n.vanGo) n.vanGo = null;
    return plan;
  },
  trafficHold(world, _fleet, n, front) {
    const vans = world.doubleParked;
    const hold = vans?.vans.length && n.path && !n.rail ? oncomingHold(world, vans, n, front) : null;
    // (it keeps its turn until it moves off, so that the next waiting behind the van does not take it
    // the moment the one going round is back in its lane)
    if (hold) n.vanHeld = hold.d.id;
    else if (n.vanHeld && n.v > MOVING_MPS) n.vanHeld = null;
    return hold ? hold.gap : null;
  },
  trafficSpawnBlocked: (world, x, y) => world.doubleParked?.covers(x, y),
};
