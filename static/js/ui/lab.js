import { showDrive } from "./published-replay.js";
import { DOUBLE_TAP_MS, TAP_SLOP_PX } from "./orbit-controls.js";
import { describe } from "./hud.js";
import { driveIcon } from "./drive-icons.js";
import { libraryTabs } from "./library-tabs.js";
import { $, api, copyText, h, appUrl } from "../common.js";
import { downloadCsv, downloadJson } from "./export.js";
import { checkResults, modelFailures } from "../lab/results.js";
import { CHALLENGES, COMPOUND_DRIVES, challengeById, challengeConfig } from "../lab/challenges.js";
import { practiceImport } from "./backup-preview.js";
import { practiceGoals } from "./practice-goals.js";
import { driveLink } from "../lab/share.js";
import { agentDefinitions, registerAgent, agentOptionLabel } from "../brain/registry.js";
import { replayPosition } from "../lab/playback.js";
import {
  challengeCity,
  challengeNeighbourhood,
  challengeProvince,
  exportPracticeBackup,
  filterChallenges,
  placesText,
  practiceStatus,
  readLibraryFilters,
  readPractice,
  readRoadTests,
  resetPractice,
  roadTestRecord,
  roadTestStatus,
  surpriseChallenge,
  writeLibraryFilters,
  beatenChallenges,
  lastTriedText,
  libraryProgress,
  optionCountText,
  optionCounts,
  practiceStreak,
  sortRecentlyTried,
  activeFilters,
  PROGRESS_CSV_HEADERS,
  progressCsvRows,
  PRACTICE_KEY,
  ROAD_TEST_KEY,
  challengeFailures,
  importPracticeBackup,
} from "../lab/practice.js";
import { readHistory } from "../sim/drive-score.js";
import { historyVerdict } from "../lab/drive-history.js";
import { readNotes } from "../lab/practice-notes.js";
import {
  challengeLinks,
  driverNoteText,
  librarySearchKey,
  nextReason,
  outdatedRecord,
  relaxations,
  resumeChallenge,
  roadTestReadiness,
  roadTestReadinessText,
  streakAtRisk,
} from "../lab/practice-stats.js";
import {
  failedByText,
  publishedTally,
  publishedTallyText,
  publishedVerdicts,
  sortByPublishedPasses,
  timeToBeatText,
} from "../lab/versus-set.js";
import { dayLine, practiceSummary } from "./practice-summary.js";
import { ROAD_TESTS } from "../lab/road-tests.js";

const PRACTICE_LABELS = { untried: "Untried", attempted: "Attempted", completed: "Completed cleanly" };
const FILTER_NAMES = {
  query: "search",
  city: "City",
  province: "Province",
  skill: "Skill",
  weather: "Weather",
  time: "Time of day",
  progress: "Progress",
  ai: "Published models",
};
// "Rain · Golden hour": the weather and time of day on a drive's card.
const conditionsText = ({ weather, time }) =>
  [weather, time === "golden" ? "golden hour" : time]
    .filter(Boolean)
    .map((text) => text[0].toUpperCase() + text.slice(1))
    .join(" · ");
const ROAD_TEST_LABELS = { untried: "Untried", attempted: "Not yet passed", passed: "Passed" };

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

// Challenges a published model failed (data/results.json through /api/results, lab/results.js
// modelFailures), fetched once when the library first opens; no badges until it arrives or if it fails.
// (and each challenge's published guarded verdicts, lab/versus-set.js, from the same one request)
let resultsRequest = null;
const publishedResults = () =>
  (resultsRequest ||= api("/api/results")
    .then(checkResults)
    .catch(() => null));
const aiFailures = () =>
  publishedResults()
    .then((data) => (data ? modelFailures(data) : new Map()))
    .catch(() => new Map());
const challengeVerdicts = () =>
  publishedResults()
    .then((data) => (data ? publishedVerdicts(data) : new Map()))
    .catch(() => new Map());
let placesRequest = null;
const catalogPlaces = () =>
  (placesRequest ||= api("/api/maps")
    .then((data) => placesText(data?.maps))
    .catch(() => null));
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

