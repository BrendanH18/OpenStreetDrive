// Only mounted with ?stats=1. FrameStats owns the clock and all samples.
// No progress timer or extra overlay competes with the drive being measured.
import { copyText, h } from "../common.js";
import { downloadJson } from "./export.js";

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

export function driveTiming({ readout, context, start, notify }) {
  const results = new Map();
  const payload = () => ({ format: "openstreetdrive-timing/1", runs: [...results.values()] });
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
  const output = h(
    "div",
    { class: "timing-output", hidden: true, "data-search-skip": "" },
    h("p", {}, "Latest completed run of each length. Save before leaving this page."),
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
    const info = context();
    if (!info) {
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
        browser: navigator.userAgent,
        viewport: { width: innerWidth, height: innerHeight, pixel_ratio: devicePixelRatio },
        ...info,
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
  return h(
    "section",
    { class: "drive-timing", "aria-label": "Drive timing" },
    h("h3", { class: "settings-section-heading" }, "Drive timing"),
    h("label", {}, overlay, "Show live frame statistics"),
    h(
      "p",
      {},
      "Warm up first. Timing hides the readout. Pausing, switching views or locking the screen stops the run. On phones, try Keep the screen awake in Controls.",
    ),
    notes,
    h("div", { class: "timing-actions" }, duration, button),
    status,
    output,
  );
}
