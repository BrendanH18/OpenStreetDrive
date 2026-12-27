import { linkSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  absoluteLinks,
  changelogStats,
  checkChangelog,
  compareVersions,
  cutRelease,
  dayNumber,
  longDate,
  needsLine,
  nextVersion,
  parseChangelog,
  prLine,
  projectVersion,
  releaseDue,
  releases,
  sectionBody,
  unreleasedOf,
} from "./changelog.mjs";
import { fails, cli, finish, REPO, tempTree, test } from "./check_support.mjs";
import assert from "./safe_assert.mjs";

const GOOD = `# Changelog

## Unreleased

- Add a thing that users can see in the app, with a second
  line that continues it.
- Fix the other thing people noticed last week ([record](docs/a.md#part)).

## 0.4.0 (26 November 2026)

The release paragraph.

- Ship the big feature that everybody wanted to have.
  - A nested point about it.

## 0.3.0 (20 November 2026)

### Fixed
- Traffic could pull out in front of oncoming cars.

## 0.2.0

- An undated release from before dates were written.
`;
const BEFORE_PR = GOOD.replace("- Fix the other thing people noticed last week ([record](docs/a.md#part)).\n", "");
const codes = (text, options) => checkChangelog(text, options).map((f) => `${f.code}@${f.line}`);
const day = (iso) => dayNumber(iso);
const file = (text = GOOD, extra = {}) => path.join(tempTree({ "CHANGELOG.md": text, ...extra }), "CHANGELOG.md");

await test("the changelog parses into sections, dates, entries and groups", () => {
  const log = parseChangelog(GOOD);
  assert.deepEqual(
    log.sections.map((s) => [s.name, s.date, s.entries.length, s.line]),
    [
      ["Unreleased", null, 2, 3],
      ["0.4.0", "26 November 2026", 1, 9],
      ["0.3.0", "20 November 2026", 1, 16],
      ["0.2.0", null, 1, 21],
    ],
  );
  assert.equal(log.title.text, "Changelog");
  assert.equal(log.sections[0].entries[0].text.split("\n").length, 2);
  assert.match(log.sections[1].entries[0].text, /A nested point/);
  assert.equal(log.sections[1].intro[0].text, "The release paragraph.");
  assert.equal(log.sections[2].entries[0].group, "Fixed");
  assert.equal(unreleasedOf(log).entries[1].line, 7);
  assert.deepEqual(
    releases(log).map((s) => s.version),
    ["0.4.0", "0.3.0", "0.2.0"],
  );
});

await test("dates are calendar dates in either written form", () => {
  assert.equal(day("2026-11-26"), dayNumber("26 November 2026"));
  assert.equal(dayNumber("31 November 2026"), null);
  assert.equal(dayNumber("2026-13-01"), null);
  assert.equal(dayNumber("November 26, 2026"), null);
  assert.equal(longDate(day("2026-12-03")), "3 December 2026");
  assert.ok(compareVersions("0.10.0", "0.9.9") > 0);
  assert.equal(compareVersions("1.0.0", "1.0.0"), 0);
});

await test("--check passes a well-formed changelog and the repository's own", () => {
  assert.deepEqual(codes(GOOD, { version: "0.4.0", today: day("2026-12-03") }), []);
  const real = readFileSync(path.join(REPO, "CHANGELOG.md"), "utf8");
  const version = projectVersion(readFileSync(path.join(REPO, "pyproject.toml"), "utf8"));
  assert.deepEqual(codes(real, { version }), []);
  const run = cli("changelog.mjs", ["--check"]);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stderr, /no findings/);
});

