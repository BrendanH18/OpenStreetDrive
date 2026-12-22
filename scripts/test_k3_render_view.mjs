// node --experimental-default-type=module scripts/test_k3_render_view.mjs
// Third-thousand render checks: the view's housekeeping (a fixed viewport, preset names),
// its reports (shadows, quality, scenery detail), the teleport cut, the
// screen-and-ground helpers and the dynamic resolution's stepping. No renderer and no World.
import assert from "./safe_assert.mjs";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const { SceneView, SUN_CASCADES, CASCADE_MAP, presetName } = await import("../static/js/render/scene.js");
const { chunkLOD } = await import("../static/js/render/lod.js");
const space = await import("../static/js/render/screen-space.js");
const { AdaptiveResolution, ADAPTIVE, GOAL_FPS, followsDevice } = await import(
  "../static/js/render/adaptive-resolution.js"
);
const { DEVICES } = await import("../static/js/ui/device-check-result.js");
const { OrbitCamera } = await import("../static/js/render/orbit-camera.js");
const { CinematicCamera } = await import("../static/js/render/cinematic-camera.js");
const { ChaseCamera, CHASE } = await import("../static/js/render/chase-camera.js");

const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const car = { x: 0, y: 0, psi: 0, v: 0, r: 0, ax: 0, spec: { length: 4.5, rearOverhang: 0.9 } };

// A renderer that records what the view asks of it.
function fakeRenderer(size = [1440, 900]) {
  const r = {
    ratio: 1,
    size: new THREE.Vector2(...size),
    sizes: [],
    getPixelRatio: () => r.ratio,
    setPixelRatio: (v) => {
      r.ratio = v;
    },
    getSize: (target) => target.copy(r.size),
    setSize: (w, h) => {
      r.size.set(w, h);
      r.sizes.push([w, h]);
    },
    getDrawingBufferSize: (target) => target.copy(r.size).multiplyScalar(r.ratio),
    extensions: { has: () => false },
  };
  return r;
}

function fakeView() {
  const camera = new THREE.PerspectiveCamera(58, 1.6, 0.3, 6000);
  const renderer = fakeRenderer();
  const lights = SUN_CASCADES.map((_, i) => {
    const light = new THREE.DirectionalLight();
    light.name = `sun-cascade-${i}`;
    light.shadow.mapSize.set(2048, 2048);
    return light;
  });
  const view = Object.assign(Object.create(SceneView.prototype), {
    camera,
    renderer,
    scene: new THREE.Scene(),
    cascades: lights,
    sun: lights[0],
    camPos: new THREE.Vector3(),
    camLook: new THREE.Vector3(),
    rendererSize: new THREE.Vector2(),
    drawingBufferSize: new THREE.Vector2(),
    orbit: new OrbitCamera(),
    cinematic: new CinematicCamera(),
    chase: new ChaseCamera(),
    sky: new THREE.Object3D(),
    sceneryLODs: new Set(),
    quality: "high",
    post: null,
    reflection: { enabled: true, setSize() {}, setSamples() {}, dispose() {} },
    followShadow() {},
  });
  view.setCamera("chase");
  return { view, camera, renderer };
}

test("1: a view can draw at a fixed size instead of the window's", () => {
  const { view, renderer, camera } = fakeView();
  globalThis.window = { innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1 };
  assert.deepEqual(view.setViewport(640.9, 360), { width: 640, height: 360 });
  assert.deepEqual(renderer.sizes.at(-1), [640, 360]);
  assert.ok(close(camera.aspect, 640 / 360));
  globalThis.window.innerWidth = 800; // the window changing no longer moves it
  view.resize();
  assert.deepEqual(renderer.sizes.at(-1), [640, 360]);
  assert.equal(view.setViewport(), null);
  assert.deepEqual(renderer.sizes.at(-1), [800, 900]);
  assert.equal(view.setViewport(0, 100), null, "a size under one pixel is no size");
  assert.equal(view.setViewport(NaN, 100), null);
  delete globalThis.window;
});

