// More repository rules for scripts/check_repo.mjs: how the workflows are wired (read through
// scripts/workflow_tools.mjs), files every machine and tool can read, the changelog's structure,
// and the structure of the docs. check_repo.mjs registers these beside its own rules; this file
// holds them so that one stays readable.
import { execFileSync, spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import { checkChangelog, projectVersion } from "./changelog.mjs";
import { mask } from "./import_graph.mjs";
import { DOC as INDEX_DOC, refreshIndex, scriptIndex } from "./script_index.mjs";
import {
  actionUses,
  DOC as CI_DOC,
  expandMatrix,
  gates,
  jobsOf,
  jobSteps,
  lineOf as yamlLine,
  matrixLegs,
  parseYaml,
  readCron,
  refreshDoc,
  stepEnabled,
} from "./workflow_tools.mjs";

// The workflows of a checkout as { file, name, text, doc }, read through the rule's repo view so a
// test tree works; a file that does not parse is left to the workflow-yaml rule.
function workflows(r) {
  if (!r._workflows) {
    r._workflows = [];
    for (const file of r.tracked().filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f))) {
      try {
        const text = r.read(file);
        const doc = parseYaml(text);
        if (doc && typeof doc === "object") r._workflows.push({ file, name: doc.name ?? file, text, doc });
      } catch {
        // reported by workflow-yaml
      }
    }
  }
  return r._workflows;
}

const steps = (job) => (Array.isArray(job?.steps) ? job.steps : []);

function repeatedArtifact(w, job, step, legs) {
  const env = { ...w.doc.env, ...job.env, ...step.env };
  const template = String(step.with?.name ?? "artifact").replace(
    /\$\{\{\s*env\.([\w-]+)\s*\}\}/g,
    (all, key) => env[key] ?? all,
  );
  if (legs === null) return /matrix\.|strategy\.job-index/.test(template) ? null : [template, "several"];
  const counts = new Map();
  for (const [index, leg] of legs.entries()) {
    if (stepEnabled(step.if, leg, index) === false) continue;
    // In compound expressions (such as format), identical inputs still imply identical names.
    const name = template.replace(/\$\{\{\s*(.*?)\s*\}\}/g, (_, expr) =>
      expr.replace(/\bmatrix\.([\w-]+)|\bstrategy\.job-index\b/g, (_ref, key) =>
        key === undefined ? index : (leg[key] ?? ""),
      ),
    );
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].find(([, count]) => count > 1);
}

