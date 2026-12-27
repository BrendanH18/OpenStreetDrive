// How far apart the drivers are on a set built to separate them (ROADMAP Phase 9): saved arena or
// benchmark reports, or model recordings, of several drivers, each driven one or more times, restricted
// to the members of a judgment set (scripts/build_judgment_set.mjs, data/judgment/v1.json). Nothing is
// driven or replayed.
//
// For each driver: the passes and the score (bench/scores.js, read only) over its repeats, where the
// k-th repeat takes each member's k-th run in the order the inputs are given (a directory lists its
// files by name). For each pair: their ranges on the members both drove, and whether they overlap.
// For each member whose verdict differs between drivers or between runs: why, from the saved result —
// the failures (bench/metrics.js `failures()`), the audit counters behind them, the flagged checks on
// the open track, fallbacks and model share, and simulation errors. Coverage says which members have
// no runs for which driver. A held-out run, a run on another track and a drive authored differently
// from the set are left out and listed with the reason.
//
//   node --experimental-default-type=module scripts/separation_report.mjs [--set FILE] [--json OUT.json]
//     [--markdown] [--check-margin PASSES] REPORT_OR_TAPE_OR_DIR ...
import { statSync } from "node:fs";
import { parseArgs } from "node:util";
import { isHeldoutRun } from "../static/js/bench/heldout.js";
import { markdownCell as cell } from "../static/js/bench/report.js";
import { SCORES_VERSION } from "../static/js/bench/scores.js";
import { CUSTOM_SUITE, LEGACY_SUITE, suiteVersion } from "../static/js/bench/suite-version.js";
import { ModelRecording, RECORDING_FORMAT } from "../static/js/brain/recording.js";
import { DEFAULT_SET, JUDGMENT_FORMAT } from "./build_judgment_set.mjs";
import { authoredDrive, suiteLabelIssues } from "./canonical_suite.mjs";
import { fileIdentity, isMain, readJson, showHelp, wholeNumber } from "./cli_tools.mjs";
import { arenaReportDrive } from "./arena_tape.mjs";
import { AUDIT_FIELDS } from "./compare_repeats.mjs";
import { manifestPackIssue, MAX_RECORDING_BYTES, writeNewJson } from "./recording_artifacts.mjs";
import { describeReport, driveScore, mapId, reportFiles, reportNames, savedScores } from "./run_groups.mjs";

export const SEPARATION_FORMAT = "jev-separation-report/1";
const usage =
  "Usage: node scripts/separation_report.mjs [--set FILE] [--json OUT.json[.gz]] [--markdown] [--check-margin PASSES] REPORT_OR_TAPE_OR_DIR ...";

const round = (x, d = 1) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);
function spread(values) {
  const xs = values.filter(Number.isFinite);
  if (!xs.length) return null;
  return { min: Math.min(...xs), mean: round(xs.reduce((a, b) => a + b, 0) / xs.length, 3), max: Math.max(...xs) };
}

export function readSet(path = DEFAULT_SET) {
  const set = readJson(path);
  if (set?.format !== JUDGMENT_FORMAT || !set.arena?.drives || !set.hard_city?.legs)
    throw new Error(`${path} is not a judgment set definition.`);
  return set;
}

// A model recording as the report its runner would have saved: the results, the driver and the track
// (arena) or the benchmark configuration.
function tapeAsReport(json) {
  const { header, results } = ModelRecording.parse(json);
  const base = { suite_version: header.suite_version, manifest: header.manifest, results: Object.values(results) };
  if (header.arena)
    return {
      ...base,
      summary: { brain: header.driver, set: header.arena.set, track: header.arena.track ?? "guarded" },
    };
  if (header.bench) return { ...base, config: header.bench };
  throw new Error("the recording is neither an arena nor a benchmark tape");
}

// What a report and its own tape share: an arena tape keeps fields (result_sha and others) its report
// drops, so both are compared as the report writer projects them, keyed by drive ID.
function sameRunKey(entry) {
  if (entry.kind !== "arena") return entry.content;
  const results = entry.report.results.map(arenaReportDrive);
  return describeReport({ ...entry.report, results }, entry.name).content;
}

