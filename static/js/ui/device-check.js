// The device check (`?check=1`): one tap drives a fixed route on Low for a minute, on High for a minute and on
// the setting this kind of device is judged on for ten, then says in plain words whether it met the goal.
// main.js loads this file only for that address; nothing of it runs in an ordinary drive.
//
// All three drives run in one page. Each starts by rewinding the simulation to the checkpoint taken before the
// first (lab/recorder.js), so every drive meets the same traffic on the same streets. A reload for each would
// start the same too, but Safari grants a page the screen wake lock only after a tap on that page, so an
// iPhone left alone would lock its screen during the second drive. Finished drives are kept in the browser's
// storage as well, for the reload that a crash or lost graphics force.
import { actionButton, appUrl, copyText, h } from "../common.js";
import { DriveRecorder } from "../lab/recorder.js";
import { CheckLoop } from "./device-check-route.js";
import {
  DEVICES,
  checkExport,
  checkLegs,
  deviceKind,
  goalText,
  legName,
  legNumbers,
  legSeconds,
  readResult,
  softwareRenderer,
  timeLeft,
} from "./device-check-result.js";
import { describeStartup } from "./drive-timing.js";
import { downloadBlob } from "./export.js";

const SAVED_KEY = "jev-fsd-device-check";
const SAVED_FOR_MS = 24 * 3600 * 1000;
// The card's text while driving changes this often, a few times in a thousand frames.
const PROGRESS_MS = 5000;

const REASONS = {
  hidden: "You left this page, or the screen locked.",
  resized: "The screen turned, or the window changed size.",
  graphics: "The browser lost its graphics. Phones do this when they run short of memory.",
  stopped: "You stopped it.",
  closed: "The page closed or reloaded during this drive.",
  frames: "The browser stopped drawing.",
  drive: "The drive stopped early.",
};

const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.content || null;

function thisDevice() {
  const { platform, maxTouchPoints } = navigator;
  return deviceKind({ coarse: matchMedia("(pointer: coarse)").matches, platform, touchPoints: maxTouchPoints });
}

// Before the street is built: choose the setting it loads on, the one this device is judged on.
export function deviceCheck(params) {
  const kind = thisDevice();
  params.set("quality", DEVICES[kind].quality);
  const style = h("link", { rel: "stylesheet", href: new URL("../../css/device-check.css", import.meta.url).href });
  document.head.append(style);
  return new DeviceCheck(kind);
}

