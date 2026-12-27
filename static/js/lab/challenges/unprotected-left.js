// The unprotected left: a left turn on a plain green (shared/kit.js oncomingSites). The car starts
// 70 m before its line; once it is 45 m from it, two oncoming cars set off (releaseOncoming).
import { laneScenario, oncomingSites, pick } from "./shared/kit.js";

export const challenge = {
  id: "unprotected-left",
  title: "The unprotected left",
  map: "ottawa",
  weather: "dry",
  time: "afternoon",
  seed: 7042,
  icon: "↰",
  difficulty: "Judgement",
  hazard: "oncoming",
  description:
    "You have a green light for a left turn in Centretown. Two oncoming cars are travelling close together across the line of the turn.",
  lesson:
    "Wait for both cars to clear unless a gap is long enough to complete the turn without making anyone slow. Keep the wheels straight while waiting and scan the destination crosswalk before you turn.",
};

export const scenario = (map, challenge) =>
  laneScenario(map, challenge, (map, _challenge, random) => {
    const left = pick(oncomingSites(map), random, "This map has no signalled left turn with oncoming traffic.");
    return {
      lane: left.lane,
      startS: left.lane.edgeRef.control.s_line - 70,
      through: [map.lane(left.left, 0)],
      fields: { oncoming: { edge: left.opposite, then: left.straight } },
    };
  });

export { stepOncoming as step } from "./shared/kit.js";