// The inputs named by `paths` (files, or directories standing for their .json and .json.gz files by
// name), each described as run_groups.mjs describes a report.
export function loadRuns(paths) {
  const files = paths.flatMap((path) => (statSync(path).isDirectory() ? reportFiles(path) : [path]));
  const names = reportNames(files);
  const seen = new Set();
  const runs = files.map((path, i) => {
    const identity = fileIdentity(path);
    if (seen.has(identity.path) || seen.has(identity.inode))
      throw new Error(`${path} is listed twice: list each run once.`);
    seen.add(identity.path);
    seen.add(identity.inode);
    const json = readJson(path, { maxBytes: MAX_RECORDING_BYTES });
    try {
      const tape = json?.format === RECORDING_FORMAT;
      const report = tape ? tapeAsReport(json) : json;
      const entry = describeReport(report, names[i]);
      // A recording can mark the set only in its header or scenario keys, which the report omits.
      if (tape && isHeldoutRun(json)) entry.heldout = true;
      return { ...entry, path, tape, header: tape ? json.header : undefined, same: sameRunKey(entry) };
    } catch (error) {
      throw new Error(`${path}: ${error.message}`, { cause: error });
    }
  });
  // A deterministic driver's repeats play out identically and stay separate runs; only the same
  // file listed twice, or a report beside its own tape, is one run counted twice.
  for (let i = 0; i < runs.length; i++)
    for (let j = 0; j < i; j++) {
      if (runs[i].tape !== runs[j].tape && runs[i].same === runs[j].same && runs[i].driver === runs[j].driver)
        throw new Error(
          `${runs[j].path} and ${runs[i].path} played out identically: a report and its own tape are one run, so list one of them.`,
        );
    }
  return runs;
}

const trackOf = (entry) =>
  (entry.kind === "bench" ? entry.report.config.track : entry.report.summary.track) ?? "guarded";

// Compound and partial runs are custom even after a suite change. A map name and
// seed alone cannot distinguish their old and new packs. Older Arena tapes may
// carry the fingerprints in the header alone. Where both sources exist, check both.
function arenaMapMatches(set, { report, header }, map) {
  const expected = set.maps?.[map];
  if (!expected) return true;
  const maps = report.manifest?.maps;
  if (maps && maps[map]?.fingerprint !== expected) return false;
  if (header?.maps && header.maps[map] !== expected) return false;
  return Boolean(maps || header?.maps);
}

// The hard city leg a benchmark report drove, or the reason it drove none.
function hardCityLeg(set, entry) {
  const slice = set.hard_city;
  const config = { hour: 15.5, park: false, weather: "dry", features: "bare", ...entry.report.config };
  if (
    mapId(config.map) !== slice.map ||
    config.seed !== slice.seed ||
    config.count !== slice.count ||
    config.npcs !== slice.npcs ||
    config.features !== slice.features ||
    config.mode !== "lockstep" ||
    config.cover !== undefined ||
    (Array.isArray(config.without) && config.without.length)
  )
    return { reason: "not the hard city slice's routes and settings" };
  const manifest = entry.report.manifest;
  if (
    manifest?.maps?.[slice.map]?.fingerprint !== slice.map_sha ||
    manifest?.suite?.route_sha !== slice.route_sha ||
    (entry.header?.map_sha !== undefined && entry.header.map_sha !== slice.map_sha)
  )
    return { reason: "map or route fingerprint differs from the hard city slice" };
  const leg = slice.legs.find(
    (l) => l.weather === config.weather && l.hour === config.hour && l.park === Boolean(config.park),
  );
  return leg ? { leg } : { reason: "conditions match no hard city leg" };
}

