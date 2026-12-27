import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { cli, finish, jsonFixtureWriter, REPO, tempTree, test } from "./check_support.mjs";
import assert, { assertFields } from "./safe_assert.mjs";
import {
  benchItems,
  boatCommand,
  FORMAT,
  firstStep,
  itemId,
  readFailureLine,
  soakItems,
  soakRunItems,
  soakLegs,
  triage,
  triageIssue,
  triageMarkdown,
  triageRoadmap,
  triageText,
} from "./triage.mjs";
import {
  actionUses,
  expandMatrix,
  gates,
  jobsOf,
  legCommand,
  lineOf,
  loadWorkflows,
  matrixLegs,
  namedLegs,
  parseYaml,
  readCron,
  refreshDoc,
  schedule,
  triggers,
  workflowMap,
  workflowTable,
} from "./workflow_tools.mjs";

const YAML = `name: Sample
# a comment
on:
  push:
    branches: [main]
  pull_request:
  schedule:
    - cron: '43 9 * * 4' # Thursdays
permissions: {}
jobs:
  build:
    name: Build \${{ matrix.os }} # trailing
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    strategy:
      matrix:
        shard: [0, 1]
        include:
          - { shard: 1, extra: 'a, b' }
    env:
      LEG: leg-\${{ matrix.shard }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      # between steps
      - name: Folded
        run: >
          node a.mjs
          --flag "it's"
      - name: Literal
        run: |
          echo "a: b"

          echo done
  gate:
    name: Passed
    needs: [build]
    if: always()
    steps:
      - run: echo "$RESULTS"
        env:
          RESULTS: \${{ toJSON(needs) }}
`;

const sample = { file: ".github/workflows/x.yml", text: YAML, doc: parseYaml(YAML) };
await test("the YAML reader reads mappings, sequences, flow collections, quotes and comments", () => {
  const { doc } = sample;
  assert.equal(doc.name, "Sample");
  assert.deepEqual(doc.on.push.branches, ["main"]);
  assert.equal(doc.on.pull_request, null);
  assert.equal(doc.on.schedule[0].cron, "43 9 * * 4");
  assert.deepEqual(doc.permissions, {});
  assert.equal(doc.jobs.build.name, `Build \${{ matrix.os }}`);
  assert.equal(doc.jobs.build["timeout-minutes"], 10);
  assert.deepEqual(doc.jobs.build.strategy.matrix.shard, [0, 1]);
  assert.deepEqual(doc.jobs.build.strategy.matrix.include, [{ shard: 1, extra: "a, b" }]);
  assert.equal(doc.jobs.build.steps.length, 3);
  assert.equal(doc.jobs.build.steps[0].with["persist-credentials"], false);
  assert.deepEqual(doc.jobs.gate.needs, ["build"]);
  assert.equal(doc.jobs.gate.steps[0].env.RESULTS, `\${{ toJSON(needs) }}`);
});

await test("the YAML reader folds > blocks, keeps | blocks, and knows each key's line", () => {
  const { doc } = sample;
  assert.equal(doc.jobs.build.steps[1].run, 'node a.mjs --flag "it\'s"\n');
  assert.equal(doc.jobs.build.steps[2].run, 'echo "a: b"\n\necho done\n');
  assert.equal(lineOf(doc, "name"), 1);
  assert.equal(lineOf(doc.jobs.build, "runs-on"), 13);
  assert.equal(lineOf(doc.jobs.build.steps[0], "uses"), 23);
  assert.equal(lineOf(doc.jobs.build.steps, 1), 27);
  assert.equal(lineOf({}, "missing"), 1);
});

await test("the YAML reader refuses what it does not read instead of guessing", () => {
  assert.throws(() => parseYaml("a: 1\na: 2\n"), /line 2: the key a is given twice/);
  for (const key of ["shard", "'shard'"])
    assert.throws(() => parseYaml(`include:\n  - { shard: 1, ${key}: 2 }\n`), /line 2: the key shard is given twice/);
  assert.throws(() => parseYaml("a:\n\tb: 1\n"), /a tab indents a line/);
  assert.throws(() => parseYaml("a: &x 1\n"), /anchors, aliases and tags/);
  assert.throws(() => parseYaml("a: [1,\n  2]\n"), /must close on its line/);
  assert.throws(() => parseYaml("a: 'open\n"), /unclosed quote/);
  assert.throws(() => parseYaml("a: 1\n---\nb: 2\n"), /multi-document/);
  assert.throws(() => parseYaml("a:\n  b: 1\n    c: 2\n"), /unexpected indentation/);
  assert.equal(parseYaml("# only a comment\n"), null);
});

const real = loadWorkflows(REPO);
const byName = (name) => real.find((w) => path.basename(w.file) === name);

