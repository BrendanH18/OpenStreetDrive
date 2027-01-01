// Compare Mac and phone device-check exports in Markdown, offline.
import { markdownTable } from "../static/js/bench/report.js";
import {
  DEVICES,
  checkLegs,
  judge,
  legName,
  readResult,
  sameDriveSize,
  slowerThanRealTime,
} from "../static/js/ui/device-check-result.js";
import { SCENERY_LABELS, STARTUP_LABELS } from "../static/js/ui/drive-timing.js";
import { isMain, parseOptions, readJson, runCliSync, showHelp, splitCli } from "./cli_tools.mjs";

const USAGE = `Usage: node --experimental-default-type=module scripts/device_check_report.mjs MAC.json PHONE.json
  Compare two ?check=1 exports from the same build. Shared .txt files also work.
  Write Markdown to stdout. Exit 1 for incomplete, invalid or incomparable evidence,
  2 for bad input or usage. Missing a frame-rate goal alone does not fail the comparison.
  -h, --help   show this help`;

const text = (v) => (typeof v === "string" ? v.trim() : "");
const measured = (v) => Number.isFinite(v) && v >= 0;
const positive = (v) => Number.isFinite(v) && v > 0;
const whole = (v) => Number.isSafeInteger(v) && v >= 0;
const timestamp = (v) => /^\d{4}-\d\d-\d\dT/.test(text(v)) && Number.isFinite(Date.parse(v));
const number = (v, digits = 1) => (measured(v) ? v.toFixed(digits) : "—");
const positiveInteger = (v) => Number.isSafeInteger(v) && v > 0;
const dimensions = (v) => positiveInteger(v?.width) && positiveInteger(v.height);
const size = (v, ratio) => (dimensions(v) && positive(ratio) ? `${v.width} × ${v.height} at ${ratio}×` : "—");
const viewport = (v) => size(v, v?.pixel_ratio);
const drawingBuffer = (timing) => size(timing, timing?.quality?.pixel_ratio);
const shortLeg = (leg) => `${leg.quality} ${leg.seconds / 60} min`;

function mib(bytes) {
  if (!measured(bytes)) return null;
  const value = bytes / 1048576;
  return value > 0 && value < 0.05 ? "<0.1" : number(value);
}

function interruptedAttempts({ check, result }) {
  const events = check.interruptions;
  if (!Array.isArray(events)) return null;
  if (!events.length) return 0;
  const counts = new Map();
  for (const event of events) {
    const leg = result.legs.find(({ leg }) => leg.id === event?.leg)?.leg;
    if (!leg || !text(event.reason) || !timestamp(event.at)) return null;
    counts.set(leg, (counts.get(leg) ?? 0) + 1);
  }
  const names = [...counts].map(([leg, count]) => shortLeg(leg) + (count > 1 ? ` × ${count}` : ""));
  return `${events.length} (${names.join(", ")})`;
}

// StartupStats rounds the boundaries, so these intervals must add up exactly.
function addsUp(parts, total) {
  if (!parts || typeof parts !== "object" || Array.isArray(parts) || !whole(total)) return false;
  const times = Object.values(parts);
  return times.every(whole) && times.reduce((sum, ms) => sum + ms, 0) === total;
}

function startupClock(t) {
  if (!addsUp(t.phases_ms, t.first_frame_ms) || !whole(t.phases_ms.shaders)) return false;
  const afterControls = Object.entries(t.phases_ms)
    .filter(([name]) => name.startsWith("frame_"))
    .reduce((sum, [, ms]) => sum + ms, 0);
  return whole(t.controls_ready_ms) && t.controls_ready_ms === t.first_frame_ms - afterControls;
}

function longestStartupPhase({ phases_ms: phases, first_frame_ms: total }) {
  if (!total) return null;
  const times = Object.values(phases);
  const ms = times.reduce((a, b) => Math.max(a, b));
  // Keep ties in startup order. A scenery step is already part of Build scenery.
  const labels = Object.entries(STARTUP_LABELS)
    .filter(([key]) => !Object.hasOwn(SCENERY_LABELS, key) && phases[key] === ms)
    .map(([, label]) => label);
  // Don't report a runner-up or a partial tie if we cannot name every longest phase.
  if (labels.length !== times.filter((time) => time === ms).length) return null;
  const share = Math.round((100 * ms) / total);
  return `${labels.join(" and ")} (${ms} ms${labels.length > 1 ? " each" : ""}, ${share}%)`;
}

