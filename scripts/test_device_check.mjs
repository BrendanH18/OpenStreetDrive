// The short check forces an early route swap. DEVICE_CHECK_FULL=1 drives the whole ten-minute loop.
import assert, { assertFields } from "./safe_assert.mjs";
import { Autopilot } from "../static/js/brain/brain.js";
import { DriveRecorder } from "../static/js/lab/recorder.js";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { MapData } from "../static/js/map/mapdata.js";
import { Route } from "../static/js/map/route.js";
import { worldFingerprint } from "../static/js/sim/determinism.js";
import { freeDriveOptions } from "../static/js/sim/free-drive.js";
import { NpcFleet } from "../static/js/sim/npc.js";
import { mapClock } from "../static/js/sim/speed-zones.js";
import { stepWorld } from "../static/js/sim/step.js";
import { World } from "../static/js/sim/world.js";
import {
  DEVICES,
  checkExport,
  checkLegs,
  deviceKind,
  judge,
  legName,
  legNumbers,
  legSeconds,
  readResult,
  softwareRenderer,
  timeLeft,
} from "../static/js/ui/device-check-result.js";
import { CheckLoop, LOOP } from "../static/js/ui/device-check-route.js";
import { SCENERY_LABELS } from "../static/js/ui/drive-timing.js";
import { jsonFixtureWriter, tempTree, testCli } from "./check_support.mjs";
import { deviceReport } from "./device_check_report.mjs";
import { load } from "./drive_lab_maps.mjs";
import { junctionPack } from "./junction_fixtures.mjs";

// ---- which device, which drives ----
assert.equal(deviceKind({ coarse: true, platform: "iPhone", touchPoints: 5 }), "mobile");
assert.equal(deviceKind({ platform: "MacIntel", touchPoints: 5 }), "mobile"); // an iPad
assert.equal(deviceKind({ platform: "MacIntel" }), "desktop");
assert.equal(deviceKind({ platform: "Win32", touchPoints: 10 }), "desktop"); // a laptop with a touch screen
for (const [kind, judged] of [
  ["mobile", "low"],
  ["desktop", "high"],
]) {
  const legs = checkLegs(kind);
  assert.deepEqual(
    legs.map((leg) => [leg.quality, leg.seconds, leg.warm]),
    [
      ["low", 60, 10],
      ["high", 60, 10],
      [judged, 600, 10],
    ],
  );
  assert.equal(
    legs.reduce((sum, leg) => sum + legSeconds(leg), 0),
    750,
  );
}
const mobile = checkLegs("mobile");
assert.deepEqual(mobile.map(legName), [
  "Low graphics, 1 minute",
  "High graphics, 1 minute",
  "Low graphics, 10 minutes",
]);
assert.deepEqual(
  [750, 91, 90, 88.2, 10, 0.2, -3].map(timeLeft),
  ["13 min", "2 min", "2 min", "89 s"].concat("10 s", "1 s", "0 s"),
);
for (const name of ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))", "llvmpipe (LLVM 17.0.6, 256 bits)"])
  assert.ok(softwareRenderer(name), name);
for (const name of [
  "Apple GPU",
  "Adreno (TM) 750",
  "ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)",
  undefined,
])
  assert.ok(!softwareRenderer(name), name);

// ---- what counts as meeting the goal ----
const run = (fps, p95, { quality = "low", elapsed_s = 60, distance_m = 400, ...rest } = {}) => ({
  requested_s: elapsed_s,
  drive: { distance_m },
  timing: {
    fps,
    p95_ms: p95,
    median_ms: 1000 / fps,
    p99_ms: p95 + 4,
    stalls_over_50_ms: 2,
    elapsed_s,
    sim_per_wall: 1,
    width: 780,
    height: 1688,
    quality: { quality, pixel_ratio: 1 },
    spikes: { causes: { garbage: 1, traffic: 1 }, frames: [] },
  },
  ...rest,
});
const high = { fps: 60, p95_ms: 20 };
assert.ok(judge(run(59.9, 17.1).timing, high).met, "a 60 Hz display delivers 59.9 frames a second");
assert.ok(!judge(run(59.4, 17.1).timing, high).met);
assert.ok(judge(run(60, 20).timing, high).met && !judge(run(60, 20.1).timing, high).met);

