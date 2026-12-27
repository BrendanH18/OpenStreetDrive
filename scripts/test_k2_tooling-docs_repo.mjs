import assert, { assertFields } from "./safe_assert.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { constantValue, featureTable, locate, markdownParts, RULES, repo, run, splitArgs } from "./check_repo.mjs";
import { tempTree } from "./check_support.mjs";
import { testAsync as test } from "./named_checks.mjs";

const SCRIPT = fileURLToPath(new URL("./check_repo.mjs", import.meta.url));
const REPO = fileURLToPath(new URL("..", import.meta.url));

const tree = (files, untracked) => tempTree(files, { git: "stage", untracked });
const findings = async (name, files, untracked) => {
  const root = tree(files, untracked);
  return (await RULES[name].fn(repo(root))).map((f) => `${f.file}:${f.line}: ${f.message}`);
};
const fires = async (name, files, pattern, untracked) => {
  const found = await findings(name, files, untracked);
  assert.ok(
    found.some((f) => pattern.test(f)),
    `${name} should match ${pattern}: ${found.join(" | ") || "nothing"}`,
  );
};
const quiet = async (name, files, untracked) => {
  const found = await findings(name, files, untracked);
  assert.equal(found.length, 0, `${name}: ${found.join(" | ")}`);
};

await test("claude-md: a CLAUDE.md with instructions, or without an AGENTS.md beside it", async () => {
  await fires("claude-md", { "CLAUDE.md": "Always do X\n", "AGENTS.md": "" }, /holds only `@AGENTS.md`/);
  await fires(
    "claude-md",
    { "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": "", "sub/CLAUDE.md": "@AGENTS.md\n" },
    /sub\/AGENTS.md is missing/,
  );
  await quiet("claude-md", { "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": "" });
});

await test("instructions-tracked: an ignored AGENTS.md or shared settings, or a tracked machine-local file", async () => {
  const ignores = ".claude/settings.local.json\n.claude/worktrees/\n";
  const base = {
    "AGENTS.md": "",
    "CLAUDE.md": "@AGENTS.md\n",
    "biome.jsonc": "{}",
    "pyproject.toml": "",
    "package.json": "{}",
  };
  await fires(
    "instructions-tracked",
    { ...base, ".gitignore": `AGENTS.md\n${ignores}` },
    /AGENTS.md.*\.gitignore rule/,
  );
  await fires(
    "instructions-tracked",
    { ...base, ".gitignore": ".claude/settings.local.json\n" },
    /\.claude\/worktrees\/x \(machine-local\) must be ignored/,
  );
  const indexed = await findings(
    "instructions-tracked",
    { ...base, ".claude/settings.local.json": "{}", ".claude/worktrees/topic/file.js": "" },
    { ".gitignore": `${ignores}.claude/settings.json\n` },
  );
  assert.deepEqual(indexed, [
    ".claude/settings.json:1: is matched by a .gitignore rule; shared instructions and settings stay tracked",
    ".claude/settings.local.json:1: is tracked even though it is machine-local",
    ".claude/worktrees/topic/file.js:1: is tracked even though it is machine-local",
  ]);
  await quiet("instructions-tracked", { ...base, ".gitignore": ignores });
});

await test("python-test-names: a hyphen keeps unittest discover from importing a test", async () => {
  await fires("python-test-names", { "tests/test_k2_a-b.py": "" }, /never runs/);
  await quiet("python-test-names", { "tests/test_k2_a_b.py": "", "tests/helpers.py": "" });
});

await test("CI counts scheduled browser checks and ignores commented commands", async () => {
  const missing = await findings("browser-tests-in-ci", {
    "scripts/test_direct.py": "",
    "scripts/test_unused.py": "",
    ".github/workflows/demo.yml": "run: |\n  python scripts/test_direct.py\n  # python scripts/test_unused.py\n",
  });
  assert.deepEqual(
    missing.map((f) => f.split(":")[0]),
    ["scripts/test_unused.py"],
  );
});

await test("Autopilot and transitive imports of the bench runner need a final exit", async () => {
  const load = 'import "../static/js/lab/evaluation.js";\n';
  const found = await findings("node-check-exit", {
    "static/js/bench/runner.js": "",
    "static/js/lab/evaluation.js": 'import "../bench/runner.js";\n',
    "scripts/test_a.mjs": "new Autopilot(world);\n",
    "scripts/test_b.mjs": `${load}// process.exit(0);\n`,
    "scripts/test_c.mjs": `${load}process.exit(0);\n`,
  });
  assert.equal(found.length, 2);
  assert.match(found[0], /builds an Autopilot/);
  assert.match(found[1], /MessageChannel/);
});

