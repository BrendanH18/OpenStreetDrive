import { actionButton, api, $, h, usd, appUrl, copyText } from "../common.js";
import { downloadCsv, downloadJson } from "../ui/export.js";
import { MapData } from "../map/mapdata.js";
import { challengeById, CHALLENGES, CHALLENGE_VERSION, COMPOUND_DRIVES } from "./challenges.js";
import { evaluateChallenge } from "./evaluation.js";
import { DrivePool, driveAll, drivesAnywhere, poolSize } from "../bench/drive-pool.js";
import { agentDefinitions, registerAgent, setAgentAvailability } from "../brain/registry.js";
import { registerLlmAgents, checkLlmEndpoints, llmSummary } from "../brain/llm.js";
import { registerDecisionAgents, checkDecisionEndpoints, decisionSummary } from "../brain/decision.js";
import { readHistory } from "../sim/drive-score.js";
import {
  EVALUATION_SCHEMA,
  HISTORY_ENGINE_VERSION,
  MAX_IMPORT_BYTES,
  openEvaluationHistory,
  cleanLabel,
  compareResult,
  incidentCount,
  summarizeResults,
} from "./history.js";
import {
  arenaRetryPlan,
  describeArenaPlan,
  makeArenaPlan,
  MAX_ARENA_ATTEMPTS,
  validateArenaPlan,
} from "./arena-plan.js";
import { ROAD_TESTS } from "./road-tests.js";
import { decidedByText } from "../bench/metrics.js";
import { driverScores, driveScores, rankDrivers, scoresText } from "../bench/scores.js";
import { CUSTOM_SUITE, suiteVersion } from "../bench/suite-version.js";
import { examine } from "./examiner.js";
import {
  aboutDriver,
  agentTallies,
  arenaCsv,
  arenaDrives,
  arenaOutcome,
  agentsOnDrive,
  attemptSummary,
  baselineChanges,
  baselineChangesText,
  baselineCsvColumns,
  filterDecisions,
  flaggedByCheck,
  runDescription,
  sharedDrives,
  SUMMARY_CSV_HEADERS,
  summaryCsvRows,
  durationText,
  evaluationPlan,
  evaluationPlanText,
  failureBreakdown,
  failureBreakdownText,
  filterArenaFacets,
  headToHeadText,
  passSplit,
  readArenaFacets,
  resultMaps,
  tableTotals,
  timelineTypeCounts,
  writeArenaFacets,
  evaluationEta,
  filterArenaResults,
  filterTimeline,
  medianPassTime,
  neighbourAttempt,
  readArenaPrefs,
  readArenaView,
  sortArenaRows,
  subsetLabel,
  writeArenaPrefs,
  writeArenaView,
} from "./arena-view.js";
import { challengeConfig } from "./challenge-config.js";
import { driveLink } from "./share.js";
import { challengeCity, challengeFailures, challengeNeighbourhood } from "./practice.js";
import {
  agentExtremes,
  arenaMarkdown,
  attemptParam,
  comparableAttempts,
  costPerPass,
  driveDifficulty,
  elapsedAttempt,
  estimatePlanSeconds,
  failuresHelp,
  findAttempt,
  finishNotice,
  matchDrives,
  needsPaidConfirmation,
  readArenaSetup,
  readHiddenColumns,
  sampleDrives,
  tableTotalsExtra,
  verdictText,
  writeArenaSetup,
  writeHiddenColumns,
  ARENA_NOTIFY_KEY,
  ARENA_SETUP_KEYS,
} from "./arena-insights.js";
import {
  arenaStanding,
  columnsMenu,
  detailsReadings,
  differencesPanel,
  matrixTable,
  outcomeChips,
  savedList,
  trendPanel,
} from "./arena-panels.js";
import {
  evaluationBundle,
  evaluationsOf,
  findRunByParam,
  findSavedCopy,
  gzipJson,
  mergeEvaluations,
  persistenceText,
  readEvaluationFile,
  requestPersistence,
  runStaleness,
  savedRunParam,
  subsetEvaluation,
  suggestBaseline,
  usageText,
  usageWarning,
} from "./arena-history-tools.js";
import { downloadBlob } from "../ui/export.js";
import { stackTable } from "../ui/stacked-table.js";

let running = false,
  loadingAgent = false,
  editingHistory = false,
  runController = null,
  drivePool = null, // the workers driving this evaluation's offline attempts, if any (bench/drive-pool.js)
  targetedPlan = null,
  results = [],
  current = null,
  saved = [],
  history = null,
  detailsTrigger = null,
  openResult = null,
  deleteArmed = null;
const PAGE_TITLE = document.title;
// (the module's `history` is the saved-evaluation store: lab/history.js)
const pageHistory = globalThis.history;
const agentLabel = (id) => agentDefinitions().find((a) => a.id === id)?.label || id;
const challengeLabel = (id) => challengeById(id)?.title || id;
const ALL_DRIVES = [...CHALLENGES, ...ROAD_TESTS, ...COMPOUND_DRIVES];
// (a road test is also marked on the examiner's sheet, from its report: lab/examiner.js)
const roadTestVerdict = (r) => {
  const test = ROAD_TESTS.find((t) => t.id === r.challenge),
    sheet = test && !r.stopped ? examine(test, r.report) : null;
  return sheet?.available
    ? h(
        "small",
        { class: "delta" },
        `${sheet.pass ? "Licensed" : "Not licensed"} · ${sheet.demerits} demerit${sheet.demerits === 1 ? "" : "s"}${sheet.fails.length ? ` · ${sheet.fails.map((f) => f.remark).join("; ")}` : ""}`,
      )
    : null;
};
// A map's place for labels: "Ottawa · Centretown", or the city alone where they match.
const placeName = (c) => {
  const city = challengeCity(c),
    area = challengeNeighbourhood(c);
  return area && area.toLowerCase() !== city.toLowerCase() ? `${city} · ${area}` : city;
};
const mapPlace = (map) => subsetLabel(map, ALL_DRIVES, placeName);
const percent = (n) => `${Math.round(n * 100)}%`;
const signed = (n, digits = 0) => `${n > 0 ? "+" : ""}${n.toFixed(digits)}`;
const runLabel = (run) => {
  const mode = [...new Set(run.results.map((r) => r.mode))].join(" / ") || run.plan?.mode;
  const open = run.plan?.track === "open" || run.results.some((r) => r.track === "open");
  return `${run.label ? `${run.label} · ` : ""}${new Date(run.created_at).toLocaleString()} · ${suiteVersion(run)} · ${run.status} · ${run.results.length} attempts · ${mode}${open ? " · open track" : ""}`;
};
// `saved` lists the evaluations, as outlines where the store has them (lab/history.js). These are the lines
// the two pickers name, and the whole runs behind them, which readPicked reads when one is picked.
const shownLine = () => saved[Number($("#arena-history").value)]; // (none for "current")
const baselineLine = () => ($("#arena-baseline").value === "" ? undefined : saved[Number($("#arena-baseline").value)]);
let pickedRun = null,
  pickedBaseline = null,
  reading = Promise.resolve();
// (while the run picked is being read, this is still the one on the page)
const visibleRun = () => ($("#arena-history").value === "current" ? current : (pickedRun ?? current));
const baselineRun = () => ($("#arena-baseline").value === "" ? null : pickedBaseline);
const lineOf = new WeakMap(); // (the line a whole run was read for)
async function readLine(line) {
  const run = await history.read(line);
  if (run) lineOf.set(run, line);
  return run;
}
// Reads the runs the pickers name, one copy of each for the whole page, and again when another is picked
// meanwhile. A run that cannot be read any more (deleted in another tab, damaged) leaves its picker.
const readPicked = () => (reading = reading.then(readPickers, readPickers)); // (one at a time)
async function readPickers() {
  let lines, held, problem, left;
  do {
    lines = [shownLine(), baselineLine()];
    held = new Map([current, pickedRun, pickedBaseline].filter(Boolean).map((run) => [lineOf.get(run), run]));
    problem = "";
    for (const line of lines) {
      if (!line || held.has(line)) continue;
      try {
        held.set(line, await readLine(line));
        if (!held.get(line)) problem = "it was deleted, or its record is damaged";
      } catch (error) {
        problem = error.message;
      }
    }
    if (problem) left = await history.list();
  } while (lines[0] !== shownLine() || lines[1] !== baselineLine());
  [pickedRun, pickedBaseline] = lines.map((line) => (line && held.get(line)) || null);
  if (!problem) return;
  $("#history-status").textContent = `Could not read the saved evaluation: ${problem}.`;
  saved = left;
  historyControls(pickedRun && lines[0], pickedBaseline && lines[1]);
}

const COLUMNS = [
  ["Agent / challenge", (r) => `${agentLabel(r.brain)} · ${challengeLabel(r.challenge)}`],
  ["Outcome", arenaOutcome],
  ["Score", (r) => (r.report.qualified ? r.report.score : null)],
  ["Ranking score", (r) => driveScores(r).score],
  ["Time", (r) => r.time_s],
  ["Track", (r) => r.track ?? "guarded"],
  ["Flagged choices", (r) => r.flagged_choices ?? null],
  ["Incidents", incidentCount],
  ["Hard brakes", (r) => r.hard_brakes],
  ["p50", (r) => r.latency_p50_ms],
  ["Cost", (r) => r.cost_usd],
];
let tableSort = null;
let sortDirection = 1;
// (columns a person has hidden, kept on this browser: lab/arena-insights.js)
const hiddenColumns = readHiddenColumns(COLUMNS.length);
// (an evaluation with many paid attempts starts on a second press)
let paidArmed = null;

const ARENA_FILTERS = [
  "#arena-search",
  "#arena-filter-agent",
  "#arena-filter-outcome",
  "#arena-filter-track",
  "#arena-filter-map",
  "#arena-filter-failure",
];
const ARENA_CHECKS = ["#arena-filter-split", "#arena-filter-changed"];
const isRoadTest = (id) => ROAD_TESTS.some((t) => t.id === id);

// Attempts whose outcome differs from their match in the chosen baseline (lab/history.js compareResult).
function changedResults(shown) {
  const baseline = baselineRun(),
    brain = $("#arena-baseline-agent").value;
  if (!baseline) return new Set();
  return new Set(
    shown.filter((r) => {
      const before = compareResult(r, baseline, brain).before;
      return before && arenaOutcome(before) !== arenaOutcome(r);
    }),
  );
}

function filteredResults(shown) {
  const faceted = filterArenaFacets(shown, {
    map: $("#arena-filter-map").value,
    failure: $("#arena-filter-failure").value,
    split: $("#arena-filter-split").checked,
    changed: $("#arena-filter-changed").checked && baselineRun() ? changedResults(shown) : null,
  });
  const list = filterArenaResults(
    faceted,
    {
      query: $("#arena-search").value,
      agent: $("#arena-filter-agent").value,
      verdict: $("#arena-filter-outcome").value,
      track: $("#arena-filter-track").value,
    },
    { agent: agentLabel, challenge: challengeLabel, place: mapPlace },
  );
  return tableSort === null ? list : sortArenaRows(list, COLUMNS[tableSort][1], sortDirection);
}