test("2: preset names are read whatever their case and spacing", () => {
  assert.equal(presetName("Low"), "low");
  assert.equal(presetName(" ULTRA "), "ultra");
  assert.equal(presetName("high"), "high");
  // (no preset: the address's ?quality= is ignored and the saved one used, as main.js does)
  for (const name of ["nonsense", undefined, null, 7, "constructor", "", {}]) assert.equal(presetName(name), null);
  const main = readFileSync(new URL("../static/js/main.js", import.meta.url), "utf8");
  assert.match(main, /presetName\(\s*params\.get\("quality"\)\s*\)\s*\?\?\s*qualitySetting\.read\(\)/);
  // the view takes its preset through it
  const { view } = fakeView();
  globalThis.window = { innerWidth: 1440, innerHeight: 900, devicePixelRatio: 2 };
  view.tuneShadows = () => {};
  view.applyCoverage = () => {};
  view.precompile = () => {};
  view.post = { setAO() {}, setSize() {}, dispose() {} };
  assert.equal(view.setQuality("nonsense"), "high");
  assert.equal(view.setQuality(" LOW "), "low");
  delete globalThis.window;
});

test("3: shadowReport lists each cascade's reach and texel size", () => {
  const { view } = fakeView();
  view.tuneShadows(false);
  const report = view.shadowReport();
  assert.equal(report.length, SUN_CASCADES.length);
  assert.equal(report[0].name, "sun-cascade-0");
  report.forEach((row, i) => {
    assert.equal(row.half_m, SUN_CASCADES[i].half);
    assert.equal(row.every_frames, SUN_CASCADES[i].every);
    assert.ok(close(row.texel_m, (2 * SUN_CASCADES[i].half) / 2048));
    assert.equal(row.drawn, false);
    assert.equal(row.faint, false);
    assert.ok(row.radius >= 2 && row.intensity === 1);
  });
  assert.ok(report.at(-1).texel_m > report[0].texel_m, "the far cascade is the coarsest");
  view.cascades[0].userData.stale = true;
  assert.equal(view.shadowReport()[0].stale, true);
  // moonlight behind cloud: no visible shadow
  view.sun.intensity = 0.01;
  view.tuneShadows(false);
  assert.equal(view.shadowReport()[0].faint, true);
  assert.equal(view.shadowReport()[0].intensity, 0);
  assert.equal(JSON.parse(JSON.stringify(report)).length, report.length);
});

test("4: qualityReport says what the preset comes to", () => {
  const { view, renderer } = fakeView();
  renderer.ratio = 1.5;
  let report = view.qualityReport();
  assert.equal(report.quality, "high");
  assert.equal(report.pixel_ratio, 1.5);
  assert.equal(report.post, false);
  assert.equal(report.samples, null);
  assert.equal(report.ambient_occlusion, false);
  assert.equal(report.shadow_map, CASCADE_MAP.high);
  assert.equal(report.cascades, SUN_CASCADES.length);
  assert.equal(report.resolution_scale, 1);
  assert.equal(report.detail_scale, 1);
  view.quality = "ultra";
  view.post = { sceneRT: { samples: 0 } };
  view.resolutionScale = 0.75;
  view.multiDraw = true;
  report = view.qualityReport();
  assert.equal(report.ambient_occlusion, true);
  assert.equal(report.samples, 0);
  assert.equal(report.resolution_scale, 0.75);
  assert.equal(report.multi_draw, true);
  assert.equal(report.reflection_scale, 0.5);
});

function chunk(view, x = 0) {
  const near = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10));
  const far = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10));
  near.position.x = far.position.x = x;
  const lod = chunkLOD(near, far, 100);
  view.addScenery(lod);
  return lod;
}

