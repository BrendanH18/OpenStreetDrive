// Worlds, routes and traffic shared by the driving checks.
import { readFileSync } from "node:fs";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { headingAt, pointAt, projectPoint } from "../static/js/map/mapdata.js";
import { Route } from "../static/js/map/route.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { Pedestrian } from "../static/js/sim/pedestrians.js";
import { curbOffset } from "../static/js/sim/roadside.js";
import { StopMemory } from "../static/js/sim/signals.js";
import { CAR, Vehicle } from "../static/js/sim/vehicle.js";
import { setWeather } from "../static/js/sim/weather.js";
import { World } from "../static/js/sim/world.js";
import { bareMap, PACK_VERSION } from "./drive_lab_maps.mjs";
import { planningRoad, throughStreet } from "./straight_roads.mjs";

export function throughWorld(street, features) {
  const map = throughStreet(street);
  const world = new World(map, { parked: 0, pedestrians: 0, ...features });
  const polyline = map.lane("in", 0).pts.map((p) => p.slice());
  world.route = new Route({ id: "r", polyline, edges: ["in"], turns: [] }, map);
  return world;
}

export function planningDrive(via, length, halfHeight) {
  const { map, points } = planningRoad(via, length, halfHeight);
  const route = { polyline: points, edges: ["in"], lanes: [0], turns: [] };
  function at(x, v) {
    const world = new World(map, { parked: 0, pedestrians: 0 });
    world.route = new Route(route, map);
    world.ego.x = x;
    world.ego.v = v;
    return world;
  }
  return { at, route };
}

export const straightWorld = () => planningDrive(80, 160, 6).at(30, 6);

// A single crossing to the far curb. Set crossing to null to wait for permission to step off.
export function crossingWalker(cross, overrides = {}) {
  const { from, to } = cross;
  return new Pedestrian({
    id: "walker",
    x: from[0],
    y: from[1],
    psi: Math.atan2(to[1] - from[1], to[0] - from[0]),
    speed: 1.36,
    v: 0,
    phase: 0,
    waiting: 0,
    path: [{ p: to, cross }],
    crossing: cross,
    home: true,
    ...overrides,
  });
}

export function busLanePack(key) {
  const pack = JSON.parse(readFileSync(`data/maps/${key}.v${PACK_VERSION}.pack.json`));
  pack.buslanes = JSON.parse(readFileSync(`data/maps/${key}.buslanes.v1.json`));
  return pack;
}

export function busLaneRoute({ map, ego }, chain) {
  const lanes = chain.map(([id, k]) => map.lane(id, k));
  return new Route(routeFromLanes(map, lanes, 2, 30), map, ego.spec);
}

export function busLaneWorld(map, chain) {
  const world = new World(map, { seed: 1, parked: 0, pedestrians: 0, busLanes: true });
  world.setClock({ hour: 15.5, weekday: 0 });
  world.route = busLaneRoute(world, chain);
  return world;
}

export async function tracePilots() {
  const { Autopilot } = await import("../static/js/brain/brain.js");
  const { at, route } = planningDrive(90, 180, 5);
  function make(driver, decide) {
    const autopilot = new Autopilot(at(20, 4));
    if (decide) autopilot.brains[driver] = { decide };
    autopilot.setBrain(driver);
    return autopilot;
  }
  return { make, route };
}

export function offstageFleet(map, seed, features) {
  const world = new World(map, { parked: 0, pedestrians: 0, ...features });
  Object.assign(world.ego, { x: -1000, y: -1000 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed });
  fleet.nextPull = fleet.nextPark = Infinity;
  return { world, fleet };
}

