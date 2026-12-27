// This offline stub returns an invalid answer, a timeout and an HTTP error on calls 2, 3 and 5. Verify
// any replay drift is intentional before rewriting the recording.
// node --experimental-default-type=module scripts/test_model_recording.mjs --write   (rewrite the committed recording)
import assert, { assertFields } from "./safe_assert.mjs";
import { promptAudit } from "./prompt_audit.mjs";
import fs from "node:fs";
import { jsonDifferences } from "./cli_tools.mjs";
import { readPreparedMap } from "./drive_lab_maps.mjs";
import { testAsync as test } from "./named_checks.mjs";
globalThis.document = { querySelector: () => null };
const { MapData } = await import("../static/js/map/mapdata.js");
const { browserRoute } = await import("../static/js/demo/routing.js");
const { buildSuite } = await import("../static/js/bench/scenarios.js");
const { runScenario } = await import("../static/js/bench/runner.js");
const { registerLlmAgents } = await import("../static/js/brain/llm.js");
const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const {
  ModelRecording,
  recordingHeader,
  canonicalJson,
  hashText,
  requestKey,
  sameResult,
  comparableResult,
  mapFingerprint,
  checkMap,
  RECORDING_FORMAT,
} = await import("../static/js/brain/recording.js");

const WRITE = process.argv.includes("--write");
const COMMITTED = new URL("../data/recordings/stub-llm-kitsilano-s1.json", import.meta.url);
// Kitsilano's simulated layers, routing bounds and clock as /api/map serves them.
const map = new MapData({
  ...readPreparedMap("kitsilano"),
  routing_bbox: [-123.17, 49.26, -123.15, 49.27],
  utc_offset: -7,
});
const BENCH = { map: "kitsilano", count: 1, seed: 1, npcs: 12, mode: "lockstep", weather: "dry" };
const INVALID_CALL = 2,
  TIMEOUT_CALL = 3,
  ERROR_CALL = 5;

// The stub model and router, behind the same fetch the app uses.
const ENDPOINT = {
  id: "llm:stub",
  name: "stub",
  label: "Stub model (deterministic, no network)",
  model: "stub-1",
  endpoint: "stub://local",
  usable: true,
  timeout_s: 0.05,
  api_key_env: null,
};
let modelCalls = 0;
const stubRecording = (context) =>
  new ModelRecording({ header: recordingHeader({ driver: ENDPOINT.id, brain: { endpoint: ENDPOINT }, ...context }) });
function stubModel(body, n, signal) {
  if (n === TIMEOUT_CALL)
    return new Promise((_, reject) =>
      signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }),
    );
  if (n === ERROR_CALL) return { status: 429, error: "LLM endpoint 'stub': rate limited by the endpoint (429)" };
  const meta = {
    model: "stub-1",
    latency_ms: 80 + ((n * 37) % 120),
    input_tokens: Math.round(body.messages[1].content.length / 4),
    output_tokens: 12,
    cost_usd: 0,
    cost_known: true,
    live_call: true,
  };
  const trace = { request: { model: "stub-1", messages: body.messages }, response: { call: n } };
  if (n === INVALID_CALL)
    return {
      tick: body.tick,
      epoch: body.epoch,
      answer: null,
      invalid: "reply was not a JSON object",
      content: "not json",
      meta: { ...meta, invalid: "reply was not a JSON object" },
      trace,
    };
  const answer = stubAnswer(JSON.parse(body.messages[1].content), body.expect);
  return { tick: body.tick, epoch: body.epoch, answer, invalid: null, content: JSON.stringify(answer), meta, trace };
}
// Exercise flagged choices on the open track. Otherwise use the prompt's rules of thumb:
// any stop the car is offered; else the centred candidate at target,
// else the one closest below it; hold still when the target is to stand still and the car has.
function stubAnswer(input, expect) {
  const car = input.observed?.car || {},
    target = car.target_speed ?? 0,
    offered = input.candidates || [];
  const below = offered.filter((c) => c.end_speed <= target + 0.1).sort((a, b) => b.end_speed - a.end_speed);
  const pick =
    offered.find((c) => c.outcome?.startsWith("flagged:")) ||
    offered.find((c) => c.id.startsWith("stop_")) ||
    offered.find((c) => c.vs_target === "at target" && c.lane === "centered") ||
    offered.find((c) => c.vs_target === "at target") ||
    below[0] ||
    offered[0];
  return {
    ...(expect.motion ? { motion: target < 0.1 && (car.speed ?? 0) < 0.5 ? "stop" : "drive" } : {}),
    ...(pick ? { candidate: pick.id } : {}),
    ...(expect.headlights ? { headlights: "low" } : {}),
    ...(expect.route ? { route: expect.route[0] } : {}),
  };
}
globalThis.fetch = async (path, { body, signal } = {}) => {
  const parsed = body ? JSON.parse(body) : undefined;
  let out;
  if (path === "/api/route") {
    const route = browserRoute(map, parsed.from, parsed.to, parsed);
    out = { routes: route ? [route] : [] };
  } else if (path === "/api/llm/decide") out = await stubModel(parsed, ++modelCalls, signal);
  else throw new Error(`unexpected request ${path}`);
  const status = out.status || 200;
  return { ok: status < 400, status, json: async () => (status < 400 ? out : { error: out.error }) };
};

