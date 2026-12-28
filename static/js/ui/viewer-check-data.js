// The viewer check's answers (viewer-check.html): the clip order, the saved progress and the file a
// viewer downloads. Pure functions, so scripts/test_viewer_check.mjs and scripts/viewer_check_tally.mjs
// read the same shapes the page writes. The answer key is never here: the page fetches key.json and
// imports viewer-check-score.js only after the answers are submitted.

export const FORMAT = "jev-viewer-check/1";
// The file shape is unchanged. Earlier pages allowed edits after a replay.
export const PROTOCOL = 2;
export const STUDY = "docs/validation/graphics-2026-12-12/recognition";
// The worksheet's order (README.md there): four moments, each shown twice, shuffled.
export const CLIPS = ["A", "B", "C", "D", "E", "F", "G", "H"];
export const CLIP_SECONDS = 3.5;
// Who moved or waited, where the risk was, and any light change with its colour, owner and time.
export const FIELDS = ["who", "risk", "lights"];
export const PAIR_COUNT = 4;
export const NOT_EITHER = ["neither", "unclear"];
export const STEPS = ["intro", "viewing", "pairing", "submit", "done"];
// Empty is the initial state. Only a completed attempt belongs in an export.
const PLAYBACK = ["ended", "error"];
// Long enough for a paragraph; a pasted essay is cut rather than filling the browser's storage.
export const MAX_TEXT = 2000;
const MAX_ENVIRONMENT_TEXT = 200;

const text = (value, max = MAX_TEXT) => (typeof value === "string" ? value.slice(0, max) : "");
const isLetter = (value) => CLIPS.includes(value);
const isTime = (value) => typeof value === "string" && !Number.isNaN(Date.parse(value));

export function emptyClip() {
  return { watched: false, playback: "", interrupted: false, who: "", risk: "", lights: "", unclear: [] };
}

export function emptyPair() {
  return { clips: ["", ""], easier: "", detail: "" };
}

export function emptyState() {
  return {
    format: FORMAT,
    protocol: PROTOCOL,
    response_id: "",
    started_at: null,
    submitted_at: null,
    step: "intro",
    clip_index: 0,
    environment: { device: "", browser: "", screen: "" },
    clips: Object.fromEntries(CLIPS.map((clip) => [clip, emptyClip()])),
    pairs: Array.from({ length: PAIR_COUNT }, emptyPair),
    notes: "",
  };
}

// Saved progress read back from storage, keeping only fields of the right kind: a value from an older
// page or a hand-edited entry falls back to the empty answer instead of breaking the page.
export function restoreState(saved) {
  const state = emptyState();
  if (!saved || typeof saved !== "object" || saved.format !== FORMAT) return state;
  state.response_id = text(saved.response_id, 64);
  state.started_at = isTime(saved.started_at) ? saved.started_at : null;
  state.submitted_at = isTime(saved.submitted_at) ? saved.submitted_at : null;
  // Resuming or downloading an older response must not upgrade the way it was collected.
  if (saved.protocol !== PROTOCOL && (state.started_at || state.submitted_at || state.response_id)) state.protocol = 1;
  if (state.submitted_at) state.step = "done";
  else if (saved.step !== "done" && STEPS.includes(saved.step)) state.step = saved.step;
  if (Number.isInteger(saved.clip_index) && saved.clip_index >= 0 && saved.clip_index < CLIPS.length)
    state.clip_index = saved.clip_index;
  for (const field of ["device", "browser", "screen"])
    state.environment[field] = text(saved.environment?.[field], MAX_ENVIRONMENT_TEXT);
  for (const clip of CLIPS) {
    const from = saved.clips?.[clip];
    if (!from || typeof from !== "object") continue;
    const to = state.clips[clip];
    to.playback = PLAYBACK.includes(from.playback) ? from.playback : "";
    to.watched = from.watched === true && to.playback !== "";
    to.interrupted = from.interrupted === true;
    for (const field of FIELDS) to[field] = text(from[field]);
    to.unclear = FIELDS.filter((field) => Array.isArray(from.unclear) && from.unclear.includes(field));
  }
  if (Array.isArray(saved.pairs))
    saved.pairs.slice(0, PAIR_COUNT).forEach((from, i) => {
      if (!from || typeof from !== "object") return;
      const to = state.pairs[i];
      if (Array.isArray(from.clips)) to.clips = [0, 1].map((k) => (isLetter(from.clips[k]) ? from.clips[k] : ""));
      to.easier = isLetter(from.easier) || NOT_EITHER.includes(from.easier) ? from.easier : "";
      to.detail = text(from.detail);
    });
  state.notes = text(saved.notes);
  return state;
}