// Older version 1 files lack these details. A partial list cannot tell us which steps took longest.
function sceneryTimes(timing) {
  const parts = timing?.scenery_ms;
  const keys = Object.keys(SCENERY_LABELS);
  if (
    !addsUp(parts, timing?.phases_ms?.scenery) ||
    Object.keys(parts).length !== keys.length ||
    !keys.every((name) => Object.hasOwn(parts, name))
  )
    return null;
  return parts;
}

function heapSamples(timing) {
  const { heap_peak_bytes: peak, heap_peak_at: at, heap_at_frame_bytes: frame } = timing ?? {};
  // Both numbers come from the same sequence of samples, whose last boundary is frame_ui.
  if (positive(peak) && ((positive(frame) && frame > peak) || (at === "frame_ui" && frame !== peak))) return {};
  const known = typeof at === "string" && Object.hasOwn(STARTUP_LABELS, at);
  return {
    high: positive(peak) && known ? `${mib(peak)} (${STARTUP_LABELS[at]})` : null,
    frame: positive(frame) ? mib(frame) : null,
  };
}

function gpuSamples(t) {
  const { gpu_samples: count, gpu_coverage: coverage, gpu_ms: mean } = t ?? {};
  if (coverage !== undefined && (!measured(coverage) || coverage > 1)) return {};
  if (count !== undefined) {
    if (!whole(count) || count > t.intervals) return {};
    if (coverage !== undefined && count / t.intervals !== coverage) return {};
  }
  return {
    mean: count === 0 || coverage === 0 ? null : number(mean, 2),
    coverage: measured(coverage) ? number(100 * coverage) : null,
  };
}

// The fixed drive in main.js. Name the missing or changed conditions in the report.
function conditions(record, driving = false) {
  const t = record.timing;
  const changed = (data, expected) => Object.keys(expected).filter((key) => data?.[key] !== expected[key]);
  const time = driving ? { start_hour: 15.5, end_hour: 15.5 } : { hour: 15.5 };
  const fields = [
    ...changed(record, {
      neighbourhood: "Kitsilano, Vancouver",
      challenge: null,
      seed: 1,
      traffic: 40,
      driver: "rules",
      adaptive: false,
    }),
    ...changed(t, { camera: "chase", weather: "dry", ...time }),
    ...changed(t.quality, { resolution_scale: 1, detail_scale: 1 }),
  ];
  if (!dimensions(record.viewport) || !positive(record.viewport.pixel_ratio)) fields.push("viewport");
  if (!dimensions(t) || !positive(t.quality?.pixel_ratio)) fields.push("drawing buffer");
  return fields.length ? `Missing or different conditions (${fields.join(", ")}).` : null;
}

function problem(run, leg) {
  if (!run) return "Missing drive.";
  const { timing: t, drive } = run;
  if (run.shortened) return "Shortened test drive.";
  if (t?.quality?.quality !== leg.quality) return "Wrong or missing graphics setting.";
  // Timing stops on the first frame at or past the requested duration.
  if (
    run.requested_s !== leg.seconds ||
    !positive(t.elapsed_s) ||
    Math.round(t.elapsed_s * 1000) < leg.seconds * 1000 ||
    !positive(t.worst_ms) ||
    (t.elapsed_s - leg.seconds) * 1000 > t.worst_ms + 1e-6
  )
    return "Wrong duration or unfinished drive.";
  // The warm-up ends after the frame that reaches the mark (up to five 60 Hz steps).
  if (!positive(drive?.from_t) || drive.from_t < leg.warm || drive.from_t > leg.warm + 0.1)
    return "Missing or different warm-up.";
  if (!text(run.browser) || !text(run.graphics)) return "Missing browser or renderer.";
  if (
    !positive(t.fps) ||
    !positiveInteger(t.intervals) ||
    t.fps !== t.intervals / t.elapsed_s ||
    !whole(t.stalls_over_50_ms) ||
    t.stalls_over_50_ms > t.intervals ||
    ![t.median_ms, t.p95_ms, t.p99_ms, t.sim_per_wall, drive.distance_m].every(measured) ||
    t.median_ms > t.p95_ms ||
    t.p95_ms > t.p99_ms ||
    t.p99_ms > t.worst_ms
  )
    return "Missing or inconsistent measurements.";
  // The first timed frame can follow the warm-up by up to five simulation steps. A stale
  // sim_per_wall would otherwise let the report compare a drive that fell behind.
  if (t.simulated_s !== undefined && (!measured(t.simulated_s) || t.simulated_s / t.elapsed_s !== t.sim_per_wall))
    return "Inconsistent simulated time.";
  if (drive.to_t !== undefined) {
    if (!positive(drive.to_t)) return "Missing or invalid drive end time.";
    const lead = drive.to_t - drive.from_t - t.sim_per_wall * t.elapsed_s;
    if (lead < -1e-6 || lead > 0.1) return "Inconsistent simulated time.";
  }
  return conditions(run, true);
}

