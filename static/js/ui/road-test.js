// Road test UI (lab/road-tests.js): the card a test starts from, the examiner's directions while it is driven
// (in the HUD, as subtitles over the road and, with voice guidance on, aloud), and the result slip in the
// drive report (ui/drive-report.js), which reuses the report's incident rows and their rewind links.
import { copyText, h } from "../common.js";
import { projectPoint } from "../map/mapdata.js";
import { examine, examinerScript, instructionAt, instructionDistance } from "../lab/examiner.js";
import { readRoadTests, roadTestRecord } from "../lab/practice.js";
import { bestComparison, cleanCategories, demeritShare, scriptProgress, sheetText } from "../lab/road-test-sheet.js";
import {
  SHEET_CSV_HEADERS,
  categoryAdvice,
  recurringRemarks,
  recurringRemarksText,
  remarkTimeline,
  routeRemainingText,
  sheetCsvRows,
  sheetHistory,
  sheetHistoryText,
  timelineLine,
  unmarkedRepeats,
  unmarkedRepeatsText,
  weakestCategory,
  weakestCategoryText,
} from "../lab/road-test-review.js";
import { clock, ineligibleReasons } from "../lab/debrief.js";
import { downloadCsv } from "./export.js";

const SAID_MS = 7000; // (how long a direction stays up as a subtitle)
const DONE = "That's the end of the test. Select Finish & review, or wait for the report, to see the examiner's sheet.";

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// The card before a road test you drive yourself. The street waits, paused, until you press Start or simply
// pull away. `best` is your recorded best sheet, or null; `onStart` lets the street go.
export class RoadTestStart {
  constructor(test, route, { place, best = null, onStart }) {
    this.onStart = onStart;
    this.waiting = true;
    this.button = h(
      "button",
      { type: "button", class: "button primary", onclick: () => this.begin() },
      "Start the test",
    );
    this.element = h(
      "section",
      { class: "road-test-start", "aria-labelledby": "road-test-start-title" },
      h("p", { class: "road-test-start-kind" }, `${test.style} · ${place}`),
      h("h2", { id: "road-test-start-title" }, test.title),
      h(
        "blockquote",
        {},
        h("p", {}, "I'll give you each direction before you need it. Drive as you normally would, and take your time."),
        h("footer", {}, "Your examiner"),
      ),
      h(
        "ul",
        {},
        route ? h("li", {}, h("strong", {}, `${(route.length / 1000).toFixed(1)} km`), " route") : null,
        h("li", {}, h("strong", {}, String(test.maxDemerits ?? 10)), " demerits allowed"),
        test.park ? h("li", {}, h("strong", {}, "Parallel park"), " to finish") : null,
      ),
      this.button,
      h(
        "p",
        { class: "road-test-start-note" },
        best
          ? `Your best so far: ${best.pass ? "pass" : "fail"}, ${plural(best.demerits, "demerit")}.`
          : "The clock starts when you do.",
      ),
    );
  }

  // Once a frame: driving off, resuming or finishing by any other way starts the test as the button does.
  frame({ paused, throttle, finished }) {
    if (this.waiting && (!paused || throttle > 0.05 || finished)) this.begin();
  }

  begin() {
    if (!this.waiting) return;
    this.waiting = false;
    this.element.remove();
    this.onStart();
  }
}

export class ExaminerPrompt {
  // `say(line)` speaks a direction (ui/voice.js), when the driver has voice guidance on.
  constructor(test, route, { say = () => {} } = {}) {
    this.say = say;
    this.saidAt = null;
    this.said = null;
    // (the same words are in the HUD card, whose live region announces them)
    this.subtitle = h(
      "p",
      { class: "examiner-subtitle", "aria-hidden": "true", hidden: true },
      h("b", {}, "Examiner"),
      (this.subtitleText = h("span", {})),
    );
    this.route = route;
    this.script = route ? examinerScript(route) : [];
    this.hint = null;
    this.lastUpdate = -Infinity;
    this.element = h(
      "div",
      { class: "challenge-banner road-test-banner" },
      h("strong", {}, `${test.title} · ${test.style}`),
      h("span", { class: "label" }, "Examiner"),
      (this.text = h(
        "p",
        { class: "examiner-instruction", role: "status", "aria-live": "polite" },
        this.script[0]?.text || "Follow the road ahead.",
      )),
      // (the distance changes every update, so it stays out of the announced status text)
      (this.distance = h("span", { class: "examiner-distance", "aria-hidden": "true", hidden: true })),
      // (where the car is in the directions, and the one that follows: lab/road-test-sheet.js)
      (this.progress = h("span", { class: "examiner-progress", hidden: true })),
      (this.then = h("span", { class: "examiner-then", hidden: true })),
      // (how much of the route is left: lab/road-test-review.js)
      (this.remaining = h("span", { class: "examiner-remaining", "aria-hidden": "true", hidden: true })),
    );
  }

