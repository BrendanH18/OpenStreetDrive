// Repository rules that AGENTS.md and the contributor docs state but nothing else enforces: the
// instruction files, test naming and exits, the docs' claims about code, and the CI wiring. Each
// rule is a small function over the checkout that returns findings { file, line, message }.
//
//   node scripts/check_repo.mjs                 # every rule; exit 1 on a finding
//   node scripts/check_repo.mjs --list          # the rules and what each guards
//   node scripts/check_repo.mjs --rule doc-identifiers,feature-table
//   node scripts/check_repo.mjs --github        # findings as GitHub Actions annotations
//   node scripts/check_repo.mjs --json out.json # findings as JSON (- for standard output)
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  browserChecks,
  collectFindings,
  GENERATED,
  GROUPS,
  indexModes,
  lineOf,
  nodeAssertions,
  registerMore,
  tableCells,
} from "./check_repo_more.mjs";
import { annotate, checkFiles, isMain, parseOptions, readJson, showHelp, writeArtifact } from "./cli_tools.mjs";
import { buildGraph, changedSince, closure, mask, REPO } from "./import_graph.mjs";

const USAGE = `Usage: node scripts/check_repo.mjs [--rule NAME[,NAME...]] [--group NAME[,NAME...]] [options]
  --rule LIST      run only these rules (see --list); * matches any run of characters, as in doc-*
  --group LIST     run only the rules of these groups: ci, docs, tests or repo
  --list           print every rule with its group and what it guards, and exit
  --changed LIST   keep only findings in these files, comma-separated (- reads one a line from stdin)
  --since REF      keep only findings in the files changed since the merge base with REF
  --baseline FILE  ignore the findings saved in FILE, so only new ones fail
  --save-baseline FILE  save this run's findings as a baseline, and exit 0
  --timings        print each rule's run time, slowest first, on standard error
  --summary PATH   append a Markdown table of the rules and their findings (for GITHUB_STEP_SUMMARY)
  --github         print findings as GitHub Actions annotations
  --json PATH      also write the findings as JSON (- for standard output)
  -h, --help       show this help`;

// ---------------------------------------------------------------------------------------------
// The checkout

export function repo(root = REPO, pathspecs = []) {
  const cache = new Map();
  let tracked;
  const self = {
    root,
    tracked() {
      if (!tracked) {
        try {
          tracked = execFileSync("git", ["ls-files", "-z", "--", ...pathspecs], {
            cwd: root,
            encoding: "utf8",
            maxBuffer: 64 << 20,
            stdio: ["ignore", "pipe", "ignore"],
          })
            .split("\0")
            .filter(Boolean)
            .filter((f) => existsSync(path.join(root, f)));
        } catch {
          tracked = walk(root, "").sort();
        }
      }
      return tracked;
    },
    has: (file) => existsSync(path.join(root, file)),
    isTracked(file) {
      return self.trackedSet().has(file);
    },
    trackedSet() {
      if (!self._set) self._set = new Set(self.tracked());
      return self._set;
    },
    read(file) {
      if (!cache.has(file)) cache.set(file, readFileSync(path.join(root, file), "utf8"));
      return cache.get(file);
    },
    lines: (file) => self.read(file).split("\n"),
    ignored(file) {
      try {
        execFileSync("git", ["check-ignore", "-q", "--no-index", file], { cwd: root, stdio: "ignore" });
        return true;
      } catch (err) {
        if (err.status === 1) return false;
        throw err;
      }
    },
    graph() {
      if (!self._graph) self._graph = buildGraph(root);
      return self._graph;
    },
  };
  return self;
}

function walk(root, dir) {
  const out = [];
  for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (e.name === ".git" || e.name === "node_modules" || e.name === ".venv") continue;
    const p = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(root, p));
    else out.push(p);
  }
  return out;
}

// A string matched literally inside a regular expression.
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Markdown prose with fenced code blocks and HTML comments blanked (line numbers kept), and the fenced
// blocks alone. A comment may span lines.
export function markdownParts(text) {
  const prose = [];
  const code = [];
  let fence = null;
  let comment = false;
  for (const line of text.split("\n")) {
    if (comment) {
      const end = line.indexOf("-->");
      const rest = end < 0 ? { text: "", open: true } : withoutComments(line.slice(end + 3));
      prose.push(rest.text);
      code.push("");
      comment = rest.open;
      continue;
    }
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      prose.push("");
      code.push(fence ? line : "");
      continue;
    }
    if (m) {
      fence = m[1];
      prose.push("");
      code.push("");
      continue;
    }
    const rest = withoutComments(line);
    prose.push(rest.text);
    code.push("");
    comment = rest.open;
  }
  return { prose: prose.join("\n"), code: code.join("\n") };
}