await test("sim-asserts: comparisons on a World, a route or a context's World; option objects and safe_assert pass", async () => {
  const quoted = `const example = 'import assert from "./safe_assert.mjs"; assert.equal(world, other);';\n`;
  const safe = 'import assert from "./safe_assert.mjs";\nassert.equal(world, other);\n';
  const unsafe = await findings("sim-asserts", {
    "scripts/test_a.mjs": `import assert from "node:assert/strict";\n${quoted}assert.equal(world.laneClosures.world, world);\n`,
    "scripts/test_b.mjs": `${safe}import { deepEqual as compare } from "node:assert/strict";\ncompare(/* actual */ route, other);\n`,
  });
  assert.equal(unsafe.length, 2, unsafe.join("\n"));
  assert.match(unsafe[0], /test_a\.mjs:3: assert\.equal .*a failure prints its whole graph/);
  assert.match(unsafe[1], /test_b\.mjs:4: compare on a sim object/);
  await fires("sim-asserts", { "scripts/test_a.mjs": "assert.deepEqual(\n  route,\n  other,\n);\n" }, /test_a.mjs:1:/);
  await fires(
    "sim-asserts",
    { "scripts/test_a.mjs": "assert.equal(ctx.world.snowbanks.world, ctx.world);\n" },
    /sim object/,
  );
  await quiet("sim-asserts", {
    "scripts/test_a.mjs":
      'assert.equal(challenge.map, "calgary");\nassert.deepEqual(city.fleet, free.fleet);\nassert.ok(world);\nassert.equal(world.t, 3);\n',
    "scripts/test_b.mjs": safe,
    "scripts/test_c.mjs": quoted,
  });
  assert.deepEqual(splitArgs('a, f(b, c), "x,y")', 0), ["a", " f(b, c)", ' "x,y"']);
});

await test("workflow-paths: a script a workflow runs that is not there", async () => {
  await fires("workflow-paths", { ".github/workflows/x.yml": "run: node scripts/gone.mjs\n" }, /scripts\/gone.mjs/);
  await quiet("workflow-paths", {
    ".github/workflows/x.yml": "run: node scripts/here.mjs scripts/test_*.mjs\n",
    "scripts/here.mjs": "",
  });
});

await test("tool-config: a second npm package, a non-Biome script, warnings allowed, or Biome reaching data/", async () => {
  const biome = '{ "files": { "includes": ["static/js/**/*.js"] } }';
  const pkg = (extra) =>
    JSON.stringify({
      scripts: { lint: "biome ci --error-on-warnings .", format: "biome check --write ." },
      devDependencies: { "@biomejs/biome": "2" },
      ...extra,
    });
  await quiet("tool-config", { "package.json": pkg(), "biome.jsonc": biome });
  await fires(
    "tool-config",
    { "package.json": pkg({ dependencies: { leftpad: "1" } }), "biome.jsonc": biome },
    /only npm package/,
  );
  await fires(
    "tool-config",
    {
      "package.json": pkg({ scripts: { lint: "biome ci .", format: "biome check --write .", test: "jest" } }),
      "biome.jsonc": biome,
    },
    /runs jest/,
  );
  await fires(
    "tool-config",
    { "package.json": pkg({ scripts: { lint: "biome ci .", format: "biome format" } }), "biome.jsonc": biome },
    /--error-on-warnings/,
  );
  const globs = ["data/**/*.json", "**/*.js", "static/**/*.js", "**/*.json", "static/vendor/extra/*.mjs"];
  const config = (includes) => ({
    "package.json": pkg(),
    "biome.jsonc": JSON.stringify({ files: { includes } }),
    "static/vendor/extra/mesh.mjs": "",
  });
  for (const glob of globs) await fires("tool-config", config([glob]), /leaves out/);
  await quiet("tool-config", config([...globs, "!static/vendor/**", "!data/**"]));
});

