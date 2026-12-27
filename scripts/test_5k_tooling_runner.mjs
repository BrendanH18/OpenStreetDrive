import assert, { assertFields } from "./safe_assert.mjs";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readJson } from "./cli_tools.mjs";

const runner = fileURLToPath(new URL("./node_checks.mjs", import.meta.url));
const root = fs.mkdtempSync(join(tmpdir(), "jev-runner-"));
const make = (name, text) => {
  const file = join(root, name);
  fs.writeFileSync(file, text);
  return file;
};
const run = (script, status, args, testTimeout) => {
  const result = spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    timeout: 5000,
    env: { ...process.env, NODE_TEST_TIMEOUT: testTimeout },
  });
  assert.equal(result.status, status, result.error?.message ?? result.stdout + result.stderr);
  return result;
};
const expect = (status, ...args) => run(runner, status, args);
const pass = make("test_pass.mjs", 'console.log("ordinary output");');
const fail = make("test_fail.mjs", 'console.log("::notice::raw child command"); process.exitCode = 4;');
const wait = make("test_wait.mjs", 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);');
const linger = make(
  "test_linger.mjs",
  'import { spawn } from "node:child_process"; spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" }).unref();',
);
const spam = make(
  "test_spam.mjs",
  'process.stdout.write("X".repeat(128 * 1024)); setTimeout(() => { process.stdout.write("tail"); process.exitCode = 3; }, 50);',
);

