// The waiting cars are out of sight when the drive starts. They pass the double-parked van
// just as the driver reaches it. After the second car, the way round is clear.
import { pointAt } from "../../map/mapdata.js";
import { CAR, DELIVERY_VAN } from "../../sim/vehicle.js";
import { curbOffset } from "../../sim/roadside.js";
import { vanSites } from "../../sim/double-parked.js";
import { rng } from "../../common.js";
import { frontWithin, streetScenario, parkCar, placeOpposingCars, stepAuthored } from "./shared/kit.js";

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

const VAN_TRIGGER_M = 40;
const layout = { start: 62, past: 45, parked: 4, count: 2, gap: 14, distance: 70 };

// Both lessons start with the car at rest. Measure to the rear of the stopped vehicle from
// the driver's front bumper and allow space for all the oncoming cars beyond its nose.
export function stoppedVehicleSites(map, candidates, vehicle, { start, past, count, distance, gap }) {
  const sites = [];
  const front = CAR.length - CAR.rearOverhang;
  for (const { edge, hi, lo } of candidates) {
    const e = map.edges.get(edge);
    const lane = map.lane(edge, 0);
    const rear = Math.min(hi, Math.max(lo, start + front + 4));
    const end = rear + vehicle.length;
    const startS = ((rear - start - front) * lane.length) / e.length;
    if (
      startS < 2 ||
      !e.parking?.[1] ||
      e.length - end < distance + (count - 1) * gap + 6 ||
      end + past > (e.control?.s_line ?? e.length) - 3
    )
      continue;
    sites.push({ lane, startS, goalS: ((end + past) * lane.length) / e.length, stop: { edge, rear } });
  }
  return sites;
}

export const scenario = streetScenario(
  (map) => stoppedVehicleSites(map, vanSites(map), DELIVERY_VAN, layout),
  "This map has no straight block of a two-way street with one lane each way and a parking lane, with room for a van to double-park.",
  ({ stop, ...route }) => ({ ...route, extend: 0, fields: { doubleParked: stop } }),
);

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
  const traffic = placeVanTraffic(world, fleet, d, rng(challenge.seed), { ...layout, rear: d.rear });
  Object.assign(world.challenge, { vanId: d.van.id, ...traffic });
}

export const step = (world, fleet) =>
  stepAuthored(world, fleet, { trigger: frontWithin(VAN_TRIGGER_M), release: releaseVanTraffic });
