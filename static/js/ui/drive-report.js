import { $, api, appUrl, copyText, h } from "../common.js";
import { readHistory } from "../sim/drive-score.js";
import {
  INCIDENT_CSV_HEADERS,
  bestAttemptChange,
  bestAttemptText,
  categoryChanges,
  categoryChangesText,
  clockText,
  driveRecord,
  driveRecordText,
  incidentCsvRows,
  incidentTally,
  incidentTallyText,
  kmText,
  neighbourStep,
  parkingText,
  peakText,
  quickestClean,
  quickestCleanText,
  startedText,
} from "../lab/history-tools.js";
import { exportDriveCard, copyDriveLink, driveLink, exportFilename } from "../lab/share.js";
import { CHALLENGES, COMPOUND_DRIVES, challengeById, challengeConfig } from "../lab/challenges.js";
import { ROAD_TESTS } from "../lab/road-tests.js";
import {
  readPractice,
  readRoadTests,
  practiceEligible,
  challengeFailures,
  practiceReportNote,
  nextChallenge,
} from "../lab/practice.js";
import { SKILLS, cleanRun, driveSkills, licence, licenceChange } from "../lab/licence.js";
import { keyMoment } from "../lab/key-moment.js";
import { examine } from "../lab/examiner.js";
import { driveNews, reportNumber, reportVerdict, storageProblem } from "../lab/report-verdict.js";
import { examinerSheet, roadTestNote } from "./road-test.js";
import { debriefSection } from "./debrief.js";
import { attemptPicker, noteEditor } from "./report-extras.js";
import { NARROW_SHEET, dragToClose } from "./sheet.js";
import { fold, momentBlock, newsList, nextStep, reportTop } from "./report-parts.js";
import { licencePanel } from "./licence.js";
import { showDriveHistory } from "./drive-history.js";
import { comeBack } from "./lab-title.js";
import { placeText } from "./drive-card.js";
import { challengeArtUrl } from "./challenge-art.js";
import { driveIcon } from "./drive-icons.js";
import { comparisonExtras, speedChart, versusGlance } from "./versus.js";
import { speedDifference, versusLine } from "../lab/versus-glance.js";
import { nextReason, roadTestWarmUps } from "../lab/practice-stats.js";
import { deltaWords, publishedDrive, runNote, versusModel } from "../lab/versus.js";
import { decidedByText } from "../bench/metrics.js";
import {
  comparisonHeadline,
  historyNeighbours,
  historyVerdict,
  previousAttempt,
  previousAttemptText,
  reportSummary,
} from "../lab/drive-history.js";

import { driveScores } from "../bench/scores.js";
import { CHALLENGE_SCORE_METHOD } from "../lab/score-inputs.js";
import { checkResults, compatibleChallengeDrive, driverDisplayName } from "../lab/results.js";
import { incidentDrive, loadPublishedDrive, publishedReplayFor } from "./published-replay.js";
import { downloadCsv, downloadJson } from "./export.js";

const time = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const labels = { safety: "Safety", legality: "Road rules", comfort: "Smoothness", control: "Control" };
const signed = (n, digits = 1) => `${n > 0 ? "+" : ""}${n.toFixed(digits)}`;

const DRIVER_NAMES = { rules: "Rules", jev: "Jev", mixed: "you and an AI driver" };
const driverName = (driver) => (Object.hasOwn(DRIVER_NAMES, driver) ? DRIVER_NAMES[driver] : driver);
// What kept a saved drive from a clean arrival: the challenge's own audit, or a road test's sheet, which can also
// fail on demerits.
function savedFailures(challenge, report) {
  if (!challenge.roadTest) return challengeFailures(challenge, report);
  const sheet = examine(challenge, report);
  return sheet.available ? sheet.fails.map(({ reason }) => reason) : null;
}
const savedVerdict = (report) => historyVerdict(report, challengeById, savedFailures);

let cachedResultsPromise = null;

