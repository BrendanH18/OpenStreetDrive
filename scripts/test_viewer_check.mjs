import assert, { assertFields } from "./safe_assert.mjs";
import { createHash } from "node:crypto";
import { linkSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import {
  buildExport,
  CLIP_SECONDS,
  CLIPS,
  describeScreen,
  emptyClip,
  emptyPair,
  emptyState,
  exportFilename,
  FIELDS,
  FORMAT,
  guessBrowser,
  guessDevice,
  MAX_TEXT,
  NOT_EITHER,
  PAIR_COUNT,
  pairProblems,
  readiness,
  restoreState,
  STEPS,
  STUDY,
  validateExport,
  validEasier,
} from "../static/js/ui/viewer-check-data.js";
import {
  brakeOnset,
  CUES,
  EVENTS,
  momentClips,
  REVISION_LABELS,
  scoreExport,
  statedSeconds,
  tabulate,
  tallyMarkdown,
} from "../static/js/ui/viewer-check-score.js";
import { fails, node, tempTree } from "./check_support.mjs";
import { test } from "./named_checks.mjs";
import { parseArguments } from "./viewer_check_tally.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const RECOGNITION = "docs/validation/graphics-2026-12-12/recognition/";
const key = JSON.parse(read(`${RECOGNITION}key.json`));

// A viewer who answered everything, paired the moments as the key does and preferred the revised clip.
function answered({
  pairs = [
    ["C", "H"],
    ["G", "A"],
    ["F", "D"],
    ["B", "E"],
  ],
  easier = ["H", "G", "D", "B"],
} = {}) {
  const state = emptyState();
  state.response_id = "test-response";
  state.started_at = "2026-12-13T10:00:00.000Z";
  state.submitted_at = "2026-12-13T10:12:30.000Z";
  state.environment = { device: "iPhone", browser: "Safari 19", screen: "390 × 844 at 3×" };
  const words = {
    C: [
      "A person walks across the crosswalk from the left, the blue car slows.",
      "the crossing",
      "red brake lights at 1 s",
    ],
    H: ["A pedestrian in yellow crosses, our car stops", "crosswalk ahead", "brake lights red at 0.9 seconds"],
    A: ["Cyclist passes a parked car", "the car door", ""],
    G: ["A bike rider beside parked cars, a door opens", "door zone on the right", "none"],
    F: ["A car waits at the kerb", "it may pull out", "amber indicator on the right car"],
    D: ["A parked car waits with its signal on", "the parked car", "orange blinker, whole clip"],
    E: ["The car pulls out behind us", "behind", "signal"],
    B: ["Car merges into the lane after we pass", "behind the blue car", "left indicator"],
  };
  for (const clip of CLIPS) {
    const answer = state.clips[clip];
    answer.watched = true;
    answer.playback = "ended";
    [answer.who, answer.risk, answer.lights] = words[clip];
  }
  state.clips.E.unclear = ["risk"];
  state.pairs = pairs.map((clips, i) => ({ clips, easier: easier[i], detail: `detail ${i + 1}` }));
  return state;
}

test("the clip order, steps and empty answers match the worksheet", () => {
  assert.deepEqual(CLIPS, ["A", "B", "C", "D", "E", "F", "G", "H"]);
  assert.equal(CLIP_SECONDS, 3.5);
  assert.deepEqual(FIELDS, ["who", "risk", "lights"]);
  assert.equal(PAIR_COUNT, 4);
  assert.deepEqual(STEPS, ["intro", "viewing", "pairing", "submit", "done"]);
  const state = emptyState();
  assert.equal(state.format, FORMAT);
  assert.deepEqual(Object.keys(state.clips), CLIPS);
  assert.deepEqual(state.clips.A, emptyClip());
  assert.equal(state.pairs.length, PAIR_COUNT);
  assert.deepEqual(state.pairs[0], emptyPair());
  // The worksheet lists the same clips, in the same order, as the files beside it.
  const worksheet = read(`${RECOGNITION}README.md`);
  assert.deepEqual(
    [...worksheet.matchAll(/^\| \[([A-H])\]\(\1\.mp4\)/gm)].map((match) => match[1]),
    CLIPS,
  );
});

test("saved progress comes back whole, and bad or foreign values fall back to empty answers", () => {
  const state = answered();
  state.submitted_at = null;
  state.step = "pairing";
  state.clip_index = 7;
  assert.deepEqual(restoreState(JSON.parse(JSON.stringify(state))), state);
  assert.deepEqual(restoreState(null), emptyState());
  assert.deepEqual(restoreState({ format: "something-else/1", step: "done" }), emptyState());
  const broken = restoreState({
    format: FORMAT,
    step: "elsewhere",
    clip_index: 12,
    started_at: "not a time",
    environment: { device: 7, browser: "x".repeat(500) },
    clips: {
      A: { watched: "yes", playback: "paused", who: 3, unclear: ["who", "colour", "who"] },
      Z: { watched: true },
    },
    pairs: [{ clips: ["A", "Q"], easier: "Q", detail: "x".repeat(MAX_TEXT + 10) }, null, "pair"],
    notes: ["not text"],
  });
  assertFields(broken, { step: "intro", clip_index: 0, started_at: null });
  assert.equal(broken.environment.device, "");
  assert.equal(broken.environment.browser.length, 200);
  assertFields(broken.clips.A, { watched: false, playback: "", who: "" });
  assert.deepEqual(broken.clips.A.unclear, ["who"]);
  assert.equal("Z" in broken.clips, false);
  assert.deepEqual(broken.pairs[0].clips, ["A", ""]);
  assert.equal(broken.pairs[0].easier, "");
  assert.equal(broken.pairs[0].detail.length, MAX_TEXT);
  assert.deepEqual(broken.pairs[1], emptyPair());
  assert.equal(broken.notes, "");
  // Only the submission time locks the answers, even if the saved step disagrees.
  for (const submitted_at of [undefined, "not a time"]) {
    const saved = JSON.parse(JSON.stringify({ ...state, step: "done", submitted_at }));
    assert.deepEqual(restoreState(saved), { ...state, step: "intro" });
  }
  assert.equal(restoreState({ ...answered(), step: "viewing" }).step, "done");
});

test("pairing needs four distinct pairs and a choice that belongs to its pair", () => {
  assert.deepEqual(pairProblems(answered().pairs), []);
  const pairs = [{ clips: ["A", ""] }, { clips: ["B", "B"] }, { clips: ["C", "A"] }, { clips: ["D", "E"] }];
  assert.deepEqual(pairProblems(pairs), [
    "Choose both clips for moment 1.",
    "Moment 2 uses clip B twice.",
    "Clip A is in moments 1 and 3.",
  ]);
  assert.equal(validEasier({ clips: ["C", "H"], easier: "H" }), "H");
  assert.equal(validEasier({ clips: ["C", "H"], easier: "A" }), "");
  for (const value of NOT_EITHER) assert.equal(validEasier({ clips: ["C", "H"], easier: value }), value);
});

test("submission waits for every clip, pair and choice; a blank clip is only a reminder", () => {
  assert.deepEqual(readiness(answered()), []);
  const state = answered();
  state.clips.B.watched = false;
  state.clips.C.who = "";
  state.clips.C.risk = "";
  state.clips.C.lights = "";
  state.pairs[3].easier = "";
  const items = readiness(state);
  assert.deepEqual(
    items.map((item) => [item.blocking, item.text.split(".")[0]]),
    [
      [true, "Watch clip B"],
      [false, "Clip C has no answers"],
      [true, "Say which version of moment 4 was easier to recognise, if either"],
    ],
  );
  state.clips.C.unclear = ["who"];
  assert.equal(
    readiness(state).some((item) => item.text.startsWith("Clip C")),
    false,
  );
  assert.equal(readiness(emptyState()).filter((item) => item.blocking).length, 8 + 4 + 4);
});

test("the device, browser and screen are prefilled from what the browser reports", () => {
  const iphone =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1";
  const ipad =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15";
  const android =
    "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
  const edge =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.3650.12";
  const firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0";
  assert.equal(guessDevice(iphone, 5), "iPhone");
  assert.equal(guessDevice(ipad, 5), "iPad");
  assert.equal(guessDevice(ipad, 0), "Mac");
  assert.equal(guessDevice(android, 5), "Android phone");
  assert.equal(guessDevice(edge, 0), "Windows computer");
  assert.equal(guessDevice(firefox, 0), "Linux computer");
  assert.equal(guessDevice("", 0), "");
  assert.equal(guessBrowser(iphone), "Safari 19");
  assert.equal(guessBrowser(android), "Chrome 143");
  assert.equal(guessBrowser(edge), "Edge 143");
  assert.equal(guessBrowser(firefox), "Firefox 146");
  assert.equal(guessBrowser("curl/8"), "");
  assert.equal(
    describeScreen({ width: 390, height: 844, pixelRatio: 3, innerWidth: 390, innerHeight: 664 }),
    "390 × 844 at 3×, window 390 × 664",
  );
  assert.equal(describeScreen({ width: 1440, height: 900 }), "1440 × 900");
  assert.equal(describeScreen({}), "");
});

test("the export carries the schema version, times, answers in clip order and the environment", () => {
  const now = new Date("2026-12-13T10:13:00.000Z");
  const data = JSON.parse(JSON.stringify(buildExport(answered(), { page: "demo", plays_h264: true }, now)));
  assert.deepEqual(validateExport(data), []);
  assert.deepEqual(Object.keys(data), [
    "format",
    "protocol",
    "study",
    "response_id",
    "clip_order",
    "clip_seconds",
    "started_at",
    "submitted_at",
    "exported_at",
    "environment",
    "clips",
    "pairs",
    "notes",
  ]);
  assertFields(data, { format: "jev-viewer-check/1", protocol: 2, study: STUDY });
  const older = restoreState({ ...answered(), protocol: undefined });
  assert.equal(buildExport(older).protocol, 1, "opening and resaving an older answer keeps its original protocol");
  assert.equal(data.exported_at, now.toISOString());
  assert.deepEqual(data.environment, {
    device: "iPhone",
    browser: "Safari 19",
    screen: "390 × 844 at 3×",
    detected: { page: "demo", plays_h264: true },
  });
  assert.deepEqual(
    data.clips.map((answer) => answer.clip),
    CLIPS,
  );
  assert.deepEqual(Object.keys(data.clips[0]), [
    "clip",
    "watched",
    "playback",
    "interrupted",
    "who",
    "risk",
    "lights",
    "unclear",
  ]);
  assert.deepEqual(data.clips[4].unclear, ["risk"]);
  assert.deepEqual(data.pairs[0], { clips: ["C", "H"], easier: "H", detail: "detail 1" });
  assert.equal(exportFilename(data), "viewer-check-2026-12-13T1012.json");
  // (the study folder the export names holds the clips and the key)
  assert.equal(`${STUDY}/`, RECOGNITION);
});

test("an incomplete or foreign file is reported rather than scored as a response", () => {
  assert.deepEqual(validateExport(null), ["The file is not a JSON object."]);
  assert.match(validateExport({ format: "jev-results/1" })[0], /Expected format jev-viewer-check\/1/);
  const state = answered();
  state.clips.D.watched = false;
  state.pairs[1] = { clips: ["G", "C"], easier: "A", detail: "" };
  const data = buildExport(state);
  data.clips[0].unclear = ["colour"];
  delete data.submitted_at;
  assert.deepEqual(validateExport(data), [
    "submitted_at is not a time.",
    "Clip A has an unknown unclear field.",
    "Clip D was not watched.",
    "Clip C is in moments 1 and 2.",
    "Moment 2 has no valid choice of the easier version.",
  ]);
});

test("only this study, duration and a recorded playback outcome can supply evidence", () => {
  const state = answered();
  state.clips.A.interrupted = true; // An interrupted clip can still finish on the next attempt.
  const data = buildExport(state);
  assert.deepEqual(validateExport(data), []);
  const resumed = scoreExport(data, key);
  assertFields(resumed.clips[0], { played: true, interrupted: true });
  const tally = tabulate([resumed]);
  assertFields(tally, { valid: 1, restarted_clips: 1, unplayed_clips: 0, excluded_pairs: 0 });
  assert.match(tallyMarkdown(tally), /includes 1 clip completed after an interruption/);
  const invalid = [
    [{ ...data, study: "another study" }, /study/],
    [{ ...data, study: undefined }, /study/],
    [{ ...data, clip_seconds: 4 }, /clip_seconds/],
    [{ ...data, clip_seconds: "3.5" }, /clip_seconds/],
    [{ ...data, clip_seconds: undefined }, /clip_seconds/],
  ];
  for (const playback of [undefined, "", "paused", true]) {
    state.clips.A.playback = playback;
    assert.equal(restoreState(state).clips.A.watched, false);
    assert.equal(readiness(state)[0].blocking, true);
    invalid.push([buildExport(state), /Clip A.*playback/]);
  }
  for (const [file, reason] of invalid) {
    const score = scoreExport(JSON.parse(JSON.stringify(file)), key);
    assert.match(score.problems[0], reason);
    assertFields(score, { pairs_correct: 0, pairs_total: 0 });
    assert.deepEqual(score.clips, []);
    assert.deepEqual(score.pairs, []);
    assert.equal(tabulate([score]).valid, 0);
  }
});

test("the tally rejects merged, extra or swapped clips and repeated unclear fields", () => {
  const data = buildExport(answered());
  const [a, b, ...rest] = data.clips;
  const malformed = [
    [{ ...a, clip: "AB" }, ...rest],
    [...data.clips, null],
    [b, a, ...rest],
  ];
  const scores = malformed.map((clips) => scoreExport({ ...data, clips }, key));
  for (const score of scores) assert.match(score.problems[0], /clips A to H in order/);
  for (const answer of data.clips)
    if (key.clips[`${answer.clip}.mp4`].revision === "original") answer.unclear = Array(4).fill("risk");
  const repeated = scoreExport(data, key);
  assert.match(repeated.problems[0], /repeats an unclear field/);
  const result = tabulate([...scores, repeated]);
  assert.equal(result.rejected.length, 4);
  assert.deepEqual(result.unclear.original, { hits: 0, total: 0 });
});

test("the key pairs the clips as the worksheet's table does, and the clips are the ones it hashed", () => {
  assert.deepEqual(momentClips(key), {
    crossing: { original: "C", current: "H" },
    "door-zone": { original: "A", current: "G" },
    signal: { original: "F", current: "D" },
    departure: { original: "E", current: "B" },
  });
  assert.deepEqual(
    EVENTS.map((event) => event.drive),
    Object.keys(CUES),
  );
  const worksheet = read(`${RECOGNITION}README.md`);
  for (const event of EVENTS) {
    const clips = momentClips(key)[event.drive];
    assert.ok(
      worksheet.includes(`| ${event.title} | ${clips.original} | ${clips.current} | ${event.happened} |`),
      event.title,
    );
  }
  for (const [file, entry] of Object.entries(key.clips)) {
    const bytes = readFileSync(new URL(`${RECOGNITION}${file}`, root));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), entry.sha256, file);
    assert.equal(entry.frames / entry.fps, CLIP_SECONDS, file);
  }
  assert.equal(brakeOnset(key, "crossing", "current"), 11 / 12);
  assert.equal(brakeOnset(key, "door-zone", "current"), null);
  assert.deepEqual(REVISION_LABELS, { original: "original", current: "revised" });
});