// One line with its HTML comments removed, and whether a comment runs on past its end. A code span is
// kept as it is, so a marker written in backticks is text, not a comment.
function withoutComments(line) {
  let text = "";
  let i = 0;
  for (;;) {
    const start = line.indexOf("<!--", i);
    if (start < 0) return { text: text + line.slice(i), open: false };
    const tick = line.indexOf("`", i);
    if (tick >= 0 && tick < start) {
      const run = /^`+/.exec(line.slice(tick))[0];
      const close = line.indexOf(run, tick + run.length);
      const after = close < 0 ? tick + run.length : close + run.length;
      text += line.slice(i, after);
      i = after;
      continue;
    }
    text += line.slice(i, start);
    const end = line.indexOf("-->", start + 4);
    if (end < 0) return { text, open: true };
    i = end + 3;
  }
}

// Dated logs: each entry describes the tree as it was on its date.
const HISTORY = new Set(["CHANGELOG.md", "docs/rules-baseline.md"]);

// The Markdown files whose claims the doc rules read: the instructions, the roadmap and the docs
// (the validation records are dated history, so they keep the names they had).
export function docFiles(r) {
  return r
    .tracked()
    .filter((f) => f.endsWith(".md"))
    .filter((f) => !f.includes("/") || f.startsWith("docs/") || f.startsWith(".github/"))
    .filter((f) => !f.startsWith("docs/validation/") && !HISTORY.has(f))
    .sort();
}

// Where a path named in the docs lives: as written, or under static/js/, static/ or scripts/ the
// way the docs abbreviate them, or (for a bare file name) the one tracked file of that name.
export function locate(r, name) {
  const clean = name.replace(/[#?].*$/, "").replace(/:\d+(?:-\d+)?$/, "");
  for (const candidate of [clean, `static/js/${clean}`, `static/${clean}`, `scripts/${clean}`])
    if (r.trackedSet().has(candidate)) return candidate;
  if (!clean.includes("/")) {
    const matches = r.tracked().filter((f) => f.endsWith(`/${clean}`) || f === clean);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return matches;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// The rules

export const RULES = {};
const rule = (name, about, fn) => {
  RULES[name] = { name, about, fn };
};

rule("claude-md", "every CLAUDE.md is exactly `@AGENTS.md`, beside an AGENTS.md", (r) => {
  const { out, add } = collectFindings();
  for (const file of r.tracked().filter((f) => path.basename(f) === "CLAUDE.md")) {
    if (r.read(file).trim() !== "@AGENTS.md")
      add(file, 1, "CLAUDE.md holds only `@AGENTS.md`; agent instructions go in AGENTS.md");
    const agents = path.posix.join(path.posix.dirname(file), "AGENTS.md");
    if (!r.isTracked(agents)) add(file, 1, `${agents} is missing beside it`);
  }
  if (!r.isTracked("CLAUDE.md")) add("CLAUDE.md", 1, "the root CLAUDE.md is not tracked");
  return out;
});

rule("instructions-tracked", "AGENTS.md, CLAUDE.md and shared tool settings are tracked and never ignored", (r) => {
  const { out, add } = collectFindings();
  const shared = ["AGENTS.md", "CLAUDE.md", ".claude/settings.json", "biome.jsonc", "pyproject.toml", "package.json"];
  for (const file of [
    ...shared,
    ...r.tracked().filter((f) => /(^|\/)(AGENTS|CLAUDE)\.md$/.test(f) && !shared.includes(f)),
  ]) {
    if (r.ignored(file)) add(file, 1, "is matched by a .gitignore rule; shared instructions and settings stay tracked");
    else if (r.has(file) && !r.isTracked(file)) add(file, 1, "exists but is not tracked");
  }
  for (const local of [".claude/settings.local.json", ".claude/worktrees/x"])
    if (!r.ignored(local)) add(".gitignore", 1, `${local} (machine-local) must be ignored`);
  for (const [file] of indexModes(r))
    if (file === ".claude/settings.local.json" || /^\.claude\/worktrees(?:\/|$)/.test(file))
      add(file, 1, "is tracked even though it is machine-local");
  return out;
});

rule("python-test-names", "tests/test_*.py names are importable, so `unittest discover` runs them", (r) => {
  return r
    .tracked()
    .filter((f) => /^tests\/test[^/]*\.py$/.test(f) && !/^tests\/test_[a-z0-9_]+\.py$/.test(f))
    .map((file) => ({
      file,
      line: 1,
      message:
        "unittest discover imports only names made of lowercase letters, digits and underscores; this file never runs",
    }));
});

rule("browser-tests-in-ci", "each scripts/test_*.py browser check runs in a workflow", (r) => {
  const scheduled = browserChecks(r);
  return r
    .tracked()
    .filter((f) => /^scripts\/test_[^/]*\.py$/.test(f))
    .filter((f) => !scheduled.has(f))
    .map((file) => ({ file, line: 1, message: "no workflow runs this browser check" }));
});

// Node keeps a test alive through bench/runner.js's module-level MessageChannel; AGENTS.md has the
// tests that build an Autopilot end with process.exit(0) too.
rule("node-check-exit", "Node checks that build an Autopilot or load bench/runner.js end with process.exit(0)", (r) => {
  const { out, add } = collectFindings();
  const graph = r.graph();
  for (const file of r.tracked().filter((f) => /^scripts\/test_[^/]*\.mjs$/.test(f))) {
    const { code } = nodeAssertions(r, file);
    if (/(?:^|[;}])\s*process\s*\.\s*exit\s*\(\s*0\s*,?\s*\)\s*;?\s*$/.test(code)) continue;
    const why = /\bnew\s+Autopilot\s*\(/.test(code)
      ? "builds an Autopilot"
      : closure(graph, [file]).has("static/js/bench/runner.js")
        ? "loads static/js/bench/runner.js, whose MessageChannel keeps Node alive"
        : null;
    if (why) add(file, lineOf(code, code.length), `${why} but never calls process.exit(0) after its checks`);
  }
  return out;
});

// A failing assert on a World, Route, MapData or vehicle prints the whole object graph.
// A bare sim variable, or a World reached through a context or another sim object. Option objects
// such as `freeDriveOptions().world` are plain data, so only these forms count.
const SIM_ARG =
  /^(?:world|route|mapData|autopilot|fleet|vehicle|npc|ego|ctx\.world|(?:[\w$.]+\.)?world\.(?:route|car|fleet)|(?:[\w$.]+\.)?world\.[\w$]+\.world)$/;
rule("sim-asserts", "Node checks compare primitives, never sim objects, in assert's comparisons", (r) => {
  const { out, add } = collectFindings();
  for (const file of r.tracked().filter((f) => /^scripts\/test_[^/]*\.mjs$/.test(f))) {
    const text = r.read(file);
    const { code, comparisons } = nodeAssertions(r, file);
    for (const { index, from } of comparisons) {
      const compared = splitArgs(code, from).slice(0, 2);
      if (!compared.some((a) => SIM_ARG.test(a.trim()))) continue;
      const args = splitArgs(text, from).slice(0, 2).join(", ").trim();
      add(
        file,
        lineOf(text, index),
        `${text.slice(index, from - 1).trim()} on a sim object (${args}); a failure prints its whole graph: compare ids or use assert.ok(a === b, ...)`,
      );
    }
  }
  return out;
});

// The top-level comma-separated arguments of a call whose "(" ends just before `from`.
export function splitArgs(text, from) {
  const args = [];
  let depth = 0;
  let current = "";
  let quote = null;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      current += c;
      if (c === "\\") current += text[++i] ?? "";
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    if ("([{".includes(c)) depth++;
    if (")]}".includes(c)) {
      if (depth === 0) break;
      depth--;
    }
    if (c === "," && depth === 0) {
      args.push(current);
      current = "";
      continue;
    }
    current += c;
  }
  args.push(current);
  return args;
}

rule("workflow-paths", "every repository path a workflow names exists", (r) => {
  const { out, add } = collectFindings();
  for (const file of r.tracked().filter((f) => /^\.github\/workflows\/.*\.ya?ml$/.test(f))) {
    const text = r.read(file);
    for (const m of text.matchAll(/(?<![\w./$-])((?:scripts|tests|\.github|static|jev|data)\/[\w./-]*\w)/g)) {
      const p = m[1];
      if (/[*$]/.test(p) || p.endsWith("/") || /[*$]/.test(text[m.index + p.length] ?? "")) continue;
      if (!r.has(p) && !r.tracked().some((f) => f.startsWith(`${p}/`)))
        add(file, lineOf(text, m.index), `names ${p}, which does not exist`);
    }
  }
  return out;
});

rule("tool-config", "package.json runs only Biome, and Biome and Ruff leave out the vendored and data trees", (r) => {
  const { out, add } = collectFindings();
  const pkg = JSON.parse(r.read("package.json"));
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  if (deps.join() !== "@biomejs/biome")
    add("package.json", 1, `Biome is the only npm package (found ${deps.join(", ") || "none"})`);
  for (const [name, command] of Object.entries(pkg.scripts ?? {}))
    if (!/^biome\b/.test(command)) add("package.json", 1, `script ${name} runs ${command}, not Biome`);
  for (const name of ["lint", "format"])
    if (!pkg.scripts?.[name]) add("package.json", 1, `npm run ${name} is missing (AGENTS.md uses it)`);
  if (pkg.scripts?.lint && !pkg.scripts.lint.includes("--error-on-warnings"))
    add("package.json", 1, "npm run lint fails on warnings (--error-on-warnings)");
  const biome = r.read("biome.jsonc");
  const { code, strings } = mask(biome);
  const start = [...strings].find(([, value]) => value === "includes")?.[0];
  if (start === undefined) return out;
  const end = code.indexOf("]", start);
  const patterns = [...strings].filter(([at]) => at > start && at < end);
  const reached = new Set();
  for (const file of [...r.tracked(), ...GENERATED]) {
    if (!/^(static\/vendor|data)\//.test(file)) continue;
    let included;
    for (const [at, glob] of patterns) {
      const pattern = glob.replace(/^!!?/, "").replace(/^\.\//, "").replace(/\/$/, "");
      if (!file.startsWith(`${pattern}/`) && !path.posix.matchesGlob(file, pattern)) continue;
      included = glob.startsWith("!") ? undefined : at;
      if (glob.startsWith("!!")) break;
    }
    if (included !== undefined) reached.add(included);
  }
  for (const at of reached)
    add(
      "biome.jsonc",
      lineOf(biome, at),
      `"${strings.get(at)}" reaches static/vendor/ or data/, which Biome leaves out`,
    );
  return out;
});

rule("node-version", "every workflow and the Boat bootstrap use Node 22, as AGENTS.md says", (r) => {
  const { out, add } = collectFindings();
  for (const file of r.tracked().filter((f) => /^\.github\/workflows\/.*\.ya?ml$/.test(f))) {
    const text = r.read(file);
    for (const m of text.matchAll(/node-version:\s*['"]?([^'"\n]+)/g)) {
      const v = m[1].trim();
      if (v.startsWith("${{")) continue;
      if (!/^22(?:\.|$)/.test(v)) add(file, lineOf(text, m.index), `node-version ${v}; the checks run on Node 22`);
    }
  }
  const boat = r.read("scripts/boat-check.sh");
  const majors = new Set([...boat.matchAll(/\bv(\d+)(?:\\\.|\.x)/g)].map((m) => m[1]));
  for (const major of majors)
    if (major !== "22") add("scripts/boat-check.sh", 1, `the Boat bootstrap installs Node ${major}, not 22`);
  if (!majors.size) add("scripts/boat-check.sh", 1, "the Boat bootstrap names no Node major version");
  return out;
});

rule("python-version", "CI's Python matches .python-version and pyproject's requires-python", (r) => {
  const { out, add } = collectFindings();
  const pinned = r.has(".python-version") ? r.read(".python-version").trim() : null;
  const floor = /requires-python\s*=\s*">=\s*(\d+\.\d+)"/.exec(r.read("pyproject.toml"))?.[1];
  const target = /target-version\s*=\s*"py(\d)(\d+)"/.exec(r.read("pyproject.toml"));
  if (floor && target && `${target[1]}.${target[2]}` !== floor)
    add("pyproject.toml", 1, `Ruff targets ${target[1]}.${target[2]} but requires-python is >=${floor}`);
  for (const file of r.tracked().filter((f) => /^\.github\/workflows\/.*\.ya?ml$/.test(f))) {
    const text = r.read(file);
    for (const m of text.matchAll(/python-version:\s*['"]?([\d.]+)/g)) {
      if (pinned && m[1] !== pinned)
        add(file, lineOf(text, m.index), `python-version ${m[1]}, but .python-version pins ${pinned}`);
    }
  }
  return out;
});

rule("reference-index", "docs/reference/README.md links every page in docs/reference/", (r) => {
  const index = r.read("docs/reference/README.md");
  return r
    .tracked()
    .filter((f) => /^docs\/reference\/[^/]+\.md$/.test(f) && f !== "docs/reference/README.md")
    .filter((f) => !new RegExp(`\\]\\(\\.?/?${escapeRegExp(path.basename(f))}(?:#[^)]*)?\\)`).test(index))
    .map((file) => ({ file: "docs/reference/README.md", line: 1, message: `does not link ${path.basename(file)}` }));
});

// "`name` in `file`" and "`name` (`file`)": the name must appear in that file.
rule("doc-identifiers", "a name the docs place in a file (`name` in `file`, `name` (`file`)) is in that file", (r) => {
  const { out, add } = collectFindings();
  const claim = /`([A-Za-z_$][\w$.]*(?:\(\))?|--[a-z][\w-]*)`\s+(?:in|\()\s*`([\w./-]+\.(?:m?js|py|sh|swift))`/g;
  for (const file of docFiles(r)) {
    const { prose } = markdownParts(r.read(file));
    for (const m of prose.matchAll(claim)) {
      const name = m[1].replace(/\(\)$/, "").split(".").at(-1);
      const where = locate(r, m[2]);
      const line = lineOf(prose, m.index);
      if (where === null) {
        add(file, line, `\`${m[2]}\` (for \`${m[1]}\`) names no file`);
        continue;
      }
      if (Array.isArray(where)) continue; // a bare name shared by several files: too vague to check
      const source = r.read(where);
      const found = name.startsWith("--")
        ? source.includes(name) || source.includes(`"${name.slice(2)}"`)
        : new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`).test(source);
      if (!found) add(file, line, `\`${m[1]}\` is not in ${where}`);
    }
  }
  return out;
});

// Backticked repository paths in prose must exist; under the selectively committed directories
// (data/runs/, data/snapshots/) they must be tracked, since a clone has only those.
const LOCAL_ONLY = new Set(["data/llm-endpoints.json", "data/decision-endpoints.json", ".env"]);
rule(
  "doc-paths",
  "repository paths named in the docs exist (and are committed under data/runs/ and data/snapshots/)",
  (r) => {
    const { out, add } = collectFindings();
    for (const file of docFiles(r)) {
      const { prose } = markdownParts(r.read(file));
      for (const m of prose.matchAll(/`((?:scripts|static|jev|tests|data|docs|\.github)\/[\w./-]*[\w/])`/g)) {
        const p = m[1].replace(/\/$/, "");
        if (LOCAL_ONLY.has(p) || /(^|\/)(my-|your-)|vN|\.\.\./.test(p)) continue;
        const line = lineOf(prose, m.index);
        const isDir = r.tracked().some((f) => f.startsWith(`${p}/`));
        if (/^data\/(?:runs|snapshots)\/[^/]+$/.test(p)) {
          if (!r.isTracked(p) && !r.isTracked(`${p}.json`))
            add(file, line, `${p} is not committed, so a clone does not have it`);
          continue;
        }
        if (r.isTracked(`${p}.json`)) continue; // a run named by its stem
        if (!r.isTracked(p) && !isDir && !(r.has(p) && !r.ignored(p))) add(file, line, `${p} does not exist`);
      }
    }
    return out;
  },
);

// `node … scripts/x.mjs --opt`, `uv run scripts/x.py --opt`, `scripts/boat-check.sh --opt`: each
// option must appear in the script's source (as --opt, or "opt" for parseOptions' name lists).
rule("doc-options", "options the docs pass to a repository script are ones that script reads", (r) => {
  const { out, add } = collectFindings();
  const cmd = /(scripts\/[\w-]+\.(?:mjs|py|sh))((?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|[^\s`|;&#)]+))*)/g;
  for (const file of docFiles(r)) {
    const text = r.read(file);
    const { prose, code } = markdownParts(text);
    const spans = [...prose.matchAll(/`([^`\n]+)`/g)].map((m) => ({ text: m[1], at: m.index, from: prose }));
    const blocks = [{ text: code, at: 0, from: code }];
    for (const span of [...spans, ...blocks]) {
      for (const m of span.text.matchAll(cmd)) {
        const script = m[1];
        if (!r.isTracked(script)) {
          if (!r.has(script)) add(file, lineOf(span.from, span.at + m.index), `runs ${script}, which does not exist`);
          continue;
        }
        const source = r.read(script);
        let rest = m[2];
        const sep = rest.search(/\s--(?:\s|$)/);
        if (sep >= 0) rest = rest.slice(0, sep); // after `--`, the options are another program's
        for (const o of rest.matchAll(/(?:^|\s)(--[a-z][\w-]*)/g)) {
          const opt = o[1];
          if (opt === "--help") continue;
          const bare = opt.slice(2);
          if (source.includes(opt) || source.includes(`"${bare}"`) || source.includes(`'${bare}'`)) continue;
          const line = lineOf(span.from, span.at + m.index);
          add(file, line, `${script} does not read ${opt}`);
        }
      }
    }
  }
  return dedupe(out);
});

const dedupe = (list) => {
  const seen = new Set();
  return list.filter((f) => {
    const key = `${f.file}:${f.line}:${f.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

// Versioned pack file names written into code must be the current PACK_VERSION's and exist.
rule("pack-filenames", "hard-coded map pack names use the current PACK_VERSION and exist", (r) => {
  const { out, add } = collectFindings();
  const version = /^PACK_VERSION\s*=\s*["']?(\d+)/m.exec(r.read("jev/osm/pack.py"))?.[1];
  const files = r.tracked().filter((f) => /^(scripts|tests|static\/js|static\/tests)\/.*\.(m?js|py)$/.test(f));
  for (const file of files) {
    const text = r.read(file);
    for (const m of text.matchAll(/([0-9a-f]{12})\.v(\d+)\.pack\.json/g)) {
      const line = lineOf(text, m.index);
      if (m[2] !== version) add(file, line, `${m[0]} is a v${m[2]} pack; PACK_VERSION is ${version}`);
      else if (!r.isTracked(`data/maps/${m[0]}`)) add(file, line, `data/maps/${m[0]} is not a committed pack`);
    }
  }
  return out;
});

rule("fixtures-used", "every committed test fixture is read by a test or script", (r) => {
  const fixtures = r.tracked().filter((f) => /^(tests\/fixtures|scripts\/fixtures|static\/tests\/fixtures)\//.test(f));
  const readers = r
    .tracked()
    .filter((f) => /^(scripts|tests|static\/tests|static\/js)\/.*\.(m?js|py)$/.test(f) && !fixtures.includes(f));
  const used = new Set();
  for (const reader of readers) {
    const text = r.read(reader);
    if (!text.includes("fixtures")) continue;
    const resolve = (ref) =>
      /^(?:\.{1,2}|fixtures)(?:\/|$)/.test(ref) ? path.posix.join(path.posix.dirname(reader), ref) : ref;
    const literals = reader.endsWith(".py") ? null : mask(text).strings;
    const paths = /["'`]((?:[\w.-]+\/)*fixtures(?:\/[\w.-]+)*)\/?["'`](?!\s*:)(?:\s*[,/]\s*["'`]([\w.-]+\.\w+)["'`])?/g;
    for (const m of text.matchAll(paths)) {
      if (literals && !literals.has(m.index)) continue;
      const ref = resolve(m[1]);
      used.add(m[2] ? path.posix.join(ref, m[2]) : ref);
    }

    // verify_jev.py reads one glob in a named directory. Only that directory's matches count.
    const dirs = /^\s*(\w+)\s*=\s*[^\n]*?["']((?:[\w.-]+\/)*fixtures(?:\/[\w.-]+)*)\/?["']/gm;
    for (const [, variable, ref] of text.matchAll(dirs)) {
      const glob = new RegExp(`\\b${variable}\\.glob\\(\\s*["']([^"']+)["']\\s*,?\\s*\\)`, "g");
      for (const [, pattern] of text.matchAll(glob))
        for (const file of fixtures)
          if (path.posix.matchesGlob(file, path.posix.join(resolve(ref), pattern))) used.add(file);
    }
  }
  return fixtures
    .filter((file) => !used.has(file))
    .map((file) => ({ file, line: 1, message: "no test or script reads this fixture" }));
});

rule("issue-templates", "issue templates carry the name and about GitHub's chooser needs", (r) => {
  const { out, add } = collectFindings();
  for (const file of r.tracked().filter((f) => /^\.github\/ISSUE_TEMPLATE\/[^/]+\.md$/.test(f))) {
    const front = /^---\n([\s\S]*?)\n---\n/.exec(r.read(file))?.[1];
    if (!front) {
      add(file, 1, "has no front matter");
      continue;
    }
    for (const key of ["name", "about"])
      if (!new RegExp(`^${key}:\\s*\\S`, "m").test(front)) add(file, 1, `front matter has no ${key}`);
  }
  // Issue bodies are not repository pages, so the templates link the default branch's files by
  // URL; each such link must name a file that exists.
  for (const file of r.tracked().filter((f) => /^\.github\/ISSUE_TEMPLATE\//.test(f))) {
    const text = r.read(file);
    for (const m of text.matchAll(/https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/blob\/main\/([^\s)#"']+)/g)) {
      if (!r.has(m[1])) add(file, lineOf(text, m.index), `links ${m[1]}, which does not exist`);
    }
  }
  return out;
});

const OPTION = /(?:^|[\s(|`])(-{1,2}[a-z][\w-]*)/g;
rule("boat-check-docs", "development.md documents every scripts/boat-check.sh option and JEV_BOAT_ variable", (r) => {
  const { out, add } = collectFindings();
  const script = r.read("scripts/boat-check.sh");
  const doc = r.read("docs/reference/development.md");
  const options = new Set([...script.matchAll(/^\s+(--[a-z]+(?:\|--[a-z]+)*)\)/gm)].flatMap((m) => m[1].split("|")));
  for (const opt of options)
    if (!doc.includes(opt)) add("docs/reference/development.md", 1, `boat-check.sh ${opt} is not documented`);
  for (const v of new Set(script.match(/JEV_BOAT_[A-Z_]+/g)))
    if (!doc.includes(v)) add("docs/reference/development.md", 1, `${v} (scripts/boat-check.sh) is not documented`);
  return out;
});

rule("node-checks-docs", "development.md documents every scripts/node_checks.mjs option", (r) => {
  const usage = /const USAGE = `([\s\S]*?)`;/.exec(r.read("scripts/node_checks.mjs"))?.[1] ?? "";
  const doc = r.read("docs/reference/development.md");
  const options = new Set(
    [...usage.matchAll(OPTION)].map((m) => m[1]).filter((o) => o.startsWith("--") && o !== "--help"),
  );
  return [...options]
    .filter((o) => !doc.includes(o))
    .map((o) => ({
      file: "docs/reference/development.md",
      line: 1,
      message: `node_checks.mjs ${o} is not documented`,
    }));
});

rule("challenge-docs", "docs/challenges.md lists every challenge by its title", (r) => {
  const doc = r.read("docs/challenges.md");
  const dir = "static/js/lab/challenges";
  return r
    .tracked()
    .filter((f) => f.startsWith(`${dir}/`) && /^[\w-]+\.js$/.test(f.slice(dir.length + 1)))
    .map((f) => {
      const text = r.read(f);
      return { file: f, compound: /\bcompound:\s*true/.test(text), title: /\btitle:\s*"([^"]+)"/.exec(text)?.[1] };
    })
    .filter(({ title }) => title && !doc.includes(`**${title}**`))
    .map(({ file, title }) => ({
      file: "docs/challenges.md",
      line: 1,
      message: `challenge "${title}" (${file}) is not listed`,
    }));
});

// Environment variables the server reads (jev/, server.py) are in the .env.example template.
rule("env-example", ".env.example lists every TYPESAFE_ and JEV_FSD_ variable the server reads", (r) => {
  const template = r.read(".env.example");
  const read = new Map();
  for (const file of r.tracked().filter((f) => f === "server.py" || /^jev\/.*\.py$/.test(f))) {
    const text = r.read(file);
    const re =
      /(?:settings|environ|env|self)\.get\(\s*["']((?:TYPESAFE|JEV_FSD)_[A-Z0-9_]*[A-Z0-9])["']|environ\[\s*["']((?:TYPESAFE|JEV_FSD)_[A-Z0-9_]*[A-Z0-9])["']\s*\]|getenv\(\s*["']((?:TYPESAFE|JEV_FSD)_[A-Z0-9_]*[A-Z0-9])["']/g;
    for (const m of text.matchAll(re)) {
      const name = m[1] ?? m[2] ?? m[3];
      if (!read.has(name)) read.set(name, { file, line: lineOf(text, m.index) });
    }
    // The single-endpoint loader builds a setting for each field in a literal tuple.
    const fields =
      /\bfor\s+(\w+)\s+in\s+[([]([^)\]]+)[)\]]\s*:\s*(?:\w+\s*=\s*)?settings\.get\(\s*["']((?:TYPESAFE|JEV_FSD)_[A-Z0-9_]*_)["']\s*\+\s*\1\.upper\(\s*\)/dg;
    for (const loop of text.matchAll(fields)) {
      for (const field of loop[2].matchAll(/["']([a-zA-Z]\w*)["']/g)) {
        const name = loop[3] + field[1].toUpperCase();
        if (!read.has(name)) read.set(name, { file, line: lineOf(text, loop.indices[2][0] + field.index) });
      }
    }
  }
  return [...read]
    .filter(([name]) => !new RegExp(`(?<![A-Z0-9_])${name}(?![A-Z0-9_])`).test(template))
    .map(([name, at]) => ({ ...at, message: `reads ${name}, which .env.example does not describe` }));
});

rule(
  "dependabot",
  "Dependabot updates the workflow actions, the uv lock and the npm lock, each with a cooldown",
  (r) => {
    const file = ".github/dependabot.yml";
    if (!r.has(file)) return [{ file, line: 1, message: "is missing" }];
    const text = r.read(file);
    const blocks = text.split(/\n\s*- package-ecosystem:\s*/).slice(1);
    const byEcosystem = new Map(blocks.map((b) => [b.split(/\s/)[0], b]));
    const { out, add } = collectFindings();
    const need = [
      ["github-actions", ".github/workflows"],
      ["uv", "uv.lock"],
      ["npm", "package-lock.json"],
    ];
    for (const [ecosystem, marker] of need) {
      if (!r.has(marker)) continue;
      const block = byEcosystem.get(ecosystem);
      if (!block) add(file, 1, `no ${ecosystem} updates, though ${marker} exists`);
      else if (!/cooldown:/.test(block))
        add(
          file,
          lineOf(text, text.indexOf(`package-ecosystem: ${ecosystem}`)),
          `${ecosystem} updates wait no cooldown`,
        );
    }
    return out;
  },
);

// "`NAME` (20)", "`NAME` (200 MiB)" or "the 9 MiB `NAME`": the documented value of a constant
// defined once in code (NAME = <arithmetic>) must be the value the code gives it.
const UNITS = {
  "": 1,
  s: 1,
  ms: 1,
  KiB: 1024,
  KB: 1024,
  MiB: 1024 ** 2,
  MB: 1024 ** 2,
  GiB: 1024 ** 3,
  GB: 1024 ** 3,
};
export function constantValue(expr) {
  const clean = expr.replace(/_/g, "").replace(/\s+/g, "");
  if (!/^[\d.*+\-/()]+$/.test(clean) || !/\d/.test(clean)) return null;
  try {
    const v = Function(`"use strict"; return (${clean});`)();
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}
rule("doc-constants", "a constant's value the docs give (`NAME` (20 MiB)) is the value the code defines", (r) => {
  const { out, add } = collectFindings();
  const defs = new Map();
  for (const file of r
    .tracked()
    .filter((f) => /^(static\/js|scripts|jev)\/.*\.(m?js|py)$/.test(f) || f === "server.py")) {
    for (const m of r.read(file).matchAll(/^\s*(?:export\s+)?(?:const\s+)?([A-Z][A-Z0-9_]{2,})\s*=\s*([^;\n]+)/gm)) {
      const value = constantValue(m[2].replace(/\s*(?:\/\/|#).*$/, ""));
      if (value === null) continue;
      if (!defs.has(m[1])) defs.set(m[1], new Set());
      defs.get(m[1]).add(value);
    }
  }
  const unit = "(KiB|KB|MiB|MB|GiB|GB|ms|s)?";
  const claims = [
    new RegExp(`\`([A-Z][A-Z0-9_]{2,})\`\\s*\\(\\s*(\\d[\\d,]*(?:\\.\\d+)?)\\s*${unit}\\s*\\)`, "g"),
    new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s*${unit}\\s+\`([A-Z][A-Z0-9_]{2,})\``, "g"),
  ];
  for (const file of docFiles(r)) {
    const { prose } = markdownParts(r.read(file));
    for (const [k, re] of claims.entries()) {
      for (const m of prose.matchAll(re)) {
        const [name, number, u] = k === 0 ? [m[1], m[2], m[3] ?? ""] : [m[3], m[1], m[2] ?? ""];
        const values = defs.get(name);
        if (values?.size !== 1) continue; // not one definition: nothing to hold it to
        const [actual] = values;
        const stated = Number(number.replace(/,/g, "")) * UNITS[u];
        if (Math.abs(actual - stated) > 1e-9 * Math.max(1, Math.abs(actual)))
          add(
            file,
            lineOf(prose, m.index),
            `\`${name}\` is ${actual / UNITS[u]}${u ? ` ${u}` : ""} in the code, not ${number}${u ? ` ${u}` : ""}`,
          );
      }
    }
  }
  return out;
});

// `?flag=` and `&flag=` in the docs are URL parameters the app reads: a string the browser code
// names, one server.py reads, or a registered feature's flag (its key in lowercase unless the
// record says otherwise).
rule("doc-url-flags", "URL parameters the docs give (`?geese=0`) are ones the app reads", (r) => {
  const { out, add } = collectFindings();
  const known = new Set();
  const sources = r.tracked().filter((f) => /^static\/.*\.(js|html)$/.test(f) && !f.startsWith("static/vendor/"));
  for (const file of sources) {
    const text = r.read(file);
    for (const m of text.matchAll(/["'`]([a-z][a-z0-9_-]*)["'`]/g)) known.add(m[1]);
    if (file.startsWith("static/js/sim/features/")) {
      for (const m of text.matchAll(/^\s{2}key:\s*"(\w+)"/gm)) known.add(m[1].toLowerCase());
      for (const m of text.matchAll(/^\s{2}flag:\s*"(\w+)"/gm)) known.add(m[1]);
    }
  }
  if (r.tracked().includes("server.py"))
    for (const m of r.read("server.py").matchAll(/\bquery\.get\(\s*"([a-z][a-z0-9_-]*)"\s*,?\s*\)/g)) known.add(m[1]);
  for (const file of docFiles(r)) {
    const { prose } = markdownParts(r.read(file));
    for (const span of prose.matchAll(/`([^`\n]*[?&][a-z][a-z0-9_-]*=[^`\n]*)`/g)) {
      // Only the app's own pages: `?x=`, `/?x=`, `/bench?x=`, `http://127.0.0.1:8322/arena?x=`; an
      // API path or another site's URL carries someone else's parameters.
      if (
        !/^(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?)?(?:\/(?:bench|arena|results|tests)?)?[?&]/.test(span[1])
      )
        continue;
      for (const m of span[1].matchAll(/[?&]([a-z][a-z0-9_-]*)=/g))
        if (!known.has(m[1])) add(file, lineOf(prose, span.index), `the app reads no URL parameter ${m[1]}`);
    }
  }
  return dedupe(out);
});

rule(
  "executable-scripts",
  "shell scripts the docs run directly (scripts/*.sh) start with a shebang and are executable",
  (r) => {
    const { out, add } = collectFindings();
    const modes = new Map(indexModes(r));
    for (const file of r.tracked().filter((f) => /^scripts\/[^/]+\.sh$/.test(f))) {
      if (!r.read(file).startsWith("#!")) add(file, 1, "starts without a #! line");
      const mode = modes.get(file);
      if (mode && mode !== "100755")
        add(file, 1, `is not executable (git mode ${mode}); git update-index --chmod=+x ${file}`);
    }
    return out;
  },
);

rule("browser-groups", "every --group a workflow or doc passes to scripts/test_browser_pages.py is one it has", (r) => {
  const script = "scripts/test_browser_pages.py";
  if (!r.has(script)) return [];
  const source = r.read(script);
  const groups = new Set(
    [...(/^GROUPS\s*=\s*\[([^\]]*)\]/m.exec(source)?.[1] ?? "").matchAll(/"([\w-]+)"/g)].map((m) => m[1]),
  );
  for (const m of (/--group",\s*choices=\(\s*\*GROUPS,([^)]*)\)/.exec(source)?.[1] ?? "").matchAll(/"([\w-]+)"/g))
    groups.add(m[1]);
  const { out, add } = collectFindings();
  const files = [...r.tracked().filter((f) => f.startsWith(".github/workflows/")), ...docFiles(r)];
  for (const file of files) {
    const text = r.read(file);
    for (const m of text.matchAll(/test_browser_pages\.py[^\n`]*?--group[ =]([\w-]+)/g))
      if (!groups.has(m[1]))
        add(file, lineOf(text, m.index), `--group ${m[1]} is not a group of ${script} (${[...groups].join(", ")})`);
  }
  return out;
});

const TEXT =
  /\.(?:m?js|py|sh|md|json|ya?ml|toml|html|css|txt|svg|jsonc)$|(?:^|\/)(?:\.gitignore|\.env\.example|\.python-version)$/;
const textFiles = (r) => r.tracked().filter((f) => TEXT.test(f) && !f.startsWith("static/vendor/"));

rule(
  "line-endings",
  "tracked text files use LF line endings (a CRLF file breaks the Boat sync's tree check and shell scripts)",
  (r) => {
    const { out, add } = collectFindings();
    for (const file of textFiles(r).filter((f) => !f.startsWith("data/"))) {
      const at = r.read(file).indexOf("\r\n");
      if (at >= 0) add(file, lineOf(r.read(file), at), "has CRLF line endings");
    }
    return out;
  },
);

// Large files belong to the map packs, the recordings and the media the docs show.
const LARGE_BYTES = 5 * 1024 * 1024;
const LARGE_OK =
  /^(?:data\/(?:maps|recordings|runs|results|submissions)\/|docs\/.*\.(?:mp4|gif|jpg|png)$|static\/vendor\/|static\/replays\/)/;
rule(
  "large-files",
  "no tracked file over 5 MiB outside the map packs, recordings, runs, vendored code and doc media",
  (r) => {
    const { out, add } = collectFindings();
    for (const file of r.tracked()) {
      if (LARGE_OK.test(file)) continue;
      let size;
      try {
        size = statSync(path.join(r.root, file)).size;
      } catch {
        continue;
      }
      if (size > LARGE_BYTES)
        add(
          file,
          1,
          `is ${(size / 2 ** 20).toFixed(1)} MiB; keep generated or binary artifacts out of the tree, or say why here`,
        );
    }
    return out;
  },
);

// Provider keys look like these; a committed one is a leaked one.
const KEY_PATTERNS = [
  [/sk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{20,}/, "an Anthropic API key"],
  [/sk-or-v1-[0-9a-f]{40,}/, "an OpenRouter API key"],
  [/sk-proj-[A-Za-z0-9_-]{20,}/, "an OpenAI project key"],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}\b/, "a GitHub token"],
  [/\bAKIA[0-9A-Z]{16}\b/, "an AWS access key id"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, "a Google API key"],
  [/\bxai-[A-Za-z0-9]{40,}\b/, "an xAI API key"],
  [/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, "a private key"],
];
rule(
  "no-secrets",
  "no tracked file is a secrets file or holds something shaped like a provider key or private key",
  (r) => {
    const { out, add } = collectFindings();
    for (const file of r.tracked()) {
      if (/(?:^|\/)\.env(?:\.[^/]*)?$/.test(file) && !file.endsWith(".env.example"))
        add(file, 1, "an environment file is committed; keys belong in the untracked .env");
      if (/\.(?:pem|key)$/.test(file)) add(file, 1, "a key file is committed");
    }
    for (const file of textFiles(r)) {
      const text = r.read(file);
      for (const [re, what] of KEY_PATTERNS) {
        const m = re.exec(text);
        if (m) add(file, lineOf(text, m.index), `holds what looks like ${what}`);
      }
    }
    return out;
  },
);

// The app refuses to save a key to .env unless git ignores it (jev/envfile.py); this keeps that true.
rule("gitignore-secrets", ".gitignore keeps .env and key files out, and never the .env.example template", (r) => {
  const { out, add } = collectFindings();
  for (const local of [".env", ".env.local", "server.pem", "id.key"])
    if (!r.ignored(local)) add(".gitignore", 1, `${local} would be committable`);
  if (r.ignored(".env.example")) add(".gitignore", 1, ".env.example is ignored, so the template cannot be committed");
  return out;
});

rule("doc-titles", "every Markdown page opens with one level-1 heading (after any front matter)", (r) => {
  const { out, add } = collectFindings();
  for (const file of docFiles(r).filter((f) => !f.startsWith(".github/") && path.basename(f) !== "CLAUDE.md")) {
    const text = r.read(file).replace(/^---\n[\s\S]*?\n---\n/, "");
    // (an HTML wrapper such as README's centred banner, or a comment, may come first)
    const first = text.split("\n").find((l) => l.trim() && !/^\s*<[^>]*>\s*$/.test(l));
    if (!first || !/^# \S/.test(first)) add(file, 1, "does not open with a `# Title` heading");
    const { prose } = markdownParts(text);
    const h1 = prose.split("\n").filter((l) => /^# \S/.test(l)).length;
    if (h1 > 1) add(file, 1, `has ${h1} level-1 headings`);
  }
  return out;
});

// "60 challenges", "sixty challenges", "Sixty hand-built scenarios" and "62 challenges and road
// tests" must agree with the registry.
const WORDS = { fifty: 50, sixty: 60, seventy: 70, eighty: 80 };
rule("challenge-count", "the number of challenges the docs give is the registry's", async (r) => {
  globalThis.document ??= { querySelector: () => null };
  const { CHALLENGES } = await import(pathToFileURL(path.join(r.root, "static/js/lab/challenges.js")).href);
  const { ROAD_TESTS } = await import(pathToFileURL(path.join(r.root, "static/js/lab/road-tests.js")).href);
  const { out, add } = collectFindings();
  // Only counts of the set itself ("the 60 challenges", "all 62 challenges and road tests", "Sixty
  // hand-built scenarios"), not how many a driver passed.
  const claim =
    /(?:\b(?:the|all|existing)\s+(\d{2,3})|\b(fifty|sixty|seventy|eighty))\s+(?:hand-built\s+)?(?:challenges|scenarios)\b(\s+and\s+road\s+tests)?/gi;
  for (const file of docFiles(r)) {
    const { prose } = markdownParts(r.read(file));
    for (const m of prose.matchAll(claim)) {
      const n = m[1] ? Number(m[1]) : WORDS[m[2].toLowerCase()];
      const both = Boolean(m[3]);
      const want = both ? CHALLENGES.length + ROAD_TESTS.length : CHALLENGES.length;
      if (n !== want)
        add(
          file,
          lineOf(prose, m.index),
          `"${m[0].trim()}": the registry has ${CHALLENGES.length} challenges${both ? ` and ${ROAD_TESTS.length} road tests` : ""}`,
        );
    }
  }
  return out;
});

export function featureTable(text) {
  const rows = [];
  const lines = text.split("\n");
  const head = lines.findIndex((l) => /^\| Feature \| Option \| Flag \| Module \|/.test(l));
  if (head < 0) return rows;
  for (let i = head + 2; i < lines.length && lines[i].startsWith("|"); i++) {
    const [feature, option, flag, modules, test, metric, seen] = tableCells(lines[i]);
    rows.push({ line: i + 1, feature, option, flag, modules, test, metric, seen });
  }
  return rows;
}

rule(
  "feature-table",
  "the table in docs/reference/opt-in-features.md matches the registry (option, flag, seen flag, modules)",
  async (r) => {
    const { out, add } = collectFindings();
    const tableFile = r.has("docs/reference/opt-in-features.md") ? "docs/reference/opt-in-features.md" : "AGENTS.md";
    const at = (line, message) => add(tableFile, line, message);
    const rows = featureTable(r.read(tableFile));
    if (!rows.length) return [{ file: tableFile, line: 1, message: "the opt-in feature table is missing" }];
    globalThis.document ??= { querySelector: () => null };
    const { FEATURES } = await import(pathToFileURL(path.join(r.root, "static/js/sim/features/index.js")).href);
    const byKey = new Map(FEATURES.map((f) => [f.key, f]));
    const listed = new Set();
    const source = r
      .tracked()
      .filter((f) => f.startsWith("static/js/") && f.endsWith(".js"))
      .map((f) => r.read(f))
      .join("\n");
    for (const row of rows) {
      const key = row.option.split(/[\s(]/)[0];
      const record = byKey.get(key);
      if (!record) {
        at(row.line, `${row.feature}: option ${key} is not a registered feature's key`);
        continue;
      }
      listed.add(key);
      const flag = record.flag ?? key.toLowerCase();
      if (row.flag !== flag) at(row.line, `${row.feature}: the flag is ${flag}, not ${row.flag}`);
      if (/\bfleet\b/.test(row.option) !== Boolean(record.buildFleet))
        at(row.line, `${row.feature}: the record ${record.buildFleet ? "builds" : "does not build"} fleet state`);
      const seen = (row.seen ?? "").replace(/`/g, "");
      const expected = record.seen ?? (key === "passCyclists" ? "option on" : "—");
      if (seen !== expected) at(row.line, `${row.feature}: the seen flag is ${expected}, not ${seen}`);
      for (const module of row.modules
        .split(",")
        .map((m) => m.trim())
        .filter(Boolean))
        if (!r.has(`static/js/sim/${module}`)) at(row.line, `${row.feature}: static/js/sim/${module} does not exist`);
      for (const metric of row.metric
        .split(",")
        .map((m) => m.trim())
        .filter((m) => m && m !== "—"))
        if (!source.includes(metric)) at(row.line, `${row.feature}: no module reports ${metric}`);
      for (const name of row.test
        .replace(/\(.*?\)/g, "")
        .split(/,|\s/)
        .map((s) => s.trim()))
        if (/^[A-Za-z]\w*(\.\w+)?$/.test(name) && !source.includes(name.split(".").at(-1)))
          at(row.line, `${row.feature}: shared test ${name} is not in static/js`);
    }
    for (const record of FEATURES)
      if (!listed.has(record.key)) at(rows[0].line, `the registered feature ${record.key} has no row`);
    return out;
  },
);

registerMore(rule, { docFiles, markdownParts });

// ---------------------------------------------------------------------------------------------

// The group a rule belongs to (ci, docs, tests or repo), for --group and --list.
export function groupOf(name) {
  for (const [group, names] of Object.entries(GROUPS)) if (names.includes(name)) return group;
  return null;
}

// Runs the named rules over a checkout. `timings`, when given, is filled with each rule's milliseconds.
export async function run(root = REPO, names = Object.keys(RULES), { timings } = {}) {
  const r = repo(root);
  const findings = [];
  for (const name of names) {
    const started = performance.now();
    const found = await RULES[name].fn(r);
    if (timings) timings[name] = performance.now() - started;
    for (const f of found) findings.push({ rule: name, ...f });
  }
  return findings.sort((a, b) => a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file) || a.line - b.line);
}

// "ci,docs": the rules of those groups, in registration order.
export function selectGroups(list) {
  const wanted = list
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const group of wanted)
    if (!Object.hasOwn(GROUPS, group))
      throw new Error(`Unknown group ${group}; the groups are ${Object.keys(GROUPS).join(", ")}.`);
  return Object.keys(RULES).filter((name) => wanted.includes(groupOf(name)));
}

// A finding's identity for a baseline: its rule, file and message. The line is left out, so an
// edit above a known finding does not make it new.
const findingKey = (f) => `${f.rule}\n${f.file}\n${f.message}`;
export const BASELINE_FORMAT = "jev-repo-baseline/1";

// The findings a baseline does not hold. Each saved finding excuses one current finding.
export function newFindings(findings, baseline) {
  const left = new Map();
  for (const f of baseline) left.set(findingKey(f), (left.get(findingKey(f)) ?? 0) + 1);
  return findings.filter((f) => {
    const n = left.get(findingKey(f)) ?? 0;
    if (!n) return true;
    left.set(findingKey(f), n - 1);
    return false;
  });
}

// A Markdown table of the rules that ran with their finding counts, then the findings.
export function summaryMarkdown(names, findings) {
  const count = (name) => findings.filter((f) => f.rule === name).length;
  const out = [
    "## Repository rules",
    "",
    findings.length
      ? `${findings.length} finding${findings.length === 1 ? "" : "s"} from ${names.length} rule${names.length === 1 ? "" : "s"}.`
      : `${names.length} rule${names.length === 1 ? "" : "s"}, no findings.`,
  ];
  if (findings.length) {
    out.push("", "| Rule | Group | Findings |", "|---|---|---|");
    for (const name of names.filter(count)) out.push(`| ${name} | ${groupOf(name) ?? ""} | ${count(name)} |`);
    out.push("", "| Where | Rule | Finding |", "|---|---|---|");
    for (const f of findings)
      out.push(`| ${f.file}:${f.line} | ${f.rule} | ${f.message.replace(/[\\|]/g, "\\$&").replace(/\n/g, " ")} |`);
  }
  return `${out.join("\n")}\n`;
}

// "doc-paths,doc-*": names, or patterns with * standing for any run of characters.
export function selectRules(list) {
  const picked = new Set();
  for (const item of list
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const re = new RegExp(`^${item.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
    const matches = Object.keys(RULES).filter((name) => re.test(name));
    if (!matches.length) throw new Error(`Unknown rule ${item}; --list shows them.`);
    for (const name of matches) picked.add(name);
  }
  return [...picked];
}

// The feature-table and challenge-count rules import the registry's .js modules, which Node
// parses as ES modules only after warning that package.json gives no type; that warning is not a
// finding, so the CLI keeps it out of its output (and out of CI's annotations).
function quietTypelessWarning() {
  const emitWarning = process.emitWarning.bind(process);
  process.emitWarning = (warning, ...rest) => {
    const code = typeof rest[0] === "object" ? rest[0]?.code : rest[1];
    if (code === "MODULE_TYPELESS_PACKAGE_JSON") return;
    return emitWarning(warning, ...rest);
  };
}

async function main(argv) {
  quietTypelessWarning();
  const { help, args } = parseOptions(
    argv,
    ["rule", "group", "json", "changed", "since", "baseline", "save-baseline", "summary"],
    ["list", "github", "timings"],
  );
  if (help) return showHelp(USAGE);
  if (args.list) {
    for (const r of Object.values(RULES))
      console.log(`${r.name.padEnd(22)} ${(groupOf(r.name) ?? "").padEnd(6)} ${r.about}`);
    return 0;
  }
  if (args.changed !== undefined && args.since !== undefined)
    throw new Error("--changed and --since each name the changed files; use one.");
  if (args.baseline !== undefined && args["save-baseline"] !== undefined)
    throw new Error("--baseline reads a baseline and --save-baseline writes one; use one.");
  checkFiles(
    { baseline: args.baseline },
    { "save-baseline": args["save-baseline"], summary: args.summary, json: args.json === "-" ? null : args.json },
  );
  let names = args.rule ? selectRules(args.rule) : Object.keys(RULES);
  if (args.group) {
    const grouped = new Set(selectGroups(args.group));
    names = names.filter((name) => grouped.has(name));
    if (!names.length) throw new Error("No rule is in both --rule and --group.");
  }
  let changed = null;
  if (args.changed !== undefined)
    changed = (args.changed === "-" ? readFileSync(0, "utf8").split("\n") : args.changed.split(","))
      .map((f) => f.trim())
      .filter(Boolean);
  else if (args.since !== undefined) {
    try {
      changed = changedSince(REPO, args.since);
    } catch (error) {
      throw new Error(
        `Cannot list the files changed since ${args.since}: ${String(error.stderr || error.message).trim()}`,
      );
    }
  }
  const timings = args.timings ? {} : undefined;
  let findings = await run(REPO, names, { timings });
  if (changed) {
    const set = new Set(changed);
    findings = findings.filter((f) => set.has(f.file));
  }
  if (args["save-baseline"]) {
    const file = args["save-baseline"];
    const text = `${JSON.stringify({ format: BASELINE_FORMAT, findings }, null, 2)}\n`;
    writeArtifact(file, text, { gzip: file.endsWith(".gz") });
    console.error(
      `check_repo: saved ${findings.length} finding${findings.length === 1 ? "" : "s"} as the baseline ${args["save-baseline"]}`,
    );
    return 0;
  }
  let known = 0;
  if (args.baseline) {
    const saved = readJson(args.baseline);
    if (saved?.format !== BASELINE_FORMAT || !Array.isArray(saved.findings))
      throw new Error(`${args.baseline} is not a ${BASELINE_FORMAT} file (--save-baseline writes one).`);
    const fresh = newFindings(findings, saved.findings);
    known = findings.length - fresh.length;
    findings = fresh;
  }
  const report = args.json === "-" ? console.error : console.log;
  for (const f of findings) {
    if (args.github) report(`::error file=${f.file},line=${f.line},title=${f.rule}::${annotate(f.message)}`);
    else report(`${f.file}:${f.line}: ${f.rule}: ${f.message}`);
  }
  const scope = `${changed ? ` in ${changed.length} changed file${changed.length === 1 ? "" : "s"}` : ""}${known ? ` (${known} in the baseline)` : ""}`;
  console.error(
    findings.length
      ? `check_repo: ${findings.length} finding${findings.length === 1 ? "" : "s"} from ${names.length} rule${names.length === 1 ? "" : "s"}${scope}`
      : `check_repo: ${names.length} rule${names.length === 1 ? "" : "s"}, no findings${scope}`,
  );
  if (timings) {
    const rows = Object.entries(timings).sort((a, b) => b[1] - a[1]);
    const total = rows.reduce((sum, [, ms]) => sum + ms, 0);
    for (const [name, ms] of rows) console.error(`${String(Math.round(ms)).padStart(7)} ms  ${name}`);
    console.error(`${String(Math.round(total)).padStart(7)} ms  total`);
  }
  if (args.summary) appendFileSync(args.summary, summaryMarkdown(names, findings));
  if (args.json) {
    const text = `${JSON.stringify(findings, null, 2)}\n`;
    if (args.json === "-") process.stdout.write(text);
    else writeArtifact(args.json, text, { gzip: args.json.endsWith(".gz") });
  }
  return findings.length ? 1 : 0;
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(`check_repo: ${err.message}`);
      process.exitCode = 2;
    },
  );
}
