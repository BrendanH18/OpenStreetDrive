// Photo mode: freeze the world, hide the HUD, frame the car with the free or cinematic camera, choose the
// lens, the light and the look, and save the rendered frame. The picture steps back to leave room for the
// controls beside it, so nothing lies over what is being framed, with its crop, border and stamp shown as
// they will be saved. Only the WebGL canvas is captured, so the controls never appear in the photo.
//
// Saving can wait on a self-timer, render at twice the screen's resolution, crop to the selected
// guide and stamp the place and time in a corner. The car can be hidden, the time of day
// jumps to dawn, noon, golden hour, dusk or night, the session's last photos stay in a strip to save
// again, and where the browser can share files a Share button sends the photo. The last look is
// remembered for next time.

import { selectInput, actionButton, h } from "../common.js";
import { TIME_PRESETS, formatClock } from "../sim/world-clock.js";
import { CAPTION_MAX, captionLetters, fitCaptionInput, limitCaption } from "./caption-text.js";
import { driveIcon } from "./drive-icons.js";
import { downloadBlob } from "./export.js";
import { PhotoEncoder } from "./photo-encoder.js";
import { paintSheet } from "./photo-sheet.js";
import { preference } from "./preferences.js";
import { t } from "./strings.js";
import { clockPreference, formatClockIn } from "./units.js";

export const LOOK_RANGES = {
  exposure: { min: -2, max: 2, step: 0.1, label: "Exposure", unit: " EV" },
  contrast: { min: -0.3, max: 0.3, step: 0.02, label: "Contrast" },
  saturation: { min: -0.6, max: 0.6, step: 0.02, label: "Saturation" },
  vignette: { min: -0.3, max: 0.6, step: 0.02, label: "Vignette" },
};

// One-press looks. Each sets all four grades; contrast, saturation and vignette need High or Ultra
// graphics (the post-processing pass), exposure works everywhere.
export const LOOK_PRESETS = Object.freeze({
  natural: { label: "Natural", look: { exposure: 0, contrast: 0, saturation: 0, vignette: 0 } },
  vivid: { label: "Vivid", look: { exposure: 0.2, contrast: 0.12, saturation: 0.3, vignette: 0.08 } },
  moody: { label: "Moody", look: { exposure: -0.5, contrast: 0.2, saturation: -0.25, vignette: 0.35 } },
  muted: { label: "Muted", look: { exposure: 0.1, contrast: -0.12, saturation: -0.6, vignette: 0.2 } },
  faded: { label: "Faded", look: { exposure: 0.3, contrast: -0.24, saturation: -0.2, vignette: -0.1 } },
});

// Which preset a look matches, or null for a custom grade.
export function matchPreset(look) {
  for (const [name, preset] of Object.entries(LOOK_PRESETS))
    if (Object.entries(preset.look).every(([key, value]) => Math.abs(clampLook(key, look?.[key]) - value) < 1e-6))
      return name;
  return null;
}

// Composition guides drawn over the frame (only the canvas is captured, so they never show in the
// photo). Crop guides shade the area outside the selected aspect ratio.
export const GUIDES = Object.freeze({
  none: "No guides",
  thirds: "Rule of thirds",
  phi: "Golden ratio",
  centre: "Centre cross",
  square: "Square crop",
  portrait: "4:5 crop",
  cinema: "2.39:1 crop",
  landscape: "16:9 crop",
  vertical: "9:16 crop",
});
// The aspect ratios (width / height) of the crop guides.
export const CROPS = Object.freeze({ square: 1, portrait: 4 / 5, cinema: 2.39, landscape: 16 / 9, vertical: 9 / 16 });

// The part of a `width` × `height` frame a guide keeps: the largest centred box of its aspect
// ratio, or the whole frame for a guide that is not a crop. Whole pixels.
export function cropRect(width, height, guide) {
  const w = Math.max(1, Math.round(width)),
    hgt = Math.max(1, Math.round(height));
  const ratio = CROPS[guide];
  if (!ratio) return { x: 0, y: 0, width: w, height: hgt };
  let cw = w,
    ch = Math.round(w / ratio);
  if (ch > hgt) {
    ch = hgt;
    cw = Math.round(hgt * ratio);
  }
  return { x: Math.floor((w - cw) / 2), y: Math.floor((hgt - ch) / 2), width: cw, height: ch };
}

// The self-timer's choices (seconds) and the save sizes (times the screen's resolution).
export const TIMERS = Object.freeze([0, 3, 10]);
export const SAVE_SCALES = Object.freeze([1, 2]);
// The largest drawing buffer a 2× save asks for (most GPUs allow 8192 or more).
export const MAX_SAVE_PX = 8192;
export function saveScale(scale, width, height) {
  if (!SAVE_SCALES.includes(scale) || scale === 1) return 1;
  return Math.floor(Math.max(width, height) * scale) <= MAX_SAVE_PX ? scale : 1;
}

// Three floors the dimensions after scaling the pixel ratio. Doubling the rounded
// live canvas instead can undercount a pixel, even at the 8192 px limit.
function captureBuffer({ renderer, rendererSize }, requested) {
  const ratio = renderer.getPixelRatio?.() ?? 1;
  const size = renderer.getSize?.(rendererSize);
  const width = size ? size.x * ratio : renderer.domElement.width;
  const height = size ? size.y * ratio : renderer.domElement.height;
  const scale = saveScale(requested, width, height);
  return { ratio, scale, width: Math.floor(width * scale), height: Math.floor(height * scale) };
}
// The time-of-day jumps.
export const TIME_JUMPS = Object.freeze([
  ["dawn", "Dawn"],
  ["noon", "Noon"],
  ["golden", "Golden hour"],
  ["dusk", "Dusk"],
  ["night", "Night"],
]);
// Keys photo mode takes while the view (not a control) has focus.
export const PHOTO_KEYS = Object.freeze([" ", "h", "g", "[", "]", ",", ".", "r"]);
export const GALLERY_SIZE = 6;
export { CAPTION_MAX };

// The caption stamped on a photo: the driver's own words (when given), the place and the local time
// in the chosen clock ("24" or "12", ui/units.js).
export const stampText = (place, hour, caption = "", clockStyle = "24") =>
  [
    limitCaption(
      String(caption || "")
        .replace(/\s+/g, " ")
        .trim(),
    ),
    String(place || "").trim(),
    Number.isFinite(hour) ? (clockStyle === "12" ? formatClockIn(hour, "12") : formatClock(hour)) : "",
  ]
    .filter(Boolean)
    .join(" · ");

