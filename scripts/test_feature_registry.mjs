// Validate the feature registry against actual hook slots and preserve prompt order.
import assert, { assertFields } from "./safe_assert.mjs";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { join } from "node:path";
import { fails, node, tempTree } from "./check_support.mjs";
import { load } from "./drive_lab_maps.mjs";
import { mask, parseModule } from "./import_graph.mjs";
import { test } from "./named_checks.mjs";
import * as R from "../static/js/sim/features/index.js";
import { World } from "../static/js/sim/world.js";
import { NpcFleet } from "../static/js/sim/npc.js";
import { failures } from "../static/js/bench/metrics.js";
import { SYSTEM_PROMPT } from "../static/js/brain/llm-prompt.js";

const source = (path) => fs.readFileSync(new URL(`../static/js/${path}`, import.meta.url), "utf8");
const CORE = [
  "sim/world.js",
  "sim/step.js",
  "sim/npc.js",
  "sim/free-drive.js",
  "brain/sensors.js",
  "brain/candidates.js",
  "brain/state.js",
  "brain/llm-prompt.js",
  "brain/tracks.js",
  "brain/rules.js",
  "brain/safety.js",
  "agents/cautious.js",
  "bench/metrics.js",
  "lab/trace.js",
  "lab/examiner.js",
];

test("every record is whole, its option and flags its own, and every hook at a slot the core runs", () => {
  assert.deepEqual(
    R.FEATURES.map((f) => f.key),
    [
      "highBeams",
      "guards",
      "pxo",
      "restrictions",
      "calming",
      "sunGlare",
      "contraflow",
      "redRunners",
      "driveways",
      "balls",
      "potholes",
      "geese",
      "officers",
      "tailgaters",
      "ice",
      "snowbanks",
      "puddles",
      "parkers",
      "emergency",
      "roadClosures",
      "buses",
      "schoolBuses",
      "streetcars",
      "trains",
      "collection",
      "vans",
      "roadside",
      "followingDistance",
      "redTurnSigns",
      "scrambles",
      "workZones",
      "outages",
      "plows",
      "closures",
      "passCyclists",
      "nightFlash",
      "leftOnRed",
      "amberLights",
      "busLanes",
      "park",
      "hazards",
    ],
  );
  for (const f of R.FEATURES) assert.equal(R.recordProblem(f), null, f.key);
  for (const field of ["key", "seen", "calls"]) {
    const names = R.FEATURES.map((f) => f[field]).filter(Boolean);
    assert.equal(new Set(names).size, names.length, `each ${field} is one feature's`);
  }
  assert.deepEqual(
    R.FEATURE_OPTIONS,
    R.FEATURES.filter((f) => !f.buildFleet || f.worldOption).map((f) => f.key),
  );
  assert.deepEqual(
    R.FLEET_FEATURES.map((f) => f.key),
    ["emergency", "buses", "schoolBuses", "streetcars", "trains", "collection", "plows"],
  );
});

test("the core looks up each data slot", () => {
  // test_feature_exit checks actual hook-list requests and dispatch on a stepped World.
  for (const [path, name, slots] of [
    ["main.js", "announceFeatureNotices", R.SLOTS.notice],
    ["bench/metrics.js", "featureMetrics", R.SLOTS.metric],
    ["bench/metrics.js", "featureFailures", R.SLOTS.metric],
    ["brain/llm-prompt.js", "promptLines", R.SLOTS.prompt],
  ]) {
    const { code, strings } = mask(source(path));
    const call = new RegExp(`\\b${name}\\s*\\(\\s*(?:\\w+\\s*,\\s*)*["']`, "g");
    const found = new Set(Array.from(code.matchAll(call), (m) => strings.get(m.index + m[0].length - 1)));
    for (const slot of slots) assert.ok(found.has(slot), `${path} looks up ${name} at ${slot}`);
  }
});

test("the core imports no feature module", () => {
  const modules = new Set(
    `contraflow sun-glare traffic-calming red-light-runner collection-truck driveway-reversers potholes geese
     road-closures puddles black-ice snowbanks ball-chase parkers traffic-officer tailgaters double-parked
     crossing-guard pxo roadside turn-restrictions high-beams red-turn-signs night-flash left-on-red amber
     bus-lanes rail streetcar school-bus bus transit-runs hidden-hazards hidden-traffic blind-spot parallel-park
     emergency emergency-traffic emergency-audit emergency-yield work-zone outage`
      .split(/\s+/)
      .map((name) => `/js/sim/${name}.js`),
  );
  const forbidden = (path, text) => {
    const found = [];
    for (const { specifier, names, kind } of parseModule(text).imports) {
      const target = new URL(specifier, `file:///js/${path}`).pathname;
      if (
        path === "brain/candidates.js" &&
        target === "/js/sim/potholes.js" &&
        kind === "static" &&
        names.length === 1 &&
        names[0] === "wheelPoints"
      )
        continue;
      if (modules.has(target) || /^\/js\/sim\/features\/(?!index\.js$|hook-lists\.js$)/.test(target))
        found.push(target);
    }
    return found;
  };
  for (const path of CORE) assert.deepEqual(forbidden(path, source(path)), [], path);
});

