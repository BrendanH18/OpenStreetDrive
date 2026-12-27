import assert, { assertFields } from "./safe_assert.mjs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { testCli } from "./check_support.mjs";
import { names } from "./drive_lab_maps.mjs";

const cwd = mkdtempSync(join(tmpdir(), "jev-inspect-tape-"));
const save = (name, data) => {
  const text = JSON.stringify(data);
  writeFileSync(join(cwd, name), name.endsWith(".gz") ? gzipSync(text) : text);
  return name;
};
function expect(args, status = 0, input) {
  const result = testCli("inspect_tape.mjs", args, { cwd, input });
  assert.equal(result.status, status, JSON.stringify(result));
  return result;
}
function report(args, status = 0, input) {
  const result = expect([...args, "--json"], status, input);
  assert.equal(result.stderr, "");
  assert.doesNotMatch(result.stdout, /PRIVATE_(PROMPT|RESPONSE|ERROR)/);
  return JSON.parse(result.stdout);
}

const modelFormat = "jev-model-recording/1";
const base = {
  format: modelFormat,
  header: {
    driver: "jev",
    kind: "jev",
    model: "example-driver",
    engine: "node v22.0.0",
    recorded_at: "2026-11-30T12:00:00.000Z",
    bench: { map: "kitsilano", seed: 1, count: 2, weather: "dry", mode: "lockstep" },
    map: "kitsilano",
    map_sha: "17c9041ae15fd6a8",
  },
  results: {
    "s1-1": { pass: false, time_s: 60, cost_usd: 0.125, wall_ms: 900 },
    "s1-2": { pass: true, time_s: 45, wall_ms: 900 },
  },
  scenarios: { "s1-1": { seed: 15 }, "s1-2": { seed: 24 } },
  drives: {
    "s1-1": {
      a: [{ timeout: true }, { response: { answer: "PRIVATE_RESPONSE", trace: { request: "PRIVATE_PROMPT" } } }],
      b: [{ error: { status: 429, message: "PRIVATE_ERROR" } }, { cancelled: true }],
      e: [{ timeout: true }],
      f: [
        { response: null, raw_response: true },
        { response: null, raw_response: true },
      ],
      g: [{ response: { choice: "after" } }],
    },
    "s1-2": {},
  },
};
const tape = ["--tape", "base.json"];