// Each run's drives that are set members: [{ member, result }], or the reason the run gives none.
function memberResults(set, entry) {
  if (entry.heldout || isHeldoutRun(entry.report))
    return { reason: "held-out run (read only as a whole set, never per route)" };
  if (trackOf(entry) !== set.track) return { reason: `${trackOf(entry)} track (the set is driven on ${set.track})` };
  const { manifest, results, config } = entry.report;
  if (manifestPackIssue(manifest, results, config))
    throw new Error(`${entry.name}: pack version differs from the manifest.`);
  if (manifest?.format === "jev-run-manifest/2") {
    const [issue] = suiteLabelIssues(entry.report, results);
    if (issue) throw new Error(`${entry.name}: inconsistent ${issue.path}.`);
  }
  if (set.authored_suite) {
    const version = suiteVersion(entry.report);
    const numbered = [CUSTOM_SUITE, LEGACY_SUITE].includes(version) ? undefined : version;
    for (const label of [numbered, entry.header?.suite_target])
      if (label !== undefined && label !== set.authored_suite)
        throw new Error(`${entry.name}: suite ${label} differs from ${set.id}'s ${set.authored_suite}.`);
  }
  const out = [];
  const skipped = [];
  if (entry.kind === "arena") {
    for (const result of results) {
      const member = set.arena.drives[result.challenge];
      if (!member) continue;
      const authored = authoredDrive(result);
      if (authored.map !== member.map || authored.seed !== member.seed || authored.version !== member.version)
        skipped.push(`${result.challenge} (authored differently)`);
      else if (!arenaMapMatches(set, entry, member.map))
        skipped.push(`${result.challenge} (missing or different map fingerprint)`);
      else if (result.stopped) skipped.push(`${result.challenge} (stopped)`);
      else out.push({ member: result.challenge, result });
    }
  } else {
    const { leg, reason } = hardCityLeg(set, entry);
    if (!leg) return { reason };
    for (const result of results) {
      if (!leg.only.includes(result.id)) continue;
      if (result.stopped) skipped.push(`${leg.id} (stopped)`);
      else out.push({ member: leg.id, result });
    }
  }
  if (!out.length) return { reason: skipped.length ? `no usable member: ${skipped.join(", ")}` : "no set member" };
  return { results: out, skipped };
}

const auditCounters = (result) =>
  Object.fromEntries(AUDIT_FIELDS.filter((field) => result[field] > 0).map((field) => [field, result[field]]));

// One run's saved result on one member, as the report shows it.
function observation(run, result) {
  return {
    run: run.name,
    pass: result.pass,
    failures: [...new Set(result.failures ?? [])],
    score: driveScore(result),
    time_s: result.time_s ?? null,
    audits: auditCounters(result),
    decisions: result.decisions ?? null,
    flagged_choices: result.flagged_choices ?? null,
    flagged_by_check: result.flagged_by_check ?? null,
    safety_brakes: result.safety_brakes ?? null,
    fallbacks: result.fallbacks ?? null,
    model_share: result.model_share ?? null,
    ...(result.simulation_error ? { simulation_error: String(result.simulation_error).slice(0, 200) } : {}),
  };
}

// The totals of one repeat: one result per member.
function repeatTotals(results) {
  const decisions = results.reduce((a, r) => a + (r.decisions || 0), 0);
  const flagged = results.some((r) => Number.isFinite(r.flagged_choices))
    ? results.reduce((a, r) => a + (r.flagged_choices || 0), 0)
    : null;
  return {
    drives: results.length,
    passed: results.filter((r) => r.pass).length,
    score: savedScores(results)?.score ?? null,
    decisions,
    flagged_choices: flagged,
    flags_per_1000_decisions: flagged !== null && decisions ? round((1000 * flagged) / decisions, 2) : null,
    safety_brakes: results.reduce((a, r) => a + (r.safety_brakes || 0), 0),
    fallbacks: results.reduce((a, r) => a + (r.fallbacks || 0), 0),
  };
}

// The driver's repeats on `members`: the k-th takes each member's k-th result, for every k that all
// of them have.
function repeatsOn(observed, members) {
  if (!members.length) return [];
  const count = Math.min(...members.map((m) => observed.get(m)?.length ?? 0));
  return Array.from({ length: count }, (_, k) => repeatTotals(members.map((m) => observed.get(m)[k].result)));
}

const rangeOf = (repeats, field) => spread(repeats.map((r) => r[field]));

// Where two ranges stand: the leader's lowest minus the other's highest (positive: no overlap). Two
// equal ranges have no leader.
function rangeGap(a, b) {
  if (!a || !b) return null;
  if (a.min === b.min && a.mean === b.mean && a.max === b.max)
    return { leader: null, gap: round(a.min - b.max, 3), overlap: true };
  const aLeads = a.mean > b.mean || (a.mean === b.mean && a.min >= b.min);
  const [lead, other] = aLeads ? [a, b] : [b, a];
  return { leader: aLeads ? "a" : "b", gap: round(lead.min - other.max, 3), overlap: lead.min <= other.max };
}

