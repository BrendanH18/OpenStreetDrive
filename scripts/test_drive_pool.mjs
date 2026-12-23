// The drive workers of /bench and /arena: the pool that hands drives to them (bench/drive-pool.js), with
// stand-in workers, and what a worker does with a drive (bench/drive-host.js), which must give the
// result the page's own runner gives.
import assert from "./safe_assert.mjs";

globalThis.document = { querySelector: () => null };
const { DrivePool, driveAll, drivesAnywhere, poolSize } = await import("../static/js/bench/drive-pool.js");
const { DriveHost } = await import("../static/js/bench/drive-host.js");
const { registerAgent } = await import("../static/js/brain/registry.js");
const { mapFingerprint } = await import("../static/js/brain/recording.js");
const { MapData } = await import("../static/js/map/mapdata.js");
const { runScenario } = await import("../static/js/bench/runner.js");
const { CHALLENGES, challengeScenario } = await import("../static/js/lab/challenges.js");
const { evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { readPreparedMap } = await import("./drive_lab_maps.mjs");

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

// A worker that answers as a real one does, when the test says so.
class Stand {
  static all = [];
  constructor({ loads = true } = {}) {
    this.heard = [];
    this.ended = false;
    Stand.all.push(this);
    if (loads !== null)
      setTimeout(() => this.say(loads ? { type: "ready" } : { type: "failed", message: "no modules" }), 0);
  }
  postMessage(message) {
    this.heard.push(message);
  }
  terminate() {
    this.ended = true;
  }
  say(data) {
    if (!this.ended) this.onmessage?.({ data });
  }
  get drive() {
    return this.heard.findLast((message) => message.type === "drive");
  }
  finish(result) {
    this.say({ type: "result", id: this.drive.id, result });
  }
}
const pool = (size, options = {}) => {
  Stand.all = [];
  return new DrivePool(size, { start: () => new Stand(options), ...options });
};

// How many at once.
assert.equal(poolSize(12, { cores: 8, asked: null, workers: true }), 8);
assert.equal(poolSize(3, { cores: 8, asked: null, workers: true }), 3);
assert.equal(poolSize(40, { cores: 64, asked: null, workers: true }), 12);
assert.equal(poolSize(40, { cores: 4, asked: 16, workers: true }), 16);
assert.equal(poolSize(40, { cores: 4, asked: 1, workers: true }), 1);
assert.equal(poolSize(40, { cores: 0, asked: null, workers: true }), 1);
assert.equal(poolSize(40, { cores: 8, asked: 8, workers: false }), 1);
assert.equal(poolSize(0, { cores: 8, asked: null, workers: true }), 1);
// (a device with little memory starts fewer, unless it is asked for more)
assert.equal(poolSize(40, { cores: 8, asked: null, workers: true, fits: 4 }), 4);
assert.equal(poolSize(40, { cores: 2, asked: null, workers: true, fits: 4 }), 2);
assert.equal(poolSize(40, { cores: 8, asked: 6, workers: true, fits: 4 }), 6);
console.log("✓ a pool is as large as the drives, the cores, the memory and ?jobs allow, and 1 without workers");

// Which drives go the same anywhere.
assert.equal(drivesAnywhere("rules", "lockstep"), true);
assert.equal(drivesAnywhere("cautious", "lockstep"), true);
assert.equal(drivesAnywhere("rules", "realtime"), false);
assert.equal(drivesAnywhere("jev", "lockstep"), false);
assert.equal(drivesAnywhere("llm:local", "lockstep"), false);
assert.equal(drivesAnywhere("decision:one", "lockstep"), false);
registerAgent({ id: "loaded-by-hand", label: "Loaded", create: () => ({}) });
assert.equal(drivesAnywhere("loaded-by-hand", "lockstep"), false);
assert.equal(drivesAnywhere("nobody", "lockstep"), false);
console.log("✓ only the bundled offline drivers on the lockstep clock leave the page");

// Seven drives over three workers: three at once, in order, each result to its own drive.
{
  const p = pool(3),
    started = [];
  const drives = Array.from({ length: 7 }, (_, n) => ({ kind: "scenario", n }));
  const outcomes = driveAll(p, drives, (i) => ({ onStart: () => started.push(i) }));
  assert.equal(Stand.all.length, 3);
  assert.equal(p.driving, 0);
  await turn();
  assert.deepEqual(started, [0, 1, 2]);
  assert.equal(p.driving, 3);
  assert.deepEqual(
    Stand.all.map((w) => [w.drive.type, w.drive.n, w.drive.id]),
    [
      ["drive", 0, 0],
      ["drive", 1, 1],
      ["drive", 2, 2],
    ],
  );
  // (the last finishes first: its worker takes the next drive, and the results still come in order)
  Stand.all[2].finish("r2");
  assert.equal(Stand.all[2].drive.n, 3);
  Stand.all[2].finish("r3");
  Stand.all[0].finish("r0");
  Stand.all[1].finish("r1");
  Stand.all[2].finish("r4");
  Stand.all[0].finish("r5");
  Stand.all[1].finish("r6");
  assert.deepEqual(
    await Promise.all(outcomes),
    ["r0", "r1", "r2", "r3", "r4", "r5", "r6"].map((result) => ({ result })),
  );
  assert.deepEqual(started, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(Stand.all.length, 3);
  assert.equal(p.driving, 0);
  p.close();
  assert.equal(
    Stand.all.every((w) => w.ended),
    true,
  );
  console.log("✓ drives go to the workers in order, as many at once as there are workers");
}

// Drives of different lengths: the one the page waits for is always under way, and the other workers
// take the longest first.
{
  const p = pool(2),
    started = [];
  const metres = [300, 900, 100, 700, 500, 800];
  const outcomes = driveAll(
    p,
    metres.map((_m, n) => ({ n })),
    (i) => ({ weight: metres[i], onStart: () => started.push(i) }),
  );
  await turn();
  // (the first, which the page reads first, and the longest)
  assert.deepEqual(started, [0, 1]);
  const worker = (n) => Stand.all.find((w) => w.drive.n === n);
  // (the first is still under way: the longest of the rest goes next)
  worker(1).finish("r1");
  assert.deepEqual(started, [0, 1, 5]);
  // (the page now waits for the third: it goes before the longer ones)
  worker(0).finish("r0");
  assert.deepEqual(started, [0, 1, 5, 2]);
  worker(5).finish("r5");
  assert.deepEqual(started, [0, 1, 5, 2, 3]);
  worker(2).finish("r2");
  worker(3).finish("r3");
  assert.deepEqual(started, [0, 1, 5, 2, 3, 4]);
  worker(4).finish("r4");
  assert.deepEqual(
    await Promise.all(outcomes),
    ["r0", "r1", "r2", "r3", "r4", "r5"].map((result) => ({ result })),
  );
  p.close();
  console.log("✓ the drive a page waits for is under way, and the longest of the others go first");
}

// No more workers than drives.
{
  const p = pool(5);
  const outcomes = driveAll(p, [{ n: 0 }, { n: 1 }]);
  await turn();
  assert.equal(Stand.all.length, 2);
  for (const w of Stand.all) w.finish(w.drive.n);
  assert.deepEqual(await Promise.all(outcomes), [{ result: 0 }, { result: 1 }]);
  // (a later drive goes to a worker that is free)
  const more = p.run({ n: 2 });
  assert.equal(Stand.all.length, 2);
  Stand.all[0].finish("late");
  assert.equal(await more, "late");
  p.close();
  console.log("✓ a pool starts no more workers than it has drives for");
}

// A worker that cannot load: nothing is driven off the page, and each drive says so.
for (const [name, options] of [
  ["reports that it cannot load", { loads: false }],
  ["cannot be started", { start: () => assert.fail("no workers here") }],
]) {
  const p = pool(4, options);
  const outcomes = await Promise.all(driveAll(p, [{ n: 0 }, { n: 1 }, { n: 2 }]));
  assert.equal(
    outcomes.every((outcome) => outcome.error instanceof Error && !("result" in outcome)),
    true,
  );
  assert.equal(p.seats.size, 0);
  assert.equal((await Promise.all(driveAll(p, [{ n: 3 }])))[0].error instanceof Error, true);
  p.close();
  console.log(`✓ a worker that ${name} leaves every drive to the page`);
}
{
  const p = pool(2, { loads: null, startMs: 20 });
  const outcomes = await Promise.all(driveAll(p, [{ n: 0 }, { n: 1 }]));
  assert.match(outcomes[0].error.message, /too long to load/);
  assert.equal(outcomes[1].error instanceof Error, true);
  assert.equal(
    Stand.all.every((w) => w.ended),
    true,
  );
  p.close();
  console.log("✓ a worker that never loads is given up after its time");
}

// A worker that fails under way: its drive gets one more try, on another worker.
{
  const p = pool(2);
  const outcomes = driveAll(p, [{ n: 0 }, { n: 1 }, { n: 2 }]);
  await turn();
  const [first, second] = Stand.all;
  first.onerror({ message: "out of memory", preventDefault() {} });
  assert.equal(first.ended, true);
  await turn(); // (a worker started in its place loads)
  const third = Stand.all[2];
  assert.equal(third.drive.n, 0);
  third.onerror({ message: "out of memory again" });
  second.finish("one");
  await turn();
  assert.match((await outcomes[0]).error.message, /out of memory again/);
  assert.deepEqual(await outcomes[1], { result: "one" });
  const live = Stand.all.filter((w) => !w.ended && w.drive?.n === 2);
  assert.equal(live.length, 1);
  live[0].finish("two");
  assert.deepEqual(await outcomes[2], { result: "two" });
  // (a drive the worker itself refuses is not tried again: the page drives it and reports why)
  const refused = p.run({ n: 3 });
  const taker = Stand.all.find((w) => !w.ended && w.drive?.n === 3);
  taker.say({ type: "error", id: taker.drive.id, message: "Scenario s1-1 has no starting lane on this map." });
  await assert.rejects(refused, /no starting lane/);
  p.close();
  console.log("✓ a drive whose worker fails is tried once more, then left to the page");
}

// Stopping: the drives under way end where they are, the rest are dropped.
{
  const p = pool(2);
  const outcomes = driveAll(p, [{ n: 0 }, { n: 1 }, { n: 2 }, { n: 3 }]);
  await turn();
  p.stop();
  assert.deepEqual(await outcomes[2], { result: null });
  assert.deepEqual(await outcomes[3], { result: null });
  assert.equal(
    Stand.all.every((w) => w.heard.at(-1).type === "stop"),
    true,
  );
  Stand.all[0].finish({ stopped: true });
  Stand.all[1].finish({ stopped: true });
  assert.deepEqual(await outcomes[0], { result: { stopped: true } });
  assert.equal(await p.run({ n: 4 }), null);
  assert.equal(Stand.all.length, 2);
  p.close();
  // (and a pool closed with a drive under way answers it with nothing)
  const q = pool(1);
  const left = q.run({ n: 0 });
  await turn();
  q.close();
  assert.equal(await left, null);
  console.log("✓ a stopped pool ends its drives and starts no more");
}

// A page that keeps the maps hands a worker each one before its first drive there, and never twice.
{
  const asked = [],
    started = [],
    arrive = {};
  const kept = new Map();
  const p = pool(2, {
    load: (path) => {
      asked.push(path);
      if (!kept.has(path)) kept.set(path, new Promise((resolve) => (arrive[path] = resolve)));
      return kept.get(path);
    },
  });
  const heard = () => Stand.all.map((w) => w.heard.map((message) => message.type).join(" "));
  const outcomes = driveAll(
    p,
    [
      { map: "/a", n: 0 },
      { map: "/a", n: 1 },
      { map: "/b", n: 2 },
      { map: "/a", n: 3 },
    ],
    (i) => ({ onStart: () => started.push(i) }),
  );
  await turn();
  // (both workers wait for the map: no drive has started)
  assert.deepEqual(asked, ["/a", "/a"]);
  assert.deepEqual(heard(), ["", ""]);
  assert.deepEqual(started, []);
  assert.equal(p.driving, 2);
  arrive["/a"]({ name: "a" });
  await turn();
  assert.deepEqual(heard(), ["pack drive", "pack drive"]);
  assert.deepEqual(Stand.all[0].heard[0], { type: "pack", path: "/a", pack: { name: "a" } });
  assert.deepEqual(started, [0, 1]);
  // (the first worker's next drive is on a map it has not had; the second's is on the one it has)
  Stand.all[0].finish("r0");
  Stand.all[1].finish("r1");
  await turn();
  assert.deepEqual(heard(), ["pack drive", "pack drive drive"]);
  assert.equal(Stand.all[1].drive.n, 3);
  assert.deepEqual(started, [0, 1, 3]);
  arrive["/b"]({ name: "b" });
  await turn();
  assert.deepEqual(heard(), ["pack drive pack drive", "pack drive drive"]);
  assert.deepEqual(Stand.all[0].heard[2], { type: "pack", path: "/b", pack: { name: "b" } });
  Stand.all[0].finish("r2");
  Stand.all[1].finish("r3");
  assert.deepEqual(
    await Promise.all(outcomes),
    ["r0", "r1", "r2", "r3"].map((result) => ({ result })),
  );
  assert.deepEqual(asked, ["/a", "/a", "/b"]);
  p.close();
  console.log("✓ a page's pool hands each worker a map once, before its first drive on it");
}

// A map the page cannot get: the drive is left to the page, which reports it, and the worker goes on.
for (const [name, load] of [
  ["is refused", () => Promise.reject(new Error("offline"))],
  [
    "cannot be asked for",
    () => {
      throw new Error("offline");
    },
  ],
]) {
  const maps = { "/a": load, "/b": async () => ({ name: "b" }) };
  const p = pool(1, { load: (path) => maps[path]() });
  const outcomes = driveAll(p, [
    { map: "/a", n: 0 },
    { map: "/b", n: 1 },
  ]);
  assert.match((await outcomes[0]).error.message, /offline/);
  await turn();
  assert.equal(Stand.all.length, 1);
  assert.equal(Stand.all[0].drive.n, 1);
  Stand.all[0].finish("r1");
  assert.deepEqual(await outcomes[1], { result: "r1" });
  p.close();
  console.log(`✓ a drive whose map ${name} is left to the page`);
}

// Stopped with a map on its way: the drive is dropped once the map is here, as the page drops one.
{
  let arrive;
  const map = new Promise((resolve) => (arrive = resolve));
  const p = pool(2, { load: () => map });
  const outcomes = driveAll(p, [
    { map: "/a", n: 0 },
    { map: "/a", n: 1 },
    { map: "/a", n: 2 },
  ]);
  await turn();
  p.stop();
  assert.deepEqual(await outcomes[2], { result: null });
  let settled = 0;
  for (const outcome of outcomes.slice(0, 2)) outcome.then(() => settled++);
  await turn();
  assert.equal(settled, 0);
  arrive({ name: "a" });
  assert.deepEqual(await Promise.all(outcomes), [{ result: null }, { result: null }, { result: null }]);
  assert.equal(
    Stand.all.every((w) => w.heard.every((message) => message.type === "stop")),
    true,
  );
  assert.equal(p.driving, 0);
  p.close();
  // (a worker lost as it waits: the drive goes to another, which is handed the map)
  let asked = 0;
  const q = pool(2, {
    load: async () => {
      asked++;
      await turn();
      return { name: "a" };
    },
  });
  const left = q.run({ map: "/a", n: 0 });
  await turn();
  Stand.all[0].onerror({ message: "gone" });
  await turn();
  await turn();
  await turn();
  assert.equal(Stand.all.length, 2);
  assert.equal(Stand.all[0].heard.length, 0);
  assert.equal(Stand.all[1].heard.map((message) => message.type).join(" "), "pack drive");
  assert.equal(asked, 2);
  Stand.all[1].finish("r0");
  assert.equal(await left, "r0");
  q.close();
  console.log("✓ a drive waiting for its map is dropped by a stop and survives a lost worker");
}

// What a worker does with a drive: the result of the page's own runner.
const pack = readPreparedMap("kitsilano"),
  path = "/api/map?map=kitsilano";
const challenge = CHALLENGES.find((c) => c.id === "door-zone"),
  page = new MapData(readPreparedMap("kitsilano"));
const scenario = {
  ...challengeScenario(page, challenge),
  id: "s1-1",
  traffic_seed: challenge.seed,
  tags: { length_m: 400 },
};
const options = { brain: "rules", npcs: 6, mode: "lockstep", weather: "dry", features: "bare", diagnostics: false };
// (two runs of a drive differ only in the wall clock: how long each took, and when an attempt started)
const told = (result) =>
  JSON.stringify({ ...result, wall_ms: 0, ...(result.report ? { report: { ...result.report, started_at: "" } } : {}) });
const replies = [];
let asked = 0;
const host = new DriveHost((reply) => replies.push(reply), {
  load: async (asking) => {
    asked++;
    assert.equal(asking, path);
    return pack;
  },
});
const sha = mapFingerprint(page);
await host.receive({ type: "drive", id: 7, kind: "scenario", map: path, sha, scenario, options });
await host.receive({ type: "drive", id: 8, kind: "scenario", map: path, sha, scenario, options });
await host.receive({
  type: "drive",
  id: 9,
  kind: "challenge",
  map: path,
  challenge: "door-zone",
  options: { brain: "cautious", mode: "lockstep", track: "guarded" },
});
assert.deepEqual(
  replies.map((reply) => [reply.type, reply.id]),
  [
    ["result", 7],
    ["result", 8],
    ["result", 9],
  ],
);
assert.equal(asked, 1);
const here = await runScenario(page, scenario, options);
assert.equal(here.distance_m > 50, true);
assert.equal(told(replies[0].result) === told(here), true);
assert.equal(told(replies[1].result) === told(here), true);
const attempt = await evaluateChallenge(new MapData(readPreparedMap("kitsilano")), challenge, {
  brain: "cautious",
  mode: "lockstep",
  track: "guarded",
});
assert.equal(told(replies[2].result) === told(attempt), true);
// (and a result crosses to the page whole: nothing a structured clone drops)
assert.equal(told(structuredClone(replies[0].result)) === told(here), true);
assert.equal(told(structuredClone(replies[2].result)) === told(attempt), true);
console.log("✓ a worker's route and challenge results are the page's own");

// What the scores are computed from, when a runner asks for it: the attempt itself is the same.
{
  const measured = [];
  const measuring = new DriveHost((reply) => measured.push(reply), { load: async () => pack });
  const drive = { type: "drive", kind: "challenge", map: path, challenge: "door-zone" };
  await measuring.receive({ ...drive, id: 1, options: { brain: "cautious", track: "guarded", scoreInputs: true } });
  const { comparison_score_inputs: given, ...rest } = measured[0].result;
  let own;
  await evaluateChallenge(new MapData(readPreparedMap("kitsilano")), challenge, {
    brain: "cautious",
    onScoreInputs: (inputs) => {
      own = inputs;
    },
  });
  assert.equal(own.distance_m > 50, true);
  assert.equal(JSON.stringify(given) === JSON.stringify(own), true);
  assert.equal(told(rest) === told(attempt), true);
  console.log("✓ a worker measures what the scores need when a runner asks for it");
}

// A worker handed its map by the page asks nobody for it.
{
  const handed = [];
  const given = new DriveHost((reply) => handed.push(reply), { load: () => assert.fail("the page keeps the maps") });
  given.receive({ type: "pack", path, pack: structuredClone(pack) });
  await given.receive({ type: "drive", id: 1, kind: "scenario", map: path, sha, scenario, options });
  assert.equal(handed[0].type, "result");
  assert.equal(told(handed[0].result) === told(here), true);
  console.log("✓ a worker drives on the map its page hands it");
}

await host.receive({ type: "drive", id: 10, kind: "scenario", map: path, sha: "another-map", scenario, options });
assert.equal(replies[3].type, "error");
assert.match(replies[3].message, /other map data/);
await host.receive({ type: "drive", id: 11, kind: "challenge", map: path, challenge: "no-such-drive", options: {} });
assert.match(replies[4].message, /cannot drive no-such-drive/);
await host.receive({
  type: "drive",
  id: 12,
  kind: "scenario",
  map: path,
  sha,
  scenario: { ...scenario, start: {} },
  options,
});
assert.match(replies[5].message, /no starting lane/);
console.log("✓ a drive a worker cannot give is refused, for the page to drive");

host.receive({ type: "stop" });
await host.receive({ type: "drive", id: 13, kind: "scenario", map: path, sha, scenario, options });
assert.equal(replies[6].result.stopped, true);
assert.equal(replies[6].result.arrived, false);
console.log("✓ a stopped worker ends its drive where it is");

// (bench/runner.js keeps Node alive through its MessageChannel)
process.exit(0);
