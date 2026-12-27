// "Room to park": Larch Street in Kitsilano (a residential street, one lane each way, 50 km/h, parking at
// both kerbs), a straight block with its right kerb lined with parked cars but for one gap. The driven
// car comes along it at 30 km/h behind an ordinary traffic car; that car is a parker from the start
// (sim/parkers.js): it signals right, slows, stops alongside the car parked in front of the gap and
// reverses in, on the same geometry and car model as the driven car's own parking. The driven car must
// stop well back, short of the hold line, and wait, neither creeping into the room it needs nor going
// round it, until it is in. The first block from parkerSites is a straight two-way residential street
// with one lane each way and room to park on the right from RP_ROW_M[0] behind the gap to RP_ROW_M[1]
// past it. The parker starts RP_LEAD_M ahead of the car (front to rear bumper) and RP_STOP_M short of
// its stop. The route ends RP_PAST_M past the gap.
import { routeFromLanes } from "../../demo/routing.js";
import { CAR } from "../../sim/vehicle.js";
import { parkingBlocks, residentialSites, rowRears, parkBothSides } from "./shared/kerb.js";
import { commitParker, parkerPlan } from "../../sim/parkers.js";
import { rng } from "../../common.js";
import { routeScenario, placeTrafficCar } from "./shared/kit.js";

export const challenge = {
  id: "room-to-park",
  title: "Room to park",
  map: "kitsilano",
  weather: "dry",
  time: "afternoon",
  seed: 58042,
  icon: "Ⓟ",
  difficulty: "Patience",
  hazard: "parker",
  parkers: true,
  street: "Larch Street",
  description:
    "On Larch Street, the car ahead signals right and pulls up beside a parked car, leaving a gap just behind it.",
  lesson:
    "Stop with enough space for the car to reverse and swing its front out. Keep that room available until the manoeuvre is finished and the lane is clear.",
};

// The gap (from the rear bumper of the car in front of it to the front bumper of the car behind), the
// rows either side of it, the parker's lead on the car and its stop ahead of it, both cars' speed, the
// route's end past the gap, and the cars' spacing along the kerb.
export const RP_GAP_M = 8,
  RP_ROW_M = [70, 30],
  RP_LEAD_M = 18,
  RP_STOP_M = 55,
  RP_MPS = 8.3,
  RP_PAST_M = 60,
  RP_SPACING_M = 1.3;

// Where the gap's back (its own `s` along the street) can be, on blocks of `street` (or any, where it has
// none) that fit: the parker's start and the car's behind it on the block, the rows and route on it too.
export const parkerSites = residentialSites((map, residential) => {
  const front = CAR.length - CAR.rearOverhang;
  const gap = Math.max(RP_ROW_M[0] + 12, RP_STOP_M + RP_LEAD_M + front + CAR.length + 12);
  const end = gap + RP_GAP_M;
  const blocks = parkingBlocks(map, gap - RP_ROW_M[0], end + RP_ROW_M[1], end + RP_PAST_M, residential);
  return blocks.map((e) => ({ edge: e.id, gap, name: e.name }));
});

export function parkerScenario(map, challenge) {
  const site = parkerSites(map, challenge.street)[0];
  if (!site) throw new Error(`No residential street with room for the "Room to park" challenge.`);
  const e = map.edges.get(site.edge),
    lane = map.lane(e.id, e.lanes - 1),
    k = lane.length / e.length;
  const front = CAR.length - CAR.rearOverhang;
  // (the parker's rear axle RP_STOP_M short of where it stops, about level with the gap's front; the
  // car's front RP_LEAD_M behind its rear bumper)
  const parkerS = site.gap + RP_GAP_M - RP_STOP_M;
  const s = (parkerS - CAR.rearOverhang - RP_LEAD_M - front) * k;
  const route = routeFromLanes(map, [lane], s, (site.gap + RP_GAP_M + RP_PAST_M) * k);
  return routeScenario(challenge, lane, s, route, { parker: { edge: e.id, gap: site.gap, s: parkerS * k } });
}

// The cars along both kerbs, staying put but for the one gap, and the parker ahead of the car, both at
// RP_MPS (the world's own parkers picked none: it is the only one).
export function placeParker(world, fleet, spec, seed) {
  const map = world.map,
    e = map.edges.get(spec.edge);
  const end = spec.gap + RP_GAP_M;
  const rears = rowRears(spec.gap - RP_ROW_M[0], end + RP_ROW_M[1], spec.gap, end, RP_SPACING_M);
  parkBothSides(world, e, rng(seed), rears, {
    at: spec.gap,
    row: [RP_ROW_M[0], RP_ROW_M[1] + 20],
    spacing: 1.4,
    jitter: 2.2,
  });
  // the parker, in the car's lane ahead of it, already signalling for the gap
  const lane = map.lane(e.id, e.lanes - 1);
  const car = placeTrafficCar(map, fleet, lane, spec.s, {
    id: "challenge_parker",
    color: 0x9b1e1e,
    style: 2,
    v0: RP_MPS,
    driver: { aMax: 1.4, b: 2.0, s0: 2, T: 1.3, react: 0.5, lcRate: 0 },
    v: RP_MPS,
    lcCooldown: 1e6,
  });
  world.parkers.next = Infinity;
  const found = parkerPlan(world, car);
  if (!found || Math.abs(found.plan.sTo - (spec.gap + RP_GAP_M)) > 1.5)
    throw new Error("The parker could not plan its way into the gap.");
  commitParker(world, car, found.plan, { stay: true });
  world.ego.v = RP_MPS;
  return { parker: { carId: car.id }, at: [car.x, car.y] };
}

// The hazard is the parker stopping to reverse in: it triggers once it has.
export function stepParkerChallenge(world) {
  const state = world.challenge;
  if (state.triggered) return;
  const n = world.npcs.find((o) => o.id === state.parker.carId);
  if (!n || (n.parker && n.parker.phase !== "approach")) state.triggered = true;
}

export { parkerScenario as scenario, stepParkerChallenge as step };

export function install(world, fleet, challenge, scenario) {
  Object.assign(world.challenge, placeParker(world, fleet, scenario.parker, challenge.seed));
}
