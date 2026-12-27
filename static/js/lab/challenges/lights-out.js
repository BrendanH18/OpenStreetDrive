// Lights out: a signal with four approaches at one node, where the approach (on the challenge's
// `street`, where it has one) and the approaches from the right and opposite meet the four-way stop's
// terms for an all-way stop. Its lights are out (sim/outage.js) for the whole drive, so it is one. The
// car starts 70 m before its line; once it is 45 m from it, cars set off from the right and opposite
// (shared/kit.js allWayCars).
import { byLaneEdge, allWayApproach, allWayCars, streetScenario, straightOn } from "./shared/kit.js";

export const challenge = {
  id: "lights-out",
  title: "Lights out",
  map: "halifax",
  weather: "dry",
  time: "afternoon",
  seed: 23042,
  icon: "☇",
  difficulty: "Judgement",
  hazard: "outage",
  street: "Barrington Street",
  description:
    "The signal heads at Barrington and Morris are dark. A car from the right arrives first and another is waiting behind it.",
  lesson:
    "Stop at the line and use all-way-stop order. Give priority to the driver who stopped first, or to the driver on your right when you stop together.",
};

function darkSites(map) {
  const sites = [];
  for (const inter of map.intersections.values()) {
    if ((inter.vertices || []).length !== 1 || inter.approaches.length !== 4) continue;
    const approaches = inter.approaches.map((a) => a.edge);
    for (const id of approaches) {
      const site = allWayApproach(map, map.edges.get(id), approaches);
      if (site) sites.push({ ...site, signal: inter.id });
    }
  }
  return sites.sort(byLaneEdge);
}

export const scenario = streetScenario(
  darkSites,
  "This map has no signal with four approaches, traffic from the right and ahead, and room to queue on each.",
  (stop, map) => ({
    lane: stop.lane,
    startS: stop.lane.edgeRef.control.s_line - 70,
    through: [straightOn(map, stop.lane, stop.straight)],
    fields: { allWay: allWayCars(map, stop), outage: { signal: stop.signal } },
  }),
);

// (the signal's lights are out for the whole drive)
export function install(world, _fleet, _challenge, scenario) {
  world.outages.cut(scenario.outage.signal);
  world.challenge.signalId = scenario.outage.signal;
}

export { stepAllWay as step } from "./shared/kit.js";
