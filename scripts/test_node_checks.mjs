// The parallel runner scripts/boat-check.sh --full uses (scripts/node_checks.mjs): every file runs,
// a failing or timed-out file fails the run and has its output printed, and a passing run exits 0.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const runner = fileURLToPath(new URL("node_checks.mjs", import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "node checks-"));
const write = (name, body) => {
  fs.writeFileSync(path.join(dir, name), body);
  return path.join(dir, name);
};
const pass = [1, 2, 3].map((i) => write(`test_pass_${i}.mjs`, `console.log("quiet ${i}");\n`));
const fail = write("test_fail.mjs", 'console.error("the reason it failed");\nprocess.exit(3);\n');
const hang = write("test_hang.mjs", 'setInterval(() => {}, 1000);\nprocess.on("SIGTERM", () => process.exit(1));\n');
const run = (...args) => {
  const r = spawnSync(process.execPath, [runner, ...args], { encoding: "utf8", timeout: 60_000 });
  return { status: r.status, out: r.stdout + r.stderr };
};

try {
  const ok = run("--jobs", "2", ...pass);
  assert.equal(ok.status, 0, ok.out);
  assert.match(ok.out, /3 of 3 passed/);
  assert.equal(ok.out.includes("quiet"), false, "a passing file's output is not printed");
  for (const f of pass) assert.match(ok.out, new RegExp(`ok .*${path.basename(f)}`));

  const bad = run("--jobs", "3", "--timeout", "2", ...pass, fail, hang);
  assert.equal(bad.status, 1, bad.out);
  assert.match(bad.out, /3 of 5 passed/);
  assert.match(bad.out, /FAIL .*test_fail\.mjs: failed with exit code 3/);
  assert.match(bad.out, /the reason it failed/, "a failing file's output is printed");
  assert.match(bad.out, /FAIL .*test_hang\.mjs: timed out after 2 s/);
  assert.deepEqual(bad.out.trimEnd().split("\n").slice(-3), [
    "node-checks: failed:",
    `  ${fail}: failed with exit code 3`,
    `  ${hang}: timed out after 2 s`,
  ]);

  // two files with one name in different folders are two checks
  fs.mkdirSync(path.join(dir, "a"));
  fs.mkdirSync(path.join(dir, "b"));
  const same = [write("a/test_same.mjs", "process.exit(4);\n"), write("b/test_same.mjs", "")];
  const twins = run(...same);
  assert.equal(twins.status, 1, twins.out);
  assert.match(twins.out, /1 of 2 passed/);
  assert.deepEqual(twins.out.trimEnd().split("\n").slice(-2), [
    "node-checks: failed:",
    `  ${same[0]}: failed with exit code 4`,
  ]);

  // Put a timed check between ordinary jobs. The first pair must both finish before it
  // starts, and the last job must wait for both measurements, even with four free slots.
  const trace = path.join(dir, "trace");
  const traced = (name, peer = "") =>
    write(
      name,
      `
    import fs from "node:fs";
    import { setTimeout } from "node:timers/promises";
    const trace = ${JSON.stringify(trace)}, peer = "${peer}";
    const mark = (event) => fs.appendFileSync(trace, event + "\\n");
    mark("start ${name}");
    const deadline = performance.now() + 5000;
    while (peer && !fs.readFileSync(trace, "utf8").includes("start " + peer + "\\n")) {
      if (performance.now() > deadline) throw new Error("did not overlap " + peer);
      await setTimeout(10);
    }
    await setTimeout(100);
    mark("end ${name}");
    console.log("details ${name}");
  `,
    );
  const before = [traced("test_one.mjs", "test_two.mjs"), traced("test_two.mjs", "test_one.mjs")];
  const yards = traced("test_back_yard_slices.mjs");
  const lawn = traced("test_lawn.mjs");
  const after = traced("test_after.mjs");
  const measured = run("--order", "input", "--jobs", "4", "--github", ...before, yards, lawn, after);
  assert.equal(measured.status, 0, measured.out);
  const original = fs.readFileSync(trace, "utf8");
  const events = original.trim().split("\n");
  assert.deepEqual(events.slice(0, 2).sort(), ["start test_one.mjs", "start test_two.mjs"]);
  assert.deepEqual(events.slice(2, 4).sort(), ["end test_one.mjs", "end test_two.mjs"]);
  assert.deepEqual(events.slice(4), [
    "start test_back_yard_slices.mjs",
    "end test_back_yard_slices.mjs",
    "start test_lawn.mjs",
    "end test_lawn.mjs",
    "start test_after.mjs",
    "end test_after.mjs",
  ]);
  assert.match(measured.out, /details test_back_yard_slices\.mjs/);
  assert.doesNotMatch(measured.out, /details test_after\.mjs/);
  const stopped = run("--order", "input", "--jobs", "3", "--fail-fast", fail, yards, after);
  assert.equal(stopped.status, 1, stopped.out);
  assert.match(stopped.out, /2 skipped after a failed check/);
  assert.equal(fs.readFileSync(trace, "utf8"), original);

  // The report counts CPU time, worker threads included, so the shard planner can tell a check that
  // keeps three cores busy from one that waits just as long.
  if (process.platform === "linux") {
    const busy = write(
      "test_busy.mjs",
      `
    import { Worker } from "node:worker_threads";
    const spin = "const end = performance.now() + 400; while (performance.now() < end);";
    for (let i = 0; i < 3; i++) new Worker(spin, { eval: true });
  `,
    );
    const idle = write("test_idle.mjs", `await new Promise((resolve) => setTimeout(resolve, 900));\n`);
    const file = path.join(dir, "cpu.json");
    const both = run("--jobs", "2", "--json", file, busy, idle);
    assert.equal(both.status, 0, both.out);
    const cpu = Object.fromEntries(
      JSON.parse(fs.readFileSync(file, "utf8")).checks.map((c) => [path.basename(c.path), c.cpu_s]),
    );
    assert.ok(cpu["test_busy.mjs"] > 2 * cpu["test_idle.mjs"], JSON.stringify(cpu));
    assert.ok(cpu["test_idle.mjs"] > 0 && cpu["test_idle.mjs"] < 0.6, JSON.stringify(cpu));
  }

  assert.equal(run("--jobs", "0").status, 2, "a bad option is refused");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
