// Browser checks for the second-thousand HUD work (area 04): cluster, guidance, notices and their log,
// insights, Settings > City life, the garage, the display choices, help, the minimap's new
// controls and the loading meter. The page markup runs in a detached root, as in ui-tests.js, so the
// live HUD is untouched. Run on /tests, or: await import('/tests/k2-hud-ui-tests.js').then(m => m.runK2HudTests())
import { FEATURE_GROUPS } from "../js/ui/feature-groups.js";
import { GaragePage } from "../js/ui/garage-page.js";
import { VEHICLE_MODELS, getVehicleModel } from "../js/sim/vehicle-models.js";
import { followLoading } from "../js/ui/loading.js";
import { Minimap } from "../js/render/minimap.js";
import { MAP_PALETTE } from "../js/render/street-map.js";
import { cumulative } from "../js/map/mapdata.js";
import { bindMapPicker } from "../js/ui/map-picker.js";
import { tick } from "./storage-fixtures.js";
import { captureCopy, localListeners, overrideProperty, withTestHud } from "./ui-tests.js";

export async function runK2HudTests() {
  const results = [];
  const check = (name, ok, detail = "") => results.push({ name: `K2 HUD: ${name}`, ok: !!ok, detail });
  try {
    await withTestHud((fixture) => runChecks(check, fixture));
  } catch (error) {
    check("the checks ran to the end", false, String(error?.stack || error));
  }
  return results;
}