await test("keys are a stable hash of what the model sees, without tick and epoch", () => {
  assert.equal(canonicalJson({ b: 1, a: [1, { d: 2, c: 3 }], u: undefined }), '{"a":[1,{"c":3,"d":2}],"b":1}');
  assert.match(hashText("x"), /^[0-9a-f]{16}$/);
  assert.notEqual(hashText("ab"), hashText("ba"));
  const who = { driver: "llm:stub", model: "stub-1" },
    body = { endpoint: "stub", messages: [{ role: "user", content: "hi" }], expect: { motion: ["drive", "stop"] } };
  const key = requestKey(who, "/api/llm/decide", { ...body, tick: 1, epoch: 2 });
  assert.equal(
    requestKey(who, "/api/llm/decide", {
      expect: body.expect,
      tick: 9,
      epoch: 7,
      messages: body.messages,
      endpoint: "stub",
    }),
    key,
  );
  assert.notEqual(requestKey({ ...who, model: "stub-2" }, "/api/llm/decide", body), key);
  assert.notEqual(requestKey(who, "/api/llm/decide", { ...body, expect: { motion: ["drive"] } }), key);
});

await test("only model drivers can be recorded", () => {
  assert.throws(() => recordingHeader({ driver: "rules" }), /Only model drivers/);
  assert.throws(() => ModelRecording.parse({ format: "other" }), /Not a model recording/);
});

await test("prompt audit counts Unicode characters and omits prompt contents", () => {
  const audit = promptAudit();
  audit.observe({ questions: { vector: { instructions: "🚗".repeat(4000) }, motion: { instructions: "Stop" } } });
  audit.observe({ questions: { vector: { instructions: "🚗".repeat(4001) } } });
  assert.deepEqual(audit.result({ detailed: false }), {
    requests: 2,
    prompts: {
      vector: { samples: 2, max_chars: 4001, over_4000: 2 },
      motion: { samples: 1, max_chars: 4, over_4000: 0 },
    },
  });
});

await test("a call cancelled by a new epoch replays as cancelled, and only when the epoch moves again", async () => {
  const recording = stubRecording();
  const autopilot = { epoch: 4 },
    body = { endpoint: "stub", tick: 0, epoch: 4, messages: [], expect: { motion: ["drive"] } };
  const recorder = recording
    .tape("d", "record")
    .brainFor(autopilot, "llm:stub", { transport: () => new Promise(() => {}) });
  let controller = new AbortController();
  const recorded = recorder.transport("/api/llm/decide", body, { signal: controller.signal });
  autopilot.epoch = 5;
  controller.abort();
  await assert.rejects(recorded, (err) => err.name === "AbortError");
  assert.deepEqual(Object.values(recording.drives.d)[0], [{ cancelled: true }]);
  for (const [moveEpoch, pattern] of [
    [true, /^AbortError$/],
    [false, /^Error$/],
  ]) {
    const tape = ModelRecording.parse(recording.serialize()).tape("d", "replay");
    autopilot.epoch = 4;
    controller = new AbortController();
    const replayed = tape
      .brainFor(autopilot, "llm:stub")
      .transport("/api/llm/decide", body, { signal: controller.signal });
    if (moveEpoch) autopilot.epoch = 5;
    controller.abort();
    await assert.rejects(
      replayed,
      (err) => pattern.test(err.name) && (moveEpoch || /recording drift/.test(err.message)),
    );
    assert.equal(tape.stats.drift, moveEpoch ? 0 : 1);
  }
});

