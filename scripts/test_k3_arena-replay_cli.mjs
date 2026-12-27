import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { json as requestJson } from "node:stream/consumers";
import { isDeepStrictEqual } from "node:util";
import assert, { assertFields } from "./safe_assert.mjs";
import {
  DRIVE_CSV_HEADERS,
  annotationLines,
  driveCsv,
  evaluationExport,
  explainDrive,
  failureLine,
  groupCounts,
  junitXml,
  listCsv,
  orderDrives,
  parseShard,
  positiveNumber,
  resumeState,
  setsOverview,
  shardSelection,
  slowestDrives,
  stopReason,
  suggestIds,
  tapeDriveRows,
  unknownDriveMessage,
} from "./arena_reports.mjs";
import { ARENA_SETS } from "./arena_tape.mjs";
import { fails, finish, jsonFixtureWriter, SCRIPTS, tempTree, test } from "./check_support.mjs";
import { readJson } from "./cli_tools.mjs";
import { readPreparedMap } from "./drive_lab_maps.mjs";
import { validateEvaluation } from "../static/js/lab/history.js";

const script = join(SCRIPTS, "arena_node.mjs");
const directory = tempTree();
const out = (name) => join(directory, name);
const read = (name) => readJson(out(name));
const save = jsonFixtureWriter(directory);

const r = (challenge, pass, extra = {}) => ({
  challenge,
  map: "toronto",
  brain: "rules",
  mode: "lockstep",
  pass,
  stopped: false,
  arrived: pass,
  failures: pass ? [] : ["collision"],
  time_s: 30,
  decisions: 150,
  hard_brakes: 0,
  collisions: pass ? 0 : 1,
  cost_usd: 0,
  wall_ms: 1500,
  version: 1,
  ...extra,
});

await test("a shard is INDEX/COUNT, and the shards of a selection are disjoint and cover it in order", () => {
  assert.deepEqual(parseShard("2/4"), { index: 2, count: 4 });
  for (const bad of ["0/4", "5/4", "2", "2/65", "a/b", "1/0", undefined])
    assert.throws(() => parseShard(bad), /--shard needs INDEX\/COUNT/);
  const ids = Array.from({ length: 10 }, (_, i) => `d${i}`);
  const shards = [1, 2, 3].map((index) => shardSelection(ids, { index, count: 3 }));
  assert.deepEqual(shards[1], ["d1", "d4", "d7"]);
  assert.deepEqual(shards.flat().sort(), [...ids].sort());
});

await test("the run order is the set's, reversed, or the same shuffle for the same seed", () => {
  const ids = Array.from({ length: 12 }, (_, i) => `d${i}`);
  assert.deepEqual(orderDrives(ids), ids);
  assert.deepEqual(orderDrives(ids, "reverse"), [...ids].reverse());
  const shuffled = orderDrives(ids, "shuffle:7");
  assert.deepEqual(shuffled, orderDrives(ids, "shuffle:7"));
  assert.notDeepEqual(shuffled, ids);
  assert.notDeepEqual(shuffled, orderDrives(ids, "shuffle:8"));
  assert.deepEqual([...shuffled].sort(), [...ids].sort());
  for (const bad of ["shuffle", "shuffle:x", "random", "shuffle:-1"])
    assert.throws(() => orderDrives(ids, bad), /--order needs set, reverse or shuffle:SEED/);
});

await test("a mistyped drive ID gets the nearest known IDs", () => {
  const ids = ["four-way-stop", "right-on-red", "door-zone", "school-bus", "school-zone"];
  assert.deepEqual(suggestIds("four-way-stp", ids), ["four-way-stop"]);
  assert.deepEqual(suggestIds("school", ids), ["school-bus", "school-zone"]);
  assert.deepEqual(suggestIds("zebra", ids), []);
  assert.equal(
    unknownDriveMessage(["door-zon", "zebra"], ids, "challenges"),
    "No drive door-zon, zebra in challenges. Did you mean door-zone for door-zon?",
  );
});

