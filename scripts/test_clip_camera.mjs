// node --experimental-default-type=module scripts/test_clip_camera.mjs
// Exercise the actual SceneView rigs and projection, without drawing the street.
import { test } from "node:test";
import assert, { near, same } from "./safe_assert.mjs";
import "./render_actor_test_support.mjs";
import { ClipCamera, CLIP_CAMERAS } from "../static/js/ui/clip-camera.js";
import { VEHICLE_MODELS } from "../static/js/sim/vehicle-models.js";
import { ChaseCamera } from "../static/js/render/chase-camera.js";
import { OrbitCamera } from "../static/js/render/orbit-camera.js";
import { CinematicCamera } from "../static/js/render/cinematic-camera.js";

const THREE = await import("three");
const { SceneView } = await import("../static/js/render/scene.js");
const { createCarMesh, syncCar } = await import("../static/js/render/cars.js");
const WIDE = 16 / 9;
const PHONE = 390 / 844;
const moves = ["sweep", "crane", "profile", "hero"];
const car = { x: 3, y: 0, psi: 0, v: 9, r: 0.2, ax: 1, latAccel: 2, spec: VEHICLE_MODELS[1].spec };

function makeView(aspect = WIDE) {
  const view = Object.assign(Object.create(SceneView.prototype), {
    mode: "chase",
    camera: new THREE.PerspectiveCamera(58, aspect, 0.3, 6000),
    camPos: new THREE.Vector3(),
    camLook: new THREE.Vector3(),
    chase: new ChaseCamera(),
    orbit: new OrbitCamera(),
    cinematic: new CinematicCamera(),
    sky: new THREE.Object3D(),
    followShadow() {},
  });
  view.updateCamera(car, 0);
  return view;
}

function draw(clip, camera, progress, ego = car, crop, duration = 4) {
  clip.apply({ index: 0, camera, progress, at: 115, to: 115 + duration }, crop);
  const { view } = clip;
  view.updateCamera(ego, 0);
  assert.ok(view.arrived, camera);
  return [...view.camera.position.toArray(), ...view.camera.quaternion.toArray(), view.camera.fov, view.camera.zoom];
}

test("revisiting any frame after another pose or cut gives the same camera", () => {
  const view = makeView();
  view.setCamera("driver");
  view.updateCamera(car, 0.1);
  assert.ok(!view.arrived, "an unfinished glide");
  const clip = new ClipCamera(view);
  const cameras = Object.keys(CLIP_CAMERAS);
  assert.deepEqual(cameras, ["chase", "hood", "wheel", "rear", ...moves]);
  for (const camera of cameras) {
    const frame = draw(clip, camera, 0.35);
    assert.equal(view.mode, moves.includes(camera) ? "orbit" : camera);
    draw(clip, camera, 0.6, { ...car, psi: 2, x: 4, r: -0.2, v: 3 });
    assert.deepEqual(draw(clip, camera, 0.35), frame, camera);
    draw(clip, camera === "profile" ? "chase" : "profile", 0.2);
    assert.deepEqual(draw(clip, camera, 0.35), frame, camera);
  }
});

test("short shots cover part of the arc, reduced motion holds the middle", () => {
  const view = makeView();
  const clip = new ClipCamera(view);
  for (const camera of moves) {
    const start = draw(clip, camera, 0);
    const middle = draw(clip, camera, 0.5);
    const end = draw(clip, camera, 1);
    assert.notDeepEqual(start, end);
    const range = (a, b) => Math.hypot(...a.slice(0, 3).map((v, i) => v - b[i]));
    const short = draw(clip, camera, 0, car, WIDE, 0.5);
    assert.ok(range(short, middle) < range(start, middle) / 3, camera);
    view.cameraMotion = false;
    assert.deepEqual(draw(clip, camera, 0), middle);
    assert.deepEqual(draw(clip, camera, 1), middle);
    view.cameraMotion = true;
  }
});