// Keep the table's filters and sort in the address (lab/arena-view.js) without adding history entries.
function saveView({ copy = false } = {}) {
  const url = new URL(location.href);
  const shownRun = visibleRun(),
    baseline = baselineRun(),
    line = lineOf.get(shownRun);
  const stored = line && (saved.includes(line) || saved.some((other) => history.sameRun(line, other)));
  if (copy && !stored) return false;
  writeArenaView(url.searchParams, {
    query: $("#arena-search").value,
    agent: $("#arena-filter-agent").value,
    verdict: $("#arena-filter-outcome").value,
    track: $("#arena-filter-track").value,
    sort: tableSort,
    direction: sortDirection,
  });
  writeArenaFacets(url.searchParams, {
    map: $("#arena-filter-map").value,
    failure: $("#arena-filter-failure").value,
    split: $("#arena-filter-split").checked,
    changed: $("#arena-filter-changed").checked && !!baseline,
  });
  // A copied view, comparison or open attempt needs the saved copy even when the picker says Current.
  const inspecting = openResult && !$("#arena-details").hidden;
  if (stored && (copy || inspecting || baseline || shownLine()))
    url.searchParams.set("run", savedRunParam(lineOf.get(shownRun) ?? shownRun));
  else url.searchParams.delete("run");
  if (stored && inspecting) url.searchParams.set("attempt", attemptParam(openResult));
  else url.searchParams.delete("attempt");
  if (baseline) url.searchParams.set("baseline", savedRunParam(lineOf.get(baseline) ?? baseline));
  else url.searchParams.delete("baseline");
  const brain = $("#arena-baseline-agent").value;
  if (baseline && brain) url.searchParams.set("baseline_agent", brain);
  else url.searchParams.delete("baseline_agent");
  if ($("#arena-matrix-toggle").checked) url.searchParams.set("matrix", "1");
  else url.searchParams.delete("matrix");
  if (url.href !== location.href) pageHistory.replaceState(pageHistory.state, "", url);
  return true;
}
let pendingAgentFilter = "";
// (the map and failure options come from the attempts shown, so a restored choice waits for them)
let pendingFacets = { map: "", failure: "" };
function restoreView() {
  const params = new URL(location.href).searchParams;
  const view = readArenaView(params, COLUMNS.length);
  $("#arena-search").value = view.query;
  $("#arena-filter-outcome").value = view.verdict;
  $("#arena-filter-track").value = view.track;
  pendingAgentFilter = view.agent;
  const facets = readArenaFacets(params);
  pendingFacets = { map: facets.map, failure: facets.failure };
  $("#arena-filter-split").checked = facets.split;
  $("#arena-filter-changed").checked = facets.changed;
  tableSort = view.sort;
  sortDirection = view.direction;
  $("#arena-matrix-toggle").checked = params.get("matrix") === "1";
  // (a filter the address sets is shown, even one that is usually folded away)
  if (view.track || facets.map || facets.failure || facets.split || facets.changed) $("#arena-more-tools").open = true;
}
// Restore the comparison before filtering attempts against it.
async function openLinked() {
  const params = new URL(location.href).searchParams;
  const shown = saved[findRunByParam(saved, params.get("run"))],
    baseline = saved[findRunByParam(saved, params.get("baseline"))],
    brain = params.get("baseline_agent");
  const available = baseline && (!brain || baseline.results.some((r) => r.brain === brain));
  historyControls(shown, available ? baseline : null);
  if (available && brain) $("#arena-baseline-agent").value = brain;
  await readPicked();
  const changed = $("#arena-filter-changed");
  if (params.has("run") && !shown)
    $("#history-status").textContent = "The linked evaluation is not saved in this browser.";
  else if ((params.has("baseline") || changed.checked) && !baselineRun()) {
    changed.checked = false;
    $("#history-status").textContent = "The linked baseline or driver is unavailable. Showing all matching attempts.";
  }
  const attempt = findAttempt(visibleRun()?.results ?? [], (params.get("attempt") ?? "").slice(0, 600));
  render();
  if (attempt) details(attempt, null);
}

function exportName(run, suffix) {
  return `jev-agent-evaluation-${run.created_at.replace(/[^0-9]+/g, "-").replace(/-$/, "")}.${suffix}`;
}
const DEFAULT_AGENTS = ["rules", "cautious"];
let preferredAgents = null;
function agents() {
  const definitions = agentDefinitions();
  const preferenceAvailable = preferredAgents?.some((id) =>
    definitions.some((a) => a.id === id && a.available !== false),
  );
  const selection = new Set(
    targetedPlan
      ? describeArenaPlan(targetedPlan).agents
      : preferredAgents && (!preferredAgents.length || preferenceAvailable)
        ? preferredAgents
        : DEFAULT_AGENTS,
  );
  const list = $("#agents");
  const drawn = new Map([...list.children].map((tile) => [tile.querySelector("input").value, tile]));
  const tiles = definitions.map((a) => {
    const tile = drawn.get(a.id) ?? agentTile(a.id);
    const model = a.decision || a.llm;
    const title = model ? `${model.model} at ${model.endpoint}` : a.description;
    if (title) tile.title = title;
    else tile.removeAttribute("title");
    const input = tile.querySelector("input");
    input.checked = selection.has(a.id) && a.available !== false;
    input.disabled = a.available === false || running || editingHistory || Boolean(targetedPlan);
    write(tile.querySelector(".agent-name"), a.label);
    write(tile.querySelector("small"), a.note || aboutDriver(a));
    return tile;
  });
  if (tiles.length !== list.children.length || tiles.some((tile, i) => tile !== list.children[i]))
    list.replaceChildren(...tiles);
}
// The tiles of the drivers every visit has are in the page (arena.html), so they are drawn with it, and stay
// the same elements: scripts/test_k2_lab-arena_arena.mjs checks that they say what the drivers' definitions do.
const agentTile = (id) =>
  h(
    "label",
    { class: "agent-tile" },
    h("input", { type: "checkbox", value: id }),
    h("span", {}, h("span", { class: "agent-name" }), h("small")),
  );
