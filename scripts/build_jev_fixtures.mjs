// node --experimental-default-type=module scripts/build_jev_fixtures.mjs [--check]
// Only common.js's optional CSRF lookup needs a DOM; generation makes no API calls.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = `Usage: node --experimental-default-type=module scripts/build_jev_fixtures.mjs [--check | --prune=FILE.json ...]
Rebuilds the committed Jev realism fixtures (static/tests/fixtures/jev/*.json) from the production
sensing, candidates and question wording, and names each file it changed.
  --check            write nothing; exit 1 when a fixture is missing, differs, or no case makes it
  --prune=FILE.json  remove this obsolete fixture when rebuilding a copy (repeatable)
  -h, --help         show this help
JEV_FIXTURE_DIR=DIR reads and writes a copy in DIR, keeping extra files unless named with --prune.`;

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(USAGE);
  process.exit(0);
}
const checking = argv.includes("--check");
const prune = new Set();
for (const arg of argv) {
  if (arg === "--check") continue;
  const match = !checking && /^--prune=([^/\\]+\.json)$/.exec(arg);
  if (!match) {
    // A mistyped --check must never rewrite the committed fixtures.
    console.error(`build_jev_fixtures: unknown argument ${arg} (try --help)`);
    process.exit(2);
  }
  prune.add(match[1]);
}
const { buildRealismCases } = await import("../static/tests/jev-fixtures.js");
// JEV_FIXTURE_DIR points the build at a copy (the tooling checks use one); the committed set is the default.
const requested =
  process.env.JEV_FIXTURE_DIR || fileURLToPath(new URL("../static/tests/fixtures/jev/", import.meta.url));
if (!checking) fs.mkdirSync(requested, { recursive: true });
// Follow a directory symlink before interpreting a subsequent ".." in the override.
const directory = checking && !fs.existsSync(requested) ? null : fs.realpathSync.native(requested);
const cases = buildRealismCases();
const made = new Set(cases.map(({ name }) => `${name}.json`));
if (!checking) {
  // A generated name can share a saved snapshot's contents. Check the whole set before changing any file.
  for (const file of made) {
    const target = path.join(directory, file);
    const stats = fs.lstatSync(target, { throwIfNoEntry: false });
    if (stats && (!stats.isFile() || stats.nlink > 1)) {
      console.error(`build_jev_fixtures: refusing to overwrite linked or non-regular fixture: ${target}`);
      process.exit(2);
    }
  }
}
let failures = 0;
const changed = [];
for (const fixture of cases) {
  const target = directory && path.join(directory, `${fixture.name}.json`);
  const expected = `${JSON.stringify(fixture, null, 2)}\n`;
  const current = target && fs.existsSync(target) ? fs.readFileSync(target, "utf8") : null;
  if (current === expected) continue;
  if (checking) {
    console.error(`Stale fixture: ${fixture.name}${current === null ? " (missing)" : ""}`);
    failures++;
  } else {
    fs.writeFileSync(target, expected);
    changed.push(`${fixture.name}${current === null ? " (new)" : ""}`);
  }
}
// Saved driving snapshots have this shape too. Only the committed directory belongs to this generator.
const isFixture = (file) => {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(directory, file), "utf8"));
    return (
      data?.name === file.replace(/\.json$/, "") &&
      ["state", "questions", "local", "expect"].every((key) => data[key] && typeof data[key] === "object")
    );
  } catch {
    return false;
  }
};
const leftovers = (directory ? fs.readdirSync(directory) : [])
  .filter((f) => f.endsWith(".json") && !made.has(f))
  .sort();
for (const file of leftovers) {
  if (checking) {
    console.error(`Stale fixture: ${file} (no case in static/tests/jev-fixtures.js makes it)`);
    failures++;
  } else if ((process.env.JEV_FIXTURE_DIR || prune.size) && !prune.has(file)) {
    console.error(`Left ${file} alone: use --prune=${file} if it is an obsolete fixture`);
  } else if (isFixture(file)) {
    fs.unlinkSync(path.join(directory, file));
    console.error(`Removed left-over fixture: ${file} (no case in static/tests/jev-fixtures.js makes it)`);
  } else {
    console.error(`Left ${file} alone: no case makes it, and it is not a realism fixture`);
  }
}
if (checking) console.log(`${failures} stale fixture(s)`);
else
  console.log(
    changed.length
      ? `Rebuilt Jev realism fixtures; changed ${changed.length} of ${made.size}: ${changed.join(", ")}`
      : `Jev realism fixtures already up to date (${made.size})`,
  );
process.exitCode = failures ? 1 : 0;
