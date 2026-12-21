// The top of the leaderboard (ui/results.js): who drives best, every drive side by side, and the drives
// that caught drivers out, to watch or to try. The numbers are lab/results-standing.js's.
import { appUrl, h } from "../common.js";
import { moneyText } from "../lab/results.js";
import {
  STANDING_TRACKS,
  failedRunsText,
  reasonText,
  spreadText,
  standing,
  standingAnswer,
  standingTracks,
  troubleDrives,
} from "../lab/results-standing.js";
import { driveStrip, readStrips, stripLegend } from "./drive-strip.js";

const TRACK_TEXT = {
  open: "The driver may pick a move that breaks a road rule, and has to live with it.",
  challenges: "A safety filter takes away every move that breaks a road rule before the driver chooses.",
};
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const andList = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

function measure(label, value, note, bar = null) {
  return h(
    "div",
    { class: "standing-measure" },
    h("dt", {}, label),
    h(
      "dd",
      {},
      h("span", { class: "measure-value" }, value),
      note ? h("small", {}, note) : null,
      bar === null
        ? null
        : h(
            "span",
            { class: `measure-bar${bar.warn ? " warn" : ""}`, "aria-hidden": "true" },
            bar.share > 0 ? h("span", { style: { width: `${(100 * bar.share).toFixed(1)}%` } }) : null,
          ),
    ),
  );
}

function runLabel(driver, run, index, open) {
  const failed = run.total - run.passed;
  const flagged = run.marks.filter((mark) => mark?.flags).length;
  return `${driver.name}${driver.runs.length > 1 ? `, run ${index + 1}` : ""}: ${run.passed} of ${run.total} drives passed${
    failed ? `, ${failed} failed` : ""
  }${open && run.flagged !== null ? `, ${plural(run.flagged, "flagged choice")} in ${plural(flagged, "drive")}` : ""}.`;
}

function driverRow(driver, { open, mostFlags, mostCost, openDriver }) {
  const repeats = driver.runs.length;
  const each = (key, format = String) => (repeats > 1 ? andList(driver.runs.map((run) => format(run[key]))) : null);
  return h(
    "li",
    { class: "standing-driver" },
    h(
      "div",
      { class: "standing-name" },
      h(
        "h3",
        {},
        h(
          "button",
          {
            type: "button",
            class: "driver-card-link",
            title: "Every published run of this driver",
            onclick: () => openDriver(driver.id),
          },
          driver.name,
        ),
      ),
      h("small", {}, driver.kindText),
    ),
    h(
      "div",
      { class: "standing-strips" },
      driver.runs.map((run, index) => driveStrip(run.marks, runLabel(driver, run, index, open))),
    ),
    h(
      "dl",
      { class: "standing-measures" },
      measure(
        "Drives passed",
        spreadText(driver.passed),
        `of ${driver.total}${repeats > 1 ? `, in ${repeats} runs` : ""}`,
      ),
      open
        ? measure(
            "Rule-breaking choices",
            driver.flagged ? String(Math.round(driver.flagged.mean)) : "Unmeasured",
            driver.flagged && repeats > 1 ? `a run (${each("flagged")})` : null,
            driver.flagged ? { share: mostFlags ? driver.flagged.mean / mostFlags : 0, warn: true } : null,
          )
        : null,
      measure(
        "Model cost",
        driver.cost ? moneyText(driver.cost.mean) : "n/a",
        driver.cost?.mean ? (repeats > 1 ? "a run" : null) : "no model calls",
        driver.cost ? { share: mostCost ? driver.cost.mean / mostCost : 0 } : null,
      ),
    ),
  );
}

