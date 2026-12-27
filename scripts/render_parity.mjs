// Scene-graph captures for a renderer refactor (docs/feature-interface.md, "Running the render comparison").
// Run `capture` in each source tree and `compare` the two files: every scene object, transform, geometry
// buffer and material setting the feature adapter draws has to match, in the same order.
// When copying this script into an older checkout, copy render_digest.mjs into its scripts/ directory too.
//
//   node --experimental-default-type=module scripts/render_parity.mjs capture OUT.json [--only ID,...]
//   node --experimental-default-type=module scripts/render_parity.mjs compare BEFORE.json AFTER.json
//   node --experimental-default-type=module scripts/render_parity.mjs detail ID      (per-object hashes of one scene)
//   node --experimental-default-type=module scripts/render_parity.mjs notices [--only ID,...]
//
// `--multi-draw` (with capture or detail) builds the scenes as a browser with WEBGL_multi_draw draws
// them: parked cars and moving traffic in BatchedMesh batches (render/batching.js), whose instance
// matrices, colours, shapes and visibility the digest then covers. Compare captures made the same way.
// `--legacy-digest` reproduces the earlier capture and detail hashes without layers, draw ranges or material switches.
//
// `notices` drives the same scenes for 25 seconds and checks, ten times a second, that the HUD notices
// the records announce (emergency vehicles, buses, school buses, streetcars, level crossings, parking,
// hidden hazards) are the badges the app's frame loop showed while it worded them itself, in the same
// order: `legacyNotices` below is that code as it stood in main.js at 7209939a.
//
// Scenes: every challenge and both road tests, driven by Rules for six seconds and drawn ten times a
// second, then two replay frames of the same drive restored from the recorder (interpolating toward the
// next checkpoint); and four free drives with every opt-in feature on (Kitsilano dry, at night in rain and
// in snow, and Toronto), drawn the same way.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import "./render_actor_test_support.mjs";

// The drive runner's MessageChannel stays open. Drain queued output before forcing the process to exit.
async function finish(code, error) {
  const stream = error ? process.stderr : process.stdout;
  await new Promise((resolve) => stream.write(error ? `${error}\n` : "", resolve));
  process.exit(code);
}

const [mode, ...argv] = process.argv.slice(2);
const USAGE =
  "Usage: render_parity.mjs capture OUT.json [--only ID,...] | compare BEFORE AFTER | " +
  "detail ID | notices [--only ID,...]\n" +
  "Capture and detail also take --multi-draw and --legacy-digest.";
if (mode === "--help" || mode === "-h") {
  console.log(USAGE);
  await finish(0);
}
let parsed;
try {
  parsed = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      only: { type: "string", multiple: true },
      "multi-draw": { type: "boolean" },
      "legacy-digest": { type: "boolean" },
    },
  });
} catch (error) {
  await finish(2, `${error.message}\n${USAGE}`);
}
const { positionals: args, values } = parsed;
const drawing = mode === "capture" || mode === "detail";
const arity = { capture: 1, detail: 1, notices: 0, compare: 2 };
if (
  args.length !== arity[mode] ||
  (values.only && mode !== "capture" && mode !== "notices") ||
  (!drawing && (values["multi-draw"] || values["legacy-digest"]))
)
  await finish(2, USAGE);

if (mode === "compare") {
  const [before, after] = args.map((file) => JSON.parse(readFileSync(file, "utf8")));
  const ids = [...new Set([...Object.keys(before.scenes), ...Object.keys(after.scenes)])];
  if (!ids.length) await finish(1, "No scenes to compare");
  let frames = 0,
    objects = 0,
    different = 0;
  for (const id of ids) {
    const a = before.scenes[id],
      b = after.scenes[id];
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      different++;
      const at = a && b && !a.error && !b.error ? a.frames.findIndex((f, i) => f.digest !== b.frames[i]?.digest) : -1;
      console.log(
        `✗ ${id}: ${a?.error || b?.error || (at < 0 ? "a different number of frames" : `frame ${at} (${a.frames[at].label}) differs`)}`,
      );
    } else if (a?.error) {
      different++;
      console.log(`✗ ${id}: both trees failed: ${a.error}`);
    } else if (!a?.frames?.length) {
      different++;
      console.log(`✗ ${id}: no frames to compare`);
    } else {
      frames += a.frames.length;
      objects += a.frames.at(-1).objects;
    }
  }
  console.log(
    `${ids.length - different}/${ids.length} scenes identical (${frames} frames, ${objects} objects in the last frame of each)`,
  );
  await finish(different ? 1 : 0);
}