function inspect(document, kind, name) {
  const { check, startup, runs } = document ?? {};
  if (document?.format !== "openstreetdrive-timing/1" || check?.version !== 1 || !Array.isArray(runs))
    throw new Error(`${name} needs a version 1 device check from ?check=1.`);
  if (check.device !== kind)
    throw new Error(`${name} needs the ${kind} check. Supply the Mac first and the phone second.`);
  const issues = [];
  const context = [];
  const goal = DEVICES[kind];
  const legs = checkLegs(kind);
  const records = {};
  const first = startup?.timing;
  const startupConditions = first && conditions(startup);
  const notes = text(startup?.notes) || text(runs[0]?.notes);
  if (!/^[a-f0-9]{40}$/.test(text(check.build)))
    context.push("Missing build or invalid commit. Use the same published demo on both devices.");
  if (["quality", "fps", "p95_ms"].some((key) => check.goal?.[key] !== goal[key]))
    issues.push("Missing or different performance goal.");
  if (!notes) context.push("Missing notes about the device, power and cache.");
  if (!timestamp(check.started_at)) issues.push("Missing or invalid check start time.");
  const validClock = first && startupClock(first);
  let longestPhase = null;
  if (!first) issues.push("Missing startup.");
  else if (startupConditions) issues.push(`Startup. ${startupConditions}`);
  else if (
    !text(startup.browser) ||
    first.quality?.quality !== goal.quality ||
    first.backgrounded !== false ||
    first.frame_source !== "animation" ||
    first.paused !== true ||
    !validClock
  )
    issues.push(
      "Startup must be a visible, paused first frame on the judged setting with complete timing and conditions.",
    );
  else longestPhase = longestStartupPhase(first);

  // Use the scheduled legs and measured values. Neither the order of runs nor a pasted summary is authoritative.
  if (
    !Array.isArray(check.legs) ||
    check.legs.length !== legs.length ||
    !legs.every(({ id, seconds, warm, quality }) =>
      check.legs.some((v) => v?.id === id && v.seconds === seconds && v.warm === warm && v.quality === quality),
    )
  )
    issues.push("Missing, shortened or different drive schedule.");
  if (runs.some((r) => !legs.some((leg) => r?.leg === leg.id))) issues.push("Unexpected or unlabelled drive.");
  for (const leg of legs) {
    const found = runs.filter((r) => r?.leg === leg.id);
    const why = found.length > 1 ? "Duplicate drive." : problem(found[0], leg);
    if (why) issues.push(`${legName(leg)}. ${why}`);
    else records[leg.id] = found[0];
  }
  const result = readResult({ kind, legs, records });
  for (const { leg, state, why } of result.legs) {
    if (state === "invalid") issues.push(`${legName(leg)}. ${why.join(" ")}`);
  }
  const done = Object.values(records);
  const changed = done.some((r) => r.browser !== done[0].browser || r.graphics !== done[0].graphics);
  if (changed) issues.push("Browser or renderer changed between drives.");
  if (startup && done.length && startup.browser !== done[0].browser)
    issues.push("Browser changed between startup and the drives.");
  if (
    !issues.length &&
    (check.verdict !== result.verdict ||
      result.legs.some(({ leg, state }) => check.legs.find((v) => v.id === leg.id).state !== state))
  )
    issues.push("Saved verdicts disagree with the measurements.");
  const scenery = validClock ? sceneryTimes(first) : null;
  const heap = heapSamples(first);
  return {
    name,
    goal,
    check,
    first,
    startup,
    longestPhase,
    scenery,
    heap,
    notes,
    changed,
    drive: done[0],
    records,
    result,
    issues,
    context,
  };
}

