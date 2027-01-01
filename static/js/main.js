// Bootstrap: load the map, build the scene, wire the UI, run the loop.

import { actionButton, api, $, h } from "./common.js";
import { atOnce, breathe, inSlices, shown } from "./slices.js";
import { MapData } from "./map/mapdata.js";
import { Route } from "./map/route.js";
import { World } from "./sim/world.js";
import { actorTime, flashPhase } from "./render/actor-motion.js";
import { retireActor } from "./render/actor-resources.js";
import { SceneView, presetName } from "./render/scene.js";
import { tallRoofs } from "./render/camera-lens.js";
import {
  mountActorViews,
  mountFeatureScenery,
  mountFeatureViews,
  parkedActorSteps,
  replayActorPose,
} from "./render/feature-views.js";
import {
  FEATURE_SOUNDS,
  announceFeatureNotices,
  crosswalkVehicleName,
  featureEventBadge,
  featureManualArrival,
  featureSignalLamp,
  featureNeedsDay,
  featureNeedsWeekday,
  featureRouteOptions,
} from "./sim/features/index.js";
import { roadSteps } from "./render/roads.js";
import { lawnFieldLater } from "./render/lawn.js";
import { lampLights } from "./render/citylights.js";
import { batchBuildings, buildingSteps } from "./render/buildings.js";
import { farDetail } from "./render/far-detail.js";
import { DriveStage } from "./render/drive-stage.js";
import { chaseIndex } from "./render/street-fronts.js";
import { LotCars, yardInputs, yardSteps } from "./render/yards.js";
import { YardsAhead } from "./render/yards-ahead.js";
import { paintAhead, paintedSoon, paintsDone, shapesDone } from "./render/paint-ahead.js";
import { carsAhead } from "./render/car-geometry.js";
import { treesAhead } from "./render/tree-geometry.js";
import { buildTreeGround, buildTrees } from "./render/trees.js";
import { buildParks } from "./render/parks.js";
import { buildHarbour } from "./render/harbour.js";
import { buildStreetFurniture, streetFurniture } from "./render/furniture.js";
import { buildBridges } from "./render/bridges.js";
import { batchStaticMeshes, mergeInstancedChunks } from "./render/batching.js";
import { FrameStats, StartupStats } from "./render/frame-stats.js";
import { AdaptiveResolution, followsDevice, GOAL_FPS } from "./render/adaptive-resolution.js";
import { boxNotice } from "./sim/junction-box.js";
import { ZONE_NAMES, mapClock } from "./sim/speed-zones.js";
import { frontTo, looked, stoppedAt } from "./sim/crosswalk.js";
import {
  addHeadlights,
  createCarMesh,
  headlampLevel,
  lightHeadlamps,
  syncCarLights,
  wiperSweep,
} from "./render/cars.js";
import { FOLLOW_SPANS_M, Minimap } from "./render/minimap.js";
import { Overlays, highContrast } from "./render/overlays.js";
import { Hud } from "./ui/hud.js";
import { STREET_DONE, leaveLoading, placeLines } from "./ui/loading.js";
import { drawStreets, showDone } from "./ui/title-backdrop.js";
import { CHALLENGE_CUES } from "./ui/challenge-cues.js";
import {
  COMPACT_HUD,
  HUD_DEFAULTS,
  bindCompactHud,
  bindLayout,
  clusterInCar,
  createStore,
  holdUnderSheets,
  watchReplayDeck,
} from "./ui/hud-layout.js";
import { holdCovered } from "./ui/covered.js";
import { HudExtras } from "./ui/hud-extras.js";
import { Insights } from "./ui/insights.js";
import { Input, SHORTCUT_KEYS } from "./ui/input.js";
import { GamepadInput, connectMessage } from "./ui/gamepad.js";
import { DriveAssists } from "./ui/drive-assists.js";
import { navigate as navigateFocus } from "./ui/focus-nav.js";
import { TouchControls, touchWanted } from "./ui/touch.js";
import { bindSheets } from "./ui/sheet.js";
import { Panel } from "./ui/panel.js";
import { Autopilot } from "./brain/brain.js";
import { agentDefinitions, agentAvailable, createAgents, pillarOf } from "./brain/registry.js";
import { registerLlmAgents, checkLlmEndpoints, llmSummary, defaultLlmId, llmBrainFor } from "./brain/llm.js";
import {
  registerDecisionAgents,
  checkDecisionEndpoints,
  decisionSummary,
  defaultDecisionId,
  decisionBrainFor,
} from "./brain/decision.js";
import { ModelSetup, ModelMenu, KINDS } from "./ui/model-setup.js";
import { NpcFleet } from "./sim/npc.js";
import { stepWorld } from "./sim/step.js";
import { setupScenario } from "./bench/runner.js";
import { DriveMetrics, decidedByCounts } from "./bench/metrics.js";
import { challengeScoreInputs } from "./lab/score-inputs.js";
import { laterGroup, ProgramPrimer } from "./render/precompile.js";
import { WeatherView } from "./render/weather.js";
import { HeadlightBeams, syncBeamCones } from "./render/night-lights.js";
import { setWeather, weatherNamed } from "./sim/weather.js";
import { advanceNotice, approachPhase, pedPhase } from "./sim/signals.js";
import { atmosphereFor, lighting } from "./render/atmosphere.js";
import { buildSurroundings, tintSurroundings, inVancouver } from "./render/surroundings.js";
import { DriveScore, readHistory, saveDrive, SPEED_GRACE_MPS } from "./sim/drive-score.js";
import { DriveReport } from "./ui/drive-report.js";
import { Explorer } from "./ui/explorer.js";
import { ExplorerRoutePlan } from "./ui/explorer-route-plan.js";
import { keptRoute, startAt } from "./ui/trip-link.js";
import { buildStreetSigns } from "./render/signs.js";
import { DriveAudio } from "./ui/drive-audio.js";
import { Cockpit } from "./ui/cockpit.js";
import { ReplayStudio } from "./ui/replay-studio.js";
import { DriverSeat } from "./render/driver-seat.js";
import { routeCue, speedingLevel } from "./ui/guidance.js";
import { formatClockIn, limitIn, steadySpeed, unitLabel } from "./ui/units.js";
import { speedAt } from "./ui/clip-picture.js";
import { capturePose, interpolatePose } from "./sim/interpolate.js";
import { WorldClock, formatClock, parseHour, TIME_PRESETS, worldOptions } from "./sim/world-clock.js";
import { freeDriveOptions } from "./sim/free-drive.js";
import { VEHICLE_MODELS, PAINT_COLORS } from "./sim/vehicle-models.js";
import { OrbitControls } from "./ui/orbit-controls.js";
import { bindMapPicker } from "./ui/map-picker.js";
import { GaragePage } from "./ui/garage-page.js";
import { preference } from "./ui/preferences.js";
import { describeClock } from "./ui/readouts.js";
import { PAGE_PARAMS, driveKey, driveOnStreet, readDrive } from "./ui/drive-address.js";
import { ROUTE_TIMEOUT_MS, RouteRequest } from "./ui/route-request.js";
import { FirstDrive } from "./ui/first-drive.js";
import { PHOTO_KEYS, PhotoMode } from "./ui/photo-mode.js";
import { PhotoLens } from "./render/photo-lens.js";
import { challengeConfig } from "./lab/challenges.js";
import { practiceEligible, readRoadTests, roadTestRecord, savePractice, saveRoadTest } from "./lab/practice.js";
import { RoadTestObserver, examine } from "./lab/examiner.js";
import { ExaminerPrompt, RoadTestStart } from "./ui/road-test.js";
import { DriveRecorder } from "./lab/recorder.js";
import { reportIncidentTarget } from "./lab/playback.js";
import { momentScene, routeScene } from "./lab/key-moment.js";
import { momentPicture, pictureUrl, routePicture } from "./ui/moment-picture.js";
import { DriveLab } from "./ui/lab.js";
import { TitleView } from "./ui/title-view.js";
import { cityUrl } from "./ui/lab-title.js";
import { PerceptionView } from "./render/perception.js";
import { setupChallenge } from "./lab/evaluation.js";
import { buildBirds } from "./render/birds.js";
import { buildFlags } from "./render/flags.js";
import { buildChimneySmoke, tintChimneySmoke } from "./render/chimney-smoke.js";
import { homeLightSamples, homeLightSteps } from "./render/home-lights.js";
import { CITY_STYLES, buildCityIdentity } from "./render/city-identity.js";
import { buildSnapshot, drivenMetricSnapshot } from "./brain/sensors.js";
import { sampleCandidates, simulateAll } from "./brain/candidates.js";
import { mapFingerprint } from "./brain/recording.js";

const FIXED_DT = 1 / 60;
const FRAME_ROUNDOFF = 1e-9;
// `?check=1`, the device check: it drives this whatever else the address says. Its code is imported by a name
// the joined script does not follow (jev/bundle.py), so an ordinary visit never downloads it. A closed road
// would send the car off the check's route.
const CHECK_MODULE = "./ui/device-check.js";
const CHECK_DRIVE =
  "drive=rules&stats=1&map=kitsilano&seed=1&traffic=40&weather=dry&time=afternoon&clock=0&roadclosures=0";
const loadingPage = $("#loading");
const loadingText = $("#loading-text");

export async function boot() {
  let yards;
  try {
    await buildStreet(() => (yards = new YardsAhead()));
  } catch (error) {
    yards?.clear();
    shapesDone();
    throw error;
  }
}