test("the core names no registered feature", () => {
  const pedestrianCore = "sim/pedestrians.js";
  const coach = source("sim/drive-score.js");
  for (const field of ["flaggerStops", "workZoneSpeeding", "world.workZones", "scrambleReds", "darkSignals"]) {
    assert.ok(!coach.includes(field), `the coaching core no longer owns ${field}`);
  }
  // Use the registry to catch direct references to future features too.
  const fields = new Set();
  for (const { key, property = key, seen, calls, metric, buildFleet } of R.FEATURES) {
    fields.add(`this.${property}`);
    fields.add(`world.${property}`);
    if (buildFleet) fields.add(`this.${key}`);
    if (seen) fields.add(seen);
    if (calls) fields.add(calls);
    if (metric) fields.add(metric.name);
  }
  for (const name of Object.keys(R.FEATURE_SNAPSHOT_FIELDS)) fields.add(`snap.${name}`);
  for (const id of [...R.PRIORITY_IDS, ...Object.keys(R.FEATURE_FLAG_TEXT)]) fields.add(JSON.stringify(id));

  // Also check conditional snapshot fields and choices outside the priority list.
  const sensed = [
    "bus_lane",
    "amber_clear",
    "sun_glare",
    "red_light_runner",
    "reversing_vehicle",
    "ball_in_road",
    "parking_ahead",
    "pothole",
    "geese_crossing",
    "road_closed",
    "puddle_splash",
    "puddles_ahead",
    "black_ice",
    "ice_caution",
    "ice_limit_mps",
    "snowbank",
    "traffic_officer",
    "tailgater",
    "pxo",
    "turn_restriction",
  ];
  for (const name of sensed) fields.add(`snap.${name}`);
  for (const id of [
    "wait_for_runner",
    "yield_to_contraflow_cyclist",
    "slow_for_ball",
    "wait_for_parker",
    "yield_to_reversing",
    "slow_for_ice",
    "wait_for_oncoming_narrowing",
    "wait_for_geese",
    "stop_for_closure",
    "let_tailgater_pass",
    "ease_off_for_tailgater",
    "wait_for_officer",
    "go_on_officer_wave",
    "passes_officer_stop",
    "wait_behind_van",
    "stop_for_crossing_guard",
    "stop_for_turn_restriction",
    "pull_over",
    "stop_before_tracks",
    "stop_for_streetcar",
    "stop_for_school_bus",
    "yield_to_bus",
    "wait_to_park",
    "not parked",
  ])
    fields.add(JSON.stringify(id));

  // Keep checking private state and helper names from before these features moved out of the core.
  for (const name of [
    "enters_ahead_of_red_light_runner",
    ".collection",
    ".collect?",
    ".contra ",
    "cfShift",
    ".parker",
    ".balls",
    "intoNarrowing",
    "phShift",
    "pdShift",
    "laneFx",
    "vIce",
    "sbShift",
    "officerHeld",
    ".tailgate",
    ".tgPeek",
    ".doubleParked",
    "no_turn_on_red",
    "isEmergency",
    "snap?.emergency",
    "emergency_vehicle",
    "fails_to_yield_to_emergency",
    "evCounted",
    "evJunction",
    "evYield",
    "yieldEv",
    "evShift",
    "evRejoin",
    ".evs",
    "siren",
    "EV_BOX_M",
    "AUDIT_EV_",
    "FOLLOW_M",
    "heldInQueue",
    "queueHold",
    "evQueueHold",
    "evKerb",
    "evStop",
    "pullOverDetour",
    "dispatchEmergency",
    "emergencyStep",
    "auditEmergency",
    "crosses_in_front_of_train",
    "no_room_past_tracks",
    "trainYields",
    "onTracks",
    "isTrain",
    "railOwed",
    "passes_streetcar_doors",
    "streetcarYields",
    "isStreetcar",
    "streetcarOwed",
    "transit?.tram",
    "transit.tram",
    "passes_stopped_school_bus",
    "schoolYields",
    "isSchoolBus",
    "schoolOwed",
    "n.school",
    "redsOn",
    "fails_to_yield_to_bus",
    "busYields",
    "isBus",
    "busYield",
    "n.transit",
    "busZones",
    "night_flash",
    "world.stepOuts",
    "this.stepOuts",
    "blindSpot(",
    "blindApproach(",
    "hiddenVehicle(",
    "standingNear(",
    "STEP_OUT_",
    "world.park.",
    "world.park?",
    "world.parking",
    "parkHold",
    "parkedIn",
    "parkAtGoal",
    "parkTried",
    "parkWait",
    "kerbContact",
  ])
    fields.add(name);
  for (const path of CORE) {
    const text = source(path);
    for (const field of fields) assert.ok(!text.includes(field), `${path} names ${field}`);
  }
  for (const path of [...CORE, pedestrianCore]) {
    const text = source(path);
    for (const field of [
      'work-zone.js"',
      'outage.js"',
      "world.scrambles",
      "this.scrambles",
      "i.scramble",
      "isScramble(",
      "import { isScramble",
      "scrambleState(",
      "world.outages",
      "world?.outages",
      "this.outages",
      "darkControl(",
      "world.workZones",
      "this.workZones",
      ".workzone",
      "snap.work_zone",
      "flagger_stops_run",
      '"stop_for_flagger"',
    ]) {
      assert.ok(!text.includes(field), `${path} names ${field}`);
    }
  }
});

