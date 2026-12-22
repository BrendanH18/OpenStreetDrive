// Your licence (static/js/lab/licence.js): every drive in the library shows a skill, every skill can be shown with
// drives to spare, the stages follow the skills and the road tests, stars restate the saved score, and a run of
// clean drives never runs out with time. Old and broken saved records still count for what they hold.
// node --experimental-default-type=module scripts/test_licence.mjs
import { test } from "node:test";
import assert from "./safe_assert.mjs";

const { CHALLENGES, COMPOUND_DRIVES, challengeById, challengeConfig } = await import("../static/js/lab/challenges.js");
const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const {
  SKILLS,
  cleanRun,
  driveSkills,
  licence,
  licenceChange,
  licenceDrive,
  nextStarText,
  recordStars,
  starTotal,
  starsFor,
} = await import("../static/js/lab/licence.js");

const drives = [...CHALLENGES, ...COMPOUND_DRIVES];
const AT = "2026-12-01T10:00:00Z";
const record = (drive, extra = {}) => ({
  version: drive.version || 1,
  attempts: 1,
  completed: true,
  best_score: 85,
  last_at: AT,
  ...extra,
});
const records = (list, extra) => Object.fromEntries(list.map((d) => [d.id, record(d, extra)]));
const passed = (tests) =>
  Object.fromEntries(
    tests.map((t) => [
      t.id,
      {
        version: t.version || 1,
        attempts: 1,
        passes: 1,
        best: { pass: true, demerits: 2, fails: 0, at: AT },
        last_at: AT,
      },
    ]),
  );
const model = (list = [], tests = []) =>
  licence({ drives, tests: ROAD_TESTS, records: records(list), testRecords: passed(tests) });

test("Every challenge, compound drive and road test shows at least one skill", () => {
  // (a new hazard needs a line in lab/licence.js HAZARD_SKILLS)
  assert.deepEqual(
    [...drives, ...ROAD_TESTS].filter((d) => !driveSkills(d).length).map((d) => `${d.id} (${d.hazard})`),
    [],
  );
});

test("Each skill has more drives to choose from than it needs", () => {
  for (const skill of SKILLS) {
    const choices = [...drives, ...ROAD_TESTS].filter((d) => driveSkills(d).includes(skill.id)).length;
    assert.ok(choices > skill.need, `${skill.name}: ${choices} drives for ${skill.need} needed`);
  }
});

test("Weather, night and parking come from the drive's own settings", () => {
  const plain = { hazard: "signal", weather: "dry", time: "afternoon" };
  assert.deepEqual(driveSkills(plain), ["junctions"]);
  assert.deepEqual(driveSkills({ ...plain, weather: "snow" }), ["junctions", "weather"]);
  assert.deepEqual(driveSkills({ ...plain, time: "night" }), ["junctions", "night"]);
  assert.deepEqual(driveSkills({ hazard: "toString", weather: "dry", time: "afternoon" }), []);
});

test("A learner becomes a novice with one road test, and full with every skill and both tests", () => {
  const start = model();
  assert.deepEqual([start.stage, start.shown], ["learner", 0]);
  assert.equal(start.next, "Pass a road test to become a novice.");
  assert.equal(model(drives).stage, "learner");
  const novice = model([], ROAD_TESTS.slice(0, 1));
  assert.equal(novice.stage, "novice");
  assert.equal(novice.next, "For your full licence, show 6 more skills and pass the other road test.");
  assert.equal(model([], ROAD_TESTS).stage, "novice");
  const full = model(drives, ROAD_TESTS);
  assert.deepEqual([full.stage, full.shown], ["full", SKILLS.length]);
  assert.ok(full.skills.every((skill) => skill.done === skill.need));
});