class DeviceCheck {
  constructor(kind) {
    this.kind = kind;
    // Only a browser test sets this, before the page loads. A shortened result says that it is not evidence.
    this.shortened = globalThis.__deviceCheckSeconds ?? null;
    this.legs = checkLegs(kind, this.shortened ?? {});
    this.records = {};
    this.reasons = {};
    this.skipped = new Set();
    this.run = null; // the drive under way
    this.startup = null;
    this.startedAt = null;
    this.loads = 1;
    this.lock = null;
    this.lockRequest = null;
    this.lockState = "not asked";
    this.notes = "";
    this.dialog = h("dialog", { class: "device-check", "aria-labelledby": "device-check-title" });
    this.dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      if (this.run) this.interrupt("stopped");
    });
    // (a browser lets a second Escape close any dialog: the check is all this page is for)
    this.dialog.addEventListener("close", () => {
      if (this.run) this.interrupt("stopped");
      if (!this.dialog.open) this.dialog.showModal();
    });
  }

  // `app`: the running app (window.__jev). `begin` and `extend` give the driver its first route and the next;
  // `rewind` restores a recorder's first frame and leaves the world paused (main.js).
  mount({ app, readout, context, begin, extend, rewind }) {
    Object.assign(this, { app, readout, context, extend, rewind });
    const { world, view, map } = app;
    world.paused = true;
    readout.setVisible(false);
    document.title = "Device check · OpenStreetDrive";
    const gl = view.renderer.getContext();
    this.graphicsLost = gl.isContextLost(); // (while the street was built, before anything here could hear of it)
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    this.graphics = gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    this.loop = new CheckLoop(map);
    begin(this.loop.lap(world.ego));
    this.start = new DriveRecorder();
    this.start.record(app, true);
    this.watch();
    document.body.append(this.dialog);
    this.restore();
    this.dialog.showModal();
  }

  // Anything that ends a timed drive, for the warm-up as well (frame-stats.js watches the sample itself).
  watch() {
    const { canvas } = this.app.view;
    document.addEventListener("visibilitychange", () => document.hidden && this.interrupt("hidden"));
    canvas.addEventListener("webglcontextlost", () => {
      this.graphicsLost = true;
      if (this.run) this.interrupt("graphics");
    });
    addEventListener("resize", () => {
      const run = this.run;
      if (run && (innerWidth !== run.width || innerHeight !== run.height)) this.interrupt("resized");
    });
  }

  // Called before every simulation step (main.js), so what it does depends on the drive and not on the frame rate.
  step() {
    const { world, autopilot } = this.app;
    const run = this.run;
    if (!run) return;
    run.distance += Math.abs(world.ego.v) / 60;
    if (world.t >= run.warmUntil) run.warm();
    const lap = this.loop.next(this.app);
    if (!lap) return;
    this.extend(lap);
    autopilot.lastStart = -Infinity; // (decide at once on the new route, as a reroute does)
  }

  interrupt(reason) {
    if (!this.run || this.run.reason) return;
    this.run.reason = reason;
    this.app.world.paused = true;
    this.run.abort.abort();
  }

  // Only a reload brings these back.
  get broken() {
    return this.graphicsLost || !!this.app.simulationError;
  }

  nextLeg() {
    return this.legs.find(({ id }) => !this.records[id] && !this.skipped.has(id));
  }

  async drive() {
    this.startedAt ??= new Date().toISOString();
    for (let leg = this.nextLeg(); leg; leg = this.nextLeg()) {
      const reason = await this.driveLeg(leg);
      if (reason) {
        this.reasons[leg.id] = reason;
        this.save();
        this.releaseLock();
        this.showInterrupted(leg);
        return;
      }
      delete this.reasons[leg.id];
      this.save();
    }
    this.releaseLock();
    this.showResult();
  }

  // Rewind, warm up and time one drive. Returns why it was interrupted, or null.
  async driveLeg(leg) {
    const { world, view, hud } = this.app;
    const abort = new AbortController();
    const run = { leg, abort, reason: null, distance: 0, width: innerWidth, height: innerHeight };
    const stopped = new Promise((_, reject) =>
      abort.signal.addEventListener("abort", () => reject(new Error("stopped"))),
    );
    stopped.catch(() => {});
    this.run = run;
    this.save(leg.id);
    this.showProgress(leg);
    try {
      this.rewind(this.start);
      if (view.quality !== leg.quality) {
        view.setQuality(leg.quality);
        hud.setQuality(view.quality);
      }
      // (the first frames on a setting would otherwise stop for its shader programs)
      await Promise.race([view.precompile(), stopped]);
      const warm = new Promise((resolve) => (run.warm = resolve));
      run.warmUntil = world.t + leg.warm;
      world.paused = false;
      await Promise.race([warm, stopped]);
      const from = { t: world.t, distance: run.distance };
      const started = new Date().toISOString();
      run.timedFrom = performance.now();
      const timing = await this.readout.measureDrive(leg.seconds, { signal: abort.signal });
      this.records[leg.id] = {
        leg: leg.id,
        requested_s: leg.seconds,
        started_at: started,
        browser: navigator.userAgent,
        graphics: this.graphics,
        viewport: { width: innerWidth, height: innerHeight, pixel_ratio: devicePixelRatio },
        ...this.context(),
        ...(this.shortened ? { shortened: true } : {}),
        drive: { from_t: from.t, to_t: world.t, distance_m: Math.round(run.distance - from.distance) },
        timing,
      };
      return null;
    } catch (error) {
      if (run.reason) return run.reason;
      console.warn("Device check:", error);
      if (/no closing frame/.test(error.message)) return "frames";
      return /resolution/.test(error.message) ? "resized" : "drive";
    } finally {
      world.paused = true;
      clearInterval(run.clock);
      this.run = null;
    }
  }

  // A screen that locks ends the check, so ask first and say so if the answer is no.
  async keepAwake() {
    const asking = navigator.wakeLock?.request("screen");
    if (!asking) {
      this.lockState = "unsupported";
      return false;
    }
    this.lockRequest = asking;
    let timer;
    try {
      const granted = asking.then((lock) => {
        if (this.lockRequest !== asking) {
          lock.release().catch(() => {}); // (the request timed out or the drive ended)
          return false;
        }
        this.lock = lock;
        this.lockState = "held";
        lock.addEventListener("release", () => {
          if (this.lock !== lock || !this.run || document.hidden) return;
          this.lockState = "lost"; // (low battery, say: ask once more, and go on either way)
          this.keepAwake();
        });
        return true;
      });
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(reject, 3000);
      });
      return await Promise.race([granted, timeout]);
    } catch {
      if (this.lockRequest === asking) this.lockState = "refused";
      return false;
    } finally {
      clearTimeout(timer);
      if (this.lockRequest === asking) this.lockRequest = null;
    }
  }

  releaseLock() {
    const lock = this.lock;
    this.lockRequest = null;
    this.lock = null;
    lock?.release().catch(() => {});
  }

  async go({ anyway = false } = {}) {
    if (this.starting) return;
    this.starting = true;
    const awake = await this.keepAwake();
    this.starting = false;
    if (!awake && !anyway) this.showRefused();
    else this.drive();
  }

  // ---- what is kept for a reload ----

  save(running = null) {
    const { records, reasons, startedAt, loads, notes, lockState } = this;
    const skipped = [...this.skipped];
    const state = { at: Date.now(), build: meta("jev-commit"), kind: this.kind, shortened: this.shortened };
    Object.assign(state, {
      records,
      reasons,
      skipped,
      startedAt,
      loads,
      notes,
      lockState,
      running,
      startup: this.startupRecord(),
    });
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify(state));
    } catch {
      // (private window or full storage: the check goes on, and a reload starts it over)
    }
  }

  forget() {
    try {
      localStorage.removeItem(SAVED_KEY);
    } catch {
      // (blocked storage kept nothing)
    }
    Object.assign(this, { records: {}, reasons: {}, startedAt: null, loads: 1, startup: null, lockState: "not asked" });
    this.skipped.clear();
  }

  startupRecord() {
    return this.startup ?? this.readout.startup ?? null;
  }

  restore() {
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(SAVED_KEY));
    } catch {
      // (unreadable or blocked: start afresh)
    }
    const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
    const same =
      object(saved?.records) &&
      saved.build === meta("jev-commit") &&
      saved.kind === this.kind &&
      JSON.stringify(saved.shortened) === JSON.stringify(this.shortened) &&
      Number.isFinite(saved.at) &&
      Date.now() - saved.at < SAVED_FOR_MS;
    if (!same) return this.showStart();
    const { records, reasons, startedAt, notes, startup, lockState = "not asked" } = saved;
    // Check the whole snapshot before keeping any of it. A missing distance or elapsed time can
    // bypass the movement check, and an incomplete timing would prevent the dialog from opening.
    const legFor = (id) => this.legs.find((leg) => leg.id === id);
    const pending = (id) => legFor(id) && !records[id];
    const measured = (value) => Number.isFinite(value) && value >= 0;
    const measurements = (values) => object(values) && Object.values(values).every(measured);
    const first = startup?.timing;
    if (
      startup != null &&
      (!measurements(first?.phases_ms) ||
        ![first.first_frame_ms, first.controls_ready_ms, first.programs_before_draw, first.programs_after_draw].every(
          measured,
        ) ||
        (first.buffers != null && !measurements(first.buffers)))
    )
      return this.showStart();
    const finished = ([id, record]) => {
      const leg = legFor(id);
      const timing = record?.timing;
      return (
        leg &&
        record?.leg === id &&
        record.requested_s === leg.seconds &&
        (!this.shortened || record.shortened === true) &&
        (record.graphics == null || typeof record.graphics === "string") &&
        timing?.quality?.quality === leg.quality &&
        (timing.spikes == null ||
          (measurements(timing.spikes.causes) && measured(timing.spikes.over_threshold ?? 0))) &&
        [
          record.drive?.distance_m,
          timing.elapsed_s,
          timing.fps,
          timing.median_ms,
          timing.p95_ms,
          timing.p99_ms,
          timing.stalls_over_50_ms,
          timing.sim_per_wall,
          timing.width,
          timing.height,
          timing.quality.pixel_ratio,
        ].every(measured) &&
        Math.round(timing.elapsed_s * 1000) >= leg.seconds * 1000
      );
    };
    if (
      !object(reasons) ||
      !Object.entries(reasons).every(
        ([id, why]) => pending(id) && typeof why === "string" && Object.hasOwn(REASONS, why),
      ) ||
      !Array.isArray(saved.skipped) ||
      !saved.skipped.every(pending) ||
      (saved.running != null && !pending(saved.running)) ||
      !Number.isSafeInteger(saved.loads) ||
      saved.loads < 1 ||
      typeof notes !== "string" ||
      !Object.entries(records).every(finished)
    )
      return this.showStart();
    Object.assign(this, { records, reasons, startedAt, notes, startup, lockState, loads: saved.loads + 1 });
    this.skipped = new Set(saved.skipped);
    if (saved.running) this.reasons[saved.running] = "closed";
    const next = this.nextLeg();
    if (next && this.reasons[next.id]) this.showInterrupted(next);
    else if (Object.keys(records).length) this.showResult();
    else this.showStart();
  }

  // ---- what is on screen ----

  show(state, title, ...body) {
    this.dialog.dataset.state = state;
    const heading = h("h2", { id: "device-check-title", tabindex: "-1" }, title);
    this.dialog.replaceChildren(heading, ...body.flat().filter(Boolean));
    this.dialog.scrollTop = 0;
    if (this.dialog.open) heading.focus({ preventScroll: true });
  }

  minutes(legs = this.legs) {
    return Math.max(1, Math.round(legs.reduce((sum, leg) => sum + legSeconds(leg), 0) / 60));
  }

  showStart() {
    this.show(
      "start",
      "Check this device",
      h("p", {}, `One tap drives a set route for about ${this.minutes()} minutes and times every frame.`),
      h(
        "ol",
        {},
        this.legs.map((leg) => h("li", {}, legName(leg))),
      ),
      h("p", {}, goalText(this.kind)),
      h("h3", {}, "Before you start"),
      h(
        "ul",
        {},
        h("li", {}, "Plug it in if you can, and turn off Low Power Mode or battery saver."),
        h("li", {}, "Close other apps and tabs. Silence calls."),
        h(
          "li",
          {},
          "Put it down the way you want it to stay. Turning it, switching apps or locking the screen stops a drive.",
        ),
      ),
      this.softwareNote(),
      h(
        "div",
        { class: "check-actions" },
        actionButton("Start", () => this.go(), "check-primary"),
        this.leaveLink("Not now"),
      ),
      h("p", { class: "muted" }, "Nothing is uploaded."),
    );
  }

  softwareNote() {
    if (!softwareRenderer(this.graphics)) return null;
    const text = "This browser draws with the processor instead of a graphics chip, so the result will not count.";
    return h("p", { class: "check-warning" }, text);
  }

  leaveLink(label) {
    return h("a", { class: "chip-button", href: appUrl() }, label);
  }

  showRefused() {
    const mobile = this.kind === "mobile";
    this.show(
      "refused",
      "The screen may lock",
      h("p", { role: "alert" }, "This browser would not keep the screen on, and a locked screen stops the check."),
      h(
        "p",
        {},
        mobile
          ? "Set the screen to stay on before you leave it. iPhone and iPad: Settings, Display & Brightness, Auto-Lock, Never. Android: Settings, Display, Screen timeout, the longest time."
          : "Set the display to stay on before you leave it: in your system settings, under display, battery or power.",
      ),
      h("p", {}, "Low Power Mode and a low battery are common reasons for a refusal."),
      h(
        "div",
        { class: "check-actions" },
        actionButton("Ask again", () => this.go(), "check-primary"),
        actionButton("Start anyway", () => this.go({ anyway: true })),
      ),
    );
  }

  showProgress(leg) {
    const number = this.legs.indexOf(leg) + 1;
    const after = this.legs.slice(number).filter(({ id }) => !this.records[id] && !this.skipped.has(id));
    const rest = after.reduce((sum, next) => sum + legSeconds(next), 0);
    const { run } = this;
    const whole = legSeconds(leg);
    const since = performance.now();
    const time = h("strong", { class: "check-time" });
    const total = h("span", {});
    const bar = h("i", {});
    const update = () => {
      if (this.broken) return this.interrupt(this.graphicsLost ? "graphics" : "drive");
      // (a slow device takes longer over the warm-up: its last minute does not start until the timing does)
      const gone = (from) => (performance.now() - from) / 1000;
      const left = run.timedFrom ? leg.seconds - gone(run.timedFrom) : Math.max(leg.seconds, whole - gone(since));
      const set = (node, text) => node.textContent !== text && (node.textContent = text);
      set(time, `${timeLeft(left)} left`);
      set(total, rest ? `${timeLeft(Math.max(0, left) + rest)} to go in all` : "Last drive");
      bar.style.width = `${Math.round(Math.min(1, 1 - left / whole) * 100)}%`;
    };
    this.show(
      "driving",
      `${number} of ${this.legs.length} · ${legName(leg)}`,
      h(
        "div",
        { class: "check-progress" },
        time,
        total,
        actionButton("Stop", () => this.interrupt("stopped")),
      ),
      h("div", { class: "check-bar", "aria-hidden": "true" }, bar),
      h("p", {}, "Leave this page open."),
    );
    update();
    run.clock = setInterval(update, PROGRESS_MS);
  }

  showInterrupted(leg) {
    const reason = this.reasons[leg.id];
    const done = this.legs.filter(({ id }) => this.records[id]);
    const kept = done.length ? `Kept: ${done.map(legName).join("; ")}.` : "Nothing was finished before it.";
    const lost = this.broken;
    const again = lost
      ? actionButton("Reload and carry on", () => location.reload(), "check-primary")
      : actionButton("Try this drive again", () => this.go(), "check-primary");
    const later = this.legs.some((next) => next !== leg && !this.records[next.id] && !this.skipped.has(next.id));
    const skip = () => {
      this.skipped.add(leg.id);
      this.save();
      if (lost) location.reload();
      else this.go();
    };
    this.show(
      "interrupted",
      "That drive was interrupted",
      h("p", { role: "alert" }, `${legName(leg)}: ${REASONS[reason]}`),
      reason === "resized" && h("p", {}, "Put it back the way it was, so every drive is drawn at the same size."),
      h("p", {}, kept),
      h(
        "div",
        { class: "check-actions" },
        again,
        later && actionButton("Skip this drive", skip),
        done.length > 0 && actionButton("See the result so far", () => this.showResult()),
        !done.length && this.leaveLink("Leave"),
      ),
    );
  }

  // What the result is read from (device-check-result.js).
  outcome() {
    const { kind, legs, records } = this;
    const reasons = Object.fromEntries(Object.entries(this.reasons).map(([id, reason]) => [id, REASONS[reason]]));
    return { kind, legs, records, reasons, software: softwareRenderer(this.graphics) };
  }

  exported() {
    const about = {
      build: meta("jev-commit"),
      started_at: this.startedAt,
      page_loads: this.loads,
      screen_lock: this.lockState,
    };
    return checkExport({ ...this.outcome(), startup: this.startupRecord(), notes: this.notes, about });
  }

  showResult() {
    const { legs, records } = this;
    const result = readResult(this.outcome());
    const status = h("p", { role: "status" });
    const notes = h("input", {
      type: "text",
      maxlength: 240,
      autocomplete: "off",
      value: this.notes,
      placeholder: "iPhone 17, plugged in",
    });
    notes.addEventListener("input", () => (this.notes = notes.value.trim()));
    notes.addEventListener("change", () => this.save());
    const text = () => `${JSON.stringify(this.exported(), null, 2)}\n`;
    const save = () => {
      downloadBlob("openstreetdrive-device-check.json", new Blob([text()], { type: "application/json" }));
      status.textContent = "Saved to your downloads.";
    };
    const copy = async () => {
      status.textContent = (await copyText(text())) ? "Copied." : "This browser blocked copying. Use Save.";
    };
    const startup = this.startupRecord()?.timing;
    const open = this.nextLeg() ?? legs.find(({ id }) => this.skipped.has(id) && !records[id]);
    this.show(
      "result",
      result.headline,
      h("p", {}, result.goal),
      h(
        "ul",
        { class: "check-legs" },
        result.legs.map(({ leg, state, title, why }) =>
          h(
            "li",
            { "data-state": state },
            h("strong", {}, title),
            why.map((line) => h("span", {}, line)),
            records[leg.id] && legNumbers(records[leg.id]).map((line) => h("span", { class: "check-number" }, line)),
          ),
        ),
      ),
      result.notes.map((line) => h("p", { class: "check-warning" }, line)),
      startup && describeStartup(startup),
      h("label", { class: "check-notes" }, "Which device, and was it plugged in? (optional)", notes),
      h(
        "div",
        { class: "check-actions" },
        this.shareButton(text, status),
        actionButton("Save", save, navigator.canShare ? "chip-button" : "check-primary"),
        actionButton("Copy", copy),
      ),
      status,
      h(
        "p",
        { class: "muted" },
        "Nothing is uploaded. The result stays in this browser until you share, save or copy it.",
      ),
      h(
        "div",
        { class: "check-actions" },
        open &&
          actionButton("Finish the missing drives", () => {
            this.skipped.clear();
            this.save();
            if (this.broken) location.reload();
            else this.go();
          }),
        actionButton("Start over", () => {
          this.forget();
          if (this.broken) location.reload();
          else this.showStart();
        }),
        this.leaveLink("Open the simulator"),
      ),
    );
    this.save();
  }

  // Chromium shares text files but refuses .json (chrome/browser/webshare), so it gets the same text as .txt.
  shareButton(text, status) {
    const name = "openstreetdrive-device-check";
    const types = [
      [`${name}.json`, "application/json"],
      [`${name}.txt`, "text/plain"],
    ];
    if (navigator.userAgentData) types.shift();
    const file = () => new File([text()], types[0][0], { type: types[0][1] });
    if (!navigator.canShare?.({ files: [file()] })) return null;
    return actionButton(
      "Share",
      async () => {
        try {
          await navigator.share({ files: [file()], title: "OpenStreetDrive device check" });
          status.textContent = "Shared.";
        } catch (error) {
          if (error.name === "AbortError") return; // (closed without choosing anyone)
          if (types.length > 1) types.shift();
          status.textContent = "Sharing did not work. Try again, or use Save or Copy.";
        }
      },
      "check-primary",
    );
  }
}