test("registered HUD notices keep their order, clear on absence, and own event badges", () => {
  const badges = [];
  const hud = { badge: (...args) => badges.push(args) };
  const world = { driveways: {}, geese: {}, sunGlare: {} };
  const autopilot = {
    enabled: true,
    snap: {
      contraflow_cyclist: { cyclist_id: "cf-1", wait: true, relation: "oncoming" },
      red_light_runner: { id: "car-1", wait: true },
    },
  };
  const announced = new Map();
  const show = () => R.announceFeatureNotices("beforeLeftOnRed", world, autopilot, {}, announced, hud);
  show();
  show();
  assert.deepEqual(badges, [
    ["CYCLIST COMING THE OTHER WAY · NO ROOM · WAIT", "safety", 2500],
    ["CAR RUNNING THE RED · WAIT", "safety", 2500],
  ]);
  const snap = autopilot.snap;
  autopilot.snap = {};
  show();
  assert.equal(announced.size, 0);
  autopilot.snap = snap;
  show();
  assert.equal(badges.length, 4);
  assert.equal(R.featureEventBadge({ type: "pothole_hit", kmh: 34.6 }), "HIT A POTHOLE AT 35 KM/H");
  assert.equal(R.featurePerceptionRejection("passes_crossing_guard"), "Crossing guard: STOP");
});

test("the World builds each feature from its option, with its seen flag and its audit's calls", () => {
  const map = load("montreal");
  const base = { seed: 3, parked: 0, pedestrians: 0 };
  const off = new World(map, base);
  const on = new World(map, {
    ...base,
    ...Object.fromEntries(R.FEATURES.filter((f) => !f.buildFleet).map((f) => [f.key, f.defaultCount ? 1 : true])),
    vans: 2,
    stepOuts: 1,
  });
  assert.equal(on.stepOuts.count, 1, "hidden hazards read the step-outs option beside their own");
  assert.equal(off.stepOuts.count, 0);
  assert.equal(off.roadside.count, 0);
  assert.equal(on.roadside.count, 1);
  const enabled = (state) => {
    if (typeof state === "boolean") return state;
    return state?.enabled ?? (Number.isFinite(state?.count) ? state.count > 0 : undefined);
  };
  for (const f of R.FEATURES) {
    const property = f.property ?? f.key;
    if (!f.buildFleet) {
      assert.equal(enabled(off[property]), false, `${f.key} off by default`);
      const expected = f.key === "geese" ? !!map.parkSpans?.length : f.key !== "pxo";
      assert.equal(enabled(on[property]), expected, `${f.key} requested in Montreal`);
    }
    for (const w of [off, on]) {
      if (f.seen) assert.equal(w[f.seen], false);
      else assert.ok(!Object.hasOwn(w, "undefined"));
      if (f.calls) assert.ok(w[f.calls] instanceof Map);
    }
  }
  const offFleet = new NpcFleet(off, { count: 0, bikes: 0 });
  const onFleet = new NpcFleet(on, { count: 0, bikes: 0, collection: 1 });
  assert.equal(offFleet.collection.target, 0);
  assert.equal(onFleet.collection.target, 1);
  assert.equal(offFleet.collection.trucks.length, 0);
  assert.equal(offFleet.trains.target, 0);
  assert.equal(offFleet.streetcars.target, 0);
  assert.equal(offFleet.schoolBuses.target, 0);
  assert.equal(offFleet.buses.target, 0);
  assertFields(off, { buses: false, onTracks: null });
  assert.ok(off.crewPassed instanceof Set);
  // (off, nothing is placed and no random stream is made)
  assert.equal(off.contraflow.random, null);
  assert.equal(off.redRunners.random, null);
  assert.equal(off.driveways.random, null);
  assert.equal(off.balls.random, null);
  assert.equal(off.parkers.random, null);
  assert.equal(off.tailgaters.random, null);
  assert.equal(off.potholes.list.length, 0);
  assert.equal(off.puddles.list.length, 0);
  assert.ok(on.puddles.list.length > 0);
  assert.equal(on.puddlesRained, false, "dry: no rain yet this drive");
  assert.equal(off.geese.random, null);
  assert.equal(off.roadClosures.random, null);
  assert.equal(on.doubleParked.count, 2);
  assert.ok(on.potholes.list.length > 0);
  // (the registered features' obstacles join the others only while there are some)
  assert.equal(off.obstaclesNear(off.ego.x, off.ego.y, 50).length, on.obstaclesNear(on.ego.x, on.ego.y, 50).length);
  assert.ok(map.driveways.find((driveway) => on.driveways.place(driveway)));
  const [reverser] = on.driveways.cars;
  assert.ok(on.obstaclesNear(reverser.x, reverser.y, 10).includes(reverser));
  assert.ok(!off.obstaclesNear(reverser.x, reverser.y, 10).some((o) => o.reverser));
  const ottawa = load("ottawa");
  assert.equal(new World(ottawa, base).pxo, false);
  assert.equal(new World(ottawa, { ...base, pxo: true }).pxo, true, "Ontario crossovers enabled in Ottawa");
});

