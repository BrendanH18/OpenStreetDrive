// Run on /tests or from the simulator: await import('/tests/ui-tests.js').then(m => m.runUiTests())
// Use the real page markup in a detached root so the live HUD and driver remain untouched.
import { downloadCsv, downloadJson } from "../js/ui/export.js";
import { Cockpit } from "../js/ui/cockpit.js";
import { ModelSetup } from "../js/ui/model-setup.js";
import { agentDefinition, registerAgent, removeAgent } from "../js/brain/registry.js";
import { DriveLab } from "../js/ui/lab.js";
import { TouchControls, STEER_RANGE_PX } from "../js/ui/touch.js";
import { bindMapPicker } from "../js/ui/map-picker.js";
import { clampLook, photoFilename, PhotoMode } from "../js/ui/photo-mode.js";
import { Input } from "../js/ui/input.js";
import { Hud } from "../js/ui/hud.js";
import { HUD_DEFAULTS, createStore } from "../js/ui/hud-layout.js";
import { Insights } from "../js/ui/insights.js";
import { memoryStorage, tick } from "./storage-fixtures.js";
import { captureDownloads, withMemoryStores } from "./lab-fixtures.js";

async function detachedHud() {
  const html = await fetch("/").then((r) => r.text());
  const page = new DOMParser().parseFromString(html, "text/html");
  const root = document.createElement("div");
  root.append(page.querySelector("#hud"));
  const storage = memoryStorage();
  const layout = createStore(HUD_DEFAULTS);
  const hud = new Hud(root, { layout, storage });
  const insights = new Insights(root, layout, { storage });
  const $ = (id) => root.querySelector(`#${id}`);
  return { root, storage, layout, hud, insights, $ };
}

// A detached Hud still applies its look to the page. Save it before construction, even for a failed check.
export async function withTestHud(run) {
  const focus = document.activeElement;
  const attributes = [
    [document.body, "class"],
    ...["data-hud-scale", "data-hud-surface", "data-hud-theme"].map((name) => [document.documentElement, name]),
    ...["theme-color", "color-scheme"].map((name) => [document.querySelector(`meta[name="${name}"]`), "content"]),
  ]
    .filter(([node]) => node)
    .map(([node, key]) => [node, key, node.getAttribute(key)]);
  let fixture;
  try {
    fixture = await detachedHud();
    // An open photo session hides the temporary controls that need focus or SVG measurements.
    document.body.classList.remove("photo-mode");
    return await run(fixture);
  } finally {
    fixture?.insights.unsubscribe();
    clearTimeout(fixture?.hud.badgeTimer);
    clearTimeout(fixture?.hud.copyLogTimer);
    clearTimeout(fixture?.hud.copyLinkTimer);
    if (fixture?.hud.badgeResume) document.removeEventListener("visibilitychange", fixture.hud.badgeResume);
    for (const [node, key, value] of attributes) {
      if (value === null) node.removeAttribute(key);
      else node.setAttribute(key, value);
    }
    if (focus?.isConnected) focus.focus?.({ preventScroll: true });
  }
}

// Shadow inherited browser APIs only on the instance, preserving any existing test override.
export function overrideProperty(target, key, descriptor) {
  const original = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, ...descriptor });
  return () => {
    if (original) Object.defineProperty(target, key, original);
    else Reflect.deleteProperty(target, key);
  };
}

// Redirect just the synchronous registrations made by a fixture, never a live page's events.
export function localListeners(target, create) {
  const listener = { value: target.addEventListener.bind(target) };
  const restoreWindow = overrideProperty(window, "addEventListener", listener);
  let restoreDocument;
  try {
    restoreDocument = overrideProperty(document, "addEventListener", listener);
    return create();
  } finally {
    restoreDocument?.();
    restoreWindow();
  }
}

export async function captureCopy(action, blocked = false) {
  const writes = [];
  const clipboard = {
    async writeText(text) {
      writes.push(text);
      if (blocked) throw new DOMException("Blocked", "NotAllowedError");
    },
  };
  const restore = overrideProperty(navigator, "clipboard", { value: clipboard });
  try {
    await action();
    await tick(); // A button's async click handler reports the outcome after copyText resolves.
    return writes.length === 1 ? writes[0] : "";
  } finally {
    restore();
  }
}

export function change(control, value, event = control.matches("select, [type=checkbox]") ? "change" : "input") {
  if (control.type === "checkbox") control.checked = value;
  else control.value = value;
  control.dispatchEvent(new Event(event, { bubbles: true }));
}

export function pressKey(element, key, { type = "keydown", ...options } = {}) {
  return !element.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...options }));
}

export function runUiTests() {
  return withTestHud(runChecks);
}