await test("Anthropic prompt and metadata echoes are saved once and replayed with the original trace", async () => {
  const recording = stubRecording();
  const messages = [
    { role: "system", content: "Driving rules" },
    { role: "system", content: "Reply format" },
    { role: "user", content: "Intersection ahead" },
  ];
  const request = {
    model: "test-haiku",
    messages: [messages[2]],
    system: [{ type: "text", text: "Driving rules\n\nReply format", cache_control: { type: "ephemeral" } }],
    output_config: { effort: "low" },
  };
  const modified = { ...request, system: [{ ...request.system[0], cache_control: { type: "ephemeral", ttl: "1h" } }] };
  const body = { messages, tick: 3, epoch: 4 };
  const path = "/api/llm/decide";
  const meta = { model: "test-haiku", input_tokens: 47 };
  const response = {
    answer: { motion: "stop" },
    meta,
    trace: {
      request,
      meta,
      response: { content: [{ type: "text", text: '{"motion":"stop"}' }], usage: { input_tokens: 47, cost: 0.01 } },
    },
  };
  const replies = [
    response,
    { ...response, trace: { ...response.trace, request: modified, meta: { ...meta, source: "provider" } } },
  ];
  const tape = recording.tape("d", "record");
  for (const reply of replies) assert.equal(await tape.record({}, () => Promise.resolve(reply), path, body), reply);

  const serialized = recording.serialize();
  assert.ok(!serialized.includes("Intersection ahead"));
  const saved = ModelRecording.parse(serialized);
  const outcomes = Object.values(saved.drives.d)[0];
  assert.deepEqual(outcomes[0].response.trace.request, { model: "test-haiku", output_config: { effort: "low" } });
  assert.equal(outcomes[0].response.trace.meta, "$meta");
  assert.deepEqual(outcomes[1].response.trace.request.system, modified.system);
  const replay = saved.tape("d", "replay");
  for (const reply of replies)
    assert.deepEqual(await replay.replay({}, path, { ...body, tick: 10 }), { tick: 10, epoch: 4, ...reply });
  assert.equal(replay.exact, true);
});

const suite = await buildSuite(map, { count: BENCH.count, seed: BENCH.seed });
assert.equal(suite.length, 1);
const sc = suite[0];
registerLlmAgents({ endpoints: [ENDPOINT] });

const recording = stubRecording({
  map: BENCH.map,
  map_sha: mapFingerprint(map),
  seed: BENCH.seed,
  preset: "bare",
  weather: BENCH.weather,
  bench: BENCH,
  stub: true,
  note: "Recorded from the deterministic stub model in scripts/test_model_recording.mjs, not a real model: no live model call was made. Rewrite it with that script's --write.",
});
const recorded = await runScenario(map, sc, {
  brain: "llm:stub",
  npcs: BENCH.npcs,
  tape: recording.tape(sc.id, "record"),
});
recording.keepResult(sc.id, recorded, sc);
const outcomes = Object.values(recording.drives[sc.id]).flat();

await test("recording keeps every call's outcome: answers, an invalid answer, a timeout and an HTTP error", () => {
  assert.equal(recorded.model_recording.mode, "record");
  assert.ok(modelCalls > ERROR_CALL, `${modelCalls} model calls`);
  assert.equal(outcomes.length, modelCalls);
  assert.equal(recorded.model_recording.calls, modelCalls);
  assert.equal(outcomes.filter((o) => o.timeout).length, 1);
  assert.equal(outcomes.filter((o) => o.response?.invalid).length, 1);
  assert.equal(outcomes.filter((o) => o.error?.status === 429).length, 1);
  assert.ok(outcomes.filter((o) => o.response?.answer).length >= modelCalls - 3);
  assert.ok(recorded.fallbacks >= 3, `${recorded.fallbacks} fallbacks`);
  // (the echoed request and the tick and epoch are not stored twice)
  const kept = outcomes.find((o) => o.response?.answer).response;
  assert.equal(kept.trace.request.messages, "$body");
  assert.ok(!("tick" in kept) && !("epoch" in kept));
});

