// HUD additions kept out of main.js and ui/hud.js: the trip computer and directions (the insights
// drawer's Trip tab), saved and recent destinations, the minimap's zoom buttons and off-map pointer,
// display units and the clock, the settings search and backup, the notice log's tools, voice
// guidance, manual driving aids (speed limiter, cruise control, gentler steering at speed), and
// small display choices (input bars, a clock, the frame rate, focus mode, full screen, keeping the
// screen awake, pausing on focus loss). Display and input only: the world is read, never written,
// except through the app's own actions (set a destination, pause).

import { $, copyText, h, percentile } from "../common.js";
import { FOLLOW_SPANS_M, nearestStreet } from "../render/minimap.js";
import { SPEED_GRACE_MPS } from "../sim/drive-score.js";
import { getVehicleModel } from "../sim/vehicle-models.js";
import { currentStep, directionsText, routeSteps, routeSummary } from "./directions.js";
import { downloadBlob } from "./export.js";
import { etaSeconds, formatEta } from "./guidance.js";
import { bindNoticePosition, incidentCount } from "./hud-layout.js";
import { ManualAssists } from "./manual-assists.js";
import { edgePointer, zoomButtons } from "./minimap-tools.js";
import { filterLog, logFilename, logSummary, logText, sentenceCase } from "./notice-tools.js";
import { formatStamp, logRows } from "./notices.js";
import { PINNED_MAX, Places, isPinned } from "./places.js";
import { preference } from "./preferences.js";
import {
  BACKUP_MAX_BYTES,
  BACKUP_TOO_LARGE,
  backupNote,
  backupText,
  clearPreferences,
  collectPreferences,
  parseBackup,
  restorePreferences,
} from "./prefs-backup.js";
import { filterHelp, revealSetting, searchSettings, settingsIndex } from "./settings-search.js";
import { IncidentTally, Odometer, TripComputer, gLine, sprintLine, tripRows, tripText } from "./trip-computer.js";
import {
  CLOCK_STYLES,
  SPEED_UNITS,
  clockPreference,
  formatClockIn,
  formatDistanceIn,
  formatTripDistance,
  speedIn,
  unitLabel,
  unitsPreference,
} from "./units.js";
import { VOICE_RATES, Voice, VoiceCues } from "./voice.js";

const setText = (el, value) => {
  const text = String(value);
  if (el && el.textContent !== text) el.textContent = text;
};
const setHidden = (el, hidden) => {
  if (el && el.hidden !== hidden) el.hidden = hidden;
};

// How far in from the driving map's sides and bottom the pointer to a destination stays, so its label
// clears the card's edge, the scale bar and the attribution.
const POINTER_INSET = { side: 0.12, bottom: 0.17 };

// The words for the U key: "1.2 km left, about 3 min, arriving 15:42." or what is missing.
export function tripStatusLine(
  nav,
  { speed = 0, limit = null, clockHour = null, units = "kmh", clockStyle = "24" } = {},
) {
  if (!nav) return "No route guidance. Set a destination on the map.";
  if (nav.arrived) return "You have arrived.";
  if (!Number.isFinite(nav.remaining_m)) return "The distance left is not known.";
  const seconds = etaSeconds(nav.remaining_m, speed, limit);
  const eta = formatEta(seconds);
  const arrive =
    Number.isFinite(clockHour) && seconds !== null ? formatClockIn(clockHour + seconds / 3600, clockStyle) : "";
  return `${[`${formatDistanceIn(nav.remaining_m, units)} left`, eta ? `about ${eta}` : "", arrive ? `arriving ${arrive}` : ""].filter(Boolean).join(", ")}.`;
}

// A bug report's first lines: where the car is and what is running.
export function driveReportText({
  world = "",
  ego = null,
  road = null,
  href = "",
  userAgent = "",
  driver = "",
  t = null,
} = {}) {
  const lines = [`Drive: ${world || "OpenStreetDrive"}`];
  if (ego && [ego.x, ego.y, ego.psi].every(Number.isFinite))
    lines.push(
      `Car: x ${ego.x.toFixed(1)} m, y ${ego.y.toFixed(1)} m, heading ${Math.round(((((ego.psi * 180) / Math.PI) % 360) + 360) % 360)}°, ${Math.round(Math.abs(ego.v ?? 0) * 3.6)} km/h`,
    );
  if (road?.name) lines.push(`Street: ${road.name}`);
  if (driver) lines.push(`Driver: ${driver}`);
  if (Number.isFinite(t)) lines.push(`Drive time: ${formatStamp(t)}`);
  if (href) lines.push(`Page: ${href}`);
  if (userAgent) lines.push(`Browser: ${userAgent}`);
  return lines.join("\n");
}

// Points for the latency sparkline (an SVG polyline in a 120 × 24 box), newest on the right.
export function sparkPoints(values, width = 120, height = 24) {
  const list = (Array.isArray(values) ? values : []).filter((v) => Number.isFinite(v) && v >= 0);
  if (list.length < 2) return "";
  const top = Math.max(...list, 1);
  return list
    .map(
      (v, i) => `${((i / (list.length - 1)) * width).toFixed(1)},${(height - 1 - (v / top) * (height - 2)).toFixed(1)}`,
    )
    .join(" ");
}