test("metrics and failures appear only once a feature has met the car, each at its old place", () => {
  const world = {
    potholesSeen: false,
    geeseSeen: true,
    iceSeen: true,
    snowbanksSeen: false,
    puddlesSeen: true,
    roadClosuresSeen: true,
    officersSeen: true,
  };
  const v = { wildlife_conflicts: 2, glare_speeding_seconds: 1.016 };
  assert.deepEqual(R.featureMetrics(world, v, "afterHeadlights"), {});
  world.sunGlareSeen = true;
  assert.deepEqual(R.featureMetrics(world, v, "afterHeadlights"), { glare_speeding_seconds: 1.02 });
  assert.deepEqual(R.featureFailures({ glare_speeding_seconds: 1 }, "afterHeadlights"), []);
  assert.deepEqual(R.featureMetrics(world, v, "afterCalming"), {});
  world.collectionSeen = true;
  assert.deepEqual(R.featureMetrics(world, v, "afterCalming"), { crew_close_passes: 0 });
  assert.deepEqual(R.featureMetrics(world, v, "afterRestrictions"), {});
  world.calmingSeen = true;
  assert.deepEqual(R.featureMetrics(world, v, "afterRestrictions"), { hump_hits: 0 });
  assert.deepEqual(R.featureMetrics(world, v, "beforeRunner"), {});
  world.contraflowSeen = true;
  assert.deepEqual(R.featureMetrics(world, v, "beforeRunner"), { contraflow_conflicts: 0 });
  world.redRunnersSeen = true;
  assert.deepEqual(Object.keys(R.featureMetrics(world, v, "beforeRunner")), [
    "contraflow_conflicts",
    "fresh_green_conflicts",
  ]);
  assert.deepEqual(R.featureMetrics(world, v, "driveways"), {});
  assert.deepEqual(R.featureMetrics(world, v, "streetHazards"), { wildlife_conflicts: 2 });
  assert.deepEqual(R.featureMetrics(world, v, "rearTraffic"), { ice_overspeed: 0, pedestrians_splashed: 0 });
  assert.deepEqual(R.featureMetrics(world, v, "late"), { closure_entries: 0 });
  assert.deepEqual(R.featureMetrics(world, v, "junctions"), { officer_violations: 0 });
  world.tailgatersSeen = true;
  world.snowbanksSeen = true;
  assert.deepEqual(Object.keys(R.featureMetrics(world, v, "rearTraffic")), [
    "brake_checks",
    "ice_overspeed",
    "snowbank_conflicts",
    "pedestrians_splashed",
  ]);
  world.ballsSeen = true;
  world.parkersSeen = true;
  assert.deepEqual(Object.keys(R.featureMetrics(world, v, "streetHazards")), [
    "ball_warnings_ignored",
    "wildlife_conflicts",
  ]);
  assert.deepEqual(Object.keys(R.featureMetrics(world, v, "late")), ["parking_conflicts", "closure_entries"]);
  const m = {
    arrived: true,
    glare_speeding_seconds: 1.02,
    illegal_turns: 1,
    hump_hits: 1,
    pxo_early_goes: 1,
    crew_close_passes: 1,
    contraflow_conflicts: 1,
    fresh_green_conflicts: 1,
    reversing_conflicts: 1,
    pothole_hits: 1,
    ball_warnings_ignored: 1,
    wildlife_conflicts: 1,
    brake_checks: 1,
    ice_overspeed: 1,
    snowbank_conflicts: 1,
    pedestrians_splashed: 1,
    parking_conflicts: 1,
    closure_entries: 1,
    officer_violations: 1,
  };
  assert.deepEqual(failures(m), [
    "too fast for sun glare",
    "made a prohibited turn",
    "took a speed hump too fast",
    "left a pedestrian crossover before the far curb",
    "passed a garbage crew worker too close",
    "cut off or squeezed a contraflow cyclist",
    "entered on green ahead of a car running the red",
    "squeezed past or failed to stop for a car backing out",
    "hit a pothole too fast",
    "ignored a ball rolling into the street",
    "drove into or too close to geese crossing the road",
    "braked hard with a tailgater close behind",
    "crossed black ice too fast, or braked or steered hard on it",
    "entered a stretch narrowed by snowbanks out of turn",
    "splashed a pedestrian from a puddle",
    "blocked or went round a car parallel parking",
    "drove onto a closed road",
    "went on when a police officer signalled stop",
  ]);
});

