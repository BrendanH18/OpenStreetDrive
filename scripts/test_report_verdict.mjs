import { test } from "node:test";
import assert, { assertFields } from "./safe_assert.mjs";

const { challengeById, challengeConfig } = await import("../static/js/lab/challenges.js");
const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const { driveNews, reportNumber, reportVerdict, storageProblem } = await import("../static/js/lab/report-verdict.js");
const { gapBetween, keyMoment, momentScene, momentTime, situationTime } = await import(
  "../static/js/lab/key-moment.js"
);
const { rivalOf, speedDifference, speedDifferenceText, versusLine, versusMeasures } = await import(
  "../static/js/lab/versus-glance.js"
);

const challenge = challengeById("right-on-red");
const road = ROAD_TESTS[0];
const clean = (drive = challenge, extra = {}) => ({
  driver: "manual",
  status: "arrived",
  qualified: true,
  score: 86,
  grade: "B",
  progress: 1,
  collisions: 0,
  red_lights: 0,
  stop_signs: 0,
  failed_to_yield: 0,
  off_road_s: 0,
  resets: 0,
  incidents: [],
  parking: drive.park ? { result: "parked", within_kerb: true } : undefined,
  config: challengeConfig(drive),
  ...extra,
});
const event = (type, at_s, message = type) => ({ type, at_s, at_m: at_s * 8, message });

test("The verdict is the challenge's own, the examiner's, or for a free drive just how it ended", () => {
  assert.deepEqual(reportVerdict(challenge, clean()), { result: "clean", title: "Clean arrival" });
  assert.equal(reportVerdict(challenge, clean(challenge, { red_lights: 1, score: 100 })).title, "Not clean yet");
  for (const hard_brakes of [0, 1]) {
    const incidents = hard_brakes ? [event("hard_brake", 2), event("reset", 3)] : [];
    const reset = clean(challenge, { resets: 1, hard_brakes, incidents });
    const verdict = reportVerdict(challenge, reset);
    assertFields(verdict, { result: "failed", title: "Not clean yet" });
    const moment = keyMoment(challenge, reset);
    assert.equal(moment.kind, "fail");
    if (hard_brakes) assert.equal(moment.incident.type, "reset");
  }
  assert.equal(reportVerdict(challenge, { status: "arrived", config: {} }).result, "unavailable");
  assert.equal(reportVerdict(road, clean(road)).title, "Pass");
  assert.equal(reportVerdict(road, clean(road, { red_lights: 1 })).title, "Fail");
  const free = { status: "arrived", incidents: [] };
  assert.equal(reportVerdict(null, free).title, "Clean drive");
  assert.equal(reportVerdict(null, { ...free, incidents: [event("hard_brake", 4)] }).title, "You arrived");
  assert.equal(reportVerdict(null, { ...free, status: "finished" }).title, "Drive finished");
  assert.equal(reportVerdict(null, { ...free, status: "error" }).title, "The simulator stopped");
});

test("The one number is the coaching score, else the share of the route, else nothing", () => {
  assert.deepEqual(reportNumber(clean()), { value: "86", unit: "out of 100", note: "Grade B" });
  assert.deepEqual(reportNumber(clean(challenge, { qualified: false, status: "finished", progress: 0.4 })), {
    value: "40%",
    unit: "of the way there",
  });
  assert.equal(reportNumber({ qualified: false, status: "arrived" }), null);
});

test("The moment that mattered is the worst failure, not the first event", () => {
  const report = clean(challenge, {
    status: "finished",
    red_lights: 1,
    collisions: 1,
    incidents: [event("hard_brake", 3), event("red_lights_run", 9, "Red light"), event("collisions", 21, "Collision")],
  });
  const moment = keyMoment(challenge, report);
  assert.deepEqual([moment.kind, moment.title, momentTime(moment)], ["fail", "Collision", "0:21"]);
  assert.ok(moment.text && moment.advice);
  assert.equal(keyMoment(challenge, clean()).kind, "clean");
  assert.equal(keyMoment(challenge, clean(challenge, { status: "finished" })).kind, "end");
  assert.equal(keyMoment(challenge, { status: "arrived", config: {} }), null);
  assert.equal(keyMoment(null, { incidents: [event("hard_brake", 3, "Hard braking")] }).title, "Hard braking");
  assert.equal(keyMoment(null, {}).kind, "clean");
});