await test("group counts, the sets overview and a drive's explanation read from the definitions", () => {
  const drives = [
    { id: "a", title: "A", map: "toronto", weather: "dry", time: "noon", seed: 1, hazard: "door", park: true },
    { id: "b", title: "B", map: "toronto", weather: "snow", time: "night", seed: 2, version: 3, limit_s: 240 },
    { id: "c", title: "C", map: "calgary", weather: "dry", time: "noon", seed: 3 },
  ];
  assert.deepEqual(
    groupCounts(drives, (d) => d.map),
    [
      ["toronto", 2],
      ["calgary", 1],
    ],
  );
  assert.deepEqual(
    groupCounts(drives, (d) => d.hazard),
    [
      ["(none)", 2],
      ["door", 1],
    ],
  );
  assert.deepEqual(setsOverview({ all: drives, none: [] }), [
    { set: "all", drives: 3, maps: 2, parking: 1 },
    { set: "none", drives: 0, maps: 0, parking: 0 },
  ]);
  const text = explainDrive(
    { ...drives[1], description: "A narrow street.", lesson: "Wait.", roadTest: true },
    { region: "Ontario", place: "Toronto" },
  );
  assert.deepEqual(text.split("\n"), [
    "b: B",
    "  A narrow street.",
    "  Lesson: Wait.",
    "  Map: toronto (Toronto, Ontario)",
    "  Conditions: snow · night · seed 2 · version 3 · limit 240 s",
    "  Hazard: none · difficulty: unrated · road test",
    "  Options on: roadTest",
  ]);
  assert.equal(
    listCsv([{ id: "a", title: 'A, "quoted"', map: "toronto", region: "Ontario", weather: "dry", park: true }]),
    'id,title,map,region,weather,hazard,difficulty,park\r\na,"A, ""quoted""",toronto,Ontario,dry,,,yes\r\n',
  );
});

const mixed = [
  r("a", true),
  r("b", false, { failures: ["collision", "red light"], wall_ms: 4000, time_s: 20 }),
  r("c", false, { stopped: true, failures: [], wall_ms: 100 }),
  r("d", false, { simulation_error: "boom <1>", wall_ms: 2500 }),
];

await test("the drive CSV has one row per drive with its verdict, failures and score", () => {
  const lines = driveCsv(mixed, (row) => (row.pass ? 90 : 10)).split("\r\n");
  assert.equal(lines[0].replace("﻿", ""), DRIVE_CSV_HEADERS.join(","));
  assert.equal(lines[1], "a,toronto,pass,,yes,30,150,0,0,,0,90,");
  assert.equal(lines[2], "b,toronto,fail,collision; red light,no,20,150,0,1,,0,10,");
  assert.match(lines[3], /^c,toronto,stopped,/);
  assert.match(lines[4], /^d,toronto,error,/);
  const replayed = driveCsv([r("a", true, { model_recording: { mode: "replay", exact: true, same_result: false } })]);
  assert.match(replayed.split("\r\n")[1], /,no$/);
});

await test("the JUnit report fails failed or drifted drives, skips stopped ones and escapes its text", () => {
  const xml = junitXml({ name: 'arena."x"', results: mixed, drifted: ["a"] });
  assert.match(
    xml,
    /<testsuite name="arena\.&quot;x&quot;" tests="4" failures="3" skipped="1" errors="0" time="8\.100">/,
  );
  assert.match(xml, /name="a" time="1\.500"><failure message="did not replay as recorded">/);
  assert.match(xml, /name="b"[^>]*><failure message="collision, red light">arrived=false time_s=20 decisions=150</);
  assert.match(xml, /name="c"[^>]*><skipped message="stopped before it finished"\/>/);
  assert.match(xml, /error=boom &lt;1&gt;</);
  assert.equal(junitXml({ name: "n", results: [r("a", true)] }).includes('name="a" time="1.500"/>'), true);
  // (a control character XML forbids is dropped)
  assert.equal(junitXml({ name: "n\u0001m", results: [] }).includes('name="nm"'), true);
});

await test("annotations, the failure line and the slowest drives summarise a run", () => {
  assert.deepEqual(annotationLines(mixed, ["a"], "Arena: x, y"), [
    "::error title=Arena%3A x%2C y%3A b failed::collision, red light (arrived=false, t=20 s)",
    "::error title=Arena%3A x%2C y%3A d failed::collision (arrived=false, t=30 s)",
    "::warning title=Arena%3A x%2C y%3A a drifted::The replay differs from the recording.",
  ]);
  assert.equal(failureLine(mixed), "collision ×2 · red light");
  assert.equal(failureLine([r("a", true)]), "");
  assert.deepEqual(slowestDrives(mixed, 2), [
    { challenge: "b", wall_s: 4, sim_s: 20, rate: 5 },
    { challenge: "d", wall_s: 2.5, sim_s: 30, rate: 12 },
  ]);
});