async function runChecks(fixture) {
  const { root, hud, storage } = fixture;
  const results = [];
  const check = (name, ok) => results.push({ name, ok: !!ok });
  const candidate = (id, speed = 10) => ({ id, eligible: true, law: { kind: "lane", vTarget: speed, offset: 0 } });
  const candidates = [candidate("keep_lane_target"), candidate("keep_lane_slow", 5)];
  const decision = (source, extra = {}) => ({
    candidates,
    chosenId: candidates[0].id,
    motion: "drive",
    meta: { source, latency_ms: 32, input_tokens: 120 },
    answers: {},
    ...extra,
  });

  hud.updateDecision(decision("rules_fallback"), true);
  check(
    "Rules fallbacks never appear as a successful model response",
    hud.el.source.classList.contains("fallback") && !hud.el.source.classList.contains("live"),
  );
  check(
    "Fallbacks do not claim that one option passed safety checks",
    hud.el.options.textContent.includes("Rules fallback") && !hud.el.options.textContent.includes("Only one"),
  );
  hud.updateDecision(decision("local"), true);
  check("Multiple local options do not claim a single safe choice", !hud.el.options.textContent.includes("Only one"));
  hud.updateDecision(decision("local", { candidates: [candidates[0]] }), true);
  check(
    "A single eligible local option is described accurately",
    hud.el.options.textContent.includes("Only one safe option"),
  );
  hud.updateDecision(
    decision("jev", {
      meta: { source: "jev", fallback: "invalid vector" },
      answers: { vector: { probabilities: { nonsense: 1 } } },
    }),
    true,
  );
  check(
    "Invalid model vectors show fallback status and suppress invalid probabilities",
    hud.el.source.classList.contains("fallback") && !hud.el.options.textContent.includes("nonsense"),
  );
  hud.updateDecision(
    decision("jev", { answers: { vector: { probabilities: { keep_lane_target: 0.8, keep_lane_slow: 0.2 } } } }),
    true,
  );
  check(
    "Model candidate speeds use km/h",
    hud.el.options.textContent.includes("36 km/h") && hud.el.options.textContent.includes("80%"),
  );
  const options = hud.el.options.firstChild;
  hud.updateDecision(hud.shownDecision, true);
  check("Unchanged decisions reuse the existing option nodes", options === hud.el.options.firstChild);
  const many = Array.from({ length: 6 }, (_, i) => candidate(`option_${i}`));
  hud.updateDecision(
    decision("jev", {
      candidates: many,
      chosenId: "option_5",
      answers: { vector: { probabilities: Object.fromEntries(many.map((c, i) => [c.id, (6 - i) / 21])) } },
    }),
    true,
  );
  check(
    "The executed option stays visible even outside the five largest probabilities",
    hud.el.options.querySelector(".chosen")?.title.includes("option_5"),
  );
  hud.updateDecision(decision("local", { motion: "stop", chosenId: "hard_brake" }), true);
  check(
    "An emergency braking decision is not described as holding still",
    hud.el.motion.textContent === "Braking to stop",
  );
  hud.updateDecision(decision("local", { motion: "stop", chosenId: "hold" }), true);
  check("A stationary stop is described as holding still", hud.el.motion.textContent === "Holding still");
  hud.updateDecision(null, false);
  check(
    "Disabling autopilot clears current decision telemetry",
    hud.el.latency.textContent === "–" && hud.el.tokens.textContent === "–" && hud.el.source.title === "",
  );

  hud.setBrain("rules");
  hud.onBrainChange((name) => hud.setBrain(name));
  const [rules, pillar] = hud.el.brainButtons;
  check(
    "The pilot row offers the three pillars in order: Rules, Decision, LLM",
    hud.el.brainButtons.map((b) => b.dataset.brain).join() === "rules,decision,llm" &&
      pillar.textContent === "Decision" &&
      hud.el.menus.decision?.getAttribute("aria-haspopup") === "menu",
  );
  hud.setDecision({ label: "Jev", available: true });
  pressKey(rules, "ArrowRight");
  check(
    "Brain radio buttons support arrow-key selection and one tab stop",
    pillar.getAttribute("aria-checked") === "true" && pillar.tabIndex === 0 && rules.tabIndex === -1,
  );
  hud.setBrain("rules");
  hud.setDecision({ label: "LiquidAI: d1 (OpenRouter)", available: true });
  hud.setBrain("decision:d1");
  check(
    "Jev and every decision:<name> driver select the Decision button, which names the model",
    pillar.getAttribute("aria-checked") === "true" &&
      pillar.title.includes("LiquidAI: d1") &&
      pillar.title.startsWith("1 ·"),
  );
  hud.setBrain("jev");
  check("The built-in Jev drives under the Decision button too", pillar.getAttribute("aria-checked") === "true");
  const llm = hud.el.brainButtons.find((b) => b.dataset.brain === "llm");
  hud.setLlm({ label: "GPT-6 Luna (OpenRouter)", available: true });
  hud.setBrain("llm:luna");
  check(
    "Every LLM driver selects the LLM button, which names the model and keeps one tab stop",
    llm.getAttribute("aria-checked") === "true" &&
      llm.tabIndex === 0 &&
      rules.tabIndex === -1 &&
      pillar.tabIndex === -1 &&
      llm.title.includes("GPT-6 Luna") &&
      !llm.hidden,
  );
  hud.setLlm({ offered: false });
  check("The LLM button and its menu are hidden without a server to hold keys", llm.hidden && hud.el.menus.llm.hidden);
  hud.setDecision({ label: "Jev", available: false, menu: false });
  check(
    "Without a server the Decision button stays, unavailable, without its menu",
    !pillar.hidden &&
      hud.el.menus.decision.hidden &&
      pillar.getAttribute("aria-disabled") === "true" &&
      pillar.title.includes("local app"),
  );
  hud.setBrain("jev");
  hud.setDecision({ label: "Jev", available: false });
  check(
    "An unavailable decision model is exposed to assistive technology and offers a key",
    pillar.getAttribute("aria-disabled") === "true" &&
      pillar.classList.contains("unavailable") &&
      pillar.title.includes("needs a key") &&
      !hud.el.menus.decision.hidden,
  );
  hud.setLlm({ label: "GPT-6 Luna (OpenRouter)", available: true });
  hud.setBrain("rules");
  pressKey(rules, "ArrowRight");
  check(
    "Arrow keys skip an unavailable Decision button and reach the LLM button",
    llm.getAttribute("aria-checked") === "true",
  );
  hud.setDecision({ label: "Jev", available: true });
  check(
    "A usable decision model clears the unavailable state",
    pillar.getAttribute("aria-disabled") === "false" && !pillar.classList.contains("unavailable"),
  );
  const state = {
    ego: { v: 10 },
    road: { limit: 13.9, name: "Test Road" },
    nav: null,
    violations: { collisions: 0, red_lights_run: 0, stop_signs_run: 0, off_road_s: 0, safety_brakes: 0, fallbacks: 0 },
    decision: null,
    totals: { cost: 0 },
    paused: false,
    autopilot: false,
    hasRoute: false,
  };
  hud.brain = "decision:d1";
  hud.update({ ...state, ego: { v: 0 }, road: null, autopilot: true, hasRoute: true }, -1000);
  check("The drive mode names a decision driver without its prefix", hud.el.mode.textContent === "D1 PILOT");
  hud.brain = "rules";
  hud.lastUpdate = -Infinity;
  hud.toggleKeys(true);
  check(
    "Shortcut help synchronizes its button state",
    !hud.el.keysHelp.hidden &&
      hud.el.keysToggle.getAttribute("aria-expanded") === "true" &&
      storage.getItem("jev-fsd-ui-help-seen") === "true",
  );

  hud.update(state, 0);
  const observer = new MutationObserver(() => {});
  observer.observe(hud.el.root, { subtree: true, childList: true, characterData: true, attributes: true });
  hud.update(state, 100);
  check("An unchanged HUD performs no DOM writes", observer.takeRecords().length === 0);
  state.ego.v = 20;
  hud.update(state, 150);
  check("HUD updates are bounded to 10 Hz", hud.el.speed.textContent === "36");
  hud.update(state, 200);
  check(
    "Speed warnings use the same grace as scoring",
    !hud.el.speedWarning.hidden && hud.el.cluster.classList.contains("speeding"),
  );
  hud.decisionTimes = [0];
  hud.update(state, 61000);
  check("The rolling decision rate expires while driving is stopped", hud.el.rate.textContent === "0");
  observer.disconnect();

  hud.updateNav({ next_turn: "sharp_left", turn_in_m: 8, remaining_m: 999 }, false, true);
  check(
    "Sharp turns use human wording and metres close to the junction",
    hud.el.nav.textContent.endsWith("Turn sharply left") && hud.el.navDistance.textContent === "8 m",
  );
  check(
    "The total distance uses kilometre units across the rounding boundary",
    hud.el.navRemaining.textContent.startsWith("1.0 km total"),
  );
  hud.updateNav({ next_turn: "future", remaining_m: 200 }, false, true);
  check(
    "Unknown turns show a usable instruction without inventing a distance",
    hud.el.nav.textContent === "Follow the route" && hud.el.navDistance.textContent === "–",
  );
  hud.updateNav(null, true, false);
  check("The pause readout works without letter shortcuts", hud.el.nav.textContent === "Select Resume to continue");

  hud.setTime("11:12");
  check(
    "A custom time appears in the current selection without becoming a preset",
    hud.el.time.selectedOptions[0]?.textContent === "11:12" &&
      root.querySelector('.time-presets [data-value="noon"]') &&
      !root.querySelector('.time-presets [data-value="custom"]'),
  );
  hud.setTime("noon");
  check("Picking a preset hides the previous custom time", hud.customTime.hidden && hud.el.time.value === "noon");
  hud.initFeatureSwitches(new URLSearchParams("buses=0"));
  check(
    "The feature switch count reflects disabled URL options",
    hud.featureCount.textContent.startsWith(
      `${hud.el.featureSwitchesList.querySelectorAll("input:checked").length} of`,
    ),
  );
  const busSwitch = hud.el.featureSwitchesList.querySelector('[data-feature-flag="buses"]');
  change(busSwitch, true);
  check(
    "Changing feature switches enables apply and marks a pending restart",
    !hud.el.featureSwitchesApply.disabled &&
      hud.featureCount.textContent.includes("1 changed, waiting for a new world"),
  );
  check("Enable all is disabled when every switch is enabled", hud.el.featureSwitchesAll.disabled);
  change(busSwitch, false);
  check("Undoing a feature switch edit prevents an unnecessary restart", hud.el.featureSwitchesApply.disabled);

  state.ego.v = -20;
  state.road = null;
  hud.update(state, 62000);
  check("Reverse driving has its own manual readout", hud.el.mode.textContent === "REVERSE");
  check("Unknown road speed limits do not raise a speeding notice", hud.el.speedWarning.hidden);
  state.ego.v = NaN;
  hud.update(state, 62100);
  check("Unavailable speed measurements display a dash", hud.el.speed.textContent === "–");
  hud.updateDecision(
    decision("jev", {
      meta: { source: "jev", input_tokens: 0 },
      candidates: [{ ...candidates[0], flagged: true, reject: "red_light" }],
      answers: { vector: { probabilities: { keep_lane_target: 0, invented: 1 } } },
    }),
    true,
  );
  check(
    "Zero input tokens remain distinguishable from missing latency",
    hud.el.tokens.textContent === "0" && hud.el.latency.textContent === "–",
  );
  check(
    "HUD zero-probability bars are empty and unknown IDs are skipped",
    hud.el.options.querySelectorAll(".option").length === 1 &&
      hud.el.options.querySelector(".option i").style.width === "0%",
  );
  check("HUD displays a human-readable rule flag", hud.el.options.textContent.includes("red light"));
  hud.updateDecision(decision("local", { candidates: [] }), true);
  check("HUD explains an empty safety filter result", hud.el.options.textContent.includes("No manoeuvre passed"));
  hud.badge("Collision", "alert");
  hud.badge("Weather changed");
  check("A lower-priority notice cannot immediately overwrite an alert", hud.el.badge.textContent === "Collision");
  clearTimeout(hud.badgeTimer);
  try {
    await checkHudRegions(fixture, check);
  } catch (error) {
    check(`The HUD regions run without errors: ${error?.stack || error}`, false);
  }

  const cockpit = new Cockpit();
  try {
    // (the wipers on: the blades are drawn only while they sweep)
    const on = (weather, sweep, fov) => cockpit.update("hood", weather, sweep, fov, undefined, true);
    on("rain", 0.6);
    observer.observe(cockpit.root, { attributes: true, childList: true, characterData: true, subtree: true });
    on("rain", 0.6);
    check("An unchanged windshield emits no DOM mutations", observer.takeRecords().length === 0);
    check("Rain sweeps the same fraction as the exterior blades", cockpit.lastAngle === "13.00");
    // Seek in both directions. Water carried by the blades turns with their sheets without repainting the glass.
    const atStart = cockpit.root.innerHTML;
    const onlyTurns = [0.9, 0.1, 0.6].every((sweep) => {
      on("rain", sweep);
      const writes = observer.takeRecords();
      return (
        writes.length === 2 &&
        cockpit.blades.every(({ sheet }) => writes.some((m) => m.target === sheet && m.attributeName === "style"))
      );
    });
    check(
      "Seeking in rain only turns the two sheets and restores the same glass",
      onlyTurns && cockpit.root.innerHTML === atStart,
    );
    const covered = (y) => cockpit.frame.isPointInFill(new DOMPoint(800, y));
    const oldScale = cockpit.scale;
    // Use the actual SVG stroke at each angle, independent of the sector
    // calculation that keeps the beads off the moving blades.
    const clearSweep = (fov) => {
      const lip = cockpit.rim.querySelector("path");
      const length = lip.getTotalLength();
      const rim = Array.from({ length: 101 }, (_, i) => lip.getPointAtLength((length * i) / 100));
      for (let i = 0; i <= 20; i++) {
        on("rain", i / 20, fov);
        const glass = cockpit.drops.getScreenCTM();
        for (const { g } of cockpit.blades) {
          const blade = g.children[1];
          const inverse = blade.getScreenCTM().inverse();
          const toBlade = inverse.multiply(lip.getScreenCTM());
          if (rim.some((p) => blade.isPointInStroke(p.matrixTransform(toBlade)))) return false;
          const local = inverse.multiply(glass);
          for (const drop of cockpit.drops.children) {
            const p = new DOMPoint(drop.cx.baseVal.value, drop.cy.baseVal.value);
            if (blade.isPointInStroke(p.matrixTransform(local))) return false;
          }
        }
      }
      return cockpit.drops.childElementCount > 0;
    };
    check("Rain beads and the wet rim stay outside the sweep of both blades in landscape", clearSweep(64));
    const landscapeBeads = cockpit.drops.innerHTML;
    const landscapeRim = cockpit.rim.outerHTML;
    on("rain", 0.6, 113);
    check(
      "A portrait lens hides the cut edge of the hood without covering the crossing",
      covered(700) && !covered(590),
    );
    const pivot = new DOMPoint(550, 990)
      .matrixTransform(cockpit.blades[0].g.getScreenCTM())
      .matrixTransform(cockpit.frame.getScreenCTM().inverse());
    check("The wiper pivots follow the windshield in portrait", pivot.y < 710 && cockpit.frame.isPointInFill(pivot));
    check(
      "Portrait uses the shorter sweep for the droplets and wet rim too",
      clearSweep(113) && cockpit.drops.innerHTML !== landscapeBeads,
    );
    const portraitRimHeight = cockpit.rim.getBoundingClientRect().height;
    on("rain", 1, 64);
    check(
      "The wet rim follows the shorter sweep and returns to the landscape arc",
      portraitRimHeight > 0 &&
        portraitRimHeight < cockpit.rim.getBoundingClientRect().height &&
        cockpit.rim.outerHTML === landscapeRim,
    );
    on("snow", 1);
    check(
      "Returning to landscape restores the full windshield",
      !covered(700) && covered(910) && cockpit.scale === oldScale && cockpit.drops.innerHTML === landscapeBeads,
    );
    check("Snow sweeps without rain droplets", cockpit.lastAngle === "53.00" && cockpit.drops.style.display === "none");
    on("rain", 0);
    // Each parked blade lies inside the trim, which is drawn over the blades.
    const parked = cockpit.blades.every(({ g }) => {
      const edge = g.children[1];
      const toFrame = cockpit.frame.getScreenCTM().inverse().multiply(edge.getScreenCTM());
      const length = edge.getTotalLength();
      return Array.from({ length: 11 }, (_, i) => edge.getPointAtLength((length * i) / 10).matrixTransform(toFrame))
        .filter((p) => p.x >= 0)
        .every((p) => cockpit.frame.isPointInFill(p));
    });
    check(
      "Switching the blades off parks them behind the dash",
      cockpit.lastAngle === "-47.00" &&
        parked &&
        cockpit.blades.every(
          ({ sheet }) => !!(sheet.compareDocumentPosition(cockpit.frame) & Node.DOCUMENT_POSITION_FOLLOWING),
        ),
    );
    cockpit.update("hood", "dry", 0);
    check(
      "Dry weather hides the rain droplets and parks the wipers",
      cockpit.drops.style.display === "none" && cockpit.lastAngle === "-47.00",
    );
    // The plain frame this trim replaced: straight pillars from (75, 0) and the same dashboard edge.
    const plain = (fov) => {
      const scale = Math.tan((32 * Math.PI) / 180) / Math.tan((Math.max(64, fov) * Math.PI) / 360);
      const sides = 500 + scale * 400,
        centre = 500 + scale * 335;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute(
        "d",
        `M0 0 L75 0 L185 ${sides} Q800 ${centre} 1415 ${sides} L1525 0 L1600 0 L1600 1000 L0 1000 Z`,
      );
      return path;
    };
    // The dashboard's edge in the cowl's coordinates (ui/cockpit.js: edgeAt).
    const dashEdge = (x) => {
      const u = (x - 185) / 1230;
      return 900 - 130 * u * (1 - u);
    };
    // Of the glass the plain frame showed, the pillars and dashboard cover none, and the cowl only a
    // strip at most 24 units above the dashboard's edge (which shows the car's own hood:
    // scripts/browser_driving_view.py casts rays through it).
    const opening = (fov) => {
      cockpit.update("hood", "dry", 0, fov);
      const old = plain(fov);
      cockpit.sheets.inside.append(old);
      const cowl = [...cockpit.cowl.querySelectorAll("path")];
      const toCowl = cowl[0].getScreenCTM().inverse().multiply(cockpit.frame.getScreenCTM());
      let strip = 0;
      try {
        for (let y = 5; y < 1000; y += 10)
          for (let x = 5; x < 1600; x += 10) {
            const p = new DOMPoint(x, y);
            if (old.isPointInFill(p)) continue;
            if (cockpit.frame.isPointInFill(p)) return false;
            const q = p.matrixTransform(toCowl);
            if (!cowl.some((path) => path.isPointInFill(q))) continue;
            if (q.y < dashEdge(q.x) - 24.5) return false;
            strip++;
          }
        return strip > 0;
      } finally {
        old.remove();
      }
    };
    check(
      "The pillars and dashboard cover none of the plain frame's glass, and the cowl only a strip at its foot",
      opening(64) && opening(113),
    );
    cockpit.update("hood", "dry", 0, 64);
    const shown = (node) => node.style.display !== "none" && Number(node.getAttribute("fill-opacity")) > 0;
    const sun = { day: 1, night: 0, sunGlow: 1, mist: 0.12 };
    cockpit.update("hood", "dry", 0, 64, sun);
    check(
      "Bright sun reflects the dashboard in the glass and lights the trim",
      shown(cockpit.glare) && !shown(cockpit.dim) && !shown(cockpit.glow),
    );
    observer.takeRecords();
    cockpit.update("hood", "dry", 0, 64, sun);
    cockpit.update("hood", "dry", 0, 64, { ...sun, mist: 0.121 });
    check("The same light writes nothing to the cockpit", observer.takeRecords().length === 0);
    cockpit.update("hood", "fog", 0, 64, { day: 1, night: 0, sunGlow: 0, mist: 1 });
    check("Overcast and fog leave no reflection", !shown(cockpit.glare) && !shown(cockpit.dim));
    cockpit.update("hood", "rain", 0, 64, { day: 0, night: 1, sunGlow: 0, mist: 0.6 });
    check(
      "At night the trim goes dark with a faint instrument glow",
      !shown(cockpit.glare) &&
        Number(cockpit.dim.getAttribute("fill-opacity")) >= 0.7 &&
        cockpit.dim.getAttribute("d") === cockpit.frame.getAttribute("d") &&
        shown(cockpit.glow) &&
        cockpit.drops.style.display === "block",
    );
    // Each tint is lit first (by sun or night), so only the high-contrast rule can hide it.
    const hidden = (node) => getComputedStyle(node).display === "none";
    const contrast = (light) => {
      cockpit.update("hood", "dry", 0, 64, light);
      return (
        [cockpit.glare, cockpit.shade, cockpit.glow].every(hidden) &&
        ![cockpit.frame, cockpit.trim, ...cockpit.pillars].some(hidden)
      );
    };
    const night = { day: 0, night: 1, sunGlow: 0, mist: 0 };
    cockpit.update("hood", "dry", 0, 64, sun);
    const sunLit = shown(cockpit.glare);
    cockpit.update("hood", "dry", 0, 64, night);
    const nightLit = shown(cockpit.glow);
    const classes = document.body.classList;
    const wasContrast = classes.contains("high-contrast");
    try {
      classes.add("high-contrast");
      check(
        "High contrast keeps the trim and leaves the glass clear",
        sunLit && nightLit && contrast(sun) && contrast(night),
      );
    } finally {
      classes.toggle("high-contrast", wasContrast);
    }
    // Each blade drawn on a layer of its own, or neither drawn nor layered.
    const layered = () => {
      const states = cockpit.blades.map(({ sheet }) => {
        const style = getComputedStyle(sheet);
        return `${style.willChange === "transform"} ${style.display !== "none"}`;
      });
      return new Set(states).size === 1 ? { "true true": "on", "false false": "off" }[states[0]] : "mixed";
    };
    const wetEdges = [cockpit.rim, ...cockpit.blades.map(({ g }) => g.querySelector(".cockpit-wet-edge"))];
    const visible = (node) => node.getBoundingClientRect().width > 0;
    const wetStates = [];
    const sweepLayer = [
      ["rain", true],
      ["rain", false],
      ["rain", true],
      ["snow", true],
      ["rain", false],
      ["snow", undefined],
      ["fog", true],
      ["dry", true],
    ].map(([weather, wipers]) => {
      cockpit.update("hood", weather, 0.3, 64, sun, wipers);
      const wet = weather === "rain" && wipers === true;
      wetStates.push(
        wetEdges.every((edge) => edge && visible(edge) === wet) &&
          [cockpit.drops, cockpit.glints].every((node) => visible(node) === (weather === "rain")),
      );
      return layered();
    });
    check(
      "Wet edges appear only when the blades sweep in rain, and the beads remain with the wipers off",
      wetStates.every(Boolean),
    );
    const [outside, left, right, inside] = [...cockpit.root.children];
    check(
      "Only blades the wipers sweep in rain and snow are drawn, each on a layer between the cowl and the trim",
      sweepLayer.join() === "on,off,on,on,off,off,off,off" &&
        cockpit.root.childElementCount === 4 &&
        outside === cockpit.sheets.outside &&
        left === cockpit.blades[0].sheet &&
        right === cockpit.blades[1].sheet &&
        inside === cockpit.sheets.inside &&
        [cockpit.cowl, cockpit.drops, cockpit.rim].every((node) => outside.contains(node)) &&
        cockpit.blades.every(({ sheet, g }) => sheet.childElementCount === 1 && sheet.firstElementChild === g) &&
        [cockpit.frame, cockpit.dash, ...cockpit.pillars].every((node) => inside.contains(node)) &&
        inside.getAttribute("viewBox") === "0 0 1600 1000",
    );
    // The outside sheet maps the 1600 x 1000 frame to the same pixels as the inside one.
    const sameFrame = () => {
      const [a, b] = [outside.getScreenCTM(), inside.getScreenCTM()];
      return ["a", "b", "c", "d", "e", "f"].every((key) => Math.abs(a[key] - b[key]) < 0.05);
    };
    // Whether a part's shapes, with `half` its widest stroke (bounding boxes leave strokes out), start
    // no higher than its sheet's first row.
    const holds = (sheet, part, half) => {
      const top = new DOMPoint(0, part.getBBox().y - half)
        .matrixTransform(part.getScreenCTM())
        .matrixTransform(sheet.getScreenCTM().inverse());
      return top.y >= sheet.viewBox.baseVal.y - 0.01;
    };
    // Each blade at rest fits its own sheet, its widest stroke (the rubber edge's, 12) included.
    cockpit.update("hood", "rain", 0, 64, sun, true);
    const fits = cockpit.blades.every(({ sheet, g }) => {
      const [b, v] = [g.getBBox(), sheet.viewBox.baseVal];
      return (
        b.x - 6 >= v.x &&
        b.y - 6 >= v.y &&
        b.x + b.width + 3.5 <= v.x + v.width &&
        b.y + b.height + 3.5 <= v.y + v.height
      );
    });
    // Where a blade's point belongs on the screen: turned about its pivot in the frame's units, then
    // squeezed with the glass. The tip of each turned sheet must land there, and inside the box the
    // browser gives the turned edge.
    const onGlass = (blade, [x, y]) => {
      const a = (Number(cockpit.lastAngle) * Math.PI) / 180;
      const [dx, dy] = [x - blade.x, y - 990];
      const turned = [blade.x + dx * Math.cos(a) - dy * Math.sin(a), 990 + dx * Math.sin(a) + dy * Math.cos(a)];
      return new DOMPoint(turned[0], 500 + (turned[1] - 500) * cockpit.scale).matrixTransform(inside.getScreenCTM());
    };
    const turnsTrue = () =>
      cockpit.blades.every((blade) => {
        const tip = [blade.x - 330, 505];
        const want = onGlass(blade, tip);
        const got = new DOMPoint(...tip).matrixTransform(blade.g.getScreenCTM());
        const box = blade.g.children[1].getBoundingClientRect();
        return (
          Math.hypot(want.x - got.x, want.y - got.y) < 0.5 &&
          want.x >= box.left - 1 &&
          want.x <= box.right + 1 &&
          want.y >= box.top - 1 &&
          want.y <= box.bottom + 1
        );
      });
    // (at the page's shape and at a narrow one, whose frame is stretched more upright than wide)
    const turns = ["", "40%"].every((width) => {
      cockpit.root.style.width = width;
      cockpit.measure();
      return [64, 113].every((fov) =>
        ["rain", "snow"].every((weather) =>
          Array.from({ length: 21 }, (_, i) => {
            cockpit.update("hood", weather, i / 20, fov, sun, true);
            return (
              sameFrame() &&
              holds(outside, cockpit.cowl, 1) &&
              (weather !== "rain" || holds(outside, cockpit.drops, 0.4)) &&
              turnsTrue()
            );
          }).every(Boolean),
        ),
      );
    });
    cockpit.root.style.width = "";
    cockpit.measure();
    check(
      "Each blade turns on its own sheet to where the glass puts it, and the cowl and beads stay on theirs",
      fits && turns,
    );
    check(
      "The cockpit is drawn with shapes and gradients only",
      !cockpit.root.querySelector("filter, mask, image, foreignObject") &&
        [...cockpit.root.querySelectorAll("*")].every((node) => {
          const style = getComputedStyle(node);
          return style.filter === "none" && style.mixBlendMode === "normal";
        }),
    );
  } finally {
    observer.disconnect();
    cockpit.root.remove();
  }

  const eyes = Object.create(DriveLab.prototype);
  eyes.perception = document.createElement("section");
  eyes.sight = document.createElement("div");
  eyes.rejections = document.createElement("div");
  eyes.eyes = document.createElement("button");
  eyes.perception.append(eyes.sight, eyes.rejections);
  document.body.append(eyes.eyes, eyes.perception);
  try {
    const rejected = Array.from({ length: 6 }, (_, i) => ({ id: `option_${i}`, reason: "Collision" }));
    const data = {
      seen: 3,
      hidden: 1,
      range: 27,
      rejected,
      featureLines: [{ order: 4, label: "Road", text: "Closed" }],
    };
    eyes.showPerception(data);
    const detail = eyes.sight.firstChild;
    const more = eyes.rejections.querySelector("button");
    check(
      "AI Eyes omits unavailable fields without showing NaN",
      !eyes.sight.textContent.includes("NaN") && eyes.sight.textContent.includes("27 m sight"),
    );
    eyes.showPerception({ ...data, rejected: [...rejected] });
    check(
      "AI Eyes keeps unchanged measurement and rejection elements in place",
      eyes.sight.firstChild === detail && eyes.rejections.querySelector("button") === more,
    );
    more.focus();
    more.click();
    check(
      "Expanding AI Eyes rejections keeps focus and updates the disclosure",
      document.activeElement === eyes.rejections.querySelector("button") &&
        document.activeElement.getAttribute("aria-expanded") === "true",
    );
    eyes.toggleEyes(false);
    check(
      "Closing AI Eyes clears its stale readout and moves focus back",
      document.activeElement === eyes.eyes && eyes.sight.textContent === "Observing the street…",
    );
  } finally {
    eyes.perception.remove();
    eyes.eyes.remove();
  }

  await checkModelSetup(check);
  await checkConnectDialog(check);
  await withPhotoFixture((photo, scene, events) => checkPhotoControls(photo, scene, events, check));

  // Touch driving controls (ui/touch.js): two fingers at once, one steering and one on a pedal, each
  // tracked by its own pointer, reach the shared input; lifting them lets go; the toggles fire actions.
  let toggled = 0;
  withTouch({ autopilot: () => toggled++ }, ({ touch, input, visibility }) => {
    const { wheel, pedalEls } = touch;
    const { throttle, brake } = pedalEls;
    const pointer = (el, type, id, x = 0) =>
      el.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          clientX: x,
          bubbles: true,
          cancelable: true,
          pointerType: "touch",
          isPrimary: id === 1,
        }),
      );
    pointer(wheel, "pointerdown", 1, 200);
    pointer(throttle, "pointerdown", 2);
    pointer(wheel, "pointermove", 1, 200 - STEER_RANGE_PX / 2);
    input.poll();
    check(
      "Touch steering and the accelerator work together",
      Math.abs(input.left - 0.5) < 1e-9 && input.right === 0 && input.throttle === 1 && input.anyDriving,
    );
    pointer(wheel, "pointerdown", 3, 0);
    pointer(wheel, "pointermove", 3, 999);
    input.poll();
    check("A second finger cannot take over the steering pad", Math.abs(input.left - 0.5) < 1e-9);
    check("The pressed pedal shows its state", throttle.getAttribute("aria-pressed") === "true");
    pointer(wheel, "pointerup", 1);
    pointer(throttle, "pointerup", 2);
    pointer(brake, "pointerdown", 4);
    input.poll();
    check(
      "Lifting the fingers centres the wheel and lets the pedal go",
      input.left === 0 && input.right === 0 && input.throttle === 0 && input.brake === 1,
    );
    visibility.hidden = true;
    input.poll();
    const released = !input.anyDriving && touch.state.brake === 0;
    visibility.hidden = false;
    input.poll();
    check("A hidden document releases the brake until pressed again", released && !input.anyDriving);
    pointer(throttle, "pointerdown", 6);
    input.poll();
    const resumed = input.throttle === 1;
    touch.release();
    input.poll();
    check("Releasing the controls stops all driving", resumed && !input.anyDriving);
    touch.buttons.find((b) => b.dataset.action === "autopilot").click();
    touch.setAutopilot(true);
    check(
      "Touch toggles fire their action and show the autopilot state",
      toggled === 1 && touch.el.classList.contains("autopilot"),
    );
    touch.el.hidden = true;
    pointer(throttle, "pointerdown", 5);
    input.poll();
    check("Hidden touch controls do not drive", !input.anyDriving);
  });
  withMapPicker({ fromCar: () => [20, 30] }, ({ map, cursor, picks, press }) => {
    check(
      "The map uses modified shortcuts only when they belong to the picker",
      !press("ArrowUp", { ctrlKey: true }) && cursor.hidden,
    );
    press("ArrowRight");
    check(
      "The map marker starts from the car and moves in canvas coordinates",
      cursor.style.left === "26%" && !cursor.hidden,
    );
    press("ArrowUp", { shiftKey: true });
    check("Shift moves the minimap marker by one canvas pixel", cursor.style.top === "36.25%");
    press("Enter");
    check("Enter sends the keyboard marker to the same destination callback", picks[0]?.join(",") === "26,29");
    press("Enter", { repeat: true });
    check("Holding Enter sends only one route request", picks.length === 1);
    for (let i = 0; i < 24; i++) press("ArrowLeft");
    check("The marker cannot move beyond the west edge of the map", cursor.style.left === "0%");
    for (let i = 0; i < 24; i++) press("ArrowDown");
    check("The marker cannot move beyond the south edge of the map", cursor.style.top === "100%");
    press("Home");
    check(
      "Home recentres the destination marker on the current car",
      cursor.style.left === "20%" && cursor.style.top === "37.5%",
    );
    map.blur();
    check("Leaving the map hides its keyboard marker", cursor.hidden);
  });
  withMapPicker({ fromCar: () => [50, 40], bounds: () => [10, 20, 90, 60] }, ({ cursor, press }) => {
    for (let i = 0; i < 24; i++) press("ArrowLeft");
    for (let i = 0; i < 24; i++) press("ArrowUp");
    check("The keyboard marker stays on a letterboxed map", cursor.style.left === "10%" && cursor.style.top === "25%");
  });
  withTouch({}, ({ fixture, touch, input }) => {
    const { wheel, pedalEls } = touch;
    const { brake, throttle: go, hardBrake: hard } = pedalEls;
    wheel.focus();
    pressKey(wheel, "ArrowLeft");
    check("Keyboard touch steering uses half travel by default", touch.state.steer === -0.5);
    pressKey(wheel, "ArrowRight", { shiftKey: true });
    check("Keyboard touch steering combines simultaneous directions", touch.state.steer === 0.5);
    pressKey(wheel, "ArrowLeft", { type: "keyup" });
    check("Keyboard touch steering can reach full lock", touch.state.steer === 1);
    pressKey(wheel, "ArrowRight", { type: "keyup", ctrlKey: true });
    check("Releasing a steering key with a modifier held still lets go", touch.state.steer === 0);
    pressKey(wheel, "ArrowLeft");
    const steering = document.activeElement === wheel && touch.state.steer === -0.5;
    go.focus();
    check(
      "Blurring the touch steering pad centres it",
      steering && document.activeElement === go && touch.state.steer === 0,
    );
    pressKey(go, " ");
    check("The touch accelerator is a keyboard hold control", touch.state.throttle === 1);
    pressKey(go, " ", { type: "keyup" });
    check("Releasing the keyboard accelerator lets go immediately", touch.state.throttle === 0);
    pressKey(brake, "Enter");
    check("Enter holds the touch brake", touch.state.brake === 1);
    pressKey(brake, "Enter", { type: "keyup" });
    go.click();
    const first = input.poll().throttle;
    const second = input.poll().throttle;
    input.stepped();
    check(
      "An assistive pedal pulse survives two frames and drives exactly one physics step",
      first === 1 && second === 1 && input.throttle === 0 && touch.state.throttle === 0,
    );
    hard.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 5, button: 2, bubbles: true, cancelable: true }));
    check("Right-clicking a touch control cannot engage hard braking", !touch.state.hardBrake);
    const point = (element, type, init = {}) =>
      element.dispatchEvent(
        new PointerEvent(type, { pointerId: 19, pointerType: "mouse", button: 0, clientX: 100, ...init }),
      );
    point(go, "pointerdown");
    const modal = document.createElement("dialog");
    fixture.append(modal);
    modal.showModal();
    const held = touch.state.throttle === 1;
    input.poll();
    modal.close();
    check("A modal clears the touch pedal before driving resumes", held && !input.anyDriving && !touch.state.throttle);
    point(wheel, "pointerdown");
    point(wheel, "pointermove", { clientX: 145, buttons: 1 });
    check(
      "Touch steering announces its direction and percentage",
      wheel.getAttribute("aria-valuetext") === "50% right",
    );
    point(wheel, "pointermove", { clientX: 170 });
    check("A mouse move with no held button ends a steering drag", touch.state.steer === 0);
    check("The steering pad announces when it recovers to centre", wheel.getAttribute("aria-valuetext") === "Centred");
    point(wheel, "pointerdown");
    point(wheel, "pointermove", { clientX: 55, buttons: 1 });
    point(wheel, "pointerleave");
    check("Leaving the steering pad after capture fails releases the drag", touch.state.steer === 0);
    point(go, "pointerdown");
    point(go, "pointerleave");
    check("Leaving a pedal after capture fails releases it", touch.state.throttle === 0);
    point(brake, "pointerdown");
    point(brake, "pointercancel");
    check("Cancelling a pointer releases the touch brake", touch.state.brake === 0);
    point(hard, "pointerdown");
    point(hard, "lostpointercapture");
    check("Losing capture releases the hard brake", !touch.state.hardBrake);
    pressKey(hard, " ", { ctrlKey: true });
    check("A browser chord cannot engage the touch hard brake", !touch.state.hardBrake);
    pressKey(go, " ", { isComposing: true });
    check("A composition key cannot engage the touch accelerator", touch.state.throttle === 0);
    pressKey(brake, "Enter", { repeat: true });
    check("A stale key repeat cannot re-engage a released touch pedal", touch.state.brake === 0);
    pressKey(wheel, "ArrowLeft", { repeat: true });
    check("A stale steering key repeat cannot re-engage the steering pad", touch.state.steer === 0);
    pressKey(wheel, "ArrowLeft");
    check("Keyboard steering shows an active steering control", wheel.classList.contains("active"));
    check("Keyboard steering announces leftward input", wheel.getAttribute("aria-valuetext") === "50% left");
    touch.release();
    const auto = touch.buttons.find((b) => b.dataset.action === "autopilot");
    check("The touch autopilot has an initial off state", auto.getAttribute("aria-pressed") === "false");
    const initialCaption = auto.textContent;
    touch.setAutopilot(true);
    check(
      "The touch autopilot caption stays stable as its pressed state changes",
      auto.textContent === initialCaption && auto.getAttribute("aria-pressed") === "true",
    );
    const steeringHelp = wheel.getAttribute("aria-describedby");
    check(
      "The steering pad is described by its own keyboard and pointer instructions",
      fixture.querySelector(`#${steeringHelp}`)?.textContent.includes("Hold Shift"),
    );
    const brakeHelp = brake.getAttribute("aria-describedby");
    check(
      "The brake points to instructions for holding a pedal",
      fixture.querySelector(`#${brakeHelp}`)?.textContent.includes("Space"),
    );

    check(
      "The brake exposes that holding it at a stop reverses",
      brake.getAttribute("aria-description")?.includes("reverse"),
    );
    touch.el.hidden = true;
    go.click();
    point(go, "pointerdown");
    touch.el.hidden = false;
    check("Hidden pedals cannot queue input to drive later", touch.state.throttle === 0);
  });
  check("Exposure rejects a nonnumeric edit", clampLook("exposure", "oops") === 0);
  check("Exposure is bounded at two stops", clampLook("exposure", 100) === 2);
  check("Vignette has its own asymmetric lower limit", clampLook("vignette", -100) === -0.3);
  check("Unknown grading controls do not modify the look", clampLook("unknown", 0.2) === 0);
  check(
    "Photo filenames normalize accents and include seconds",
    photoFilename("Île — Montréal", new Date(2026, 0, 2, 3, 4, 5)) === "jev-ile-montreal-2026-01-02-030405.png",
  );
  check(
    "Photo filenames have a readable fallback for an empty slug",
    photoFilename("…", new Date(2026, 0, 2, 3, 4, 5)).startsWith("jev-drive-"),
  );
  {
    const original = URL.createObjectURL;
    const { files, clicks } = captureDownloads(() => {
      downloadCsv(
        "fixture.csv",
        ["City", "Distance", "Note"],
        [
          ["Montréal, QC", -2, "=SUM(1,2)"],
          ['He said "hello"', null, "Two\nlines"],
        ],
      );
      downloadJson("fixture.json", { city: "Montréal", incidents: [] });
    });
    const bytes = new Uint8Array(await files[0].arrayBuffer());
    check("CSV carries a UTF-8 marker for spreadsheet imports", bytes.slice(0, 3).join(",") === "239,187,191");
    const csv = await files[0].text();
    check("CSV uses portable CRLF record separators", csv.startsWith("City,Distance,Note\r\n") && csv.endsWith("\r\n"));
    check("CSV quotes city names containing commas", csv.includes('"Montréal, QC"'));
    check("CSV leaves negative numeric measurements numeric", csv.includes(",-2,"));
    check("CSV neutralizes formula-like text without losing punctuation", csv.includes(`"'=SUM(1,2)"`));
    check("CSV doubles literal quotes in labels", csv.includes('"He said ""hello"""'));
    check("CSV keeps embedded newlines inside a field", csv.includes('"Two\nlines"'));
    check("CSV writes missing measurements as empty cells", csv.includes('",,"Two'));
    check(
      "Exports click attached download links and clean them up",
      clicks.length === 2 && clicks.every((link) => !link.isConnected),
    );
    const restored = JSON.parse(await files[1].text());
    check(
      "JSON exports preserve readable Unicode and empty collections",
      restored.city === "Montréal" && restored.incidents.length === 0,
    );
    const interrupted = new Error("Interrupted export");
    let caught;
    try {
      captureDownloads(() => {
        throw interrupted;
      });
    } catch (error) {
      caught = error;
    }
    const probe = document.createElement("a");
    probe.download = "probe";
    document.body.append(probe);
    const released = probe.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    probe.remove();
    check(
      "A failed export restores URL and click handling",
      caught === interrupted && URL.createObjectURL === original && released,
    );
  }
  return results;
}

