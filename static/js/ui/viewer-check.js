// The viewer check (viewer-check.html): new viewers watch the graphics overhaul's eight motion clips once,
// describe each, match the two clips of every moment and say which version was easier to recognise.
// Progress stays in this browser (localStorage, when it is allowed) and the answers leave only as a file
// the viewer downloads or copies. The key and the scoring module load after the answers are submitted.

import { selectInput, tableHead, $, actionButton, copyText, h } from "../common.js";
import { downloadJson } from "./export.js";
import {
  buildExport,
  CLIPS,
  describeScreen,
  emptyState,
  exportFilename,
  FIELDS,
  guessBrowser,
  guessDevice,
  MAX_TEXT,
  pairProblems,
  PROTOCOL,
  readiness,
  restoreState,
} from "./viewer-check-data.js";

const STORAGE_KEY = "jev-viewer-check";
// The clips' own folder in the repository, served at assets/viewer-check/ (jev/config.py).
const ASSETS = document.querySelector('meta[name="jev-demo"]') ? "./assets/viewer-check/" : "/assets/viewer-check/";
const CODEC = 'video/mp4; codecs="avc1.640016"';
const FIELD_LABELS = {
  who: "Who moved or waited?",
  risk: "Where was the risk?",
  lights: "Lights and time",
};
const FIELD_HINTS = {
  who: "Which road users moved, which waited.",
  risk: "Where the next conflict might be.",
  lights: "Any light change: its colour, the vehicle it belongs to and the time in the clip.",
};
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const video = $("#vc-video");
const playsH264 = video.canPlayType(CODEC) !== "";
const lockNote = $("#vc-lock-note").textContent;

let lastSaved = null;
let state = load();
const loading = {};

function load() {
  try {
    lastSaved = localStorage.getItem(STORAGE_KEY);
    return restoreState(lastSaved ? JSON.parse(lastSaved) : null);
  } catch {
    return emptyState();
  }
}

function save() {
  // A tab can write before this one receives its storage event.
  if (followProgress()) return false;
  let storageWorks;
  try {
    const raw = JSON.stringify(state);
    localStorage.setItem(STORAGE_KEY, raw);
    lastSaved = raw;
    storageWorks = true;
  } catch {
    storageWorks = false;
  }
  $("#vc-storage").hidden = storageWorks;
  return true;
}

function say(message) {
  $("#vc-status").textContent = message;
}

function detected() {
  return {
    user_agent: navigator.userAgent,
    language: navigator.language || "",
    screen: [screen.width, screen.height],
    viewport: [innerWidth, innerHeight],
    device_pixel_ratio: devicePixelRatio,
    touch: navigator.maxTouchPoints > 0,
    reduced_motion: reducedMotion.matches,
    plays_h264: playsH264,
    page: document.querySelector('meta[name="jev-demo"]') ? "demo" : "local",
  };
}

// The clip as a blob held in memory, so the single viewing never pauses to download (and plays where
// the server does not answer byte ranges). A failed fetch falls back to the file's address.
function clipSource(clip, refresh = false) {
  if (refresh) {
    loading[clip]?.then((url) => {
      if (url.startsWith("blob:")) URL.revokeObjectURL(url);
    });
    delete loading[clip];
  }
  // A reload while fetching the replacement must still bypass the original HTTP cache entry.
  const retry = state.clips[clip].playback === "error" && !state.clips[clip].watched;
  loading[clip] ??= fetch(`${ASSETS}${clip}.mp4`, { cache: retry ? "reload" : "default" })
    .then((response) => (response.ok ? response.blob() : Promise.reject(new Error(String(response.status)))))
    .then((blob) => URL.createObjectURL(blob))
    .catch(() => `${ASSETS}${clip}.mp4`);
  return loading[clip];
}

function showStep(step, { focus = true, persist = true } = {}) {
  // Replays and the final checklist share the saved submit step. Save the lock before creating any video controls.
  const repair = step === "pairing" && replayed();
  state.step = step === "replays" || repair ? "submit" : step;
  say("");
  if (persist && !save()) return;
  $("#vc-earlier").hidden = state.protocol === PROTOCOL;
  for (const name of ["intro", "viewing", "pairing", "replays", "submit", "done"])
    $(`#vc-${name}`).hidden = name !== step;
  if (step === "viewing") renderClip();
  else $("#vc-answers").replaceChildren();
  if (step === "pairing") {
    $("#vc-back-to-clips").hidden = repair;
    $("#vc-lock-note").textContent = repair
      ? "Your first answers are locked. Correct the incomplete matches to return to the replays."
      : lockNote;
    renderPairing();
  } else $("#vc-pairs").replaceChildren();
  if (step === "replays") renderReplays();
  else $("#vc-compare").replaceChildren();
  if (step === "submit") renderChecklist();
  if (step === "done") renderDone();
  if (focus) {
    const heading = $(`#vc-${step} h2`);
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "start", behavior: reducedMotion.matches ? "auto" : "smooth" });
  }
}

