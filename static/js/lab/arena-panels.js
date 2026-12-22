// The arena page's panels that are drawn from one evaluation or the saved history: outcome chips,
// the drives-by-agents matrix, the column chooser, the run details' readings and the trend across
// saved runs. Each returns DOM nodes from the data and callbacks it is given; lab/arena.js places
// them. The readings themselves are in lab/arena-insights.js and lab/arena-history-tools.js.
import { h } from "../common.js";
import { driveStrip, readStrips, stripLegend } from "../ui/drive-strip.js";
import { downloadCsv } from "../ui/export.js";
import {
  attemptDiff,
  choiceHistogram,
  choiceText,
  decisionsCsv,
  eventsCsv,
  failuresHelp,
  firstDivergence,
  outcomeCounts,
  outcomeDifferences,
  resultMatrix,
  runMarks,
  savedRunSummary,
  simRate,
  sourceCounts,
  tallyText,
  timelineMarks,
} from "./arena-insights.js";
import { passRateTrend, trendText, verdictFlips } from "./arena-history-tools.js";

const OUTCOME_LABELS = { pass: "pass", fail: "fail", stopped: "stopped", error: "simulation error" };

// "12 pass · 3 fail": one button per outcome present; pressing one narrows the table to it.
export function outcomeChips(results, current, onPick) {
  const counts = outcomeCounts(results);
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([outcome, n]) =>
      h(
        "button",
        {
          type: "button",
          class: `toggle outcome-chip outcome-${outcome}`,
          "aria-pressed": String(current === outcome),
          title: current === outcome ? "Show every outcome" : `Show only ${OUTCOME_LABELS[outcome]} attempts`,
          onclick: () => onPick(current === outcome ? "" : outcome),
        },
        `${n} ${OUTCOME_LABELS[outcome]}`,
      ),
    );
}

const cellText = (r) =>
  r.stopped ? "stopped" : r.simulation_error ? "error" : r.pass ? "pass" : (r.failures ?? []).join(", ") || "fail";

// Drives down the side, agents across the top: each cell opens that attempt's run details.
export function matrixTable(results, { agentLabel, challengeLabel, onOpen }) {
  const { agents, rows } = resultMatrix(results);
  return h(
    "table",
    { class: "arena-matrix", "aria-label": "Attempts by drive and agent" },
    h(
      "thead",
      {},
      h(
        "tr",
        {},
        h("th", { scope: "col" }, "Drive"),
        agents.map((id) => h("th", { scope: "col" }, agentLabel(id))),
      ),
    ),
    h(
      "tbody",
      {},
      rows.map((row) =>
        h(
          "tr",
          { class: row.split ? "split" : null },
          h(
            "th",
            { scope: "row" },
            challengeLabel(row.challenge),
            row.track === "open" ? h("small", {}, "open track") : null,
            row.split ? h("small", { class: "delta" }, "split verdict") : null,
          ),
          row.cells.map((r) =>
            r
              ? h(
                  "td",
                  { class: r.pass && !r.stopped ? "pass" : "fail" },
                  h(
                    "button",
                    {
                      type: "button",
                      class: "result-button",
                      title: r.pass ? null : failuresHelp(r.failures),
                      "aria-label": `Inspect ${agentLabel(r.brain)} on ${challengeLabel(r.challenge)}: ${cellText(r)}`,
                      onclick: (event) => onOpen(r, event.currentTarget),
                    },
                    cellText(r),
                  ),
                  h("small", {}, Number.isFinite(r.time_s) ? `${r.time_s} s` : ""),
                )
              : h("td", { class: "empty" }, "—"),
          ),
        ),
      ),
    ),
  );
}

// Checkboxes that show or hide the table's columns (never the first).
export function columnsMenu(labels, hidden, onChange) {
  return labels.slice(1).map((label, offset) => {
    const index = offset + 1;
    return h(
      "label",
      {},
      h("input", {
        type: "checkbox",
        checked: !hidden.has(index),
        onchange: (event) => onChange(index, !event.currentTarget.checked),
      }),
      ` ${label}`,
    );
  });
}

// A strip with one mark per event at its time along the drive; a mark jumps to its event below.
function timelineStrip(events, duration, onPick) {
  if (!events.length) return null;
  return h(
    "div",
    { class: "details-strip", role: "group", "aria-label": "Events along the drive" },
    timelineMarks(events, duration).map((mark) =>
      h("button", {
        type: "button",
        class: `strip-mark strip-${mark.type.replaceAll("_", "-")}`,
        style: { left: `${mark.left}%` },
        title: mark.label,
        "aria-label": `Go to the event at ${mark.label}`,
        onclick: () => onPick(mark.index),
      }),
    ),
  );
}

