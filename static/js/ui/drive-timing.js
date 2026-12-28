// Only mounted with ?stats=1. The device check shares the startup readout.
// No progress timer or extra overlay competes with the drive being measured.
import { selectInput, actionButton, copyText, h, ms as elapsed, pct } from "../common.js";
import { downloadJson } from "./export.js";

export const SCENERY_LABELS = {
  scene: "Scene setup",
  buildings: "Buildings",
  plans: "Prepare yard plans",
  walls: "Walls and roofs",
  signs: "Street signs",
  trees: "Trees",
  ground: "Leaves and mulch",
  parks: "Parks",
  furniture: "Street furniture and bridges",
  surroundings: "Distant scenery",
  shore: "Shore and landmarks",
  sky: "Birds, flags and smoke",
  roads: "Roads",
  yards: "Yards and parking",
  finish: "Finish scenery",
};

export const STARTUP_LABELS = {
  ...SCENERY_LABELS,
  page: "Page and modules",
  status: "Simulator status",
  map_load: "Load streets",
  map_setup: "Map and interface",
  graphics: "Start graphics",
  scenery: "Build scenery",
  simulation: "Vehicles and simulation",
  shaders: "Prepare shaders",
  controls: "Finish setup",
  frame_wait: "Wait for first frame",
  frame_update: "Update drive",
  frame_render: "Submit scene",
  frame_ui: "Draw instruments",
};

function timingRow(label, duration, total, showShare = false) {
  const share = total > 0 ? duration / total : 0;
  return [
    h("dt", {}, label),
    h(
      "dd",
      { style: { "--share": `${share * 100}%` } },
      elapsed(duration),
      showShare && h("span", {}, " ", share > 0 && share < 0.01 ? "<1%" : pct(share)),
    ),
  ];
}

function describeScenery({ scenery_ms, phases_ms }) {
  const total = phases_ms.scenery;
  if (!scenery_ms || !Number.isFinite(total) || total <= 0) return null;
  const parts = Object.entries(scenery_ms)
    .filter(([name, ms]) => Object.hasOwn(SCENERY_LABELS, name) && Number.isFinite(ms) && ms >= 0 && ms <= total)
    .sort((a, b) => b[1] - a[1]);
  if (!parts.length) return null;
  return h(
    "details",
    { class: "timing-scenery" },
    h("summary", {}, "Scenery breakdown"),
    h("p", {}, "Percentages show each part’s share of scenery time, including waits and parallel work."),
    h(
      "dl",
      {},
      parts.map(([name, ms]) => timingRow(SCENERY_LABELS[name], ms, total, true)),
    ),
  );
}

const mib = (bytes) => `${(bytes / 1048576).toFixed(1)}\u00a0MiB`;

export function describeStartup(timing) {
  const { buffers, programs_before_draw: before, programs_after_draw: after } = timing;
  const { heap_peak_bytes: peak, heap_peak_at: at, heap_at_frame_bytes: frame } = timing;
  const stage = typeof at === "string" && Object.hasOwn(STARTUP_LABELS, at) ? STARTUP_LABELS[at] : null;
  const heap = [];
  if (Number.isFinite(peak) && peak > 0) heap.push(`Highest reading ${mib(peak)}${stage ? ` (${stage})` : ""}`);
  if (Number.isFinite(frame) && frame > 0) heap.push(`${mib(frame)} at frame submission`);
  const inlineTime = (ms) => elapsed(ms).replace(" ", "\u00a0");
  const flags = [
    timing.backgrounded && "page hidden",
    timing.frame_source === "manual" && "stepped by hand",
    timing.paused && "started paused",
  ].filter(Boolean);
  return h(
    "details",
    { class: "timing-startup" },
    h(
      "summary",
      {},
      h("strong", {}, `Startup · First frame submitted in ${inlineTime(timing.first_frame_ms)}`),
      flags.length > 0 && ` · ${flags.join(", ")}`,
    ),
    h("p", {}, `Controls ready at ${inlineTime(timing.controls_ready_ms)}. The frame can appear on screen later.`),
    h(
      "dl",
      {},
      Object.entries(timing.phases_ms).map(([name, ms]) => timingRow(STARTUP_LABELS[name], ms, timing.first_frame_ms)),
    ),
    describeScenery(timing),
    heap.length > 0 && h("p", {}, `Sampled JS heap · ${heap.join(" · ")}.`),
    h(
      "p",
      {},
      `Shader programs · ${before} before the first draw, ${after} after.`,
      timing.precompile_completed
        ? after > before && " The shader cache grew even after precompilation finished."
        : " Shader preparation may have continued during the draw.",
    ),
    buffers &&
      h(
        "p",
        {},
        `Buffer uploads · ${mib(buffers.upload_bytes)}.`,
        buffers.calls > 0 &&
          (buffers.cpu_ms > 0
            ? ` WebGL calls took about ${buffers.cpu_ms}\u00a0ms of scene submission time.`
            : " The browser clock could not time these calls."),
      ),
  );
}