test("the LLM prompt keeps each feature's line where it was", () => {
  const lines = SYSTEM_PROMPT.split("\n");
  const at = (start) => {
    const i = lines.findIndex((l) => l.startsWith(start));
    assert.ok(i >= 0, start);
    return i;
  };
  for (const f of R.FEATURES.filter((x) => x.prompt)) {
    const count = f.prompt.text.split("\n").length;
    const occurrences = f.prompt.inline
      ? lines.filter((line) => line.endsWith(f.prompt.text))
      : lines.filter((_, i) => lines.slice(i, i + count).join("\n") === f.prompt.text);
    assert.equal(occurrences.length, 1, f.key);
  }
  assert.equal(at("- Driving into a low sun"), at("- An in-effect `bus_lane`") + 1);
  assert.equal(at("- Coming up to a speed hump"), at("- Driving into a low sun") + 1);
  assert.equal(at("- A garbage truck stopped"), at("- Choose `wait_behind_van`") + 1);
  assert.equal(at("- Behind a cyclist"), at("- A garbage truck stopped") + 1);
  assert.equal(at("When road_closed.on_route"), at("When turn_restriction.banned") + 1);
  assert.equal(at("- On a one-way street"), at("- Choose `wait_short_of_junction`") + 1);
  assert.equal(at("- When the car's light turns green"), at("- On a one-way street") + 1);
  assert.equal(at("- A ball rolling into the street"), at("- When the car's light turns green") + 1);
  assert.equal(at("- Watch driveways for reversing lights"), at("- A ball rolling into the street") + 1);
  assert.equal(at("- Watch for potholes"), at("- Watch driveways for reversing lights") + 1);
  assert.equal(at("- Snowbanks ("), at("- Watch for potholes") + 1);
  assert.equal(at("- Canada geese cross the road"), at("- Snowbanks (") + 1);
  assert.equal(at("- In the rain, watch for puddles"), at("- Canada geese cross the road") + 1);
  assert.equal(at("- A car ahead signalling right"), at("- In the rain, watch for puddles") + 1);
  assert.equal(at("- A police officer directing traffic"), at("- A car ahead signalling right") + 1);
  assert.equal(at("- Near freezing (`ice_caution`)"), at("- A car tailgating close behind") + 1);
});

test("a record at a slot the core never runs is refused", () => {
  const record = { key: "x", seen: "xSeen", calls: "xCalls", build: () => ({ enabled: false }) };
  assert.equal(R.recordProblem(record), null);
  assert.match(R.recordProblem({ ...record, sense: { at: "nowhere", run() {} } }), /never runs/);
  assert.match(R.recordProblem({ ...record, sensing() {} }), /unknown hook/);
  assert.equal(R.recordProblem({ ...record, seen: undefined }), null);
  assert.match(R.recordProblem({ ...record, seen: "" }), /no seen/);
  const metric = { at: "late", name: "test_violation", failure: "test failure", label: "Test violation" };
  assert.equal(R.recordProblem({ ...record, metric }), null);
  assert.match(R.recordProblem({ ...record, seen: undefined, metric }), /no seen/);
  assert.match(R.recordProblem({ ...record, metric: { ...metric, label: "" } }), /metric has no label/);
  assert.match(R.recordProblem({ ...record, metric: { ...metric, category: "rightOfWay" } }), /unknown category/);
  assert.throws(() => R.hooks("sense", "nowhere"), /no slot/);
});

