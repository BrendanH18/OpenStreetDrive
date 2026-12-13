// Only mounted with ?stats=1. The renderer records startup and timed drives.
// No progress timer or extra overlay competes with the drive being measured.
import { copyText, h, ms as elapsed } from "../common.js";
import { downloadJson } from "./export.js";

function describeStartup(timing) {
  const labels = {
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
  const { buffers, programs_before_draw, programs_after_draw } = timing;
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
      h("strong", {}, `Startup · ${elapsed(timing.first_frame_ms)} to first frame`),
      flags.length > 0 && ` · ${flags.join(", ")}`,
    ),
    h(
      "p",
      {},
      `Controls ready at ${elapsed(timing.controls_ready_ms)}. Timing ends when the app submits the scene and instruments for display.`,
    ),
    h(
      "dl",
      {},
      Object.entries(timing.phases_ms).map(([name, duration]) => [
        h("dt", {}, labels[name]),
        h("dd", { style: { "--share": `${(duration / (timing.first_frame_ms || 1)) * 100}%` } }, elapsed(duration)),
      ]),
    ),
    h("p", {}, `Shader programs · ${programs_before_draw} before the draw, ${programs_after_draw} after.`),
    !timing.precompile_completed && h("p", {}, "Shader preparation may have continued during the draw."),
    buffers &&
      h(
        "p",
        {},
        `Buffer uploads · ${(buffers.upload_bytes / 1048576).toFixed(1)} MiB. Calls took ${elapsed(buffers.cpu_ms)} of the scene submission time.`,
      ),
  );
}

function describeRun({ requested_s, timing }) {
  const { width, height, quality, fps, median_ms, p95_ms, p99_ms, stalls_over_50_ms } = timing;
  const ms = (value) => `${value.toFixed(1)} ms`;
  return h(
    "li",
    {},
    h("strong", {}, `${requested_s / 60} min · ${quality.quality} · ${width} × ${height} · ${fps.toFixed(1)} fps`),
    h("span", {}, `Median ${ms(median_ms)} · p95 ${ms(p95_ms)} · p99 ${ms(p99_ms)}`),
    h("span", {}, `Stalls over 50 ms · ${stalls_over_50_ms}`),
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
  const duration = h(
    "select",
    { "aria-label": "Drive timing duration" },
    h("option", { value: "60" }, "1 minute"),
    h("option", { value: "600" }, "10 minutes"),
  );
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
    h("p", {}, "Save startup and the latest run of each length before leaving. Nothing is uploaded."),
    list,
    h(
      "div",
      { class: "timing-actions" },
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          onclick: () => downloadJson("openstreetdrive-timing.json", payload()),
        },
        "Save JSON",
      ),
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          onclick: async () => {
            status.textContent = (await copyText(JSON.stringify(payload(), null, 2)))
              ? "Timing results copied."
              : "Clipboard unavailable. Use Save JSON.";
          },
        },
        "Copy JSON",
      ),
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
      notify("Drive timing complete · Settings → World");
    } catch (error) {
      status.textContent = controller.signal.aborted ? "Timing cancelled." : error.message;
      if (!controller.signal.aborted) notify("Drive timing stopped · Settings → World");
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
      "Warm up before timing a drive. Timing hides the readout. Pausing, switching views or locking the screen stops the run. On phones, try Keep the screen awake in Controls.",
    ),
    notes,
    h("div", { class: "timing-actions" }, duration, button),
    status,
    output,
  );
  return {
    element,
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
