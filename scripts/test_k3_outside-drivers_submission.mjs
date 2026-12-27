import assert, { assertFields } from "./safe_assert.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { suiteDefinition } from "./canonical_suite.mjs";
import { fails, REPO, testCli } from "./check_support.mjs";
import { readArtifactJson, writeNewJson } from "./recording_artifacts.mjs";
import { checkoutGitEnvironment } from "./run_manifest.mjs";
import { submissionBundle, submissionFixture } from "./submission_test_support.mjs";
import {
  auditSubmissions,
  bundleDiff,
  checklist,
  decisionShares,
  failureTally,
  handleProblem,
  nearestWord,
  placement,
  privacyFindings,
  PUBLISHED_FORMAT,
  sizeProblem,
  suggestHandle,
} from "./submission_tools.mjs";

const temp = mkdtempSync(join(tmpdir(), "jev-k3-submission-"));
const repoRoot = realpathSync(REPO);
const gitEnv = checkoutGitEnvironment();
const run = (...args) => testCli("driver_submission.mjs", args, { cwd: repoRoot, baseEnv: gitEnv });
const ok = (result) => {
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return result.stdout.replace(/\n$/, "");
};
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

try {
  const { fixtureRepo, commit, save } = submissionFixture(temp, {
    checkout: "checkout",
    gitEnv,
    runnerError: "never run here",
    message: "Fixture",
  });
  const makeBundle = (options) =>
    submissionBundle(commit, {
      shares: [
        { decisions: 10, model_share: 0.8, local_share: 0.2, fallback_share: 0 },
        { decisions: 30, model_share: 0.5, local_share: 0.1, fallback_share: 0.4 },
      ],
      ...options,
    });
  const bundle = makeBundle();
  const reportPath = save("report.json", bundle.report);
  const tapePath = save("tape.json.gz", bundle.recording);

  // pack: the checksum to quote, and a plain message when the file is already there
  const bundlePath = join(temp, "bundle.json.gz");
  const packed = ok(run("pack", "--recording", tapePath, "--report", reportPath, "--out", bundlePath, "--check"));
  const bundleBytes = readFileSync(bundlePath);
  const bundleSha = digest(bundleBytes);
  assert.match(packed, /^Packed 2 drives to .*bundle\.json\.gz\.\n/);
  assert.ok(packed.includes(`SHA-256: ${bundleSha} (${bundleBytes.length} bytes)`));
  fails(
    run("pack", "--recording", tapePath, "--report", reportPath, "--out", bundlePath),
    /--out .*bundle\.json\.gz already exists \(EEXIST\): name a new file\./,
  );

  // unpack: the two parts come back as they went in
  const outDir = join(temp, "reports");
  const tapeOut = join(temp, "out-tape.json.gz");
  const reportOut = join(outDir, "out-report.json");
  const unpack = (tape, report) => run("unpack", "--bundle", bundlePath, "--recording", tape, "--report", report);
  fails(unpack(tapeOut, reportOut), /ENOENT/);
  assert.equal(existsSync(tapeOut), false);
  mkdirSync(outDir);
  assert.match(ok(unpack(tapeOut, reportOut)), /Unpacked 2 drives/);
  assert.equal(JSON.stringify(readArtifactJson(tapeOut)), JSON.stringify(bundle.recording));
  assert.equal(JSON.stringify(readArtifactJson(reportOut)), JSON.stringify(bundle.report));
  for (const existing of [tapeOut, reportOut]) {
    const before = Buffer.from("pre-existing output");
    writeFileSync(existing, before);
    const other = join(temp, "other.json");
    fails(existing === tapeOut ? unpack(existing, other) : unpack(other, existing), /already exists \(EEXIST\)/);
    assert.ok(readFileSync(existing).equals(before));
    assert.equal(existsSync(other), false);
  }
  fails(unpack("x.json", "x.json"), /need different files/);
  fails(run("unpack", "--bundle", bundlePath), /unpack needs --recording/);

  // inspect --failures and --shares
  const basic = JSON.parse(ok(run("inspect", "--bundle", bundlePath, "--json", "--expect-sha256", bundleSha)));
  assert.equal("failed_drives" in basic, false);
  assert.equal("decision_shares" in basic, false);
  const inspected = JSON.parse(ok(run("inspect", "--bundle", bundlePath, "--json", "--failures", "--shares")));
  assert.equal(
    JSON.stringify(inspected.failed_drives),
    '[{"id":"right-on-red","map":"kitsilano","failures":["collision"]}]',
  );
  assert.equal(JSON.stringify(inspected.failure_tally), '[{"reason":"collision","drives":1}]');
  assert.equal(
    JSON.stringify(inspected.decision_shares),
    '{"drives_reporting":2,"drives_silent":0,"decisions":40,"model_share":0.575,"local_share":0.125,"fallback_share":0.3}',
  );
  const inspectText = ok(run("inspect", "--bundle", bundlePath, "--failures", "--shares"));
  assert.match(inspectText, /^Failed right-on-red \(kitsilano\): collision$/m);
  assert.match(inspectText, /^Failure reasons: collision ×1$/m);
  assert.match(inspectText, /^Decisions: 40 over 2 drives; the driver 57\.5%, local 12\.5%, Rules fallback 30\.0%\.$/m);
  assert.equal(decisionShares([{ pass: true }]).model_share, null);
  assert.equal(decisionShares([{ decisions: 4, model_share: 1 }, { pass: true }]).drives_silent, 1);
  const tally = failureTally([
    { pass: false, failures: ["red_light", "collision", "collision"] },
    { pass: false, failures: ["collision", "off_road"] },
    { pass: true, failures: ["collision"] },
  ]);
  assert.equal(
    tally.map(({ reason, drives }) => `${reason}=${drives}`).join(" "),
    "collision=2 off_road=1 red_light=1",
  );

  // size: what publishing adds, against a budget
  const sized = JSON.parse(ok(run("size", "--bundle", bundlePath, "--json")));
  assertFields(sized, { format: "jev-submission-size/1", budget_kib: 1024 });
  assert.equal(sized.drives.map((drive) => drive.id).join(","), "right-on-red,door-zone");
  assert.equal(sized.drives[0].answers, 2);
  assert.equal(sized.estimated, true);
  const sizeText = ok(run("size", "--bundle", bundlePath));
  assert.match(sizeText, /^Publishing adds [\d.]+ KiB to the repository \(budget 1024 KiB\):\n {2}tape /);
  assert.match(sizeText, /report .*estimate using a placeholder handle/);
  const bulky = makeBundle({ note: { text: Array.from({ length: 400 }, (_, i) => digest(String(i))).join("") } });
  const bulkyPath = save("bulky.json.gz", bulky);
  const over = run("size", "--bundle", bulkyPath, "--max-kib", "4", "--check");
  assert.equal(over.status, 1, over.stdout);
  assert.match(over.stdout, /over the 4 KiB budget; the largest drive is door-zone\./);
  assert.equal(run("size", "--bundle", bulkyPath, "--max-kib", "4").status, 0);
  assert.equal(run("size", "--bundle", bulkyPath, "--check").status, 0);
  fails(run("size", "--bundle", bundlePath, "--max-kib", "0"), /--max-kib must be a whole number of KiB above 0/);
  const atLimit = { total_bytes: 1024, total_kib: 1, drives: [] };
  assert.equal(sizeProblem(atLimit, 1), null);
  assert.match(sizeProblem({ ...atLimit, total_bytes: 1025 }, 1), /over the 1 KiB budget/);
  assert.throws(() => sizeProblem(atLimit, -1), /above 0/);

  // summary: a card for a pull request
  const card = ok(run("summary", "--bundle", bundlePath, "--submitter", "driving-team"));
  for (const line of [
    "### Submission: test-driver",
    "| Submitter | @driving-team |",
    "| Track | open |",
    "| Suite | custom (leaderboard: Custom runs) |",
    "| Drives passed | 1 of 2 |",
    `| Bundle SHA-256 | \`${bundleSha}\` |`,
    `| Source | \`${commit}\` |`,
    "| right-on-red | collision |",
  ]) {
    assert.ok(card.includes(line), line);
  }
  assert.match(card, /\| Repository growth \| [\d.]+ KiB \(budget 1024 KiB\) \|/);
  const portableCard = ok(run("summary", "--bundle", bundlePath));
  assert.equal(portableCard.includes("Submitter"), false);
  assert.match(portableCard, /Repository growth .* KiB estimated/);
  const cardPath = join(temp, "card.md");
  assert.match(ok(run("summary", "--bundle", bundlePath, "--out", cardPath)), /Summary written/);
  assert.match(readFileSync(cardPath, "utf8"), /^### Submission: test-driver\n/);
  fails(run("summary", "--bundle", bundlePath, "--out", cardPath), /already exists \(EEXIST\)/);
  fails(run("summary", "--bundle", bundlePath, "--out", join(temp, "card.txt")), /must end in \.md/);
  fails(run("summary", "--bundle", bundlePath, "--submitter", "@Driving Team"), /\(for example, driving-team\)/);
  const allPassPath = save("all-pass.json.gz", makeBundle({ passes: [true, true] }));
  assert.match(ok(run("summary", "--bundle", allPassPath)), /Every drive passed\./);

  // diff: what moved between two bundles
  const diff = (after, ...flags) => run("diff", "--bundle", bundlePath, "--against", after, ...flags);
  const afterPath = save("after.json.gz", makeBundle({ passes: [false, true] }));
  const moved = JSON.parse(ok(diff(afterPath, "--json")));
  assert.equal(moved.format, "jev-submission-diff/1");
  assert.equal(moved.regressions.join(","), "door-zone");
  assert.equal(moved.fixes.join(","), "right-on-red");
  assertFields(moved, { unchanged: 0, comparable: true });
  const regression = diff(afterPath, "--check");
  assert.equal(regression.status, 1, regression.stderr);
  assert.match(regression.stdout, /^ {2}door-zone: PASS -> FAIL \(collision\)$/m);
  assert.match(regression.stdout, /1 regressions, 1 fixes\.\n$/);
  const same = ok(diff(bundlePath, "--check"));
  assert.match(same, /Passed 1 before and 1 after; 2 drives unchanged\.\n0 regressions, 0 fixes\./);
  ok(diff(allPassPath, "--check"));
  const reason = makeBundle();
  for (const row of [reason.report.results[1], reason.recording.results["right-on-red"]]) row.failures = ["red_light"];
  assert.match(
    ok(diff(save("reason.json", reason), "--check")),
    /right-on-red: FAIL \(collision\) -> FAIL \(red_light\)\n0 regressions, 0 fixes\./,
  );
  const guarded = makeBundle({ track: "guarded" });
  const crossTrack = bundleDiff(bundle, guarded);
  assert.equal(crossTrack.comparable, false);
  assert.equal(crossTrack.manifest.map((entry) => entry.field).join(","), "track");
  for (const [i, id] of bundle.recording.header.arena.ids.entries()) {
    const shorter = makeBundle();
    const { report, recording } = shorter;
    report.results.splice(i, 1);
    report.summary.drives = 1;
    report.summary.passed = Number(report.results[0].pass);
    recording.header.arena.ids.splice(i, 1);
    for (const rows of [recording.results, recording.drives, recording.header.behaviors, report.manifest.suite.drives])
      Reflect.deleteProperty(rows, id);
    const removed = diff(save("shorter.json", shorter), "--check", "--json");
    assert.equal(removed.status, id === "door-zone" ? 1 : 0, removed.stderr);
    assert.deepEqual(JSON.parse(removed.stdout).removed, [id]);
    assert.equal(bundleDiff(shorter, bundle).added.join(","), id);
  }
  fails(run("diff", "--bundle", bundlePath), /diff needs --against/);

  // checklist: every item a maintainer looks at
  const list = JSON.parse(ok(run("checklist", "--bundle", bundlePath, "--checkout", fixtureRepo, "--json", "--check")));
  assertFields(list, { format: "jev-submission-checklist/1", ready: true });
  assert.equal(
    list.items.map((item) => `${item.name}=${item.status}`).join(" "),
    "clean-source=pass finished=pass lockstep=pass suite=note own-decisions=pass size=pass privacy=pass replay-here=pass",
  );
  assert.match(list.items[3].detail, /^listed under Custom runs \(set/);
  assert.equal(list.placement.section, "Custom runs");
  assert.match(list.items.find((item) => item.name === "size").detail, /\(estimate\)/);
  const here = ok(run("checklist", "--bundle", bundlePath));
  assert.match(here, /^\[~\] replay-here: this checkout or runtime differs \(source_commit/m);
  assert.match(here, /^\[x\] clean-source: recorded on commit /m);
  assert.match(here, /Ready to verify and send\.$/);
  const dirtyPath = save("dirty.json.gz", makeBundle({ dirty: true, note: { contact: "driver@example.org" } }));
  const notReady = run("checklist", "--bundle", dirtyPath, "--check");
  assert.equal(notReady.status, 1, notReady.stdout);
  assert.match(notReady.stdout, /^\[ \] clean-source: record on a clean checkout/m);
  assert.match(
    notReady.stdout,
    /^\[ \] privacy: found email at recording\.drives\.door-zone\.first\[0\]\.response\.answer\.contact$/m,
  );
  assert.match(notReady.stdout, /Not ready: fix the unticked items first\.\n$/);
  assert.equal(run("checklist", "--bundle", dirtyPath).status, 0);
  const mostlyRules = structuredClone(bundle);
  for (const row of mostlyRules.report.results)
    Object.assign(row, { model_share: 0.1, local_share: 0, fallback_share: 0.9 });
  assert.match(
    checklist(mostlyRules).items.find((item) => item.name === "own-decisions").detail,
    /Rules made 90\.0% of the decisions/,
  );
  assert.equal(checklist(bundle, { maxKib: 0.001 }).ready, false);
  const expectFailedItem = (input, name) => {
    const checked = run("checklist", "--bundle", save("invalid.json", input), "--check", "--json");
    assert.equal(checked.status, 1, checked.stderr || checked.stdout);
    const { ready, items } = JSON.parse(checked.stdout);
    assert.equal(ready, false);
    const failed = items.filter((item) => item.status === "fail");
    assert.equal(failed.map((item) => item.name).join(","), name);
  };
  const saved = bundle.recording.results;
  const door = saved["door-zone"];
  for (const results of [
    undefined,
    { "door-zone": door },
    { "door-zone": door, other: saved["right-on-red"] },
    { ...saved, other: door },
    { ...saved, "door-zone": { ...door, mode: undefined } },
  ]) {
    expectFailedItem({ ...bundle, recording: { ...bundle.recording, results } }, "lockstep");
  }
  const realtime = structuredClone(bundle);
  realtime.recording.results["door-zone"].mode = "realtime";
  assert.match(checklist(realtime).items[2].detail, /not recorded in lockstep: door-zone/);

  // placement: a complete numbered suite ranks; anything else is a custom run
  for (const suite_version of ["v5", "v999"]) expectFailedItem(makeBundle({ suite_version }), "suite");
  const v2 = suiteDefinition("v2");
  const v2Report = {
    suite_version: "v2",
    manifest: {
      suite: { kind: "arena", set: "all", drives: v2.arena.drives },
      maps: Object.fromEntries(Object.entries(v2.maps).map(([id, sha]) => [id, { fingerprint: sha }])),
    },
    results: Object.entries(v2.arena.drives).map(([challenge, drive]) => ({ challenge, ...drive, pass: true })),
  };
  assert.equal(
    JSON.stringify(placement(v2Report)),
    '{"section":"suite v2","ranked":true,"declared":"v2","eligible":"v2","why":[]}',
  );
  const partial = { ...v2Report, results: v2Report.results.slice(1) };
  assert.equal(placement(partial).section, "Custom runs");
  assert.equal(placement(partial).why.length, 1);
  assert.equal(placement(bundle.report).ranked, false);

  // privacy: what should not leave the machine
  const finds = privacyFindings({
    a: `sk-${"x9".repeat(15)}`,
    b: ["/home/alex/agents/mine.mjs"],
    c: { d: "write to someone@example.com" },
    e: "C:\\Users\\Sam\\agent.mjs",
    f: "Bearer abcdefghijklmnopqrstuvwxyz0123",
    g: "nothing here, and an @handle is fine",
  });
  assert.equal(
    finds.map((f) => `${f.kind}@${f.path}`).join(" "),
    "api-key@a home-path@b[0] email@c.d home-path@e bearer-token@f",
  );
  assert.equal(finds[0].sample, "sk-x9x9x…");
  assert.equal(privacyFindings(["a@b.co", "c@d.co", "e@f.co"], { limit: 2 }).length, 2);
  assert.equal(privacyFindings(bundle).length, 0);

  // Use publish's writer in a temporary folder to measure what size and --dry-run predict.
  const store = join(temp, "submissions");
  const day = join(store, "2026-11-23");
  mkdirSync(day, { recursive: true });
  const publishAs = (name, { recording, report }, overrides = {}) => {
    const path = join(day, name);
    const tape = writeNewJson(`${path}.gz`, recording);
    writeNewJson(
      path,
      { format: PUBLISHED_FORMAT, submitter: "driving-team", recording_sha256: digest(tape), report, ...overrides },
      1,
    );
    return path;
  };
  const first = publishAs("my-driver-open.json", bundle);

  // publish --dry-run: every check before the replay, and nothing written
  const target = "data/submissions/2026-12-03/k3-dry-run.json";
  const dry = ok(run("publish", "--bundle", bundlePath, "--submitter", "driving-team", "--out", target, "--dry-run"));
  assert.match(dry, /^Dry run: nothing written and no replay run\.\nWould write /);
  assert.ok(dry.includes(`${target} (${readFileSync(first).length} bytes)\n`), dry);
  assert.ok(dry.includes(`${target}.gz (${readFileSync(`${first}.gz`).length} bytes) for @driving-team.`), dry);
  assert.match(dry, /replays all 2 drives first/);
  assert.equal(existsSync(join(repoRoot, "data", "submissions", "2026-12-03")), false);
  fails(
    run("publish", "--bundle", dirtyPath, "--submitter", "driving-team", "--out", target, "--dry-run"),
    /must name a clean source commit/,
  );
  fails(
    run("publish", "--bundle", bundlePath, "--submitter", "driving-team", "--out", "pilot.json", "--dry-run"),
    /under data\/submissions\/YYYY-MM-DD/,
  );
  fails(
    run("publish", "--bundle", bundlePath, "--submitter", "@Driving Team", "--out", target, "--dry-run"),
    /Use a submitter handle with 1–39 lowercase letters, digits, hyphens or underscores \(for example, driving-team\)\./,
  );

  // handles
  for (const [given, suggestion] of [
    ["@Driving Team", "driving-team"],
    ["  Mixed_Case-7 ", "mixed_case-7"],
    ["--x--", "x"],
    ["@@@", null],
    ["ok-handle", "ok-handle"],
  ]) {
    assert.equal(suggestHandle(given), suggestion);
  }
  assert.equal(handleProblem("ok-handle"), null);
  assert.match(handleProblem("@@@"), /underscores\.$/);

  // audit: the published submissions, without replaying them
  const cleanAudit = JSON.parse(ok(run("audit", "--dir", store, "--json")));
  assert.equal(cleanAudit.format, "jev-submission-audit/1");
  assert.equal(cleanAudit.findings.length, 0);
  assert.equal(
    JSON.stringify(cleanAudit.submissions),
    '[{"file":"2026-11-23/my-driver-open.json","date":"2026-11-23","submitter":"driving-team","driver":"test-driver","track":"open","suite_version":"custom","drives":2,"passed":1,"tape_verified":true}]',
  );
  assert.match(ok(run("audit", "--dir", store)), /tape verified\n1 published submissions, 0 problems\.$/);
  // The same driver, track and suite on the same day, with the longest allowed handle.
  const submitter = "a".repeat(39);
  const published = publishAs("again.json", bundle, { submitter });
  const actual = JSON.parse(ok(run("size", "--bundle", published, "--json")));
  const reportBytes = readFileSync(published).length;
  const tapeBytes = readFileSync(`${published}.gz`).length;
  assertFields(actual, { estimated: false, report_bytes: reportBytes, tape_gz_bytes: tapeBytes });
  assert.equal(actual.total_bytes, reportBytes + tapeBytes);
  const estimateBytes = reportBytes - submitter.length + "submitter".length;
  assertFields(sized, { report_bytes: estimateBytes, tape_gz_bytes: tapeBytes });
  assert.equal(sized.total_bytes, estimateBytes + tapeBytes);
  const publishedCard = ok(run("summary", "--bundle", published));
  assert.ok(publishedCard.includes(`| Submitter | @${submitter} |`));
  assert.ok(publishedCard.includes(`| Repository growth | ${actual.total_kib} KiB (budget 1024 KiB) |`));
  const publishedList = ok(run("checklist", "--bundle", published)).split("\n");
  assert.ok(publishedList.includes(`[x] size: adds ${actual.total_kib} KiB of 1024 KiB allowed`));
  publishAs("forged.json", guarded, { recording_sha256: "0".repeat(64) });
  publishAs("shouty.json", makeBundle({ track: "guarded", passes: [true, true] }), { submitter: "Driving Team" });
  writeNewJson(join(day, "orphan.json.gz"), {});
  writeFileSync(join(day, "notes.txt"), "x");
  writeFileSync(join(day, "other.json"), JSON.stringify({ format: "something-else" }));
  writeFileSync(
    join(day, "lonely.json"),
    JSON.stringify({ format: PUBLISHED_FORMAT, submitter: "a", report: bundle.report }),
  );
  mkdirSync(join(store, "2026-02-30"));
  mkdirSync(join(store, "2026-13-01"));
  writeFileSync(join(store, "stray.json"), "{}");
  const messy = run("audit", "--dir", store);
  assert.equal(messy.status, 1, messy.stderr);
  const audit = run("audit", "--dir", store, "--json");
  assert.equal(audit.status, 1, audit.stderr);
  const { findings, submissions } = JSON.parse(audit.stdout);
  const problems = new Set(findings.map(({ file, message }) => `PROBLEM ${file}: ${message}`));
  for (const line of [
    "PROBLEM 2026-02-30: the folder is not a calendar date (YYYY-MM-DD)",
    "PROBLEM 2026-13-01: the folder is not a calendar date (YYYY-MM-DD)",
    "PROBLEM stray.json: expected only dated folders here",
    "PROBLEM 2026-11-23/orphan.json.gz: a tape with no report beside it",
    "PROBLEM 2026-11-23/notes.txt: not a report (.json) or a tape (.json.gz)",
    "PROBLEM 2026-11-23/other.json: expected the format jev-published-submission/1",
    "PROBLEM 2026-11-23/lonely.json: its tape lonely.json.gz is missing",
    "PROBLEM 2026-11-23/shouty.json: the submitter handle is not valid",
    "PROBLEM 2026-11-23/my-driver-open.json: repeats again.json (test-driver/open/custom) on the same day",
  ]) {
    assert.ok(messy.stdout.includes(line), line);
    assert.ok(problems.has(line), line);
  }
  assert.match(
    messy.stdout,
    /PROBLEM 2026-11-23\/forged\.json: the tape's SHA-256 is [0-9a-f]{64}, not the 0{64} the report names/,
  );
  assert.equal(submissions.find((entry) => entry.file.endsWith("forged.json")).tape_verified, false);
  assert.match(ok(run("audit", "--dir", join(temp, "nowhere"))), /^0 published submissions, 0 problems\.$/m);
  assert.throws(() => auditSubmissions(reportPath), /is not a folder/);
  ok(run("audit")); // this checkout's own data/submissions, if any, is sound

  // doctor: the machine, before recording or verifying
  const node22 = process.versions.node.startsWith("22.");
  const healthy = run("doctor", "--checkout", fixtureRepo, "--json");
  const doctor = JSON.parse(healthy.stdout);
  assert.equal(doctor.format, "jev-submission-doctor/1");
  assert.equal(doctor.items.map((item) => item.name).join(","), "node,checkout,runner");
  assert.deepEqual(
    doctor.items.map((item) => item.ok),
    [node22, true, true],
  );
  assert.equal(doctor.items[1].detail, `clean at ${commit.slice(0, 12)}`);
  assert.equal(doctor.ok, node22);
  assert.equal(healthy.status, node22 ? 0 : 1, healthy.stderr);
  writeFileSync(join(fixtureRepo, "untracked.txt"), "x");
  const unclean = run("doctor", "--checkout", fixtureRepo, "--port", "1");
  assert.equal(unclean.status, 1);
  assert.match(unclean.stdout, /^FIX {2}checkout: .* has uncommitted or untracked files/m);
  assert.match(unclean.stdout, /^FIX {2}server: Cannot reach the Jev server at http:\/\/127\.0\.0\.1:1\/bench/m);
  assert.match(unclean.stdout, /Fix the items marked FIX first\.\n$/);
  const bare = run("doctor", "--checkout", temp);
  assert.equal(bare.status, 1);
  assert.match(bare.stdout, /^FIX {2}checkout: .* is not the top of a git checkout$/m);
  assert.match(bare.stdout, /^FIX {2}runner: no Arena runner at /m);

  // Commands: a near miss is named, and each command has its own help
  fails(
    run("verfy", "--bundle", bundlePath),
    /^Submission could not be processed: Unknown command "verfy": did you mean verify\?\nUsage: /,
  );
  fails(run("zzzzzz"), /Unknown command "zzzzzz"\.\nUsage: /);
  assert.equal(nearestWord("chekclist", ["checklist", "size"]), "checklist");
  assert.equal(nearestWord("zzzzzz", ["checklist", "size"]), null);
  const usage = ok(run("help"));
  assert.equal(usage, ok(run("--help")));
  for (const command of [
    "pack",
    "unpack",
    "inspect",
    "checklist",
    "size",
    "summary",
    "diff",
    "preflight",
    "verify",
    "publish",
    "audit",
    "doctor",
  ])
    assert.match(usage, new RegExp(`^  ${command}(?: |$)`, "m"), command);
  const sizeHelp = ok(run("help", "size"));
  assert.equal(sizeHelp.trim().split("\n").length, 2);
  assert.match(sizeHelp, /^Usage: .*\n {2}size --bundle /);
  assert.equal(ok(run("size", "--help")), sizeHelp);
  assert.equal(ok(run("help", "preflight")).trim().split("\n").length, 3);
  fails(run("help", "sise"), /Unknown command "sise": did you mean size\?/);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
process.exit(0);