const write = (element, text) => {
  if (element.textContent !== text) element.textContent = text;
};
// Lists the saved runs in both pickers, which go on naming `shown` and `baseline`, lines of the list, while
// they are in it.
function historyControls(shown, baseline) {
  const labels = saved.map(runLabel);
  const choices = () => labels.map((label, i) => h("option", { value: i }, label));
  $("#arena-history").replaceChildren(h("option", { value: "current" }, "Current evaluation"), ...choices());
  $("#arena-baseline").replaceChildren(h("option", { value: "" }, "No baseline"), ...choices());
  // IndexedDB keeps the lines of its runs. The localStorage fallback reads fresh copies.
  const choose = (select, line, none) => {
    let index = line ? saved.indexOf(line) : -1;
    if (line && index < 0) {
      const json = JSON.stringify(line);
      index = saved.findIndex((r) => JSON.stringify(r) === json);
    }
    select.value = index >= 0 ? String(index) : none;
  };
  choose($("#arena-history"), shown, "current");
  choose($("#arena-baseline"), baseline, "");
  drawnFrom.delete("baselines"); // (its choices are new)
  baselineAgents();
}
// Takes the history as it is after a change, with the lines of it that stay shown and compared with.
async function takeHistory(runs, shown, baseline) {
  saved = runs;
  historyControls(shown, baseline);
  await readPicked();
}
function baselineAgents() {
  const select = $("#arena-baseline-agent"),
    previous = select.value,
    baseline = baselineLine();
  const ids = [...new Set(baseline?.results.map((r) => r.brain) || [])];
  select.replaceChildren(...ids.map((id) => h("option", { value: id }, agentLabel(id))));
  if (ids.includes(previous)) select.value = previous;
  select.disabled = !ids.length || running || editingHistory;
}
function delta(result, before, metric, format = (n) => signed(n)) {
  if (!before || !Number.isFinite(result[metric]) || !Number.isFinite(before[metric])) return null;
  return h("small", { class: "delta" }, `${format(result[metric] - before[metric])} vs baseline`);
}
// An agent's numbers beside its strip. The score averages the drives it finished (bench/scores.js).
function standingMeasures(run) {
  const open = run.results.some((r) => r.track === "open") || run.plan?.track === "open";
  const paid = run.results.some((r) => r.cost_usd > 0);
  return ({ id, passed, done }) => {
    const rows = run.results.filter((r) => r.brain === id && !r.stopped);
    const total = (value) => rows.reduce((sum, r) => sum + (value(r) || 0), 0);
    const { score } = driverScores(rows);
    return [
      ["Drives passed", String(passed), `of ${done} finished`],
      ["Driving score", score == null ? "–" : String(Math.round(score)), "out of 100, on average"],
      open
        ? ["Flagged choices", String(total((r) => r.flagged_choices)), "moves that break a road rule"]
        : ["Incidents", String(total(incidentCount)), "crashes and broken rules"],
      ...(paid ? [["Model cost", usd(total((r) => r.cost_usd)), null]] : []),
    ];
  };
}
// Draws a part of the page again only when something it shows has changed, so a letter typed in the search
// costs the rows it filters and not the whole page. `shows` is everything the part is drawn from, compared
// one by one with the last time.
const drawnFrom = new Map();
function redraw(part, shows, draw) {
  const before = drawnFrom.get(part);
  if (before?.length === shows.length && before.every((value, i) => value === shows[i])) return;
  drawnFrom.set(part, shows);
  draw();
}
// An evaluation as far as it has got: attempts are added while it runs, and drivers can be loaded, which
// gives their attempts a name.
const progressOf = (run) => [run, run?.results.length, run?.status, agentDefinitions().length];
const drivePlace = (id) => placeName(challengeById(id) ?? {});
// The evaluation shown at a glance: what it found, every drive as a mark and the drives that differ.
function renderStanding(run) {
  const shown = run?.results ?? [];
  const live = running && run === current;
  const any = shown.length > 0 || Boolean(run?.plan);
  $("#arena-empty").hidden = any;
  $("#arena-outcome").hidden = !any;
  $("#arena-count").hidden = !live;
  if (live) $("#arena-count").textContent = `${shown.length} of ${run.plan.attempts.length}`;
  if (!any) return;
  redraw("standing", [...progressOf(run), live], () => {
    const names = { agentLabel, challengeLabel, placeOf: drivePlace, onOpen: details };
    $("#arena-verdict").textContent = live ? "Driving now. Each mark is one drive." : verdictText(shown, agentLabel);
    $("#arena-standing").replaceChildren(
      ...arenaStanding(run, { ...names, running: live, measures: standingMeasures(run) }),
    );
    $("#arena-differences").replaceChildren(
      ...(live
        ? []
        : differencesPanel(shown, {
            ...names,
            driveUrl: (id) => appUrl("", { challenge: id, drive: "manual" }),
            onAll(kind) {
              if (kind === "split") {
                $("#arena-filter-split").checked = true;
                $("#arena-more-tools").open = true;
              } else $("#arena-filter-outcome").value = "fail";
              render();
              saveView();
              $("#arena-search").focus();
            },
          })),
    );
  });
}
// The list of saved evaluations. Its buttons work the two pickers over the results, which hold the state.
function renderSaved() {
  const shown =
    $("#arena-history").value === "current" ? saved.indexOf(lineOf.get(current)) : Number($("#arena-history").value);
  const baseline = $("#arena-baseline").value === "" ? -1 : Number($("#arena-baseline").value);
  const disabled = running || editingHistory;
  redraw("saved", [saved, shown, baseline, disabled, agentDefinitions().length], () => {
    const pressed = document.activeElement?.dataset.saved;
    $("#arena-saved").replaceChildren(
      ...savedList(saved, {
        shown,
        baseline,
        agentLabel,
        disabled,
        async onShow(index) {
          $("#arena-history").value = String(index);
          await showPicked();
          $("#arena-results-section").scrollIntoView({ block: "start" });
          $("#arena-results-section").focus({ preventScroll: true });
        },
        onCompare(index) {
          $("#arena-baseline").value = index < 0 ? "" : String(index);
          comparePicked();
        },
      }),
    );
    if (pressed) $(`[data-saved="${pressed}"]`)?.focus({ preventScroll: true });
  });
}
async function showPicked() {
  clearTargetedPlan();
  busy(false);
  updatePlan();
  disarmDelete();
  await readPicked();
  $("#arena-details").hidden = true;
  render();
  saveView();
}
async function comparePicked() {
  baselineAgents();
  await readPicked();
  render();
  saveView();
  updateEstimate();
}
// One attempt in the table, beside its match in the chosen baseline.
function attemptRow(r, index, comparison) {
  const { before } = comparison;
  return h(
    "tr",
    {},
    h(
      "td",
      {},
      h(
        "button",
        {
          class: "result-button",
          "data-result-index": index,
          onclick: (event) => details(r, event.currentTarget),
          "aria-label": `Inspect ${agentLabel(r.brain)} on ${challengeLabel(r.challenge)}`,
        },
        agentLabel(r.brain),
      ),
      h("small", {}, challengeLabel(r.challenge)),
      comparison.reasons?.length
        ? h("small", { class: "comparison-note" }, `Not compared: ${comparison.reasons.join(", ")}`)
        : null,
    ),
    h(
      "td",
      // (what each failure means, on hover: lab/arena-insights.js)
      { class: r.pass ? "pass" : "fail", title: r.pass || r.stopped ? null : failuresHelp(r.failures) },
      r.stopped
        ? "STOPPED"
        : r.simulation_error
          ? `ERROR · ${r.simulation_error}`
          : r.pass
            ? "PASS"
            : r.failures.join(", "),
      !r.stopped && !r.arrived && !r.simulation_error && Number.isFinite(r.limit_s)
        ? h("small", { class: "delta" }, `Did not arrive within the ${r.limit_s} s limit`)
        : null,
      roadTestVerdict(r),
      decidedByText(r) ? h("small", { class: "delta" }, `Decisions: ${decidedByText(r)}`) : null,
      before
        ? h(
            "small",
            { class: "delta" },
            before.pass === r.pass ? "Same outcome" : before.pass ? "Baseline passed" : "Baseline failed",
          )
        : null,
    ),
    h("td", {}, r.report.qualified ? r.report.score : "Practice"),
    // (computed from the result when shown, never saved: bench/scores.js)
    ((s) =>
      h(
        "td",
        {},
        s.score,
        h(
          "small",
          { class: "delta minor" },
          `comfort ${s.comfort} · margin ${s.margin} · lost ${s.time_lost_s_per_km ?? "–"} s/km`,
        ),
        before ? h("small", { class: "delta" }, `${signed(s.score - driveScores(before).score, 1)} vs baseline`) : null,
      ))(driveScores(r)),
    h(
      "td",
      {},
      `${r.time_s}s`,
      delta(r, before, "time_s", (n) => `${signed(n, 1)} s`),
    ),
    h("td", {}, r.track ?? "guarded"),
    h("td", {}, r.flagged_choices ?? "—", delta(r, before, "flagged_choices")),
    h(
      "td",
      {},
      incidentCount(r),
      before ? h("small", { class: "delta" }, `${signed(incidentCount(r) - incidentCount(before))} vs baseline`) : null,
    ),
    h("td", {}, r.hard_brakes, delta(r, before, "hard_brakes")),
    h(
      "td",
      {},
      r.latency_p50_ms == null ? "—" : `${r.latency_p50_ms} ms`,
      delta(r, before, "latency_p50_ms", (n) => `${signed(n)} ms`),
    ),
    h(
      "td",
      {},
      usd(r.cost_usd),
      delta(r, before, "cost_usd", (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${usd(Math.abs(n))}`),
    ),
  );
}
// Makes `rows` the table's rows, moving only those that are not already where they belong: a row that stays
// is not laid out again, and keeps the keyboard focus.
function arrangeRows(body, rows) {
  const wanted = new Set(rows);
  for (const row of [...body.children]) if (!wanted.has(row)) row.remove();
  rows.forEach((row, i) => {
    if (body.children[i] !== row) body.insertBefore(row, body.children[i] ?? null);
  });
}
let attemptRows = new Map(); // (attempt: its row, for the evaluation and the baseline on the page)
// Where the saved run to compare an evaluation with is listed, or -1. A run read from the history is
// told apart from the others by its own line.
const closestSaved = (run) => suggestBaseline(lineOf.get(run) ?? run, saved);
let suggested = -1;
function render() {
  renderStanding(visibleRun());
  renderSaved();
  const run = visibleRun(),
    shown = run?.results || [],
    baseline = baselineRun(),
    brain = $("#arena-baseline-agent").value;
  const progress = progressOf(run);
  const comparisons = shown.map((r) => (baseline ? compareResult(r, baseline, brain) : {}));
  const byResult = new Map(shown.map((r, i) => [r, comparisons[i]]));
  const agentFilter = $("#arena-filter-agent");
  const agentValue = agentFilter.value;
  redraw("agent filter", progress, () =>
    agentFilter.replaceChildren(
      h("option", { value: "" }, "All agents"),
      ...[...new Set(shown.map((r) => r.brain))].map((id) => h("option", { value: id }, agentLabel(id))),
    ),
  );
  const wanted = pendingAgentFilter || agentValue;
  if ([...agentFilter.options].some((option) => option.value === wanted)) {
    agentFilter.value = wanted;
    pendingAgentFilter = "";
  }
  // (map and failure facets list what the attempts shown contain; lab/arena-view.js)
  const facetOptions = (select, all, options, pendingKey, name = (v) => v) => {
    const value = pendingFacets[pendingKey] || select.value;
    redraw(`${pendingKey} filter`, progress, () =>
      select.replaceChildren(
        h("option", { value: "" }, all),
        ...options.map((v) => h("option", { value: v }, name(v))),
      ),
    );
    if (options.includes(value)) {
      select.value = value;
      pendingFacets[pendingKey] = "";
    }
  };
  facetOptions($("#arena-filter-map"), "All maps", resultMaps(shown), "map", mapPlace);
  const failureCounts = failureBreakdown(shown);
  facetOptions(
    $("#arena-filter-failure"),
    "Any failure",
    failureCounts.map(([f]) => f),
    "failure",
    (f) => `${f} (${failureCounts.find(([g]) => g === f)[1]})`,
  );
  $("#arena-filter-changed").disabled = !baseline;
  if (!baseline) $("#arena-filter-changed").checked = false;
  redraw("columns", [tableSort, sortDirection], () => {
    const focus = document.activeElement?.dataset.arenaSort;
    $("#arena-columns").replaceChildren(
      h(
        "tr",
        {},
        COLUMNS.map(([label], index) =>
          h(
            "th",
            { "aria-sort": tableSort === index ? (sortDirection === 1 ? "ascending" : "descending") : null },
            h(
              "button",
              {
                type: "button",
                class: "table-sort",
                "data-arena-sort": index,
                onclick: () => {
                  sortDirection = tableSort === index ? -sortDirection : 1;
                  tableSort = index;
                  render();
                  saveView();
                },
              },
              label,
            ),
          ),
        ),
      ),
    );
    if (focus !== undefined) $(`[data-arena-sort="${focus}"]`)?.focus();
  });
  const filtered = filteredResults(shown);
  redraw("rows", [run, baseline, brain, agentDefinitions().length], () => {
    attemptRows = new Map();
  });
  for (const r of filtered)
    if (!attemptRows.has(r)) attemptRows.set(r, attemptRow(r, shown.indexOf(r), byResult.get(r)));
  for (const [r, row] of attemptRows) {
    const open = r === openResult && !$("#arena-details").hidden;
    if (row.classList.contains("current") === open) continue;
    row.classList.toggle("current", open);
    if (open) row.setAttribute("aria-current", "true");
    else row.removeAttribute("aria-current");
  }
  arrangeRows(
    $("#arena-results"),
    filtered.length
      ? filtered.map((r) => attemptRows.get(r))
      : [
          h(
            "tr",
            {},
            h(
              "td",
              { colspan: COLUMNS.length },
              shown.length
                ? "No matching drives."
                : run?.plan
                  ? running
                    ? "Waiting for the first attempt."
                    : "No attempts were recorded for this evaluation."
                  : "Run an evaluation or import a saved export to see results.",
            ),
          ),
        ],
  );
  $("#arena-match-count").textContent = `${filtered.length} of ${shown.length} attempts`;
  // (totals of the rows shown: lab/arena-view.js tableTotals)
  const totals = tableTotals(filtered, incidentCount);
  // (one cell per column, so a hidden column hides its total too)
  const extra = tableTotalsExtra(filtered, (r) => driveScores(r).score);
  $("#arena-totals").replaceChildren(
    ...(filtered.length > 1
      ? [
          h(
            "tr",
            { class: "arena-totals" },
            h("th", { scope: "row" }, `${totals.attempts} attempts shown`),
            h("td", {}, `${totals.passed}/${totals.attempts} pass`),
            h("td", {}),
            h("td", {}, extra.mean_score == null ? "" : `${extra.mean_score.toFixed(1)} mean`),
            h("td", {}, totals.mean_time_s == null ? "—" : `${totals.mean_time_s.toFixed(1)}s mean`),
            h("td", {}),
            h("td", {}, extra.flagged == null ? "" : extra.flagged),
            h("td", {}, totals.incidents),
            h("td", {}, totals.hard_brakes),
            h("td", {}),
            h("td", {}, usd(totals.cost_usd)),
          ),
        ]
      : []),
  );
  $("#arena-result-table").className = ["stacked", ...[...hiddenColumns].map((index) => `hide-col-${index + 1}`)].join(
    " ",
  );
  // (built once: each box keeps its own state, and redrawing it would drop the keyboard focus)
  if (!$("#arena-column-choices").childElementCount)
    $("#arena-column-choices").replaceChildren(
      ...columnsMenu(
        COLUMNS.map(([label]) => label),
        hiddenColumns,
        (index, hide) => {
          if (hide) hiddenColumns.add(index);
          else hiddenColumns.delete(index);
          writeHiddenColumns(hiddenColumns);
          render();
        },
      ),
    );
  // (the attempts shown by outcome; a chip narrows the table to its outcome)
  $("#arena-outcome-chips").replaceChildren(
    ...outcomeChips(shown, $("#arena-filter-outcome").value, (outcome) => {
      $("#arena-filter-outcome").value = outcome;
      render();
      saveView();
    }),
  );
  // (the same rows by drive and agent, when Side by side is on)
  const matrix = $("#arena-matrix-toggle").checked;
  $("#arena-table-wrap").hidden = matrix;
  $("#arena-matrix-wrap").hidden = !matrix;
  $("#arena-matrix-wrap").replaceChildren(
    ...(matrix
      ? [
          filtered.length
            ? stackTable(
                matrixTable(filtered, { agentLabel, challengeLabel, onOpen: (r, trigger) => details(r, trigger) }),
              )
            : h("p", {}, shown.length ? "No matching drives." : "Run an evaluation to see results."),
        ]
      : []),
  );
  $("#arena-copy-markdown").disabled = !filtered.length;
  $("#arena-export-shown").disabled = !filtered.length || running || editingHistory;
  $("#arena-reset-sort").disabled = tableSort === null;
  $("#arena-export-gz").disabled = !(shown.length || run?.plan) || running || editingHistory;
  $("#arena-export-all").disabled = !saved.length || running || editingHistory;
  $("#arena-delete-all").disabled = !saved.length || running || editingHistory;
  if (!running && !editingHistory)
    redraw("suggestion", [run, shown.length, saved], () => {
      suggested = closestSaved(run);
    });
  $("#arena-suggest-baseline").disabled = running || editingHistory || suggested < 0;
  $("#arena-merge").disabled =
    running || editingHistory || !baseline?.results.length || !shown.length || baseline === run;
  const viewingSaved = $("#arena-history").value !== "current";
  $("#arena-run-name").disabled = $("#arena-rename").disabled = !viewingSaved || running || editingHistory;
  if (document.activeElement !== $("#arena-run-name"))
    $("#arena-run-name").value = viewingSaved ? (run?.label ?? "") : "";
  // (versions that differ from a run made now)
  const stale = run?.results.length
    ? runStaleness(run, { challengeVersion: CHALLENGE_VERSION, engineVersion: HISTORY_ENGINE_VERSION })
    : [];
  $("#arena-stale").hidden = !stale.length;
  $("#arena-stale").textContent = stale.length
    ? `This evaluation uses different versions (${stale.join(", ")}). Comparisons check each drive separately.`
    : "";
  const difficulty = driveDifficulty(shown);
  $("#arena-difficulty").textContent =
    difficulty.drives > 1 && new Set(shown.map((r) => r.brain)).size > 0
      ? `${difficulty.all.length} of ${difficulty.drives} drives passed by every agent that finished them${difficulty.none.length ? ` · passed by none: ${difficulty.none.map(challengeLabel).join(", ")}` : ""}.`
      : "";
  redraw("trend", [saved, agentDefinitions().length], () => {
    const trend = trendPanel(saved, { agentLabel, challengeLabel });
    $("#arena-trend-wrap").hidden = !trend.length;
    $("#arena-trend").replaceChildren(...trend);
  });
  $("#arena-clear-filters").disabled =
    !ARENA_FILTERS.some((id) => $(id).value) && !ARENA_CHECKS.some((id) => $(id).checked);
  const repeat = arenaRetryPlan(run, "all");
  $("#arena-repeat").disabled = running || editingHistory || !repeat;
  $("#arena-repeat").title = shown.length && !repeat ? "Each evaluation setup uses one decision clock and track." : "";
  $("#arena-run-description").textContent = runDescription(run, agentLabel);
  $("#arena-summary-csv").disabled = !shown.length;
  const unfinished = ["stopped", "error"].includes(run?.status) && arenaRetryPlan(run, "unfinished");
  $("#arena-unfinished").hidden = !unfinished;
  $("#arena-unfinished").disabled = running || editingHistory;
  // (each saved baseline names how many drives it shares with the evaluation shown)
  redraw("baselines", [run, shown.length, saved], () => {
    for (const option of $("#arena-baseline").options) {
      const other = option.value === "" ? null : saved[Number(option.value)];
      if (other) option.textContent = `${runLabel(other)} · ${sharedDrives(run, other)} shared drives`;
    }
  });
  redraw("manual attempts", [...progress, manualAttempts], () => renderManualAttempts(shown));
  $("#arena-rerun-failed").disabled = running || editingHistory || !arenaRetryPlan(run, "failed");
  $("#arena-csv").disabled = !filtered.length;
  $("#arena-export").disabled = !(shown.length || run?.plan) || running || editingHistory;
  $("#arena-delete").disabled = $("#arena-history").value === "current" || running || editingHistory;
  const matched = comparisons.filter((c) => c.before).length;
  const changes = baselineChangesText(baselineChanges(shown.map((r) => ({ r, before: byResult.get(r).before }))));
  $("#comparison-status").textContent = baseline
    ? `${matched}/${shown.length} attempts match ${agentLabel(brain)} in the baseline.${changes ? ` ${changes}` : ""} Deltas use matching conditions only; negative incidents, braking, latency and cost mean less. Imported results are self-reported.`
    : "Choose a saved baseline to compare matching challenge conditions. Imported results are self-reported.";
  redraw("summary", [...progress, baseline, brain, agentFilter.value], () => {
    // (drivers ranked on the challenges they all finished: more passes first, then the mean score)
    const ids = [...new Set(shown.map((r) => r.brain))];
    const ranked = rankDrivers(
      ids.map((id) => ({ driver: id, results: shown.filter((r) => r.brain === id && !r.stopped) })),
    );
    $("#arena-summary").replaceChildren(
      ...ids.map((id) => {
        const rows = shown.filter((r) => r.brain === id),
          summary = summarizeResults(rows),
          place = ranked.ranking.find((e) => e.driver === id);
        const pairs = rows.map((r) => ({ r, c: byResult.get(r) })).filter((p) => p.c.before);
        const after = summarizeResults(pairs.map((p) => p.r)),
          before = summarizeResults(pairs.map((p) => p.c.before));
        return h(
          "article",
          { class: "agent-summary" },
          h("h3", {}, agentLabel(id)),
          h(
            "p",
            {},
            `${percent(summary.pass_rate)} passes · ${summary.count} attempts · ${summary.incidents} incidents`,
          ),
          // (challenges and road tests apart, when the evaluation has both)
          ((split) =>
            split.roadTests.total && split.challenges.total
              ? h(
                  "p",
                  {},
                  `Challenges ${split.challenges.passed}/${split.challenges.total} · road tests ${split.roadTests.passed}/${split.roadTests.total}`,
                )
              : null)(passSplit(rows, isRoadTest)),
          failureBreakdownText(rows)
            ? h("p", { class: "agent-failures" }, `Failures: ${failureBreakdownText(rows)}`)
            : null,
          ...headToHeadText(shown, id, ids, agentLabel).map((line) => h("p", { class: "agent-h2h" }, line)),
          ((median) => (median == null ? null : h("p", {}, `Median clean arrival ${median.toFixed(1)} s`)))(
            medianPassTime(rows),
          ),
          h(
            "p",
            {},
            `${summary.hard_brakes} hard brakes · ${summary.latency_p50_ms == null ? "—" : `${Math.round(summary.latency_p50_ms)} ms mean of run p50s`} · ${usd(summary.cost_usd)}`,
          ),
          decidedByText(summary) ? h("p", {}, `Decisions: ${decidedByText(summary)}`) : null,
          // (what a clean arrival cost, its slowest clean arrival and its attempt with the most incidents)
          ((perPass) => (perPass == null ? null : h("p", { class: "agent-cost" }, `${usd(perPass)} per pass`)))(
            costPerPass(rows),
          ),
          (({ slowest, most }) =>
            slowest || most
              ? h(
                  "p",
                  { class: "agent-extremes" },
                  [
                    slowest
                      ? `Slowest clean arrival: ${challengeLabel(slowest.challenge)} (${slowest.time_s} s)`
                      : null,
                    most ? `most incidents: ${challengeLabel(most.challenge)} (${incidentCount(most)})` : null,
                  ]
                    .filter(Boolean)
                    .join(" · "),
                )
              : null)(agentExtremes(rows, incidentCount)),
          place?.drives
            ? h(
                "p",
                {},
                `${ids.length > 1 ? `Ranked ${place.rank} of ${ids.length} on the ${place.drives} challenge${place.drives === 1 ? "" : "s"} every driver finished · ` : ""}${scoresText(place)}`,
              )
            : null,
          pairs.length
            ? h(
                "p",
                {},
                `Matched ${pairs.length}: ${signed((after.pass_rate - before.pass_rate) * 100)} pp passes · ${signed(after.incidents - before.incidents)} incidents · ${signed(after.hard_brakes - before.hard_brakes)} hard brakes`,
                h(
                  "span",
                  { class: "delta" },
                  `${after.latency_p50_ms == null || before.latency_p50_ms == null ? "— latency" : `${signed(after.latency_p50_ms - before.latency_p50_ms)} ms mean p50`} · ${signed(after.cost_usd - before.cost_usd, 6)} USD`,
                ),
              )
            : null,
          ids.length > 1
            ? h(
                "button",
                {
                  type: "button",
                  class: "toggle agent-only",
                  "aria-pressed": String($("#arena-filter-agent").value === id),
                  onclick: () => {
                    const filter = $("#arena-filter-agent");
                    filter.value = filter.value === id ? "" : id;
                    pendingAgentFilter = "";
                    render();
                    saveView();
                  },
                },
                $("#arena-filter-agent").value === id ? "Show every agent" : "Show only its attempts",
              )
            : null,
        );
      }),
    );
  });
}
function decisionDetails(decision, age) {
  const repeats = decision.repeats > 1 ? ` · ×${decision.repeats} until ${decision.until_s}s` : "";
  return h(
    "details",
    {},
    h(
      "summary",
      {},
      `Decision at ${decision.at_s}s · ${decision.source} · ${decision.motion} · ${decision.chosen_id || "no candidate"}${repeats}${age == null ? "" : ` · ${age}s before event`}`,
    ),
    decision.error ? h("p", {}, `Fallback: ${decision.error}`) : null,
    decision.chosen_check ? h("p", {}, `Flagged choice: ${decision.chosen_check.replaceAll("_", " ")}.`) : null,
    h(
      "p",
      {},
      `Hazard flags: ${(decision.flags || []).join(", ") || "none"}. Selected candidates can still produce a poor outcome; emergency braking is shared.`,
    ),
    !decision.context_recorded
      ? h(
          "p",
          {},
          `Compact choice record${decision.repeats > 1 ? `, standing for ${decision.repeats} decisions in a row with the same choice` : ""}. Full candidate and observation snapshots are retained for decisions linked to timeline events.`,
        )
      : null,
    decision.candidates
      ? h(
          "ul",
          { class: "candidate-list" },
          decision.candidates.map((c) =>
            h(
              "li",
              {},
              `${c.id}${c.id === decision.chosen_id ? " · executed" : ""} · ${c.eligible ? (c.reject ? `flagged: ${c.reject}` : "eligible") : `rejected: ${c.reject || "safety filter"}`}${c.target_mps == null ? "" : ` · ${Math.round(c.target_mps * 3.6)} km/h target`}`,
            ),
          ),
        )
      : null,
    decision.state
      ? h(
          "details",
          {},
          h("summary", {}, "Observed state (m/s and metres)"),
          h("pre", {}, JSON.stringify(decision.state, null, 2)),
        )
      : null,
  );
}

function detailsNavigation(result) {
  const rows = filteredResults(visibleRun()?.results || []);
  const step = (direction) => {
    const next = neighbourAttempt(rows, result, direction);
    return h(
      "button",
      {
        type: "button",
        class: "toggle",
        disabled: !next,
        onclick: () => next && details(next, detailsTrigger),
      },
      direction < 0 ? "← Previous attempt" : "Next attempt →",
    );
  };
  const index = rows.indexOf(result);
  return h(
    "div",
    { class: "details-actions" },
    step(-1),
    step(1),
    index >= 0 ? h("span", { class: "details-position" }, `${index + 1} of ${rows.length} in the table`) : null,
  );
}

// Every recorded decision, which can be narrowed to the fallbacks and errors or the flagged choices.
function decisionsSection(trace, flaggedChoices) {
  const list = h("div", {});
  const shownCount = h("span", { role: "status" });
  const count = (records) => records.reduce((n, d) => n + (d.repeats || 1), 0);
  const kind = h(
    "select",
    { "aria-label": "Recorded decisions to list", onchange: () => fill() },
    h("option", { value: "" }, "Every decision"),
    h("option", { value: "fallback" }, "Fallbacks and errors"),
    h("option", { value: "flagged" }, "Flagged choices"),
  );
  const fill = () => {
    const picked = filterDecisions(trace, kind.value);
    shownCount.textContent = ` ${picked.length} of ${trace.length} records`;
    if (kind.value === "flagged") {
      const recorded = count(picked);
      if (recorded < flaggedChoices)
        shownCount.textContent += ` · Only ${recorded} of ${flaggedChoices} flagged choices have recorded checks.`;
    }
    list.replaceChildren(...picked.map((d) => decisionDetails(d)));
  };
  fill();
  return h(
    "details",
    {},
    h("summary", {}, `All ${count(trace)} recorded decisions`),
    h("label", {}, "Show ", kind, shownCount),
    list,
  );
}
function detailsLinks(result) {
  const drive = challengeById(result.challenge);
  const status = h("span", { class: "details-copy-status", role: "status" });
  return h(
    "p",
    { class: "details-links" },
    actionButton(
      "Download this attempt",
      () => downloadJson(`jev-attempt-${result.brain.replace(/[^\w-]+/g, "-")}-${result.challenge}.json`, result),
      "toggle",
    ),
    " ",
    actionButton(
      "Copy summary",
      async () => {
        const text = attemptSummary(result, { agent: agentLabel, challenge: challengeLabel });
        status.textContent = (await copyText(text)) ? "Summary copied." : "Could not copy the summary.";
      },
      "toggle",
    ),
    status,
    drive
      ? [
          " ",
          // (this agent on this drive, on the same clock and track, ready to run)
          actionButton(
            "Set up this attempt again",
            () => applySetup(makeArenaPlan([result.challenge], [result.brain], result.mode, result.track ?? "guarded")),
            "toggle",
          ),
          " ",
          h("a", { href: driveLink({ ...challengeConfig(drive), drive: "manual" }) }, "Drive it yourself"),
          " ",
          h("a", { href: driveLink({ ...challengeConfig(drive), drive: "rules" }) }, "Watch Rules drive it"),
          // (and the attempt's own agent, where this browser has it)
          result.brain !== "rules" && agentDefinitions().some((a) => a.id === result.brain && a.available !== false)
            ? [
                " ",
                h(
                  "a",
                  { href: driveLink({ ...challengeConfig(drive), drive: result.brain }) },
                  `Watch ${agentLabel(result.brain)} drive it`,
                ),
              ]
            : null,
          result.version !== (drive.version || 1) ? " (current version)" : "",
        ]
      : null,
  );
}
let detailsTriggerIndex = null;
function details(result, trigger) {
  // (the row that opened the details, found again after the table is drawn anew)
  if (trigger?.isConnected) detailsTriggerIndex = trigger.dataset?.resultIndex ?? null;
  detailsTrigger = trigger;
  const display = elapsedAttempt(result);
  const trace = display.decisions_trace || [];
  const events = display.events || result.report.incidents;
  const decisions = new Map(trace.map((decision) => [decision.id, decision]));
  const timeline = h("ol", { class: "timeline" });
  const eventCount = h("span", { role: "status" });
  const renderTimeline = (type) => {
    const shown = filterTimeline(events, type);
    eventCount.textContent = ` ${shown.length} of ${events.length} events`;
    timeline.replaceChildren(
      ...shown.map((event) => {
        const decision = decisions.get(event.decision_id);
        return h(
          "li",
          { tabindex: "-1" },
          h("strong", {}, `${event.at_s}s · ${event.message}${event.count > 1 ? ` ×${event.count}` : ""}`),
          decision
            ? decisionDetails(decision, event.decision_age_s)
            : h("p", {}, "No recorded decision context for this event."),
        );
      }),
    );
  };
  renderTimeline("");
  const eventType = h(
    "select",
    { onchange: () => renderTimeline(eventType.value) },
    h("option", { value: "" }, `All events (${events.length})`),
    timelineTypeCounts(events).map(([type, n]) => h("option", { value: type }, `${type.replaceAll("_", " ")} (${n})`)),
  );
  const drive = challengeById(result.challenge);
  // (the other agents' attempts at this drive, and this attempt's match in the chosen baseline)
  const rivals = new Map();
  for (const r of visibleRun()?.results || [])
    if (
      r !== result &&
      r.brain !== result.brain &&
      r.challenge === result.challenge &&
      !r.stopped &&
      (r.track ?? "guarded") === (result.track ?? "guarded")
    )
      rivals.set(r.brain, r);
  const readings = detailsReadings(display, {
    others: [...rivals.values()].map(elapsedAttempt),
    before: baselineRun() ? compareResult(result, baselineRun(), $("#arena-baseline-agent").value).before : null,
    agentLabel,
    events,
    onEvent: (index) => {
      eventType.value = "";
      renderTimeline("");
      const item = timeline.children[index];
      item?.scrollIntoView({ behavior: "instant", block: "center" });
      item?.focus();
    },
  });
  $("#details-heading").textContent = `${agentLabel(result.brain)} · ${challengeLabel(result.challenge)}`;
  $("#details-content").replaceChildren(
    ...[
      detailsNavigation(result),
      h(
        "p",
        { class: "details-verdict" },
        result.stopped
          ? "Stopped attempts cannot pass."
          : result.pass
            ? "Arrived with no audited failure. Coaching and comfort are reported separately."
            : `Failed: ${result.failures.join(", ")}.`,
      ),
      flaggedByCheck(result).length
        ? h(
            "p",
            { class: "details-flags" },
            `Flagged choices by check: ${flaggedByCheck(result)
              .map(([check, n]) => `${check.replaceAll("_", " ")} ×${n}`)
              .join(" · ")}`,
          )
        : null,
      drive?.description ? h("p", { class: "details-lesson" }, drive.description) : null,
      drive?.lesson ? h("p", { class: "details-lesson" }, h("strong", {}, "The lesson: "), drive.lesson) : null,
      decidedByText(result)
        ? h(
            "p",
            {},
            `Decisions: ${decidedByText(result)}. Only the model's share is the driver's own; local answers and Rules fallbacks are not.`,
          )
        : null,
      detailsLinks(result),
      h(
        "p",
        { class: "details-small" },
        `${result.mode} · challenge v${result.version} · map pack ${result.pack} · seed ${result.seed} · ${result.weather} · ${result.time} · ${result.car}`,
      ),
      ...readings,
      !result.decisions_trace ? h("p", {}, "This older export has scoring incidents but no decision context.") : null,
      result.trace_truncated
        ? h("p", {}, "Recording reached its size limit; some later events or decisions are unavailable.")
        : null,
      h(
        "p",
        { class: "details-small" },
        "Each event links to the most recent recorded decision, not proof that the decision caused it. Emergency braking and unseen hazards can intervene.",
      ),
      events.length > 1 ? h("label", {}, "Event type ", eventType, eventCount) : null,
      events.length ? timeline : h("p", {}, "No incidents recorded."),
      trace.length ? decisionsSection(trace, result.flagged_choices) : null,
    ].filter(Boolean),
  );
  $("#arena-details").hidden = false;
  openResult = result;
  render();
  saveView();
  $("#details-heading").focus();
  $("#arena-details").scrollIntoView({ behavior: "instant", block: "start" });
}
// Your saved challenge drives (sim/drive-score.js history), each with its own verdict from the
// challenge's audit (lab/practice.js challengeFailures) and how the agents shown did on the same drive.
let manualAttempts = [];
function renderManualAttempts(shown) {
  $("#manual-attempts").replaceChildren(
    ...(manualAttempts.length
      ? manualAttempts.map((r) => {
          const drive = challengeById(r.config.challenge);
          const failed = drive ? challengeFailures(drive, r) : null;
          const others = agentsOnDrive(shown, r.config.challenge, agentLabel);
          return h(
            "p",
            {},
            h("a", { href: appUrl("", { challenge: r.config.challenge, drive: "manual" }) }, r.title),
            Array.isArray(failed)
              ? h(
                  "span",
                  { class: failed.length ? "fail" : "pass" },
                  failed.length ? ` · failed: ${failed.join(", ")}` : " · passed",
                )
              : null,
            ` · ${r.driver} · ${r.status} · ${r.qualified ? `${r.score}/100` : "practice"}${Number.isFinite(r.elapsed_s) ? ` · ${r.elapsed_s.toFixed(1)} s` : ""}${Number.isFinite(Date.parse(r.started_at)) ? ` · ${new Date(r.started_at).toLocaleString()}` : ""}${r.branched ? " · replay branch" : ""}${r.modified ? " · modified challenge" : ""}`,
            others ? h("small", { class: "delta" }, `In the evaluation shown: ${others}`) : null,
          );
        })
      : [h("p", {}, "Complete a challenge in the simulator to see your drive here.")]),
  );
}
function closeDetails() {
  $("#arena-details").hidden = true;
  openResult = null;
  render();
  saveView();
  // (the table is drawn again, so the row that opened the details is found by its attempt)
  const row = detailsTriggerIndex != null ? $(`[data-result-index="${detailsTriggerIndex}"]`) : null;
  detailsTriggerIndex = null;
  (row || (detailsTrigger?.isConnected ? detailsTrigger : $("#arena-search"))).focus();
  detailsTrigger = null;
}
function busy(value) {
  if (value) {
    disarmDelete();
    disarmDeleteAll();
  }
  $("#arena-run").disabled = editingHistory || !!runController?.signal.aborted;
  $("#arena-delete").disabled = value || $("#arena-history").value === "current";
  for (const id of [
    "arena-history",
    "arena-baseline",
    "arena-baseline-agent",
    "arena-import",
    "arena-load",
    "agent-module",
    "arena-clear-targeted",
    "arena-persist",
  ])
    $(`#${id}`).disabled = value;
  for (const id of [
    "arena-mode",
    "arena-track",
    "arena-subset",
    "arena-custom",
    "arena-custom-all",
    "arena-custom-none",
    "arena-custom-shown",
    "arena-sample",
    "arena-drive-filter",
  ])
    $(`#${id}`).disabled = value || Boolean(targetedPlan);
  $("#arena-road-tests").disabled =
    value || Boolean(targetedPlan) || ["custom", "compound", "road-tests"].includes($("#arena-subset").value);
  $("#agents")
    .querySelectorAll("input")
    .forEach((i) => {
      i.disabled =
        value || Boolean(targetedPlan) || agentDefinitions().find((a) => a.id === i.value)?.available === false;
    });
  if (!value) baselineAgents();
}
function savePrefs(selected) {
  writeArenaPrefs({
    agents: selected,
    mode: $("#arena-mode").value,
    track: $("#arena-track").value,
    roadTests: $("#arena-road-tests").checked,
    subset: $("#arena-subset").value,
    drives: [...$("#arena-custom").selectedOptions].map((option) => option.value),
  });
}
// The drives Run evaluation would run now, and the plan line under the controls.
function chosenDrives() {
  return arenaDrives(CHALLENGES, ROAD_TESTS, {
    subset: $("#arena-subset").value,
    includeRoadTests: $("#arena-road-tests").checked,
    selected: new Set([...$("#arena-custom").selectedOptions].map((option) => option.value)),
    compound: COMPOUND_DRIVES,
  });
}
const paidAgent = (id) => {
  const a = agentDefinitions().find((d) => d.id === id);
  return id === "jev" || !!(a?.decision || a?.llm);
};
const selectedAgents = () => [...$("#agents").querySelectorAll("input:checked")].map((i) => i.value);

function missingAttempts(plan) {
  const available = new Set(
    agentDefinitions()
      .filter((a) => a.available !== false)
      .map((a) => a.id),
  );
  return plan.attempts.filter(([challenge, brain]) => !challengeById(challenge) || !available.has(brain));
}

// The plan Run evaluation would run now: the targeted pairs, or the chosen drives for each agent.
function currentPlan() {
  return (
    targetedPlan ??
    makeArenaPlan(
      chosenDrives().map((c) => c.id),
      selectedAgents(),
      $("#arena-mode").value,
      $("#arena-track").value,
    )
  );
}
// Under the plan line: how long it should take, from the saved runs' wall times, and how many of
// its attempts the chosen baseline can be compared with afterwards.
function updateEstimate() {
  const plan = currentPlan();
  const parts = [];
  if (plan.attempts.length && plan.attempts.length <= MAX_ARENA_ATTEMPTS) {
    const estimate = estimatePlanSeconds(plan, saved);
    if (estimate)
      parts.push(
        `About ${durationText(estimate.seconds)} to compute, going by ${estimate.known} of these ${estimate.total} attempts in the saved evaluations${plan.mode === "realtime" ? " (the realtime clock adds the drives' own length)" : ""}.`,
      );
    const baseline = baselineLine();
    if (baseline)
      parts.push(
        `${comparableAttempts(plan, baseline)} of ${plan.attempts.length} attempts have a baseline attempt by the same agent on this clock and track.`,
      );
  }
  $("#arena-estimate").textContent = parts.join(" ");
}
function updatePlan() {
  $("#arena-options-now").textContent =
    `${$("#arena-track").value} track, ${$("#arena-mode").value} clock${$("#arena-notify").checked ? ", notify" : ""}`;
  if (running) return;
  if (paidArmed) disarmPaid();
  updateEstimate();
  const selected = selectedAgents();
  const plan = evaluationPlan(chosenDrives().length, selected, paidAgent);
  if (targetedPlan) {
    const total = targetedPlan.attempts.length;
    const paid = targetedPlan.attempts.filter(([, brain]) => paidAgent(brain)).length;
    const missing = missingAttempts(targetedPlan).length;
    $("#arena-plan").textContent =
      `${total} selected attempt${total === 1 ? "" : "s"} · ${paid ? `${paid} call a model and use your API budget` : "no model calls"}${missing ? ` · ${missing} unavailable` : ""}`;
    $("#arena-run").disabled = editingHistory || loadingAgent || !!missing;
    return;
  }
  $("#arena-plan").textContent =
    plan.attempts > MAX_ARENA_ATTEMPTS
      ? `Choose at most ${MAX_ARENA_ATTEMPTS} attempts. The current selection has ${plan.attempts}.`
      : evaluationPlanText(plan);
  $("#arena-run").disabled = editingHistory || loadingAgent || !plan.attempts || plan.attempts > MAX_ARENA_ATTEMPTS;
}

function applySetup(plan) {
  if (!plan || running || editingHistory || loadingAgent) return;
  targetedPlan = plan;
  const setup = describeArenaPlan(plan);
  agents();
  $("#arena-mode").value = setup.mode;
  $("#arena-track").value = setup.track;
  $("#arena-subset").value = "custom";
  $("#arena-custom-wrap").hidden = false;
  const drives = new Set(setup.drives);
  for (const option of $("#arena-custom").options) option.selected = drives.has(option.value);
  updateCustomCount();
  $("#arena-targeted").hidden = false;
  $("#arena-targeted-list").replaceChildren(
    ...plan.attempts.map(([challenge, brain]) => h("li", {}, `${agentLabel(brain)} · ${challengeLabel(challenge)}`)),
  );
  busy(false);
  updatePlan();
  if ($("#arena-run").disabled) {
    $("#arena-targeted").open = true;
    $("#arena-status").textContent = "Load the missing agents or edit the selection to set up an available evaluation.";
    $("#arena-clear-targeted").focus();
  } else {
    $("#arena-status").textContent = "Press Run evaluation to start the selected attempts.";
    $("#arena-run").focus();
  }
}

// A setup link (Copy setup link) sets up its agents, clock, track and drives once, ready to run, and
// its parameters leave the address so a reload does not set it up again.
function applyLinkedSetup() {
  const url = new URL(location.href);
  const exact = url.searchParams.get("setup_plan");
  const setup = readArenaSetup(url.searchParams);
  if (exact === null && !setup) return;
  for (const key of [...ARENA_SETUP_KEYS, "setup_plan"]) url.searchParams.delete(key);
  pageHistory.replaceState(pageHistory.state, "", url);
  if (exact !== null) {
    let plan;
    try {
      plan = validateArenaPlan(
        JSON.parse(exact),
        [],
        "stopped",
        (id) => typeof id === "string" && id.trim().length > 0 && id.length <= 240,
      );
    } catch {
      $("#arena-status").textContent = "The setup link has an invalid list of attempts.";
      return;
    }
    applySetup(plan);
    return;
  }
  const known = new Set(ALL_DRIVES.map((drive) => drive.id));
  const drives = setup.drives.filter((id) => known.has(id));
  const plan = drives.length ? makeArenaPlan(drives, setup.agents, setup.mode, setup.track) : null;
  if (!plan?.attempts.length || plan.attempts.length > MAX_ARENA_ATTEMPTS) {
    $("#arena-status").textContent = "The setup link names no drive this version has, or too many attempts.";
    return;
  }
  applySetup(plan);
}

function clearTargetedPlan({ keepSelection = false } = {}) {
  if (!targetedPlan) return;
  targetedPlan = null;
  $("#arena-targeted").hidden = true;
  if (!keepSelection) agents();
}

function updateCustomCount() {
  const custom = $("#arena-custom");
  $("#arena-custom-count").textContent = `${custom.selectedOptions.length} of ${custom.options.length} drives selected`;
}

function rememberSetup() {
  if (!targetedPlan) {
    preferredAgents = selectedAgents();
    savePrefs(preferredAgents);
  }
  updatePlan();
}
function restorePrefs() {
  const prefs = readArenaPrefs();
  if (!prefs) return null;
  $("#arena-mode").value = prefs.mode;
  $("#arena-track").value = prefs.track;
  $("#arena-road-tests").checked = prefs.roadTests;
  return prefs;
}
async function persist(run) {
  try {
    const previousBaseline = baselineLine();
    const runs = await history.save(run, previousBaseline);
    const line = runs[findSavedCopy(runs, run)];
    if (line) lineOf.set(run, line);
    $("#history-status").textContent =
      `Saved on this browser. Up to ${history.limit} recent evaluations are retained within the storage limit; export a permanent copy.`;
    await takeHistory(runs, shownLine(), previousBaseline);
    return null;
  } catch (error) {
    $("#history-status").textContent = `Could not save locally: ${error.message}. Export is still available.`;
    return error;
  } finally {
    await showUsage();
  }
}
// How much is saved against the limits, and where (lab/history.js usage).
async function showUsage() {
  try {
    const usage = await history.usage();
    $("#arena-usage").textContent = [usageText(usage), usageWarning(usage)].filter(Boolean).join(" · ");
  } catch {
    $("#arena-usage").textContent = "";
  }
}
let deleteAllArmed = null;
function disarmDeleteAll() {
  if (!deleteAllArmed) return;
  clearTimeout(deleteAllArmed.timer);
  deleteAllArmed = null;
  $("#arena-delete-all").textContent = "Delete all saved runs";
  $("#arena-delete-all").classList.remove("confirming");
}
// One history edit at a time: the controls are held while it runs, and its error is reported.
async function editHistory(action, failure) {
  if (running || editingHistory) return;
  editingHistory = true;
  busy(true);
  try {
    await action();
  } catch (error) {
    $("#history-status").textContent = `${failure}: ${error.message}`;
  } finally {
    editingHistory = false;
    busy(false);
    render();
    updatePlan();
    await showUsage();
  }
}
function disarmPaid({ keepStatus = false } = {}) {
  if (!paidArmed) return;
  clearTimeout(paidArmed);
  paidArmed = null;
  if (!running) $("#arena-run").textContent = "Run evaluation";
  if (!keepStatus) $("#arena-status").textContent = "The paid evaluation was not started.";
}
// A browser notification when an evaluation ends in a background tab, for whoever asked for one.
function notifyFinished(finished) {
  if (!$("#arena-notify").checked) return;
  const { title, body } = finishNotice(finished);
  try {
    const notice = new Notification(title, { body, tag: "jev-arena" });
    notice.onclick = () => {
      window.focus();
      notice.close();
    };
  } catch {
    // Some mobile browsers allow notifications only from a service worker; the tab title still says it.
  }
}
function setUpNotifications() {
  const box = $("#arena-notify");
  if (!("Notification" in window)) return;
  box.parentElement.hidden = false;
  try {
    box.checked = localStorage.getItem(ARENA_NOTIFY_KEY) === "1" && Notification.permission === "granted";
  } catch {
    // Storage is unavailable: the choice lasts until the page closes.
  }
  box.addEventListener("change", async () => {
    if (box.checked && (await Notification.requestPermission()) !== "granted") {
      box.checked = false;
      $("#arena-status").textContent = "The browser does not allow notifications from this page.";
    }
    try {
      localStorage.setItem(ARENA_NOTIFY_KEY, box.checked ? "1" : "0");
    } catch {
      // As above.
    }
  });
}
async function run() {
  if (editingHistory || loadingAgent) return;
  if (running) {
    runController.abort();
    drivePool?.stop();
    $("#arena-run").disabled = true;
    $("#arena-status").textContent = "Stopping evaluation…";
    return;
  }
  const selected = selectedAgents();
  if (!selected.length) {
    $("#arena-status").textContent = "Select at least one agent.";
    return;
  }
  const plan = currentPlan();
  if (!plan.attempts.length) {
    $("#arena-status").textContent = "Choose at least one drive.";
    return;
  }
  if (plan.attempts.length > MAX_ARENA_ATTEMPTS || missingAttempts(plan).length) return;
  // (many paid attempts start only on a second press within ten seconds)
  const paidAttempts = plan.attempts.filter(([, brain]) => paidAgent(brain)).length;
  if (needsPaidConfirmation(paidAttempts) && !paidArmed) {
    paidArmed = setTimeout(disarmPaid, 10_000);
    $("#arena-run").textContent = `Start ${paidAttempts} paid attempts?`;
    $("#arena-status").textContent =
      `This evaluation calls a model on ${paidAttempts} attempts and uses your API budget. Press the button again within ten seconds to start it.`;
    return;
  }
  disarmPaid({ keepStatus: true });
  if (!targetedPlan) savePrefs(selected);
  running = true;
  runController = new AbortController();
  const { signal } = runController;
  results = [];
  current = {
    schema: EVALUATION_SCHEMA,
    suite_version: CUSTOM_SUITE,
    challenge_version: CHALLENGE_VERSION,
    created_at: new Date().toISOString(),
    status: "running",
    plan,
    results,
  };
  $("#arena-history").value = "current";
  $("#arena-details").hidden = true;
  busy(true);
  setRunLayout(true);
  render();
  $("#arena-run").textContent = "Stop evaluation";
  const progress = $("#arena-progress");
  const { mode, track, attempts } = plan;
  const total = attempts.length;
  progress.max = total;
  progress.value = 0;
  progress.hidden = false;
  // (each map is asked for once in an evaluation, whoever drives on it: this page or its workers)
  const packs = new Map();
  const mapPath = (challenge) => `/api/map?map=${encodeURIComponent(challenge.map)}`;
  const pack = (path) => {
    if (!packs.has(path)) packs.set(path, api(path));
    return packs.get(path);
  };
  const startedAt = performance.now();
  let drawnAt = -Infinity;
  let previousChallenge = null;
  let map;
  // Attempts that go the same anywhere are driven a few at once by workers, and their results taken in
  // the plan's order (bench/drive-pool.js). The rest, and any no worker can give, are driven here.
  const handed = attempts.flatMap(([challengeId, brain], index) =>
    drivesAnywhere(brain, mode) && challengeById(challengeId) ? [index] : [],
  );
  const atOnce = poolSize(handed.length);
  const driven = new Map();
  if (atOnce > 1) {
    drivePool = new DrivePool(atOnce, { load: pack });
    const outcomes = driveAll(
      drivePool,
      handed.map((index) => {
        const [challenge, brain] = attempts[index];
        return {
          kind: "challenge",
          map: mapPath(challengeById(challenge)),
          challenge,
          options: { brain, mode, track },
        };
      }),
    );
    handed.forEach((index, n) => driven.set(index, outcomes[n]));
  }
  try {
    for (const [index, [challengeId, brain]] of attempts.entries()) {
      if (signal.aborted) break;
      const challenge = challengeById(challengeId);
      const eta = evaluationEta(results.length, total, performance.now() - startedAt);
      const passedSoFar = results.filter((r) => r.pass).length;
      const attemptStatus = `${challenge.title} · ${agentLabel(brain)} · ${results.length + 1}/${total}${results.length ? ` · ${passedSoFar} passed so far` : ""}${eta ? ` · ${durationText(eta.elapsed_s)} elapsed, about ${durationText(eta.remaining_s)} left` : ""}`;
      const outcome = driven.get(index);
      $("#arena-status").textContent = outcome ? `${attemptStatus} · ${atOnce} drives at once` : attemptStatus;
      document.title = `${results.length}/${total} · ${PAGE_TITLE}`;
      const given = await outcome;
      // (null: the evaluation was stopped before a worker took this attempt)
      if (given?.result === null) break;
      if (given?.error) console.warn(`No drive worker drove ${challengeId}; driving it here.`, given.error);
      let result = given?.result;
      if (!result) {
        let served;
        try {
          served = await pack(mapPath(challenge));
        } catch (error) {
          throw new Error(`could not load the ${challenge.map} map for ${challenge.title} (${error.message})`, {
            cause: error,
          });
        }
        if (signal.aborted) break;
        if (previousChallenge !== challenge) {
          map = new MapData(served);
          previousChallenge = challenge;
        }
        // (how far into the drive the attempt under way is, every few simulated seconds)
        let reported = -Infinity;
        result = await evaluateChallenge(map, challenge, {
          brain,
          mode,
          track,
          signal,
          onProgress: ({ time_s, limit_s }) => {
            if (signal.aborted || time_s - reported < 5) return;
            reported = time_s;
            $("#arena-status").textContent =
              `${attemptStatus} · ${Math.round(time_s)} s into the drive (limit ${limit_s} s)`;
          },
        });
      }
      results.push({ ...result, engine_version: HISTORY_ENGINE_VERSION, suite_version: current.suite_version });
      progress.value = results.length;
      // (the marks fill in with each attempt; the summaries and the table, which grow, redraw now and then)
      if (performance.now() - drawnAt > LIVE_TABLE_MS) {
        render();
        drawnAt = performance.now();
      } else {
        renderStanding(current);
        $("#arena-run-description").textContent = runDescription(current, agentLabel);
      }
    }
    const incomplete = results.length < total || results.some((r) => r.stopped);
    current.status = incomplete ? "stopped" : "complete";
    $("#arena-status").textContent =
      `${incomplete ? "Stopped" : "Complete"} · ${results.filter((r) => r.pass).length}/${results.length} passes · ${mode}${track === "open" ? " · open track" : ""}${selected.length > 1 ? ` · ${agentTallies(results, agentLabel)}` : ""} · took ${durationText((performance.now() - startedAt) / 1000)}`;
  } catch (error) {
    current.status = "error";
    $("#arena-status").textContent = `Evaluation failed: ${error.message}. Completed attempts are retained.`;
  } finally {
    drivePool?.close();
    drivePool = null;
    editingHistory = true;
    busy(true);
    $("#arena-run").textContent = "Saving evaluation…";
    await persist(current);
    editingHistory = false;
    running = false;
    runController = null;
    busy(false);
    $("#arena-run").textContent = "Run evaluation";
    progress.hidden = true;
    document.title = PAGE_TITLE;
    // (a run that ends in a background tab says so in the tab title until the tab is shown)
    if (document.hidden && results.length) {
      document.title = `${current.status === "complete" ? "✓ Done" : "■ Stopped"} · ${PAGE_TITLE}`;
      const back = () => {
        if (document.hidden) return;
        if (!running) document.title = PAGE_TITLE;
        document.removeEventListener("visibilitychange", back);
      };
      document.addEventListener("visibilitychange", back);
    }
    if (document.hidden) notifyFinished(current);
    render();
    updatePlan();
    setRunLayout(false);
  }
}
const LIVE_TABLE_MS = 1500;
// While an evaluation runs, its progress takes the place of the setup. Whoever is watching the marks fill
// in keeps them where they are on the screen when the setup comes back.
function setRunLayout(live) {
  const setup = $("#evaluation-controls"),
    results_ = $("#arena-results-section");
  const before = results_.getBoundingClientRect().top;
  setup.classList.toggle("running", live);
  $("#arena-run").classList.toggle("quiet-action", live);
  $("#arena-run").classList.toggle("primary-action", !live);
  if (live) {
    if (setup.getBoundingClientRect().top < 0 || setup.getBoundingClientRect().bottom > innerHeight)
      setup.scrollIntoView({ behavior: "instant", block: "start" });
  } else if (before < innerHeight)
    scrollBy({ top: results_.getBoundingClientRect().top - before, behavior: "instant" });
}
// Each chosen or dropped file holds one evaluation or a bundle in plain or gzip-compressed JSON.
// Show the last evaluation imported, even when it was already saved.
async function importRun(files) {
  const list = files instanceof FileList || Array.isArray(files) ? [...files] : files ? [files] : [];
  if (!list.length || running || editingHistory) return;
  editingHistory = true;
  busy(true);
  let added = 0,
    known = 0,
    imported = null,
    copyLine = null;
  const failed = [],
    unsaved = [];
  try {
    // (every file is read and validated before anything is saved)
    const runs = [];
    for (const file of list) {
      try {
        // (a bundle lists its newest run first; saved last, it is the newest here too)
        runs.push(...evaluationsOf(await readEvaluationFile(file, MAX_IMPORT_BYTES)).reverse());
      } catch (error) {
        failed.push(list.length > 1 ? `${file.name || "file"}: ${error.message}` : error.message);
      }
    }
    // (several evaluations at once, as a bundle brings, skip the ones already saved; one evaluation
    // on its own is saved as it always was, with a note when it is a second copy)
    let duplicate = false;
    for (const run of runs) {
      const copy = findSavedCopy(saved, run);
      if (copy >= 0 && runs.length > 1) {
        known++;
        imported = run;
        copyLine = saved[copy];
        continue;
      }
      duplicate = copy >= 0;
      const error = await persist(run);
      if (error) unsaved.push(`${run.label ?? run.created_at} — ${error.message}`);
      else added++;
      imported = run;
      copyLine = null;
    }
    if (!imported) throw new Error(failed.join(" · "));
    // (the saved copy, which may have been named since)
    if (copyLine) imported = (await readLine(copyLine).catch(() => null)) ?? imported;
    clearTargetedPlan();
    current = imported;
    results = imported.results;
    $("#arena-history").value = "current";
    $("#arena-details").hidden = true;
    const agentsIn = [...new Set(results.map((r) => r.brain))].map(agentLabel);
    const made = Date.parse(imported.created_at);
    const summary = [
      `Imported ${added} evaluation${added === 1 ? "" : "s"}`,
      known && `${known} already saved`,
      unsaved.length && `${unsaved.length} could not be saved`,
    ]
      .filter(Boolean)
      .join(", ");
    $("#arena-status").textContent =
      `${runs.length > 1 ? `${summary}. Showing the last: ` : "Imported "}${results.length} attempts${agentsIn.length ? ` by ${agentsIn.join(", ")}` : ""}${Number.isFinite(made) ? `, evaluated ${new Date(made).toLocaleString()}` : ""}. No agents were executed.`;
    if (failed.length || unsaved.length)
      $("#history-status").textContent = [
        failed.length && `Not imported: ${failed.join(" · ")}`,
        unsaved.length && `Could not save locally: ${unsaved.join(" · ")}`,
        !lineOf.has(imported) && "Export the evaluation shown to keep a copy.",
      ]
        .filter(Boolean)
        .join(" · ");
    else if (duplicate)
      $("#history-status").textContent =
        "This evaluation was already saved on this browser; the import is a second copy. Delete saved run removes it.";
  } catch (error) {
    $("#history-status").textContent = `Import failed: ${error.message}`;
  } finally {
    $("#arena-import").value = "";
    editingHistory = false;
    busy(false);
    render();
    updatePlan();
  }
}
function disarmDelete() {
  if (!deleteArmed) return;
  clearTimeout(deleteArmed.timer);
  deleteArmed = null;
  $("#arena-delete").textContent = "Delete saved run";
  $("#arena-delete").classList.remove("confirming");
}
async function boot() {
  document.querySelector("[data-page-stuck]")?.remove();
  stackTable($("#arena-result-table"));
  const prefs = restorePrefs();
  preferredAgents = prefs?.agents ?? null;
  restoreView();
  history = await openEvaluationHistory();
  saved = await history.list();
  showUsage();
  $("#arena-run").addEventListener("click", run);
  setUpNotifications();
  const subset = $("#arena-subset");
  for (const map of new Set(CHALLENGES.map((challenge) => challenge.map)))
    subset.append(h("option", { value: map }, `${subsetLabel(map, CHALLENGES, placeName)} challenges`));
  $("#arena-custom").replaceChildren(
    ...[
      ["Challenges", CHALLENGES],
      ["Road tests", ROAD_TESTS],
      ["Compound drives", COMPOUND_DRIVES],
    ].map(([label, drives]) =>
      h(
        "optgroup",
        { label },
        drives.map((c) => h("option", { value: c.id }, c.title)),
      ),
    ),
  );
  const selectAll = (value) => {
    for (const option of $("#arena-custom").options) option.selected = value;
    updateCustomCount();
    rememberSetup();
  };
  $("#arena-custom-all").addEventListener("click", () => selectAll(true));
  $("#arena-custom-none").addEventListener("click", () => selectAll(false));
  $("#arena-custom").addEventListener("change", updateCustomCount);
  // (a click adds a drive or takes it out, with no modifier key to hold; touch pickers do so already)
  $("#arena-custom").addEventListener("mousedown", (event) => {
    const list = event.currentTarget;
    if (event.button || list.disabled || event.target.tagName !== "OPTION") return;
    event.preventDefault();
    const top = list.scrollTop;
    event.target.selected = !event.target.selected;
    list.focus({ preventScroll: true });
    list.scrollTop = top;
    requestAnimationFrame(() => {
      list.scrollTop = top;
    });
    list.dispatchEvent(new Event("change", { bubbles: true }));
  });
  // (the remembered subset and drives, where they still exist)
  if (prefs?.subset && [...subset.options].some((option) => option.value === prefs.subset)) subset.value = prefs.subset;
  if (prefs?.drives.length) {
    const drives = new Set(prefs.drives);
    for (const option of $("#arena-custom").options) option.selected = drives.has(option.value);
  }
  $("#arena-custom-wrap").hidden = subset.value !== "custom";
  updateCustomCount();
  subset.addEventListener("change", () => {
    $("#arena-custom-wrap").hidden = subset.value !== "custom";
    busy(false);
  });
  for (const id of ["#arena-subset", "#arena-custom", "#arena-road-tests", "#arena-mode", "#arena-track", "#agents"])
    $(id).addEventListener("change", rememberSetup);
  $("#arena-clear-targeted").addEventListener("click", () => {
    clearTargetedPlan({ keepSelection: true });
    busy(false);
    rememberSetup();
    $("#arena-subset").focus();
  });
  for (const filter of [...ARENA_FILTERS, ...ARENA_CHECKS])
    $(filter).addEventListener(filter === "#arena-search" ? "input" : "change", () => {
      pendingAgentFilter = "";
      pendingFacets = { map: "", failure: "" };
      render();
      saveView();
    });
  $("#arena-clear-filters").addEventListener("click", () => {
    for (const filter of ARENA_FILTERS) $(filter).value = "";
    for (const check of ARENA_CHECKS) $(check).checked = false;
    pendingAgentFilter = "";
    pendingFacets = { map: "", failure: "" };
    render();
    saveView();
    $("#arena-search").focus();
  });
  $("#arena-close-details").addEventListener("click", closeDetails);
  $("#arena-details").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      closeDetails();
      return;
    }
    // (← and → step through the table's attempts, as Previous and Next attempt do)
    if (
      (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
      !event.defaultPrevented &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.target.matches?.("select, input, textarea") &&
      openResult
    ) {
      const rows = filteredResults(visibleRun()?.results || []);
      const next = neighbourAttempt(rows, openResult, event.key === "ArrowLeft" ? -1 : 1);
      if (next) {
        event.preventDefault();
        details(next, detailsTrigger);
      }
    }
  });
  // (/ focuses the table search from anywhere outside a field, as on the leaderboard and library)
  document.addEventListener("keydown", (event) => {
    if (
      event.key !== "/" ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.defaultPrevented ||
      event.target.matches?.("select, input, textarea, [contenteditable]")
    )
      return;
    if ($("#arena-outcome").hidden) return;
    event.preventDefault();
    $("#arena-search").focus();
    $("#arena-search").select();
  });
  $("#arena-copy-view").addEventListener("click", async () => {
    if (!saveView({ copy: true })) {
      $("#arena-copy-status").textContent = visibleRun()
        ? "This evaluation has no saved copy to link to. Export it to keep it."
        : "Run or select a saved evaluation to copy this view.";
      return;
    }
    $("#arena-copy-status").textContent = (await copyText(location.href))
      ? "Link copied."
      : `Copy this link: ${location.href}`;
  });
  $("#arena-repeat").addEventListener("click", () => applySetup(arenaRetryPlan(visibleRun(), "all")));
  $("#arena-rerun-failed").addEventListener("click", () => applySetup(arenaRetryPlan(visibleRun(), "failed")));
  $("#arena-unfinished").addEventListener("click", () => applySetup(arenaRetryPlan(visibleRun(), "unfinished")));
  // (drop an exported evaluation on the saved-evaluations panel to import it, as Import JSON does)
  const historyPanel = $(".arena-history");
  historyPanel.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types?.includes("Files") || running || editingHistory) return;
    event.preventDefault();
    historyPanel.classList.add("dropping");
  });
  historyPanel.addEventListener("dragleave", (event) => {
    if (!historyPanel.contains(event.relatedTarget)) historyPanel.classList.remove("dropping");
  });
  historyPanel.addEventListener("drop", (event) => {
    historyPanel.classList.remove("dropping");
    const files = event.dataTransfer?.files;
    if (!files?.length) return;
    event.preventDefault();
    importRun(files);
  });
  // (leaving mid-run loses the attempts not yet saved)
  window.addEventListener("beforeunload", (event) => {
    if (!running && !editingHistory) return;
    event.preventDefault();
    event.returnValue = "";
  });
  $("#arena-csv").addEventListener("click", () => {
    const run = visibleRun();
    const baseline = baselineRun(),
      brain = $("#arena-baseline-agent").value;
    // (with a baseline, its matched attempt's outcome and the deltas follow: lab/arena-view.js)
    const extra = baseline ? baselineCsvColumns((r) => compareResult(r, baseline, brain).before, incidentCount) : [];
    const csv = arenaCsv(filteredResults(run.results), COLUMNS, extra);
    downloadCsv(exportName(run, "csv"), csv.headers, csv.rows);
  });
  $("#arena-history").addEventListener("change", showPicked);
  $("#arena-baseline").addEventListener("change", comparePicked);
  $("#arena-baseline-agent").addEventListener("change", () => {
    render();
    saveView();
  });
  $("#arena-import").addEventListener("change", (event) => importRun(event.target.files));
  $("#arena-delete").addEventListener("click", async () => {
    const doomed = saved[Number($("#arena-history").value)];
    if (!doomed || running || editingHistory) return;
    // (a second press within a few seconds confirms: deletion cannot be undone)
    if (deleteArmed?.run !== doomed) {
      disarmDelete();
      disarmDeleteAll();
      const timer = setTimeout(disarmDelete, 5000);
      deleteArmed = { run: doomed, timer };
      $("#arena-delete").textContent = "Confirm delete?";
      $("#arena-delete").classList.add("confirming");
      $("#history-status").textContent =
        `Press Confirm delete to remove the evaluation from ${new Date(doomed.created_at).toLocaleString()} from this browser.`;
      return;
    }
    disarmDelete();
    const baseline = baselineLine();
    await editHistory(async () => {
      const runs = await history.remove(doomed);
      $("#arena-details").hidden = true;
      await takeHistory(runs, null, baseline === doomed ? null : baseline);
      $("#history-status").textContent = "Saved evaluation deleted from this browser.";
    }, "Could not delete the saved evaluation");
  });
  // (an export states its suite label on the evaluation and on every attempt)
  const exportPayload = (run) => {
    const suite_version = suiteVersion(run);
    return { ...run, suite_version, results: run.results.map((r) => ({ ...r, suite_version })) };
  };
  $("#arena-export").addEventListener("click", () => {
    const run = visibleRun();
    downloadJson(exportName(run, "json"), exportPayload(run), 0);
  });
  $("#arena-export-gz").addEventListener("click", async () => {
    const run = visibleRun();
    const blob = await gzipJson(exportPayload(run)).catch(() => null);
    if (blob) downloadBlob(exportName(run, "json.gz"), blob);
    else $("#history-status").textContent = "This browser cannot compress the export. Use Export results.";
  });
  $("#arena-export-all").addEventListener("click", () => {
    if (!saved.length) return;
    editHistory(async () => {
      const { count, blob } = await evaluationBundle(saved, async (line) => {
        const run = await history.read(line);
        return run && exportPayload(run);
      });
      if (!count) throw new Error("none of them can be read");
      downloadBlob(`jev-agent-evaluations-${new Date().toISOString().slice(0, 10)}.json`, blob);
      const lost = saved.length - count;
      $("#history-status").textContent =
        `Exported ${count} saved evaluation${count === 1 ? "" : "s"} in one file. Import JSON reads it back.${lost ? ` ${lost} could not be read.` : ""}`;
    }, "Could not export the saved evaluations");
  });
  $("#arena-export-shown").addEventListener("click", () => {
    const run = visibleRun();
    const rows = new Set(filteredResults(run.results));
    try {
      downloadJson(
        exportName(run, "shown.json"),
        subsetEvaluation(exportPayload(run), (_r, i) => rows.has(run.results[i])),
        0,
      );
    } catch (error) {
      $("#arena-copy-status").textContent = `Could not export the attempts shown: ${error.message}`;
    }
  });
  $("#arena-copy-markdown").addEventListener("click", async () => {
    const columns = COLUMNS.filter((_, index) => !hiddenColumns.has(index));
    const text = arenaMarkdown(
      columns.map(([label]) => label),
      filteredResults(visibleRun()?.results || []).map((r) => columns.map(([, value]) => value(r))),
    );
    $("#arena-copy-status").textContent = (await copyText(text))
      ? "Table copied as Markdown."
      : "Could not copy the table.";
  });
  $("#arena-reset-sort").addEventListener("click", () => {
    tableSort = null;
    sortDirection = 1;
    render();
    saveView();
  });
  $("#arena-matrix-toggle").addEventListener("change", () => {
    render();
    saveView();
  });
  $("#arena-delete-all").addEventListener("click", () => {
    if (!saved.length || running || editingHistory) return;
    // (a second press within a few seconds confirms: deletion cannot be undone)
    if (!deleteAllArmed) {
      disarmDelete();
      deleteAllArmed = { runs: [...saved], timer: setTimeout(disarmDeleteAll, 5000) };
      $("#arena-delete-all").textContent = `Confirm deleting ${saved.length}?`;
      $("#arena-delete-all").classList.add("confirming");
      $("#history-status").textContent =
        `Press again to remove all ${saved.length} saved evaluations from this browser. Export the ones you want to keep first.`;
      return;
    }
    const confirmed = deleteAllArmed.runs;
    disarmDeleteAll();
    editHistory(async () => {
      let runs;
      try {
        runs = await history.clear(confirmed);
      } catch (error) {
        await takeHistory(await history.list(), shownLine(), baselineLine());
        throw error;
      }
      $("#arena-details").hidden = true;
      await takeHistory(runs);
      $("#history-status").textContent = "The confirmed evaluations were deleted from this browser.";
    }, "Could not delete the saved evaluations");
  });
  $("#arena-rename-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const target = shownLine();
    if (!target) return;
    editHistory(async () => {
      const baseline = baselineLine();
      const label = cleanLabel($("#arena-run-name").value);
      const runs = await history.rename(target, label);
      const renamed = runs.find(
        (line) => history.sameRun(target, line) && (history.kind !== "localStorage" || (line.label ?? null) === label),
      );
      await takeHistory(runs, renamed, baseline === target ? renamed : baseline);
      if (!renamed) throw new Error("That evaluation is no longer saved.");
      $("#history-status").textContent = renamed.label
        ? `Saved run named "${renamed.label}".`
        : "The saved run's name was removed.";
    }, "Could not name the saved run");
  });
  $("#arena-persist").addEventListener("click", async () => {
    $("#arena-persist-status").textContent = persistenceText(await requestPersistence());
  });
  $("#arena-suggest-baseline").addEventListener("click", () => {
    const index = closestSaved(visibleRun());
    if (index < 0) return;
    $("#arena-baseline").value = String(index);
    comparePicked();
    $("#arena-baseline").focus();
  });
  $("#arena-merge").addEventListener("click", () => {
    const shownRun = visibleRun(),
      baseline = baselineRun();
    if (!shownRun || !baseline) return;
    editHistory(async () => {
      const merged = mergeEvaluations(shownRun, baseline);
      clearTargetedPlan();
      current = merged;
      results = merged.results;
      $("#arena-history").value = "current";
      $("#arena-details").hidden = true;
      await persist(merged);
      $("#arena-status").textContent =
        `Merged ${merged.results.length} attempts of the two evaluations into one. No agents were executed.`;
    }, "Could not merge the evaluations");
  });
  // (the drive list narrowed by a search; the drives found can be added to the selection, or sampled)
  const shownOptions = () => [...$("#arena-custom").options].filter((option) => !option.hidden);
  $("#arena-drive-filter").addEventListener("input", () => {
    const found = new Set(matchDrives(ALL_DRIVES, $("#arena-drive-filter").value, placeName).map((drive) => drive.id));
    for (const option of $("#arena-custom").options) option.hidden = !found.has(option.value);
    for (const group of $("#arena-custom").querySelectorAll("optgroup"))
      group.hidden = ![...group.children].some((option) => !option.hidden);
    updateCustomCount();
  });
  $("#arena-custom-shown").addEventListener("click", () => {
    for (const option of shownOptions()) option.selected = true;
    updateCustomCount();
    rememberSetup();
  });
  $("#arena-sample").addEventListener("click", () => {
    const pool = shownOptions();
    const seed = Date.now() % 1_000_000;
    const picked = new Set(
      sampleDrives(
        pool.map((option) => option.value),
        10,
        seed,
      ),
    );
    for (const option of $("#arena-custom").options) option.selected = picked.has(option.value);
    updateCustomCount();
    rememberSetup();
    $("#arena-status").textContent =
      `Picked ${picked.size} of the ${pool.length} drives listed at random (seed ${seed}).`;
  });
  $("#arena-copy-setup").addEventListener("click", async () => {
    const plan = currentPlan();
    if (!plan.attempts.length) {
      $("#arena-setup-status").textContent = "Choose at least one agent and one drive first.";
      return;
    }
    if (plan.attempts.length > MAX_ARENA_ATTEMPTS) {
      $("#arena-setup-status").textContent = `Choose at most ${MAX_ARENA_ATTEMPTS} attempts first.`;
      return;
    }
    const url = new URL(location.href);
    url.search = "";
    // Projecting a retry to separate lists would add attempts the driver didn't select.
    if (targetedPlan) url.searchParams.set("setup_plan", JSON.stringify(plan));
    else writeArenaSetup(url.searchParams, describeArenaPlan(plan));
    $("#arena-setup-status").textContent = (await copyText(url.href))
      ? "Setup link copied."
      : `Copy this link: ${url.href}`;
  });
  $("#arena-load-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (running || editingHistory || loadingAgent) return;
    loadingAgent = true;
    $("#arena-load").disabled = true;
    updatePlan();
    try {
      const url = new URL($("#agent-module").value.trim(), location.href);
      if (url.origin !== location.origin || !url.pathname.endsWith(".js"))
        throw new Error("Choose a trusted .js module served by this app.");
      const definition = (await import(url.href)).default;
      registerAgent(definition);
      preferredAgents = [...new Set([...selectedAgents(), definition.id])];
      agents();
      rememberSetup();
      $("#arena-status").textContent = "Agent loaded and selected for the next evaluation.";
    } catch (error) {
      $("#arena-status").textContent = error.message;
    } finally {
      loadingAgent = false;
      $("#arena-load").disabled = running || editingHistory;
      updatePlan();
    }
  });
  manualAttempts = readHistory().filter((r) => r.config?.challenge);
  $("#arena-summary-csv").addEventListener("click", () => {
    const run = visibleRun();
    downloadCsv(
      exportName(run, "summary.csv"),
      SUMMARY_CSV_HEADERS,
      summaryCsvRows(run.results, agentLabel, incidentCount),
    );
  });
  await openLinked();
  const status = await api("/api/status", undefined, { timeoutMs: 5000 }).catch(() => null);
  if (!status) {
    setAgentAvailability("jev", false, "Server status unavailable");
    agents();
    busy(false);
    updatePlan();
    $("#arena-status").textContent =
      "Ready · server status unavailable. Local agents can run if the maps are reachable.";
    applyLinkedSetup();
    return;
  }
  registerDecisionAgents(status.decision, { demo: !!status.demo });
  registerLlmAgents(status.llm);
  agents();
  busy(false);
  updatePlan();
  const summary = () => {
    $("#llm-status").textContent = `${decisionSummary(status)} ${llmSummary(status)}`;
  };
  summary();
  $("#arena-status").textContent =
    "Ready · no model calls for Rules or the cautious starter. Decision-model and LLM evaluations use your server's API budget.";
  applyLinkedSetup();
  const refresh = () => {
    if (!running) agents();
    summary();
    updatePlan();
  };
  if (status.decision?.endpoints?.length)
    checkDecisionEndpoints()
      .then(refresh)
      .catch(() => {
        /* keep "configured" */
      });
  if (status.llm?.endpoints?.length)
    checkLlmEndpoints()
      .then(refresh)
      .catch(() => {
        /* keep "configured" */
      });
}
window.__arena = {
  run,
  get results() {
    return results;
  },
};
boot().catch((error) => {
  $("#arena-status").textContent = `Could not open arena: ${error.message}`;
});
