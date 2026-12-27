// Shared parts of the tooling checks (scripts/test_k3_tooling-docs_*.mjs): a named-test runner that
// counts, a throwaway file tree (optionally a git repository), and running a repository CLI and
// reading its exit status and output. Checks import these instead of each defining its own.
//
//   import { cli, finish, tempTree, test } from "./check_support.mjs";
//   await test("the tool refuses an unknown option", () => { ... });
//   finish();   // prints the count, and fails a file in which no test ran
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

export const SCRIPTS = fileURLToPath(new URL(".", import.meta.url));
export const REPO = path.resolve(SCRIPTS, "..");

let passed = 0;
const names = new Set();

// Runs one named test. A name used twice is a mistake that hides a test, so it throws.
export async function test(name, fn) {
  if (names.has(name)) throw new Error(`two tests are named "${name}"`);
  names.add(name);
  try {
    await fn();
  } catch (error) {
    console.error(`✗ ${name}`);
    throw error;
  }
  passed++;
  console.log(`✓ ${name}`);
}

export const testCount = () => passed;

// Prints the number of tests that ran. A check file in which none ran passes nothing, so it throws.
export function finish(label = "tests") {
  if (!passed) throw new Error("no test ran");
  console.log(`${passed} ${label} passed`);
  return passed;
}

const trees = [];

// A temporary directory holding `files` ({ "a/b.txt": "text" }). Use `git: true` to commit the files
// in a new repository or `git: "stage"` to stage them only. `untracked` is written afterwards.
// `modes` sets file modes ({ "run.sh": 0o755 }). Removed when the process exits.
export function tempTree(files = {}, { git = false, untracked = {}, modes = {} } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "k3-tree-"));
  trees.push(root);
  const write = (all) => {
    for (const [file, text] of Object.entries(all)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text, modes[file] === undefined ? {} : { mode: modes[file] });
    }
  };
  write(files);
  if (git) {
    const run = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
    run("init", "-q", "-b", "main");
    run("add", "-A");
    if (git !== "stage")
      run(
        "-c",
        "user.name=check",
        "-c",
        "user.email=check@example.invalid",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "tree",
      );
  }
  write(untracked);
  return root;
}

// Write compact JSON in an existing directory. Some checks pass stems and supply ".json" once.
export function jsonFixtureWriter(directory, suffix = "") {
  return (name, value) => {
    const file = path.join(directory, name + suffix);
    const json = JSON.stringify(value);
    writeFileSync(file, file.endsWith(".gz") ? gzipSync(json) : json);
    return file;
  };
}

// check_repo locates the checkout from its modules, independently of the caller's directory.
export function tempRepoRules(files, git = "stage") {
  const scripts = {};
  for (const name of [
    "check_repo",
    "check_repo_more",
    "changelog",
    "cli_tools",
    "import_graph",
    "script_index",
    "workflow_tools",
  ])
    scripts[`scripts/${name}.mjs`] = readFileSync(path.join(SCRIPTS, `${name}.mjs`));
  return tempTree({ ...scripts, ...files }, { git });
}

process.on("exit", () => {
  for (const root of trees) rmSync(root, { recursive: true, force: true });
});

// Runs `node scripts/<script> ...args` and returns { status, stdout, stderr }. Never throws on a
// non-zero exit: the caller asserts on the status.
export function cli(script, args = [], options) {
  const file = path.isAbsolute(script) ? script : path.join(SCRIPTS, script);
  return run(process.execPath, ["--experimental-default-type=module", file, ...args], options);
}

// Runs any program the same way (bash, python3). Supply baseEnv for an isolated environment.
export function run(command, args = [], options = {}) {
  const { cwd = REPO, input, baseEnv = process.env, env, timeout, maxBuffer = 64 << 20 } = options;
  const result = spawnSync(command, args, {
    cwd,
    input,
    encoding: "utf8",
    env: { ...baseEnv, ...env },
    timeout,
    maxBuffer,
  });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

// The offline CLI checks use the caller's directory and Node's usual 1 MiB output limit.
export const testCli = (script, args, options) =>
  cli(script, args, { cwd: process.cwd(), timeout: 20_000, maxBuffer: 1 << 20, ...options });
export const node = (script, ...args) => testCli(script, args);
export const submissionCli = (script, ...args) => testCli(script, args, { timeout: 5000 });

export function fails(result, diagnostic) {
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stderr, diagnostic);
}