await test("--check reports a missing or misplaced Unreleased section and a wrong title", () => {
  assert.deepEqual(codes(GOOD.replace("## Unreleased\n", "## 0.5.0 (1 December 2026)\n")), ["unreleased@1"]);
  const moved = GOOD.replace("## Unreleased\n\n", "").replace(
    "## 0.2.0",
    "## Unreleased\n\n- Late entry that sits below the releases.\n\n## 0.2.0",
  );
  assert.ok(codes(moved).some((c) => c.startsWith("unreleased@")));
  assert.deepEqual(codes(GOOD.replace("# Changelog", "# Changes")), ["title@1"]);
  assert.ok(codes(GOOD.replace("# Changelog\n", "# Changelog\n\nSome words.\n")).includes("stray@3"));
  assert.ok(
    codes(`${GOOD}\n## Unreleased\n\n- A second pile of unreleased entries here.\n`).some((c) =>
      /^unreleased@/.test(c),
    ),
  );
});

await test("--check reports a malformed heading, an impossible date and an empty release", () => {
  assert.deepEqual(codes(GOOD.replace("## 0.4.0 (26 November 2026)", "## v0.4.0, November")), ["heading@9"]);
  assert.deepEqual(codes(GOOD.replace("26 November 2026", "31 November 2026")), ["date@9"]);
  assert.deepEqual(codes(GOOD.replace("26 November 2026", "2026-11-26")), ["date@9"]);
  assert.deepEqual(codes(`${GOOD}\n## 0.1.0\n`), ["empty@25"]);
});

await test("--check reports releases out of order, duplicated, or dated out of order", () => {
  const swapped = GOOD.replace("## 0.4.0 (26", "## 0.2.5 (26");
  assert.ok(codes(swapped).includes("order@16"));
  assert.ok(codes(GOOD.replace("## 0.3.0 (20", "## 0.4.0 (20")).includes("duplicate-version@16"));
  assert.ok(codes(GOOD.replace("20 November 2026", "27 November 2026")).includes("date-order@16"));
  assert.ok(codes(GOOD.replace("## 0.4.0 (26 November 2026)", "## 0.4.0")).includes("date@9"));
});

await test("--check reports a release dated in the future, only when given today", () => {
  assert.deepEqual(codes(GOOD, { today: day("2026-11-25") }), ["future@9"]);
  assert.deepEqual(codes(GOOD), []);
});

await test("--check reports an entry repeated word for word, ignoring wrapping", () => {
  const twice = GOOD.replace(
    "## 0.2.0\n",
    "## 0.2.0\n\n- Ship the big feature that everybody\n  wanted to have.\n  - A nested point about it.\n",
  );
  assert.deepEqual(codes(twice), ["duplicate-entry@23"]);
  assert.match(checkChangelog(twice)[0].message, /line 13 \(0\.4\.0\)/);
});

await test("--check compares the newest release with pyproject.toml's version", () => {
  assert.equal(projectVersion('[project]\nname = "x"\nversion = "0.4.0"\n[tool.x]\nversion = "9"\n'), "0.4.0");
  assert.equal(projectVersion('[tool.x]\nversion = "9"\n'), undefined);
  assert.deepEqual(codes(GOOD, { version: "0.5.0" }), ["version@9"]);
  const check = (extra) => cli("changelog.mjs", ["--check", "--file", file(GOOD, extra), "--github"]);
  const run = check({ "pyproject.toml": `  ["project"] # metadata\n  'version' = '0.3.0' # release\n` });
  assert.equal(run.status, 1);
  assert.match(run.stdout, /^::error file=.*CHANGELOG\.md,line=9,title=changelog version::.*version is 0\.3\.0/m);
  const missing = check({ "pyproject.toml": '[project]\nname = "x"\n[tool.x]\nversion = "0.4.0"\n' });
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /line=9,title=changelog version::cannot read a static version/);
  assert.equal(check().status, 0, "a standalone changelog needs no project metadata");
});

