// "Who drives best?": the standing at the top of the leaderboard (ui/results.js), worked out from the
// published results. Pure functions of data/results.json with no DOM, checked in Node
// (scripts/test_results_standing.mjs). Nothing here is written back into a result.
//
// A driver may have run the same drives more than once. Its runs of the newest date count as repeats of
// one measurement: each is shown on its own and none is pooled into a larger sample, because the repeats
// drive the same seeded streets.
import { CUSTOM_SUITE, suiteVersion } from "../bench/suite-version.js";
import { driverDisplayName } from "./results.js";
import { passInterval } from "./results-stats.js";

const BUILT_IN = new Set(["rules", "agent"]);
const finite = Number.isFinite;
const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
const spread = (values) =>
  values.length ? { mean: mean(values), low: Math.min(...values), high: Math.max(...values) } : null;

// What a driver is, in words a visitor knows.
export function driverKindText(kind) {
  if (BUILT_IN.has(kind)) return "Code written for this game";
  if (kind === "llm") return "Language model";
  return "Decision model";
}

// The published track each table and standing shows, by its suite name in the results file.
export const STANDING_TRACKS = [
  ["open", "Open track"],
  ["challenges", "Guarded track"],
];

const ofVersion = (data, version) =>
  version === CUSTOM_SUITE ? [] : data.rows.filter((row) => suiteVersion(row) === version);

// One driver's runs of a suite on the newest date it ran it, in the file's order.
export function repeatRuns(rows, driver, suite) {
  const mine = rows.filter((row) => row.driver === driver && row.suite === suite);
  const newest = mine.reduce((latest, row) => ((row.date ?? "") > latest ? row.date : latest), "");
  return mine.filter((row) => (row.date ?? "") === newest);
}

// One drive of one run: "fail", "flag" (passed, with choices the safety filter flagged), "pass", or null
// when the run has no such drive.
function mark(run, id) {
  const drive = run.drives?.find((entry) => entry.id === id);
  if (!drive) return null;
  const flags = finite(drive.flagged_choices) ? drive.flagged_choices : null;
  return {
    state: drive.pass ? (flags ? "flag" : "pass") : "fail",
    flags,
    time_s: finite(drive.time_s) ? drive.time_s : null,
    failures: run.failed?.find((entry) => entry.id === id)?.failures ?? [],
  };
}

// The tracks of a suite version with a full run, in the order the page offers them.
export function standingTracks(data, version) {
  const rows = ofVersion(data, version);
  return STANDING_TRACKS.map(([suite]) => suite).filter((suite) => rows.some((row) => row.suite === suite));
}

// The standing on one track: the drives in the order the first run drove them, and each driver that ran
// them with every repeat drive by drive. Most drives passed first, then fewest flagged choices.
export function standing(data, version, suite = standingTracks(data, version)[0]) {
  const rows = ofVersion(data, version);
  if (!suite) return { suite: null, drives: [], drivers: [], dates: [] };
  const groups = Object.keys(data.drivers)
    .map((id) => ({ id, runs: repeatRuns(rows, id, suite) }))
    .filter(({ runs }) => runs.length);
  const drives = new Map();
  for (const { runs } of groups)
    for (const run of runs)
      for (const { id, map } of run.drives ?? []) if (!drives.has(id)) drives.set(id, { id, map });
  const drivers = groups.map(({ id, runs }) => ({
    id,
    name: driverDisplayName(data, id),
    kind: data.drivers[id].kind,
    kindText: driverKindText(data.drivers[id].kind),
    builtIn: BUILT_IN.has(data.drivers[id].kind),
    runs: runs.map((run) => ({
      passed: run.passed,
      total: run.total,
      flagged: finite(run.flagged_choices) ? run.flagged_choices : null,
      cost: finite(run.cost_usd) ? run.cost_usd : null,
      date: run.date,
      row: run,
      marks: [...drives.keys()].map((drive) => mark(run, drive)),
    })),
  }));
  for (const driver of drivers) {
    driver.total = driver.runs[0].total;
    driver.passed = spread(driver.runs.map((run) => run.passed));
    driver.rate = mean(driver.runs.map((run) => (run.total ? run.passed / run.total : 0)));
    driver.flagged = spread(driver.runs.map((run) => run.flagged).filter(finite));
    driver.cost = spread(driver.runs.map((run) => run.cost).filter(finite));
  }
  drivers.sort(
    (a, b) =>
      b.rate - a.rate || (a.flagged?.mean ?? Infinity) - (b.flagged?.mean ?? Infinity) || a.runs.length - b.runs.length,
  );
  return {
    suite,
    drives: [...drives.values()],
    drivers,
    dates: [...new Set(drivers.map((driver) => driver.runs[0].date).filter(Boolean))].sort(),
  };
}

// "62", or "61 to 62" where repeats differ.
export const spreadText = (range, format = String) =>
  !range ? "n/a" : range.low === range.high ? format(range.low) : `${format(range.low)} to ${format(range.high)}`;

