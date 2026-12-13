// The viewer check (viewer-check.html): new viewers watch the graphics overhaul's eight motion clips once,
// describe each, match the two clips of every moment and say which version was easier to recognise.
// Progress stays in this browser (localStorage, when it is allowed) and the answers leave only as a file
// the viewer downloads or copies. The key and the scoring module load after the answers are submitted.

import { $, copyText, h } from "../common.js";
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
  readiness,
  restoreState,
  validEasier,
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

let state = emptyState();
let storageWorks = true;
const sources = {}; // clip letter -> object URL (or the file's own URL when it could not be fetched)
const loading = {};

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    state = restoreState(raw ? JSON.parse(raw) : null);
  } catch {
    storageWorks = false;
    state = emptyState();
  }
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    storageWorks = true;
  } catch {
    storageWorks = false;
  }
  $("#vc-storage").hidden = storageWorks;
}

function say(message) {
  $("#vc-status").textContent = message;
}

function detected() {
  const video = document.createElement("video");
  return {
    user_agent: navigator.userAgent,
    language: navigator.language || "",
    screen: [screen.width, screen.height],
    viewport: [innerWidth, innerHeight],
    device_pixel_ratio: devicePixelRatio,
    touch: navigator.maxTouchPoints > 0,
    reduced_motion: reducedMotion.matches,
    plays_h264: video.canPlayType(CODEC) !== "",
    page: document.querySelector('meta[name="jev-demo"]') ? "demo" : "local",
  };
}

// The clip as a blob held in memory, so the single viewing never pauses to download (and plays where
// the server does not answer byte ranges). A failed fetch falls back to the file's address.
function clipSource(clip) {
  if (sources[clip]) return Promise.resolve(sources[clip]);
  loading[clip] ??= fetch(`${ASSETS}${clip}.mp4`)
    .then((response) => (response.ok ? response.blob() : Promise.reject(new Error(String(response.status)))))
    .then((blob) => URL.createObjectURL(blob))
    .catch(() => `${ASSETS}${clip}.mp4`)
    .then((url) => {
      sources[clip] = url;
      return url;
    });
  return loading[clip];
}

