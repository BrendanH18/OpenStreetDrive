// Evaluate the pull-over against its target in the new lane, even after a reroute.
import assert from "node:assert/strict";
import { RulesBrain } from "../static/js/brain/rules.js";

const V = 2.78;
const snap = {
  ego: { v: V },
  limit: 11.1,
  target: { v: V, reasons: ["pulling over for the ambulance"] },
  lane: { lanes: 3, index: 0, route_index: 0, delta: 0, center: -7, lateral: 7.4, route_ahead: true, sides: {} },
  nav: null,
};
const sim = (progress, laneErr, headingDeg) => ({
  progress_m: progress,
  lane_err_end: laneErr,
  heading_err_deg: headingDeg,
  end_speed: V,
  stays_in_lane: true,
  stays_on_road: true,
  min_gap_m: Infinity,
  collision: null,
  static_collision: null,
});
const rules = new RulesBrain();
const within = { ...snap, lane: { ...snap.lane, lanes: 1, center: 0, lateral: 0 } };
// The kerb is 7.5 m across two lanes, or 0.5 m within one. Missing it by the full
// 7.5 m costs the entire pull-over bonus.
for (const [state, end, heading, cost, wins] of [
  [snap, 7.5, 3, 0, true],
  [snap, 5.5, 20, 4, true],
  [snap, 0, 20, 15, false],
  [within, 0.5, 3, 0, true],
]) {
  const { center } = state.lane;
  const lane = (offset) => ({ kind: "lane", offset, center, lane: 0, laneIdx: 0 });
  const stop = { id: "stop_at_line", law: lane(center), sim: state === within ? sim(8.5, 0, 0) : sim(8.5, 0.3, 5) };
  const { scores, candidateId } = rules.explain(state, [
    stop,
    { ...stop, id: "keep_lane_target" },
    { id: "pull_over", law: lane(0.5), sim: sim(7.7, end, heading) },
  ]);
  assert.equal(scores.find((s) => s.id === "pull_over").terms.lateral_error, cost, `lateral cost at ${end} m`);
  assert.equal(candidateId === "pull_over", wins, `pull-over ending at ${end} m`);
}
console.log("Rules pulls over across lanes to the kerb for an emergency vehicle");
process.exit(0);