const THREE = await import("three");
const { objectDigest } = await import("./render_digest.mjs");
if (values["multi-draw"]) (await import("../static/js/render/batching.js")).setMultiDraw(true);
const views = await import("../static/js/render/feature-views.js");
const { mountActorViews, mountFeatureViews } = views;
// (the scenery entry point was renamed when the views moved to their features)
const mountScenery = views.mountFeatureScenery ?? views.mountTransitScenery;
const { actorTime } = await import("../static/js/render/actor-motion.js");
const { createCarMesh, addHeadlights } = await import("../static/js/render/cars.js");
const { load } = await import("./drive_lab_maps.mjs");
const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const { setupChallenge } = await import("../static/js/lab/evaluation.js");
const { DriveRecorder } = await import("../static/js/lab/recorder.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { WorldClock } = await import("../static/js/sim/world-clock.js");
const { DriveScore } = await import("../static/js/sim/drive-score.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { freeDriveOptions } = await import("../static/js/sim/free-drive.js");
const { mapClock } = await import("../static/js/sim/speed-zones.js");
const { interpolatePose, capturePose } = await import("../static/js/sim/interpolate.js");

const STEP = 1 / 60,
  DRAW_EVERY = 6,
  SECONDS = 6;

function graphDigest(scene) {
  const hash = createHash("sha256");
  let objects = 0;
  scene.traverse((object) => {
    objects++;
    objectDigest(object, hash);
    if (values["legacy-digest"]) return;
    const range = object.geometry?.drawRange;
    hash.update(JSON.stringify([object.layers.mask, range?.start, range?.count]));
    for (const material of [object.material].flat().filter(Boolean)) {
      hash.update(
        JSON.stringify([
          material.vertexColors,
          material.alphaTest,
          material.blending,
          material.blendSrc,
          material.blendDst,
          material.blendEquation,
          material.colorWrite,
          material.depthFunc,
          material.fog,
          material.toneMapped,
          material.flatShading,
          material.wireframe,
          material.forceSinglePass,
        ]),
      );
    }
  });
  return { digest: hash.digest("hex"), objects };
}

// One line per object directly in the scene, for finding where two trees part.
function graphDetail(scene) {
  return scene.children.map((child, i) => {
    const { objects, digest } = graphDigest(child);
    return `${i} ${child.name || child.type} ${objects} ${digest.slice(0, 12)}`;
  });
}

function stage(ctx, { lightsOn, weather }) {
  const { world, fleet } = ctx;
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 2000);
  const view = {
    scene,
    camera,
    addScenery: (group) => scene.add(group),
    // (a low, clear evening sun dead ahead, so low sun glare has something to draw)
    atmosphere: { elevationDeg: 8, cloud: 0.1, sun: { dir: new THREE.Vector3(1, 0.14, 0).normalize() } },
  };
  mountScenery(view, world.map);
  const ego = createCarMesh(0x2f7cff, "ego");
  addHeadlights(ego);
  scene.add(ego);
  const features = mountFeatureViews(view, world);
  const actors = mountActorViews(view, world, fleet);
  const previousEgo = {};
  const frames = [],
    details = [];
  const draw = (label, dt, alpha, replayNext = null, replayAlpha = 0) => {
    const e = world.ego;
    camera.position.set(e.x - 9 * Math.cos(e.psi), 4, -(e.y - 9 * Math.sin(e.psi)));
    camera.lookAt(e.x, 1, -e.y);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    const renderEgo = replayNext
      ? views.replayActorPose(e, replayNext.world.ego, replayAlpha)
      : Number.isFinite(previousEgo.x)
        ? interpolatePose(e, previousEgo, alpha)
        : e;
    actors.sync();
    actors.updateEgo(ego, renderEgo, dt, lightsOn, actorTime(world.t, replayNext?.world.t, replayAlpha), !!replayNext);
    features.updateSignals();
    actors.updateVehicles(dt, lightsOn, alpha, replayNext, replayAlpha);
    actors.updatePeople(alpha, replayNext, replayAlpha, weather);
    features.update(fleet, actors.people, dt, lightsOn);
    frames.push({ label, ...graphDigest(scene) });
    if (mode === "detail") details.push([label, graphDetail(scene)]);
  };
  return { actors, ego, previousEgo, draw, frames, details };
}

async function drive(ctx, conditions) {
  const { world } = ctx;
  const { actors, ego, previousEgo, draw, frames, details } = stage(ctx, conditions);
  const clock = new WorldClock(15.5),
    recorder = new DriveRecorder({ seconds: SECONDS + 1 });
  let score = new DriveScore(world, { route: world.route });
  draw("start", 0, 1);
  for (let k = 1; k <= SECONDS / STEP; k++) {
    capturePose(world.ego, previousEgo);
    actors.capture();
    const road = stepWorld(ctx, STEP, world.t * 1000);
    if (ctx.autopilot.firing) await ctx.autopilot.firing;
    score.record(world, road, STEP);
    clock.update(world.t);
    recorder.record({ ...ctx, clock, drive: score });
    // (drawn part-way between physics steps half the time, as a display faster than the simulation does)
    if (k % DRAW_EVERY === 0) draw(`t=${world.t.toFixed(1)}`, STEP * DRAW_EVERY, k % (2 * DRAW_EVERY) ? 0.5 : 1);
  }
  // a replay: back to a checkpoint in the middle, drawn toward the next one
  const index = Math.floor(recorder.frames.length / 2);
  recorder.restore(index, {
    ...ctx,
    clock,
    setDrive: (value) => {
      score = value;
    },
  });
  capturePose(world.ego, previousEgo);
  actors.restore(ego, true);
  const next = recorder.frames[index + 1]?.state ?? null;
  draw("replay 0.5", 0, 1, next, 0.5);
  draw("replay 0.9", 0.05, 1, next, 0.9);
  return { frames, details };
}

function freeDrive(mapId, { weather, hour, seed }) {
  const map = load(mapId);
  const free = freeDriveOptions(new URLSearchParams(), { hour });
  const world = new World(map, { seed, weather, ...free.world });
  world.visibility.setNight(hour >= 21 || hour < 6 ? 1 : 0);
  world.setClock(mapClock(hour, map));
  const fleet = new NpcFleet(world, { count: 24, seed: seed + 6, ...free.fleet });
  const autopilot = new Autopilot(world, {});
  return { world, fleet, autopilot };
}

// The app's own notices as main.js had them before they moved to the records (7209939a), kept to compare.
async function legacyNotices() {
  const { busYield } = await import("../static/js/sim/bus.js");
  const { crossingNotice } = await import("../static/js/sim/rail.js");
  const streetcar = await import("../static/js/sim/streetcar.js");
  const { parkNotice } = await import("../static/js/sim/parallel-park.js");
  const { hazardNotice } = await import("../static/js/sim/hidden-hazards.js");
  const { trafficNotice } = await import("../static/js/sim/hidden-traffic.js");
  const school = await import("../static/js/sim/school-bus.js");
  const { isEmergency, nearestCall, EMERGENCY_NAMES } = await import("../static/js/sim/emergency.js");
  return ({ world, fleet, autopilot }, hud) => {
    let announcedEv = null,
      announcedAt = -Infinity,
      announcedBus = null,
      announcedSchool = null,
      announcedStreetcar = null,
      announcedCrossing = null,
      announcedPark = null,
      announcedHazard = null,
      announcedTraffic = null;
    return {
      first() {
        const evs = fleet.vehicles.filter(isEmergency);
        const call = evs.length ? nearestCall(world.ego, evs) : null;
        if (call && (call.ev.id !== announcedEv || world.t - announcedAt > 1)) {
          announcedEv = call.ev.id;
          announcedAt = world.t;
          hud.badge(
            `${EMERGENCY_NAMES[call.ev.kind].toUpperCase()} ${call.relation === "behind" ? "BEHIND" : call.relation === "ahead" ? "AHEAD" : `FROM THE ${call.relation.toUpperCase()}`} · PULL OVER AND STOP`,
            "safety",
            2500,
          );
        }
        if (!call) announcedEv = null;
        const bus = fleet.buses?.list.find((b) => busYield(world.ego, b) && world.visibility.sees(world.ego, b));
        const busKey = bus ? `${bus.id}:${bus.transit.departures}` : null;
        if (bus && busKey !== announcedBus) {
          hud.badge(`BUS ${bus.ref || ""} PULLING OUT · YIELD`.replace("  ", " "), "safety", 2500);
        }
        announcedBus = busKey;
      },
      afterCrosswalk() {
        const stopping = fleet.schoolBuses?.list.find((b) => {
          const r = school.redsOn(b) && school.schoolBusRelation(world.ego, b);
          return (
            r &&
            r.ahead_m > 0 &&
            r.ahead_m < 70 &&
            Math.abs(r.right_m) < school.SIDE_M &&
            world.visibility.sees(world.ego, b)
          );
        });
        const schoolKey = stopping ? `${stopping.id}:${stopping.school.stops}` : null;
        if (stopping && schoolKey !== announcedSchool) {
          hud.badge("SCHOOL BUS · RED LIGHTS FLASHING · STOP", "safety", 2500);
        }
        announcedSchool = schoolKey;
        const tram = fleet.streetcars?.list.find((c) => {
          const r = streetcar.doorsOpen(c) && streetcar.streetcarRelation(world.ego, c);
          return (
            r &&
            r.ahead_m > 0 &&
            r.ahead_m < 70 &&
            r.right_m > -streetcar.IN_LANE_M &&
            r.right_m < streetcar.SIDE_M &&
            world.visibility.sees(world.ego, c)
          );
        });
        const tramKey = tram ? `${tram.id}:${tram.transit.departures}` : null;
        if (tram && tramKey !== announcedStreetcar) {
          hud.badge("STREETCAR · DOORS OPEN · STOP BEHIND THE DOORS", "safety", 2500);
        }
        announcedStreetcar = tramKey;
        const crossing = crossingNotice(world);
        if (crossing && crossing.key !== announcedCrossing) {
          announcedCrossing = crossing.key;
          hud.badge(crossing.text, "safety", 2500);
        }
        if (!crossing) announcedCrossing = null;
      },
      parking() {
        const parkLine = parkNotice(world);
        if (parkLine && parkLine.key !== announcedPark) {
          announcedPark = parkLine.key;
          hud.badge(parkLine.text, parkLine.wait ? "safety" : "stop", 2500);
        }
        if (!parkLine) announcedPark = null;
        const hazardLine = hazardNotice(world);
        if (hazardLine && hazardLine.key !== announcedHazard) {
          announcedHazard = hazardLine.key;
          hud.badge(hazardLine.text, hazardLine.wait ? "safety" : "", 2500);
        }
        if (!hazardLine) announcedHazard = null;
        const trafficLine = trafficNotice(world, autopilot.snap);
        if (trafficLine && trafficLine.key !== announcedTraffic) {
          announcedTraffic = trafficLine.key;
          hud.badge(trafficLine.text, trafficLine.wait ? "safety" : "", 2500);
        }
        if (!trafficLine) announcedTraffic = null;
      },
    };
  };
}

async function notices(ctx, legacy, announce) {
  const { world, fleet, autopilot } = ctx;
  const before = [],
    after = [];
  const old = legacy(ctx, { badge: (...badge) => before.push(badge.join(" | ")) });
  const hud = { badge: (...badge) => after.push(badge.join(" | ")) },
    announced = new Map();
  let frames = 0;
  for (let k = 1; k <= 25 / STEP; k++) {
    stepWorld(ctx, STEP, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    if (k % DRAW_EVERY) continue;
    frames++;
    for (const slot of ["first", "afterCrosswalk", "parking"]) {
      const start = before.length;
      old[slot]();
      announce(slot, world, autopilot, {}, announced, hud, fleet);
      for (let i = start; i < Math.max(before.length, after.length); i++) {
        if (before[i] !== after[i])
          return { frames, after, differs: `t=${world.t.toFixed(1)} at "${slot}": ${before[i]} / ${after[i]}` };
      }
    }
  }
  return { frames, after, differs: null };
}

const scenes = [
  ...[...CHALLENGES, ...ROAD_TESTS].map((challenge) => ({
    id: challenge.id,
    build: () => setupChallenge(load(challenge.map), challenge),
    conditions: {
      lightsOn:
        challenge.time === "night" || challenge.nightFlash
          ? 1
          : challenge.weather && challenge.weather !== "dry"
            ? 0.6
            : 0,
      weather: challenge.weather || "dry",
    },
  })),
  ...[
    ["free-kitsilano-dry", "kitsilano", { weather: "dry", hour: 15.5, seed: 11 }],
    ["free-kitsilano-rain-night", "kitsilano", { weather: "rain", hour: 23, seed: 12 }],
    ["free-kitsilano-snow", "kitsilano", { weather: "snow", hour: 8, seed: 13 }],
    ["free-toronto-dry", "toronto", { weather: "dry", hour: 15.5, seed: 14 }],
  ].map(([id, mapId, options]) => ({
    id,
    build: () => freeDrive(mapId, options),
    conditions: { lightsOn: options.hour >= 21 ? 1 : options.weather === "dry" ? 0 : 0.6, weather: options.weather },
  })),
];

const only = mode === "detail" ? args : values.only?.flatMap((list) => list.split(",").map((id) => id.trim()));
const selected = only ? scenes.filter((scene) => only.includes(scene.id)) : scenes;
const unknown = only?.filter((id) => !selected.some((scene) => scene.id === id));
if (unknown?.length) await finish(2, `Unknown scene IDs: ${JSON.stringify(unknown)}`);
if (!selected.length) await finish(2, "No scenes selected");
if (mode === "notices") {
  const { announceFeatureNotices } = await import("../static/js/sim/features/index.js");
  const legacy = await legacyNotices();
  const shown = new Map();
  let frames = 0,
    different = 0;
  for (const scene of selected) {
    const result = await notices(scene.build(), legacy, announceFeatureNotices);
    frames += result.frames;
    if (result.differs) {
      different++;
      console.log(`✗ ${scene.id}: ${result.differs}`);
    }
    for (const badge of result.after) shown.set(badge, (shown.get(badge) ?? 0) + 1);
  }
  for (const [badge, count] of [...shown].sort()) console.log(`${String(count).padStart(4)}  ${badge}`);
  console.log(
    `${different ? `${different} scenes differ` : "every scene's notices match"} (${frames} frames, ${[...shown.values()].reduce((a, b) => a + b, 0)} badges of ${shown.size} kinds)`,
  );
  await finish(different ? 1 : 0);
}
const out = { node: process.version, scenes: {} };
for (const scene of selected) {
  try {
    const { frames, details } = await drive(scene.build(), scene.conditions);
    out.scenes[scene.id] = { frames };
    if (mode === "detail") for (const [label, lines] of details) console.log(`# ${label}\n${lines.join("\n")}`);
    else console.log(`${scene.id}: ${frames.length} frames, ${frames.at(-1).objects} objects`);
  } catch (error) {
    out.scenes[scene.id] = {
      error: String(error?.stack || error)
        .split("\n")
        .slice(0, 3)
        .join(" | "),
    };
    console.log(`${scene.id}: ${out.scenes[scene.id].error}`);
  }
}
if (mode === "capture") writeFileSync(args[0], JSON.stringify(out));
await finish(0);
