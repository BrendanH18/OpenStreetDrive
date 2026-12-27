// Your licence: seven skills, each shown by clean manual drives of the challenges that ask for it, and the
// road tests that move it from learner to novice to full. Everything here is counted from the saved practice
// and road-test records (lab/practice.js). Nothing is scored again and nothing runs out.
import { isNight } from "./challenge-config.js";
import { practiceEligible, practiceStatus, roadTestStatus } from "./practice.js";

// `need` is how many different clean drives show the skill. scripts/test_licence.mjs checks that every
// challenge shows at least one skill and that each skill has more drives to choose from than it needs.
export const SKILLS = Object.freeze([
  { id: "junctions", name: "Junctions", icon: "junction", need: 8, about: "Lights, stops, turns and roundabouts" },
  { id: "people", name: "People", icon: "person", need: 7, about: "People walking, cycling and boarding" },
  { id: "traffic", name: "Traffic", icon: "car", need: 7, about: "Following, merging and making room" },
  { id: "road", name: "Road ahead", icon: "cone", need: 4, about: "Works, closures and rough ground" },
  { id: "weather", name: "Weather", icon: "rain", need: 4, about: "Rain, snow, fog and ice" },
  { id: "night", name: "Night", icon: "moon", need: 2, about: "Driving after dark" },
  { id: "parking", name: "Parking", icon: "parking", need: 1, about: "Into a space beside the kerb" },
]);

// What each authored hazard (a challenge's `hazard`) asks of a driver. Weather, night and parking are read
// from the drive's own settings instead.
const HAZARD_SKILLS = {
  "all-way": "junctions",
  amber: "junctions",
  ball: "people",
  "black-ice": "weather",
  bus: "traffic",
  "bus-lanes": "traffic",
  collection: "traffic",
  compound: "junctions traffic",
  "compound-snow": "people road",
  contraflow: "people",
  cross: "junctions",
  "crossing-guard": "people",
  crosswalk: "people",
  "cyclist-pass": "people",
  door: "people",
  "double-parked": "traffic",
  emergency: "traffic",
  following: "traffic",
  "fresh-green": "junctions",
  geese: "road",
  "hidden-left": "junctions",
  "high-beams": "traffic",
  "junction-box": "junctions",
  "lane-closure": "traffic road",
  "left-arrow": "junctions",
  "left-on-red": "junctions",
  "level-crossing": "road",
  "night-flash": "junctions",
  "occluded-pedestrian": "people",
  officer: "junctions",
  oncoming: "junctions",
  outage: "junctions",
  parker: "traffic",
  parking: "parking",
  pedestrian: "people",
  potholes: "road",
  puddles: "people road",
  pull: "traffic",
  pxo: "people",
  "red-turn-sign": "junctions",
  reversing: "traffic",
  "right-hook": "people",
  "road-closure": "road",
  roadside: "traffic",
  roundabout: "junctions",
  "school-bus": "people",
  "school-zone": "people",
  scramble: "people",
  signal: "junctions",
  snowbanks: "traffic",
  "snow-plow": "traffic",
  "speed-humps": "road",
  "step-out": "people",
  stop: "junctions",
  streetcar: "people",
  "sun-glare": "road",
  tailgater: "traffic",
  "turn-restriction": "junctions",
  "two-way": "junctions",
  "work-zone": "road",
};

// The skills a drive shows when it is driven cleanly, in the licence's order.
export function driveSkills(drive) {
  const shown = new Set(
    drive.roadTest
      ? ["junctions"]
      : (Object.hasOwn(HAZARD_SKILLS, drive.hazard) ? HAZARD_SKILLS[drive.hazard] : "").split(" "),
  );
  if (!drive.roadTest && drive.weather && drive.weather !== "dry") shown.add("weather");
  if (!drive.roadTest && isNight(drive.time)) shown.add("night");
  if (drive.park) shown.add("parking");
  return SKILLS.map((skill) => skill.id).filter((id) => shown.has(id));
}

