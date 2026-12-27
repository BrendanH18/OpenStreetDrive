import assert, { assertFields } from "./safe_assert.mjs";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { fails, testCli } from "./check_support.mjs";
import { runConformance, sourceFindings } from "./driver_conformance.mjs";
import {
  defaultLabel,
  nextSteps,
  scaffoldText,
  suggestDriverId,
  TEMPLATES,
  templateNames,
} from "./driver_scaffold.mjs";
import { checkLocalDriverId } from "./local_recording.mjs";

const dir = mkdtempSync(join(tmpdir(), "jev-scaffold-"));
const check = (...args) => testCli("check_driver.mjs", args);
const c = (id, sim = {}, extra = {}) => ({
  id,
  sim: { progress_m: 10, end_speed: 8, min_gap_m: 6, lane_err_end: 0, ...sim },
  ...extra,
});
const brake = c("hard_brake", { progress_m: 1, end_speed: 0 });

try {
  assert.equal(templateNames().join(","), "progress,scored,stateful,question-driven,remote");

  // --list-templates
  const listed = check("--list-templates");
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(listed.stdout.trim().split("\n").length, 5);
  assert.match(listed.stdout, /^stateful +remembers its last choice/m);
  fails(check("--list-templates", "--agent", "x.mjs"), /takes no other option/);

  // Every template: written by the command, loads, validates and keeps the offline contract.
  const drivers = {};
  for (const name of templateNames()) {
    const id = `${name}-pilot`;
    const path = join(dir, `${id}.mjs`);
    const made = check("--scaffold", path, "--template", name);
    assert.equal(made.status, 0, made.stderr);
    const source = readFileSync(path, "utf8");
    assert.equal(source, scaffoldText(name, id));
    assert.equal(sourceFindings(source, { path }).length, 0, name);
    const { default: definition } = await import(pathToFileURL(path).href);
    assert.equal(definition.id, id);
    const report = await runConformance(definition);
    assert.equal(report.failed, 0, `${name}: ${JSON.stringify(report.checks.filter((x) => x.status === "fail"))}`);
    if (name !== "remote") {
      assert.equal(report.checks.find((x) => x.name === "chooses").status, "pass", name);
      assert.equal(report.checks.find((x) => x.name === "flagged").status, "pass", name);
    }
    drivers[name] = definition;
  }
  const ask = (instance, eligible, snap = { limit: 13.9, target: { v: 9 } }, request = { questions: {} }, signal) =>
    instance.decide(snap, eligible, request, signal);

  // The extra 12 m saves 3.6 points. All three penalties (1 + 1.5 + 1.5) are needed to outweigh it.
  const scored = drivers.scored.create();
  const pick = await ask(scored, [
    c("short", { end_speed: 9 }),
    c("fast_close", { progress_m: 32, end_speed: 9.5, min_gap_m: 4.75, lane_err_end: -0.5 }),
    c("on_target", { progress_m: 20, end_speed: 9 }),
    brake,
  ]);
  assert.equal(pick.candidateId, "on_target");
  assert.equal(pick.meta.source, "scored-pilot");
  assert.equal(await ask(scored, [c("only", {}, { flagged: true })]), null);

  // stateful: keeps its previous choice within the margin, and each create() starts fresh
  const stateful = drivers.stateful.create();
  const close = [c("a"), c("b", { progress_m: 11.5 })];
  assert.equal((await ask(stateful, [c("a"), c("b", { progress_m: 9 })])).candidateId, "a");
  const fresh = drivers.stateful.create();
  assert.equal((await ask(fresh, close)).candidateId, "b");
  assert.equal((await ask(stateful, close)).candidateId, "a");
  assert.equal((await ask(stateful, [c("a"), c("b", { progress_m: 13 })])).candidateId, "b");
  assert.equal((await ask(fresh, [brake])).motion, "stop");

  // question-driven: asked only for questions, and answers the motion question
  const questioned = drivers["question-driven"].create();
  assert.equal(questioned.questionDriven, true);
  const stoppedOffer = [c("stop_at_line", { progress_m: 3, end_speed: 0 })];
  assert.equal((await ask(questioned, stoppedOffer, {}, { questions: { motion: {} } })).motion, "stop");
  assert.equal((await ask(questioned, stoppedOffer, {}, { questions: { vector: {} } })).motion, "drive");
  assert.equal((await ask(questioned, [c("go")], {}, { questions: { motion: {} } })).motion, "drive");

  // remote: posts the offer, marks the call, and a failed call still carries its measurements
  const remote = drivers.remote.create();
  assert.equal(remote.timeoutMs, 5000);
  const realFetch = globalThis.fetch;
  try {
    const signal = new AbortController().signal;
    let posted;
    globalThis.fetch = async (url, options) => {
      assert.equal(options.signal, signal);
      posted = new Request(url, options);
      return { ok: true, json: async () => ({ candidate: "b" }) };
    };
    const answer = await ask(remote, [c("a"), c("b")], {}, { state: { speed: 3 } }, signal);
    assert.equal(answer.candidateId, "b");
    assert.equal(answer.meta.live_call, true);
    assert.ok(answer.meta.latency_ms >= 0);
    assertFields(posted, { url: "http://localhost:9000/decide", method: "POST" });
    assert.equal(posted.headers.get("content-type"), "application/json");
    assert.deepEqual(await posted.json(), { state: { speed: 3 }, options: ["a", "b"] });
    globalThis.fetch = async () => ({ ok: false, status: 503 });
    await assert.rejects(ask(remote, [c("a")], {}, {}), (error) => {
      assert.match(error.message, /HTTP 503/);
      assert.equal(error.meta.live_call, true);
      return true;
    });
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ candidate: "zzz" }) });
    await assert.rejects(ask(remote, [c("a")], {}, {}), /chose "zzz", which was not offered/);
    globalThis.fetch = async () => {
      throw Object.assign(new Error("cancelled"), { name: "AbortError" });
    };
    await assert.rejects(ask(remote, [c("a")], {}, {}), (error) => error.name === "AbortError" && !error.meta);
  } finally {
    globalThis.fetch = realFetch;
  }

  // The default template is still the progress starter, and an unknown one names the choices.
  const plain = join(dir, "new-driver.mjs");
  const created = check("--scaffold", plain);
  assert.equal(created.status, 0, created.stderr);
  assert.equal(readFileSync(plain, "utf8"), TEMPLATES.progress.text("new-driver", "New driver"));
  fails(
    check("--scaffold", join(dir, "x.mjs"), "--template", "fancy"),
    /Unknown --template "fancy": use progress, scored, stateful, question-driven, remote\./,
  );
  assert.equal(existsSync(join(dir, "x.mjs")), false);

  // What to run next, and a readable default label.
  const command = "node --experimental-default-type=module scripts";
  const steps = (agent) =>
    [
      `${command}/check_driver.mjs --agent ${agent} --validate`,
      `${command}/driver_conformance.mjs --agent ${agent}`,
      `${command}/check_driver.mjs --port 8322 --agent ${agent}   # with uv run server.py running`,
    ].join("\n  ");
  assert.equal(nextSteps("new-driver.mjs").join("\n  "), steps("new-driver.mjs"));
  assert.equal(created.stdout, `Created ${plain}\nNext:\n  ${nextSteps(plain).join("\n  ")}\n`);
  const validated = check("--agent", plain, "--validate");
  assert.equal(validated.status, 0, validated.stderr);
  assert.equal(JSON.parse(validated.stdout).label, "New driver");
  assert.equal(defaultLabel("my-driver_v2"), "My driver v2");
  assert.equal(defaultLabel("x"), "X");

  // An existing file, a missing folder and a file name that is not an id each say what to do.
  fails(
    check("--scaffold", plain),
    /new-driver\.mjs already exists \(EEXIST\): choose another path, or delete it first\./,
  );
  fails(check("--scaffold", join(dir, "missing", "a.mjs")), /The folder .*missing does not exist: create it first\./);
  fails(
    check("--scaffold", join(dir, "My Driver v2.mjs")),
    /A local driver id needs .* Pass --id my-driver-v2 to keep this file name\./,
  );
  assert.equal(existsSync(join(dir, "My Driver v2.mjs")), false);
  for (const [name, argument] of [
    ["My Driver v2.mjs", "'My Driver v2.mjs'"],
    ["Pilot's.mjs", "'Pilot'\\''s.mjs'"],
  ]) {
    const named = testCli("check_driver.mjs", ["--scaffold", name, "--id", "my-driver-v2"], { cwd: dir });
    assert.equal(named.status, 0, named.stderr);
    assert.equal(named.stdout, `Created ${name}\nNext:\n  ${steps(argument)}\n`);
    assert.ok(existsSync(join(dir, name)));
  }
  fails(check("--scaffold", join(dir, "b.mjs"), "--id", "Bad Id"), /^A local driver id needs[^P]*$/);
  for (const [name, id] of [
    ["My Driver v2.mjs", "my-driver-v2"],
    ["2fast.js", "fast"],
    ["__x__", "x__"],
    ["rules.mjs", "my-rules"],
    ["???", "my-driver"],
    [`${"a".repeat(60)}.mjs`, "a".repeat(40)],
  ]) {
    const suggested = suggestDriverId(name);
    assert.equal(suggested, id);
    checkLocalDriverId(suggested);
  }
  for (const name of ["Rules", "CauTious", "JeV"]) {
    const file = join(dir, `${name}.mjs`);
    const reserved = name.toLowerCase();
    const suggested = `my-${reserved}`;
    assert.equal(suggestDriverId(`${name}.mjs`), suggested);
    fails(check("--scaffold", file), new RegExp(`Pass --id ${suggested} to keep this file name`));
    const preview = check("--scaffold", file, "--print");
    assert.equal(preview.status, 0, preview.stderr);
    const id = preview.stdout.match(/^ {2}id: "([^"]+)",$/m)?.[1];
    assert.equal(id, suggested);
    checkLocalDriverId(id);
    fails(check("--scaffold", file, "--id", reserved), /reserved for a built-in driver/);
    assert.equal(existsSync(file), false);
  }

  // --print writes nothing and prints the module, with an id made from the file name.
  const printed = check("--scaffold", join(dir, "Printed One.mjs"), "--template", "stateful", "--print");
  assert.equal(printed.status, 0, printed.stderr);
  assert.equal(printed.stdout, scaffoldText("stateful", "printed-one"));
  assert.equal(existsSync(join(dir, "Printed One.mjs")), false);
  assert.equal(
    check("--scaffold", plain, "--print", "--id", "other", "--label", "Other one").stdout,
    scaffoldText("progress", "other", "Other one"),
  );
  fails(check("--print", "--agent", plain), /require --scaffold, as do --template and --print/);
  fails(check("--template", "scored", "--agent", plain), /require --scaffold/);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