try {
  save("base.json", base);
  save("base.json.gz", base);
  const summary = report(tape);
  assert.deepEqual(report(["--tape", "-"], 0, gzipSync(JSON.stringify(base))), summary);
  assert.deepEqual(report(["--tape", "base.json.gz"]), summary);
  assert.deepEqual(report(["--tape", "-"], 0, JSON.stringify(base)), summary);
  assertFields(summary.provenance, { kind: "benchmark", tape_format: modelFormat });
  assertFields(summary.provenance, { suite: "legacy", track: "guarded" });
  assert.equal(summary.provenance.maps.kitsilano, base.header.map_sha);
  assertFields(summary.coverage, { complete: true, passed: 1, failed: 1 });
  assert.equal(summary.drives[0].cost_usd, 0.125);
  assert.deepEqual(summary.drives[0].totals, {
    requests: 5,
    answers: 8,
    responses: 4,
    timeouts: 2,
    cancellations: 1,
    transport_errors: 1,
    driver_failures: 0,
    repeated_queues: 3,
    variable_queues: 2,
    raw_responses: 2,
    http_statuses: { 429: 1 },
  });
  assert.equal(summary.drives[1].has_queue, true);
  assert.equal(summary.drives[1].totals.answers, 0);
  expect([...tape, "--check", "complete"]);
  expect([...tape, "--check", "complete", "--drive", "s1-2"], 1); // Legacy plan knows only the full count.
  assert.equal(report([...tape, "--drive", "s1-2,s1-1"]).drives[0].id, "s1-2");
  assert.match(expect([...tape, "--drive", "missing"], 2).stderr, /Unknown drive "missing"/);
  assert.match(expect([...tape, "--drive", "s1-1,s1-1"], 2).stderr, /duplicate/);
  assert.match(expect([...tape, "--request", "missing"], 2).stderr, /Unknown request/);
  assert.match(expect([...tape, "--request", "a", "--drive", "s1-2"], 2).stderr, /Unknown request/);
  assert.match(expect([...tape, "--check", "same"], 2).stderr, /needs --against/);
  assert.match(expect([...tape, "--against", save("null.json", null)], 2).stderr, /Not a model recording/);
  assert.match(expect(["--tape", "-", "--against", "-"], 2).stderr, /only one recording/);
  assert.match(expect([...tape, "--requests", "--limit", "0"], 2).stderr, /whole number/);

  const queues = report([...tape, "--requests", "--limit", "2"]).drives[0];
  assert.deepEqual(
    queues.requests.map(({ key }) => key),
    ["a", "b"],
  );
  assert.equal(queues.omitted_requests, 3);
  assert.equal(queues.totals.answers, 8);
  const occurrence = report([...tape, "--request", "b", "--limit", "1"]).drives[0].requests[0];
  assert.deepEqual(occurrence.outcomes, [{ occurrence: 1, type: "transport_error", http_status: 429 }]);
  assert.equal(occurrence.omitted, 1);
  const raw = report([...tape, "--request", "f"]).drives[0].requests[0];
  assert.deepEqual(raw.outcomes[1], { occurrence: 2, type: "response", raw_response: true });
  assert.equal(raw.variable_queues, 0);
  assert.match(expect([...tape, "--request", "b"]).stdout, /transport_error \(HTTP 429\)/);

  const timing = structuredClone(base);
  timing.results["s1-1"].wall_ms++;
  save("timing.json", timing);
  assert.equal(report([...tape, "--against", "timing.json", "--check", "same"]).comparison.matching, true);
  assert.equal(
    report([...tape, "--against", "-", "--check", "same"], 0, JSON.stringify(base)).comparison.matching,
    true,
  );

  const model = structuredClone(base);
  model.header.driver = "llm:example";
  model.header.kind = "llm";
  model.header.endpoint = { id: model.header.driver, timeout_s: 15 };
  save("model-timeout.json", model);
  model.header.endpoint.timeout_s = 20;
  save("model-timeout-changed.json", model);
  const timeoutDiff = report(
    ["--tape", "model-timeout-changed.json", "--against", "model-timeout.json", "--check", "same"],
    1,
  );
  assert.deepEqual(timeoutDiff.comparison.changed_context, ["endpoint_timeout_s"]);

  const changed = structuredClone(base);
  const changedDrive = changed.drives["s1-1"];
  changedDrive.a.reverse();
  changedDrive.a.push({ timeout: true });
  changedDrive.b[0].error.message = "PRIVATE_ERROR_CHANGED";
  changedDrive.c = [{ response: null }];
  delete changedDrive.e;
  changed.results["s1-1"].pass = true;
  changed.scenarios["s1-1"].seed++;
  changed.header.bench.weather = "rain";
  changed.header.map_sha = "a7c9041ae15fd6a8";
  save("changed.json", changed);
  const compare = ["--tape", "changed.json", "--against", "base.json"];
  const diff = report([...compare, "--requests", "--limit", "1", "--check", "same"], 1).comparison;
  assert.equal(diff.matching, false);
  assert.deepEqual(diff.changed_context, ["maps", "weather"]);
  assert.equal(diff.drives[0].result_matches, false);
  assert.equal(diff.drives[0].scenario_matches, false);
  assert.equal(diff.drives[0].before_verdict, false);
  assert.equal(diff.drives[0].after_verdict, true);
  assert.equal(diff.drives[0].added_queues, 1);
  assert.equal(diff.drives[0].removed_queues, 1);
  assert.equal(diff.drives[0].changed_queues, 2);
  assert.equal(diff.drives[0].unchanged_queues, 2);
  assert.equal(diff.drives[0].added_occurrences, 2);
  assert.equal(diff.drives[0].removed_occurrences, 1);
  assert.equal(diff.drives[0].changed_types, 2);
  assert.equal(diff.drives[0].changed_values, 1);
  assert.equal(diff.drives[0].omitted_requests, 3);
  assert.deepEqual(diff.drives[0].requests[0].first, { occurrence: 1, before: "timeout", after: "response" });
  const metadata = report([...compare, "--request", "b"]).comparison.drives[0].requests[0];
  assert.deepEqual(metadata.first, { occurrence: 1, before: "transport_error", after: "transport_error" });
  const removed = report([...compare, "--request", "e"]).comparison.drives[0].requests[0];
  assert.equal(removed.change, "removed_queues");

  const incomplete = structuredClone(base);
  delete incomplete.drives["s1-2"];
  incomplete.header.bench.count = 3;
  save("incomplete.json", incomplete);
  const coverage = report(["--tape", "incomplete.json", "--check", "complete"], 1).coverage;
  assert.deepEqual(coverage.missing, ["s1-2"]);
  assertFields(coverage, { unlisted: 1, incomplete: 1 });
  assert.match(expect(["--tape", "incomplete.json"]).stdout, /Missing decision table/);
  const unknown = structuredClone(base);
  delete unknown.results["s1-2"].pass;
  for (const count of [2, 1]) {
    unknown.header.bench.count = count;
    const args = ["--tape", save("unknown.json", unknown)];
    const checked = report([...args, "--check", "complete"], 1).coverage;
    assert.deepEqual([checked.finished, checked.unknown_verdict, checked.complete], [2, 1, false]);
    const copy = save("copy.json", unknown);
    assert.equal(report([...args, "--against", copy, "--check", "same"], 1).comparison.matching, true);
  }
  unknown.results["s1-2"].pass = true;
  expect(["--tape", save("extra.json", unknown), "--check", "complete"], 1);
  const orphan = structuredClone(base);
  orphan.header.manifest = { suite: { ids: ["s1-1"] } };
  save("orphan.json", orphan);
  assert.equal(report(["--tape", "orphan.json", "--check", "complete"], 1).coverage.unexpected, 1);
  orphan.header.manifest.suite.ids.push("s1-1");
  save("ambiguous.json", orphan);
  assert.match(expect(["--tape", "ambiguous.json"], 2).stderr, /distinct, nonempty drive IDs/);

  const arena = {
    format: modelFormat,
    header: {
      driver: "jev",
      arena: { set: "all", ids: ["one", "two"], track: "open" },
      maps: { kitsilano: "17c9041ae15fd6a8" },
      manifest: { suite: { drives: { one: { seed: 1, version: 2 } } } },
    },
    drives: { one: {} },
    results: { one: { challenge: "one", pass: false, track: "open", result_sha: "1111111111111111" } },
  };
  save("arena.json", arena);
  const arenaSummary = report(["--tape", "arena.json", "--check", "complete"], 1);
  assertFields(arenaSummary.provenance, { kind: "arena", track: "open" });
  assert.deepEqual(arenaSummary.coverage.missing, ["two"]);
  assertFields(arenaSummary.drives[0], { has_scenario: null, result_sha: "1111111111111111" });
  expect(["--tape", "arena.json", "--drive", "one", "--check", "complete"]);
  expect(["--tape", "arena.json", "--drive", "two", "--check", "complete"], 1);

  const local = structuredClone(arena);
  local.format = "jev-local-recording/1";
  local.header.driver = "example-local";
  local.header.behaviors = { one: { questionDriven: true, timeoutMs: 100 } };
  local.drives.one.a = [{ response: { failure: { message: "PRIVATE_ERROR" } } }, { response: { answer: null } }];
  save("local.json", local);
  const localSummary = report(["--tape", "local.json"]);
  assert.equal(localSummary.provenance.tape_format, local.format);
  assert.equal(localSummary.drives[0].totals.driver_failures, 1);
  assert.deepEqual(localSummary.drives[0].local_behavior, { question_driven: true, timeout_ms: 100 });
  assert.match(expect(["--tape", "local.json", "--against", "arena.json"], 2).stderr, /same suite and tape families/);
  const localChange = structuredClone(local);
  localChange.header.behaviors.one.timeoutMs++;
  localChange.header.manifest.suite.drives.one.version++;
  localChange.results.one.comparison_score_inputs = { display_only: true };
  save("local-change.json", localChange);
  const localDiff = report(
    ["--tape", "local-change.json", "--against", "local.json", "--drive", "one", "--check", "same"],
    1,
  ).comparison.drives[0];
  assert.equal(localDiff.driver_behavior_matches, false);
  assert.equal(localDiff.scenario_matches, false);
  assert.equal(localDiff.result_matches, true);
  assert.equal(localDiff.unchanged_queues, 1);

  // Relabel only the synthetic records. A reserved seed and legacy keys each suffice on their own.
  const heldout = (map, ids, seed) => {
    const rows = (table) => Object.fromEntries(ids.map((id, i) => [id, table[`s1-${i + 1}`]]));
    return save("heldout.json", {
      format: modelFormat,
      header: { ...base.header, map, bench: { map, seed, count: 2 } },
      results: rows(base.results),
      scenarios: rows(base.scenarios),
      drives: rows(base.drives),
    });
  };
  const pair = ["s101-1", "s101-2"];
  for (const [map, ids, seed] of [
    ["victoria", ["s1-1", "s1-2"], "101"],
    ["victoria", ["s101-1"]],
    ["victoria", ["s101-1", "s101-3"]],
    ["kitsilano", pair],
    [names.kitsilano, pair],
  ]) {
    const args = ["--tape", heldout(map, ids, seed)];
    const hidden = report(args);
    assertFields(hidden, { heldout: true, drives: undefined });
    assert.equal(hidden.coverage.missing, undefined);
    assert.deepEqual([hidden.coverage.finished, hidden.coverage.expected], [ids.length, 2]);
    assert.doesNotMatch(JSON.stringify(hidden), /s\d+-\d+|"passed"|"failed"|"unknown_verdict"/);
    const text = expect(args).stdout;
    assert.ok(text.includes(`${ids.length}/2 finished`));
    assert.doesNotMatch(text, /s\d+-\d+|passed|failed|unknown verdicts/);
  }
  const whole = heldout("victoria", pair);
  const totals = report(["--tape", whole]).coverage;
  assert.deepEqual([totals.passed, totals.failed, totals.unknown_verdict], [1, 1, 0]);
  assert.match(expect(["--tape", whole]).stdout, /2\/2 finished · 1 passed · 1 failed/);
  expect(["--tape", whole, "--requests"], 2);
  expect(["--tape", whole, "--drive", pair[0]], 2);
  expect([...tape, "--against", whole], 2);

  const published = fileURLToPath(new URL("../data/recordings/jev-open-2026-11-20.json.gz", import.meta.url));
  const committed = report(["--tape", published]);
  assert.equal(committed.provenance.track, "open");
  assert.ok(committed.coverage.finished > 0);
  assert.ok(committed.drives.some((drive) => drive.totals.answers > 0));
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
