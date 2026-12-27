// Synthetic reports and a recording with no model calls or replay.
import { isHeldoutRun } from "../static/js/bench/heldout.js";
import assert from "./safe_assert.mjs";

const tuned = { seed: "1", seeds: ["1", "2"] };
for (const run of [
  { seed: 102, config: tuned },
  { config: { seed: "0103" } },
  { config: tuned, manifest: { suite: { config: { seeds: [1, "102"] } } } },
  { summary: { heldout: true } },
  { header: { manifest: { suite: { generated_ids: ["s101-2"] } } } },
  { header: { manifest: { suite: { config: { heldout: true } } } } },
])
  assert.equal(isHeldoutRun(run), true);

const ordinary = { id: "s1-1" };
for (const result of [{ id: "s1-2", heldout: true }, { id: "s101-1" }, { id: "s1-2", challenge: "s102-1" }]) {
  assert.equal(isHeldoutRun({ config: tuned, results: [ordinary, result] }), true);
}
assert.equal(isHeldoutRun({ config: tuned, results: [ordinary, { id: "s1010-1", heldout: false }] }), false);
assert.equal(isHeldoutRun({ config: { seed: "101x", seeds: ["1.01e2", "0x65"] } }), false);

const header = { driver: "jev", bench: tuned };
const tape = { header, drives: { "s1-1": {} } };
assert.equal(isHeldoutRun(tape), false);
assert.equal(isHeldoutRun({ ...tape, header: { ...header, seed: 101 } }), true);
for (const key of ["results", "scenarios", "drives"]) {
  assert.equal(isHeldoutRun({ ...tape, [key]: { "s103-2": {} } }), true, key);
}