const good = {
  low: run(60, 18),
  high: run(24, 60, { quality: "high" }),
  long: run(60, 19, { elapsed_s: 600, distance_m: 4000 }),
};
const device = { kind: "mobile", legs: mobile };
const read = (records, more = {}) => readResult({ ...device, records, ...more });
const states = (result) => result.legs.map((leg) => leg.state);
const met = read(good);
const valid = ["met", "compared", "met"];
assert.deepEqual([met.verdict, met.headline, states(met)], ["met", "Met the goal on Low", valid]);
assert.match(met.legs[1].why[0], /missed that goal/);
assert.match(met.goal, /30 frames a second on Low.*35 ms/);
// High misses the goal on a phone: that is a comparison, and the phone still met its own.
assert.ok(!met.legs.some((leg) => /missed the goal/.test(leg.title)));

const tired = read({ ...good, long: run(27.4, 48.2, { elapsed_s: 600, distance_m: 4000 }) });
assert.deepEqual([tired.verdict, states(tired)], ["missed", ["met", "compared", "missed"]]);
assert.equal(tired.headline, "Missed the goal over the long drive, met it in the short one");
assert.deepEqual(tired.legs[2].why, ["27.4 frames a second, below 30; p95 48.2 ms, above 35 ms"]);
assert.equal(
  read({ ...good, low: run(20, 60), long: run(20, 60, { distance_m: 4000 }) }).headline,
  "Missed the goal on Low",
);

// Nothing that is not evidence may read as a pass.
const { long: _, ...short } = good;
const cut = read(short, { reasons: { long: "You left this page, or the screen locked." } });
assert.deepEqual([cut.verdict, cut.headline, cut.legs[2].state], ["open", "Not finished", "open"]);
assert.deepEqual(cut.legs[2].why, ["You left this page, or the screen locked."]);
assert.equal(read({}).verdict, "open");
// After a reload only older records without a renderer inherit the current browser's setting.
const recorded = (graphics) => Object.fromEntries(mobile.map(({ id }) => [id, { ...good[id], graphics }]));
const hardware = recorded("Apple GPU");
const softwareRuns = recorded("SwiftShader");
const processor = /processor instead of a graphics chip/;
const invalid = ["invalid", "invalid", "invalid"];
for (const [records, software, expected, why] of [
  [hardware, true, valid],
  [softwareRuns, false, invalid, processor],
  [{ ...hardware, high: softwareRuns.high }, false, ["met", "invalid", "met"], processor],
  [good, false, valid],
  [good, true, invalid, processor],
  [{ ...good, long: { ...good.long, shortened: true } }, false, ["met", "compared", "invalid"], /shortened/],
  [{ ...good, low: run(60, 18, { distance_m: 12 }) }, false, ["invalid", "compared", "met"], /hardly moved/],
]) {
  const result = read(records, { software });
  const saved = checkExport({ ...device, records, software });
  for (const check of [result, saved.check]) {
    assert.equal(check.verdict, why ? "invalid" : "met");
    assert.deepEqual(states(check), expected);
    for (const leg of check.legs) if (leg.state === "invalid") assert.match(leg.why.join(" "), why);
  }
  if (why) assert.equal(result.headline, "Not valid evidence");
  assert.equal(saved.summary[0], result.headline);
  assert.ok(!result.legs.some((leg) => leg.state === "invalid" && /met/.test(leg.title)));
}
const slow = read({ ...good, high: { ...good.high, timing: { ...good.high.timing, sim_per_wall: 0.6, width: 390 } } });
assert.equal(slow.notes.length, 2);

// ---- the exported file ----
const exported = checkExport({
  ...device,
  records: short,
  reasons: { long: "You stopped it." },
  software: false,
  startup: { browser: "x", timing: {} },
  notes: "iPhone, plugged in",
  about: { build: "abc", page_loads: 2 },
});
assert.equal(exported.format, "openstreetdrive-timing/1");
assert.equal(exported.summary[0], "Not finished");
assert.ok(exported.summary.includes("Low graphics, 10 minutes: not finished · You stopped it."));
assert.deepEqual(
  exported.runs.map((r) => [r.requested_s, r.timing.quality.quality, r.notes]),
  [
    [60, "low", "iPhone, plugged in"],
    [60, "high", "iPhone, plugged in"],
  ],
);
assert.deepEqual(
  [exported.check.verdict, exported.check.page_loads, exported.startup.notes],
  ["open", 2, "iPhone, plugged in"],
);
assert.equal(legNumbers(good.low)[2], "2 stalls over 50 ms");