export async function ballStreet(pack) {
  const { CHALLENGES, challengeScenario } = await import("../static/js/lab/challenges.js");
  const map = bareMap(pack);
  const { ball } = challengeScenario(
    map,
    CHALLENGES.find((c) => c.id === "chasing-the-ball"),
  );
  const E = map.edges.get(ball.edge),
    AT = ball.at,
    lane = map.lane(E.id, E.lanes - 1),
    k = lane.length / E.length;
  function setup({ waitForTruck = false } = {}) {
    setWeather("dry");
    const world = new World(map, { seed: 3, parked: 0, pedestrians: 0, balls: true });
    const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 5 });
    world.parked.nextDoor = fleet.nextPark = fleet.nextPull = 1e9;
    world.balls.target = 0;
    const ctx = { world, fleet, autopilot: { enabled: false, step() {} } };
    world.placeOnLane(lane, waitForTruck ? (AT - 110) * k - (CAR.length - CAR.rearOverhang) : (AT - 140) * k);
    const lat = curbOffset(E, CAR);
    for (const rear of [AT + 1.1, AT + 6.9, AT + 12.7, AT - 5.5, AT - 11.3, AT - 17.1, AT - 22.9]) {
      const s = rear + CAR.rearOverhang,
        p = pointAt(E.pts, E.cum, s),
        h = headingAt(E.pts, E.cum, s);
      world.parked.add(
        Object.assign(new Vehicle(p[0] + Math.sin(h) * lat, p[1] - Math.cos(h) * lat, h, 0), {
          id: `kerb_${rear}`,
          curb: "right",
          edge: E.id,
          stay: true,
        }),
      );
    }
    const gap = { edge: E.id, s: AT, lat: lat - CAR.width / 2 + 0.6, side: 1 };
    const b = waitForTruck ? null : world.balls.place(gap, { speed: 4.4, drift: 0, delay: 1.2, childSpeed: 2.5 });
    return { ctx, gap, b };
  }
  return { setup, E, AT, lane, k };
}

// Brunswick Avenue in the Annex, with the van's rear 120 m along the northbound edge.
export function brunswickStreet(map) {
  const EDGE = "e137",
    REAR = 120,
    FRONT = CAR.length - CAR.rearOverhang,
    BRUNSWICK = map.edges.get(EDGE);
  const idle = { enabled: false, step() {} };

  function brunswick({ parked = 0, held = true } = {}) {
    setWeather("dry");
    const world = new World(map, { seed: 3, parked, pedestrians: 0 });
    const van = world.doubleParked.place({ edge: EDGE, rear: REAR });
    if (held) van.held = true;
    return { world, van };
  }

  function setup({ at, held }) {
    const { world, van } = brunswick({ parked: 0.6, held });
    world.placeOnLane(map.lane(EDGE, 0), at);
    const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 5 });
    return { world, van, fleet };
  }

  // Both bumper positions are measured northbound. The opposing lane runs south, so its axle
  // is FRONT metres short of the requested bumper point in that lane's coordinates.
  function npc(world, fleet, { back, past, left = 0, v = 0, id }) {
    const van = world.doubleParked.vans[0];
    const lane = map.lane(past === undefined ? EDGE : van.opposite, 0);
    let s;
    if (past === undefined) s = ((REAR - back - FRONT) * lane.length) / BRUNSWICK.length;
    else {
      const bumper = pointAt(BRUNSWICK.pts, BRUNSWICK.cum, van.front + past);
      s = projectPoint(lane.pts, lane.cum, bumper).s - FRONT;
    }
    const p = pointAt(lane.pts, lane.cum, s),
      h = headingAt(lane.pts, lane.cum, s);
    const n = new Vehicle(p[0] - Math.sin(h) * left, p[1] + Math.cos(h) * left, h, v);
    Object.assign(n, {
      id,
      color: 0x8d9299,
      v0: 8.3,
      driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.5, lcRate: 0 },
      stopMem: new StopMemory(),
      path: new NpcPath(map, fleet.random),
      frozen: 0,
      waiting: 0,
    });
    n.path.start(lane.edge, 0, s);
    fleet.vehicles.push(n);
    return n;
  }
  return { EDGE, REAR, FRONT, BRUNSWICK, idle, brunswick, setup, npc };
}
