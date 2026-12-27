// "On your bumper": William Avenue in Winnipeg's Exchange District (e481, eastbound, two lanes each way,
// 50 km/h), a straight half-kilometre up to its signal at Isabel Street (sig16, its plan unchanged). The
// driven car sets off in the left lane at 40 km/h; an ordinary car in a hurry comes up behind it in that
// lane and tailgates it (sim/tailgaters.js), a little over half a second back. The right lane is empty,
// so the car can move over and let it by. Later the light ahead turns amber, with room to stop gently:
// a car still being tailgated must brake early and gently, never hard.
import { routeScenario, placeTrafficCar } from "./shared/kit.js";
import { routeFromLanes } from "../../demo/routing.js";
import { CAR } from "../../sim/vehicle.js";
import { approachPhase } from "../../sim/signals.js";
import { getVehicleModel } from "../../sim/vehicle-models.js";
import { commitTailgater } from "../../sim/tailgaters.js";

export const challenge = {
  id: "on-your-bumper",
  title: "On your bumper",
  map: "winnipeg",
  weather: "dry",
  time: "afternoon",
  seed: 56042,
  icon: "⇊",
  difficulty: "Courtesy",
  hazard: "tailgater",
  tailgaters: true,
  street: "William Avenue",
  description:
    "A driver follows very closely in the left lane of William Avenue. The right lane is open and the Isabel Street signal is ahead.",
  lesson:
    "Increase your space ahead so you can brake gently for the signal. Check right, signal and move over when safe so the driver behind can go by.",
};

const EDGE = "e481",
  EXIT = "e343";
// The car starts START_S along the left lane at START_MPS, the tailgater GAP_M behind it at the same
// speed; the car's light turns amber AMBER_IN_S after the start (about 60 m short of its line at the
// limit); the route ends GOAL_S along the street past the junction.
export const START_S = 40,
  START_MPS = 11,
  GAP_M = 12,
  AMBER_IN_S = 28,
  GOAL_S = 60;

export function tailgaterScenario(map, challenge) {
  const edge = map.edges.get(EDGE),
    exit = map.edges.get(EXIT);
  if (
    edge?.name !== challenge.street ||
    exit?.name !== edge.name ||
    edge.lanes !== 2 ||
    exit.lanes !== 2 ||
    edge.control?.type !== "signal"
  )
    throw new Error(
      "The tailgater lesson needs Winnipeg's William Avenue, two lanes each way up to its signal at Isabel Street.",
    );
  const lane = map.lane(edge.id, 0),
    onward = map.lane(exit.id, 0);
  const route = routeFromLanes(map, [lane, onward], START_S, GOAL_S);
  return routeScenario(
    challenge,
    lane,
    START_S,
    route,
    {
      tailgater: {
        edge: edge.id,
        exit: exit.id,
        lane: lane.idx,
        gap: GAP_M,
        speed: START_MPS,
        signal: edge.control.id,
      },
    },
    { signals: 1 },
  );
}

export function installTailgater(world, fleet, scenario) {
  const setup = scenario.tailgater,
    map = world.map,
    edge = map.edges.get(setup.edge),
    inter = map.intersections.get(setup.signal);
  // (the clock set AMBER_IN_S before the car's light turns amber)
  const phase = inter.plan[edge.control.group],
    c = inter.plan.cycle;
  const onset = (((phase.start + phase.green - (inter.offset_s || 0)) % c) + c) % c;
  world.t = onset >= AMBER_IN_S ? onset - AMBER_IN_S : onset + c - AMBER_IN_S;
  if (
    approachPhase(inter, edge.id, world.t + AMBER_IN_S - 0.05) !== "green" ||
    approachPhase(inter, edge.id, world.t + AMBER_IN_S + 0.05) !== "yellow"
  )
    throw new Error("The tailgater lesson's light must turn amber on cue.");
  const car = placeTailgater(world, fleet, scenario.start, setup, setup.speed, [[setup.exit, setup.lane]]);
  world.ego.v = setup.speed;
  Object.assign(world.challenge, {
    at: [inter.x, inter.y],
    tailgater: { carId: car.id, amberAt: world.t + AMBER_IN_S },
  });
}

export function placeTailgater(world, fleet, start, setup, speed, plan) {
  const map = world.map,
    lane = map.lane(setup.edge, setup.lane),
    front = CAR.length - CAR.rearOverhang;
  const s = start.s - getVehicleModel("compact").spec.rearOverhang - setup.gap - front;
  const car = placeTrafficCar(map, fleet, lane, s, {
    id: "challenge_tailgater",
    color: 0x1a1c20,
    v0: lane.edgeRef.limit,
    driver: { aMax: 1.8, b: 2.4, s0: 2, T: 1.1, react: 0.5, lcRate: 1 },
    v: speed,
    plan,
    lcCooldown: 1e6,
  });
  commitTailgater(world, car);
  return car;
}

// The hazard is the tailgater closing up: it triggers once it is close behind the car.
export function stepTailgater(world) {
  const state = world.challenge;
  if (!state.triggered && world.tailgatersSeen) state.triggered = true;
}

export { tailgaterScenario as scenario, stepTailgater as step };

export function install(world, fleet, _challenge, scenario) {
  installTailgater(world, fleet, scenario);
}