test("5: scenery can stay detailed further out, or less far", () => {
  const { view } = fakeView();
  view.applyCoverage = () => {};
  const lod = chunk(view);
  const built = lod.levels[1].distance;
  assert.ok(built > 100, "the chunk's own radius pads the switch distance");
  assert.equal(view.setDetailScale(2), 2);
  assert.equal(lod.levels[1].baseDistance, built, "the distance as built is remembered");
  assert.ok(close(lod.levels[1].distance, built * 2));
  assert.equal(view.setDetailScale(0.5), 0.5);
  assert.ok(close(lod.levels[1].distance, built / 2), "scaled from the distance as built, not compounded");
  // scenery added later takes the scale in use
  const later = chunk(view, 500);
  assert.ok(close(later.levels[1].distance, later.levels[1].baseDistance / 2));
  assert.equal(view.setDetailScale(100), 4);
  assert.equal(view.setDetailScale(0), 0.25);
  assert.equal(view.setDetailScale("far"), 1);
  assert.equal(view.setDetailScale(), 1);
  assert.equal(lod.levels[1].distance, built);
  assert.equal(view.qualityReport().detail_scale, 1);
});

test("6: lodReport separates logical instances by level from their controllers", () => {
  const { view, camera } = fakeView();
  view.applyCoverage = () => {};
  const here = chunk(view, 0),
    there = chunk(view, 900);
  camera.position.set(0, 5, 20);
  camera.updateMatrixWorld();
  for (const lod of [here, there]) lod.update(camera);
  here.sceneryCount = 3;
  assert.deepEqual(view.lodReport(), { chunks: 2, levels: [3, 0, 0, 1], near: 3, far: 1, detail_scale: 1 });
  view.setDetailScale(4);
  camera.position.set(600, 5, 0);
  camera.updateMatrixWorld();
  for (const lod of [here, there]) lod.update(camera);
  assert.equal(view.lodReport().near, 1, "the one within four times its usual distance");
  assert.equal(view.lodReport().detail_scale, 4);
});

test("6b: a stationary camera picks up both limits on old and newly registered batches", async () => {
  const { BatchLOD } = await import("../static/js/render/batching.js");
  const { view, camera } = fakeView();
  view.applyCoverage = () => {};
  const lod = new BatchLOD([[180, 200]]);
  lod.addObject(10, 0, []);
  lod.addObject(250, 0, []);
  view.addScenery(lod);
  camera.position.set(0, 0, 0);
  lod.update(camera);
  assert.deepEqual(view.lodReport(), { chunks: 1, levels: [1, 0, 0, 1], near: 1, far: 1, detail_scale: 1 });
  view.setDetailScale(2);
  lod.update(camera);
  assert.deepEqual(lod.limits, [[360, 400]]);
  assert.deepEqual(view.lodReport().levels, [2, 0, 0, 0]);
  view.setDetailScale(0.5);
  lod.update(camera);
  assert.deepEqual(lod.limits, [[90, 100]]);
  assert.deepEqual(view.lodReport().levels, [1, 0, 0, 1]);
  const second = new BatchLOD([[180, 200]]);
  second.addObject(120, 0, []);
  view.addScenery(second);
  second.update(camera);
  assert.deepEqual(view.lodReport().levels, [1, 0, 0, 2]);
  view.setDetailScale();
  assert.deepEqual(lod.limits, [[180, 200]]);
});

test("7: a car placed somewhere else is cut to, not flown to", () => {
  const { view, camera } = fakeView();
  view.updateCamera(car, 1 / 60);
  view.updateCamera({ ...car, x: 1 }, 1 / 60);
  assert.ok(Math.abs(camera.position.x - 1 + CHASE.back) < 0.1, "driving, the camera keeps up with the car");
  view.updateCamera({ ...car, x: 800, y: -300 }, 1 / 60);
  assert.ok(close(camera.position.x, 800 - CHASE.back) && close(camera.position.z, 300), "a seek: it is there at once");
  // and in the far view
  view.setCamera("far");
  view.updateCamera({ ...car, x: 800, y: -300 }, 1 / 60);
  view.updateCamera({ ...car, x: -500, y: 40 }, 1 / 60);
  assert.ok(Math.abs(camera.position.x - -528) < 1e-6);
});

function aimed(position, target, up = [0, 1, 0]) {
  const camera = new THREE.PerspectiveCamera(60, 2, 0.3, 6000);
  camera.position.set(...position);
  camera.up.set(...up);
  camera.lookAt(...target);
  camera.updateMatrixWorld();
  return camera;
}

