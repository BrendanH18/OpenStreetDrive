// Drive Lab: the title screen, the drive library and one drive up close, over the live street; and the
// parts of the street's own screen it adds (AI eyes, telemetry, the replay deck, the agent settings).
// The screens are ui/lab-title.js, ui/lab-library.js and ui/lab-detail.js; this keeps them in one dialog,
// moves between them and remembers the way back.
import { showDrive } from "./published-replay.js";
import { DOUBLE_TAP_MS, TAP_SLOP_PX } from "./orbit-controls.js";
import { describe } from "./hud.js";
import { driveIcon } from "./drive-icons.js";
import { cityUrl, titleScreen } from "./lab-title.js";
import { driveLibrary } from "./lab-library.js";
import { drawStreets, showDone } from "./title-backdrop.js";
import { $, appUrl, h } from "../common.js";
import { shown } from "../slices.js";
import { challengeById } from "../lab/challenges.js";
import { agentDefinitions, registerAgent, agentOptionLabel } from "../brain/registry.js";
import { replayPosition } from "../lab/playback.js";
import { checkpointAt, clockText, momentAt } from "./replay-moments.js";
import { ReplayTimeline } from "./replay-timeline.js";

// Opening or closing the replay deck moves the target under the pointer.
// The second tap may reach the canvas, and some touch browsers start a
// new click count there. Only guard the spot that just moved.
function guardReplayTap(first) {
  if (!first.detail) return; // keyboard or assistive activation
  const guard = new AbortController();
  const moved = performance.now();
  const limit = first.pointerType === "touch" ? DOUBLE_TAP_MS : 500;
  const repeat = (event) => {
    // When the tap was made: a busy page may handle it long after.
    if (event.timeStamp - moved > limit) {
      guard.abort();
      return;
    }
    if (event.type !== "pointerdown" && !event.detail) return;
    if (Math.hypot(event.clientX - first.clientX, event.clientY - first.clientY) > TAP_SLOP_PX * 3) return;
    event.preventDefault();
    event.stopPropagation();
  };
  for (const type of ["pointerdown", "mousedown", "click", "dblclick"])
    window.addEventListener(type, repeat, { capture: true, signal: guard.signal });
}

// Numeric positions preserve the display order when a registered feature supplies a line.
const PERCEPTION_FIELDS = [
  [5, "emergency", "Emergency"],
  [6, "bus", "Bus"],
  [7, "crosswalk", "Crosswalk"],
  [8, "school", "School bus"],
  [9, "streetcar", "Streetcar"],
  [10, "crossing", "Rail crossing"],
  [11, "box", "Junction box"],
  [12, "workZone", "Work zone"],
  [13, "closure", "Lane closure"],
  [16, "scramble", "Scramble"],
  [17, "plow", "Snow plow"],
  [18, "cyclist", "Cyclist"],
  [29, "blind", "Blind spot"],
  [30, "lane", "Lane"],
  [32, "zone", "Zone"],
];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const VIEWS = new Set(["title", "library", "drive"]);
// The screens an address was last left on, or none for a page that has not kept any.
const trailOf = (state) => {
  const trail = state?.lab?.trail;
  if (!Array.isArray(trail)) return [];
  return trail.every((v) => VIEWS.has(v?.view) && (v.view !== "drive" || challengeById(v.id))) ? trail : [];
};