await test("node-version and python-version: a workflow off Node 22 or off the pinned Python", async () => {
  const boat = { "scripts/boat-check.sh": 'grep -q "^v22\\."\n' };
  await fires("node-version", { ...boat, ".github/workflows/x.yml": "node-version: '20'\n" }, /node-version 20/);
  await fires("node-version", { "scripts/boat-check.sh": "dist=latest-v24.x\n" }, /installs Node 24/);
  await quiet("node-version", {
    ...boat,
    ".github/workflows/x.yml": `node-version: '22'\nnode-version: ${"$"}{{ matrix.node }}\n`,
  });
  const py = {
    ".python-version": "3.12\n",
    "pyproject.toml": 'requires-python = ">=3.10"\ntarget-version = "py310"\n',
  };
  await fires("python-version", { ...py, ".github/workflows/x.yml": "python-version: '3.11'\n" }, /pins 3.12/);
  await fires(
    "python-version",
    { ...py, "pyproject.toml": 'requires-python = ">=3.11"\ntarget-version = "py310"\n' },
    /Ruff targets 3.10/,
  );
  await quiet("python-version", { ...py, ".github/workflows/x.yml": "python-version: '3.12'\n" });
});

await test("workflow-timeouts: a job with no timeout-minutes (a reusable workflow call is exempt)", async () => {
  const wf = (body) => ({ ".github/workflows/x.yml": `on: push\njobs:\n${body}` });
  await fires(
    "workflow-timeouts",
    wf("  build:\n    runs-on: ubuntu-24.04\n    steps: []\n"),
    /x\.yml:3: job build sets no timeout-minutes/,
  );
  await fires(
    "workflow-timeouts",
    wf("  build:  # main job\n    runs-on: ubuntu-24.04\n    steps: []\n"),
    /job build sets no timeout-minutes/,
  );
  await quiet(
    "workflow-timeouts",
    wf("  build:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n  call:\n    uses: ./.github/workflows/y.yml\n"),
  );
  await quiet("workflow-timeouts", wf("  build:  # main job\n    timeout-minutes: 5\n"));
});

await test("reference-index: a reference page the index does not link", async () => {
  await fires(
    "reference-index",
    { "docs/reference/README.md": "- [A](a.md)\n", "docs/reference/a.md": "", "docs/reference/b.md": "" },
    /does not link b.md/,
  );
  await quiet("reference-index", { "docs/reference/README.md": "- [A](a.md#top)\n", "docs/reference/a.md": "" });
});

await test("doc-identifiers: a name placed in a file it is not in; flags and bare file names resolve too", async () => {
  const files = {
    "static/js/sim/npc.js": "export function trafficYield() {}\n",
    "scripts/tool.mjs": 'const names = ["only"];\n',
  };
  await fires(
    "doc-identifiers",
    { ...files, "docs/x.md": "Traffic (`geeseYield` in `sim/npc.js`) holds.\n" },
    /`geeseYield` is not in static\/js\/sim\/npc.js/,
  );
  await fires("doc-identifiers", { ...files, "docs/x.md": "See `run` (`sim/gone.js`).\n" }, /names no file/);
  await fires("doc-identifiers", { ...files, "docs/x.md": "`--never` in `scripts/tool.mjs`\n" }, /--never/);
  await quiet("doc-identifiers", {
    ...files,
    "docs/x.md":
      "Traffic (`trafficYield` in `npc.js`), `--only` in `scripts/tool.mjs`.\n```\n`gone` in `sim/npc.js`\n```\n",
    "docs/validation/old.md": "`gone` in `sim/npc.js`\n",
  });
});

await test("doc-paths: a missing path, and an uncommitted run or snapshot under the gitignored data directories", async () => {
  await fires("doc-paths", { "docs/x.md": "See `scripts/gone.mjs`.\n" }, /scripts\/gone.mjs does not exist/);
  await fires("doc-paths", { "docs/x.md": "See `data/snapshots/fresh.json`.\n" }, /is not committed/, {
    "data/snapshots/fresh.json": "{}",
  });
  await quiet("doc-paths", {
    "docs/x.md":
      "See `scripts/here.mjs`, `data/runs/20261111-1-rules` and `data/maps/` and `data/llm-endpoints.json`.\n",
    "scripts/here.mjs": "",
    "data/runs/20261111-1-rules.json": "{}",
    "data/maps/a.json": "{}",
  });
});

