// Round the van: a delivery van double-parked (sim/double-parked.js) in the car's lane on a block of
// the challenge's `street` (where it has one), beside VAN_PARKED cars parked at the curb, with the car
// starting from a standstill, its front VAN_START_M short of the van. Once its front is VAN_TRIGGER_M
// from the van, VAN_CARS cars, VAN_CAR_GAP_M apart, come down the oncoming lane at the street's limit,
// the first from VAN_ONCOMING_M past the van's front: out of the car's sight at first, and in the way
// round just as it gets to the van. Going round straight away, it would meet them there; past them the
// way is clear. The route ends VAN_PAST_M past the van, on its street.
import { pointAt } from "../../map/mapdata.js";
import { CAR, DELIVERY_VAN } from "../../sim/vehicle.js";
import { curbOffset } from "../../sim/roadside.js";
import { vanSites } from "../../sim/double-parked.js";
import { rng } from "../../common.js";
import {
  frontWithin,
  laneScenario,
  parkCar,
  pick,
  placeOpposingCars,
  preferStreet,
  stepAuthored,
} from "./shared/kit.js";

export const challenge = {
  id: "double-parked",
  title: "Round the van",
  map: "toronto",
  weather: "dry",
  time: "afternoon",
  seed: 24042,
  icon: "◫",
  difficulty: "Patience",
  hazard: "double-parked",
  street: "Brunswick Avenue",
  description:
    "A delivery van with its hazards on blocks your lane on Brunswick Avenue. The van limits your view of oncoming traffic.",
  lesson:
    "Stop about a car length back where you have room to pull out and see farther past the van. Wait for an opposing-lane gap long enough to get around the van and fully back into your lane.",
};

const VAN_START_M = 62,
  VAN_TRIGGER_M = 40,
  VAN_CARS = 2,
  VAN_CAR_GAP_M = 14,
  VAN_ONCOMING_M = 70,
  VAN_PAST_M = 45,
  VAN_PARKED = 4;
const vanSiteCache = new WeakMap();
function doubleParkSites(map, street) {
  if (!vanSiteCache.has(map)) {
    const sites = [],
      front = CAR.length - CAR.rearOverhang;
    for (const site of vanSites(map)) {
      const e = map.edges.get(site.edge),
        lane = map.lane(site.edge, 0);
      const rear = Math.min(site.hi, Math.max(site.lo, VAN_START_M + front + 4)),
        van = rear + DELIVERY_VAN.length;
      const startS = ((rear - VAN_START_M - front) * lane.length) / e.length;
      if (
        startS < 2 ||
        !e.parking?.[1] ||
        e.length - van < VAN_ONCOMING_M + (VAN_CARS - 1) * VAN_CAR_GAP_M + 6 ||
        van + VAN_PAST_M > (e.control?.s_line ?? e.length) - 3
      )
        continue;
      sites.push({
        lane,
        startS,
        goalS: ((van + VAN_PAST_M) * lane.length) / e.length,
        van: { edge: site.edge, rear },
      });
    }
    vanSiteCache.set(map, sites);
  }
  return preferStreet(vanSiteCache.get(map), street);
}

// (past the van, along its street only)
export const scenario = (map, challenge) =>
  laneScenario(map, challenge, (map, challenge, random) => {
    const van = pick(
      doubleParkSites(map, challenge.street),
      random,
      "This map has no straight block of a two-way street with one lane each way and a parking lane, with room for a van to double-park.",
    );
    return { lane: van.lane, startS: van.startS, extend: 0, goalS: van.goalS, fields: { doubleParked: van.van } };
  });

// The same curb row and waiting traffic flank the delivery van and the collection truck.
export function placeVanTraffic(world, fleet, d, random, { rear, parked, ...oncoming }) {
  const e = world.map.edges.get(d.edge),
    lat = curbOffset(e, CAR);
  for (let i = 0; i < parked; i++) {
    const s = rear - 13 + i * 6.5 + CAR.rearOverhang;
    parkCar(world, e, s, lat, i + 1, [0x2b3a55, 0x8d9299, 0x9b1e1e, 0x1a1c20][i % 4], [0, 3, 1, 5][i % 4]);
  }
  const vanCarIds = placeOpposingCars(world.map, fleet, random, d.opposite, d.van.front, { ...oncoming, held: true });
  return { vanCarIds, at: pointAt(e.pts, e.cum, rear) };
}

export function releaseVanTraffic(_world, fleet, state) {
  for (const id of state.vanCarIds || []) {
    const car = fleet.vehicles.find((v) => v.id === id);
    if (car) {
      car.frozen = 0;
      car.v = car.v0;
    }
  }
}

export function install(world, fleet, challenge, scenario) {
  const d = world.doubleParked.place({ ...scenario.doubleParked, color: 0xf2f2ee });
  d.held = true;
  const traffic = placeVanTraffic(world, fleet, d, rng(challenge.seed), {
    rear: d.rear,
    parked: VAN_PARKED,
    count: VAN_CARS,
    distance: VAN_ONCOMING_M,
    gap: VAN_CAR_GAP_M,
  });
  Object.assign(world.challenge, { vanId: d.van.id, ...traffic });
}

export const step = (world, fleet) =>
  stepAuthored(world, fleet, { trigger: frontWithin(VAN_TRIGGER_M), release: releaseVanTraffic });
