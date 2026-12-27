// Squeeze in: parallel parking (sim/parallel-park.js) in the one space left, SPACE_M long bumper to
// bumper, on a straight block whose right kerb is lined with cars PARK_CAR_GAP_M apart wherever one may
// park, at least PARK_CARS of them either side of the space. The car starts from a standstill in its lane, its front PARK_START_M short of the
// space; the route ends PARK_PAST_M past the space, on its street, so the space is near the destination.
// (On the challenge's `street`, where it has a block long enough.)
// A car waits PARK_FOLLOW_M behind the car, out of the way; once the car's front is PARK_TRIGGER_M from
// the space, it sets off at the street's limit and comes up behind the car as it slows and stops to
// reverse in. It has to keep back while the car reverses in, and go by once it is in.
import { pointAt } from "../../map/mapdata.js";
import { CAR } from "../../sim/vehicle.js";
import { curbOffset } from "../../sim/roadside.js";
import { legalStretches, straight as straightKerb } from "../../sim/parallel-park.js";
import { rng } from "../../common.js";
import {
  byLaneEdge,
  blockPlan,
  frontWithin,
  streetScenario,
  parkCar,
  stepAuthored,
  thawCars,
  placeTrafficCar,
} from "./shared/kit.js";

export const challenge = {
  id: "parallel-park",
  title: "Squeeze in",
  map: "kitsilano",
  weather: "dry",
  time: "afternoon",
  seed: 25042,
  icon: "⇲",
  difficulty: "Control",
  hazard: "parking",
  park: true,
  street: "West 10th Avenue",
  description:
    "You reach a gap a little over one and a half car lengths long on West 10th Avenue. A driver comes up behind you as you slow to park.",
  lesson:
    "Signal and line up beside the car ahead of the gap with rear bumpers level. Check behind between moves, reverse toward the kerb, then countersteer to bring the front in. Finish parallel within 30 cm of the kerb.",
};

const SPACE_M = 6.8,
  PARK_CARS = 3,
  PARK_CAR_GAP_M = 1.6,
  PARK_START_M = 90,
  PARK_PAST_M = 25,
  PARK_FOLLOW_M = 22,
  PARK_TRIGGER_M = 45;
function parkingSites(map) {
  const sites = [],
    front = CAR.length - CAR.rearOverhang,
    row = PARK_CARS * (CAR.length + PARK_CAR_GAP_M);
  for (const e of map.edges.values()) {
    if (!e.parking?.[1] || e.ring || e.oneway || e.lanes !== 1 || e.control) continue;
    const a = PARK_START_M + front + PARK_FOLLOW_M + 8,
      b = a + SPACE_M;
    if (b + Math.max(row, PARK_PAST_M) + 4 > e.length) continue;
    if (!legalStretches(map, e).some(([lo, hi]) => lo <= a - row - 0.5 && hi >= b + row + 0.5)) continue;
    if (!straightKerb(e, a - row - 2, b + row + 2)) continue;
    sites.push(blockPlan(map, e, a - PARK_START_M - front, b + PARK_PAST_M, { parking: { edge: e.id, a, b } }));
  }
  return sites.sort(byLaneEdge);
}

export const scenario = streetScenario(
  parkingSites,
  "This map has no straight block of a two-way street with one lane each way and a parking lane, long enough to park on.",
);

// The cars parked either side of the space (see parkingSites), staying put, and the car that will come
// up behind, waiting until the car comes up to the space.
function placeParking(world, fleet, { edge, a, b }, seed) {
  const map = world.map,
    random = rng(seed),
    e = map.edges.get(edge),
    lat = curbOffset(e, CAR);
  const colors = [0x2b3a55, 0x8d9299, 0x9b1e1e, 0x1a1c20, 0xeeeeea, 0x6b7f5e];
  // (the whole block is lined with cars, wherever one may park, but for the space)
  const step = CAR.length + PARK_CAR_GAP_M,
    rears = [];
  for (const [lo, hi] of legalStretches(map, e)) {
    for (let rear = a - CAR.length; rear >= lo; rear -= step) if (rear + CAR.length <= hi) rears.push(rear);
    for (let rear = b; rear + CAR.length <= hi; rear += step) if (rear >= lo) rears.push(rear);
  }
  for (const [i, rear] of [...new Set(rears)].sort((x, y) => x - y).entries()) {
    parkCar(world, e, rear + CAR.rearOverhang, lat, i + 1, colors[i % colors.length], [0, 3, 1, 5, 2, 4][i % 6]);
  }
  const lane = map.lane(edge, e.lanes - 1),
    k = lane.length / e.length,
    front = CAR.length - CAR.rearOverhang;
  const s = (a - PARK_START_M - front - PARK_FOLLOW_M) * k;
  const car = placeTrafficCar(map, fleet, lane, s, {
    id: "challenge_follower",
    color: 0xb0b5b9,
    v0: e.limit,
    driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.5 + random() * 0.3, lcRate: 0 },
    frozen: 1e6,
  });
  return { followerIds: [car.id], at: pointAt(e.pts, e.cum, a) };
}

export function install(world, fleet, challenge, scenario) {
  Object.assign(world.challenge, placeParking(world, fleet, scenario.parking, challenge.seed));
}

export const step = (world, fleet) =>
  stepAuthored(world, fleet, {
    trigger: frontWithin(PARK_TRIGGER_M),
    // (the car behind sets off up the street)
    release: (_world, fleet, state) => thawCars(fleet, state.followerIds),
  });
