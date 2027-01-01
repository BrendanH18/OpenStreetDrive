import { test } from "node:test";
import assert, { near, same } from "./safe_assert.mjs";
import "./render_actor_test_support.mjs";
import { ClipCamera, CLIP_CAMERAS } from "../static/js/ui/clip-camera.js";
import { CLIP, DRIVER_FOV, fovForAspect } from "../static/js/render/camera-lens.js";
import { VEHICLE_MODELS } from "../static/js/sim/vehicle-models.js";

const THREE = await import("three");
const { cameraView } = await import("./camera_test_support.mjs");
const { addHeadlights, createCarMesh, syncCar } = await import("../static/js/render/cars.js");
const { CABIN_LAYER, DriverSeat, STEERING_RATIO } = await import("../static/js/render/driver-seat.js");
const WIDE = 16 / 9;
const PHONE = 390 / 844;
const moves = ["sweep", "crane", "profile", "hero", "aerial", "curb", "dolly", "reveal"];
const car = { x: 3, y: 0, psi: 0, v: 9, r: 0.2, ax: 1, latAccel: 2, spec: VEHICLE_MODELS[1].spec };

function makeView(aspect = WIDE) {
  const view = cameraView(new THREE.PerspectiveCamera(58, aspect, 0.3, 6000));
  view.renderer = {};
  view.mode = "chase";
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
  new DriverSeat(view).take(createCarMesh(0x3366aa, "ego", "sedan"));
  view.setCamera("driver");
  view.updateCamera(car, 0.1);
  assert.ok(!view.arrived, "an unfinished glide");
  const clip = new ClipCamera(view);
  const cameras = Object.keys(CLIP_CAMERAS);
  assert.deepEqual(cameras, ["chase", "driver", "hood", "wheel", "rear", ...moves]);
  for (const camera of cameras) {
    const frame = draw(clip, camera, 0.35);
    assert.equal(view.mode, moves.includes(camera) ? "orbit" : camera);
    draw(clip, camera, 0.6, { ...car, psi: 2, x: 4, r: -0.2, v: 3 });
    assert.deepEqual(draw(clip, camera, 0.35), frame, camera);
    draw(clip, camera === "profile" ? "chase" : "profile", 0.2);
    assert.deepEqual(draw(clip, camera, 0.35), frame, camera);
  }
});

test("Driver cuts switch the cabin, wheel and both mirrors on the same frame, including on exit", () => {
  const view = makeView();
  const seat = new DriverSeat(view);
  const mesh = createCarMesh(0x3366aa, "ego", "sedan");
  addHeadlights(mesh);
  const { body, egoEffects } = mesh.userData;
  const windows = body.getObjectByName("windows");
  const render = (ego, inside, dt = 0) => {
    seat.update(mesh, ego, dt, () => ({}));
    syncCar(mesh, ego, 0, 0, 0, true);
    view.updateCamera(ego, dt);
    assert.ok(view.arrived);
    assert.equal(seat.seated, inside);
    assert.equal(seat.group.visible, inside);
    assert.equal(windows.visible, !inside);
    assert.equal(egoEffects.driver.visible, !inside);
    assert.equal(view.camera.near, inside ? CLIP.driver.near : CLIP.near);
    if (inside) near(seat.wheel.rotation.x, -ego.delta * STEERING_RATIO);
    const due = view.mirrors.due();
    assert.deepEqual(
      due.map((mirror) => mirror.name),
      inside ? ["centre", "left"] : [],
    );
    // Stand in for the two completed GPU passes. The next pose must replace both pictures.
    for (const mirror of due) {
      mirror.stale = false;
      mirror.material.uniforms.drawn.value = 1;
    }
  };
  const left = { ...car, delta: 0.1 };
  const right = { ...car, delta: -0.12, x: 6, r: -0.3 };
  view.setCamera("driver");
  render(left, true);
  const live = view.rigs;
  const clip = new ClipCamera(view);
  const driver = { camera: "driver", progress: 0, at: 115, to: 119 };
  clip.apply(driver);
  render(left, true);
  let passes = 0;
  for (let i = 1; i <= 12; i++) {
    clip.apply({ ...driver, progress: i / 96 }, WIDE, 115 + i / 24, false);
    passes += view.mirrors.due().length;
  }
  assert.equal(passes, 4, "continuous preview on Low draws one mirror every third frame");
  for (const [camera, progress] of [
    ["driver", 0.25],
    ["driver", 0.75],
    ["driver", 0.25],
    ["hood", 0.3],
    ["driver", 0.75],
    ["sweep", 0.9],
  ]) {
    clip.apply({ camera, progress, at: 115, to: 119 });
    render(progress > 0.5 ? right : left, camera === "driver");
  }
  clip.restore();
  same(view.rigs, live);
  render(left, true, 1 / 60);
  assert.ok(view.mirrors.due().length <= 1, "normal alternating mirror updates resume");
});

