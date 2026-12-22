// Your drives: the reports this browser keeps (at most twenty), as a line of scores and a list with each
// drive's picture, verdict and score. Its rows open the report (ui/drive-report.js), which this is drawn into.
// Filtering, sorting and figures are pure functions in lab/drive-history.js and lab/history-tools.js.
import { h } from "../common.js";
import { HISTORY_KEY, HISTORY_LIMIT, readHistory, readHistoryState } from "../sim/drive-score.js";
import {
  HISTORY_FILTER_KEYS,
  activeHistoryFilters,
  capacityText,
  clockText,
  drivenText,
  filterByPractice,
  kmText,
  mergeHistory,
  mergeHistoryText,
  trendWords,
  verdictCounts,
  verdictCountsText,
} from "../lab/history-tools.js";
import {
  HISTORY_CSV_HEADERS,
  HISTORY_SORTS,
  HISTORY_WHEN,
  dayGroups,
  filterByVerdict,
  filterByWhen,
  filterHistory,
  historyCsvRows,
  historyFlags,
  incidentFree,
  personalBests,
  scoreTrend,
  sortHistory,
  verdictText,
} from "../lab/drive-history.js";
import { challengeById, challengeConfig } from "../lab/challenges.js";
import { cleanRun } from "../lab/licence.js";
import { practiceEligible } from "../lab/practice.js";
import { driveLink } from "../lab/share.js";
import { challengeArtUrl } from "./challenge-art.js";
import { driveIcon } from "./drive-icons.js";
import { downloadCsv, downloadJson } from "./export.js";

// SVG elements need their namespace (common.js h() makes HTML elements).
const svg = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
};

function writeHistory(list) {
  try {
    globalThis.localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_LIMIT)));
    return true;
  } catch {
    return false;
  }
}