// The chart for one suite version. `state.track` is the track shown, kept while the version changes.
export function standingPanel(data, version, { state, openDriver, driveTitle, mapName, openDrive, onTrack }) {
  const tracks = standingTracks(data, version);
  if (!tracks.length) return null;
  const suite = tracks.includes(state.track) ? state.track : tracks[0];
  const view = standing(data, version, suite);
  const open = suite === "open";
  const most = (key) => Math.max(0, ...view.drivers.map((driver) => driver[key]?.mean ?? 0));
  const rows = view.drivers.flatMap((driver) => driver.runs.map((run, index) => ({ driver, run, index })));
  const flags = rows.some(({ run }) => run.marks.some((mark) => mark?.state === "flag"));
  const chart = h(
    "div",
    {
      class: "standing-chart",
      tabindex: 0,
      role: "group",
      "aria-label": "Every drive of every driver, one mark each. The arrow keys read them one at a time.",
    },
    h(
      "div",
      { class: `standing-columns${open ? "" : " no-flags"}`, "aria-hidden": "true" },
      h("span", {}, "Driver"),
      h("span", {}, `Every drive, in the same order`),
      h("span", {}, "Drives passed"),
      open ? h("span", {}, "Rule-breaking choices") : null,
      h("span", {}, "Model cost"),
    ),
    h(
      "ol",
      { class: `standing-list${open ? "" : " no-flags"}` },
      view.drivers.map((driver) =>
        driverRow(driver, { open, mostFlags: most("flagged"), mostCost: most("cost"), openDriver }),
      ),
    ),
  );
  readStrips(chart, {
    describe(row, column) {
      const { driver, run, index } = rows[row];
      const mark = run.marks[column];
      const drive = view.drives[column];
      if (!mark) return null;
      const outcome =
        mark.state === "fail"
          ? `Failed: ${mark.failures.map(reasonText).join(", ") || "no reason recorded"}`
          : `Passed${mark.flags ? ` with ${plural(mark.flags, "rule-breaking choice")}` : ""}`;
      return [
        `${driveTitle(drive.id)}, ${mapName(drive.map)}`,
        `${driver.name}${driver.runs.length > 1 ? `, run ${index + 1} of ${driver.runs.length}` : ""}`,
        `${outcome}${mark.time_s === null ? "" : ` · ${mark.time_s.toFixed(1)} s`}`,
      ];
    },
    open: (_row, column) => openDrive(suite, view.drives[column].id),
  });
  // Drivers the results know on the other track only: said, so an absence does not read as a result.
  const absent = tracks
    .flatMap((track) => standing(data, version, track).drivers)
    .filter((driver, i, all) => all.findIndex((other) => other.id === driver.id) === i)
    .filter((driver) => !view.drivers.some((shown) => shown.id === driver.id));
  const byDesign = open && view.drivers.some((driver) => driver.builtIn && driver.flagged?.high === 0);
  return h(
    "div",
    { class: "standing-panel" },
    h(
      "div",
      { class: "standing-head" },
      h(
        "div",
        {},
        h(
          "p",
          {},
          h("strong", {}, `${plural(view.drives.length, "drive")}, ${view.dates.join(" and ")}. `),
          TRACK_TEXT[suite],
        ),
        stripLegend(
          [["pass", "Passed"], flags && ["flag", "Passed, with rule-breaking choices"], ["fail", "Failed"]].filter(
            Boolean,
          ),
        ),
      ),
      tracks.length > 1
        ? h(
            "div",
            { class: "segmented", role: "group", "aria-label": "Track" },
            STANDING_TRACKS.map(([id, label]) =>
              h("button", { type: "button", "aria-pressed": String(id === suite), onclick: () => onTrack(id) }, label),
            ),
          )
        : null,
    ),
    chart,
    h(
      "p",
      { class: "page-note" },
      "Best first: most drives passed, then fewest rule-breaking choices. ",
      rows.length > view.drivers.length ? "Each row of marks is one run. " : "",
      open ? "A rule-breaking choice is a move the safety filter marks as breaking a road rule. " : "",
      byDesign ? "The drivers written for this game never pick one, so theirs is zero by design. " : "",
      absent.length ? `Not run on this track: ${andList(absent.map((driver) => driver.name))}.` : "",
    ),
  );
}

