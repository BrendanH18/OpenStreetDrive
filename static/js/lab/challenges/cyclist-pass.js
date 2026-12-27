// Give them room: passing a cyclist (sim/cyclist-pass.js) on a straight block of a two-way bike route
// with one lane each way and a parking lane on the right, at least CP_BLOCK_M long, with no marked
// crosswalk or level crossing, that carries straight on along the same street (on the challenge's
// `street`, where it has one). Both kerbs are lined with cars CP_PARKED_GAP_M apart wherever one may
// park, so the cyclist rides out in the lane. The car starts from a standstill, its front CP_START_M
// along the block; the cyclist rides CP_AHEAD_M ahead of it at CP_BIKE_MPS; and CP_CARS cars,
// CP_CAR_GAP_M apart, come down the oncoming lane at the street's limit, the first CP_ONCOMING_M ahead
// of the car: in sight from the start, and in the way of a pass straight away. Once they are by, the
// way is clear. The route ends CP_PAST_M along the next block.
import { pointAt, headingAt } from "../../map/mapdata.js";
import { Vehicle, BIKE, CAR } from "../../sim/vehicle.js";
import { getVehicleModel } from "../../sim/vehicle-models.js";
import { NpcPath } from "../../sim/npc.js";
import { StopMemory } from "../../sim/signals.js";
import { curbOffset } from "../../sim/roadside.js";
import { legalStretches, straight as straightKerb } from "../../sim/parallel-park.js";
import { passStreet } from "../../sim/cyclist-pass.js";
import { rng } from "../../common.js";
import { laneScenario, parkCar, pick, placeOpposingCars, preferStreet } from "./shared/kit.js";

export const challenge = {
  id: "cyclist-pass",
  title: "Give them room",
  map: "kitsilano",
  weather: "dry",
  time: "afternoon",
  seed: 30042,
  icon: "⇉",
  difficulty: "Patience",
  hazard: "cyclist-pass",
  passCyclists: true,
  street: "West 10th Avenue",
  description:
    "Parked cars put a cyclist into your lane on the West 10th Avenue bikeway. Two oncoming cars occupy the lane you'd need to pass.",
  lesson:
    "Stay back until you can see a gap long enough to pass and return well ahead of the rider. Leave at least 1 m at limits up to 50 km/h in BC and 1.5 m at higher limits.",
};

const CP_START_M = 20,
  CP_AHEAD_M = 14,
  CP_BIKE_MPS = 4.2,
  CP_CARS = 2,
  CP_CAR_GAP_M = 12,
  CP_ONCOMING_M = 50,
  CP_PAST_M = 80,
  CP_PARKED_GAP_M = 1.6,
  CP_BLOCK_M = 160;
const cyclistSiteCache = new WeakMap();
function cyclistPassSites(map, street) {
  if (!cyclistSiteCache.has(map)) {
    const sites = [],
      ego = getVehicleModel("compact").spec,
      front = ego.length - ego.rearOverhang;
    for (const e of map.edges.values()) {
      const ps = passStreet(map, e.id);
      if (
        !ps ||
        !e.bike ||
        !e.parking?.[1] ||
        e.length < CP_BLOCK_M ||
        ps.crosswalks.length ||
        ps.rails.length ||
        !straightKerb(e, 0, e.length)
      )
        continue;
      const next = map
        .successors(e.id)
        .find(
          (id) =>
            id !== ps.opposite &&
            map.edges.get(id).name === e.name &&
            Math.abs(map.turnAngle(e.id, id)) < 0.2 &&
            passStreet(map, id) &&
            map.edges.get(id).length > CP_PAST_M + 10,
        );
      if (!next) continue;
      const lane = map.lane(e.id, 0),
        ahead = map.lane(next, 0);
      sites.push({
        lane,
        ahead,
        startS: (CP_START_M * lane.length) / e.length - front,
        goalS: (CP_PAST_M * ahead.length) / map.edges.get(next).length,
        cyclist: { edge: e.id, next, rear: CP_START_M + CP_AHEAD_M },
      });
    }
    sites.sort((a, b) => String(a.lane.edge).localeCompare(String(b.lane.edge)));
    cyclistSiteCache.set(map, sites);
  }
  return preferStreet(cyclistSiteCache.get(map), street);
}

export const scenario = (map, challenge) =>
  laneScenario(map, challenge, (map, challenge, random) => {
    const cyc = pick(
      cyclistPassSites(map, challenge.street),
      random,
      "This map has no long straight block of a two-way bike route with one lane each way and a parking lane, that carries straight on.",
    );
    return {
      lane: cyc.lane,
      startS: cyc.startS,
      through: [cyc.ahead],
      extend: 0,
      goalS: cyc.goalS,
      fields: { cyclistPass: cyc.cyclist },
    };
  });

// Both kerbs of the block lined with parked cars (see cyclistPassSites), staying put; the cyclist out in
// the lane, riding straight on; and the cars coming the other way, already moving.
function placeCyclistPass(world, fleet, { edge, next, rear }, seed) {
  const map = world.map,
    random = rng(seed),
    e = map.edges.get(edge),
    o = map.edges.get(passStreet(map, edge).opposite);
  const colors = [0x8d9299, 0x2b3a55, 0xeeeeea, 0x1a1c20, 0x6b7f5e, 0x9b1e1e, 0xc4c8cc];
  let n = 0;
  for (const side of [e, o]) {
    const lat = curbOffset(side, CAR);
    for (const [lo, hi] of legalStretches(map, side)) {
      for (let r = lo + 0.5; r + CAR.length <= hi - 0.5; r += CAR.length + CP_PARKED_GAP_M) {
        const k = n++;
        parkCar(world, side, r + CAR.rearOverhang, lat, k + 1, colors[Math.floor(random() * colors.length)], k % 6);
      }
    }
  }
  const lane = map.lane(edge, 0),
    side = e.lane_width / 2 - 0.75,
    s = ((rear + BIKE.rearOverhang) * lane.length) / e.length;
  const p = pointAt(lane.pts, lane.cum, s),
    psi = headingAt(lane.pts, lane.cum, s);
  const bike = new Vehicle(p[0] + Math.sin(psi) * side, p[1] - Math.cos(psi) * side, psi, CP_BIKE_MPS, BIKE);
  Object.assign(bike, {
    id: "challenge_cyclist",
    kind: "bike",
    color: 0x2f855a,
    v0: CP_BIKE_MPS,
    side,
    strip: false,
    driver: { aMax: 0.9, b: 2, s0: 2, T: 1.5, react: 0.6, lcRate: 0 },
    stopMem: new StopMemory(),
    path: new NpcPath(map, fleet.random, { bike: true }),
    frozen: 0,
    waiting: 0,
  });
  bike.path.start(edge, 0, s, [[next, 0]]);
  fleet.vehicles.push(bike);
  const ids = placeOpposingCars(map, fleet, random, o.id, world.ego.front, {
    count: CP_CARS,
    distance: CP_ONCOMING_M,
    gap: CP_CAR_GAP_M,
    held: false,
  });
  return { cyclistId: bike.id, cyclistCarIds: ids, at: [bike.x, bike.y] };
}

export function install(world, fleet, challenge, scenario) {
  Object.assign(world.challenge, placeCyclistPass(world, fleet, scenario.cyclistPass, challenge.seed));
}