await test("every workflow in the repository and dependabot.yml parse", () => {
  assert.deepEqual(
    real.map((w) => path.basename(w.file)),
    ["bench.yml", "codeql.yml", "demo.yml", "lint.yml", "replay-drift.yml", "soak.yml"],
  );
  for (const w of real) assert.ok(Object.keys(w.doc.jobs).length > 0, w.file);
  assert.equal(byName("lint.yml").doc.jobs.lint.name, "Lint and format");
  assert.deepEqual(byName("demo.yml").doc.jobs["demo-passed"].needs, ["python", "node", "browser", "build"]);
  const dependabot = parseYaml(readFileSync(path.join(REPO, ".github/dependabot.yml"), "utf8"));
  assert.deepEqual(
    dependabot.updates.map((u) => u["package-ecosystem"]),
    ["github-actions", "uv", "npm"],
  );
  assert.deepEqual(dependabot.updates[0].groups["github-actions"].patterns, ["*"]);
});

await test("matrix legs multiply lists, drop excludes, and extend or add includes as GitHub does", () => {
  const legs = (matrix) => matrixLegs({ strategy: { matrix } });
  assert.deepEqual(matrixLegs({}), [{}]);
  const product = { a: [1, 2], b: ["x", "y"], exclude: [{ a: 1, b: "y" }], include: [{ a: 2, extra: "e" }] };
  assert.deepEqual(legs(product), [
    { a: 1, b: "x" },
    { a: 2, b: "x", extra: "e" },
    { a: 2, b: "y", extra: "e" },
  ]);
  const include = ["x", "y"].map((label) => ({ a: 2, label }));
  assert.deepEqual(legs({ include }), include);
  assert.deepEqual(legs({ a: [1], include }), [{ a: 1 }, ...include]);
  assert.deepEqual(legs({ a: [1], exclude: [{ a: 1 }] }), []);
  assert.equal(matrixLegs(byName("replay-drift.yml").doc.jobs.replay), null);
  assert.equal(matrixLegs(byName("soak.yml").doc.jobs.soak).length, 8);
  assert.equal(matrixLegs(byName("demo.yml").doc.jobs.node).length, 3);
  assert.equal(matrixLegs(byName("bench.yml").doc.jobs.suite).length, 6);
  assert.equal(expandMatrix(`soak-\${{ matrix.shard }} \${{ github.sha }}`, { shard: 3 }), `soak-3 \${{ github.sha }}`);
});

await test("cron expressions become a weekday and a UTC time, and schedules sort into week order", () => {
  assert.equal(readCron("43 9 * * 4").text, "Thursday at 09:43 UTC");
  assert.equal(readCron("5 0 * * *").text, "every day at 00:05 UTC");
  const scheduled = (cron) => ({ file: "a.yml", doc: { on: { schedule: [{ cron }] } } });
  const times = (cron) => schedule([scheduled(cron)]).map((row) => row.text);
  assert.deepEqual(readCron("0 6 * * 1,3").days, [1, 3]);
  assert.deepEqual(times("0 6 * * 1,3"), ["Monday at 06:00 UTC", "Wednesday at 06:00 UTC"]);
  for (const cron of ["17 9 1 * *", "17 9 * 6 *", "17 9 * * 9", "*/5 * * * *", "61 9 * * 4"]) {
    assert.equal(readCron(cron), null);
    assert.deepEqual(triggers(scheduled(cron)), [`cron ${cron}`]);
    assert.deepEqual(times(cron), [`cron ${cron}`]);
  }
  const week = schedule(real);
  assert.deepEqual(
    week.filter((s) => !s.file.endsWith("codeql.yml")).map((s) => [path.basename(s.file), s.text]),
    [
      ["bench.yml", "Monday at 09:17 UTC"],
      ["replay-drift.yml", "Tuesday at 09:34 UTC"],
      ["soak.yml", "Thursday at 09:43 UTC"],
    ],
  );
  assert.deepEqual(triggers(byName("soak.yml")), ["Thursday at 09:43 UTC", "manual run"]);
  assert.deepEqual(triggers(byName("lint.yml")), ["push to main", "pull request", "manual run"]);
});

await test("action uses carry their commit, version comment and line", () => {
  assert.deepEqual(actionUses([sample]), [
    {
      file: ".github/workflows/x.yml",
      line: 23,
      job: "build",
      step: 0,
      action: "actions/checkout",
      ref: "3d3c42e5aac5ba805825da76410c181273ba90b1",
      version: "v7.0.1",
      pinned: true,
    },
  ]);
  const all = actionUses(real);
  assert.ok(all.length > 20);
  assert.ok(all.every((u) => u.pinned && /^v\d+\.\d+\.\d+$/.test(u.version)));
});