await test("doc-options: an option a documented command passes that the script never reads", async () => {
  const files = { "scripts/tool.mjs": 'parseOptions(argv, ["only", "json"]);\nif (a === "--check") {}\n' };
  await fires(
    "doc-options",
    { ...files, "docs/x.md": "Run `node scripts/tool.mjs --onyl x`.\n" },
    /does not read --onyl/,
  );
  await fires("doc-options", { ...files, "docs/x.md": "```sh\nnode scripts/tool.mjs --check --nope\n```\n" }, /--nope/);
  await quiet("doc-options", {
    ...files,
    "docs/x.md": "`node scripts/tool.mjs --only a --json -` and `scripts/tool.mjs --check -- node x.mjs --anything`\n",
  });
});

await test("pack-filenames: a pack name from another PACK_VERSION or one not committed", async () => {
  // (names built here, so this file holds no pack name of its own for the rule to find)
  const pack = (key, v) => `${key}.v${v}.pack.json`;
  const base = { "jev/osm/pack.py": 'PACK_VERSION = "6"\n', [`data/maps/${pack("0123456789ab", 6)}`]: "{}" };
  await fires(
    "pack-filenames",
    { ...base, "scripts/test_a.mjs": `"${pack("0123456789ab", 5)}"\n` },
    /v5 pack; PACK_VERSION is 6/,
  );
  await fires(
    "pack-filenames",
    { ...base, "tests/test_a.py": `"${pack("ffffffffffff", 6)}"\n` },
    /not a committed pack/,
  );
  await quiet("pack-filenames", { ...base, "scripts/test_a.mjs": `"${pack("0123456789ab", 6)}"\n` });
});

await test("fixtures-used counts only concrete paths and matches of the named directory's glob", async () => {
  const files = {
    "tests/fixtures/cases.json": "{}",
    "tests/fixtures/orphan.json": "{}",
    "tests/test_a.py": 'open("fixtures/cases.json")\n',
    "static/tests/fixtures/jev/drive.json": "{}",
    "static/tests/fixtures/jev/helper.js": "",
    "scripts/verify_jev.py":
      'cases = ROOT / "static/tests/fixtures/jev"\nfor case in cases.glob("*.json"):\n    read(case)\n',
  };
  assert.deepEqual(await findings("fixtures-used", files), [
    "static/tests/fixtures/jev/helper.js:1: no test or script reads this fixture",
    "tests/fixtures/orphan.json:1: no test or script reads this fixture",
  ]);
  await quiet("fixtures-used", {
    ...files,
    "scripts/tool.mjs":
      'import "../static/tests/fixtures/jev/helper.js";\nreadFileSync("tests/fixtures/orphan.json");\n',
  });
});

await test("issue-templates: a template without front matter or its about line, and a chooser link to no file", async () => {
  await fires("issue-templates", { ".github/ISSUE_TEMPLATE/a.md": "Just text\n" }, /no front matter/);
  await fires("issue-templates", { ".github/ISSUE_TEMPLATE/a.md": "---\nname: A\n---\nBody\n" }, /no about/);
  await fires(
    "issue-templates",
    { ".github/ISSUE_TEMPLATE/config.yml": "contact_links:\n  - url: https://github.com/o/r/blob/main/docs/gone.md\n" },
    /docs\/gone.md, which does not exist/,
  );
  await quiet("issue-templates", { ".github/ISSUE_TEMPLATE/a.md": "---\nname: A\nabout: B\n---\nBody\n" });
});

await test("boat-check-docs and node-checks-docs: an option or variable development.md never mentions", async () => {
  const script = { "scripts/boat-check.sh": `x=${"$"}{JEV_BOAT_NEW:-}\n        --full)\n        --save|--status)\n` };
  await fires(
    "boat-check-docs",
    { ...script, "docs/reference/development.md": "--full --save --status\n" },
    /JEV_BOAT_NEW/,
  );
  await fires(
    "boat-check-docs",
    { ...script, "docs/reference/development.md": "--full JEV_BOAT_NEW\n" },
    /--save is not documented/,
  );
  const usage = { "scripts/node_checks.mjs": "const USAGE = `Usage\n  --jobs N  x\n  --quiet   y`;\n" };
  await fires(
    "node-checks-docs",
    { ...usage, "docs/reference/development.md": "--jobs\n" },
    /--quiet is not documented/,
  );
  await quiet("node-checks-docs", { ...usage, "docs/reference/development.md": "--jobs and --quiet\n" });
});