await test("a replay makes no model call, needs no registered endpoint and plays out exactly as recorded", async () => {
  registerLlmAgents({ endpoints: [] }); // the endpoint is gone: the header rebuilds the driver
  const before = modelCalls;
  const saved = ModelRecording.parse(recording.serialize()); // (through the file's text)
  const audit = promptAudit();
  const tape = saved.tape(sc.id, "replay", { onRequest: audit.observe });
  const replayed = await runScenario(map, sc, { brain: saved.header.driver, npcs: BENCH.npcs, tape });
  assert.equal(modelCalls, before);
  assertFields(tape.stats, { missing: 0, drift: 0 });
  assert.equal(tape.stats.served, outcomes.length);
  assert.deepEqual(audit.result({ detailed: false }), {
    requests: outcomes.length,
    prompts: {
      llm_system: {
        samples: outcomes.length,
        max_chars: Array.from((await import("../static/js/brain/llm-prompt.js")).SYSTEM_PROMPT).length,
      },
    },
  });
  assert.equal(tape.exact, true);
  assert.equal(replayed.fallbacks, recorded.fallbacks);
  assert.equal(replayed.calls, recorded.calls);
  assert.equal(replayed.decisions, recorded.decisions);
  assert.equal(replayed.time_s, recorded.time_s);
  assert.equal(replayed.arrived, recorded.arrived);
  const expected = saved.results[sc.id];
  assert.equal(sameResult(replayed, expected), true, firstDifference(replayed, expected));
  // (bench_node --diagnostics 1 is optional output: asking for it, or not, on replay is the same drive)
  assert.equal(sameResult({ ...replayed, diagnostics: [{ type: "collision", at_s: 1 }] }, expected), true);
  assert.equal(sameResult({ ...replayed, latency_p50_ms: expected.latency_p50_ms + 1 }, expected), false);
  saved.header.suite_version = "v2";
  expected.suite_version = "v1";
  assert.throws(() => ModelRecording.parse(saved.serialize()), /disagree on suite_version/);
});

await test("replay differences distinguish missing fields, container types and trailing nulls", () => {
  assert.equal(firstDifference({}, { min_gap_m: null }), "min_gap_m: expected null, actual <missing>");
  assert.equal(firstDifference({ failures: {} }, { failures: [] }), "failures: expected [], actual {}");
  assert.equal(firstDifference({ events: [null] }, { events: [] }), "events.0: expected <missing>, actual null");
});

await test("a request missing from the recording is a visible Rules fallback, not a silent answer", async () => {
  const tampered = ModelRecording.parse(recording.serialize());
  const first = Object.keys(tampered.drives[sc.id])[0];
  delete tampered.drives[sc.id][first];
  const tape = tampered.tape(sc.id, "replay");
  const before = modelCalls;
  const r = await runScenario(map, sc, {
    brain: "llm:stub",
    npcs: BENCH.npcs,
    tape,
    shouldStop: () => tape.stats.calls >= 4,
  });
  assert.equal(modelCalls, before);
  assert.ok(tape.stats.missing >= 1);
  assert.equal(tape.exact, false);
  assert.ok(r.events.some((e) => e.type === "fallback" && e.error === `not in recording: ${first}`));
  assert.ok(r.fallbacks >= 1);
});