test("8: worldToScreen places a point of the world on screen", () => {
  // 10 m up, 20 m south of the origin, looking north at the origin (sim y north is Three -z)
  const camera = aimed([0, 10, 20], [0, 0, 0]);
  const centre = space.worldToScreen(camera, 0, 0, 0, 800, 400);
  assert.ok(close(centre.x, 400) && close(centre.y, 200), "what it looks at is the middle of the frame");
  assert.equal(centre.visible, true);
  assert.ok(close(centre.distance, Math.hypot(10, 20)));
  const east = space.worldToScreen(camera, 5, 0, 0, 800, 400);
  assert.ok(east.x > 400 && close(east.y, 200, 1e-3), "east is to the right, looking north");
  const above = space.worldToScreen(camera, 0, 0, 3, 800, 400);
  assert.ok(above.y < 200, "up is up");
  const behind = space.worldToScreen(camera, 0, -100, 0, 800, 400);
  assert.deepEqual([behind.x, behind.y, behind.visible], [null, null, false]);
  assert.ok(behind.distance > 80);
  const outside = space.worldToScreen(camera, 500, 0, 0, 800, 400);
  assert.equal(outside.visible, false);
  assert.ok(outside.x > 800, "off the right edge, but still placed");
  assert.equal(space.worldToScreen(camera, NaN, 0, 0, 800, 400).visible, false);
  const { view, camera: own } = fakeView();
  view.updateCamera(car, 1 / 60);
  own.updateMatrixWorld();
  const car3 = view.worldToScreen(0, 0, 1);
  assert.equal(car3.visible, true);
  assert.ok(close(car3.x, 720, 1e-3), "the car is centred across the 1440 px view");
});

test("9: screenToGround finds the ground under a place on screen", () => {
  const camera = aimed([0, 10, 20], [0, 0, 0]);
  const centre = space.screenToGround(camera, 400, 200, 800, 400);
  assert.ok(close(centre[0], 0, 1e-4) && close(centre[1], 0, 1e-4));
  // there and back again
  for (const [x, y] of [
    [7, 3],
    [-12, 30],
    [2, -5],
  ]) {
    const screen = space.worldToScreen(camera, x, y, 0, 800, 400);
    const ground = space.screenToGround(camera, screen.x, screen.y, 800, 400);
    assert.ok(close(ground[0], x, 1e-3) && close(ground[1], y, 1e-3), `${x},${y}`);
  }
  assert.equal(space.screenToGround(camera, 400, 0, 800, 400), null, "the top of this frame is sky");
  assert.equal(space.screenToGround(camera, 400, NaN, 800, 400), null);
  assert.equal(space.screenToGround(camera, 400, 200, 0, 400), null);
  assert.equal(space.screenToGround(aimed([0, -1, 20], [0, -5, 0]), 400, 200, 800, 400), null, "under the ground");
  const { view, camera: own } = fakeView();
  view.updateCamera(car, 1 / 60);
  own.updateMatrixWorld();
  const ahead = view.screenToGround(720, 700);
  assert.ok(Math.abs(ahead[1]) < 1e-3 && ahead[0] > -CHASE.back, "low in the frame: the road just behind the car");
});

test("10: groundFootprint gives the patch of ground in view", () => {
  // straight down from 100 m, north up: a rectangle around the point below
  const down = aimed([50, 100, -20], [50, 0, -20], [0, 0, -1]);
  const corners = space.groundFootprint(down, 1000);
  const half = 100 * Math.tan((60 * Math.PI) / 360);
  assert.ok(close(corners[0][0], 50 - half * 2, 1e-3) && close(corners[0][1], 20 - half, 1e-3), "bottom left");
  assert.ok(close(corners[2][0], 50 + half * 2, 1e-3) && close(corners[2][1], 20 + half, 1e-3), "top right");
  assert.ok(close(space.footprintArea(corners), 4 * half * 2 * half, 1e-2));
  // a chase view runs to the horizon: its far corners stop at the reach
  const chase = aimed([0, 3, 8], [0, 1, -8]);
  const patch = space.groundFootprint(chase, 300);
  assert.ok(patch[0][1] > -8 && patch[0][1] < 0, "the near edge is just ahead of the camera");
  for (const corner of [patch[2], patch[3]])
    assert.ok(close(Math.hypot(corner[0], corner[1] + 8), 300, 1e-3), "the far edge, 300 m out");
  assert.ok(space.footprintArea(patch) > 1000);
  assert.equal(space.groundFootprint(aimed([0, -2, 0], [0, -3, -5])), null);
  assert.equal(space.footprintArea(null), 0);
  const { view, camera: own } = fakeView();
  view.updateCamera(car, 1 / 60);
  own.updateMatrixWorld();
  assert.equal(view.groundFootprint(200).length, 4);
});