try {
  assert.match(expect(0, "--help").stdout, /--kill-grace/);
  assert.match(expect(2, "--jobs", "1", "--jobs", "2").stderr, /only once/);
  assert.match(expect(2, "-x").stderr, /unknown option/);
  assert.match(expect(2, "--node-arg", pass).stderr, /must be a Node flag/);
  assert.match(expect(2, "--node-arg=--eval=process.exit()").stderr, /changes how Node runs/);
  for (const flag of ["--version", "-v", "--help", "-h", "--v8-options", "--completion-bash", "--prof-process"])
    assert.match(expect(2, "--node-arg", flag, fail).stderr, /changes how Node runs/, flag);
  assert.match(expect(2, "--include-skipped").stderr, /requires --rerun/);
  assert.match(expect(2, "--rerun", "unused", pass).stderr, /explicit check files/);
  assert.match(expect(2, "--json", "-", "--github").stderr, /JSON on stdout/);
  assert.match(expect(2, "--output-kib", "16385").stderr, /16384/);
  assert.match(expect(2, "--order", "random").stderr, /measured, name or input/);
  assert.match(expect(2, "--list", "--summary", "unused").stderr, /cannot be combined/);

  const timing = make("timing.json", JSON.stringify({ seconds: { [basename(pass)]: 3, [basename(fail)]: 1 } }));
  assert.equal(expect(0, "--list", "--times", timing, fail, pass).stdout.trim(), `${pass}\n${fail}`);
  assert.equal(expect(0, "--list", "--order", "input", pass, fail).stdout.trim(), `${pass}\n${fail}`);
  assert.equal(expect(0, "--list", "--order", "name", pass, fail).stdout.trim(), `${fail}\n${pass}`);

  const gzip = join(root, "report.json.gz");
  const markdown = join(root, "summary.md");
  const first = expect(
    1,
    "--order",
    "input",
    "--jobs",
    "1",
    "--fail-fast",
    "--github",
    "--summary",
    markdown,
    "--json",
    gzip,
    fail,
    pass,
  );
  assert.match(first.stdout, /::error file=.*test_fail\.mjs::/);
  assert.match(first.stdout, /: :notice: :raw child command/);
  assert.doesNotMatch(first.stdout, /::notice::/);
  assert.match(fs.readFileSync(markdown, "utf8"), /0 passed, 1 failed, 1 skipped/);
  const report = readJson(gzip);
  assert.equal(report.checks[0].output.trim(), "::notice::raw child command");
  assert.equal(report.checks[0].path, fail);
  assert.equal(report.skipped_paths[0], pass);
  assertFields(report, { workers: 1, timeout_s: 360 });
  const override = JSON.parse(run(runner, 0, ["--json=-", "--jobs", "999", pass], "600").stdout);
  assertFields(override, { timeout_s: 600, workers: 1 });
  assert.match(run(runner, 2, [pass], "invalid").stderr, /timeout must be a decimal whole number/);
  assert.equal(report.busy_s > 0 && report.wall_s >= report.busy_s, true);
  assert.equal(report.lowest_free_bytes > 0, true);
  assert.equal(expect(0, "--list", "--rerun", gzip).stdout.trim(), fail);
  assert.equal(expect(0, "--list", "--rerun", gzip, "--include-skipped").stdout.trim().split("\n").length, 2);
  assert.match(expect(2, "--rerun", gzip, "--json", gzip).stderr, /different files/);
  assert.match(expect(2, "--json", markdown, "--summary", markdown, pass).stderr, /different files/);
  assert.match(
    expect(2, "--rerun", make("invalid.json", '{"checks":[{"file":"a","path":3,"ok":false}]}')).stderr,
    /expected a Node check report/,
  );
  assert.match(expect(2, "--rerun", make("empty.json", '{"checks":[],"skipped":[]}')).stderr, /no checks to rerun/);

  // The runner resolves saved paths against its own checkout, even when invoked from another directory.
  const scripts = join(root, "scripts");
  fs.mkdirSync(scripts);
  for (const name of ["node_checks.mjs", "ci_shard.mjs", "cli_tools.mjs", "import_graph.mjs"])
    fs.copyFileSync(new URL(name, import.meta.url), join(scripts, name));
  const local = (status, ...args) => run(join(scripts, "node_checks.mjs"), status, ["--times", timing, ...args]);
  const files = ["scripts/test_fail.mjs", "scripts/test_pass.mjs"];
  const failing = make(files[0], "process.exitCode = 3;");
  const skipped = make(files[1], "process.exitCode = 0;");
  const portable = JSON.parse(
    local(1, "--json=-", "--jobs=1", "--fail-fast", "--order=input", failing, skipped).stdout,
  );
  assertFields(portable.checks[0], { path: files[0], file: files[0] });
  assert.equal(portable.skipped_paths[0], files[1]);
  assert.equal(portable.skipped[0], files[1]);
  const saved = make("portable.json", JSON.stringify(portable));
  const legacy = structuredClone(portable);
  legacy.checks[0].path = join(root, "old-checkout", files[0]);
  legacy.skipped_paths[0] = join(root, "old-checkout", files[1]);
  for (const file of [saved, make("legacy.json", JSON.stringify(legacy))]) {
    const result = local(0, "--list", "--rerun", file, "--include-skipped", "--order=input");
    assert.equal(result.stdout.trim(), `${failing}\n${skipped}`);
  }

  const selection = make("selection.json", JSON.stringify({ format: "jev-node-check-selection/1", files }));
  const omittedAlias = join(root, "omitted.mjs");
  fs.symlinkSync(skipped, omittedAlias);
  const mixed = join(root, "mixed.json");
  local(1, "--json", mixed, skipped, failing);
  assert.equal(local(0, "--list", "--rerun", mixed).stdout.trim(), failing);
  assert.match(local(2, "--rerun", mixed, "--json", skipped).stderr, /different files/);
  assert.match(local(2, "--rerun", saved, "--summary", omittedAlias).stderr, /different files/);
  assert.match(local(2, "--selection", selection, "--match=fail", "--json", skipped).stderr, /different files/);
  assert.equal(fs.readFileSync(skipped, "utf8"), "process.exitCode = 0;");
  // A parent after a directory symlink is relative to its target.
  fs.mkdirSync(join(root, "deep/child"), { recursive: true });
  fs.mkdirSync(join(root, "deep/study"));
  fs.symlinkSync("deep/child", join(root, "link"), "dir");
  const nested = make("deep/study/pass.mjs", "process.exitCode = 0;");
  const hardlink = join(root, "nested-alias.mjs");
  fs.linkSync(nested, hardlink);
  local(1, "--json", mixed, `${root}/link/../study/pass.mjs`, failing);
  assert.equal(readJson(mixed).checks.find((row) => row.ok)?.path, "deep/study/pass.mjs");
  assert.match(local(2, "--rerun", mixed, "--summary", hardlink).stderr, /different files/);
  assert.equal(fs.readFileSync(nested, "utf8"), "process.exitCode = 0;");
  fs.renameSync(join(root, "deep/study"), join(root, "moved"));
  local(1, "--rerun", mixed, "--json", join(root, "rerun.json"));

  const change = `${root}/link/../../${files[1]}`;
  assert.ok(local(0, "--list", "--affected", change).stdout.trim().endsWith(files[1]));
  const list = make("changes.txt", `${change}\n`);
  const fd = fs.openSync(list, "r");
  try {
    const args = [join(scripts, "node_checks.mjs"), "--affected", "-", "--order=input", "--json", list];
    const clash = spawnSync(process.execPath, args, { encoding: "utf8", stdio: [fd, "pipe", "pipe"] });
    assert.equal(clash.status, 2, clash.stderr);
    assert.match(clash.stderr, /stdin need different files/);
    assert.equal(fs.readFileSync(list, "utf8"), `${change}\n`);
  } finally {
    fs.closeSync(fd);
  }

  const flagged = make(
    "test_flag.mjs",
    'process.exitCode = process.execArgv.includes("--no-warnings") && process.execArgv.includes("--trace-warnings") ? 0 : 2;',
  );
  expect(0, "--node-arg=--no-warnings", "--node-arg", "--trace-warnings", flagged);
  const selfKilled = make("test_signalled.mjs", 'process.kill(process.pid, "SIGTERM");');
  assert.match(expect(1, selfKilled).stdout, /ended by SIGTERM/);
  assert.match(expect(2, "--list", root).stderr, /No such check file/);
  const both = make("test_pass_fail.mjs", "");
  assert.equal(expect(0, "--list", "--match", "pass", "--exclude", "fail", fail, pass, both, wait).stdout.trim(), pass);
  const old = make("old.json", JSON.stringify({ checks: [{ file: fail, ok: false }], skipped: [pass] }));
  assert.equal(expect(0, "--list", "--rerun", old).stdout.trim(), fail);
  assert.match(expect(2, "--match", "pass", "--json", fail, pass, fail).stderr, /different files/);
  assert.match(expect(2, "--times", timing, "--json", timing, pass).stderr, /different files/);
  const multi = JSON.parse(expect(1, "--json=-", "--jobs=1", "--order=input", pass, fail).stdout);
  assert.equal(multi.checks.map(({ file }) => file).join("|"), `${fail}|${pass}`);
  const quiet = expect(0, "--json=-", "--quiet", "--slowest=0", "--show-output", pass);
  assert.equal(JSON.parse(quiet.stdout).checks[0].output.trim(), "ordinary output");
  assert.doesNotMatch(quiet.stderr, /slowest|^ok {2}/m);
  const clipped = JSON.parse(expect(1, "--json=-", "--output-kib", "1", spam).stdout).checks[0];
  assert.equal(Buffer.byteLength(clipped.output), 1024);
  assert.equal(clipped.output.endsWith("tail"), true);
  assert.equal(clipped.truncated, true);
  const discarded = JSON.parse(expect(1, "--json=-", "--output-kib", "0", fail).stdout).checks[0];
  assertFields(discarded, { output: "", truncated: true });
  const hang = JSON.parse(expect(1, "--timeout", "1", "--kill-grace", "0", "--json=-", wait).stdout).checks[0];
  assertFields(hang, { timed_out: true, signal: "SIGKILL" });
  assert.equal(JSON.parse(expect(0, "--timeout", "1", "--json=-", linger).stdout).checks[0].timed_out, false);

  const alias = join(root, "runner.mjs");
  fs.symlinkSync(runner, alias);
  assert.match(run(alias, 0, ["--help"]).stdout, /Usage:/i);
  if (process.platform !== "win32") {
    const marker = join(root, "started");
    const cancellable = make(
      "test_cancel.mjs",
      `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(marker)}, "ready"); setInterval(() => {}, 1000);`,
    );
    let output = "";
    const child = spawn(process.execPath, [runner, "--jobs=1", "--order=input", "--json=-", cancellable, pass], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    const finished = new Promise((resolve) => child.once("close", resolve));
    try {
      for (let i = 0; i < 100 && !fs.existsSync(marker); i++) await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(fs.existsSync(marker), true);
      child.kill("SIGTERM");
      assert.equal(await finished, 143);
      const interrupted = JSON.parse(output);
      assert.equal(interrupted.checks[0].interrupted, true);
      assert.equal(interrupted.skipped[0], pass);
    } finally {
      child.kill("SIGKILL");
    }
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