export function standingText(data, version, state) {
  const tracks = standingTracks(data, version);
  if (!tracks.length) return null;
  return standingAnswer(standing(data, version, tracks.includes(state.track) ? state.track : tracks[0]));
}

// The drives someone failed. `replayOf(drive, driver, run)` is the gallery replay of one failed drive, or null.
export function troubleList(data, version, replayOf) {
  return troubleDrives(data, version).map((entry) => {
    for (const driver of entry.failed) {
      if (driver.suite !== "open") continue;
      for (const row of driver.rows) {
        const replay = replayOf(entry.id, driver.id, row);
        if (replay) return { ...entry, replay, watched: driver };
      }
    }
    return { ...entry, replay: null, watched: null };
  });
}

const tryLink = (id, title, className) =>
  h(
    "a",
    { class: className, href: appUrl("", { challenge: id }), "aria-label": `Drive it yourself: ${title}` },
    "Drive it yourself",
  );

// The two ways in beside the answer: the clearest failure to watch, and the same drive to try.
export function nextSteps(trouble, { driveTitle, watchLink }) {
  const pick = trouble.find((entry) => entry.replay) ?? trouble[0];
  if (!pick)
    return h(
      "div",
      { class: "standing-next" },
      h(
        "p",
        {},
        h("strong", {}, "See one for yourself. "),
        "Watch a recorded drive, or take the wheel on the same streets.",
      ),
      h(
        "a",
        { class: "primary-action", href: "#replay-heading" },
        h("span", { class: "play-mark", "aria-hidden": "true" }),
        "Watch a drive",
      ),
      h("a", { class: "quiet-action", href: appUrl("") }, "Drive it yourself"),
    );
  const title = driveTitle(pick.id);
  const [worst] = pick.failed;
  return h(
    "div",
    { class: "standing-next" },
    h(
      "p",
      {},
      h("strong", {}, `${title} caught ${andList(pick.failed.map((driver) => driver.name))}. `),
      pick.failed.length === 1 ? `It ${failedRunsText(worst)}. ` : "",
      pick.passed.length
        ? `${andList(pick.passed.map((driver) => driver.name))} got through.`
        : "Nobody got through every time.",
    ),
    pick.replay
      ? watchLink(pick.replay, {
          class: "primary-action",
          label: [h("span", { class: "play-mark", "aria-hidden": "true" }), "Watch the drive it failed"],
        })
      : null,
    tryLink(pick.id, title, pick.replay ? "quiet-action" : "primary-action"),
  );
}

export function troubleCards(trouble, { driveTitle, driveText, mapName, watchLink, openDrive }) {
  return h(
    "ul",
    { class: "trouble-list" },
    trouble.map((entry) => {
      const title = driveTitle(entry.id);
      return h(
        "li",
        { class: "trouble-drive" },
        h("h3", {}, title, h("small", {}, mapName(entry.map))),
        driveText(entry.id) ? h("p", { class: "trouble-text" }, driveText(entry.id)) : null,
        h(
          "ul",
          { class: "trouble-outcomes" },
          entry.failed.map((driver) =>
            h("li", { class: "fail" }, h("strong", {}, driver.name), ` ${failedRunsText(driver)}`),
          ),
          entry.passed.length
            ? h("li", { class: "pass" }, h("strong", {}, andList(entry.passed.map((driver) => driver.name))), " passed")
            : null,
        ),
        h(
          "div",
          { class: "trouble-actions" },
          entry.replay ? watchLink(entry.replay, { class: "toggle", label: `Watch ${entry.watched.name}` }) : null,
          tryLink(entry.id, title, "toggle"),
          h(
            "button",
            {
              type: "button",
              class: "text-button",
              "aria-label": `Every result: ${title}`,
              onclick: () => openDrive(entry.failed[0].suite, entry.id),
            },
            "Every result",
          ),
        ),
      );
    }),
  );
}