function adaptiveView() {
  const { view, renderer } = fakeView();
  globalThis.devicePixelRatio = 1;
  let resizes = 0;
  view.resize = () => resizes++;
  return { view, renderer, resizes: () => resizes };
}
const run = (adaptive, ms, seconds) => {
  for (let t = 0; t < seconds * 1000; t += ms) adaptive.update(ms);
};

// Frames from a graphics chip that needs `ms` at the preset's resolution, on a 60 Hz display.
const chip = (adaptive, ms, seconds) => {
  for (let t = 0; t < seconds; ) {
    const length = Math.max(1000 / 60, ms * adaptive.scale ** 2);
    adaptive.update(length);
    t += length / 1000;
  }
};
const { settleS, slowS, fastS, retryS, restS } = ADAPTIVE;

test("11: a step up that has to be undone doubles the wait before the next try", () => {
  const { view } = adaptiveView();
  const adaptive = new AdaptiveResolution(view, { startS: 0 });
  chip(adaptive, 24, slowS + settleS);
  assert.equal(adaptive.scale, 0.85);
  chip(adaptive, 24, fastS + settleS + 0.2);
  assert.equal(adaptive.scale, 1, "quick again: back up after the usual wait");
  chip(adaptive, 24, slowS + settleS + 0.2); // and at once too slow at full size
  assert.equal(adaptive.scale, 0.85);
  assert.equal(adaptive.snapshot().step_up_wait_s, fastS * 2);
  chip(adaptive, 24, fastS + settleS + 0.2);
  assert.equal(adaptive.scale, 0.85, "no flip back after the usual wait");
  chip(adaptive, 16, fastS);
  assert.equal(adaptive.scale, 1, "but after twice it");
  // a step up that holds brings the usual wait back
  chip(adaptive, 16, retryS + 1);
  assert.equal(adaptive.snapshot().step_up_wait_s, fastS);
  // the wait never grows past its limit
  const stubborn = new AdaptiveResolution(view, { startS: 0, maxFastS: 16 });
  chip(stubborn, 24, 150);
  assert.equal(stubborn.snapshot().step_up_wait_s, 16);
  // and a chip that needs one step only changes size a few times in ten minutes
  const settled = new AdaptiveResolution(view, { log: 100 });
  chip(settled, 24, 600);
  assert.ok(settled.snapshot().changes.length <= 13, `${settled.snapshot().changes.length} changes`);
});

test("12: the dynamic resolution reports its state and its latest changes", () => {
  const { view } = adaptiveView();
  const adaptive = new AdaptiveResolution(view, { startS: 0 });
  assert.deepEqual(adaptive.snapshot().changes, []);
  chip(adaptive, 34, 2 * (slowS + settleS) + 1);
  const state = adaptive.snapshot();
  assert.equal(state.scale, 0.7);
  assert.deepEqual(
    state.changes.map((c) => [c.from, c.to]),
    [
      [1, 0.85],
      [0.85, 0.7],
    ],
  );
  assert.ok(state.changes[0].at_s >= slowS && state.changes[1].at_s > state.changes[0].at_s + slowS);
  assert.ok(state.average_ms > 16 && state.average_ms < 21, `${state.average_ms}`);
  assert.deepEqual([state.enabled, state.held, state.goal_ms], [true, false, 1000 / 60]);
  state.changes.length = 0;
  assert.equal(adaptive.snapshot().changes.length, 2, "a copy, not the log itself");
  const short = new AdaptiveResolution(view, { startS: 0, log: 1 });
  chip(short, 34, 2 * (slowS + settleS) + 1);
  assert.equal(short.snapshot().changes.length, 1);
  assert.equal(short.snapshot().changes[0].to, 0.7);
});