function withMapPicker(options, run) {
  const map = Object.assign(document.createElement("canvas"), { width: 100, height: 80, tabIndex: 0 });
  const cursor = document.createElement("span");
  cursor.hidden = true;
  const picks = [];
  bindMapPicker(map, cursor, { ...options, onSelect: (...point) => picks.push(point) });
  document.body.append(map, cursor);
  try {
    map.focus();
    run({ map, cursor, picks, press: (key, init) => pressKey(map, key, init) });
  } finally {
    map.remove();
    cursor.remove();
  }
}

function withTouch(actions, run) {
  const fixture = document.createElement("div");
  const visibility = { hidden: false };
  const restore = overrideProperty(document, "hidden", { get: () => visibility.hidden });
  try {
    document.body.append(fixture);
    const input = localListeners(fixture, () => new Input());
    const touch = input.addSource(new TouchControls({ root: fixture, actions }));
    run({ fixture, input, touch, visibility });
  } finally {
    fixture.querySelector("dialog[open]")?.close();
    fixture.remove();
    restore();
  }
}

async function checkModelSetup(check) {
  const requests = [];
  const used = [];
  const saved = [];
  const setup = new ModelSetup({
    onSaved: (result) => saved.push(result.id),
    onUse: (id) => used.push(id),
    onPause: () => {},
    request: (path, body, { signal } = {}) => new Promise((resolve) => requests.push({ path, body, signal, resolve })),
    storage: memoryStorage(),
  });
  const provider = (id) => ({ id, label: id, key_set: true });
  try {
    setup.setStatus("decision", { providers: [provider("openrouter"), provider("custom")] });
    setup.setStatus("llm", { providers: [provider("groq")] });
    setup.open();
    check(
      "Model setup shows a busy state while a catalog is loading",
      setup.modelStatus.getAttribute("aria-busy") === "true" && setup.testButton.disabled,
    );
    setup.open("llm");
    check("Changing model tabs aborts the previous catalog", requests[0].signal.aborted);
    requests[1].resolve({
      models: [null, { id: "" }, { id: "valid", price_per_mtok_output: 0.000001 }, { id: "valid" }],
    });
    await tick();
    const validOnly = () => setup.list.options.length === 1 && setup.list.options[0].value === "valid";
    const outputOnly = () => Number(setup.priceOut.value) === 0.000001 && setup.priceIn.value === "";
    check("The catalog drops malformed and duplicate model IDs", validOnly());
    change(setup.model, "valid");
    check("Output-only catalog prices retain small values", outputOnly());
    requests[0].resolve({ models: [{ id: "stale" }, { id: "valid", price_per_mtok_input: 8 }] });
    await tick();
    check("A late reply cannot replace the active catalog or its prices", validOnly() && outputOnly());
    change(setup.priceOut, "0.075");
    check("A price edited by hand shows in the folded price summary", setup.priceSummary.textContent.includes("0.075"));
    change(setup.key, "mock");
    check("Credential edits invalidate old suggestions immediately", setup.list.options.length === 0);
    const refreshed = setup.loadModels();
    requests[2].resolve({ models: [{ id: "valid", price_per_mtok_input: 4, price_per_mtok_output: 2 }] });
    await refreshed;
    check(
      "Refreshing the same model updates only the unedited price",
      Number(setup.priceIn.value) === 4 && Number(setup.priceOut.value) === 0.075,
    );
    setup.model.value = "";
    await setup.save();
    check(
      "An empty model is rejected by the editing form",
      requests.length === 3 && setup.status.textContent.includes("Enter a model ID"),
    );
    setup.model.value = "valid";
    const pending = setup.save();
    await setup.save();
    check(
      "A pending model save locks mutations and exposes busy state",
      requests.length === 4 && setup.dialog.getAttribute("aria-busy") === "true",
    );
    setup.close();
    requests[3].resolve({ id: "llm:valid" });
    await pending;
    check(
      "A closed setup still records a completed save without silently switching drivers",
      saved.join() === "llm:valid" && used.length === 0,
    );
    setup.open("decision", "custom");
    await setup.loadModels(true);
    check(
      "A custom endpoint needs a URL before a model test can start",
      requests.length === 4 && setup.modelStatus.textContent.includes("valid server URL"),
    );
    const key = (id, label, used_by, key_set) => ({
      id,
      label,
      key_env: `${id.toUpperCase()}_API_KEY`,
      used_by,
      key_set,
      from_shell: false,
      in_file: key_set,
    });
    const router = key("openrouter", "OpenRouter", ["decision", "llm"], true);
    const groq = key("groq", "Groq", ["llm"], false);
    const savedGroq = { ...groq, key_set: true, in_file: true };
    setup.setStatus("keys", [router, groq]);
    setup.setStatus("llm", { providers: [{ ...savedGroq, needs_key: true }] });
    setup.open("llm");
    check("A saved provider key is used, not asked for again", setup.keyRow.hidden && !setup.keySaved.hidden);
    setup.open("keys");
    const rows = setup.dialog.querySelectorAll(".key-row");
    check(
      "The API keys tab lists one row per provider key with the models it serves",
      rows.length === 2 && rows[0].textContent.includes("Decision models · LLMs"),
    );
    rows[0].querySelector("input").value = "draft";
    const input = rows[1].querySelector("input");
    input.value = " gsk-test ";
    const keyed = setup.saveKey(groq, input);
    const sent = requests.at(-1);
    const payload = JSON.parse(JSON.stringify(sent.body));
    check(
      "Saving a key posts only the provider and the trimmed key",
      sent.path === "/api/keys/save" &&
        Object.keys(payload).sort().join() === "api_key,provider" &&
        payload.provider === "groq" &&
        payload.api_key === "gsk-test",
    );
    sent.resolve({ saved: "groq", notes: [], keys: [router, savedGroq] });
    await keyed;
    const retry = setup.dialog.querySelector('[data-key="groq"] input');
    check(
      "The key list shows the saved key after the reply and keeps another row's draft",
      setup.dialog.querySelector('[data-key="groq"] .key-status')?.textContent === "saved" &&
        !retry.value &&
        setup.dialog.querySelector('[data-key="openrouter"] input').value === "draft",
    );
    retry.value = "gsk-other";
    const failing = setup.saveKey(groq, retry);
    requests.at(-1).resolve(Promise.reject(new Error("refused")));
    await failing;
    check(
      "A failed key save keeps the typed key and says why",
      retry.value === "gsk-other" && !retry.disabled && setup.status.textContent.includes("refused"),
    );
  } finally {
    setup.close();
    setup.dialog.remove();
  }
}