async function runChecks(check, { root, storage, hud, insights, $ }) {
  const htmlRoot = document.documentElement;
  const base = {
    ego: { v: 10, psi: 0 },
    road: { limit: 13.9, name: "Test Road" },
    nav: null,
    violations: {},
    decision: null,
    totals: { cost: 0 },
    paused: false,
    autopilot: false,
    hasRoute: false,
  };
  let t = 1e7;
  const update = (patch = {}, step = 1000) => {
    hud.lastUpdate = -Infinity;
    t += step;
    hud.update({ ...base, ...patch }, t);
  };

  // Cluster
  update({ ego: { v: 13.9 + 12 / 3.6 } });
  check(
    "more than 10 km/h over the limit turns the cluster red",
    hud.el.cluster.classList.contains("well-over") && !hud.el.speedWarning.hidden,
  );
  update({ ego: { v: 13.9 + 7 / 3.6 } });
  check(
    "just over the limit stays amber",
    hud.el.cluster.classList.contains("speeding") && !hud.el.cluster.classList.contains("well-over"),
  );
  const reduced = { road: { limit: 8.33 } };
  update(reduced);
  check(
    "a new limit pulses the sign and shows the old one",
    $("limit").textContent === "30" &&
      $("limit-was").textContent === "was 50" &&
      !$("limit-was").hidden &&
      $("limit-sign").classList.contains("limit-changed"),
  );
  hud.setUnits("mph");
  update(reduced, 3999);
  check(
    "switching to mph updates both limits during the original pulse",
    $("limit").textContent === "20" &&
      $("limit-was").textContent === "was 30" &&
      !$("limit-was").hidden &&
      $("limit-sign").classList.contains("limit-changed"),
  );
  update(reduced, 1);
  check(
    "the pulse still ends four seconds after the limit changed",
    $("limit-was").hidden && !$("limit-sign").classList.contains("limit-changed"),
  );
  hud.setUnits("kmh");
  update({ road: null });
  check("an unknown limit says so on the sign", $("limit-sign").title === "No posted speed limit is known here");
  update({ autopilot: true, target: 13.9 });
  check(
    "the autopilot's set speed shows in the cluster",
    !$("set-speed").hidden && $("set-speed").textContent === "SET 50",
  );
  update({ ego: { v: 7 }, brakeLevel: 0.7, autopilot: true, target: 13.9 });
  check(
    "braking temporarily replaces set speed, preserving driver state",
    !$("brake-status").hidden && $("set-speed").hidden && $("drive-mode").textContent.includes("PILOT"),
  );
  check("braking alone never suggests a pedestrian", $("pedestrian-status").hidden);
  const marginal = { ego: { v: 6, ax: -0.5 }, brakeLevel: 0.42, autopilot: true };
  update(marginal, 10);
  check("a fading brake lamp holds the braking cue through the threshold", !$("brake-status").hidden);
  update({ ...marginal, brakeLevel: 0.2 }, 10);
  update(marginal, 10);
  check("a marginal brake level cannot relight the cue", $("brake-status").hidden);
  update({ ego: { v: 5, ax: 0.1 }, brakeLevel: 0.7, pedestrianAhead: true, autopilot: true }, 10);
  check("the pilot can see someone while accelerating", !$("pedestrian-status").hidden && $("brake-status").hidden);
  t += 10;
  hud.update({ ...base, ego: { v: 5, ax: -2 }, brakeLevel: 0.7, pedestrianAhead: true, autopilot: true }, t);
  check(
    "the two cues can coincide before the next instrument update",
    !$("pedestrian-status").hidden && !$("brake-status").hidden,
  );
  const saved = { paused: true, ego: { v: 5, ax: -2 }, brakeLevel: 1, pedestrianAhead: true, autopilot: true };
  update(saved, 10);
  check("a regular pause hides the live cues", $("brake-status").hidden && $("pedestrian-status").hidden);
  hud.update({ ...base, ...saved, replayAt: 9.5 }, t);
  check(
    "review identifies the recording and shows the selected checkpoint's cues",
    $("drive-mode").textContent === "REPLAY" && !$("brake-status").hidden && !$("pedestrian-status").hidden,
  );
  hud.update({ ...base, ...saved, replayAt: 9, ego: { v: 10, ax: -2 } }, t);
  check("a rapid seek updates the instruments even with identical cues", $("speed").textContent === "36");
  hud.update({ ...base, ...saved }, t);
  check("leaving review restores the pause label", $("drive-mode").textContent === "PAUSED");
  update({ ego: { v: 2 }, brakeLevel: 1, pedestrianAhead: true, autopilot: false }, 10);
  check("manual braking shows no pilot state", $("pedestrian-status").hidden && !$("brake-status").hidden);
  update({ ego: { v: 0 }, brakeLevel: 1, autopilot: true, target: 13.9 });
  check("holding a stop returns to the target", $("brake-status").hidden && !$("set-speed").hidden);
  update({ autopilot: false, target: 13.9 });
  check("the set speed hides when driving by hand", $("set-speed").hidden);
  update({ ego: { v: -2, psi: 0 } });
  const reversing = !$("gear").hidden && $("speed").textContent === "7";
  update({ ego: { v: -0.1, psi: 0 } });
  check("an R shows beside the speed while reversing, not while settling", reversing && $("gear").hidden);
  update({ ego: { v: 10, psi: Math.PI / 2 } });
  check("the trip card says which way the car is heading", $("street-heading").textContent === "heading N");

  // Guidance
  const nav = { next_turn: "left", turn_in_m: 150, remaining_m: 900, turn_street: "Yew Street" };
  update({ nav, hasRoute: true, clockHour: 15.5, routeLength: 1200 });
  check(
    "the trip card's More section says how much of the route is driven",
    / · 25% driven$/.test($("trip-arrival").textContent),
    $("trip-arrival").textContent,
  );
  update({ nav, hasRoute: true, clockHour: 15.5 });
  check(
    "guidance adds the time to go",
    /total · \d+ min$/.test($("nav-remaining").textContent),
    $("nav-remaining").textContent,
  );
  check(
    "the guidance card's tooltip gives the arrival time",
    /^Arrive about \d\d:\d\d$/.test($("nav-card").title),
    $("nav-card").title,
  );
  check(
    "the trip card's More section gives the arrival time and the time to go",
    !$("trip-arrival").hidden && /^Arrive about \d\d:\d\d · \d+ min to go$/.test($("trip-arrival").textContent),
    $("trip-arrival").textContent,
  );
  check(
    "the approach bar fills over the last 300 m",
    !$("nav-approach").hidden && $("nav-approach").style.getPropertyValue("--approach") === "0.5",
  );
  update({ nav: { ...nav, turn_in_m: 20 }, hasRoute: true });
  check(
    "a turn within 30 m says Now and is announced without it",
    $("nav-card").classList.contains("imminent") &&
      $("nav").textContent === "Now · Turn left onto Yew Street" &&
      $("nav-announce").textContent === "Turn left onto Yew Street",
  );
  const turns = [
    { dir: "left", at_m: 250 },
    { dir: "right", at_m: 330 },
  ];
  update({ nav: { next_turn: "left", turn_in_m: 150, remaining_m: 900 }, hasRoute: true, routeLength: 1000, turns });
  check(
    "a turn close behind the next one is named under it",
    !$("nav-then").hidden && $("nav-then").textContent === "Then turn right 80 m later",
  );
  update({ nav: { next_turn: "right", turn_in_m: 230, remaining_m: 900 }, hasRoute: true, routeLength: 1000, turns });
  check("the preview hides when no turn follows closely", $("nav-then").hidden);
  update({ nav: { next_turn: "roundabout", exit: 2, turn_in_m: 200, remaining_m: 600 }, hasRoute: true });
  check("roundabouts name the exit as an ordinal", $("nav").textContent === "At the roundabout, take the 2nd exit");
  update({ nav: { arrived: true, remaining_m: 1 }, hasRoute: true, routeLength: 1500 });
  check("the arrived card names the route driven", $("nav").textContent.startsWith("1.5 km route complete"));
  let mapOpened = 0;
  $("map-view-toggle").addEventListener("click", () => mapOpened++);
  update({ nav: null, hasRoute: false });
  $("nav-pick").click();
  check("with no destination the guidance card opens the full map", !$("nav-pick").hidden && mapOpened === 1);
  update({ nav: null, hasRoute: true });
  check("Pick on the map hides once a route is set", $("nav-pick").hidden);
  let resumed = 0;
  $("pause-world").addEventListener("click", () => resumed++);
  update({ nav: null, hasRoute: true, paused: true });
  $("nav-resume").click();
  const offered = !$("nav-resume").hidden;
  update({ nav: null, hasRoute: true, paused: false });
  check("paused, the guidance card offers Resume", offered && resumed === 1 && $("nav-resume").hidden);

  // Notices
  clearTimeout(hud.badgeTimer);
  hud.el.badge.hidden = true;
  hud.noticeTime = () => 5;
  hud.badge("Collision", "alert");
  hud.badge("Weather: rain");
  check(
    "a lower notice waits behind an alert",
    hud.el.badge.textContent === "Collision" && hud.badgeQueue.length === 1,
  );
  hud.badge("Collision", "alert");
  check("a repeat counts up instead of restarting", hud.el.badge.textContent === "Collision ×2");
  hud.expireBadge(true);
  check(
    "the waiting notice shows when the alert ends",
    !hud.el.badge.hidden && hud.el.badge.textContent === "Weather: rain",
  );
  hud.el.badge.click();
  check("a click dismisses a notice", hud.el.badge.hidden);
  hud.badge("Lane ends");
  hud.el.badge.dispatchEvent(new PointerEvent("pointerenter"));
  hud.badgeTimer = null;
  hud.badge("Lane ends");
  const held = hud.badgeTimer === null && !hud.el.badge.hidden;
  hud.el.badge.dispatchEvent(new PointerEvent("pointerleave"));
  check(
    "a pointer resting on a notice holds it, and it leaves after the pointer",
    held && hud.badgeTimer !== null && !hud.el.badge.hidden,
  );
  hud.expireBadge(true);
  let hidden = true;
  const restoreVisibility = overrideProperty(document, "hidden", { get: () => hidden });
  try {
    const events = new EventTarget();
    hud.badge("Signal ahead");
    const timer = hud.badgeTimer;
    localListeners(events, () => hud.expireBadge());
    const kept = !hud.el.badge.hidden && !!hud.badgeResume;
    hidden = false;
    events.dispatchEvent(new Event("visibilitychange"));
    const resumed = !hud.el.badge.hidden && !hud.badgeResume && hud.badgeTimer !== timer;
    hud.expireBadge();
    check("hidden expiry waits for a fresh timer in the visible tab", kept && resumed && hud.el.badge.hidden);
  } finally {
    restoreVisibility();
  }
  const level = $("notice-level");
  level.value = "important";
  level.dispatchEvent(new Event("change"));
  hud.badge("Graphics: low");
  check(
    "Important only keeps minor notices off screen but in the log",
    hud.el.badge.hidden &&
      hud.noticeLog.entries[0].text === "Graphics: low" &&
      storage.getItem("jev-fsd-ui-notices") === '"important"',
  );
  level.value = "all";
  level.dispatchEvent(new Event("change"));

  // The log
  hud.badge("Kerb strike", "alert");
  hud.badge("Kerb strike", "alert");
  hud.expireBadge(true);
  hud.noticeLog.markSeen();
  insights.open("incidents");
  hud.badge("Ran a red light", "alert");
  hud.expireBadge(true);
  check(
    "an alert counts on the Log tab while another tab shows",
    !$("insights-log-count").hidden && $("insights-log-count").textContent === "1",
  );
  insights.open("log");
  const rows = [...$("notice-log").children];
  check(
    "the log lists notices newest first with drive-time stamps",
    rows.length === hud.noticeLog.entries.length &&
      rows[0].textContent.includes("Ran a red light") &&
      rows[0].querySelector("time"),
  );
  check("opening the log marks its alerts seen", $("insights-log-count").hidden);
  check(
    "repeats in the log show a count",
    rows.some((row) => row.querySelector("b")?.textContent === "×2"),
  );
  check("the log colours alerts", rows[0].classList.contains("alert"));
  check("Copy is offered while the log has notices", !$("notice-log-copy").disabled);
  hud.setSettingsSubtitle("Test world · seed 7");
  const copyLog = () => $("notice-log-copy").click();
  const copiedLines = (await captureCopy(copyLog)).split("\n");
  check(
    "the copied log names the world first, then its rows oldest first",
    $("notice-log-copy").textContent === "Copied" &&
      copiedLines[0] === "Notices · Test world · seed 7" &&
      copiedLines.length === hud.noticeLog.entries.length + 1 &&
      copiedLines[1] === "0:05  Collision" &&
      copiedLines[2] === "0:05  Weather: rain" &&
      copiedLines[3] === "0:05  Collision" &&
      copiedLines.at(-1).endsWith("Ran a red light"),
    copiedLines.slice(0, 2).join(" | "),
  );
  const alertsOnly = $("notice-log-alerts");
  alertsOnly.checked = true;
  alertsOnly.dispatchEvent(new Event("change"));
  const alertRows = [...$("notice-log").children];
  const attempted = await captureCopy(copyLog, true);
  check(
    "Alerts only lists just the alerts, and is remembered",
    alertRows.length > 0 &&
      alertRows.length < rows.length &&
      alertRows.every((row) => row.classList.contains("alert")) &&
      storage.getItem("jev-fsd-ui-notice-log-alerts") === "true",
  );
  check(
    "a rejected Copy reports the block and attempted only the alert rows",
    $("notice-log-copy").textContent === "Blocked" &&
      attempted.split("\n").length === alertRows.length + 1 &&
      attempted.includes("Kerb strike ×2") &&
      !attempted.includes("Weather: rain"),
  );
  alertsOnly.checked = false;
  alertsOnly.dispatchEvent(new Event("change"));
  $("notice-log-clear").click();
  check(
    "Clear empties the log and shows its empty state",
    $("notice-log").children.length === 0 &&
      !$("notice-log-empty").hidden &&
      $("notice-log-clear").disabled &&
      $("notice-log-copy").disabled,
  );

  // Insights
  update({ violations: { collisions: 2 } });
  check(
    "the Incidents tab counts incidents",
    !$("insights-incidents-count").hidden &&
      $("insights-incidents-count").textContent === "2" &&
      $("incidents-clean").hidden,
  );
  update({ violations: { off_road_s: 4.2 } });
  check(
    "a clean drive says so, and the summary mentions time off the road",
    !$("incidents-clean").hidden && $("insights-summary").textContent === "No incidents · 4 s off-road",
  );
  insights.open("incidents");
  const decision = { candidates: [], chosenId: null, motion: "stop", meta: { source: "rules" }, answers: {} };
  update({ autopilot: true, decision });
  const skipped = hud.shownDecision !== decision;
  insights.open("pilot");
  update({ autopilot: true, decision });
  check("the decision card rebuilds only while the Pilot tab shows", skipped && hud.shownDecision === decision);
  hud.recordDecision({}, t);
  update({ autopilot: true, decision }, 4000);
  check(
    "the Pilot tab says how old the decision is, amber past 3 s",
    $("decision-age").textContent === "4.0 s ago" && $("decision-age").classList.contains("stale"),
  );
  let autopilotClicks = 0;
  $("autopilot").addEventListener("click", () => autopilotClicks++);
  update({ autopilot: false, hasRoute: true });
  const turnOn = [...$("decision-options").querySelectorAll("button")].find(
    (b) => b.textContent === "Turn on autopilot",
  );
  turnOn?.click();
  check("with a route set, the empty Pilot card offers the autopilot", !!turnOn && autopilotClicks === 1);

  // Settings > City life
  const groups = [...root.querySelectorAll("[data-feature-group]")];
  check(
    "feature switches are grouped, each group with its count",
    groups.length === FEATURE_GROUPS.length &&
      groups.every((g) => /· (all|none of|\d+ of) \d+/.test(g.querySelector(".feature-group-count").textContent)),
  );
  const filter = $("feature-switches-filter");
  const boxes = () => [...root.querySelectorAll("[data-feature-flag]")];
  const all = $("feature-switches-all");
  const none = $("feature-switches-none");
  const undo = $("feature-switches-reset");
  filter.value = "puddle";
  filter.dispatchEvent(new Event("input"));
  const onChange = hud.city.onChange;
  const changes = [];
  hud.city.onChange = (count) => {
    changes.push(count);
    onChange(count);
  };
  hud.initFeatureSwitches(new URLSearchParams("buses=0"));
  const before = new Map(boxes().map((box) => [box, box.checked]));
  const shown = boxes().filter((box) => !box.parentElement.hidden);
  check(
    "the filter shows only matching switches and hides empty groups",
    shown.some((box) => box.dataset.featureFlag === "puddles") &&
      shown.every((box) => /puddle/i.test(box.parentElement.dataset.switch)) &&
      root.querySelector('[data-feature-group="vehicles"]').hidden,
  );
  check(
    "a filtered redraw reports once with the visible count and matching bulk buttons",
    changes.join() === "0" &&
      hud.featureCount.textContent === `${before.size - 1} of ${before.size} enabled · ${shown.length} shown` &&
      all.textContent === "Shown on" &&
      all.disabled &&
      none.textContent === "Shown off" &&
      !none.disabled &&
      undo.disabled,
    hud.featureCount.textContent,
  );
  check(
    "each switch's tooltip names its link flag",
    shown.every((box) => box.parentElement.title === `Link flag: ?${box.dataset.featureFlag}=0 turns this off`),
  );
  none.click();
  check(
    "Shown off turns off only the filtered switches",
    boxes().every((box) => box.checked === (shown.includes(box) ? false : before.get(box))) &&
      !all.disabled &&
      none.disabled &&
      !undo.disabled,
  );
  check(
    "switches waiting to apply are marked, and so is the City life tab",
    shown.every((box) => box.parentElement.classList.contains("changed") === (box.checked !== box.defaultChecked)) &&
      $("settings-tab-features").dataset.pending === "true",
  );
  undo.click();
  hud.city.onChange = onChange;
  check(
    "Undo restores the running drive under the filter and clears the pending mark",
    changes.join() === `0,${shown.length},0` &&
      boxes().every((box) => box.checked === before.get(box)) &&
      $("settings-tab-features").dataset.pending === "false" &&
      undo.disabled &&
      all.disabled &&
      !none.disabled,
  );
  filter.value = "zzzz";
  filter.dispatchEvent(new Event("input"));
  check("a filter that matches nothing says so", !$("feature-switches-no-match").hidden);
  const escapeKey = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  filter.dispatchEvent(escapeKey);
  check(
    "Escape empties the filter first",
    filter.value === "" &&
      escapeKey.defaultPrevented &&
      $("feature-switches-no-match").hidden &&
      $("feature-switches-all").textContent === "All on",
  );
  const preset = (id) => root.querySelector(`[data-city-preset="${id}"]`);
  preset("quiet").click();
  const quiet = boxes().filter((box) => box.checked);
  check(
    "a preset sets every switch, and shows as chosen while they stay so",
    quiet.length > 10 &&
      quiet.length < boxes().length &&
      preset("quiet").getAttribute("aria-pressed") === "true" &&
      preset("everything").getAttribute("aria-pressed") === "false" &&
      /^Start a new world to apply \d+ city life switches\.$/.test($("world-settings-note").textContent),
    $("world-settings-note").textContent,
  );
  quiet[0].checked = false;
  quiet[0].dispatchEvent(new Event("change", { bubbles: true })); // (a click on a detached page sends none)
  check("a switch of one's own leaves the preset", preset("quiet").getAttribute("aria-pressed") === "false");
  hud.toggleSettings(true);
  const offer = root.querySelector(".city-offer");
  const world = (weather, time) => {
    $("settings-tab-world").click();
    $("weather").choices.el.querySelector(`[data-value="${weather}"]`).click();
    hud.chooseTime(time);
    $("settings-tab-features").click();
  };
  world("dry", "night");
  for (const [id, weather, time] of [
    ["winter", "snow", "night"],
    ["school", "dry", "08:15"],
  ]) {
    preset(id).click();
    const offered = !offer.hidden && offer.dataset.preset === id;
    world(weather, time);
    const matched = offer.hidden;
    world("dry", "night");
    check(
      `the ${id} offer follows changes on the World page in both directions`,
      offered && matched && !offer.hidden && offer.dataset.preset === id,
    );
  }
  undo.click();
  hud.toggleSettings(false);

  // Garage (without a renderer, as where there is no 3D: the cars are drawings)
  const driven = { model: getVehicleModel("sedan"), paint: "1f5fd6" };
  let moving = false;
  const garage = new GaragePage(root, {
    models: VEHICLE_MODELS,
    current: () => driven,
    choose(model) {
      if (moving) return false;
      driven.model = model;
      return true;
    },
    paint(hex) {
      driven.paint = hex;
    },
    moving: () => moving,
  });
  garage.show(true);
  const car = (id) => root.querySelector(`[data-vehicle="${id}"]`);
  const apply = $("garage-apply");
  check(
    "the garage opens on the car being driven, and has a drawing of all six",
    $("garage-name").textContent === "Touring sedan" &&
      apply.disabled &&
      apply.textContent === "Your car" &&
      root.querySelectorAll("#vehicle-options svg").length === 6 &&
      !!$("garage-picture").querySelector("svg") &&
      $("garage-view").hidden &&
      $("garage-lamps").hidden,
  );
  car("pickup").click();
  check(
    "choosing a car shows it against the one being driven, and leaves that one alone",
    driven.model.id === "sedan" &&
      car("pickup").getAttribute("aria-pressed") === "true" &&
      !car("sedan").querySelector(".vehicle-driving").hidden &&
      /longer .* than the Touring sedan/.test($("vehicle-spec").textContent) &&
      $("garage-figures").querySelector('[data-figure="length"] .figure-value').textContent ===
        `${getVehicleModel("pickup").spec.length.toFixed(2)} m` &&
      !apply.disabled,
    $("vehicle-spec").textContent,
  );
  moving = true;
  garage.refresh();
  const wait = $("garage-mode").textContent;
  apply.click();
  const refused = driven.model.id === "sedan" && !apply.disabled;
  moving = false;
  apply.click();
  check(
    "Drive this car waits for the car to stop, then takes its place",
    refused && /^Stop the car first/.test(wait) && driven.model.id === "pickup" && apply.disabled,
    wait,
  );
  root.querySelector('[data-paint="a32932"]').click();
  check(
    "paint goes on straight away, on every drawing",
    driven.paint === "a32932" &&
      $("garage-paint-name").textContent === "Canyon red" &&
      $("vehicle-options").style.getPropertyValue("--vehicle-paint") === "#a32932",
  );
  garage.show(false);

  // Settings: subtitle, link, display
  hud.setSettingsSubtitle("Practice grid · seed 7 · 16 traffic cars");
  check(
    "Settings names the running world under its title",
    $("settings-subtitle").textContent.trim() === "Practice grid · seed 7 · 16 traffic cars",
  );
  for (const blocked of [false, true]) {
    const copied = await captureCopy(() => $("copy-drive-link").click(), blocked);
    check(
      blocked ? "a blocked drive link copy points to the address bar" : "Copy drive link writes the current address",
      copied === location.href &&
        $("copy-drive-link-status").textContent ===
          (blocked ? "Copying is blocked here; copy the address bar instead" : "Link copied"),
    );
  }
  const theme = $("hud-theme");
  theme.value = "light";
  theme.dispatchEvent(new Event("change"));
  const light =
    htmlRoot.getAttribute("data-hud-theme") === "light" && storage.getItem("jev-fsd-ui-hud-theme") === '"light"';
  const scale = $("hud-scale");
  scale.value = "compact";
  scale.dispatchEvent(new Event("change"));
  const compact = htmlRoot.getAttribute("data-hud-scale") === "compact";
  hud.resetLayout();
  check(
    "the HUD theme and size apply to the page, and Reset HUD layout returns them",
    light &&
      compact &&
      htmlRoot.getAttribute("data-hud-theme") === "dark" &&
      htmlRoot.getAttribute("data-hud-scale") === "standard" &&
      theme.value === "dark",
  );
  // Help
  const fresh = $("keys-toggle").classList.contains("fresh");
  hud.toggleKeys(true);
  hud.toggleKeys(false);
  check(
    "the help button is marked until the shortcut help is first opened",
    fresh && !$("keys-toggle").classList.contains("fresh") && storage.getItem("jev-fsd-ui-help-seen") === "true",
  );
  check(
    "the shortcut help starts with getting started and groups its keys",
    root.querySelector("#keys-help .keys-start li") &&
      root.querySelectorAll("#keys-help .keys-section-heading").length >= 4,
  );

  // Minimap
  minimapChecks(check);

  // Loading
  const text = document.createElement("p");
  const step = document.createElement("p");
  const slow = Object.assign(document.createElement("p"), { hidden: true });
  const stop = followLoading({ text, step, slow });
  text.textContent = "Starting 3D graphics…";
  await tick();
  check("the loading page says which step the startup message is", step.textContent === "Step 4 of 6");
  stop();
  hud.layout.set({ insights: false });
}