test("a damaged key cannot supply partial scores or a table of recorded pairs", () => {
  const data = buildExport(answered());
  const reject = (bad) => {
    assert.throws(() => momentClips(bad), /Invalid answer key/);
    const score = scoreExport(data, bad);
    assert.match(score.problems[0], /Invalid answer key/);
    assert.equal(score.pairs_total, 0);
    assert.equal(tabulate([score]).valid, 0);
  };
  for (const bad of [null, {}, { clips: key.clips }, { ...key, clips: { ...key.clips, "I.mp4": {} } }]) reject(bad);
  for (const change of [
    { drive: "other" },
    { revision: "revised" },
    { revision: "original" },
    { fps: 0 },
    { fps: "12" },
    { frames: 41 },
    { fps: 24, frames: 84 },
  ]) {
    const bad = structuredClone(key);
    Object.assign(bad.clips["H.mp4"], change);
    reject(bad);
  }
  const missing = structuredClone(key);
  delete missing.clips["A.mp4"];
  reject(missing);
  const incomplete = structuredClone(key);
  delete incomplete.comparisons.signal.frame_ranges.brake_lit_original;
  reject(incomplete);
  for (const ranges of [
    undefined,
    [],
    [null],
    [[11]],
    [[11, "32"]],
    [[0.5, 1]],
    [[-1, 1]],
    [[11, 9]],
    [[11, 42]],
    [
      [11, 32],
      [32, 41],
    ],
  ]) {
    const bad = structuredClone(key);
    bad.comparisons.crossing.frame_ranges.brake_lit_current = ranges;
    reject(bad);
  }
});