  // Once a frame. While `quiet` (paused, reviewed or photographed) the examiner says nothing.
  update(world, drive, now = performance.now(), { quiet = false } = {}) {
    if (quiet) this.subtitle.hidden = true;
    if (now - this.lastUpdate < 250 || !this.route) return;
    this.lastUpdate = now;
    let text,
      metres = null,
      shown = null,
      left = null;
    if (drive?.finished) text = DONE;
    else {
      const p = projectPoint(this.route.pts, this.route.cum, [world.ego.x, world.ego.y], this.hint);
      this.hint = p && p.distance < 15 ? p.index : null;
      const line = p && p.distance < 15 ? instructionAt(this.script, p.s) : null;
      metres = line ? instructionDistance(line, p.s) : null;
      left = p && p.distance < 15 ? routeRemainingText(this.route.length, p.s) : null;
      shown = line;
      text =
        !p || p.distance >= 15
          ? "Return to the route: follow the highlighted line."
          : line?.text || "Follow the road ahead.";
    }
    if (this.text.textContent !== text) this.text.textContent = text;
    if (this.said !== text && !quiet) {
      this.subtitleText.textContent = text;
      this.saidAt = now;
      this.say(text);
    }
    // (the end of the test, reached while the report is already up, is not said once it closes)
    if (!quiet || drive?.finished) this.said = text;
    this.subtitle.hidden = quiet || this.saidAt === null || now - this.saidAt > SAID_MS;
    const distance = metres === null ? "" : `In ${metres} m`;
    if (this.distance.textContent !== distance) this.distance.textContent = distance;
    this.distance.hidden = metres === null;
    const where = scriptProgress(this.script, shown);
    const progress = where ? `Direction ${where.position} of ${where.total}` : "";
    if (this.progress.textContent !== progress) this.progress.textContent = progress;
    this.progress.hidden = !where;
    const then = where?.next ? `Then: ${where.next}` : "";
    if (this.then.textContent !== then) this.then.textContent = then;
    this.then.hidden = !then;
    if (this.remaining.textContent !== (left ?? "")) this.remaining.textContent = left ?? "";
    this.remaining.hidden = !left;
  }
}