test("12b: a device that fewer pixels do not help gets its full resolution back, and is left alone", () => {
  const { view, resizes } = adaptiveView();
  const adaptive = new AdaptiveResolution(view, { startS: 0 });
  run(adaptive, 33.4, 12); // (a busy page thread, or a browser saving power at 30 frames a second)
  assert.deepEqual(
    adaptive.snapshot().changes.map((c) => c.to),
    [0.85, 0.7, 1],
  );
  assert.ok(adaptive.snapshot().rest_s > restS - 10);
  run(adaptive, 33.4, restS - 12);
  assert.equal(resizes(), 3, "no second try within a minute");
  run(adaptive, 33.4, 20);
  assert.equal(resizes(), 6);
  assert.equal(adaptive.scale, 1);
  assert.ok(adaptive.snapshot().rest_s > 1.5 * restS, "and a longer wait after each");
  // most of ten such minutes are at the full resolution
  const long = new AdaptiveResolution(view);
  let lowered = 0;
  for (let t = 0; t < 600; t += 0.0334) if (long.update(33.4) < 1) lowered += 0.0334;
  assert.ok(lowered < 30, `${lowered.toFixed(1)} s of 600`);
});

test("12b2: a device several times slower than its goal is judged by how long its frames really are", () => {
  const { view } = adaptiveView();
  const slow = new AdaptiveResolution(view, { startS: 0 });
  chip(slow, 300, 40); // (three frames a second: every length is past the cap for a single long frame)
  assert.equal(slow.scale, 0.6, JSON.stringify(slow.snapshot().changes));
  chip(slow, 300, 60);
  assert.equal(slow.scale, 0.6, "and it stays there");
  const busy = new AdaptiveResolution(view, { startS: 0 });
  run(busy, 200, 20);
  assert.equal(busy.scale, 1, "one whose page is that slow still gets its pixels back");
  // one long frame among quick ones still changes nothing
  const once = new AdaptiveResolution(view, { startS: 0 });
  for (let i = 0; i < 40; i++) {
    run(once, 1000 / 60, 1);
    once.update(900);
  }
  assert.deepEqual(once.snapshot().changes, []);
});

test("12c: a phone is judged by a phone's goal, and both goals are the device check's", () => {
  for (const kind of ["mobile", "desktop"]) assert.equal(GOAL_FPS[kind], DEVICES[kind].fps);
  const { view } = adaptiveView();
  const phone = new AdaptiveResolution(view, { startS: 0, goalMs: 1000 / GOAL_FPS.mobile });
  run(phone, 34, 20);
  assert.equal(phone.scale, 1, "30 frames a second is a phone's goal");
  run(phone, 50, slowS + settleS);
  assert.equal(phone.scale, 0.85);
});

test("12d: photos, replays and a turned-off setting have the preset's own resolution", () => {
  const { view, renderer } = adaptiveView();
  const adaptive = new AdaptiveResolution(view, { startS: 0 });
  chip(adaptive, 34, 2 * (slowS + settleS) + 1);
  assert.equal(adaptive.scale, 0.7);
  adaptive.hold(true);
  assert.deepEqual([adaptive.scale, view.resolutionScale, renderer.getPixelRatio()], [1, 1, 1]);
  run(adaptive, 60, 20);
  assert.equal(adaptive.scale, 1, "nothing changes while it is held");
  adaptive.hold(false);
  assert.equal(adaptive.scale, 0.7, "and the drive has its own back afterwards");
  adaptive.setEnabled(false);
  assert.deepEqual([adaptive.scale, view.resolutionScale, renderer.getPixelRatio()], [1, 1, 1]);
  run(adaptive, 60, 20);
  adaptive.hold(true);
  adaptive.hold(false);
  assert.equal(adaptive.scale, 1);
  assert.equal(adaptive.snapshot().enabled, false);
});

