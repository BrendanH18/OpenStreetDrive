// The drive library (ui/lab.js): every challenge by the skill it teaches, the road tests, the compound
// drives and your practice, with search, filters, sorting and one drive up close (ui/lab-detail.js).
import { api, appUrl, copyText, h } from "../common.js";
import { driveIcon } from "./drive-icons.js";
import { libraryTabs } from "./library-tabs.js";
import { conditionsText, driveCard, driveKey, drivePicture, placeText, timeText } from "./drive-card.js";
import { driveDetail } from "./lab-detail.js";
import { gridMove } from "./explorer.js";
import { downloadCsv, downloadJson } from "./export.js";
import { practiceImport } from "./backup-preview.js";
import { practiceGoals } from "./practice-goals.js";
import { dayLine, practiceSummary } from "./practice-summary.js";
import { checkResults, modelFailures } from "../lab/results.js";
import { CHALLENGES, COMPOUND_DRIVES, challengeById, challengeConfig } from "../lab/challenges.js";
import { ROAD_TESTS } from "../lab/road-tests.js";
import { driveLink } from "../lab/share.js";
import { agentDefinitions, agentOptionLabel } from "../brain/registry.js";
import {
  PRACTICE_KEY,
  PROGRESS_CSV_HEADERS,
  ROAD_TEST_KEY,
  activeFilters,
  beatenChallenges,
  challengeCity,
  challengeFailures,
  challengeProvince,
  exportPracticeBackup,
  filterChallenges,
  importPracticeBackup,
  lastTriedText,
  libraryProgress,
  optionCountText,
  optionCounts,
  practiceStatus,
  progressCsvRows,
  readLibraryFilters,
  readPractice,
  readRoadTests,
  resetPractice,
  roadTestStatus,
  sortRecentlyTried,
  surpriseChallenge,
  writeLibraryFilters,
} from "../lab/practice.js";
import { readHistory } from "../sim/drive-score.js";
import { historyVerdict } from "../lab/drive-history.js";
import { readNotes } from "../lab/practice-notes.js";
import {
  challengeLinks,
  driverNoteText,
  librarySearchKey,
  nextReason,
  outdatedRecord,
  relaxations,
  resumeChallenge,
} from "../lab/practice-stats.js";
import { publishedVerdicts, sortByPublishedPasses } from "../lab/versus-set.js";
import { cleanRun, licence, licenceDrive, starTotal } from "../lab/licence.js";
import { examine } from "../lab/examiner.js";
import { licencePanel, starRow } from "./licence.js";
import { nextStep } from "./report-parts.js";

const PRACTICE_LABELS = { untried: "Untried", attempted: "Attempted", completed: "Completed cleanly" };
const FILTER_NAMES = {
  query: "search",
  city: "City",
  province: "Province",
  skill: "Skill",
  weather: "Weather",
  time: "Time of day",
  progress: "Progress",
  ai: "Published models",
};
const ANY = {
  city: "All cities",
  province: "All provinces",
  weather: "Any weather",
  time: "Any time",
  progress: "Any progress",
  ai: "Any published result",
  sort: "By skill",
};
const SORTS = [
  ["untried", "Untried first"],
  ["attempted", "Attempted first"],
  ["city", "City"],
  ["title", "A–Z"],
  ["score", "Best clean score"],
  ["recent", "Recently tried"],
  ["models", "Hardest for published drivers"],
];
// The skills in the order the library shows them, each with what it comes down to.
export const SKILLS = {
  Anticipation: "See it coming before it happens",
  Judgement: "Go, wait or stop",
  Patience: "Hold back until it is clear",
  Courtesy: "Make room for everyone else",
  "Sight lines": "Slow for what you cannot see",
  Control: "Brakes, grip and steering",
  Visibility: "Fog, glare and the dark",
  Navigation: "Find another way",
  Awareness: "What is behind and beside you",
};
const capital = (text) => text[0].toUpperCase() + text.slice(1);
const GLANCE_ROOM = 100; // px left bare under Practice that its figures may fill
const GRID_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