await test("challenge-docs: a challenge whose title the challenge list lacks", async () => {
  const mod = {
    "static/js/lab/challenges/zipper.js": 'export const challenge = { id: "zipper", title: "Take turns" };\n',
  };
  await fires("challenge-docs", { ...mod, "docs/challenges.md": "| **Other** |\n" }, /"Take turns"/);
  await quiet("challenge-docs", {
    ...mod,
    "docs/challenges.md": "| **Take turns** |\n",
    "static/js/lab/challenges/shared/kit.js": "",
  });
});

await test("env-example: a JEV_FSD_ or TYPESAFE_ variable the server reads that the template omits", async () => {
  const code = {
    "jev/config.py":
      'quiet = settings.get("JEV_FSD_QUIET")\nkey = os.environ.get("TYPESAFE_API_KEY")\nprefix = "JEV_FSD_LLM_KEY_"\n',
  };
  await fires(
    "env-example",
    { ...code, ".env.example": "TYPESAFE_API_KEY=\n" },
    /jev\/config.py:1: reads JEV_FSD_QUIET/,
  );
  const loader = {
    ...code,
    "jev/llm.py":
      'for field in (\n    "api",\n    "retry_after_max_s",\n):\n    value = settings.get("JEV_FSD_LLM_" + field.upper())\n',
  };
  const template = "TYPESAFE_API_KEY=\n# JEV_FSD_QUIET=1\n# JEV_FSD_LLM_API=anthropic\n";
  assert.deepEqual(await findings("env-example", { ...loader, ".env.example": template }), [
    "jev/llm.py:3: reads JEV_FSD_LLM_RETRY_AFTER_MAX_S, which .env.example does not describe",
  ]);
  await quiet("env-example", { ...loader, ".env.example": `${template}# JEV_FSD_LLM_RETRY_AFTER_MAX_S=10\n` });
});

await test("dependabot: an ecosystem with a lock file but no updates, or updates without a cooldown", async () => {
  const locks = { "uv.lock": "", "package-lock.json": "{}", ".github/workflows/x.yml": "jobs: {}\n" };
  const entry = (eco, cool = true) =>
    `  - package-ecosystem: ${eco}\n    directory: /\n${cool ? "    cooldown:\n      default-days: 7\n" : ""}`;
  await fires(
    "dependabot",
    { ...locks, ".github/dependabot.yml": `updates:\n${entry("github-actions")}${entry("uv")}` },
    /no npm updates/,
  );
  await fires(
    "dependabot",
    { ...locks, ".github/dependabot.yml": `updates:\n${entry("github-actions")}${entry("uv", false)}${entry("npm")}` },
    /uv updates wait no cooldown/,
  );
  await quiet("dependabot", {
    ...locks,
    ".github/dependabot.yml": `updates:\n${entry("github-actions")}${entry("uv")}${entry("npm")}`,
  });
});

await test("doc-constants: a documented value that differs from the constant's one definition", async () => {
  const code = {
    "static/js/lab/history.js":
      "export const MAX_SAVED_RUNS = 20;\nexport const MAX_SAVED_BYTES = 200 * 1024 * 1024;\nconst TWICE = 1;\n",
    "scripts/x.mjs": "const TWICE = 2;\n",
  };
  await fires(
    "doc-constants",
    { ...code, "docs/x.md": "The newest `MAX_SAVED_RUNS` (25) runs.\n" },
    /is 20 in the code, not 25/,
  );
  await fires(
    "doc-constants",
    { ...code, "docs/x.md": "Within 100 MiB `MAX_SAVED_BYTES`.\n" },
    /is 200 MiB in the code, not 100 MiB/,
  );
  await quiet("doc-constants", {
    ...code,
    "docs/x.md": "`MAX_SAVED_RUNS` (20) within `MAX_SAVED_BYTES` (200 MiB); `TWICE` (3) has two definitions.\n",
  });
  assert.equal(constantValue("9 * 1024 * 1024"), 9437184);
  assert.equal(constantValue("1_000"), 1000);
  assert.equal(constantValue("process.exit()"), null);
});

