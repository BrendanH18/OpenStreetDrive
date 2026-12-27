// Four-way stop: the car starts 70 m before its line; once it is 45 m from it, cars set off from the
// right and opposite (shared/kit.js allWayCars).
//
// All-way stops: an approach at least 90 m long, its line at least 75 m along, going straight on
// into a street at least 60 m long, at a junction where the approach from the right (heading within
// 20 deg of a quarter turn left of it, its line at least 40 m along) goes straight on and the
// opposite approach (its line at least 60 m along) can turn left, both with all-way stops too.
import { allWayApproach, allWayCars, laneScenario, pick, straightOn } from "./shared/kit.js";

export const challenge = {
  id: "four-way-stop",
  title: "Four-way stop",
  map: "toronto",
  weather: "dry",
  time: "afternoon",
  seed: 9042,
  icon: "✣",
  difficulty: "Judgement",
  hazard: "all-way",
  description:
    "At an Annex all-way stop, a car to your right stops first. Another queues behind it, while the oncoming driver is waiting to turn left.",
  lesson:
    "Count when each driver reaches their own stop line, including anyone who was queued behind another car. Go in stop order, yielding to the car on your right when you stop together.",
};

const allWaySiteCache = new WeakMap();
function allWaySites(map) {
  if (allWaySiteCache.has(map)) return allWaySiteCache.get(map);
  const sites = [],
    allWay = (id) => map.edges.get(id).control?.type === "stop" && map.edges.get(id).control.all_way;
  for (const edge of map.edges.values()) {
    if (!allWay(edge.id)) continue;
    const site = allWayApproach(map, edge, (map.inn.get(edge.to) || []).filter(allWay));
    if (site) sites.push(site);
  }
  sites.sort((a, b) => String(a.lane.edge).localeCompare(String(b.lane.edge)));
  allWaySiteCache.set(map, sites);
  return sites;
}

export const scenario = (map, challenge) =>
  laneScenario(map, challenge, (map, _challenge, random) => {
    const stop = pick(allWaySites(map), random, "This map has no all-way stop with traffic from the right and ahead.");
    return {
      lane: stop.lane,
      startS: stop.lane.edgeRef.control.s_line - 70,
      through: [straightOn(map, stop.lane, stop.straight)],
      fields: { allWay: allWayCars(map, stop) },
    };
  });

export { stepAllWay as step } from "./shared/kit.js";