// The likely causes of the recorded stalls (render/frame-work.js spikeCause), most frequent first.
export function describeCauses(spikes) {
  const causes = Object.entries(spikes?.causes ?? {}).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  if (!causes.length) return null;
  const counted = causes.reduce((sum, [, count]) => sum + count, 0);
  const scope = counted < spikes.over_threshold ? `Likely causes of the slowest ${counted}` : "Likely causes";
  return `${scope} · ${causes.map(([cause, count]) => `${count} ${cause}`).join(", ")}`;
}

function describeRun({ requested_s, timing }) {
  const { width, height, quality, fps, median_ms, p95_ms, p99_ms, stalls_over_50_ms } = timing;
  const ms = (value) => `${value.toFixed(1)} ms`;
  const causes = describeCauses(timing.spikes);
  return h(
    "li",
    {},
    h("strong", {}, `${requested_s / 60} min · ${quality.quality} · ${width} × ${height} · ${fps.toFixed(1)} fps`),
    h("span", {}, `Median ${ms(median_ms)} · p95 ${ms(p95_ms)} · p99 ${ms(p99_ms)}`),
    h("span", {}, `Stalls over 50 ms · ${stalls_over_50_ms}`),
    causes && h("span", {}, causes),
  );
}

export function driveTiming({ readout, context, paused, start, notify }) {
  const results = new Map();
  const device = () => ({
    browser: navigator.userAgent,
    viewport: { width: innerWidth, height: innerHeight, pixel_ratio: devicePixelRatio },
    ...context(),
  });
  const payload = () => ({
    format: "openstreetdrive-timing/1",
    startup: readout.startup ? { ...readout.startup, notes: notes.value.trim() } : null,
    runs: [...results.values()],
  });
  const duration = selectInput({ "aria-label": "Drive timing duration" }, [
    ["60", "1 minute"],
    ["600", "10 minutes"],
  ]);
  const notes = h("input", {
    type: "text",
    maxlength: 240,
    autocomplete: "off",
    placeholder: "Device, power mode and route",
    "aria-label": "Device, power mode and route",
  });
  const overlay = h("input", { type: "checkbox", checked: readout.visible });
  overlay.addEventListener("change", () => readout.setVisible(overlay.checked));
  const status = h("p", { role: "status" });
  const list = h("ul");
  const startup = h("div", { hidden: true });
  const output = h(
    "div",
    { class: "timing-output", hidden: true, "data-search-skip": "" },
    h("p", {}, "Save these results before leaving. Nothing is uploaded."),
    list,
    h(
      "div",
      { class: "timing-actions" },
      actionButton("Save JSON", () => downloadJson("openstreetdrive-timing.json", payload())),
      actionButton("Copy JSON", async () => {
        status.textContent = (await copyText(JSON.stringify(payload(), null, 2)))
          ? "Timing results copied."
          : "Clipboard unavailable. Use Save JSON.";
      }),
    ),
  );
  let controller;
  const button = h("button", { type: "button", class: "toggle" }, "Start timing");
  button.addEventListener("click", async () => {
    if (controller) {
      controller.abort();
      return;
    }
    if (paused()) {
      status.textContent = "Return to live driving and resume before starting a run.";
      return;
    }
    const seconds = Number(duration.value);
    const visible = readout.visible;
    controller = new AbortController();
    duration.disabled = notes.disabled = overlay.disabled = true;
    button.textContent = "Cancel timing";
    status.textContent = "Timing the drive. Keep this tab visible and leave the camera and settings unchanged.";
    try {
      readout.setVisible(false);
      start();
      const record = {
        requested_s: seconds,
        started_at: new Date().toISOString(),
        notes: notes.value.trim(),
        ...device(),
        timing: await readout.measureDrive(seconds, { signal: controller.signal }),
      };
      results.set(seconds, record);
      list.replaceChildren(...[...results.values()].map(describeRun));
      output.hidden = false;
      status.textContent = "Timing complete.";
      notify("Drive timing complete · Settings → Graphics");
    } catch (error) {
      status.textContent = controller.signal.aborted ? "Timing cancelled." : error.message;
      if (!controller.signal.aborted) notify("Drive timing stopped · Settings → Graphics");
    } finally {
      controller = null;
      readout.setVisible(visible);
      overlay.checked = visible;
      button.textContent = "Start timing";
      duration.disabled = notes.disabled = overlay.disabled = false;
    }
  });
  const element = h(
    "section",
    { class: "drive-timing", "aria-label": "Drive timing" },
    h("h3", { class: "settings-section-heading" }, "Drive timing"),
    startup,
    h("label", {}, overlay, "Show live frame statistics"),
    h(
      "p",
      {},
      "Warm up before timing a drive. Timing hides the readout. Pausing, switching views or locking the screen stops the run. On phones, try Keep the screen awake in Driving.",
    ),
    notes,
    h("div", { class: "timing-actions" }, duration, button),
    status,
    output,
  );
  return {
    element,
    startupUnavailable() {
      startup.textContent = "Startup timing unavailable. Reload to measure the first frame.";
      startup.hidden = false;
    },
    showStartup(timing) {
      readout.startup = {
        started_at: Number.isFinite(performance.timeOrigin) ? new Date(performance.timeOrigin).toISOString() : null,
        navigation_type: performance.getEntriesByType?.("navigation")[0]?.type ?? null,
        ...device(),
        timing,
      };
      startup.replaceChildren(describeStartup(timing));
      startup.hidden = output.hidden = false;
    },
  };
}