test("feature records reject malformed configuration with the field that needs fixing", () => {
  const valid = { key: "example", build: () => false };
  const metric = { at: "late", name: "audit_count", label: "Audit count", failure: "audit failure" };
  const notice = { at: "end", read: () => null, order: 0, duration: 1000, style: "" };
  const coachReport = { at: "end", order: 0, read: () => ({}) };
  const coachTip = { at: "afterSpeed", order: 0, when: () => true, text: "Tip" };
  const postDeduction = { at: "post", order: 0, counter: "stops", weight: 4, category: "legality" };
  const bad = [
    [{ key: "broken-key!" }, /valid key/],
    [{ key: "constructor" }, /valid key/],
    [{ property: "world.field" }, /property must/],
    [{ calls: " " }, /calls must/],
    [{ flag: "badFlag" }, /lowercase query/],
    [{ defaultCount: 1.5 }, /positive integer/],
    [{ defaultCount: 0 }, /positive integer/],
    [{ build: false }, /no build/],
    [{ buildAt: "duringSpawn" }, /unknown build position/],
    [{ buildFleet: true }, /buildFleet must/],
    [{ motion: true }, /motion must/],
    [{ parkingTraffic: true }, /parkingTraffic must/],
    [{ day: 1 }, /day must/],
    [{ utcOffset: "true" }, /utcOffset must/],
    [{ priority: "stop" }, /priority must/],
    [{ priority: [""] }, /priority must/],
    [{ snapshot: [] }, /snapshot must/],
    [{ snapshot: { entry: undefined } }, /snapshot has an invalid value/],
    [{ snapshot: { "wrong field": null } }, /snapshot has an invalid key/],
    [{ flagText: { unsafe: "" } }, /flagText has an invalid value/],
    [{ perceptionRejections: { unsafe: () => "" } }, /perceptionRejections has an invalid value/],
    [{ eventBadges: { unsafe: false } }, /eventBadges has an invalid value/],
    [{ obstacle: {} }, /obstacle needs a test/],
    ...["traffic", "fixed", "likePedestrian", "long"].map((field) => [
      { obstacle: { test: () => true, [field]: 0 } },
      new RegExp(`obstacle\\.${field} must be a boolean`),
    ]),
    ...["predict", "visible", "oncoming", "parkedClearance", "noParking"].map((field) => [
      { obstacle: { test: () => true, [field]: 0 } },
      new RegExp(`obstacle\\.${field} must be a function`),
    ]),
    [{ obstacle: { test: () => true, label: " " } }, /obstacle.label must be nonempty/],
    [{ toString: () => null }, /unknown hook/],
    [{ sense: { at: "end" } }, /needs a run function/],
    [{ sense: { at: "", run() {} } }, /core never runs/],
    [{ sense: false }, /needs a run function/],
    [{ prompt: () => "" }, /prompt must be an object/],
    [{ notice: () => "" }, /notice must be an object/],
    [{ seen: "met", metric: () => "" }, /metric must be an object/],
    [{ prompt: { at: "headlights", text: "" } }, /prompt needs text/],
    [{ prompt: { at: "headlights", text: "Guidance", inline: 1 } }, /prompt.inline must/],
    [{ seen: "met", metric: { ...metric, name: "two keys" } }, /metric has an invalid name/],
    [{ seen: "met", metric: { ...metric, decimals: 16 } }, /metric.decimals/],
    [{ seen: "met", metric: { ...metric, threshold: -1 } }, /metric.threshold/],
    [{ seen: "met", metric: { ...metric, traceType: false } }, /metric.traceType/],
    [{ seen: "met", metric: { ...metric, eventType: 42 } }, /metric.eventType/],
    [{ notice: { ...notice, read: "line" } }, /notice needs a read/],
    [{ notice: { ...notice, order: 0.5 } }, /notice.order/],
    [{ notice: { ...notice, duration: 0 } }, /notice.duration/],
    [{ notice: { ...notice, style: 1 } }, /notice.style/],
    [{ notice: { ...notice, hold: "true" } }, /notice.hold/],
    [{ coach: [] }, /coach must be an object/],
    [{ coach: { init: {} } }, /coach.init must be a function/],
    [{ coach: { observe: 1 } }, /coach.observe must be a function/],
    [{ coach: { frame: 1 } }, /coach.frame must be a function/],
    [{ coach: { directionExempt: 1 } }, /coach.directionExempt must be a function/],
    [{ coach: { seen: "scoreSeen" } }, /coach.seen requires a World seen flag/],
    [{ coach: { cap: " " } }, /coach.cap must be a counter/],
    [{ coach: { events: { stop_sign: "count a stop" } } }, /coach.events has an invalid value/],
    [{ coach: { tips: {} } }, /coach.tips must be an array/],
    [{ coach: { reports: [null] } }, /coach.reports entries must be objects/],
    [{ coach: { reports: [{ ...coachReport, at: "nowhere" }] } }, /coach.reports has an unknown slot/],
    [{ coach: { reports: [{ ...coachReport, order: "0" }] } }, /coach.reports order must be an integer/],
    [{ coach: { reports: [{ ...coachReport, read: null }] } }, /coach.reports needs a read function/],
    [{ coach: { guidance: [{ at: "afterSample", order: 0 }] } }, /coach.guidance needs a read function/],
    [{ coach: { tips: [{ ...coachTip, when: true }] } }, /coach.tips needs a when function/],
    [{ coach: { tips: [{ ...coachTip, text: "" }] } }, /coach.tips needs tip text/],
    [{ coach: { deductions: [{ ...postDeduction, counter: "" }] } }, /coach.deductions needs a counter name/],
    [{ coach: { deductions: [{ ...postDeduction, weight: -1 }] } }, /coach.deductions weight/],
    [{ coach: { deductions: [{ ...postDeduction, category: "speed" }] } }, /coach.deductions needs a score category/],
    [{ coach: { typo() {} } }, /unknown coach field/],
  ];
  const at = (slot) => ({ at: slot, run() {} });
  bad.push(
    [{ state: [at("afterRearTraffic")] }, /fewer than two slots/],
    [{ state: [at("afterRearTraffic"), at("afterRearTraffic")] }, /twice/],
    [{ state: [{ run() {} }, at("afterRearTraffic")] }, /without its slot/],
    [{ state: [at("afterRearTraffic"), at("nowhere")] }, /never runs/],
    [{ prompt: [at("afterRightHook"), at("restrictions")] }, /must be an object/],
  );
  for (const [fields, error] of bad) assert.match(R.recordProblem({ ...valid, ...fields }), error);
  // (one hook at two slots of a pipeline)
  assert.equal(R.recordProblem({ ...valid, state: [at("afterRearTraffic"), at("beforeTurnaround")] }), null);
  assert.match(R.recordProblem(null), /must be an object/);
  assert.equal(R.recordProblem({ ...valid, notice, coach: { reports: [coachReport], tips: [coachTip] } }), null);
  assert.equal(R.recordProblem({ ...valid, coach: { deductions: [{ ...postDeduction, category: "control" }] } }), null);
  assert.throws(() => R.hooks("constructor"), /no slot/);
});