await test("gate jobs are found with the jobs they wait for and those they miss", () => {
  assert.deepEqual(gates(sample), [{ id: "gate", name: "Passed", needs: ["build"], missing: [] }]);
  const loose = parseYaml(YAML.replace("needs: [build]", "needs: []"));
  assert.deepEqual(gates({ doc: loose })[0].missing, ["build"]);
  assert.deepEqual(
    real.flatMap((w) => gates(w).map((g) => [g.name, g.missing.join(",")])),
    [
      ["Benchmark passed", ""],
      ["Demo checks passed", ""],
    ],
  );
});

const citySoak = (shard) =>
  `node --experimental-default-type=module scripts/soak.mjs --port 8381 --maps kitsilano,toronto,calgary,victoria --seeds 1,2,3 --count 2 --shard ${shard} --shards 8`;

await test("a leg's command is the workflow's, with the leg's env written in", () => {
  const legs = namedLegs(byName("soak.yml"));
  assert.equal(legs.length, 20);
  const shard = legs.find((l) => l.leg === "soak-3");
  assert.equal(shard.command, `${citySoak(3)} --json soak.json`);
  assert.equal(
    legs.find((l) => l.leg === "other-maps-5").command,
    "node --experimental-default-type=module scripts/soak.mjs --port 8381 --maps mount_pleasant,montreal,ottawa,quebec_city,halifax,winnipeg,edmonton,saskatoon --seeds 1,2 --count 2 --shard 5 --shards 8 --json soak.json",
  );
  const park = legs.find((l) => l.leg === "city dry parking");
  assert.equal(
    park.command,
    "node --experimental-default-type=module scripts/bench_node.mjs --port 8381 --features city --weather dry --park 1 --check 1 --json run.json",
  );
  assert.equal(legs.find((l) => l.leg === "city fog 23h30").env.OPTIONS, "--hour 23.5");
  assert.equal(legCommand("echo hello", {}), null);
  assert.equal(
    legCommand('node scripts/bench_node.mjs --weather "$W" --x $Y --z "$UNKNOWN"', { W: "light rain", Y: "2" }),
    "node scripts/bench_node.mjs --weather 'light rain' --x 2 --z \"$UNKNOWN\"",
  );
});

await test("the workflow map and its Markdown table list every job with legs, limits and needs", () => {
  const map = workflowMap(real);
  const soak = map.find((w) => w.file.endsWith("soak.yml"));
  assert.deepEqual(
    soak.jobs.map((j) => [j.id, j.legs, j.timeout_minutes, j.report_only]),
    [
      ["soak", 8, 60, true],
      ["other-maps", 8, 60, true],
      ["park-night", 4, 60, true],
      ["summary", 1, 5, false],
    ],
  );
  const table = workflowTable(real);
  assert.match(table, /^\| Workflow \| Runs on \| Job \| Legs \| Limit \| Waits for \|/);
  assert.match(table, /\| Demo checks passed \(required\) \| 1 \| 5 min \| python, node, browser, build/);
  assert.match(
    table,
    /\| \[City interaction soak\]\(\.\.\/\.\.\/\.github\/workflows\/soak\.yml\) \| Thursday at 09:43 UTC; manual run \|/,
  );
  assert.match(table, /\| `suite` \| 6 \| varies \|/);
  assert.match(table, /\| `replay` \(report-only\) \| variable \| 90 min \| tapes \|/);
  const page = "# CI\n\n<!-- workflows:start -->\nold\n<!-- workflows:end -->\ntail\n";
  assert.equal(refreshDoc(page, real), `# CI\n\n<!-- workflows:start -->\n${table}\n<!-- workflows:end -->\ntail\n`);
  assert.equal(refreshDoc("# CI\n", real), null);
  assert.equal(jobsOf(byName("lint.yml")).length, 1);
});

const workflow = (...args) => cli("workflow_tools.mjs", args);
const weekly = (...args) => cli("triage.mjs", args);

function output({ status, stdout, stderr }, expected = 0) {
  assert.equal(status, expected, stderr || stdout);
  return stdout;
}

function refuses(result, message) {
  assert.equal(output(result, 2), "");
  assert.match(result.stderr, message);
}

function jsonOutput(command, ...args) {
  const text = output(command(...args, "--json", "-"));
  assert.equal(output(command(...args, "--format", "json", "--json", "-")), text);
  return JSON.parse(text);
}