await test("doc-url-flags: a URL parameter no browser code reads", async () => {
  const app = {
    "static/js/main.js": 'params.get("challenge");\n',
    "static/js/sim/features/geese.js": 'export default {\n  key: "geese",\n};\n',
    "static/js/sim/features/scrambles.js": 'export default {\n  key: "scrambles",\n  flag: "scramble",\n};\n',
    "server.py": 'plain = query.get("modules") == ["1"]\nother = query.get(\n    "plain",\n)\n',
  };
  await fires("doc-url-flags", { ...app, "docs/x.md": "Open `/?geeze=0`.\n" }, /no URL parameter geeze/);
  await quiet("doc-url-flags", {
    ...app,
    "docs/x.md":
      "`/?challenge=zipper&geese=0&scramble=0&modules=1&plain=1`, `https://example.com/?q=1` and `GET /api/v1/models?output_modalities=x`\n",
  });
});

await test("doc-options: a documented command that runs a script that is not there", async () => {
  await fires(
    "doc-options",
    { "docs/x.md": "```sh\nnode scripts/renamed_tool.mjs --x\n```\n" },
    /runs scripts\/renamed_tool.mjs, which does not exist/,
  );
});

await test("executable-scripts: a shell script without its #! line or its executable bit", async () => {
  const root = tree({ "scripts/a.sh": "#!/usr/bin/env bash\necho a\n", "scripts/b.sh": "echo b\n" });
  const staged = execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: root, encoding: "utf8" });
  assert.equal(staged, "scripts/a.sh\nscripts/b.sh\n");
  execFileSync("git", ["update-index", "--chmod=+x", "scripts/a.sh"], { cwd: root });
  const found = (await RULES["executable-scripts"].fn(repo(root))).map((f) => `${f.file}: ${f.message}`);
  assert.deepEqual(found, [
    "scripts/b.sh: starts without a #! line",
    "scripts/b.sh: is not executable (git mode 100644); git update-index --chmod=+x scripts/b.sh",
  ]);
});

await test("browser-groups: a --group the browser check does not have", async () => {
  const script = {
    "scripts/test_browser_pages.py":
      'GROUPS = [\n    "pages", "practice",\n]\nparser.add_argument(\n    "--group",\n    choices=(*GROUPS, "ui",),\n)\n',
  };
  await fires(
    "browser-groups",
    { ...script, ".github/workflows/demo.yml": "script: scripts/test_browser_pages.py --group parking\n" },
    /--group parking is not a group/,
  );
  await quiet("browser-groups", {
    ...script,
    ".github/workflows/demo.yml": "script: scripts/test_browser_pages.py --group pages\n",
    "docs/x.md": "`scripts/test_browser_pages.py --group ui`\n",
  });
});

await test("line-endings, large-files, no-secrets and gitignore-secrets", async () => {
  await fires("line-endings", { "docs/x.md": "one\r\ntwo\r\n" }, /docs\/x.md:1: has CRLF/);
  await quiet("line-endings", { "docs/x.md": "one\ntwo\n", "data/maps/x.json": "{}\r\n" });
  await fires("large-files", { "scripts/blob.json": "x".repeat(5 * 1024 * 1024 + 1) }, /is 5.0 MiB/);
  await quiet("large-files", { "data/maps/big.json": "x".repeat(5 * 1024 * 1024 + 1) });
  // (the key shapes are put together here, so this file holds none for the rule to find)
  const key = ["sk", "ant", "api03", "x".repeat(24)].join("-");
  await fires("no-secrets", { "docs/x.md": `export ANTHROPIC_API_KEY=${key}\n` }, /looks like an Anthropic API key/);
  await fires("no-secrets", { ".env": "TYPESAFE_API_KEY=x\n" }, /an environment file is committed/);
  await quiet("no-secrets", {
    ".env.example": "TYPESAFE_API_KEY=\n",
    "docs/x.md": "Set `ANTHROPIC_API_KEY` in .env.\n",
  });
  await fires("gitignore-secrets", { ".gitignore": "*.pem\n" }, /\.env would be committable/);
  await fires("gitignore-secrets", { ".gitignore": ".env\n.env.*\n*.pem\n*.key\n" }, /\.env\.example is ignored/);
  await quiet("gitignore-secrets", { ".gitignore": ".env\n.env.*\n!.env.example\n*.pem\n*.key\n" });
});

await test("doc-titles: a page without its # title, or with two", async () => {
  await fires("doc-titles", { "docs/x.md": "Some text\n# Late title\n" }, /does not open with/);
  await quiet("doc-titles", {
    "README.md": '<div align="center">\n\n# Project\n\n</div>\n',
    "CLAUDE.md": "@AGENTS.md\n",
  });
  await fires("doc-titles", { "docs/x.md": "# One\n\n# Two\n" }, /has 2 level-1 headings/);
  await quiet("doc-titles", { "docs/x.md": "<!-- note -->\n# Title\n\n```\n# not a heading\n```\n## Part\n" });
});