test("feature records cannot overwrite another owner's exported data or World state", () => {
  const first = { key: "first", build: () => false };
  const second = { ...first, key: "second" };
  const metric = { at: "late", name: "count", label: "Count", failure: "failure" };
  const notice = { at: "end", order: 0, duration: 2500, read: () => null, style: "safety" };
  assert.equal(R.registryProblem([first, second]), null);
  assert.match(R.registryProblem([first, { ...second, key: first.key }]), /option "first" already belongs/);
  assert.match(R.registryProblem([first, { ...second, flag: "first" }]), /query flag "first" already belongs/);
  assert.match(R.registryProblem([first, { ...second, property: "first" }]), /World field "first" already belongs/);
  assert.match(
    R.registryProblem([
      { ...first, seen: "met" },
      { ...second, calls: "met" },
    ]),
    /World field "met"/,
  );
  assert.match(R.registryProblem([{ ...first, property: "met", seen: "met" }]), /World field "met"/);
  assert.match(
    R.registryProblem([
      { ...first, seen: "seenA", metric },
      { ...second, seen: "seenB", metric },
    ]),
    /metric "count" already belongs/,
  );
  assert.match(
    R.registryProblem([
      { ...first, notice },
      { ...second, notice },
    ]),
    /notice order "end\/0"/,
  );
  assert.equal(
    R.registryProblem([
      { ...first, notice },
      { ...second, notice: { ...notice, at: "beforeZone" } },
    ]),
    null,
  );
  for (const [field, value] of [
    ["snapshot", null],
    ["flagText", "An unsafe move"],
    ["perceptionRejections", "Unsafe"],
    ["eventBadges", () => "UNSAFE"],
  ]) {
    const claim = { [field]: { shared: value } };
    assert.match(
      R.registryProblem([
        { ...first, ...claim },
        { ...second, ...claim },
      ]),
      new RegExp(`${field} "shared"`),
    );
  }
});