export class DriveLab {
  // With `later`, only the menu is made, so it can open while the street is still being built: mount()
  // then adds the parts that need a street, and streetReady() runs what was chosen meanwhile.
  constructor({ city, demo, navigate, later = false, ...street }) {
    this.city = city;
    this.demo = demo;
    this.ready = !later;
    this.choice = null; // what to start once the street is ready: { card, run }
    this.navigate = navigate || ((url) => location.assign(url));
    this.dialog = h("dialog", { class: "lab-dialog", "aria-label": "Drive Lab" });
    this.dialog.addEventListener("click", (ev) => {
      if (ev.target === this.dialog) this.dialog.close();
      if (!navigate || ev.defaultPrevented || ev.button !== 0 || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey)
        return;
      // All same-tab drives, including the weather previews, must wait for
      // any queued practice and history writes before replacing the page.
      const link = ev.target.closest("a[href]:not([download])");
      if (link && (!link.target || link.target === "_self")) navigate(link.href, ev);
    });
    this.dialog.addEventListener("close", () => {
      if (this.dialog.open) return;
      this.libraryEvents?.abort();
      this.choose(null);
      if (this.ready) this.onPause(false);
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
    onBranch,
    onLive,
    onAgent,
    onPerception,
    onConnectModel,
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
        "Green: visible · Red: hidden · Amber: hazard · Magenta: siren · Yellow line: selected path",
      ),
      h("p", { class: "muted" }, "Red boxes show objects the driver cannot see. Use them to inspect blind spots."),
      (this.rejections = h("div", { class: "candidate-rejections" })),
    );
    this.eyes.setAttribute("aria-controls", this.perception.id);
    $("#hud-right").append(this.perception);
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
            onclick: (event) => {
              guardReplayTap(event);
              if (this.reviewing) this.live();
              else {
                this.openReplay();
                if (this.reviewing) this.play.focus();
              }
            },
          },
          "Rewind",
        )),
      ),
      (this.controls = h(
        "div",
        { class: "replay-controls", hidden: true },
        h(
          "div",
          { class: "replay-slider-wrap" },
          (this.slider = h("input", {
            id: "slider",
            type: "range",
            min: 0,
            max: 0,
            step: 1,
            value: 0,
            "aria-label": "Replay time",
            oninput: () => this.seek(Number(this.slider.value)),
          })),
          (this.incidentTicks = h("div", { class: "replay-ticks", "aria-hidden": "true" })),
        ),
        h(
          "div",
          { class: "replay-buttons" },
          (this.play = h("button", { class: "chip-button", onclick: () => this.togglePlayback() }, "Play replay")),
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
          h("button", { class: "chip-button", onclick: () => this.jump(0) }, "Oldest"),
          h("button", { class: "chip-button", onclick: () => this.stepFrame(-1) }, "−0.5 s"),
          h("button", { class: "chip-button", onclick: () => this.stepFrame(1) }, "+0.5 s"),
          h("button", { class: "chip-button", onclick: () => this.jump(Infinity) }, "Latest"),
          h("button", { class: "chip-button", onclick: () => this.previousIncident() }, "Before incident"),
          h("button", { class: "chip-button", onclick: () => this.nextIncident() }, "Next incident"),
          h("button", { class: "chip-button", onclick: () => this.branch("manual") }, "Take over here"),
          (this.branchAgent = h("select", { "aria-label": "Branch driver" })),
          h("button", { class: "chip-button", onclick: () => this.branch(this.branchAgent.value) }, "Try this driver"),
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
      )),
    );
    // Focus moves to Play on entry. Holding Enter should never start
    // playback, while the step buttons can still repeat.
    this.replay.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.repeat && (event.target === this.rewind || event.target === this.play))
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
  // How far the street has got (0 to 1), for the line across the top of the menu.
  setProgress(done) {
    this.progress = done;
    const line = this.dialog.querySelector(".lab-progress");
    if (!line) return;
    line.setAttribute("aria-valuenow", String(Math.round(done * 100)));
    line.style.setProperty("--done", String(done));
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
  streetReady() {
    if (this.ready) return;
    this.ready = true;
    this.dialog.querySelector(".lab-progress")?.remove();
    if (!this.dialog.open) return;
    this.onPause(true); // (the menu opened before there was a world to pause)
    const { choice } = this;
    this.choose(null);
    choice?.run();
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
  open(content, { library = false } = {}) {
    this.libraryEvents?.abort();
    this.choose(null);
    this.dialog.dataset.library = String(library);
    this.dialog.replaceChildren(
      ...(this.ready
        ? []
        : [
            h("div", {
              class: "lab-progress",
              role: "progressbar",
              "aria-label": "Preparing the street",
              "aria-valuemin": "0",
              "aria-valuemax": "100",
            }),
          ]),
      h(
        "div",
        { class: "lab-dialog-top" },
        library
          ? h(
              "button",
              {
                type: "button",
                class: "chip-button lab-back",
                "aria-label": "Back to Drive Lab",
                onclick: () => this.home(),
              },
              driveIcon("arrow"),
              "Drive Lab",
            )
          : h(
              "span",
              { class: "brand" },
              h("img", { src: appUrl("favicon.svg"), width: 30, height: 30, alt: "" }),
              "OpenStreetDrive",
            ),
        h(
          "button",
          {
            class: "chip-button",
            "aria-label": "Back to street · Close Drive Lab",
            onclick: () => this.dialog.close(),
          },
          "Back to street",
          driveIcon("arrow"),
        ),
      ),
      content,
    );
    this.dialog.scrollTop = 0;
    if (!this.ready) this.setProgress(this.progress ?? 0);
    if (!this.dialog.open) {
      if (this.ready) this.onPause(true);
      this.dialog.showModal();
    } else {
      this.dialog.querySelector(".lab-dialog-top button").focus({ preventScroll: true });
    }
  }
  home() {
    const afternoon = "A person in a yellow coat crosses West 8th Avenue ahead of a blue sedan.";
    const rainSrc = appUrl("assets/west-8th-rain.jpg");
    if (!this.rainPreview && matchMedia("(any-hover: hover)").matches && !navigator.connection?.saveData) {
      this.rainPreview = new Image();
      this.rainPreview.fetchPriority = "low";
      this.rainPreview.src = rainSrc;
    }
    const preview = h("img", {
      src: appUrl("assets/west-8th.jpg"),
      width: 960,
      height: 600,
      alt: afternoon,
    });
    const showWeather = (rain) => {
      const src = rain ? rainSrc : appUrl("assets/west-8th.jpg");
      if (preview.src === src) return;
      preview.src = src;
      preview.alt = rain
        ? "Brake lights reflect on the wet street as a pedestrian with a yellow umbrella crosses at night."
        : afternoon;
    };
    const crossing = (label, weather, time) => {
      const params = new URLSearchParams({ showcase: "crossing", weather, time });
      const current = new URLSearchParams(location.search);
      for (const key of ["quality", "touch"]) if (current.has(key)) params.set(key, current.get(key));
      const show = () => showWeather(weather === "rain");
      return h(
        "a",
        {
          href: appUrl("", params),
          "aria-label": `${label} on West 8th, watch the crossing`,
          onfocus: show,
          onpointerenter: show,
          onblur: (event) => {
            if (!event.currentTarget.matches(":hover")) showWeather(false);
          },
          onpointerleave: (event) => {
            if (!event.currentTarget.matches(":focus")) showWeather(false);
          },
        },
        driveIcon(weather === "rain" ? "rain" : "sun"),
        label,
      );
    };
    const place = this.city.label || this.city.city || "Canada";
    this.open(
      h(
        "div",
        { class: "lab-home" },
        h(
          "div",
          { class: "lab-hero" },
          h(
            "div",
            { class: "lab-start" },
            h("h1", { class: "lab-hero-title" }, "Choose a drive"),
            h(
              "div",
              { class: "lab-place" },
              driveIcon("pin"),
              h("span", {}, place),
              (this.onExplore || !this.ready) &&
                h(
                  "button",
                  {
                    type: "button",
                    "aria-haspopup": "dialog",
                    onclick: (event) => this.onStreet(event.currentTarget, () => this.explore()),
                  },
                  "Explore cities",
                ),
            ),
            h(
              "div",
              { class: "welcome-options" },
              this.welcomeCard("wheel", "Take a scenic drive", "Drive a local route at golden hour.", (event) =>
                this.onStreet(event.currentTarget, () => this.scenic("manual")),
              ),
              this.welcomeCard(
                "flag",
                "Can you beat the AI?",
                `${CHALLENGES.length} authored challenges and ${ROAD_TESTS.length} road tests.`,
                () => this.challenges(),
              ),
              this.welcomeCard("watch", "Watch the AI drive", "Follow Rules, rewind and take over.", (event) =>
                this.onStreet(event.currentTarget, () => this.scenic("rules")),
              ),
            ),
            !this.ready && h("p", { class: "lab-waiting sr-only", role: "status" }),
          ),
          h(
            "div",
            { class: "lab-crossing", role: "group", "aria-labelledby": "crossing-title" },
            preview,
            h(
              "div",
              { class: "lab-crossing-name" },
              h("strong", { id: "crossing-title" }, "Watch the crossing on West 8th"),
              h("span", {}, "Kitsilano, Vancouver · Rules driver"),
            ),
            h(
              "div",
              { class: "lab-crossing-options" },
              crossing("Afternoon", "dry", "afternoon"),
              crossing("Rain at night", "rain", "night"),
            ),
          ),
        ),
        h(
          "div",
          { class: "lab-footer" },
          ((line) => {
            catalogPlaces().then((text) => {
              if (text) line.textContent = `${text} · No key needed for Rules`;
            });
            return line;
          })(h("span", {}, "Real Canadian neighbourhoods · No key needed for Rules")),
          h(
            "span",
            { class: "lab-footer-links" },
            h(
              "a",
              { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener" },
              "© OpenStreetMap contributors",
            ),
            this.resultsLink(),
            h(
              "a",
              { href: "https://github.com/BrendanH18/OpenStreetDrive", target: "_blank", rel: "noopener" },
              "GitHub ↗",
            ),
          ),
        ),
        h(
          "p",
          { class: "lab-footnote" },
          this.demo
            ? "Public demo · Drive with a keyboard, touch or gamepad. Rules runs in your browser."
            : "Research simulator · Use a keyboard, touch or gamepad. Press ? on the street for controls.",
        ),
      ),
    );
  }
  explore() {
    // The native close event restores the street's pause state.
    // Only then can Explorer remember whether to resume the drive.
    this.dialog.addEventListener(
      "close",
      () => {
        if (!this.dialog.open) this.onExplore();
      },
      { once: true },
    );
    this.dialog.close();
  }
  // The leaderboard of committed results (results.html, ui/results.js).
  resultsLink() {
    return h(
      "a",
      { href: appUrl(this.demo ? "results.html" : "results"), target: "_blank", rel: "noopener" },
      "How the AI drivers did ↗",
    );
  }
  welcomeCard(icon, title, copy, onclick) {
    return h(
      "button",
      { class: "welcome-card", type: "button", onclick },
      driveIcon(icon),
      h("span", {}, h("strong", {}, title), h("span", {}, copy)),
      driveIcon("arrow"),
    );
  }
  async scenic(driver) {
    this.dialog.close();
    try {
      await this.onScenic(driver);
    } catch (error) {
      this.open(
        h(
          "div",
          {},
          h("h2", {}, "Could not find a scenic drive."),
          h("p", {}, error.message),
          h("button", { class: "toggle", onclick: () => this.scenic(driver) }, "Try again"),
        ),
      );
    }
  }
  challenges() {
    const goals = practiceGoals([...CHALLENGES, ...COMPOUND_DRIVES, ...ROAD_TESTS]);
    let practice = this.practice?.available === false ? this.practice : readPractice();
    let roadTests = readRoadTests();
    const filters = (this.challengeFilters ||= readLibraryFilters());
    const controls = {};
    const filterToggle = h("button", {
      class: "chip-button library-filter-toggle",
      type: "button",
      "aria-controls": "library-filters",
      "aria-expanded": "false",
      onclick() {
        this.setAttribute("aria-expanded", String(this.getAttribute("aria-expanded") !== "true"));
      },
    });
    const unique = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const picker = (key, label, options, ariaLabel = `Filter by ${label.toLowerCase()}`, defaultLabel = null) =>
      h(
        "label",
        {},
        h("span", {}, label),
        (controls[key] = h(
          "select",
          {
            "aria-label": ariaLabel,
            onchange: () => {
              filters[key] = controls[key].value;
              render();
            },
          },
          h(
            "option",
            { value: "" },
            defaultLabel ||
              {
                city: "All cities",
                province: "All provinces",
                skill: "All skills",
                weather: "Any weather",
                time: "Any time",
                progress: "Any progress",
                ai: "Any published result",
                sort: "Default order",
              }[key],
          ),
          options.map(([value, text]) =>
            h("option", { value, selected: filters[key] === value, "data-name": text }, text),
          ),
        )),
      );
    const grid = h("div", { class: "challenge-grid" });
    const compoundGrid = h("div", { class: "challenge-grid" });
    const count = h("p", { class: "challenge-results", role: "status", "aria-live": "polite", "aria-atomic": "true" });
    // (the filters in use as chips, each removing its own filter)
    const chips = h("div", { class: "challenge-chips", role: "group", "aria-label": "Filters in use" });
    const clearFilters = h("button", { class: "chip-button", onclick: () => reset() }, "Clear filters");
    const next = h("a", { class: "chip-button challenge-next" });
    const backupStatus = h("span", { class: "practice-backup-status muted", role: "status", "aria-live": "polite" });
    const reset = () => {
      for (const key of Object.keys(filters)) {
        filters[key] = "";
        if (controls[key]) controls[key].value = "";
      }
      render();
      controls.query.focus();
    };
    const emptyHints = h("div", {
      class: "challenge-relaxations",
      role: "group",
      "aria-label": "Show more challenges",
    });
    const empty = h(
      "div",
      { class: "challenge-empty", hidden: true },
      h("h2", {}, "No matching challenges"),
      h("p", {}, "Try another search or clear your filters to see every drive."),
      h("button", { class: "chip-button", onclick: reset }, "Clear filters"),
      emptyHints,
    );
    const resume = h("a", { class: "chip-button challenge-resume", hidden: true });
    const driverNoteEl = h("p", { class: "lab-footnote challenge-driver-note", role: "status", hidden: true });
    const summarySlot = h("div", { class: "practice-summary-slot" });
    const daySlot = h("div", {});
    const unreadable = h(
      "p",
      { class: "lab-footnote practice-unreadable", role: "status", hidden: true },
      "Some saved progress in this browser could not be read and is not shown. Your next recorded attempt replaces it; export what remains first if you need it.",
    );
    const challengeUrl = (challenge) => driveLink({ ...challengeConfig(challenge), drive: this.challengeDriver.value });
    // (road tests, lab/road-tests.js: a longer drive marked like an examiner's sheet)
    const roadGrid = h("div", { class: "challenge-grid road-test-grid" });
    const renderRoadTests = () =>
      roadGrid.replaceChildren(
        ...ROAD_TESTS.map((t) => {
          const status = roadTestStatus(t, roadTests.records),
            record = roadTestRecord(t, roadTests.records),
            best = record?.best;
          return h(
            "a",
            { class: "road-test-card", "data-road-test": t.id, href: challengeUrl(t) },
            h(
              "div",
              { class: "challenge-card-top" },
              h("span", { class: "challenge-icon", "aria-hidden": "true" }, t.icon),
              h("h2", {}, t.title),
              h("span", { class: "label" }, t.style),
            ),
            h("div", { class: "challenge-card-meta" }, `${challengeCity(t)} · ${t.region} · ${conditionsText(t)}`),
            h("p", {}, t.description),
            h(
              "div",
              { class: "challenge-badges" },
              h(
                "span",
                { class: `practice-badge practice-${status === "passed" ? "completed" : status}` },
                ROAD_TEST_LABELS[status],
              ),
              best
                ? h(
                    "span",
                    { class: "road-test-best" },
                    `Best: ${best.pass ? "Pass" : "Fail"} · ${best.demerits} demerit${best.demerits === 1 ? "" : "s"}`,
                  )
                : null,
              record
                ? h("span", { class: "practice-badge" }, `${record.passes}/${record.attempts} attempts passed`)
                : null,
            ),
            record
              ? h("div", { class: "challenge-card-meta challenge-last-tried" }, lastTriedText(record.last_at))
              : null,
            // (the challenges on the test's own streets you have completed cleanly: a warm-up, not a rule)
            ((text) => (text ? h("div", { class: "challenge-card-meta road-test-readiness" }, text) : null))(
              roadTestReadinessText(t, roadTestReadiness(t, CHALLENGES, practice.records)),
            ),
            h("strong", {}, status === "untried" ? "Take the test →" : "Retake the test →"),
          );
        }),
      );
    const cleanScore = (challenge) =>
      practiceStatus(challenge, practice.records) === "completed" ? practice.records[challenge.id].best_score : null;
    const sortMatches = (matches) => {
      if (!filters.sort) return matches;
      if (filters.sort === "recent") return sortRecentlyTried(matches, practice.records);
      if (filters.sort === "models") return sortByPublishedPasses(matches, verdicts);
      const statusRank = { untried: 0, attempted: 1, completed: 2 };
      const attemptRank = { attempted: 0, untried: 1, completed: 2 };
      return [...matches].sort((a, b) => {
        if (filters.sort === "untried") {
          return (
            statusRank[practiceStatus(a, practice.records)] - statusRank[practiceStatus(b, practice.records)] ||
            a.title.localeCompare(b.title)
          );
        }
        if (filters.sort === "attempted") {
          return (
            attemptRank[practiceStatus(a, practice.records)] - attemptRank[practiceStatus(b, practice.records)] ||
            a.title.localeCompare(b.title)
          );
        }
        if (filters.sort === "city") {
          return challengeCity(a).localeCompare(challengeCity(b)) || a.title.localeCompare(b.title);
        }
        if (filters.sort === "difficulty") {
          return a.difficulty.localeCompare(b.difficulty) || a.title.localeCompare(b.title);
        }
        if (filters.sort === "score") {
          return (cleanScore(b) ?? -1) - (cleanScore(a) ?? -1) || a.title.localeCompare(b.title);
        }
        if (filters.sort === "title") {
          return a.title.localeCompare(b.title);
        }
        return 0;
      });
    };
    let failedByAi = new Map();
    // (each challenge's published guarded verdicts, once they arrive: lab/versus-set.js)
    let verdicts = new Map();
    const progressMeter = h("progress", {
      class: "library-progress-meter",
      "aria-label": "Challenges completed cleanly",
    });
    const progressText = h("p", { class: "library-progress-text", role: "status", "aria-live": "polite" });
    let manualStarts = [];
    let reports = [];
    try {
      reports = readHistory();
      manualStarts = reports.filter((r) => r.driver === "manual" && r.config?.challenge).map((r) => r.started_at);
    } catch {
      /* Storage can be unavailable in private or embedded browsers. */
    }
    const notes = readNotes();
    const challengeCard = (c) => {
      const status = practiceStatus(c, practice.records);
      const best = cleanScore(c);
      const aiFail = failedByAi.get(c.id);
      const attempts = status === "untried" ? 0 : practice.records[c.id]?.attempts || 0;
      const lastTried = status === "untried" ? null : lastTriedText(practice.records[c.id]?.last_at);
      const city = challengeCity(c);
      const neighbourhood = challengeNeighbourhood(c);
      const place = neighbourhood.toLowerCase() === city.toLowerCase() ? city : `${city} · ${neighbourhood}`;
      const published = verdicts.get(c.id);
      const tally = publishedTallyText(publishedTally(published));
      const toBeat = timeToBeatText(published);
      const note = notes[c.id];
      return h(
        "a",
        {
          class: "challenge-card",
          [c.compound ? "data-compound-drive" : "data-challenge"]: c.id,
          href: challengeUrl(c),
        },
        h(
          "div",
          { class: "challenge-card-top" },
          h("span", { class: "challenge-icon", "aria-hidden": "true" }, c.icon),
          h(c.compound ? "h3" : "h2", {}, c.title),
          c.compound ? null : h("span", { class: "label" }, c.difficulty),
        ),
        h("div", { class: "challenge-card-meta" }, `${place} · ${conditionsText(c)}`),
        h("p", {}, c.description),
        h(
          "div",
          { class: "challenge-badges" },
          h("span", { class: `practice-badge practice-${status}` }, PRACTICE_LABELS[status]),
          best == null ? null : h("span", { class: "practice-badge" }, `Best: ${best}/100`),
          attempts ? h("span", { class: "practice-badge" }, `${attempts} attempt${attempts === 1 ? "" : "s"}`) : null,
          aiFail ? h("span", { class: "practice-badge beat-ai-badge", title: aiFail }, "Beat the AI") : null,
          // (a record saved on an earlier authored version does not count for this one)
          outdatedRecord(c, practice.records)
            ? h(
                "span",
                {
                  class: "practice-badge practice-outdated",
                  title: "This drive changed since your last attempt, so that attempt no longer counts.",
                },
                "Updated since your attempt",
              )
            : null,
        ),
        lastTried ? h("div", { class: "challenge-card-meta challenge-last-tried" }, lastTried) : null,
        // (how the published drivers did on the guarded track: lab/versus-set.js)
        tally || toBeat
          ? h(
              "div",
              { class: "challenge-others" },
              tally
                ? h("span", { class: "challenge-card-meta challenge-published", title: failedByText(published) }, tally)
                : null,
              toBeat ? h("span", { class: "challenge-card-meta challenge-to-beat" }, toBeat) : null,
            )
          : null,
        // (written in the drive report: ui/report-extras.js)
        note ? h("p", { class: "challenge-note" }, `Your note: ${note}`) : null,
        h(
          "strong",
          {},
          c.compound
            ? "Drive it →"
            : status === "attempted"
              ? "Retry challenge →"
              : status === "completed"
                ? "Practise again →"
                : "Try challenge →",
        ),
      );
    };
    const render = () => {
      writeLibraryFilters(filters);
      renderRoadTests();
      compoundGrid.replaceChildren(...COMPOUND_DRIVES.map(challengeCard));
      const filtered = filterChallenges(CHALLENGES, filters, practice.records, failedByAi);
      const matches = sortMatches(filtered);
      const completed = CHALLENGES.filter((c) => practiceStatus(c, practice.records) === "completed").length;
      count.textContent = `${matches.length} of ${CHALLENGES.length} challenges · ${completed} completed cleanly by you`;
      // (overall progress, road tests, models beaten and the practice streak above the library)
      const progress = libraryProgress(CHALLENGES, practice.records);
      progressMeter.max = progress.total;
      progressMeter.value = progress.completed;
      progressMeter.setAttribute(
        "aria-valuetext",
        `${progress.completed} of ${progress.total} challenges completed cleanly`,
      );
      const passedTests = ROAD_TESTS.filter((t) => roadTestStatus(t, roadTests.records) === "passed").length;
      const beaten = beatenChallenges(CHALLENGES, practice.records, failedByAi).length;
      const streak = practiceStreak(manualStarts);
      // (a streak that ended yesterday is kept by a drive today)
      const atRisk = streakAtRisk(manualStarts);
      progressText.textContent = [
        `${progress.completed} of ${progress.total} challenges completed cleanly, ${progress.attempted} attempted`,
        `${passedTests} of ${ROAD_TESTS.length} road tests passed`,
        failedByAi.size ? `you beat a published model on ${beaten} of the ${failedByAi.size} it failed` : null,
        streak > 1 ? `${streak}-day practice streak${atRisk ? ": drive today to keep it" : ""}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      // (each city, province and skill option counts its challenges and your clean completions)
      for (const key of ["city", "province", "skill"]) {
        const counts = optionCounts(CHALLENGES, key, practice.records);
        for (const option of controls[key]?.options ?? [])
          if (option.value) option.textContent = optionCountText(option.dataset.name, counts.get(option.value));
      }
      empty.hidden = matches.length > 0;
      // (with nothing shown: the single filters whose removal would show some, lab/practice-stats.js)
      emptyHints.replaceChildren(
        ...(matches.length
          ? []
          : relaxations(CHALLENGES, filters, practice.records, failedByAi).map(({ key, count }) =>
              h(
                "button",
                {
                  type: "button",
                  class: "chip-button challenge-relax",
                  onclick: () => {
                    filters[key] = "";
                    if (controls[key]) controls[key].value = "";
                    render();
                    controls.query.focus();
                  },
                },
                `Remove the ${FILTER_NAMES[key]} filter (${count} challenge${count === 1 ? "" : "s"})`,
              ),
            )),
      );
      // (the attempted challenge you drove most recently, to pick up where you left off)
      const unfinished = resumeChallenge(CHALLENGES, practice.records);
      resume.hidden = !unfinished;
      if (unfinished) {
        resume.textContent = `Resume: ${unfinished.title} →`;
        resume.href = challengeUrl(unfinished);
      } else resume.removeAttribute("href");
      // (totals, this week, breakdowns and you against the published drivers; it stays open when redrawn)
      daySlot.replaceChildren(dayLine({ challenges: CHALLENGES, records: practice.records, link: challengeUrl }));
      const summaryOpen = !!summarySlot.firstChild?.open;
      summarySlot.replaceChildren(
        practiceSummary({
          challenges: CHALLENGES,
          records: practice.records,
          tests: ROAD_TESTS,
          testRecords: roadTests.records,
          testsPassed: passedTests,
          reports,
          verdictOf: (r) => historyVerdict(r, challengeById, challengeFailures),
          verdicts,
          link: challengeUrl,
        }),
      );
      summarySlot.firstChild.open = summaryOpen;
      unreadable.hidden = !(practice.unreadable || roadTests.unreadable);
      grid.replaceChildren(...matches.map(challengeCard));
      const recommendation =
        matches.find((c) => practiceStatus(c, practice.records) === "attempted") ||
        matches.find((c) => practiceStatus(c, practice.records) === "untried") ||
        matches[0];
      next.hidden = !recommendation;
      next.textContent = recommendation ? `Practise next: ${recommendation.title} →` : "Practise next";
      if (recommendation) next.href = challengeUrl(recommendation);
      else next.removeAttribute("href");
      // (why this one: attempted before untried, lab/practice-stats.js)
      next.title = nextReason(recommendation, null, practice.records) ?? "";
      // (a driver other than you records nothing as yours)
      const driverNote = driverNoteText(
        this.challengeDriver.value,
        this.challengeDriver.selectedOptions?.[0]?.textContent,
      );
      driverNoteEl.textContent = driverNote ?? "";
      driverNoteEl.hidden = !driverNote;
      surprise.disabled = !matches.length;
      shown = matches;
      copyLinks.disabled = !matches.length;
      const inUse = activeFilters(filters, (key, value) => {
        const option = [...(controls[key]?.options ?? [])].find((o) => o.value === value);
        return option?.dataset.name || option?.textContent || value;
      });
      clearFilters.disabled = !inUse.length;
      const applied = inUse.filter(({ key }) => key !== "query").length;
      filterToggle.textContent = applied ? `Filters · ${applied}` : "Filters";
      chips.replaceChildren(
        ...inUse.map(({ key, label }) =>
          h(
            "button",
            {
              type: "button",
              class: "chip-button challenge-chip",
              "aria-label": `Remove filter ${label}`,
              onclick: () => {
                filters[key] = "";
                if (controls[key]) controls[key].value = "";
                render();
                (chips.querySelector("button") || controls.query).focus();
              },
            },
            `${label} ×`,
          ),
        ),
      );
    };
    // (a random drive among the matches, untried ones first: lab/practice.js surpriseChallenge)
    const surprise = h(
      "button",
      {
        type: "button",
        class: "chip-button",
        onclick: () => {
          const pick = surpriseChallenge(
            sortMatches(filterChallenges(CHALLENGES, filters, practice.records, failedByAi)),
            practice.records,
          );
          if (pick) this.navigate(challengeUrl(pick));
        },
      },
      "Surprise me",
    );
    // (the challenges shown, to send to someone: the filters choose the set)
    let shown = [];
    const copyLinks = h(
      "button",
      {
        type: "button",
        class: "chip-button",
        onclick: async () => {
          const copied = await copyText(challengeLinks(shown, challengeUrl));
          linkStatus.textContent = copied
            ? `Copied ${shown.length} link${shown.length === 1 ? "" : "s"}.`
            : "Could not copy the links.";
        },
      },
      "Copy links",
    );
    const linkStatus = h("span", { class: "muted challenge-link-status", "aria-live": "polite" });
    aiFailures().then((failures) => {
      failedByAi = failures;
      if (grid.isConnected) render();
    });
    challengeVerdicts().then((published) => {
      verdicts = published;
      if (grid.isConnected) render();
    });

    // Practice backup controls live in their own `.practice-backup` container so `.challenge-library-actions` keeps "Clear filters" first.
    let resetArmed = false,
      resetTimer = null;
    const resetProgressBtn = h(
      "button",
      {
        type: "button",
        class: "chip-button",
        onclick: async () => {
          if (!resetArmed) {
            resetArmed = true;
            resetProgressBtn.textContent = "Confirm reset?";
            resetProgressBtn.classList.add("confirming");
            clearTimeout(resetTimer);
            resetTimer = setTimeout(() => {
              resetArmed = false;
              resetProgressBtn.textContent = "Reset progress";
              resetProgressBtn.classList.remove("confirming");
            }, 4000);
            return;
          }
          clearTimeout(resetTimer);
          resetArmed = false;
          resetProgressBtn.textContent = "Reset progress";
          resetProgressBtn.classList.remove("confirming");
          resetProgressBtn.disabled = true;
          // (what is about to be cleared, kept for this visit so the reset can be undone)
          const before = await exportPracticeBackup();
          const result = await resetPractice();
          resetProgressBtn.disabled = false;
          if (result.available) {
            this.practice = practice = { records: {}, available: true };
            roadTests = { records: {}, available: true };
          }
          backupStatus.textContent = result.available
            ? "Practice and road-test progress cleared."
            : "Browser storage is unavailable.";
          const hadProgress = before && Object.keys(before.practice).length + Object.keys(before.road_tests).length > 0;
          if (result.available && hadProgress)
            backupStatus.append(
              " ",
              h(
                "button",
                {
                  type: "button",
                  class: "text-button practice-reset-undo",
                  onclick: async () => {
                    try {
                      const restored = await importPracticeBackup(before, undefined, () => false);
                      if (!restored) throw new Error("Progress changed since the reset.");
                      this.practice = practice = { records: restored.practice, available: restored.available };
                      roadTests = { records: restored.roadTests, available: restored.available };
                      backupStatus.textContent = "Reset undone. Your progress is back.";
                    } catch (error) {
                      backupStatus.textContent = `Could not undo the reset: ${error.message}`;
                    }
                    goals.refresh();
                    render();
                  },
                },
                "Undo",
              ),
            );
          goals.refresh();
          render();
        },
      },
      "Reset progress",
    );
    const restore = practiceImport(
      backupStatus,
      (imported) => {
        this.practice = practice = { records: imported.practice, available: imported.available };
        roadTests = { records: imported.roadTests, available: imported.available };
        goals.refresh();
        render();
      },
      (id) => challengeById(id)?.title ?? id,
    );
    const exportProgress = async () => {
      const payload = await exportPracticeBackup();
      if (!payload) {
        backupStatus.textContent = "Could not read saved practice progress.";
        return;
      }
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      downloadJson(`jev-practice-backup-${stamp}.json`, payload);
      backupStatus.textContent = "Practice backup exported.";
    };

    const sort = picker(
      "sort",
      "Sort",
      [
        ["untried", "Untried first"],
        ["attempted", "Attempted first"],
        ["city", "City"],
        ["difficulty", "Difficulty"],
        ["title", "A–Z"],
        ["score", "Best clean score"],
        ["recent", "Recently tried"],
        ["models", "Hardest for published drivers"],
      ],
      "Sort challenges",
      "Default order",
    );
    sort.classList.add("challenge-sort");
    const library = libraryTabs([
      {
        id: "challenges",
        title: "Challenges",
        count: CHALLENGES.length,
        content: [
          h(
            "div",
            { class: "challenge-filters", role: "group", "aria-label": "Find a challenge" },
            h(
              "label",
              { class: "challenge-search" },
              h("span", {}, "Search challenges"),
              (controls.query = h("input", {
                type: "search",
                value: filters.query,
                placeholder: "Title, place or lesson",
                "aria-label": "Search challenges",
                oninput: () => {
                  filters.query = controls.query.value;
                  render();
                },
              })),
            ),
            sort,
            filterToggle,
            h(
              "div",
              { id: "library-filters" },
              picker(
                "city",
                "City",
                unique(CHALLENGES.map(challengeCity)).map((value) => [value, value]),
              ),
              picker(
                "province",
                "Province",
                unique(CHALLENGES.map(challengeProvince)).map((value) => [value, value]),
              ),
              picker(
                "skill",
                "Skill",
                unique(CHALLENGES.map((c) => c.difficulty)).map((value) => [value, value]),
              ),
              picker(
                "weather",
                "Weather",
                unique(CHALLENGES.map((c) => c.weather)).map((value) => [value, value]),
              ),
              picker(
                "time",
                "Time of day",
                unique(CHALLENGES.map((c) => c.time)).map((value) => [value, value]),
              ),
              picker("progress", "Progress", Object.entries(PRACTICE_LABELS)),
              picker(
                "ai",
                "Published models",
                [
                  ["model-failed", "A published model failed it"],
                  ["beaten", "You beat a published model"],
                ],
                "Filter by published model results",
              ),
            ),
          ),
          h(
            "div",
            { class: "challenge-library-actions" },
            count,
            clearFilters,
            next,
            resume,
            surprise,
            copyLinks,
            linkStatus,
          ),
          chips,
          grid,
          empty,
        ],
      },
      {
        id: "tests",
        title: "Road tests",
        count: ROAD_TESTS.length,
        content: h(
          "section",
          { class: "road-test-library", "aria-labelledby": "road-tests-heading" },
          h("h2", { id: "road-tests-heading", class: "road-test-heading" }, "Road tests"),
          h(
            "p",
            { class: "lab-footnote" },
            `Follow the examiner’s directions on a fixed route. Dangerous actions and violations fail the test. Minor errors cost demerits. Only an unchanged manual attempt counts toward your progress${roadTests.available ? "" : ". Browser storage is unavailable"}.`,
          ),
          roadGrid,
        ),
      },
      {
        id: "compound",
        title: "Compound drives",
        count: COMPOUND_DRIVES.length,
        content: h(
          "section",
          { class: "compound-drive-library", "aria-labelledby": "compound-drives-heading" },
          h("h2", { id: "compound-drives-heading", class: "road-test-heading" }, "Compound drives"),
          compoundGrid,
        ),
      },
      {
        id: "practice",
        title: "Practice",
        content: [
          h("div", { class: "library-progress" }, progressMeter, progressText),
          daySlot,
          goals.section,
          summarySlot,
          h(
            "p",
            { class: "lab-footnote" },
            practice.available
              ? "This browser saves your manual practice. To finish cleanly, arrive without any challenge failures under the original conditions. AI, mixed, modified and replay attempts stay separate."
              : "Browser storage is unavailable. Practice progress cannot be saved on this device.",
          ),
          h(
            "div",
            { class: "practice-backup" },
            h("span", { class: "label" }, "Progress backup"),
            h("button", { type: "button", class: "chip-button", onclick: exportProgress }, "Export JSON"),
            h(
              "button",
              {
                type: "button",
                class: "chip-button",
                onclick: () => {
                  downloadCsv(
                    `jev-practice-progress-${new Date().toISOString().slice(0, 10)}.csv`,
                    PROGRESS_CSV_HEADERS,
                    progressCsvRows(CHALLENGES, practice.records, ROAD_TESTS, roadTests.records),
                  );
                  backupStatus.textContent = "Progress exported as CSV.";
                },
              },
              "Export CSV",
            ),
            h("label", { class: "chip-button practice-import-label" }, "Import JSON", restore.input),
            resetProgressBtn,
            backupStatus,
          ),
          restore.panel,
        ],
      },
    ]);
    this.open(
      h(
        "div",
        { class: "drive-library" },
        h(
          "div",
          { class: "library-heading" },
          h("h1", { class: "challenge-title" }, "Drive library"),
          h(
            "label",
            { class: "challenge-driver" },
            "Drive with ",
            (this.challengeDriver = h(
              "select",
              { "aria-label": "Challenge driver", onchange: render },
              h("option", { value: "manual" }, "Me · manual"),
              ...agentDefinitions()
                .filter((a) => a.available !== false)
                .map((a) => h("option", { value: a.id }, agentOptionLabel(a))),
            )),
          ),
        ),
        h(
          "p",
          { class: "library-hint" },
          "Compare drivers on the same route and conditions. A higher score alone doesn’t mean a safer drive.",
        ),
        driverNoteEl,
        unreadable,
        library.bar,
        library.panels,
        h(
          "div",
          { class: "lab-footer" },
          h(
            "span",
            { class: "lab-footer-links" },
            this.resultsLink(),
            h(
              "a",
              { href: appUrl(this.demo ? "arena.html" : "arena"), target: "_blank", rel: "noopener" },
              "Evaluate agents ↗",
            ),
          ),
        ),
      ),
      { library: true },
    );
    this.libraryEvents = new AbortController();
    window.addEventListener(
      "storage",
      (event) => {
        goals.storageChanged(event.key);
        // (an attempt recorded or a backup restored in another tab shows here without reopening)
        if (![null, PRACTICE_KEY, ROAD_TEST_KEY].includes(event.key)) return;
        this.practice = practice = readPractice();
        roadTests = readRoadTests();
        render();
      },
      { signal: this.libraryEvents.signal },
    );
    // (/ focuses the challenge search from anywhere in the library but a field)
    this.dialog.addEventListener(
      "keydown",
      (event) => {
        if (!librarySearchKey(event)) return;
        event.preventDefault();
        library.select(0);
        controls.query.focus();
        controls.query.select?.();
      },
      { signal: this.libraryEvents.signal },
    );
    // (a remembered filter whose option no longer exists falls back to showing everything)
    for (const [key, control] of Object.entries(controls))
      if (control.tagName === "SELECT" && control.value !== filters[key]) filters[key] = control.value;
    render();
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
  renderIncidentTicks() {
    if (!this.incidentTicks || !this.recorder?.frames?.length) return;
    const frames = this.recorder.frames;
    const firstT = frames[0].t;
    const span = Math.max(0.001, frames.at(-1).t - firstT);
    const markers = this.recorder.markers || [];
    // (a tick rewinds to three seconds before its event, as Before incident does; keyboard users
    // reach the same moments with the incident buttons, so the ticks stay out of the tab order)
    this.incidentTicks.replaceChildren(
      ...markers.map((m) =>
        h("button", {
          type: "button",
          tabindex: "-1",
          class: "replay-tick",
          style: { left: `${Math.max(0, Math.min(100, ((m.t - firstT) / span) * 100))}%` },
          title: `${m.t.toFixed(1)} s · ${m.type.replaceAll("_", " ")} · rewind to just before it`,
          onclick: () => this.rewindTo(m.t),
        }),
      ),
    );
  }
  update(recorder, now) {
    this.recorder = recorder;
    const short = recorder.frames.length < 2;
    if (this.replay.hidden !== short) this.replay.hidden = short;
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
    this.renderIncidentTicks();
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
  }
  // Paused, three seconds before simulation time `t` (or the oldest checkpoint).
  rewindTo(t) {
    if (!this.reviewing || !this.recorder?.frames.length) return;
    const frames = this.recorder.frames;
    const target = Math.max(frames[0].t, t - 3);
    this.playing = false;
    this.play.textContent = "Play replay";
    this.seek(
      Math.max(
        0,
        frames.findLastIndex((f) => f.t <= target),
      ),
    );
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
    this.onLive();
    this.endReview();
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
