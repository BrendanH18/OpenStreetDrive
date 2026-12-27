// Offline benchmark and arena CLI checks, including replay preflight and failed-drive selection.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fails, testCli } from "./check_support.mjs";

const temp = mkdtempSync(join(tmpdir(), "jev-k2-runners-"));
// An invalid port stops valid inputs at the server boundary, before any network access.
const node = (script, ...args) => testCli(script, args, { timeout: 30_000, env: { PORT: "0" } });
const atServer = /local server port must be/;
const save = (data) => {
  const path = join(temp, "input.json");
  writeFileSync(path, JSON.stringify(data));
  return path;
};

try {
  // Both runners document every new option.
  for (const script of ["bench_node.mjs", "arena_node.mjs"]) {
    const help = node(script, "--help").stdout;
    for (const option of ["--only-failed", "--fail-fast", "--list-format"])
      assert.ok(help.includes(option), `${script} ${option}`);
  }

  // bench_node: refusals that need no server.
  for (const [args, message] of [
    [["--only-failed", "x.json", "--only", "s1-1"], /--only-failed selects the routes itself/],
    [["--fail-fast", "--trace", "t.json"], /--fail-fast needs a suite to drive/],
    [["--list-format", "markdown"], /--list-format needs --list/],
    [["--list", "--list-format", "yaml"], /--list-format needs --list and json or markdown/],
  ])
    fails(node("bench_node.mjs", ...args), message);
  const noRerun = /--only-failed cannot rerun held-out routes/;
  for (const args of [
    ["--heldout", "1"],
    ["--seed", "101"],
  ]) {
    fails(node("bench_node.mjs", ...args, "--only-failed", "x.json"), noRerun);
    fails(node("bench_node.mjs", ...args, "--diagnostics", "1"), /Held-out routes take no --diagnostics/);
    fails(node("bench_node.mjs", ...args, "--diagnostics", "0"), atServer);
  }

  // Inspect the whole saved input even when the selection would leave out the reserved route.
  const failed = { id: "s1-1", pass: false };
  // arena_node: --list-format markdown, offline.
  let run = node("arena_node.mjs", "--list", "--list-format", "markdown", "--set", "road-tests");
  assert.equal(run.status, 0, run.stderr);
  const lines = run.stdout.trim().split("\n");
  assert.equal(lines[0], "| Drive | Title | Map | Region | Weather | Hazard | Difficulty | Parks |");
  assert.equal(lines[1], "|---|---|---|---|---|---|---|---|");
  assert.equal(lines.length, 4, "two road tests");
  const ids = JSON.parse(node("arena_node.mjs", "--list", "--set", "road-tests").stdout).drives.map((d) => d.id);
  assert.ok(lines[2].startsWith(`| ${ids[0]} |`));
  run = node(
    "arena_node.mjs",
    "--list",
    "--list-format",
    "markdown",
    "--details",
    "--only",
    ids[0],
    "--set",
    "road-tests",
  );
  assert.match(
    run.stdout,
    /\| Seed \| Time \| Version \| Limit s \|\n\|---\|---\|---\|---\|---\|---\|---\|---\|---:\|---\|---:\|---:\|\n/,
  );
  assert.equal(node("arena_node.mjs", "--list-format", "markdown").status, 1);

  // arena_node --only-failed: the failed drives of a saved report by this driver, set and track.
  const all = JSON.parse(node("arena_node.mjs", "--list", "--set", "all").stdout).drives.map((d) => d.id);
  const report = (summary, failed) => ({
    suite_version: "v2",
    summary: {
      brain: "rules",
      set: "all",
      drives: all.length,
      passed: all.length - failed.length,
      cost_usd: 0,
      engine: "node v22",
      ...summary,
    },
    results: all.map((challenge) => ({
      challenge,
      pass: !failed.includes(challenge),
      failures: failed.includes(challenge) ? ["collision"] : [],
    })),
  });
  const listFailed = (data, set = "all", ...args) =>
    node("arena_node.mjs", "--list", "--set", set, "--only-failed", save(data), ...args);
  const reversed = report({}, [all[1], all[3]]);
  reversed.results.reverse();
  assert.deepEqual(
    reversed.results.filter((row) => !row.pass).map((row) => row.challenge),
    [all[3], all[1]],
  );
  run = listFailed(reversed);
  assert.equal(run.status, 0, run.stderr);
  // (in set order, whatever order the report listed them in)
  assert.deepEqual(
    JSON.parse(run.stdout).drives.map((d) => d.id),
    [all[1], all[3]],
  );
  assert.match(run.stderr, /--only-failed: rerunning/);
  fails(listFailed(report({ track: "open" }, [all[0]])), /other conditions \(track\)/);
  fails(listFailed(reversed, "challenges"), /other conditions \(set\)/);
  const clean = report({}, []);
  run = listFailed(clean);
  assert.equal(run.status, 0);
  assert.match(run.stderr, /every drive in .* passed; nothing to rerun/);
  assert.equal(run.stdout, "");
  fails(listFailed(reversed, "all", "--only", all[0]), /--only-failed selects the drives itself/);
  fails(node("arena_node.mjs", "--list", "--fail-fast"), /--fail-fast needs drives to run/);
  fails(listFailed({ config: {}, results: [failed] }), /is not a saved arena report/);
  const challenge = all[0];
  for (const pass of [undefined, null, "false"])
    fails(listFailed({ ...clean, results: [{ challenge, pass }] }), /boolean pass verdict/);
  fails(listFailed({ ...clean, results: [{ challenge: " ", pass: false }] }), /not a saved arena report/);
  for (const results of [[], [{ challenge, pass: false, stopped: true }]])
    fails(listFailed({ ...clean, results }), /no completed drives/);
  console.log("k2 bench-results runners: ok");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