await test("a recording's drives are summarised without replaying it", () => {
  const rows = tapeDriveRows({
    results: { a: { pass: true, time_s: 30, cost_usd: 0.02 }, b: { pass: false, failures: ["timeout"] } },
    drives: { a: { q1: [{}, { timeout: true, error: "t" }], q2: [{ error: "bad" }] } },
  });
  assert.deepEqual(rows, [
    {
      challenge: "a",
      pass: true,
      failures: [],
      time_s: 30,
      requests: 2,
      answers: 3,
      timeouts: 1,
      errors: 1,
      cost_usd: 0.02,
    },
    {
      challenge: "b",
      pass: false,
      failures: ["timeout"],
      time_s: null,
      requests: 0,
      answers: 0,
      timeouts: 0,
      errors: 0,
      cost_usd: 0,
    },
  ]);
});

const ids = ["four-way-stop", "right-on-red"];
const sample = {
  stopped: "intermediate checkpoint",
  summary: { brain: "rules", set: "challenges", next: ids[1] },
  results: [{ challenge: ids[0], pass: true }],
};
await test("a checkpoint resumes only for the same driver, set and track, and only with drives left", () => {
  const same = { brain: "rules", set: "challenges", track: "guarded" };
  const state = resumeState(sample, same);
  assert.equal(state.next, ids[1]);
  assert.deepEqual(state.carried, [{ challenge: ids[0], pass: true }]);
  assert.throws(() => resumeState({ ...sample, stopped: null }, same), /needs a file written by --checkpoint/);
  assert.throws(() => resumeState(sample, { ...same, brain: "cautious", track: "open" }), /differs in brain, track/);
  const complete = { ...sample, summary: { ...sample.summary, next: null } };
  assert.throws(() => resumeState(complete, same), /nothing to resume/);
});

await test("a run stops before the next drive on too many failures, the wall limit or the cost cap", () => {
  const done = [r("a", false), r("b", true, { cost_usd: 0.3 }), r("c", false, { cost_usd: 0.3 })];
  assert.equal(stopReason(done, "d", {}), null);
  assert.equal(stopReason([], "a", { wallLimit: 1, elapsedS: 5 }), null);
  assert.equal(stopReason(done, "d", { maxFailures: 3, wallLimit: 60, maxCost: 1, elapsedS: 59 }), null);
  assert.equal(stopReason(done, "d", { maxFailures: 2 }), "stopped before d: 2 drives failed (--max-failures 2)");
  assert.match(stopReason(done, "d", { wallLimit: 60, elapsedS: 61.4 }), /61 s of wall time used \(--wall-limit 60\)/);
  assert.match(stopReason(done, "d", { maxCost: 0.5 }), /\$0\.6000 spent \(--max-cost 0\.5\)/);
  assert.match(
    stopReason([r("a", true, { cost_usd: 0.1 })], "a repeat 3", { extraCost: 0.7, maxCost: 0.8 }),
    /\$0\.8000 spent \(--max-cost 0\.8\)/,
  );
  assert.equal(positiveNumber("max-cost", undefined), null);
  assert.equal(positiveNumber("max-cost", "0.25"), 0.25);
  for (const bad of ["0", "-1", "1e3", "abc", ""])
    assert.throws(() => positiveNumber("max-cost", bad), /--max-cost needs a positive number/);
});

await test("an evaluation export of Node results needs a finished drive and states its plan and status", () => {
  assert.throws(() => evaluationExport([]), /at least one finished drive/);
  const exported = evaluationExport([r("a", true), r("b", false)], {
    createdAt: "2026-10-01T00:00:00.000Z",
    planned: ["a", "b", "c"],
  });
  assertFields(exported, { status: "stopped", suite_version: "custom" });
  assert.deepEqual(exported.plan.attempts, [
    ["a", "rules"],
    ["b", "rules"],
    ["c", "rules"],
  ]);
  assert.equal(evaluationExport([r("a", true)]).status, "complete");
  assert.equal(evaluationExport([r("a", true, { track: "open" })]).plan.track, "open");
});