export function withPhotoFixture(run) {
  const canvas = document.createElement("canvas");
  canvas.width = 500;
  canvas.height = 1000;
  const scene = { hour: 17.1, weather: "dry" };
  const view = {
    mode: "chase",
    look: { exposure: 0.3 },
    post: null,
    setCamera(mode) {
      this.mode = mode;
    },
    setLook(change) {
      Object.assign(this.look, change);
      return { ...this.look };
    },
    renderer: { domElement: canvas },
    render() {},
  };
  return withMemoryStores(async (storage) => {
    storage.setItem("jev-fsd-ui-clock-style", '"12"');
    const events = new EventTarget();
    const photo = new PhotoMode({
      view,
      place: "Test",
      getHour: () => scene.hour,
      setHour: (value) => (scene.hour = Number(value)),
      getWeather: () => scene.weather,
      setWeather: (value) => (scene.weather = value),
    });
    try {
      localListeners(events, () => photo.enter());
      await run(photo, scene, events);
    } finally {
      photo.exit();
      photo.emptyGallery();
      for (const node of [photo.panel, photo.grid, photo.reveal, photo.mount, photo.spot]) node.remove();
    }
  });
}

function checkPhotoControls(photo, scene, events, check) {
  const exactTime = () =>
    photo.timeInput.getAttribute("aria-valuetext") === "17:06" &&
    photo.timeOutput.textContent === "17:06" &&
    photo.words().stamp === "Test · 5:06 pm" &&
    photo.words().detail === "5:06 pm";
  check("The photo time and 12-hour stamp keep the exact entry minute", exactTime());
  check(
    "Low graphics keeps exposure available and disables the other grades",
    !photo.inputs.exposure.input.disabled &&
      photo.inputs.contrast.input.disabled &&
      photo.inputs.saturation.input.disabled &&
      photo.inputs.vignette.input.disabled,
  );
  check(
    "Photo grading sliders label the active value",
    photo.inputs.exposure.input.getAttribute("aria-valuetext") === "+0.3 EV",
  );
  change(photo.timeInput, "18");
  change(photo.weather, "rain");
  check(
    "Photo controls change the scene and stamp before reset",
    scene.hour === 18 && scene.weather === "rain" && photo.words().stamp === "Test · 6:00 pm",
  );
  photo.resetConditions();
  check("Reset restores entry conditions and stamp", scene.hour === 17.1 && scene.weather === "dry" && exactTime());
  photo.collapse(true);
  check("Hidden photo controls put focus on their reveal button", document.activeElement === photo.reveal);
  photo.resetLook();
  check("Resetting the look removes the exposure adjustment", photo.view.look.exposure === 0);
  let finish;
  photo.view.renderer.domElement.toBlob = (callback) => {
    finish = callback;
  };
  photo.capture();
  check("Save starts encoding immediately", typeof finish === "function" && photo.captureButton.disabled);
  photo.exit();
  check("Exiting Photo Mode restores the original scene exposure", photo.view.look.exposure === 0.3);
  localListeners(events, () => photo.enter());
  const { clicks } = captureDownloads(() => finish?.(new Blob(["image"], { type: "image/png" })));
  check(
    "A capture from a closed session neither downloads nor overwrites the reopened status",
    finish && !clicks.length && photo.status.textContent === "" && !photo.captureButton.disabled,
  );
}