// ---- two exports through the offline report (synthetic measurements only) ----
function setPace({ timing, drive }, rate) {
  timing.simulated_s = timing.elapsed_s * rate;
  timing.sim_per_wall = timing.simulated_s / timing.elapsed_s;
  drive.to_t = drive.from_t + 1 / 60 + timing.simulated_s;
}

function sample(kind, about = {}, readings = {}) {
  const phone = kind === "mobile";
  const legs = checkLegs(kind);
  const context = {
    browser: phone ? "iPhone Mobile Safari" : "Macintosh Version/27.2 Safari",
    viewport: { width: phone ? 390 : 1440, height: phone ? 844 : 900, pixel_ratio: 2 },
    neighbourhood: "Kitsilano, Vancouver",
    challenge: null,
    seed: 1,
    traffic: 40,
    driver: "rules",
    adaptive: false,
  };
  const scene = { width: context.viewport.width, height: context.viewport.height, weather: "dry", camera: "chase" };
  const preset = (quality) => ({ quality, pixel_ratio: 1, resolution_scale: 1, detail_scale: 1 });
  const records = {};
  for (const { id, quality, seconds } of legs) {
    const [fps, p95] = readings[id] ?? (phone && id === "long" ? [27, 48.2] : [59.9, 20]);
    const record = run(fps, p95, { quality, elapsed_s: seconds });
    Object.assign(record.timing, scene, {
      quality: preset(quality),
      start_hour: 15.5,
      end_hour: 15.5,
      intervals: Math.round(record.timing.fps * seconds),
      worst_ms: 105,
      gaps_at_least_1s: 0,
      gpu_ms: phone ? 12.3 : null,
      gpu_coverage: phone ? 0.8 : 0,
      start_gpu_memory_bytes: 200 * 1048576,
      end_gpu_memory_bytes: 201 * 1048576,
    });
    record.drive = { from_t: 10.05, distance_m: seconds * 6 };
    setPace(record, 1);
    records[id] = { ...context, ...record, leg: id, graphics: phone ? "Adreno" : "Apple GPU" };
  }
  const timing = {
    ...scene,
    hour: 15.5,
    quality: preset(DEVICES[kind].quality),
    controls_ready_ms: 800,
    first_frame_ms: 1200,
    phases_ms: { page: 100, scenery: 650, shaders: 50, frame_render: 400 },
    buffers: phone ? null : { upload_bytes: 2 * 1048576 },
    frame_source: "animation",
    backgrounded: false,
    paused: true,
  };
  return checkExport({
    kind,
    legs,
    records,
    startup: { ...context, navigation_type: "navigate", timing },
    notes: phone ? "Test phone, charging" : "Test Mac | mains\n<test>",
    about: { build: "a".repeat(40), started_at: "2026-12-01T12:00:00Z", page_loads: 1, ...about },
  });
}
const mac = sample("desktop");
const phone = sample("mobile");
phone.runs.reverse(); // id, not position, pairs each sample with its schedule
const report = deviceReport(mac, phone);
assert.deepEqual(report.issues, []);
assert.match(report.markdown, /Met the goal on High.*Missed the goal over the long drive/);
assert.match(report.markdown, /Longest startup phase( \| Build scenery \(650 ms, 54%\)){2}/);
assert.match(report.markdown, /Frame budget \| 1 min met · 10 min met \| 1 min met · 10 min low fps and high p95/);
assert.match(report.markdown, /10 min − 1 min.*-32\.90 fps, \+28\.20 ms p95/);
assert.match(report.markdown, /Goal \| comparison only \| met \| met \| met \| comparison only \| missed/);
assert.match(report.markdown, /First frame submitted \(ms\) \| 1200 \| 1200/);
assert.match(report.markdown, /Drawing buffer \(px\) \| 1440 × 900 at 1× \| 390 × 844 at 1×/);
assert.match(report.markdown, /Buffer uploads \(MiB\) \| 2.0 \| —/);
assert.match(report.markdown, /GPU mean \(ms\) \| — \| — \| — \| 12.30/);
assert.match(report.markdown, /Test Mac &#124; mains &lt;test&gt;/);
assert.match(report.markdown, /cannot establish a cold cache/);
assert.doesNotMatch(report.markdown, /Longest scenery steps/); // an older version 1 export
assert.match(report.markdown, /Highest sampled JS heap \(MiB\) \| — \| —/);
assert.match(report.markdown, /Interrupted attempts \| — \| —/);

// Low misses both targets on the Mac but is for comparison only. High misses a different target on each drive.
const split = sample("desktop", {}, { low: [25, 45], high: [59.4, 20], long: [59.9, 20.1] });
Object.assign(split.startup.timing.phases_ms, { map_load: 500, scenery: 150 });
const tied = sample("mobile");
Object.assign(tied.startup.timing.phases_ms, { map_load: 400, scenery: 250 });
const diagnosis = deviceReport(split, tied);
assert.deepEqual(diagnosis.issues, []);
assert.match(diagnosis.markdown, /Frame budget \| 1 min low fps · 10 min high p95 \|/);
assert.match(
  diagnosis.markdown,
  /Longest startup phase \| Load streets \(500 ms, 42%\) \| Load streets and Submit scene \(400 ms each/,
);

// A missing or invalid drive cannot establish a miss. Never promote the runner-up when the longest phase is unknown.
split.runs[1].drive.distance_m = 0;
split.runs.pop();
const phases = split.startup.timing.phases_ms;
phases.unknown = phases.map_load;
delete phases.map_load;
tied.startup.timing.controls_ready_ms++;
const unavailable = deviceReport(split, tied);
assert.match(unavailable.markdown, /Longest startup phase \| — \| —/);
assert.match(unavailable.markdown, /Frame budget \| 1 min unavailable · 10 min unavailable \| 1 min met/);

// Compare each step with its counterpart. Keep the three longest on either device, including
// a tie in build order and a zero on the other device. Both sets of intervals add up to 650 ms.
const withDetails = (kind, steps, heap, interruptions) => {
  const doc = sample(kind, { interruptions });
  const scenery_ms = Object.fromEntries(Object.keys(SCENERY_LABELS).map((key) => [key, steps[key] ?? 0]));
  Object.assign(doc.startup.timing, { scenery_ms, ...heap });
  return doc;
};
const MiB = 1048576;
const withMac = withDetails(
  "desktop",
  { buildings: 300, roads: 200, walls: 75, signs: 75 },
  { heap_peak_bytes: 92.5 * MiB, heap_peak_at: "roads", heap_at_frame_bytes: 72 * MiB },
  // A successful retry must keep the interrupted attempts visible.
  [
    { leg: "low", reason: "hidden", at: "2026-12-01T12:00:10.000Z" },
    { leg: "low", reason: "resized", at: "2026-12-01T12:00:45.000Z" },
    { leg: "long", reason: "closed", at: "2026-12-01T12:04:01.000Z" },
  ],
);
const withPhone = withDetails(
  "mobile",
  { yards: 400, trees: 175, roads: 70, buildings: 5 },
  { heap_peak_bytes: 82 * MiB, heap_peak_at: "shaders", heap_at_frame_bytes: null },
  [],
);
const detailed = deviceReport(withMac, withPhone);
assert.deepEqual(detailed.issues, []);
assert.match(detailed.markdown, /Interrupted attempts \| 3 \(low 1 min × 2, high 10 min\) \| 0/);
for (const bad of [
  null,
  1,
  { leg: "high" },
  [{ leg: "long" }],
  [null],
  [{ ...withMac.check.interruptions[0], leg: "x" }],
  [{ ...withMac.check.interruptions[0], at: "unknown" }],
  [{ ...withMac.check.interruptions[0], reason: "" }],
]) {
  const edited = structuredClone(withMac);
  edited.check.interruptions = bad;
  const retry = deviceReport(edited, withPhone);
  assert.deepEqual(retry.issues, []);
  assert.match(retry.markdown, /Interrupted attempts \| — \| 0/);
}
assert.match(detailed.markdown, /Buildings \(ms\) \| 300 \| 5/);
assert.match(detailed.markdown, /Roads \(ms\) \| 200 \| 70/);
assert.match(detailed.markdown, /Walls and roofs \(ms\) \| 75 \| 0/);
assert.match(detailed.markdown, /Yards and parking \(ms\) \| 0 \| 400/);
assert.match(detailed.markdown, /Trees \(ms\) \| 0 \| 175/);
assert.ok(detailed.markdown.indexOf("Yards and parking (ms)") < detailed.markdown.indexOf("Buildings (ms)"));
assert.doesNotMatch(detailed.markdown, /Street signs \(ms\)/);
assert.match(detailed.markdown, /include waits/);
assert.match(detailed.markdown, /Highest sampled JS heap \(MiB\) \| 92\.5 \(Roads\) \| 82\.0 \(Prepare shaders\)/);
assert.match(detailed.markdown, /JS heap at frame submission \(MiB\) \| 72\.0 \| —/);
assert.match(detailed.markdown, /end of startup phases.*miss peaks.*GPU.*process memory.*drive result/);
assert.match(detailed.markdown, /Met the goal on High.*Missed the goal over the long drive/);

// A partial or broken optional breakdown cannot establish a ranking, even when its sum looks right.
for (const change of [
  (t) => delete t.scenery_ms,
  (t) => (t.scenery_ms = null),
  (t) => (t.scenery_ms = [650]),
  (t) => delete t.scenery_ms.sky,
  (t) => (t.scenery_ms.extra = 0),
  (t) => (t.scenery_ms.sky = "0"),
  (t) => (t.scenery_ms.sky = 1),
  (t) => Object.assign(t.scenery_ms, { sky: -1, scene: 1 }),
  (t) => Object.assign(t.scenery_ms, { roads: 0.25, sky: 199.75 }),
]) {
  const edited = structuredClone(withMac);
  change(edited.startup.timing);
  const incomplete = deviceReport(edited, withPhone);
  assert.deepEqual(incomplete.issues, []);
  assert.match(incomplete.markdown, /Roads \(ms\) \| — \| 70/);
  assert.doesNotMatch(incomplete.markdown, /Buildings \(ms\)/);
  assert.match(incomplete.markdown, /Build scenery \(ms\) \| 650 \| 650/);
}

// An unavailable peak, label or final reading must never be filled in from another sample.
for (const [override, high, frame] of [
  [{ heap_peak_at: "frame_ui", heap_at_frame_bytes: 92.5 * MiB }, "92.5 (Draw instruments)", "92.5"],
  [{ heap_peak_at: null }, "—", "72.0"],
  [{ heap_peak_at: ["roads"] }, "—", "72.0"],
  [{ heap_peak_at: "constructor" }, "—", "72.0"],
  [{ heap_peak_bytes: "100" }, "—", "72.0"],
  [{ heap_peak_bytes: 0 }, "—", "72.0"],
  [{ heap_at_frame_bytes: 1024 }, "92.5 (Roads)", "&lt;0.1"],
  [{ heap_at_frame_bytes: -1 }, "92.5 (Roads)", "—"],
  [{ heap_at_frame_bytes: Number.POSITIVE_INFINITY }, "92.5 (Roads)", "—"],
  [{ heap_at_frame_bytes: 200 * MiB }, "—", "—"],
  [{ heap_peak_at: "frame_ui" }, "—", "—"],
  [{ heap_peak_at: "frame_ui", heap_at_frame_bytes: null }, "—", "—"],
]) {
  const edited = structuredClone(withMac);
  Object.assign(edited.startup.timing, override);
  const compared = deviceReport(edited, phone);
  assert.deepEqual(compared.issues, []);
  assert.ok(compared.markdown.includes(`Highest sampled JS heap (MiB) | ${high} | —`));
  assert.ok(compared.markdown.includes(`JS heap at frame submission (MiB) | ${frame} | —`));
}

// Optional counters neither decide the result nor imply time on a GPU without any samples.
const counters = sample("mobile");
Object.assign(counters.runs[0].timing, { gpu_coverage: 0, gpu_samples: 0, gaps_at_least_1s: 3 });
counters.runs[1].timing.gpu_coverage = 1.5;
counters.runs[2].timing.gpu_samples = 1;
const inconsistent = deviceReport(mac, counters);
assert.deepEqual(inconsistent.issues, []);
assert.match(inconsistent.markdown, /GPU mean \(ms\) \| — \| — \| — \| — \| — \| —/);
assert.match(inconsistent.markdown, /GPU coverage \(%\) \| 0\.0 \| 0\.0 \| 0\.0 \| 0\.0 \| — \| —/);
assert.match(inconsistent.markdown, /Gaps ≥1 s \| 0 \| 0 \| 0 \| — \| 0 \| 0/);

const lagging = sample("desktop");
setPace(lagging.runs[1], 0.7);
const slower = deviceReport(lagging, phone).markdown;
assert.match(slower, /slower than real time/);
assert.match(slower, /High − Low, 1 min \| —/);
const atThreshold = sample("desktop");
setPace(atThreshold.runs[1], 0.95);
atThreshold.runs[1].drive.to_t += 4 / 60; // the first timed frame used all five simulation steps
assert.match(deviceReport(atThreshold, phone).markdown, /High − Low, 1 min \| 0\.00 fps/);

// Turning the phone on the instructions screen changes startup dimensions only. A change
// between drives or a slow comparison setting only affects the differences it contributes to.
const rotated = sample("mobile");
for (const run of rotated.runs) {
  run.viewport = { ...run.viewport, width: 844, height: 390 };
  Object.assign(run.timing, { width: 844, height: 390 });
}
const landscape = deviceReport(mac, rotated);
assert.deepEqual(landscape.issues, []);
assert.match(landscape.markdown, /Startup viewport .*390 × 844/);
assert.match(landscape.markdown, /Drive viewport .*844 × 390/);
assert.doesNotMatch(landscape.markdown, /compare them with care/);
for (const change of [
  (r) => setPace(r, 0.7),
  (r) => (r.viewport.width = 820),
  (r) => (r.timing.width = 820),
  (r) => (r.timing.quality.pixel_ratio = 1.2),
]) {
  const resized = structuredClone(rotated);
  change(resized.runs.find((r) => r.leg === "high"));
  const comparison = deviceReport(mac, resized);
  assert.deepEqual(comparison.issues, []);
  assert.match(comparison.markdown, /compare them with care|slower than real time/);
  assert.match(comparison.markdown, /High − Low, 1 min .* \| — \|/);
  assert.match(comparison.markdown, /10 min − 1 min.*-32\.90 fps, \+28\.20 ms p95/);
  if (resized.runs[1].timing.quality.pixel_ratio === 1.2)
    assert.match(comparison.markdown, /Drawing buffer \(px\).*844 × 390 at 1\.2×/);
}
const anonymous = sample("desktop");
anonymous.check.build = null;
for (const record of [anonymous.startup, ...anonymous.runs]) delete record.notes;
const unattributed = deviceReport(anonymous, phone);
assert.equal(unattributed.issues.length, 2);
assert.match(unattributed.markdown, /Met the goal on High/);
assert.match(unattributed.markdown, /High − Low, 1 min \| 0\.00 fps/);

// A bad startup or a missing long drive cannot spoil two comparable short drives.
for (const change of [
  (d) => (d.startup.timing.backgrounded = true),
  (d) => (d.startup = null),
  (d) => d.runs.pop(),
  (d) => (d.runs[2].timing.simulated_s = 400),
  (d) => (d.runs[2].drive.to_t = 12),
  (d) => (d.runs[2].drive.distance_m = 12),
  (d) => (d.runs[2].graphics = "Other GPU"),
  (d) => (d.runs[2].browser = "Other browser"),
]) {
  const edited = structuredClone(mac);
  change(edited);
  const partial = deviceReport(edited, phone);
  assert.ok(partial.issues.length > 0);
  assert.match(partial.markdown, /High − Low, 1 min \| 0\.00 fps/);
  assert.match(partial.markdown, /Frame budget \| 1 min met ·/);
  if (edited.startup?.timing.backgrounded === false) assert.match(partial.markdown, /10 min − 1 min .*?\| — \|/);
  else {
    assert.match(partial.markdown, /Met the goal on High/);
    assert.match(partial.markdown, /Longest startup phase \| — \| Build scenery/);
  }
}

for (const [change, expected] of [
  [(d) => d.runs.shift(), /Low graphics, 1 minute. Missing drive/], // the comparison leg alone
  [(d) => d.runs.push(d.runs[0]), /Duplicate drive/],
  [(d) => (d.runs[2].graphics = "SwiftShader"), /processor instead/],
  [(d) => (d.runs[2].shortened = true), /Shortened test/],
  [(d) => (d.runs[2].timing.elapsed_s = 59), /unfinished drive/],
  [(d) => (d.runs[0].timing.elapsed_s = 600), /Wrong duration/],
  [(d) => (d.runs[2].drive.distance_m = 12), /hardly moved/],
  [(d) => (d.runs[2].timing.fps = 100), /inconsistent measurements/],
  [(d) => (d.runs[1].timing.simulated_s = 42), /Inconsistent simulated time/],
  [(d) => (d.runs[1].drive.to_t = 80), /Inconsistent simulated time/],
  [(d) => (d.runs[2].timing.p95_ms = null), /inconsistent measurements/],
  [(d) => (d.runs[2].timing.quality.quality = "low"), /graphics setting/],
  [(d) => (d.runs[2].timing.weather = "rain"), /conditions .*weather/],
  [(d) => (d.runs[2].timing.quality.resolution_scale = 0.7), /conditions/],
  [(d) => (d.runs[2].viewport.width = 0), /viewport/],
  [(d) => (d.runs[2].timing.width = 0.5), /drawing buffer/],
  [(d) => delete d.runs[1].graphics, /Missing browser or renderer/],
  [(d) => (d.runs[1].browser = "Other browser"), /Browser or renderer changed/],
  [(d) => (d.runs[1].drive.from_t = 1), /warm-up/],
  [(d) => [d.startup, ...d.runs].forEach((r) => delete r.notes), /Missing notes/],
  [(d) => (d.check.build = null), /Missing build/],
  [(d) => (d.check.started_at = "1"), /invalid check start time/],
  [(d) => (d.check.build = "b".repeat(40)), /Different builds/],
  [(d) => (d.check.goal.p95_ms = 100), /performance goal/],
  [(d) => (d.check.verdict = "missed"), /disagree/],
  [(d) => (d.check.legs[0].seconds = 1), /different drive schedule/],
  [(d) => (d.startup = null), /Missing startup/],
  [(d) => (d.startup.seed = 5), /Startup.*seed/],
  [(d) => (d.startup.timing.phases_ms.scenery = 1000), /complete timing/],
  [(d) => (d.startup.timing.phases_ms.page = null), /complete timing/],
  [(d) => (d.startup.timing.controls_ready_ms = 700), /complete timing/],
  [
    (d) => {
      d.startup.leg = "high";
      Object.assign(d.startup.timing, { hour: 0, start_hour: 15.5, end_hour: 15.5 });
    },
    /Startup.*hour/,
  ],
  [(d) => (d.startup.timing.backgrounded = true), /visible, paused/],
]) {
  const edited = JSON.parse(JSON.stringify(mac)); // independent records, as they are on disk
  change(edited);
  assert.match(deviceReport(edited, phone).issues.join(" "), expected);
}

const write = jsonFixtureWriter(tempTree());
const desktopFile = write("mac.json", mac);
const phoneFile = write("phone.txt", phone);
const compare = (...args) => testCli("device_check_report.mjs", args);
const files = compare(desktopFile, phoneFile);
assert.equal(files.status, 0, files.stderr);
assert.equal(files.stdout.trim(), report.markdown.trim());
const newer = compare(write("detailed.json", withMac), write("detailed.txt", withPhone));
assert.equal(newer.status, 0, newer.stderr);
assert.equal(newer.stdout.trim(), detailed.markdown.trim());
const partial = compare(write("partial.json", { ...mac, runs: [] }), phoneFile);
assert.equal(partial.status, 1);
assert.match(partial.stdout, /Incomplete or incomparable evidence/);
assert.doesNotMatch(partial.stdout, /Met the goal on High/);
assert.equal(compare(phoneFile, desktopFile).status, 2);
assert.equal(compare(write("timing.json", { format: mac.format, runs: [] }), phoneFile).status, 2);
assert.equal(compare(desktopFile).status, 2);
assert.equal(compare("--help").status, 0);

// An isolated block, out and back. With no lane in range the first edge must not be a fallback.
const block = new CheckLoop(new MapData(junctionPack(100, () => ({ lane_offsets: [0] }), { e: 0 })), ["e_out", "e_in"]);
assert.ok(block.lap({ x: 50, y: 80, psi: 0 }) === null);
const midpoint = block.lap({ x: 50, y: 0, psi: 0 });
assert.deepEqual([midpoint?.edges[0], midpoint?.start_s], ["e_out", 50]);

// ---- the loop, on the bundled map ----
const map = load("kitsilano");
const length = LOOP.reduce((sum, id) => sum + map.edges.get(id).length, 0);
const loopEdges = new Set(LOOP);
assert.equal(loopEdges.size, LOOP.length);
assert.ok(length > 1000 && length < 3000, `${length} m`);
assert.throws(() => new CheckLoop(map, [...LOOP, "e999999"]), /missing from this map/);
assert.throws(() => new CheckLoop(map, LOOP.toReversed()), /missing from this map/);

// main.js's free drive with the check's address (CHECK_DRIVE there).
const free = freeDriveOptions(new URLSearchParams("roadclosures=0"), { hour: 15.5 });
const events = [];
const world = new World(map, { seed: 1, weather: "dry", ...free.world });
const fleet = new NpcFleet(world, { count: 40, seed: 7, ...free.fleet });
const autopilot = new Autopilot(world, { onDecision() {}, onEvent: (event) => events.push(event.type) });
autopilot.setBrain("rules");
world.setClock(mapClock(15.5, map));
const app = { world, fleet, autopilot };
const loop = new CheckLoop(map);
let routes = 0;
function install(lap) {
  autopilot.parker.clear(world);
  world.route = new Route(lap, map, world.ego.spec);
  world.destination = world.route.pts.at(-1);
  autopilot.bumpEpoch();
  autopilot.executing = null;
  autopilot.lastStart = -Infinity;
  routes++;
}
const full = process.env.DEVICE_CHECK_FULL === "1";
const lane = map.nearestLane(world.ego.x, world.ego.y, world.ego.psi);
assert.equal(lane.lane.edge, LOOP[0], "a seed 1 drive starts on the loop's first block");
install(full ? loop.lap(world.ego) : routeFromLanes(map, loop.lanes.slice(0, 5), lane.s));
autopilot.setEnabled(true);
const start = new DriveRecorder();
start.record(app, true);

async function drive(seconds, marks) {
  let lastOn = 0;
  const seen = { distance: 0, still: 0, longest: 0, off: 0, shortest: Infinity, swaps: [], marks: [] };
  for (let i = 1; i <= seconds * 60; i++) {
    const lap = loop.next(app);
    if (lap) {
      install(lap);
      seen.swaps.push(Math.round(world.t));
    }
    stepWorld(app, 1 / 60, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    seen.distance += Math.abs(world.ego.v) / 60;
    seen.still = Math.abs(world.ego.v) < 0.1 ? seen.still + 1 / 60 : 0;
    seen.longest = Math.max(seen.longest, seen.still);
    seen.shortest = Math.min(seen.shortest, autopilot.snap?.nav?.remaining_m ?? Infinity);
    if (i % 6 === 0) {
      const { x, y, psi } = world.ego;
      const edge = map.nearestLane(x, y, psi)?.lane.edge;
      if (loopEdges.has(edge)) lastOn = seen.distance;
      else {
        // A crossing street can be nearest while turning or waiting there. Allow one junction's travel.
        if (i % 60 === 0) seen.off++;
        const away = seen.distance - lastOn;
        assert.ok(edge && away < 12, `${away.toFixed(1)} m off the loop on ${edge} at ${world.t.toFixed(1)} s`);
      }
    }
    if (marks.includes(i / 60)) seen.marks.push(worldFingerprint(world));
  }
  return seen;
}
const MARKS = [10, 30, 45];
const whole = await drive(full ? 615 : 45, MARKS);
console.log(`${Math.round(whole.distance)} m on ${routes} routes; longest wait ${Math.round(whole.longest)} s; `, {
  shortest: Math.round(whole.shortest),
  off: whole.off,
  swaps: whole.swaps,
  violations: Object.entries(world.violations).filter(([, n]) => n),
  events: [...new Set(events)],
});
assert.ok(autopilot.enabled && !world.paused, "the driver stopped");
assert.ok(whole.shortest > 150, `the route ran down to ${whole.shortest} m, where the car looks for a space to park`);
assert.ok(whole.swaps.length >= (full ? 2 : 1), "the route was never extended");
assert.ok(whole.distance > (full ? 2500 : 200), `only ${whole.distance} m`);
assert.ok(whole.longest < 75, `the car stood still for ${whole.longest} s`);
assert.ok(!events.some((type) => /arriv|reroute|deadlock|park|error/.test(type)), events.join());
assertFields(world.violations, { collisions: 0, failed_to_yield: 0 });

// Every timed drive starts again from the first frame and must see the same streets and traffic.
start.restore(0, { ...app, setDrive() {}, clock: {} });
assert.ok(world.paused && world.t === 0);
world.paused = false;
const again = await drive(MARKS.at(-1), MARKS);
assert.deepEqual(again.marks, whole.marks);
assert.deepEqual(
  again.swaps,
  whole.swaps.filter((t) => t <= MARKS.at(-1)),
);

process.exit(0); // (an Autopilot keeps Node alive)