test("A road test's moment is its automatic failure, else its dearest mark", () => {
  const failed = clean(road, { red_lights: 1, incidents: [event("turn_no_signal", 5), event("red_lights_run", 35)] });
  assert.deepEqual([keyMoment(road, failed).kind, keyMoment(road, failed).incident.at_s], ["fail", 35]);
  const marked = keyMoment(road, clean(road, { incidents: [event("turn_no_signal", 5)] }));
  assert.deepEqual([marked.kind, marked.incident.at_s], ["note", 5]);
  assert.equal(keyMoment(road, clean(road)).kind, "clean");
});

const AT = "2026-12-01T10:00:00Z";
// A recording as lab/recorder.js keeps it, with only what the picture reads.
const body = (id, x, y = 0, half = [2.2, 0.9]) => ({
  id,
  x,
  y,
  v: 10,
  a: 0,
  center: [x, y],
  obb: () => ({ center: [x, y], heading: 0, halfLength: half[0], halfWidth: half[1] }),
});
const frames = Array.from({ length: 41 }, (_, i) => ({
  t: 100 + i / 2,
  night: false,
  state: {
    drive: { elapsed: i / 2, startedAt: AT },
    world: {
      weather: "dry",
      ego: body("ego", i * 4),
      npcs: [body("challenge-van", 90), body("passer-by", 20, 30)],
      parked: { list: [body("parked", 60, 4)] },
      crowd: { list: [] },
      challenge: { triggered: i >= 10 },
    },
  },
}));
const recorder = { recordingId: "r1", branched: false, frames };
const recorded = { ...clean(), recording_id: "r1", started_at: AT };
const straight = (length) => [
  [0, 0],
  [length, 0],
];

test("The situation of a clean drive is where you came closest to the challenge's own actors", () => {
  assert.equal(gapBetween({ x: 0, y: 0, psi: 0, half: [2, 1] }, { x: 7, y: 0, psi: 0, half: [2, 1] }), 3);
  // (the van stands at 90 m and the car covers 8 m/s: closest between 11 and 11.5 s)
  const at = situationTime(frames);
  assert.ok(at >= 10.5 && at <= 12, `closest at ${at} s`);
  assert.equal(situationTime(frames.slice(10)), null);
});

test("The picture holds the car, its way and who it was about, only from this session's recording", () => {
  const moment = { kind: "fail", incident: event("collisions", 11, "Collision") };
  const scene = momentScene(recorder, { ...recorded, incidents: [moment.incident] }, moment);
  assert.equal(scene.hit, true);
  assert.equal(scene.others.find((o) => o.about).id, "challenge-van");
  assert.ok(scene.before.length > 5 && scene.after.length > 2);
  assert.equal(momentScene(recorder, { ...recorded, recording_id: "another" }, moment), null);
  assert.equal(momentScene(recorder, recorded, { kind: "fail", incident: event("collisions", 300) }), null);
});

test("News says only what the records support", () => {
  const verdictOf = () => ({ pass: true });
  const texts = (given) => driveNews({ report: clean(), clean: true, verdictOf, ...given }).map((n) => n.text);
  assert.deepEqual(texts({}), ["Your first clean arrival here"]);
  assert.deepEqual(texts({ before: { completed: true, best_score: 80 }, run: 3 }), [
    "New best, 6 points above 80",
    "3 clean drives in a row",
  ]);
  assert.deepEqual(texts({ before: { completed: true, best_score: 95 }, run: 1 }), []);
  assert.deepEqual(texts({ clean: false, before: null, run: 4 }), []);
  assert.deepEqual(texts({ roadTest: true, before: null, change: { stage: "Novice", finished: [] } }), [
    "You are now a novice",
    "Your first pass of this test",
  ]);
  assert.deepEqual(texts({ clean: false, change: { stage: null, finished: [{ name: "Night" }] } }), [
    "Night shown on your licence",
  ]);
});