test("a response is scored on its pairs, preferences, cues, unclear fields and stated brake time", () => {
  assert.equal(statedSeconds("red at 0,9 s"), 0.9);
  assert.equal(statedSeconds("about 1 second in"), 1);
  assert.equal(statedSeconds("red"), null);
  const score = scoreExport(buildExport(answered()), key);
  assert.deepEqual(score.problems, []);
  assertFields(score, { pairs_correct: 4, pairs_total: 4, unplayed_clips: 0 });
  assert.deepEqual(
    score.pairs.map((pair) => [pair.drive, pair.preferred]),
    [
      ["crossing", "revised"],
      ["door-zone", "revised"],
      ["signal", "revised"],
      ["departure", "revised"],
    ],
  );
  const byClip = Object.fromEntries(score.clips.map((clip) => [clip.clip, clip]));
  assert.deepEqual(byClip.C.cues, { person: true, crossing: true, braking: true });
  assert.deepEqual(byClip.A.cues, { cyclist: true, door: true, "parked car": true });
  assert.deepEqual(byClip.E.cues, { "pulls out": true, signal: true });
  assert.equal(byClip.E.unclear, 1);
  assert.equal(byClip.C.time_error_s, 0.08);
  assert.equal(byClip.H.time_error_s, 0.02);
  assert.equal(byClip.F.time_error_s, null);
  assertFields(byClip.H, { red: true, revision: "revised" });
  const wrong = scoreExport(
    buildExport(
      answered({
        pairs: [
          ["C", "A"],
          ["H", "G"],
          ["F", "D"],
          ["B", "E"],
        ],
        easier: ["neither", "unclear", "F", "B"],
      }),
    ),
    key,
  );
  assert.equal(wrong.pairs_correct, 2);
  assert.deepEqual(
    wrong.pairs.map((pair) => [pair.correct, pair.preferred]),
    [
      [false, "neither"],
      [false, "unclear"],
      [true, "original"],
      [true, "revised"],
    ],
  );
});