// The committed results (data/results.json through /api/results), fetched once when the library first
// opens: no marks until they arrive, or if they fail. The models that failed each challenge, and each
// challenge's guarded verdicts, come from the one request.
let resultsRequest = null;
const publishedResults = () =>
  (resultsRequest ||= api("/api/results")
    .then(checkResults)
    .then((data) => ({ failures: modelFailures(data), verdicts: publishedVerdicts(data) }))
    .catch(() => ({ failures: new Map(), verdicts: new Map() })));

export function driveLibrary(lab) {
  const goals = practiceGoals([...CHALLENGES, ...COMPOUND_DRIVES, ...ROAD_TESTS]);
  const events = new AbortController();
  let practice = lab.practice?.available === false ? lab.practice : readPractice();
  let roadTests = readRoadTests();
  let failedByAi = new Map(),
    verdicts = new Map();
  let notes = readNotes();
  let shown = []; // the challenges on show, in order
  const filters = (lab.challengeFilters ||= readLibraryFilters());
  const controls = {};
  const unique = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const setFilter = (key, value) => {
    filters[key] = value;
    if (controls[key]) controls[key].value = value;
    render();
  };
  const picker = (key, label, options, ariaLabel = `Filter by ${label.toLowerCase()}`) =>
    h(
      "label",
      { class: "field" },
      h("span", {}, label),
      (controls[key] = h(
        "select",
        { "aria-label": ariaLabel, onchange: () => setFilter(key, controls[key].value) },
        h("option", { value: "" }, ANY[key]),
        options.map(([value, text]) =>
          h("option", { value, selected: filters[key] === value, "data-name": text }, text),
        ),
      )),
    );
  const driver = h(
    "select",
    { "aria-label": "Challenge driver", onchange: () => render() },
    h("option", { value: "manual" }, "Me · manual"),
    ...agentDefinitions()
      .filter((a) => a.available !== false)
      .map((a) => h("option", { value: a.id }, agentOptionLabel(a))),
  );
  lab.challengeDriver = driver;
  const link = (drive, who = driver.value) => driveLink({ ...challengeConfig(drive), drive: who });
  const card = (drive) =>
    driveCard(drive, {
      href: link(drive),
      records: practice.records,
      testRecords: roadTests.records,
      verdicts,
      lost: failedByAi.get(drive.id),
      outdated: !drive.roadTest && outdatedRecord(drive, practice.records),
      onOpen: (d) => lab.drive(d.id),
    });

  // ---- Challenges: skills down the side, the drives beside them

  const count = h("p", { class: "library-count", role: "status", "aria-live": "polite", "aria-atomic": "true" });
  const chips = h("div", { class: "challenge-chips", role: "group", "aria-label": "Filters in use" });
  const groups = h("div", { class: "library-groups" });
  const emptyHints = h("div", { class: "challenge-relaxations", role: "group", "aria-label": "Show more challenges" });
  const reset = () => {
    for (const key of Object.keys(filters)) {
      filters[key] = "";
      if (controls[key]) controls[key].value = "";
    }
    render();
    controls.query.focus();
  };
  const empty = h(
    "div",
    { class: "challenge-empty", hidden: true },
    h("h2", {}, "No matching challenges"),
    h("p", {}, "Try another search, or clear your filters to see every drive."),
    h("button", { type: "button", class: "button", onclick: reset }, "Clear filters"),
    emptyHints,
  );
  const skills = h("div", { class: "library-skills", role: "group", "aria-label": "Skill" });
  const filterToggle = h(
    "button",
    {
      class: "button library-filter-toggle",
      type: "button",
      "aria-controls": "library-filters",
      "aria-expanded": "false",
      onclick: () => {
        const open = filterToggle.getAttribute("aria-expanded") !== "true";
        filterToggle.setAttribute("aria-expanded", String(open));
        // (a phone keeps the sorting with the filters)
        challenges.dataset.filters = open ? "open" : "";
      },
    },
    driveIcon("filter"),
    h("span", {}, "Filters"),
  );
  const nextArt = h("span", { class: "library-next-art" });
  const next = h("a", { class: "button primary challenge-next" });
  const nextWhy = h("p", {});
  const nextCard = h("div", { class: "library-next" }, nextArt, h("div", {}, next, nextWhy));
  // A random drive among the matches, untried ones first (lab/practice.js surpriseChallenge).
  const surprise = h(
    "button",
    {
      type: "button",
      class: "button quiet",
      onclick: () => {
        const pick = surpriseChallenge(shown, practice.records);
        if (pick) lab.navigate(link(pick));
      },
    },
    driveIcon("shuffle"),
    "Surprise me",
  );
  // The challenges shown, to send to someone: the filters choose the set.
  const linkStatus = h("span", { class: "muted challenge-link-status", "aria-live": "polite" });
  const copyLinks = h(
    "button",
    {
      type: "button",
      class: "button quiet",
      onclick: async () => {
        const copied = await copyText(challengeLinks(shown, link));
        linkStatus.textContent = copied
          ? `Copied ${shown.length} link${shown.length === 1 ? "" : "s"}.`
          : "Could not copy the links.";
      },
    },
    driveIcon("link"),
    "Copy links",
  );
  const driverNote = h("p", { class: "library-note challenge-driver-note", role: "status", hidden: true });
  const unreadable = h(
    "p",
    { class: "library-note practice-unreadable", role: "status", hidden: true },
    "Some saved progress in this browser could not be read and is not shown. Your next recorded attempt replaces it; export what remains first if you need it.",
  );
  const challenges = h(
    "div",
    { class: "library-challenges" },
    h(
      "div",
      { class: "library-side" },
      h(
        "div",
        { class: "library-find", role: "group", "aria-label": "Find a challenge" },
        h(
          "label",
          { class: "library-search" },
          driveIcon("search"),
          (controls.query = h("input", {
            type: "search",
            value: filters.query,
            placeholder: "Search title, place or lesson",
            "aria-label": "Search challenges",
            "aria-keyshortcuts": "/",
            oninput: () => setFilter("query", controls.query.value),
          })),
        ),
        filterToggle,
        h(
          "div",
          { id: "library-filters" },
          picker(
            "city",
            "City",
            unique(CHALLENGES.map(challengeCity)).map((v) => [v, v]),
          ),
          picker(
            "province",
            "Province",
            unique(CHALLENGES.map(challengeProvince)).map((v) => [v, v]),
          ),
          picker(
            "weather",
            "Weather",
            unique(CHALLENGES.map((c) => c.weather)).map((v) => [v, capital(v)]),
          ),
          picker(
            "time",
            "Time of day",
            unique(CHALLENGES.map((c) => c.time)).map((v) => [v, capital(timeText(v))]),
          ),
          picker("progress", "Progress", Object.entries(PRACTICE_LABELS)),
          picker(
            "ai",
            "Published models",
            [
              ["model-failed", "A published model failed it"],
              ["beaten", "You beat a published model"],
            ],
            "Filter by published model results",
          ),
        ),
      ),
      skills,
    ),
    h(
      "div",
      { class: "library-main" },
      nextCard,
      h(
        "div",
        { class: "library-toolbar" },
        count,
        surprise,
        copyLinks,
        linkStatus,
        h(
          "label",
          { class: "library-sort" },
          h("span", {}, "Sort"),
          picker("sort", "Sort", SORTS, "Sort challenges").lastChild,
        ),
      ),
      chips,
      groups,
      empty,
    ),
  );

  function sortMatches(matches) {
    if (!filters.sort) return Object.keys(SKILLS).flatMap((skill) => matches.filter((c) => c.difficulty === skill));
    if (filters.sort === "recent") return sortRecentlyTried(matches, practice.records);
    if (filters.sort === "models") return sortByPublishedPasses(matches, verdicts);
    const rank = { untried: ["untried", "attempted", "completed"], attempted: ["attempted", "untried", "completed"] }[
      filters.sort
    ];
    const score = (c) =>
      practiceStatus(c, practice.records) === "completed" ? (practice.records[c.id].best_score ?? -1) : -1;
    const by =
      {
        city: (a, b) => challengeCity(a).localeCompare(challengeCity(b)),
        score: (a, b) => score(b) - score(a),
        title: () => 0,
      }[filters.sort] ??
      ((a, b) => rank.indexOf(practiceStatus(a, practice.records)) - rank.indexOf(practiceStatus(b, practice.records)));
    return [...matches].sort((a, b) => by(a, b) || a.title.localeCompare(b.title));
  }

  function renderSkills() {
    const counts = optionCounts(CHALLENGES, "skill", practice.records);
    const all = libraryProgress(CHALLENGES, practice.records);
    const button = (value, name, { total, completed }) =>
      h(
        "button",
        {
          type: "button",
          "aria-pressed": String(filters.skill === value),
          "data-skill": value || "all",
          "aria-label": `${name}: ${total} challenges, ${completed} clean`,
          onclick: () => {
            setFilter("skill", filters.skill === value ? "" : value);
            skills.querySelector(`[data-skill="${value || "all"}"]`)?.focus();
          },
        },
        h("span", {}, name),
        h("span", { class: "skill-count" }, completed ? `${completed}/${total}` : total),
        h("i", { "aria-hidden": "true", style: `transform: scaleX(${(completed / total).toFixed(3)})` }),
      );
    skills.replaceChildren(
      button("", "All skills", all),
      ...Object.keys(SKILLS).map((skill) => button(skill, skill, counts.get(skill) ?? { total: 1, completed: 0 })),
    );
  }

  function renderGroups() {
    // By skill until another order is asked for: then one run of cards in that order.
    if (filters.sort || shown.length < 5) {
      groups.replaceChildren(h("div", { class: "challenge-grid" }, shown.map(card)));
      return;
    }
    groups.replaceChildren(
      ...Object.keys(SKILLS)
        .map((skill) => {
          const drives = shown.filter((c) => c.difficulty === skill);
          return (
            drives.length > 0 &&
            h(
              "section",
              {
                class: "library-group",
                "aria-labelledby": `skill-${skill.replace(" ", "-")}`,
                style: `--cards: ${drives.length}`,
              },
              h("h2", { id: `skill-${skill.replace(" ", "-")}` }, skill, h("span", {}, SKILLS[skill])),
              h("div", { class: "challenge-grid" }, drives.map(card)),
            )
          );
        })
        .filter(Boolean),
    );
  }

  function renderFilters() {
    for (const key of ["city", "province"]) {
      const counts = optionCounts(CHALLENGES, key, practice.records);
      for (const option of controls[key].options)
        if (option.value) option.textContent = optionCountText(option.dataset.name, counts.get(option.value));
    }
    const inUse = activeFilters(filters, (key, value) => {
      const option = [...(controls[key]?.options ?? [])].find((o) => o.value === value);
      return option?.dataset.name || value;
    });
    const applied = inUse.filter(({ key }) => key !== "query" && key !== "skill").length;
    filterToggle.lastChild.textContent = applied ? `Filters · ${applied}` : "Filters";
    chips.replaceChildren(
      ...inUse.map(({ key, label }) =>
        h(
          "button",
          {
            type: "button",
            class: "chip-button challenge-chip",
            "aria-label": `Remove filter ${label}`,
            onclick: () => {
              setFilter(key, "");
              (chips.querySelector("button") || controls.query).focus();
            },
          },
          `${label} ×`,
        ),
      ),
      ...(inUse.length > 1
        ? [h("button", { type: "button", class: "chip-button", onclick: reset }, "Clear filters")]
        : []),
    );
  }

  function renderNext() {
    const unfinished = resumeChallenge(shown, practice.records);
    const drive = unfinished ?? shown.find((c) => practiceStatus(c, practice.records) === "untried") ?? shown[0];
    nextCard.hidden = !drive;
    if (!drive) return;
    const clean = practiceStatus(drive, practice.records) === "completed";
    const lead = unfinished ? "Continue" : clean ? "Drive again" : "Practise next";
    next.replaceChildren(driveIcon("play"), `${lead}: ${drive.title}`);
    next.href = link(drive);
    next.title = nextReason(drive, null, practice.records) ?? "";
    nextArt.replaceChildren(drivePicture(drive));
    const tried = unfinished ? lastTriedText(practice.records[drive.id].last_at) : null;
    nextWhy.textContent = [tried, placeText(drive), conditionsText(drive)].filter(Boolean).join(" · ");
  }

  // ---- Your practice

  const progressMeter = h("progress", {
    class: "library-progress-meter",
    "aria-label": "Challenges completed cleanly",
  });
  const progressText = h("p", { class: "library-progress-text", role: "status", "aria-live": "polite" });
  const progressCount = h("p", { class: "library-progress-count" });
  const daySlot = h("div", {});
  const summarySlot = h("div", { class: "practice-summary-slot" });
  const licenceSlot = h("div", { class: "practice-licence" });
  let reports = [];
  const readReports = () => {
    try {
      reports = readHistory();
    } catch {
      /* Storage can be unavailable in private or embedded browsers. */
    }
  };
  readReports();
  const cleanOf = (report) => {
    const drive = challengeById(report.config?.challenge);
    if (drive?.roadTest) return { pass: examine(drive, report).pass };
    return historyVerdict(report, challengeById, challengeFailures);
  };

  // Your licence, and the drive that fills it soonest.
  function renderLicence() {
    const drives = [...CHALLENGES, ...COMPOUND_DRIVES];
    const model = licence({ drives, tests: ROAD_TESTS, records: practice.records, testRecords: roadTests.records });
    const next = licenceDrive(model, drives, practice.records);
    const test = ROAD_TESTS.find((t) => roadTestStatus(t, roadTests.records) !== "passed");
    // (a learner with skills to show starts with those; the road test is what is left once they are)
    const step = next
      ? nextStep({
          label: next.drive.title,
          drive: next.drive,
          href: link(next.drive),
          reason: `Shows ${next.skill.name.toLowerCase()} · ${placeText(next.drive)}`,
        })
      : test
        ? nextStep({ label: `Take the ${test.title}`, drive: test, href: link(test), reason: "All seven skills shown" })
        : null;
    licenceSlot.replaceChildren(licencePanel(model, { large: true }), ...(step ? [step] : []));
  }

  function renderPractice() {
    const progress = libraryProgress(CHALLENGES, practice.records);
    const { stars, of } = starTotal(CHALLENGES, practice.records);
    progressMeter.max = progress.total;
    progressMeter.value = progress.completed;
    progressMeter.setAttribute(
      "aria-valuetext",
      `${progress.completed} of ${progress.total} challenges completed cleanly`,
    );
    progressCount.replaceChildren(
      h("strong", {}, String(progress.completed)),
      ` of ${progress.total} challenges completed cleanly`,
      h(
        "span",
        { class: "library-stars", title: "One for a clean arrival, two from 80 points, three from 90" },
        starRow(3, `${stars} of ${of} stars`),
        h("span", { "aria-hidden": "true" }, `${stars} of ${of}`),
      ),
    );
    const passedTests = ROAD_TESTS.filter((t) => roadTestStatus(t, roadTests.records) === "passed").length;
    const beaten = beatenChallenges(CHALLENGES, practice.records, failedByAi).length;
    // (a run of drives, not of days: time away never ends it)
    const run = cleanRun(reports, challengeById, cleanOf);
    renderLicence();
    progressText.textContent = [
      progress.attempted ? `${progress.attempted} more attempted` : null,
      `${passedTests} of ${ROAD_TESTS.length} road tests passed`,
      failedByAi.size ? `you beat a published model on ${beaten} of the ${failedByAi.size} it failed` : null,
      run > 1 ? `${run} clean drives in a row` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    daySlot.replaceChildren(dayLine({ challenges: CHALLENGES, records: practice.records, link }));
    // (it stays as you left it when it is drawn again)
    const summaryOpen = summarySlot.firstChild?.open ?? false;
    summarySlot.replaceChildren(
      practiceSummary({
        challenges: CHALLENGES,
        records: practice.records,
        tests: ROAD_TESTS,
        testRecords: roadTests.records,
        testsPassed: passedTests,
        reports,
        verdictOf: (r) => historyVerdict(r, challengeById, challengeFailures),
        verdicts,
        link,
      }),
    );
    summarySlot.firstChild.open = summaryOpen;
    unreadable.hidden = !(practice.unreadable || roadTests.unreadable);
  }

  const backupStatus = h("span", { class: "practice-backup-status muted", role: "status", "aria-live": "polite" });
  const adopt = (saved) => {
    lab.practice = practice = { records: saved.practice, available: saved.available };
    roadTests = { records: saved.roadTests, available: saved.available };
    goals.refresh();
    render();
  };
  let resetArmed = false,
    resetTimer = null;
  const arm = (on) => {
    clearTimeout(resetTimer);
    resetArmed = on;
    resetProgress.textContent = on ? "Confirm reset?" : "Reset progress";
    resetProgress.classList.toggle("confirming", on);
    if (on) resetTimer = setTimeout(() => arm(false), 4000);
  };
  const resetProgress = h(
    "button",
    {
      type: "button",
      class: "button",
      onclick: async () => {
        if (!resetArmed) return arm(true);
        arm(false);
        resetProgress.disabled = true;
        // (what is about to be cleared, kept for this visit so the reset can be undone)
        const before = await exportPracticeBackup();
        const result = await resetPractice();
        resetProgress.disabled = false;
        backupStatus.textContent = result.available
          ? "Practice and road-test progress cleared."
          : "Browser storage is unavailable.";
        const hadProgress = before && Object.keys(before.practice).length + Object.keys(before.road_tests).length > 0;
        if (result.available && hadProgress)
          backupStatus.append(
            " ",
            h(
              "button",
              { type: "button", class: "text-button practice-reset-undo", onclick: () => undoReset(before) },
              "Undo",
            ),
          );
        if (result.available) adopt({ practice: {}, roadTests: {}, available: true });
        else {
          goals.refresh();
          render();
        }
      },
    },
    "Reset progress",
  );
  async function undoReset(before) {
    try {
      const restored = await importPracticeBackup(before, undefined, () => false);
      if (!restored) throw new Error("Progress changed since the reset.");
      backupStatus.textContent = "Reset undone. Your progress is back.";
      adopt(restored);
    } catch (error) {
      backupStatus.textContent = `Could not undo the reset: ${error.message}`;
      goals.refresh();
      render();
    }
  }
  const restore = practiceImport(backupStatus, adopt, (id) => challengeById(id)?.title ?? id);
  const practicePanel = [
    licenceSlot,
    h("div", { class: "library-progress" }, progressCount, progressMeter, progressText),
    h("div", { class: "practice-aside" }, daySlot, goals.section),
    summarySlot,
    h(
      "p",
      { class: "library-note" },
      practice.available
        ? "This browser saves your manual practice. To finish cleanly, arrive without any challenge failures under the original conditions. AI, mixed, modified and replay attempts stay separate."
        : "Browser storage is unavailable. Practice progress cannot be saved on this device.",
    ),
    h(
      "div",
      { class: "practice-backup" },
      h("span", { class: "label" }, "Progress backup"),
      h(
        "button",
        {
          type: "button",
          class: "button",
          onclick: async () => {
            const payload = await exportPracticeBackup();
            if (!payload) {
              backupStatus.textContent = "Could not read saved practice progress.";
              return;
            }
            const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
            downloadJson(`jev-practice-backup-${stamp}.json`, payload);
            backupStatus.textContent = "Practice backup exported.";
          },
        },
        "Export JSON",
      ),
      h(
        "button",
        {
          type: "button",
          class: "button",
          onclick: () => {
            downloadCsv(
              `jev-practice-progress-${new Date().toISOString().slice(0, 10)}.csv`,
              PROGRESS_CSV_HEADERS,
              progressCsvRows(CHALLENGES, practice.records, ROAD_TESTS, roadTests.records),
            );
            backupStatus.textContent = "Progress exported as CSV.";
          },
        },
        "Export CSV",
      ),
      h("label", { class: "button practice-import-label" }, "Import JSON", restore.input),
      resetProgress,
      backupStatus,
    ),
    restore.panel,
  ];
  const practiceView = h("div", { class: "library-practice" }, practicePanel);

  // ---- Road tests and compound drives, then the whole screen

  const roadGrid = h("div", { class: "challenge-grid road-test-grid" });
  const compoundGrid = h("div", { class: "challenge-grid" });
  const longDrives = (id, title, copy, grid) =>
    h("section", { class: "library-long", "aria-labelledby": id }, h("h2", { id }, title), h("p", {}, copy), grid);
  const tabs = libraryTabs([
    { id: "challenges", title: "Challenges", count: CHALLENGES.length, content: challenges },
    {
      id: "tests",
      title: "Road tests",
      count: ROAD_TESTS.length,
      content: longDrives(
        "road-tests-heading",
        "Road tests",
        `Follow the examiner’s directions on a fixed route. Dangerous actions and violations fail the test, and minor errors cost demerits. Only an unchanged manual attempt counts toward your progress${roadTests.available ? "" : ". Browser storage is unavailable"}.`,
        roadGrid,
      ),
    },
    {
      id: "compound",
      title: "Compound drives",
      count: COMPOUND_DRIVES.length,
      content: longDrives(
        "compound-drives-heading",
        "Compound drives",
        "One longer drive through several situations, where each decision sets up the next.",
        compoundGrid,
      ),
    },
    { id: "practice", title: "Practice", content: practiceView },
  ]);

  // The figures stand open where the page would be bare below them, until you open or close them yourself.
  summarySlot.addEventListener("click", (event) => {
    const details = event.target.closest("summary")?.parentNode;
    if (details && details === summarySlot.firstChild) lab.glance = !details.open;
  });
  function glance() {
    const bare = scroller.getBoundingClientRect().bottom - practiceView.getBoundingClientRect().bottom;
    summarySlot.firstChild.open = lab.glance ?? (summarySlot.firstChild.open || bare >= GLANCE_ROOM);
  }
  if (globalThis.IntersectionObserver) {
    const seen = new IntersectionObserver(([{ isIntersecting }]) => isIntersecting && glance());
    seen.observe(summarySlot);
    events.signal.addEventListener("abort", () => seen.disconnect());
  }

  function render() {
    writeLibraryFilters(filters);
    shown = sortMatches(filterChallenges(CHALLENGES, filters, practice.records, failedByAi));
    count.textContent =
      shown.length === CHALLENGES.length
        ? `${shown.length} challenges`
        : `${shown.length} of ${CHALLENGES.length} challenges`;
    renderSkills();
    renderFilters();
    renderNext();
    renderGroups();
    roadGrid.replaceChildren(...ROAD_TESTS.map(card));
    compoundGrid.replaceChildren(...COMPOUND_DRIVES.map(card));
    renderPractice();
    empty.hidden = shown.length > 0;
    // (with nothing shown: the single filters whose removal would show some, lab/practice-stats.js)
    emptyHints.replaceChildren(
      ...(shown.length ? [] : relaxations(CHALLENGES, filters, practice.records, failedByAi)).map(
        ({ key, count: left }) =>
          h(
            "button",
            {
              type: "button",
              class: "button challenge-relax",
              onclick: () => {
                setFilter(key, "");
                controls.query.focus();
              },
            },
            `Remove the ${FILTER_NAMES[key]} filter (${left} challenge${left === 1 ? "" : "s"})`,
          ),
      ),
    );
    surprise.disabled = copyLinks.disabled = !shown.length;
    // (a driver other than you records nothing as yours)
    const note = driverNoteText(driver.value, driver.selectedOptions?.[0]?.textContent);
    driverNote.textContent = note ?? "";
    driverNote.hidden = !note;
  }

  // Arrow keys move between the cards on screen; Tab still goes through them one by one.
  const moveInGrid = (event) => {
    const from = event.target.closest?.(".drive-tile");
    if (!from || !GRID_KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const cards = [...from.closest('[role="tabpanel"]').querySelectorAll(".drive-tile")];
    event.preventDefault();
    const boxes = cards.map((c) => c.getBoundingClientRect());
    cards[gridMove(boxes, cards.indexOf(from), event.key)]?.focus();
  };
  const scroller = h("div", { class: "library-scroll", onkeydown: moveInGrid }, driverNote, unreadable, tabs.panels);
  const element = h(
    "section",
    { class: "lab-view library-view", "aria-labelledby": "library-title" },
    h(
      "header",
      { class: "library-top" },
      lab.backButton("Drive Lab", "Back to Drive Lab"),
      h("h1", { id: "library-title", tabindex: -1 }, "Drive library"),
      tabs.bar,
      h("label", { class: "challenge-driver" }, h("span", {}, "Drive with"), driver),
      lab.streetButton(),
    ),
    scroller,
    h(
      "footer",
      { class: "lab-footer" },
      h("span", {}, "The same route and conditions for every driver. A higher score alone doesn’t mean a safer drive."),
      h(
        "span",
        { class: "lab-footer-links" },
        lab.resultsLink(),
        h(
          "a",
          { href: appUrl(lab.demo ? "arena.html" : "arena"), target: "_blank", rel: "noopener" },
          "Evaluate agents ↗",
        ),
      ),
    ),
  );

  window.addEventListener(
    "storage",
    (event) => {
      goals.storageChanged(event.key);
      // (an attempt recorded or a backup restored in another tab shows here without reopening)
      if (![null, PRACTICE_KEY, ROAD_TEST_KEY].includes(event.key)) return;
      lab.practice = practice = readPractice();
      roadTests = readRoadTests();
      render();
    },
    { signal: events.signal },
  );
  publishedResults().then((results) => {
    ({ failures: failedByAi, verdicts } = results);
    if (events.signal.aborted) return;
    render();
    lab.redrawDrive();
  });
  // (a remembered filter whose option no longer exists falls back to showing everything)
  for (const [key, control] of Object.entries(controls))
    if (control.tagName === "SELECT" && control.value !== filters[key]) filters[key] = control.value;
  if (filters.skill && !Object.hasOwn(SKILLS, filters.skill)) filters.skill = "";
  render();

  const drivesBeside = (drive) =>
    drive.roadTest ? ROAD_TESTS : drive.compound ? COMPOUND_DRIVES : shown.includes(drive) ? shown : CHALLENGES;
  return {
    element,
    scroller,
    close: () => events.abort(),
    // / searches from anywhere in the library but a field; Escape empties a search before it leaves.
    onKey(event) {
      if (librarySearchKey(event)) {
        event.preventDefault();
        tabs.select(0);
        controls.query.focus();
        controls.query.select?.();
        return true;
      }
      if (event.key !== "Escape" || event.target !== controls.query || !controls.query.value) return false;
      event.preventDefault();
      setFilter("query", "");
      return true;
    },
    refresh() {
      practice = lab.practice?.available === false ? lab.practice : readPractice();
      roadTests = readRoadTests();
      notes = readNotes();
      readReports();
      goals.refresh();
      render();
    },
    cardOf: (id) => {
      const drive = challengeById(id);
      return drive && element.querySelector(`.drive-tile[${driveKey(drive)}="${id}"]`);
    },
    detail: (drive) =>
      driveDetail(drive, {
        records: practice.records,
        testRecords: roadTests.records,
        verdicts,
        failures: failedByAi,
        notes,
        demo: lab.demo,
        driver: driver.value,
        link,
        beside: (from, step) => {
          const list = drivesBeside(from);
          return list[list.indexOf(from) + step] ?? null;
        },
        open: (to, step) => lab.drive(to.id, { step }),
      }),
  };
}
