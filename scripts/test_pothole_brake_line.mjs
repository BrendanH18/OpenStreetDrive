// Braking hard for a pothole with another move over under way keeps the line round the pothole: Ottawa
// route s2-2 (seed 2, city, O'Connor Street) went into one at 24.7 km/h (safe 17.8) when a contraflow
// rider came into sight 1.6 m short of it and the move over to the right it asked for, which `hard_brake`
// kept to, put the right wheel into it.
// node --experimental-default-type=module scripts/test_pothole_brake_line.mjs
import assert from "./safe_assert.mjs";

globalThis.document = { querySelector: () => null };
const { default: record } = await import("../static/js/sim/features/potholes.js");
const keep = record.brakeDetour;

const round = { from: 186, full: 213, back: 230, to: 258, shift: -0.62, pothole: "ph1" };
const other = { detour: { id: "cf:contra_bike_5", from: 211, full: 226, back: 272, to: 282, shift: 1.23 } };
const ctx = (over = {}) => ({
  snap: { pothole: { room: true, detour: round, wheels_in_m: 1.6 } },
  shifting: null,
  detour: {},
  passing: {},
  s: 211,
  ...over,
});
const id = (r) => r?.detour?.pothole ?? null;

assert.equal(typeof keep, "function");
// (as before: nothing else moving it over, it carries on round the pothole while it brakes)
assert.equal(id(keep(ctx())), "ph1");
assert.equal(id(keep(ctx({ s: 100 }))), null, "not before the ease starts");
// (another move over, with the pothole's front wheels close: it keeps the pothole's line)
assert.equal(id(keep(ctx({ detour: other }))), "ph1");
assert.equal(
  id(keep(ctx({ detour: other, snap: { pothole: { room: true, detour: round, wheels_in_m: -2 } } }))),
  "ph1",
);
// (another move over, the pothole far off: the other move stands)
assert.equal(id(keep(ctx({ detour: other, snap: { pothole: { room: true, detour: round, wheels_in_m: 30 } } }))), null);
// (nothing to ease round, a lane change or a pass under way: unchanged)
assert.equal(id(keep(ctx({ snap: { pothole: { room: false, detour: null, wheels_in_m: 1 } } }))), null);
assert.equal(id(keep(ctx({ shifting: { from: 0 } }))), null);
assert.equal(id(keep(ctx({ passing: other, detour: other }))), null);
assert.equal(id(keep(ctx({ snap: {} }))), null);
console.log("pothole brake line checks passed");
process.exit(0);