// "p95 1.20 s · 3% fallbacks · 41 decisions" under the pilot's telemetry.
export function pilotTotals(latencies, totals = {}, fallbacks = 0) {
  const decisions = Number(totals?.decisions) || 0;
  if (!decisions) return "";
  const list = (latencies ?? []).filter(Number.isFinite);
  const p95 = list.length >= 5 ? percentile(list, 0.95) : null;
  const ms = (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`);
  return [
    p95 !== null ? `p95 ${ms(p95)}` : "",
    `${Math.round((Math.max(0, fallbacks) / decisions) * 100)}% fallbacks`,
    `${decisions} decision${decisions === 1 ? "" : "s"}`,
    totals.tokens ? `${Number(totals.tokens).toLocaleString("en-US")} tokens` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export { incidentCount };

// "1.5 incidents per km" once the car has gone 200 m, else "".
export function incidentRate(incidents, distanceM, units = "kmh") {
  if (!(incidents > 0) || !(distanceM >= 200)) return "";
  const per = units === "mph" ? distanceM / 1609.344 : distanceM / 1000;
  return `${(incidents / per).toFixed(1)} incidents per ${units === "mph" ? "mile" : "km"}`;
}

// "Clean for 1.2 km" since the last incident, once the car has gone 50 m without another; "" before.
export function cleanStreak(distanceM, sinceM, units = "kmh") {
  if (!Number.isFinite(distanceM) || !Number.isFinite(sinceM) || distanceM - sinceM < 50) return "";
  return `Clean for ${formatDistanceIn(distanceM - sinceM, units)} since the last incident`;
}

// The odometer mark just passed, in whole hundreds of the chosen unit, or null: 100 km, 200 mi.
export function odometerMark(beforeM, afterM, units = "kmh") {
  const per = units === "mph" ? 160934.4 : 100000;
  const mark = Math.floor(afterM / per);
  if (!(afterM > beforeM) || mark < 1 || mark === Math.floor(beforeM / per)) return null;
  return `${mark * 100} ${units === "mph" ? "mi" : "km"}`;
}

// The frame rate over the last frames: an average that follows changes within about a second.
export class FrameRate {
  constructor() {
    this.fps = null;
  }
  sample(dt) {
    if (!(dt > 0) || dt > 1) return this.fps;
    const now = 1 / dt;
    this.fps = this.fps === null ? now : this.fps + (now - this.fps) * Math.min(1, dt * 4);
    return this.fps;
  }
}

export class HudExtras {
  constructor({
    root = document,
    hud,
    input = null,
    audio = null,
    minimap = null,
    map = null,
    mapKey = "",
    worldName = () => "",
    setDestination = null,
    togglePause = null,
    announcer = null,
    captions = null,
    search = globalThis.location?.search ?? "",
    storage,
    voice = new Voice(),
  } = {}) {
    const find = (selector) => $(selector, root);
    Object.assign(this, { root, hud, input, audio, minimap, map, worldName, setDestination, togglePause });
    this.storage = storage;
    this.search = new URLSearchParams(search);
    // (an answer the driver asked for by key is also said by the voice, when voice guidance is on)
    if (announcer) {
      const say = announcer.say.bind(announcer);
      announcer.say = (text, options = {}) => {
        const queued = say(text, options);
        if (options.force) this.speak(text);
        return queued;
      };
    }
    this.announce = announcer ? (text, options) => announcer.say(text, options) : () => {};
    this.el = Object.fromEntries(
      [
        "trip-rows",
        "trip-g",
        "trip-odometer",
        "trip-sprint",
        "clean-streak",
        "limiter-lamp",
        "voice-volume",
        "voice-volume-value",
        "voice-alerts",
        "caption-size",
        "share-drive-link",
        "trip-copy",
        "trip-reset",
        "directions-list",
        "directions-summary",
        "directions-copy",
        "notice-log-filter",
        "notice-log-summary",
        "notice-log-save",
        "notice-log",
        "notice-log-empty",
        "map-pointer",
        "map-places",
        "map-places-list",
        "map-places-pin",
        "map-places-clear",
        "map-zoom-in",
        "map-zoom-out",
        "minimap",
        "speed-units",
        "clock-style",
        "hud-opacity",
        "hud-opacity-value",
        "notice-position",
        "show-inputs",
        "show-clock",
        "show-fps",
        "pause-veil-setting",
        "keep-awake",
        "focus-pause",
        "large-targets",
        "strong-focus",
        "voice-guidance",
        "voice-rate",
        "voice-name",
        "voice-test",
        "turn-chime",
        "speed-limiter",
        "speed-steer",
        "caption-position",
        "prefs-export",
        "prefs-import",
        "prefs-import-file",
        "prefs-reset",
        "prefs-backup-status",
        "settings-search",
        "settings-search-results",
        "settings",
        "keys-filter",
        "keys-no-match",
        "keys-help",
        "input-bars",
        "input-steer",
        "input-brake",
        "input-throttle",
        "cluster-extra",
        "cluster-clock",
        "cluster-fps",
        "cruise-speed",
        "pause-veil",
        "pause-veil-detail",
        "pause-veil-resume",
        "focus-mode",
        "fullscreen-toggle",
        "copy-report",
        "last-device",
        "garage-random",
        "vehicle-details-rows",
        "latency-trend",
        "latency-spark",
        "latency-range",
        "pilot-totals",
        "last-incident",
        "incident-rate",
        "hud",
      ].map((id) => [id.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), find(`#${id}`)]),
    );
    this.body = root.body ?? globalThis.document?.body ?? null;
    this.trip = new TripComputer();
    this.odometer = new Odometer({ storage });
    this.incidents = new IncidentTally();
    this.places = new Places(mapKey, { storage });
    this.frameRate = new FrameRate();
    this.voice = voice;
    this.voiceCues = new VoiceCues();
    this.examiner = false; // (a road test's examiner calls the turns: ui/road-test.js)
    this.assists = new ManualAssists(() => this.assistState);
    this.assistState = { limiter: false, speedSteer: false, speed: 0, limit: null };
    this.captions = captions;
    this.units = hud?.units ?? "kmh";
    this.clockStyle = hud?.clockStyle ?? "24";
    this.state = {};
    this.steps = [];
    this.summary = "";
    this.lastSlow = -Infinity;
    this.initUnits();
    this.initDisplay();
    this.initTrip();
    this.initLog();
    this.initMap();
    this.initSettingsSearch();
    this.initBackup();
    this.initHelp();
    this.initVoice();
    this.initAids();
    this.initTools();
    this.initGarage();
    this.bindKeys();
    globalThis.addEventListener?.("pagehide", () => this.odometer.flush());
  }

  // A remembered checkbox: applies now and on every change.
  check(el, name, fallback, apply) {
    const saved = preference(name, fallback, this.storage);
    const value = saved.read();
    if (el) {
      el.checked = value;
      el.addEventListener("change", () => {
        saved.write(el.checked);
        apply(el.checked);
      });
    }
    apply(value);
    return saved;
  }

  // A remembered select among `choices`.
  select(el, saved, choices, apply) {
    const value = saved.read();
    if (el) {
      el.value = value;
      el.addEventListener("change", () => {
        if (!choices.includes(el.value)) return;
        saved.write(el.value);
        apply(el.value);
      });
    }
    apply(value);
  }

  percentage(control, output, name, min, apply) {
    const saved = preference(name, 100, this.storage, { valid: (v) => v >= min && v <= 100 });
    const show = (value) => {
      setText(output, `${value}%`);
      control?.setAttribute("aria-valuetext", `${value} percent`);
      apply(value / 100);
    };
    const value = saved.read();
    if (control) {
      control.value = String(value);
      control.addEventListener("input", () => {
        const next = Math.max(min, Math.min(100, Number(control.value) || 100));
        saved.write(next);
        show(next);
      });
    }
    show(value);
  }

  initUnits() {
    // (a link can ask for a unit for this visit, as ?units=mph, without changing the saved choice)
    const asked = this.search.get("units");
    const saved = unitsPreference(this.storage);
    const preferred = SPEED_UNITS.includes(asked) ? { read: () => asked, write: (v) => saved.write(v) } : saved;
    this.select(this.el.speedUnits, preferred, SPEED_UNITS, (units) => {
      this.units = units;
      this.hud?.setUnits?.(units);
      this.tripVersion = null;
      this.stepsFor = undefined;
    });
    this.select(this.el.clockStyle, clockPreference(this.storage), CLOCK_STYLES, (style) => {
      this.clockStyle = style;
      this.hud?.setClockStyle?.(style);
    });
  }

  initDisplay() {
    const body = this.body;
    const flag = (name) => (on) => body?.classList.toggle(name, on);
    this.check(this.el.showInputs, "show-inputs", false, (on) => {
      this.showInputs = on;
      if (!on) setHidden(this.el.inputBars, true);
    });
    this.check(this.el.showClock, "show-clock", false, (on) => {
      this.showClock = on;
      setHidden(this.el.clusterClock, !on);
      this.syncClusterExtra();
    });
    this.check(this.el.showFps, "show-fps", false, (on) => {
      this.showFps = on;
      setHidden(this.el.clusterFps, !on);
      this.syncClusterExtra();
    });
    this.check(this.el.pauseVeilSetting, "pause-veil", true, (on) => {
      this.pauseVeil = on;
      if (!on) setHidden(this.el.pauseVeil, true);
    });
    this.check(this.el.largeTargets, "large-targets", false, flag("large-targets"));
    this.check(this.el.strongFocus, "strong-focus", false, flag("strong-focus"));
    this.check(this.el.focusPause, "focus-pause", false, (on) => {
      this.focusPause = on;
    });
    this.check(this.el.keepAwake, "keep-awake", false, (on) => this.setKeepAwake(on));
    this.percentage(this.el.hudOpacity, this.el.hudOpacityValue, "hud-opacity", 40, (opacity) => {
      this.el.hud?.style.setProperty("--hud-opacity", String(opacity));
    });
    const places = ["auto", "top", "bottom"];
    this.select(
      this.el.noticePosition,
      preference("notice-position", "auto", this.storage, { valid: (v) => places.includes(v) }),
      places,
      bindNoticePosition(this.el.hud),
    );
    const sizes = ["standard", "large", "larger"];
    this.select(
      this.el.captionSize,
      preference("caption-size", "standard", this.storage, { valid: (v) => sizes.includes(v) }),
      sizes,
      (size) => {
        for (const name of sizes) body?.classList.toggle(`captions-${name}`, name === size && name !== "standard");
      },
    );
    const share = this.el.shareDriveLink;
    if (share && typeof globalThis.navigator?.share === "function") {
      share.hidden = false;
      share.addEventListener("click", () => {
        globalThis.navigator
          .share({ title: this.worldName() || "OpenStreetDrive", url: globalThis.location?.href })
          .catch(() => {}); // (closing the share sheet is not an error)
      });
    }
    const captionPlaces = ["bottom", "top"];
    this.select(
      this.el.captionPosition,
      preference("caption-position", "bottom", this.storage, { valid: (v) => captionPlaces.includes(v) }),
      captionPlaces,
      (place) => body?.classList.toggle("captions-top", place === "top"),
    );
    this.el.pauseVeilResume?.addEventListener("click", () => this.togglePause?.());
    // (the window losing focus pauses a drive by hand, when chosen; the driver resumes it)
    globalThis.addEventListener?.("blur", () => {
      const s = this.state;
      if (this.focusPause && s.manual && !s.paused && !s.reviewing && Math.abs(s.speed ?? 0) > 0.5) {
        this.togglePause?.();
        this.pausedByBlur = true;
      }
    });
  }

  syncClusterExtra() {
    setHidden(this.el.clusterExtra, !(this.showClock || this.showFps));
  }

  // Screen Wake Lock: asked for while the page shows, and again when it comes back.
  async setKeepAwake(on) {
    this.keepAwake = !!on;
    const lock = globalThis.navigator?.wakeLock;
    if (!this.keepAwake) {
      this.wakeRequest = null;
      const held = this.wakeLock;
      this.wakeLock = null;
      await held?.release().catch(() => {});
      return false;
    }
    if (!lock) return false;
    if (!this.wakeBound) {
      this.wakeBound = true;
      globalThis.document?.addEventListener("visibilitychange", () => {
        if (this.keepAwake && !globalThis.document.hidden) this.setKeepAwake(true);
      });
    }
    if (this.wakeLock && !this.wakeLock.released) return true;
    if (this.wakeRequest) return this.wakeRequest;
    const acquire = async () => {
      const sentinel = await lock.request("screen");
      if (this.wakeRequest !== request) {
        await sentinel.release();
        return false;
      }
      this.wakeLock = sentinel;
      return true;
    };
    const request = acquire().catch(() => false);
    this.wakeRequest = request;
    const active = await request;
    if (this.wakeRequest === request) this.wakeRequest = null;
    return active;
  }

  initTrip() {
    this.el.tripCopy?.addEventListener("click", async () => {
      const text = tripText(this.trip, this.units, { world: this.worldName(), odometer: this.odometer.total });
      const copied = await copyText(text);
      this.flashLabel(this.el.tripCopy, copied ? "Copied" : "Blocked", "Copy");
    });
    this.el.tripReset?.addEventListener("click", () => {
      this.trip.reset();
      this.tripVersion = null;
      this.renderTrip(true);
    });
    this.el.directionsCopy?.addEventListener("click", async () => {
      const text = directionsText(this.steps, { units: this.units, heading: `Directions · ${this.summary}` });
      const copied = await copyText(text);
      this.flashLabel(this.el.directionsCopy, copied ? "Copied" : "Blocked", "Copy");
    });
  }

  flashLabel(button, text, back) {
    if (!button) return;
    setText(button, text);
    clearTimeout(button._labelTimer);
    button._labelTimer = setTimeout(() => setText(button, back), 2000);
  }

  tripShowing() {
    const layout = this.hud?.layout.get();
    return !!layout?.insights && layout.insightsTab === "trip";
  }

  renderTrip(force = false) {
    if (!this.el.tripRows || (!force && !this.tripShowing())) return;
    const rows = tripRows(this.trip, this.units);
    const key = rows.map((row) => row[2]).join("|");
    if (key !== this.tripVersion) {
      this.tripVersion = key;
      if (this.el.tripRows.children.length !== rows.length * 2)
        this.el.tripRows.replaceChildren(
          ...rows.flatMap(([id, label]) => [h("dt", {}, label), h("dd", { "data-trip": id })]),
        );
      rows.forEach(([, , value], i) => setText(this.el.tripRows.children[i * 2 + 1], value));
    }
    setText(this.el.tripG, gLine(this.trip));
    setText(this.el.tripSprint, sprintLine(this.trip));
    setText(this.el.tripOdometer, formatTripDistance(this.odometer.total, this.units));
  }

  // The directions list: rebuilt for a new route, the step in hand marked each frame.
  renderDirections(route, nav, limit) {
    const list = this.el.directionsList;
    if (!list) return;
    if (route !== this.stepsFor) {
      this.stepsFor = route;
      this.steps = route ? routeSteps(route.turns, route.length) : [];
      this.summary = route ? routeSummary(route.length, route.turns, { units: this.units, limit }) : "";
      setText(this.el.directionsSummary, this.summary || "Set a destination to list its turns.");
      if (this.el.directionsCopy) this.el.directionsCopy.disabled = !this.steps.length;
      list.replaceChildren(
        ...this.steps.map((step) =>
          h(
            "li",
            { class: `direction ${step.kind}` },
            h("i", { "aria-hidden": "true" }, step.arrow),
            h("span", {}, step.text),
            h("b", {}, formatDistanceIn(step.leg_m, this.units)),
          ),
        ),
      );
      this.stepShown = -2;
      // (a new route is summed up once, for the voice and for screen readers; the same route listed
      // again in another unit is not news)
      const news = route !== this.announcedRoute;
      this.announcedRoute = route;
      if (news) this.voiceCues.reset();
      if (route && news && this.summary) {
        const line = `Route set: ${this.summary.replaceAll(" · ", ", ")}.`;
        this.announce(line);
        this.speak(line);
      }
    }
    if (!this.steps.length || !this.tripShowing()) return;
    const progress = route && nav && Number.isFinite(nav.remaining_m) ? route.length - nav.remaining_m : null;
    const at = progress === null ? -1 : currentStep(this.steps, progress);
    if (at === this.stepShown) return;
    this.stepShown = at;
    [...list.children].forEach((item, i) => {
      item.classList.toggle("done", at >= 0 && i < at);
      if (i === at) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
    list.children[at]?.scrollIntoView?.({ block: "nearest" });
  }

  // The notice log's filter, summary and Save: ui/hud.js draws the log, and this narrows what it drew.
  initLog() {
    const { noticeLogFilter: filter, noticeLogSave: save } = this.el;
    if (this.hud) {
      this.hud.onLogRender = () => this.applyLogFilter();
      if (this.hud.logShowing) this.applyLogFilter();
    }
    filter?.addEventListener("input", () => this.applyLogFilter());
    filter?.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !filter.value) return;
      event.preventDefault();
      event.stopPropagation();
      filter.value = "";
      this.applyLogFilter();
    });
    save?.addEventListener("click", () => {
      const rows = filterLog(logRows(this.hud.noticeLog.entries, this.hud.logAlertsOnly), filter?.value);
      const name = this.worldName();
      const text = logText(rows, `Notices · ${name || "OpenStreetDrive"}`);
      downloadBlob(logFilename(name), new Blob([text], { type: "text/plain;charset=utf-8" }));
    });
  }

  applyLogFilter() {
    const hud = this.hud;
    const list = this.el.noticeLog;
    if (!hud || !list) return;
    const all = logRows(hud.noticeLog.entries, hud.logAlertsOnly);
    const query = this.el.noticeLogFilter?.value ?? "";
    const shown = new Set(filterLog(all, query));
    // (the list's rows are in the log's order)
    [...list.children].forEach((item, i) => setHidden(item, !shown.has(all[i])));
    const filtered = query.trim() !== "";
    setText(
      this.el.noticeLogSummary,
      filtered ? `${shown.size} of ${all.length} shown` : logSummary(hud.noticeLog.entries),
    );
    if (this.el.noticeLogSave) this.el.noticeLogSave.disabled = !shown.size;
  }

  initMap() {
    const { mapZoomIn: zoomIn, mapZoomOut: zoomOut } = this.el;
    zoomIn?.addEventListener("click", () => this.minimap?.zoomBy(-1));
    zoomOut?.addEventListener("click", () => this.minimap?.zoomBy(1));
    if (this.el.mapPlacesList && this.minimap) {
      this.placeStatus = h("div", { class: "muted", role: "status" });
      this.el.mapPlacesList.before(this.placeStatus);
    }
    this.el.mapPlacesPin?.addEventListener("click", () => {
      if (!this.destination) return;
      const { changed, on, persisted, full } = this.places.toggleResult(this.namedPlace(this.destination));
      setText(
        this.placeStatus,
        full
          ? `You can save up to ${PINNED_MAX} places on this map. Remove one to save another.`
          : changed && !persisted
            ? `${on ? "Saved" : "Removed"} for this visit only. The browser couldn't update your saved places.`
            : "",
      );
      this.placesVersion = null;
    });
    this.el.mapPlacesClear?.addEventListener("click", () => {
      this.places.clearRecents();
      if (!this.places.unsaved) setText(this.placeStatus, "");
      this.placesVersion = null;
      const target = this.destination ? this.el.mapPlacesPin : this.el.minimap;
      target?.focus({ preventScroll: true });
    });
  }

  namedPlace(point) {
    return {
      x: point.x,
      y: point.y,
      name: nearestStreet(this.map?.edges, point.x, point.y, 60) || "Off the street grid",
    };
  }

  renderMap(ego, destination) {
    const map = this.minimap;
    if (!map) return;
    const expanded = !!map.expanded;
    const buttons = zoomButtons(FOLLOW_SPANS_M, map.followSpan);
    for (const [button, can] of [
      [this.el.mapZoomIn, buttons.in],
      [this.el.mapZoomOut, buttons.out],
    ]) {
      if (!button) continue;
      setHidden(button, expanded || !!map.collapsed);
      if (button.disabled === can) button.disabled = !can;
    }
    // (a destination outside the driving map's view gets a pointer on its edge)
    const pointer = this.el.mapPointer;
    if (pointer) {
      const at =
        expanded || map.collapsed || !destination
          ? null
          : edgePointer(ego, destination, { span: map.followSpan, northUp: map.northUp }, POINTER_INSET);
      setHidden(pointer, !at);
      if (at) {
        pointer.style.left = `${(at.u * 100).toFixed(1)}%`;
        pointer.style.top = `${(at.v * 100).toFixed(1)}%`;
        pointer.firstElementChild.style.transform = `rotate(${at.angle}deg)`;
        setText(pointer.lastElementChild, formatDistanceIn(at.distance, this.units));
      }
    }
    // (a new destination joins the recents)
    const key = destination ? `${destination.x.toFixed(1)},${destination.y.toFixed(1)}` : "";
    if (key !== this.destinationKey) {
      this.destinationKey = key;
      this.destination = destination ? { x: destination.x, y: destination.y } : null;
      if (destination) this.places.visit(this.namedPlace(destination));
      setText(this.placeStatus, this.places.unsaved ? "Changes to your places last for this visit only." : "");
      this.placesVersion = null;
    }
    this.renderPlaces(ego, expanded);
  }

  renderPlaces(ego, expanded) {
    const box = this.el.mapPlaces;
    if (!box) return;
    const rows = expanded ? this.places.rows(ego) : [];
    setHidden(box, !expanded || (!rows.length && !this.destination));
    if (!expanded) return;
    const version = `${rows.map((r) => `${r.x},${r.y},${r.pinned},${Math.round((r.distance ?? 0) / 10)}`).join(";")}|${this.destinationKey}|${this.units}`;
    if (version === this.placesVersion) return;
    this.placesVersion = version;
    const pinned = isPinned(this.places.pinned, this.destination);
    if (this.el.mapPlacesPin) {
      setHidden(this.el.mapPlacesPin, !this.destination);
      this.el.mapPlacesPin.setAttribute("aria-pressed", String(pinned));
      const label = this.places.unsaved ? "Pinned ★" : "Saved ★";
      setText(this.el.mapPlacesPin, pinned ? label : "Save destination");
    }
    setHidden(this.el.mapPlacesClear, !this.places.recents.length);
    // Keep a focused button attached while the car moves and its distance changes.
    const list = this.el.mapPlacesList;
    const items = new Map();
    for (const [index, row] of rows.entries()) {
      const key = JSON.stringify([row.x, row.y, row.name, row.pinned]);
      const item =
        this.placeItems?.get(key) ??
        h(
          "li",
          {},
          h(
            "button",
            {
              type: "button",
              class: "chip-button place",
              "data-pinned": String(row.pinned),
              title: row.pinned
                ? "A saved place: select to drive there"
                : "A recent destination: select to drive there",
              onclick: () => {
                this.setDestination?.([row.x, row.y]);
                this.minimap?.setExpanded?.(false);
              },
            },
            `${row.pinned ? "★ " : ""}${row.name}`,
            h("small"),
          ),
        );
      items.set(key, item);
      const distance = row.distance === null ? "" : ` · ${formatDistanceIn(row.distance, this.units)}`;
      setText(item.querySelector("small"), distance);
      const current = list.children[index];
      if (item !== current) list.insertBefore(item, current ?? null);
    }
    while (list.children.length > rows.length) list.lastElementChild.remove();
    this.placeItems = items;
  }

  initSettingsSearch() {
    const { settingsSearch: box, settingsSearchResults: list, settings } = this.el;
    if (!box || !list || !settings) return;
    const close = () => {
      this.found = [];
      setHidden(list, true);
      list.replaceChildren();
    };
    const choose = (entry) => {
      box.value = "";
      close();
      revealSetting(entry, (tab) => this.hud.selectSettingsTab(tab));
    };
    box.addEventListener("input", () => {
      // (read afresh: sections are added after the page loads, and a tab may be hidden)
      const found = searchSettings(
        settingsIndex(settings).filter(
          (entry) => !this.hud.el.settingsTabs.find((t) => t.dataset.settingsTab === entry.tab)?.hidden,
        ),
        box.value,
      );
      this.found = found;
      if (!box.value.trim()) return close();
      list.replaceChildren(
        ...(found.length
          ? found.map((entry) =>
              h(
                "li",
                {},
                h(
                  "button",
                  { type: "button", class: "chip-button", onclick: () => choose(entry) },
                  entry.name,
                  h("small", {}, ` · ${[entry.tabName, entry.section].filter(Boolean).join(" › ")}`),
                ),
              ),
            )
          : [h("li", { class: "muted" }, "No setting matches. Try another word, such as sound or snow.")]),
      );
      setHidden(list, false);
    });
    box.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !list.hidden && this.found?.length) {
        event.preventDefault();
        choose(this.found[0]);
      } else if (event.key === "Escape" && box.value) {
        event.preventDefault();
        event.stopPropagation();
        box.value = "";
        close();
      } else if (event.key === "ArrowDown" && !list.hidden) {
        event.preventDefault();
        list.querySelector("button")?.focus();
      }
    });
  }

  initBackup() {
    const { prefsExport, prefsImport, prefsImportFile: file, prefsReset, prefsBackupStatus: status } = this.el;
    const store = this.storage;
    const say = (text) => setText(status, text);
    say(backupNote(collectPreferences(store)));
    prefsExport?.addEventListener("click", () => {
      const values = collectPreferences(store);
      downloadBlob("jev-fsd-settings.json", new Blob([backupText(values)], { type: "application/json;charset=utf-8" }));
      say(`Exported ${backupNote(values).replace(" on this device", "")}`);
    });
    prefsImport?.addEventListener("click", () => file?.click());
    file?.addEventListener("change", async () => {
      const chosen = file.files?.[0];
      file.value = "";
      if (!chosen) return;
      if (chosen.size > BACKUP_MAX_BYTES) return say(BACKUP_TOO_LARGE);
      say(this.importBackup(await chosen.text()));
    });
    prefsReset?.addEventListener("click", () => {
      // (two selects within five seconds: the first only arms it)
      if (!this.resetArmed) {
        this.resetArmed = true;
        setText(prefsReset, "Select again to reset");
        this.resetTimer = setTimeout(() => {
          this.resetArmed = false;
          setText(prefsReset, "Reset all settings");
        }, 5000);
        return;
      }
      clearTimeout(this.resetTimer);
      this.resetArmed = false;
      setText(prefsReset, "Reset all settings");
      const removed = clearPreferences(store);
      say(`Reset ${removed} saved choice${removed === 1 ? "" : "s"}. Reloading…`);
      this.reload();
    });
  }

  // Reads a backup's text into storage; returns what to tell the driver.
  importBackup(text) {
    const { preferences, skipped, error } = parseBackup(text);
    if (error) return error;
    const stored = restorePreferences(preferences, this.storage);
    this.reload();
    return `Imported ${stored} choice${stored === 1 ? "" : "s"}${skipped ? `, skipped ${skipped}` : ""}. Reloading…`;
  }

  reload() {
    if (this.storage) return; // (a detached HUD under test keeps its page)
    setTimeout(() => globalThis.location?.reload(), 900);
  }

  initHelp() {
    const { keysFilter: box, keysHelp: help, keysNoMatch: none } = this.el;
    if (!box || !help) return;
    const apply = () => {
      const shown = filterHelp(help, box.value);
      setHidden(none, shown > 0);
      const start = help.querySelector(".keys-start");
      if (start) setHidden(start, box.value.trim() !== "");
    };
    box.addEventListener("input", apply);
    box.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (!box.value) return this.hud.toggleKeys(false);
      box.value = "";
      apply();
    });
  }

  initVoice() {
    const { voiceGuidance: toggle, voiceRate: rate, voiceName: name, voiceTest: test } = this.el;
    const voice = this.voice;
    if (!voice.available) {
      for (const el of [toggle, rate, name, test]) if (el) el.disabled = true;
      if (toggle) toggle.parentElement.title = "This browser has no speech to speak guidance with";
    }
    this.check(toggle, "voice-guidance", false, (on) => {
      voice.setEnabled(on);
      this.voiceCues.reset();
    });
    const rates = Object.keys(VOICE_RATES);
    this.select(
      rate,
      preference("voice-rate", "normal", this.storage, { valid: (v) => rates.includes(v) }),
      rates,
      (r) => voice.setRate(r),
    );
    const savedName = preference("voice-name", "", this.storage);
    voice.voiceName = savedName.read();
    const list = () => {
      if (!name) return;
      const voices = voice.voices();
      name.replaceChildren(
        h("option", { value: "" }, "Browser default"),
        ...voices.map((v) => h("option", { value: v.name }, `${v.name} (${v.lang})`)),
      );
      name.value = voices.some((v) => v.name === voice.voiceName) ? voice.voiceName : "";
    };
    list();
    voice.synth?.addEventListener?.("voiceschanged", list);
    name?.addEventListener("change", () => {
      voice.voiceName = name.value;
      savedName.write(name.value);
    });
    test?.addEventListener("click", () => {
      const was = voice.enabled;
      voice.enabled = voice.available;
      voice.say("In 200 metres, turn left. This is the voice for guidance.");
      this.captions?.show?.("voice", "Voice: In 200 metres, turn left. This is the voice for guidance.", 3500);
      voice.enabled = was;
    });
    // (the engine and the road quieten while the voice speaks)
    voice.onSpeaking = (on) => this.audio?.setVoiceDuck?.(on);
    if (this.el.voiceVolume) this.el.voiceVolume.disabled = !voice.available;
    this.percentage(this.el.voiceVolume, this.el.voiceVolumeValue, "voice-volume", 10, (volume) => {
      voice.volume = volume;
    });
    if (this.el.voiceAlerts) this.el.voiceAlerts.disabled = !voice.available;
    this.check(this.el.voiceAlerts, "voice-alerts", false, (on) => {
      this.voiceAlerts = on;
    });
    if (this.hud) {
      this.hud.onAlert = (text) => {
        if (this.voiceAlerts && voice.enabled) this.speak(sentenceCase(text));
      };
    }
  }

  // Says a line with the voice (when voice guidance is on) and captions it, so the words can be read.
  speak(text) {
    if (!this.voice.say(text)) return false;
    this.captions?.show?.("voice", `Voice: ${text}`, 3500);
    return true;
  }

  initAids() {
    this.check(this.el.turnChime, "turn-chime", false, (on) => {
      this.turnChime = on;
    });
    this.check(this.el.speedLimiter, "speed-limiter", false, (on) => {
      this.assistState.limiter = on;
      this.syncAssist();
    });
    this.check(this.el.speedSteer, "speed-steer", false, (on) => {
      this.assistState.speedSteer = on;
      this.syncAssist();
    });
  }

  // The input takes the assists only while one is on, so with none it is exactly what was asked for.
  syncAssist() {
    const { limiter, speedSteer } = this.assistState;
    this.input?.setAssist?.(limiter || speedSteer || this.assists.cruise.active ? this.assists : null);
  }

  // Cruise control (the N key): hold the speed the car has now, or cancel.
  toggleCruise() {
    const cruise = this.assists.cruise;
    const s = this.state;
    if (cruise.active) {
      cruise.cancel();
      this.hud?.badge("Cruise control off", "", 1200);
    } else if (!s.manual || s.paused) {
      this.hud?.badge("Cruise control works while you drive by hand", "", 2200);
    } else if (cruise.set(s.speed) === null) {
      this.hud?.badge("Cruise control needs at least 15 km/h", "", 2200);
    } else {
      this.hud?.badge(
        `Cruise control set · ${Math.round(speedIn(cruise.target, this.units))} ${unitLabel(this.units)}`,
        "",
        1800,
      );
    }
    this.syncAssist();
    return cruise.active;
  }

  // 7 and 9: the set speed down or up by 5 km/h.
  adjustCruise(steps) {
    const target = this.assists.cruise.adjust(steps);
    if (target === null) return null;
    this.hud?.badge(`Cruise control · ${Math.round(speedIn(target, this.units))} ${unitLabel(this.units)}`, "", 1200);
    return target;
  }

  initTools() {
    const { focusMode, fullscreenToggle: full, copyReport } = this.el;
    this.focusSaved = preference("focus-mode", false, this.storage);
    focusMode?.addEventListener("click", () => this.setFocusMode(!this.focusOn));
    this.setFocusMode(this.focusSaved.read(), false);
    const doc = globalThis.document;
    if (full && doc?.fullscreenEnabled) {
      full.hidden = false;
      full.addEventListener("click", () => {
        if (doc.fullscreenElement) doc.exitFullscreen?.();
        else
          doc.documentElement
            .requestFullscreen?.()
            .catch(() => this.hud?.badge("Full screen is blocked here", "", 1800));
      });
      doc.addEventListener("fullscreenchange", () => {
        const on = !!doc.fullscreenElement;
        full.setAttribute("aria-pressed", String(on));
        setText(full, on ? "Exit full screen" : "Full screen");
      });
    }
    copyReport?.addEventListener("click", async () => {
      const s = this.state;
      const text = driveReportText({
        world: this.worldName(),
        ego: s.ego,
        road: s.road,
        driver: this.root.querySelector?.("#drive-mode")?.textContent ?? "",
        t: this.trip.time,
        href: globalThis.location?.href,
        userAgent: globalThis.navigator?.userAgent,
      });
      const copied = await copyText(text);
      this.flashLabel(copyReport, copied ? "Copied" : "Blocked", "Copy report");
    });
    if (this.input) {
      const previous = this.input.onDevice;
      const name = { keyboard: "Keyboard", gamepad: "Gamepad", wheel: "Steering wheel", touch: "Touch", tilt: "Tilt" };
      this.input.onDevice = (kind) => {
        previous?.(kind);
        setText(this.el.lastDevice, `Driving with: ${name[kind] ?? "another device"}`);
      };
    }
  }

  // Focus mode: only guidance, the instruments and notices stay; Settings and dialogs still open.
  setFocusMode(on, remember = true) {
    const { hud, focusMode } = this.el;
    const active = hud?.ownerDocument?.activeElement;
    this.focusOn = !!on;
    if (hud) hud.dataset.focus = String(this.focusOn);
    // Keep the way out available even when More was closed before F or on reload.
    const more = this.hud?.el?.tripMore;
    if (more) more.hidden = !this.focusOn && !this.hud.layout.get().tripMore;
    focusMode?.setAttribute("aria-pressed", String(this.focusOn));
    // F can hide the focused toolbar button. Leaving can hide the focus
    // button itself when More or the compact Menu is closed.
    if (active && hud.contains(active) && !active.getClientRects().length) {
      const buttons = this.focusOn
        ? [focusMode]
        : [this.hud?.el?.tripMoreToggle, this.root.querySelector("#compact-menu")];
      buttons.find((button) => button?.getClientRects().length)?.focus({ preventScroll: true });
    }
    if (remember) {
      this.focusSaved?.write(this.focusOn);
      this.hud?.badge(this.focusOn ? "Focus mode on · F to leave" : "Focus mode off", "", 1500);
    }
    return this.focusOn;
  }

  initGarage() {
    const { garageRandom: random, vehicleDetailsRows: rows } = this.el;
    random?.addEventListener("click", () => {
      const pick = (selector) => {
        const options = [...this.root.querySelectorAll(selector)].filter(
          (b) => b.getAttribute("aria-pressed") !== "true",
        );
        return options[Math.floor(Math.random() * options.length)] ?? null;
      };
      pick(".paint-option")?.click();
      pick(".vehicle-option")?.click();
    });
    if (rows) {
      let pressed = null;
      const show = () => {
        // (asked every frame: look for the chosen vehicle again only when it is another)
        if (pressed?.isConnected && pressed.getAttribute("aria-pressed") === "true") return;
        pressed = this.root.querySelector('.vehicle-option[aria-pressed="true"]');
        const id = pressed?.dataset.vehicle;
        if (!id || id === this.detailsFor) return;
        this.detailsFor = id;
        rows.replaceChildren(
          ...vehicleDetails(getVehicleModel(id)).flatMap(([label, value]) => [h("dt", {}, label), h("dd", {}, value)]),
        );
      };
      show();
      this.showVehicleDetails = show;
      this.root.querySelector("#vehicle-options")?.addEventListener("click", () => setTimeout(show, 0));
    }
  }

  // The keys this module adds (ui/input.js lists them): Y, G, U, N, 7, 9 and F.
  bindKeys() {
    const actions = this.input?.actions;
    if (!actions) return;
    actions.lastNotice = () => {
      if (!this.hud.repeatLast()) this.hud.badge("No notices yet on this drive", "", 1200);
    };
    actions.settings = () => this.hud.sheet.key();
    actions.tripStatus = () => this.speakTrip();
    actions.cruise = () => this.toggleCruise();
    actions.cruiseSlower = () => this.adjustCruise(-1);
    actions.cruiseFaster = () => this.adjustCruise(1);
    actions.focusMode = () => this.setFocusMode(!this.focusOn);
  }

  speakTrip() {
    const s = this.state;
    const line = tripStatusLine(s.nav, {
      speed: s.speed,
      limit: s.limit,
      clockHour: s.clockHour,
      units: this.units,
      clockStyle: this.clockStyle,
    });
    this.announce(line, { force: true });
    return line;
  }

  // Another drive on this street (main.js): the trip, the incidents and what has been said start again.
  newDrive() {
    this.trip.reset();
    this.tripVersion = null;
    this.incidents = new IncidentTally();
    this.voice.stop(); // (or its first line would wait for the last drive's to end)
    this.voiceCues.reset();
    this.assists.cruise.cancel();
    this.examiner = false;
    this.stepsFor = this.announcedRoute = this.chimeTurn = undefined;
    this.pausedByBlur = false;
  }

  // Once per completed physics step. A render frame can contain several steps or none.
  sampleTrip({ ego, _road, violations }, dt, autopilot) {
    const before = this.trip.distance;
    this.trip.sample(ego, dt, { limit: _road?.limit, grace: SPEED_GRACE_MPS, autopilot });
    const driven = this.trip.distance - before;
    const total = this.odometer.total;
    this.odometer.add(driven);
    this.incidents.note(incidentCount(violations), driven);
    const mark = odometerMark(total, this.odometer.total, this.units);
    if (mark) this.hud?.badge(`Odometer: ${mark} driven on this device`, "", 2500);
  }

  // Once a frame, after the HUD's own update.
  frame({
    ego = null,
    road = null,
    nav = null,
    route = null,
    destination = null,
    autopilot = false,
    paused = false,
    reviewing = false,
    dt = 0,
    clockHour = null,
    violations = null,
    totals = null,
    controls = null,
  } = {}) {
    const speed = Number.isFinite(ego?.v) ? ego.v : 0;
    const limit = Number.isFinite(road?.limit) && road.limit > 0 ? road.limit : null;
    const manual = !autopilot && !reviewing;
    this.state = { ego, road, nav, speed, limit, manual, paused, reviewing, clockHour };
    this.assistState.speed = speed;
    this.assistState.limit = limit;
    // (cruise ends when the autopilot takes over, the drive pauses or a replay opens)
    const cruise = this.assists.cruise;
    if (cruise.active && (!manual || paused)) cruise.cancel();
    if (cruise.active !== this.cruiseShown) {
      this.cruiseShown = cruise.active;
      this.syncAssist();
    }
    setHidden(this.el.cruiseSpeed, !cruise.active);
    if (cruise.active) setText(this.el.cruiseSpeed, `CRUISE ${Math.round(speedIn(cruise.target, this.units))}`);
    // (the limiter's lamp lights while it holds the accelerator back)
    const easing =
      this.assistState.limiter &&
      manual &&
      !paused &&
      !!this.input &&
      this.input.rawThrottle - this.input.throttle > 0.02;
    setHidden(this.el.limiterLamp, !easing);
    this.hud?.look?.setHour?.(clockHour);
    if (paused || reviewing) this.trip.sample(ego, 0, { paused: true });
    this.renderTrip();
    this.renderDirections(route, nav, limit);
    // (the world keeps a destination as [x, y])
    const target = Array.isArray(destination) ? { x: destination[0], y: destination[1] } : destination;
    this.renderMap(ego, [target?.x, target?.y].every(Number.isFinite) ? target : null);
    if (this.voice.enabled && !this.examiner && !paused && !reviewing)
      for (const line of this.voiceCues.frame(nav, { speed, units: this.units })) this.speak(line);
    this.chime(nav, speed, manual && !paused);
    if (this.showInputs) {
      setHidden(this.el.inputBars, !manual || !controls);
      if (manual && controls) this.renderInputs(controls);
    }
    if (this.showClock) setText(this.el.clusterClock, formatClockIn(clockHour, this.clockStyle));
    if (this.showFps) {
      const fps = this.frameRate.sample(dt);
      const now = globalThis.performance?.now() ?? 0;
      if (fps !== null && now - this.lastSlow > 500) {
        this.lastSlow = now;
        setText(this.el.clusterFps, `${Math.round(fps)} fps`);
      }
    }
    // (the paused card, while a drive by hand is held)
    // (a dialog, or the card before a road test, says it already)
    const covered = this.root.querySelector?.("dialog[open], .road-test-start");
    const veil = !!this.pauseVeil && paused && !reviewing && !autopilot && !covered;
    setHidden(this.el.pauseVeil, !veil);
    if (veil)
      setText(
        this.el.pauseVeilDetail,
        `${this.trip.distance >= 10 ? `${formatTripDistance(this.trip.distance, this.units)} in ${formatStamp(this.trip.time)} so far. ` : ""}${
          this.pausedByBlur
            ? "Paused when the window lost focus. Press P or select Resume."
            : "Press P or select Resume."
        }`,
      );
    if (!paused) this.pausedByBlur = false;
    this.renderPilot(totals, violations);
    this.showVehicleDetails?.();
  }

  // Two soft notes as a turn comes within reach, once a turn, with sound on.
  chime(nav, speed, driving) {
    const turning = nav && !nav.arrived && nav.next_turn && nav.next_turn !== "none" && Number.isFinite(nav.turn_in_m);
    const key = turning ? `${nav.next_turn}:${Math.round((nav.remaining_m - nav.turn_in_m) / 5)}` : null;
    if (key !== this.chimeTurn) {
      this.chimeTurn = key;
      this.chimed = false;
    }
    if (!turning || this.chimed || nav.turn_in_m > Math.max(120, Math.abs(speed) * 6)) return false;
    if (!this.turnChime || !driving) return false;
    this.chimed = true;
    if (this.audio?.enabled) this.audio.turnChime?.();
    this.captions?.show?.("turn-chime", "Turn chime", 1200);
    return true;
  }

  renderInputs({ steer = 0, throttle = 0, brake = 0 }) {
    const pct = (v) => `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
    this.el.inputSteer?.style.setProperty("--steer", String(Math.max(-1, Math.min(1, steer))));
    this.el.inputThrottle?.style.setProperty("--amount", pct(throttle));
    this.el.inputBrake?.style.setProperty("--amount", pct(brake));
    const label = `Steering ${Math.round(Math.abs(steer) * 100)}% ${steer < -0.02 ? "left" : steer > 0.02 ? "right" : "centred"}, accelerator ${pct(throttle)}, brake ${pct(brake)}`;
    if (this.el.inputBars && this.el.inputBars.getAttribute("aria-label") !== label)
      this.el.inputBars.setAttribute("aria-label", label);
  }

  // The Pilot tab's latency trend and totals, and the Incidents tab's last incident and rate.
  renderPilot(totals, violations) {
    const layout = this.hud?.layout.get();
    if (!layout?.insights) return;
    if (layout.insightsTab === "pilot") {
      const latencies = this.hud.latencies ?? [];
      // (Rules answers at once: a flat line at 0 ms says nothing)
      const points = latencies.some((v) => v > 0) ? sparkPoints(latencies) : "";
      setHidden(this.el.latencyTrend, !points);
      if (points) {
        const line = this.el.latencySpark?.querySelector("polyline");
        if (line && line.getAttribute("points") !== points) line.setAttribute("points", points);
        const ms = (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
        setText(this.el.latencyRange, `${ms(Math.min(...latencies))} to ${ms(Math.max(...latencies))}`);
      }
      const line = pilotTotals(latencies, totals, violations?.fallbacks || 0);
      setHidden(this.el.pilotTotals, !line);
      setText(this.el.pilotTotals, line);
    } else if (layout.insightsTab === "incidents") {
      const incident = incidentCount(violations) ? this.hud.lastIncident : null;
      setHidden(this.el.lastIncident, !incident);
      if (incident) {
        const ago = Math.max(0, this.hud.noticeTime() - incident.t);
        setText(this.el.lastIncident, `Last: ${sentenceCase(incident.text)} · ${formatStamp(ago)} ago`);
      }
      const { count, distance, lastAt } = this.incidents;
      const streak = count ? cleanStreak(distance, lastAt, this.units) : "";
      setHidden(this.el.cleanStreak, !streak);
      setText(this.el.cleanStreak, streak);
      const rate = incidentRate(count, distance, this.units);
      setHidden(this.el.incidentRate, !rate);
      setText(this.el.incidentRate, rate);
    }
  }
}

// The garage's Dimensions rows for a vehicle model: size, weight and the turning circle its
// wheelbase and steering lock give.
export function vehicleDetails(model) {
  // (a garage model keeps its simulation figures in `spec`)
  const spec = model?.spec ?? model;
  if (!spec) return [];
  const m = (v) => `${Number(v).toFixed(2)} m`;
  const rows = [];
  if (Number.isFinite(spec.length)) rows.push(["Length", m(spec.length)]);
  if (Number.isFinite(spec.width)) rows.push(["Width", m(spec.width)]);
  if (Number.isFinite(spec.wheelbase)) rows.push(["Wheelbase", m(spec.wheelbase)]);
  if (Number.isFinite(spec.mass)) rows.push(["Mass", `${Math.round(spec.mass).toLocaleString("en-US")} kg`]);
  const lock = spec.maxSteer ?? (32 * Math.PI) / 180;
  if (Number.isFinite(spec.wheelbase) && lock > 0)
    rows.push(["Turning circle", `${((2 * spec.wheelbase) / Math.sin(lock)).toFixed(1)} m`]);
  return rows;
}