async function buildStreet(startYards) {
  loadingText.textContent = "Checking simulator status…";
  let simulationError = null;
  let graphicsLost = false;
  const checkModule = new URLSearchParams(location.search).get("check") === "1" ? import(CHECK_MODULE) : null;
  checkModule?.catch(() => {}); // (awaited once the map is here)
  // The drive on the street, as its address has it: a challenge, a replay, a reference or a free drive. Another one
  // can take its place while the page stays open (changeDrive).
  let current, params, challenge, watch, showcase, garage, trip;
  const take = (next) => {
    current = next;
    ({ params, challenge, watch, showcase, garage, trip } = next);
  };
  take(readDrive(checkModule ? CHECK_DRIVE : location.search));
  let opened = false; // (the first picture is up)
  // Every entry of the browser's history says whose drive it is, so that Back and Forward can tell another drive
  // from a page of the menu (ui/lab.js), which keeps its own place in the same entries.
  let entries = 0;
  const newEntry = () => `${Math.round(performance.timeOrigin)}-${++entries}`;
  let entry = history.state?.drive ?? newEntry();
  const writeEntry = (how, state, address) => {
    try {
      history[`${how}State`]({ ...state, drive: entry }, "", address);
      return true;
    } catch {
      return false; // (a page that may not keep history opens every drive anew)
    }
  };
  writeEntry("replace", history.state);
  const enter = (address) => {
    entry = newEntry();
    // (as the browser does: a page opened again from its own address takes its own place)
    return writeEntry(address === location.href ? "replace" : "push", null, address);
  };
  window.addEventListener("popstate", (event) => {
    const to = event.state?.drive;
    if (!to) return void writeEntry("replace", event.state); // (a step within the page, as a skip link takes)
    if (to === entry) return;
    event.stopImmediatePropagation(); // (the menu follows once the drive is there)
    if (!opened || !onThisStreet(location.href)) return location.reload();
    entry = to;
    changeDrive(location.href, true);
  });
  let startup = params.get("stats") === "1" ? new StartupStats() : null;
  const { mapQuery } = current;
  const query = mapQuery ? `?bbox=${encodeURIComponent(mapQuery)}` : "";
  // (both at once: the second does not wait for the first; a failed status is the one to report)
  const packRequest = api(`/api/map${query}`);
  packRequest.catch(() => {});
  // (pictures that need no map are painted in a worker while it comes, in the order the street wants them, and then
  // the shapes of the trees and the cars made: render/paint-ahead.js)
  paintAhead();
  treesAhead(weatherNamed(challenge?.weather ?? watch?.weather ?? params.get("weather")) === "snow");
  carsAhead(garage.vehicle.id);
  const status = await api(`/api/status${query}`);
  if (!Array.isArray(status?.map?.bbox)) throw new Error("The simulator returned incomplete map settings.");
  startup?.endPhase("status");
  for (const [line, text] of Object.entries(placeLines(status.map))) $(`#loading-${line}`).textContent = text;
  loadingText.textContent = "Loading streets and traffic controls…";
  // The three pillars: Rules, decision models (Jev plus decision:<name>) and LLMs (llm:<name>).
  registerDecisionAgents(status.decision, { demo: !!status.demo });
  registerLlmAgents(status.llm);
  // A replacement route can start while the previous drive is still saving.
  // Keep each finish until both its practice result and history entry have been written.
  const finishing = new Map();
  async function navigateAfterFinish(url, linkClick) {
    const here = onThisStreet(url);
    if (linkClick) {
      if (!here && !finishing.size) return; // A native link can navigate normally.
      linkClick.preventDefault();
    }
    while (finishing.size) await Promise.allSettled(finishing.values());
    if (here) return changeDrive(new URL(url, location.href).href);
    location.assign(url);
  }

  // ---- Another drive on the same street
  // The street takes seconds to build and a drive a moment, so a drive on the street already open takes the place
  // of the one there and the page stays. It has its own address and its own place in the browser's history, and
  // begins as it would on a page of its own.
  let building = true; // (the street itself: until it is built, it is simply built for the drive last asked for)
  let held = false; // (the street stands still while a drive takes another's place)
  let wanted = null,
    changing = null;
  let uncover = null;
  const picture = new Promise((resolve) => {
    uncover = resolve;
  });
  const page = Object.fromEntries(PAGE_PARAMS.map((name) => [name, params.get(name)])); // (what it was opened with)
  let sameQuality = (next) => next.get("quality") === params.get("quality");
  const streets = new Set([mapQuery, ...(status.map.synthetic ? [] : [status.map.id])]);
  const onThisStreet = (url) =>
    // (start.js marks a page that could not open: nothing can open on it)
    simulationError || graphicsLost || loadingPage.dataset.failed !== undefined
      ? null
      : driveOnStreet(url, { path: location.origin + location.pathname, streets, page, quality: sameQuality });
  const leaveFor = (address, travelled) => (travelled ? location.reload() : location.assign(address));
  function changeDrive(address, travelled = false) {
    if (building) {
      menu?.quit();
      if (!enter(address)) return location.assign(address);
      return take(onThisStreet(address));
    }
    if (!opened) (lab ?? menu)?.quit(); // (the loading page says how far the street has got)
    wanted = { address, travelled };
    changing ??= changeDrives().finally(() => {
      changing = null;
    });
    return changing;
  }
  async function changeDrives() {
    await picture;
    while (wanted) {
      const { address, travelled } = wanted;
      wanted = null;
      try {
        const next = onThisStreet(address);
        if (!next || !(await openDrive(next, address, travelled))) return leaveFor(address, travelled);
      } catch (error) {
        console.error("The drive could not take the last one's place.", error);
        return leaveFor(address, travelled || address === location.href);
      }
    }
  }
  // (a drive's report, and anything else over the street, links to drives by their addresses)
  document.addEventListener("click", (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    const link = event.target.closest?.("a[href]:not([download])");
    if (!link || (link.target && link.target !== "_self") || link.getAttribute("href").startsWith("#")) return;
    navigateAfterFinish(link.href, event);
  });

  // A plain visit opens the Drive Lab's menu straight away, over the street being built behind it.
  const driveLab = () =>
    new DriveLab({
      city: { ...status.map, label: status.map.synthetic ? "Practice grid" : status.map.label },
      demo: !!status.demo,
      navigate: navigateAfterFinish,
      later: true,
    });
  const onTitle = () => !(challenge || watch || showcase || params.has("drive") || params.has("explore"));
  const menu = onTitle() ? driveLab() : null;
  if (menu) {
    menu.start();
    await shown();
  }
  // How far the street has got, for the page over it: the line across the top, and its streets lighting up.
  // `part` is how much of the piece after `name` is done.
  const progress = (name, part = 0) => {
    const reached = STREET_DONE[name] ?? 1;
    const next = Math.min(1, ...Object.values(STREET_DONE).filter((done) => done > reached));
    const done = reached + part * (next - reached);
    menu?.setProgress(done);
    showDone(loadingPage, done);
  };
  const pack = await packRequest;
  menu?.setMap(pack);
  progress("map");
  if (!Array.isArray(pack?.edges) || !pack.edges.length) throw new Error("The map contains no drivable streets.");
  // (behind the menu only once it has been closed early)
  const lightStreets = () => loadingPage.hidden || drawStreets($("#loading-streets"), pack);
  if (menu) menu.dialog.addEventListener("close", lightStreets, { once: true });
  else lightStreets();
  // (it arrives beside the map, so a check's startup is timed like any other)
  const check = checkModule && (await checkModule).deviceCheck(params);
  startup?.endPhase("map_load");
  loadingText.textContent = `Building ${pack.edges.length} road segments…`;
  await breathe();
  // (a worker plans the gardens and parking lots while the page builds the rest: render/yards-ahead.js)
  const yardsAhead = startYards();
  yardsAhead.send({ pack });
  const map = new MapData(pack);
  await breathe();
  let options, replay, hour, clock;
  const firstHour = () => replay?.hour ?? parseHour(params.get("time"));
  const settle = () => {
    options = worldOptions(params, status.npcs);
    replay = showcase ? showcase(map) : watch;
    hour = firstHour();
    clock = new WorldClock(hour, options.clockRate, challenge ? 0 : Number(params.get("weekday") || 0));
  };
  settle();
  // One layout store for the HUD's docked regions (ui/hud-layout.js); #hud carries its state for app.css.
  const layout = createStore(HUD_DEFAULTS);
  const hud = new Hud(document, { layout, navigate: navigateAfterFinish });
  bindLayout(hud.el.root, layout);
  holdCovered(hud.el.root, layout);
  $("#compact-credit").hidden = !!pack.synthetic;
  bindCompactHud(hud.el.root, layout);
  const insights = new Insights(document, layout);
  $("#current-city").textContent = pack.synthetic ? "Practice grid" : status.map.label;
  const nameTab = () => {
    document.title = `${challenge?.title || $("#current-city").textContent} · OpenStreetDrive`;
  };
  nameTab();
  // (a touch device starts on Low; a saved choice or a link that names a setting wins)
  const coarsePointer = window.matchMedia?.("(pointer: coarse)");
  const compactHud = window.matchMedia(COMPACT_HUD),
    forcedColors = window.matchMedia("(forced-colors: active)");
  const qualitySetting = preference("quality", coarsePointer?.matches ? "low" : "high", undefined, {
    legacy: true,
    valid: (value) => [...hud.el.quality.options].some((o) => o.value === value),
  });
  const quality = presetName(params.get("quality")) ?? qualitySetting.read();
  startup?.endPhase("map_setup");
  loadingText.textContent = "Starting 3D graphics…";
  await breathe();
  const canvas = $("#view");
  // (the light the drive opens in: one the car's eyes need not adapt to, and one sky to make reflections of)
  const openingWeather = weatherNamed(challenge?.weather ?? replay?.weather ?? params.get("weather"));
  const place = {
    latitude: pack.origin.lat,
    longitude: pack.origin.lon,
    utcOffset: status.map.utc_offset ?? -7,
  };
  let view;
  try {
    view = new SceneView(canvas, map.extent, { quality, atmosphere: atmosphereFor(hour, openingWeather, place) });
  } catch (error) {
    throw new Error("3D graphics could not start. Check that WebGL is enabled in your browser.", { cause: error });
  }
  sameQuality = (next) => (presetName(next.get("quality")) ?? qualitySetting.read()) === view.quality;
  // `?stats=1`: live frame rate, draw calls and triangles (render/frame-stats.js)
  const frameStats = startup ? new FrameStats(view.renderer, { view }) : null;
  // The pixel ratio steps down while frames run long (render/adaptive-resolution.js)
  const adaptive = new AdaptiveResolution(view, {
    goalMs: 1000 / GOAL_FPS[coarsePointer?.matches ? "mobile" : "desktop"],
  });
  const adaptiveSetting = preference("adaptive-resolution", true);
  const followDevice = () =>
    adaptive.setEnabled(
      followsDevice({
        link: params.get("adaptive"),
        setting: adaptiveSetting.read(),
        timed: !!frameStats,
        recorded: !!showcase,
        scripted: navigator.webdriver === true,
      }),
    );
  followDevice();
  startup?.endPhase("graphics");
  loadingText.textContent = "Building the neighbourhood…";
  const graphicsNotice = h(
    "div",
    { class: "simulation-error", role: "alert", hidden: true },
    h("strong", {}, "3D graphics disconnected"),
    h("p", {}, "The drive is paused. Reloading reconnects the graphics device and restarts the drive."),
    h(
      "button",
      {
        class: "chip-button",
        onkeydown: (event) => {
          // Focus can arrive here while the shutter or Play key is still down.
          if (event.key === "Enter" && event.repeat) event.preventDefault();
        },
        onclick: () => location.reload(),
      },
      "Reload graphics",
    ),
  );
  document.body.append(graphicsNotice);
  hud.setQuality(view.quality);
  // Each piece of the street lets the page handle input and draw before the next (slices.js), so the menu
  // and the loading page stay responsive.
  // (what draws the piece just finished is compiled while the next is built, for the lights the street will have)
  const lights = {
    point: lampLights(map),
    spot: headlampLevel(lighting.night.value, openingWeather !== "dry") > 0 ? 2 : 0,
  };
  const breatheAndCompile = () => {
    view.compileAhead(lights);
    return breathe();
  };
  const pause = (name) => {
    startup?.endSceneryPart(name);
    progress(name);
    return breatheAndCompile();
  };
  view.roofAt = tallRoofs(map.pack.buildings); // (the overhead view climbs over towers)
  const cityStyle = Object.hasOwn(CITY_STYLES, status.map.id) ? CITY_STYLES[status.map.id] : undefined;
  await pause("scene");
  const buildingSlabs = new Set();
  const buildings = await inSlices(
    buildingSteps(map, {
      slabs: buildingSlabs,
      houseColors: cityStyle?.houses,
      frontage: cityStyle?.frontage,
      trims: cityStyle?.trims,
      doors: cityStyle?.doors,
      look: cityStyle?.look,
      smallChunks: !!farDetail(view.quality),
    }),
    {
      pause(part) {
        if (part) progress("scene", part);
        return breathe();
      },
    },
  );
  await pause("buildings");
  // The yards keep clear of the buildings, their garden walks (which are read before the buildings are batched) and the
  // street furniture, which is placed once for both. While they are planned, the page builds what needs nothing of
  // them; the roads wait for the entrances to the parking lots, where they lower the curb.
  const furniture = streetFurniture(map);
  const yardPlan = yardInputs({ id: status.map.id, buildings, furniture });
  yardsAhead.send({ inputs: yardPlan });
  await pause("plans");
  // (one multi-draw per road surface and building material where the browser has multi-draw)
  view.addScenery(batchBuildings(buildings, buildingSlabs));
  view.addScenery(buildings.userData.roofSnow);
  view.addScenery(buildings.userData.nearTrim);
  await pause("walls");
  // (the plates and posts of every chunk share a draw per atlas page: they are a few triangles each)
  const signs = mergeInstancedChunks(
    buildStreetSigns(map, { anisotropy: view.renderer.capabilities.getMaxAnisotropy() }),
  );
  view.addScenery(signs);
  await pause("signs");
  // (bare trees or leafy ones first: the other season's are made if the weather changes)
  const trees = buildTrees(map, { winter: openingWeather === "snow" });
  view.addScenery(trees);
  await pause("trees");
  view.addScenery(buildTreeGround(map));
  await pause("ground");
  mountFeatureScenery(view, map);
  view.scene.add(buildParks(map));
  await pause("parks");
  view.addScenery(batchStaticMeshes(buildStreetFurniture(map, furniture)));
  view.scene.add(buildBridges(map));
  await pause("furniture");
  view.addScenery(buildSurroundings(map));
  await pause("surroundings");
  view.scene.add(buildHarbour(map, { sea: !inVancouver(pack.origin) }));
  view.scene.add(buildCityIdentity(map, status.map.id));
  await pause("shore");
  const chimneySmoke = buildChimneySmoke(buildings.userData.chimneys);
  view.scene.add(buildBirds(map, { gulls: !!cityStyle?.coast }), buildFlags(map), chimneySmoke);
  await pause("sky");
  const drawYards = async () => {
    // (the yards' atlas as the worker made it, its mip chain, or none, and the yards make their own)
    const atlas = await paintedSoon("yardAtlas");
    const front = await yardsAhead.part("front");
    return inSlices(yardSteps(map, { id: status.map.id, inputs: yardPlan, atlas, front }));
  };
  const entrances = await yardsAhead.part("entrances");
  // (without the worker the page plans them itself, and the yards have to come first)
  const planned = entrances ? null : await drawYards();
  const roads = await inSlices(
    roadSteps(map, {
      city: status.map.id,
      stopText: cityStyle?.stopText,
      entrances: entrances ?? planned.userData.entrances,
      lawnLater: true,
    }),
  );
  // (the lawns' field bakes in a worker while the rest of the street is built)
  const lawnField = lawnFieldLater(roads.lawnPlan);
  roads.lawnPlan = null; // (the worker has its copy, and lawnFieldLater keeps it until the field is in)
  view.addScenery(batchStaticMeshes(roads.group));
  await pause("roads");
  const yards = planned ?? (await drawYards());
  view.addScenery(yards);
  await pause("yards");
  view.backdrop.visible = inVancouver(pack.origin); // the North Shore mountains
  // (every picture the worker paints for a texture already made, the lawn's blades, is in it)
  await paintsDone();
  startup?.endPhase("scenery");
  let egoMesh = createCarMesh(parseInt(garage.paint, 16), "ego", garage.vehicle.id);
  view.vehicleCamera = egoMesh.userData.hoodCamera;
  view.vehicleHeight = garage.vehicle.height;
  addHeadlights(egoMesh);
  view.scene.add(egoMesh);
  const overlays = new Overlays(view.scene);
  const perception = new PerceptionView(view.scene);
  const recorder = new DriveRecorder();
  const start = new DriveRecorder(); // (one checkpoint: the drive as it begins, to begin it again from)
  let lab;
  let studio = null;
  let challengeModified = false;
  let examinerPrompt = null;
  let testStart = null; // (the card a road test waits on until you start it)
  let banner = null; // (what a challenge is about)
  let drive = null,
    driveBookmark = null,
    arrivalPending = false,
    driveReport;
  let decidedAtStart = null; // the autopilot's decision counts when the drive started (bench/metrics.js)
  const callbacks = {
    onDecision: (d) => {
      hud.recordDecision(d.meta);
      panel.set(d);
      overlays.setCandidates(d.candidates, d.chosenId);
    },
    onEvent: (ev) => {
      recorder.mark(world.t, ev.type);
      if (ev.type === "arrived") {
        arrivalPending = true;
        drive?.noteArrival(ev);
        hud.badge(
          ev.parked
            ? "PARKED"
            : ev.parked === false
              ? ev.stuck
                ? "ARRIVED · STUCK PARTWAY IN"
                : "ARRIVED · STOPPED IN LANE"
              : "ARRIVED",
          "stop",
          1500,
        );
        hud.setAutopilot(false);
        overlays.setRoute(null);
        overlays.setCandidates(null);
      } else if (ev.type === "safety") hud.badge("SAFETY BRAKE", "safety", 700);
      else if (ev.type === "fallback") hud.badge(`fallback: ${ev.error}`, "safety", 1800);
      else if (ev.type === "reroute") {
        hud.badge(`re-routed (${ev.count} options)`, "", 1000);
        overlays.setRoute(world.route);
      } else if (ev.type === "deadlock") hud.badge("DEADLOCK: creeping", "safety", 1200);
      else if (ev.type === "error") hud.badge(ev.error, "safety", 1500);
    },
  };
  let world, fleet, autopilot, stage, featureViews, actors;
  // The drive's world, traffic and driver, and what the street shows of them. `pause` lets the page breathe.
  async function makeDrive(pause) {
    if (challenge) {
      ({ world, fleet, autopilot } = setupChallenge(map, challenge, callbacks));
      autopilot.setEnabled(false);
    } else if (replay) {
      // A benchmark scenario opened with "watch" replays with the same start, route, and traffic seed.
      ({ world, fleet, autopilot } = setupScenario(map, replay.scenario, {
        brain: agentAvailable(replay.brain) ? replay.brain : "rules",
        npcs: replay.npcs,
        weather: replay.weather || "dry",
        features: replay.features || "bare",
        park: replay.park || false,
        hour: replay.hour,
        without: replay.without || [],
        cover: replay.cover,
        // (an open-track benchmark run watched on its own track, brain/tracks.js)
        track: replay.track === "open" ? "open" : "guarded",
        ...callbacks,
      }));
    } else {
      // every opt-in feature of a free drive, each on unless its query parameter is "0" (sim/free-drive.js)
      const free = freeDriveOptions(params, { hour });
      world = new World(map, {
        seed: options.seed,
        weather: params.get("weather") || "dry",
        vehicleSpec: garage.vehicle.spec,
        ...free.world,
      });
      if (trip) startAt(world, map, trip); // (a trip planned in Explore starts where it was planned from)
      fleet = new NpcFleet(world, { count: options.traffic, seed: options.seed + 6, ...free.fleet });
      autopilot = new Autopilot(world, callbacks);
    }
    await pause("world");
    view.chaseObstacles = chaseIndex(world.staticObstacles, buildings.userData.fringe, trees.userData.canopy);
    stage = new DriveStage(view);
    featureViews = mountFeatureViews(view, world, stage);
    await pause("features");
    const parkedCars = await inSlices(parkedActorSteps(world, yards.userData.cars));
    await pause("parked");
    actors = mountActorViews(view, world, fleet, parkedCars, stage);
    stage.addScenery(new LotCars(yards.userData.lots, parkedCars));
    await pause("actors");
    world._road = world.roadInfo();
    if (!agentAvailable(autopilot.brainName)) autopilot.setBrain("rules");
    hud.setBrain(autopilot.brainName);
  }
  building = false;
  settle(); // (another drive may have been asked for since)
  await makeDrive(pause);
  const previousEgo = {};
  const panel = new Panel(autopilot, hud);
  overlays.showCandidates = panel.candidateToggle.checked;
  panel.onShowCandidates = (on) => {
    overlays.showCandidates = on || perception.group.visible;
    const decision = autopilot.lastDecision;
    overlays.setCandidates(overlays.showCandidates ? decision?.candidates : null, decision?.chosenId);
  };
  const weatherView = new WeatherView(view);
  // (the car's and nearby road vehicles' headlights light the road per pixel; spray flies off
  // other vehicles' tyres in rain)
  const beams = new HeadlightBeams();
  const visitRoadVehicle = (pose) => {
    weatherView.spray?.add(pose);
    beams.add(pose);
  };
  const applySky = (skyHour = hour, skyWeather = world.weather, preview = false) => {
    // (a sun glare challenge's clock has its date and time zone, and the sky draws that day's sun:
    // sim/sun-glare.js)
    const sunDay =
      featureNeedsDay(world) && world.clock?.day !== undefined
        ? { day: world.clock.day, utcOffset: world.clock.utc_offset ?? pack.origin.lon / 15 }
        : {};
    const a = atmosphereFor(skyHour, skyWeather, { ...place, ...sunDay });
    view.setAtmosphere(a);
    tintSurroundings(a);
    tintChimneySmoke(chimneySmoke, a);
    if (preview) return;
    world.visibility.setNight(a.night);
    syncClock();
  };
  // school and playground zones go by the time of day (sim/speed-zones.js); a benchmark replay, as
  // the benchmark itself, drives none
  // (and, with sun glare on, so does the sun: a challenge's date and time zone stay; a free drive has the
  // sky's sun, at the city's offset: sim/sun-glare.js)
  const sunClock = () =>
    !featureNeedsDay(world)
      ? {}
      : world.clock?.day !== undefined
        ? {
            day: world.clock.day,
            ...(world.clock.utc_offset !== undefined ? { utc_offset: world.clock.utc_offset } : {}),
          }
        : challenge
          ? {}
          : { utc_offset: status.map.utc_offset ?? -7 };
  function syncClock() {
    if (!replay)
      world.setClock({
        ...mapClock(hour, map),
        ...(featureNeedsWeekday(world) ? { weekday: clock.weekday } : {}),
        ...sunClock(),
      });
  }
  function rememberConditions() {
    const next = new URL(location.href);
    next.searchParams.set("weather", world.weather);
    next.searchParams.set("time", formatClock(hour));
    next.searchParams.set("clock", String(clock.rate));
    history.replaceState(history.state, "", next);
  }
  // The light and the weather the drive starts in, and what its first frames draw with.
  function lightDrive() {
    clock.update(world.t);
    weatherView.apply(world.weather);
    applySky();
    view.adaptExposure(Infinity); // (nobody's eyes were on the last drive's light)
    hud.setWeather(world.weather);
    hud.setTime(describeClock(hour, TIME_PRESETS));
    actors.makeBatches(egoMesh);
    view.later = laterGroup([...actors.samples(), ...overlays.samples(), ...homeLightSamples()]);
  }
  lightDrive();
  // Compile the programs the next frame draws with (SceneView.precompile). The driven car's headlamps
  // are real lights in rain, fog, snow and at night, and every lit material's program counts the
  // scene's lights, so they are lit first, as that frame will light them (syncCar). Their beams in the
  // air are made on first use, so they are made here too. The frame sets both again before it draws.
  // Every precompile covers what the drive may show later too.
  const precompileLit = (lightsOn, options) => {
    lightHeadlamps(egoMesh, lightsOn);
    syncBeamCones(egoMesh, lightsOn, !!world.ego.highBeam);
    return view.precompile(undefined, options);
  };
  const precompileNextFrame = (options) => {
    const lightsOn = headlampLevel(lighting.night.value, weatherView.name !== "dry");
    // (a running clock switches the headlamps at dusk and dawn: those programs compile now, ahead
    // of the drive, as a frame that needs them all at once would stop for them)
    if (clock.rate && weatherView.name === "dry") precompileLit(lightsOn > 0 ? 0 : 1, { all: true });
    return precompileLit(lightsOn, options);
  };
  // The side and back yards (yards.js), and the porch lamps and lit windows, which show only after dark
  // (home-lights.js; their programs are compiled now all the same: homeLightSamples). The first picture has them where
  // they are ready or would be seen; otherwise they come after it, a few milliseconds at a time.
  let backSteps = null;
  const backYards = () => {
    backSteps ??= yards.userData.later((object) => {
      weatherView.applySurfaces(object);
      view.addScenery(object);
    }, yardsAhead.now("back"));
    return backSteps;
  };
  const homeLights = (function* () {
    view.scene.add(yield* homeLightSteps(buildings, map));
  })();
  if (yardsAhead.now("back")) await inSlices(backYards());
  if (lighting.night.value > 0) await inSlices(homeLights);
  progress("controls");
  loadingText.textContent = "Preparing the drive…";
  // (with the weather and light the drive starts in, rather than one by one in the first frame)
  startup?.endPhase("simulation");
  await breathe();
  const precompiled = await precompileNextFrame({ linked: (share) => progress("controls", share) });
  progress("shaders");
  const primer = new ProgramPrimer(view.renderer);
  let pictured = null; // whether the first picture is up: null before it is begun, false while it is being drawn
  startup?.endPhase("shaders");
  hud.onWeatherChange((name) => {
    world.weather = setWeather(name).name;
    weatherView.apply(world.weather);
    applySky();
    precompileNextFrame();
    autopilot.bumpEpoch();
    rememberConditions();
    hud.badge(`weather: ${name}`, "", 800);
  });
  function setHour(value) {
    if (challenge && parseHour(value) !== clock.hour) challengeModified = true;
    clock.setHour(parseHour(value), world.t);
    hour = clock.hour;
    applySky();
    precompileNextFrame();
    hud.setTime(describeClock(hour, TIME_PRESETS));
    autopilot.bumpEpoch();
    rememberConditions();
  }
  // (a time the strip of sky is dragged over only lights the street, until the drag ends)
  let skyPreview = false;
  hud.onTimeChange((name, { live = false, preview = false } = {}) => {
    skyPreview = preview;
    if (preview) return applySky(parseHour(name), world.weather, true);
    setHour(name);
    if (!live) hud.badge(`time: ${formatClock(hour)}`, "", 800);
  });
  $("#clock-rate").addEventListener("change", (ev) => {
    clock.setRate(Number(ev.target.value), world.t);
    precompileNextFrame(); // (a clock that starts to run will reach dusk or dawn)
    rememberConditions();
  });
  const trafficSelect = $("#traffic-density");
  // Start new world lights up, and says what it will change, once a setting differs from this world
  // (the traffic and the seed here, the city life switches in ui/hud.js).
  let trafficCount, runningWorld;
  let ownTraffic = null; // (this drive's count, where the list does not have it)
  function showWorld() {
    const fixed = Boolean(challenge || replay);
    nameTab();
    trafficCount = replay ? fleet.vehicles.filter((n) => n.kind !== "bike").length : options.traffic;
    ownTraffic?.remove();
    ownTraffic = null;
    if (![...trafficSelect.options].some((o) => Number(o.value) === trafficCount))
      trafficSelect.add((ownTraffic = new Option(`Custom · ${trafficCount}`, String(trafficCount))));
    trafficSelect.value = String(trafficCount);
    $("#world-seed").value = String(replay ? replay.scenario.traffic_seed : options.seed);
    $("#clock-rate").value = String(clock.rate);
    runningWorld = { traffic: trafficSelect.value, seed: $("#world-seed").value };
    hud.setSettingsSubtitle(
      `${challenge?.title || (pack.synthetic ? "Practice grid" : status.map.label)} · seed ${runningWorld.seed} · ${trafficCount} traffic car${trafficCount === 1 ? "" : "s"}`,
    );
    for (const selector of ["#weather", "#time", "#clock-rate", "#traffic-density", "#world-seed", "#restart-world"])
      $(selector).disabled = !!challenge;
    $("#feature-switches").hidden = fixed;
    $("#feature-switches-locked").hidden = !fixed;
    minimap.onClearRoute(fixed ? null : () => clearDestination());
    explorer.allowTrips(!fixed);
    showPendingWorld();
    followDevice(); // (a recorded reference keeps the preset's resolution)
    $("#adaptive-resolution").checked = adaptive.enabled;
  }
  function showPendingWorld() {
    const changes = [];
    if (trafficSelect.value !== runningWorld.traffic)
      changes.push(`traffic ${trafficSelect.selectedOptions[0]?.textContent || trafficSelect.value}`);
    if ($("#world-seed").value !== runningWorld.seed) changes.push(`seed ${$("#world-seed").value || "–"}`);
    hud.setWorldChanges(changes);
  }
  trafficSelect.addEventListener("change", showPendingWorld);
  $("#world-seed").addEventListener("input", showPendingWorld);
  $("#world-seed").addEventListener("change", showPendingWorld);
  hud.onUndoWorld = () => {
    trafficSelect.value = runningWorld.traffic;
    $("#world-seed").value = runningWorld.seed;
    showPendingWorld();
  };
  // The garage swaps the car in the live scene (ROADMAP R3.2): paint at once, the vehicle once the car
  // stands still in a free drive. A challenge or a watched benchmark keeps the car it was set up with.
  let selectedVehicle = garage.vehicle,
    selectedPaint = garage.paint;
  const vehicleLocked = () => Boolean(challenge || replay);
  // Keep the car on reload and in shared links, without adding history entries.
  function rememberGarage() {
    if (vehicleLocked()) return;
    const next = new URL(location.href);
    next.searchParams.set("car", selectedVehicle.id);
    next.searchParams.set("paint", selectedPaint);
    history.replaceState(history.state, "", next);
  }
  // Body geometry and paints are cached per style and colour (render/cars.js, marked shared); the
  // car's own lamps, beam cones and wiper parts go with it, and its spot lights free their shadow maps.
  function releaseCar(mesh) {
    for (const light of mesh.userData.headlights || []) light.dispose?.();
    retireActor(mesh);
  }
  function rebuildEgoMesh() {
    const previous = egoMesh;
    const next = createCarMesh(parseInt(selectedPaint, 16), "ego", selectedVehicle.id);
    addHeadlights(next);
    next.position.copy(previous.position);
    next.rotation.copy(previous.rotation);
    view.scene.remove(previous);
    releaseCar(previous);
    view.scene.add(next);
    egoMesh = next;
    view.vehicleCamera = next.userData.hoodCamera;
    view.vehicleHeight = selectedVehicle.height;
  }
  function chooseVehicle(model) {
    if (model.id === selectedVehicle.id || vehicleLocked()) return false;
    if (lab?.reviewing || photo?.active) {
      hud.badge("Return to the live drive to change cars.", "safety", 1800);
      return false;
    }
    if (Math.abs(world.ego.v) > 0.5) {
      hud.badge("Stop the car, then choose the new vehicle.", "safety", 1800);
      return false;
    }
    // A drive scored in one car does not continue in another (one barely begun is not saved).
    finishInterruptedDrive("vehicle changed");
    stopAutopilot();
    // A route is built for one car's size (Route checks controls within its front bumper's reach), so
    // the new car starts without one rather than follow the old car's.
    // (a route still loading for the old car is dropped too)
    routeRequests.cancel();
    const hadRoute = !!world.route;
    if (hadRoute) replaceDriveRoute(null, null);
    world.ego.spec = model.spec;
    autopilot.bumpEpoch();
    autopilot.executing = null;
    recorder.reset(); // (a rewind cannot return to the previous car's frames)
    start.reset();
    selectedVehicle = model;
    rebuildEgoMesh();
    lastWeather = null; // (the conditions line names the car)
    hud.badge(hadRoute ? `car: ${model.name} · choose the destination again` : `car: ${model.name}`, "", 1800);
    return true;
  }
  const garagePage = new GaragePage(document, {
    models: VEHICLE_MODELS,
    current: () => ({ model: selectedVehicle, paint: selectedPaint }),
    choose(model) {
      if (!chooseVehicle(model)) return false;
      rememberGarage();
      return true;
    },
    paint(hex) {
      if (!PAINT_COLORS.includes(hex)) return;
      selectedPaint = hex;
      rebuildEgoMesh();
      rememberGarage();
    },
    locked: () => (challenge ? "This challenge" : showcase ? "This drive" : replay ? "This replay" : ""),
    moving: () => Math.abs(world.ego.v) > 0.5,
    routed: () => !!world.route,
    view,
    relight: () => shineCars(),
    still: () => assists.reducedMotion(),
  });
  hud.onSettingsPage = (page) => garagePage.show(page === "garage");
  hud.startWorld = () => {
    const seed = $("#world-seed");
    if (!seed.checkValidity()) hud.selectSettingsTab("world"); // (where the seed can say what is wrong with it)
    if (!seed.reportValidity()) return;
    if (drive && !drive.finished && drive.distance > 1) saveDrive(withDecidedBy(drive.finish("world restarted")));
    autopilot.setEnabled(false);
    const next = new URL(location.href);
    next.searchParams.delete("replay");
    next.searchParams.delete("showcase");
    next.searchParams.delete("explore");
    if (!next.searchParams.has("drive")) next.searchParams.set("drive", "manual"); // (or a reload would open the menu)
    next.searchParams.set("seed", seed.value);
    next.searchParams.set("traffic", trafficSelect.value);
    next.searchParams.set("car", selectedVehicle.id);
    next.searchParams.set("paint", selectedPaint);
    next.searchParams.set("time", formatClock(hour));
    next.searchParams.set("weather", world.weather);
    next.searchParams.set("quality", view.quality);
    next.searchParams.set("clock", String(clock.rate));
    if (!challenge && !replay) hud.city?.write(next.searchParams);
    navigateAfterFinish(next);
  };
  $("#restart-world").addEventListener("click", () => hud.startWorld());
  hud.onQualityChange((name) => {
    // (the rain or snow at the new preset's count now, not in the next frame, so it compiles too)
    view.setQuality(name, () => weatherView.update(0));
    if (clock.rate) precompileNextFrame(); // (and for the other side of dusk)
    hud.setQuality(view.quality);
    const saved = qualitySetting.write(view.quality);
    const next = new URL(location.href);
    if (!saved || next.searchParams.has("quality")) {
      if (saved) next.searchParams.delete("quality");
      else next.searchParams.set("quality", view.quality);
      history.replaceState(history.state, "", next);
    }
    hud.badge(`graphics: ${view.quality}`, "", 800);
  });
  const minimap = new Minimap($("#minimap"), map, (pt) => setDestination(pt), {
    clearButton: $("#clear-route"),
    modeButton: $("#map-view-toggle"),
    // (on a small screen the map is a sheet, and there is one sheet at a time)
    onModeChange: (expanded) =>
      layout.set({
        mapOverview: expanded,
        ...(expanded && compactHud.matches ? { tools: false, insights: false } : {}),
      }),
    onZoom: (span) => minimapSpan.write(span),
    northButton: $("#map-north-up"),
    onNorthUp: (on) => minimapNorth.write(on),
    collapseButton: $("#map-collapse"),
    onCollapse: (hidden) => minimapHidden.write(hidden),
    hoverLabel: $("#map-hover"),
    minIntervalMs: 33,
  });
  const minimapSpan = preference("minimap-span", 175, undefined, { valid: (v) => FOLLOW_SPANS_M.includes(v) });
  const minimapNorth = preference("minimap-north", false);
  const minimapHidden = preference("minimap-hidden", false);
  minimap.setFollowSpan(minimapSpan.read());
  minimap.setNorthUp(minimapNorth.read());
  minimap.setCollapsed(minimapHidden.read());
  bindMapPicker($("#minimap"), $("#minimap-cursor"), {
    openOverview: () => minimap.setExpanded(true),
    fromCar: () => minimap.toPx(world.ego.x, world.ego.y),
    bounds: () => minimap.pxBounds(),
    onSelect: (x, y) => minimap.pick(x, y),
    size: () => minimap.logicalSize(),
    onZoom: (step) => minimap.zoomBy(step),
    onMove: (x, y) => minimap.describe([x, y]),
  });
  // Model availability belongs with the agents in Settings. Keep the map
  // attribution in view, with the dataset counts on the full map.
  const osmCredit = $("#map-credit");
  osmCredit.hidden = !!pack.synthetic;
  const mapCredits = pack.synthetic ? [] : [osmCredit.textContent];
  $("#map-note").textContent = pack.synthetic
    ? `Synthetic grid (map fetch failed: ${status.map.error})`
    : `ODbL · ${pack.edges.length} roads · ${pack.intersections.length} signals · ${pack.stops.length} stops`;
  if (!pack.synthetic && pack.parcels?.parcels?.length) {
    const lead = "Contains information licensed under the ";
    const licence = "Open Government Licence – Vancouver";
    const link = { href: "https://opendata.vancouver.ca/pages/licence/", target: "_blank", rel: "noopener" };
    const shortLink = () => h("a", { ...link, class: "parcel-credit", title: licence }, "Vancouver (OGL)");
    osmCredit.after(shortLink());
    $("#compact-credit").append(" · ", shortLink());
    $("#map-note").append(h("br"), lead, h("a", link, licence), ".");
    mapCredits.push(`${lead}${licence}.`);
  }

  function stopAutopilot({ clearCandidates = true } = {}) {
    if (!autopilot.enabled) return;
    autopilot.setEnabled(false);
    hud.setAutopilot(false);
    if (clearCandidates) overlays.setCandidates(null);
  }
  function toggleAutopilot() {
    if (simulationError || graphicsLost || photo?.active) return;
    if (lab?.reviewing) {
      lab.branch("manual");
      return;
    }
    if (!autopilot.enabled && !world.route) {
      hud.badge("Set a destination on the minimap or choose a suggested drive in Explore cities.", "", 2400);
      return;
    }
    autopilot.setEnabled(!autopilot.enabled);
    hud.setAutopilot(autopilot.enabled);
    hud.badge(autopilot.enabled ? `AUTOPILOT: ${autopilot.brainName.toUpperCase()}` : "MANUAL", "", 900);
    if (!autopilot.enabled) overlays.setCandidates(null);
  }
  hud.onAutopilotClick(toggleAutopilot);
  // The Decision and LLM buttons each drive with the last model chosen in their pillar (Decision
  // defaults to Jev); their ▾ menus pick another or open the Connect a model dialog.
  const modelPreference = {
    decision: preference("decision", "", undefined, { legacy: true }),
    llm: preference("llm", "", undefined, { legacy: true }),
  };
  const remembered = { decision: modelPreference.decision.read(), llm: modelPreference.llm.read() };
  // What the street goes back to when a panel over it closes. The browser's back button opens the menu before
  // that panel's close event comes: the menu then keeps it, rather than the street setting off behind it.
  // `underPanel` is that state from the panel's opening until its close event, when `world.paused` is the panel's own.
  let underPanel = null;
  const holdStreet = () => {
    underPanel = world.paused;
    world.paused = true;
    return underPanel;
  };
  const giveBack = (paused) => {
    underPanel = null;
    if (!paused && lab?.dialog.open) pausedBeforeLab = false;
    else world.paused = paused;
  };
  let pausedBeforeSetup = false;
  const pillarDefault = (pillar) => {
    const current = pillarOf(autopilot.brainName) === pillar ? autopilot.brainName : remembered[pillar];
    return pillar === "decision" ? defaultDecisionId(current) : defaultLlmId(current);
  };
  function showPillars() {
    for (const pillar of ["decision", "llm"]) {
      const d = agentDefinitions().find((agent) => agent.id === pillarDefault(pillar));
      hud.setPillar(pillar, {
        label: d?.label || "",
        available: d ? d.available !== false : false,
        offered: pillar === "decision" || !status.demo,
        menu: !status.demo,
      });
    }
  }
  const agentNote = () => `${decisionSummary(status)} ${llmSummary(status)}`;
  function agentsChanged() {
    lab?.refreshAgents(agentNote());
    showPillars();
  }
  // Models added, changed or removed in the setup dialog get fresh brains; removing the active one hands back to Rules.
  function syncBrains(changed) {
    for (const id of changed) {
      const brain = id.startsWith("decision:") ? decisionBrainFor(id) : llmBrainFor(id);
      if (brain) autopilot.brains[id] = brain;
      else delete autopilot.brains[id];
      if (autopilot.brainName === id) {
        if (brain) autopilot.bumpEpoch();
        else selectBrain("rules");
      }
    }
  }
  async function checkEndpoints() {
    const checks = [
      status.decision?.endpoints?.length && checkDecisionEndpoints(),
      status.llm?.endpoints?.length && checkLlmEndpoints(),
    ];
    await Promise.allSettled(checks.filter(Boolean)); // a failed probe leaves the agent "configured"
    agentsChanged();
  }
  async function modelsChanged(result) {
    if (Array.isArray(result.decision?.endpoints)) status.decision = result.decision;
    if (Array.isArray(result.llm?.endpoints)) status.llm = result.llm;
    syncBrains([...registerDecisionAgents(status.decision), ...registerLlmAgents(status.llm)]);
    start.reset(); // (the same drive begun again chooses its driver anew: this one may have come or gone)
    agentsChanged();
    await checkEndpoints();
  }
  const setup = new ModelSetup({
    onSaved: modelsChanged,
    onUse: (id) => selectBrain(id),
    onPause: (on) => {
      if (on) {
        pausedBeforeSetup = holdStreet();
        input.clear();
      } else giveBack(pausedBeforeSetup);
    },
  });
  setup.setStatus("decision", status.decision);
  setup.setStatus("llm", status.llm);
  setup.setStatus("keys", status.keys);
  new ModelMenu($("#decision-menu-toggle"), {
    agents: KINDS.decision.agents,
    onPick: (id) => selectBrain(id),
    onSetup: () => setup.open("decision"),
    onKeys: status.demo ? null : () => setup.open("keys"),
    current: () => pillarDefault("decision"),
    label: "decision models",
  });
  new ModelMenu($("#llm-menu-toggle"), {
    agents: KINDS.llm.agents,
    onPick: (id) => selectBrain(id),
    onSetup: () => setup.open("llm"),
    onKeys: status.demo ? null : () => setup.open("keys"),
    current: () => pillarDefault("llm"),
  });
  function selectBrain(name) {
    if (name === "decision" || name === "llm") {
      const pillar = name;
      name = pillarDefault(pillar);
      if (!name) {
        hud.setBrain(autopilot.brainName);
        setup.open(pillar);
        return;
      }
    }
    if (!Object.hasOwn(autopilot.brains, name) || !autopilot.brains[name]) {
      hud.badge("Unknown agent. Choose a driver in Settings.", "safety", 1500);
      return;
    }
    const definition = agentDefinitions().find((agent) => agent.id === name);
    if (definition?.available === false) {
      hud.badge(`${definition.label}: ${definition.note || "unavailable"}`, "safety", 2200);
      hud.setBrain(autopilot.brainName);
      // No key yet: offer to add one (Jev's is the TypeSafe key).
      const endpoint = definition.decision || definition.llm;
      if (!status.demo && (name === "jev" || (endpoint && !endpoint.usable)))
        setup.open(pillarOf(name), name === "jev" ? "typesafe" : null);
      return;
    }
    const pillar = pillarOf(name);
    if (pillar in remembered) {
      remembered[pillar] = name;
      modelPreference[pillar].write(name);
    }
    if (name !== autopilot.brainName) {
      autopilot.setBrain(name);
      hud.setBrain(name);
      lab?.setAgent(name);
      hud.badge(`brain: ${definition?.label || name}`, "", 800);
    }
    showPillars();
  }
  hud.onBrainChange(selectBrain);
  const audio = new DriveAudio($("#drive-sound"));
  const volume = $("#drive-volume");
  const volumePreference = preference("volume", 100, undefined, { valid: (v) => v >= 0 && v <= 100 });
  volume.value = String(volumePreference.read());
  const applyVolume = () => {
    audio.setVolume(Number(volume.value) / 100);
    $("#drive-volume-value").textContent = `${volume.value}%`;
    volume.setAttribute("aria-valuetext", `${volume.value} percent`);
  };
  applyVolume();
  volume.addEventListener("input", () => {
    applyVolume();
    volumePreference.write(Number(volume.value));
  });
  const cockpit = new Cockpit();
  const driverSeat = new DriverSeat(view);
  const SEAT_AFTER_FRAMES = 60; // (once the street has opened and settled)
  function cameraChanged() {
    const orbit = view.mode === "orbit";
    const camera = orbit ? "360°" : view.mode[0].toUpperCase() + view.mode.slice(1);
    $("#camera-view span").textContent = camera;
    $("#hud").dataset.view = view.mode; // (the notices keep off the driver's mirror: touch.css)
    $("#camera-view").setAttribute("aria-label", `Camera view: ${orbit ? "360°" : view.mode}`);
    if (photo?.active) photo.setCamera(view.mode);
    $("#camera-orbit").setAttribute("aria-pressed", String(orbit));
    $("#orbit-actions").hidden = !orbit;
    $("#camera-help").hidden = !orbit;
  }
  function enableOrbit() {
    if (view.mode !== "orbit") {
      view.setCamera("orbit");
      cameraChanged();
    }
  }
  const switchCamera = () => {
    view.toggleCamera();
    cameraChanged();
    hud.badge(`camera: ${view.mode === "orbit" ? "360°" : view.mode}`, "", 700);
  };
  $("#camera-view").addEventListener("click", switchCamera);
  $("#camera-orbit").addEventListener("click", () => {
    view.setCamera(view.mode === "orbit" ? "chase" : "orbit");
    cameraChanged();
  });
  const zoomCamera = (delta) => {
    enableOrbit();
    view.orbit.zoom(delta, world.ego.spec);
  };
  $("#camera-zoom-out").addEventListener("click", () => zoomCamera(160));
  $("#camera-zoom-in").addEventListener("click", () => zoomCamera(-160));
  $("#camera-recenter").addEventListener("click", () => {
    view.orbit.reset();
  });
  new OrbitControls($("#view"), {
    rotate: (dx, dy) => {
      enableOrbit();
      view.orbit.rotate(dx, dy);
    },
    zoom: zoomCamera,
    pinch: (scale) => {
      enableOrbit();
      view.orbit.setDistance(view.orbit.distance * scale, world.ego.spec);
    },
    recenter: () => {
      if (view.mode === "orbit") view.orbit.reset();
    },
    release: (flung) => view.orbit.release(flung),
  });
  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const motionPreference = preference("camera-motion", "", undefined, { valid: (v) => ["", "on", "off"].includes(v) });
  const resetMotion = actionButton("Use system camera motion", () => {
    motionOverride = "";
    motionPreference.reset();
    applyMotion();
  });
  const cameraMotion = $("#camera-motion");
  cameraMotion.closest("label").after(resetMotion);
  let motionOverride = motionPreference.read();
  // (the Accessibility setting's interface motion, once applied, decides the default; ui/a11y-settings.js)
  const applyMotion = () => {
    const reduced = document.body.classList.contains("reduce-motion")
      ? true
      : document.body.classList.contains("full-motion")
        ? false
        : motionQuery.matches;
    cameraMotion.checked = motionOverride ? motionOverride === "on" : !reduced;
    view.cameraMotion = cameraMotion.checked;
    resetMotion.hidden = !motionOverride;
  };
  applyMotion();
  motionQuery.addEventListener("change", applyMotion);
  cameraMotion.addEventListener("change", () => {
    motionOverride = cameraMotion.checked ? "on" : "off";
    motionPreference.write(motionOverride);
    applyMotion();
  });
  const adaptiveControl = $("#adaptive-resolution");
  adaptiveControl.checked = adaptive.enabled;
  adaptiveControl.addEventListener("change", () => {
    adaptive.setEnabled(adaptiveControl.checked);
    const saved = adaptiveSetting.write(adaptiveControl.checked);
    // (the choice replaces the link's, on a reload too)
    const next = new URL(location.href);
    if (saved) next.searchParams.delete("adaptive");
    else next.searchParams.set("adaptive", adaptiveControl.checked ? "1" : "0");
    page.adaptive = next.searchParams.get("adaptive");
    if (next.href !== location.href) history.replaceState(history.state, "", next);
  });
  for (const id of ["wipers", "letter-shortcuts", "left-handed-touch"]) {
    const control = $(`#${id}`);
    const setting = preference(id, control.checked);
    control.checked = setting.read();
    control.addEventListener("change", () => setting.write(control.checked));
  }
  const handedness = $("#left-handed-touch");
  const applyHandedness = () => document.body.classList.toggle("left-handed-touch", handedness.checked);
  handedness.addEventListener("change", applyHandedness);
  applyHandedness();
  let pausedBeforePhoto = false;
  let playingBeforePhoto = false;
  let photoHour, photoWeather;
  let perceptionShown = false; // (the sensing view's state while photo mode hides it)
  const photo = new PhotoMode({
    view,
    mapCredits,
    place: pack.synthetic ? "practice grid" : status.map.label,
    getHour: () => hour,
    setHour: (value) => {
      photoHour = parseHour(value);
      if (photo.active) applySky(photoHour, photoWeather, true);
    },
    getWeather: () => world.weather,
    orbit: (dx, dy) => view.orbit.rotate(dx, dy),
    zoom: (delta) => view.orbit.zoom(delta, world.ego.spec),
    setCarVisible: (on) => {
      egoMesh.visible = on;
    },
    onShutter: () => assists.shutter(),
    lens: new PhotoLens(view),
    subject: () => egoMesh.position,
    setWeather: (value) => {
      photoWeather = value;
      if (!photo.active) return;
      weatherView.apply(photoWeather);
      applySky(photoHour, photoWeather, true);
    },
    onEnter: () => {
      routeRequests.cancel();
      photoHour = hour;
      photoWeather = world.weather;
      pausedBeforePhoto = world.paused;
      // A replay has its own clock. Hold its fractional checkpoint too,
      // so it cannot move the car or overwrite temporary photo weather.
      playingBeforePhoto = lab?.playing;
      if (playingBeforePhoto) lab.togglePlayback();
      world.paused = true;
      input.clear();
      touch?.release();
      hud.toggleKeys(false);
      // (a photo shows the scene, not the route, the paths or the sensing view drawn over it)
      overlays.setVisible(false);
      perceptionShown = perception.group.visible;
      perception.group.visible = false;
    },
    onExit: () => {
      overlays.setVisible(true);
      perception.group.visible = perceptionShown;
      if (graphicsLost) return;
      weatherView.apply(world.weather);
      applySky();
      input.clear();
      world.paused = lab?.reviewing ? true : pausedBeforePhoto;
      if (playingBeforePhoto && lab?.reviewing && !lab.playing) lab.togglePlayback();
      cameraChanged();
    },
  });
  $("#photo-mode").addEventListener("click", () => photo.enter());
  let manualSignal = null;
  function togglePause() {
    if (simulationError || graphicsLost || photo?.active) return; // photo mode holds the world still until it closes
    if (lab?.reviewing) {
      lab.togglePlay();
      return;
    }
    world.paused = !world.paused;
    hud.badge(world.paused ? "PAUSED" : "RESUMED", "", 700);
  }
  const pauseButton = $("#pause-world");
  pauseButton.addEventListener("click", togglePause);
  const conditionsReadout = $("#world-conditions");
  const wipers = $("#wipers");
  const shineCars = () =>
    syncCarLights(lighting.night.value, weatherView.name !== "dry", weatherView.name, wipers.checked);
  const leftIndicator = $("#left-indicator");
  const rightIndicator = $("#right-indicator");
  function signal(side) {
    if (autopilot.enabled) return;
    world.ego.signal = world.ego.signal === side ? null : side;
    manualSignal = world.ego.signal ? { t: world.t, heading: world.ego.psi } : null;
  }
  const shortcutSetting = $("#letter-shortcuts");
  // The loading page, or the title's streets in the dark, stay over the street until its first picture is on screen.
  // A drive starts then too: when it can be seen. Until then no key changes what is behind it.
  let covered = true;
  const input = new Input({
    shortcutsEnabled: () => shortcutSetting.checked,
    interceptKey: (key, repeat) => {
      if (held) return input.driveKeys.has(key) || SHORTCUT_KEYS.includes(key);
      if (covered) return SHORTCUT_KEYS.includes(key) && key !== "l" && key !== "x"; // (the menu and Explore open over it)
      if (photo.active) {
        if (PHOTO_KEYS.includes(key)) {
          if (!repeat) photo.handleKey(key);
          return true;
        }
        if (key.startsWith("arrow") || ["+", "=", "-", "_"].includes(key)) return photo.handleKey(key) || true;
        // Hold back driving and other shortcuts; Tab, Enter and other navigation keys reach the panel.
        return /^[a-z0-9/?]$/.test(key) && !["o", "m", "c"].includes(key);
      }
      if (key !== " " || !lab?.isReviewing()) return false;
      if (!repeat && !graphicsLost) lab.togglePlay();
      return true;
    },
    autopilot: toggleAutopilot,
    camera: switchCamera,
    signalLeft: () => signal("left"),
    signalRight: () => signal("right"),
    rewind: (event) => lab?.toggleReview(event),
    horn: () => {
      if (!assists.horn()) hud.badge("Sound is off · press M or Sound to hear the horn", "", 1600);
    },
    recenter: () => {
      if (view.mode === "orbit") view.orbit.reset();
      else if (!photo.active) {
        view.setCamera("chase");
        cameraChanged();
      }
    },
    status: () =>
      assists.speakStatus({
        speedMps: world.ego.v,
        limitMps: world._road?.limit,
        units: hud.units,
        driver: $("#drive-mode")?.textContent,
        paused: world.paused,
        street: world._road?.name,
        heading: world.ego.psi,
        violations: world.violations,
        navDistance: $("#nav-distance")?.textContent,
        navText: hud.navInstruction || $("#nav")?.textContent,
        conditions: conditionsReadout.textContent,
      }),
    inspector: () => panel.toggle(),
    perception: () => lab.toggleEyes(),
    telemetry: () => insights.toggle("pilot"),
    sound: () => audio.toggle(),
    explorer: () => explorer.open(),
    lab: () => lab.home(),
    reset: () => {
      if (photo.active || lab?.reviewing) return;
      if (challenge) challengeModified = true;
      drive?.reset();
      world.resetToLane();
      autopilot.bumpEpoch();
      autopilot.executing = null;
    },
    pause: togglePause,
    brain1: () => selectBrain("decision"),
    brain2: () => selectBrain("rules"),
    brain3: () => selectBrain("llm"),
    help: () => hud.toggleKeys(),
    photo: () => {
      if (!graphicsLost) photo.toggle();
    },
    escape: () => {
      if (photo.active) {
        photo.exit();
        return;
      }
      if (!hud.el.keysHelp.hidden) hud.toggleKeys(false);
      else if (!panel.el.hidden) panel.toggle(false);
      else if (!hud.el.settings.hidden) hud.toggleSettings(false);
      else if (layout.get().insights) insights.close();
      else if (minimap.expanded) minimap.setExpanded(false);
      else if (layout.get().tools) $("#compact-menu").click();
      else if (lab?.reviewing && !graphicsLost) lab.live();
    },
  });
  shortcutSetting.addEventListener("change", () => {
    input.clearKeys();
    input.refreshShortcutHints();
  });
  input.refreshShortcutHints();
  const assists = new DriveAssists({
    input,
    audio,
    getTouch: () => touch,
    blocked: () => photo.active || settingsOpen(),
    onFirstDrive: () => {
      firstDrive.restart();
      hud.toggleKeys(false);
    },
  });
  assists.hear({ camera: view.camera, city: status.map.id, wiper: () => wiperSweep(world.t) });
  hud.onNotice = (kind) => assists.notice(kind);
  assists.onMotionChange = applyMotion;
  applyMotion();
  // A gamepad and, on touch screens, the on-screen controls drive through the same input (ui/gamepad.js,
  // ui/touch.js); they change nothing in the simulation.
  // While a dialog or photo mode holds the drive, the pad moves through its controls (ui/focus-nav.js).
  // The Settings sheet and the replay's deck are sections, not native dialogs: while one is open the pad
  // moves through it (B closes the sheet, or returns to the drive) rather than driving.
  const settingsSheet = $("#settings");
  const settingsOpen = () => !!settingsSheet && !settingsSheet.hidden;
  let studioClosed = false;
  const navigationRoot = () =>
    photo.active
      ? photo.panel.hidden
        ? photo.reveal
        : photo.panel
      : [...document.querySelectorAll("dialog[open]")].at(-1) ||
        (settingsOpen() ? settingsSheet : lab?.reviewing ? lab.replay : null);
  assists.gamepad = input.addSource(
    new GamepadInput({
      actions: input.actions,
      blocked: () => covered || held || input.isBlocked() || photo.active || settingsOpen() || !!lab?.reviewing,
      acting: () => !studioClosed && navigationRoot() === lab?.replay,
      navigate: (action) => {
        if (studioClosed || document.hidden || !input.windowFocused) return;
        const root = navigationRoot();
        if (!root) return;
        const onBack = photo.active
          ? (photo.closeSheet ?? (() => photo.exit()))
          : root === settingsSheet
            ? () => hud.sheet.leave()
            : root === lab?.replay
              ? () => lab.live()
              : null;
        if (photo.active && photo.panel.hidden && action !== "back") photo.collapse(false);
        else if (root === settingsSheet && hud.sheet.turnPage(action)) return;
        else navigateFocus(root, action, { onBack });
      },
      canLook: () => !input.isBlocked() && !settingsOpen() && !lab?.reviewing,
      look: (dx, dy) => {
        if (!photo.active) enableOrbit();
        else if (view.mode !== "orbit") photo.setCamera("orbit");
        view.orbit.rotate(dx, dy);
      },
      onConnect: (pad, { switched } = {}) => {
        const message = connectMessage(pad, assists.gamepad.buttonActions);
        hud.badge(switched ? message.replace("CONNECTED", "SWITCHED") : message, "", 3500);
      },
      onDisconnect: (_id, { driving } = {}) => deviceLost(driving, "GAMEPAD"),
    }),
  );
  // A pad or wheel lost mid-drive pauses a manual drive, as a console does, rather than coasting on.
  function deviceLost(driving, what) {
    if (driving && !autopilot.enabled && !world.paused && !photo.active && !lab?.reviewing) {
      togglePause();
      hud.badge(`${what} DISCONNECTED · PAUSED`, "alert", 3000);
    } else hud.badge(`${what} DISCONNECTED`, "", 1500);
  }
  assists.connect({ badge: (text) => hud.badge(text, "", 3500), lost: deviceLost });
  // (the Trip tab, saved places, units, settings search and backup, voice guidance and manual aids)
  const extras = new HudExtras({
    hud,
    input,
    audio,
    minimap,
    map,
    mapKey: map.routingBbox.join(","),
    worldName: () => $("#settings-subtitle")?.textContent.trim() || $("#current-city")?.textContent.trim() || "",
    setDestination: (pt) => setDestination(pt),
    togglePause,
    announcer: assists.announcer,
    captions: assists.captions,
  });
  // On a small screen the panels are sheets: a drag on the header puts one away (ui/sheet.js), and a drive by
  // hand waits while one lies over the pedals.
  bindSheets(hud.el.root, {
    compact: compactHud,
    closeMenu: () => layout.set({ tools: false }),
    closeInsights: () => insights.close(),
    closeMap: () => minimap.setExpanded(false),
    closeSettings: () => hud.toggleSettings(false),
    closeKeys: () => hud.toggleKeys(false),
  });
  layout.subscribe((state, previous) => {
    if (compactHud.matches && state.insights && !previous?.insights && minimap.expanded)
      queueMicrotask(() => minimap.setExpanded(false));
  });
  let heldBySheet = false;
  holdUnderSheets(layout, {
    compact: compactHud,
    byHand: () => !(world.paused || autopilot.enabled || photo.active || lab?.reviewing || simulationError),
    hold: (on) => {
      heldBySheet = on;
      if (!simulationError && !graphicsLost) world.paused = on;
    },
  });
  let touch = null;
  const touchSetting = $("#touch-setting");
  const touchPreference = preference("touch", "auto", undefined, {
    valid: (v) => ["auto", "show", "hide"].includes(v),
  });
  const touchOverride = params.get("touch");
  touchSetting.value = ["1", "true"].includes(touchOverride)
    ? "show"
    : ["0", "false"].includes(touchOverride)
      ? "hide"
      : touchPreference.read();
  touchSetting.addEventListener("change", () => {
    touchPreference.write(touchSetting.value);
    if (new URLSearchParams(location.search).has("touch")) {
      const next = new URL(location.href);
      next.searchParams.delete("touch");
      page.touch = null;
      history.replaceState(history.state, "", next);
    }
    showTouch();
  });
  const showTouch = () => {
    const on = touchSetting.value === "auto" ? touchWanted("", coarsePointer?.matches) : touchSetting.value === "show";
    if (on && !touch) {
      touch = input.addSource(new TouchControls({ actions: input.actions, range: assists.touchRange() }));
      assists.applyTouch(touch);
      // (an Insights left open last time would start the drive under a sheet)
      if (compactHud.matches) layout.set({ insights: false });
      input.refreshShortcutHints(touch.el);
    }
    if (touch) {
      if (!on && touch.el.contains(document.activeElement)) {
        const { choices } = touchSetting; // (the buttons in front of the list)
        const focusTarget = choices.el.getClientRects().length ? choices : $("#settings-toggle");
        focusTarget.focus({ preventScroll: true });
      }
      touch.el.hidden = !on;
      if (!on) touch.release();
    }
    document.body.classList.toggle("touch-driving", on);
    layout.set({ touch: on }); // (the HUD, and the replay deck docked in it, stand above the controls)
  };

  let pausedBeforeReport = false;
  driveReport = new DriveReport({
    onFinish: () => finishDrive("finished"),
    onNewDrive: () => explorer.open(),
    getReplayTarget: (report, incident) => reportIncidentTarget(recorder, report, incident),
    // (the moment close up; a drive with none, and a road test, get their whole route)
    drawMoment: (report, moment) => {
      const scene = challenge?.roadTest && !moment.incident ? null : momentScene(recorder, report, moment);
      if (scene) return { url: pictureUrl(momentPicture(map, scene)), at_s: scene.at_s };
      const whole = routeScene(recorder, report);
      return whole && { url: pictureUrl(routePicture(map, whole)), whole: true };
    },
    drivenPath: (report) =>
      reportIncidentTarget(recorder, report) === null
        ? null
        : recorder.frames.map(({ state: { world: w } }) => ({ x: w.ego.x, y: w.ego.y, kmh: Math.abs(w.ego.v) * 3.6 })),
    onReplay: (index, comparison) => {
      lab.update(recorder, performance.now());
      lab.openReplay(index, comparison);
      lab.play.focus({ preventScroll: true });
    },
    onOpen: () => {
      pausedBeforeReport = holdStreet();
    },
    onClose: () => {
      giveBack(lab?.reviewing ? true : pausedBeforeReport);
    },
  });
  insights.adopt("coach", driveReport.card); // (the drive coach lives in the insights drawer)
  $("#reset-hud-layout").addEventListener("click", () => {
    hud.resetLayout();
    insights.close();
    panel.selectTab("state");
    minimap.resetZoom();
    minimap.setNorthUp(false);
    minimap.setCollapsed(false);
    hud.badge("HUD layout reset", "", 900);
  });
  const finishShortcuts = [$("#insights-finish"), $("#compact-finish")];
  for (const button of finishShortcuts) {
    button.addEventListener("click", () => driveReport.finishButton.click());
  }
  function startDrive(title, route = null, bookmark = null) {
    if (challenge && drive) challengeModified = true; // Only the original authored attempt counts.
    if (drive && !drive.finished && drive.distance > 1) saveDrive(withDecidedBy(drive.finish("replaced")));
    assists.resetDrive();
    // A destination picked later in this world starts its own drive.
    driveBookmark = bookmark;
    drive = new DriveScore(world, {
      title,
      route,
      map: pack.synthetic ? "Practice grid" : status.map.label,
      driver: autopilot.enabled ? autopilot.brainName : "manual",
    });
    if (challenge && !challengeModified && route && drive.driver === "manual")
      drive.metrics = new DriveMetrics(route.length);
    if (challenge?.roadTest) drive.observer = new RoadTestObserver(); // (the road test's examiner: lab/examiner.js)
    arrivalPending = false;
    recorder.reset();
    lab?.endReview();
    driveReport.lastUpdate = -Infinity;
    driveReport.update(drive);
    decidedAtStart = { ...autopilot.decidedBy };
    recorder.record({ world, fleet, autopilot, drive, clock }, true);
  }
  // Who made an AI drive's decisions (bench/metrics.js): none for a manual or Rules drive. Counted from
  // this autopilot's start of the drive; one made since, by a world rebuilt, has no share.
  function withDecidedBy(report) {
    if (!["manual", "rules"].includes(report.driver ?? drive?.driver) && decidedAtStart) {
      const decided = decidedByCounts(autopilot.decidedBy, decidedAtStart);
      if (decided.model_share !== null && Object.values(decided).every((n) => n === null || n >= 0))
        Object.assign(report, decided);
    }
    return report;
  }
  function finishInterruptedDrive(reason) {
    if (!drive || drive.finished) return;
    const report = withDecidedBy(drive.finish(reason));
    if (drive.distance > 1) saveDrive(report);
    driveReport.lastUpdate = -Infinity;
    driveReport.update(drive);
  }
  function finishDrive(reason) {
    if (finishing.has(drive)) return finishing.get(drive);
    if (lab?.reviewing) return;
    if (!drive || drive.finished) return;
    if (drive.simulationError) reason = "error";
    // A manual driver finishes a drive with the review button; a feature may count where the car stands as
    // an arrival (parked in a space, say). The AI reports its own arrival.
    if (reason === "finished" && drive.driver === "manual" && world.route && Math.abs(world.ego.v) < 0.05) {
      const arrival = featureManualArrival(world, challenge);
      if (arrival) {
        drive.noteArrival(arrival);
        reason = "arrived";
      }
    }
    stopAutopilot();
    const report = drive.finish(reason);
    report.config = challenge
      ? challengeConfig(challenge)
      : {
          map: status.map.id,
          ...(driveBookmark ? { showcase: driveBookmark } : {}),
          seed: world.seed,
          traffic: fleet.target,
          weather: world.weather,
          time: formatClock(hour),
          clock: clock.rate,
          car: selectedVehicle.id,
        };
    report.branched = recorder.branched;
    report.recording_id = recorder.recordingId;
    report.config.pack = pack.pack_version;
    report.modified = challengeModified;
    if (challenge && practiceEligible(challenge, report)) {
      report.config.map_sha = mapFingerprint(map);
      if (drive.metrics?.jerkN)
        report.benchmarkMetrics = challengeScoreInputs(
          drive.metrics.summary(world, autopilot, report.status === "arrived"),
          report.hard_brakes,
        );
    }
    withDecidedBy(report);
    const finishedDrive = drive;
    recorder.record({ world, fleet, autopilot, drive, clock }, true);
    const publish = () => {
      const saved = saveDrive(report);
      if (held || drive !== finishedDrive || !drive.finished) return; // (held: another drive is taking its place)
      driveReport.lastUpdate = -Infinity;
      driveReport.update(drive);
      driveReport.show(report, saved);
    };
    if (challenge) {
      driveReport.remember();
      const saving = challenge.roadTest
        ? saveRoadTest(challenge, report, examine(challenge, report))
        : savePractice(challenge, report);
      const done = saving
        .then((practice) => {
          lab.practice = practice;
          report.practice = { outcome: practice.outcome, saved: practice.available };
          publish();
        })
        .finally(() => {
          finishing.delete(finishedDrive);
        });
      finishing.set(finishedDrive, done);
      return done;
    }
    publish();
  }

  let pausedBeforeExplorer = false;
  const explorer = new Explorer({
    map: { ...status.map, synthetic: pack.synthetic },
    streets: map,
    loadMap: async (id, signal) => new MapData(await api(`/api/map?map=${id}`, undefined, { signal })),
    routePlan: new ExplorerRoutePlan({
      load: (point, signal, { streets, from }) =>
        api(
          "/api/route",
          {
            ...routePayload(point, 3),
            from,
            ...(streets !== map && {
              bbox: streets.routingBbox.join(","),
              synthetic: !!streets.pack.synthetic,
              avoid: [],
            }),
          },
          { signal, timeoutMs: ROUTE_TIMEOUT_MS },
        ),
      build: (data, streets) => new Route(data, streets, world.ego.spec),
      drive: (trip) => explorer.setOff(trip),
    }),
    getStart: () => ({ x: world.ego.x, y: world.ego.y, heading: world.ego.psi }),
    onOpen: () => {
      if (lab?.reviewing) lab.live();
      pausedBeforeExplorer = holdStreet();
    },
    onClose: () => {
      giveBack(pausedBeforeExplorer);
    },
    onDrive: async (d) => {
      const installed = await routeRequests.choose(d.destination, {
        route: d.route,
        title: d.title,
        check: !d.planned && Object.keys(featureRouteOptions(world)).length > 0,
      });
      if (installed) return "";
      const why = routeStatus.textContent || "The drive cannot start right now.";
      if (!d.planned && !routeStatus.hidden)
        hud.badge(`Could not start the suggested drive. ${routeStatus.textContent}`, "safety", 2500);
      return why;
    },
    onMap: changeCity,
  });
  // Leaves for another neighbourhood in the same conditions, keeping the drive so far.
  function changeCity(id, also = {}) {
    if (drive && !drive.finished && drive.distance > 1) saveDrive(withDecidedBy(drive.finish("map changed")));
    autopilot.setEnabled(false);
    const next = new URL(cityUrl(id));
    const conditions = { weather: world.weather, time: formatClock(hour), clock: clock.rate, quality: view.quality };
    for (const [key, value] of Object.entries({ ...conditions, ...also })) next.searchParams.set(key, String(value));
    return navigateAfterFinish(next);
  }

  // Back on this street from the browser's back/forward cache, after leaving it for another.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    explorer.stay();
    lab.stay();
    hud.setAutopilot(autopilot.enabled);
  });

  const routeStatus = $("#route-status");
  const mapCanvas = $("#minimap");
  function routePayload(point, k = 1) {
    return {
      bbox: map.routingBbox.join(","),
      ...(pack.synthetic ? { synthetic: true } : {}),
      from: { x: world.ego.x, y: world.ego.y, heading: world.ego.psi },
      to: { x: point[0], y: point[1] },
      k,
      ...featureRouteOptions(world),
    };
  }
  const routeRequests = new RouteRequest({
    request: api,
    payload: routePayload,
    install: installRoute,
    show: (message, busy = false) => {
      routeStatus.hidden = !message;
      routeStatus.textContent = message;
      mapCanvas.setAttribute("aria-busy", String(busy));
    },
    canInstall: () => !simulationError && !graphicsLost && !lab?.reviewing && !photo.active,
  });
  const onGraphicsLost = () => {
    graphicsLost = true;
    world.paused = true;
    try {
      input.clear();
      routeRequests.cancel();
      studio?.exit(false);
      $("#photo-mode").disabled = true;
      if (lab) {
        lab.replay.inert = true;
        if (lab.playing) lab.togglePlayback();
      }
      // Photo mode hides the rest of the page, including the recovery notice.
      // Close it and cancel the shutter before a timer can save a blank frame.
      photo.exit();
    } finally {
      graphicsNotice.hidden = false;
      const focusReload = () => graphicsNotice.querySelector("button").focus({ preventScroll: true });
      // Let the player finish or dismiss an open dialog without losing its inputs.
      const dialog = document.activeElement?.closest("dialog[open]");
      if (dialog) dialog.addEventListener("close", focusReload, { once: true });
      else focusReload();
    }
  };
  canvas.addEventListener("webglcontextlost", onGraphicsLost);
  // (building the street lets the browser in between its steps, so they can be lost before this point)
  if (view.renderer.getContext().isContextLost()) onGraphicsLost();
  function replaceDriveRoute(route, destination) {
    autopilot.parker.clear(world);
    world.route = route;
    world.destination = destination;
    world.turnaround = null;
    autopilot.pausedTurnaround = null;
    autopilot.turnaroundRoute = null;
    autopilot.pendingRoutes = null;
    autopilot.detourRouting = null;
    autopilot.offRouteFor = 0;
    autopilot.bumpEpoch();
    autopilot.executing = null;
    overlays.setRoute(route);
    overlays.setCandidates(null);
  }

  function clearDestination() {
    if (simulationError || lab?.reviewing) return;
    routeRequests.cancel();
    replaceDriveRoute(null, null);
    autopilot.setEnabled(false);
    hud.setAutopilot(false);
    finishInterruptedDrive("route cleared");
    if (drive) recorder.record({ world, fleet, autopilot, drive, clock }, true);
    hud.badge("Route cleared", "", 1000);
  }
  function installRoute(data, pt, title, { manual = false } = {}) {
    const route = new Route(data, map, world.ego.spec);
    if (challenge) challengeModified = true;
    replaceDriveRoute(route, pt);
    hud.badge(`route: ${world.route.summary}`, "", 2200);
    if (manual) stopAutopilot({ clearCandidates: false });
    else if (!autopilot.enabled) toggleAutopilot();
    startDrive(title || `Drive to ${map.nearestLane(...pt)?.lane.edgeRef.name || "your destination"}`, world.route);
  }

  let pausedBeforeLab = false;
  const replayTarget = {
    get world() {
      return world;
    },
    get fleet() {
      return fleet;
    },
    get autopilot() {
      return autopilot;
    },
    get clock() {
      return clock;
    },
    setDrive: (restored) => {
      drive = restored;
    },
  };
  let lastReplayTime = null;
  function restoreFrame(index, continuous = false, source = recorder) {
    routeRequests.cancel();
    source.restore(index, replayTarget);
    navAt = -Infinity; // Seeking within a cached manual route also moves the next turn.
    input.clearKeys();
    arrivalPending = false;
    capturePose(world.ego, previousEgo);
    actors.restore(egoMesh, !continuous);
    if (!continuous) {
      // A finger may still be on a pedal when Rewind hides the controls.
      touch?.release();
      lastReplayTime = null;
      view.seekChase(world.ego);
    }
    world._road = world.roadInfo();
    panel.set(autopilot.lastDecision);
    hud.setBrain(autopilot.brainName);
    lab.setAgent(autopilot.brainName);
    hud.setAutopilot(autopilot.enabled);
    overlays.setRoute(world.route);
    overlays.setCandidates(autopilot.lastDecision?.candidates, autopilot.lastDecision?.chosenId);
    hour = clock.hour;
    setWeather(world.weather);
    weatherView.apply(world.weather);
    applySky();
    hud.setWeather(world.weather);
    hud.setTime(describeClock(hour, TIME_PRESETS));
    $("#clock-rate").value = String(clock.rate);
    skyAt = world.t;
    acc = 0;
    lastWeather = null;
    manualSignal = world.ego.signal && !autopilot.enabled ? { t: world.t, heading: world.ego.psi } : null;
    driveReport.lastUpdate = -Infinity;
    driveReport.update(drive);
  }
  lab = menu ?? driveLab();
  // The title screen's own framing of the street (ui/title-view.js).
  const titleView = new TitleView(view, {
    hide: (on) => {
      overlays.setVisible(!on);
      if (on) perceptionShown = perception.group.visible;
      perception.group.visible = on ? false : perceptionShown;
    },
    clear: () => lab.clearAbove(),
  });
  lab.mount({
    units: () => hud.units,
    onExplore: () => {
      explorer.open({ fromTitle: true });
      return explorer.dialog;
    },
    onCity: (id) => changeCity(id),
    onView: (name) => titleView.set(name),
    agentNote: agentNote(),
    onConnectModel: () => setup.open(),
    onPause: (on) => {
      if (on) {
        if (lab?.reviewing) lab.live();
        pausedBeforeLab = underPanel ?? world.paused;
        world.paused = true;
        input.clearKeys();
      } else world.paused = pausedBeforeLab;
    },
    onScenic: (driver) =>
      routeRequests.lookup(
        async (signal) => {
          const { drives } = await api(
            "/api/drives",
            {
              bbox: map.routingBbox.join(","),
              ...(pack.synthetic ? { synthetic: true } : {}),
              from: { x: world.ego.x, y: world.ego.y, heading: world.ego.psi },
            },
            { signal, timeoutMs: ROUTE_TIMEOUT_MS },
          );
          if (!drives.length) throw new Error("Try another position or city in Explore cities.");
          return drives[0];
        },
        async (scenic) => {
          setHour("golden");
          selectBrain("rules");
          if (
            !(await routeRequests.choose(scenic.destination, {
              route: scenic.route,
              title: scenic.title,
              check: Object.keys(featureRouteOptions(world)).length > 0,
              manual: driver === "manual",
            }))
          )
            return;
          world.paused = false;
        },
      ),
    onSeek: restoreFrame,
    onReview: (reviewing) => {
      if (!reviewing) studio?.exit(false);
      panel.setReviewing(reviewing);
    },
    onStudio: () => {
      if (studio || !lab.reviewing || graphicsLost || held || photo.active) return;
      input.clear();
      touch?.release();
      studio = new ReplayStudio({
        lab,
        view,
        overlays,
        perception,
        place: pack.synthetic ? "Practice grid" : status.map.label,
        mapCredits,
        onExit: () => {
          studio = null;
          if (roads.streetLights.lights) roads.streetLights.lights.jumped = true;
          // The same gamepad poll that closed the dialog must not act on the replay beneath it.
          studioClosed = true;
          input.clear();
          cameraChanged();
        },
      });
    },
    onLive: () => {
      restoreFrame(recorder.frames.length - 1);
      recorder.restoreSpend(autopilot);
      world.paused = false;
    },
    onBranch: (index, driver) => {
      restoreFrame(index);
      let alternative, branchSnap, candidates;
      if (driver.startsWith("candidate:")) {
        branchSnap = buildSnapshot(world);
        candidates = sampleCandidates(branchSnap, world);
        const { eligible } = simulateAll(candidates, branchSnap, world);
        alternative = eligible.find((c) => c.id === driver.slice(10));
        if (!alternative) {
          hud.badge("That manoeuvre no longer passes safety checks. Choose another.", "safety", 2000);
          return false;
        }
      }
      recorder.branch(index);
      recorder.restoreSpend(autopilot);
      if (drive) {
        drive.finished = null;
        drive.driver = "mixed";
        drive.incident(
          "takeover",
          alternative ? "Replay branch with an alternate manoeuvre" : `Replay branch with ${driver}`,
        );
      }
      if (alternative) {
        autopilot.setEnabled(true);
        autopilot.apply(
          {
            motion: alternative.law.vTarget <= 0.1 ? "stop" : "drive",
            candidateId: alternative.id,
            meta: { source: "replay_choice", model: "replay", latency_ms: 0, input_tokens: 0, cost_usd: 0 },
          },
          branchSnap,
          candidates,
          { state: autopilot.lastDecision?.state || {}, questions: {}, flags: [] },
        );
        autopilot.lastStart = world.t * 1000 + 1000;
      } else if (driver === "manual") autopilot.setEnabled(false);
      else {
        selectBrain(driver);
        autopilot.setEnabled(!!world.route);
      }
      world.paused = false;
      hud.setAutopilot(autopilot.enabled);
    },
    onAgent: (name, definition) => {
      if (definition) autopilot.brains[name] = definition.create();
      selectBrain(name);
    },
    onPerception: (on) => {
      perception.setEnabled(on);
      $("#insights-eyes-off").hidden = on;
      if (on) insights.open("eyes");
      overlays.showCandidates = on || panel.candidateToggle.checked;
      overlays.setCandidates(autopilot.lastDecision?.candidates, autopilot.lastDecision?.chosenId);
    },
  });
  if (graphicsLost) lab.replay.inert = true; // (lost before there was a replay to stop)
  $("#drive-lab").addEventListener("click", () => lab.home());
  // The drive lab builds its own parts of the HUD (ui/lab.js); each goes to its docked region: agent
  // controls to the Agents settings tab, AI eyes to its insights tab, drive tools behind More and
  // the replay deck to the bottom dock under the instrument cluster.
  hud.adoptSettings("agents");
  insights.adopt("eyes", lab.perception);
  $("#insights-eyes-off").hidden = !lab.perception.hidden;
  $("#insights-eyes-on").addEventListener("click", () => lab.toggleEyes(true));
  const labActions = $(".hud-top-left > .lab-actions");
  if (labActions) $("#trip-more").append(labActions);
  $("#dock-bottom").append(lab.replay);
  watchReplayDeck(lab.replay, layout);
  // The lab's Telemetry button opens the drawer on the pilot tab; the drawer keeps the button in step.
  const labTelemetry = lab.toggleTelemetry.bind(lab);
  lab.toggleTelemetry = (force) => insights.toggle("pilot", force);
  layout.subscribe((state) => labTelemetry(state.insights && state.insightsTab === "pilot"));
  showTouch();
  coarsePointer?.addEventListener?.("change", showTouch);

  function setDestination(pt) {
    if (simulationError) return;
    if (lab?.reviewing) lab.live();
    return routeRequests.choose(pt);
  }

  // Turn-by-turn guidance for manual drivers; the autopilot's own snapshot is used when it drives.
  let cachedNav = null,
    navRoute = null,
    navAt = -Infinity;
  function routeNav(now) {
    const route = world.route;
    if (!route) {
      navRoute = null;
      cachedNav = null;
      return null;
    }
    if (route === navRoute && now - navAt < 100) return cachedNav;
    navRoute = route;
    navAt = now;
    const p = route.project(world.ego.x, world.ego.y);
    if (p.distance > 25) return (cachedNav = null);
    const remaining = route.remaining(p.s),
      next = route.turnsAfter(p.s)[0];
    return (cachedNav = {
      next_turn: next ? next.dir : "none",
      exit: next?.exit ?? null,
      turn_in_m: next ? next.at_m - p.s : remaining,
      turn_street: next?.street || "",
      remaining_m: remaining,
      arrived: remaining < 3.5,
    });
  }

  // Sets the drive off: a challenge with the driver its address names, a replay with its own.
  function beginDrive() {
    if (challenge) {
      const requested = params.get("drive") || "manual";
      const driver = requested === "manual" || agentAvailable(requested) ? requested : "manual";
      selectBrain(driver === "manual" ? "rules" : driver);
      if (driver !== requested)
        hud.badge("Requested driver unavailable. The challenge starts in manual mode.", "safety", 3000);
      autopilot.setEnabled(driver !== "manual");
      hud.setAutopilot(autopilot.enabled);
      overlays.setRoute(world.route);
      startDrive(challenge.title, world.route);
      if (challenge.roadTest) {
        examinerPrompt = new ExaminerPrompt(challenge, world.route, { say: (line) => extras.voice.say(line) });
        extras.examiner = true; // (who calls the turns instead of the voice guidance)
        document.body.append(examinerPrompt.subtitle);
        if (driver === "manual") {
          world.paused = true;
          testStart = new RoadTestStart(challenge, world.route, {
            place: status.map.label,
            best: roadTestRecord(challenge, readRoadTests().records)?.best,
            onStart: () => {
              world.paused = false;
              canvas.focus({ preventScroll: true, focusVisible: false });
            },
          });
          document.body.append(testStart.element);
        }
      }
      banner =
        examinerPrompt?.element ||
        h(
          "details",
          { class: "challenge-banner", open: !window.matchMedia(COMPACT_HUD).matches },
          h("summary", {}, CHALLENGE_CUES[challenge.id] || challenge.title),
          h("strong", {}, challenge.title),
          challenge.lesson,
        );
      $("#guide").after(banner);
    }
    if (replay) {
      overlays.setRoute(world.route);
      hud.setAutopilot(true);
      hud.badge(`${showcase ? "" : "REPLAY "}${replay.scenario.id} · ${autopilot.brainName.toUpperCase()}`, "", 2200);
      startDrive(
        showcase ? replay.scenario.id : `Replay ${replay.scenario.id}`,
        world.route,
        showcase ? params.get("showcase") : null,
      );
    }
  }
  function setOutOnTrip() {
    if (!trip) return;
    const { to } = trip;
    // (a route picked for another hour, or on a map built since, is asked for again)
    const kept = keptRoute(params.get("trip"), [params.get("time"), map.edges.size, map.laneList.length].join());
    routeRequests
      .choose(to, { route: kept, check: false })
      .then((chosen) => chosen || !kept || routeRequests.choose(to, { check: false }));
  }
  const keepStart = () => {
    start.reset();
    start.record({ world, fleet, autopilot, drive: null, clock }, true);
  };
  showWorld();
  keepStart();
  beginDrive();
  showPillars();
  checkEndpoints();
  hud.noticeTime = () => world.t; // (the insights log stamps notices in drive time)
  let timing;
  const timingContext = () => ({
    neighbourhood: $("#current-city").textContent,
    challenge: challenge?.id ?? null,
    seed: Number(runningWorld.seed),
    traffic: trafficCount,
    driver: autopilot.enabled ? autopilot.brainName : "manual",
    adaptive: adaptive.enabled,
  });
  if (frameStats) {
    const { driveTiming } = await import("./ui/drive-timing.js");
    timing = driveTiming({
      readout: frameStats,
      context: timingContext,
      // (a drive that only waits under the sheet goes on as start() closes it)
      paused: () =>
        (world.paused && !heldBySheet) ||
        lab.reviewing ||
        photo.active ||
        simulationError ||
        graphicsLost ||
        finishing.has(drive),
      start() {
        hud.toggleSettings(false);
        layout.set({ tools: false });
        canvas.focus({ preventScroll: true });
      },
      notify: (text) => hud.badge(text, "", 4000),
    });
    $("#settings-panel-graphics").append(timing.element);
  }
  window.__jev = {
    get world() {
      return world;
    },
    hud,
    map,
    view,
    // (with `?stats=1`, the live readout's latest numbers for scripts: render/frame-stats.js snapshot)
    frameStats: () => frameStats?.snapshot() ?? null,
    get autopilot() {
      return autopilot;
    },
    get fleet() {
      return fleet;
    },
    // (a promise while another drive takes this one's place, for scripts to wait on)
    get changing() {
      return changing;
    },
    setDestination,
    overlays,
    signs,
    audio,
    cockpit,
    get clock() {
      return clock;
    },
    driveReport,
    explorer,
    minimap,
    extras,
    insights,
    layout,
    get egoMesh() {
      return egoMesh;
    },
    get vehicle() {
      return selectedVehicle;
    },
    recorder,
    lab,
    perception,
    photo,
    input,
    assists,
    get touch() {
      return touch;
    },
    get firstDrive() {
      return firstDrive;
    },
    get drive() {
      return drive;
    },
    get simulationError() {
      return simulationError;
    },
    finishDrive,
    setTime: setHour,
  };
  check?.mount({
    app: window.__jev,
    picture,
    readout: frameStats,
    context: timingContext,
    begin: (data) => installRoute(data, data.polyline.at(-1), "Device check"),
    extend: (data) => replaceDriveRoute(new Route(data, map, world.ego.spec), data.polyline.at(-1)),
    rewind: (start) => {
      restoreFrame(0, false, start);
      recorder.reset();
    },
  });
  const putBehind = (on) => {
    for (const element of [canvas, hud.el.root, touch?.el, testStart?.element]) if (element) element.inert = on;
  };
  putBehind(true);
  hud.show();
  if (params.has("explore")) explorer.open();
  setOutOnTrip();
  const showStreet = ({ fade = true } = {}) => {
    if (!covered) return;
    covered = false;
    progress(null); // (all of it)
    leaveLoading(loadingPage, { fade: fade && !lab.dialog.open });
    putBehind(false);
    if (testStart?.waiting) {
      input.clearKeys(); // (a key held since the loading page does not start a test nobody has read about)
      if (!graphicsLost) testStart.button.focus({ preventScroll: true });
    }
    opened = true;
    uncover();
  };
  // (a menu closed while the street was being built stays closed)
  lab.streetReady(picture);
  // The first minutes' hints (ui/first-drive.js), for a newcomer who came in through the title or a trip.
  const newcomer = () => (onTitle() || !!trip) && !readHistory().length;
  const firstDrive = new FirstDrive({
    root: document.body, // (over the touch controls)
    bindings: () => input.bindings,
    shortcutsEnabled: input.actions.shortcutsEnabled,
    padFamily: () => assists.padFamily,
    padButtons: () => assists.gamepad.buttonActions,
    read: () => ({
      speed: world.ego.v,
      steer: world.ego.delta,
      braking: input.rawBrake > 0.1 || input.hardBrake,
      autopilot: autopilot.enabled,
      route: !!world.route,
      reviewing: lab.reviewing,
      recorded: recorder.frames.length,
      device: input.lastDevice ?? (touch && !touch.el.hidden ? "touch" : "keyboard"),
      quiet:
        covered ||
        (world.paused && !lab.reviewing) ||
        photo.active ||
        settingsOpen() ||
        !hud.el.keysHelp.hidden ||
        minimap.expanded ||
        !!challenge ||
        !!document.querySelector("dialog[open]"),
    }),
    targets: (step, device) => {
      const onTouch = device === "touch" && touch && !touch.el.hidden;
      if (step === "rewind") return [lab.rewind, onTouch && !lab.replay.hidden ? touch.more : null];
      if (step === "autopilot")
        return [
          onTouch ? touch.buttons.find((b) => b.dataset.action === "autopilot") : $("#autopilot"),
          $("#compact-menu"),
        ];
      return [onTouch ? touch.pedalEls[step === "go" ? "throttle" : "brake"] : $("#instrument-group")];
    },
    keep: [$("#instrument-group"), $("#instrument-group .cluster-mode"), $("#badge")],
    active: newcomer(),
  });

  // (the junctions with a signal to light: most have none)
  const signalled = [...map.intersections.values()].filter(({ id }) => roads.signals.has?.(id));
  let last = performance.now();
  let acc = 0;
  const announcedFeatures = new Map();
  let indicatorLit = false,
    announcedCrosswalk = null,
    announcedZone = null,
    announcedBox = null,
    announcedAdvance = null;
  let lastWeather, lastClockLabel, lastSight;
  let skyAt = world.t;
  // Puts another drive on the street (changeDrive). False: its page has to open anew after all.
  async function openDrive(next, address, travelled) {
    held = true;
    document.body.classList.add("drive-changing");
    putBehind(true);
    await leaveDrive();
    if (wanted) return true; // (another drive was asked for while the panels closed: this one was never come to)
    if (!travelled && !enter(address)) return false;
    const again = start.frames.length > 0 && driveKey(next, status.npcs) === driveKey(current, status.npcs);
    take(next);
    if (again) startAgain();
    else await replaceDrive();
    // (at rest behind the car, as a page just opened has it: not eased on from where it was)
    view.setCamera(view.mode);
    view.snapCamera = true;
    for (const light of view.shadowLights()) light.userData.stale = true; // (or a far one shows the last cars' at first)
    forgetDrive();
    showWorld();
    beginDrive();
    setOutOnTrip();
    if (!challenge && !replay) hud.setAutopilot(autopilot.enabled);
    lab.setAgent(autopilot.brainName);
    firstDrive.newDrive(newcomer());
    last = performance.now();
    document.body.classList.remove("drive-changing");
    putBehind(false);
    held = false;
    if (!graphicsLost) (testStart?.button ?? canvas).focus({ preventScroll: true, focusVisible: !!testStart });
    assists.announcer.say(document.title);
    if (travelled) lab.arrive(history.state);
    return true;
  }
  // Closes whatever is open over the drive, and stops what it still had going.
  async function leaveDrive() {
    routeRequests.cancel();
    studio?.exit(false);
    autopilot.setEnabled(false);
    photo.exit();
    if (lab.reviewing) lab.endReview();
    input.clear();
    touch?.release();
    hud.toggleSettings(false);
    hud.toggleKeys(false);
    if (minimap.expanded) minimap.setExpanded(false);
    layout.set({ tools: false, ...(compactHud.matches ? { insights: false } : {}) });
    // (each panel gives the street back in its close event, which comes later: to the drive it was opened over)
    const dialogs = [...document.querySelectorAll("dialog[open]")];
    const closed = dialogs.map(
      (dialog) => new Promise((done) => dialog.addEventListener("close", done, { once: true })),
    );
    lab.quit();
    for (const dialog of dialogs) if (dialog.open) dialog.close();
    await Promise.all(closed);
    explorer.stay();
    await lab.walked;
  }
  // The same drive again, from the checkpoint kept as it began.
  function startAgain() {
    restoreFrame(0, false, start);
    hour = firstHour(); // (as given: the clock's own can be a rounding off it, and so would the light be)
    applySky();
    view.adaptExposure(Infinity); // (nobody's eyes were on the light the last try ended in)
    autopilot.brains = createAgents(); // (a driver starts each drive with nothing remembered)
    world.paused = false;
    if (selectedPaint === garage.paint) return;
    selectedPaint = garage.paint;
    rebuildEgoMesh();
  }
  // Another world, with its own traffic, people and features, in its own light.
  async function replaceDrive() {
    autopilot.onDecision = autopilot.onEvent = () => {}; // (an answer still on its way is nobody's)
    const free = stage.clear();
    featureViews.end();
    settle();
    await makeDrive(breathe);
    selectedVehicle = garage.vehicle;
    selectedPaint = garage.paint;
    rebuildEgoMesh();
    lightDrive();
    await precompileNextFrame();
    free(); // (now that what both drives draw with is in use again)
    keepStart();
  }
  // Nothing the page kept of the last drive goes on into this one.
  function forgetDrive() {
    for (const element of [banner, examinerPrompt?.subtitle, testStart?.element]) element?.remove();
    banner = examinerPrompt = testStart = null;
    drive = driveBookmark = decidedAtStart = manualSignal = underPanel = null;
    arrivalPending = challengeModified = skyPreview = heldBySheet = false;
    recorder.newDrive();
    overlays.setRoute(null);
    overlays.setCandidates(null);
    panel.newDrive(autopilot);
    for (const part of [hud, extras, assists, driveReport]) part.newDrive();
    hud.initFeatureSwitches(params);
    capturePose(world.ego, previousEgo);
    acc = 0;
    skyAt = world.t;
    announcedFeatures.clear();
    announcedCrosswalk = announcedZone = announcedBox = announcedAdvance = null;
    indicatorLit = false;
    lastWeather = lastClockLabel = lastSight = undefined;
    cachedNav = navRoute = lastReplayTime = stillStreet = null;
    navAt = -Infinity;
  }
  // Behind a modal menu the paused street stands still. It is drawn when something about it has changed
  // (and once more, for what settles a frame later); otherwise the menu has the whole machine to itself.
  let stillStreet = null,
    stillFrames = 0;
  function nothingToDraw() {
    if (!world.paused || photo.active || lab.reviewing || !document.querySelector("dialog[open]")) {
      stillStreet = null;
      return false;
    }
    // (the title screen drifts slowly past it: ui/title-view.js)
    const due = titleView.due();
    if (due !== null) {
      stillStreet = null;
      return !due;
    }
    view.adaptExposure(10); // (or the light would still be changing when the menu closes)
    const { innerWidth, innerHeight, devicePixelRatio } = window;
    const street = [innerWidth, innerHeight, devicePixelRatio, world.t, clock.hour, drive?.finished, egoMesh.id];
    street.push(view.quality, view.mode, titleView.active, weatherView.name, graphicsLost, autopilot.brainName);
    const key = street.join();
    stillFrames = key === stillStreet ? stillFrames + 1 : 0;
    stillStreet = key;
    return stillFrames > 1 && view.arrived;
  }
  function driveNotices() {
    announceFeatureNotices("first", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    // a vehicle stopped at a crosswalk ahead in the next lane, that the car must not pass: say so once
    const cw = world.crowd.marked.find((c) => {
      const d = frontTo(c, world.ego);
      return d !== null && d > 0 && d < 50 && !looked(world, c);
    });
    const stopped = cw && stoppedAt(world, cw, world.ego).find((n) => world.visibility.sees(world.ego, n));
    const cwKey = stopped ? `${cw.id}:${stopped.id}` : null;
    if (stopped && cwKey !== announcedCrosswalk) {
      hud.badge(`${crosswalkVehicleName(stopped).toUpperCase()} STOPPED AT CROSSWALK · DON'T PASS`, "safety", 2500);
    }
    announcedCrosswalk = cwKey;
    announceFeatureNotices("afterCrosswalk", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    // a signal ahead the car could not clear, for traffic past the junction: say so once
    const box = boxNotice(world);
    if (box && box.key !== announcedBox) {
      announcedBox = box.key;
      hud.badge(box.text, "safety", 2500);
    }
    if (!box) announcedBox = null;
    // an advance green on the car's approach: whether its turn is protected, or the arrow is not its
    // light: say so once
    const advance = advanceNotice(world);
    if (advance && advance.key !== announcedAdvance) {
      announcedAdvance = advance.key;
      hud.badge(advance.text, advance.protected ? "stop" : "safety", 2500);
    }
    if (!advance) announcedAdvance = null;
    announceFeatureNotices("beforeMerge", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    announceFeatureNotices("beforePlow", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    announceFeatureNotices("parking", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    announceFeatureNotices("afterTraffic", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    announceFeatureNotices("beforeLeftOnRed", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    announceFeatureNotices("afterTurnNotice", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    announceFeatureNotices("end", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    // (a siren, a level crossing's gong: each feature's sound from its nearest source)
    if (audio.enabled || assists.captions.enabled)
      for (const sound of FEATURE_SOUNDS) {
        const distance = sound.distance(world, fleet);
        if (audio.enabled) audio[sound.name](distance, world.t, world.paused || document.hidden);
        assists.sound(sound.name, distance, world.t);
      }
    announceFeatureNotices("beforeZone", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    // into a school or playground zone in effect: say so once
    const zone = world._road?.zone;
    if (zone && zone.id !== announcedZone)
      hud.badge(`${ZONE_NAMES[zone.kind].toUpperCase()} · ${Math.round(world._road.limit * 3.6)} KM/H`, "", 2500);
    announcedZone = zone?.id ?? null;
  }
  function frame(now, manualDt) {
    const manual = manualDt !== undefined;
    studioClosed = false;
    // Consume this once. A failed frame must not get a later frame's timings.
    const first = startup;
    if (first) {
      startup = null;
      first.beginFrame();
    }
    // Schedule before stepping: a failed simulation must not permanently stop rendering or controls.
    if (!manual) requestAnimationFrame(frame);
    if (held) {
      input.stepped();
      last = now;
      return;
    }
    // (behind the first picture another would only queue, until the page had to wait for room)
    if (!first && (studio?.idle || (!manual && pictured !== null && ((covered && !pictured) || nothingToDraw())))) {
      input.stepped();
      input.poll();
      last = now;
      return;
    }
    // (with `?stats=1` and a timed drive or work trace running, each frame's work: render/frame-work.js)
    frameStats?.startFrame();
    if (simulationError || graphicsLost) world.paused = true;
    // A pulse queued while driving was suspended never reaches physics, even if this poll resumes it.
    if (simulationError || world.paused || photo.active || covered) input.stepped();
    input.poll();
    if (!covered) testStart?.frame({ paused: world.paused, throttle: input.rawThrottle, finished: drive?.finished });
    touch?.setAutopilot(autopilot.enabled);
    studio?.update(now);
    lab.update(recorder, now);
    firstDrive.update(now);
    // never negative: headless runs advance the clock by hand, ahead of requestAnimationFrame
    const sinceLast = now - last;
    const dt = manualDt ?? Math.max(0, Math.min(0.25, sinceLast / 1000));
    last = now;
    // A held progress lock can delay the report. Keep its final frame still and preserve
    // world.paused so closing the report restores the original pause state.
    let steps = 0;
    if (!simulationError && !world.paused && !photo.active && !covered && !finishing.has(drive)) {
      // Only live frames drop time to catch up. Allow for roundoff at a scripted tick boundary.
      acc = manual ? acc + dt : Math.min(acc + dt, FIXED_DT * 5);
      const due = Math.floor(acc / FIXED_DT + (manual && dt > 0 ? FRAME_ROUNDOFF : 0));
      acc = Math.max(0, acc - due * FIXED_DT);
      while (steps < due) {
        if (input.anyDriving && (!drive || drive.finished)) startDrive("Free drive");
        if (autopilot.enabled && input.anyDriving) {
          toggleAutopilot();
        }
        if (drive && !drive.finished && !arrivalPending) {
          const driver = autopilot.enabled ? autopilot.brainName : "manual";
          if (driver !== drive.driver) drive.driver = "mixed";
        }
        check?.step();
        capturePose(world.ego, previousEgo);
        actors.capture();
        const piloting = autopilot.enabled;
        let road;
        try {
          road = stepWorld(
            { world, fleet, autopilot, input, profiler: window.__jev?.profiler ?? null },
            FIXED_DT,
            world.t * 1000,
          );
          input.stepped();
        } catch (error) {
          simulationError = String(error?.message || error || "Unknown simulation error").slice(0, 240);
          console.error("Simulation stopped", error);
          world.paused = true;
          autopilot.setEnabled(false);
          hud.setAutopilot(false);
          input.clear();
          routeRequests.cancel();
          acc = 0;
          drive?.incident("simulation_error", simulationError);
          document.body.append(
            h(
              "div",
              { id: "simulation-error", class: "simulation-error", role: "alert" },
              h("strong", {}, "Drive stopped after a simulation error"),
              h("p", {}, simulationError),
              h("button", { class: "chip-button", onclick: () => location.reload() }, "Restart drive"),
            ),
          );
          break;
        }
        extras.sampleTrip(world, FIXED_DT, piloting);
        if (
          drive?.metrics &&
          !drive.finished &&
          drive.driver === "manual" &&
          !challengeModified &&
          !recorder.branched
        ) {
          try {
            drive.metrics.record(world, drivenMetricSnapshot(world), road, FIXED_DT);
          } catch (error) {
            drive.metrics = null;
            console.warn("Benchmark score unavailable", error);
          }
        }
        if (drive && !drive.finished && !autopilot.enabled && world.route && Math.abs(world.ego.v) < 0.5) {
          const projection = world.route.project(world.ego.x, world.ego.y);
          if (projection.distance < 4 && world.route.remaining(projection.s) < 3.5) {
            arrivalPending = true;
            world.route = null;
            world.destination = null;
            overlays.setRoute(null);
            overlays.setCandidates(null);
            hud.badge("ARRIVED", "stop", 1500);
          }
        }
        drive?.record(world, world._road, FIXED_DT);
        if (arrivalPending) {
          arrivalPending = false;
          finishDrive("arrived");
        }
        assists.events(world.events);
        for (const ev of world.events) {
          recorder.mark(world.t, ev.type);
          if (ev.type === "collision") {
            hud.flash();
            hud.incident(`COLLISION · ${(ev.kind || "object").replace(/_/g, " ").toUpperCase()}`);
          } else if (ev.type === "red_light") hud.incident("RAN A RED LIGHT");
          else if (ev.type === "stop_sign") hud.incident(featureEventBadge(ev) ?? "RAN A STOP SIGN");
          else if (ev.type === "failed_to_yield") hud.incident(`FAILED TO YIELD TO ${ev.to.toUpperCase()}`);
          else if (ev.type === "close_pass") hud.badge("PASSED A CYCLIST TOO CLOSE", "alert", 1500);
          else if (ev.type === "kerb_strike") hud.badge("KERB STRIKE", "alert", 1200);
          else {
            const notice = featureEventBadge(ev);
            if (notice) hud.badge(notice, "alert", 1500);
          }
        }
        if (drive && !drive.finished) recorder.record({ world, fleet, autopilot, drive, clock });
        steps++;
        if (world.paused || finishing.has(drive)) {
          acc = 0;
          break;
        }
      }
    } else {
      input.stepped(); // no live steps while paused, reviewing or in Photo mode: drop one-step pulses
    }
    hour = clock.update(world.t);
    syncClock();
    if (world.t - skyAt >= 1) {
      if (clock.rate && !skyPreview) applySky();
      skyAt = world.t;
    }
    const clockLabel = formatClock(hour);
    const sight = Math.round(world.visibility.range);
    if (world.weather !== lastWeather || clockLabel !== lastClockLabel || sight !== lastSight) {
      lastWeather = world.weather;
      lastClockLabel = clockLabel;
      lastSight = sight;
      const conditions = `${selectedVehicle.name} · ${clockLabel} · ${world.weather[0].toUpperCase() + world.weather.slice(1)} · ${sight} m sight`;
      conditionsReadout.textContent = conditions;
    }
    const paused = lab.reviewing ? !lab.playing : world.paused;
    touch?.setPressed("signalLeft", world.ego.signal === "left");
    touch?.setPressed("signalRight", world.ego.signal === "right");
    if (pauseButton.getAttribute("aria-pressed") !== String(paused)) {
      pauseButton.setAttribute("aria-pressed", String(paused));
      pauseButton.querySelector("span").textContent = paused ? "Resume" : "Pause";
    }
    const alpha = world.paused || photo.active ? 1 : acc / FIXED_DT;
    const replayNext = lab.reviewing ? recorder.frames[Number(lab.slider.value) + 1]?.state : null;
    const replayAlpha = lab.replayAlpha;
    const renderEgo = replayNext
      ? replayActorPose(world.ego, replayNext.world.ego, replayAlpha)
      : Number.isFinite(previousEgo.x)
        ? interpolatePose(world.ego, previousEgo, alpha)
        : world.ego;
    for (const inter of signalled) {
      // (with an advance green, each approach shows its own lights; a feature may put them out)
      const dark = featureSignalLamp(world, inter.id) === "dark";
      roads.signals.set(
        inter.id,
        inter.plan?.advance
          ? Object.fromEntries(
              inter.approaches.map((a) => [`@${a.edge}`, dark ? "dark" : approachPhase(inter, a.edge, world.t)]),
            )
          : dark
            ? { A: "dark", B: "dark" }
            : world.phase(inter.id),
        world.t,
      );
      roads.signals.setPed(
        inter.id,
        dark ? { A: "dark", B: "dark" } : { A: pedPhase(inter, "A", world.t), B: pedPhase(inter, "B", world.t) },
        world.t,
      );
    }
    actors.sync();
    if (manualSignal && !autopilot.enabled) {
      const turned =
        Math.abs(
          Math.atan2(Math.sin(world.ego.psi - manualSignal.heading), Math.cos(world.ego.psi - manualSignal.heading)),
        ) > 0.5;
      if (world.t - manualSignal.t > 12 || (turned && Math.abs(world.ego.delta) < 0.08)) {
        world.ego.signal = null;
        manualSignal = null;
      }
    }
    const lightsOn = shineCars();
    const renderTime = actorTime(world.t, replayNext?.world.t, replayAlpha);
    const blink = !!world.ego.signal && flashPhase(renderTime, 0.8) < 0.45 / 0.8;
    // A frame step starts with a fresh pose. While playing, animate wheels
    // and springs by time travelled on the recording, even at half speed.
    const replaySeek = lab.reviewing && lastReplayTime === null;
    const actorDt = lab.reviewing
      ? Math.max(0, Math.min(0.25, renderTime - (lastReplayTime ?? renderTime)))
      : world.paused || photo.active
        ? 0
        : dt;
    lastReplayTime = lab.reviewing ? renderTime : null;
    // The driver's own view of the car: its cabin, instruments and mirrors (render/driver-seat.js).
    const snap = autopilot.enabled ? autopilot.snap : null;
    const nav = snap?.nav || routeNav(now);
    const cameraDt = studio ? 0 : dt;
    driverSeat.update(egoMesh, renderEgo, cameraDt, () => {
      const limit = world._road?.limit ?? null;
      // The HUD stops updating during export. Read the same recording as the speed overlay.
      const speed = studio ? speedAt(lab.timeline.trace, renderTime) : world.ego.v;
      return {
        speed: (lab.reviewing ? steadySpeed(speed, null, hud.units) : hud.shownKmh) ?? 0,
        unit: unitLabel(hud.units),
        limit: limitIn(limit, hud.units),
        over: speedingLevel(speed, limit, SPEED_GRACE_MPS) !== "",
        guidance: routeCue(nav, hud.units),
        blink: blink ? world.ego.signal : null,
        clock: formatClockIn(hour, hud.clockStyle),
        night: lighting.night.value,
      };
    });
    layout.set({
      seat: clusterInCar({
        seated: driverSeat.seated,
        replay: layout.get().replay,
        contrast: highContrast() || forcedColors.matches,
        resized: document.body.classList.contains("ui-scaled"),
        compact: compactHud.matches,
      }),
    });
    const drawnEgo = actors.updateEgo(egoMesh, renderEgo, actorDt, lightsOn, renderTime, lab.reviewing);
    syncBeamCones(egoMesh, lightsOn, !!world.ego.highBeam);
    featureViews.updateSignals();
    roads.streetLights.setOutage?.(!!world.streetLightsOut);
    titleView.update(world.ego.spec);
    view.updateCamera(renderEgo, cameraDt, photo.active);
    // (lamps are chosen from where the camera is this frame, not where it was the last)
    const drawDt = studio ? actorDt : dt;
    if (roads.streetLights.lights) {
      if (studio?.cut) roads.streetLights.lights.jumped = true;
      roads.streetLights.lights.update(view.camera, drawDt);
    }
    const spray = weatherView.spray;
    if (spray) {
      spray.begin(view.camera, renderTime);
      if (egoMesh.visible) spray.add(drawnEgo);
    }
    beams.begin(view.camera, lightsOn);
    // Hiding the car in a photo also removes its real spotlights. Do not
    // leave an orphaned beam on the street or flag it on the paint shader.
    if (egoMesh.visible) beams.add(drawnEgo, true);
    actors.updateVehicles(actorDt, lightsOn, alpha, replayNext, replayAlpha, visitRoadVehicle, lab.reviewing);
    spray?.end();
    beams.end();
    if (!studio) driveNotices();
    actors.updatePeople(alpha, replayNext, replayAlpha, weatherView.name);
    overlays.tick(world.t, view.camera, renderEgo, view.cameraMotion !== false);
    lab.showPerception(perception.update(world, now, autopilot.lastDecision, autopilot.executing));
    weatherView.update(drawDt);
    featureViews.update(fleet, actors.people, actorDt, lightsOn, {
      t: renderTime,
      seek: replaySeek,
      drawDt: lab.reviewing && !photo.active ? actorDt : drawDt,
      cut: studio ? studio.cut : view.cameraCut,
    });
    if (!graphicsLost) {
      // (before the street is drawn: a new size clears the canvas)
      adaptive.hold(photo.active || lab.reviewing);
      if (!first && !manual) adaptive.update(sinceLast);
      // (what no frame has needed yet compiles between frames, each program once the last is done)
      if (!first && (pictured || manual) && primer.update()) view.compileMore();
      // (and the driver's seat is made ready, a part to a frame, so the first look from it is a frame like any other)
      if (view.frameId > SEAT_AFTER_FRAMES) driverSeat.prepare();
      frameStats?.begin(steps, world.t);
      try {
        if (first) first.render(view, dt, photo.active);
        else if (photo.active) photo.draw(dt);
        else {
          view.render(drawDt);
          studio?.capture();
        }
      } catch (error) {
        studio?.exit(false);
        frameStats?.discardFrame();
        if (first) timing.startupUnavailable();
        throw error;
      }
      primer.sent();
      frameStats?.end(
        now,
        manual || world.paused || lab.reviewing || photo.active || finishing.has(drive) ? null : world.t,
        weatherView.name,
        clock.hour,
      );
    }
    if (studio) {
      frameStats?.finishFrame();
      return;
    }
    cockpit.update(
      view.arrived ? view.mode : null, // (drawn round the glass, so only once the camera is behind it)
      weatherView.name,
      wiperSweep(renderTime),
      view.camera.fov,
      view.atmosphere,
      wipers.checked,
    );
    audio.update(world.ego, world.weather, world.paused, view.inside, assists.soundScene(world, input.throttle));
    assists.frame({
      speed: world.ego.v,
      limit: world._road?.limit,
      units: hud.units,
      manual: !autopilot.enabled && !lab.reviewing,
      paused: world.paused || photo.active,
      ego: world.ego,
      signal: world.ego.signal,
      nav: autopilot.enabled ? autopilot.snap?.nav : routeNav(now),
      autopilot: autopilot.enabled,
      finished: drive?.finished || false,
      clean: drive?.finished === "arrived" && !drive.incidents.length,
      reversing: world.ego.v < -0.3,
    });
    if (blink !== indicatorLit && !world.paused) assists.blink(blink, world.ego.signal);
    indicatorLit = blink;
    leftIndicator.classList.toggle("active", blink && world.ego.signal === "left");
    rightIndicator.classList.toggle("active", blink && world.ego.signal === "right");
    // (the minimap fades the route already driven and rings the next turn)
    const progress =
      world.route && nav && Number.isFinite(nav.remaining_m) ? world.route.length - nav.remaining_m : null;
    minimap.draw({
      ego: world.ego,
      npcs: actors.minimapVehicles(),
      marks: actors.minimapMarks,
      route: world.route,
      destination: world.destination,
      progress,
      turnAt: progress !== null && nav.next_turn && nav.next_turn !== "none" ? progress + nav.turn_in_m : null,
      remaining: nav?.remaining_m ?? null,
    });
    hud.update(
      {
        ego: world.ego,
        road: world._road,
        nav,
        violations: world.violations,
        decision: autopilot.lastDecision,
        totals: autopilot.totals,
        paused: world.paused && !testStart?.waiting,
        replayAt: lab.reviewing ? world.t : null,
        autopilot: autopilot.enabled,
        hasRoute: !!world.route,
        routeLength: world.route?.length ?? null,
        score: driveReport.current?.qualified ? driveReport.current.score : null,
        target: snap?.target?.v ?? null,
        brakeLevel: egoMesh.userData.brakeLevel,
        pedestrianAhead: snap?.pedestrian?.bumper_to_crosswalk_m >= 0,
        clockHour: clock.hour,
        turns: world.route?.turns ?? null,
      },
      now,
    );
    extras.frame({
      ego: world.ego,
      road: world._road,
      nav,
      route: world.route,
      destination: world.destination,
      autopilot: autopilot.enabled,
      paused: world.paused || photo.active,
      reviewing: !!lab.reviewing,
      dt,
      clockHour: clock.hour,
      violations: world.violations,
      totals: autopilot.totals,
      controls: autopilot.enabled
        ? null
        : { steer: input.right - input.left, throttle: input.throttle, brake: input.brake },
    });
    panel.render(now);
    driveReport.update(drive, now);
    examinerPrompt?.update(world, drive, now, { quiet: world.paused || lab.reviewing || photo.active });
    if (lab.reviewing) driveReport.finishButton.disabled = true;
    // The desktop drawer and compact menu offer Finish whenever the coach card would.
    for (const button of finishShortcuts)
      if (button.hidden !== driveReport.finishButton.disabled) button.hidden = driveReport.finishButton.disabled;
    if (first && view.lastFrame && !simulationError && !graphicsLost) {
      timing.showStartup({
        ...first.finish({ ready, precompiled, manual, paused: world.paused }),
        width: canvas.width,
        height: canvas.height,
        quality: view.qualityReport(),
        camera: view.mode,
        weather: weatherView.name,
        hour: clock.hour,
      });
    } else if (first) timing.startupUnavailable();
    frameStats?.finishFrame();
  }
  // Hidden pages may never get an animation frame. Spread the requested time over whole frames at
  // the requested cadence, rounding the frame count up. Zero seconds draws one still.
  let byHand = false;
  const ready = startup?.endPhase("controls");
  window.__jev.advance = (seconds, fps = 30) => {
    const frames = Math.max(1, Math.ceil(seconds * fps - FRAME_ROUNDOFF));
    if (!Number.isSafeInteger(frames) || seconds < 0 || fps <= 0) throw new RangeError("Invalid frame interval.");
    byHand = true;
    showStreet({ fade: false });
    if (frames > 1) testStart?.begin(); // (one frame only draws the street it waits on)
    atOnce(backYards());
    atOnce(homeLights);
    lawnField.finish();
    const from = last;
    for (let i = 1; i <= frames; i++) frame(from + (i * seconds * 1000) / frames, seconds / frames);
  };
  const drawFirst = (now) => {
    try {
      frame(now);
    } finally {
      lawnField.showing(); // (the street is drawn: a field that comes from now on fades in)
      pictured = false;
      const drawn = view.drawn(30_000); // (a processor may take 20 s over it)
      drawn.then(() => {
        pictured = true;
      });
      drawn.then(shown).then(showStreet);
    }
  };
  // (a drive that opens with its route shows it in the first frame)
  if (world.route) view.compile(overlays.root);
  const ask = () =>
    primer
      .all({ drawn: () => byHand || graphicsLost })
      .catch((error) => console.error("The shaders could not be made ready ahead.", error));
  const asked = ask();
  // (asked for at once: a script that steps the page by hand takes this first request away, and then no frame is
  // the page's own. What a tab in the background had no time to ask is asked once it is looked at.)
  requestAnimationFrame(() => asked.then(ask).then(() => requestAnimationFrame(drawFirst)));
  asked
    .then(() => shown())
    // (after the first frame is up, between frames)
    .then(() => yardsAhead.part("back"))
    .then(() => inSlices(backYards(), { sliceMs: 4 }))
    .catch((error) => console.error("The back yards could not be drawn.", error))
    .then(() => yardsAhead.clear())
    .then(() => inSlices(homeLights, { sliceMs: 4 }))
    .catch((error) => console.error("The home lights could not be drawn.", error))
    // (and what the first snow would stop the drive to make)
    .then(() => inSlices(buildings.userData.roofSnow.steps(), { sliceMs: 4 }))
    .catch((error) => console.error("The snow on the roofs could not be made.", error));
}