// The settings sheet, the trip card and the insights drawer (ROADMAP R3), on the page's own markup.
async function checkHudRegions({ hud, insights, storage, $ }, check) {
  const tab = (name) => $(`settings-tab-${name}`);
  hud.selectSettingsTab("world", false);
  check(
    "Settings open on the World page with one visible panel",
    tab("world").getAttribute("aria-selected") === "true" &&
      hud.el.settingsPanels
        .filter((panel) => !panel.hidden)
        .map((panel) => panel.id)
        .join() === "settings-panel-world",
  );
  pressKey(tab("world"), "ArrowRight");
  check(
    "Arrow keys move along the settings tabs and show the matching panel",
    tab("garage").getAttribute("aria-selected") === "true" &&
      !$("settings-panel-garage").hidden &&
      $("settings-panel-world").hidden,
  );
  pressKey(tab("garage"), "End");
  check("End selects the last settings tab", tab("backup").getAttribute("aria-selected") === "true");
  const touchSetting = $("touch-setting");
  touchSetting.dispatchEvent(new Event("change", { bubbles: true }));
  check(
    "A change inside a hidden settings tab brings that tab forward",
    tab("controls").getAttribute("aria-selected") === "true" && !$("settings-panel-controls").hidden,
  );
  const agent = document.createElement("select");
  agent.setAttribute("aria-label", "Active agent");
  hud.el.settings.append(agent);
  check(
    "Controls another module appends to Settings land on the Agents tab",
    hud.adoptSettings("agents") === 1 && agent.parentElement === $("settings-panel-agents"),
  );
  hud.setSettingsTabAvailable("controls", false);
  check(
    "Hiding the selected settings tab falls back to World",
    tab("controls").hidden && tab("world").getAttribute("aria-selected") === "true",
  );
  hud.setSettingsTabAvailable("controls", true);
  const existing = agentDefinition("custom");
  if (!existing) registerAgent({ id: "custom", label: "My driver", create: () => ({}) });
  try {
    DriveLab.prototype.refreshAgents.call({ agent, branchAgent: document.createElement("select") });
    await Promise.resolve(); // The choices follow changes to the select's options via MutationObserver.
    const picked = [];
    agent.addEventListener("change", () => picked.push(agent.value));
    for (const id of ["custom", "rules", "custom"]) agent.choices.el.querySelector(`[data-value="${id}"]`)?.click();
    check(
      "The refreshed agent picker can switch between Rules and a driver named custom",
      picked.join() === "custom,rules,custom" &&
        agent.choices.el.querySelector('[aria-checked="true"]')?.dataset.value === "custom",
    );
  } finally {
    if (!existing) removeAgent("custom");
  }
  hud.toggleSettings(true);
  check(
    "Opening Settings records it in the layout store",
    !hud.el.settings.hidden &&
      hud.layout.get().settings &&
      hud.el.settingsToggle.getAttribute("aria-expanded") === "true",
  );
  $("settings-close").click();
  check("The settings close button hides the sheet", hud.el.settings.hidden && !hud.layout.get().settings);

  hud.toggleTripMore(false, false);
  check(
    "The trip card folds its secondary rows behind More",
    $("trip-more").hidden &&
      hud.el.tripMoreToggle.getAttribute("aria-expanded") === "false" &&
      hud.el.tripMoreToggle.textContent === "More",
  );
  hud.el.tripMoreToggle.click();
  check(
    "More reveals the folded rows and offers Less",
    !$("trip-more").hidden &&
      hud.el.tripMoreToggle.textContent === "Less" &&
      storage.getItem("jev-fsd-ui-trip-more") === "true",
  );
  hud.toggleTripMore(false, false);

  check(
    "The insights drawer starts closed on a fresh profile",
    $("insights-body").hidden && !hud.layout.get().insights,
  );
  insights.toggle("pilot");
  check(
    "The telemetry toggle opens the drawer on the pilot tab",
    !$("insights-body").hidden &&
      !$("insights-pilot").hidden &&
      $("insights-incidents").hidden &&
      $("insights-toggle").getAttribute("aria-expanded") === "true",
  );
  insights.select("coach");
  insights.toggle("pilot", false);
  check("Turning telemetry off leaves another open tab alone", !$("insights-body").hidden && insights.tab === "coach");
  check("The drawer remembers its open tab", storage.getItem("jev-fsd-ui-insights") === '"coach"');
  pressKey($("insights-tab-coach"), "ArrowRight");
  check("Arrow keys move along the insights tabs", insights.tab === "eyes" && !$("insights-eyes").hidden);
  $("insights-close").click();
  check(
    "The drawer header button closes it and says Show",
    $("insights-body").hidden &&
      $("insights-close").textContent === "Show" &&
      storage.getItem("jev-fsd-ui-insights") === '"closed"',
  );
  const drive = { road: { limit: 13.9 }, decision: null, totals: {}, paused: false, autopilot: false };
  hud.lastUpdate = -Infinity;
  hud.update(
    {
      ...drive,
      ego: { v: 10 },
      nav: { next_turn: "none", remaining_m: 250 },
      violations: { collisions: 1, red_lights_run: 1 },
      hasRoute: true,
      routeLength: 1000,
      score: 84.4,
    },
    1e9,
  );
  check(
    "The collapsed drawer summarises incidents and the score",
    hud.el.insightsSummary.textContent === "2 incidents · score 84",
  );
  check(
    "The cluster shows how much of the route is behind the car",
    !hud.el.routeProgress.hidden && hud.el.routeProgress.getAttribute("aria-valuenow") === "75",
  );
  check("Each new guidance instruction is announced once", $("nav-announce").textContent === "Continue to destination");
  hud.lastUpdate = -Infinity;
  hud.update({ ...drive, ego: { v: 20 }, nav: null, violations: {}, hasRoute: false }, 2e9);
  check(
    "The speeding warning says how far over the limit",
    hud.el.speedWarning.textContent === "22 over the limit" && hud.el.routeProgress.hidden,
  );
  hud.badge("Collision", "alert");
  const assertive = hud.el.badge.getAttribute("aria-live") === "assertive";
  hud.badgePriority = 0;
  hud.el.badge.hidden = true;
  hud.badge("Weather changed");
  check(
    "Alerts interrupt a screen reader; other notices wait",
    assertive && hud.el.badge.getAttribute("aria-live") === "polite",
  );
  clearTimeout(hud.badgeTimer);
}