test("only an unambiguous brake-light onset is timed, with the original text kept for review", () => {
  const state = answered();
  state.clips.H.unclear = ["lights"];
  const scoreFor = (lights) => {
    state.clips.C.lights = lights;
    return scoreExport(buildExport(state), key);
  };
  for (const lights of [
    "The blue car’s red brake lights first brighten 0.92 seconds in.",
    "Brake lamps lit up at .92 SEC",
    "0,92 s: brake-lights on",
    "Red brake lights in clip C at 0.92s",
    "At around 0.92 seconds our brake lights came on",
    "The brake lights on the blue car turned red at 0.92 s",
  ]) {
    const score = scoreFor(lights);
    const clip = score.clips.find((item) => item.clip === "C");
    assert.equal(clip.stated_s, 0.92, lights);
    assertFields(tabulate([score]).brake_time, { answers: 1, within_half_second: 1, to_review: 1 });
  }
  for (const lights of [
    "amber indicator at 1 s",
    "1 s",
    "red traffic light at 1 s",
    "no brake lights at 1s",
    "brake lights go off at 1s",
    "brake lights for 1 second",
    "brake lights at 1s?",
    "brake lights at -1 s",
    "brake lights at 4 s",
    "brake lights at 1 secondhand",
    "brake lights at 1s and 2s",
    "brake lights at 1 or 2s",
    "brake lights, amber indicator at 1s",
    "brake lights turned blue at 1s",
    "brake lights. The blue car turned at 1s",
    "brake lights in clip H at 1s",
  ]) {
    const score = scoreFor(lights);
    const clip = score.clips.find((item) => item.clip === "C");
    assertFields(clip, { lights, stated_s: null, time_error_s: null, within_half_second: null });
    const result = tabulate([score]);
    assertFields(result.brake_time, { answers: 0, median_error_s: null, within_half_second: 0, to_review: 2 });
    assert.match(tallyMarkdown(result), /manual review/);
  }
});