const STAGES = {
  learner: { name: "Learner", plate: "L" },
  novice: { name: "Novice", plate: "N" },
  full: { name: "Full licence", plate: "" },
};
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// `drives` are the challenges and compound drives, `tests` the road tests, with the saved records of each.
export function licence({ drives, tests, records = {}, testRecords = {} }) {
  const clean = [
    ...drives.filter((d) => practiceStatus(d, records) === "completed"),
    ...tests.filter((t) => roadTestStatus(t, testRecords) === "passed"),
  ];
  const shownBy = clean.map(driveSkills);
  const skills = SKILLS.map((skill) => {
    const done = shownBy.filter((ids) => ids.includes(skill.id)).length;
    return { ...skill, done: Math.min(done, skill.need), shown: done >= skill.need };
  });
  const shown = skills.filter((skill) => skill.shown).length;
  const passed = tests.filter((t) => roadTestStatus(t, testRecords) === "passed").length;
  const stage = !passed ? "learner" : passed === tests.length && shown === skills.length ? "full" : "novice";
  const left = skills.length - shown;
  const missing = [
    left ? `show ${left === skills.length ? "all seven skills" : count(left, "more skill")}` : null,
    passed < tests.length ? `pass the ${passed ? "other " : ""}road test` : null,
  ].filter(Boolean);
  return {
    stage,
    ...STAGES[stage],
    skills,
    shown,
    passed,
    tests: tests.length,
    next:
      stage === "full"
        ? "Every skill shown and both road tests passed."
        : stage === "learner"
          ? "Pass a road test to become a novice."
          : `For your full licence, ${missing.join(" and ")}.`,
  };
}

// The drive that fills the licence soonest: from the skill with the fewest left to show, one you have tried
// before one you have not. Null once every skill is shown.
export function licenceDrive(model, drives, records = {}) {
  const open = model.skills.filter((skill) => !skill.shown).sort((a, b) => a.need - a.done - (b.need - b.done));
  for (const skill of open)
    for (const status of ["attempted", "untried"]) {
      const drive = drives.find((d) => practiceStatus(d, records) === status && driveSkills(d).includes(skill.id));
      if (drive) return { drive, skill };
    }
  return null;
}

// What a drive added: the skills it moved on, those it finished, and a new stage.
export function licenceChange(before, after) {
  const moved = after.skills.filter((skill, i) => skill.done > before.skills[i].done);
  return {
    moved,
    finished: moved.filter((skill) => skill.shown),
    stage: after.stage !== before.stage ? after.name : null,
  };
}

// Stars restate the coaching grade of your best clean drive: one for a clean arrival, two with a B, three
// with an A. A drive without a clean arrival has none.
export const STAR_SCORES = Object.freeze([0, 80, 90]);
export const starsFor = (clean, score) =>
  !clean ? 0 : Number.isFinite(score) ? STAR_SCORES.filter((least) => score >= least).length : 1;
export const recordStars = (drive, records = {}) =>
  practiceStatus(drive, records) === "completed" ? starsFor(true, records[drive.id].best_score) : 0;
export function nextStarText(clean, score) {
  const stars = starsFor(clean, score);
  if (!clean) return "Arrive cleanly for the first star";
  if (stars === 3 || !Number.isFinite(score)) return null;
  return `${count(STAR_SCORES[stars] - score, "point")} from the ${stars === 1 ? "second" : "third"} star`;
}
export function starTotal(drives, records = {}) {
  return { stars: drives.reduce((sum, d) => sum + recordStars(d, records), 0), of: drives.length * 3 };
}

// How many of your latest challenge and road-test drives in a row were clean, from the saved reports (newest
// first, at most twenty). It is a run of drives, not of days: time away never ends it.
export function cleanRun(reports, byId, verdictOf) {
  let run = 0;
  for (const report of reports) {
    const drive = byId(report?.config?.challenge);
    if (!drive) continue;
    // Reset also marks the challenge modified. An otherwise eligible reset ends the run.
    const reset = Number.isSafeInteger(report.resets) && report.resets > 0;
    if (!practiceEligible(drive, reset ? { ...report, resets: 0, modified: false } : report)) continue;
    if (reset || !verdictOf(report)?.pass) break;
    run++;
  }
  return run;
}