function showStep(step, { focus = true } = {}) {
  state.step = step;
  say("");
  save();
  for (const name of ["intro", "viewing", "pairing", "submit", "done"]) $(`#vc-${name}`).hidden = name !== step;
  if (step === "viewing") renderClip();
  if (step === "pairing") renderPairing();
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
  const playable = document.createElement("video").canPlayType(CODEC) !== "";
  $("#vc-codec").hidden = playable;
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

const video = $("#vc-video");
let playing = null; // the clip on screen while it plays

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

function renderClip() {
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
  if (video.getAttribute("src")) {
    video.removeAttribute("src");
    video.load();
  }
  const cover = $("#vc-cover");
  cover.hidden = false;
  const play = $("#vc-play");
  const note = $("#vc-video-note");
  if (answer.watched) {
    play.hidden = true;
    note.textContent =
      answer.playback === "error"
        ? `Clip ${clip} could not play in this browser. Answer what you can, or mark the fields unclear.`
        : `You have watched clip ${clip}. It plays again in the pairing step.`;
  } else {
    play.hidden = false;
    play.disabled = true;
    play.textContent = answer.interrupted ? `Resume clip ${clip}` : `Play clip ${clip}`;
    note.textContent = "Plays once at normal speed: 3½ seconds, no sound, no controls.";
    clipSource(clip).then((url) => {
      if (CLIPS[state.clip_index] !== clip || state.step !== "viewing") return;
      video.src = url;
      play.disabled = false;
    });
  }
  const form = $("#vc-answers");
  form.replaceChildren();
  form.hidden = !answer.watched;
  if (answer.watched) form.append(...FIELDS.map((field) => answerField(clip, field)));
  $("#vc-prev").disabled = index === 0;
  const next = $("#vc-next");
  next.disabled = !answer.watched;
  next.textContent = index === CLIPS.length - 1 ? "Go to the pairs" : "Next clip";
}

function finishClip(clip, playback) {
  const answer = state.clips[clip];
  answer.watched = true;
  answer.playback = playback;
  playing = null;
  save();
  renderClip();
  if (playback === "ended") say(`Clip ${clip} finished. Describe what you saw.`);
  else say(`Clip ${clip} could not play in this browser.`);
  $("#vc-answers textarea")?.focus();
}

$("#vc-play").addEventListener("click", async () => {
  const clip = CLIPS[state.clip_index];
  if (!video.src) return;
  playing = clip;
  video.hidden = false;
  $("#vc-cover").hidden = true;
  video.playbackRate = 1;
  // (an interrupted first viewing starts over: the clip is meant to be seen in one go)
  video.currentTime = 0;
  try {
    await video.play();
    say(`Playing clip ${clip}.`);
  } catch {
    if (playing === clip) finishClip(clip, "error");
  }
});

video.addEventListener("ended", () => {
  if (playing) finishClip(playing, "ended");
});
video.addEventListener("error", () => {
  if (playing) finishClip(playing, "error");
});
// A pause before the end (the browser hid the tab, a phone call) offers to play the clip again from the start.
video.addEventListener("pause", () => {
  // (the end of a clip pauses it too, just before `ended`)
  if (!playing || video.ended || video.currentTime >= video.duration - 0.05) return;
  const clip = playing;
  state.clips[clip].interrupted = true;
  save();
  renderClip();
  say(`Clip ${clip} was interrupted. Play it again from the start.`);
});
video.addEventListener("ratechange", () => {
  if (video.playbackRate !== 1) video.playbackRate = 1;
});
video.addEventListener("contextmenu", (event) => event.preventDefault());

$("#vc-prev").addEventListener("click", () => {
  if (state.clip_index === 0) return;
  state.clip_index--;
  showStep("viewing");
});
$("#vc-next").addEventListener("click", () => {
  if (!state.clips[CLIPS[state.clip_index]].watched) return;
  if (state.clip_index === CLIPS.length - 1) return showStep("pairing");
  state.clip_index++;
  showStep("viewing");
});

// ---- Pairing: match the two clips of each moment, replay each pair, pick the easier version

function clipSelect(index, side) {
  const pair = state.pairs[index];
  const id = `vc-pair-${index}-${side}`;
  const select = h(
    "select",
    { id },
    h("option", { value: "" }, "Choose a clip"),
    CLIPS.map((clip) => h("option", { value: clip }, `Clip ${clip}`)),
  );
  select.value = pair.clips[side];
  select.addEventListener("change", () => {
    pair.clips[side] = select.value;
    pair.easier = validEasier(pair);
    save();
    renderComparisons();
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
  $("#vc-notes").value = state.notes;
  renderComparisons();
}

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
  const playBoth = h(
    "button",
    {
      type: "button",
      class: "toggle",
      onclick: () => {
        for (const figure of videos) {
          const element = figure.querySelector("video");
          element.currentTime = 0;
          element.play().catch(() => say("This browser could not play the clips."));
        }
      },
    },
    "Play both from the start",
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

function renderComparisons() {
  const problems = pairProblems(state.pairs);
  const list = $("#vc-pair-problems");
  list.replaceChildren(...problems.map((problem) => h("li", {}, problem)));
  list.hidden = !problems.length;
  const holder = $("#vc-compare");
  // (only complete, consistent pairs get a replay, so no clip is compared in two places)
  holder.replaceChildren(...(problems.length ? [] : state.pairs.map(comparison)));
  $("#vc-compare-intro").hidden = Boolean(problems.length);
}

$("#vc-notes").addEventListener("input", (event) => {
  state.notes = event.target.value;
  save();
});
$("#vc-back-to-clips").addEventListener("click", () => {
  state.clip_index = CLIPS.length - 1;
  showStep("viewing");
});
$("#vc-review").addEventListener("click", () => showStep("submit"));

// ---- Check and submit

function renderChecklist() {
  const items = readiness(state);
  const list = $("#vc-checklist");
  list.replaceChildren(
    ...(items.length
      ? items.map((item) => h("li", { class: item.blocking ? "vc-blocking" : "vc-reminder" }, item.text))
      : [h("li", { class: "vc-ready" }, "Every clip is watched and every pair is matched.")]),
  );
  $("#vc-submit-answers").disabled = items.some((item) => item.blocking);
}

$("#vc-back-to-pairs").addEventListener("click", () => showStep("pairing"));
$("#vc-submit-answers").addEventListener("click", () => {
  if (readiness(state).some((item) => item.blocking)) return renderChecklist();
  state.submitted_at = new Date().toISOString();
  showStep("done");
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
  $("#vc-copy-text").hidden = true;
  $("#vc-copy-fallback").hidden = true;
}

$("#vc-download").addEventListener("click", () => {
  const data = currentExport();
  downloadJson(exportFilename(data), data);
  say(`Downloaded ${exportFilename(data)}.`);
});
$("#vc-copy").addEventListener("click", async () => {
  const textValue = `${JSON.stringify(currentExport(), null, 2)}\n`;
  const copied = await copyText(textValue);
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
    const clips = score.momentClips(key);
    const result = score.scoreExport(currentExport(), key);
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
        `You matched ${result.pairs_correct} of ${result.pairs.length} pairs. `,
        "The table gives each moment's original and revised clip.",
      ),
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          { class: "vc-key-table" },
          h("caption", {}, "The recorded events"),
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              ["Event", "Original", "Revised", "What happened"].map((label) => h("th", { scope: "col" }, label)),
            ),
          ),
          h("tbody", {}, rows),
        ),
      ),
    );
    holder.querySelector(".vc-score").focus();
  } catch (error) {
    holder.replaceChildren(h("p", { role: "alert" }, `The recorded events could not be loaded (${error.message}).`));
    button.disabled = false;
  }
});

let confirmTimer = 0;
$("#vc-restart").addEventListener("click", () => {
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
  clearTimeout(confirmTimer);
  button.classList.remove("confirming");
  button.textContent = "Start a new response";
  const environment = state.environment;
  state = emptyState();
  state.environment = environment;
  exported = null;
  $("#vc-key").replaceChildren();
  $("#vc-key").hidden = true;
  $("#vc-reveal").disabled = false;
  renderIntro();
  showStep("intro");
  say("Cleared. The next viewer can start.");
});

// ---- Start

load();
renderIntro();
save();
showStep(state.step, { focus: false });
// (start the downloads now, so the first clip is ready by the time the instructions are read)
if (!state.submitted_at) for (const clip of CLIPS) clipSource(clip);
document.querySelector("main").setAttribute("aria-busy", "false");
window.__viewerCheck = { state: () => state, exportAnswers: () => buildExport(state, detected()) };