const signed = (n) => `${n > 0 ? "+" : ""}${n}`;

// The attempt beside its matched baseline attempt, field by field.
function baselineDiffTable(r, before) {
  const diff = attemptDiff(r, before);
  return h(
    "details",
    { class: "details-baseline" },
    h(
      "summary",
      {},
      `Against the baseline: ${diff.outcome.before} then, ${diff.outcome.after} now · ${diff.changed} of ${diff.rows.length} measurements changed`,
    ),
    diff.added.length ? h("p", {}, `New failures: ${diff.added.join(", ")}.`) : null,
    diff.removed.length ? h("p", {}, `No longer failing: ${diff.removed.join(", ")}.`) : null,
    h(
      "table",
      { class: "details-diff" },
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          ["Measurement", "Baseline", "Now", "Change"].map((label) => h("th", { scope: "col" }, label)),
        ),
      ),
      h(
        "tbody",
        {},
        diff.rows.map((row) =>
          h(
            "tr",
            { class: row.delta ? "changed" : null },
            h("th", { scope: "row" }, row.unit ? `${row.label} (${row.unit})` : row.label),
            h("td", {}, row.before),
            h("td", {}, row.after),
            h("td", {}, row.delta ? signed(row.delta) : "same"),
          ),
        ),
      ),
    ),
  );
}

// The extra readings of the run details: how fast it was computed, what its decisions chose and who
// answered, where it first chose differently from the other agents on the same drive, the baseline
// attempt beside it, the timeline strip, and CSV downloads of its decisions and events.
export function detailsReadings(result, { others = [], before = null, agentLabel, events, onEvent }) {
  const trace = result.decisions_trace || [];
  const rate = simRate(result);
  const slug = `${result.brain.replace(/[^\w-]+/g, "-")}-${result.challenge}`;
  const csvButton = (label, name, { headers, rows }) =>
    h("button", { type: "button", class: "toggle", onclick: () => downloadCsv(name, headers, rows) }, label);
  return [
    rate
      ? h(
          "p",
          { class: "details-rate" },
          `Computed in ${rate.wall_s.toFixed(1)} s: ${rate.rate.toFixed(1)}× real time${result.mode === "realtime" ? " (the realtime clock waits for the wall clock)" : ""}.`,
        )
      : null,
    trace.length ? h("p", { class: "details-choices" }, `Most chosen: ${tallyText(choiceHistogram(trace))}.`) : null,
    trace.length && sourceCounts(trace).length > 1
      ? h("p", { class: "details-sources" }, `Answered by: ${tallyText(sourceCounts(trace))}.`)
      : null,
    ...others.map((other) => {
      const split = firstDivergence(trace, other.decisions_trace || []);
      return h(
        "p",
        { class: "details-divergence" },
        split
          ? `First differs from ${agentLabel(other.brain)} at ${split.at_s} s: chose ${choiceText(split.mine)}, ${agentLabel(other.brain)} chose ${choiceText(split.theirs)}.`
          : trace.length && other.decisions_trace?.length
            ? `Chose as ${agentLabel(other.brain)} did for as long as both drove.`
            : `No decision trace to compare with ${agentLabel(other.brain)}.`,
      );
    }),
    before ? baselineDiffTable(result, before) : null,
    timelineStrip(events, result.time_s, onEvent),
    trace.length || events.length
      ? h(
          "p",
          { class: "details-links" },
          trace.length ? csvButton("Download decisions CSV", `jev-decisions-${slug}.csv`, decisionsCsv(trace)) : null,
          " ",
          events.length ? csvButton("Download events CSV", `jev-events-${slug}.csv`, eventsCsv(events)) : null,
        )
      : null,
  ].filter(Boolean);
}