export async function checkPhotoRoutes(app) {
  const originalFetch = window.fetch;
  const originalRoute = app.world.route;
  const recording = app.recorder.recordingId;
  const { x, y } = app.world.ego;
  const point = [x + 20, y];
  const response = {
    ok: true,
    json: async () => ({ routes: [{ polyline: [[x, y], point], edges: [], summary: "Fixture" }] }),
  };
  let signal, finish;
  let requests = 0;
  window.fetch = (url, options) => {
    if (url !== "/api/route") return originalFetch(url, options);
    if (++requests > 1) return Promise.resolve(response);
    signal = options.signal;
    return new Promise((resolve) => {
      finish = () => resolve(response);
    });
  };
  try {
    const pending = app.setDestination(point);
    app.photo.enter();
    const during = app.setDestination(point);
    finish();
    return {
      name: "Entering Photo Mode cancels pending routes and keeps the route and recording intact",
      ok:
        !(await pending) &&
        !(await during) &&
        signal.aborted &&
        requests === 1 &&
        app.world.route === originalRoute &&
        app.recorder.recordingId === recording,
    };
  } finally {
    app.photo.exit();
    window.fetch = originalFetch;
  }
}

export function checkQualityFallback(app) {
  const originalWrite = Storage.prototype.setItem;
  const select = document.getElementById("quality");
  const originalQuality = app.view.quality;
  const originalUrl = location.href;
  const url = new URL(originalUrl);
  url.searchParams.delete("quality");
  history.replaceState(history.state, "", url);
  Storage.prototype.setItem = () => {
    throw new DOMException("Storage is blocked", "SecurityError");
  };
  try {
    select.value = originalQuality === "low" ? "high" : "low";
    select.dispatchEvent(new Event("change"));
    return {
      name: "With storage blocked, a graphics selection adds a URL override for reload",
      ok:
        app.view.quality !== originalQuality && new URL(location.href).searchParams.get("quality") === app.view.quality,
    };
  } finally {
    Storage.prototype.setItem = originalWrite;
    app.view.setQuality(originalQuality);
    select.value = originalQuality;
    history.replaceState(history.state, "", originalUrl);
  }
}