test("12e: timed drives, recorded comparisons and scripted browsers keep one resolution unless the link asks", () => {
  assert.equal(followsDevice({}), true, "a drive follows the device");
  assert.equal(followsDevice({ setting: false }), false);
  assert.equal(followsDevice({ link: "0" }), false);
  for (const fixed of ["timed", "recorded", "scripted"]) {
    assert.equal(followsDevice({ [fixed]: true }), false, fixed);
    assert.equal(followsDevice({ [fixed]: true, link: "1" }), true);
  }
});

const { atmosphereFor } = await import("../static/js/render/atmosphere.js");
const { describeAtmosphere, fogVisibility } = await import("../static/js/render/atmosphere-report.js");

test("13: report gathers what the view can say about itself", () => {
  const { view } = fakeView();
  view.tuneShadows(false);
  view.atmosphere = atmosphereFor(15.5, "dry");
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  mesh.name = "Crate";
  mesh.position.y = 2;
  view.scene.add(mesh);
  view.updateCamera(car, 1 / 60);
  const report = view.report();
  assert.deepEqual(Object.keys(report), [
    "camera",
    "quality",
    "atmosphere",
    "shadows",
    "scenery",
    "census",
    "memory",
    "inspection",
  ]);
  assert.equal(report.camera.mode, "chase");
  assert.equal(report.quality.quality, "high");
  assert.equal(report.atmosphere.weather, "dry");
  assert.equal(report.shadows.length, SUN_CASCADES.length);
  assert.equal(report.scenery.chunks, 0);
  assert.equal(report.census.meshes, 1);
  assert.ok(report.memory.total_bytes > 0);
  assert.equal(report.inspection.clean, true);
  assert.equal(report.inspection.errors, 0);
  assert.equal(JSON.parse(JSON.stringify(report)).census.meshes, 1, "JSON-ready");
  mesh.position.x = NaN;
  assert.equal(view.report().inspection.counts.nan_transform, 1);
});

test("14: fogVisibility turns a fog density into metres", () => {
  assert.ok(Math.abs(fogVisibility(0.0016) - 1081.7) < 1);
  assert.ok(Math.abs(fogVisibility(0.02) - 86.5) < 0.1);
  assert.equal(fogVisibility(0), Infinity);
  assert.equal(fogVisibility(NaN), Infinity);
  // at that distance 5% of the contrast is left
  const d = fogVisibility(0.01);
  assert.ok(Math.abs(Math.exp(-((0.01 * d) ** 2)) - 0.05) < 1e-9);
  const dry = atmosphereFor(12, "dry"),
    fog = atmosphereFor(12, "fog");
  assert.ok(fogVisibility(fog.fogDensity) < fogVisibility(dry.fogDensity) / 3, "fog shortens it severalfold");
});

test("15: describeAtmosphere gives the light as plain numbers", () => {
  const noon = describeAtmosphere(atmosphereFor(12, "dry")),
    evening = describeAtmosphere(atmosphereFor(18.5, "dry")),
    night = describeAtmosphere(atmosphereFor(1, "dry")),
    fog = describeAtmosphere(atmosphereFor(12, "fog"));
  assert.ok(noon.sun_elevation_deg > 20, `${noon.sun_elevation_deg} degrees at noon`);
  assert.ok(evening.sun_elevation_deg < noon.sun_elevation_deg);
  assert.ok(night.sun_elevation_deg < 0, "the sun is under the horizon at one in the morning");
  assert.ok(night.night > noon.night);
  assert.ok(night.key_elevation_deg > 0, "the key light at night is the moon, above the horizon");
  assert.ok(noon.key_intensity > night.key_intensity);
  assert.equal(fog.weather, "fog");
  assert.ok(fog.visibility_m < noon.visibility_m);
  assert.ok(noon.sun_bearing_deg >= 0 && noon.sun_bearing_deg < 360);
  for (const value of Object.values(noon)) assert.ok(value === null || ["number", "string"].includes(typeof value));
  assert.equal(describeAtmosphere(null), null);
  assert.equal(describeAtmosphere({}).visibility_m, null);
});