export function separationReport(set, runs, { margin = 1 } = {}) {
  const inputs = [];
  const versions = new Set();
  // driver -> member -> [{ run, result }]
  const byDriver = new Map();
  for (const run of runs) {
    const { results, reason, skipped } = memberResults(set, run);
    inputs.push({
      file: run.name,
      driver: run.driver,
      kind: run.kind,
      tape: run.tape,
      track: trackOf(run),
      suite_version: suiteVersion(run.report),
      source_commit: run.report.manifest?.source_commit ?? null,
      members: results?.length ?? 0,
      ...(reason ? { excluded: reason } : {}),
      ...(skipped?.length ? { skipped } : {}),
    });
    if (!results) continue;
    const version = suiteVersion(run.report);
    if (![CUSTOM_SUITE, LEGACY_SUITE].includes(version)) versions.add(version);
    if (!byDriver.has(run.driver)) byDriver.set(run.driver, new Map());
    const observed = byDriver.get(run.driver);
    for (const { member, result } of results) {
      if (!observed.has(member)) observed.set(member, []);
      observed.get(member).push({ run, result });
    }
  }
  if (versions.size > 1)
    throw new Error(`The runs declare suites ${[...versions].sort().join(" and ")}: compare within one suite version.`);
  const members = [
    ...Object.entries(set.arena.drives).map(([id, m]) => ({ id, kind: m.kind })),
    ...set.hard_city.legs.map((leg) => ({ id: leg.id, kind: "hard-city" })),
  ];
  const drivers = [...byDriver.keys()];
  const covered = (driver) => members.map((m) => m.id).filter((id) => byDriver.get(driver).has(id));

  const driverRows = drivers.map((driver) => {
    const observed = byDriver.get(driver);
    const mine = covered(driver);
    const repeats = repeatsOn(observed, mine);
    const runCounts = mine.map((id) => observed.get(id).length);
    return {
      driver,
      runs: new Set([...observed.values()].flatMap((list) => list.map((o) => o.run))).size,
      members: mine.length,
      repeats: repeats.length,
      runs_per_member: spread(runCounts),
      passed: rangeOf(repeats, "passed"),
      score: rangeOf(repeats, "score"),
      flags_per_1000_decisions: rangeOf(repeats, "flags_per_1000_decisions"),
      flagged_choices: rangeOf(repeats, "flagged_choices"),
      safety_brakes: rangeOf(repeats, "safety_brakes"),
      fallbacks: rangeOf(repeats, "fallbacks"),
      per_repeat: repeats,
    };
  });

  const pairs = [];
  for (let i = 0; i < drivers.length; i++)
    for (let j = i + 1; j < drivers.length; j++) {
      const [a, b] = [drivers[i], drivers[j]];
      const shared = covered(a).filter((id) => byDriver.get(b).has(id));
      const ra = repeatsOn(byDriver.get(a), shared);
      const rb = repeatsOn(byDriver.get(b), shared);
      const passed = { a: rangeOf(ra, "passed"), b: rangeOf(rb, "passed") };
      const score = { a: rangeOf(ra, "score"), b: rangeOf(rb, "score") };
      const passGap = rangeGap(passed.a, passed.b);
      const scoreGap = rangeGap(score.a, score.b);
      const passRate = (driver, id) => {
        const list = byDriver.get(driver).get(id);
        return list.filter((o) => o.result.pass).length / list.length;
      };
      const verdicts = (driver, id) => {
        const list = byDriver.get(driver).get(id);
        return `${list.filter((o) => o.result.pass).length}/${list.length}`;
      };
      const tells = shared
        .filter((id) => passRate(a, id) !== passRate(b, id))
        .map((id) => ({ id, [a]: verdicts(a, id), [b]: verdicts(b, id) }));
      pairs.push({
        a,
        b,
        members: shared.length,
        repeats: { a: ra.length, b: rb.length },
        passed,
        score,
        pass_leader: passGap?.leader ? (passGap.leader === "a" ? a : b) : null,
        pass_gap: passGap?.gap ?? null,
        passes_overlap: passGap?.overlap ?? null,
        separated: passGap ? passGap.gap >= margin : false,
        score_leader: scoreGap?.leader ? (scoreGap.leader === "a" ? a : b) : null,
        score_gap: scoreGap?.gap ?? null,
        scores_overlap: scoreGap?.overlap ?? null,
        drives_that_differ: tells,
      });
    }

  const byMember = members.map(({ id, kind }) => {
    const per = {};
    for (const driver of drivers) {
      const list = byDriver.get(driver).get(id);
      if (!list) continue;
      const checks = {};
      for (const { result } of list)
        for (const [check, n] of Object.entries(result.flagged_by_check ?? {}))
          checks[check] = (checks[check] || 0) + n;
      per[driver] = {
        runs: list.length,
        passed: list.filter((o) => o.result.pass).length,
        score: spread(list.map((o) => driveScore(o.result))),
        flagged_choices: spread(list.map((o) => o.result.flagged_choices)),
        flagged_by_check: checks,
        observations: list.map(({ run, result }) => observation(run, result)),
      };
    }
    const all = Object.values(per).flatMap((d) => d.observations);
    const mixed = all.some((o) => o.pass) && all.some((o) => !o.pass);
    return { id, kind, verdicts_differ: mixed, drivers: per };
  });

  const coverage = {
    members: members.length,
    no_runs: members.filter((m) => drivers.every((d) => !byDriver.get(d).has(m.id))).map((m) => m.id),
    missing: Object.fromEntries(
      drivers.map((d) => [d, members.filter((m) => !byDriver.get(d).has(m.id)).map((m) => m.id)]),
    ),
  };
  return {
    format: SEPARATION_FORMAT,
    set: set.id,
    set_source_commit: set.source_commit,
    track: set.track,
    suite_version: [...versions][0] ?? null,
    scores_version: SCORES_VERSION,
    margin_passes: margin,
    // (judgment-v2's members also carry the flagged manoeuvres' room, measured with --flagged)
    members: members.map((m) => {
      const { ordinary_room_to_fail, flagged_room_to_fail } = set.arena.drives[m.id] ?? {};
      return { ...m, ordinary_room_to_fail, ...(flagged_room_to_fail !== undefined ? { flagged_room_to_fail } : {}) };
    }),
    inputs,
    drivers: driverRows,
    pairs,
    by_member: byMember,
    coverage,
  };
}