// ---- Before you start

function renderIntro() {
  const env = state.environment;
  env.device ||= guessDevice(navigator.userAgent, navigator.maxTouchPoints);
  env.browser ||= guessBrowser(navigator.userAgent);
  env.screen ||= describeScreen({
    width: screen.width,
    height: screen.height,
    pixelRatio: devicePixelRatio,
    innerWidth,
    innerHeight,
  });
  for (const field of ["device", "browser", "screen"]) $(`#vc-${field}`).value = env[field];
  $("#vc-codec").hidden = playsH264;
  $("#vc-motion").hidden = !reducedMotion.matches;
  const started = Boolean(state.started_at);
  $("#vc-start").textContent = started ? "Continue the viewing" : "Start the first viewing";
}

for (const field of ["device", "browser", "screen"])
  $(`#vc-${field}`).addEventListener("input", (event) => {
    state.environment[field] = event.target.value.slice(0, 200);
    save();
  });

$("#vc-start").addEventListener("click", () => {
  if (state.step !== "intro") return;
  if (!state.started_at) {
    state.started_at = new Date().toISOString();
    const random = Math.random().toString(36).slice(2);
    state.response_id = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${random}`;
  }
  const next = CLIPS.findIndex((clip) => !state.clips[clip].watched);
  if (next < 0) return showStep("pairing");
  state.clip_index = next;
  showStep("viewing");
});

// ---- First viewing: one clip at a time, once, at normal speed and without controls

let playing = null; // the current attempt, from the tap until playback ends or fails

function answerField(clip, field) {
  const answer = state.clips[clip];
  const id = `vc-${field}`;
  const area = h("textarea", { id, rows: 2, maxlength: MAX_TEXT, "aria-describedby": `${id}-hint` });
  area.value = answer[field];
  area.addEventListener("input", () => {
    answer[field] = area.value;
    save();
  });
  const unclear = h("input", { type: "checkbox", id: `${id}-unclear` });
  unclear.checked = answer.unclear.includes(field);
  unclear.addEventListener("change", () => {
    answer.unclear = FIELDS.filter((name) => (name === field ? unclear.checked : answer.unclear.includes(name)));
    save();
  });
  return h(
    "div",
    { class: "vc-field" },
    h("label", { for: id }, FIELD_LABELS[field]),
    h("p", { id: `${id}-hint`, class: "vc-hint" }, FIELD_HINTS[field]),
    area,
    h("label", { class: "vc-unclear", for: `${id}-unclear` }, unclear, "Unclear, I had to guess"),
  );
}

function renderClip({ refresh = false, blocked = false } = {}) {
  const index = state.clip_index;
  const clip = CLIPS[index];
  const answer = state.clips[clip];
  $("#vc-clip-heading").textContent = `Clip ${clip}`;
  video.setAttribute("aria-label", `Clip ${clip}`);
  $("#vc-progress").textContent = `Clip ${index + 1} of ${CLIPS.length}`;
  $("#vc-progress-bar").value = index + (answer.watched ? 1 : 0);
  playing = null;
  video.pause();
  video.hidden = true;
  // A refused gesture leaves the prepared source in place for the next tap.
  if (!blocked && video.getAttribute("src")) {
    video.removeAttribute("src");
    video.load();
  }
  const cover = $("#vc-cover");
  cover.hidden = false;
  const play = $("#vc-play");
  const proceed = $("#vc-continue");
  const note = $("#vc-video-note");
  const failed = answer.playback === "error";
  const showContinue = blocked || failed;
  const preferContinue = showContinue && (answer.watched || !playsH264);
  proceed.hidden = !showContinue;
  proceed.classList.toggle("vc-primary", preferContinue);
  play.classList.toggle("vc-primary", !preferContinue);
  play.hidden = answer.watched;
  play.disabled = !blocked;
  if (showContinue) {
    play.textContent = `Retry clip ${clip}`;
    if (blocked) {
      note.textContent = "Your browser blocked playback. Tap Retry or continue without a score for this pair.";
    } else {
      note.textContent = answer.watched
        ? `Clip ${clip} could not play in this browser. Continue without a score for this pair.`
        : `Loading a fresh copy of clip ${clip}. You can continue without a score for this pair.`;
    }
  } else if (answer.watched) {
    note.textContent = `You have watched clip ${clip}. You can replay it after you lock your matches.`;
  } else {
    play.textContent = answer.interrupted ? `Resume clip ${clip}` : `Play clip ${clip}`;
    note.textContent = answer.interrupted
      ? "Playback was interrupted. Resume to watch from the start."
      : "Plays once at normal speed: 3½ seconds, no sound, no controls.";
  }
  if (!answer.watched && !blocked) {
    // Prepare both sources before the tap. Some mobile browsers require play() in the tap handler itself.
    clipSource(clip, refresh).then((url) => {
      if (state.step !== "viewing" || state.clips[CLIPS[state.clip_index]] !== answer || answer.watched || playing)
        return;
      if (failed && !url.startsWith("blob:")) {
        play.classList.remove("vc-primary");
        proceed.classList.add("vc-primary");
        note.textContent = `Could not download clip ${clip} again. Continue without a score for this pair.`;
        say(note.textContent);
        return;
      }
      video.src = url;
      play.disabled = false;
      if (failed) {
        note.textContent = `A fresh copy of clip ${clip} is ready. Retry once or continue without a score for this pair.`;
        say(note.textContent);
      }
    });
  }
  const form = $("#vc-answers");
  form.replaceChildren();
  form.hidden = !answer.watched && !showContinue;
  if (!form.hidden) form.append(...FIELDS.map((field) => answerField(clip, field)));
  $("#vc-prev").disabled = index === 0;
  const next = $("#vc-next");
  next.disabled = form.hidden;
  next.textContent = index === CLIPS.length - 1 ? "Go to the pairs" : "Next clip";
}

function finishClip(playback, error) {
  const { clip, started, wasInterrupted } = playing;
  const answer = state.clips[clip];
  const retry = answer.playback === "error";
  const partial = started || video.currentTime > 0;
  // A gesture denied before the first frame leaves the current attempt available.
  if (!partial && !video.error && error?.name === "NotAllowedError") {
    renderClip({ blocked: true });
    say($("#vc-video-note").textContent);
    $("#vc-play").focus();
    return;
  }
  const unsupported = !playsH264 && video.error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED;
  answer.watched = playback === "ended" || unsupported || retry;
  answer.interrupted = wasInterrupted || (playback === "error" && partial);
  answer.playback = playback;
  playing = null;
  if (!save()) return;
  renderClip({ refresh: playback === "error" && !retry });
  if (playback === "ended") {
    say(`Clip ${clip} finished. Describe what you saw.`);
    $("#vc-answers textarea")?.focus();
  } else {
    say($("#vc-video-note").textContent);
    $("#vc-continue").focus();
  }
}

function keepStageInView() {
  if (playing && !video.hidden) $(".vc-stage").scrollIntoView({ block: "nearest", behavior: "instant" });
}
window.addEventListener("resize", keepStageInView);

$("#vc-play").addEventListener("click", async () => {
  if (followProgress()) return;
  const clip = CLIPS[state.clip_index];
  const answer = state.clips[clip];
  if (state.step !== "viewing" || answer.watched || playing || !video.src || $("#vc-play").disabled) return;
  const attempt = { clip, started: false, wasInterrupted: answer.interrupted };
  playing = attempt;
  $("#vc-prev").disabled = true;
  $("#vc-next").disabled = true;
  $("#vc-answers").hidden = true;
  video.hidden = false;
  $("#vc-cover").hidden = true;
  say(`Playing clip ${clip}.`);
  keepStageInView();
  try {
    video.playbackRate = 1;
    // An interrupted first viewing starts over so the clip is seen in one go.
    video.currentTime = 0;
    await video.play();
  } catch (error) {
    if (playing === attempt) finishClip("error", error);
  }
});

video.addEventListener("playing", () => {
  if (!playing || playing.started) return;
  playing.started = true;
  const answer = state.clips[playing.clip];
  // Checkpoint before a refresh or a closed tab can erase a partial view. A clean end restores the prior flag.
  answer.interrupted = true;
  if (answer.playback === "error") answer.watched = true;
  save();
});
video.addEventListener("ended", () => {
  if (!playing || video.hidden) return;
  if (document.hidden) return interruptClip();
  finishClip("ended");
});
video.addEventListener("error", () => {
  if (playing && !video.hidden) finishClip("error");
});
// A partial viewing can start over, except when the single retry has already been taken.
function interruptClip() {
  if (!playing || video.hidden) return;
  const { clip } = playing;
  if (video.error || state.clips[clip].playback === "error") return finishClip("error");
  state.clips[clip].interrupted = true;
  if (!save()) return;
  renderClip();
  say(`Clip ${clip} was interrupted. Play it again from the start.`);
}
video.addEventListener("pause", () => {
  // A normal end fires pause just before ended.
  if (!video.ended) interruptClip();
});
document.addEventListener("visibilitychange", () => {
  // Muted video can keep playing in a background tab without a pause event.
  if (document.hidden) interruptClip();
});
video.addEventListener("ratechange", () => {
  if (video.playbackRate !== 1) video.playbackRate = 1;
});
video.addEventListener("contextmenu", (event) => event.preventDefault());

$("#vc-prev").addEventListener("click", () => {
  if (state.step !== "viewing" || playing || state.clip_index === 0) return;
  state.clip_index--;
  showStep("viewing");
});
function nextClip() {
  if (state.step !== "viewing" || $("#vc-next").disabled) return;
  const answer = state.clips[CLIPS[state.clip_index]];
  if (!answer.watched) {
    answer.playback = "error";
    answer.watched = true;
  }
  if (state.clip_index === CLIPS.length - 1) return showStep("pairing");
  state.clip_index++;
  showStep("viewing");
}
$("#vc-next").addEventListener("click", nextClip);
$("#vc-continue").addEventListener("click", nextClip);

// ---- Match from memory. Allow corrections until the viewer explicitly opens the replays.

function clipSelect(index, side) {
  const pair = state.pairs[index];
  const id = `vc-pair-${index}-${side}`;
  const select = selectInput({ id }, [["", "Choose a clip"], ...CLIPS.map((clip) => [clip, `Clip ${clip}`])]);
  select.value = pair.clips[side];
  select.addEventListener("change", () => {
    if (pair.clips[side] === select.value) return;
    pair.clips[side] = select.value;
    pair.easier = "";
    pair.detail = "";
    if (save()) renderPairProblems();
  });
  return h("label", { for: id, class: "vc-select" }, side ? "and" : "Clip", select);
}

function renderPairing() {
  $("#vc-pairs").replaceChildren(
    ...state.pairs.map((_pair, i) =>
      h(
        "fieldset",
        { class: "vc-pair-row" },
        h("legend", {}, `Moment ${i + 1}`),
        h("div", { class: "vc-select-row" }, clipSelect(i, 0), clipSelect(i, 1)),
      ),
    ),
  );
  renderPairProblems();
}

function renderPairProblems() {
  const problems = pairProblems(state.pairs);
  // Show reminders about blank answers while the viewer can still correct them.
  const reminders = replayed() ? [] : readiness(state).filter((item) => !item.blocking);
  const list = $("#vc-pair-problems");
  list.replaceChildren(
    ...problems.map((problem) => h("li", {}, problem)),
    ...reminders.map((item) => h("li", { class: "vc-reminder" }, item.text)),
  );
  list.hidden = !list.childElementCount;
  $("#vc-lock").disabled = Boolean(problems.length) || CLIPS.some((clip) => !state.clips[clip].watched);
}

$("#vc-back-to-clips").addEventListener("click", () => {
  if (state.step !== "pairing") return;
  state.clip_index = CLIPS.length - 1;
  showStep("viewing");
});
$("#vc-lock").addEventListener("click", () => {
  if ($("#vc-pairing").hidden || $("#vc-lock").disabled) return;
  showStep("replays");
});

// ---- Replay the fixed pairs and choose the easier version

function comparison(pair, index) {
  const [first, second] = pair.clips;
  const videos = [first, second].map((clip) => {
    const element = h("video", {
      muted: true,
      playsinline: true,
      controls: true,
      preload: "auto",
      disablepictureinpicture: true,
      "aria-label": `Clip ${clip}`,
    });
    clipSource(clip).then((url) => {
      element.src = url;
    });
    return h("figure", {}, element, h("figcaption", {}, `Clip ${clip}`));
  });
  const playBoth = actionButton(
    "Play both from the start",
    () => {
      for (const figure of videos) {
        const element = figure.querySelector("video");
        element.currentTime = 0;
        element.play().catch(() => say("This browser could not play the clips."));
      }
    },
    "toggle",
  );
  const name = `vc-easier-${index}`;
  const options = [
    [first, `Clip ${first}`],
    [second, `Clip ${second}`],
    ["neither", "Neither, they were as easy"],
    ["unclear", "Unclear"],
  ].map(([value, label]) => {
    const id = `${name}-${value}`;
    const radio = h("input", { type: "radio", name, id, value });
    radio.checked = pair.easier === value;
    radio.addEventListener("change", () => {
      pair.easier = value;
      save();
    });
    return h("label", { for: id, class: "vc-choice" }, radio, label);
  });
  const detailId = `vc-detail-${index}`;
  const detail = h("input", { type: "text", id: detailId, maxlength: MAX_TEXT, autocomplete: "off" });
  detail.value = pair.detail;
  detail.addEventListener("input", () => {
    pair.detail = detail.value;
    save();
  });
  return h(
    "section",
    { class: "vc-compare panel", "aria-labelledby": `vc-compare-${index}` },
    h("h3", { id: `vc-compare-${index}` }, `Moment ${index + 1}: clips ${first} and ${second}`),
    h("div", { class: "vc-compare-videos" }, videos),
    playBoth,
    h(
      "fieldset",
      { class: "vc-choices" },
      h("legend", {}, "Which version, if either, made the event easier to recognise?"),
      options,
    ),
    h("div", { class: "vc-field" }, h("label", { for: detailId }, "The first visual detail that helped"), detail),
  );
}

function renderReplays() {
  $("#vc-compare").replaceChildren(...state.pairs.map(comparison));
  $("#vc-notes").value = state.notes;
}

$("#vc-notes").addEventListener("input", (event) => {
  state.notes = event.target.value;
  save();
});
$("#vc-review").addEventListener("click", () => {
  if (state.step === "submit") showStep("submit");
});

// ---- Check and submit

function renderChecklist() {
  const items = readiness(state).filter((item) => item.blocking);
  const list = $("#vc-checklist");
  list.replaceChildren(
    ...(items.length
      ? items.map((item) => h("li", { class: "vc-blocking" }, item.text))
      : [h("li", { class: "vc-ready" }, "You answered every comparison.")]),
  );
  $("#vc-submit-answers").disabled = Boolean(items.length);
}

$("#vc-back-to-pairs").addEventListener("click", () => {
  if (state.step === "submit") showStep("replays");
});
$("#vc-submit-answers").addEventListener("click", () => {
  if (state.step !== "submit") return;
  if (readiness(state).some((item) => item.blocking)) return renderChecklist();
  state.submitted_at = new Date().toISOString();
  showStep("done");
  if (!state.submitted_at) return;
  say("Answers submitted. Download them or copy them to send.");
});

// ---- Submitted: export, then (only now) the recorded events

let exported = null;
function currentExport() {
  exported ??= buildExport(state, detected());
  return exported;
}

function renderDone() {
  $("#vc-submitted-at").textContent = new Date(state.submitted_at).toLocaleString();
}

$("#vc-download").addEventListener("click", () => {
  const data = currentExport();
  downloadJson(exportFilename(data), data);
  say(`Downloaded ${exportFilename(data)}.`);
});
$("#vc-copy").addEventListener("click", async () => {
  const data = currentExport();
  const textValue = `${JSON.stringify(data, null, 2)}\n`;
  const copied = await copyText(textValue);
  if (exported !== data) return;
  $("#vc-copy-status").textContent = copied ? "Copied." : "Copy the selected text.";
  const area = $("#vc-copy-text");
  $("#vc-copy-fallback").hidden = copied;
  area.hidden = copied;
  if (!copied) {
    area.value = textValue;
    area.focus();
    area.select();
  }
});

$("#vc-reveal").addEventListener("click", async () => {
  if (!state.submitted_at) return;
  const data = currentExport();
  const button = $("#vc-reveal");
  button.disabled = true;
  const holder = $("#vc-key");
  holder.hidden = false;
  holder.replaceChildren(h("p", { role: "status" }, "Loading the recorded events…"));
  try {
    const [score, key] = await Promise.all([
      import("./viewer-check-score.js"),
      fetch(`${ASSETS}key.json`).then((response) =>
        response.ok ? response.json() : Promise.reject(new Error(`key.json answered ${response.status}`)),
      ),
    ]);
    if (exported !== data) return;
    const clips = score.momentClips(key);
    const result = score.scoreExport(data, key);
    if (result.problems.length) throw new Error(result.problems.join(" "));
    const failed = result.unplayed_clips;
    const matches = result.pairs_total
      ? `You matched ${result.pairs_correct} of ${result.pairs_total} ${result.pairs_total === 1 ? "pair" : "pairs"}.`
      : "No pairs could be scored.";
    const rows = score.EVENTS.map((event) =>
      h(
        "tr",
        {},
        h("th", { scope: "row" }, event.title),
        h("td", {}, clips[event.drive]?.original || "–"),
        h("td", {}, clips[event.drive]?.current || "–"),
        h("td", {}, event.happened),
      ),
    );
    holder.replaceChildren(
      h(
        "p",
        { class: "vc-score", tabindex: "-1" },
        `${matches} `,
        failed
          ? `${failed} ${failed === 1 ? "clip" : "clips"} could not play. Both clips must play for a pair to count. `
          : "",
        "The table gives each moment's original and revised clip.",
      ),
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          { class: "vc-key-table" },
          h("caption", {}, "The recorded events"),
          tableHead(["Event", "Original", "Revised", "What happened"]),
          h("tbody", {}, rows),
        ),
      ),
    );
    holder.querySelector(".vc-score").focus();
  } catch (error) {
    if (exported !== data) return;
    holder.replaceChildren(h("p", { role: "alert" }, `The recorded events could not be loaded (${error.message}).`));
    button.disabled = false;
  }
});

let confirmTimer = 0;
function clearExport() {
  clearTimeout(confirmTimer);
  $("#vc-restart").classList.remove("confirming");
  $("#vc-restart").textContent = "Start a new response";
  exported = null;
  $("#vc-copy-text").value = "";
  $("#vc-copy-text").hidden = true;
  $("#vc-copy-fallback").hidden = true;
  $("#vc-notes").value = "";
  for (const id of ["checklist", "submitted-at", "copy-status", "key"]) $(`#vc-${id}`).replaceChildren();
  $("#vc-key").hidden = true;
  $("#vc-reveal").disabled = false;
}

$("#vc-restart").addEventListener("click", () => {
  if (followProgress() || !state.submitted_at) return;
  const button = $("#vc-restart");
  if (!button.classList.contains("confirming")) {
    button.classList.add("confirming");
    button.textContent = "Press again to clear these answers";
    confirmTimer = setTimeout(() => {
      button.classList.remove("confirming");
      button.textContent = "Start a new response";
    }, 5000);
    return;
  }
  clearExport();
  const environment = state.environment;
  state = emptyState();
  state.environment = environment;
  renderIntro();
  showStep("intro");
  say("Cleared. The next viewer can start.");
});

// ---- Start

// Older versions allowed a viewer to go back and change the matches after a replay.
function replayed() {
  return (
    state.step === "submit" ||
    state.pairs.some((pair) => pair.easier || pair.detail) ||
    (state.protocol !== PROTOCOL && pairProblems(state.pairs).length === 0)
  );
}

function resumeStep() {
  if (state.submitted_at) return "done";
  const locked = replayed();
  if (!locked && state.step !== "pairing") return state.step;
  const missing = CLIPS.findIndex((clip) => !state.clips[clip].watched);
  if (missing >= 0) {
    state.clip_index = missing;
    return "viewing";
  }
  if (!locked || pairProblems(state.pairs).length) return "pairing";
  return readiness(state).some((item) => item.blocking) ? "replays" : "submit";
}

// Bring an older tab up to date without writing its view back to the other tab.
function followProgress() {
  let saved;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw || raw === lastSaved) return false;
    saved = restoreState(JSON.parse(raw));
    lastSaved = raw;
  } catch {
    return false;
  }
  // Reading over the observations in another tab need not close the matching form.
  const matching = state.step === "pairing" && state.response_id === saved.response_id && saved.step === "viewing";
  playing = null;
  video.pause();
  clearExport();
  state = saved;
  if (matching && CLIPS.every((clip) => state.clips[clip].watched)) state.step = "pairing";
  if (state.step === "intro") renderIntro();
  showStep(resumeStep(), { focus: false, persist: false });
  return true;
}
window.addEventListener("storage", (event) => {
  if (event.key === STORAGE_KEY) followProgress();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) followProgress();
});

renderIntro();
showStep(resumeStep(), { focus: false });
// (start the downloads now, so the first clip is ready by the time the instructions are read)
if (!state.submitted_at) for (const clip of CLIPS) clipSource(clip);
document.querySelector("main").setAttribute("aria-busy", "false");
window.__viewerCheck = { state: () => state, exportAnswers: () => buildExport(state, detected()) };