// A stand-in for server.py with a fixed charge on the first question of each identical drive.
const served = new Map();
const modelTicks = [];
const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  if (url.pathname === "/bench") return response.end('<meta name="jev-csrf" content="k3-token">');
  if (request.headers["x-jev-token"] !== "k3-token") return response.writeHead(403).end("{}");
  if (url.pathname === "/api/status") return response.end('{"decision":{"jev":{"model":"stub"}}}');
  if (url.pathname === "/api/decide") {
    const { tick, questions } = await requestJson(request);
    modelTicks.push(tick);
    const answers = Object.fromEntries(
      Object.entries(questions).map(([id, q]) => [id, { choice: Object.keys(q.criteria)[0] }]),
    );
    return response.end(JSON.stringify({ answers, meta: { cost_usd: tick === modelTicks[0] ? 0.1 : 0 } }));
  }
  if (url.pathname === "/api/map") {
    const id = url.searchParams.get("bbox");
    if (!served.has(id)) served.set(id, JSON.stringify(readPreparedMap(id)));
    response.setHeader("Content-Type", "application/json");
    return response.end(served.get(id));
  }
  response.writeHead(404).end("{}");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = String(server.address().port);
function launch(entry, args, interruptAt) {
  return new Promise((resolve, reject) => {
    let sent = false;
    const options = { timeout: 120_000, maxBuffer: 32 * 1024 * 1024 };
    const command = ["--experimental-default-type=module", entry, ...args];
    const child = execFile(process.execPath, command, options, (error, stdout, stderr) => {
      // A signal, timeout or spawn failure must never pass a check for exit 1.
      if (error && (child.exitCode === null || error.code !== child.exitCode || (error.killed && !sent)))
        return reject(error);
      resolve({ status: child.exitCode, stdout, stderr, sent });
    });
    if (!interruptAt) return;
    let progress = "";
    child.stderr.on("data", (chunk) => {
      if (sent) return;
      progress += chunk;
      if (progress.includes(interruptAt)) sent = child.kill("SIGINT");
    });
  });
}
const cli = (...args) => launch(script, args);
const output = async (...args) => {
  const run = await cli(...args);
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
};
const json = (text) => JSON.parse(text.trim().split("\n").at(-1));
const selected = ["--only", ids.join(","), "--port", port];
const fourWay = ["--only", ids[0], "--port", port];
const repeat = [...fourWay, "--repeat", "2", "--quiet"];
const resume = (name, ...args) => cli("--resume", out(name), "--port", port, ...args);

