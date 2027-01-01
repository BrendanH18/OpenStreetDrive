// Browser checks for the third-thousand HUD work (area 09): display units, the Trip tab and directions,
// notices, saved places and the minimap pointer, the settings search and backup, the help filter, voice
// guidance, the manual driving aids and the display choices. The page markup runs in a detached root,
// as in k2-hud-ui-tests.js, so the live HUD is untouched.
// Run on /tests, or: await import('/tests/k3-hud-input-a11y-tests.js').then(m => m.runK3HudTests())
import { HudExtras } from "../js/ui/hud-extras.js";
import { Panel } from "../js/ui/panel.js";
import { Voice } from "../js/ui/voice.js";
import { captureDownloads } from "./lab-fixtures.js";
import { memoryStorage, tick } from "./storage-fixtures.js";
import {
  captureCopy,
  change,
  localListeners,
  overrideProperty,
  pressKey,
  withPhotoFixture,
  withTestHud,
} from "./ui-tests.js";

async function download(action) {
  const { files, clicks } = captureDownloads(action);
  return { name: clicks.length === 1 ? clicks[0].download : "", text: (await files[0]?.text()) ?? "" };
}

export async function runK3HudTests() {
  const results = [];
  const check = (name, ok, detail = "") => results.push({ name: `K3 HUD: ${name}`, ok: !!ok, detail });
  try {
    await withTestHud((fixture) => runChecks(check, fixture));
  } catch (error) {
    check("the checks ran to the end", false, String(error?.stack || error));
  }
  return results;
}