// What the Connect a model dialog adds around the form: the model list, saved models and keys.
async function checkConnectDialog(check) {
  const endpoint = (name, extra) => ({
    id: `llm:${name}`,
    name,
    label: name.toUpperCase(),
    model: `lab/${name}`,
    endpoint: "https://router.example/v1",
    api_key_env: "ROUTER_API_KEY",
    price_per_mtok_input: 2,
    ...extra,
  });
  const agents = [
    endpoint("k3one"),
    endpoint("k3two", { api_key_env: "OTHER_API_KEY" }),
    endpoint("k3one-2", { model: "other/k3one", api_key_env: "OTHER_API_KEY" }),
  ];
  const register = (llm) =>
    registerAgent({ id: llm.id, label: llm.label, create: () => ({}), available: llm.name === "k3one", llm });
  const models = [
    { id: "lab/big", name: "Big model", price_per_mtok_input: 5, context_length: 200_000 },
    { id: "lab/small", name: "Small model", price_per_mtok_input: 0.5 },
    { id: "lab/free", name: "Free model", price_per_mtok_input: 0, price_per_mtok_output: 0 },
  ];
  const requests = [];
  const diagnostics = (...endpoints) => ({ endpoints: { llm: { endpoints } } });
  const replies = {
    "/api/llm/models": { models },
    "/api/llm/remove": { removed: "k3one" },
    "/api/llm/check": {
      endpoints: [
        { name: "k3one", status: "ready", latency_ms: 12 },
        { name: "k3two", status: "unreachable", detail: "connection refused" },
      ],
    },
    "/api/diagnostics": diagnostics(
      { ...agents[0], calls: 3, errors: 1, latency_ms: { mean: 640 }, last_error: "slow reply" },
      agents[1],
    ),
  };
  const storage = memoryStorage();
  const options = {
    onSaved: ({ removed }) => {
      if (!removed) return;
      removeAgent(agents[0].id);
      register(endpoint(removed, { model: "lab/replacement" }));
    },
    onUse: () => {},
    onPause: () => {},
    storage,
    request: async (path, body) => {
      requests.push({ path, body });
      return replies[path] ?? {};
    },
  };
  const setup = new ModelSetup(options);
  const keys = [
    { id: "router", label: "Router", key_env: "ROUTER_API_KEY", used_by: ["llm"], key_set: true, in_file: true },
    { id: "other", label: "Other Lab", key_env: "OTHER_API_KEY", used_by: ["llm"], key_set: false },
  ];
  const providers = [
    { ...keys[0], hint: "", needs_key: true, base_url: "https://router.example/v1" },
    { ...keys[1], hint: "", needs_key: true },
    { id: "custom", label: "Other", hint: "", base_url: "" },
  ];
  const provider = (id) => setup.dialog.querySelector(`[data-provider="${id}"]`);
  const rowButton = (name, text) => {
    const row = [...setup.dialog.querySelectorAll(".llm-saved-row")].find(
      (row) => row.querySelector("strong").textContent === name,
    );
    return [...row.querySelectorAll("button")].find((button) => button.textContent === text);
  };
  const registered = [];
  try {
    setup.setStatus("decision", { providers });
    setup.setStatus("llm", { providers });
    setup.setStatus("keys", keys);
    for (const llm of agents) {
      register(llm);
      registered.push(llm.id);
    }
    setup.open("llm");
    await tick();
    const tab = setup.dialog.querySelector('[data-kind="llm"]');
    check("The tabs count your models", /\(\d+\)$/.test(tab.textContent));
    check(
      "A provider with a saved key is marked",
      provider("router").getAttribute("aria-label") === "Router, key saved",
    );
    check("The dialog says how many models need a key", /needs? a key/.test(setup.saved.textContent));

    setup.browser.open = true;
    setup.updateBrowser();
    const listed = () => [...setup.browseList.querySelectorAll("strong")].map((name) => name.textContent).join();
    check("The model list shows prices and context", setup.browseList.textContent.includes("$5 per M input · 200K"));
    change(setup.browseQuery, "model sm");
    check("Every word typed narrows the model list", listed() === "Small model");
    change(setup.browseQuery, "");
    change(setup.browseSort, "price");
    check("The model list sorts by price", listed() === "Free model,Small model,Big model");
    change(setup.browseMax, "1");
    check("The model list takes a highest price", listed() === "Free model,Small model");
    change(setup.browseMax, "");
    setup.browseFree.click();
    check("The model list can show free models only", listed() === "Free model");
    setup.browseFree.click();
    const first = setup.browseList.querySelector("button");
    first.focus();
    pressKey(first, "ArrowDown");
    check("Arrow keys move through the model list", document.activeElement === first.nextElementSibling);
    document.activeElement.click();
    check("Choosing a listed model fills the form", setup.model.value === "lab/small" && setup.priceIn.value === "0.5");
    check(
      "The price line gives the cost of 1,000 decisions",
      /about \$[\d.]+ for 1,000/.test(setup.priceSummary.textContent),
    );
    change(setup.priceIn, "9");
    change(setup.priceOut, "7");
    await setup.loadModels();
    check("Both edited prices survive a refresh of Small", setup.priceIn.value === "9" && setup.priceOut.value === "7");
    setup.pickModel("lab/big");
    await setup.save();
    const big = requests.at(-1);
    check(
      "Big saves its own list price and leaves its unlisted output blank",
      setup.priceIn.value === "5" &&
        setup.priceOut.value === "" &&
        big.path === "/api/llm/save" &&
        big.body.model === "lab/big" &&
        big.body.price_per_mtok_input === 5 &&
        big.body.price_per_mtok_output === undefined,
    );
    change(setup.priceIn, "9");
    setup.priceReset.click();
    check("An edited price can go back to the list price", setup.priceIn.value === "5" && setup.priceReset.hidden);
    change(setup.priceOut, "7");
    provider("other").click();
    check(
      "A provider waiting for its key clears the previous prices and folded summary",
      !setup.keyRow.hidden &&
        !setup.model.value &&
        !setup.priceIn.value &&
        !setup.priceOut.value &&
        setup.priceSummary.textContent === "Price: not set (optional)",
    );
    provider("router").click();
    await tick();

    change(setup.model, "lab/new");
    check(
      "A hosted model without a price says so",
      setup.priceSummary.textContent.includes("Only a cost the provider"),
    );
    change(setup.model, "lab/smal", "change");
    check("A mistyped model ID suggests the listed one", setup.modelNote.textContent.includes("Use lab/small"));
    change(setup.model, "lab/k3one");
    check(
      "A model saved before is recognised",
      setup.modelNote.textContent === "Already saved as K3ONE. Saving updates it.",
    );
    change(setup.model, "other/k3one");
    check(
      "An automatic ID makes no promise for a model saved with a suffix",
      setup.modelNote.textContent === "Already saved as K3ONE-2." && setup.driver.placeholder === "Automatic",
    );
    for (const [id, action] of [
      ["k3one-2", "updates it"],
      ["another", "adds it again under another driver ID"],
    ]) {
      change(setup.driver, id);
      check(`Saving as ${id} ${action}`, setup.modelNote.textContent === `Already saved as K3ONE-2. Saving ${action}.`);
    }
    change(setup.driver, "Not valid");
    await setup.save();
    check(
      "The field at fault is marked and focused",
      setup.driver.getAttribute("aria-invalid") === "true" && document.activeElement === setup.driver,
    );
    await setup.loadModels(true);
    check("Testing a connection says how long it took", /^Answered in [\d.]+ s\./.test(setup.modelStatus.textContent));

    for (const blocked of [false, true]) {
      const copied = await captureCopy(() => rowButton("K3ONE", "Copy ID").click(), blocked);
      check(
        blocked ? "A blocked copy displays the driver ID" : "Copy ID writes the selected driver ID",
        copied === "llm:k3one" &&
          setup.status.textContent === (blocked ? "The driver ID is llm:k3one." : "Copied llm:k3one."),
      );
    }

    rowButton("K3ONE", "Edit").click();
    check(
      "Edit fills the form with the saved model",
      setup.model.value === "lab/k3one" && setup.driver.value === "k3one" && setup.priceIn.value === "2",
    );
    await tick();
    change(setup.model, "lab/small");
    check(
      "Another model chosen while editing gets its own price and name",
      setup.priceIn.value === "0.5" && setup.labelInput.value === "",
    );
    change(setup.model, "lab/k3one");
    check(
      "Going back to the saved model restores its price and name",
      setup.priceIn.value === "2" && setup.labelInput.value === "K3ONE",
    );
    change(setup.priceIn, "");
    change(setup.labelInput, "My model");
    pressKey(setup.labelInput, "Enter");
    await tick();
    const sent = requests.findLast((request) => request.path === "/api/llm/save")?.body;
    check(
      "Enter saves, with the name, the driver ID and a cleared price",
      sent?.name === "k3one" && sent.label === "My model" && sent.price_per_mtok_input === "",
    );

    await setup.checkModels();
    const currentStats = (text) =>
      setup.status.textContent === "1 of 2 did not answer." &&
      text.includes("3 calls · 1 error · 640 ms average") &&
      text.includes("Last error: slow reply") &&
      text.includes("connection refused") &&
      !text.includes("99 calls");
    check("Check models shows which answer and what they have done", currentStats(setup.saved.textContent));
    const pending = Promise.withResolvers();
    replies["/api/diagnostics"] = pending.promise;
    const removed = setup.checkModels();
    await tick();
    const before = requests.length;
    rowButton("K3ONE", "Remove").click();
    check("Removing a model asks first", requests.length === before && setup.status.textContent.includes("K3ONE"));
    rowButton("K3ONE", "Confirm?").click();
    await tick();
    pending.resolve(diagnostics({ ...agents[0], calls: 99 }));
    await removed;
    check(
      "Confirmed removal clears old diagnostics even when the replacement reuses the ID",
      requests[before]?.path === "/api/llm/remove" &&
        setup.status.textContent === "Removed K3ONE." &&
        setup.saved.textContent.includes("lab/replacement") &&
        !/\b(3|99) calls\b/.test(setup.saved.textContent),
    );

    provider("custom").click();
    change(setup.model, "default");
    change(setup.url, "https://lab.example/v1/chat/completions", "change");
    check("A request path is trimmed off the server URL", setup.url.value === "https://lab.example/v1");
    await tick();
    change(setup.priceIn, "9");
    change(setup.priceOut, "7");
    change(setup.url, "https://other.example/v1");
    check("Changing servers drops both overrides immediately", !setup.priceIn.value && !setup.priceOut.value);
    replies["/api/llm/models"] = { models: [{ id: "default", price_per_mtok_input: 0.5, price_per_mtok_output: 2 }] };
    await setup.loadModels();
    await setup.save();
    const other = requests.at(-1);
    check(
      "The same model ID on another server saves that server's prices",
      other.path === "/api/llm/save" &&
        other.body.base_url === "https://other.example/v1" &&
        other.body.model === "default" &&
        other.body.price_per_mtok_input === 0.5 &&
        other.body.price_per_mtok_output === 2,
    );
    change(setup.url, "https://me:secret@lab.example/v1", "change");
    const sentBefore = requests.length;
    await setup.save();
    check(
      "A server URL that cannot work is refused before anything is sent",
      requests.length === sentBefore && setup.url.getAttribute("aria-invalid") === "true",
    );
    provider("router").click();

    rowButton("K3TWO", "Add key").click();
    check(
      "Add key opens the key that model needs",
      setup.kind === "keys" && document.activeElement.closest("[data-key]")?.dataset.key === "other",
    );
    const row = setup.dialog.querySelector('[data-key="router"]');
    check("A key lists the models that use it", row.textContent.includes("Used by K3ONE"));
    const input = row.querySelector("input");
    change(input, 'export ROUTER_API_KEY="sk-ant-abc"');
    check("A key pasted as a shell line is cleaned", input.value === "sk-ant-abc");
    check("A key that looks like another provider's says so", row.textContent.includes("looks like an Anthropic key"));
    row.querySelector("[aria-pressed]").click();
    check("A typed key can be shown", input.type === "text");
    row.querySelector('[aria-label="Remove the Router key"]').click();
    check("Removing a key names the models that stop", setup.status.textContent.includes("K3ONE will stop working"));
    setup.close();
    check("Closing the dialog clears typed keys", input.value === "");
    const again = new ModelSetup(options);
    again.dialog.remove();
    check("The dialog remembers its tab and provider", again.kind === "keys" && again.chosen.llm === "router");
    check("Nothing typed as a key is remembered", ![...storage.map.values()].join().includes("sk-"));
  } finally {
    setup.close();
    setup.dialog.remove();
    for (const id of registered) removeAgent(id);
  }
}
