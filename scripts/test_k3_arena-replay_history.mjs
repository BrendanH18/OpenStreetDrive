import assert, { assertFields } from "./safe_assert.mjs";
import { FakeIndexedDB } from "./k3_arena_replay_fake_idb.mjs";
import { testAsync as test } from "./named_checks.mjs";
import { at, local, result, times } from "./arena_history_fixtures.mjs";
import { MAX_ARENA_ATTEMPTS } from "../static/js/lab/arena-plan.js";
import {
  HISTORY_ENGINE_VERSION,
  MAX_IMPORT_BYTES,
  MAX_LABEL_LENGTH,
  MAX_SAVED_BYTES,
  MAX_SAVED_RUNS,
  cleanLabel,
  compareResult,
  openEvaluationHistory,
  resultProblem,
  validateEvaluation,
} from "../static/js/lab/history.js";
import {
  BUNDLE_SCHEMA,
  bytesText,
  evaluationBundle,
  evaluationsOf,
  findSavedCopy,
  gzipJson,
  mergeEvaluations,
  passRateTrend,
  persistenceText,
  readEvaluationFile,
  requestPersistence,
  runStaleness,
  subsetEvaluation,
  suggestBaseline,
  trendText,
  usageText,
  usageWarning,
  verdictFlips,
} from "../static/js/lab/arena-history-tools.js";
import { comparableAttempts, estimatePlanSeconds, savedRunSummary } from "../static/js/lab/arena-insights.js";
import { sharedDrives } from "../static/js/lab/arena-view.js";

const failed = (extra = {}) => ({
  ...result,
  arrived: false,
  pass: false,
  failures: ["timeout"],
  report: { ...result.report, status: "timeout", qualified: false },
  ...extra,
});
const stores = [
  ["localStorage", () => openEvaluationHistory({ storage: local() })],
  ["indexedDB", () => openEvaluationHistory({ indexedDB: new FakeIndexedDB(), storage: local() })],
];

await test("a name is one trimmed line of at most 80 characters, and an empty one is no name", () => {
  assert.equal(cleanLabel("  before   the\n fix "), "before the fix");
  assert.equal(cleanLabel("   "), null);
  assert.equal(cleanLabel(undefined), null);
  assert.equal(cleanLabel("x".repeat(MAX_LABEL_LENGTH)).length, 80);
  assert.throws(() => cleanLabel("x".repeat(MAX_LABEL_LENGTH + 1)), /at most 80/);
  assert.throws(() => cleanLabel(7), /must be text/);
  assert.equal(validateEvaluation(at(1, { label: " baseline " })).label, "baseline");
  assert.equal("label" in validateEvaluation(at(1)), false);
  assert.throws(() => validateEvaluation(at(1, { label: { a: 1 } })), /must be text/);
});

await test("an invalid result is named by its attempt number and its first bad field", () => {
  assert.equal(resultProblem(result), null);
  assert.equal(resultProblem({ ...result, seed: 1.5 }), "seed");
  assert.equal(resultProblem({ ...result, report: { ...result.report, score: 140 } }), "report.score");
  assert.equal(resultProblem(null), "not an object");
  assert.throws(
    () => validateEvaluation(at(1, { results: [result, { ...result, challenge: "b", hard_brakes: -1 }] })),
    /invalid evaluation result at attempt 2 \(hard_brakes\)\.$/,
  );
});