await test("workflow_tools --job prints a job's steps as a script with one leg's values", () => {
  const root = tempTree({
    ".github/workflows/a.yml": `name: A
on:
  push:
env:
  SEED: 1
jobs:
  test:
    name: Test
    runs-on: ubuntu-24.04
    strategy:
      matrix:
        shard: [7, 3, 0]
    env:
      LABEL: sample-\${{ matrix.shard }}
    steps:
      - uses: actions/checkout@abc
      - name: Check
        if: \${{ strategy.job-index != 0 && matrix.shard != 0 }}
        env:
          SHARD: \${{ matrix.shard }}
          TOKEN: \${{ secrets.TOKEN }}
          WORDS: it's two
        run: |
          echo "$SHARD of $SEED $WORDS"
      - if: strategy.job-index == 0 || matrix.shard == 0
        run: echo skip "$LABEL"
      - if: failure()
        run: |
          echo failed
          echo details
  other:
    strategy:
      matrix: { a: [1], exclude: [{ a: 1 }] }
`,
  });
  const job = (...args) => workflow("--root", root, "--job", ...args);
  const script = output(job("a.yml:test", "--leg", "1"));
  assert.match(script, /GitHub runs this action/);
  assert.match(script, /^export SHARD=3$/m);
  assert.match(script, /^# TOKEN comes from GitHub: /m);
  assert.doesNotMatch(script, /echo skip/);
  assert.match(script, /^# if: failure\(\)$/m);
  assert.match(script, /^# echo failed\n# echo details$/m);
  const bash = (input) => execFileSync("bash", ["-s"], { cwd: REPO, input, encoding: "utf8" });
  assert.equal(bash(script), "3 of 1 it's two\n");
  assert.equal(bash(output(job("a.yml:test"))), "skip sample-7\n");
  assert.equal(bash(output(job("a.yml:test", "--leg", "2"))), "skip sample-0\n");
  const saved = path.join(root, "legs.json");
  const list = ["--root", root, "--legs", "a.yml"];
  assert.match(output(workflow(...list)), /^ {2}shard=3\n {4}SEED=1\n {4}LABEL=sample-3$/m);
  const legs = output(workflow(...list, "--format", "json", "--json", saved));
  assert.equal(readFileSync(saved, "utf8"), legs);
  assert.deepEqual(JSON.parse(legs)[0].legs[1].env, { SEED: "1", LABEL: "sample-3" });
  refuses(job("a.yml"), /Name one of the jobs of a\.yml: a\.yml:test, a\.yml:other/);
  refuses(job("a.yml:test", "--leg", "3"), /--leg is a whole number from 0 to 2/);
  refuses(job("a.yml:other"), /has no matrix legs to select/);
});

await test("the workflow CLI prints the map, schedule, actions, legs and gates", () => {
  const map = output(workflow("--map"));
  assert.match(map, /^\.github\/workflows\/soak\.yml: City interaction soak$/m);
  assert.match(map, /^ {2}demo-passed: 1 leg, 5 min limit, after python, node, browser, build, required$/m);
  assert.match(map, /^ {2}soak: 8 legs, 60 min limit, report-only$/m);
  const drift = jsonOutput(workflow, "--map").find((w) => w.file.endsWith("replay-drift.yml"));
  assert.equal(drift.jobs.find((j) => j.id === "replay").legs, "variable");
  const when = output(workflow("--schedule", "--format", "markdown"));
  assert.match(when, /\| Thursday at 09:43 UTC \| City interaction soak \| `43 9 \* \* 4` \|/);
  const actions = output(workflow("--actions"));
  assert.match(actions, /^actions\/checkout +v\d+\.\d+\.\d+ +[0-9a-f]{12} {2}\d+ uses in /m);
  assert.doesNotMatch(actions, /more than one commit|not pinned/);
  const legs = output(workflow("--legs", "soak.yml"));
  assert.match(legs, /^ {2}city fog 23h30\n {4}node .*--weather fog --hour 23\.5 --check 1/m);
  assert.match(legs, /^ {4}LEG=city fog 23h30\n {4}WEATHER=fog\n {4}OPTIONS=--hour 23\.5$/m);
  const legsOf = (file, id) =>
    JSON.parse(output(workflow("--legs", file, "--format", "json"))).find((j) => j.job === id).legs;
  assert.equal(legsOf("replay-drift.yml", "replay"), null);
  assert.deepEqual(legsOf("soak.yml", "park-night").find((leg) => leg.leg === "city fog 23h30").env, {
    LEG: "city fog 23h30",
    WEATHER: "fog",
    OPTIONS: "--hour 23.5",
  });
  const required = JSON.parse(output(workflow("--required", "--format", "json"))).map((g) => g.name);
  assert.deepEqual(required, ["Benchmark passed", "Demo checks passed"]);
  refuses(workflow("--legs", "nope.yml"), /no workflow nope\.yml; there are bench\.yml/);
  refuses(workflow("--map", "--schedule"), /Choose one mode/);
  refuses(workflow("--map", "--write"), /--write and --check go with --doc/);
  refuses(workflow("--map", "--root", tempTree()), /no workflows under/);
});

// ---------------------------------------------------------------------------------------------
// Triage

const reports = tempTree();
const save = jsonFixtureWriter(reports, ".json");
const SUMMARY = {
  format: "jev-soak-summary/1",
  legs: [
    { leg: "soak-0", status: "passed", routes: 8, failures: [] },
    {
      leg: "soak-4",
      status: "failed",
      routes: 4,
      failures: [
        "city/toronto/seed-2 s2-1: failed to yield, collision",
        "pairwise-v1-1-0/kitsilano/seed-1 harness error: timed out after 1200000 ms\nError: timeout\n    at runTask",
      ],
    },
    { leg: "city dry parking", status: "failed", routes: 12, failures: ["s1-7: timeout", "s1-9: failed to yield"] },
    { leg: "city fog 23h30", status: "missing", detail: "no result (setup failed, timed out or was cancelled)" },
    {
      leg: "soak-6",
      status: "failed",
      routes: 2,
      failures: [
        "city/calgary/seed-1 s1-2: simulation error",
        "skipped configurations (2): pairwise-v1-1-2/kitsilano/seed-1, pairwise-v1-1-10/kitsilano/seed-1",
      ],
    },
  ],
};
const soakFailures = soakItems(SUMMARY, soakLegs());

await test("soak failure lines become drive, harness and coverage items", () => {
  const reason = "stopped: time limit\nno time left";
  const { kind, config, route, reasons } = readFailureLine(`city/x/seed-1 ${reason}`);
  assert.deepEqual([kind, config, route, ...reasons], ["harness", "city/x/seed-1", null, reason]);
  assert.equal(readFailureLine("harness marked the leg failed without route details").kind, "harness");
  assert.deepEqual(
    soakFailures.map((i) => [i.kind, i.leg, i.config, i.route]),
    [
      ["drive", "soak-4", "city/toronto/seed-2", "s2-1"],
      ["harness", "soak-4", "pairwise-v1-1-0/kitsilano/seed-1", null],
      ["drive", "city dry parking", null, "s1-7"],
      ["drive", "city dry parking", null, "s1-9"],
      ["coverage", "city fog 23h30", null, null],
      ["drive", "soak-6", "city/calgary/seed-1", "s1-2"],
      ["coverage", "soak-6", null, null],
    ],
  );
  assert.deepEqual(soakFailures[0].reasons, ["failed to yield", "collision"]);
  assert.deepEqual(soakFailures[1].reasons, [
    "harness error: timed out after 1200000 ms\nError: timeout\n    at runTask",
  ]);
  assert.deepEqual(soakFailures[2].reasons, ["timeout"]);
  assert.throws(() => soakItems({ format: "other", legs: [] }), /expected a jev-soak-summary\/1 file/);
});

// Feed just the generated soak arguments to the real selector, without starting a server or driving.
function dryRun(item) {
  const args = /scripts\/soak\.mjs ([^"]+)"$/.exec(item.reproduce)[1];
  const { tasks } = JSON.parse(output(cli("soak.mjs", ["--dry-run", ...args.split(" ")])));
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].configuration, item.config);
  return tasks[0];
}

await test("each item carries the Boat command that reruns its configuration or route", () => {
  const [city, harness, parking, , fog, calgary] = soakFailures;
  assert.ok(city.reproduce.endsWith(`&& ${citySoak(4)} --only city/toronto/seed-2"`), city.reproduce);
  const toronto = dryRun(city);
  assert.deepEqual([toronto.map, toronto.seed, toronto.count], ["toronto", 2, 2]);
  assert.equal(dryRun(harness).options.cover, 0);
  assert.equal(dryRun(calgary).map, "calgary");
  assert.match(
    parking.reproduce,
    /scripts\/bench_node\.mjs --port 8381 --features city --weather dry --park 1 --check 1 --only s1-7"$/,
  );
  assert.match(fog.reproduce, /--weather fog --hour 23\.5 --check 1"$/);
  assert.equal(soakItems(SUMMARY)[0].reproduce, null);
  assert.equal(boatCommand(null), null);
  assert.match(
    boatCommand("node x.mjs --port 9000 --json out.json", { only: "a b" }),
    /PORT=9000 .* 9000 \/bench .*node x\.mjs --port 9000 --only 'a b'"$/,
  );
});

await test("benchmark reports give one item per failed route, with a command for Rules drives only", () => {
  const report = {
    config: { brain: "rules", map: "kitsilano", features: "city", weather: "fog", seed: 1, count: 12 },
    results: [
      { id: "s1-1", pass: true, failures: [] },
      { id: "s1-4", pass: false, failures: ["red light", "red light"] },
      { id: "s1-6", pass: false, failures: [], simulation_error: "TypeError: x" },
    ],
  };
  const items = benchItems(report);
  assert.deepEqual(
    items.map((i) => [i.leg, i.route, i.reasons.join("+")]),
    [
      ["kitsilano, city world, fog", "s1-4", "red light"],
      ["kitsilano, city world, fog", "s1-6", "simulation error+failed"],
    ],
  );
  assert.match(
    items[0].reproduce,
    /bench_node\.mjs --port 8331 --map kitsilano --features city --weather fog --seed 1 --count 12 --check 1 --only s1-4"$/,
  );
  const live = benchItems({
    ...report,
    config: { ...report.config, brain: "jev", hour: 23.5, park: true },
    stopped: "budget",
  });
  assertFields(live[0], { reproduce: null, leg: "kitsilano, city world, fog, parking, hour 23.5" });
  assert.equal(live.at(-1).kind, "harness");
  assert.equal(live.at(-1).reproduce, null);
  assert.deepEqual(live.at(-1).reasons, ["stopped: budget"]);
  assert.throws(() => benchItems({ results: [] }, "x.json"), /x\.json: expected a benchmark report/);
});

const failedDrive = { id: "s1-1", pass: false, failures: ["collision"] };

await test("held-out evidence stops triage before it can suggest a route or a diagnostic command", () => {
  const heldout = /cannot triage held-out routes.*fresh tuned seed/;
  const tuned = { config: { seed: 1 }, results: [failedDrive] };
  const report = { ...tuned, manifest: { suite: { generated_ids: ["s1-1", "s102-2"] } } };
  assert.throws(() => benchItems(report), heldout);
  assert.throws(() => soakRunItems({ runs: [report] }), heldout);
  refuses(weekly("--bench", save("reserved", report), "--format", "issue"), heldout);
  const leg = SUMMARY.legs[1];
  for (const marker of [{ seed: 101 }, { failures: ["s102-1: collision"] }])
    assert.throws(() => soakItems({ ...SUMMARY, legs: [{ ...leg, ...marker }] }), heldout);
  assert.throws(() => soakItems({ ...SUMMARY, heldout: true }), heldout);
});

await test("the hard city slice's soak report gives items per configuration, each with its rerun command", () => {
  const report = {
    slice: "hard-city-v1",
    runs: [
      { id: "hard-city/fog-left", results: [{ id: "s1-6", pass: false, failures: ["collision"] }] },
      { id: "hard-city/dawn-junction", results: [{ id: "s1-7", pass: true, failures: [] }] },
      { id: "hard-city/snow-narrowing", harness_error: "timed out" },
      {
        id: "hard-city/night-roundabout",
        results: [{ id: "s1-4", pass: true, failures: [], simulation_error: "RangeError: x" }],
      },
    ],
  };
  const items = soakRunItems(report);
  assert.deepEqual(
    items.map((i) => [i.kind, i.config, i.route, i.reasons.join("+")]),
    [
      ["drive", "hard-city/fog-left", "s1-6", "collision"],
      ["harness", "hard-city/snow-narrowing", null, "harness error: timed out"],
      ["drive", "hard-city/night-roundabout", "s1-4", "simulation error"],
    ],
  );
  assert.match(items[0].reproduce, /scripts\/soak\.mjs --port 8331 --mode hard --only hard-city\/fog-left"$/);
  assert.equal(items[0].leg, "hard city slice");
  assert.throws(() => soakRunItems({ results: [] }), /expected a soak report with a runs array/);
  const issue = output(weekly("--hard", save("hard", report), "--format", "issue"));
  assert.match(issue, /\*\*hard city slice \/ hard-city\/fog-left \/ s1-6\*\* \(open\): collision/);

  const skipped = ["hard-city/snow-narrowing", "hard-city/destination-parking"];
  const partial = save("partial", { slice: "hard-city-v2", failed: true, runs: [report.runs[0]], skipped });
  const gate = weekly("--hard", partial, "--only", "coverage", "--check", "any", "--format", "json");
  const coverage = JSON.parse(output(gate, 1));
  assert.equal(coverage.counts.coverage, 2);
  assert.deepEqual(coverage.items.map((i) => [i.config, i.reasons, dryRun(i).only]).sort(), [
    ["hard-city/destination-parking", ["skipped configuration"], ["s1-10"]],
    ["hard-city/snow-narrowing", ["skipped configuration"], ["s1-3"]],
  ]);
  const unexplained = soakRunItems({ failed: true, runs: [] });
  assert.equal(unexplained.length, 1);
  assert.equal(unexplained[0].kind, "harness");
  assert.deepEqual(unexplained[0].reasons, ["harness marked the leg failed without route details"]);
  assert.match(unexplained[0].reproduce, /--mode hard"$/);
});

await test("item ids are stable across weeks and leg order, and ignore a drive's changing reasons", () => {
  const a = { kind: "drive", leg: "soak-3", config: "c", route: "s1-1", reasons: ["timeout"] };
  assert.equal(itemId(a), itemId({ ...a, reasons: ["collision"] }));
  assert.notEqual(itemId(a), itemId({ ...a, route: "s1-2" }));
  assert.notEqual(itemId({ ...a, kind: "harness" }), itemId({ ...a, kind: "harness", reasons: ["other"] }));
  assert.match(itemId(a), /^[0-9a-f]{10}$/);
  const ids = (legs) =>
    triage(soakItems({ ...SUMMARY, legs }))
      .items.map((i) => i.id)
      .sort();
  assert.deepEqual(ids(SUMMARY.legs), ids([...SUMMARY.legs].reverse()));
});

await test("each item names a first step for its kind of failure", () => {
  assert.match(firstStep(["simulation error", "collision"]), /A step threw/);
  assert.match(firstStep(["collision"]), /A collision/);
  assert.match(firstStep(["timeout"]), /stopped making progress/);
  assert.match(firstStep(["stuck"]), /stopped making progress/);
  assert.match(firstStep(["no result"]), /harness, not a drive/);
  assert.match(firstStep(["failed to yield"]), /road-rule audit/);
});

const week1 = triage(soakFailures, { week: "2026-12-03" });

await test("the first triage lists every item as open, counted by kind, with shared reasons grouped", () => {
  assert.equal(week1.format, FORMAT);
  const noHistory = { new: 0, recurring: 0, flaky: 0, overdue: 0, fixed: 0 };
  assert.deepEqual(week1.counts, { items: 7, drive: 4, harness: 1, coverage: 2, ...noHistory });
  assert.ok(week1.items.every((i) => i.status === "open" && i.weeks === 1 && i.first_seen === "2026-12-03"));
  assert.deepEqual(week1.groups[0], {
    reason: "failed to yield",
    items: week1.items.filter((i) => i.reasons.includes("failed to yield")).map((i) => i.id),
    legs: 2,
  });
  assert.deepEqual(
    week1.items.map((i) => i.kind),
    ["drive", "drive", "drive", "drive", "harness", "coverage", "coverage"],
  );
});

await test("only an observed pass marks a failure fixed or makes its return flaky", () => {
  const failures = ["city/toronto/seed-2 s2-1: collision", "city/toronto/seed-2 s2-2: stuck"];
  const [clean, toronto, parking] = SUMMARY.legs;
  const legs = [clean, { ...toronto, routes: 6, failures }, { ...parking, status: "passed", failures: [] }];
  const next = soakItems({ ...SUMMARY, legs });
  const week2 = triage(next, { previous: week1, week: "2026-12-10" });
  const history = { new: 1, recurring: 1, flaky: 0, overdue: 0, fixed: 2, unobserved: 4 };
  assert.deepEqual(week2.counts, { items: 2, drive: 2, harness: 0, coverage: 0, ...history });
  const kept = week2.items.find((i) => i.route === "s2-1");
  assert.deepEqual([kept.status, kept.weeks, kept.first_seen, kept.overdue], ["recurring", 2, "2026-12-03", false]);
  assert.equal(week2.items[0].status, "new");
  assert.deepEqual(week2.fixed.map((item) => item.route).sort(), ["s1-7", "s1-9"]);
  assert.deepEqual(
    week2.unobserved.map((item) => [item.kind, item.leg, item.status]),
    [
      ["drive", "soak-6", "unobserved"],
      ["harness", "soak-4", "unobserved"],
      ["coverage", "city fog 23h30", "unobserved"],
      ["coverage", "soak-6", "unobserved"],
    ],
  );
  for (const render of [triageText, triageIssue])
    assert.match(render(week2), /Not observed this week[^\n]*\n+[^\n]*soak-6 \/ city\/calgary\/seed-1 \/ s1-2/);
  const week3 = triage(next, { previous: week2, week: "2026-12-17" });
  const old = week3.items.find((i) => i.route === "s2-1");
  assert.deepEqual([old.weeks, old.overdue], [3, true]);
  assert.equal(week3.items[0].id, old.id, "an overdue item sorts first");
  assert.equal(triage(next, { previous: week2, overdue: 5 }).counts.overdue, 0);
  const back = triage(soakFailures, { previous: week2, week: "2026-12-17" });
  const again = back.items.find((i) => i.route === "s1-7");
  assert.deepEqual([again.status, again.flaky, again.first_seen], ["flaky", true, "2026-12-03"]);
  assert.equal(back.counts.flaky, 2);
  const returned = back.items.find((i) => i.route === "s1-2");
  assert.deepEqual([returned.status, returned.weeks, returned.first_seen], ["recurring", 1, "2026-12-03"]);
});

await test("the text, Markdown, issue and roadmap forms carry the items", () => {
  const text = triageText(week1);
  assert.match(text, /^Weekly triage for 2026-12-03: 7 items \(4 drive, 1 harness, 2 coverage\)$/m);
  assert.match(
    text,
    /\[open\] drive: soak-4 \/ city\/toronto\/seed-2 \/ s2-1\n {2}why: failed to yield, collision\n {2}first: A collision/,
  );
  assert.match(text, /Shared reasons \(one cause is likely\):\n {2}failed to yield: 2 routes in 2 legs/);
  const md = triageMarkdown(week1);
  assert.match(
    md,
    /^## Weekly triage\n\n7 items: 4 drive, 1 harness, 2 coverage\.\n\n\| Item \| Status \| Where \| Why \|/,
  );
  assert.match(triageMarkdown(triage([])), /No triage items in the selected results\./);
  const issue = triageIssue(week1, { run: "https://github.com/o/r/actions/runs/1" });
  assert.match(
    issue,
    /^# Weekly triage, 2026-12-03: 7 items\n\nFrom \[this run\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/1\)\./,
  );
  assert.match(
    issue,
    /- \[ \] `[0-9a-f]{10}` \*\*city dry parking \/ s1-7\*\* \(open\): timeout\n {2}- First step: .*\n {2}- Reproduce on Boat:\n {4}```sh\n {4}scripts\/boat-check\.sh -- /,
  );
  assert.match(issue, /## Shared reasons\n\n- failed to yield: `/);
  const roadmap = triageRoadmap(week1).split("\n");
  assert.equal(roadmap.length, 4);
  assert.match(roadmap[0], /^- \[ \] .*: .* \(weekly triage, 2026-12-03, item [0-9a-f]{10}\)\.$/);
});

const soak = save("soak", SUMMARY);
await test("the triage CLI reads summaries and reports, saves its JSON and compares with last week", () => {
  const bench = save("bench", {
    config: { brain: "rules", weather: "snow", features: "city" },
    results: [{ id: "s1-2", pass: false, failures: ["stuck"] }],
  });
  const saved = path.join(reports, "triage.json");
  const first = output(weekly("--soak", soak, "--bench", bench, "--week", "2026-12-03", "--json", saved));
  assert.match(first, /^Weekly triage for 2026-12-03: 8 items \(5 drive, 1 harness, 2 coverage\)/);
  assert.match(first, /drive: kitsilano, city world, snow \/ s1-2/);
  assert.equal(JSON.parse(readFileSync(saved, "utf8")).items.length, 8);
  const compare = (...args) => weekly("--soak", soak, "--previous", saved, "--week", "2026-12-10", ...args);
  const second = output(compare("--format", "markdown", "--check", "new"));
  assert.match(second, /Since 2026-12-03: 0 new, 7 recurring, 0 flaky, 0 overdue, 0 fixed\./);
  assert.match(second, /Not observed this week: kitsilano, city world, snow \/ s1-2\./);
  assert.doesNotMatch(second, /No longer failing/);
  assert.equal(weekly("--soak", soak, "--check", "any").status, 1);
  assert.equal(compare("--overdue", "2", "--check", "overdue").status, 1);
  const filtered = JSON.parse(output(compare("--only", "harness", "--format", "json")));
  const [item] = filtered.items;
  assert.deepEqual([filtered.items.length, item.kind, item.status], [1, "harness", "recurring"]);
  assert.deepEqual([filtered.fixed, filtered.unobserved], [[], []]);
  const issue = output(weekly("--soak", soak, "--format", "issue", "--run", "https://github.com/o/r/actions/runs/9"));
  assert.match(issue, /From \[this run\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/9\)/);
});

await test("the triage CLI refuses inputs it cannot read", () => {
  const bad = save("bad", {});
  refuses(weekly(), /Name a soak summary \(--soak\), benchmark reports \(--bench\) or the hard city slice/);
  refuses(weekly("--soak", bad), /bad\.json: expected a jev-soak-summary\/1 file/);
  for (const [flag, value, error] of [
    ["--previous", bad, /is not a jev-triage\/1 file/],
    ["--check", "new", /--check new needs --previous/],
    ["--week", "today", /--week is a date/],
    ["--run", "http://x", /--run is an https address/],
    ["--format", "html", /--format must be/],
  ])
    refuses(weekly("--soak", soak, flag, value), error);
  assert.match(output(weekly("--help")), /^Usage: node scripts\/triage\.mjs/);
});

finish();
