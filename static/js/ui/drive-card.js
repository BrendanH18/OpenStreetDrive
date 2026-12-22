// How the library shows one drive: its place and conditions in words and icons, your result and the
// published drivers' results at a glance, and the card with its picture (ui/challenge-art.js).
import { h } from "../common.js";
import { driveIcon } from "./drive-icons.js";
import { ART_HEIGHT, ART_WIDTH, challengeArtUrl, isNight } from "./challenge-art.js";
import {
  challengeCity,
  challengeNeighbourhood,
  practiceStatus,
  roadTestRecord,
  roadTestStatus,
} from "../lab/practice.js";
import { recordStars } from "../lab/licence.js";
import { starRow } from "./licence.js";
import { failedByText, publishedTally, publishedTallyText } from "../lab/versus-set.js";

const capital = (text) => text[0].toUpperCase() + text.slice(1);

// "night" as it is, "18:15" as "6:15 p.m."
export function timeText(time) {
  const clock = /^(\d\d?):(\d\d)$/.exec(time ?? "");
  if (!clock) return time === "golden" ? "golden hour" : (time ?? "");
  const hour = Number(clock[1]);
  return `${hour % 12 || 12}${clock[2] === "00" ? "" : `:${clock[2]}`} ${hour < 12 ? "a.m." : "p.m."}`;
}
// "Rain · Golden hour": the weather and time of day of a drive.
export const conditionsText = ({ weather, time }) => [weather, timeText(time)].filter(Boolean).map(capital).join(" · ");

export function placeText(drive) {
  const city = challengeCity(drive),
    name = challengeNeighbourhood(drive);
  return name.toLowerCase() === city.toLowerCase() ? city : `${name}, ${city}`;
}

const WEATHER_ICONS = { rain: "rain", snow: "snow", fog: "fog" };
const timeIcon = (time) =>
  isNight(time) ? "moon" : time === "dawn" || time === "golden" || time === "18:15" ? "dawn" : "sun";

// A sun for a dry day, else the weather, and the time of day when it is not plain daylight. The words are for
// assistive technology and the tooltip.
export function conditionIcons(drive) {
  const words = conditionsText(drive),
    weather = WEATHER_ICONS[drive.weather],
    time = timeIcon(drive.time);
  return h(
    "span",
    { class: "drive-conditions", title: words },
    weather && driveIcon(weather),
    weather && time === "sun" ? null : driveIcon(time),
    h("span", { class: "sr-only" }, words),
  );
}

// Your standing on a drive: { status, text } with the best clean score, or the road test's best sheet.
export function yourResult(drive, records, testRecords) {
  if (drive.roadTest) {
    const status = roadTestStatus(drive, testRecords),
      record = roadTestRecord(drive, testRecords);
    if (!record) return { status, text: "Untried" };
    return {
      status: status === "passed" ? "completed" : status,
      text: `${record.passes} of ${record.attempts} passed`,
    };
  }
  const status = practiceStatus(drive, records);
  const best = status === "completed" ? records[drive.id].best_score : null;
  if (status === "untried") return { status, text: "Untried" };
  return { status, text: status === "attempted" ? "Not clean yet" : best == null ? "Clean" : `Clean ${best}` };
}

// The published drivers as a row of marks: a dot for a pass, a cross for a fail. A drive that a published
// model failed on any track (`lost`, lab/results.js modelFailures) says that you can beat it instead.
export function publishedMarks(cells, lost = null) {
  if (lost)
    return h(
      "span",
      { class: "drive-published beat-ai-badge", title: lost },
      h("i", { class: "mark fail", "aria-hidden": "true" }),
      "Beat the AI",
    );
  const tally = publishedTally(cells);
  if (!tally) return null;
  const failed = failedByText(cells);
  return h(
    "span",
    { class: "drive-published", title: failed ?? publishedTallyText(tally) },
    h("span", { "aria-hidden": "true" }, "AI"),
    cells.map((cell) => h("i", { class: cell.pass ? "mark pass" : "mark fail", "aria-hidden": "true" })),
    h("span", { class: "sr-only" }, failed ? `${publishedTallyText(tally)}. ${failed}.` : publishedTallyText(tally)),
  );
}

export const drivePicture = (drive, lazy = false) =>
  h("img", {
    class: "drive-picture",
    src: challengeArtUrl(drive),
    width: ART_WIDTH,
    height: ART_HEIGHT,
    alt: "",
    decoding: "async",
    loading: lazy ? "lazy" : null,
  });

// The attribute that names a drive on its card, by its kind.
export const driveKey = (drive) =>
  drive.roadTest ? "data-road-test" : drive.compound ? "data-compound-drive" : "data-challenge";

// The stars of a clean challenge (lab/licence.js), a tick for a passed road test, or that you have tried it.
const badge = (drive, status, records) =>
  status === "completed" && !drive.roadTest
    ? h("span", { class: "drive-badge drive-stars" }, starRow(recordStars(drive, records)))
    : h("span", { class: "drive-badge" }, driveIcon(status === "completed" ? "arrived" : "return"));

// `href` drives it at once (a new tab, or a copied link); a plain press goes to `onOpen` instead.
export function driveCard(
  drive,
  { href, records = {}, testRecords = {}, verdicts = new Map(), lost = null, outdated = false, onOpen },
) {
  const you = yourResult(drive, records, testRecords);
  return h(
    "a",
    {
      class: "drive-tile",
      [driveKey(drive)]: drive.id,
      "data-status": you.status,
      href,
      onclick: (event) => {
        if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        onOpen(drive);
      },
    },
    h(
      "span",
      { class: "drive-art" },
      drivePicture(drive, true),
      you.status === "untried" ? null : badge(drive, you.status, records),
    ),
    h("h3", {}, drive.title),
    h("span", { class: "drive-meta" }, conditionIcons(drive), h("span", {}, challengeCity(drive))),
    h(
      "span",
      { class: "drive-results" },
      h(
        "span",
        {
          class: "drive-you",
          title: outdated ? "This drive changed since your last attempt, so that attempt no longer counts." : null,
        },
        outdated ? "Updated" : you.text,
      ),
      publishedMarks(verdicts.get(drive.id), lost),
    ),
  );
}