const list = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// The answer in a sentence or two, and how far the numbers can be trusted. `sentences` states what was
// measured, best first; `caution` says which gaps between drivers are too small to mean anything.
export function standingAnswer(view) {
  const { drivers, suite } = view;
  if (!drivers.length) return { sentences: [], caution: null };
  const rules = suite === "open" && drivers.every((driver) => driver.flagged);
  const best = drivers.filter((d) => d.passed.low === d.total && (!rules || d.flagged.high === 0));
  const sentences = [];
  if (best.length) {
    const who =
      best.length === drivers.length && best.length > 1 ? `All ${best.length} drivers` : list(best.map((d) => d.name));
    sentences.push(
      `${who} passed all ${best[0].total} drives${rules ? " and never chose a move that breaks a road rule" : ""}.`,
    );
  }
  const clauses = drivers
    .filter((driver) => !best.includes(driver))
    .map((driver, index) => {
      const first = !best.length && !index;
      const passed = `passed ${driver.passed.low === driver.total ? "all " : ""}${spreadText(driver.passed)}${
        first ? `${driver.passed.low === driver.total ? "" : ` of ${driver.total}`} drives` : ""
      }`;
      if (!rules) return `${driver.name} ${passed}`;
      const each = driver.runs.length > 1 ? " a run" : "";
      if (!driver.flagged.high)
        return `${driver.name} ${passed} and ${first ? "never chose a move that breaks a road rule" : "chose none"}`;
      const chosen = `${Math.round(driver.flagged.mean)}${first ? " moves that break a road rule" : ""}`;
      return `${driver.name} ${passed} and chose ${chosen}${each}`;
    });
  if (clauses.length) sentences.push(`${rules ? clauses.join("; ") : list(clauses)}.`);
  return { sentences, caution: standingCaution(view) };
}

function standingCaution({ drivers, suite }) {
  if (drivers.length < 2) return null;
  const runs = drivers.flatMap((driver) => driver.runs).filter((run) => run.total);
  if (!runs.length) return null;
  const sorted = [...runs].sort((a, b) => a.passed / a.total - b.passed / b.total);
  const [worst, best] = [sorted[0], sorted.at(-1)];
  const parts = [];
  if (worst.passed / worst.total === best.passed / best.total)
    parts.push("The drives passed do not separate these drivers.");
  // (their 95% intervals meet: a gap this small over this many drives can be chance)
  else if (passInterval(worst.passed, worst.total).high >= passInterval(best.passed, best.total).low)
    parts.push(
      worst.total === best.total
        ? `Only ${best.passed - worst.passed} drive${best.passed - worst.passed === 1 ? "" : "s"} in ${best.total} separate${
            best.passed - worst.passed === 1 ? "s" : ""
          } the best run from the worst, and a gap that small can be chance.`
        : "The gap between the best and the worst pass rate can be chance.",
    );
  // Repeats whose counts of flagged choices never meet are a difference that held every time.
  const models = drivers
    .filter((d) => !d.builtIn && d.flagged && d.runs.length > 1)
    .sort((a, b) => a.flagged.mean - b.flagged.mean);
  if (
    suite === "open" &&
    models.length > 1 &&
    models.every((driver, i) => !i || models[i - 1].flagged.high < driver.flagged.low)
  )
    parts.push("The gap in rule-breaking choices was there in every repeat.");
  return parts.join(" ") || null;
}

// The drives at least one driver failed, on either track, worst first: who failed (with its runs and
// reasons) and who passed every time. The leaderboard offers each to watch or to try.
export function troubleDrives(data, version) {
  const found = new Map();
  for (const suite of standingTracks(data, version)) {
    const view = standing(data, version, suite);
    view.drives.forEach(({ id, map }, index) => {
      const failed = [];
      const passed = [];
      for (const driver of view.drivers) {
        const marks = driver.runs.map((run) => ({ run, mark: run.marks[index] })).filter((entry) => entry.mark);
        const misses = marks.filter((entry) => entry.mark.state === "fail");
        if (!marks.length) continue;
        if (!misses.length) passed.push({ id: driver.id, name: driver.name });
        else
          failed.push({
            id: driver.id,
            name: driver.name,
            suite,
            runs: marks.length,
            failed: misses.length,
            reasons: [...new Set(misses.flatMap((entry) => entry.mark.failures))],
            rows: misses.map((entry) => entry.run.row),
          });
      }
      const entry = found.get(id) ?? { id, map, failed: [], passed: [] };
      entry.failed.push(...failed);
      for (const driver of passed) if (!entry.passed.some((d) => d.id === driver.id)) entry.passed.push(driver);
      found.set(id, entry);
    });
  }
  // (a driver that failed on one track and passed on the other is listed with the failures only)
  const trouble = [...found.values()].filter((entry) => entry.failed.length);
  for (const entry of trouble)
    entry.passed = entry.passed.filter((driver) => !entry.failed.some((d) => d.id === driver.id));
  const misses = (entry) => entry.failed.reduce((sum, driver) => sum + driver.failed, 0);
  return trouble.sort((a, b) => misses(b) - misses(a));
}

const REASONS = { timeout: "ran out of time", collision: "collision" };
export const reasonText = (reason) => REASONS[reason] ?? reason;
export function failedRunsText({ runs, failed, reasons, suite }) {
  const often =
    runs === 1 ? "failed" : failed === runs ? `failed all ${runs} runs` : `failed ${failed} of ${runs} runs`;
  const where = suite === "open" ? "" : " on the guarded track";
  return `${often}${where}${reasons.length ? `: ${reasons.map(reasonText).join(", ")}` : ""}`;
}