test("Driver keeps the live seat lens, wheel and mirrors through a centred crop on either screen", () => {
  for (const { id, spec } of VEHICLE_MODELS) {
    const mesh = createCarMesh(0x3366aa, "ego", id);
    const ego = { ...car, spec, delta: 0, ax: 0, latAccel: 0, r: 0 };
    const view = makeView();
    const seat = new DriverSeat(view);
    const clip = new ClipCamera(view);
    const { camera } = view;
    for (const screen of [PHONE, WIDE]) {
      camera.aspect = screen;
      camera.updateProjectionMatrix();
      for (const crop of [PHONE, 9 / 16, 1, WIDE]) {
        clip.apply({ camera: "driver", progress: 0, at: 115, to: 119 }, crop);
        seat.update(mesh, ego, 0, () => ({}));
        syncCar(mesh, ego, 0, 0, 0, true);
        mesh.updateMatrixWorld(true);
        view.updateCamera(ego, 0);
        camera.updateMatrixWorld();
        const h = Math.min(1, screen / crop);
        const w = Math.min(1, crop / screen);
        const angle = (360 / Math.PI) * Math.atan(h / camera.projectionMatrix.elements[5]);
        near(angle, fovForAspect(DRIVER_FOV, crop, "driver"));
        if (screen === WIDE && crop === WIDE) near(camera.near, 0.2);
        if (crop < 1) near(camera.near, 0.07);
        const visible = (part) => {
          assert.ok(part.layers.test(camera.layers));
          const points = part.geometry.attributes.position;
          const p = new THREE.Vector3();
          for (let i = 0; i < points.count; i++) {
            p.fromBufferAttribute(points, i).applyMatrix4(part.matrixWorld).project(camera);
            if (Math.abs(p.x) < w && Math.abs(p.y) < h && Math.abs(p.z) < 1) return true;
          }
          return false;
        };
        assert.ok(visible(seat.wheel), `${id} steering wheel at ${crop}`);
        assert.ok(visible(seat.group.getObjectByName("centre-mirror")), `${id} rear view at ${crop}`);
        assert.ok(visible(seat.group.getObjectByName("left-mirror")), `${id} door mirror at ${crop}`);
        const ray = new THREE.Raycaster();
        ray.layers.set(CABIN_LAYER);
        ray.setFromCamera({ x: 0, y: 0 }, camera);
        assert.equal(ray.intersectObject(seat.group).length, 0, `${id} road ahead`);
        if (id === "compact" && crop < 1) {
          ray.setFromCamera({ x: 0, y: h }, camera);
          const roof = ray.intersectObject(seat.group)[0];
          assert.ok(roof && roof.point.project(camera).z > -1, "the portrait lens keeps the roof lining intact");
        }
      }
    }
    clip.restore();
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
  const c = Math.cos(ego.psi);
  const s = Math.sin(ego.psi);
  camera.updateMatrixWorld();
  let edge = 0;
  for (const x of [-rearOverhang, length - rearOverhang])
    for (const y of [-width / 2, width / 2])
      for (const z of [0, height]) {
        const p = new THREE.Vector3(ego.x + x * c - y * s, z, -ego.y - x * s - y * c).project(camera);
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

test("steering and suspension survive a paused Driver cut and a backwards seek", () => {
  const at = (t) => ({ ...car, x: 5 * t, latAccel: 2 - t, ax: 3 - 2 * t, delta: t * 0.1 });
  const view = makeView();
  const seat = new DriverSeat(view);
  const mesh = createCarMesh(0x3366aa, "ego", "sedan");
  addHeadlights(mesh);
  view.setCamera("driver");
  seat.update(mesh, car, 0, () => ({}));
  const clip = new ClipCamera(view, recorded(at));
  const body = mesh.userData;
  const frame = (t, camera = "driver") => {
    const ego = at(t);
    clip.apply({ camera, progress: t / 4, at: 115, to: 119 });
    seat.update(mesh, ego, 0, () => ({}));
    syncCar(mesh, ego, 0, t, 0, true);
    view.updateCamera(ego, 0);
    if (camera === "driver") near(seat.wheel.rotation.x, -STEERING_RATIO * ego.delta);
    return { springs: [body.pitch, body.roll, body.pitchRate, body.rollRate], pivot: body.pivot.quaternion.toArray() };
  };
  const outside = frame(1.25, "hero");
  const first = frame(1.25);
  assert.notDeepEqual(first.pivot, outside.pivot);
  assert.deepEqual(first.springs, outside.springs);
  assert.deepEqual(frame(1.25, "hero"), outside, "cutting back at the same time restores the exterior suspension");
  assert.notDeepEqual(frame(3.75), first);
  assert.deepEqual(frame(1.25), first);
  view.cameraMotion = false;
  frame(0.125);
});

test("Driver looks through the recorded turn at the same angle after a seek or a cut", () => {
  const at = (t) => ({ ...car, x: t * 3, r: 0.1 * (2 - t), latAccel: 2 - t, ax: t - 2 });
  const view = makeView();
  new DriverSeat(view).take(createCarMesh(0x3366aa, "ego", "sedan"));
  const clip = new ClipCamera(view, recorded(at));
  const driver = (t) => draw(clip, "driver", t / 4, at(t));
  const aim = () => view.camera.getWorldDirection(new THREE.Vector3()).z;
  const bend = driver(2);
  assert.ok(aim() < -0.04, "the head is still looking left as the car straightens");
  driver(4);
  assert.ok(aim() > 0.04, "the head follows the turn to the right");
  assert.deepEqual(driver(2), bend);
  draw(clip, "rear", 0);
  for (let i = 0; i <= 48; i++) driver(i / 24);
  assert.deepEqual(driver(2), bend);
  view.cameraMotion = false;
  driver(4);
  near(aim(), 0);
  view.cameraMotion = true;
  assert.deepEqual(driver(2), bend);
  clip.restore();

  const jump = (t) => ({ ...car, x: t < 2 ? 0 : 80, r: t < 2 ? 0.2 : -0.2 });
  const placed = new ClipCamera(view, recorded(jump));
  draw(placed, "driver", 0.5, jump(2));
  assert.ok(aim() > 0.1, "after a placement the head no longer follows the previous road");
});

test("Aerial holds north through the bend and releases the bearing at a cut", () => {
  const at = (t) => ({ ...car, x: 3 + t, psi: 0.6 * t });
  const view = makeView();
  const clip = new ClipCamera(view, recorded(at));
  const aim = () => view.camera.getWorldDirection(new THREE.Vector3());
  for (const motion of [true, false]) {
    view.cameraMotion = motion;
    for (const t of [0, 1.25, 4, 0.9]) {
      draw(clip, "aerial", t / 4, at(t));
      const look = aim();
      near(look.x, 0);
      assert.ok(look.y < -0.95 && look.z < 0);
    }
    draw(clip, "reveal", 0, at(0));
    assert.ok(aim().x > 0.9);
  }
});

test("Aerial clears a low road sign even when the car passes between the 24 Hz probes", () => {
  const at = (t) => ({ ...car, x: 18 * t, v: 18, r: 0 });
  const view = makeView();
  view.cameraMotion = false;
  const clip = new ClipCamera(view, recorded(at));
  const post = { kind: "sign_post", x: at(2.1).x + car.spec.length / 2 - car.spec.rearOverhang, y: -2, radius: 0.035 };
  const clear = draw(clip, "aerial", 2.1 / 4, at(2.1));
  view.chaseObstacles = { query: () => [post] };
  for (const t of [2.07, 2.1, 2.13]) {
    const frame = draw(clip, "aerial", t / 4, at(t));
    for (let i = 1; i < frame.length; i++) near(frame[i], clear[i]);
  }
});

test("close walls lift the orbit clear and leave even the nearest corners of a pickup in shot", () => {
  const { spec, height } = VEHICLE_MODELS.find((m) => m.id === "pickup");
  const ego = { ...car, spec, x: 0, v: 0 };
  const frames = recorded(() => ego);
  for (const [camera, wall] of [
    ["curb", -2],
    ["dolly", 5.2],
    ["reveal", -2],
  ]) {
    const side = camera === "curb";
    const point = (d, t) => (side ? [t, d] : [d, t]);
    const far = wall + Math.sign(wall);
    const pts = [point(wall, -10), point(wall, 10), point(far, 10), point(far, -10)];
    const view = makeView();
    view.vehicleHeight = height;
    view.chaseObstacles = { query: () => [{ kind: "building", pts }] };
    const clip = new ClipCamera(view, frames);
    for (const motion of [true, false]) {
      view.cameraMotion = motion;
      for (const crop of [PHONE, WIDE]) {
        for (const progress of [0, 0.5, 1]) {
          const [x, up, z] = draw(clip, camera, progress, ego, crop);
          assert.ok((side ? -z : x) * Math.sign(wall) < Math.abs(wall) - 0.3, camera);
          assert.ok(up > height, camera);
          const edge = extent(view.camera, ego, height, crop);
          assert.ok(edge < 0.99 && edge > 0.1, `${camera} at ${progress}, ${crop}, edge ${edge}`);
        }
      }
    }
  }
});

test("Dolly keeps the focal plane the same size as the background grows, even next to a wall", () => {
  const view = makeView();
  const clip = new ClipCamera(view);
  const centre = car.x + car.spec.length / 2 - car.spec.rearOverhang;
  function measure(t) {
    draw(clip, "dolly", t);
    const { camera } = view;
    camera.updateMatrixWorld();
    const project = (x) => Math.abs(new THREE.Vector3(x, 1.45 * 0.55, 1).project(camera).x);
    return { x: camera.position.x, subject: project(centre), behind: project(centre - 20) };
  }
  const first = measure(0);
  const last = measure(1);
  near(first.subject, last.subject);
  assert.ok(last.x - first.x > 8 && last.behind > 1.5 * first.behind);
  const wall = {
    kind: "building",
    pts: [
      [15, -2],
      [16, -2],
      [16, 2],
      [15, 2],
    ],
  };
  view.chaseObstacles = { query: () => [wall] };
  const blocked = measure(1);
  assert.ok(blocked.x < 15 && blocked.x > first.x);
  near(first.subject, blocked.subject);
});

test("Curb travels above the passenger side and Reveal rises behind the car", () => {
  const clip = new ClipCamera(makeView());
  const [x, y, z] = draw(clip, "curb", 0);
  const end = draw(clip, "curb", 1);
  assert.ok(x > car.x && end[0] < car.x && Math.min(y, end[1]) > 4 && Math.min(z, end[2]) > 5);
  const low = draw(clip, "reveal", 0);
  const high = draw(clip, "reveal", 1);
  assert.ok(high[0] < low[0] && low[0] < car.x && low[1] < 2 && high[1] > 9);
});

test("Curb clears overhanging branches even when the trunk is beyond the camera", () => {
  const at = (t) => ({ ...car, x: 8 * (t - 2), v: 8, r: 0 });
  const tree = { x: 1, y: -8, radius: 4, bottom: 3 };
  const view = makeView();
  const clip = new ClipCamera(view, recorded(at));
  const clear = draw(clip, "curb", 0.5, at(2));
  view.chaseObstacles = { query: () => [], canopy: { reach: tree.radius, near: () => [tree] } };
  const under = draw(clip, "curb", 0.5, at(2));
  assert.ok(clear[2] > 7 && under[2] < 4);
  assert.ok(extent(view.camera, at(2), 1.45, WIDE) < 1);
  draw(clip, "dolly", 0, at(0));
  assert.deepEqual(draw(clip, "curb", 0.5, at(2)), under);
  tree.bottom = 12;
  assert.deepEqual(draw(clip, "curb", 0.5, at(2)), clear);
});

test("the long pickup stays in shot as the tracking cameras swing around a turn", () => {
  const { spec, height } = VEHICLE_MODELS.find((m) => m.id === "pickup");
  for (const turn of [1, -1]) {
    const at = (t) => ({
      ...car,
      spec,
      x: 6 * Math.sin(t),
      y: turn * 6 * (1 - Math.cos(t)),
      psi: turn * t,
      r: turn,
      v: 6,
    });
    const view = makeView();
    view.vehicleHeight = height;
    const clip = new ClipCamera(view, recorded(at));
    for (const camera of ["aerial", "curb", "dolly", "reveal"]) {
      for (let i = 0; i <= 48; i++) {
        const ego = at(i / 12);
        draw(clip, camera, i / 48, ego);
        const edge = extent(view.camera, ego, height, WIDE);
        assert.ok(edge < 0.99, `${camera} ${turn} at ${i}/48, edge ${edge}`);
      }
    }
  }
});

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
