// Ottawa s2-2 on O'Connor. A contraflow rider 1.6 m before a pothole made the car brake into it at 24.7
// km/h.
import assert from "./safe_assert.mjs";
import record from "../static/js/sim/features/potholes.js";

const keep = record.brakeDetour;

const round = Object.freeze({ from: 186, full: 213, back: 230, to: 258, shift: -0.62, pothole: "ph1" });
const other = { detour: { id: "cf:contra_bike_5", from: 211, full: 226, back: 272, to: 282, shift: 1.23 } };
const ctx = (over = {}, wheels = 1.6) => ({
  snap: { pothole: { room: true, detour: round, wheels_in_m: wheels } },
  shifting: null,
  detour: {},
  passing: {},
  s: 211,
  ...over,
});

assert.deepEqual(keep(ctx()), { detour: round });
assert.equal(keep(ctx({ s: 100 })), null, "not before the ease starts");
// A conflicting move gives way to the pothole's line as the front wheels reach it.
for (const wheels of [1.6, -2]) assert.deepEqual(keep(ctx({ detour: other }, wheels)), { detour: round });
assert.equal(keep(ctx({ detour: other }, 30)), null, "while the hole is far away the other move stands");
assert.equal(keep(ctx({ snap: { pothole: { room: false, detour: null, wheels_in_m: 1 } } })), null);
assert.equal(keep(ctx({ shifting: { from: 0 } })), null);
assert.equal(keep(ctx({ passing: other, detour: other })), null);
assert.equal(keep(ctx({ snap: {} })), null);
process.exit(0);