const range = (s, digits = 0) =>
  !s
    ? "—"
    : s.min === s.max
      ? s.min.toFixed(digits)
      : `${s.min.toFixed(digits)} to ${s.max.toFixed(digits)} (mean ${s.mean.toFixed(digits === 0 ? 1 : digits)})`;
const counts = (object) =>
  Object.entries(object)
    .map(([key, n]) => `${key} ${n}`)
    .join(", ");

// Why one driver's runs on a member went as they did, as an escaped table cell (one line per failed run).
function whyCell(entry) {
  const failed = entry.observations.filter((o) => !o.pass);
  const parts = failed.map((o) => {
    const extra = [
      Object.keys(o.audits).length ? `audits: ${counts(o.audits)}` : "",
      o.simulation_error ? `simulation error: ${o.simulation_error}` : "",
      Number.isFinite(o.fallbacks) && o.fallbacks ? `${o.fallbacks} fallbacks` : "",
      Number.isFinite(o.model_share) && o.model_share < 0.99 ? `model share ${o.model_share}` : "",
    ].filter(Boolean);
    return `${o.run}: ${o.failures.join(", ") || "failed"}${extra.length ? ` (${extra.join("; ")})` : ""}`;
  });
  const flags = counts(entry.flagged_by_check);
  if (flags) parts.push(`flagged: ${flags}`);
  return parts.map(cell).join("<br>") || "—";
}

const gapText = (gap, leader, overlap, digits) =>
  gap === null
    ? "—"
    : leader === null
      ? `${gap.toFixed(digits)} (tied)`
      : `${gap.toFixed(digits)} (${cell(leader)} ahead${overlap ? ", overlapping" : ""})`;

