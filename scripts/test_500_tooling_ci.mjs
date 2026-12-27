import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { jobsOf, loadWorkflows } from "./workflow_tools.mjs";

const workflows = new Map(loadWorkflows().map((w) => [basename(w.file), w]));
const read = (name) => workflows.get(name).text;
const bench = read("bench.yml");

// Each benchmark leg appends its route verdicts to the run summary.
assert.match(bench, /--json benchmark\.json\s+--summary "\$GITHUB_STEP_SUMMARY" --baseline newest\n/);
// (report-only: a difference from the committed run never fails a leg)
assert.doesNotMatch(bench, /--check baseline/);
// The hard city slice's legs go to the summary too, from its own report.
assert.match(
  bench,
  /name: Hard city slice summary\n\s+if: \$\{\{ !cancelled\(\) && matrix\.hard && hashFiles\('hard-city\.json'\) != '' \}\}/,
);
assert.match(bench, /scripts\/hard_city_report\.mjs --format markdown\s+--output hard-city\.md hard-city\.json/);
assert.match(bench, /cat hard-city\.md >> "\$GITHUB_STEP_SUMMARY"/);
// Every uploaded artifact has a bounded retention.
const uploads = (job) => (job.steps ?? []).filter((step) => step.uses?.startsWith("actions/upload-artifact@"));
for (const [name, workflow] of workflows) {
  for (const { id, job } of jobsOf(workflow)) {
    for (const step of uploads(job)) {
      const days = step.with?.["retention-days"];
      assert.ok(
        Number.isSafeInteger(days) && days > 0,
        `${name}: ${id} upload ${step.with?.name} needs retention-days`,
      );
    }
  }
}
// Scheduled workflows run one at a time and never cancel a run under way.
for (const name of ["soak.yml", "replay-drift.yml"])
  assert.match(
    read(name),
    /\nconcurrency:\n {2}group: \$\{\{ github\.workflow \}\}\n {2}cancel-in-progress: false\n/,
    name,
  );
// The soak's parking and night legs put their own route verdicts in their job summaries.
assert.match(read("soak.yml"), /--check 1 --json run\.json \\\n\s+--summary "\$GITHUB_STEP_SUMMARY"/);
// Lint findings annotate the lines they are on.
const lint = read("lint.yml");
assert.match(lint, /run: uv run --locked ruff check --output-format=github\n/);
assert.match(lint, /run: npm run lint -- --reporter=github\n/);
// A failed benchmark leg or browser group keeps its whole server log.
for (const [name, id, artifact] of [
  [
    "bench.yml",
    "suite",
    `server-log-\${{ matrix.hard && 'hard-city' || format('{0}-{1}', matrix.features, matrix.weather) }}`,
  ],
  ["demo.yml", "browser", `server-log-browser-\${{ strategy.job-index }}`],
]) {
  const log = uploads(workflows.get(name).doc.jobs[id]).find((step) => step.with.name === artifact);
  assert.equal(log?.if, "failure() && hashFiles('server.log') != ''", `${name}: upload ${artifact} on failure`);
  assert.equal(log.with.path, "server.log", name);
}
// Dependabot proposes no release younger than a week, in every ecosystem it updates.
const dependabot = readFileSync(new URL("../.github/dependabot.yml", import.meta.url), "utf8");
const ecosystems = dependabot.split(/\n(?= {2}- package-ecosystem: )/).slice(1);
assert.equal(ecosystems.length, 3);
for (const block of ecosystems) assert.match(block, /\n {4}cooldown:\n {6}default-days: 7\n/, block.split("\n")[0]);