test("feature examiner failures can identify a flagger stop independently of generic missed stops", () => {
  const [check] = R.hooks("examinerFail", "beforeTracks");
  assert.equal(check({ stop_signs: 1, flagger_stops_run: 0 }), null);
  assert.deepEqual(check({ flagger_stops_run: 1 }), {
    category: "right_of_way",
    remark: "Went past a flagger's STOP paddle",
    reason: "flagger",
    incident: null,
  });
});

test("the registry comparison requires both complete captures and flags non-timing changes", () => {
  const before = tempTree(),
    after = tempTree();
  const compare = (...args) => node("registry_parity.mjs", "compare", before, after, ...args);
  const write = (dir, file, value) => fs.writeFileSync(join(dir, file), JSON.stringify(value));
  const bench = {
    config: { map: "kitsilano", weather: "dry" },
    summary: { scenarios: 1 },
    results: [{ id: "s1-1", pass: true }],
  };
  const drive = {
    challenge: "stop",
    pass: true,
    time_s: 2,
    decisions_trace: [{ at_s: 0 }],
    events: [{ type: "stop" }],
  };
  const captures = {
    "bare-dry.json": bench,
    "city-dry.json": { ...bench, config: { ...bench.config, features: "city" } },
    "arena-rules.json": [{ ...drive, brain: "rules" }],
    "arena-cautious.json": [{ ...drive, brain: "cautious" }],
    "system-prompt.json": { guarded: "Choose a legal move.", open: "Choose a move." },
  };
  fails(compare(), /Missing a required baseline capture/);
  for (const [file, capture] of Object.entries(captures)) {
    for (const dir of [before, after]) write(dir, file, capture);
  }
  write(after, "bare-dry.json", { ...bench, results: [] });
  fails(compare("--strict"), /bare-dry.json: expected/);
  write(after, "bare-dry.json", bench);
  const city = captures["city-dry.json"];
  for (const [dir, name, latency_ms] of [
    [before, "earlier", 30],
    [after, "later", 10],
  ])
    write(dir, "city-dry.json", {
      ...city,
      name,
      saved_at: name,
      latency_ms,
      manifest: { source_commit: name, source_dirty: dir === after, suite: { kind: "bench" } },
    });
  fails(compare("--expect", "city-snow.json"), /city-snow\.json/);
  write(after, "city-snow.json", {});
  fails(compare(), /Added after: city-snow\.json/);
  write(before, "city-snow.json", {});
  const check = compare("--expect", "city-snow.json");
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /arena-rules.json: identical/);
  fs.unlinkSync(join(after, "arena-rules.json"));
  fails(compare(), /Missing after: arena-rules\.json/);
  write(after, "arena-rules.json", [{ ...drive, brain: "rules", time_s: 3, events: [{ type: "go" }] }]);
  const changed = compare();
  fails(changed, /0\.events\.0\.type: expected "stop", actual "go"/);
  assert.match(changed.stderr, /0\.time_s: expected 2, actual 3/);
});

test("every record loads in a fresh process, through the registry as the core loads it", () => {
  const dir = new URL("../static/js/sim/features/", import.meta.url);
  for (const file of fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".js") && f !== "index.js" && f !== "hook-lists.js")) {
    // (fixed code; the two modules come in as arguments)
    const code =
      'await import(process.argv[1]); const r = await import(process.argv[2]); if (!r.default?.key) throw new Error("no record");';
    execFileSync(
      process.execPath,
      [
        "--experimental-default-type=module",
        "--input-type=module",
        "-e",
        code,
        new URL("index.js", dir).href,
        new URL(file, dir).href,
      ],
      { stdio: "pipe" },
    );
  }
});

test("standalone feature simulations can load before the registry", () => {
  for (const [module, className] of [
    ["double-parked", "DoubleParked"],
    ["collection-truck", "CollectionTrucks"],
    ["emergency-traffic", "EmergencyTraffic"],
    ["outage", "Outages"],
    ["work-zone", "WorkZones"],
    ["signals", "setScrambles"],
    ["bus", "isBus"],
    ["transit-runs", "TransitRuns"],
    ["parallel-park", "stepParking"],
  ]) {
    const entry = new URL(`../static/js/sim/${module}.js`, import.meta.url);
    const code = `const module = await import(process.argv[1]);
      if (typeof module.${className} !== "function") throw new Error("${className} did not load");`;
    execFileSync(process.execPath, [
      "--experimental-default-type=module",
      "--input-type=module",
      "-e",
      code,
      entry.href,
    ]);
  }
});