// The examiner's sheet for a road test report, as the slip you are handed: the result stamped on it, the
// demerits out of those allowed, and the marks in each category. The review of it is folded underneath.
// `incidentRow(incident)` is the drive report's row, with its rewind link where the event is still in the
// recording. `history` is the saved drive reports, for your earlier attempts at this test; `warmUps` are links
// to challenges on its streets, offered under a failed sheet.
export function examinerSheet(test, report, incidentRow, { history = [], warmUps = [] } = {}) {
  const sheet = examine(test, report);
  if (!sheet.available)
    return h(
      "section",
      { class: "challenge-debrief examiner-sheet", "aria-label": "Examiner's sheet" },
      h("p", { class: "slip-kind" }, `Road test result · ${test.style}`),
      h("h2", { class: "challenge-verdict", tabindex: -1 }, "Result unavailable"),
      h("p", {}, "This saved report does not contain enough information to mark the test."),
    );
  const disqualifications = sheet.fails.filter(({ reason }) => reason !== "demerits").length;
  const summary = `${plural(disqualifications, "automatic failure")} · ${sheet.demerits} of ${sheet.max_demerits} demerits allowed`;
  const share = demeritShare(sheet);
  // (this attempt beside your recorded best: only for an eligible manual attempt that was recorded)
  const record = report.practice?.outcome ? roadTestRecord(test, readRoadTests().records) : null;
  const best = record?.best;
  const versusBest = !best
    ? null
    : Date.parse(best.at) === Date.parse(report.started_at)
      ? record.attempts > 1
        ? "Your best attempt at this test so far."
        : null
      : bestComparison(sheet, best);
  const when = Number.isFinite(Date.parse(report.started_at)) ? new Date(report.started_at) : null;
  const field = (name, value) => (value ? h("div", {}, h("dt", {}, name), h("dd", {}, value)) : null);
  return h(
    "section",
    {
      class: "challenge-debrief examiner-sheet",
      "aria-label": "Examiner's sheet",
      "data-result": sheet.pass ? "pass" : "fail",
    },
    h(
      "div",
      { class: "slip-head" },
      h("p", { class: "slip-kind" }, `Road test result · ${test.style}`),
      h("p", { class: "slip-title" }, test.title),
      h("h2", { class: "challenge-verdict examiner-verdict", tabindex: -1 }, sheet.pass ? "Pass" : "Fail"),
      h(
        "dl",
        { class: "slip-fields" },
        field("Driver", report.driver === "manual" ? "You" : report.driver === "rules" ? "Rules" : report.driver),
        field("Date", when?.toLocaleDateString([], { dateStyle: "medium" })),
        field("Time", Number.isFinite(report.elapsed_s) ? clock(report.elapsed_s) : null),
        field("Distance", Number.isFinite(report.distance_m) ? `${(report.distance_m / 1000).toFixed(1)} km` : null),
      ),
    ),
    h(
      "div",
      { class: "slip-count" },
      h(
        "p",
        { class: "slip-number" },
        h("strong", {}, String(disqualifications || sheet.demerits)),
        h(
          "span",
          {},
          plural(disqualifications || sheet.demerits, disqualifications ? "automatic failure" : "demerit").replace(
            /^\d+ /,
            "",
          ),
        ),
      ),
      h(
        "div",
        { class: "examiner-allowance" },
        // (one box for each demerit allowed; the meter says the same to assistive technology)
        h(
          "span",
          { class: "slip-boxes", "aria-hidden": "true" },
          Array.from({ length: sheet.max_demerits }, (_, i) => h("i", { class: i < sheet.demerits ? "used" : null })),
        ),
        h("meter", {
          class: "sr-only",
          min: 0,
          max: sheet.max_demerits,
          low: Math.max(0, sheet.max_demerits - 0.5),
          high: sheet.max_demerits,
          optimum: 0,
          value: Math.min(sheet.demerits, sheet.max_demerits),
          "aria-label": `${sheet.demerits} of ${sheet.max_demerits} demerits used`,
        }),
        h(
          "span",
          {},
          share > 1
            ? `${sheet.demerits - sheet.max_demerits} over the allowance`
            : `${plural(sheet.max_demerits - sheet.demerits, "demerit")} to spare`,
        ),
      ),
      h("p", { class: "examiner-summary" }, summary),
      versusBest ? h("p", { class: "examiner-best" }, versusBest) : null,
    ),
    h(
      "ol",
      { class: "examiner-categories" },
      sheet.categories.map((c) =>
        h(
          "li",
          { class: "examiner-category", "data-category": c.key },
          h(
            "div",
            { class: "examiner-category-head" },
            h("span", {}, c.label),
            h(
              "b",
              { class: c.fails ? "examiner-count fail" : c.demerits ? "examiner-count minor" : "examiner-count" },
              c.fails
                ? `${plural(c.fails, "fail")}${c.demerits ? ` · ${plural(c.demerits, "demerit")}` : ""}`
                : c.demerits
                  ? plural(c.demerits, "demerit")
                  : "0",
            ),
          ),
          c.remarks.length
            ? h(
                "ul",
                { class: "examiner-remarks" },
                c.remarks.map((r) =>
                  h(
                    "li",
                    { class: `examiner-remark ${r.kind}` },
                    h("span", { class: "examiner-mark" }, r.kind === "fail" ? "FAIL" : `−${r.points}`),
                    h("span", {}, r.remark),
                    r.incident ? h("ol", { class: "report-events examiner-events" }, incidentRow(r.incident)) : null,
                  ),
                ),
              )
            : null,
          c.remarks.length && categoryAdvice(c.key)
            ? h("p", { class: "examiner-category-advice" }, categoryAdvice(c.key))
            : null,
        ),
      ),
    ),
    !sheet.pass && warmUps.length
      ? h(
          "p",
          { class: "examiner-warm-ups" },
          "Warm up on the same streets before you retake it: ",
          warmUps.flatMap(({ title, href }, i) => [i ? ", " : "", h("a", { href }, title)]),
        )
      : null,
    examinerReview(test, report, sheet, { history, when }),
  );
}

