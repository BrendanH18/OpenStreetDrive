// Temporary replay checkouts and two-drive bundles for the offline submission CLI tests.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { jsonFixtureWriter } from "./check_support.mjs";

// The caller owns the temporary directory. Keep saved artifacts outside its clean checkout.
export function submissionFixture(temp, { checkout, gitEnv, runnerError, message }) {
  const fixtureRepo = join(temp, checkout);
  const git = (...args) => execFileSync("git", args, { cwd: fixtureRepo, env: gitEnv, encoding: "utf8" }).trim();
  mkdirSync(join(fixtureRepo, "scripts"), { recursive: true });
  writeFileSync(join(fixtureRepo, "scripts", "arena_node.mjs"), `throw new Error(${JSON.stringify(runnerError)});\n`);
  git("init", "-q");
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.net",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    message,
  );
  const commit = git("rev-parse", "HEAD");
  return { fixtureRepo, commit, save: jsonFixtureWriter(temp) };
}

// Each call builds fresh rows and a single manifest shared by the report and tape.
export function submissionBundle(
  commit,
  {
    passes = [true, false],
    dirty = false,
    track = "open",
    note = null,
    suite_version = "custom",
    flaggedChoices = [0, 0],
    shares = [],
  } = {},
) {
  const fingerprint = "0123456789abcdef";
  const arena = { set: "challenges", ids: ["door-zone", "right-on-red"], track };
  const manifest = {
    format: "jev-run-manifest/2",
    source_commit: commit,
    source_dirty: dirty,
    engine: `node ${process.version}`,
    engine_version: process.versions.v8,
    driver: "test-driver",
    model: null,
    track,
    suite_version,
    prompt_hash: fingerprint,
    cost_usd: 0,
    suite: {
      kind: "arena",
      set: arena.set,
      drives: Object.fromEntries(arena.ids.map((id) => [id, { map: "kitsilano", seed: 1, version: 1 }])),
    },
    maps: { kitsilano: { fingerprint } },
  };
  const results = arena.ids.map((challenge, i) => ({
    challenge,
    ...manifest.suite.drives[challenge],
    suite_version,
    track,
    pass: passes[i],
    failures: passes[i] ? [] : ["collision"],
    time_s: i + 10,
    ...(track === "open" ? { flagged_choices: flaggedChoices[i] } : {}),
    ...shares[i],
  }));
  const report = {
    manifest,
    suite_version,
    summary: {
      brain: manifest.driver,
      set: arena.set,
      engine: manifest.engine,
      track,
      drives: results.length,
      passed: passes.filter(Boolean).length,
      ...(track === "open" ? { flagged_choices: results.reduce((sum, row) => sum + row.flagged_choices, 0) } : {}),
      cost_usd: 0,
    },
    results,
  };
  const recording = {
    format: "jev-local-recording/1",
    header: {
      driver: manifest.driver,
      engine: manifest.engine,
      manifest,
      arena,
      suite_version,
      maps: { kitsilano: fingerprint },
      behaviors: Object.fromEntries(arena.ids.map((id) => [id, { questionDriven: false, timeoutMs: null }])),
    },
    results: Object.fromEntries(
      results.map((row) => [row.challenge, { ...row, mode: "lockstep", result_sha: fingerprint }]),
    ),
    drives: {
      "door-zone": { first: [{ response: { answer: note } }] },
      "right-on-red": { second: [{ timeout: true }, { response: { failure: { message: "example failure" } } }] },
    },
  };
  return { format: "jev-submission/1", report, recording };
}
