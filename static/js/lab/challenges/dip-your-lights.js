// Dip your lights: 13th Street East with its streetlights out (sim/high-beams.js). A slower car is
// 370 m along the car's lane, and another comes the other way, 430 m short of the end of its own.
import { routeScenario, placeTrafficCar } from "./shared/kit.js";
import { routeFromLanes } from "../../demo/routing.js";

export const challenge = {
  id: "dip-your-lights",
  title: "Dip your lights",
  map: "saskatoon",
  weather: "dry",
  time: "night",
  seed: 41042,
  icon: "☼",
  difficulty: "Courtesy",
  hazard: "high-beams",
  highBeams: true,
  description:
    "The streetlights on 13th Street East are out. You start on an empty stretch and later meet an oncoming car and catch another from behind.",
  lesson:
    "Use high beams on the unlit, clear stretch. Dip them before you are within 150 m of oncoming traffic or 60 m of a vehicle ahead, and use low beams in fog or snow.",
};

export function scenario(map, challenge) {
  const lane = map.lane("e549", 0),
    startS = 80,
    goalS = 650;
  const route = routeFromLanes(map, [lane], startS, goalS);
  const reverse = [...map.edges.values()].find((e) => e.from === lane.edgeRef.to && e.to === lane.edgeRef.from);
  return routeScenario(challenge, lane, startS, route, { beamTraffic: { reverse: reverse.id } });
}

export function install(world, fleet, _challenge, scenario, { lane }) {
  world.streetLightsOut = true;
  for (const [edge, s, v, id] of [
    [lane.edge, 370, 4, "beam_leader"],
    [scenario.beamTraffic.reverse, lane.length - 430, 9, "beam_oncoming"],
  ]) {
    const l = world.map.lane(edge, 0);
    placeTrafficCar(world.map, fleet, l, s, {
      id,
      color: 0x6b8199,
      v0: v,
      driver: { aMax: 1, b: 2, s0: 2, T: 1.5, react: 0.5, lcRate: 0 },
      v,
    });
  }
  world.challenge.triggered = true;
}
