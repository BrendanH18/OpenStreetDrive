// One drive of the library up close (ui/lab-library.js): what happens, what it teaches, the time to beat and
// who passed, and the ways to take it: start, watch an AI, compare.
import { appUrl, h } from "../common.js";
import { driveIcon } from "./drive-icons.js";
import { conditionIcons, conditionsText, drivePicture, placeText, yourResult } from "./drive-card.js";
import { agentDefinitions, agentOptionLabel } from "../brain/registry.js";
import { lastTriedText, practiceStatus, roadTestRecord } from "../lab/practice.js";
import { outdatedRecord, roadTestReadinessText, roadTestReadiness } from "../lab/practice-stats.js";
import { publishedTallyText, publishedTally, timeToBeatText } from "../lab/versus-set.js";
import { CHALLENGES } from "../lab/challenges.js";

// The leaderboard narrowed to one challenge (results.html in the demo).
export function compareUrl(drive, demo) {
  const url = new URL(appUrl(demo ? "results.html" : "results", { "challenges-query": drive.id }));
  url.hash = "challenges-heading";
  return url.href;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
// Who failed it, and why the open track can have a driver fail what the list above says it passed.
const lostText = (line) =>
  line.includes("open track")
    ? `${line}. That track only flags a choice that breaks a road rule; the list above is from the one that rules it out.`
    : `${line}.`;

// Your record in a line or two, or null before the first attempt.
function yourRecord(drive, { records, testRecords }) {
  if (drive.roadTest) {
    const record = roadTestRecord(drive, testRecords);
    if (!record) return null;
    const { best } = record;
    return [
      best ? `Best: ${best.pass ? "Pass" : "Fail"}, ${plural(best.demerits, "demerit")}` : null,
      `${record.passes}/${record.attempts} attempts passed`,
      lastTriedText(record.last_at),
    ];
  }
  if (outdatedRecord(drive, records))
    return ["This drive changed since your last attempt, so that attempt no longer counts."];
  const status = practiceStatus(drive, records);
  if (status === "untried") return null;
  const record = records[drive.id];
  const best = status === "completed" ? record.best_score : null;
  return [
    status === "completed" ? "Completed cleanly" : "Not clean yet",
    best == null ? null : `Best: ${best}/100`,
    plural(record.attempts || 0, "attempt"),
    lastTriedText(record.last_at),
  ];
}

// `context` is the library's: records, testRecords, verdicts, failures, notes, driver, link(drive, driver) and the
// drives either side.
export function driveDetail(drive, context) {
  const { verdicts, failures, notes, demo } = context;
  const cells = verdicts.get(drive.id);
  const you = yourResult(drive, context.records, context.testRecords);
  const record = yourRecord(drive, context);
  const toBeat = timeToBeatText(cells);
  const agents = agentDefinitions().filter((a) => a.available !== false);
  const picked = agents.some((a) => a.id === context.driver) ? context.driver : "rules";
  const watch = h("a", { class: "button", "data-way": "watch" }, driveIcon("autopilot"), "Watch an AI");
  const driver = h(
    "select",
    { "aria-label": "AI driver to watch", onchange: () => point() },
    agents.map((a) => h("option", { value: a.id, selected: a.id === picked }, agentOptionLabel(a))),
  );
  const point = () => {
    watch.href = context.link(drive, driver.value);
  };
  point();
  const beside = (step, name, icon) => {
    const to = context.beside(drive, step);
    return h(
      "button",
      {
        type: "button",
        class: "icon-button detail-step",
        "data-step": step,
        "aria-label": to ? `${name}: ${to.title}` : name,
        title: to?.title ?? null,
        disabled: !to,
        onclick: () => context.open(to, step),
      },
      driveIcon(icon),
    );
  };
  const kind = drive.roadTest ? drive.style : drive.compound ? "Compound drive" : drive.difficulty;
  return h(
    "article",
    { class: "drive-detail", "aria-labelledby": "detail-title", "data-drive": drive.id },
    h(
      "div",
      { class: "detail-art" },
      drivePicture(drive),
      h("div", { class: "detail-steps" }, beside(-1, "Previous drive", "back"), beside(1, "Next drive", "arrow")),
    ),
    h(
      "div",
      { class: "detail-words" },
      h("p", { class: "detail-kind" }, kind),
      h("h2", { id: "detail-title", tabindex: -1 }, drive.title),
      h(
        "p",
        { class: "detail-place" },
        conditionIcons(drive),
        h("span", {}, [drive.street, placeText(drive), conditionsText(drive)].filter(Boolean).join(" · ")),
      ),
      h("p", { class: "detail-story" }, drive.description),
      h(
        "div",
        { class: "detail-actions" },
        h(
          "a",
          { class: "button primary", "data-way": "start", href: context.link(drive, "manual") },
          driveIcon("play"),
          you.status === "untried"
            ? drive.roadTest
              ? "Take the test"
              : "Start"
            : drive.roadTest
              ? "Retake the test"
              : "Drive it again",
        ),
        h("span", { class: "detail-watch" }, watch, driver),
        drive.roadTest || drive.compound
          ? null
          : h(
              "a",
              {
                class: "button quiet",
                "data-way": "compare",
                href: compareUrl(drive, demo),
                target: "_blank",
                rel: "noopener",
              },
              driveIcon("compare"),
              "Compare ↗",
            ),
      ),
      h(
        "section",
        { class: "detail-lesson" },
        h("h3", {}, drive.roadTest ? "What the examiner looks for" : "What it teaches"),
        h("p", {}, drive.lesson),
      ),
    ),
    h(
      "div",
      { class: "detail-facts" },
      h(
        "section",
        { "data-status": you.status },
        h("h3", {}, "You"),
        h(
          "p",
          { class: "detail-record challenge-last-tried" },
          record ? record.filter(Boolean).join(" · ") : "You have not tried this one yet.",
        ),
        drive.roadTest
          ? h(
              "p",
              { class: "road-test-readiness" },
              roadTestReadinessText(drive, roadTestReadiness(drive, CHALLENGES, context.records)),
            )
          : null,
        notes[drive.id] ? h("p", { class: "challenge-note" }, `Your note: ${notes[drive.id]}`) : null,
      ),
      cells
        ? h(
            "section",
            {},
            h("h3", {}, "Who passed"),
            h("p", { class: "challenge-to-beat" }, toBeat ?? publishedTallyText(publishedTally(cells))),
            h(
              "ul",
              { class: "detail-drivers" },
              cells.map((cell) =>
                h(
                  "li",
                  {},
                  h("i", { class: cell.pass ? "mark pass" : "mark fail", "aria-hidden": "true" }),
                  h("span", {}, cell.label),
                  h(
                    "span",
                    {},
                    cell.pass ? (cell.time_s == null ? "Passed" : `${cell.time_s.toFixed(1)} s`) : "Failed",
                  ),
                ),
              ),
            ),
            // (on the track where a model drives without the guard, or on this one)
            failures.has(drive.id) ? h("p", { class: "detail-lost" }, lostText(failures.get(drive.id))) : null,
          )
        : null,
    ),
  );
}