test("Storage that is full or blocked is said plainly, and saved drives say nothing", () => {
  const full = { getItem: () => null };
  const blocked = {
    getItem: () => {
      throw new Error("denied");
    },
  };
  assert.equal(storageProblem(true, { saved: true }, full), null);
  assert.equal(storageProblem(true, null, full), null);
  for (const raw of ["{", "{}", "[null]"]) {
    assert.match(storageProblem(false, null, { getItem: () => raw }), /saved drive history could not be read/);
  }
  assert.equal(
    storageProblem(false, { saved: false }, full),
    "This browser’s storage is full, so this drive and your progress were not kept. Export the report if you want it.",
  );
  assert.equal(
    storageProblem(true, { saved: false }, full),
    "This browser’s storage is full, so your progress was not kept. Export the report if you want it.",
  );
  assert.equal(
    storageProblem(false, null, blocked),
    "This browser is not letting the game save anything, so this drive was not kept. Export the report if you want it.",
  );
});

const parts = (comfort, margin) => ({ progress: 100, comfort, margin });
const row = (id, label, extra) => ({ id, label, matched: true, pass: true, failures: [], ...extra });
const versus = (you, jev = {}) => ({
  you: { id: "you", label: "You", pass: true, reasons: [], time_s: 50, score: 60, parts: parts(60, 60), ...you },
  rows: [
    row("rules", "Rules", { time_s: 55, score: 62, parts: parts(62, 60) }),
    row("jev", "Jev", { time_s: 54, score: 70, parts: parts(64, 95), ...jev }),
  ],
});

test("The comparison leads with a different verdict, else the measure furthest apart", () => {
  assert.equal(rivalOf(versus()).id, "jev");
  assert.equal(versusLine(versus({ pass: false, reasons: ["red light"] })), "Jev passed where you did not.");
  assert.equal(versusLine(versus({}, { pass: false })), "You passed where Jev failed.");
  assert.equal(versusLine(versus()), "You left less room than Jev, by 35 points.");
  assert.equal(versusLine(versus({ parts: parts(64, 95), time_s: 54 })), "You and Jev both passed.");
  assert.equal(versusLine({ you: versus().you, rows: [{ id: "jev", matched: false }] }), null);
});

test("Every measure runs from worse to better, and a drive that stopped short is not called quicker", () => {
  const measures = versusMeasures(versus());
  const at = (m, id) => m.drivers.find((d) => d.id === id).at;
  const time = measures.find((m) => m.key === "time");
  assert.ok(at(time, "you") > at(time, "jev") && at(time, "jev") > at(time, "rules"));
  assert.ok(measures.every((m) => m.drivers.every((d) => d.at >= 0 && d.at <= 1)));
  const short = versusMeasures(versus({ pass: false, reasons: ["timeout", "collision"], time_s: 9 }));
  assert.deepEqual(
    short.map((m) => m.key),
    ["margin", "score"],
  );
  const rivalMeasures = (outcome) =>
    versusMeasures(versus({}, { pass: false, time_s: 9, ...outcome }))
      .filter((m) => m.drivers.some((d) => d.id === "jev"))
      .map((m) => m.key)
      .join(",");
  for (const outcome of [{ failures: ["stuck"] }, { failures: ["simulation error"] }, { arrived: false }])
    assert.equal(rivalMeasures(outcome), "margin,score");
  assert.equal(rivalMeasures({ failures: ["red light"] }), "time,comfort,margin,score");
});

test("Speeds along the route are compared where both recordings have them", () => {
  const route = straight(200);
  const drive = (speed) => Array.from({ length: 51 }, (_, i) => ({ x: i * 4, y: 0, kmh: speed(i * 4) }));
  const difference = speedDifference(
    drive((x) => (x > 100 && x < 140 ? 10 : 40)),
    drive(() => 40),
    route,
  );
  assert.ok(difference.widest.from_m >= 96 && difference.widest.to_m <= 144, JSON.stringify(difference.widest));
  assert.match(speedDifferenceText(difference, "Jev"), /^Furthest apart 1\d\d m in: you at 10 km\/h, Jev at 40\.$/);
  const same = speedDifference(
    drive(() => 40),
    drive(() => 41),
    route,
  );
  assert.equal(speedDifferenceText(same, "Jev"), "You and Jev kept much the same speed all the way.");
  assert.equal(
    speedDifference(
      drive(() => 40).slice(0, 5),
      drive(() => 40),
      route,
    ),
    null,
  );
});