// One column per sample so the same measurement can be read straight across the page.
function table(columns, rows) {
  return markdownTable(
    ["Measure", ...columns.map((v) => v.name)],
    rows.map(([label, value]) => [label, ...columns.map(value)]),
  );
}

// Keep the two durations for a given step on one row, even when the devices have different slow steps.
function sceneryTable(pair) {
  const longest = new Set();
  for (const { scenery } of pair) {
    if (!scenery) continue;
    const steps = Object.keys(SCENERY_LABELS).filter((key) => scenery[key] > 0);
    steps.sort((a, b) => scenery[b] - scenery[a]);
    for (const key of steps.slice(0, 3)) longest.add(key);
  }
  if (!longest.size) return [];
  const maxTime = (key) => Math.max(...pair.map((d) => d.scenery?.[key] ?? 0));
  const rows = [...longest]
    .sort((a, b) => maxTime(b) - maxTime(a))
    .map((key) => [`${SCENERY_LABELS[key]} (ms)`, (d) => d.scenery?.[key]]);
  return [
    "### Longest scenery steps",
    "",
    "Each complete breakdown contributes up to three steps. Times include waits and already count toward Build scenery.",
    "",
    table(pair, rows),
  ];
}

function frameBudget({ result, records, goal }) {
  const outcome = ({ leg, state }) => {
    if (state !== "missed") return state === "met" ? "met" : "unavailable";
    const { fps, p95 } = judge(records[leg.id].timing, goal);
    return [!fps && "low fps", !p95 && "high p95"].filter(Boolean).join(" and ");
  };
  return result.legs
    .filter(({ leg }) => leg.quality === goal.quality)
    .map((entry) => `${entry.leg.seconds / 60} min ${outcome(entry)}`)
    .join(" · ");
}

// Compare settings within each device. The check warns when the drives covered different ground or sizes.
function difference(device, from, to) {
  const a = device.records[from],
    b = device.records[to];
  if (!a || !b || a.browser !== b.browser || a.graphics !== b.graphics) return null;
  if (device.result.legs.some(({ leg, state }) => state === "invalid" && (leg.id === from || leg.id === to)))
    return null;
  if (!sameDriveSize(a, b) || slowerThanRealTime(a) || slowerThanRealTime(b)) return null;
  const delta = (key) => {
    const value = b.timing[key] - a.timing[key];
    return `${value > 0 ? "+" : ""}${value.toFixed(2)}`;
  };
  return `${delta("fps")} fps, ${delta("p95_ms")} ms p95`;
}