await test("repeated misses count recorded answers independently of attempts", async () => {
  const saved = stubRecording();
  const path = "/api/llm/decide";
  await saved.tape("d", "record").record({}, async () => ({ answer: "go" }), path, { id: 1 });
  const tape = saved.tape("d", "replay");
  assert.equal((await tape.replay({}, path, { id: 1 })).answer, "go");
  await assert.rejects(tape.replay({}, path, { id: 0 }), /not in recording/);
  for (const count of [0, 1])
    for (const attempt of [2, 3])
      await assert.rejects(
        tape.replay({}, path, { id: count }),
        new RegExp(`asked ${attempt} times, recorded ${count}\\)`),
      );
  assert.equal(tape.stats.missing, 5);
});

for (const [id, track] of [
  ["door-zone", "guarded"],
  ["amber-stop", "open"],
])
  await test(`arena recordings reproduce the ${track} track result hash`, async () => {
    registerLlmAgents({ endpoints: [ENDPOINT] });
    const challenge = CHALLENGES.find((c) => c.id === id);
    const arena = stubRecording({ arena: { track } });
    const run = (tape, mode) => evaluateChallenge(map, challenge, { brain: ENDPOINT.id, limit: 6, track, tape, mode });
    const hash = (result) => hashText(canonicalJson(comparableResult(result)));
    const live = await run(arena.tape(id, "record"));
    arena.results[id] = { elapsed_trace: live.elapsed_trace, result_sha: hash(live) };
    registerLlmAgents({ endpoints: [] });
    const before = modelCalls;
    const saved = ModelRecording.parse(arena.serialize());
    const tape = saved.tape(id, "replay");
    const again = await run(tape);
    assert.ok(live.calls > 0);
    assert.equal(tape.exact, true);
    assert.equal(hash(again), saved.results[id].result_sha, firstDifference(again, live));
    if (track === "open") {
      assert.equal(saved.header.versions.chosen_check, 1);
      const legacy = comparableResult(live);
      assert.ok(legacy.decisions_trace.some((d) => d.chosen_check));
      for (const d of legacy.decisions_trace) delete d.chosen_check;
      delete saved.header.versions.chosen_check;
      const historical = await run(saved.tape(id, "replay"));
      assert.equal(historical.model_recording.exact, true);
      assert.equal(hash(historical), hash(legacy), firstDifference(historical, legacy));
    } else {
      assert.equal(saved.header.versions.chosen_check, undefined);
      await assert.rejects(run(saved.tape(id, "replay"), "realtime"), /lockstep/);
    }
    assert.equal(modelCalls, before);
  });

if (WRITE) {
  fs.mkdirSync(new URL(".", COMMITTED), { recursive: true });
  fs.writeFileSync(COMMITTED, recording.serialize());
  console.log(`wrote ${COMMITTED.pathname}`);
}

await test("the committed stub recording still replays to its saved result", async () => {
  const committed = ModelRecording.parse(fs.readFileSync(COMMITTED, "utf8"));
  assertFields(committed.header, { driver: "llm:stub", stub: true });
  assert.equal(committed.header.versions.format, RECORDING_FORMAT);
  checkMap(committed, map); // (throws when a map pack or layer has changed since)
  assert.throws(() => checkMap(committed, { pack: { other: true } }), /other map data/);
  const b = committed.header.bench;
  const drives = committed.suite();
  assert.equal(
    drives
      .map((d) => d.id)
      .sort()
      .join(","),
    Object.keys(committed.drives).sort().join(","),
  );
  const before = modelCalls;
  for (const drive of drives) {
    const tape = committed.tape(drive.id, "replay");
    const r = await runScenario(map, drive, { brain: committed.header.driver, npcs: b.npcs, weather: b.weather, tape });
    const same = sameResult(r, committed.results[drive.id]);
    assert.equal(
      tape.stats.missing,
      0,
      `${drive.id}: ${tape.stats.missing} calls not in the recording; if the change is intended, rewrite it with --write`,
    );
    assert.equal(tape.exact, true);
    assert.equal(
      same,
      true,
      `${drive.id}: ${firstDifference(r, committed.results[drive.id])}; if the change is intended, rewrite it with --write`,
    );
  }
  assert.equal(modelCalls, before);
});

function firstDifference(actual, expected) {
  return jsonDifferences(comparableResult(expected), comparableResult(actual), canonicalJson, { limit: 1 })[0];
}

process.exit(0); // the runner's MessageChannel would otherwise keep Node alive