await test("challenge-count: a count of challenges, or of challenges and road tests, the registry does not have", async () => {
  const registry = {
    "static/js/lab/challenges.js": "export const CHALLENGES = Array.from({ length: 12 }, (_, i) => i);\n",
    "static/js/lab/road-tests.js": "export const ROAD_TESTS = [1];\n",
  };
  await fires(
    "challenge-count",
    { ...registry, "docs/x.md": "Sixty challenges are in the lab.\n" },
    /the registry has 12 challenges/,
  );
  await fires(
    "challenge-count",
    { ...registry, "docs/x.md": "the 12 challenges and road tests\n" },
    /12 challenges and 1 road tests/,
  );
  await quiet("challenge-count", {
    ...registry,
    "docs/x.md":
      "All 12 challenges, the 13 challenges and road tests, the 12 challenges and both road tests; Rules passed 11 challenges.\n",
  });
});

await test("helpers: the feature table reader, Markdown fences and docs' abbreviated paths", () => {
  const rows = featureTable(
    "| Feature | Option | Flag | Module | Shared test | Benchmark metric | Seen |\n|---|---|---|---|---|---|---|\n| [Geese](x.md) | geese | geese | geese.js | geeseConflict | wildlife_conflicts | geeseSeen |\n",
  );
  assert.equal(rows.length, 1);
  assertFields(rows[0], { option: "geese", seen: "geeseSeen" });
  const parts = markdownParts("a\n```\nb\n```\nc <!-- d -->\n");
  assert.equal(parts.prose.split("\n").length, 6);
  assert.ok(!parts.prose.includes("b") && parts.code.includes("b") && !parts.prose.includes("d"));
  // A comment that spans lines is blanked to its end, and the text after it is prose again.
  const spanning = markdownParts("e <!-- f\ng\nh --> i <!-- j --> k\nl\n");
  assert.deepEqual(spanning.prose.split("\n"), ["e ", "", " i  k", "l", ""]);
  // A marker in a code span is text: the prose after it stays.
  const quoted = markdownParts("Use `<!--` here.\nmore prose\n");
  assert.deepEqual(quoted.prose.split("\n"), ["Use `<!--` here.", "more prose", ""]);
  const r = repo(REPO);
  assert.equal(locate(r, "sim/vehicle.js"), "static/js/sim/vehicle.js");
  assert.equal(locate(r, "boat-check.sh"), "scripts/boat-check.sh");
  assert.equal(locate(r, "nowhere-at-all.js"), null);
});

const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8" });

await test("the CLI: --list, --rule selection, unknown rules and --json", () => {
  const list = cli("--list");
  assert.equal(list.status, 0);
  for (const name of Object.keys(RULES)) assert.ok(list.stdout.includes(name), `--list names ${name}`);
  const pattern = cli("--rule", "doc-*,feature-table", "--json", "-");
  assert.equal(pattern.status, 0, pattern.stderr);
  const ran = Number(/(\d+) rules, no findings/.exec(pattern.stderr)?.[1]);
  assert.equal(ran, Object.keys(RULES).filter((n) => n.startsWith("doc-")).length + 1, pattern.stderr);
  assert.ok(!pattern.stderr.includes("MODULE_TYPELESS_PACKAGE_JSON"), "the registry import's type warning stays out");
  const unknown = cli("--rule", "nope");
  assert.equal(unknown.status, 2);
  assert.ok(unknown.stderr.includes("Unknown rule nope"));
  const one = cli("--rule", "claude-md,python-test-names", "--json", "-");
  assert.equal(one.status, 0, one.stdout + one.stderr);
  assert.deepEqual(JSON.parse(one.stdout), []);
  assert.ok(one.stderr.includes("2 rules, no findings"));
});

await test("the repository: no finding under any rule", async () => {
  const found = await run(REPO);
  assert.equal(found.length, 0, found.map((f) => `${f.file}:${f.line}: ${f.rule}: ${f.message}`).join("\n"));
});

// The feature-table rule loads the registry, whose modules keep no handle open, but end here anyway.
process.exit(0);