function fetchResultsCached(signal) {
  if (!cachedResultsPromise) {
    cachedResultsPromise = api("/api/results")
      .then(checkResults)
      .catch((err) => {
        cachedResultsPromise = null;
        throw err;
      });
  }
  if (!signal) return cachedResultsPromise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Request aborted", "AbortError"));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    cachedResultsPromise.then(
      (data) => {
        signal.removeEventListener("abort", onAbort);
        resolve(data);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

export class DriveReport {
  // `drawMoment(report, moment)` draws the moment from this session's recording: { url, at_s } or null.
  // `drivenPath(report)` is that recording's way as [{ x, y, kmh }], or null.
  constructor({
    onFinish,
    onNewDrive,
    onReplay,
    getReplayTarget = () => null,
    drawMoment = () => null,
    drivenPath = () => null,
    onOpen = () => {},
    onClose = () => {},
  }) {
    this.onReplay = onReplay;
    this.onNewDrive = onNewDrive;
    this.getReplayTarget = getReplayTarget;
    this.drawMoment = drawMoment;
    this.drivenPath = drivenPath;
    this.comparisonRequest = null;
    this.resultsRequest = null;
    this.onOpen = onOpen;
    this.card = h(
      "section",
      { class: "drive-card panel", "aria-label": "Drive score" },
      h(
        "div",
        { class: "drive-heading" },
        h("span", { class: "label" }, "Drive coach"),
        h("button", { class: "text-button", onclick: () => this.showHistory() }, "History ↗"),
      ),
      h(
        "div",
        { class: "drive-score-row" },
        (this.number = h("strong", { class: "drive-number" })),
        h("div", {}, (this.title = h("div", { class: "drive-title" })), (this.stats = h("div", { class: "muted" }))),
      ),
      (this.bars = h("div", { class: "drive-bars" })),
      (this.coach = h("p", { class: "drive-coach" })),
      h(
        "div",
        { class: "drive-actions" },
        h("button", { id: "new-drive", class: "toggle", onclick: onNewDrive }, "Explore drives"),
        (this.finishButton = h(
          "button",
          { id: "finish-drive", class: "toggle", disabled: true, onclick: onFinish },
          "Finish & review",
        )),
      ),
    );
    this.newDrive();
    ($("#hud-left") || $("#hud")).append(this.card);
    this.dialog = h("dialog", { class: "drive-dialog report-dialog", "aria-label": "Drive report" });
    this.dialog.addEventListener("click", (ev) => {
      if (ev.target === this.dialog) this.dialog.close();
    });
    dragToClose(this.dialog, {
      handle: ".report-bar",
      close: () => this.dialog.close(),
      enabled: () => window.matchMedia(NARROW_SHEET).matches,
    });
    this.dialog.addEventListener("close", () => {
      if (!this.dialog.open) this.cancelComparisons();
      onClose();
    });
    // (← and → step through the list a report was opened from, as ‹ and › do)
    this.dialog.addEventListener("keydown", (ev) => {
      const step = neighbourStep(ev);
      const target = step < 0 ? this.neighbours?.previous : step > 0 ? this.neighbours?.next : null;
      if (!target) return;
      ev.preventDefault();
      this.show(target, true, true);
    });
    document.body.append(this.dialog);
  }

  // The card before a drive has anything to score: as the page opens, and for another drive on its street.
  newDrive() {
    this.before = this.current = null;
    this.lastUpdate = -Infinity;
    this.number.textContent = "—";
    delete this.number.dataset.grade;
    delete this.number.dataset.qualified;
    this.title.textContent = "Your next great drive";
    this.stats.textContent = "Select a destination or take the wheel";
    this.coach.textContent = "A score for safety, road rules, smoothness and control.";
    this.finishButton.disabled = true;
    this.bars.replaceChildren();
  }

  update(session, now = performance.now()) {
    if (now - this.lastUpdate < 200) return;
    this.lastUpdate = now;
    if (!session) return;
    const r = (this.current = session.snapshot());
    this.number.textContent = r.qualified ? r.score : "—";
    this.number.dataset.grade = r.grade;
    this.number.dataset.qualified = String(r.qualified);
    this.title.textContent = r.title;
    this.stats.textContent = `${(r.distance_m / 1000).toFixed(2)} km · ${time(r.elapsed_s)} · ${r.qualified ? `Grade ${r.grade}` : "100 m to qualify"}`;
    const reached =
      r.parking?.result === "parked"
        ? "Parked at the destination"
        : r.parking && r.parking.result !== "not yet"
          ? `Destination reached · ${r.parking.result}`
          : "Destination reached";
    this.coach.textContent =
      r.status === "active" ? r.coach : `${r.status === "arrived" ? reached : "Drive finished"} · ${r.tips[0]}`;
    this.finishButton.disabled = !!session.finished;
    this.bars.replaceChildren(...this.categoryBars(r));
  }

  categoryBars(r) {
    return Object.entries(r.categories).map(([key, value]) =>
      h(
        "div",
        { class: "score-category" },
        h("span", {}, labels[key]),
        h(
          "div",
          {
            class: "score-track",
            role: "progressbar",
            "aria-label": labels[key],
            "aria-valuenow": String(Math.round(value)),
            "aria-valuemin": "0",
            "aria-valuemax": "100",
          },
          h("i", {
            style: {
              width: `${value}%`,
              background: value >= 80 ? "var(--good)" : value >= 60 ? "var(--warn)" : "var(--bad)",
            },
          }),
        ),
        h("b", {}, value),
      ),
    );
  }

  debrief(challenge, report) {
    // (the saved record of this challenge at its current version, for where the attempt stands)
    const saved = readPractice().records;
    const record = Object.hasOwn(saved, challenge.id) ? saved[challenge.id] : null;
    return debriefSection(challenge, report, {
      record: record?.version === (challenge.version || 1) ? record : null,
    });
  }

  comparison(challenge, report) {
    const reasons = challengeFailures(challenge, report);
    const manualInputs = report.benchmarkMetrics;
    const method = manualInputs?.method === CHALLENGE_SCORE_METHOD ? manualInputs.method : null;
    const manualScore = method ? driveScores(manualInputs).score : null;
    const manualDuration = Number.isFinite(report.elapsed_s) && report.elapsed_s >= 0 ? report.elapsed_s : null;

    // (the tag reads "you +3.2 s"; its tooltip says it in words: lab/versus.js deltaWords)
    const deltaTag = (diff, unit = "", higherBetter = true, words = null) => {
      if (!Number.isFinite(diff)) return null;
      const tied = Math.abs(diff) < 0.05;
      const cls = tied ? "" : diff > 0 === higherBetter ? " better" : " worse";
      return h(
        "small",
        { class: `comparison-delta${cls}`, title: words ? `You were ${words}` : null },
        tied ? "Tied at this precision" : `you ${signed(diff, 1)}${unit}`,
      );
    };

    const row = (
      driver,
      verdict,
      seconds,
      score,
      incidents,
      { durationDelta = null, scoreDelta = null, note = null } = {},
    ) =>
      h(
        "tr",
        {},
        h("th", { scope: "row", title: note }, driver),
        h("td", {}, verdict),
        h("td", {}, Number.isFinite(seconds) ? `${seconds.toFixed(1)} s` : "—", durationDelta),
        h("td", {}, h("span", { class: "comparison-score" }, score), scoreDelta),
        h("td", {}, incidents),
      );

    const manual = row(
      "You",
      reasons === null ? "Unavailable" : reasons.length ? "Fail" : "Pass",
      manualDuration,
      manualScore ?? "Unmeasured",
      [...new Set([...(reasons ?? []), ...report.incidents.map((i) => i.message)])].join(" · ") || "None recorded",
    );
    const body = h("tbody", {}, manual);
    const status = h("p", { class: "muted", role: "status" }, "Loading published drives…");
    const headline = h("p", { class: "comparison-headline", hidden: true });
    const resultsPage = document.querySelector('meta[name="jev-demo"]') ? "results.html" : "results";
    const leaderboard = new URL(appUrl(resultsPage, { "challenges-query": challenge.id }));
    leaderboard.hash = "challenges-heading";
    // (the browser replays in the leaderboard's gallery of this challenge: ui/published-replay.js)
    const gallery = publishedReplayFor(challenge.id).map(([id, title]) => {
      const url = new URL(appUrl(resultsPage, { replay: id }));
      url.hash = "replay-heading";
      return h("a", { href: url.href }, `Watch ${title}`);
    });
    const section = h(
      "section",
      { class: "drive-comparison", "aria-label": "Same-drive comparison" },
      h("h3", {}, "Your drive beside theirs"),
      headline,
      h(
        "table",
        {},
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            ["Driver", "Benchmark verdict", "Duration", "Benchmark score / 100", "Incidents"].map((label) =>
              h("th", { scope: "col" }, label),
            ),
          ),
        ),
        body,
      ),
      challenge.roadTest ? h("p", { class: "muted" }, "The examiner’s sheet determines road-test completion.") : null,
      status,
      h(
        "p",
        { class: "comparison-links" },
        h("a", { href: leaderboard.href }, "Find this drive on the leaderboard"),
        gallery.flatMap((link) => [" · ", link]),
      ),
    );
    this.resultsRequest?.abort();
    if (!report.config?.map_sha) {
      status.textContent = "This report has no map fingerprint for matching published drives.";
      return section;
    }
    const request = new AbortController();
    this.resultsRequest = request;
    fetchResultsCached(request.signal)
      .then((data) => {
        if (request.signal.aborted || !body.isConnected) return;
        let matched = 0;
        const theirs = [];
        for (const id of ["rules", "jev", "llm:claude-haiku-5-5"]) {
          const cell = compatibleChallengeDrive(data, id, report.config);
          const label = driverDisplayName(data, id);
          theirs.push({ label, pass: cell ? cell.pass : null });
          if (!cell) {
            body.append(row(label, "No matching published drive", null, "—", "—"));
            continue;
          }
          matched++;
          const counts = Object.entries(cell.incident_counts || {})
            .filter(([, value]) => value > 0)
            .map(([key, value]) => `${key.replaceAll("_", " ")}: ${value}`);
          const incidents =
            [...new Set([...cell.failures, ...counts])].join(" · ") ||
            (cell.incident_counts ? "None recorded" : "Incident counts unavailable");
          const theirScore =
            method && cell.comparison_score_inputs?.method === method
              ? driveScores(cell.comparison_score_inputs).score
              : null;
          const durationDelta =
            // (a drive that stopped short was not quicker)
            manualDuration !== null && Number.isFinite(cell.time_s) && report.status === "arrived"
              ? deltaTag(
                  manualDuration - cell.time_s,
                  " s",
                  false,
                  deltaWords(manualDuration - cell.time_s, "time", label),
                )
              : null;
          const scoreDelta =
            manualScore !== null && Number.isFinite(theirScore)
              ? deltaTag(manualScore - theirScore, "", true, deltaWords(manualScore - theirScore, "score", label))
              : null;
          body.append(
            row(label, cell.pass ? "Pass" : "Fail", cell.time_s, theirScore ?? "Unavailable", incidents, {
              durationDelta,
              scoreDelta,
              // (the model version and the date the row was published)
              note: runNote(data, id, publishedDrive(data, id, report.config)),
            }),
          );
        }
        const model = versusModel(
          data,
          report.config,
          {
            pass: reasons === null ? null : !reasons.length,
            time_s: manualDuration,
            score: manualScore,
            inputs: method ? manualInputs : null,
            reasons: reasons ?? [],
          },
          method,
        );
        headline.textContent = comparisonHeadline(reasons === null ? null : !reasons.length, theirs);
        headline.hidden = false;
        // (what differed most, on the fold's own line as well as at the top of it)
        const glance = versusGlance(model);
        if (glance) section.prepend(glance);
        if (this.versusHint) this.versusHint.textContent = versusLine(model) ?? headline.textContent;
        // (standings, the open track, the other published drivers, bars, score parts, copy and CSV)
        section.append(
          h(
            "details",
            { class: "comparison-more" },
            h("summary", {}, "Standings, other drivers and a copy to keep"),
            comparisonExtras(data, model, { title: challenge.title || challenge.id, slug: challenge.id }),
          ),
        );
        status.textContent = matched
          ? "Published rows use the guarded track. Deltas show your drive minus theirs. Scores here use measurements from the car’s path."
          : "No guarded results match this challenge version and map.";
      })
      .catch((err) => {
        if (request.signal.aborted || err?.name === "AbortError" || !status.isConnected) return;
        status.textContent = "Published comparisons could not be loaded.";
        if (this.versusHint) this.versusHint.textContent = "Their results could not be loaded.";
      })
      .finally(() => {
        if (this.resultsRequest === request) this.resultsRequest = null;
      });
    return section;
  }

  // Your speed beside a published replay's along the same route, for the few drives that have both (once, when
  // the comparison is opened: the replay is a download).
  async compareSpeeds(folded, report) {
    const id = incidentDrive(report.config, { at_s: 0 });
    const mine = this.drivenPath(report);
    if (!id || !mine || this.speedsRequest) return;
    const request = new AbortController();
    this.speedsRequest = request;
    try {
      const { route, frames } = await loadPublishedDrive(id, request.signal);
      const theirs = frames.map(({ ego }) => ({ x: ego.x, y: ego.y, kmh: ego.speed }));
      const difference = speedDifference(mine, theirs, route);
      // (over the table: under the scales, whichever of the two downloads came first)
      const table = folded.querySelector(".drive-comparison > h3");
      if (difference && table && !request.signal.aborted) table.before(speedChart(difference, "Jev"));
    } catch {
      // (the table says everything else: a replay that does not come leaves only its picture out)
    }
  }

  // The leaderboard narrowed to one challenge (results.html in the demo).
  leaderboardUrl(challenge) {
    const page = document.querySelector('meta[name="jev-demo"]') ? "results.html" : "results";
    const url = new URL(appUrl(page, { "challenges-query": challenge.id }));
    url.hash = "challenges-heading";
    return url.href;
  }

  replayIncident(report, incident, comparison) {
    // Revalidate when clicked: a new drive or replay branch can replace the recording.
    const index = this.getReplayTarget(report, incident);
    if (!this.onReplay || !Number.isInteger(index)) return false;
    // (closed first: closing gives the focus back to what had it before the report)
    this.dialog.close();
    this.onReplay(index, comparison);
    return true;
  }

  cancelIncidentComparison() {
    this.comparisonRequest?.abort();
    this.comparisonRequest = null;
  }

  cancelComparisons() {
    this.cancelIncidentComparison();
    this.speedsRequest?.abort();
    this.speedsRequest = null;
    this.resultsRequest?.abort();
    this.resultsRequest = null;
  }

  // `brief` leaves out what the examiner's slip has no room for.
  incidentRow(report, incident, brief = false) {
    const text = `${time(incident.at_s)} · ${incident.at_m} m · ${incident.message}`;
    const available = this.onReplay && Number.isInteger(this.getReplayTarget(report, incident));
    const row = h("li");
    const unavailable = () =>
      row.replaceChildren(
        text,
        h(
          "small",
          { class: "incident-replay-unavailable" },
          brief ? "no longer in the replay" : "This moment is no longer in the replay.",
        ),
      );
    if (available)
      row.append(
        h(
          "button",
          {
            class: "incident-replay",
            type: "button",
            onclick: () => {
              if (!this.replayIncident(report, incident)) unavailable();
            },
          },
          text,
          h("span", {}, brief ? "Replay" : "Rewind before event →"),
        ),
      );
    else unavailable();
    const challenge = challengeById(report.config?.challenge);
    const id =
      available &&
      challenge &&
      practiceEligible(challenge, report) &&
      challengeFailures(challenge, report).length &&
      incidentDrive(report.config, incident);
    if (id) {
      const compare = h("button", { class: "chip-button", type: "button" }, "Compare with Jev");
      compare.onclick = async () => {
        this.cancelIncidentComparison();
        const request = new AbortController();
        this.comparisonRequest = request;
        compare.disabled = true;
        compare.textContent = "Loading model replay…";
        try {
          const replay = await loadPublishedDrive(id, request.signal);
          if (
            !request.signal.aborted &&
            this.dialog.open &&
            row.isConnected &&
            !this.replayIncident(report, incident, { replay, incident })
          )
            unavailable();
        } catch {
          if (!request.signal.aborted) compare.textContent = "Model replay unavailable";
        } finally {
          compare.disabled = false;
          if (request.signal.aborted) compare.textContent = "Compare with Jev";
          if (this.comparisonRequest === request) this.comparisonRequest = null;
        }
      };
      row.append(compare);
    }
    return row;
  }

  // Your saved progress before a drive is recorded, so that its report can say what is new (main.js calls it
  // just before it saves the attempt).
  remember() {
    this.before = { records: readPractice().records, testRecords: readRoadTests().records };
  }

  show(report, saved = true, fromHistory = false) {
    this.cancelComparisons();
    const challenge = challengeById(report.config?.challenge);
    const before = fromHistory ? null : this.before;
    this.before = null;
    const progress = { records: readPractice().records, testRecords: readRoadTests().records };
    const { records } = progress;
    // (attempted before untried, one in the same city first: lab/practice.js nextChallenge)
    const next = challenge ? nextChallenge(CHALLENGES, challenge, records) : null;
    // (a road test, lab/road-tests.js, is marked on the examiner's sheet instead: ui/road-test.js)
    const roadTest = !!challenge?.roadTest;
    this.neighbours = fromHistory ? historyNeighbours(this.historyList ?? [], report) : null;
    // (this attempt beside your other saved ones at the same drive: lab/history-tools.js)
    const history = readHistory();
    const verdictOf = (r) => savedVerdict(r);
    const verdict = reportVerdict(challenge, report);
    const eligible = !!challenge && practiceEligible(challenge, report);
    const moment = keyMoment(challenge, report);
    const drives = [...CHALLENGES, ...COMPOUND_DRIVES];
    const licenceOf = (state) => licence({ drives, tests: ROAD_TESTS, ...state });
    const mine = licenceOf(progress);
    const change = before ? licenceChange(licenceOf(before), mine) : null;
    const news =
      before && eligible
        ? driveNews({
            report,
            roadTest,
            clean: verdict.result === "clean",
            before: (roadTest ? before.testRecords : before.records)[challenge.id] ?? null,
            change,
            run: cleanRun(history, challengeById, verdictOf),
            history,
            verdictOf,
          })
        : [];
    const incidentRow = (incident) => this.incidentRow(report, incident, true);
    const sheet = roadTest
      ? examinerSheet(challenge, report, incidentRow, {
          history,
          warmUps: roadTestWarmUps(challenge, CHALLENGES, records).map((c) => ({
            title: c.title,
            href: driveLink({ ...challengeConfig(c), drive: "manual" }),
          })),
        })
      : null;
    const problem = storageProblem(saved, report.practice);
    // (sections a report does not have are null: left out, not shown as "null")
    this.dialog.replaceChildren(
      ...[
        this.reportBar(fromHistory),
        // (a road test opens with its result slip, which has the verdict and the number on it)
        sheet ??
          reportTop({
            challenge,
            report,
            verdict,
            number: reportNumber(report),
            meta: [
              challenge ? null : report.map,
              report.driver === "manual" ? null : `Driven by ${driverName(report.driver)}`,
              parkingText(report.parking).replace(/^ · /, ""),
              report.modified ? "changed setup" : null,
              fromHistory ? startedText(report.started_at) : null,
            ],
          }),
        problem
          ? h(
              "p",
              { class: "report-storage", role: "status" },
              problem,
              " ",
              h("button", { type: "button", class: "button", onclick: () => this.export(report) }, "Export the report"),
            )
          : null,
        newsList(news),
        this.moment(challenge, report, moment),
        this.next(challenge, report, verdict, next, records),
        challenge ? licencePanel(mine, { heading: "h3", moved: change?.moved.map((skill) => skill.id) }) : null,
        this.details(challenge, report, { history, verdictOf, saved, eligible }),
      ].filter(Boolean),
    );
    this.open();
    // (the verdict is what a screen reader should read first, and no key pressed at the finish acts on a button)
    this.dialog.querySelector(".challenge-verdict").focus({ preventScroll: true });
    this.dialog.scrollTop = 0;
  }

  // Where the report is in the list it was opened from, and the way out.
  reportBar(fromHistory) {
    const place = fromHistory ? this.neighbours : null;
    const step = (target, label, icon) =>
      h(
        "button",
        {
          class: "icon-button report-neighbour",
          type: "button",
          disabled: !target,
          "aria-label": label,
          onclick: () => target && this.show(target, true, true),
        },
        driveIcon(icon),
      );
    return h(
      "div",
      { class: "dialog-header report-bar" },
      fromHistory
        ? h("button", { class: "button quiet", type: "button", onclick: () => this.showHistory() }, "← Your drives")
        : h("span", { class: "label" }, "Drive report"),
      place?.position
        ? h(
            "span",
            { class: "report-steps" },
            step(place.previous, "Previous drive in the list", "back"),
            h("span", { class: "muted report-position" }, `${place.position} of ${this.historyList.length}`),
            step(place.next, "Next drive in the list", "arrow"),
          )
        : null,
      h(
        "button",
        {
          type: "button",
          class: "icon-button report-close",
          "aria-label": "Close report",
          onclick: () => this.dialog.close(),
        },
        driveIcon("close"),
      ),
    );
  }

  // The moment that mattered: drawn from this session's recording, else the challenge's own picture.
  moment(challenge, report, moment) {
    if (!moment) return null;
    const drawn = this.drawMoment(report, moment);
    // (a clean drive has no event of its own: its recorded situation is what can be watched again)
    const event = moment.incident ?? (Number.isFinite(drawn?.at_s) ? { at_s: drawn.at_s } : undefined);
    const replayable = this.onReplay && Number.isInteger(this.getReplayTarget(report, event));
    const block = momentBlock({
      challenge,
      moment,
      picture: drawn?.url ?? (challenge && !challenge.roadTest ? challengeArtUrl(challenge) : null),
      fromRecording: !!drawn,
      whole: !!drawn?.whole,
      onReplay: replayable
        ? () => {
            if (!this.replayIncident(report, event))
              block
                .querySelector(".report-replay")
                .replaceWith(
                  h(
                    "p",
                    { class: "muted report-no-replay" },
                    "The recording of this drive is gone, so it cannot be replayed.",
                  ),
                );
          }
        : null,
    });
    return block;
  }

  // One thing to do next, and the other choice kept quiet beside it.
  next(challenge, report, verdict, next, records) {
    const manual = (drive) => driveLink({ ...challengeConfig(drive), drive: "manual" });
    const quiet = (href, text, title = null) => h("a", { class: "button quiet report-next-other", href, title }, text);
    if (!challenge) {
      const back = comeBack(CHALLENGES, records);
      return nextStep({
        label: "Choose your next drive",
        reason: "Another street, another city or another hour",
        onclick: () => {
          this.dialog.close();
          this.onNewDrive();
        },
        other: back
          ? quiet(manual(back.drive), `${back.unfinished ? "Continue" : "Practise next"}: ${back.drive.title}`)
          : null,
      });
    }
    const again = report.driver === "manual" ? "Drive it again" : "Drive it yourself";
    const skills = next
      ? driveSkills(next)
          .map((id) => SKILLS.find((skill) => skill.id === id).name.toLowerCase())
          .join(" and ")
      : "";
    const onward = next && { label: `Practise next: ${next.title}`, title: nextReason(next, challenge, records) };
    if (verdict.result === "clean" && report.driver === "manual" && next)
      return nextStep({
        ...onward,
        drive: next,
        href: manual(next),
        reason: `${placeText(next)} · ${skills}`,
        other: quiet(manual(challenge), again),
      });
    return nextStep({
      label: again,
      drive: challenge,
      href: manual(challenge),
      reason: "The same street, traffic and weather",
      other: onward ? quiet(manual(next), onward.label, onward.title) : null,
    });
  }

  // Everything else, folded away with the one line worth knowing beside each name.
  details(challenge, report, { history, verdictOf, saved, eligible }) {
    const roadTest = !!challenge?.roadTest;
    const earlier = previousAttempt(history, report);
    const tally = incidentTallyText(incidentTally(report));
    const besides = [
      previousAttemptText(earlier),
      bestAttemptText(bestAttemptChange(history, report)),
      categoryChangesText(categoryChanges(report, earlier?.report)),
      quickestCleanText(quickestClean(history, report, verdictOf)),
      driveRecordText(driveRecord(history, report, verdictOf)),
    ];
    const events = report.incidents.length;
    return h(
      "div",
      { class: "report-details" },
      fold(
        "What happened",
        events ? `${events} recorded event${events === 1 ? "" : "s"}` : "No events recorded",
        { class: "report-happened" },
        challenge && !roadTest ? this.debrief(challenge, report) : null,
        // (the events by kind, most frequent first, and the list as CSV)
        tally ? h("p", { class: "muted report-tally" }, tally) : null,
        h(
          "ol",
          { class: "report-events" },
          report.incidents.map((i) => this.incidentRow(report, i)),
        ),
        events
          ? h(
              "button",
              {
                type: "button",
                class: "button report-events-csv",
                onclick: () =>
                  downloadCsv(
                    exportFilename(report, "csv", "jev-events"),
                    INCIDENT_CSV_HEADERS,
                    incidentCsvRows(report),
                  ),
              },
              "Export events CSV",
            )
          : null,
        challenge
          ? h(
              "p",
              { class: "challenge-practice-note" },
              roadTest ? roadTestNote(challenge, report) : practiceReportNote(report.practice),
            )
          : null,
      ),
      fold(
        "How you drove",
        [kmText(report.distance_m), clockText(report.elapsed_s), peakText(report.max_kmh)].join(" · "),
        { class: "report-how" },
        h("div", { class: "report-categories" }, this.categoryBars(report)),
        ...besides.map((text, i) =>
          text ? h("p", { class: `muted ${i ? "report-besides" : "report-previous"}` }, text) : null,
        ),
        h("h3", {}, "For your next drive"),
        h(
          "ul",
          { class: "report-tips" },
          report.tips.map((t) => h("li", {}, t)),
        ),
        // (an AI drive's decisions: the model's own, answered locally, or Rules after a fallback, main.js)
        decidedByText(report) ? h("p", { class: "muted report-decided" }, `Decisions: ${decidedByText(report)}`) : null,
        h(
          "p",
          { class: "score-explanation" },
          `Score = 40% safety + 30% road rules + 20% smoothness + 10% control. Collisions cap the score at 59; red lights and failures to yield at 69. Waiting at lights carries no penalty. Simulation coaching model v1.${report.branched ? " This drive includes a replay takeover." : ""}`,
        ),
      ),
      eligible
        ? fold(
            "You against the AI drivers",
            (this.versusHint = h("span", {}, "The same drive, the same conditions")),
            {
              class: "report-versus",
              ontoggle: (event) => event.currentTarget.open && this.compareSpeeds(event.currentTarget, report),
            },
            this.comparison(challenge, report),
          )
        : challenge
          ? // (a drive that is not your unchanged manual attempt has no comparison: say so, with the way on)
            h(
              "p",
              { class: "muted comparison-unavailable" },
              "You are compared with the AI drivers when you drive a challenge yourself, unchanged. ",
              h("a", { href: this.leaderboardUrl(challenge) }, "See how the published drivers did on this drive"),
              ".",
            )
          : null,
      fold(
        "Notes, comparing and sharing",
        saved ? "Saved on this device" : "Not saved",
        { class: "report-keep" },
        // (beside any other saved drive of this one, and your own note on it)
        attemptPicker(report, history, verdictOf),
        challenge ? noteEditor(challenge) : null,
        this.shareActions(challenge, report, verdictOf),
      ),
    );
  }

  shareActions(challenge, report, verdictOf) {
    const action = (label, onclick, attrs = {}) =>
      h("button", { type: "button", class: "button", onclick, ...attrs }, label);
    return h(
      "div",
      { class: "report-share" },
      action("Save score card", () =>
        this.share(
          () => exportDriveCard(report, report.config, verdictOf(report)),
          "Image saved. Share it with your challenge link.",
        ),
      ),
      report.config
        ? action(challenge ? "Copy challenge link" : "Copy setup link", () =>
            this.share(
              () => copyDriveLink(report.config),
              "Link copied. It recreates the setup, not the recorded drive.",
            ),
          )
        : null,
      action("Copy summary", () =>
        this.share(async () => {
          if (!(await copyText(reportSummary(report, verdictOf(report)))))
            throw new Error("Could not copy the summary.");
        }, "Summary copied."),
      ),
      action("Export JSON", () => this.export(report), { id: "export-drive" }),
      this.onReplay && Number.isInteger(this.getReplayTarget(report))
        ? action("Review replay", () => this.replayIncident(report))
        : null,
      challenge && report.driver !== "rules"
        ? h("a", { class: "button", href: driveLink({ ...report.config, drive: "rules" }) }, "Watch Rules drive it")
        : null,
      (this.shareStatus = h("p", { class: "report-share-status", role: "status" })),
    );
  }

  showHistory() {
    this.cancelComparisons();
    this.neighbours = null;
    showDriveHistory(this, savedVerdict);
    this.open();
  }

  open() {
    if (!this.dialog.open) {
      this.onOpen();
      this.dialog.showModal();
    }
  }

  export(report) {
    downloadJson(exportFilename(report, "json", "jev-report"), report);
  }
  async share(action, success) {
    try {
      await action();
      this.shareStatus.textContent = success;
    } catch (error) {
      this.shareStatus.replaceChildren(
        error.message,
        error.link
          ? h("input", {
              value: error.link,
              readonly: true,
              "aria-label": "Challenge link",
              style: { width: "100%", marginTop: "8px" },
              onfocus: (ev) => ev.target.select(),
            })
          : null,
      );
    }
  }
}