// What stops the pairing step: a pair with a clip missing, a clip paired with itself, or a clip in two pairs.
export function pairProblems(pairs) {
  const problems = [];
  const seen = new Map();
  pairs.forEach((pair, i) => {
    const [first, second] = pair.clips;
    if (!first || !second) problems.push(`Choose both clips for moment ${i + 1}.`);
    else if (!isLetter(first) || !isLetter(second)) problems.push(`Moment ${i + 1} must use clips A to H.`);
    else if (first === second) problems.push(`Moment ${i + 1} uses clip ${first} twice.`);
    for (const clip of new Set(pair.clips.filter(isLetter))) {
      if (seen.has(clip)) problems.push(`Clip ${clip} is in moments ${seen.get(clip) + 1} and ${i + 1}.`);
      else seen.set(clip, i);
    }
  });
  return problems;
}

// The pair's chosen version, kept only while it names one of the pair's clips (or neither, or unclear).
export function validEasier(pair) {
  return pair.clips.includes(pair.easier) || NOT_EITHER.includes(pair.easier) ? pair.easier : "";
}

// Everything left before the answers can be submitted. `blocking` items stop the submission; the
// others are reminders (a clip with no answer and no "unclear").
export function readiness(state) {
  const items = [];
  for (const clip of CLIPS) {
    const answer = state.clips[clip];
    if (!answer.watched || !PLAYBACK.includes(answer.playback))
      items.push({ blocking: true, text: `Watch clip ${clip}.` });
    else if (FIELDS.every((field) => !answer[field].trim() && !answer.unclear.includes(field)))
      items.push({ blocking: false, text: `Clip ${clip} has no answers. Mark a field unclear if you had to guess.` });
  }
  for (const problem of pairProblems(state.pairs)) items.push({ blocking: true, text: problem });
  state.pairs.forEach((pair, i) => {
    if (!validEasier(pair))
      items.push({ blocking: true, text: `Say which version of moment ${i + 1} was easier to recognise, if either.` });
  });
  return items;
}

// The device, browser and screen to prefill, from what the browser reports. The viewer can correct them.
export function guessDevice(userAgent = "", touchPoints = 0) {
  if (/iPhone|iPod/.test(userAgent)) return "iPhone";
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) return "iPad";
  if (/Android/.test(userAgent)) return /Mobile/.test(userAgent) ? "Android phone" : "Android tablet";
  if (/CrOS/.test(userAgent)) return "Chromebook";
  if (/Macintosh|Mac OS X/.test(userAgent)) return "Mac";
  if (/Windows/.test(userAgent)) return "Windows computer";
  if (/Linux/.test(userAgent)) return "Linux computer";
  return "";
}

export function guessBrowser(userAgent = "") {
  const version = (pattern) => userAgent.match(pattern)?.[1]?.split(".")[0];
  const named = [
    ["Edge", /Edg(?:e|A|iOS)?\/([\d.]+)/],
    ["Opera", /OPR\/([\d.]+)/],
    ["Samsung Internet", /SamsungBrowser\/([\d.]+)/],
    ["Firefox", /(?:Firefox|FxiOS)\/([\d.]+)/],
    ["Chrome", /(?:Chrome|CriOS)\/([\d.]+)/],
  ];
  for (const [name, pattern] of named) {
    const found = version(pattern);
    if (found) return `${name} ${found}`;
  }
  const safari = /Safari\//.test(userAgent) && version(/Version\/([\d.]+)/);
  return safari ? `Safari ${safari}` : "";
}