test("the half-second window compares against the recorded frame before rounding", () => {
  const state = answered();
  const scores = [1.42, 1.415, 0.415, 0.42].map((seconds) => {
    state.clips.C.lights = `brake lights at ${seconds}s`;
    state.clips.H.lights = "";
    return scoreExport(buildExport(state), key);
  });
  assert.deepEqual(
    scores.map((score) => {
      const clip = score.clips.find((item) => item.clip === "C");
      return [clip.time_error_s, clip.within_half_second];
    }),
    [
      [0.5, false],
      [0.5, true],
      [0.5, false],
      [0.5, true],
    ],
  );
  const result = tabulate(scores);
  assertFields(result.brake_time, { answers: 4, median_error_s: 0.5, within_half_second: 2, to_review: 0 });
  assert.match(tallyMarkdown(result), /within 0\.5 s in 2\/4 answers/);
  assert.match(tallyMarkdown(result), /0\.50 s, rounded to hundredths/);

  // The endpoints count. Use a whole second for one revision so the boundary is exact in binary.
  const shifted = structuredClone(key);
  shifted.comparisons.crossing.frame_ranges.brake_lit_original[0][0] = 12;
  state.clips.C.lights = state.clips.H.lights = "brake lights at 1.5 seconds";
  assertFields(tabulate([scoreExport(buildExport(state), shifted)]).brake_time, { answers: 2, within_half_second: 1 });
});

test("the tally counts complete responses per moment and lists the files it left out", () => {
  const first = scoreExport(buildExport(answered()), key);
  const state = answered({ easier: ["C", "neither", "D", "unclear"] });
  state.response_id = "second-viewer";
  Object.assign(state.clips.C, { who: "", risk: "", lights: "1 s" });
  Object.assign(state.clips.H, { who: "", risk: "stripes", lights: "0.9 s" });
  const second = scoreExport(buildExport(state), key);
  const cues = Object.fromEntries(second.clips.map((clip) => [clip.clip, clip.cues]));
  assert.deepEqual(cues.C, { person: false, crossing: false, braking: false });
  assert.deepEqual(cues.H, { person: false, crossing: true, braking: false });
  const incomplete = scoreExport({ format: FORMAT, response_id: "half" }, key);
  const result = tabulate([first, second, incomplete]);
  assertFields(result, { responses: 3, valid: 2 });
  assert.deepEqual(
    result.rejected.map((item) => item.response_id),
    ["half"],
  );
  assert.deepEqual(result.moments.crossing.pairs, { hits: 2, total: 2 });
  assert.deepEqual(result.moments.crossing.preferred, { revised: 1, original: 1, neither: 0, unclear: 0 });
  assert.deepEqual(result.moments["door-zone"].preferred, { revised: 1, original: 0, neither: 1, unclear: 0 });
  assert.deepEqual(result.moments.crossing.cues.revised.person, { hits: 1, total: 2 });
  assert.deepEqual(result.moments.crossing.cues.revised.crossing, { hits: 2, total: 2 });
  assert.deepEqual(result.moments.crossing.cues.original.crossing, { hits: 1, total: 2 });
  assert.deepEqual(result.unclear.original, { hits: 2, total: 24 });
  assert.deepEqual(result.brake_time, { answers: 2, median_error_s: 0.02, within_half_second: 2, to_review: 2 });
  const markdown = tallyMarkdown(result);
  assert.match(markdown, /^2 of 3 responses complete\./);
  assert.match(markdown, /lower median error was 0\.02 s/);
  assert.match(markdown, /\| West 8th crossing \| 2\/2 \| 1 \| 1 \| 0 \| 0 \|/);
  assert.match(markdown, /\| The door zone \| door \| 2\/2 \| 2\/2 \|/);
  assert.match(markdown, /Left out half:/);
  const damaged = { ...buildExport(answered()), pairs: [{ clips: "A" }] };
  assert.ok(scoreExport(damaged, key).problems.length > 0);
});

test("a playback failure excludes the clip's answers and the recorded pair, including the preference", () => {
  const state = answered();
  state.clips.H.playback = "error";
  state.clips.H.interrupted = true;
  state.clips.H.unclear = ["who"];
  const score = scoreExport(buildExport(state), key);
  assertFields(score, { pairs_correct: 3, pairs_total: 3, unplayed_clips: 1 });
  assertFields(score.pairs[0], { correct: null, preferred: null });
  assertFields(score.clips.at(-1), { played: false, time_error_s: null });
  const tally = tabulate([scoreExport(buildExport(answered()), key), score]);
  assertFields(tally, { valid: 2, unplayed_clips: 1, restarted_clips: 0, excluded_pairs: 1 });
  assert.deepEqual(tally.moments.crossing.pairs, { hits: 1, total: 1 });
  assert.deepEqual(tally.moments.crossing.preferred, { revised: 1, original: 0, neither: 0, unclear: 0 });
  assert.deepEqual(tally.moments.crossing.cues.revised.person, { hits: 1, total: 1 });
  assert.deepEqual(tally.moments.crossing.cues.original.person, { hits: 2, total: 2 });
  assert.deepEqual(tally.unclear.revised, { hits: 0, total: 21 });
  assertFields(tally.brake_time, { answers: 3, to_review: 0 });
  assert.match(tallyMarkdown(tally), /Playback failed for 1 clip\..*excludes 1 recorded pair /);
  assert.match(tallyMarkdown(tally), /\| West 8th crossing \| 1\/1 \| 1 \| 0 \| 0 \| 0 \|/);
});