for (const [kind, open] of stores) {
  await test(`${kind}: a saved run can be named, renamed and un-named in place`, async () => {
    const history = await open();
    assert.equal(history.kind, kind);
    for (const m of [1, 2, 3]) await history.save(at(m));
    let runs = await history.list();
    runs = await history.rename(runs[1], "  before the   fix ");
    assert.deepEqual(times(runs), times([at(3), at(2), at(1)]));
    assert.deepEqual(
      runs.map((run) => run.label ?? null),
      [null, "before the fix", null],
    );
    runs = await history.rename(runs[1], "after");
    assert.equal(runs[1].label, "after");
    await assert.rejects(() => history.rename(runs[1], "x".repeat(81)), /at most 80/);
    assert.equal((await history.list())[1].label, "after");
    runs = await history.rename((await history.list())[1], "");
    assert.equal("label" in runs[1], false);
    await assert.rejects(() => history.rename(at(40), "ghost"), /no longer saved/);
  });

  await test(`${kind}: usage counts runs and bytes against the limits, and clear removes every run`, async () => {
    const history = await open();
    const empty = await history.usage();
    assert.deepEqual([empty.kind, empty.runs, empty.bytes], [kind, 0, 0]);
    for (const m of [1, 2]) await history.save(at(m));
    const usage = await history.usage();
    assert.equal(usage.runs, 2);
    assert.equal(usage.bytes > 1000, true);
    assert.equal(usage.limit_runs, history.limit);
    assert.equal(usage.limit_bytes > usage.bytes, true);
    assert.match(usageText(usage), /^2 of \d+ evaluations saved · \d+ KB of [\d.]+ MB · in this browser's/);
    assert.deepEqual(await history.clear(), []);
    assert.deepEqual(await history.list(), []);
    assert.equal((await history.usage()).runs, 0);
    // (the history still saves after a clear)
    await history.save(at(9));
    assert.deepEqual(times(await history.list()), times([at(9)]));
  });
}

await test("a bundle holds every run and reads back; a plain export reads as one run", async () => {
  const whole = { b: at(2, { label: "b" }), a: at(1) };
  const { count, blob } = await evaluationBundle(
    ["b", "deleted since", "a"],
    async (line) => whole[line] ?? null,
    "2026-10-04T00:00:00.000Z",
  );
  assert.equal(count, 2);
  const bundle = await readEvaluationFile(blob);
  assert.equal(JSON.stringify(Object.keys(bundle)), JSON.stringify(["schema", "exported_at", "runs"]));
  assertFields(bundle, { schema: BUNDLE_SCHEMA, exported_at: "2026-10-04T00:00:00.000Z" });
  const back = evaluationsOf(bundle);
  assert.deepEqual(times(back), times([at(2), at(1)]));
  assert.equal(back[0].label, "b");
  assert.deepEqual(times(evaluationsOf(at(5))), times([at(5)]));
  assert.throws(() => evaluationsOf({ schema: BUNDLE_SCHEMA, runs: [] }), /holds no evaluations/);
  assert.throws(
    () => evaluationsOf({ schema: BUNDLE_SCHEMA, runs: [at(1), { ...at(2), created_at: "never" }] }),
    /^Error: Evaluation 2 of the bundle: /,
  );
  assert.throws(
    () => evaluationsOf({ schema: BUNDLE_SCHEMA, runs: Array.from({ length: MAX_SAVED_RUNS + 1 }, (_, m) => at(m)) }),
    /at most 20 evaluations/,
  );
  assert.throws(() => evaluationsOf({ schema: "something-else" }), /Choose a Jev agent evaluation/);
});

const labelled = (run, suite_version) => ({
  ...run,
  suite_version,
  results: run.results.map((r) => ({ ...r, suite_version })),
});

await test("a full legacy history fits the import limit after adding suite labels and the bundle wrapper", async () => {
  // Scale the saved bytes down, keeping the maximum number of runs and attempts.
  const payload = "x".repeat(6_000);
  const sized = (m) => {
    const run = at(m);
    run.results = Array.from({ length: MAX_ARENA_ATTEMPTS }, (_, i) => ({
      ...result,
      incidentally: `${payload}:${run.created_at}:${i}`,
    }));
    return run;
  };
  const maxBytes = MAX_SAVED_RUNS * new Blob([JSON.stringify(sized(1))]).size;
  const history = await openEvaluationHistory({ indexedDB: new FakeIndexedDB(), storage: local(), maxBytes });
  for (let m = 1; m <= MAX_SAVED_RUNS; m++) await history.save(sized(m));
  const { count, blob } = await evaluationBundle(await history.list(), async (line) =>
    labelled(await history.read(line), "legacy"),
  );
  assert.equal(count, MAX_SAVED_RUNS);
  assert.equal(blob.size > 32 * 1024 * 1024, true);
  const { bytes } = await history.usage();
  assert.equal(bytes, maxBytes);
  const overhead = blob.size - bytes;
  const labelBytes = MAX_SAVED_RUNS * (MAX_ARENA_ATTEMPTS + 1) * ',"suite_version":"legacy"'.length;
  assert.ok(overhead > labelBytes && overhead - labelBytes < 1000);
  assert.ok(overhead <= MAX_IMPORT_BYTES - MAX_SAVED_BYTES);
  const back = evaluationsOf(await readEvaluationFile(blob));
  assert.deepEqual(
    times(back),
    Array.from({ length: MAX_SAVED_RUNS }, (_, i) => at(MAX_SAVED_RUNS - i).created_at),
  );
  for (const run of back) {
    assert.equal(run.results.length, MAX_ARENA_ATTEMPTS);
    assert.ok(run.results.every((r, i) => r.incidentally === `${payload}:${run.created_at}:${i}`));
  }
});

await test("a compressed export is told by its bytes, expands within the limit and reads back", async () => {
  const blob = await gzipJson(at(3, { label: "zipped" }));
  assert.equal(blob.type, "application/gzip");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual([bytes[0], bytes[1]], [0x1f, 0x8b]);
  const read = await readEvaluationFile(new Blob([bytes]));
  assert.equal(validateEvaluation(read).label, "zipped");
  const plain = new Blob([JSON.stringify(at(4))]);
  assert.equal((await readEvaluationFile(plain, plain.size)).created_at, at(4).created_at);
  await assert.rejects(() => readEvaluationFile(plain, plain.size - 1), /no larger than/);
  await assert.rejects(() => readEvaluationFile(new Blob(["{nope"])), /not JSON/);
  await assert.rejects(() => readEvaluationFile(new Blob([bytes.slice(0, 30)])), /damaged/);
  await assert.rejects(() => readEvaluationFile(new Blob([bytes]), 10), /no larger than/);
  // (a small file that expands past the limit is refused while it expands)
  const bomb = await gzipJson({ text: "a".repeat(200_000) });
  assert.equal(bomb.size < 2000, true);
  await assert.rejects(() => readEvaluationFile(bomb, 4096), /expands to more than/);
});

await test("a copy already saved is found whatever it has since been named", () => {
  const saved = [at(3), at(2, { label: "named later" }), at(1)];
  assert.equal(findSavedCopy(saved, at(2)), 1);
  assert.equal(findSavedCopy(saved, at(3, { label: "x" })), 0);
  assert.equal(findSavedCopy(saved, at(7)), -1);
  assert.equal(findSavedCopy(saved, at(2, { results: [failed()] })), -1);
  // (whole runs are turned into text only when their times match)
  const costly = { ...at(3), toJSON: () => assert.fail("compared as text") };
  assert.equal(findSavedCopy([costly, at(1)], at(2)), -1);
});

const two = (m, rulesPass, cautiousPass, extra = {}) =>
  at(m, {
    results: [
      rulesPass ? result : failed(),
      cautiousPass ? { ...result, brain: "cautious" } : failed({ brain: "cautious" }),
    ],
    ...extra,
  });

await test("the trend lists each agent's passes run by run, oldest first", () => {
  const trend = passRateTrend([two(3, true, true), two(1, false, true), two(2, true, false)]);
  assert.deepEqual(
    trend.map(({ brain, points }) => [brain, trendText(points)]),
    [
      ["rules", "0/1 → 1/1 → 1/1"],
      ["cautious", "1/1 → 0/1 → 1/1"],
    ],
  );
  const long = Array.from({ length: 10 }, (_, i) => ({ passed: i, total: 10 }));
  assert.equal(trendText(long), "… → 2/10 → 3/10 → 4/10 → 5/10 → 6/10 → 7/10 → 8/10 → 9/10");
  // (a stopped attempt is not a verdict)
  assert.deepEqual(
    passRateTrend([
      at(1, {
        status: "stopped",
        results: [{ ...failed(), stopped: true, report: { ...result.report, status: "stopped", qualified: false } }],
      }),
    ]),
    [],
  );
});

await test("changed verdicts are found between runs under the same conditions only", () => {
  const flips = verdictFlips([two(3, true, true), two(1, false, true), two(2, true, false)]);
  assert.deepEqual(
    flips.map((flip) => [flip.brain, flip.from.pass, flip.to.pass, flip.to.created_at]),
    [
      ["cautious", false, true, at(3).created_at],
      ["cautious", true, false, at(2).created_at],
      ["rules", false, true, at(2).created_at],
    ],
  );
  assert.deepEqual(flips[1].to.failures, ["timeout"]);
  // (another seed is another drive: no flip)
  assert.deepEqual(verdictFlips([at(1), at(2, { results: [failed({ seed: 7 })] })]), []);
});

await test("the suggested baseline shares the most attempts, the newest of equals, never the run itself", () => {
  const run = two(9, true, true);
  const saved = [
    run,
    at(5),
    two(4, true, false),
    two(3, false, false),
    at(2, { results: [{ ...result, mode: "realtime" }] }),
  ];
  assert.equal(suggestBaseline(run, saved), 2);
  assert.equal(suggestBaseline(run, [saved[3], saved[2]]), 1);
  assert.equal(suggestBaseline(run, [run]), -1);
  assert.equal(suggestBaseline(run, [run, saved[4]]), -1);
  assert.equal(suggestBaseline(null, saved), -1);
  // (a saved copy of the run shown is not its own baseline)
  assert.equal(suggestBaseline(run, [JSON.parse(JSON.stringify(run)), at(5)]), 1);
});

await test("the saved list, trend, estimate and suggestions read the same from outlines as from whole runs", async () => {
  const slow = { ...result, wall_ms: 900, hard_brakes: 4, cost_usd: 0.25, latency_p50_ms: 210 };
  const runs = [
    two(1, true, true, { label: "first" }),
    two(2, false, true),
    at(3, { results: [slow, { ...slow, brain: "cautious", collisions: 2 }, { ...slow, challenge: "four-way-stop" }] }),
    at(4, {
      results: [
        { ...slow, track: "open", flagged_choices: 3, flagged_by_check: { yield: 3 } },
        failed({ off_road_s: 2.5 }),
      ],
    }),
    at(5, { results: [{ ...slow, mode: "realtime", simulation_error: undefined }] }),
  ].map(validateEvaluation);
  const history = await openEvaluationHistory({ indexedDB: new FakeIndexedDB(), storage: local() });
  for (const run of runs) await history.save(run);
  const whole = runs.toReversed(),
    listed = await history.list();
  const plan = {
    mode: "lockstep",
    track: "guarded",
    attempts: [
      ["door-zone", "rules"],
      ["door-zone", "cautious"],
      ["four-way-stop", "rules"],
      ["four-way-stop", "cautious"],
    ],
  };
  const read = (saved) => ({
    summaries: saved.map((run) => savedRunSummary(run)),
    trend: passRateTrend(saved),
    flips: verdictFlips(saved),
    estimate: estimatePlanSeconds(plan, saved),
    comparable: saved.map((run) => comparableAttempts(plan, run)),
    shared: whole.map((run) => saved.map((other) => sharedDrives(run, other))),
    suggested: saved.map((run) => suggestBaseline(run, saved)),
    copies: whole.map((run) => findSavedCopy(saved, run)),
  });
  const expected = read(whole);
  assert.equal(JSON.stringify(read(listed)), JSON.stringify(expected));
  assert.equal(expected.flips.length > 0 && expected.estimate.known === 3, true);
  assert.deepEqual(expected.copies, [0, 1, 2, 3, 4]);
});

await test("version warnings identify old engines and still allow matching attempts to compare", () => {
  const now = { challengeVersion: 2, engineVersion: HISTORY_ENGINE_VERSION };
  const current = { ...result, engine_version: HISTORY_ENGINE_VERSION };
  const run = at(2, { results: [current] });
  assert.deepEqual(runStaleness(run, now), []);
  assert.deepEqual(runStaleness(at(1), now), [`simulation drive-lab-2, now ${HISTORY_ENGINE_VERSION}`]);
  const merged = mergeEvaluations(run, at(1, { results: [{ ...result, challenge: "four-way-stop" }] }));
  assert.deepEqual(runStaleness(merged, now), [`simulation drive-lab-2, now ${HISTORY_ENGINE_VERSION}`]);
  const previous = { ...run, challenge_version: 1 };
  assert.deepEqual(runStaleness(previous, now), ["challenge set 1, now 2"]);
  const match = compareResult(current, previous, "rules");
  assert.deepEqual(match.reasons, []);
  assert.equal(match.before === current, true);
});

await test("two evaluations merge into one, the newer attempt winning, and unlike ones are refused", () => {
  const older = two(1, false, true),
    newer = at(2, { results: [result, { ...result, challenge: "four-way-stop" }] });
  for (const merged of [mergeEvaluations(newer, older), mergeEvaluations(older, newer)]) {
    assertFields(merged, { label: "Merged evaluation", created_at: newer.created_at });
    assert.deepEqual(
      merged.results.map((r) => [r.brain, r.challenge, r.pass]),
      [
        ["cautious", "door-zone", true],
        ["rules", "door-zone", true],
        ["rules", "four-way-stop", true],
      ],
    );
  }
  assert.equal(mergeEvaluations(older, at(2, { status: "stopped" })).status, "stopped");
  assert.throws(
    () => mergeEvaluations(older, at(2, { results: [{ ...result, mode: "realtime" }] })),
    /same decision clock/,
  );
  const open = { ...result, track: "open", flagged_choices: 0, flagged_by_check: {} };
  assert.throws(() => mergeEvaluations(older, at(2, { results: [open] })), /track/);
  const empty = validateEvaluation(
    at(3, {
      status: "stopped",
      results: [],
      plan: { mode: "realtime", track: "open", attempts: [["door-zone", "rules"]] },
    }),
  );
  assert.throws(() => mergeEvaluations(older, empty), /need attempts/);
  assert.throws(() => mergeEvaluations(empty, older), /need attempts/);
});

await test("an evaluation narrows to the attempts shown and keeps a plan that matches them", () => {
  const run = two(1, true, false, {
    plan: {
      mode: "lockstep",
      track: "guarded",
      attempts: [
        ["door-zone", "rules"],
        ["door-zone", "cautious"],
      ],
    },
  });
  const subset = subsetEvaluation(run, (r) => r.brain === "cautious");
  assert.equal(subset.results.length, 1);
  assert.deepEqual(subset.plan.attempts, [["door-zone", "cautious"]]);
  assert.equal(subset.status, "complete");
  assert.throws(() => subsetEvaluation(run, () => false), /No attempts to export/);
});

await test("sizes and storage persistence read plainly when either storage request fails", async () => {
  assert.deepEqual([512, 2048, 5 * 1024 * 1024, -1, Number.NaN].map(bytesText), ["512 B", "2 KB", "5.0 MB", "—", "—"]);
  assert.deepEqual(await requestPersistence(null), { supported: false, persisted: false });
  const granted = await requestPersistence({
    persisted: async () => false,
    persist: async () => true,
    estimate: async () => ({ usage: 2048, quota: 1024 * 1024 }),
  });
  assert.deepEqual(granted, { supported: true, persisted: true, usage: 2048, quota: 1024 * 1024 });
  assert.match(persistenceText(granted), /will keep saved evaluations.*2 KB of the 1\.0 MB/);
  const refused = await requestPersistence({
    persist: async () => {
      throw new Error("denied");
    },
    estimate: async () => ({ usage: 12, quota: 100 }),
  });
  assert.deepEqual(refused, { supported: true, persisted: false, usage: 12, quota: 100 });
  assert.match(persistenceText(refused), /may still clear/);
  assert.match(persistenceText({ supported: false }), /does not say/);
  const room = { runs: 3, limit_runs: 20, bytes: 100, limit_bytes: 1000 };
  assert.equal(usageWarning(room), "");
  assert.match(
    usageWarning({ ...room, runs: 20 }),
    /history is full: the next evaluation saved replaces the oldest of the 20/,
  );
  assert.match(usageWarning({ ...room, bytes: 900 }), /nearly out of room/);
  assert.equal(usageWarning({ ...room, bytes: 899 }), "");
});
