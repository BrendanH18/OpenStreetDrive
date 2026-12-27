// Shared arena history fixtures for saved runs, large decision traces and localStorage.
import { EVALUATION_SCHEMA } from "../static/js/lab/history.js";

export const result = {
  challenge: "door-zone",
  version: 1,
  map: "kitsilano",
  pack: 5,
  seed: 1042,
  weather: "dry",
  time: "afternoon",
  car: "compact",
  brain: "rules",
  mode: "lockstep",
  engine_version: "drive-lab-2",
  limit_s: 180,
  arrived: true,
  stopped: false,
  pass: true,
  failures: [],
  time_s: 30,
  collisions: 0,
  red_lights: 0,
  stop_signs: 0,
  failed_to_yield: 0,
  off_road_s: 0,
  hard_brakes: 1,
  latency_p50_ms: 0,
  cost_usd: 0,
  report: { model_version: 1, status: "arrived", score: 95, qualified: true, incidents: [] },
};
export const at = (m, extra = {}) => ({
  schema: EVALUATION_SCHEMA,
  challenge_version: 2,
  created_at: new Date(Date.UTC(2026, 9, 3, 12, m)).toISOString(),
  status: "complete",
  results: [result],
  ...extra,
});
const decisions = Array.from({ length: 600 }, (_, i) => ({
  id: i + 1,
  at_s: i * 0.2,
  chosen_id: "keep_lane_target",
  motion: "drive",
  source: "rules",
  error: null,
  context_recorded: false,
  flags: [],
  state: null,
  candidates: null,
}));
export const big = (m) =>
  at(m, { results: Array.from({ length: 13 }, () => ({ ...result, decisions_trace: decisions, events: [] })) });
export const local = (entries = []) => {
  const values = new Map(entries);
  return {
    values,
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, String(v)),
    removeItem: (k) => values.delete(k),
  };
};
export const times = (runs) => runs.map((r) => r.created_at);