test("two failed clips of one moment exclude it once even if the viewer paired them separately", () => {
  const state = answered();
  state.clips.C.playback = state.clips.H.playback = "error";
  state.pairs[0] = { clips: ["A", "H"], easier: "A" };
  state.pairs[1] = { clips: ["G", "C"], easier: "G" };
  const score = scoreExport(buildExport(state), key);
  assertFields(score, { pairs_correct: 2, pairs_total: 3, unplayed_clips: 2 });
  const tally = tabulate([score]);
  assert.deepEqual(tally.moments.crossing.pairs, { hits: 0, total: 0 });
  assert.deepEqual(tally.moments["door-zone"].pairs, { hits: 0, total: 1 });
  assert.equal(tally.excluded_pairs, 1);

  for (const letter of CLIPS) state.clips[letter].playback = "error";
  const none = scoreExport(buildExport(state), key);
  assertFields(none, { pairs_correct: 0, pairs_total: 0, unplayed_clips: 8 });
  const empty = tabulate([none]);
  assertFields(empty, { valid: 1, unplayed_clips: 8, excluded_pairs: 4 });
  for (const moment of Object.values(empty.moments)) {
    assert.deepEqual(moment.pairs, { hits: 0, total: 0 });
    assert.deepEqual(moment.preferred, { revised: 0, original: 0, neither: 0, unclear: 0 });
  }
  assert.match(tallyMarkdown(empty), /8 clips.*4 recorded pairs/);
});

test("the tally script explains its usage and protects the answers and key from output aliases", () => {
  assert.deepEqual(parseArguments(["a.json", "--json", "-", "b.json"]), {
    help: false,
    files: ["a.json", "b.json"],
    options: { json: "-" },
  });
  assert.throws(() => parseArguments([]), /at least one answers file/);
  assert.throws(() => parseArguments(["a.json", "--keys", "k"]), /Unknown option --keys/);
  assert.throws(() => parseArguments(["a.json", "--review", "-"]), /--review needs a file path/);
  assert.throws(() => parseArguments(["a.json", "--review", "one.md", "--review", "two.md"]), /--review only once/);
  for (const flags of [
    ["--json", "--help"],
    ["--json", "--key", "key.json"],
    ["--key", "-h"],
    ["--review"],
    ["--review", "--json", "-"],
  ])
    assert.throws(() => parseArguments(["a.json", ...flags]), /needs a path/);
  const run = (...args) => node("viewer_check_tally.mjs", ...args);
  const help = run("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage: /);
  assert.match(help.stdout, /--review PATH.*Markdown worksheet.*manual timing review/);
  fails(run(), /at least one answers file/);

  const data = buildExport(answered());
  const partial = answered();
  partial.clips.H.playback = "error";
  partial.clips.C.lights = "amber indicator at 1 s";
  const directory = tempTree({
    "one.json": JSON.stringify(data),
    "other.json": JSON.stringify({ ...data, response_id: "second-viewer" }),
    "legacy.json": JSON.stringify({ ...data, protocol: undefined }),
    "partial.json": JSON.stringify(buildExport(partial)),
    "foreign.json": JSON.stringify({ ...data, study: "different" }),
    "bad-key.json": JSON.stringify({ clips: key.clips }),
    "key.json": JSON.stringify(key),
  });
  const one = join(directory, "one.json");
  const other = join(directory, "other.json");
  const keyFile = join(directory, "key.json");
  const output = join(directory, "tally.json");
  const review = join(directory, "timing.md");
  const report = run(one, one, other, "--key", keyFile, "--json", output, "--review", review);
  assert.equal(report.status, 0, report.stderr);
  assert.match(report.stdout, /^2 of 2 responses complete\./);
  assert.equal(JSON.parse(readFileSync(output)).tally.valid, 2);
  const empty = readFileSync(review, "utf8");
  assert.match(empty, /No crossing light answers need manual review/);
  assert.doesNotMatch(empty, /^\| \d+/m);
  const json = run(one, "--json", "-");
  assert.equal(json.status, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).tally.valid, 1, "--json - writes only JSON to standard output");
  assert.match(json.stderr, /^1 of 1 responses complete\./);
  const legacy = run(join(directory, "legacy.json"), one, "--json", "-");
  assert.equal(legacy.status, 0, legacy.stderr);
  const current = JSON.parse(legacy.stdout).tally;
  assertFields(current, { valid: 1, responses: 2 });
  assert.equal(current.moments.crossing.evidence.original.played, 1);
  assert.match(legacy.stderr, /viewing protocol cannot confirm/);
  const rejected = run(join(directory, "legacy.json"), "--json", "-");
  assert.equal(rejected.status, 0, rejected.stderr);
  assert.equal(JSON.parse(rejected.stdout).tally.moments.crossing.evidence.original.played, 0);
  assert.match(rejected.stderr, /No valid responses to review/);
  assert.doesNotMatch(rejected.stderr, /0\/0/);
  const mixed = run(join(directory, "foreign.json"), join(directory, "partial.json"), "--json", "-");
  assert.equal(mixed.status, 0, mixed.stderr);
  const { tally, scores } = JSON.parse(mixed.stdout);
  assertFields(tally, { valid: 1, responses: 2, unplayed_clips: 1, excluded_pairs: 1 });
  assert.deepEqual(tally.moments.crossing.pairs, { hits: 0, total: 0 });
  assertFields(tally.brake_time, { answers: 0, to_review: 1 });
  assert.equal(scores[1].clips.find((clip) => clip.clip === "C").lights, partial.clips.C.lights);
  assert.match(mixed.stderr, /Left out test-response: Expected study/);
  const beforeFailure = readFileSync(output, "utf8");
  const badKey = join(directory, "bad-key.json");
  fails(run(one, "--key", badKey, "--json", output, "--review", review), /Invalid answer key/);
  assert.equal(readFileSync(review, "utf8"), empty);
  assert.equal(readFileSync(output, "utf8"), beforeFailure);
  fails(run(one, "--review", one), /--review and --answer-1 need different files/);
  fails(run(one, "--review", directory), /--review must name a file/);
  for (const source of [one, other, keyFile, output]) {
    const before = readFileSync(source, "utf8");
    linkSync(source, `${source}.hard`);
    symlinkSync(source, `${source}.sym`);
    for (const target of [source, `${source}.hard`, `${source}.sym`]) {
      if (source !== output) fails(run(one, other, "--key", keyFile, "--json", target), /need different files/);
      fails(run(one, other, "--key", keyFile, "--json", output, "--review", target), /--review .*need different files/);
      assert.equal(readFileSync(output, "utf8"), beforeFailure);
      assert.equal(readFileSync(source, "utf8"), before);
      assert.equal(readFileSync(target, "utf8"), before);
    }
  }
});