// Across the saved evaluations: each agent's passes run by run, and the drives whose verdict changed
// between two runs made under the same conditions.
export function trendPanel(saved, { agentLabel, challengeLabel }) {
  const trend = passRateTrend(saved).filter(({ points }) => points.length > 1);
  const flips = verdictFlips(saved);
  if (!trend.length && !flips.length) return [];
  const when = (iso) => new Date(iso).toLocaleString();
  return [
    ...trend.map(({ brain, points }) =>
      h(
        "p",
        { class: "trend-line" },
        h("strong", {}, `${agentLabel(brain)}: `),
        `${trendText(points)} passes, oldest first`,
      ),
    ),
    flips.length
      ? h(
          "div",
          {},
          h(
            "p",
            {},
            `${flips.length} verdict${flips.length === 1 ? "" : "s"} changed between saved runs made under the same conditions:`,
          ),
          h(
            "ul",
            { class: "trend-flips" },
            flips
              .slice(0, 12)
              .map((flip) =>
                h(
                  "li",
                  { class: flip.to.pass ? "pass" : "fail" },
                  `${agentLabel(flip.brain)} · ${challengeLabel(flip.challenge)}: ${flip.from.pass ? "passed" : "failed"} ${when(flip.from.created_at)}, ${flip.to.pass ? "passed" : `failed (${flip.to.failures.join(", ") || "no verdict"})`} ${when(flip.to.created_at)}${flip.mode === "lockstep" ? "" : " · realtime clock"}`,
                ),
              ),
          ),
          flips.length > 12 ? h("p", {}, `${flips.length - 12} more not listed.`) : null,
        )
      : h("p", {}, "No verdict changed between saved runs made under the same conditions."),
  ];
}

// The evaluation at a glance: a sentence, then every drive as one mark on each agent's line, filling in
// while the evaluation runs. `measures(id)` gives an agent's numbers as [label, value, note] lists.
export function arenaStanding(run, { running, agentLabel, challengeLabel, placeOf, measures, onOpen }) {
  const { columns, agents } = runMarks(run, { running });
  const marks = agents.flatMap((agent) => agent.marks);
  const chart = h(
    "div",
    {
      class: "standing-chart",
      tabindex: 0,
      role: "group",
      "aria-label": "Every drive of every agent, one mark each. The arrow keys read them one at a time.",
    },
    h(
      "ol",
      { class: "standing-list" },
      agents.map((agent) =>
        h(
          "li",
          { class: "standing-driver" },
          h(
            "div",
            { class: "standing-name" },
            h("h3", {}, agentLabel(agent.id)),
            h(
              "small",
              {},
              agent.done < agent.planned ? `${agent.done} of ${agent.planned} drives done` : `${agent.planned} drives`,
            ),
          ),
          h(
            "div",
            { class: "standing-strips" },
            driveStrip(
              agent.marks,
              `${agentLabel(agent.id)}: ${agent.passed} of ${agent.done} finished drives passed${agent.done < agent.planned ? `, ${agent.planned - agent.done} to go` : ""}.`,
            ),
          ),
          h(
            "dl",
            { class: "standing-measures" },
            measures(agent).map(([label, value, note]) =>
              h(
                "div",
                { class: "standing-measure" },
                h("dt", {}, label),
                h("dd", {}, h("span", { class: "measure-value" }, value), note ? h("small", {}, note) : null),
              ),
            ),
          ),
        ),
      ),
    ),
  );
  const at = (row, column) => agents[row]?.marks[column] ?? null;
  readStrips(chart, {
    describe(row, column) {
      const mark = at(row, column);
      if (!mark) return null;
      const { challenge } = columns[column];
      const outcome = !mark.result
        ? mark.state === "now"
          ? "Driving now"
          : "Not driven yet"
        : mark.result.stopped
          ? "Stopped"
          : mark.result.pass
            ? `Passed${mark.result.flagged_choices ? ` with ${mark.result.flagged_choices} flagged choice${mark.result.flagged_choices === 1 ? "" : "s"}` : ""}`
            : `Failed: ${mark.result.simulation_error ?? cellText(mark.result)}`;
      const time = Number.isFinite(mark.result?.time_s) ? ` · ${mark.result.time_s} s` : "";
      return [`${challengeLabel(challenge)}, ${placeOf(challenge)}`, agentLabel(agents[row].id), `${outcome}${time}`];
    },
    open(row, column) {
      const result = at(row, column)?.result;
      if (result) onOpen(result, chart);
    },
  });
  const has = (state) => marks.some((mark) => mark?.state === state);
  return [
    stripLegend(
      [
        ["pass", "Passed"],
        has("flag") && ["flag", "Passed, with flagged choices"],
        ["fail", "Failed"],
        has("now") && ["now", "Driving now"],
        has("wait") && ["wait", running ? "To come" : "Not finished"],
      ].filter(Boolean),
    ),
    chart,
  ];
}