await test("--json refuses to replace a changelog or its version metadata before writing a cut", () => {
  const metadata = '[project]\nversion = "0.4.0"\n';
  const target = file(GOOD, { "pyproject.toml": metadata });
  const project = path.join(path.dirname(target), "pyproject.toml");
  const run = (output, ...args) => cli("changelog.mjs", [...args, "--file", target, "--json", output]);
  symlinkSync(target, `${target}.sym`);
  linkSync(target, `${target}.hard`);
  for (const output of [target, `${target}.sym`, `${target}.hard`]) {
    for (const args of [["--list"], ["--cut", "0.5.0", "--write", "--today", "2026-12-18"]]) {
      const result = run(output, ...args);
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /--json and --file need different files/);
      assert.equal(readFileSync(target, "utf8"), GOOD);
      assert.equal(readFileSync(output, "utf8"), GOOD);
    }
  }
  const collision = run(project, "--check");
  assert.equal(collision.status, 2);
  assert.match(collision.stderr, /--json and --pyproject need different files/);
  assert.equal(readFileSync(project, "utf8"), metadata);
  const stdout = run("-", "--check");
  assert.equal(stdout.status, 0, stdout.stderr);
  assert.deepEqual(JSON.parse(stdout.stdout), { mode: "check", result: [] });
});

await test("--list and --stats print the sections, their entry counts and release spacing", () => {
  const list = cli("changelog.mjs", ["--list", "--file", file()]);
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /^Unreleased\s+2 entries {2}line 3$/m);
  assert.match(list.stdout, /^0\.4\.0\s+26 November 2026\s+1 entries/m);
  const stats = changelogStats(parseChangelog(GOOD));
  assert.equal(stats.unreleased, 2);
  assert.deepEqual(
    stats.releases.map((r) => r.days_since_previous),
    [6, null, null],
  );
  const run = cli("changelog.mjs", ["--stats", "--file", file(), "--json", "-"]);
  assert.match(run.stdout, /0\.4\.0 +26 November 2026 +1 entries, 6 days after the release before/);
  assert.equal(JSON.parse(run.stdout.slice(run.stdout.indexOf("{"))).result.releases.length, 3);
});

