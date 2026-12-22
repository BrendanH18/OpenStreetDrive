// The title screen (ui/lab.js): the game's name over the live street, the ways in, and the line of cities.
import { appUrl, h } from "../common.js";
import { driveIcon } from "./drive-icons.js";
import { challengeArtUrl } from "./challenge-art.js";
import { conditionsText, placeText } from "./drive-card.js";
import { CHALLENGES, COMPOUND_DRIVES, challengeConfig } from "../lab/challenges.js";
import { ROAD_TESTS } from "../lab/road-tests.js";
import {
  PLACES,
  lastTriedText,
  libraryProgress,
  practiceStatus,
  readPractice,
  readRoadTests,
} from "../lab/practice.js";
import { resumeChallenge } from "../lab/practice-stats.js";
import { licence } from "../lab/licence.js";
import { driveLink } from "../lab/share.js";

// What a returning player presses first: the challenge they left unfinished, else the next one to try.
// Null for somebody who has not tried one, and once every one is clean.
export function comeBack(challenges, records) {
  const progress = libraryProgress(challenges, records);
  if (progress.untried === progress.total) return null;
  const unfinished = resumeChallenge(challenges, records);
  const drive = unfinished ?? challenges.find((c) => practiceStatus(c, records) === "untried");
  return drive ? { drive, unfinished: !!unfinished, progress } : null;
}

// The address of the same page in another city, keeping what the address says about the drive's
// conditions and the device but nothing that belongs to the city being left.
export function cityUrl(id, address = globalThis.location?.href) {
  const url = new URL(address);
  for (const key of ["bbox", "replay", "showcase", "challenge", "drive", "explore", "trip", "check"])
    url.searchParams.delete(key);
  url.searchParams.set("map", id);
  url.hash = "";
  return url.href;
}

// One way in: an icon, its name and what it does. While the street is being built ui/lab.js writes that it is
// waiting in place of the last line.
const wayIn = (id, icon, title, copy, onclick) =>
  h(
    "button",
    { class: "title-way", type: "button", "data-way": id, onclick },
    driveIcon(icon),
    h("span", {}, h("strong", {}, title), h("span", {}, copy)),
    driveIcon("arrow"),
  );

