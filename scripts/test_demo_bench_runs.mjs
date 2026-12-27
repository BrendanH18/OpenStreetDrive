import assert from "node:assert/strict";
import { suiteVersion } from "../static/js/bench/suite-version.js";
import { memoryStorage as memory } from "../static/tests/storage-fixtures.js";

globalThis.localStorage = memory();
const { demoApi } = await import("../static/js/demo/api.js");

await assert.rejects(
  demoApi("/api/bench/save", {
    suite_version: "v1",
    config: { brain: "rules" },
    summary: {},
    results: [{ id: "s1-1", suite_version: "v1" }],
  }),
  /custom suite/,
);

const { saved } = await demoApi("/api/bench/save", {
  config: { brain: "rules" },
  summary: { pass_rate: 1 },
  results: [{ id: "s1-1", pass: true }],
});
const { runs } = await demoApi("/api/bench/runs");
assert.equal(runs.length, 1);
assert.equal(runs[0].name, saved);
assert.equal(suiteVersion(runs[0]), "legacy");
await demoApi("/api/bench/save", {
  suite_version: "custom",
  config: { brain: "rules" },
  summary: { pass_rate: 0 },
  results: [{ id: "s1-2", pass: false, suite_version: "custom" }],
});
const { runs: withCustom } = await demoApi("/api/bench/runs");
assert.equal(withCustom[0].suite_version, "custom");
assert.equal(withCustom[0].results[0].suite_version, "custom");
// (an unknown name is an error naming the run, as the local server answers)
await assert.rejects(demoApi("/api/bench/runs?name=nope"), /No saved run named nope/);