await test("--unreleased and --notes print a section's Markdown, with links made absolute on request", () => {
  const log = parseChangelog(GOOD);
  assert.equal(sectionBody(GOOD, log.sections[2]), "### Fixed\n- Traffic could pull out in front of oncoming cars.");
  const pending = cli("changelog.mjs", ["--unreleased", "--file", file()]);
  assert.match(pending.stdout, /^- Add a thing[\s\S]*#part\)\)\.\n$/);
  const notes = cli("changelog.mjs", [
    "--notes",
    "0.4.0",
    "--file",
    file(),
    "--base-url",
    "https://example.org/r/blob/main/",
  ]);
  assert.match(notes.stdout, /^The release paragraph\./);
  assert.equal(
    absoluteLinks("[a](docs/a.md#x) [b](https://b.example) [c](#here) [d](./d.md)", "https://h/r/"),
    "[a](https://h/r/docs/a.md#x) [b](https://b.example) [c](#here) [d](https://h/r/d.md)",
  );
  const linked = cli("changelog.mjs", ["--unreleased", "--file", file(), "--base-url", "https://h/r"]);
  assert.match(linked.stdout, /\(https:\/\/h\/r\/docs\/a\.md#part\)/);
  const missing = cli("changelog.mjs", ["--notes", "9.9.9", "--file", file()]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /no release 9\.9\.9; the changelog has 0\.4\.0, 0\.3\.0, 0\.2\.0/);
});

await test("--since prints everything newer than a release", () => {
  const run = cli("changelog.mjs", ["--since", "0.3.0", "--file", file()]);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^## Unreleased\n\n- Add a thing/);
  assert.match(run.stdout, /## 0\.4\.0 \(26 November 2026\)/);
  assert.doesNotMatch(run.stdout, /Traffic could pull out/);
});

await test("--find names the release an entry shipped in, and exits 1 when nothing matches", () => {
  const hit = cli("changelog.mjs", ["--find", "BIG FEATURE", "--file", file()]);
  assert.equal(hit.status, 0);
  assert.match(hit.stdout, /^0\.4\.0 \(26 November 2026\), line 13: Ship the big feature/);
  const none = cli("changelog.mjs", ["--find", "zebra", "--file", file()]);
  fails(none, /no entry contains "zebra"/);
});

await test("--next gives the following major, minor or patch version", () => {
  assert.equal(nextVersion("0.4.0", "minor"), "0.5.0");
  assert.equal(nextVersion("0.4.2", "patch"), "0.4.3");
  assert.equal(nextVersion("0.4.2", "major"), "1.0.0");
  assert.equal(cli("changelog.mjs", ["--next", "minor", "--file", file()]).stdout, "0.5.0\n");
  assert.equal(cli("changelog.mjs", ["--next", "huge", "--file", file()]).status, 2);
});

await test("--due says when the monthly release is overdue, and --strict fails on it", () => {
  const log = parseChangelog(GOOD);
  assert.equal(releaseDue(log, day("2026-12-03")).due, false);
  assert.equal(releaseDue(log, day("2026-12-03")).days_since, 7);
  assert.equal(releaseDue(log, day("2026-12-28")).due, true);
  assert.equal(releaseDue(parseChangelog(GOOD.replace(/- Add[\s\S]*?part\)\)\.\n/, "")), day("2027-06-01")).due, false);
  const late = cli("changelog.mjs", ["--due", "--today", "2026-12-28", "--file", file(), "--github", "--strict"]);
  assert.equal(late.status, 1);
  assert.match(late.stdout, /^::warning title=Release::A release is due: 2 entries wait, 32 days after 0\.4\.0/);
  const early = cli("changelog.mjs", ["--due", "--today", "2026-12-28", "--days", "60", "--file", file(), "--strict"]);
  assert.equal(early.status, 0);
  assert.match(early.stdout, /No release is due yet/);
  assert.equal(cli("changelog.mjs", ["--due", "--today", "28/12/2026", "--file", file()]).status, 2);
});

await test("a change to something users notice needs a changelog line; tests, CI and records do not", () => {
  for (const f of [
    "static/js/sim/world.js",
    "server.py",
    "jev/routing.py",
    "scripts/soak.mjs",
    "docs/agents.md",
    "docs/reference/benchmarks.md",
    "data/maps/x.v1.pack.json",
  ])
    assert.equal(needsLine(f), true, f);
  for (const f of [
    "CHANGELOG.md",
    "scripts/test_buses.mjs",
    "tests/test_osm.py",
    ".github/workflows/lint.yml",
    "docs/validation/x.md",
    "static/tests/run.html",
    "AGENTS.md",
    "scripts/ci_test_times.json",
  ])
    assert.equal(needsLine(f), false, f);
});

await test("--pr-line finds the entry a change added under Unreleased, or says none was", () => {
  const change = prLine(["static/js/a.js", "CHANGELOG.md"], GOOD, BEFORE_PR);
  assert.equal(change.ok, true);
  assert.equal(change.added[0].line, 7);
  assert.equal(prLine(["static/js/a.js", "CHANGELOG.md"], GOOD, GOOD).ok, false);
  assert.equal(prLine(["tests/test_a.py"], GOOD, GOOD).needs_line, false);
  assert.equal(prLine(["server.py", "CHANGELOG.md"], GOOD, null).ok, true);
  assert.equal(prLine(["server.py"], GOOD, null).ok, false);
  const listed = cli("changelog.mjs", ["--pr-line", "--changed", "-", "--file", file(), "--github", "--strict"], {
    input: "server.py\nstatic/js/a.js\n",
  });
  assert.equal(listed.status, 1);
  assert.match(
    listed.stdout,
    /^::warning file=.*CHANGELOG\.md,line=3,title=Changelog line::This change touches 2 files/,
  );
  const quiet = cli("changelog.mjs", [
    "--pr-line",
    "--changed",
    "tests/test_a.py,static/tests/run.html",
    "--file",
    file(),
    "--strict",
  ]);
  assert.equal(quiet.status, 0);
  assert.match(quiet.stdout, /No changelog line needed: none of the 2 changed files/);
});

await test("--pr-line --base compares the working tree with a git revision", () => {
  const root = tempTree({ "CHANGELOG.md": BEFORE_PR, "static/js/Montréal.js": "export default 1;\n" }, { git: true });
  const log = path.join(root, "CHANGELOG.md");
  const untouched = cli("changelog.mjs", ["--pr-line", "--base", "HEAD", "--file", log]);
  assert.match(untouched.stdout, /No changelog line needed: none of the 0 changed files/);
  writeFileSync(path.join(root, "static/js/Montréal.js"), "export default 2;\n");
  const missing = cli("changelog.mjs", ["--pr-line", "--base", "HEAD", "--file", log, "--strict"]);
  assert.equal(missing.status, 1, missing.stdout + missing.stderr);
  assert.match(missing.stdout, /touches 1 file a user would notice \(static\/js\/Montréal\.js\)/);
  writeFileSync(log, GOOD);
  const found = cli("changelog.mjs", ["--pr-line", "--base", "HEAD", "--file", log, "--strict"]);
  assert.equal(found.status, 0, found.stdout + found.stderr);
  assert.match(found.stdout, /Changelog line found: "Fix the other thing people noticed/);
  const bad = cli("changelog.mjs", ["--pr-line", "--base", "no-such-ref", "--file", log]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Cannot compare with no-such-ref/);
});

await test("--cut moves Unreleased into a dated release and leaves an empty Unreleased", () => {
  const cut = cutRelease(GOOD, "0.5.0", day("2026-12-18"));
  const log = parseChangelog(cut);
  assert.deepEqual(
    log.sections.map((s) => [s.name, s.date, s.entries.length]),
    [
      ["Unreleased", null, 0],
      ["0.5.0", "18 December 2026", 2],
      ["0.4.0", "26 November 2026", 1],
      ["0.3.0", "20 November 2026", 1],
      ["0.2.0", null, 1],
    ],
  );
  assert.deepEqual(codes(cut, { version: "0.5.0", today: day("2026-12-18") }), []);
  assert.throws(() => cutRelease(GOOD, "0.4.0", day("2026-12-18")), /does not come after the newest release, 0\.4\.0/);
  assert.throws(() => cutRelease(GOOD, "0.5.0", day("2026-11-01")), /before 0\.4\.0's/);
  assert.throws(() => cutRelease(cut, "0.6.0", day("2026-12-19")), /nothing to release/);
  assert.throws(() => cutRelease(GOOD, "five", day("2026-12-19")), /not a version/);
});

await test("--cut prints by default and rewrites the file only with --write", () => {
  const target = file();
  const args = ["--cut", "0.5.0", "--today", "2026-12-19", "--file", target];
  const expected = (date) => GOOD.replace("## Unreleased", `## Unreleased\n\n## 0.5.0 (${date} December 2026)`);
  const printed = cli("changelog.mjs", [...args, "--date", "2026-12-18"]);
  assert.equal(printed.status, 0, printed.stderr);
  assert.equal(printed.stdout, expected(18));
  assert.equal(readFileSync(target, "utf8"), GOOD);
  const written = cli("changelog.mjs", [...args, "--write"]);
  assert.equal(written.status, 0, written.stderr);
  assert.match(written.stderr, /cut 2 entries into 0\.5\.0 \(19 December 2026\); now set pyproject\.toml's version/);
  assert.equal(readFileSync(target, "utf8"), expected(19));
});

await test("the CLI takes one mode and refuses options that belong to another", () => {
  const two = cli("changelog.mjs", ["--check", "--list"]);
  assert.equal(two.status, 2);
  assert.match(two.stderr, /Choose one mode/);
  assert.match(cli("changelog.mjs", ["--list", "--write"]).stderr, /--write goes with --cut/);
  assert.match(cli("changelog.mjs", ["--check", "--days", "3"]).stderr, /--days goes with --due/);
  assert.match(cli("changelog.mjs", ["--pr-line"]).stderr, /needs --base REF or --changed LIST/);
  assert.match(cli("changelog.mjs", ["--list", "--file", "/nonexistent/CHANGELOG.md"]).stderr, /no changelog at/);
  const help = cli("changelog.mjs", ["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage: node scripts\/changelog\.mjs MODE/);
});

finish();