function minimapChecks(check) {
  const panel = document.createElement("section");
  panel.dataset.mapView = "follow";
  const picker = document.createElement("div");
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 200;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200 });
  picker.append(canvas);
  const button = (text) => Object.assign(document.createElement("button"), { textContent: text });
  const modeButton = button("Full map"),
    northButton = button("N↑"),
    collapseButton = button("Hide map");
  const hoverLabel = document.createElement("span");
  panel.append(picker, modeButton, northButton, collapseButton, hoverLabel);
  const pts = [
    [10, 50],
    [90, 50],
  ];
  const map = {
    extent: [0, 0, 100, 100],
    edges: new Map([["e", { name: "Main Street", pts, cls: "primary", width: 6 }]]),
    pack: { buildings: [] },
    intersections: new Map(),
  };
  let north = null,
    hiddenPref = null;
  const minimap = new Minimap(canvas, map, () => {}, {
    modeButton,
    northButton,
    onNorthUp: (on) => (north = on),
    collapseButton,
    onCollapse: (value) => (hiddenPref = value),
    hoverLabel,
    minIntervalMs: 1000,
  });
  minimap.setNorthUp(true);
  check(
    "north up is a remembered choice the map says it uses",
    north === true &&
      northButton.getAttribute("aria-pressed") === "true" &&
      canvas.getAttribute("aria-label") === "Route minimap, north up",
  );
  canvas.dispatchEvent(new MouseEvent("click", { clientX: 186, clientY: 18 }));
  check("a click on the compass turns the map back heading up", !minimap.northUp && !minimap.expanded);
  minimap.setCollapsed(true);
  check(
    "Hide map folds the driving map and remembers it",
    hiddenPref === true && panel.dataset.mapHidden === "true" && collapseButton.textContent === "Show map",
  );
  minimap.setExpanded(true);
  check("opening the full map shows the map again", !minimap.collapsed && panel.dataset.mapHidden === "false");
  const [x, y] = minimap.toPx(50, 52);
  minimap.describe([x, y]);
  const near = hoverLabel.textContent;
  minimap.describe([-5, 10]);
  const outside = hoverLabel.textContent;
  minimap.describe([2, 2]);
  const grid = hoverLabel.textContent;
  check(
    "the full map names the street a destination would be on, or says it is outside",
    near === "Destination near Main Street" &&
      outside === "Outside the map" &&
      grid === "Destination off the street grid",
    `${near} | ${outside} | ${grid}`,
  );
  minimap.setExpanded(false);
  check("closing the full map clears its readout", hoverLabel.hidden);
  minimap.setExpanded(true);
  const route = { pts, cum: cumulative(pts) };
  minimap.draw({ route, progress: 40 });
  const pixel = (px, py) =>
    [...minimap.ctx.getImageData(Math.round(px * minimap.ratio), Math.round(py * minimap.ratio), 1, 1).data]
      .slice(0, 3)
      .join(",");
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(",");
  const [dx, dy] = minimap.toPx(20, 50);
  const [ax, ay] = minimap.toPx(80, 50);
  check(
    "the route already driven fades and the rest stays bright",
    pixel(dx, dy) === hex(MAP_PALETTE.routeDone) && pixel(ax, ay) === hex(MAP_PALETTE.route),
    `${pixel(dx, dy)} ${pixel(ax, ay)}`,
  );
  const ring = { pts, cum: cumulative(pts) };
  minimap.draw({ route: ring, progress: 40, turnAt: 60 });
  const [tx, ty] = minimap.toPx(70, 50);
  check("the next turn is ringed on the route", pixel(tx, ty) === hex(MAP_PALETTE.routeHalo), pixel(tx, ty));
  const drawnAt = minimap.lastDrawAt;
  minimap.draw({ route: ring, progress: 41 });
  const capped = minimap.lastDrawAt === drawnAt;
  const next = { pts, cum: cumulative(pts) };
  minimap.draw({ route: next, progress: 41 });
  check("drawing is capped, except for a new route", capped && minimap.lastRoute === next);
  minimap.setExpanded(false);
  minimap.minIntervalMs = 0;
  minimap.draw({ ego: { x: 50, y: 50, psi: 0 } });
  // (heading up, the car faces up the canvas: 20 px ahead is in the cone, 20 px behind is not)
  const [ex, ey] = [minimap.width / 2, minimap.height * 0.64];
  check(
    "a faint cone shows the car's heading on the driving map",
    pixel(ex, ey - 20) !== pixel(ex, ey + 20),
    `${pixel(ex, ey - 20)} ${pixel(ex, ey + 20)}`,
  );
  const nKey = new KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true });
  canvas.dispatchEvent(nKey);
  const byKey = minimap.northUp && north === true && nKey.defaultPrevented;
  canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "N", bubbles: true, cancelable: true }));
  check("N on the focused driving map switches north up and back", byKey && !minimap.northUp);
  minimap.setExpanded(true);
  minimap.describe(minimap.toPx(80, 52));
  check(
    "the full map's readout says how far the spot is from the car",
    hoverLabel.textContent === "Destination near Main Street · 30 m away",
    hoverLabel.textContent,
  );
  minimap.setExpanded(false);
  minimap.dispose();
  // The keyboard marker reports where it moves, for the full map's readout.
  const keys = document.createElement("canvas");
  keys.width = keys.height = 100;
  const cursor = Object.assign(document.createElement("span"), { hidden: true });
  const moves = [];
  bindMapPicker(keys, cursor, {
    fromCar: () => [10, 10],
    onSelect: () => false,
    onMove: (x, y) => moves.push(`${x},${y}`),
  });
  keys.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
  check("the keyboard marker reports each position it moves to", moves.join(" ") === "10,10 16,10", moves.join(" "));
}