export function titleScreen(lab) {
  const { records } = readPractice();
  const back = comeBack(CHALLENGES, records);
  const place = lab.city.label || lab.city.city || "Canada";
  const crossing = (label, weather, time) => {
    const params = new URLSearchParams({ showcase: "crossing", weather, time });
    const current = new URLSearchParams(location.search);
    for (const key of ["quality", "touch"]) if (current.has(key)) params.set(key, current.get(key));
    return h(
      "a",
      { href: appUrl("", params), "aria-label": `${label} on West 8th, watch the crossing` },
      driveIcon(weather === "rain" ? "rain" : "sun"),
      label,
    );
  };
  return h(
    "section",
    { class: "lab-view title-view", "aria-labelledby": "title-name" },
    h(
      "div",
      { class: "title-main" },
      h("h1", { id: "title-name", class: "title-name" }, "OpenStreetDrive"),
      // (somebody coming back knows what it is)
      !back &&
        h(
          "p",
          { class: "title-tagline" },
          `Real streets in ${new Set(PLACES.map((p) => p.city)).size} Canadian cities. Drive them well, or watch an AI try.`,
        ),
      lab.notice &&
        h(
          "div",
          { class: "title-notice", role: "alert" },
          h("strong", {}, lab.notice.title),
          h("span", {}, lab.notice.text),
          h("button", { type: "button", class: "button", onclick: lab.notice.retry }, "Try again"),
        ),
      back && continueCard(back),
      h(
        "div",
        { class: "title-ways", "data-first": String(!back) },
        wayIn("drive", "wheel", "Drive", "A local route at golden hour", (event) =>
          lab.onStreet(event.currentTarget, () => lab.scenic("manual")),
        ),
        wayIn(
          "challenges",
          "flag",
          "Take a challenge",
          `${CHALLENGES.length} situations and ${ROAD_TESTS.length} road tests`,
          () => lab.challenges(),
        ),
        wayIn("watch", "autopilot", "Watch an AI drive", "Follow it, rewind it, take over", (event) =>
          lab.onStreet(event.currentTarget, () => lab.scenic("rules")),
        ),
      ),
      h(
        "p",
        { class: "title-crossing", role: "group", "aria-labelledby": "crossing-title" },
        h("span", { id: "crossing-title" }, "The crossing on West 8th"),
        crossing("Afternoon", "dry", "afternoon"),
        crossing("Rain at night", "rain", "night"),
      ),
      !lab.ready && h("p", { class: "lab-waiting sr-only", role: "status" }),
    ),
    h(
      "div",
      { class: "title-foot" },
      cities(lab, place),
      h(
        "div",
        { class: "lab-footer" },
        h(
          "span",
          {},
          lab.demo
            ? "Public demo · Rules runs in your browser, no key needed"
            : [
                h("span", { class: "by-key" }, "Press ? on the street for the controls"),
                h("span", { class: "by-touch" }, "The street's menu has help with the controls"),
              ],
        ),
        h(
          "span",
          { class: "lab-footer-links" },
          lab.resultsLink(),
          h(
            "a",
            { href: "https://github.com/BrendanH18/OpenStreetDrive", target: "_blank", rel: "noopener" },
            "GitHub ↗",
          ),
          h(
            "a",
            { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener" },
            "© OpenStreetMap contributors",
          ),
        ),
      ),
    ),
    lab.streetButton(),
  );
}

function continueCard({ drive, unfinished, progress }) {
  const { records } = readPractice();
  const tried = unfinished ? lastTriedText(records[drive.id]?.last_at) : null;
  // (your licence so far: the Practice tab has it in full, ui/licence.js)
  const { name, shown, skills } = licence({
    drives: [...CHALLENGES, ...COMPOUND_DRIVES],
    tests: ROAD_TESTS,
    records,
    testRecords: readRoadTests().records,
  });
  return h(
    "a",
    {
      class: "title-continue",
      "data-way": "continue",
      "data-challenge": drive.id,
      href: driveLink({ ...challengeConfig(drive), drive: "manual" }),
    },
    h("img", { src: challengeArtUrl(drive), width: 320, height: 180, alt: "" }),
    h(
      "span",
      { class: "title-continue-text" },
      h("span", {}, unfinished ? "Continue" : "Practise next"),
      h("strong", {}, drive.title),
      h("span", {}, tried ?? `${placeText(drive)} · ${conditionsText(drive)}`),
    ),
    driveIcon("play"),
    h(
      "span",
      { class: "title-progress" },
      h("i", { style: `transform: scaleX(${(progress.completed / progress.total).toFixed(3)})` }),
      h("span", {}, `${progress.completed} of ${progress.total} challenges clean`),
      h("span", {}, `${name} · ${shown} of ${skills.length} skills`),
    ),
  );
}

// Every neighbourhood on one line, west to east, with the one outside marked. One press goes there.
function cities(lab, place) {
  const stops = PLACES.map(({ id, city, name }) =>
    h(
      "li",
      {},
      h(
        "a",
        {
          href: cityUrl(id),
          "data-city": id,
          "aria-current": id === lab.city.id ? "true" : null,
          onclick: (event) => {
            if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            event.stopPropagation();
            lab.goToCity(id, event.currentTarget);
          },
        },
        h("i", { "aria-hidden": "true" }),
        h("strong", {}, city),
        h("span", {}, name),
      ),
    ),
  );
  const line = h(
    "ol",
    {
      onkeydown: (event) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
        const links = [...line.querySelectorAll("a")];
        const next = links[links.indexOf(event.target.closest("a")) + step];
        if (!next) return;
        event.preventDefault();
        next.focus();
      },
    },
    stops,
  );
  return h(
    "nav",
    { class: "title-cities", "aria-label": "Choose a city" },
    h(
      "p",
      { class: "title-place" },
      driveIcon("pin"),
      h("strong", {}, place),
      h(
        "button",
        {
          type: "button",
          class: "button quiet",
          "aria-haspopup": "dialog",
          onclick: (event) => lab.onStreet(event.currentTarget, () => lab.explore()),
        },
        "Explore cities",
      ),
    ),
    line,
  );
}
