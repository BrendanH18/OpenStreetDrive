// The keyless demo must accept the server's saved-run filters and report health without a map.
import assert from "node:assert/strict";
import { memoryStorage as memory } from "../static/tests/storage-fixtures.js";

globalThis.localStorage = memory();
const { demoApi } = await import("../static/js/demo/api.js");

// (no fetch: the health check must not load the catalog or a map)
globalThis.fetch = () => {
  throw new Error("the health check made a request");
};
const health = await demoApi("/api/health");
assert.deepEqual([health.ok, health.demo, health.version], [true, true, "browser-demo"]);

const list = async (query) => (await demoApi(`/api/bench/runs?${query}`)).runs.map((run) => run.name);
async function saveAt(time, brain = "rules", suite_version) {
  const clock = Date.now;
  try {
    Date.now = () => time;
    await demoApi("/api/bench/save", {
      suite_version,
      config: { brain },
      summary: {},
      results: [{ id: "s1-1", pass: true, suite_version }],
    });
  } finally {
    Date.now = clock;
  }
}
async function checkPages(names) {
  let query = "limit=1";
  for (const name of names) {
    assert.deepEqual(await list(query), [name], query);
    query = `limit=1&before=${name}`;
  }
  assert.deepEqual(await list(query), []);
}

const driver = "🚙".repeat(128);
const cursor = `${"e\u0301".repeat(83)}a`; // 250 UTF-8 bytes before NFC composition
await saveAt(2000);
await saveAt(1000, driver, "custom");
await checkPages(["demo-1000", "demo-2000"]);
await saveAt(3000, "rules", "custom");
const newest = ["demo-3000", "demo-1000", "demo-2000"];
assert.deepEqual(await list(""), newest);
assert.deepEqual(await list("limit=2"), newest.slice(0, 2));
assert.deepEqual(await list("suite_version=custom"), newest.slice(0, 2));
assert.deepEqual(await list("suite_version=legacy"), ["demo-2000"]);
assert.deepEqual(await list("driver=rules&suite_version=custom"), ["demo-3000"]);
assert.deepEqual(await list("before=demo-1000&driver=rules"), ["demo-2000"]);
assert.deepEqual(await list("before=demo-1500"), ["demo-1000"], "unknown cursor keeps the lexical cutoff");
assert.deepEqual(await list("summary=1&driver=&driver=rules&limit=&limit=01"), ["demo-3000"]);
assert.deepEqual(await list(`driver=${driver}&before=${cursor}`), ["demo-1000"]);

for (const limit of ["0", "31", "two", "001", "２", "2&limit=3"])
  await assert.rejects(list(`driver=%0A&limit=${limit}`), { message: "limit must be an integer from 1 to 30" }, limit);
const badDriver = "driver must be a printable driver ID up to 128 characters";
const badCursor = "before must be a valid artifact name";
for (const [query, message] of [
  ["driver=%0A", badDriver],
  [`driver=${driver}🚙`, badDriver],
  ["driver=a&driver=b", "Specify one driver filter"],
  ["driver=a&driver=b&before=a&before=b", "Specify one before filter"],
  ["suite_version=v0&driver=%0A", "suite_version must be legacy, custom, or a numbered version"],
  ["before=a%2Fb&suite_version=v0", badCursor],
  [`before=${cursor}a`, badCursor],
])
  await assert.rejects(list(query), { message }, query);

// A two-digit suffix sorts before earlier saves with a one-digit suffix.
for (let i = 0; i < 10; i++) await saveAt(1234);
await checkPages([...Array.from({ length: 9 }, (_, i) => `demo-1234-${10 - i}`), "demo-1234"]);