test("a clean hood shot keeps the bottom of the picture on the car beyond the near plane", () => {
  const ray = new THREE.Raycaster();
  for (const { id, spec } of VEHICLE_MODELS) {
    const mesh = createCarMesh(0x3366aa, "ego", id);
    const hood = mesh.getObjectByName("bodywork");
    for (const aspect of [PHONE, 9 / 16, 1, WIDE]) {
      const view = makeView(aspect);
      view.vehicleCamera = mesh.userData.hoodCamera;
      const clip = new ClipCamera(view);
      for (const [ax, latAccel] of [
        [0, 0],
        [10, 0],
        [8, -8],
        [-10, 0],
        [0, 10],
      ]) {
        const ego = { ...car, spec, delta: 0, ax, latAccel };
        mesh.userData.prevV = null;
        syncCar(mesh, ego, 0, 0, 0, true);
        mesh.updateMatrixWorld(true);
        draw(clip, "hood", 0.5, ego, aspect);
        const { camera } = view;
        camera.updateMatrixWorld();
        const forward = camera.getWorldDirection(new THREE.Vector3());
        // A wide lens can see past the sides of the car. Check the full width in portrait.
        for (const x of [-1, -0.5, 0, 0.5, 1]) {
          ray.setFromCamera({ x: x * Math.min(1, 0.6 / aspect), y: -1 }, camera);
          const hit = ray.intersectObject(hood, false)[0];
          const depth = hit ? hit.distance * forward.dot(ray.ray.direction) : 0;
          assert.ok(depth > camera.near, `${id} at ${aspect}, ${ax}/${latAccel}, ray ${x}, depth ${depth}`);
        }
      }
      clip.restore();
      same(view.vehicleCamera, mesh.userData.hoodCamera);
    }
  }
});

// Project the corners of the whole car into the part of the drawing buffer kept by the clip.
function extent(camera, ego, height, crop) {
  const { length, rearOverhang, width } = ego.spec;
  camera.updateMatrixWorld();
  let edge = 0;
  for (const x of [-rearOverhang, length - rearOverhang])
    for (const y of [-width / 2, width / 2])
      for (const z of [0, height]) {
        const p = new THREE.Vector3(ego.x + x, z, -ego.y - y).project(camera);
        assert.ok(p.z > -1 && p.z < 1);
        edge = Math.max(
          edge,
          Math.abs(p.x) * Math.max(1, camera.aspect / crop),
          Math.abs(p.y) * Math.max(1, crop / camera.aspect),
        );
      }
  return edge;
}

test("all garage cars fit a phone, a square and a wide clip in either screen orientation", () => {
  for (const screen of [PHONE, WIDE]) {
    const view = makeView(screen);
    const clip = new ClipCamera(view);
    for (const { id, spec, height } of VEHICLE_MODELS) {
      const ego = { ...car, spec };
      view.vehicleHeight = height;
      for (const crop of [PHONE, 9 / 16, 1, WIDE])
        for (const camera of ["chase", ...moves])
          for (let tick = 0; tick <= 20; tick++) {
            draw(clip, camera, tick / 20, ego, crop);
            const edge = extent(view.camera, ego, height, crop);
            assert.ok(edge > 0.1 && edge < 0.99, `${id} ${camera} at ${tick}/20, ${screen} to ${crop}, edge ${edge}`);
          }
    }
  }
});

test("the orbit stops before a wall, keeps the car in frame and clears on a seek", () => {
  const view = makeView();
  const clip = new ClipCamera(view);
  const clear = draw(clip, "profile", 0.5);
  const wall = {
    kind: "building",
    pts: [
      [-10, 4.9],
      [10, 4.9],
      [10, 7],
      [-10, 7],
    ],
  };
  view.chaseObstacles = { query: () => [wall] };
  draw(clip, "profile", 0.5);
  assert.ok(-view.camera.position.z < 4.5 && -view.camera.position.z > 4.3);
  assert.ok(view.camera.zoom < clear.at(-1));
  assert.ok(extent(view.camera, car, 1.45, WIDE) < 1);
  const later = draw(clip, "profile", 0.5, { ...car, x: 40 });
  for (let i = 1; i < later.length; i++) near(later[i], clear[i]);
});