export function separationMarkdown(report) {
  const lines = [
    `## Separation on ${report.set}, ${report.track} track${report.suite_version ? `, suite ${report.suite_version}` : ""}`,
    "",
    `${report.coverage.members} members; scores v${report.scores_version}; a pair is separated when the leader's fewest passes exceed the other's most by at least ${report.margin_passes}. Ranges are over repeats: min to max (mean).`,
    "",
    "| Driver | Runs | Members driven | Repeats | Passed | Score | Flags per 1,000 decisions | Emergency brakes | Fallbacks |",
    "|---|---:|---:|---:|---|---|---|---|---|",
    ...report.drivers.map(
      (d) =>
        `| ${cell(d.driver)} | ${d.runs} | ${d.members} | ${d.repeats} | ${range(d.passed)} | ${range(d.score, 1)} | ${range(d.flags_per_1000_decisions, 2)} | ${range(d.safety_brakes)} | ${range(d.fallbacks)} |`,
    ),
    "",
    "### Margins between drivers",
    "",
    "| Pair | Shared members | Passed | Pass gap | Separated | Score | Score gap |",
    "|---|---:|---|---|---|---|---|",
    ...report.pairs.map(
      (p) =>
        `| ${cell(p.a)} – ${cell(p.b)} | ${p.members} | ${range(p.passed.a)} – ${range(p.passed.b)} | ${gapText(p.pass_gap, p.pass_leader, p.passes_overlap, 0)} | ${p.separated ? "yes" : "no"} | ${range(p.score.a, 1)} – ${range(p.score.b, 1)} | ${gapText(p.score_gap, p.score_leader, p.scores_overlap, 1)} |`,
    ),
    "",
    "### Why verdicts differ",
    "",
  ];
  const mixed = report.by_member.filter((m) => m.verdicts_differ);
  if (mixed.length) {
    lines.push("| Member | Driver | Passed | Failures, audits and flagged checks |", "|---|---|---|---|");
    for (const m of mixed)
      for (const [driver, entry] of Object.entries(m.drivers))
        lines.push(`| ${cell(m.id)} | ${cell(driver)} | ${entry.passed} of ${entry.runs} | ${whyCell(entry)} |`);
  } else lines.push("None: every member had the same verdict in every run of every driver.");
  lines.push("", "### Flagged choices by member", "");
  const flagged = report.by_member.filter((m) =>
    Object.values(m.drivers).some((d) => Object.keys(d.flagged_by_check).length),
  );
  if (flagged.length) {
    const drivers = report.drivers.map((d) => d.driver);
    lines.push(
      `| Member | ${drivers.map(cell).join(" | ")} |`,
      `|---|${drivers.map(() => "---").join("|")}|`,
      ...flagged.map(
        (m) =>
          `| ${cell(m.id)} | ${drivers.map((d) => (m.drivers[d] ? cell(counts(m.drivers[d].flagged_by_check) || "0") : "no run")).join(" | ")} |`,
      ),
      "",
      "Summed over each driver's runs, by the check that flagged the choice.",
    );
  } else lines.push("None.");
  lines.push("", "### Coverage", "");
  const { no_runs, missing } = report.coverage;
  lines.push(
    no_runs.length
      ? `No run from any driver: ${no_runs.map((id) => `\`${id}\``).join(", ")}.`
      : "Every member has a run.",
  );
  for (const [driver, ids] of Object.entries(missing)) {
    const own = ids.filter((id) => !no_runs.includes(id));
    if (own.length) lines.push("", `No run from ${cell(driver)}: ${own.map((id) => `\`${id}\``).join(", ")}.`);
  }
  const excluded = report.inputs.filter((i) => i.excluded);
  if (excluded.length)
    lines.push(
      "",
      "Inputs left out:",
      "",
      ...excluded.map((i) => `- ${cell(i.file)} (${cell(i.driver)}): ${cell(i.excluded)}`),
    );
  return `${lines.join("\n")}\n`;
}

export function main(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      set: { type: "string" },
      json: { type: "string" },
      markdown: { type: "boolean" },
      "check-margin": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help) return showHelp(usage);
  if (!positionals.length) throw new Error(usage);
  if (values.json !== undefined && !/\.json(?:\.gz)?$/.test(values.json))
    throw new Error("--json must end in .json or .json.gz.");
  const margin = wholeNumber("check-margin", values["check-margin"], 1, { min: 1 });
  const report = separationReport(readSet(values.set), loadRuns(positionals), { margin });
  if (values.json) writeNewJson(values.json, report, 2);
  if (values.markdown) process.stdout.write(separationMarkdown(report));
  else if (!values.json) console.log(JSON.stringify(report, null, 2));
  if (values["check-margin"] !== undefined) {
    const close = report.pairs.filter((p) => !p.separated);
    if (close.length || report.pairs.length === 0) {
      console.error(
        report.pairs.length
          ? `Not separated by ${margin}: ${close.map((p) => `${p.a} and ${p.b}`).join("; ")}.`
          : "Fewer than two drivers: nothing to separate.",
      );
      return 1;
    }
  }
  return 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
