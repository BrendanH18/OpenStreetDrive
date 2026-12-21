// Why the pilot isn't going faster, in one plain sentence for the Pilot tab: the check that ruled out most
// of the faster manoeuvres it looked at. Only what the decision itself recorded, never a guess.
import { flagText } from "../brain/tracks.js";

const speedOf = (c) => {
  if (c?.id === "hard_brake" || c?.law?.stopAtRoute !== undefined) return 0;
  return Number.isFinite(c?.law?.vTarget) ? c.law.vTarget : null;
};

export function decisionWhy(decision) {
  const candidates = decision?.candidates ?? [];
  const chosen = candidates.find((c) => c.id === decision.chosenId);
  const stopped = decision?.motion === "stop";
  const speed = stopped ? 0 : speedOf(chosen);
  if (speed === null) return "";
  const faster = candidates.filter((c) => c !== chosen && !c.change && speedOf(c) > speed + 0.1);
  // (the speed limit is always among the speeds it tries: brain/candidates.js)
  if (!faster.length)
    return stopped || chosen.change || chosen.law.kind !== "lane" ? "" : "The way is clear at the speed limit.";
  const counts = new Map();
  for (const { reject } of faster) if (reject) counts.set(reject, (counts.get(reject) ?? 0) + 1);
  // (a stop at a line, a crossing or the destination says why in its own name)
  if (faster.some((c) => !c.reject)) return speed === 0 ? "" : "The limit allows more, but it is holding back here.";
  const [reason] = [...counts].sort((a, b) => b[1] - a[1])[0];
  const text = reason === "collision" ? "it would hit something in the way" : flagText(reason);
  return `${stopped ? "Moving on" : "Going faster"} was ruled out: ${text}.`;
}
