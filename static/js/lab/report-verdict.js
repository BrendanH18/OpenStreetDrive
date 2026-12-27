// What the drive report opens with (ui/drive-report.js): one verdict, one number, what is new since the drive
// before, and what to do next. The verdict is the challenge's own audit or the examiner's sheet and the number
// the coaching score or the demerits already in the report: nothing is judged or scored again here.
import { plural } from "../spelling.js";
import { readHistoryState } from "../sim/drive-score.js";
import { bestAttemptChange, clockText, quickestClean } from "./history-tools.js";
import { cleanArrival } from "./drive-history.js";
import { routeShare } from "./debrief.js";
import { examine } from "./examiner.js";
import { challengeFailures } from "./practice.js";

// { result, title, line }. `result` is "clean", "failed", "done" for a free drive (which has nothing to pass) or
// "unavailable".
export function reportVerdict(challenge, report) {
  if (challenge?.roadTest) {
    const sheet = examine(challenge, report);
    if (!sheet.available) return { result: "unavailable", title: "Result unavailable" };
    return { result: sheet.pass ? "clean" : "failed", title: sheet.pass ? "Pass" : "Fail" };
  }
  if (challenge) {
    const reasons = challengeFailures(challenge, report);
    if (reasons === null) return { result: "unavailable", title: "Completion unavailable" };
    const clean = cleanArrival(report, !reasons.length);
    return { result: clean ? "clean" : "failed", title: clean ? "Clean arrival" : "Not clean yet" };
  }
  const events = (report.incidents ?? []).filter((i) => i.type !== "parking").length;
  if (report.status === "error") return { result: "unavailable", title: "The simulator stopped" };
  if (report.status === "arrived" && !events) return { result: "clean", title: "Clean drive" };
  return { result: "done", title: report.status === "arrived" ? "You arrived" : "Drive finished" };
}

// { value, unit, note }: the coaching score, or how much of the route a drive too short for one covered. A road
// test's number is on its result slip (ui/road-test.js).
export function reportNumber(report) {
  if (report.qualified) return { value: String(report.score), unit: "out of 100", note: `Grade ${report.grade}` };
  const share = routeShare(report);
  return share === null ? null : { value: `${share}%`, unit: "of the way there" };
}

// What this drive changed, most important first, as { icon, text }. `before` is your saved record of the
// challenge or road test from before this drive (or null), `change` lab/licence.js licenceChange, `run` cleanRun.
export function driveNews({
  report,
  roadTest = false,
  clean,
  before = null,
  change = null,
  run = 0,
  history = [],
  verdictOf,
}) {
  const news = [];
  const add = (icon, text) => news.push({ icon, text });
  if (change?.stage)
    add(
      "arrived",
      change.stage === "Full licence" ? "You have your full licence" : `You are now a ${change.stage.toLowerCase()}`,
    );
  for (const skill of change?.finished ?? []) add("arrived", `${skill.name} shown on your licence`);
  if (!clean) return news;
  if (roadTest) {
    if (!before?.passes) add("star", "Your first pass of this test");
    if (run > 1) add("flag", `${run} clean drives in a row`);
    return news;
  }
  const best = bestAttemptChange(history, report);
  if (!before?.completed) add("star", "Your first clean arrival here");
  else if (report.qualified && Number.isFinite(before.best_score) && report.score > before.best_score)
    add("star", `New best, ${plural(report.score - before.best_score, "point")} above ${before.best_score}`);
  else if (best?.diff === 0) add("star", `Level with your best, ${best.best.score}`);
  const quickest = quickestClean(history, report, verdictOf);
  if (quickest?.current) add("timer", `Your quickest clean arrival, ${clockText(quickest.elapsed_s)}`);
  if (run > 1) add("flag", `${run} clean drives in a row`);
  return news;
}

// Why the report could not be saved, in plain words. `saved` is whether the report itself was written, and
// `practice` what lab/practice.js says of the attempt.
export function storageProblem(saved, practice, storage) {
  if (saved && practice?.saved !== false) return null;
  const { available, blocked } = readHistoryState(storage);
  const why = blocked
    ? "This browser is not letting the game save anything"
    : !saved && !available
      ? "The saved drive history could not be read"
      : "This browser’s storage is full";
  const lost = saved
    ? "your progress was"
    : practice?.saved === false
      ? "this drive and your progress were"
      : "this drive was";
  return `${why}, so ${lost} not kept. Export the report if you want it.`;
}