const DIFFERENCES_SHOWN = 6;
// The drives that tell the agents apart, before anything else: who passed, who failed and why. Each
// outcome opens its run details.
export function differencesPanel(results, { agentLabel, challengeLabel, placeOf, driveUrl, onOpen, onAll }) {
  const { split, failed, drives } = outcomeDifferences(results);
  const agents = new Set(results.filter((r) => !r.stopped).map((r) => r.brain)).size;
  if (!drives) return [];
  const shown = split.length ? split : failed;
  if (!shown.length)
    return [
      h(
        "p",
        { class: "arena-agree" },
        h("strong", {}, `${agents > 1 ? "Every driver" : "The driver"} passed every drive it finished. `),
        agents < 2
          ? "Choose a second driver to compare it with."
          : results.some((r) => r.track === "open")
            ? "More drives, or the longer road tests, may still tell them apart."
            : "To separate them, choose the open track under Options, where a driver may pick a move that breaks a road rule.",
      ),
    ];
  return [
    h(
      "h3",
      { class: "arena-block" },
      split.length ? "Where they differ" : agents > 1 ? "Failed by every driver" : "Failed drives",
    ),
    h(
      "ul",
      { class: "difference-list" },
      shown.slice(0, DIFFERENCES_SHOWN).map((entry) =>
        h(
          "li",
          {},
          h(
            "div",
            { class: "difference-drive" },
            h("strong", {}, challengeLabel(entry.challenge)),
            h("small", {}, placeOf(entry.challenge), entry.track === "open" ? " · open track" : ""),
          ),
          h(
            "div",
            { class: "difference-outcomes" },
            entry.results.map((r) =>
              h(
                "button",
                {
                  type: "button",
                  class: `difference-outcome ${r.pass ? "pass" : "fail"}`,
                  "aria-label": `${agentLabel(r.brain)}: ${cellText(r)}. Open run details`,
                  onclick: (event) => onOpen(r, event.currentTarget),
                },
                h("span", { "aria-hidden": "true" }, r.pass ? "✓" : "✗"),
                h("span", {}, agentLabel(r.brain), r.pass ? null : h("small", {}, cellText(r))),
              ),
            ),
          ),
          h(
            "a",
            { href: driveUrl(entry.challenge), "aria-label": `Drive it yourself: ${challengeLabel(entry.challenge)}` },
            "Drive it",
          ),
        ),
      ),
    ),
    shown.length > DIFFERENCES_SHOWN
      ? h(
          "button",
          { type: "button", class: "toggle", onclick: () => onAll(split.length ? "split" : "fail") },
          `Show all ${shown.length} in the table`,
        )
      : null,
  ].filter(Boolean);
}

// The saved evaluations as a list, newest first as the store gives them. `state` holds the index shown
// and the index compared with; the page's two pickers stay the source of both.
export function savedList(saved, { shown, baseline, agentLabel, disabled, onShow, onCompare }) {
  if (!saved.length)
    return [h("li", { class: "arena-saved-empty" }, "Nothing saved yet. Every evaluation you run is kept here.")];
  return saved.map((run, index) => {
    const summary = savedRunSummary(run, agentLabel);
    return h(
      "li",
      { class: index === shown ? "shown" : null },
      h(
        "div",
        { class: "saved-name" },
        h("strong", {}, summary.title),
        h(
          "small",
          {},
          [summary.made, `${summary.drives} drive${summary.drives === 1 ? "" : "s"}`, summary.track, summary.status]
            .filter(Boolean)
            .join(" · "),
        ),
      ),
      h(
        "ul",
        { class: "saved-agents" },
        summary.agents.map((agent) =>
          h(
            "li",
            {},
            agent.name,
            " ",
            h("b", { class: agent.passed === agent.done ? "pass" : "fail" }, `${agent.passed}/${agent.done}`),
          ),
        ),
      ),
      h(
        "div",
        { class: "saved-actions" },
        h(
          "button",
          {
            type: "button",
            class: "toggle",
            "data-saved": `show-${index}`,
            "aria-pressed": String(index === shown),
            "aria-label": `Show the evaluation: ${summary.title}`,
            disabled,
            onclick: () => onShow(index),
          },
          index === shown ? "Showing" : "Show",
        ),
        h(
          "button",
          {
            type: "button",
            class: "toggle",
            "data-saved": `compare-${index}`,
            "aria-pressed": String(index === baseline),
            "aria-label": `Compare with the evaluation: ${summary.title}`,
            disabled,
            onclick: () => onCompare(index === baseline ? -1 : index),
          },
          index === baseline ? "Comparing" : "Compare",
        ),
      ),
    );
  });
}