// The recording holds one pose each half second. Draw the actual rigs between those
// checkpoints at video rate and after a backwards seek.
function recorded(at) {
  return Array.from({ length: 9 }, (_, i) => ({ t: 115 + i / 2, state: { world: { ego: at(i / 2) } } }));
}

test("the Chase lens carries speed through a cut and its springs follow a turn and reverse", () => {
  const at = (t) => ({ ...car, x: 3 + t, psi: 0.4 * t, v: 9 - 4 * t, ax: -4, r: 0.4 });
  const view = makeView();
  const clip = new ClipCamera(view, recorded(at));
  const first = draw(clip, "chase", 0, at(0));
  assert.ok(view.camera.fov > 62);
  let last = first;
  for (let i = 1; i <= 96; i++) {
    const t = i / 24;
    const frame = draw(clip, "chase", t / 4, at(t));
    const movement = Math.hypot(...frame.slice(0, 3).map((v, j) => v - last[j]));
    assert.ok(movement < 0.32, `jumped ${movement} m at ${t} s`);
    if (i === 24) assert.ok(view.chase.heading > 0.2 && view.chase.heading < at(t).psi);
    if (i === 68) assert.ok(view.chase.reverse > 0 && view.chase.reverse < 1);
    last = frame;
  }
  assert.ok(view.chase.reverse > 0.98);
  assert.deepEqual(draw(clip, "chase", 0, at(0)), first);
});

test("Profile anticipates a corner and a post and returns smoothly on the far side", () => {
  const at = (t) => ({ ...car, x: 4 * t - 9.35, v: 4, r: 0, ax: 0 });
  for (const obstacle of [
    {
      kind: "building",
      pts: [
        [-1, 4.9],
        [1, 4.9],
        [1, 7],
        [-1, 7],
      ],
    },
    { kind: "lamp_post", x: 0, y: 5.5, radius: 0.25 },
  ]) {
    const view = makeView();
    view.chaseObstacles = { query: () => [obstacle] };
    const clip = new ClipCamera(view, recorded(at));
    let last = draw(clip, "profile", 0, at(0));
    const clear = last.at(-1);
    for (let i = 1; i <= 96; i++) {
      const t = i / 24;
      const frame = draw(clip, "profile", t / 4, at(t));
      const shift = Math.abs(frame[2] - last[2]);
      assert.ok(shift < 0.55, `${obstacle.kind} moved the camera ${shift} m sideways at ${t} s`);
      if (i === 48) assert.ok(-frame[2] < 4.65 && frame.at(-1) < clear);
      last = frame;
    }
    near(last.at(-1), clear);
    const mid = draw(clip, "profile", 0.5, at(2));
    draw(clip, "chase", 0.8, at(3.2));
    assert.deepEqual(draw(clip, "profile", 0.5, at(2)), mid);
  }
});

test("leaving restores the previous orbit, lens, motion setting and cinematic shot", () => {
  const view = makeView();
  view.orbit.lookFrom("right");
  view.camera.zoom = 1.3;
  view.camera.updateProjectionMatrix();
  view.photoFov = 41;
  view.setCamera("cinematic");
  view.cinematic.setShots(["hero", "aerial"]);
  view.updateCamera(car, 0);
  view.nextShot();
  view.updateCamera(car, 0);
  view.updateCamera(car, 2);
  const orbit = view.orbit;
  const shot = view.cinematic.info();
  const clip = new ClipCamera(view);
  draw(clip, "crane", 0.1, car, PHONE);
  assert.ok(!view.orbit.turntable);
  view.cameraMotion = false;
  clip.restore();
  view.updateCamera(car, 0);
  assert.equal(view.mode, "cinematic");
  assert.deepEqual(view.cinematic.info(), shot);
  assert.equal(view.cameraMotion, false);
  same(view.orbit, orbit);
  near(view.orbit.azimuth, -Math.PI / 2);
  assert.ok(view.orbit.turntable);
  assert.equal(view.camera.fov, 41);
  near(view.camera.zoom, 1.3);
});