// What to work on, the marks in order, repeats left unmarked, your saved attempts, and the sheet to keep.
function examinerReview(test, report, sheet, { history, when }) {
  const clean = cleanCategories(sheet);
  const weakest = weakestCategory(sheet);
  const timeline = remarkTimeline(sheet);
  const repeats = unmarkedRepeatsText(unmarkedRepeats(sheet, report));
  const attempts = sheetHistory(test, history, examine);
  const attemptsText = sheetHistoryText(attempts);
  const recurring = recurringRemarksText(
    recurringRemarks(attempts.slice(0, 5).map((entry) => entry.sheet)),
    Math.min(5, attempts.length),
  );
  const copyStatus = h("span", { class: "examiner-copy-status", role: "status" });
  return h(
    "details",
    { class: "examiner-review" },
    h("summary", {}, "The examiner's notes, and a copy to keep"),
    weakest ? h("p", { class: "examiner-weakest" }, `${weakestCategoryText(weakest)}.`) : null,
    clean.length ? h("p", { class: "examiner-clean" }, `Clean: ${clean.join(", ")}`) : null,
    h("p", { class: "challenge-lesson" }, test.lesson),
    attemptsText ? h("p", { class: "examiner-attempts" }, attemptsText) : null,
    recurring ? h("p", { class: "examiner-recurring" }, recurring) : null,
    repeats ? h("p", { class: "examiner-repeats" }, repeats) : null,
    timeline.length > 1
      ? h(
          "details",
          { class: "examiner-timeline" },
          h("summary", {}, `The ${timeline.length} timed marks in the order they happened`),
          h(
            "ol",
            {},
            timeline.map((entry) => h("li", { class: `examiner-timeline-${entry.kind}` }, timelineLine(entry))),
          ),
        )
      : null,
    h(
      "p",
      {},
      "An automatic failure or a total above the demerit allowance fails the test. Repeated errors and time spent speeding or following too closely can add up to three demerits each.",
    ),
    h(
      "div",
      { class: "examiner-actions" },
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          onclick: async () => {
            // (the sheet, then what to work on first and the repeats it does not mark)
            const text = [
              sheetText(test, sheet, when?.toLocaleString()),
              weakest ? `${weakestCategoryText(weakest)}.` : null,
              repeats,
            ]
              .filter(Boolean)
              .join("\n");
            copyStatus.textContent = (await copyText(text)) ? "Sheet copied." : "Could not copy the sheet.";
          },
        },
        "Copy sheet",
      ),
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          onclick: () => {
            // (lab.css prints the sheet alone while this class is set)
            document.body.classList.add("print-examiner-sheet");
            const done = () => {
              document.body.classList.remove("print-examiner-sheet");
              window.removeEventListener("afterprint", done);
            };
            window.addEventListener("afterprint", done);
            window.print();
            setTimeout(done, 1000);
          },
        },
        "Print sheet",
      ),
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          onclick: () => {
            downloadCsv(`jev-examiner-sheet-${test.id}.csv`, SHEET_CSV_HEADERS, sheetCsvRows(sheet));
            copyStatus.textContent = "Sheet exported as CSV.";
          },
        },
        "Export CSV",
      ),
      copyStatus,
    ),
    report.config?.version !== (test.version || 1)
      ? h("p", {}, "This report used an earlier version of the test; it is marked with the current examiner.")
      : null,
  );
}

// The practice note under a road test report: this attempt, and the best eligible manual attempt.
export function roadTestNote(test, report) {
  const record = roadTestRecord(test, readRoadTests().records),
    best = record?.best;
  const outcome = report.practice?.outcome;
  return [
    outcome === "passed"
      ? report.practice.saved === false
        ? "Manual road test passed. Browser storage is unavailable."
        : "Manual road test passed and recorded."
      : outcome === "failed"
        ? report.practice.saved === false
          ? "Manual road test failed. Browser storage is unavailable."
          : "Manual road test recorded. Retry to pass."
        : `AI, mixed-driver, modified and replay drives are not recorded as your road test attempts.${
            // (and what it was about this drive: lab/debrief.js)
            ((reasons) => (reasons.length ? ` This one: ${reasons.join("; ")}.` : ""))(ineligibleReasons(test, report))
          }`,
    best
      ? ` Your best: ${best.pass ? "Pass" : "Fail"} · ${plural(best.demerits, "demerit")} (${new Date(best.at).toLocaleDateString()}).`
      : "",
    record?.attempts ? ` Passed ${record.passes} of ${plural(record.attempts, "recorded attempt")}.` : "",
  ].join("");
}
