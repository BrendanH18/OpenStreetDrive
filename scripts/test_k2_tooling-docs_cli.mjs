// Exercise the Node tools' help output and offline CLI behavior.
import assert from "node:assert/strict";
import { cpSync, existsSync, linkSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";
import { cli, REPO, SCRIPTS, tempTree } from "./check_support.mjs";
import { test } from "./named_checks.mjs";

const FIXTURES = path.join(REPO, "static/tests/fixtures/jev");
const first = readdirSync(FIXTURES)
  .filter((file) => file.endsWith(".json"))
  .sort()[0];
const stale = {
  [first]: "{}\n",
  "zz_removed_case.json": JSON.stringify({ name: "zz_removed_case", state: {}, questions: {}, local: {}, expect: {} }),
};
const node = (script, args, options) => cli(script, args, { timeout: 120_000, maxBuffer: 1 << 20, ...options });

// The command-line tools: scripts that read their own arguments when run.
const CLIS = readdirSync(SCRIPTS)
  .filter((f) => f.endsWith(".mjs") && !f.startsWith("test_"))
  .filter((f) => f !== "cli_tools.mjs") // the shared option parser, not a command
  .filter((f) => /process\.argv|parseArgs\(/.test(readFileSync(path.join(SCRIPTS, f), "utf8")))
  .sort();

test(`every Node CLI in scripts/ (${CLIS.length}) prints its usage for --help and exits 0`, () => {
  assert.ok(CLIS.length >= 12, `found ${CLIS.length}`);
  for (const file of [
    "build_jev_fixtures.mjs",
    "render_parity.mjs",
    "node_checks.mjs",
    "import_graph.mjs",
    "check_repo.mjs",
  ])
    assert.ok(CLIS.includes(file), `${file} is a CLI`);
  const dir = tempTree(stale);
  const readOnly = (file, flag) => {
    const run = node(file, [flag], { env: { JEV_FIXTURE_DIR: dir } });
    assert.deepEqual(readdirSync(dir).sort(), Object.keys(stale).sort(), `${file} ${flag}`);
    for (const [name, text] of Object.entries(stale))
      assert.equal(readFileSync(path.join(dir, name), "utf8"), text, `${file} ${flag} rewrote ${name}`);
    return run;
  };
  for (const file of CLIS) {
    const run = readOnly(file, "--help");
    assert.equal(run.status, 0, `${file} --help exited ${run.status}: ${run.stderr.slice(0, 300)}`);
    assert.ok(/usage/i.test(run.stdout), `${file} --help prints a usage line: ${run.stdout.slice(0, 200)}`);
  }
  const typo = readOnly("build_jev_fixtures.mjs", "--chek");
  assert.equal(typo.status, 2);
  assert.match(typo.stderr, /unknown argument --chek/);
});

test("build_jev_fixtures.mjs --check reports missing fixtures without creating the directory", () => {
  const parent = path.join(tempTree(), "missing");
  const run = node("build_jev_fixtures.mjs", ["--check"], { env: { JEV_FIXTURE_DIR: path.join(parent, "jev") } });
  assert.equal(run.status, 1, run.stderr);
  assert.ok(run.stderr.includes(`Stale fixture: ${path.basename(first, ".json")} (missing)`), run.stderr);
  assert.equal(existsSync(parent), false);
});

test("build_jev_fixtures.mjs rebuilds changed cases and prunes only named obsolete fixtures in a copy", () => {
  const saved = readFileSync(path.join(REPO, "data/snapshots/first_snow.json"), "utf8");
  const notes = '{"name":"zz_notes"}\n';
  const dir = tempTree({ ...stale, "first_snow.json": saved, "zz_notes.json": notes });
  cpSync(FIXTURES, dir, { recursive: true, force: false });
  const fixtures = (...args) => node("build_jev_fixtures.mjs", args, { env: { JEV_FIXTURE_DIR: dir } });
  const read = (name) => readFileSync(path.join(dir, name), "utf8");
  const check = fixtures("--check");
  assert.equal(check.status, 1, check.stdout + check.stderr);
  assert.ok(check.stderr.includes(`Stale fixture: ${path.basename(first, ".json")}`), check.stderr);
  for (const file of ["zz_removed_case.json", "first_snow.json", "zz_notes.json"])
    assert.ok(check.stderr.includes(`Stale fixture: ${file} (no case`), check.stderr);
  assert.equal(check.stdout.trim(), "4 stale fixture(s)");
  const build = fixtures();
  assert.equal(build.status, 0, build.stderr);
  assert.match(build.stdout, /changed 1 of/);
  assert.ok(build.stdout.includes(path.basename(first, ".json")), build.stdout);
  assert.equal(read(first), readFileSync(path.join(FIXTURES, first), "utf8"));
  assert.equal(read("zz_removed_case.json"), stale["zz_removed_case.json"]);
  assert.equal(read("first_snow.json"), saved);
  assert.match(build.stderr, /Left zz_notes\.json alone/);
  const prune = fixtures("--prune=zz_removed_case.json", "--prune=zz_notes.json");
  assert.equal(prune.status, 0, prune.stderr);
  assert.match(prune.stderr, /Removed left-over fixture: zz_removed_case\.json/);
  assert.equal(existsSync(path.join(dir, "zz_removed_case.json")), false);
  assert.equal(read("first_snow.json"), saved);
  assert.equal(read("zz_notes.json"), notes);
  for (const file of ["first_snow.json", "zz_notes.json"]) rmSync(path.join(dir, file));
  const after = fixtures("--check");
  assert.equal(after.status, 0, after.stdout + after.stderr);
});

test("build_jev_fixtures.mjs refuses linked targets before rebuilding or pruning anything", () => {
  const saved = '{"name":"first_snow"}\n';
  for (const link of [symlinkSync, linkSync]) {
    const dir = tempTree({ "first_snow.json": saved, ...stale });
    const snapshot = path.join(dir, "first_snow.json");
    link(snapshot, path.join(dir, "open_door.json"));
    const before = readdirSync(dir).sort();
    const run = node("build_jev_fixtures.mjs", ["--prune=zz_removed_case.json"], { env: { JEV_FIXTURE_DIR: dir } });
    assert.equal(run.status, 2, run.stdout + run.stderr);
    assert.match(run.stderr, /open_door\.json/);
    assert.equal(readFileSync(snapshot, "utf8"), saved);
    assert.equal(readFileSync(path.join(dir, first), "utf8"), stale[first]);
    assert.deepEqual(readdirSync(dir).sort(), before);
  }
});

test("node_checks.mjs --affected lists the checks a change reaches", () => {
  const list = node("node_checks.mjs", ["--list", "--affected", "static/js/sim/vehicle.js"]);
  assert.equal(list.status, 0, list.stderr);
  const files = list.stdout.trim().split("\n");
  assert.ok(files.includes("scripts/test_vehicle_models.mjs"), list.stdout.slice(0, 400));
  assert.ok(!files.includes("scripts/test_ci_shard.mjs"));
  assert.ok(
    list.stderr.includes("node-checks: scripts/test_vehicle_models.mjs: imports static/js/sim/vehicle.js"),
    list.stderr.slice(0, 400),
  );
  const own = node("node_checks.mjs", ["--list", "--affected", "scripts/test_ci_shard.mjs"]);
  assert.equal(own.status, 0, own.stderr);
  assert.ok(own.stdout.trim().split("\n").includes("scripts/test_ci_shard.mjs"));
  assert.ok(own.stderr.includes("scripts/test_ci_shard.mjs: changed"));
  const piped = node("node_checks.mjs", ["--list", "--affected", "-"], {
    input: "static/js/sim/vehicle.js\nscripts/test_ci_shard.mjs\n",
  });
  assert.equal(piped.status, 0, piped.stderr);
  const pipedFiles = piped.stdout.trim().split("\n");
  assert.ok(pipedFiles.includes("scripts/test_vehicle_models.mjs") && pipedFiles.includes("scripts/test_ci_shard.mjs"));
});

test("node_checks.mjs refuses --affected or --since with --rerun or explicit files", () => {
  for (const args of [
    ["--affected", "x.js", "--rerun", "r.json"],
    ["--affected", "x.js", "--since", "main"],
    ["--since", "main", "scripts/test_ci_shard.mjs"],
  ]) {
    const run = node("node_checks.mjs", args);
    assert.equal(run.status, 2, args.join(" "));
    assert.ok(/each choose the checks|cannot be combined/.test(run.stderr), run.stderr);
  }
});

test("node_checks.mjs --repeat separates flaky checks from skipped rounds after --fail-fast", () => {
  const cwd = tempTree({
    "flaky.mjs":
      'import fs from "node:fs"; if (!fs.existsSync("ran")) { fs.writeFileSync("ran", "yes"); process.exit(1); }',
    "fail.mjs": "process.exit(1);\n",
    "steady.mjs": "process.exit(0);\n",
    "never.mjs": "process.exit(1);\n",
  });
  const repeat = (...args) => node("node_checks.mjs", ["--repeat", "2", ...args], { cwd });
  const files = ["steady.mjs", "flaky.mjs", "fail.mjs", "never.mjs"];
  const run = repeat("--order", "input", "--jobs", "1", "--fail-fast", ...files);
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /round 2 of 2/);
  assert.match(run.stdout, /flaky \(passed in some rounds, failed in others\):\n\s+flaky\.mjs: 1 passed, 1 failed/);
  assert.match(run.stdout, /fail\.mjs: 0 passed, 1 failed, 1 skipped/);
  assert.match(run.stdout, /never\.mjs: 0 passed, 0 failed, 2 skipped/);
  assert.doesNotMatch(run.stdout, /failed in every round|steady\.mjs: \d+ passed, \d+ failed/);
  const steady = repeat("steady.mjs");
  assert.equal(steady.status, 0, steady.stderr);
  assert.match(steady.stdout, /every check passed in every round/);
  assert.equal(repeat("--list").status, 2);
});