export class DriveLab {
  // With `later`, only the menu is made, so it can open while the street is still being built: mount()
  // then adds the parts that need a street, and streetReady() runs what was chosen meanwhile.
  constructor({ city, demo, navigate, later = false, ...street }) {
    this.city = city;
    this.demo = demo;
    this.ready = !later;
    this.choice = null; // what to start once the street is ready: { card, run }
    this.navigate = navigate || ((url) => location.assign(url));
    // The way here from the street: a list of { view, id }, the last one on screen, none on the street.
    // Each step is an entry in the browser's history, so its back button walks the same way.
    this.trail = [];
    this.street = 0; // how many entries back the street is; 0 when the page opened on the menu
    this.walked = Promise.resolve(); // (history moves one step at a time)
    this.walking = null;
    this.library = null;
    this.notice = null; // what went wrong with the last choice, for the title screen
    this.onView = null;
    this.dialog = h(
      "dialog",
      { class: "lab-dialog", "aria-label": "Drive Lab" },
      (this.backdrop = h("div", { class: "lab-backdrop", "aria-hidden": "true" })),
      (this.stage = h("div", { class: "lab-stage" })),
      this.ready
        ? null
        : (this.progressLine = h("div", {
            class: "lab-progress",
            role: "progressbar",
            "aria-label": "Preparing the street",
            "aria-valuemin": "0",
            "aria-valuemax": "100",
          })),
    );
    this.dialog.dataset.street = this.ready ? "ready" : "building";
    this.dialog.addEventListener("click", (ev) => {
      if (!navigate || ev.defaultPrevented || ev.button !== 0 || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey)
        return;
      // All same-tab drives, including the weather previews, must wait for
      // any queued practice and history writes before replacing the page.
      const link = ev.target.closest("a[href]:not([download])");
      if (link && (!link.target || link.target === "_self")) navigate(link.href, ev);
    });
    this.dialog.addEventListener("keydown", (ev) => {
      if (ev.defaultPrevented || ev.isComposing) return;
      if (this.view === "library" && this.library.onKey(ev)) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        this.back();
      } else if (this.view === "drive" && (ev.key === "ArrowLeft" || ev.key === "ArrowRight")) {
        if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.target.matches("select, input")) return;
        ev.preventDefault();
        this.stage.querySelector(`.detail-step[data-step="${ev.key === "ArrowLeft" ? -1 : 1}"]`)?.click();
      }
    });
    // (a gamepad's B and a phone's back gesture ask to close it: ui/focus-nav.js)
    this.dialog.addEventListener("cancel", (ev) => {
      if (ev.target !== this.dialog || this.trail.length < 2) return;
      ev.preventDefault();
      this.back();
    });
    this.dialog.addEventListener("close", () => {
      if (this.dialog.open) return;
      this.leave();
      this.library?.close();
      this.library = null;
      this.choose(null);
      this.stage.replaceChildren();
      document.body.classList.remove("menu-open");
      this.onView?.(null);
      if (this.ready) this.onPause(false);
    });
    window.addEventListener("popstate", (ev) => {
      if (this.walking) return this.walking();
      const trail = trailOf(ev.state);
      // (forward again to the entry Explore was left on)
      if (ev.state?.lab?.explore && !trail.length && this.dialog.open) this.exploreOnceClosed();
      this.follow(trail, ev.state?.lab?.street);
    });
    document.body.append(this.dialog);
    if (!later) this.mount(street);
  }
  mount({
    agentNote = "",
    onScenic,
    onExplore,
    onPause,
    onSeek,
    onReview,
    onStudio,
    onBranch,
    onLive,
    onAgent,
    onPerception,
    onConnectModel,
    onCity,
    onView,
  }) {
    Object.assign(this, {
      onSeek,
      onReview,
      onBranch,
      onLive,
      onAgent,
      onPause,
      onScenic,
      onExplore,
      onPerception,
      onCity,
      onView,
    });
    this.rejectionsExpanded = false;
    this.lastPerceptionData = null;
    const actions = h(
      "div",
      { class: "lab-actions" },
      h("button", { class: "chip-button", onclick: () => this.challenges() }, "Drive library"),
      (this.eyes = h(
        "button",
        {
          class: "chip-button",
          "aria-pressed": "false",
          onclick: () => this.toggleEyes(),
        },
        "AI eyes",
      )),
      (this.inspect = h(
        "button",
        {
          class: "chip-button",
          "aria-pressed": "false",
          onclick: () => this.toggleTelemetry(),
        },
        "Telemetry",
      )),
    );
    $(".hud-top-left").append(actions);
    this.perception = h(
      "section",
      { id: "ai-eyes-panel", class: "perception-panel panel", hidden: true, "aria-label": "Geometric perception" },
      h("span", { class: "label" }, "AI eyes"),
      (this.sight = h("div", { class: "perception-sight" }, h("p", {}, "Observing the street…"))),
      h(
        "p",
        { class: "perception-legend" },
        "Green: visible · Red: hidden · Amber: hazard · Magenta: siren · White line: selected path",
      ),
      h("p", { class: "muted" }, "Red boxes show objects the driver cannot see. Use them to inspect blind spots."),
      (this.rejections = h("div", { class: "candidate-rejections" })),
    );
    this.eyes.setAttribute("aria-controls", this.perception.id);
    $("#hud-right").append(this.perception);
    this.slider = h("input", {
      id: "slider",
      type: "range",
      min: 0,
      max: 0,
      step: 1,
      value: 0,
      "aria-label": "Replay time",
      oninput: () => this.seek(Number(this.slider.value)),
    });
    this.incidentTicks = h("div", { class: "replay-ticks", "aria-hidden": "true" });
    this.timeline = new ReplayTimeline({
      slider: this.slider,
      marks: this.incidentTicks,
      onScrub: (t) => this.scrub(t),
      onHold: (held) => this.holdScrub(held),
    });
    this.replay = h(
      "section",
      { class: "replay-deck panel", hidden: true, "aria-label": "Recorded drive replay" },
      h(
        "div",
        { class: "replay-heading" },
        h("span", { class: "label" }, "Drive replay"),
        (this.replayStatus = h("span", { class: "muted" }, "Recording · last 120 seconds")),
        (this.rewind = h(
          "button",
          {
            class: "chip-button",
            onclick: (event) => this.toggleReview(event),
          },
          "Rewind",
        )),
      ),
      (this.controls = h(
        "div",
        { class: "replay-controls", hidden: true },
        h("p", { class: "replay-now" }, (this.replayClock = h("b", {}, "")), (this.replayMoment = h("span", {}, ""))),
        this.timeline.el,
        h(
          "div",
          { class: "replay-buttons" },
          (this.play = h("button", { class: "chip-button", onclick: () => this.togglePlayback() }, "Play replay")),
          (this.studio = h(
            "button",
            { class: "chip-button replay-studio", "aria-haspopup": "dialog", onclick: onStudio },
            "Make clip",
          )),
          h("button", { class: "chip-button", onclick: () => this.goToMoment("previous") }, "Previous moment"),
          h("button", { class: "chip-button", onclick: () => this.goToMoment("next") }, "Next moment"),
          h("button", { class: "chip-button", onclick: () => this.stepFrame(-1) }, "−0.5 s"),
          h("button", { class: "chip-button", onclick: () => this.stepFrame(1) }, "+0.5 s"),
          (this.speedSelect = h(
            "select",
            {
              class: "replay-speed",
              "aria-label": "Replay speed",
              onchange: () => {
                this.replaySpeed = Number(this.speedSelect.value) || 1;
                this.lastTick = performance.now();
              },
            },
            h("option", { value: "0.25" }, "0.25×"),
            h("option", { value: "0.5" }, "0.5×"),
            h("option", { value: "1", selected: true }, "1×"),
            h("option", { value: "2" }, "2×"),
            h("option", { value: "4" }, "4×"),
          )),
          h("button", { class: "chip-button replay-branch", onclick: () => this.branch("manual") }, "Take over here"),
        ),
        h(
          "details",
          { class: "replay-more" },
          h("summary", {}, "More ways through this drive"),
          h(
            "div",
            { class: "replay-buttons" },
            h("button", { class: "chip-button", onclick: () => this.jump(0) }, "Oldest"),
            h("button", { class: "chip-button", onclick: () => this.jump(Infinity) }, "Latest"),
            h("button", { class: "chip-button", onclick: () => this.previousIncident() }, "Before incident"),
            h("button", { class: "chip-button", onclick: () => this.nextIncident() }, "Next incident"),
            (this.branchAgent = h("select", { "aria-label": "Branch driver" })),
            h(
              "button",
              { class: "chip-button", onclick: () => this.branch(this.branchAgent.value) },
              "Try this driver",
            ),
            (this.branchCandidate = h("select", { "aria-label": "Alternate manoeuvre" })),
            (this.tryCandidate = h(
              "button",
              {
                class: "chip-button",
                onclick: () => {
                  if (this.branchCandidate.value) this.branch(`candidate:${this.branchCandidate.value}`);
                },
              },
              "Try manoeuvre",
            )),
          ),
        ),
      )),
    );
    // Focus moves to Play on entry. Holding Enter should never start
    // playback, while the step buttons can still repeat.
    this.replay.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.repeat && [this.rewind, this.play, this.studio].includes(event.target))
        event.preventDefault();
    });
    document.body.append(this.replay);
    const settings = $("#settings");
    settings.append(
      h("h3", { class: "settings-section-heading" }, "Driving agents"),
      h(
        "label",
        { class: "wide" },
        h("span", { class: "label" }, "Active agent"),
        (this.agent = h("select", { "aria-label": "Active agent", onchange: () => onAgent(this.agent.value) })),
      ),
      (this.modelsStatus = h("p", { class: "muted wide", role: "status" }, agentNote)),
    );
    if (!this.demo)
      settings.append(h("button", { class: "toggle", onclick: () => onConnectModel?.() }, "Connect a model"));
    settings.append(
      h("h3", { class: "settings-section-heading" }, "Your own agent"),
      h(
        "div",
        { class: "wide agent-module" },
        h(
          "label",
          {},
          h("span", { class: "label" }, "Local agent module"),
          (this.module = h("input", {
            type: "text",
            placeholder: "/js/agents/my-agent.js",
            "aria-label": "Local agent module",
          })),
        ),
        h("button", { class: "toggle", onclick: () => this.loadAgent() }, "Load agent"),
      ),
      (this.agentStatus = h(
        "p",
        { class: "muted wide", role: "status" },
        "Trusted JavaScript modules run in this browser.",
      )),
    );
    this.lastTick = -Infinity;
    this.playing = false;
    this.reviewing = false;
    this.replaySpeed = 1;
    this.replayElapsed = 0;
    this.replayAlpha = 0;
    this.refreshAgents();
  }
  get view() {
    return this.trail.at(-1)?.view ?? null;
  }

  // ---- The way through the screens

  // Opens on the screen this address was left on (a reload, or back from a drive), else the title.
  start() {
    this.trail = trailOf(globalThis.history?.state);
    this.street = 0;
    if (!this.trail.length) this.trail = [{ view: "title" }];
    this.remember("replace");
    this.show();
  }
  // The title screen, from the street or from further in.
  home() {
    if (!this.trail.length) this.forward({ view: "title" });
    else if (this.trail[0].view === "title") this.backTo(1);
    else {
      this.trail = [{ view: "title" }];
      this.remember("replace");
      this.show({ back: true });
    }
  }
  challenges() {
    this.library?.refresh();
    if (this.view !== "library") this.forward({ view: "library" });
  }
  // One drive up close; `step` when it is the one before or after the drive on screen.
  drive(id, { step = 0 } = {}) {
    if (this.view !== "drive") return this.forward({ view: "drive", id });
    this.trail = [...this.trail.slice(0, -1), { view: "drive", id }];
    this.remember("replace");
    this.show({ back: step < 0 });
    this.stage.querySelector(`.detail-step[data-step="${step}"]:not(:disabled)`)?.focus();
  }
  forward(view) {
    if (!this.trail.length || this.street) this.street++;
    this.trail = [...this.trail, view];
    this.remember("push");
    this.show();
  }
  back() {
    if (this.trail.length < 2) this.close();
    else this.backTo(this.trail.length - 1);
  }
  backTo(length) {
    const steps = this.trail.length - length;
    if (steps <= 0) return;
    this.trail = this.trail.slice(0, length);
    if (this.street) this.street -= steps;
    this.walk(-steps);
    this.show({ back: true });
  }
  close() {
    this.leave();
    if (this.dialog.open) this.dialog.close();
  }
  // Another drive opens on this street (main.js): the menu goes, and the page it was on stays in the browser's
  // history, as when the drive opens as a page of its own.
  quit() {
    this.returning?.abort(); // (Explore closes with the drive: neither it nor the entry it was opened on says more)
    this.exploring = false;
    this.trail = [];
    this.street = 0;
    if (this.dialog.open) this.dialog.close();
  }
  // The browser moved to a page of another drive, which the street now has: the menu as that page left it.
  arrive(state) {
    this.follow(trailOf(state), state?.lab?.street);
  }
  // Onto the street: back to where it was in the history, or a step on from a page that opened on the menu,
  // so the browser's back button returns to it.
  leave() {
    if (!this.trail.length) return;
    this.trail = [];
    if (this.street) this.walk(-this.street);
    else this.remember("push");
    this.street = 0;
  }
  remember(how, more = {}) {
    const lab = { trail: this.trail, street: this.street, ...more };
    const write = () => {
      try {
        history[`${how}State`]({ ...history.state, lab }, "");
      } catch {
        // (a page that may not keep history still has the menu's own back button)
      }
    };
    if (this.walking) this.walked = this.walked.then(write);
    else write();
  }
  walk(steps) {
    this.walking ??= () => {};
    this.walked = this.walked.then(
      () =>
        new Promise((done) => {
          const timer = setTimeout(() => this.walking(), 400);
          this.walking = () => {
            clearTimeout(timer);
            this.walking = null;
            done();
          };
          history.go(steps);
        }),
    );
  }
  // The browser moved: go where that entry was.
  follow(trail, street = 0) {
    this.street = trail.length ? street : 0;
    if (same(trail, this.trail)) return;
    const back = trail.length < this.trail.length;
    this.trail = trail;
    if (!trail.length) {
      if (this.dialog.open) this.dialog.close();
      return;
    }
    // (another panel over the street gives way to the menu)
    for (const dialog of document.querySelectorAll("dialog[open]")) if (dialog !== this.dialog) dialog.close();
    this.show({ back });
  }

  // ---- What is on screen

  show({ back = false } = {}) {
    const { view, id } = this.trail.at(-1);
    const from = this.dialog.open ? this.dialog.dataset.view : null;
    if (from === "library") this.libraryAt = this.library.scroller.scrollTop;
    this.choose(null);
    let screen;
    if (view === "title") screen = titleScreen(this);
    else {
      this.library ??= driveLibrary(this);
      screen = view === "library" ? this.library.element : this.detailScreen(id);
    }
    this.notice = null;
    this.dialog.dataset.view = view;
    this.stage.replaceChildren(screen);
    if (!this.dialog.open) {
      document.body.classList.add("menu-open");
      if (this.ready) this.onPause(true);
      this.dialog.showModal();
    }
    screen.dataset.enter = from ? (back ? "back" : "forward") : "fade";
    if (view === "library") {
      this.library.scroller.scrollTop = back ? (this.libraryAt ?? 0) : 0;
      this.library.element.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
    }
    this.focusOn(view, from, back);
    this.onView?.(view);
  }
  detailScreen(id) {
    this.shownDrive = id;
    return h(
      "section",
      { class: "lab-view drive-view" },
      h("header", { class: "library-top" }, this.backButton("Library", "Back to the library"), this.streetButton()),
      h("div", { class: "library-scroll" }, this.library.detail(challengeById(id))),
    );
  }
  // How much of the window is clear above the title screen's words, as a share of its height.
  clearAbove() {
    const words = this.stage.querySelector(".title-main");
    return words ? words.getBoundingClientRect().top / innerHeight : 1;
  }
  // The published results arrived, or progress changed, while one drive is up close.
  redrawDrive() {
    if (this.view !== "drive") return;
    const old = this.stage.querySelector(".drive-detail");
    const active = old?.contains(document.activeElement) ? document.activeElement.dataset.way : null;
    const drawn = this.library.detail(challengeById(this.trail.at(-1).id));
    old?.replaceWith(drawn);
    if (active) drawn.querySelector(`[data-way="${active}"]`)?.focus({ preventScroll: true });
  }
  // Forwards, the screen's main action; back, where you were.
  focusOn(view, from, back) {
    const find = (selector) => this.stage.querySelector(selector);
    let target;
    if (view === "title") {
      let left = back && from === "library" ? find('[data-way="challenges"]') : null;
      if (this.exploring) left = find(".title-place button");
      target = left ?? find(".title-notice button") ?? find("[data-way]");
      find('[aria-current="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
    } else if (view === "drive") target = find('[data-way="start"]');
    else
      target =
        (back && from === "drive" && this.library.cardOf(this.shownDrive)) ||
        find('[role="tab"][aria-selected="true"]');
    target?.focus({ preventScroll: view !== "library" || !back });
  }
  backButton(name, label) {
    return h(
      "button",
      { type: "button", class: "button quiet lab-back", "aria-label": label, onclick: () => this.back() },
      driveIcon("back"),
      h("span", {}, name),
    );
  }
  streetButton() {
    return h(
      "button",
      {
        type: "button",
        class: "button quiet lab-close",
        "aria-label": "Back to street · Close Drive Lab",
        onclick: () => this.close(),
      },
      h("span", {}, "Back to street"),
      driveIcon("close"),
    );
  }

  // ---- While the street is being built

  // The neighbourhood's own streets, drawn in the dark behind the title until the street is there.
  setMap(pack) {
    if (!this.ready) drawStreets(this.backdrop, pack);
  }
  // How far the street has got (0 to 1): the line across the top, and the streets lighting up.
  setProgress(done) {
    if (showDone(this.dialog, done)) this.progressLine?.setAttribute("aria-valuenow", String(Math.round(done * 100)));
  }
  // Starts `run` on the street: now, or as soon as it is built. Until then the card says it is waiting,
  // and another choice takes its place.
  onStreet(card, run) {
    if (this.ready) run();
    else this.choose({ card, run });
  }
  choose(choice) {
    const last = this.choice;
    last?.card.removeAttribute("aria-busy");
    if (last?.line) last.line.textContent = last.copy;
    this.choice = choice;
    if (choice) {
      choice.card.setAttribute("aria-busy", "true");
      choice.line = choice.card.querySelector("span span");
      choice.copy = choice.line?.textContent;
      if (choice.line) choice.line.textContent = "Starts when the street is ready…";
    }
    const status = this.dialog.querySelector(".lab-waiting");
    if (status) status.textContent = choice ? "Starts when the street is ready" : "";
  }
  // The street can be used. `picture` resolves once its first picture is on screen (a page that is not drawing gets
  // there all the same): the streets in the dark go then.
  streetReady(picture = shown(600)) {
    if (this.ready) return;
    this.ready = true;
    picture.then(() => {
      this.progressLine?.remove();
      this.dialog.dataset.street = "ready";
      setTimeout(() => this.backdrop.replaceChildren(), 400);
    });
    if (!this.dialog.open) return;
    this.onPause(true); // (the menu opened before there was a world to pause)
    this.onView?.(this.view);
    const { choice } = this;
    this.choose(null);
    choice?.run();
  }

  // ---- Ways out

  goToCity(id, stop) {
    if (id === this.city.id) return this.close();
    if (stop) {
      this.stay(); // (a second choice before the page has left)
      const here = this.stage.querySelector('.title-cities [aria-current="true"]');
      this.leaving = { stop, here };
      stop.setAttribute("aria-busy", "true");
      here?.removeAttribute("aria-current");
      stop.setAttribute("aria-current", "true");
    }
    return this.onCity ? this.onCity(id) : this.navigate(cityUrl(id));
  }
  // The page came back from the browser's back/forward cache after leaving for a city: this street's is current.
  stay() {
    if (!this.leaving) return;
    const { stop, here } = this.leaving;
    this.leaving = null;
    stop.removeAttribute("aria-busy");
    stop.removeAttribute("aria-current");
    here?.setAttribute("aria-current", "true");
  }
  explore() {
    this.exploreOnceClosed();
    this.close();
  }
  // The native close event restores the street's pause state.
  // Only then can Explorer remember whether to resume the drive.
  exploreOnceClosed() {
    this.dialog.addEventListener(
      "close",
      () => {
        if (this.dialog.open) return;
        this.exploring = true;
        // (the street's entry in the browser's history says so, for its forward button)
        this.remember("replace", { explore: true });
        this.returnFrom(this.onExplore());
      },
      { once: true },
    );
  }
  // Leaving `dialog` without choosing anything there comes back to the title screen it was opened from. The
  // browser's back button gets there by itself (follow), before `dialog` says it has closed.
  returnFrom(dialog) {
    const events = (this.returning = new AbortController());
    const { signal } = events;
    let left = false;
    dialog?.addEventListener("cancel", () => (left = true), { signal });
    dialog?.addEventListener(
      "click",
      (ev) => {
        left = ev.target === dialog || !!ev.target.closest(".dialog-header button");
      },
      { signal, capture: true },
    );
    dialog?.addEventListener(
      "close",
      () => {
        events.abort();
        // (closed by its own controls: from now on that entry is the street)
        if (!this.trail.length) this.remember("replace");
        if (left) this.home();
        this.exploring = false;
      },
      { signal },
    );
  }
  // The leaderboard of committed results (results.html, ui/results.js).
  resultsLink() {
    return h(
      "a",
      { href: appUrl(this.demo ? "results.html" : "results"), target: "_blank", rel: "noopener" },
      "How the AI drivers did ↗",
    );
  }
  async scenic(driver) {
    this.close();
    await this.walked; // (the drive writes its conditions in the address: the street's, not the menu's)
    try {
      await this.onScenic(driver);
    } catch (error) {
      this.notice = {
        title: "Could not find a scenic drive.",
        text: error.message,
        retry: () => this.scenic(driver),
      };
      this.home();
    }
  }
  toggleEyes(force) {
    const enabled = force === undefined ? this.eyes.getAttribute("aria-pressed") !== "true" : !!force;
    if (enabled === !this.perception.hidden) return;
    if (!enabled && this.perception.contains(document.activeElement)) this.eyes.focus({ preventScroll: true });
    this.eyes.setAttribute("aria-pressed", String(enabled));
    this.perception.hidden = !enabled;
    if (!enabled) {
      this.lastPerceptionData = null;
      this.sightKey = null;
      this.rejectionKey = null;
      this.sight.replaceChildren(h("p", {}, "Observing the street…"));
      this.rejections.replaceChildren();
    }
    this.onPerception?.(enabled);
  }
  toggleTelemetry(force) {
    const enabled = force === undefined ? !document.body.classList.contains("telemetry-expanded") : !!force;
    document.body.classList.toggle("telemetry-expanded", enabled);
    this.inspect.setAttribute("aria-pressed", String(enabled));
  }
  isReviewing() {
    return !!this.reviewing;
  }
  togglePlay() {
    return this.togglePlayback();
  }
  // Rebuild the driver pickers, e.g. after endpoints report whether they are reachable.
  refreshAgents(agentNote) {
    if (agentNote !== undefined) this.modelsStatus.textContent = agentNote;
    const agents = agentDefinitions();
    const active = this.agent.value,
      branch = this.branchAgent.value;
    this.agent.replaceChildren(
      ...agents.map((a) => h("option", { value: a.id, disabled: a.available === false }, agentOptionLabel(a))),
    );
    this.branchAgent.replaceChildren(
      ...agents.filter((a) => a.available !== false).map((a) => h("option", { value: a.id }, agentOptionLabel(a))),
    );
    if (active) this.agent.value = active;
    if (branch && agents.some((a) => a.id === branch && a.available !== false)) this.branchAgent.value = branch;
  }
  setAgent(name) {
    this.agent.value = name;
  }
  async loadAgent() {
    try {
      const url = new URL(this.module.value, location.href);
      if (url.origin !== location.origin || !url.pathname.endsWith(".js"))
        throw new Error("Use a trusted .js module served by this app.");
      const { default: definition } = await import(url.href);
      registerAgent(definition);
      this.onAgent(definition.id, definition);
      this.refreshAgents();
      this.agent.value = definition.id;
      this.agentStatus.textContent = `${definition.label} loaded. Set a destination and enable autopilot.`;
    } catch (error) {
      this.agentStatus.textContent = error.message;
    }
  }
  showPerception(data) {
    if (!data || this.perception.hidden) return;
    this.lastPerceptionData = data;
    const lines = PERCEPTION_FIELDS.map(([order, key, label]) => ({ order, label, text: data[key] }));
    lines.push(...(data.featureLines || []));
    const seenTexts = new Set();
    const badges = [];
    for (const { label, text } of lines.sort((a, b) => a.order - b.order)) {
      if (!text || seenTexts.has(text)) continue;
      seenTexts.add(text);
      badges.push([label, text]);
    }
    const summary = [
      Number.isFinite(data.seen) && `${data.seen} visible`,
      Number.isFinite(data.hidden) && `${data.hidden} hidden`,
      Number.isFinite(data.range) && `${Math.round(data.range)} m sight`,
      Number.isFinite(data.safeSpeed) && `${Math.round(data.safeSpeed)} km/h sight-limited target`,
    ]
      .filter(Boolean)
      .join(" · ");
    const key = JSON.stringify([summary, badges]);
    if (this.sightKey !== key) {
      this.sightKey = key;
      this.sight.replaceChildren(
        ...(badges.length
          ? [
              h(
                "div",
                { class: "perception-badges" },
                badges.map(([label, text]) => h("span", { class: "perception-badge", title: label }, text)),
              ),
            ]
          : []),
        h("p", { class: "perception-summary" }, summary || "Sight data unavailable"),
      );
    }
    this.renderRejections(data.rejected || []);
  }
  renderRejections(rejected) {
    const visible = this.rejectionsExpanded ? rejected : rejected.slice(0, 4);
    const hiddenCount = rejected.length - 4;
    const key = JSON.stringify([this.rejectionsExpanded, hiddenCount, visible.map(({ id, reason }) => [id, reason])]);
    if (this.rejectionKey === key) return;
    this.rejectionKey = key;
    const wasFocused = this.rejections.contains(document.activeElement);
    const rows = visible.map((c) => h("div", {}, h("span", {}, c.id.replaceAll("_", " ")), h("b", {}, c.reason)));
    if (hiddenCount > 0) {
      rows.push(
        h(
          "button",
          {
            type: "button",
            class: "chip-button perception-more",
            "aria-expanded": String(!!this.rejectionsExpanded),
            onclick: () => {
              this.rejectionsExpanded = !this.rejectionsExpanded;
              this.renderRejections(this.lastPerceptionData?.rejected || rejected);
            },
          },
          this.rejectionsExpanded ? "Show fewer" : `Show ${hiddenCount} more`,
        ),
      );
    }
    this.rejections.replaceChildren(...rows);
    if (wasFocused) (this.rejections.querySelector(".perception-more") || this.eyes).focus({ preventScroll: true });
  }
  // Shows time `t` of the recording, between two checkpoints where it falls between them. A drag asks for
  // many times a frame: only the last is shown (update).
  scrub(t) {
    if (!this.reviewing || !this.recorder?.frames.length) return;
    if (this.timeline.held) this.scrubTo = t;
    else {
      this.pausePlayback();
      this.showTime(t);
    }
  }
  // A drag pauses playback, which goes on from where the drag ends.
  holdScrub(held) {
    if (held) {
      this.playOn = this.playing;
      this.playing = false;
      return;
    }
    if (this.scrubTo !== null) this.showTime(this.scrubTo);
    this.scrubTo = null;
    if (this.playOn) this.togglePlayback();
  }
  showTime(t) {
    const { index, elapsed, alpha } = checkpointAt(this.timeline.trace, t);
    const from = Number(this.slider.value);
    // (the camera follows on from the checkpoint before, and starts afresh from anywhere else)
    if (index !== from) this.seek(index, index === from + 1);
    this.replayElapsed = elapsed;
    this.replayAlpha = alpha;
    this.showReplayTime();
  }
  pausePlayback() {
    this.playing = false;
    this.play.textContent = "Play replay";
  }
  get replayTime() {
    return (this.recorder.frames[Number(this.slider.value)]?.t ?? 0) + this.replayElapsed;
  }
  // The clock, the playhead, and what is happening at this point of the drive.
  showReplayTime() {
    const { timeline } = this;
    if (!timeline?.trace.length) return;
    const t = this.replayTime;
    timeline.show(t);
    const at = clockText(t - timeline.zero),
      end = clockText(timeline.trace.at(-1).t - timeline.zero);
    const driver = timeline.trace[Number(this.slider.value)]?.autopilot ? "Autopilot driving" : "You driving";
    const words = [at, end, momentAt(timeline.moments, t)?.label ?? driver];
    if (words.join() === this.replayWords) return;
    this.replayWords = words.join();
    this.replayClock.textContent = `${at} / ${end}`;
    this.replayMoment.textContent = words[2];
  }
  // The lead-in to the moment after or before this one; past the last, the end of the recording.
  goToMoment(which) {
    if (!this.reviewing || !this.recorder?.frames.length) return;
    const { trace } = this.timeline;
    this.pausePlayback();
    this.showTime(this.timeline[which](this.replayTime) ?? (which === "next" ? trace.at(-1).t : trace[0].t));
  }
  update(recorder, now) {
    this.recorder = recorder;
    const short = recorder.frames.length < 2;
    if (this.replay.hidden !== short) this.replay.hidden = short;
    if (this.reviewing && this.scrubTo !== null && this.scrubTo !== undefined) {
      this.showTime(this.scrubTo);
      this.scrubTo = null;
    }
    if (this.reviewing && this.playing) {
      const rate = this.replaySpeed || 1;
      const position = replayPosition(
        recorder.frames,
        Number(this.slider.value),
        this.replayElapsed + (Math.max(0, now - this.lastTick) / 1000) * rate,
      );
      if (position.index !== Number(this.slider.value)) this.seek(position.index, true);
      this.replayElapsed = position.elapsed;
      this.replayAlpha = position.alpha;
      if (position.ended) {
        this.playing = false;
        this.play.textContent = "Play replay";
      }
      this.lastTick = now;
      this.showReplayTime();
    }
    if (this.modelPlayer) {
      const at = recorder.frames[Number(this.slider.value)].state.drive.elapsed + this.replayElapsed;
      if (this.modelTime !== at) this.modelPlayer.render(at);
      this.modelTime = at;
    }
    if (!this.reviewing) {
      const end = String(Math.max(0, recorder.frames.length - 1));
      if (this.slider.max !== end) this.slider.max = end;
      if (this.slider.value !== end) this.slider.value = end;
    }
  }
  togglePlayback() {
    if (!this.reviewing || !this.recorder?.frames.length) return;
    if (!this.playing && Number(this.slider.value) === this.recorder.frames.length - 1) this.seek(0);
    this.playing = !this.playing;
    this.lastTick = performance.now();
    this.play.textContent = this.playing ? "Pause replay" : "Play replay";
  }
  // Jump to the oldest or latest recorded checkpoint, paused.
  jump(index) {
    if (!this.reviewing || !this.recorder?.frames.length) return;
    this.playing = false;
    this.play.textContent = "Play replay";
    this.seek(Math.max(0, Math.min(this.recorder.frames.length - 1, index)));
  }
  stepFrame(delta) {
    if (!this.reviewing || !this.recorder?.frames.length) return;
    this.playing = false;
    this.play.textContent = "Play replay";
    const next = Math.max(0, Math.min(this.recorder.frames.length - 1, Number(this.slider.value) + delta));
    this.seek(next);
  }
  // Rewind, or back to the drive. (`event`: the tap, so the second of a double tap can't land on what opens)
  toggleReview(event) {
    guardReplayTap(event);
    if (this.reviewing) this.live();
    else {
      this.openReplay();
      if (this.reviewing) this.play.focus();
    }
  }

  openReplay(index, comparison) {
    if (!this.recorder?.frames.length || (this.reviewing && index === undefined)) return;
    let modelView = null,
      modelPlayer = null,
      modelTime;
    if (comparison) {
      const player = h("div");
      modelView = h(
        "aside",
        { class: "incident-model panel", "aria-label": "Model incident replay" },
        h(
          "strong",
          {},
          `Matched by elapsed challenge time · Your incident at ${comparison.incident.at_s.toFixed(1)} s`,
        ),
        player,
      );
      modelTime = this.recorder.frames[index].state.drive.elapsed;
      modelPlayer = showDrive(player, comparison.replay, modelTime);
    }
    this.modelView?.remove();
    if (modelView) document.body.append(modelView);
    this.modelView = modelView;
    this.modelPlayer = modelPlayer;
    this.modelTime = modelTime;
    this.reviewing = true;
    this.onReview?.(true);
    this.controls.hidden = false;
    this.rewind.textContent = "Return to drive";
    this.replay.scrollTop = 0;
    this.playing = false;
    this.play.textContent = "Play replay";
    this.slider.max = this.recorder.frames.length - 1;
    this.scrubTo = null;
    this.replayWords = "";
    this.timeline?.open(this.recorder.frames, this.recorder.markers);
    if (this.studio) this.studio.disabled = this.recorder.frames.at(-1).t <= this.recorder.frames[0].t;
    this.seek(index === undefined ? Math.max(0, this.recorder.frames.length - 11) : index);
  }
  seek(index, continuous = false) {
    this.replayElapsed = 0;
    this.replayAlpha = 0;
    this.lastTick = performance.now();
    this.slider.value = index;
    this.onSeek(index, continuous);
    const frame = this.recorder.frames[index];
    const alternatives = (frame?.state.pilot?.lastDecision?.candidates || [])
      // (only those that passed the safety checks: not the open track's flagged ones, brain/tracks.js)
      .filter((c) => c.eligible && !c.flagged);
    this.branchCandidate.replaceChildren(
      ...(alternatives.length
        ? alternatives.map((c) => h("option", { value: c.id }, describe(c)))
        : [h("option", { value: "" }, "No recorded manoeuvres here")]),
    );
    this.branchCandidate.disabled = this.tryCandidate.disabled = !alternatives.length;
    const elapsed = frame?.state.drive?.elapsed;
    const position = `${index + 1} of ${this.recorder.frames.length}`;
    this.replayStatus.textContent = Number.isFinite(elapsed)
      ? `${elapsed.toFixed(1)} s into the drive · checkpoint ${position}, every 0.5 s`
      : `${frame?.t.toFixed(1) || 0} s · checkpoint ${position}, every 0.5 s`;
    this.slider.setAttribute(
      "aria-valuetext",
      Number.isFinite(elapsed) ? `${elapsed.toFixed(1)} seconds into the drive` : `checkpoint ${position}`,
    );
    this.showReplayTime();
  }
  previousIncident() {
    if (!this.recorder?.frames.length) return;
    const t = this.recorder.frames[Number(this.slider.value)]?.t ?? Infinity;
    const marker = [...this.recorder.markers].reverse().find((m) => m.t < t);
    const target = marker ? Math.max(this.recorder.frames[0].t, marker.t - 3) : this.recorder.frames[0].t;
    this.seek(
      Math.max(
        0,
        this.recorder.frames.findLastIndex((f) => f.t <= target),
      ),
    );
  }
  nextIncident() {
    if (!this.recorder?.frames.length) return;
    const currentIndex = Number(this.slider.value);
    const t = this.recorder.frames[currentIndex]?.t ?? -Infinity;
    const markers = this.recorder.markers || [];
    const marker = markers.find((m) => m.t > t + 0.05);
    if (!marker) {
      this.seek(this.recorder.frames.length - 1);
      return;
    }
    const leadTarget = Math.max(this.recorder.frames[0].t, marker.t - 3);
    const leadIndex = Math.max(
      0,
      this.recorder.frames.findLastIndex((f) => f.t <= leadTarget),
    );
    if (leadIndex > currentIndex) {
      this.seek(leadIndex);
    } else {
      const exactIndex = Math.max(
        0,
        this.recorder.frames.findLastIndex((f) => f.t <= marker.t + 1e-9),
      );
      this.seek(Math.min(this.recorder.frames.length - 1, Math.max(currentIndex + 1, exactIndex)));
    }
  }
  branch(driver) {
    if (this.onBranch(Number(this.slider.value), driver) !== false) this.endReview();
  }
  live() {
    const inside = this.controls.contains(document.activeElement);
    this.onLive();
    this.endReview();
    if (!inside) return;
    this.rewind.focus({ preventScroll: true });
    // (on a small screen Rewind is in the closed menu)
    if (document.activeElement !== this.rewind) document.querySelector("#compact-menu")?.focus({ preventScroll: true });
  }
  endReview() {
    this.modelPlayer = null;
    this.modelView?.remove();
    this.modelView = null;
    this.reviewing = false;
    this.onReview?.(false);
    this.playing = false;
    this.replayElapsed = 0;
    this.replayAlpha = 0;
    this.controls.hidden = true;
    this.rewind.textContent = "Rewind";
    this.play.textContent = "Play replay";
    this.replayStatus.textContent = "Recording · last 120 seconds";
  }
}
