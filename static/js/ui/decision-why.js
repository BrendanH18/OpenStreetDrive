// Explain the pilot's choice using the speed target and checks recorded at that decision.
import { flagText } from "../brain/tracks.js";

const speedOf = (c) => {
  if (c?.id === "hard_brake" || c?.law?.stopAtRoute !== undefined) return 0;
  return Number.isFinite(c?.law?.vTarget) ? c.law.vTarget : null;
};

export function decisionWhy(decision) {
  const candidates = decision?.candidates ?? [];
  const chosen = candidates.find((c) => c.id === decision.chosenId);
  const stopped = decision?.motion === "stop";
  if (!stopped && chosen?.flagged) return `The chosen manoeuvre was flagged because ${flagText(chosen.reject)}.`;
  const speed = stopped ? 0 : speedOf(chosen);
  if (speed === null) return "";
  const faster = candidates.filter((c) => c !== chosen && !c.change && speedOf(c) > speed + 0.1);
  if (!faster.length) {
    const car = decision.state?.car;
    const clear =
      speed > 0 &&
      !chosen.change &&
      chosen.law.kind === "lane" &&
      chosen.eligible &&
      !chosen.reject &&
      speed === car?.limit &&
      car.target_speed === car.limit &&
      decision.flags?.length === 0 &&
      !decision.state.current_path_hazard;
    return clear ? "The way is clear at the speed limit." : "";
  }
  // (a stop at a line, a crossing or the destination says why in its own name)
  if (faster.some((c) => !c.reject)) return speed === 0 ? "" : "The limit allows more, but it is holding back here.";
  const offered = faster.filter((c) => c.eligible);
  const counts = new Map();
  for (const { reject } of offered.length ? offered : faster) counts.set(reject, (counts.get(reject) ?? 0) + 1);
  const [reason] = [...counts].sort((a, b) => b[1] - a[1])[0];
  const text = reason === "collision" ? "it would hit something in the way" : flagText(reason);
  const action = stopped ? "Moving on" : "Going faster";
  return offered.length ? `${action} was flagged because ${text}.` : `${action} was ruled out: ${text}.`;
}