test("Unfinished, outdated and damaged records show nothing and throw nothing", () => {
  const [a, b, c] = CHALLENGES;
  const saved = {
    [a.id]: record(a, { completed: false, best_score: null }),
    [b.id]: record(b, { version: (b.version || 1) + 1 }),
    [c.id]: null,
    "retired-challenge": record(a),
  };
  const read = licence({ drives, tests: ROAD_TESTS, records: saved, testRecords: { "retired-test": {} } });
  assert.deepEqual([read.stage, read.skills.reduce((sum, skill) => sum + skill.done, 0)], ["learner", 0]);
  assert.equal(licence({ drives, tests: ROAD_TESTS }).shown, 0);
});

test("The next drive is for the skill closest to shown, one you have tried first", () => {
  const people = CHALLENGES.filter((d) => driveSkills(d).includes("people"));
  const parking = CHALLENGES.filter((d) => driveSkills(d).includes("parking"));
  const first = licenceDrive(model(), drives);
  assert.equal(first.skill.id, "parking");
  // Parking shown and one more person challenge needed: that is next, starting with the one already tried.
  const done = [...parking, ...people.slice(0, 6)];
  const tried = people.at(-1);
  const saved = { ...records(done), [tried.id]: record(tried, { completed: false, best_score: null }) };
  const next = licenceDrive(licence({ drives, tests: ROAD_TESTS, records: saved }), drives, saved);
  assert.deepEqual([next.skill.id, next.drive.id], ["people", tried.id]);
  assert.equal(licenceDrive(model(drives, ROAD_TESTS), drives, records(drives)), null);
});

test("A drive's change to the licence: what it moved, what it finished and a new stage", () => {
  const parking = CHALLENGES.find((d) => driveSkills(d).includes("parking"));
  const change = licenceChange(model(), model([parking]));
  assert.deepEqual(
    change.finished.map((skill) => skill.id),
    ["parking"],
  );
  assert.equal(change.stage, null);
  assert.equal(licenceChange(model(), model([], ROAD_TESTS.slice(0, 1))).stage, "Novice");
  assert.deepEqual(licenceChange(model([parking]), model([parking])).moved.length, 0);
});

test("Stars restate the coaching grade of a clean drive", () => {
  assert.deepEqual(
    [79, 80, 89, 90, 100].map((score) => starsFor(true, score)),
    [1, 2, 2, 3, 3],
  );
  assert.deepEqual([starsFor(false, 100), starsFor(true, null)], [0, 1]);
  assert.equal(nextStarText(true, 84), "6 points from the third star");
  assert.equal(nextStarText(true, 79), "1 point from the second star");
  assert.equal(nextStarText(true, 95), null);
  assert.equal(nextStarText(false, 95), "Arrive cleanly for the first star");
  const [a, b] = CHALLENGES;
  const saved = { [a.id]: record(a, { best_score: 91 }), [b.id]: record(b, { completed: false }) };
  assert.deepEqual([recordStars(a, saved), recordStars(b, saved)], [3, 0]);
  assert.deepEqual(starTotal(CHALLENGES, saved), { stars: 3, of: CHALLENGES.length * 3 });
});

test("The clean run counts your drives, not days, and only your own unchanged ones", () => {
  const drive = CHALLENGES[0];
  const report = (pass, extra = {}) => ({
    driver: "manual",
    status: "arrived",
    config: challengeConfig(drive),
    modified: false,
    branched: false,
    collisions: 0,
    red_lights: 0,
    stop_signs: 0,
    failed_to_yield: 0,
    off_road_s: 0,
    resets: 0,
    pass,
    started_at: "2020-01-01T00:00:00Z",
    ...extra,
  });
  const run = (list) => cleanRun(list, challengeById, (r) => ({ pass: r.pass }));
  assert.equal(run([report(true), report(true), report(false), report(true)]), 2);
  assert.equal(run([report(false), report(true)]), 0);
  // (an AI's drive or a free drive in between neither adds nor ends it)
  assert.equal(run([report(true), report(false, { driver: "rules" }), { config: {} }, null, report(true)]), 2);
  assert.equal(run([report(true), report(true, { resets: 1 }), report(true)]), 1);
  assert.equal(run([]), 0);
});