test("the offline tally separates playback gaps, mismatches, unanswered clips and explicit uncertainty", () => {
  const state = answered({
    pairs: [
      ["C", "A"],
      ["H", "G"],
      ["F", "D"],
      ["B", "E"],
    ],
    easier: ["unclear", "neither", "unclear", "B"],
  });
  for (const letter of ["C", "H"])
    Object.assign(state.clips[letter], { playback: "error", interrupted: true, unclear: [...FIELDS] });
  for (const letter of ["A", "G"])
    Object.assign(state.clips[letter], { interrupted: true, who: " ", risk: "", lights: "\n" });
  state.clips.A.unclear = ["who", "lights"];
  delete state.clips.F.interrupted;
  state.clips.D.interrupted = "false";
  state.clips.E.interrupted = true;
  delete state.clips.B.interrupted;
  const directory = tempTree({ "answers.json": JSON.stringify(buildExport(state)) });
  const report = node("viewer_check_tally.mjs", join(directory, "answers.json"), "--json", "-");
  assert.equal(report.status, 0, report.stderr);
  const { moments } = JSON.parse(report.stdout).tally;
  const crossing = moments.crossing.evidence;
  assertFields(crossing.original, { played: 0, restarted: 0, unanswered: 0 });
  assert.deepEqual(crossing.revised.unclear, { who: 0, risk: 0, lights: 0 });
  assert.ok(report.stderr.includes("| West 8th crossing | 0/1 | – | – | – | – |"));
  assert.ok(report.stderr.includes("| West 8th crossing | revised | 0/1 | – | – | – | – | – | – |"));
  const door = moments["door-zone"].evidence;
  assert.deepEqual(door.matches_by_playback.restarted, { hits: 0, total: 1 });
  assert.deepEqual(door.original.unclear, { who: 1, risk: 0, lights: 1 });
  assert.equal(door.original.unanswered, 0);
  assert.equal(door.revised.unanswered, 1);
  assert.ok(report.stderr.includes("| The door zone | 1/1 | – | 0/1 | – | – |"));
  assert.deepEqual(moments.signal.evidence.matches_by_playback.unknown, { hits: 1, total: 1 });
  assert.equal(moments.signal.evidence.revised.interruption_unknown, 1);
  assert.ok(report.stderr.includes("| Waiting for a gap | 1/1 | – | – | 1/1 | 1/1 |"));
  assert.deepEqual(moments.departure.evidence.matches_by_playback.restarted, { hits: 1, total: 1 });
  assert.match(report.stderr, /No confirmed uninterrupted viewing of both clips for West 8th crossing/);
  assert.doesNotMatch(report.stderr, /0\/0|test-response|detail 1/);
});