// Match the preview's word wrapping on narrow crops. A word wider than the picture
// (including an unspaced caption) can break only between whole characters.
export function stampLines(g, text, room) {
  const fits = (line) => g.measureText(line).width <= room;
  if (fits(text)) return [text];
  const lines = [];
  let line = "";
  for (let word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    while (word && !fits(word)) {
      let part = "";
      for (const letter of captionLetters(word)) {
        if (part && !fits(part + letter)) break;
        part += letter;
      }
      lines.push(part);
      word = word.slice(part.length);
    }
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

// The file types a photo can be saved as. PNG is exact; JPEG and WebP are much smaller.
export const PHOTO_FORMATS = Object.freeze({
  png: { label: "PNG (exact)", type: "image/png", quality: undefined },
  jpeg: { label: "JPEG (smaller)", type: "image/jpeg", quality: 0.92 },
  webp: { label: "WebP (smallest)", type: "image/webp", quality: 0.9 },
});
export const photoFormat = (name) => PHOTO_FORMATS[name] ?? PHOTO_FORMATS.png;

// A border round the saved photo, as a share of its shorter side, and its colour.
// A print has a deeper foot, where the place, the time and the lens are written.
export const PHOTO_FRAMES = Object.freeze({
  none: { label: "No border", share: 0, colour: "" },
  white: { label: "White border", share: 0.035, colour: "#ffffff" },
  black: { label: "Black border", share: 0.035, colour: "#000000" },
  print: { label: "Print, signed below", share: 0.045, foot: 0.085, colour: "#f6f4ef", ink: "#20262c" },
});
export function frameWidth(width, height, frame) {
  const share = PHOTO_FRAMES[frame]?.share ?? 0;
  return share ? Math.max(2, Math.round(Math.min(width, height) * share)) : 0;
}
// What a frame adds below the border at the foot of the picture.
export const frameFoot = (width, height, frame) =>
  Math.round(Math.min(width, height) * (PHOTO_FRAMES[frame]?.foot ?? 0));

// The corners a stamp can sit in.
export const STAMP_CORNERS = Object.freeze({
  "bottom-left": "Bottom left",
  "bottom-right": "Bottom right",
  "top-left": "Top left",
  "top-right": "Top right",
});
const stampSize = (height) => Math.max(12, Math.round(height * 0.028));
// Where the stamp's text is anchored in a `width` × `height` photo: { x, y, align, baseline }.
export function stampAnchor(width, height, size, corner = "bottom-left", inset = 0) {
  const [vertical, horizontal] = (Object.hasOwn(STAMP_CORNERS, corner) ? corner : "bottom-left").split("-");
  const pad = inset + size;
  return {
    x: horizontal === "right" ? width - pad : pad,
    y: vertical === "top" ? inset + size * 0.8 : height - inset - size * 0.8,
    align: horizontal,
    baseline: vertical,
  };
}

// The size a photo will be saved at: the screen's canvas times the save scale, cropped to the guide,
// plus a border. `megapixels` is rounded to a tenth.
export function outputSize(width, height, { scale = 1, guide = "none", crop = false, frame = "none" } = {}) {
  const k = saveScale(scale, width, height);
  const area = cropRect(width * k, height * k, crop ? guide : "none");
  const border = frameWidth(area.width, area.height, frame);
  const w = area.width + border * 2,
    hgt = area.height + border * 2 + frameFoot(area.width, area.height, frame);
  return { width: w, height: hgt, megapixels: Math.round((w * hgt) / 1e5) / 10 };
}

// "1.2 MB" or "840 KB" for a saved file.
export function fileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  return bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

// The photo field of view: 0 keeps the camera's own, otherwise degrees.
export const FOV_RANGE = Object.freeze({ min: 10, max: 100, step: 1 });
// The lenses offered, by their focal length on 35 mm film: a wide one, the street as the eye sees it, a
// portrait lens and a long one. The field of view is up and down the frame, which is 24 mm tall.
export const FOCAL_LENGTHS = Object.freeze([24, 35, 50, 85, 135]);
export const fovOf = (millimetres) => clampFov((Math.atan(12 / millimetres) * 360) / Math.PI);
export const focalOf = (fov) => {
  const named = FOCAL_LENGTHS.find((mm) => fovOf(mm) === fov);
  return named ?? Math.round(12 / Math.tan((fov * Math.PI) / 360));
};
// How open the lens is: 0 keeps everything sharp, and the lower the number the less is in focus.
export const F_STOPS = Object.freeze([0, 5.6, 2.8, 1.4]);
// The focus slider's ends, in metres. Its steps are even in ratio, as a lens's are.
export const FOCUS_RANGE = Object.freeze({ min: 1, max: 200, steps: 100 });
export const focusAt = (step) =>
  FOCUS_RANGE.min * (FOCUS_RANGE.max / FOCUS_RANGE.min) ** Math.min(1, Math.max(0, step / FOCUS_RANGE.steps));
export const focusStep = (metres) =>
  Math.round(
    (Math.log(Math.min(FOCUS_RANGE.max, Math.max(FOCUS_RANGE.min, metres)) / FOCUS_RANGE.min) /
      Math.log(FOCUS_RANGE.max / FOCUS_RANGE.min)) *
      FOCUS_RANGE.steps,
  );
export const focusText = (metres) =>
  metres >= FOCUS_RANGE.max * 0.98 ? "Far away" : `${metres < 10 ? metres.toFixed(1) : Math.round(metres)} m`;

// Where the picture goes in a window: `width` × `height` (the window, which the canvas fills) scaled about
// its top left corner by `k` and moved by [x, y], so the part that will be saved, border and all, sits in the
// middle of `box`, the room the controls leave. `area`, `edge` and `foot` are that part on screen.
export function framePicture(width, height, box, { guide = "none", crop = false, frame = "none", margin = 0 } = {}) {
  const area = cropRect(width, height, crop ? guide : "none");
  const edge = frameWidth(area.width, area.height, frame),
    foot = frameFoot(area.width, area.height, frame);
  const room = [Math.max(1, box.width - 2 * margin), Math.max(1, box.height - 2 * margin)];
  const k = Math.min(1, room[0] / (area.width + 2 * edge), room[1] / (area.height + 2 * edge + foot));
  const left = box.x + (box.width - (area.width + 2 * edge) * k) / 2 + edge * k,
    top = box.y + (box.height - (area.height + 2 * edge + foot) * k) / 2 + edge * k;
  return {
    k,
    x: left - area.x * k,
    y: top - area.y * k,
    area: { x: left, y: top, width: area.width * k, height: area.height * k },
    edge: edge * k,
    foot: foot * k,
  };
}

const GROUPS = Object.freeze([
  ["camera", "Camera"],
  ["lens", "Lens"],
  ["light", "Light"],
  ["look", "Look"],
  ["frame", "Frame"],
  ["save", "Save"],
  ["keys", "Keys"],
]);
const KEYS = Object.freeze([
  ["Space", "Save"],
  ["H", "Hide the controls"],
  ["Arrows", "Turn the camera"],
  ["+ −", "Nearer, further"],
  ["G", "Guides"],
  ["[ ]", "Looks"],
  [", .", "A quarter hour"],
  ["R", "Reset the look"],
]);
const TAP_PX = 6; // a press that moves less than this picks the focus; more turns the camera
export function clampFov(value) {
  const v = Number(value);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.min(FOV_RANGE.max, Math.max(FOV_RANGE.min, Math.round(v)));
}

export function clampLook(key, value) {
  const range = LOOK_RANGES[key];
  const v = Number(value);
  if (!range || !Number.isFinite(v)) return 0;
  return Math.min(range.max, Math.max(range.min, v));
}

// "jev-kitsilano-vancouver-2026-10-07-1930.png": a readable, sortable, filesystem-safe name.
export function photoFilename(place, date = new Date(), extension = "png") {
  const ext = /^[a-z0-9]{2,5}$/.test(extension) ? extension : "png";
  const slug =
    String(place || "drive")
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)
      .replace(/-+$/, "") || "drive";
  if (!Number.isFinite(date.getTime())) return `jev-${slug}.${ext}`;
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `jev-${slug}-${stamp}.${ext}`;
}

const canShareFiles = () =>
  typeof navigator !== "undefined" &&
  typeof navigator.share === "function" &&
  typeof navigator.canShare === "function" &&
  typeof globalThis.File === "function";

const canCopyImages = () =>
  typeof navigator !== "undefined" &&
  typeof navigator.clipboard?.write === "function" &&
  typeof globalThis.ClipboardItem === "function";

export class PhotoMode {
  constructor({
    view,
    place,
    mapCredits = [],
    getHour,
    setHour,
    getWeather,
    setWeather,
    onEnter,
    onExit,
    orbit,
    zoom,
    setCarVisible = null,
    onShutter = null,
    lens = null,
    subject = null,
  }) {
    Object.assign(this, {
      view,
      place,
      mapCredits,
      getHour,
      setHour,
      getWeather,
      setWeather,
      onEnter,
      onExit,
      orbit,
      zoom,
      setCarVisible,
      onShutter,
      lens, // render/photo-lens.js, or null where the view has none
      subject, // where the car is, in the scene
    });
    this.lookPreference = preference("photo-look", null, undefined, { valid: () => true });
    this.gallery = [];
    this.encoder = new PhotoEncoder();
    this.timer = null;
    this.active = false;
    this.session = 0;
    this.inputs = {};
    const sliders = Object.entries(LOOK_RANGES).map(([key, range]) => {
      const output = h("output", { class: "photo-value" }, this.describe(key, 0));
      const input = h("input", {
        type: "range",
        min: range.min,
        max: range.max,
        step: range.step,
        value: 0,
        "aria-label": range.label,
        oninput: (ev) => {
          const value = clampLook(key, ev.target.value);
          this.view.setLook({ [key]: value });
          this.updateLookLabel(key, value);
          this.showPreset();
        },
      });
      this.inputs[key] = { input, output };
      return h("label", { class: "photo-slider" }, h("span", { class: "label" }, range.label), input, output);
    });
    this.timeOutput = h("output", { class: "photo-value" }, "");
    this.timeInput = h("input", {
      type: "range",
      min: 0,
      max: 23.75,
      step: 0.25,
      value: 12,
      "aria-label": "Time of day",
      oninput: (ev) => {
        this.setHour(String(ev.target.value));
        this.updateTimeLabel(Number(ev.target.value));
        this.changed();
      },
    });
    this.weather = setWeather
      ? selectInput(
          {
            "aria-label": "Weather",
            onchange: (ev) => {
              this.setWeather(ev.target.value);
              this.changed();
            },
          },
          Object.entries({ dry: "Dry", rain: "Rain", fog: "Fog", snow: "Snow" }),
        )
      : null;
    this.grid = h("div", { class: "photo-grid", "aria-hidden": "true", hidden: true });
    // (an earlier version saved only whether the thirds grid was on)
    const legacyGrid = preference("photo-grid", false);
    this.guidePreference = preference("photo-guide", legacyGrid.read() ? "thirds" : "none", undefined, {
      valid: (value) => Object.hasOwn(GUIDES, value),
    });
    this.guide = selectInput(
      {
        "aria-label": "Composition guide",
        onchange: (ev) => this.setGuide(ev.target.value),
      },
      Object.entries(GUIDES),
    );
    this.guide.value = this.guidePreference.read();
    this.presetButtons = Object.entries(LOOK_PRESETS).map(([name, preset]) =>
      actionButton(preset.label, () => this.applyPreset(name), {
        class: "chip-button",
        "data-photo-preset": name,
        "aria-pressed": "false",
      }),
    );
    this.fovOutput = h("output", { class: "photo-value" }, "Auto");
    this.fovInput = h("input", {
      type: "range",
      min: 0,
      max: FOV_RANGE.max,
      step: FOV_RANGE.step,
      value: 0,
      "aria-label": "Field of view",
      "aria-valuetext": "Automatic",
      oninput: (ev) => this.setFov(ev.target.value),
    });
    this.focalButtons = [0, ...FOCAL_LENGTHS].map((mm) =>
      actionButton(mm ? String(mm) : "Auto", () => this.setFov(mm ? fovOf(mm) : 0), {
        "data-photo-focal": String(mm),
        "aria-pressed": String(!mm),
        "aria-label": mm ? `${mm} mm lens` : "The camera's own lens",
      }),
    );
    this.stopButtons = F_STOPS.map((stop) =>
      actionButton(stop ? `f/${stop}` : "All sharp", () => this.setStop(stop), {
        "data-photo-stop": String(stop),
        "aria-pressed": String(!stop),
        "aria-label": stop ? `Aperture f/${stop}` : "Everything in focus",
      }),
    );
    this.focusOutput = h("output", { class: "photo-value" }, "");
    this.focusInput = h("input", {
      type: "range",
      min: 0,
      max: FOCUS_RANGE.steps,
      step: 1,
      value: focusStep(8),
      "aria-label": "Focus distance",
      oninput: (ev) => this.focusOn(focusAt(Number(ev.target.value))),
    });
    this.focusCar = actionButton("The car", () => this.focusOn("car"), {
      class: "chip-button",
      "aria-pressed": "true",
    });
    this.cameraButtons = ["orbit", "cinematic", "chase", "driver", "hood"].map((mode) =>
      actionButton(
        { orbit: "Free", cinematic: "Cinematic", chase: "Chase", driver: "Driver", hood: "Hood" }[mode],
        () => this.setCamera(mode),
        { class: "chip-button", "data-photo-camera": mode, "aria-pressed": "false" },
      ),
    );
    this.status = h("p", { class: "photo-status", role: "status", "aria-live": "polite" });
    const savedOptions = preference("photo-options", {}, undefined, { valid: (v) => v && typeof v === "object" });
    this.optionsPreference = savedOptions;
    const options = savedOptions.read();
    this.timerSelect = selectInput(
      { "aria-label": "Self-timer", onchange: () => this.saveOptions() },
      TIMERS.map((s) => [s, s ? `${s} s timer` : "No timer"]),
      TIMERS.includes(options.timer) ? options.timer : 0,
    );
    this.scaleSelect = selectInput(
      { "aria-label": "Photo size", onchange: () => this.saveOptions() },
      SAVE_SCALES.map((s) => [s, s === 1 ? "Screen size" : `${s}× size`]),
      SAVE_SCALES.includes(options.scale) ? options.scale : 1,
    );
    this.cropCheck = h("input", { type: "checkbox", checked: !!options.crop, onchange: () => this.saveOptions() });
    this.stampCheck = h("input", { type: "checkbox", checked: !!options.stamp, onchange: () => this.saveOptions() });
    const choice = (label, table, value) =>
      selectInput(
        { "aria-label": label, onchange: () => this.saveOptions() },
        Object.entries(table).map(([name, item]) => [name, item.label ?? item]),
        Object.hasOwn(table, value) ? value : Object.keys(table)[0],
      );
    this.formatSelect = choice("File type", PHOTO_FORMATS, options.format);
    this.frameSelect = choice("Border", PHOTO_FRAMES, options.frame);
    this.cornerSelect = choice("Stamp corner", STAMP_CORNERS, options.corner);
    let caption = typeof options.caption === "string" ? limitCaption(options.caption) : "";
    const editCaption = ({ target, isComposing }) => {
      if (isComposing) return;
      fitCaptionInput(target, caption);
      if (target.value === caption) return;
      caption = target.value;
      this.saveOptions();
    };
    this.captionInput = h("input", {
      type: "text",
      class: "photo-caption",
      placeholder: `Caption (${CAPTION_MAX} characters)`,
      "aria-label": "Caption for the stamp",
      "aria-description": `Up to ${CAPTION_MAX} characters`,
      value: caption,
      "data-local-keys": "",
      oninput: editCaption,
      oncompositionend: editCaption,
    });
    this.sizeNote = h("p", { class: "photo-status photo-size" });
    this.clearGallery = actionButton("Clear photos", () => this.emptyGallery(), { class: "chip-button", hidden: true });
    this.sheetButton = actionButton("Contact sheet", () => this.openSheet(), {
      class: "chip-button",
      "aria-haspopup": "dialog",
      hidden: true,
    });
    this.carCheck = h("input", {
      type: "checkbox",
      checked: true,
      onchange: (ev) => this.showCar(ev.target.checked),
    });
    this.timeButtons = TIME_JUMPS.map(([name, label]) =>
      actionButton(label, () => this.jumpTime(name), { class: "chip-button", "data-photo-time": name }),
    );
    this.galleryEl = h("div", {
      class: "photo-gallery",
      role: "list",
      "aria-label": "Photos this session",
      hidden: true,
    });
    const slider = (name, input, output) =>
      h("label", { class: "photo-slider" }, h("span", { class: "label" }, name), input, output);
    const row = (label, ...parts) => h("div", { class: "photo-row", role: "group", "aria-label": label }, parts);
    const choose = (label, buttons) => h("div", { class: "segmented", role: "group", "aria-label": label }, buttons);
    const field = (label, control) =>
      h("label", { class: "photo-field" }, h("span", { class: "label" }, label), control);
    const check = (box, text) => h("label", { class: "check" }, box, ` ${text}`);
    this.copyButton = actionButton("Copy", () => this.copy(), { class: "button quiet", hidden: !canCopyImages() });
    this.shareButton = actionButton("Share", () => this.share(), { class: "button quiet", hidden: !canShareFiles() });
    this.captureButton = actionButton("Save photo", () => this.capture(), {
      class: "button primary photo-capture",
      "aria-keyshortcuts": "Space",
    });
    this.hint = h("p", { class: "photo-status photo-hint" });
    const parts = {
      camera: [
        h("div", { class: "segmented", role: "group", "aria-label": "Photo camera" }, this.cameraButtons),
        check(this.carCheck, "Show the car"),
        this.hint,
      ],
      lens: [
        row(
          "Focal length and exposure",
          choose("Focal length, millimetres", this.focalButtons),
          slider("Zoom", this.fovInput, this.fovOutput),
          slider("Exposure", this.inputs.exposure.input, this.inputs.exposure.output),
        ),
        this.lens &&
          row(
            "Focus",
            choose("Aperture", this.stopButtons),
            h("div", { class: "photo-focus" }, slider("Focus", this.focusInput, this.focusOutput), this.focusCar),
          ),
      ],
      light: [
        h("div", { class: "photo-times", role: "group", "aria-label": "Time of day" }, this.timeButtons),
        slider("Time of day", this.timeInput, this.timeOutput),
        this.weather && field("Weather", this.weather),
        actionButton("Reset conditions", () => this.resetConditions()),
      ],
      look: [
        h("div", { class: "photo-presets", role: "group", "aria-label": "Look presets" }, this.presetButtons),
        sliders.slice(1),
        actionButton("Reset look", () => this.resetLook()),
      ],
      frame: [
        field("Guides", this.guide),
        (this.cropPart = check(this.cropCheck, "Crop to guide")),
        field("Border", this.frameSelect),
        check(this.stampCheck, "Stamp place and time"),
        (this.cornerPart = field("Corner", this.cornerSelect)),
        this.captionInput,
      ],
      save: [
        field("Timer", this.timerSelect),
        field("Size", this.scaleSelect),
        field("File", this.formatSelect),
        this.sizeNote,
      ],
      keys: [
        h(
          "dl",
          { class: "photo-keys" },
          KEYS.map(([key, does]) => h("div", {}, h("dt", {}, h("kbd", {}, key)), h("dd", {}, does))),
        ),
      ],
    };
    this.groups = GROUPS.map(([id, label]) => ({
      id,
      tab: actionButton(label, () => this.showGroup(id), {
        role: "tab",
        id: `photo-tab-${id}`,
        "aria-controls": `photo-group-${id}`,
      }),
      body: h(
        "div",
        { class: "photo-group", role: "tabpanel", id: `photo-group-${id}`, "aria-labelledby": `photo-tab-${id}` },
        parts[id],
      ),
    }));
    this.panel = h(
      "section",
      {
        id: "photo-panel",
        class: "photo-panel",
        tabindex: "-1",
        "aria-label": "Photo mode",
        hidden: true,
        onkeydown: (ev) => {
          if (ev.key === "Escape" && !ev.isComposing) {
            ev.preventDefault();
            ev.stopPropagation();
            this.exit();
          }
        },
      },
      h(
        "div",
        { class: "photo-top" },
        h(
          "button",
          { type: "button", class: "button quiet photo-done", onclick: () => this.exit() },
          driveIcon("back"),
          h("span", {}, "Done"),
        ),
        h(
          "div",
          { class: "tab-strip", role: "tablist", "aria-label": "Photo controls", onkeydown: (ev) => this.moveTab(ev) },
          this.groups.map(({ tab }) => tab),
        ),
        actionButton("Hide", () => this.collapse(true), {
          class: "button quiet photo-hide",
          "aria-label": "Hide photo controls",
          "aria-keyshortcuts": "H",
          "data-tip": "Hide photo controls",
        }),
      ),
      h(
        "div",
        { class: "photo-body" },
        h(
          "div",
          { class: "photo-shots" },
          this.status,
          this.galleryEl,
          h("div", { class: "photo-gallery-actions" }, this.sheetButton, this.clearGallery),
        ),
        h(
          "div",
          { class: "photo-groups" },
          this.groups.map(({ body }) => body),
        ),
        h("div", { class: "photo-actions" }, this.copyButton, this.shareButton, this.captureButton),
      ),
    );
    this.showGroup("camera");
    this.reveal = actionButton("Show photo controls", () => this.collapse(false), {
      class: "button photo-reveal",
      hidden: true,
    });
    // The crop, the border and the stamp as they will be saved, over the picture.
    this.stampView = h("span", { class: "photo-stamp" });
    this.footView = h("span", { class: "photo-foot" }, h("b", {}), h("span", {}));
    this.mount = h("div", { class: "photo-mount", "aria-hidden": "true", hidden: true }, this.stampView, this.footView);
    this.spot = h("div", { class: "photo-spot", "aria-hidden": "true", hidden: true });
    this.sizes = globalThis.ResizeObserver && new ResizeObserver(() => this.layOut());
    document.body.append(this.mount, this.grid, this.spot, this.panel, this.reveal);
  }

  describe(key, value) {
    const range = LOOK_RANGES[key];
    const shown = key === "exposure" ? value.toFixed(1) : Math.round(value * 100);
    return `${value > 0 ? "+" : ""}${shown}${range.unit || ""}`;
  }

  toggle() {
    return this.active ? this.exit() : this.enter();
  }

  enter() {
    if (this.active) return;
    this.active = true;
    this.session++;
    this.encoder.open();
    this.status.textContent = "";
    this.previousLook = { ...this.view.look };
    this.returnFocus = document.activeElement;
    this.previousCamera = this.view.mode;
    this.previousHour = this.getHour();
    this.previousWeather = this.getWeather?.();
    this.onEnter?.();
    // (the stamp's time reads in the clock chosen in Settings, which may have changed since)
    this.clockStyle = clockPreference().read();
    document.body.classList.add("photo-mode");
    this.panel.hidden = false;
    this.syncConditions();
    this.collapse(false);
    this.setGuide(this.guide.value);
    this.setFov(0);
    this.setStop(0);
    this.focusOn("car");
    this.watch();
    // (the look from the last photo session, if one was kept)
    const remembered = this.lookPreference.read();
    const look =
      remembered && typeof remembered === "object"
        ? this.view.setLook(
            Object.fromEntries(Object.keys(LOOK_RANGES).map((key) => [key, clampLook(key, remembered[key])])),
          )
        : this.previousLook;
    this.syncLook(look);
    this.carCheck.checked = true;
    this.setCamera(this.previousCamera === "cinematic" ? "cinematic" : "orbit");
  }

  exit() {
    if (!this.active) return;
    this.active = false;
    this.closeSheet?.();
    this.session++;
    this.shareButton.disabled = false;
    this.encoder.close();
    this.cancelTimer(false);
    this.lookPreference.write({ ...this.view.look });
    if (!this.carCheck.checked) this.showCar(true);
    this.view.setLook(this.previousLook);
    this.view.photoFov = 0;
    this.setStop(0);
    this.lens?.release();
    this.watching?.abort();
    this.sizes?.disconnect();
    for (const part of [this.grid, this.panel, this.reveal, this.mount, this.spot]) part.hidden = true;
    const canvas = this.view.renderer?.domElement;
    if (canvas?.style) canvas.style.transform = "";
    document.body.classList.remove("photo-mode");
    this.view.setCamera(this.previousCamera || "chase");
    this.onExit?.();
    const target = this.returnFocus?.getClientRects().length ? this.returnFocus : this.view.renderer.domElement;
    target.focus({ preventScroll: true });
  }

  updateTimeLabel(hour) {
    this.hour = hour;
    this.timeOutput.textContent = formatClock(hour);
    this.timeInput.setAttribute("aria-valuetext", this.timeOutput.textContent);
    this.layOut();
  }

  collapse(hidden) {
    this.panel.hidden = hidden || !this.active;
    this.reveal.hidden = !hidden || !this.active;
    (hidden ? this.reveal : this.panel).focus({ preventScroll: true });
    this.layOut();
  }

  showGroup(id) {
    this.group = id;
    for (const { id: name, tab, body } of this.groups) {
      const on = name === id;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      body.hidden = !on;
      if (on) tab.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
    this.layOut();
  }

  // Left and right go along the tabs, and round.
  moveTab(ev) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
    if (!step || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    ev.preventDefault();
    ev.stopPropagation();
    const at = this.groups.findIndex(({ id }) => id === this.group);
    const next = this.groups[(at + step + this.groups.length) % this.groups.length];
    this.showGroup(next.id);
    next.tab.focus();
  }

  // ---- The picture and the room round it

  // Follows the window and the controls, and a tap on the picture, until photo mode closes.
  watch() {
    this.watching?.abort();
    const { signal } = (this.watching = new AbortController());
    this.sizes?.observe(this.panel);
    globalThis.addEventListener?.("resize", () => this.layOut(), { signal });
    const canvas = this.view.renderer?.domElement;
    const pointers = new Set();
    let tap = null;
    const clear = () => {
      pointers.clear();
      tap = null;
    };
    const track = (ev) => {
      if (ev.type === "pointerdown") {
        pointers.add(ev.pointerId);
        tap = !ev.button && pointers.size === 1 ? ev : null;
        return;
      }
      if (ev.type !== "pointermove") pointers.delete(ev.pointerId);
      if (!tap || tap.pointerId !== ev.pointerId) return;
      const still = Math.hypot(ev.clientX - tap.clientX, ev.clientY - tap.clientY) < TAP_PX;
      if (still && ev.type === "pointermove") return;
      tap = null;
      if (still && ev.type === "pointerup") this.focusAtPoint(ev.clientX, ev.clientY);
    };
    for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "lostpointercapture"])
      canvas?.addEventListener?.(type, track, { signal, capture: true });
    globalThis.addEventListener?.("blur", clear, { signal });
    document.addEventListener("visibilitychange", clear, { signal });
    this.layOut();
  }

  // Steps the picture back into the room the controls leave, with its crop, border and stamp round it.
  layOut() {
    const canvas = this.view.renderer?.domElement;
    if (!this.active || !canvas?.style || !this.mount) return;
    const saved = this.showSize();
    const [width, height] = [window.innerWidth, window.innerHeight];
    const box = { x: 0, y: 0, width, height };
    const open = !this.panel.hidden;
    if (open) {
      const dock = this.panel.getBoundingClientRect();
      // (beside the picture on a phone on its side, below it everywhere else)
      if (dock.height > height * 0.9) box.width = Math.max(1, dock.left);
      else box.height = Math.max(1, dock.top);
    }
    const guide = this.guide.value,
      crop = this.cropCheck.checked && Object.hasOwn(CROPS, guide),
      frame = this.frameSelect.value;
    const at = framePicture(width, height, box, {
      guide,
      crop,
      frame,
      margin: open || crop || frame !== "none" ? Math.min(16, height * 0.02) : 0,
    });
    this.placed = at;
    canvas.style.transform = at.k === 1 ? "" : `translate(${at.x}px, ${at.y}px) scale(${at.k})`;
    const put = (node, x, y, w, hgt) =>
      Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hgt}px` });
    put(this.grid, at.x, at.y, width * at.k, height * at.k);
    // (a crop that will be made shows as made, so its guide has nothing left to shade)
    this.grid.hidden = guide === "none" || crop;
    const { area } = at;
    const [left, top] = [Math.round(area.x), Math.round(area.y)];
    put(this.mount, left, top, Math.round(area.x + area.width) - left, Math.round(area.y + area.height) - top);
    const { colour, ink } = PHOTO_FRAMES[frame] ?? PHOTO_FRAMES.none;
    this.mount.hidden = !crop && frame === "none" && !this.stampCheck.checked;
    // (whole pixels, so the border's own edges stay clean)
    const [edge, foot] = [Math.round(at.edge), Math.round(at.foot)];
    Object.assign(this.mount.style, {
      margin: `-${edge}px`,
      borderWidth: `${edge}px ${edge}px ${edge + foot}px`,
      borderColor: colour || "transparent",
      boxShadow: crop || edge ? "0 0 0 200vmax var(--bg)" : "none",
    });
    // Only what applies to the guide, the border and the stamp that are chosen.
    this.cropPart.hidden = !Object.hasOwn(CROPS, guide);
    this.cornerPart.hidden = !this.stampCheck.checked || !!foot;
    this.captionInput.hidden = !this.stampCheck.checked && !foot;
    const words = this.words();
    // The 12 px minimum applies to the file, including when the user selects 2×.
    const previewScale = (area.height + 2 * at.edge + at.foot) / saved.height;
    const size = stampSize(area.height / previewScale) * previewScale;
    this.stampView.hidden = !this.stampCheck.checked || !!foot;
    this.stampView.textContent = words.stamp;
    this.stampView.dataset.corner = this.cornerSelect.value;
    this.stampView.style.fontSize = `${size}px`;
    this.footView.hidden = !foot;
    this.footView.style.cssText = `top: 100%; height: ${edge + foot}px; color: ${ink ?? ""}; font-size: ${foot * 0.3}px`;
    this.footView.firstChild.textContent = words.title;
    this.footView.lastChild.textContent = words.detail;
    if (foot) {
      // Use the same space as fillText below, without clipping the ends of long captions.
      const fit = (node, share) => {
        node.style.transform = `scaleX(${Math.min(1, (area.width * share) / Math.max(1, node.offsetWidth))})`;
      };
      fit(this.footView.firstChild, 0.6);
      fit(this.footView.lastChild, 0.38);
    }
  }

  // What is written on a photo: over a corner, or in a print's foot.
  words() {
    const { hour } = this;
    const caption = this.captionInput.value;
    const detail = [
      caption.trim() ? this.place : "",
      stampText("", hour, "", this.clockStyle),
      this.view.photoFov > 0 ? `${focalOf(this.view.photoFov)} mm` : "",
      this.lens?.on ? `f/${this.lens.stop}` : "",
    ];
    return {
      stamp: stampText(this.place, hour, caption, this.clockStyle),
      title: stampText(caption.trim() ? "" : this.place, Number.NaN, caption),
      detail: detail.filter(Boolean).join(" · "),
    };
  }

  // One frame of the live picture (main.js calls this while photo mode is open).
  draw(dt) {
    if (!this.lens) return this.view.render(dt, true);
    if (this.focused === "car") this.followCar();
    return this.lens.draw(dt);
  }

  // The light or the scene is different: a picture that was settling starts again.
  changed() {
    this.lens?.restart();
  }

  // ---- The lens

  setStop(stop) {
    const chosen = F_STOPS.includes(stop) ? stop : 0;
    if (this.lens) this.lens.stop = chosen;
    this.changed();
    for (const button of this.stopButtons)
      button.setAttribute("aria-pressed", String(Number(button.dataset.photoStop) === chosen));
    this.focusInput.disabled = this.focusCar.disabled = !chosen;
    this.layOut();
    return chosen;
  }

  // Focuses on the car, wherever the camera goes, or on a distance in metres.
  focusOn(target) {
    this.focused = target;
    this.focusCar.setAttribute("aria-pressed", String(target === "car"));
    if (target === "car") this.followCar();
    else this.showFocus(Math.min(FOCUS_RANGE.max, Math.max(FOCUS_RANGE.min, Number(target) || FOCUS_RANGE.min)));
  }

  showFocus(metres) {
    if (this.lens) this.lens.focus = metres;
    const text = focusText(metres);
    if (this.focusOutput.textContent === text) return;
    this.focusInput.value = String(focusStep(metres));
    this.focusOutput.textContent = text;
    this.focusInput.setAttribute("aria-valuetext", text);
  }

  // How far ahead of the camera the car stands.
  followCar() {
    const car = this.subject?.(),
      camera = this.view.camera;
    if (!car || !camera?.matrixWorld) return;
    const at = camera.position,
      e = camera.matrixWorld.elements;
    // (the camera looks down its own −z)
    const ahead = -((car.x - at.x) * e[8] + (car.y + 0.7 - at.y) * e[9] + (car.z - at.z) * e[10]);
    if (Number.isFinite(ahead)) this.showFocus(Math.max(FOCUS_RANGE.min, ahead));
  }

  // Focuses on whatever is under a point of the window, opening the lens if everything was sharp.
  focusAtPoint(x, y) {
    if (!this.lens || !this.placed) return;
    const { k } = this.placed;
    const u = (x - this.placed.x) / (window.innerWidth * k),
      v = (y - this.placed.y) / (window.innerHeight * k);
    if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return;
    const metres = this.lens.distanceAt(u, v);
    if (!this.lens.on) this.setStop(2.8);
    this.focusOn(Math.min(FOCUS_RANGE.max, metres));
    this.status.textContent = `Focused at ${focusText(this.lens.focus).toLowerCase()}`;
    Object.assign(this.spot.style, { left: `${x}px`, top: `${y}px` });
    this.spot.hidden = false;
    clearTimeout(this.spotting);
    this.spotting = setTimeout(() => (this.spot.hidden = true), 900);
  }

  // Keys photo mode takes while the view (not a control) has focus.
  handleKey(key) {
    if (!this.active) return false;
    const orbitKey = { arrowleft: [-24, 0], arrowright: [24, 0], arrowup: [0, -24], arrowdown: [0, 24] }[key];
    if (key === " ") this.capture();
    else if (key === "h") this.collapse(!this.panel.hidden);
    else if (key === "g") this.cycleGuide();
    else if (key === "[" || key === "]") this.cyclePreset(key === "]" ? 1 : -1);
    else if (key === "," || key === ".") this.stepTime(key === "." ? 0.25 : -0.25);
    else if (key === "r") {
      this.resetLook();
      this.status.textContent = "Look reset";
    } else if (orbitKey && this.orbit) {
      if (this.view.mode !== "orbit") this.setCamera("orbit");
      this.orbit(...orbitKey);
    } else if ((key === "+" || key === "=" || key === "-" || key === "_") && this.zoom) {
      if (this.view.mode !== "orbit") this.setCamera("orbit");
      this.zoom(key === "-" || key === "_" ? 160 : -160);
    } else return false;
    return true;
  }

  saveOptions() {
    this.optionsPreference.write({
      timer: Number(this.timerSelect.value),
      scale: Number(this.scaleSelect.value),
      crop: this.cropCheck.checked,
      stamp: this.stampCheck.checked,
      format: this.formatSelect.value,
      frame: this.frameSelect.value,
      corner: this.cornerSelect.value,
      caption: limitCaption(this.captionInput.value),
    });
    this.layOut();
  }

  // "Saves 3840 × 2160 px · 8.3 MP" under the saving options, for the choices as they stand.
  showSize() {
    const canvas = this.view?.renderer?.domElement;
    if (!canvas || !this.sizeNote) return null;
    const { width, height } = captureBuffer(this.view, Number(this.scaleSelect.value));
    const size = outputSize(width, height, {
      guide: this.guide.value,
      crop: this.cropCheck.checked,
      frame: this.frameSelect.value,
    });
    this.sizeNote.textContent = `Saves ${size.width} × ${size.height} px · ${size.megapixels} MP`;
    return size;
  }

  // Lets go of every photo in the session strip.
  emptyGallery() {
    for (const item of this.gallery.splice(0)) URL.revokeObjectURL(item.url);
    this.renderGallery();
    this.status.textContent = "Photos cleared";
  }

  // Lets go of one photo in the strip.
  removePhoto(url) {
    const index = this.gallery.findIndex((item) => item.url === url);
    if (index < 0) return false;
    const moveFocus = this.galleryEl.contains(document.activeElement);
    URL.revokeObjectURL(this.gallery.splice(index, 1)[0].url);
    this.renderGallery();
    if (moveFocus) {
      const next = this.galleryEl.children[Math.min(index, this.gallery.length - 1)];
      (next?.querySelector(".photo-thumb-remove") ?? this.captureButton).focus();
    }
    return true;
  }

  // The next or previous look preset after the current one (from Natural when the grade is custom).
  cyclePreset(delta) {
    const names = Object.keys(LOOK_PRESETS);
    const current = names.indexOf(matchPreset(this.view.look));
    const next = names[(((current < 0 ? 0 : current + delta) % names.length) + names.length) % names.length];
    this.applyPreset(next);
    return next;
  }

  // Move the time of day by `hours`, wrapping round midnight, in the slider's quarter-hour steps.
  stepTime(hours) {
    const now = Number(this.timeInput.value);
    const next = (((Math.round((now + hours) * 4) / 4) % 24) + 24) % 24;
    const value = Math.min(23.75, next);
    this.timeInput.value = String(value);
    this.setHour(String(value));
    this.updateTimeLabel(value);
    this.changed();
    this.status.textContent = `Time ${formatClock(value)}`;
    return value;
  }

  jumpTime(name) {
    const hour = TIME_PRESETS[name];
    if (!Number.isFinite(hour)) return;
    this.setHour(name);
    this.timeInput.value = String(Math.round(hour * 4) / 4);
    this.updateTimeLabel(hour);
    this.changed();
  }

  showCar(on) {
    this.carCheck.checked = !!on;
    this.setCarVisible?.(!!on);
    this.changed();
    if (this.active) this.status.textContent = t(on ? "photo.carShown" : "photo.carHidden");
  }

  cancelTimer(say = true) {
    if (!this.timer) return false;
    clearTimeout(this.timer.handle);
    this.timer = null;
    this.sheetButton.disabled = false;
    this.captureButton.textContent = "Save photo";
    if (say) this.status.textContent = t("photo.timerCancelled");
    return true;
  }

  setGuide(name) {
    const guide = Object.hasOwn(GUIDES, name) ? name : "none";
    this.guide.value = guide;
    this.guidePreference.write(guide);
    this.grid.className = `photo-grid photo-guide-${guide}`;
    this.grid.hidden = !this.active || guide === "none";
    this.layOut();
    return guide;
  }

  cycleGuide() {
    const names = Object.keys(GUIDES);
    const guide = this.setGuide(names[(names.indexOf(this.guide.value) + 1) % names.length]);
    this.status.textContent = `Guide: ${GUIDES[guide]}`;
    return guide;
  }

  setFov(value) {
    const fov = clampFov(value);
    this.view.photoFov = fov;
    this.fovInput.value = String(fov);
    this.fovOutput.textContent = fov ? `${focalOf(fov)} mm` : "Auto";
    this.fovInput.setAttribute("aria-valuetext", fov ? `${fov} degrees` : "Automatic");
    for (const button of this.focalButtons) {
      const mm = Number(button.dataset.photoFocal);
      button.setAttribute("aria-pressed", String(mm ? fovOf(mm) === fov : !fov));
    }
    this.layOut();
    return fov;
  }

  applyPreset(name) {
    const preset = LOOK_PRESETS[name];
    if (!preset) return;
    const look = this.view.setLook({ ...preset.look });
    this.syncLook(look);
    this.status.textContent = `${preset.label} look${this.view.post ? "" : " (exposure only at this graphics quality)"}`;
  }

  showPreset() {
    const current = matchPreset(this.view.look);
    for (const button of this.presetButtons)
      button.setAttribute("aria-pressed", String(button.dataset.photoPreset === current));
  }

  setCamera(mode) {
    this.view.setCamera(mode);
    for (const button of this.cameraButtons)
      button.setAttribute("aria-pressed", String(button.dataset.photoCamera === mode));
    const hint =
      mode === "orbit"
        ? `Drag to orbit · scroll or pinch to zoom${this.lens ? " · tap to focus" : ""}`
        : mode === "cinematic"
          ? "The director cuts between shots"
          : "Fixed to the car";
    this.hint.textContent = this.view.post
      ? hint
      : `${hint}. Contrast, saturation and vignette need High or Ultra graphics.`;
    for (const [key, { input }] of Object.entries(this.inputs)) input.disabled = key !== "exposure" && !this.view.post;
  }

  syncConditions() {
    if (this.weather) this.weather.value = this.previousWeather;
    this.timeInput.value = String(Math.round(this.previousHour * 4) / 4);
    this.updateTimeLabel(this.previousHour);
  }

  resetConditions() {
    this.setHour(String(this.previousHour));
    if (this.previousWeather) this.setWeather?.(this.previousWeather);
    this.changed();
    this.syncConditions();
  }

  updateLookLabel(key, value) {
    const { input, output } = this.inputs[key];
    const text = this.describe(key, value);
    output.textContent = text;
    input.setAttribute("aria-valuetext", text);
  }

  syncLook(look) {
    for (const [key, { input }] of Object.entries(this.inputs)) {
      const value = clampLook(key, look[key]);
      input.value = String(value);
      this.updateLookLabel(key, value);
    }
    this.showPreset();
  }

  resetLook() {
    this.syncLook(this.view.setLook({ ...LOOK_PRESETS.natural.look }));
  }

  // Render a fresh frame and put it on the clipboard as a PNG (where the browser allows images there).
  copy() {
    if (!this.active || this.copyButton.disabled || !canCopyImages()) return;
    const session = this.session;
    this.copyButton.disabled = true;
    this.status.textContent = "Copying photo…";
    const done = (message) => {
      this.copyButton.disabled = false;
      if (session === this.session) this.status.textContent = message;
    };
    try {
      const { source } = this.compose();
      const blob = new Promise((resolve, reject) =>
        this.encoder.toBlob(source, (b) => (b?.size ? resolve(b) : reject(new Error("empty frame"))), "image/png"),
      );
      // (the item takes the pending blob, so Safari keeps the click's permission to write)
      navigator.clipboard
        .write([new ClipboardItem({ "image/png": blob })])
        .then(() => done("Photo copied to the clipboard"))
        .catch(() => done("This browser could not copy the photo. Use Save photo instead."));
    } catch {
      done("This browser could not copy the photo. Use Save photo instead.");
    }
  }

  // Render a fresh frame at the save size and draw it, cropped and stamped as chosen, into a canvas
  // in the same task (before the browser clears the WebGL buffer). Returns the canvas to read.
  compose() {
    const renderer = this.view.renderer;
    const canvas = renderer.domElement;
    const { ratio, scale } = captureBuffer(this.view, Number(this.scaleSelect.value));
    const crop = this.cropCheck.checked && Object.hasOwn(CROPS, this.guide.value);
    const stamp = this.stampCheck.checked;
    const frame = this.frameSelect.value;
    try {
      if (scale !== 1) {
        renderer.setPixelRatio(ratio * scale);
        this.view.resize?.();
      }
      if (this.lens?.on) this.lens.expose();
      else this.view.render(0, true);
      // Restoring the pixel ratio clears the WebGL drawing buffer. Only an
      // unscaled, undecorated shot can be encoded directly from the live canvas.
      if (scale === 1 && !crop && !stamp && !frameWidth(canvas.width, canvas.height, frame))
        return { source: canvas, width: canvas.width, height: canvas.height, scaled: false };
      const area = cropRect(canvas.width, canvas.height, crop ? this.guide.value : "none");
      const edge = frameWidth(area.width, area.height, frame),
        foot = frameFoot(area.width, area.height, frame);
      const out = document.createElement("canvas");
      out.width = area.width + edge * 2;
      out.height = area.height + edge * 2 + foot;
      const g = out.getContext("2d");
      if (edge) {
        g.fillStyle = PHOTO_FRAMES[frame].colour;
        g.fillRect(0, 0, out.width, out.height);
      }
      g.drawImage(canvas, area.x, area.y, area.width, area.height, edge, edge, area.width, area.height);
      if (foot) {
        const words = this.words();
        const line = area.height + edge * 1.5 + foot / 2;
        g.textBaseline = "middle";
        g.fillStyle = PHOTO_FRAMES[frame].ink;
        g.font = `650 ${Math.round(foot * 0.3)}px system-ui, sans-serif`;
        g.fillText(words.title, edge, line, area.width * 0.6);
        g.font = `400 ${Math.round(foot * 0.3)}px system-ui, sans-serif`;
        g.textAlign = "right";
        g.fillText(words.detail, out.width - edge, line, area.width * 0.38);
      } else if (stamp) {
        const text = this.words().stamp;
        const size = stampSize(area.height);
        const at = stampAnchor(out.width, out.height, size, this.cornerSelect.value, edge);
        g.font = `600 ${size}px system-ui, sans-serif`;
        g.textBaseline = at.baseline;
        g.textAlign = at.align;
        g.shadowColor = "rgba(0, 0, 0, 0.75)";
        g.shadowBlur = size * 0.4;
        g.fillStyle = "rgba(255, 255, 255, 0.92)";
        const room = Math.max(1, area.width - 2 * size);
        const lines = stampLines(g, text, room);
        const first = at.baseline === "top" ? 0 : 1 - lines.length;
        lines.forEach((line, i) => g.fillText(line, at.x, at.y + (first + i) * size * 1.2, room));
      }
      return { source: out, width: out.width, height: out.height, scaled: scale !== 1 };
    } finally {
      if (scale !== 1) {
        renderer.setPixelRatio(ratio);
        this.view.resize?.();
      }
    }
  }

  // Save, after the self-timer when one is set; pressing Save again during the countdown cancels.
  capture() {
    if (!this.active || this.captureButton.disabled) return;
    if (this.timer) return this.cancelTimer();
    const seconds = Number(this.timerSelect.value);
    if (!(seconds > 0)) return this.captureNow();
    const session = this.session;
    let left = seconds;
    const tickDown = () => {
      if (session !== this.session || !this.timer) return;
      if (left <= 0) {
        this.timer = null;
        this.captureButton.textContent = "Save photo";
        return this.captureNow();
      }
      this.status.textContent = t("photo.timer", { count: left });
      left--;
      this.timer.handle = setTimeout(tickDown, 1000);
    };
    this.timer = { handle: null };
    this.sheetButton.disabled = true;
    this.captureButton.textContent = "Cancel timer";
    tickDown();
  }

  // Keep the photo in the session strip (the newest first; the oldest is let go past GALLERY_SIZE).
  addToGallery(blob, name, width, height, time) {
    let url;
    try {
      url = URL.createObjectURL(blob);
    } catch {
      return null;
    }
    this.gallery.unshift({ blob, url, name, width, height, time, image: h("img", { src: url }) });
    for (const old of this.gallery.splice(GALLERY_SIZE)) URL.revokeObjectURL(old.url);
    this.renderGallery();
    return url;
  }

  // The strip of thumbnails: each saves its photo again, and its × lets the photo go.
  renderGallery() {
    this.closeSheet?.();
    const focused = document.activeElement;
    this.galleryEl.hidden = !this.gallery.length;
    this.clearGallery.hidden = !this.gallery.length;
    this.sheetButton.hidden = this.gallery.length < 2;
    this.galleryEl.replaceChildren(
      ...this.gallery.map((item, i) => {
        item.image.alt = `Photo ${this.gallery.length - i}: ${item.name}`;
        return h(
          "span",
          { role: "listitem", class: "photo-thumb-item" },
          h(
            "a",
            { class: "photo-thumb", href: item.url, download: item.name, title: `Save ${item.name} again` },
            item.image,
          ),
          actionButton("×", () => this.removePhoto(item.url), {
            class: "photo-thumb-remove",
            "aria-label": `Remove photo ${this.gallery.length - i}`,
          }),
        );
      }),
    );
    if (this.active && (focused === this.clearGallery || (focused === this.sheetButton && this.sheetButton.hidden)))
      this.captureButton.focus();
  }

  // The strip stays newest first. A sheet starts in capture order, then follows
  // the order of the driver's picks without changing or replacing any originals.
  openSheet() {
    if (!this.active || this.closeSheet || this.gallery.length < 2 || this.sheetButton.disabled) return;
    const items = [...this.gallery].reverse();
    const selected = new Set(items);
    const preview = h("canvas", { role: "img", hidden: true });
    const message = h("p", { class: "photo-status", role: "status" });
    const prompt = h("p", { class: "photo-status" });
    const picks = items.map((item, i) =>
      actionButton(
        [h("img", { src: item.url, alt: "" }), h("span", { "aria-hidden": "true" })],
        () => {
          if (!selected.delete(item)) selected.add(item);
          update();
        },
        {
          class: "photo-sheet-pick",
          "aria-label": `Photo ${i + 1}, ${item.time || item.name}`,
        },
      ),
    );
    const reset = actionButton(
      "",
      () => {
        if (selected.size) selected.clear();
        else for (const item of items) selected.add(item);
        update();
      },
      "button quiet",
    );
    const save = actionButton("Download PNG", () => download(), "button primary");
    const dialog = h(
      "dialog",
      {
        class: "photo-sheet",
        "aria-labelledby": "photo-sheet-title",
        "aria-describedby": "photo-sheet-help",
        onkeydown: (ev) => {
          if (ev.key === "Escape") ev.stopPropagation();
        },
        oncancel: (ev) => {
          ev.preventDefault();
          close();
        },
      },
      h(
        "div",
        { class: "photo-sheet-top" },
        h("h2", { id: "photo-sheet-title" }, "Contact sheet"),
        actionButton("Back to photos", () => close(), "button quiet"),
      ),
      h("div", { class: "photo-sheet-proof" }, preview, prompt),
      h(
        "div",
        { class: "photo-sheet-choices" },
        h("p", { id: "photo-sheet-help" }, "Choose at least two photos. Clear the selection to pick a new order."),
        h("div", { class: "photo-sheet-picks", role: "group", "aria-label": "Photos in capture order" }, picks),
        reset,
      ),
      h("div", { class: "photo-sheet-bottom" }, message, save),
    );
    const controls = [...this.panel.children];
    let render;
    const close = () => {
      render?.abort();
      preview.width = 0;
      for (const part of controls) part.inert = false;
      dialog.close();
      dialog.remove();
      this.closeSheet = null;
      if (this.active) this.sheetButton.focus();
    };
    const options = { place: this.place, credits: this.mapCredits };
    const update = async () => {
      render?.abort();
      render = new AbortController();
      const { signal } = render;
      const photos = [...selected];
      const count = photos.length;
      reset.textContent = count ? "Clear selection" : "Select all";
      picks.forEach((button, i) => {
        const position = photos.indexOf(items[i]) + 1;
        button.setAttribute("aria-pressed", String(position > 0));
        button.setAttribute("aria-description", position ? `Frame ${position} of ${count}` : "Not on the sheet");
        button.lastChild.textContent = position || "";
      });
      save.disabled = true;
      preview.hidden = true;
      prompt.hidden = false;
      message.textContent = `${count} selected`;
      if (count < 2) {
        preview.width = 0;
        prompt.textContent = count ? "Choose one more photo" : "Choose photos in the order you want";
        return;
      }
      prompt.textContent = "Preparing preview…";
      try {
        const { width, height } = await paintSheet(preview, photos, { ...options, signal, preview: true });
        if (signal.aborted) return;
        const order = photos.map((photo) => items.indexOf(photo) + 1).join(", ");
        preview.setAttribute(
          "aria-label",
          [this.place, `Photos ${order}`, ...this.mapCredits].filter(Boolean).join(". "),
        );
        prompt.hidden = true;
        preview.hidden = false;
        save.disabled = false;
        message.textContent = `${count} photos · ${width} × ${height} px`;
      } catch {
        if (signal.aborted) return;
        preview.width = 0;
        prompt.textContent = "";
        message.textContent = "Could not preview these photos. Try another selection.";
      }
    };
    const download = async () => {
      if (save.disabled || reset.disabled) return;
      const { signal } = render;
      const canvas = h("canvas");
      // Keep focus on Download while encoding. Back and Escape still dismiss the sheet.
      save.setAttribute("aria-disabled", "true");
      for (const button of [reset, ...picks]) button.disabled = true;
      message.textContent = "Saving contact sheet…";
      try {
        await paintSheet(canvas, [...selected], { ...options, signal });
        if (signal.aborted) return;
        const blob = await new Promise((resolve) => this.encoder.toBlob(canvas, resolve, "image/png"));
        if (signal.aborted) return;
        if (!blob?.size) throw new Error("Empty contact sheet");
        downloadBlob(photoFilename(`contact sheet ${this.place}`), blob);
        message.textContent = `Saved contact sheet · ${fileSize(blob.size)}`;
      } catch {
        if (!signal.aborted) message.textContent = "Could not save the contact sheet. Try again.";
      } finally {
        canvas.width = 0;
        save.removeAttribute("aria-disabled");
        for (const button of [reset, ...picks]) button.disabled = false;
      }
    };
    this.panel.append(dialog);
    dialog.showModal();
    // Also keep gamepad focus navigation inside the dialog.
    for (const part of controls) part.inert = true;
    this.closeSheet = close;
    update();
  }

  captureNow() {
    if (!this.active || this.captureButton.disabled) return;
    const session = this.session;
    this.captureButton.disabled = this.sheetButton.disabled = true;
    this.status.textContent = "Saving photo…";
    const failed = () => {
      this.captureButton.disabled = this.sheetButton.disabled = false;
      if (session === this.session) this.status.textContent = "This browser could not save the frame. Try again.";
    };
    try {
      const { source, width, height } = this.compose();
      const time = stampText("", this.hour, "", this.clockStyle);
      const format = photoFormat(this.formatSelect.value);
      this.onShutter?.();
      this.encoder.toBlob(
        source,
        (blob) => {
          if (!blob?.size) return failed();
          this.captureButton.disabled = this.sheetButton.disabled = false;
          if (session !== this.session) return;
          let link;
          try {
            // (a browser that cannot write the chosen type hands back a PNG: name the file for what it is)
            const made = Object.entries(PHOTO_FORMATS).find(([, f]) => f.type === blob.type)?.[0] ?? "png";
            const name = photoFilename(this.place, new Date(), made === "jpeg" ? "jpg" : made);
            const url = this.addToGallery(blob, name, width, height, time);
            if (!url) return failed();
            link = h("a", { href: url, download: name });
            document.body.append(link);
            link.click();
            this.status.textContent = `Saved ${width} × ${height} photo (${fileSize(blob.size)}) as ${link.download}`;
          } catch {
            failed();
          } finally {
            link?.remove();
          }
        },
        format.type,
        format.quality,
      );
    } catch {
      failed();
    }
  }

  // Share the frame through the system's share sheet (where the browser can share files).
  share() {
    if (!this.active || this.shareButton.disabled || !canShareFiles()) return;
    const session = this.session;
    const title = stampText(this.place, this.hour, "", this.clockStyle);
    const name = photoFilename(this.place);
    this.shareButton.disabled = true;
    const done = (message) => {
      if (session !== this.session) return;
      this.shareButton.disabled = false;
      if (message) this.status.textContent = message;
    };
    try {
      const { source } = this.compose();
      const send = (blob) => {
        if (session !== this.session) return;
        if (!blob?.size) return done(t("photo.shareFailed"));
        const file = new File([blob], name, { type: "image/png" });
        if (!navigator.canShare({ files: [file] })) return done(t("photo.shareFailed"));
        navigator
          .share({ files: [file], title })
          .then(() => done(t("photo.shared")))
          .catch((err) => done(err?.name === "AbortError" ? "" : t("photo.shareFailed")));
      };
      this.encoder.toBlob(source, send, "image/png");
    } catch {
      done(t("photo.shareFailed"));
    }
  }
}