async function runChecks(check, { root, storage, layout, hud, $ }) {
  const htmlRoot = document.documentElement;
  const stored = (key) => storage.getItem(`jev-fsd-ui-${key}`);
  const checkVisible = (name, element, pattern) =>
    check(name, !element.hidden && pattern.test(element.textContent), element.textContent);
  const checkCopy = async (id, description, pattern) => {
    const button = $(id);
    const copy = () => button.click();
    const text = await captureCopy(copy);
    const copied = pattern.test(text) && button.textContent === "Copied";
    const blocked = await captureCopy(copy, true);
    check(description, copied && blocked === text && button.textContent === "Blocked", text);
  };
  // Stand-ins for the parts of the app the extras talk to.
  const spoken = [];
  const synth = {
    pending: false,
    speak: (line) => spoken.push(line.text),
    cancel: () => {},
    getVoices: () => [{ name: "Zoe", lang: "en-CA" }],
  };
  class Utterance {
    constructor(text) {
      this.text = text;
    }
  }
  const voice = new Voice({ synth, Utterance });
  const said = [];
  const announcer = { say: (text, options) => said.push([text, options]) };
  const captions = [];
  const input = {
    actions: {},
    assist: null,
    rawThrottle: 0,
    throttle: 0,
    onDevice: null,
    setAssist(assist) {
      this.assist = assist;
    },
  };
  const minimap = {
    expanded: false,
    collapsed: false,
    northUp: false,
    followSpan: 175,
    zoomed: [],
    zoomBy(step) {
      this.zoomed.push(step);
      this.followSpan = step < 0 ? 90 : 350;
    },
    setExpanded(on) {
      this.expanded = on;
    },
  };
  const destinations = [];
  let pauses = 0;
  const events = new EventTarget();
  const makeExtras = (options) => localListeners(events, () => new HudExtras(options));
  const extras = makeExtras({
    root,
    hud,
    input,
    audio: {
      enabled: true,
      chimes: 0,
      turnChime() {
        this.chimes++;
      },
      setVoiceDuck() {},
    },
    minimap,
    map: { edges: new Map() },
    mapKey: "test-map",
    worldName: () => "Test Town",
    setDestination: (point) => destinations.push(point),
    togglePause: () => pauses++,
    announcer,
    captions: { show: (id, text) => captions.push([id, text]) },
    search: "",
    storage,
    voice,
  });

  const base = {
    ego: { x: 0, y: 0, v: 10, psi: 0 },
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
  const update = (patch) => {
    hud.lastUpdate = -Infinity;
    t += 1000;
    hud.update({ ...base, ...patch }, t);
  };
  const frame = (patch = {}, ticks = 1) => {
    const s = { ...base, dt: 1 / 60, clockHour: 15.5, ...patch };
    for (let i = 0; !s.paused && !s.reviewing && i < ticks; i++)
      extras.sampleTrip({ ego: s.ego, _road: s.road, violations: s.violations }, 1 / 60, s.autopilot);
    extras.frame(s);
  };

  const drive = { ego: { ...base.ego, v: 12 }, autopilot: true, violations: { collisions: 1 } };
  for (const [ticks, dt] of [
    [5, 0.25],
    [1, 1 / 60],
  ]) {
    frame(drive, 0);
    for (let i = 0; i < 5; i += ticks) frame({ ...drive, dt }, ticks);
    frame(drive, 0);
    const { trip, incidents, odometer } = extras;
    odometer.flush();
    check(
      `five physics steps at ${ticks} per frame add exactly one metre, including empty frames`,
      trip.distance === 1 &&
        trip.autoDistance === 1 &&
        Math.abs(trip.time - 5 / 60) < 1e-9 &&
        incidents.distance === 1 &&
        incidents.lastAt === 0.2 &&
        odometer.total === 1 &&
        stored("odometer-m") === "1",
    );
    extras.newDrive();
    odometer.reset();
  }

  // Units
  const speed = $("speed");
  const limit = $("limit");
  const units = $("speed-units");
  const moving = { ego: { v: 13.89, psi: 0 } };
  update(moving);
  const kmh = speed.textContent;
  change(units, "mph");
  update(moving);
  const speedLabel = root.querySelector("#speed-readout small").textContent;
  check(
    "the cluster reads in mph when chosen, and names the unit",
    kmh === "50" && speed.textContent === "31" && speedLabel.trim().toLowerCase() === "mph",
    `${kmh} / ${speed.textContent} / ${speedLabel}`,
  );
  check("the limit sign reads in mph, rounded to 5", limit.textContent === "30", limit.textContent);
  update({ autopilot: true, target: 13.89 });
  check("the set speed reads in mph", $("set-speed").textContent === "SET 30", $("set-speed").textContent);
  const nav = { next_turn: "left", turn_in_m: 150, remaining_m: 3218.7, turn_street: "Yew Street" };
  const guidance = { nav, hasRoute: true, clockHour: 15.5, routeLength: 4000 };
  update(guidance);
  const navText = root.querySelector("#guide").textContent;
  check("guidance distances read in feet and miles", /500 ft/.test(navText) && /2\.0 mi/.test(navText), navText);
  check("the unit choice is remembered", JSON.parse(stored("speed-units")) === "mph");
  change($("clock-style"), "12");
  update(guidance);
  const card = root.querySelector(".nav-card");
  check("the arrival time follows the 12-hour clock", /^Arrive about \d{1,2}:\d{2} pm$/.test(card.title), card.title);
  change($("clock-style"), "24");
  change(units, "kmh");
  update(moving);
  check("switching back to km/h restores the cluster", speed.textContent === "50" && limit.textContent === "50");

  // Guidance
  update({ nav: null, hasRoute: true });
  check(
    "losing the route shows Off route on the card",
    card.classList.contains("off-route") && /off route/i.test(card.textContent),
    card.textContent,
  );
  update({ nav: { next_turn: "none", remaining_m: 120 }, hasRoute: true });
  check(
    "the last stretch says the destination is ahead",
    /destination ahead/i.test(card.textContent) && !card.classList.contains("off-route"),
    card.textContent,
  );
  update({ nav: null, hasRoute: false });

  // Notices
  hud.expireBadge(true);
  hud.badgeQueue = [];
  hud.incident("RAN A RED LIGHT");
  const badge = hud.el.badge;
  check(
    "a notice in capitals reads in sentence case, on screen and to screen readers",
    badge.textContent === "Ran a red light" && !badge.querySelector("[aria-hidden], .sr-only"),
    badge.innerHTML,
  );
  hud.badge("Weather: rain");
  hud.badge("Lane ends");
  check(
    "the notice counts those waiting behind it",
    badge.dataset.waiting === "+2" && badge.textContent === "Ran a red light",
    badge.textContent,
  );
  hud.expireBadge(true);
  hud.expireBadge(true);
  hud.expireBadge(true);
  const hiddenBefore = badge.hidden;
  input.actions.lastNotice();
  check("Y shows the last notice again", hiddenBefore && !badge.hidden, badge.textContent);
  hud.expireBadge(true);
  change($("notice-time"), "hold");
  hud.badge("Autopilot on");
  await tick(30);
  check(
    "the notice time is remembered, and Hold keeps a notice until dismissed",
    JSON.parse(stored("notice-time")) === "hold" && !badge.hidden && hud.badgeHold > 1e8,
  );
  hud.expireBadge(true);
  change($("notice-time"), "standard");
  change($("notice-position"), "top");
  check("the notice place sets where notices show", $("hud").dataset.noticePlace === "top");
  change($("notice-position"), "auto");

  // The last driving incident is independent of the notice log.
  const showTab = (insightsTab) => layout.set({ insights: true, insightsTab });
  const redLights = (red_lights_run, frames = 1) => {
    for (let i = 0; i < frames; i++) frame({ violations: { red_lights_run } });
  };
  showTab("incidents");
  redLights(1);
  const last = $("last-incident");
  checkVisible("the Incidents tab names the last incident", last, /^Last: Ran a red light/);
  hud.newDrive();
  extras.newDrive();
  let seconds = 10;
  hud.noticeTime = () => seconds;
  hud.badge("CONTROLLER DISCONNECTED", "alert");
  frame();
  check("a device warning on a fresh drive is no driving incident", last.hidden && hud.lastIncident === null);
  const clearLog = $("notice-log-clear");
  clearLog.click();
  hud.incident("COLLISION");
  seconds += 4;
  hud.badge("CONTROLLER DISCONNECTED", "alert");
  const crash = { violations: { collisions: 1 } };
  frame(crash);
  check(
    "a later device warning leaves the collision and its age",
    !last.hidden && last.textContent === "Last: Collision · 0:04 ago",
    last.textContent,
  );

  showTab("log");
  const summary = $("notice-log-summary");
  check("the log counts notices and alerts", summary.textContent === "2 notices · 2 alerts", summary.textContent);
  change($("notice-log-filter"), "collision");
  showTab("trip");
  showTab("log");
  const visible = [...$("notice-log").children].filter((row) => !row.hidden);
  const save = $("notice-log-save");
  check(
    "the filtered log agrees with its summary and Save immediately on return",
    visible.length === 1 &&
      visible[0].querySelector("span")?.textContent === "Collision" &&
      summary.textContent === "1 of 2 shown" &&
      !save.disabled,
    summary.textContent,
  );
  const log = await download(() => save.click());
  check(
    "Save downloads only the filtered row in a dated text file",
    /^notices-test-town-\d{8}-\d{4}\.txt$/.test(log.name) &&
      log.text === "Notices · Test Town\n0:10\talert\tCollision\n",
    log.name,
  );
  clearLog.click();
  seconds++;
  showTab("incidents");
  frame(crash);
  check(
    "clearing the log keeps the last incident and its clock",
    save.disabled && !last.hidden && last.textContent === "Last: Collision · 0:05 ago",
  );
  hud.newDrive();
  extras.newDrive();

  // Trip tab
  showTab("trip");
  redLights(1, 600);
  const tripValue = (key) => root.querySelector(`[data-trip="${key}"]`)?.textContent;
  const distance = tripValue("distance");
  const time = tripValue("time");
  check("Trip shows distance and time driven", distance === "0.10 km" && time === "0:10", `${distance} ${time}`);
  check(
    "the Trip tab shows the average and the top speed",
    tripValue("average") === "36 km/h" && tripValue("top") === "36 km/h",
  );
  const reading = $("trip-odometer").textContent;
  check("the odometer counts the same road", reading === "0.10 km", reading);
  await checkCopy("trip-copy", "Copy takes the trip as text", /^Trip · Test Town\nDistance: 0\.10 km/);
  showTab("incidents");
  redLights(1);
  redLights(1, 1200);
  const rate = $("incident-rate");
  const streak = $("clean-streak");
  checkVisible("the incident rate shows after 200 m", rate, /incidents per km/);
  checkVisible("the clean streak counts the road since the last incident", streak, /^Clean for /);
  showTab("trip");
  redLights(2);
  redLights(2, 600);
  showTab("incidents");
  redLights(2);
  const sinceIncident = /^Clean for 100 m since/;
  checkVisible("the streak starts at the incident even on another tab", streak, sinceIncident);
  const rateBefore = rate.textContent;
  showTab("trip");
  $("trip-reset").click();
  const resetDistance = tripValue("distance");
  check("Reset starts the trip again", ["0.00 km", "0 m"].includes(resetDistance), resetDistance);
  showTab("incidents");
  redLights(2);
  check(
    "a trip Reset leaves the incident rate and the clean streak alone",
    rate.textContent === rateBefore && sinceIncident.test(streak.textContent),
    `${rateBefore} ${rate.textContent} ${streak.textContent}`,
  );
  showTab("trip");

  // Directions
  const route = {
    length: 1200,
    turns: [
      { dir: "left", at_m: 240, street: "Yew Street" },
      { dir: "right", at_m: 900 },
    ],
  };
  said.length = 0;
  frame({ route, nav: { next_turn: "left", turn_in_m: 240, remaining_m: 1200 } });
  const list = $("directions-list");
  const routeSummary = $("directions-summary");
  const steps = [...list.children];
  check(
    "the Trip tab lists the route's turns and the arrival",
    steps.length === 3 && /Turn left onto Yew Street/.test(steps[0].textContent) && /Arrive/.test(steps[2].textContent),
    list.textContent,
  );
  check("the step in hand is marked", steps[0].getAttribute("aria-current") === "step");
  const secondTurn = { route, nav: { next_turn: "right", turn_in_m: 400, remaining_m: 700 } };
  frame(secondTurn);
  check(
    "a passed step is struck through and the next is in hand",
    steps[0].classList.contains("done") && steps[1].getAttribute("aria-current") === "step",
  );
  check(
    "the route summary gives the length, turns and time",
    /^1\.2 km · 2 turns · about \d+ min$/.test(routeSummary.textContent),
    routeSummary.textContent,
  );
  check(
    "a new route is announced once",
    said.filter(([text]) => /^Route set: 1\.2 km, 2 turns/.test(text)).length === 1,
    JSON.stringify(said),
  );
  for (const [unit, length, leg] of [
    ["mph", "0.7 mi", "0.1 mi"],
    ["kmh", "1.2 km", "240 m"],
  ]) {
    change(units, unit);
    frame(secondTurn);
    const heading = routeSummary.textContent;
    const firstLeg = list.querySelector("li b")?.textContent;
    check(
      `switching to ${unit} refreshes both distances without repeating the route announcement`,
      heading.startsWith(`${length} · 2 turns · `) &&
        firstLeg === leg &&
        said.filter(([text]) => /^Route set/.test(text)).length === 1,
      `${heading} / ${firstLeg}`,
    );
  }
  await checkCopy(
    "directions-copy",
    "Copy takes the directions as numbered lines",
    /\n1\. In 240 m, turn left onto Yew Street\n/,
  );

  // Minimap and places
  const at = (x, car = 0) => frame({ destination: x === null ? null : [x, 0], ego: { ...base.ego, x: car } });
  at(1000);
  const pointer = $("map-pointer");
  check(
    "a destination outside the map gets a pointer with its distance",
    !pointer.hidden && pointer.lastElementChild.textContent === "1.0 km" && Number.parseFloat(pointer.style.top) === 8,
    `${pointer.hidden} ${pointer.textContent} ${pointer.style.top}`,
  );
  at(20);
  check("a destination in view has no pointer", pointer.hidden);
  const zoomIn = $("map-zoom-in");
  zoomIn.click();
  at(20);
  check(
    "the zoom buttons zoom the map and switch off at the end",
    minimap.zoomed[0] === -1 && zoomIn.disabled && !$("map-zoom-out").disabled,
  );
  minimap.expanded = true;
  at(20);
  const placeBox = $("map-places");
  const placeList = $("map-places-list");
  const places = placeList.getElementsByTagName("button"); // Live as pins and recents change.
  check(
    "the full map lists recent destinations with their distance",
    !placeBox.hidden && places.length === 2 && / · 20 m$/.test(places[0].textContent),
    placeList.textContent,
  );
  // Connect only the focus checks. Keep the fixture's IDs and keys separate from the live drive.
  const mount = document.createElement("div");
  mount.style.cssText = "position:fixed;left:-200vw;top:0;width:900px;height:100px;overflow:hidden";
  const opener = document.createElement("button");
  const scope = document.createElement("div").attachShadow({ mode: "open" });
  mount.append(opener, scope.host);
  scope.append(root);
  document.body.append(mount);
  try {
    hud.show();
    const pin = $("map-places-pin");
    const clear = $("map-places-clear");
    pin.click();
    at(20, -81);
    const saved = places[0];
    check(
      "a destination can be saved, and saved places come first",
      pin.getAttribute("aria-pressed") === "true" &&
        saved.dataset.pinned === "true" &&
        saved.textContent.endsWith(" · 100 m"),
    );
    saved.focus();
    at(20, -74);
    check(
      "a distance update keeps the same focused place button",
      scope.activeElement === saved && places[0] === saved && saved.textContent.endsWith(" · 94 m"),
    );
    const choose = (kind, button, expected) => {
      button.click();
      const actual = JSON.stringify(destinations);
      check(`the ${kind} place routes and closes the map`, actual === expected && !minimap.expanded, actual);
      minimap.expanded = true;
    };
    choose("saved", saved, "[[20,0]]");
    choose("recent", places[1], "[[20,0],[1000,0]]");
    at(20);
    const clearRecent = (destination, target) => {
      clear.focus();
      const focused = scope.activeElement === clear;
      clear.click();
      at(destination);
      return focused && scope.activeElement === target;
    };
    check(
      "Clear keeps saved places and focuses the current destination's pin",
      clearRecent(20, pin) && places.length === 1 && places[0].dataset.pinned === "true",
    );
    pin.click();
    at(100);
    at(null);
    check(
      "without a destination Clear hides Places and focuses the map",
      clearRecent(null, $("minimap")) && placeBox.hidden,
    );
    at(null);

    const search = $("settings-search");
    const matches = $("settings-search-results");
    hud.toggleSettings(true);
    for (const dismiss of ["Escape", "selection"]) {
      hud.selectSettingsTab("world");
      search.focus();
      change(search, "mph");
      const found = matches.querySelector("button");
      if (dismiss === "Escape") {
        check(
          "the settings search finds speed units by mph",
          !matches.hidden && /^speed units/i.test(found?.textContent),
        );
        check("Escape clears the query in place", pressKey(search, "Escape") && scope.activeElement === search);
      } else {
        found?.click();
        check(
          "choosing a result opens its tab and marks the setting",
          !root.querySelector('[data-settings-panel="display"]').hidden &&
            units.closest("label").classList.contains("setting-found"),
        );
        hud.selectSettingsTab("world");
        search.focus();
      }
      check(
        `Enter cannot revive a settings result after ${dismiss}`,
        search.value === "" &&
          matches.hidden &&
          !matches.childElementCount &&
          !pressKey(search, "Enter") &&
          hud.sheet.tab === "world" &&
          scope.activeElement === search,
      );
    }
    change(search, "zzzz");
    check("a search with no match says so", /No setting matches/.test(matches.textContent));
    change(search, "");
    hud.toggleSettings(false);

    const help = $("keys-help");
    const filter = $("keys-filter");
    opener.focus();
    hud.toggleKeys(true);
    filter.focus();
    change(filter, "cruise");
    const helpRows = [...help.querySelectorAll("dt")].filter((row) => !row.hidden);
    check(
      "the help filter keeps the matching keys",
      helpRows.length >= 1 &&
        helpRows.length <= 3 &&
        helpRows.every((row) => /cruise/i.test(`${row.textContent} ${row.nextElementSibling.textContent}`)),
      String(helpRows.length),
    );
    change(filter, "zzzz");
    check("a help filter with no match says so", !$("keys-no-match").hidden);
    check(
      "the first Escape reveals all shortcuts and keeps focus in the filter",
      pressKey(filter, "Escape") &&
        !filter.value &&
        !help.hidden &&
        scope.activeElement === filter &&
        $("keys-no-match").hidden &&
        [...help.querySelectorAll("dt")].every((row) => !row.hidden),
    );
    check(
      "the next Escape closes Keys and restores its opener",
      pressKey(filter, "Escape") && help.hidden && document.activeElement === opener,
    );
  } finally {
    root.remove();
    mount.remove();
  }

  // Select Backup before the storage snapshot. Changing a hidden file input also saves its tab.
  hud.selectSettingsTab("backup");
  const exported = await download(() => $("prefs-export").click());
  const backup = JSON.parse(exported.text || "{}");
  check(
    "Export saves every choice as one file",
    exported.name === "jev-fsd-settings.json" &&
      backup.kind === "jev-fsd-preferences" &&
      backup.version === 1 &&
      backup.preferences["speed-units"] === "kmh" &&
      !("places" in backup.preferences) &&
      !("odometer-m" in backup.preferences),
    exported.text.slice(0, 200),
  );
  const valid = { kind: "jev-fsd-preferences", version: 1, preferences: { "speed-units": "mph", "BAD NAME": 1 } };
  let reloads = 0;
  extras.reload = () => reloads++;
  const message = extras.importBackup(JSON.stringify(valid));
  check(
    "Import restores a backup and skips what is not a setting",
    message === "Imported 1 choice, skipped 1. Reloading…" &&
      reloads === 1 &&
      JSON.parse(stored("speed-units")) === "mph",
    message,
  );
  const reset = $("prefs-reset");
  reset.click();
  const armed = reset.textContent;
  const kept = storage.map.size;
  reset.click();
  check(
    "Reset all settings asks twice, then forgets every choice",
    armed === "Select again to reset" && kept > 2 && reloads === 2 && !stored("speed-units"),
    `${armed} ${kept}`,
  );
  check("a reset keeps the saved places", storage.map.has("jev-fsd-ui-places"), [...storage.map.keys()].join(" "));

  // Voice
  change($("voice-guidance"), true);
  spoken.length = 0;
  captions.length = 0;
  const turn = (turnIn) => ({
    next_turn: "left",
    turn_in_m: turnIn,
    remaining_m: 600 + turnIn,
    turn_street: "Yew Street",
  });
  frame({ nav: turn(200) });
  frame({ nav: turn(190) });
  frame({ nav: turn(20) });
  check(
    "voice guidance says a turn ahead of time and again when near",
    spoken.length === 2 &&
      spoken[0] === "In 200 metres, turn left onto Yew Street" &&
      spoken[1] === "Turn left onto Yew Street",
    JSON.stringify(spoken),
  );
  check(
    "what the voice says is captioned",
    captions.some(([id, text]) => id === "voice" && text === "Voice: Turn left onto Yew Street"),
  );
  change($("voice-volume"), "50");
  change($("voice-rate"), "slow");
  check(
    "the voice's volume and rate follow their settings",
    voice.volume === 0.5 && voice.rate === 0.85 && $("voice-volume-value").textContent === "50%",
  );
  spoken.length = 0;
  frame({ nav: { next_turn: "none", remaining_m: 900 } });
  input.actions.tripStatus();
  check(
    "U reads out the distance and time left, by voice too",
    /^900 m left, about \d+ min, arriving 15:3\d\.$/.test(spoken.at(-1) ?? "") && said.at(-1)[1]?.force === true,
    JSON.stringify(spoken),
  );
  const near = (length) => ({ route: { length, turns: [] }, nav: { next_turn: "none", remaining_m: length } });
  const short = near(80);
  const calls = () => spoken.filter((line) => line === "Your destination is ahead.").length;
  frame(short);
  const firstCall = calls();
  frame({ route: short.route, nav: null });
  change(units, "mph");
  frame(short);
  check("losing projection and changing units keep one destination cue", firstCall === 1 && calls() === 1);
  frame({ route: null });
  change(units, "kmh");
  const another = near(70);
  frame(another);
  frame(another);
  check("a different short route gets one fresh destination cue", calls() === 2, JSON.stringify(spoken));
  change($("voice-alerts"), true);
  spoken.length = 0;
  captions.length = 0;
  hud.badge("COLLISION", "alert");
  hud.badge("RAN A STOP SIGN", "alert");
  hud.repeatLast();
  hud.badge("Weather: rain");
  const ordered = () =>
    spoken.join("|") === "Collision|Ran a stop sign" &&
    captions.length === 2 &&
    captions.every(([id, text], i) => id === "voice" && text === `Voice: ${spoken[i]}`);
  check("both alerts are spoken and captioned in order before the next frame", ordered(), JSON.stringify(spoken));
  frame();
  hud.repeatLast();
  change($("voice-alerts"), false);
  hud.badge("RAN A RED LIGHT", "alert");
  frame();
  check("frames, replay and disabled alerts add no speech or captions", ordered(), JSON.stringify(spoken));
  hud.newDrive();
  spoken.length = 0;
  $("voice-test").click();
  check("Test speaks a sample line", spoken.length === 1 && /^In 200 metres, turn left/.test(spoken[0]));
  change($("voice-guidance"), false);
  spoken.length = 0;
  frame({ nav: turn(300) });
  frame({ nav: turn(30) });
  check("with voice guidance off nothing is spoken", spoken.length === 0);

  // Driving aids
  const audio = extras.audio;
  change($("turn-chime"), true);
  extras.chime({ next_turn: "right", turn_in_m: 110, remaining_m: 2010 }, 10, false);
  frame({ nav: { next_turn: "right", turn_in_m: 100, remaining_m: 2000 } });
  frame({ nav: { next_turn: "right", turn_in_m: 90, remaining_m: 1990 } });
  check(
    "the turn chime sounds once as a turn comes within reach",
    audio.chimes === 1 && captions.some(([id]) => id === "turn-chime"),
    String(audio.chimes),
  );
  change($("turn-chime"), false);
  check("with no aid on the input has no assist", input.assist === null);
  change($("speed-limiter"), true);
  input.rawThrottle = 1;
  input.throttle = 0.2;
  frame({ ego: { ...base.ego, v: 14 } });
  check(
    "the speed limiter sets the assist and lights its lamp while it eases the accelerator",
    input.assist === extras.assists && !$("limiter-lamp").hidden,
  );
  input.throttle = 1;
  frame();
  check("the lamp goes out when the limiter is not holding back", $("limiter-lamp").hidden);
  change($("speed-limiter"), false);
  change($("speed-steer"), true);
  check("gentler steering at speed sets the assist", input.assist === extras.assists);
  frame({ ego: { ...base.ego, v: 25 } });
  check("at speed the assist turns the wheel less", Math.abs(extras.assists.steer(1) - 0.45) < 1e-9);
  change($("speed-steer"), false);
  check("switching the aids off clears the assist", input.assist === null);
  hud.expireBadge(true);
  frame();
  input.actions.cruise();
  frame();
  const cruise = $("cruise-speed");
  check(
    "N sets cruise control at the car's speed and shows it in the cluster",
    extras.assists.cruise.active &&
      !cruise.hidden &&
      cruise.textContent === "CRUISE 36" &&
      input.assist === extras.assists,
    cruise.textContent,
  );
  input.actions.cruiseFaster();
  frame();
  check("9 raises the set speed by 5 km/h", cruise.textContent === "CRUISE 41", cruise.textContent);
  input.actions.cruiseSlower();
  input.actions.cruiseSlower();
  frame();
  check("7 lowers it", cruise.textContent === "CRUISE 31", cruise.textContent);
  frame({ autopilot: true });
  check(
    "the autopilot taking over ends cruise control",
    !extras.assists.cruise.active && cruise.hidden && input.assist === null,
  );
  hud.expireBadge(true);
  hud.badgeQueue = [];
  frame({ autopilot: true });
  input.actions.cruise();
  check(
    "cruise control is refused while the autopilot drives",
    !extras.assists.cruise.active && /drive by hand/.test(hud.el.badge.textContent),
    hud.el.badge.textContent,
  );
  hud.expireBadge(true);

  // Display choices
  const bars = $("input-bars");
  const showInputs = $("show-inputs");
  const checkBars = (description, steer, throttle, label) =>
    check(
      description,
      !bars.hidden &&
        $("input-steer").style.getPropertyValue("--steer") === steer &&
        $("input-throttle").style.getPropertyValue("--amount") === throttle &&
        bars.getAttribute("aria-label") === label,
      bars.getAttribute("aria-label"),
    );
  change(showInputs, true);
  frame({ controls: { steer: -0.5, throttle: 0.8, brake: 0 } });
  checkBars("the bars show steering and pedals", "-0.5", "80%", "Steering 50% left, accelerator 80%, brake 0%");
  const auto = { autopilot: true, controls: null };
  frame(auto);
  const hidden = bars.hidden;
  change(showInputs, false);
  change(showInputs, true);
  const reenabled = bars.hidden;
  frame(auto);
  check("the bars stay hidden on autopilot even when re-enabled", hidden && reenabled && bars.hidden);
  frame({ controls: { steer: 0, throttle: 0, brake: 0 } });
  checkBars("manual driving restores fresh input bars", "0", "0%", "Steering 0% centred, accelerator 0%, brake 0%");
  change(showInputs, false);
  change($("show-clock"), true);
  frame();
  const clock = $("cluster-clock");
  const cluster = $("cluster-extra");
  check(
    "the cluster clock shows the world's time",
    !clock.hidden && clock.textContent === "15:30" && !cluster.hidden,
    clock.textContent,
  );
  change($("show-fps"), true);
  extras.lastSlow = -Infinity;
  for (let i = 0; i < 30; i++) frame();
  const fps = $("cluster-fps").textContent;
  check("the frame rate shows when chosen", /^\d+ fps$/.test(fps), fps);
  change($("show-clock"), false);
  change($("show-fps"), false);
  check("the clock and frame rate hide together", cluster.hidden);
  const veil = $("pause-veil");
  const pauseDetail = $("pause-veil-detail");
  frame({ paused: true });
  check(
    "a drive by hand that is paused shows the paused card",
    !veil.hidden && /Press P or select Resume/.test(pauseDetail.textContent),
    pauseDetail.textContent,
  );
  $("pause-veil-resume").click();
  check("Resume on the card resumes the drive", pauses === 1);
  frame({ paused: true, autopilot: true });
  check("the paused card stays away while the autopilot drives", veil.hidden);
  change($("pause-veil-setting"), false);
  frame({ paused: true });
  check("the paused card can be switched off", veil.hidden);
  change($("pause-veil-setting"), true);
  change($("focus-pause"), true);
  frame();
  pauses = 0;
  events.dispatchEvent(new Event("blur"));
  frame({ paused: true });
  check(
    "a drive by hand pauses when the window loses focus, when chosen",
    pauses === 1 && /lost focus/.test(pauseDetail.textContent),
    `${pauses} ${pauseDetail.textContent}`,
  );
  change($("focus-pause"), false);
  frame();
  events.dispatchEvent(new Event("blur"));
  check("and not otherwise", pauses === 1);
  change($("large-targets"), true);
  change($("strong-focus"), true);
  check(
    "larger buttons and the stronger focus ring mark the page",
    document.body.classList.contains("large-targets") && document.body.classList.contains("strong-focus"),
  );
  change($("large-targets"), false);
  change($("strong-focus"), false);
  change($("hud-opacity"), "60");
  check(
    "the HUD opacity fades the driving panels",
    $("hud").style.getPropertyValue("--hud-opacity") === "0.6" && $("hud-opacity-value").textContent === "60%",
  );
  change($("hud-opacity"), "100");
  change($("caption-position"), "top");
  change($("caption-size"), "larger");
  check(
    "captions move to the top and grow when chosen",
    document.body.classList.contains("captions-top") && document.body.classList.contains("captions-larger"),
  );
  change($("caption-position"), "bottom");
  change($("caption-size"), "standard");
  input.actions.focusMode();
  const focused = $("hud").dataset.focus === "true" && $("focus-mode").getAttribute("aria-pressed") === "true";
  input.actions.focusMode();
  check(
    "F turns focus mode on and off",
    focused && $("hud").dataset.focus === "false" && JSON.parse(stored("focus-mode")) === false,
  );
  hud.expireBadge(true);
  input.onDevice("gamepad");
  check("the trip card names the device last driven with", $("last-device").textContent === "Driving with: Gamepad");
  await checkCopy(
    "copy-report",
    "Copy report takes the place, the car and the page",
    /^Drive: Test Town\nCar: x 0\.0 m.*\nPage: http/s,
  );
  input.actions.settings();
  const opened = !hud.el.settings.hidden;
  input.actions.settings();
  check("G opens and closes Settings", opened && hud.el.settings.hidden);

  // Daylight theme
  change($("hud-theme"), "daylight");
  hud.look.setHour(12);
  const day = htmlRoot.getAttribute("data-hud-theme");
  hud.look.setHour(22);
  check(
    "the daylight theme is light by day and dark at night",
    day === "light" && htmlRoot.getAttribute("data-hud-theme") === "dark",
    `${day} ${htmlRoot.getAttribute("data-hud-theme")}`,
  );
  change($("hud-theme"), "dark");

  // Garage
  const rows = $("vehicle-details-rows");
  check(
    "the garage lists the vehicle's dimensions and turning circle",
    rows.children.length >= 8 && /Turning circle/.test(rows.textContent) && /Length\d\.\d\d m/.test(rows.textContent),
    rows.textContent,
  );
  const clicked = [];
  for (const button of root.querySelectorAll(".paint-option, .vehicle-option"))
    button.addEventListener("click", () => clicked.push([button.className, button.getAttribute("aria-pressed")]));
  $("garage-random").click();
  check(
    "Surprise me picks another paint and another vehicle",
    clicked.length === 2 &&
      clicked[0][0].includes("paint-option") &&
      clicked[1][0].includes("vehicle-option") &&
      clicked.every(([, pressed]) => pressed !== "true"),
    JSON.stringify(clicked),
  );

  // Pilot tab
  showTab("pilot");
  hud.latencies = [120, 180, 150, 400, 220, 210];
  frame({ totals: { decisions: 40, tokens: 1000 }, violations: { fallbacks: 2 } });
  check(
    "the Pilot tab draws the latency trend and its totals",
    !$("latency-trend").hidden &&
      $("latency-spark").querySelector("polyline").getAttribute("points").split(" ").length === 6 &&
      $("latency-range").textContent === "120 ms to 400 ms" &&
      /5% fallbacks · 40 decisions/.test($("pilot-totals").textContent),
    `${$("latency-range").textContent} | ${$("pilot-totals").textContent}`,
  );

  // The rest of the display choices and tools
  for (let i = 0; i < 120; i++) frame();
  frame({ paused: true });
  check(
    "the paused card sums up the trip so far",
    /^[\d.]+ k?m in \d+:\d\d so far\. /.test(pauseDetail.textContent),
    pauseDetail.textContent,
  );
  frame();
  const voices = $("voice-name").options;
  check("the voice list offers the browser's voices", voices.length === 2 && voices[1].value === "Zoe");
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  let count = 0;
  const request = (kind) => {
    if (kind !== "screen") throw Error("Only screen wake locks are supported");
    return (++count === 1 ? first : second).promise;
  };
  const restoreWake = overrideProperty(navigator, "wakeLock", { value: { request } });
  try {
    let released = 0;
    const active = {
      async release() {
        released++;
      },
    };
    const toggle = (on) => change($("keep-awake"), on);
    localListeners(events, () => toggle(true));
    const earlier = extras.setKeepAwake(true);
    toggle(false);
    toggle(true);
    const current = extras.setKeepAwake(true);
    second.resolve(active);
    await Promise.resolve();
    let staleReleased = false;
    first.resolve({
      release() {
        staleReleased = true;
      },
    });
    const [old, awake] = await Promise.all([earlier, current]);
    check(
      "A late wake lock releases only itself",
      !old &&
        awake &&
        count === 2 &&
        staleReleased &&
        !released &&
        extras.wakeLock === active &&
        stored("keep-awake") === "true",
    );
    toggle(false);
    await extras.setKeepAwake(false);
    check(
      "Disabling twice releases the active lock once",
      released === 1 && extras.wakeLock === null && stored("keep-awake") === "false",
    );
  } finally {
    restoreWake();
  }
  check(
    "the full screen button shows where the browser allows it",
    $("fullscreen-toggle").hidden === !document.fullscreenEnabled,
  );
  check(
    "the Share button shows where the browser can share",
    $("share-drive-link").hidden === (typeof navigator.share !== "function"),
  );
  const flagStorage = memoryStorage();
  const flagged = makeExtras({
    root,
    hud,
    storage: flagStorage,
    search: "?units=mph",
    voice: new Voice({ synth: null, Utterance: null }),
  });
  check(
    "a ?units=mph link sets the unit for the visit without saving it",
    flagged.units === "mph" && hud.units === "mph" && flagStorage.getItem("jev-fsd-ui-speed-units") === null,
  );
  hud.setUnits("kmh");

  await checkInspector(check);

  // Photo mode
  await withPhotoFixture(async (photo, _scene, photoEvents) => {
    check(
      "photo mode offers PNG, JPEG and WebP, three borders, a stamp corner and a caption",
      photo.formatSelect.options.length === 3 &&
        photo.frameSelect.options.length === 4 &&
        photo.cornerSelect.options.length === 4 &&
        !photo.captionInput.hasAttribute("maxlength"),
    );
    const original = photo.captionInput.value;
    photo.captionInput.value = "🚗".repeat(61);
    photo.captionInput.dispatchEvent(new Event("input"));
    check("photo mode keeps 60 whole emoji in a stamp", photo.captionInput.value === "🚗".repeat(60));
    photo.captionInput.value = original;
    photo.captionInput.dispatchEvent(new Event("input"));
    const canvas = photo.view.renderer.domElement;
    const resize = (width) => {
      canvas.width = width;
      canvas.height = 500;
      photoEvents.dispatchEvent(new Event("resize"));
      return photo.sizeNote.textContent;
    };
    const portrait = photo.sizeNote.textContent;
    const landscape = resize(1000);
    change(photo.frameSelect, "white");
    check(
      "the size note follows rotation and includes the selected border",
      portrait === "Saves 500 × 1000 px · 0.5 MP" &&
        landscape === "Saves 1000 × 500 px · 0.5 MP" &&
        photo.sizeNote.textContent === "Saves 1036 × 536 px · 0.6 MP",
      photo.sizeNote.textContent,
    );
    change(photo.frameSelect, "none");
    change(photo.scaleSelect, "2");
    check(
      "a resize across the 8192 pixel cap switches the 2× save back to screen size",
      resize(4096) === "Saves 8192 × 1000 px · 8.2 MP" && resize(4097) === "Saves 4097 × 500 px · 2 MP",
      photo.sizeNote.textContent,
    );
    canvas.width = 1;
    canvas.height = 1;
    const png = await new Promise((done) => canvas.toBlob(done));
    photo.addToGallery(png, "one.png");
    photo.addToGallery(png, "two.png");
    const thumbnails = photo.galleryEl.querySelectorAll("img");
    await Promise.all(Array.from(thumbnails, (image) => image.decode()));
    const two = thumbnails.length === 2 && photo.galleryEl.children.length === 2 && !photo.clearGallery.hidden;
    photo.galleryEl.querySelector(".photo-thumb-remove").click();
    await photo.galleryEl.querySelector("img").decode();
    const one = photo.galleryEl.children.length === 1 && photo.gallery[0].name === "one.png";
    photo.clearGallery.click();
    check(
      "a photo can be removed from the strip, and Clear photos empties it",
      two && one && photo.gallery.length === 0 && photo.galleryEl.hidden && photo.clearGallery.hidden,
    );
  });
}

async function checkInspector(check) {
  const badges = [];
  const panel = Object.assign(Object.create(Panel.prototype), {
    el: document.createElement("section"),
    body: document.createElement("div"),
    hud: { badge: (text) => badges.push(text) },
    pinned: true,
  });
  let none;
  const { clicks } = captureDownloads(() => {
    none = panel.downloadJson();
  });
  check(
    "an empty inspector explains why there is no download",
    none === false && !clicks.length && badges[0] === "No decision to download yet",
  );
  panel.tab = "state";
  panel.pinnedDecision = { state: { speed: 3 }, answers: {} };
  panel.dirty = true;
  panel.lastRender = -Infinity;
  panel.render();
  const file = await download(() => panel.downloadJson());
  check(
    "Download saves only the displayed state under its tab name",
    file.name === "jev-decision-state.json" &&
      JSON.stringify(JSON.parse(file.text)) === '{"speed":3}' &&
      badges.at(-1) === "Saved state JSON",
    file.name,
  );
}