test("the timing worksheet keeps exactly the untimed crossing answers in valid response order", () => {
  const timed = answered();
  timed.clips.C.lights = "brake lights at 0.917 s"; // A zero error after rounding is still timed.
  timed.clips.H.lights = " \r\n ";
  const both = answered();
  both.response_id = "private-both";
  both.clips.C.lights = "Feux éteints | rouges & <img src=x>\r\n# `on`\n![look](https://example.org)\r| 9 |";
  both.clips.C.interrupted = true;
  both.clips.C.unclear = ["risk"];
  both.clips.H.unclear = ["lights"]; // The normally timed text now needs review.
  const duplicate = structuredClone(both);
  duplicate.clips.C.lights = "later download";
  const partial = answered();
  partial.response_id = "private-partial";
  partial.clips.C.playback = "error";
  partial.clips.C.lights = "failed clip";
  partial.clips.H.lights = "after the pedestrian moved";
  const directory = tempTree({
    "invalid.json": JSON.stringify({ ...buildExport(both), submitted_at: null }),
    "timed.json": JSON.stringify(buildExport(timed)),
    "both.json": JSON.stringify(buildExport(both)),
    "copy.json": JSON.stringify(buildExport(duplicate)),
    "partial.json": JSON.stringify(buildExport(partial)),
  });
  const files = ["invalid", "timed", "both", "copy", "partial", "partial"].map((name) =>
    join(directory, `${name}.json`),
  );
  const review = join(directory, "review.md");
  const run = (...args) => node("viewer_check_tally.mjs", ...files, "--json", "-", ...args);
  const report = run("--review", review);
  assert.equal(report.status, 0, report.stderr);
  assert.deepEqual(report, run(), "requesting the worksheet leaves the JSON and tally unchanged");
  const { tally } = JSON.parse(report.stdout);
  assertFields(tally, { responses: 4, valid: 3, unplayed_clips: 1, excluded_pairs: 1 });
  assertFields(tally.brake_time, { answers: 1, to_review: 3 });
  const { evidence } = tally.moments.crossing;
  assert.deepEqual(evidence.matches_by_playback, {
    uninterrupted: { hits: 1, total: 1 },
    restarted: { hits: 1, total: 1 },
    unknown: { hits: 0, total: 0 },
  });
  assertFields(evidence.original, { played: 2, restarted: 1 });
  assert.deepEqual(evidence.original.unclear, { who: 0, risk: 1, lights: 0 });
  assert.ok(report.stderr.includes("| West 8th crossing | 2/3 | 1/1 | 1/1 | – | 0/2 |"));
  assert.ok(report.stderr.includes("| West 8th crossing | original | 2/3 | 1/2 | 0/2 | 0/2 | 1/2 | 0/2 | 0/2 |"));
  assert.ok(report.stderr.includes("| West 8th crossing | revised | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 1/3 | 0/3 |"));
  const breakdown = report.stderr.split("## Playback and uncertain answers")[1];
  assert.doesNotMatch(breakdown, /No confirmed uninterrupted|private-|Feux/);
  const sheet = readFileSync(review, "utf8");
  assert.match(sheet, /Lights marked unclear .*Playback interrupted .*Viewer’s words .*Reviewer’s judgement/);
  assert.doesNotMatch(
    sheet,
    /private-|test-response|iPhone|Safari|390 × 844|\.json|detail 1|failed clip|later download/,
  );
  assert.ok(!sheet.includes(directory));
  const rows = sheet.split("\n").filter((line) => /^\| \d+ /.test(line));
  assert.equal(rows.length, tally.brake_time.to_review);
  const escaped = [
    "Feux éteints &#124; rouges &amp; &lt;img src=x&gt;",
    "&#35; &#96;on&#96;",
    "!&#91;look&#93;(https&#58;//example.org)",
    "&#124; 9 &#124;",
  ].join("<br>");
  assert.deepEqual(rows, [
    `| 2 | C | no | yes | ${escaped} | |`,
    "| 2 | H | yes | no | brake lights red at 0.9 seconds | |",
    "| 3 | H | no | no | after the pedestrian moved | |",
  ]);
});

test("the worksheet follows a custom key and keeps the usual Markdown tally on stdout", () => {
  const shuffled = structuredClone(key);
  const clips = shuffled.clips;
  [clips["H.mp4"], clips["F.mp4"]] = [clips["F.mp4"], clips["H.mp4"]];
  const state = answered();
  state.clips.H.lights = "now a different moment";
  state.clips.F.lights = "~~red~~ or *amber*? \u2028www.example.org";
  delete state.clips.F.interrupted;
  const data = buildExport(state);
  const directory = tempTree({ "data.json": JSON.stringify(data), "key.json": JSON.stringify(shuffled) });
  const review = join(directory, "timing.md");
  const report = node(
    "viewer_check_tally.mjs",
    join(directory, "data.json"),
    "--key",
    join(directory, "key.json"),
    "--review",
    review,
  );
  assert.equal(report.status, 0, report.stderr);
  assert.ok(report.stdout.startsWith(tallyMarkdown(tabulate([scoreExport(data, shuffled)]))));
  assert.ok(report.stdout.includes("| West 8th crossing | revised | 1/1 | 0/1 | 1/1 | 0/1 | 0/1 | 0/1 | 0/1 |"));
  const sheet = readFileSync(review, "utf8");
  assert.doesNotMatch(sheet, /now a different moment|original|revised/);
  assert.ok(
    sheet.includes(
      "| 1 | F | no | unknown | &#126;&#126;red&#126;&#126; or &#42;amber&#42;? <br>www&#46;example.org | |",
    ),
  );
});

test("neither the page nor the answer module gives away the pairs", () => {
  const page = read("static/js/ui/viewer-check.js");
  const data = read("static/js/ui/viewer-check-data.js");
  assert.doesNotMatch(data, /(?:key\.json|viewer-check-score\.js)["'`]|fetch\s*\(/);
  for (const { original, current } of Object.values(momentClips(key))) {
    for (const [a, b] of [
      [original, current],
      [current, original],
    ]) {
      const pair = new RegExp(`["']${a}["']\\s*,\\s*["']${b}["']`);
      assert.doesNotMatch(page, pair);
      assert.doesNotMatch(data, pair);
    }
  }
  // The page makes no request beyond its own clips and key.
  assert.equal(page.match(/fetch\s*\(/g).length, 2);
  assert.equal(page.match(/fetch\s*\(\s*`\$\{ASSETS\}/g).length, 2);
});