// Follow the script matrix through the step environment, including demo.yml's one-command-per-line loop.
export function browserChecks(r) {
  const found = new Set();
  const collect = (script, env) => {
    for (const command of script.split(/[\n;&|]/)) {
      const expanded = command.trim().replace(/\$\{(\w+)\}|\$(\w+)/g, (all, a, b) => env[a ?? b] ?? all);
      const args = expanded.split(/\s+/);
      let i = 0;
      if (args[0] === "uv" && args[1] === "run") {
        i = 2;
        while (/^--[\w-]+$/.test(args[i])) i += args[i] === "--with" ? 2 : 1;
      }
      if (/^python(?:3(?:\.\d+)?)?$/.test(args[i])) {
        i++;
        while (/^-\S+$/.test(args[i])) i++;
      }
      const m = /^(?:\.\/)?(?:scripts\/)?(test_[\w.-]+\.py)$/.exec(args[i]);
      if (m) found.add(`scripts/${m[1]}`);
    }
  };
  for (const w of workflows(r)) {
    const jobs = jobsOf(w);
    if (!jobs.length && w.doc.run) jobs.push({ job: { steps: [w.doc] } });
    for (const { job } of jobs) {
      for (const [index, leg] of (matrixLegs(job) ?? [{}]).entries()) {
        for (const { run, env } of jobSteps(w, job, leg, index)) {
          if (!run) continue;
          const script = expandMatrix(run, leg)
            .replace(/\\\n/g, " ")
            .replace(/(^|\s)#.*$/gm, "$1")
            .replace(/["']/g, "");
          const loop = /\bwhile\s+read\b[^;\n]*\s+(\w+)\s*;\s*do\b([\s\S]*?)\bdone\s*<<<\s*\$\{?(\w+)/g;
          for (const [, args, body, key] of script.matchAll(loop))
            for (const line of (env[key] ?? "").split("\n"))
              collect(body.replace(`\${${args}[@]}`, line), { ...env, [args]: line });
          collect(script, env);
        }
      }
    }
  }
  return found;
}

// A shell script with its quoted strings and comments blanked, so a "|" inside one is not a pipe.
function unquoted(script) {
  return script
    .replace(/'[^']*'/g, "''")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/(^|\s)#.*$/gm, "$1");
}

// The cells of one Markdown table row: split on "|" outside code spans, with "\|" kept as text.
export function tableCells(line) {
  const cells = [];
  let cell = "";
  let ticks = 0;
  const text = line.trim();
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && text[i + 1] === "|") {
      cell += "\\|";
      i++;
    } else if (c === "`") {
      const run = /^`+/.exec(text.slice(i))[0];
      if (!ticks) {
        // a code span opens only if the same run closes it later on the line
        if (text.indexOf(run, i + run.length) >= 0) ticks = run.length;
      } else if (run.length === ticks) ticks = 0;
      cell += run;
      i += run.length - 1;
    } else if (c === "|" && !ticks) {
      cells.push(cell);
      cell = "";
    } else cell += c;
  }
  cells.push(cell);
  if (text.startsWith("|")) cells.shift();
  if (text.endsWith("|") && !text.endsWith("\\|")) cells.pop();
  return cells.map((s) => s.trim());
}

const DELIMITER = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

// The tables of Markdown prose as { line, columns, rows: [{ line, cells }] }.
export function markdownTables(prose) {
  const lines = prose.split("\n");
  const tables = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].includes("|") || !DELIMITER.test(lines[i + 1]) || !lines[i + 1].includes("-")) continue;
    const columns = tableCells(lines[i]).length;
    if (tableCells(lines[i + 1]).length !== columns) continue;
    const table = { line: i + 1, columns, rows: [] };
    let j = i + 2;
    for (; j < lines.length && lines[j].trim() && lines[j].includes("|"); j++)
      table.rows.push({ line: j + 1, cells: tableCells(lines[j]).length });
    tables.push(table);
    i = j - 1;
  }
  return tables;
}

// The line on which a fenced code block opens and never closes, or 0.
export function openFence(text) {
  let fence = null;
  let opened = 0;
  text.split("\n").forEach((line, index) => {
    const m = /^\s{0,3}(?:>\s?)*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!m) return;
    if (!fence) {
      if (m[1][0] === "`" && m[2].includes("`")) return;
      fence = m[1];
      opened = index + 1;
    } else if (m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null;
  });
  return fence ? opened : 0;
}

// Simple .editorconfig reading: { root, sections: [{ glob, values }] }.
export function readEditorconfig(text) {
  const out = { root: false, sections: [] };
  let section = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const head = /^\[(.+)\]$/.exec(line);
    if (head) {
      section = { glob: head[1], values: {} };
      out.sections.push(section);
      continue;
    }
    const pair = /^([\w-]+)\s*=\s*(.*)$/.exec(line);
    if (!pair) continue;
    if (section) section.values[pair[1].toLowerCase()] = pair[2].trim().toLowerCase();
    else if (pair[1].toLowerCase() === "root") out.root = pair[2].trim().toLowerCase() === "true";
  }
  return out;
}

// Whether an editorconfig glob such as "*.{js,mjs}" covers a file extension.
const covers = (glob, extension) => {
  const braces = /^\*\.\{([^}]+)\}$/.exec(glob);
  if (braces) return braces[1].split(",").includes(extension);
  return glob === `*.${extension}`;
};

// A .gitattributes pattern as a regular expression over repository paths.
export function attributePattern(pattern) {
  const anchored = pattern.includes("/");
  const body = pattern
    .replace(/^\//, "")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "\uE000")
    .replace(/\*\*/g, "\uE001")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\uE000/g, "(?:.*/)?")
    .replace(/\uE001/g, ".*");
  return new RegExp(`${anchored ? "^" : "(?:^|/)"}${body}$`);
}

// Trees a reviewer never reads line by line: GitHub folds a path marked linguist-generated or
// linguist-vendored in a pull request's diff.
export const GENERATED = [
  "static/vendor/three/build/three.module.js",
  "data/maps/kitsilano.v6.pack.json",
  "data/results.json",
  "data/recordings/x.json.gz",
  "data/runs/x.json",
  "package-lock.json",
  "uv.lock",
];

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

const COMPARE =
  /^(?:equal|strictEqual|deepEqual|deepStrictEqual|partialDeepStrictEqual|notEqual|notStrictEqual|notDeepEqual|notDeepStrictEqual)$/;

// The same masked source tells empty-checks which checks run and sim-asserts which calls can print a graph.
export function nodeAssertions(r, file) {
  r._assertions ??= new Map();
  if (r._assertions.has(file)) return r._assertions.get(file);
  const { code, strings } = mask(r.read(file));
  const objects = new Set(["assert"]);
  const safe = new Set();
  const named = new Map();
  const imports = /\bimport\s+(?:([\w$]+)\s*,?\s*)?(?:\*\s*as\s+([\w$]+)|\{([^}]*)\})?\s*from\s*["']/g;
  for (const m of code.matchAll(imports)) {
    const spec = strings.get(m.index + m[0].length - 1);
    const guarded = spec === "./safe_assert.mjs";
    if (!guarded && !/^(?:node:)?assert(?:\/strict)?$/.test(spec)) continue;
    const bind = (name) => {
      objects.add(name);
      if (guarded) safe.add(name);
    };
    if (m[1]) bind(m[1]);
    if (m[2]) bind(m[2]);
    for (const item of (m[3] ?? "").split(",")) {
      const [name, local = name] = item.trim().split(/\s+as\s+/);
      if (name === "default" || name === "strict") bind(local);
      else if (name && (!guarded || name === "same" || name === "near")) named.set(local, name);
    }
  }
  const comparisons = [];
  const failure = /\bthrow\s+|\bprocess\s*\.\s*(?:exit\s*\(|exitCode\s*=(?!=))\s*(?!0\s*(?:[,);]|$))[\w$!+-]/m;
  let checked = failure.test(code);
  const calls = /(?<![\w$.])([\w$]+)(?:\s*\.\s*(?:strict\s*\.\s*)?([\w$]+))?\s*\(/g;
  for (const m of code.matchAll(calls)) {
    const [, name, member] = m;
    const method = member ? objects.has(name) && member : named.get(name);
    const helper = !member && /^(?:assert|expect|check)(?:[A-Z_]\w*)?$/.test(name);
    if (!checked && (objects.has(name) || method || helper)) checked = !/\bfunction\s*$/.test(code.slice(0, m.index));
    if (method && !safe.has(name) && COMPARE.test(method))
      comparisons.push({ index: m.index, from: m.index + m[0].length });
  }
  const result = { code, comparisons, checked };
  r._assertions.set(file, result);
  return result;
}

// Keep every stage of a conflicted path, including links with no target in the checkout.
export function indexModes(r) {
  if (r._indexModes) return r._indexModes;
  r._indexModes = [];
  try {
    const raw = execFileSync("git", ["ls-files", "-s", "-z"], {
      cwd: r.root,
      encoding: "utf8",
      maxBuffer: 64 << 20,
      stdio: ["ignore", "pipe", "ignore"],
    });
    for (const entry of raw.split("\0")) {
      if (entry) r._indexModes.push([entry.slice(entry.indexOf("\t") + 1), entry.split(" ", 1)[0]]);
    }
  } catch {
    // Outside a Git checkout there are no modes to check.
  }
  return r._indexModes;
}

export const lineOf = (text, offset) => text.slice(0, offset).split("\n").length;

export function collectFindings() {
  const out = [];
  const add = (file, line, message) => out.push({ file, line, message });
  return { out, add };
}

export function registerMore(rule, { docFiles, markdownParts }) {
  // -------------------------------------------------------------------------------------------
  // CI wiring

  rule("workflow-yaml", "every workflow and .github YAML file parses, with no key given twice", (r) => {
    const { out, add } = collectFindings();
    for (const file of r.tracked().filter((f) => /^\.github\/.*\.ya?ml$/.test(f))) {
      try {
        const doc = parseYaml(r.read(file));
        if (!doc || typeof doc !== "object") add(file, 1, "the file holds no mapping");
      } catch (error) {
        const line = Number(/^line (\d+)/.exec(error.message)?.[1] ?? 1);
        add(file, line, error.message.replace(/^line \d+: /, ""));
      }
    }
    return out;
  });

  rule(
    "run-expressions",
    "no workflow `run:` script holds a $\u007b{ }} expression: values reach a script through `env:`",
    (r) => {
      const { out, add } = collectFindings();
      for (const w of workflows(r))
        for (const { id, job } of jobsOf(w))
          for (const step of steps(job)) {
            if (typeof step?.run !== "string") continue;
            const base = yamlLine(step, "run");
            const block = /^\s*run:\s*[|>]/.test(w.text.split("\n")[base - 1] ?? "") ? 1 : 0;
            step.run.split("\n").forEach((text, index) => {
              const m = /\$\{\{\s*([^}]*?)\s*\}\}/.exec(text);
              if (m)
                add(
                  w.file,
                  base + block + index,
                  `job ${id}: \${{ ${m[1]} }} is pasted into the script before the shell reads it; set it in the step's env and use "$NAME"`,
                );
            });
          }
      return out;
    },
  );

  rule("gate-needs", "each gate job (a required check) waits for every other job of its workflow", (r) => {
    const { out, add } = collectFindings();
    for (const w of workflows(r))
      for (const gate of gates(w))
        if (gate.missing.length)
          add(
            w.file,
            yamlLine(w.doc.jobs, gate.id),
            `the gate ${gate.name} does not wait for ${gate.missing.join(", ")}: add ${gate.missing.length === 1 ? "it" : "them"} to its needs, or the check passes whatever ${gate.missing.length === 1 ? "that job does" : "those jobs do"}`,
          );
    return out;
  });

  rule(
    "workflow-permissions",
    "each workflow grants read-only permissions at the top, and a job that writes says so itself",
    (r) => {
      const { out, add } = collectFindings();
      for (const w of workflows(r)) {
        const top = w.doc.permissions;
        if (top === undefined) {
          add(w.file, 1, "no top-level `permissions`: the token gets the repository's default, which may write");
        } else if (typeof top === "string") {
          if (top !== "read-all")
            add(
              w.file,
              yamlLine(w.doc, "permissions"),
              `top-level permissions are ${top}; grant read access there and write access in the job that needs it`,
            );
        } else {
          for (const [scope, level] of Object.entries(top ?? {}))
            if (level === "write")
              add(
                w.file,
                yamlLine(top, scope),
                `${scope}: write is granted to every job; move it to the job that needs it`,
              );
        }
        for (const { id, job } of jobsOf(w))
          if (job.permissions === "write-all")
            add(w.file, yamlLine(job, "permissions"), `job ${id} takes write-all; name the scopes it writes`);
      }
      return out;
    },
  );

  rule(
    "schedule-spread",
    "scheduled benchmark workflows run on different weekdays, and no schedule fires on the hour",
    (r) => {
      const { out, add } = collectFindings();
      const heavy = new Map();
      for (const w of workflows(r)) {
        const entries = Array.isArray(w.doc.on?.schedule) ? w.doc.on.schedule : [];
        const drives = /scripts\/(soak\.mjs|bench_node\.mjs|report_replay_drift\.py)/.test(w.text);
        for (const entry of entries) {
          const line = yamlLine(entry, "cron");
          const cron = readCron(entry?.cron);
          if (!cron) {
            add(w.file, line, `cron "${entry?.cron}" is not five fields of numbers, lists and *`);
            continue;
          }
          if (cron.minute === 0)
            add(
              w.file,
              line,
              "the schedule fires on the hour, when GitHub's queue is longest and runs start late; pick another minute",
            );
          if (!drives) continue;
          for (const day of cron.days ?? [0, 1, 2, 3, 4, 5, 6]) {
            const other = heavy.get(day);
            if (other && other.file !== w.file)
              add(
                w.file,
                line,
                `runs drives on the same weekday as ${other.file}; two benchmark workflows at once slow each other, so give each its own day`,
              );
            else heavy.set(day, { file: w.file });
          }
        }
      }
      return out;
    },
  );

  rule("action-versions", "an action is pinned to one commit and one version in every workflow that uses it", (r) => {
    const { out, add } = collectFindings();
    const first = new Map();
    for (const use of actionUses(workflows(r))) {
      const seen = first.get(use.action);
      if (!seen) {
        first.set(use.action, use);
        continue;
      }
      if (seen.ref !== use.ref || seen.version !== use.version)
        add(
          use.file,
          use.line,
          `${use.action} is ${use.version ?? "unversioned"} (${use.ref.slice(0, 12)}) here and ${seen.version ?? "unversioned"} (${seen.ref.slice(0, 12)}) in ${seen.file}; use one`,
        );
    }
    return out;
  });

  rule("required-checks", "every job has a name, and the checks AGENTS.md says main requires are job names", (r) => {
    const { out, add } = collectFindings();
    const names = new Set();
    for (const w of workflows(r))
      for (const { id, job } of jobsOf(w)) {
        if (typeof job.name !== "string" || !job.name.trim())
          add(w.file, yamlLine(w.doc.jobs, id), `job ${id} has no name; the checks page would show its id`);
        else names.add(job.name);
      }
    if (!r.has("AGENTS.md")) return out;
    const text = r.read("AGENTS.md");
    const m = /ruleset requires \w+ checks?:([\s\S]*?)\.(?:\s|$)/.exec(text);
    if (!m) return out;
    const line = lineOf(text, m.index);
    for (const [, name] of m[1].matchAll(/`([^`]+)`/g)) {
      if (/\.ya?ml$/.test(name)) {
        if (!r.has(`.github/workflows/${name}`)) add("AGENTS.md", line, `there is no workflow ${name}`);
      } else if (!names.has(name))
        add("AGENTS.md", line, `no workflow job is named "${name}", so the required check would never report`);
    }
    return out;
  });

  rule(
    "workflow-timeouts",
    "every workflow job sets timeout-minutes, so a hung job cannot hold a runner for six hours",
    (r) => {
      const { out, add } = collectFindings();
      for (const w of workflows(r))
        for (const { id, job } of jobsOf(w))
          if (job?.["timeout-minutes"] === undefined && job?.uses === undefined)
            add(w.file, yamlLine(w.doc.jobs, id), `job ${id} sets no timeout-minutes`);
      return out;
    },
  );

  rule("run-pipefail", "a workflow script that pipes one command into another sets pipefail", (r) => {
    const { out, add } = collectFindings();
    for (const w of workflows(r))
      for (const { id, job } of jobsOf(w))
        for (const step of steps(job)) {
          if (typeof step?.run !== "string" || step.shell !== undefined) continue;
          const script = unquoted(step.run);
          if (!/[^|&>]\|(?![|&])/.test(script) || /set -[a-z]*o pipefail|set -o pipefail/.test(step.run)) continue;
          add(
            w.file,
            yamlLine(step, "run"),
            `job ${id}: the script pipes without \`set -o pipefail\`, so a failure before the last command of the pipe passes the step`,
          );
        }
    return out;
  });

  rule("artifact-names", "an artifact uploaded from a matrix job is named for its leg", (r) => {
    const { out, add } = collectFindings();
    for (const w of workflows(r))
      for (const { id, job } of jobsOf(w)) {
        const legs = matrixLegs(job);
        if (legs && legs.length < 2) continue;
        for (const step of steps(job)) {
          if (!/^actions\/upload-artifact@/.test(String(step?.uses ?? ""))) continue;
          const collision = repeatedArtifact(w, job, step, legs);
          if (!collision) continue;
          const [name, count] = collision;
          const total = legs?.length ?? "several";
          const from = count === total ? "each" : `${count} of them`;
          add(
            w.file,
            yamlLine(step, "uses"),
            `job ${id} runs ${total} legs and uploads "${name}" from ${from}; a second upload of one name fails, so put a unique matrix value or strategy.job-index in the name`,
          );
        }
      }
    return out;
  });

  rule(
    "report-only-jobs",
    "a job that may fail without failing the run is read by a later job that reports it",
    (r) => {
      const { out, add } = collectFindings();
      for (const w of workflows(r)) {
        const all = jobsOf(w);
        for (const { id, job } of all) {
          if (job["continue-on-error"] !== true) continue;
          if (!all.some((o) => o.id !== id && [].concat(o.job.needs ?? []).includes(id)))
            add(
              w.file,
              yamlLine(job, "continue-on-error"),
              `job ${id} is report-only and no job waits for it, so nothing lists what failed`,
            );
        }
      }
      return out;
    },
  );

  function tableFindings(file, page, fresh, marker, message) {
    const start = `<!-- ${marker}:start -->`;
    if (fresh === null)
      return [{ file, line: 1, message: `the page has no ${start} and <!-- ${marker}:end --> markers` }];
    if (fresh === page) return [];
    return [{ file, line: lineOf(page, page.indexOf(start)), message }];
  }

  rule("ci-doc", `the workflow table in ${CI_DOC} is the one scripts/workflow_tools.mjs generates`, (r) => {
    if (!r.has(CI_DOC)) return [];
    const page = r.read(CI_DOC);
    return tableFindings(
      CI_DOC,
      page,
      refreshDoc(page, workflows(r)),
      "workflows",
      "the workflow table is out of date; run node scripts/workflow_tools.mjs --doc --write",
    );
  });

  rule("script-index", `the table in ${INDEX_DOC} is the one scripts/script_index.mjs generates`, (r) => {
    if (!r.has(INDEX_DOC) || !r.has("scripts")) return [];
    const page = r.read(INDEX_DOC);
    return tableFindings(
      INDEX_DOC,
      page,
      refreshIndex(page, scriptIndex(r.root)),
      "scripts",
      "the script table is out of date; run node scripts/script_index.mjs --write",
    );
  });

  // -------------------------------------------------------------------------------------------
  // Files every machine and tool can read

  rule("shell-syntax", "every tracked shell script parses (`bash -n`)", (r) => {
    const { out, add } = collectFindings();
    for (const file of r.tracked().filter((f) => f.endsWith(".sh"))) {
      const run = spawnSync("bash", ["-n", path.join(r.root, file)], { encoding: "utf8" });
      if (run.error) return [];
      if (run.status !== 0) {
        const m = /line (\d+): (.*)/.exec(run.stderr);
        add(file, Number(m?.[1] ?? 1), m?.[2] ?? run.stderr.trim());
      }
    }
    return out;
  });

  rule("json-syntax", "tracked JSON files outside the data and vendored trees parse", (r) => {
    const { out, add } = collectFindings();
    for (const file of r.tracked().filter((f) => f.endsWith(".json") && !/^(data|static\/vendor)\//.test(f))) {
      if (statSync(path.join(r.root, file)).size > 4 << 20) continue;
      try {
        JSON.parse(r.read(file).replace(/^﻿/, ""));
      } catch (error) {
        const at = Number(/position (\d+)/.exec(error.message)?.[1] ?? 0);
        add(file, lineOf(r.read(file), at), `not JSON: ${error.message}`);
      }
    }
    return out;
  });

  rule(
    "portable-paths",
    "no tracked path is a symbolic link, differs from another only by case, or is a name Windows refuses",
    (r) => {
      const { out, add } = collectFindings();
      for (const [file, mode] of indexModes(r)) {
        if (mode === "120000")
          add(
            file,
            1,
            "a symbolic link: the Boat sync, the demo build and Windows checkouts do not follow it; commit the file",
          );
      }
      const folded = new Map();
      for (const file of r.tracked()) {
        const key = file.toLowerCase();
        if (folded.has(key))
          add(
            file,
            1,
            `differs from ${folded.get(key)} only by case; one replaces the other on a Mac or Windows checkout`,
          );
        else folded.set(key, file);
        for (const part of file.split("/")) {
          if (/[<>:"|?*\\]/.test(part) || /[. ]$/.test(part) || WINDOWS_RESERVED.test(part)) {
            add(file, 1, `"${part}" is not a file name Windows accepts`);
            break;
          }
        }
      }
      return out;
    },
  );

  rule("editorconfig", ".editorconfig gives editors the indent and line width Biome and Ruff enforce", (r) => {
    const file = ".editorconfig";
    if (!r.isTracked(file)) return [{ file, line: 1, message: "there is no tracked .editorconfig" }];
    const config = readEditorconfig(r.read(file));
    const { out, add } = collectFindings();
    const at = (message) => add(file, 1, message);
    if (!config.root) at("`root = true` is missing, so an editor keeps reading parent directories");
    const value = (extension, key) => {
      let found;
      for (const section of config.sections)
        if ((section.glob === "*" || covers(section.glob, extension)) && key in section.values)
          found = section.values[key];
      return found;
    };
    const expect = (extension, key, wanted, source) => {
      const got = value(extension, key);
      if (got !== String(wanted)) at(`*.${extension}: ${key} is ${got ?? "unset"} but ${source} uses ${wanted}`);
    };
    if (value("md", "end_of_line") !== "lf")
      at("end_of_line = lf is not set for every file (the line-endings rule requires LF)");
    if (r.has("biome.jsonc")) {
      const biome = r.read("biome.jsonc");
      const width = /"lineWidth":\s*(\d+)/.exec(biome)?.[1];
      const indent = /"indentWidth":\s*(\d+)/.exec(biome)?.[1];
      for (const extension of ["js", "mjs"]) {
        if (width) expect(extension, "max_line_length", width, "biome.jsonc");
        if (indent) expect(extension, "indent_size", indent, "biome.jsonc");
        expect(extension, "indent_style", "space", "biome.jsonc");
      }
    }
    if (r.has("pyproject.toml")) {
      const width = /^line-length\s*=\s*(\d+)/m.exec(r.read("pyproject.toml"))?.[1];
      if (width) expect("py", "max_line_length", width, "pyproject.toml's Ruff settings");
      expect("py", "indent_size", 4, "Ruff's formatter");
    }
    return out;
  });

  rule(
    "generated-attributes",
    ".gitattributes marks the generated and vendored trees, and each of its patterns matches a tracked file",
    (r) => {
      const file = ".gitattributes";
      if (!r.isTracked(file)) return [{ file, line: 1, message: "there is no tracked .gitattributes" }];
      const { out, add } = collectFindings();
      const marked = [];
      r.lines(file).forEach((raw, index) => {
        const line = raw.trim();
        if (!line || line.startsWith("#")) return;
        const [pattern, ...attributes] = line.split(/\s+/);
        const re = attributePattern(pattern);
        if (!r.tracked().some((f) => re.test(f))) add(file, index + 1, `${pattern} matches no tracked file`);
        if (attributes.some((a) => /^linguist-(generated|vendored)(=true)?$/.test(a))) marked.push(re);
      });
      for (const sample of GENERATED) {
        // A sample named x.* or a pack or vendored module stands for its whole directory.
        const tree = /\/(x\.[\w.]+|[^/]+\.pack\.json|three\.module\.js)$/.test(sample);
        const kind = tree ? path.posix.dirname(sample) : sample;
        const present = r.tracked().some((f) => f === sample || (tree && f.startsWith(`${kind}/`)));
        if (present && !marked.some((re) => re.test(sample)))
          add(
            file,
            1,
            `${kind} is generated or vendored but not marked linguist-generated or linguist-vendored, so its diffs open in every review`,
          );
      }
      return out;
    },
  );

  rule(
    "changelog",
    "CHANGELOG.md keeps its structure: Unreleased first, releases newest first, dated, none repeated",
    (r) => {
      const file = "CHANGELOG.md";
      if (!r.has(file)) return [];
      const version = r.has("pyproject.toml") ? projectVersion(r.read("pyproject.toml")) : undefined;
      return checkChangelog(r.read(file), { version, today: Math.floor(Date.now() / 86_400_000) }).map((f) => ({
        file,
        line: f.line,
        message: f.message,
      }));
    },
  );

  // -------------------------------------------------------------------------------------------
  // The structure of the docs and the checks

  rule("doc-tables", "every row of a Markdown table has as many cells as its header", (r) => {
    const { out, add } = collectFindings();
    for (const file of docFiles(r))
      for (const table of markdownTables(markdownParts(r.read(file)).prose))
        for (const row of table.rows)
          if (row.cells !== table.columns)
            add(
              file,
              row.line,
              `this row has ${row.cells} cell${row.cells === 1 ? "" : "s"} and the table's header has ${table.columns}; GitHub drops or blanks the difference (write a literal bar as \\|)`,
            );
    return out;
  });

  rule("doc-fences", "every fenced code block in a Markdown file closes", (r) => {
    const { out, add } = collectFindings();
    for (const file of r.tracked().filter((f) => f.endsWith(".md"))) {
      const line = openFence(r.read(file));
      if (line) add(file, line, "this code fence never closes, so the rest of the page renders as code");
    }
    return out;
  });

  rule("doc-http-links", "links in the docs use https, except to this machine", (r) => {
    const { out, add } = collectFindings();
    for (const file of docFiles(r)) {
      const prose = markdownParts(r.read(file)).prose;
      for (const m of prose.matchAll(/\]\((http:\/\/[^)\s]+)\)|<(http:\/\/[^>\s]+)>/g)) {
        const url = m[1] ?? m[2];
        if (/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/.test(url)) continue;
        add(file, lineOf(prose, m.index), `${url} is an http link; use https`);
      }
    }
    return out;
  });

  rule("console-imports", "a documented console import reaches a served module, in the demo too", (r) => {
    const { out, add } = collectFindings();
    const files = r.tracked().filter((f) => /^static\/js\/.*\.js$/.test(f));
    for (const file of [...docFiles(r), ...files]) {
      const text = r.read(file);
      const report = (index, message) => add(file, lineOf(text, index), message);
      // (the server and the demo serve static/ itself, so no page has a /static/ path)
      for (const m of text.matchAll(/["'`]\/static\/(js\/[\w./-]+\.js)["'`]/g))
        report(m.index, `no page serves /static/${m[1]}; import(new URL("${m[1]}", document.baseURI))`);
      for (const m of text.matchAll(/new URL\("(js\/[\w./-]+\.js)", document\.baseURI\)/g))
        if (!r.has(`static/${m[1]}`)) report(m.index, `there is no static/${m[1]} to import`);
    }
    return out;
  });

  rule("empty-checks", "every Python test file defines a test and every Node check asserts something", (r) => {
    const { out, add } = collectFindings();
    for (const file of r.tracked()) {
      if (/^tests\/test_[^/]*\.py$/.test(file) && !/^\s*(async\s+)?def test\w*\(/m.test(r.read(file)))
        add(file, 1, "defines no `def test...`, so unittest runs nothing from it and it always passes");
      if (/^scripts\/test_[^/]*\.mjs$/.test(file) && !nodeAssertions(r, file).checked)
        add(file, 1, "asserts nothing, so it passes whatever the code does");
    }
    return out;
  });

  rule("tool-usage", "a script's usage text lists every option it parses", (r) => {
    const { out, add } = collectFindings();
    for (const file of r.tracked().filter((f) => /^scripts\/[^/]+\.mjs$/.test(f) && !/^scripts\/test_/.test(f))) {
      const text = r.read(file);
      const usage = /const USAGE =\s*(`[\s\S]*?`|\[[\s\S]*?\]\.join)/.exec(text)?.[1];
      const call = /parseOptions\(\s*\w+,\s*(\[[^\]]*\])\s*(?:,\s*(\[[^\]]*\]))?/.exec(text);
      if (!usage || !call) continue;
      const names = [...`${call[1]}${call[2] ?? ""}`.matchAll(/"([\w-]+)"/g)].map((m) => m[1]);
      // (a spread such as ...modes names options a literal list does not show; those scripts are skipped)
      if (/\.\.\./.test(`${call[1]}${call[2] ?? ""}`)) continue;
      for (const name of names)
        if (!new RegExp(`--${name}(?![\\w-])`).test(usage))
          add(file, lineOf(text, call.index), `--${name} is parsed but the usage text does not mention it`);
    }
    return out;
  });
}

// Which group each rule belongs to, for `check_repo.mjs --group` and the table in the development guide.
export const GROUPS = {
  ci: [
    "browser-tests-in-ci",
    "workflow-paths",
    "node-version",
    "python-version",
    "workflow-timeouts",
    "dependabot",
    "browser-groups",
    "workflow-yaml",
    "run-expressions",
    "gate-needs",
    "workflow-permissions",
    "schedule-spread",
    "action-versions",
    "required-checks",
    "run-pipefail",
    "artifact-names",
    "report-only-jobs",
  ],
  docs: [
    "reference-index",
    "doc-identifiers",
    "doc-paths",
    "doc-options",
    "boat-check-docs",
    "node-checks-docs",
    "challenge-docs",
    "doc-constants",
    "doc-url-flags",
    "doc-titles",
    "challenge-count",
    "feature-table",
    "issue-templates",
    "ci-doc",
    "script-index",
    "changelog",
    "doc-tables",
    "doc-fences",
    "doc-http-links",
    "console-imports",
  ],
  tests: [
    "python-test-names",
    "node-check-exit",
    "sim-asserts",
    "fixtures-used",
    "pack-filenames",
    "empty-checks",
    "tool-usage",
  ],
  repo: [
    "claude-md",
    "instructions-tracked",
    "tool-config",
    "env-example",
    "executable-scripts",
    "line-endings",
    "large-files",
    "no-secrets",
    "gitignore-secrets",
    "shell-syntax",
    "json-syntax",
    "portable-paths",
    "editorconfig",
    "generated-attributes",
  ],
};