export function deviceReport(mac, phone) {
  const pair = [inspect(mac, "desktop", "Mac"), inspect(phone, "mobile", "Phone")];
  const issues = pair.flatMap((d) => [...d.issues, ...d.context].map((issue) => `${d.name} · ${issue}`));
  if (text(mac.check.build) && text(phone.check.build) && text(mac.check.build) !== text(phone.check.build))
    issues.push("Different builds. Repeat both checks on the same revision.");
  const drives = pair.flatMap(({ name, records, result }) =>
    result.legs.map(({ leg, state }) => ({
      name: `${name} ${shortLeg(leg)}`,
      state: state === "compared" ? "comparison only" : state === "open" ? "unavailable" : state,
      run: records[leg.id],
      t: records[leg.id]?.timing,
      gpu: gpuSamples(records[leg.id]?.timing),
    })),
  );
  const lines = [
    "# Device check comparison",
    "",
    ...(issues.length ? ["**Incomplete or incomparable evidence.**", "", ...issues.map((s) => `- ${s}`), ""] : []),
    "Confirm that the Mac ran Safari on mains power and the phone was a physical device. Check the power modes and cache state in the notes.",
    "A dash means a reading is unavailable, inconsistent or unsuitable for comparison.",
    "",
    table(pair, [
      ["Goal", (d) => d.result.goal],
      ["Drive result", (d) => (d.changed ? "See issues above" : d.result.headline)],
      ["Frame budget", frameBudget],
      ["Longest startup phase", (d) => d.longestPhase],
      ["Interrupted attempts", interruptedAttempts],
      ["High − Low, 1 min", (d) => difference(d, "low", "high")],
      ["10 min − 1 min on the judged setting", (d) => difference(d, d.goal.quality, "long")],
      ["Build", (d) => text(d.check.build)],
      ["Started", (d) => text(d.check.started_at)],
      ["Device notes", (d) => d.notes],
      ["Drive browser", (d) => (d.changed ? "See drives" : text(d.drive?.browser))],
      ["Renderer", (d) => (d.changed ? "See drives" : text(d.drive?.graphics))],
    ]),
    "## Paused startup",
    "",
    "Startup percentages show each phase’s share of time to first frame submission, including waits. A reload alone cannot establish a cold cache.",
    "",
    table(pair, [
      ["Startup browser", (d) => text(d.startup?.browser)],
      ["Graphics", (d) => text(d.first?.quality?.quality)],
      ["Startup viewport", (d) => viewport(d.startup?.viewport)],
      ["Drawing buffer (px)", (d) => drawingBuffer(d.first)],
      ["Navigation", (d) => text(d.startup?.navigation_type)],
      ["Page loads during check", (d) => (positiveInteger(d.check.page_loads) ? d.check.page_loads : null)],
      ["Controls ready (ms)", (d) => number(d.first?.controls_ready_ms, 0)],
      ["First frame submitted (ms)", (d) => number(d.first?.first_frame_ms, 0)],
      ["Page and modules (ms)", (d) => number(d.first?.phases_ms?.page, 0)],
      ["Build scenery (ms)", (d) => number(d.first?.phases_ms?.scenery, 0)],
      ["Prepare shaders (ms)", (d) => number(d.first?.phases_ms?.shaders, 0)],
      ["Submit scene (ms)", (d) => number(d.first?.phases_ms?.frame_render, 0)],
      ["Buffer uploads (MiB)", (d) => mib(d.first?.buffers?.upload_bytes)],
      ["Highest sampled JS heap (MiB)", (d) => d.heap.high],
      ["JS heap at frame submission (MiB)", (d) => d.heap.frame],
    ]),
    "Some browsers omit JS heap readings. Sampling only at the end of startup phases and scenery steps can miss peaks. These readings cover neither GPU nor total process memory and do not affect the drive result.",
    "",
    ...sceneryTable(pair),
    "## Timed drives",
    "",
    table(drives, [
      ["Goal", (d) => d.state],
      ...(pair.some((d) => d.changed)
        ? [
            ["Browser", (d) => text(d.run?.browser)],
            ["Renderer", (d) => text(d.run?.graphics)],
          ]
        : []),
      ["Drive viewport", (d) => viewport(d.run?.viewport)],
      ["Drawing buffer (px)", (d) => drawingBuffer(d.t)],
      ["Elapsed (s)", (d) => number(d.t?.elapsed_s)],
      ["fps", (d) => number(d.t?.fps, 2)],
      ["Median (ms)", (d) => number(d.t?.median_ms, 2)],
      ["p95 (ms)", (d) => number(d.t?.p95_ms, 2)],
      ["p99 (ms)", (d) => number(d.t?.p99_ms, 2)],
      ["Worst (ms)", (d) => number(d.t?.worst_ms, 2)],
      ["Stalls over 50 ms", (d) => number(d.t?.stalls_over_50_ms, 0)],
      [
        "Gaps ≥1 s",
        (d) => {
          const count = d.t?.gaps_at_least_1s;
          return whole(count) && count <= d.t.stalls_over_50_ms ? count : null;
        },
      ],
      ["GPU mean (ms)", (d) => d.gpu.mean],
      ["GPU coverage (%)", (d) => d.gpu.coverage],
      ["GPU estimate at start (MiB)", (d) => mib(d.t?.start_gpu_memory_bytes)],
      ["GPU estimate at end (MiB)", (d) => mib(d.t?.end_gpu_memory_bytes)],
      ["Simulated s per wall s", (d) => number(d.t?.sim_per_wall, 3)],
      ["Distance (m)", (d) => number(d.run?.drive.distance_m, 0)],
    ]),
    ...pair.flatMap((d) => d.result.notes.map((note) => `- ${d.name} · ${note}`)),
  ];
  return { markdown: lines.join("\n"), issues };
}

function main(argv) {
  const { options, paths } = splitCli(argv, []);
  if (parseOptions(options, []).help) return showHelp(USAGE);
  if (paths.length !== 2) throw new Error(USAGE);
  const report = deviceReport(...paths.map((file) => readJson(file, { maxBytes: 8 << 20 })));
  console.log(report.markdown);
  return report.issues.length ? 1 : 0;
}

if (isMain(import.meta.url)) runCliSync(() => main(process.argv.slice(2)), "device_check_report");
