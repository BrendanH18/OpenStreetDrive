// The parts of the drive report a player reads first (ui/drive-report.js): the verdict and its one number, the
// moment that mattered with a button that replays it, what is new, and the one thing to do next. The words
// come from lab/report-verdict.js and lab/key-moment.js.
import { h } from "../common.js";
import { driveIcon } from "./drive-icons.js";
import { challengeArtUrl } from "./challenge-art.js";
import { conditionIcons, placeText } from "./drive-card.js";
import { starRow } from "./licence.js";
import { nextStarText, starsFor } from "../lab/licence.js";
import { momentTime } from "../lab/key-moment.js";

// `verdict` and `number` are lab/report-verdict.js's; `meta` the lines under the drive's name.
export function reportTop({ challenge, report, verdict, number, meta }) {
  const clean = verdict.result === "clean";
  const starred = challenge && !challenge.roadTest && verdict.result !== "unavailable";
  const more = starred ? nextStarText(clean, report.qualified ? report.score : null) : null;
  return h(
    "header",
    { class: "report-top", "data-result": verdict.result },
    h(
      "div",
      { class: "report-verdict" },
      h("p", { class: "report-drive" }, report.title),
      h("h2", { class: "challenge-verdict", tabindex: -1 }, verdict.title),
      starred
        ? h("p", { class: "report-stars" }, starRow(starsFor(clean, report.qualified ? report.score : null)), more)
        : null,
      h(
        "p",
        { class: "report-meta muted" },
        challenge ? conditionIcons(challenge) : null,
        h("span", {}, [challenge ? placeText(challenge) : null, ...meta].filter(Boolean).join(" · ")),
      ),
    ),
    number
      ? h(
          "p",
          { class: "report-number" },
          h("strong", {}, number.value),
          h("span", {}, number.unit, number.note ? h("b", {}, number.note) : null),
        )
      : null,
  );
}

const TITLES = {
  fail: "What went wrong",
  note: "The moment to look at",
  end: "Where it ended",
  clean: "What it came down to",
};

// `picture` is an image address or null, `onReplay` rewinds to the moment (null when the recording is gone).
// `whole` says that it shows the last planned route instead of one moment.
export function momentBlock({ challenge, moment, picture, fromRecording = false, whole = false, onReplay }) {
  const time = momentTime(moment);
  const words = [moment?.text, moment?.advice].filter(Boolean);
  // (a road test's marks are all on its slip: with nothing to see or replay there is nothing to add)
  if (!picture && !onReplay && (challenge?.roadTest || (!words.length && !moment?.title))) return null;
  const lost = !onReplay && moment?.incident;
  return h(
    "section",
    { class: "report-moment", "aria-label": "The moment that mattered most", "data-kind": moment?.kind ?? "clean" },
    picture
      ? h(
          "figure",
          { class: "report-picture" },
          h("img", { src: picture, width: 640, height: 360, alt: "", decoding: "async" }),
          whole
            ? h("figcaption", {}, moment?.incident ? "Last planned route · Approximate marks" : "Last planned route")
            : fromRecording && moment?.kind !== "clean" && time
              ? h("figcaption", {}, `${time} into the drive, seen from above`)
              : null,
        )
      : null,
    h(
      "div",
      { class: "report-words" },
      h(
        "p",
        { class: "report-kicker" },
        moment?.kind === "clean" && !challenge ? "Your route" : TITLES[moment?.kind ?? "clean"],
      ),
      moment?.kind === "clean"
        ? null
        : h("h3", {}, time ? h("span", { class: "report-time" }, time) : null, moment?.title),
      moment?.text ? h("p", {}, moment.text) : null,
      moment?.advice ? h("p", { class: "report-advice" }, h("b", {}, "Next time"), " ", moment.advice) : null,
      onReplay
        ? h(
            "button",
            { type: "button", class: "button report-replay", onclick: onReplay },
            driveIcon("play"),
            "Watch it again",
          )
        : null,
      lost
        ? h(
            "p",
            { class: "muted report-no-replay" },
            "Only the last two minutes of your latest drive can be replayed, and this is not in them.",
          )
        : null,
    ),
  );
}

export const newsList = (news) =>
  news.length
    ? h(
        "ul",
        { class: "report-news", "aria-label": "New with this drive" },
        news.map(({ icon, text }) => h("li", {}, driveIcon(icon), text)),
      )
    : null;

// The one thing to do next: a link that starts `drive`, or a button. `reason` is its second line; `other` is the
// quieter choice beside it.
export function nextStep({
  label,
  drive = null,
  href = null,
  title = null,
  reason = null,
  onclick = null,
  other = null,
}) {
  const inside = [
    drive ? h("img", { src: challengeArtUrl(drive), width: 320, height: 180, alt: "" }) : null,
    h("span", { class: "report-next-words" }, h("strong", {}, label), reason ? h("span", {}, reason) : null),
    driveIcon(href ? "play" : "arrow"),
  ];
  return h(
    "nav",
    { class: "report-next", "aria-label": "What to do next" },
    href
      ? h("a", { class: "button primary report-next-main", href, title }, inside)
      : h("button", { type: "button", class: "button primary report-next-main", title, onclick }, inside),
    other,
  );
}

// A folded part of the report: its name, and beside it the one line worth knowing without opening it.
export function fold(name, hint, attrs, ...children) {
  return h(
    "details",
    { ...attrs, class: `report-fold${attrs?.class ? ` ${attrs.class}` : ""}` },
    h("summary", {}, h("span", {}, name), h("span", { class: "report-fold-hint" }, hint), driveIcon("down")),
    h("div", { class: "report-fold-body" }, children),
  );
}
