// Shared driving setups and manual audits for the junction checks.
import assert from "./safe_assert.mjs";
import { rng } from "../static/js/common.js";
import { headingAt, pointAt } from "../static/js/map/mapdata.js";
import { Route } from "../static/js/map/route.js";
import { World } from "../static/js/sim/world.js";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { setWeather } from "../static/js/sim/weather.js";
import { pedPhase, phaseOf, StopMemory } from "../static/js/sim/signals.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";

export function westApproach(map, route, x, v, half) {
  const world = new World(map, { parked: 0, pedestrians: 0 });
  Object.assign(world.ego, { x, y: -half, psi: 0, v });
  world.resetContactHistory();
  world.route = new Route(route, map);
  world.destination = world.route.endPoint();
  world.npcs = [];
  world._road = world.roadInfo();
  return world;
}

// s is the rear axle's distance along the inbound lane.
export function approachingCar(world, id, arm, s, { v = 0, exit = null, fleet = null, react = 0.5 } = {}) {
  const lane = world.map.lane(`${arm}_in`, 0),
    p = pointAt(lane.pts, lane.cum, s);
  const n = new Vehicle(p[0], p[1], headingAt(lane.pts, lane.cum, s), v);
  const out = exit || { w: "e_out", e: "w_out", n: "s_out", s: "n_out" }[arm];
  Object.assign(n, {
    id,
    v0: 11,
    driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react, lcRate: 0 },
    stopMem: new StopMemory(),
    frozen: 0,
    waiting: 0,
  });
  n.path = new NpcPath(world.map, fleet?.random || rng(1));
  n.path.start(`${arm}_in`, 0, s, [[out, 0]]);
  (fleet ? fleet.vehicles : world.npcs).push(n);
  return n;
}

// Follow the supplied path even in a manual drive with no route. Copy this tick's events
// before the next audit clears them.
export function driveThrough(world, path, { speed = 5, seconds = 5, yieldsOnly = false } = {}) {
  const dt = 1 / 30;
  let s = path.project(world.ego.x, world.ego.y).s,
    armed = false;
  const events = [];
  for (let i = 0; i < seconds / dt; i++) {
    s += speed * dt;
    const [x, y] = path.pointAt(s);
    Object.assign(world.ego, { x, y, psi: path.headingAt(s), v: speed });
    for (const n of world.npcs) {
      if (n.path) {
        n.path.s += n.v * dt;
        n.path.extend();
        const [px, py] = n.path.pointAt(n.path.s);
        Object.assign(n, { x: px, y: py, psi: n.path.headingAt(n.path.s) });
      } else {
        n.x += Math.cos(n.psi) * n.v * dt;
        n.y += Math.sin(n.psi) * n.v * dt;
      }
    }
    world.t += dt;
    world.audit(dt, world.roadInfo());
    armed ||= !!world.lastSignal;
    for (const event of world.events)
      if (event.type === "failed_to_yield" || (!yieldsOnly && event.type === "red_light")) events.push(event);
  }
  return yieldsOnly ? Object.assign(events, { armed }) : events;
}

export function redTurn(map, defaultRoute, atLine, half, { leftOnRed = false } = {}) {
  // Group B is green. On the later red the walk signal has already ended.
  const signal = map.intersections.get("sig"),
    RED = signal.plan.B.start + 1,
    LATE_RED = signal.plan.B.start + 12;
  assert.equal(phaseOf(signal, RED).A, "red");
  assert.equal(phaseOf(signal, RED).B, "green");
  assert.equal(phaseOf(signal, LATE_RED).A, "red");
  assert.notEqual(pedPhase(signal, "B", LATE_RED + 4), "walk");

  function car(id, x, y, psi, v = 0, extra = {}) {
    return Object.assign(new Vehicle(x, y, psi, v), { id }, extra);
  }
  function setup({
    x = atLine,
    y = -half,
    v = 0,
    npcs = [],
    route = defaultRoute,
    weather = "dry",
    t = RED,
    on = map,
    stopped = false,
  } = {}) {
    setWeather(weather);
    const world = new World(on, { parked: 0, pedestrians: 0, weather, ...(leftOnRed ? { leftOnRed } : {}) });
    world.t = t;
    Object.assign(world.ego, { x, y: leftOnRed ? y : -half, psi: 0, v });
    world.route = route ? new Route(route, on) : null;
    world.destination = world.route ? world.route.endPoint() : null;
    world.npcs = npcs;
    world._road = world.roadInfo();
    if (stopped) for (let i = 0; i < 30; i++) world.audit(1 / 30, world.roadInfo());
    world._road = world.roadInfo();
    return world;
  }
  const passesLine = (r) =>
    r.eligible.some(
      (c) => c.sim.progress_m + r.snap.ego.front_m + r.snap.routeProj.s > r.snap.intersection.s_line_route + 1,
    );
  return { car, setup, passesLine, LATE_RED };
}

export function emergencyLeft(map, routeData, arm, half, line, round) {
  // First overlap along x, then a full metre between the westbound truck's rear and the turning car.
  function westboundPass(ego, truck) {
    const corners = ego.corners();
    const carX = corners.map(([x]) => x),
      carY = corners.map(([, y]) => y),
      truckX = truck.corners().map(([x]) => x);
    return {
      arrived: Math.min(...truckX) <= Math.max(...carX),
      passed: Math.max(...truckX) < Math.min(...carX) - 1,
      north: Math.max(...carY),
      south: Math.min(...carY),
    };
  }

  // Place the front bumper at frontS on the route. Other vehicles use [x, y, heading, speed].
  function setup(frontS, v, others = []) {
    setWeather("dry");
    const world = new World(map, { parked: 0, pedestrians: 0 });
    world.route = new Route(routeData, map, world.ego.spec);
    const front = world.ego.spec.length - world.ego.spec.rearOverhang,
      [x, y] = world.route.pointAt(frontS - front),
      psi = world.route.headingAt(frontS - front);
    Object.assign(world.ego, { x, y, psi, v });
    world.destination = world.route.endPoint();
    const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
    fleet.nextPull = fleet.nextPark = Infinity;
    others.forEach(([ox, oy, h, speed], k) =>
      fleet.vehicles.push(Object.assign(new Vehicle(ox, oy, h, speed), { id: `oncoming_${k}` })),
    );
    world._road = world.roadInfo();
    world.resetContactHistory();
    return { world, fleet, front };
  }

  const { world } = setup(line - 10, 5, [[40, half, Math.PI, 11]]);
  const oncoming = buildSnapshot(world).intersection?.oncoming;
  assert.equal(oncoming?.id, "oncoming_0", "it waits for an oncoming car");
  const waitS = oncoming.yield_s_route;
  assert.ok(waitS > line && waitS < arm, `the wait point (${round(waitS)} m) is past the line, in the junction`);
  return { setup, waitS, westboundPass };
}