// `report` is the DriveReport, `verdictOf` a saved report's challenge verdict (null for a free drive).
export function showDriveHistory(report, verdictOf) {
  let history = readHistory();
  const state = (report.historyState ||= {
    query: "",
    type: "",
    city: "",
    driver: "",
    verdict: "",
    when: "",
    practice: "",
    sort: "newest",
  });
  // (whether a drive counts as your practice: the unchanged authored manual drive, lab/practice.js)
  const eligibleOf = (r) => {
    const challenge = challengeById(r.config?.challenge);
    return !!challenge && practiceEligible(challenge, r);
  };
  const shownHistory = () =>
    sortHistory(
      filterByPractice(
        filterByWhen(
          filterByVerdict(filterHistory(history, state, challengeById), state.verdict, verdictOf),
          state.when,
        ),
        state.practice,
        eligibleOf,
      ),
      state.sort,
    );
  const capacity = h("p", { class: "muted history-capacity" });
  let undo = null;
  const trendEl = h("div", { class: "history-trend" });
  const listWrap = h("div", { class: "history-list" });
  const statusEl = h("p", { class: "muted history-dialog-status", role: "status", "aria-live": "polite" });

  // (the cities and drivers saved: an import or an undo can bring a new one)
  const fillOptions = (select, key, all) => {
    const values = [...new Set(history.map((r) => r[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const chosen = select.value;
    select.replaceChildren(h("option", { value: "" }, all), ...values.map((value) => h("option", { value }, value)));
    select.value = values.includes(chosen) ? chosen : "";
  };

  const searchInput = h("input", {
    type: "search",
    value: state.query,
    placeholder: "Search drives…",
    "aria-label": "Search drive history",
    oninput: () => {
      state.query = searchInput.value;
      renderList();
    },
  });
  const typeSelect = h(
    "select",
    {
      "aria-label": "Filter by drive type",
      onchange: () => {
        state.type = typeSelect.value;
        renderList();
      },
    },
    h("option", { value: "" }, "All types"),
    h("option", { value: "challenge" }, "Challenges and road tests"),
    h("option", { value: "road-test" }, "Road tests"),
    h("option", { value: "free" }, "Free drives"),
  );
  const sortSelect = h(
    "select",
    {
      "aria-label": "Sort drive history",
      onchange: () => {
        state.sort = sortSelect.value;
        renderList();
      },
    },
    Object.entries(HISTORY_SORTS).map(([value, label]) => h("option", { value }, label)),
  );
  const exportCsv = h(
    "button",
    {
      type: "button",
      class: "button",
      onclick: () => {
        const shown = shownHistory();
        downloadCsv(
          `jev-drive-history-${new Date().toISOString().slice(0, 10)}.csv`,
          HISTORY_CSV_HEADERS,
          historyCsvRows(shown, challengeById, verdictOf),
        );
        statusEl.textContent = `Exported ${shown.length} drive${shown.length === 1 ? "" : "s"} as CSV.`;
      },
    },
    "Export CSV",
  );
  const exportJson = h(
    "button",
    {
      type: "button",
      class: "button",
      onclick: () => {
        const shown = shownHistory();
        downloadJson(`jev-drive-history-${new Date().toISOString().slice(0, 10)}.json`, shown);
        statusEl.textContent = `Exported ${shown.length} drive report${shown.length === 1 ? "" : "s"} as JSON.`;
      },
    },
    "Export JSON",
  );
  const verdictSelect = h(
    "select",
    {
      "aria-label": "Filter by challenge verdict",
      onchange: () => {
        state.verdict = verdictSelect.value;
        renderList();
      },
    },
    h("option", { value: "" }, "Any verdict"),
    h("option", { value: "pass" }, "Challenges passed"),
    h("option", { value: "fail" }, "Challenges failed"),
  );
  const whenSelect = h(
    "select",
    {
      "aria-label": "Filter by when the drive started",
      onchange: () => {
        state.when = whenSelect.value;
        renderList();
      },
    },
    h("option", { value: "" }, "Any time"),
    Object.entries(HISTORY_WHEN).map(([value, label]) => h("option", { value }, label)),
  );
  const practiceSelect = h(
    "select",
    {
      "aria-label": "Filter by whether the drive counts as practice",
      onchange: () => {
        state.practice = practiceSelect.value;
        renderList();
      },
    },
    h("option", { value: "" }, "Practice or not"),
    h("option", { value: "counts" }, "Counts as your practice"),
    h("option", { value: "other" }, "Does not count"),
  );
  // (reports exported with Export JSON, or one exported report, added to the saved drives)
  const importInput = h("input", {
    type: "file",
    accept: ".json,application/json",
    "aria-label": "Import drive reports JSON",
    onchange: async () => {
      const file = importInput.files?.[0];
      if (!file) return;
      importInput.value = "";
      try {
        const parsed = JSON.parse(await file.text());
        const incoming = Array.isArray(parsed) ? parsed : [parsed];
        const readable = (r) => readHistoryState({ getItem: () => JSON.stringify([r]) }).reports.length === 1;
        const merged = mergeHistory(readHistory(), incoming, readable, HISTORY_LIMIT);
        if (merged.added && !writeHistory(merged.reports)) throw new Error("browser storage is unavailable");
        history = readHistory();
        fillOptions(citySelect, "map", "All cities");
        fillOptions(driverSelect, "driver", "All drivers");
        statusEl.textContent = mergeHistoryText(merged);
        renderList();
      } catch (error) {
        statusEl.textContent = `Import failed: ${error.message}.`;
      }
    },
  });
  const citySelect = h("select", {
    "aria-label": "Filter by city",
    onchange: () => {
      state.city = citySelect.value;
      renderList();
    },
  });
  fillOptions(citySelect, "map", "All cities");
  const driverSelect = h("select", {
    "aria-label": "Filter by driver",
    onchange: () => {
      state.driver = driverSelect.value;
      renderList();
    },
  });
  fillOptions(driverSelect, "driver", "All drivers");

  // (every filter off at once; the sort order stays)
  const clearFiltersBtn = h(
    "button",
    {
      type: "button",
      class: "button history-clear-filters",
      onclick: () => {
        for (const key of HISTORY_FILTER_KEYS) state[key] = "";
        searchInput.value = "";
        for (const select of [typeSelect, citySelect, driverSelect, verdictSelect, whenSelect, practiceSelect])
          select.value = "";
        renderList();
        searchInput.focus();
      },
    },
    "Clear filters",
  );
  let clearArmed = false,
    clearTimer = null;
  const clearBtn = h(
    "button",
    {
      type: "button",
      class: "button history-clear",
      disabled: !history.length,
      onclick: () => {
        if (!clearArmed) {
          clearArmed = true;
          clearBtn.textContent = "Confirm clear?";
          clearBtn.classList.add("confirming");
          clearTimer = setTimeout(() => {
            clearArmed = false;
            clearBtn.textContent = "Clear history";
            clearBtn.classList.remove("confirming");
          }, 4000);
          return;
        }
        clearTimeout(clearTimer);
        clearArmed = false;
        clearBtn.textContent = "Clear history";
        clearBtn.classList.remove("confirming");
        if (!writeHistory([])) {
          statusEl.textContent = "Could not clear drive history.";
          return;
        }
        history = [];
        statusEl.textContent = "Drive history cleared.";
        renderList();
      },
    },
    "Clear history",
  );

  // (search and sort stay out; the filters, files and clearing wait behind one button)
  const more = h(
    "div",
    { class: "history-more", id: "history-more", hidden: !activeHistoryFilters({ ...state, query: "" }) },
    h(
      "div",
      { class: "history-selects" },
      typeSelect,
      citySelect,
      driverSelect,
      verdictSelect,
      whenSelect,
      practiceSelect,
    ),
    h("div", { class: "history-actions" }, clearFiltersBtn, exportCsv, exportJson, clearBtn),
  );
  const moreButton = h(
    "button",
    {
      type: "button",
      class: "button history-more-toggle",
      "aria-controls": more.id,
      "aria-expanded": String(!more.hidden),
      onclick: () => {
        more.hidden = !more.hidden;
        moreButton.setAttribute("aria-expanded", String(!more.hidden));
      },
    },
    driveIcon("filter"),
    "Filters and files",
  );
  const toolbar = h("div", { class: "history-filters" }, searchInput, sortSelect, moreButton, more);
  const renderList = () => {
    const filtered = shownHistory();
    const bests = personalBests(history);

    const trend = scoreTrend(filtered, 600, 72);
    const clean = cleanRun(history, challengeById, verdictOf);
    const scores = filtered.filter((r) => r.qualified && Number.isFinite(r.score)).map((r) => r.score);
    const mean = scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null;
    const figure = (name, value, attrs = {}) => h("span", attrs, `${name}: `, h("strong", {}, value));
    trendEl.hidden = !history.length;
    trendEl.replaceChildren(
      // (the scores of the drives shown, oldest to newest, once there are enough for a line)
      ...(trend
        ? [
            h(
              "span",
              { class: "history-sparkline", title: `Scores, oldest first: ${trend.scores.join(", ")}` },
              svg(
                "svg",
                {
                  viewBox: "0 0 600 72",
                  preserveAspectRatio: "none",
                  role: "img",
                  "aria-label": `Score trend, ${trendWords(trend.scores)}: ${trend.scores.join(", ")}`,
                },
                svg("polyline", { points: trend.points }),
              ),
            ),
          ]
        : []),
      h(
        "div",
        { class: "history-figures" },
        figure("Average score", mean === null ? "—" : String(mean)),
        figure("Best score", scores.length ? String(Math.max(...scores)) : "—"),
        figure("Event-free", String(incidentFree(filtered))),
        figure("Driven", drivenText(filtered), { class: "history-driven" }),
        figure("Challenges", verdictCountsText(verdictCounts(filtered, verdictOf)), { class: "history-verdicts" }),
        clean > 1 ? figure("Clean in a row", String(clean), { class: "history-run" }) : null,
      ),
    );
    clearBtn.disabled = !history.length;
    toolbar.hidden = !history.length;
    capacity.textContent = capacityText(history.length, HISTORY_LIMIT);
    const inUse = activeHistoryFilters(state);
    clearFiltersBtn.disabled = !inUse;
    clearFiltersBtn.textContent = inUse ? `Clear ${inUse} filter${inUse === 1 ? "" : "s"}` : "Clear filters";
    exportCsv.disabled = !filtered.length;
    exportJson.disabled = !filtered.length;

    if (!history.length) {
      listWrap.replaceChildren(
        h(
          "p",
          { class: "empty-state" },
          "Your first drive starts with a destination. Finish it to see your report here.",
        ),
      );
      return;
    }
    if (!filtered.length) {
      listWrap.replaceChildren(h("p", { class: "empty-state muted" }, "No drives match the current filters."));
      return;
    }
    const row = (r) => {
      const drive = challengeById(r.config?.challenge);
      const verdict = verdictOf(r);
      const when = Number.isFinite(Date.parse(r.started_at))
        ? new Date(r.started_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
        : "undated";
      return h(
        "div",
        { class: "history-row" },
        h(
          "button",
          {
            type: "button",
            class: "history-entry",
            onclick: () => {
              report.historyList = filtered;
              report.show(r, true, true);
            },
          },
          h(
            "span",
            { class: "history-picture", "aria-hidden": "true" },
            drive
              ? h("img", { src: challengeArtUrl(drive), width: 320, height: 180, alt: "", loading: "lazy" })
              : driveIcon("wheel"),
          ),
          h(
            "span",
            { class: "history-words" },
            h("b", {}, r.title),
            // (the challenge verdict and a personal best on this drive, beside the coaching score)
            h(
              "span",
              { class: "history-marks" },
              verdict
                ? h(
                    "span",
                    { class: `history-verdict ${verdict.pass ? "pass" : "fail"}`, title: verdictText(verdict) },
                    verdict.pass ? "Passed" : "Failed",
                  )
                : null,
              bests.has(r) ? h("span", { class: "history-best" }, "Personal best") : null,
              ...historyFlags(r).map((flag) => h("span", { class: "history-flag" }, flag)),
            ),
            h(
              "small",
              {},
              `${r.map} · ${r.driver === "manual" ? "you" : r.driver} · ${kmText(r.distance_m)}${Number.isFinite(r.elapsed_s) ? ` · ${clockText(r.elapsed_s)}` : ""} · ${when}`,
            ),
          ),
          h(
            "strong",
            { class: "history-score" },
            r.qualified ? String(r.score) : "—",
            h("span", {}, r.qualified ? `Grade ${r.grade}` : "Too short"),
          ),
        ),
        // (a challenge drive can be driven again from its row, with its authored setup)
        drive
          ? h(
              "a",
              {
                class: "button history-retry",
                href: driveLink({ ...challengeConfig(drive), drive: "manual" }),
                "aria-label": `Drive ${drive.title} again`,
              },
              "Drive again",
            )
          : null,
        h(
          "button",
          {
            type: "button",
            class: "icon-button history-delete",
            "aria-label": `Delete ${r.title}`,
            title: "Delete drive",
            onclick: () => {
              const latest = readHistory();
              const record = JSON.stringify(r);
              const index = latest.findIndex((drive) => JSON.stringify(drive) === record);
              if (index !== -1) {
                latest.splice(index, 1);
                if (!writeHistory(latest)) {
                  statusEl.textContent = "Could not save the updated history.";
                  return;
                }
              }
              history = latest;
              undo = index === -1 ? null : { record: r, index };
              statusEl.replaceChildren(
                index === -1 ? "That drive is already gone." : `Deleted "${r.title}". `,
                undo
                  ? h(
                      "button",
                      {
                        type: "button",
                        class: "text-button history-undo",
                        onclick: () => {
                          if (!undo) return;
                          // (back where it was, in the newest-first list of at most twenty)
                          const restored = readHistory();
                          restored.splice(Math.min(undo.index, restored.length), 0, undo.record);
                          if (!writeHistory(restored)) {
                            statusEl.textContent = "Could not restore the drive.";
                            return;
                          }
                          history = readHistory();
                          statusEl.textContent = `Restored "${undo.record.title}".`;
                          undo = null;
                          renderList();
                        },
                      },
                      "Undo",
                    )
                  : null,
              );
              renderList();
            },
          },
          driveIcon("close"),
        ),
      );
    };
    // (newest or oldest first, the list falls under day headings)
    listWrap.replaceChildren(
      ...(state.sort === "newest" || state.sort === "oldest"
        ? dayGroups(filtered).flatMap((group) => [
            h("h3", { class: "history-day" }, group.label),
            ...group.drives.map(row),
          ])
        : filtered.map(row)),
    );
  };

  report.dialog.replaceChildren(
    h(
      "div",
      { class: "dialog-header report-bar" },
      h("h2", {}, "Your drives"),
      h(
        "button",
        {
          type: "button",
          class: "icon-button report-close",
          "aria-label": "Close history",
          onclick: () => report.dialog.close(),
        },
        driveIcon("close"),
      ),
    ),
    trendEl,
    toolbar,
    statusEl,
    listWrap,
    // (somebody with nothing saved can still bring their drives from another browser)
    h(
      "div",
      { class: "history-foot" },
      capacity,
      h("label", { class: "button quiet practice-import-label history-import" }, "Import JSON", importInput),
    ),
  );
  for (const [select, key] of [
    [typeSelect, "type"],
    [citySelect, "city"],
    [driverSelect, "driver"],
    [verdictSelect, "verdict"],
    [whenSelect, "when"],
    [practiceSelect, "practice"],
    [sortSelect, "sort"],
  ]) {
    if ([...select.options].some((option) => option.value === state[key])) select.value = state[key];
    else state[key] = key === "sort" ? "newest" : "";
  }
  renderList();
}
