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
  assertFields(data, { format: "jev-viewer-check/1", study: STUDY });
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

test("a response is scored on its pairs, preferences, cues, unclear fields and stated brake time", () => {
  assert.equal(statedSeconds("red at 0,9 s"), 0.9);
  assert.equal(statedSeconds("about 1 second in"), 1);
  assert.equal(statedSeconds("red"), null);
  const score = scoreExport(buildExport(answered()), key);
  assert.deepEqual(score.problems, []);
  assert.equal(score.pairs_correct, 4);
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
  assert.deepEqual(result.brake_time, { answers: 4, median_error_s: 0.02, within_half_second: 4 });
  const markdown = tallyMarkdown(result);
  assert.match(markdown, /^2 of 3 responses complete\./);
  assert.match(markdown, /lower median error was 0\.02 s/);
  assert.match(markdown, /\| West 8th crossing \| 2\/2 \| 1 \| 1 \| 0 \| 0 \|/);
  assert.match(markdown, /\| The door zone \| door \| 2\/2 \| 2\/2 \|/);
  assert.match(markdown, /Left out half:/);
  // A clip that could not play is left out of the counts; a damaged pair is a problem, not a crash.
  const failed = answered();
  failed.clips.H.playback = "error";
  const unplayed = tabulate([first, scoreExport(buildExport(failed), key)]);
  assert.equal(unplayed.unplayed_clips, 1);
  assert.deepEqual(unplayed.moments.crossing.cues.revised.person, { hits: 1, total: 1 });
  assert.match(tallyMarkdown(unplayed), /Left out 1 clip answers/);
  const damaged = { ...buildExport(answered()), pairs: [{ clips: "A" }] };
  assert.ok(scoreExport(damaged, key).problems.length > 0);
});

test("the tally script explains its usage and protects the answers and key from output aliases", () => {
  assert.deepEqual(parseArguments(["a.json", "--json", "-", "b.json"]), {
    help: false,
    files: ["a.json", "b.json"],
    options: { json: "-" },
  });
  assert.throws(() => parseArguments([]), /at least one answers file/);
  assert.throws(() => parseArguments(["a.json", "--keys", "k"]), /Unknown option --keys/);
  for (const flags of [
    ["--json", "--help"],
    ["--json", "--key", "key.json"],
    ["--key", "-h"],
  ])
    assert.throws(() => parseArguments(["a.json", ...flags]), /needs a path/);
  const run = (...args) => node("viewer_check_tally.mjs", ...args);
  const help = run("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage: /);
  fails(run(), /at least one answers file/);

  const data = buildExport(answered());
  const directory = tempTree({
    "one.json": JSON.stringify(data),
    "other.json": JSON.stringify({ ...data, response_id: "second-viewer" }),
    "key.json": JSON.stringify(key),
  });
  const one = join(directory, "one.json");
  const other = join(directory, "other.json");
  const keyFile = join(directory, "key.json");
  const output = join(directory, "tally.json");
  const report = run(one, one, other, "--key", keyFile, "--json", output);
  assert.equal(report.status, 0, report.stderr);
  assert.match(report.stdout, /^2 of 2 responses complete\./);
  assert.equal(JSON.parse(readFileSync(output)).tally.valid, 2);
  const json = run(one, "--json", "-");
  assert.equal(json.status, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).tally.valid, 1, "--json - writes only JSON to standard output");
  assert.match(json.stderr, /^1 of 1 responses complete\./);
  for (const source of [one, other, keyFile]) {
    const before = readFileSync(source, "utf8");
    linkSync(source, `${source}.hard`);
    symlinkSync(source, `${source}.sym`);
    for (const target of [source, `${source}.hard`, `${source}.sym`]) {
      fails(run(one, other, "--key", keyFile, "--json", target), /need different files/);
      assert.equal(readFileSync(source, "utf8"), before);
      assert.equal(readFileSync(target, "utf8"), before);
    }
  }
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
