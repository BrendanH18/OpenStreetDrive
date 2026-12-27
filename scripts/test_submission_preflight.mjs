import { fails } from "./check_support.mjs";
import assert, { assertFields } from "./safe_assert.mjs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readArtifactJson } from "./recording_artifacts.mjs";
import { checkoutGitEnvironment } from "./run_manifest.mjs";
import { submissionBundle, submissionFixture } from "./submission_test_support.mjs";

const temp = mkdtempSync(join(tmpdir(), "jev-submission-preflight-"));
const script = fileURLToPath(new URL("./driver_submission.mjs", import.meta.url));
const gitEnv = checkoutGitEnvironment();
const run = (...args) => {
  const result = spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], {
    env: { ...gitEnv, GIT_WORK_TREE: temp, GIT_DIR: join(temp, ".git") },
    encoding: "utf8",
    timeout: 30_000, // (each takes under half a second; a busy machine can hold one up for several)
  });
  if (result.error) throw result.error;
  return result;
};
const parsed = (result, status = 0) => {
  assert.equal(result.status, status, result.stderr);
  return JSON.parse(result.stdout);
};
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

try {
  const {
    fixtureRepo,
    commit: source,
    save,
  } = submissionFixture(temp, {
    checkout: "replay checkout",
    gitEnv,
    runnerError: "preflight must not execute the runner",
    message: "Create test checkout",
  });
  const bundle = submissionBundle(source, { flaggedChoices: [0, 1] });
  const { report, recording } = bundle;
  const bundlePath = save("portable.json.gz", bundle);
  const reportPath = save("report.json", report);
  const tapePath = save("tape.json.gz", recording);
  const parts = ["--report", reportPath, "--recording", tapePath];
  const checkHere = ["--checkout", fixtureRepo, "--check", "--json"];
  const digestValue = digest(readFileSync(bundlePath));
  const preview = parsed(run("preflight", "--bundle", bundlePath, "--expect-sha256", digestValue, ...checkHere));
  assertFields(preview, { format: "jev-submission-preflight/1", ready: true });
  assert.equal(preview.current.source_commit, source);
  assert.deepEqual(preview.issues, []);
  assertFields(preview.tape, { answers: 3, timeouts: 1, driver_failures: 1 });
  assertFields(preview.suite, { declared: "custom", eligible: "custom" });
  assert.ok(preview.suite.issues.some(({ path }) => path === "set"));
  assert.equal(preview.file_sha256, digestValue);
  const separate = parsed(run("preflight", ...parts, ...checkHere));
  assertFields(separate, { ready: true, file_sha256: undefined, drives: 2, passed: 1 });

  const selected = parsed(run("inspect", "--bundle", bundlePath, "--json", "--drive", "right-on-red,door-zone"));
  assert.deepEqual(
    selected.drive_details.map(({ challenge }) => challenge),
    ["right-on-red", "door-zone"],
  );
  assert.deepEqual(selected.drive_details[0].failures, ["collision"]);
  assertFields(selected.drive_details[0].tape, { timeouts: 1, driver_failures: 1 });
  assertFields(selected.drive_details[1].tape, { responses: 1, timeouts: 0 });
  fails(run("inspect", "--bundle", bundlePath, "--drive", "missing"), /No drive "missing"/);
  fails(run("inspect", "--bundle", bundlePath, "--drive", "door-zone,door-zone"), /duplicate items/);

  const packed = join(temp, "checked.json.gz");
  assert.equal(run("pack", ...parts, "--out", packed, "--check").status, 0);
  assert.deepEqual(readArtifactJson(packed), bundle);
  const forgedReport = structuredClone(report);
  forgedReport.results[0].time_s = 999;
  const forgedReportPath = save("forged-report.json", forgedReport);
  const invalidOutput = join(temp, "must-not-exist.json");
  fails(
    run("pack", "--check", "--out", invalidOutput, "--report", forgedReportPath, "--recording", tapePath),
    /door-zone\.time_s differs/,
  );
  assert.equal(existsSync(invalidOutput), false);

  const published = save("published.json", {
    format: "jev-published-submission/1",
    submitter: "fixture",
    recording_sha256: digest(readFileSync(tapePath)),
    report,
  });
  writeFileSync(`${published}.gz`, readFileSync(tapePath));
  assert.equal(parsed(run("preflight", "--bundle", published, ...checkHere)).tape_sha256_verified, true);
  fails(run("preflight", "--bundle", bundlePath, ...parts), /either --bundle/);
  fails(run("preflight", ...parts, "--expect-sha256", digestValue), /requires --bundle/);
  fails(run("preflight", "--bundle", bundlePath, "--expect-sha256", "0".repeat(64)), /File SHA-256 mismatch/);

  const withChanges = (change) => {
    const copy = structuredClone(bundle);
    change(copy);
    return save("variant.json", copy);
  };
  fails(
    run(
      "preflight",
      "--bundle",
      withChanges(({ report }) => report.results.reverse()),
      ...checkHere,
    ),
    /drive order differs/,
  );
  const reversedOrder = readArtifactJson(
    withChanges(({ report, recording }) => {
      report.results.reverse();
      recording.header.arena.ids.reverse();
    }),
  );
  const reversedParts = [
    "--report",
    save("reversed-report.json", reversedOrder.report),
    "--recording",
    save("reversed-tape.json", reversedOrder.recording),
  ];
  fails(run("pack", "--check", "--out", invalidOutput, ...reversedParts), /drive order differs/);
  assert.equal(existsSync(invalidOutput), false);
  const merged = withChanges(({ recording }) => recording.header.arena.ids.reverse());
  assert.equal(parsed(run("preflight", "--bundle", merged, ...checkHere)).ready, true);
  const mislabeled = (version) =>
    withChanges(({ report, recording }) => {
      for (const target of [
        report,
        recording.header,
        report.manifest,
        ...report.results,
        ...Object.values(recording.results),
      ]) {
        target.suite_version = version;
      }
    });
  fails(run("preflight", "--bundle", mislabeled("v2"), ...checkHere), /cannot be classified as v2: set differs/);
  fails(run("preflight", "--bundle", mislabeled("v999"), ...checkHere), /Unknown numbered suite v999/);
  fails(
    run("preflight", "--bundle", mislabeled("legacy"), ...checkHere),
    /must declare custom or a matching numbered suite/,
  );
  const legacy = readArtifactJson(mislabeled("legacy"));
  const legacyParts = [
    "--report",
    save("legacy-report.json", legacy.report),
    "--recording",
    save("legacy-tape.json", legacy.recording),
  ];
  fails(
    run("pack", "--check", "--out", invalidOutput, ...legacyParts),
    /must declare custom or a matching numbered suite/,
  );
  assert.equal(existsSync(invalidOutput), false);
  const wrongEngine = withChanges(({ report, recording }) => {
    report.manifest.engine = "node v22.0.0";
    report.summary.engine = report.manifest.engine;
    recording.header.engine = report.manifest.engine;
  });
  const runtime = parsed(run("preflight", "--bundle", wrongEngine, ...checkHere), 1);
  assert.equal(runtime.ready, false);
  assert.ok(runtime.issues.some((issue) => /Use Node v22\.0\.0/.test(issue)));
  const missingBuild = withChanges(({ report }) => {
    delete report.manifest.engine_version;
  });
  const incomplete = parsed(run("preflight", "--bundle", missingBuild, ...checkHere), 1);
  assert.equal(incomplete.ready, false);
  assert.deepEqual(incomplete.issues, ["The manifest names no V8 build."]);

  const wrongSource = withChanges(({ report }) => {
    report.manifest.source_commit = "0".repeat(40);
  });
  fails(run("verify", "--bundle", wrongSource, "--checkout", fixtureRepo, "--port", "1"), /Check out 000000/);
  writeFileSync(join(fixtureRepo, "dirty.txt"), "fixture");
  const dirty = parsed(run("preflight", "--bundle", bundlePath, ...checkHere), 1);
  assert.equal(dirty.current.source_dirty, true);
  assert.match(dirty.issues[0], /uncommitted changes in this checkout/);
  assert.equal(run("preflight", "--bundle", bundlePath, "--checkout", fixtureRepo).status, 0);
  fails(
    run("verify", "--bundle", bundlePath, "--checkout", fixtureRepo, "--port", "1"),
    /uncommitted changes in this checkout/,
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