export function describeScreen({ width, height, pixelRatio, innerWidth, innerHeight } = {}) {
  if (!(width > 0 && height > 0)) return "";
  const ratio = pixelRatio > 0 ? ` at ${Math.round(pixelRatio * 100) / 100}×` : "";
  const inner = innerWidth > 0 && innerHeight > 0 ? `, window ${innerWidth} × ${innerHeight}` : "";
  return `${width} × ${height}${ratio}${inner}`;
}

// The file a viewer downloads: their answers in clip order, the pairs, and the environment they gave
// beside the one the browser reported (`detected`). Nothing else about the viewer is recorded.
export function buildExport(state, detected = {}, now = new Date()) {
  return {
    format: FORMAT,
    protocol: state.protocol,
    study: STUDY,
    response_id: state.response_id,
    clip_order: [...CLIPS],
    clip_seconds: CLIP_SECONDS,
    started_at: state.started_at,
    submitted_at: state.submitted_at,
    exported_at: now.toISOString(),
    environment: { ...state.environment, detected },
    clips: CLIPS.map((clip) => {
      const answer = state.clips[clip];
      return {
        clip,
        watched: answer.watched,
        playback: answer.playback,
        interrupted: answer.interrupted,
        who: answer.who,
        risk: answer.risk,
        lights: answer.lights,
        unclear: [...answer.unclear],
      };
    }),
    pairs: state.pairs.map((pair) => ({ clips: [...pair.clips], easier: validEasier(pair), detail: pair.detail })),
    notes: state.notes,
  };
}

// What is wrong with an exported file, as messages (empty when it is a complete response).
export function validateExport(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return ["The file is not a JSON object."];
  if (data.format !== FORMAT) return [`Expected format ${FORMAT}, found ${JSON.stringify(data.format)}.`];
  const problems = [];
  if (data.study !== STUDY) problems.push(`Expected study ${STUDY}.`);
  if (data.clip_seconds !== CLIP_SECONDS) problems.push(`Expected clip_seconds to be ${CLIP_SECONDS}.`);
  if (typeof data.response_id !== "string" || !data.response_id.trim())
    problems.push("response_id must be a non-empty string.");
  if (JSON.stringify(data.clip_order) !== JSON.stringify(CLIPS)) problems.push("The clip order is not A to H.");
  for (const field of ["started_at", "submitted_at", "exported_at"])
    if (!isTime(data[field])) problems.push(`${field} is not a time.`);
  if (!data.environment || typeof data.environment !== "object") problems.push("The environment is missing.");
  const clips = Array.isArray(data.clips) ? data.clips : [];
  if (clips.length !== CLIPS.length || CLIPS.some((clip, i) => clips[i]?.clip !== clip))
    problems.push("The answers do not list clips A to H in order.");
  for (const answer of clips) {
    if (!answer || typeof answer !== "object") continue;
    if (FIELDS.some((field) => typeof answer[field] !== "string"))
      problems.push(`Clip ${answer.clip} has an answer that is not text.`);
    if (!Array.isArray(answer.unclear) || answer.unclear.some((field) => !FIELDS.includes(field)))
      problems.push(`Clip ${answer.clip} has an unknown unclear field.`);
    else if (new Set(answer.unclear).size !== answer.unclear.length)
      problems.push(`Clip ${answer.clip} repeats an unclear field.`);
    if (answer.watched !== true) problems.push(`Clip ${answer.clip} was not watched.`);
    if (!PLAYBACK.includes(answer.playback)) problems.push(`Clip ${answer.clip} needs playback "ended" or "error".`);
  }
  const pairs = Array.isArray(data.pairs) ? data.pairs : [];
  if (pairs.length !== PAIR_COUNT || pairs.some((pair) => !Array.isArray(pair?.clips) || pair.clips.length !== 2))
    problems.push(`Expected ${PAIR_COUNT} pairs of two clips.`);
  else {
    problems.push(...pairProblems(pairs));
    pairs.forEach((pair, i) => {
      if (!validEasier(pair)) problems.push(`Moment ${i + 1} has no valid choice of the easier version.`);
    });
  }
  return problems;
}

// The download's name: the submission time to the minute, so files from one viewer sort in order.
export function exportFilename(data) {
  const stamp = (data.submitted_at || data.exported_at || "").slice(0, 16).replace(":", "");
  return `viewer-check-${stamp || "answers"}.json`;
}