try {
  await test("--sets, --about and --explain answer without a server", async () => {
    const [sets, about, explain, typo, extra] = await Promise.all([
      output("--sets"),
      output("--about"),
      output("--explain", "four-way-stop"),
      cli("--explain", "four-way-stp"),
      cli("--sets", "--list"),
    ]);
    const overview = Object.fromEntries(JSON.parse(sets).sets.map((set) => [set.set, set.drives]));
    assertFields(overview, { challenges: ARENA_SETS.challenges.length, all: ARENA_SETS.all.length });
    const info = JSON.parse(about);
    assert.equal(typeof info.evaluation_engine, "string");
    assert.equal(info.arena_history_engine, "drive-lab-4");
    assert.equal(info.runtime, `node ${process.version}`);
    assert.equal(info.sets.length, 4);
    assert.match(explain, /^four-way-stop: .+\n/);
    assert.match(explain, /\n {2}Map: toronto \(Toronto[^)]*Ontario\)\n/);
    assert.match(explain, /seed 9042/);
    fails(typo, /No drive four-way-stp in any set\. Did you mean four-way-stop for four-way-stp\?/);
    fails(extra, /--sets takes no other option/);
  });

  await test("--list counts, groups, shards, orders and writes CSV without a server", async () => {
    const [count, groups, csv, shard, reverse, typo] = await Promise.all([
      output("--list", "--list-format", "count", "--map", "toronto"),
      output("--list", "--group-by", "map"),
      output("--list", "--list-format", "csv", "--limit", "2"),
      output("--list", "--list-format", "ids", "--shard", "2/3"),
      output("--list", "--list-format", "ids", "--order", "reverse", "--limit", "3"),
      cli("--list", "--only", "four-way-stp"),
    ]);
    const toronto = ARENA_SETS.challenges.filter((drive) => drive.map === "toronto").length;
    assert.equal(count, `${toronto}\n`);
    const grouped = JSON.parse(groups);
    assertFields(grouped, { by: "map", drives: ARENA_SETS.challenges.length });
    assert.equal(
      grouped.groups.reduce((sum, group) => sum + group.count, 0),
      grouped.drives,
    );
    assert.equal(grouped.groups.find((group) => group.value === "toronto").count, toronto);
    const rows = csv.split("\r\n");
    assert.equal(rows[0], "id,title,map,region,weather,hazard,difficulty,park");
    assert.equal(rows.length, 4);
    assert.equal(rows[1].split(",")[0], ARENA_SETS.challenges[0].id);
    assert.deepEqual(
      shard.trim().split("\n"),
      ARENA_SETS.challenges.filter((_, index) => index % 3 === 1).map((drive) => drive.id),
    );
    const firstThree = ARENA_SETS.challenges.slice(0, 3).map((drive) => drive.id);
    assert.deepEqual(reverse.trim().split("\n"), firstThree.reverse());
    fails(typo, /Did you mean four-way-stop for four-way-stp\?/);
  });

  await test("options that cannot work together, or have a bad value, are refused before anything runs", async () => {
    const cases = [
      [["--shard", "5/4"], /--shard needs INDEX\/COUNT/],
      [["--order", "sideways"], /--order needs set, reverse or shuffle:SEED/],
      [["--repeat", "1"], /--repeat must be a decimal whole number from 2 to 10/],
      [["--list", "--group-by", "seed"], /--group-by needs one of map, region, weather, hazard, difficulty/],
      [["--group-by", "map"], /--group-by needs --list/],
      [["--list", "--csv", out("x.csv")], /--list only lists drives/],
      [["--list", "--dry-run"], /--list only lists drives/],
      [["--order", "reverse", "--start-at", "four-way-stop"], /--order changes the run order/],
      [["--repeat", "2", "--record", out("tape.json")], /--repeat drives each drive again/],
      [["--repeat", "2", "--checkpoint", out("never.json")], /--repeat drives each drive again: .*--checkpoint/],
      [["--repeat", "2", "--resume", out("never.json")], /--repeat drives each drive again: .*--resume/],
      [["--annotations", "--quiet"], /--annotations prints to stdout/],
      [["--tape-drives"], /--tape-drives requires --tape-info/],
      [["--max-cost", "0"], /--max-cost needs a positive number/],
      [["--wall-limit", "soon"], /--wall-limit needs a positive number/],
      [["--max-failures", "0"], /--max-failures must be a decimal whole number at least 1/],
      [["--list", "--list-format", "xml"], /json, markdown, ids, csv or count/],
      [["--jobs", "0"], /--jobs must be a decimal whole number at least 1/],
      [["--list", "--jobs", "2"], /--list only lists drives/],
      [["--jobs", "2", "--brain", "jev"], /--jobs drives offline drivers only, not the model driver "jev"/],
      [["--jobs", "2", "--brain", "llm:any"], /--jobs drives offline drivers only, not the model driver "llm:any"/],
      [
        [
          ...["--jobs", "2", "--agent", script, "--record", out("tape.json"), "--reserve", "1"],
          ...["--checkpoint", out("part.json"), "--fail-fast", "--max-failures", "1", "--wall-limit", "9"],
          ...["--max-cost", "1"],
        ],
        /--jobs runs drives on separate threads: drop it or --agent, --record, --reserve, --checkpoint, --fail-fast, --max-failures, --wall-limit, --max-cost\./,
      ],
      [["--jobs", "2", "--replay", script], /on separate threads: drop it or --replay\./],
      [["--jobs", "2", "--repeat", "2"], /on separate threads: drop it or --repeat\./],
    ];
    await Promise.all(cases.map(async ([args, error]) => fails(await cli(...args, "--port", "0"), error)));
    assert.equal(existsSync(out("never.json")), false);
    const help = await output("--help");
    for (const name of ["csv", "junit", "evaluation", "trace-dir", "shard", "resume", "repeat", "sets", "jobs"])
      assert.ok(help.includes(`--${name}`), name);
  });

  await test("baselines and checkpoints need unique drive IDs and boolean verdicts before connecting", async () => {
    const [valid] = sample.results;
    for (const [results, error] of [
      [[{ challenge: " ", pass: true }], /without an ID or a verdict/],
      [[valid, valid], /duplicate drive ID four-way-stop/],
      [[{ challenge: valid.challenge }], /without an ID or a verdict/],
      [[{ ...valid, pass: "false" }], /without an ID or a verdict/],
    ]) {
      const checkpoint = { ...sample, results };
      assert.throws(() => resumeState(checkpoint, { ...sample.summary, track: "guarded" }), error);
      fails(await cli("--baseline", save("bad.json", checkpoint), "--check", "baseline", "--port", "0"), error);
    }
  });

  await test("--dry-run checks the selection, the driver and the maps, then stops before driving", async () => {
    const [dry, unknown] = await Promise.all([
      output(...selected, "--dry-run", "--repeat", "3"),
      cli(...fourWay, "--dry-run", "--brain", "nobody"),
    ]);
    const plan = JSON.parse(dry);
    assert.deepEqual(
      [plan.dry_run, plan.brain, plan.set, plan.track, plan.attempts],
      [true, "rules", "challenges", "guarded", 6],
    );
    assert.deepEqual([...plan.drives].sort(), ids);
    assert.deepEqual(Object.keys(plan.maps).sort(), ["calgary", "toronto"]);
    fails(unknown, /Unknown brain "nobody"/);
  });

  const lastTwo = ARENA_SETS.challenges.slice(-2).map((drive) => drive.id);
  await test("a run writes CSV, JUnit, an importable evaluation and traces, and checks --min-pass", async () => {
    const wallLimit = ["--start-at", lastTwo[0], "--wall-limit", "0.001"];
    const [run, threaded, repeated, stopped] = await Promise.all([
      cli(
        ...selected,
        "--progress",
        "--breakdown",
        "--annotations",
        ...["--slowest", "1", "--min-pass", "3", "--csv", out("run.csv"), "--junit", out("run.xml")],
        ...["--evaluation", out("run.evaluation.json"), "--trace-dir", out("traces"), "--json", out("run.json")],
      ),
      cli(...selected, "--jobs", "2", "--progress", "--trace-dir", out("threads"), "--json", out("threads.json")),
      output(...repeat),
      cli(...wallLimit, "--checkpoint", out("checkpoint.json"), "--port", port, "--quiet"),
    ]);
    const summary = json(run.stdout);
    assert.deepEqual([summary.brain, summary.drives, summary.passed], ["rules", 2, 2]);
    // (both drives pass, and --min-pass 3 still fails the run)
    fails(run, /2 drives passed: --min-pass needs 3\./);
    assert.match(run.stderr, /failures: none/);
    assert.match(run.stderr, /slowest: \S+ [\d.]+ s wall \([\d.]+ s simulated, [\d.]+× real time\)/);
    assert.match(run.stderr, /\[2\/2\] Starting \S+ on \S+ · .* · 1 passed/);
    assert.equal(run.stdout.includes("::error"), false);
    const csv = readFileSync(out("run.csv"), "utf8").split("\r\n");
    assert.equal(csv.length, 4);
    assert.match(csv[1], /^(four-way-stop,toronto|right-on-red,calgary),pass,,yes,/);
    const xml = readFileSync(out("run.xml"), "utf8");
    assert.match(xml, /<testsuite name="arena\.challenges\.rules\.guarded" tests="2" failures="0" skipped="0"/);
    const evaluation = validateEvaluation(read("run.evaluation.json"));
    assert.equal(evaluation.status, "complete");
    assert.deepEqual(evaluation.results.map((drive) => drive.challenge).sort(), ids);
    const report = read("run.json");
    assert.equal(report.manifest.driver, "rules");
    assert.equal("resumed" in report.summary, false);
    assert.equal("repeat" in report.summary, false);

    // (--jobs: each drive on a thread, both under way at once, and the same output and results in the same order)
    assert.equal(threaded.status, 0, threaded.stderr);
    assert.match(threaded.stderr, /\[1\/2\] Starting .* · 0 of 2 done .*\n\[2\/2\] Starting .* · 0 of 2 done /);
    assert.equal(threaded.stdout, run.stdout);
    const timing = new Set(["wall_ms", "started_at", "created_at"]);
    const stable = (report) => JSON.stringify(report, (key, value) => (timing.has(key) ? undefined : value));
    for (const drive of report.results) assert.ok(drive.comparison_score_inputs.distance_m > 0);
    assert.ok(stable(read("threads.json")) === stable(report), "threaded report differs");
    const files = ids.map((id) => `${id}.json`);
    for (const dir of ["traces", "threads"]) assert.deepEqual(readdirSync(out(dir)).sort(), files);
    for (const drive of evaluation.results) {
      const id = drive.challenge;
      const serial = read(`traces/${id}.json`);
      const parallel = read(`threads/${id}.json`);
      assert.equal(serial.challenge, id);
      for (const key of ["decisions_trace", "events"]) {
        assert.ok(drive[key].length > 0, `${id} has ${key}`);
        for (const trace of [serial, parallel])
          assert.ok(isDeepStrictEqual(trace[key], drive[key]), `${id} exports all ${key}`);
      }
      assert.ok(stable(parallel) === stable(serial), `threaded trace differs for ${id}`);
    }

    // (--repeat: Rules on the lockstep clock comes out the same twice)
    const rules = json(repeated);
    assert.deepEqual([rules.repeat, rules.unstable, rules.drives], [2, [], 1]);

    // (--wall-limit: the first drive runs, the next does not start, and the checkpoint names it)
    fails(stopped, new RegExp(`stopped before ${lastTwo[1]}: \\d+ s of wall time used`));
    const checkpoint = read("checkpoint.json");
    assert.equal(checkpoint.summary.next, lastTwo[1]);
    assert.deepEqual(checkpoint.summary.remaining, [lastTwo[1]]);
    assert.deepEqual(
      checkpoint.results.map((drive) => drive.challenge),
      [lastTwo[0]],
    );
  });

  // Both checkpoints have the same pending drive. Only one has a failure and a charge to carry forward.
  const checkpoint = read("checkpoint.json");
  const [first] = checkpoint.results;
  const failure = { ...first, pass: false, cost_usd: 1, failures: ["red light"] };
  save("failed.json", { ...checkpoint, results: [failure] });
  await test("--resume keeps a checkpoint's finished drives, drives the rest and checks them all", async () => {
    const [resumed, failed, refused, other] = await Promise.all([
      resume("checkpoint.json", "--quiet", "--json", out("resumed.json")),
      resume("failed.json", "--check", "1", "--wall-limit", "0.001", "--quiet"),
      resume("checkpoint.json", "--only", "four-way-stop"),
      resume("checkpoint.json", "--brain", "cautious"),
    ]);
    assert.match(resumed.stderr, new RegExp(`--resume: keeping 1 finished drives, starting at ${lastTwo[1]}`));
    assert.equal(resumed.status, 0, resumed.stderr);
    const summary = json(resumed.stdout);
    assert.deepEqual([summary.drives, summary.resumed], [2, 1]);
    const report = read("resumed.json");
    assert.equal("manifest" in report, false, "the checkpoint has no source or map fingerprints");
    assert.deepEqual(
      report.results.map((drive) => drive.challenge),
      lastTwo,
    );
    fails(failed, new RegExp(`1 of 2 drives failed: ${lastTwo[0]}`));
    assert.equal(json(failed.stdout).drives, 2, "a new wall limit allows the first pending drive");
    fails(refused, /--resume continues a checkpoint in set order/);
    fails(other, /this run differs in brain/);
  });

  // Once the next drive starts, at least one of the previous jobs must have finished.
  for (const jobs of [1, 2])
    await test(`Ctrl-C stops a run of ${jobs} at a time, keeps the finished drives and exits with status 1`, async () => {
      const path = out(`interrupted-${jobs}.json`);
      const drives = ["--only", "four-way-stop,right-on-red,door-zone", "--port", port];
      const args = [...drives, "--progress", "--quiet", "--json", path, "--jobs", String(jobs)];
      const run = await launch(script, args, `[${jobs + 1}/3] Starting`);
      assert.equal(run.sent, true, run.stderr);
      fails(run, /Interrupted: stopping and writing the reports/);
      const report = readJson(path);
      assert.match(report.stopped, /^interrupted (during|before|with [12] of 3 drives finished)/);
      assert.ok(report.results.length >= 1 && report.results.length < 3);
      assert.ok(report.results.every((drive) => typeof drive.pass === "boolean" && drive.stopped !== true));
    });
} finally {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
}

finish("checks");
