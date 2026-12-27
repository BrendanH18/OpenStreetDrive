import assert from "node:assert/strict";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const { cameraView } = await import("./camera_test_support.mjs");
const { CHASE } = await import("../static/js/render/chase-camera.js");
const { CinematicCamera } = await import("../static/js/render/cinematic-camera.js");
const { BLEND } = await import("../static/js/render/view-blend.js");

const SPEC = { length: 4.5, rearOverhang: 0.9, wheelbase: 2.7, width: 1.9 };
const HZ = 60;

function makeView(aspect = 1.6) {
  const camera = new THREE.PerspectiveCamera(58, aspect, 0.3, 6000);
  const view = cameraView(camera);
  view.setCamera("chase");
  return { view, camera };
}

// A car on a flat road, steered and braked by `drive(t)` ({ delta, ax }): enough of one for a camera.
function film(seconds, start, drive, { view, camera } = makeView(), hz = HZ) {
  const ego = { x: 0, y: 0, psi: 0, v: 0, r: 0, ax: 0, latAccel: 0, delta: 0, spec: SPEC, ...start };
  const frames = [];
  for (let i = 0; i <= seconds * hz; i++) {
    const t = i / hz;
    Object.assign(ego, { delta: 0, ax: 0 }, drive(t, ego));
    if (ego.v <= 0 && ego.ax < 0) ego.ax = 0;
    ego.v = Math.max(0, ego.v + ego.ax / hz);
    ego.r = (ego.v * Math.tan(ego.delta)) / SPEC.wheelbase;
    ego.latAccel = ego.v * ego.r;
    ego.psi += ego.r / hz;
    ego.x += (Math.cos(ego.psi) * ego.v) / hz;
    ego.y += (Math.sin(ego.psi) * ego.v) / hz;
    view.updateCamera(ego, i ? 1 / hz : 0);
    frames.push({ t, ...place(camera, ego) });
  }
  return { frames, ego, view, camera };
}

// The car in the picture, as shares of it from the top left: its middle across, its roof and the road
// under its back bumper down, and how far it stands from the lens.
function place(camera, ego) {
  camera.updateMatrixWorld();
  const point = (ahead, up) => {
    const v = new THREE.Vector3(ego.x + Math.cos(ego.psi) * ahead, up, -(ego.y + Math.sin(ego.psi) * ahead));
    const distance = v.distanceTo(camera.position);
    v.project(camera);
    return { x: 0.5 + v.x / 2, y: 0.5 - v.y / 2, front: v.z < 1, distance };
  };
  const middle = point(1.35, 0.7),
    foot = point(-0.9, 0),
    roof = point(0.6, 1.45);
  const heading = Math.atan2(-camera.matrixWorld.elements[8], -camera.matrixWorld.elements[10]);
  return { across: middle.x, foot: foot.y, roof: roof.y, front: middle.front, distance: middle.distance, heading };
}
const range = (frames, key) => {
  const values = frames.map((f) => f[key]);
  return [Math.min(...values), Math.max(...values)];
};
// The largest change from one frame to the next.
const jolt = (frames, key) =>
  Math.max(
    ...frames
      .slice(1)
      .map((f, i) => Math.abs(f[key] - frames[i][key]))
      .filter((d) => d < 1),
  );

test("the car stands low in the picture, whole, with the road ahead over its roof", () => {
  for (const v of [0, 8, 14, 25]) {
    const { frames } = film(4, { v }, () => ({}));
    const { roof, foot, across } = frames.at(-1);
    assert.ok(foot > 0.74 && foot < 0.88, `${v} m/s: the road under the car at ${foot.toFixed(3)}`);
    assert.ok(roof > 0.53 && roof < 0.64, `${v} m/s: its roof at ${roof.toFixed(3)}`);
    assert.ok(Math.abs(across - 0.5) < 1e-6);
  }
});

test("an upright phone lifts the car and the street over the panels and touch controls", () => {
  const { view, camera } = makeView();
  camera.aspect = 320 / 568;
  const { frames, ego } = film(4, { v: 11 }, () => ({}), { view, camera });
  const { roof, foot } = frames.at(-1);
  const bus = new THREE.Vector3(ego.x + 60, 0, 0).project(camera);
  // (at 320 x 568 the speed panel starts 260 pixels down: ui/hud, checked in browser_driving_view.py)
  assert.ok(0.5 - bus.y / 2 < 260 / 568, `the road 60 m ahead at ${(0.5 - bus.y / 2).toFixed(3)}`);
  assert.ok(roof > 0.5 && foot < 0.72, `the car from ${roof.toFixed(3)} to ${foot.toFixed(3)}`);
});

test("a corner: the street ahead opens up, and the car never wanders far from the middle", () => {
  // a right turn at 5 m/s, the wheel over in half a second and back again
  const turn = (t) => ({ delta: -0.5 * Math.min(1, Math.max(0, Math.min(t - 1, 4.2 - t) / 0.5)) });
  const { frames } = film(7, { v: 5 }, turn);
  const [left, right] = range(frames, "across");
  assert.ok(left > 0.34 && left < 0.46, `the car moves to the outside of the turn: ${left.toFixed(3)}`);
  assert.ok(right < 0.56, `and does not swing past the middle coming out of it: ${right.toFixed(3)}`);
  assert.ok(Math.abs(frames.at(-1).across - 0.5) < 0.01, "it settles in the middle");
  assert.ok(jolt(frames, "across") < 0.012, "without a jolt");
  // the lens leads: it has begun to turn before the car has come round by three degrees
  const before = frames.find((f) => Math.abs(f.heading - frames[0].heading) > 0.01);
  assert.ok(before.t < 1.45, `the view starts into the corner at ${before.t.toFixed(2)} s`);
});

test("a stop: the camera eases back, then settles without rocking", () => {
  const { frames } = film(8, { v: 14 }, (t) => ({ ax: t > 1 ? -4 : 0 }));
  const cruise = frames[HZ].distance,
    furthest = Math.max(...frames.map((f) => f.distance)),
    rest = frames.at(-1).distance;
  assert.ok(furthest > cruise + 0.3, "it eases back as the car brakes");
  assert.ok(furthest > rest && furthest - rest < 0.6, "and comes to rest where it always does");
  const after = frames.filter((f) => f.t > 5).map((f) => f.distance);
  assert.ok(
    after.every((d, i) => i === 0 || d <= after[i - 1] + 1e-6),
    "once stopped it only closes in",
  );
  const [top, bottom] = range(frames, "foot");
  assert.ok(bottom - top < 0.06, `the car holds its place in the picture (${top.toFixed(3)} to ${bottom.toFixed(3)})`);
});

test("a lane change barely moves the car in the picture", () => {
  const swerve = (t) => ({ delta: t > 1 && t < 4 ? 0.035 * Math.sin((2 * Math.PI * (t - 1)) / 3) : 0 });
  const { frames, ego } = film(7, { v: 14 }, swerve);
  assert.ok(ego.y > 2.5, "it did change lanes");
  const [left, right] = range(frames, "across");
  assert.ok(left > 0.44 && right < 0.56, `${left.toFixed(3)} to ${right.toFixed(3)}`);
  assert.ok(jolt(frames, "across") < 0.005);
});

test("the chase camera moves the same way at 30 and 120 frames a second", () => {
  const turn = (t) => ({ delta: t > 1 && t < 3 ? -0.4 : 0, ax: t > 4 ? -3 : 0 });
  const at = (hz) => film(6, { v: 6 }, turn, makeView(), hz).frames.filter((_, i) => i % (hz / 30) === 0);
  const slow = at(30),
    fast = at(120);
  const apart = Math.max(...slow.map((f, i) => Math.abs(f.across - fast[i].across)));
  assert.ok(apart < 0.02, `at most ${apart.toFixed(4)} of the picture apart`);
});

test("reduced motion holds the camera still behind the car", () => {
  const made = makeView();
  made.view.cameraMotion = false;
  const turn = (t) => ({ delta: t > 1 && t < 3 ? -0.4 : 0, ax: t > 4 ? -4 : 0 });
  const { frames } = film(6, { v: 8 }, turn, made);
  for (const key of ["across", "foot", "distance"]) {
    const [low, high] = range(frames, key);
    assert.ok(high - low < 1e-6, key);
  }
  assert.equal(made.camera.fov, CHASE.fov);
});

test("a change of view glides from the picture on screen, even when interrupted", () => {
  for (const [path, psi] of [
    ["chase", "hood"],
    ["hood", "orbit"],
    ["chase", "orbit"],
    ["orbit", "chase"],
    ["chase", "top"],
    ["top", "far"],
    ["far", "chase"],
    ["hood", "orbit", "chase"],
    ["top", "far", "chase"],
  ].flatMap((path) => [2, -Math.PI / 2, 1e-9 - Math.PI / 2].map((psi) => [path, psi]))) {
    // (southbound, a view with north at the top is exactly half a turn away)
    const { view, camera } = makeView();
    const ego = { x: 40, y: 9, psi, v: 0, r: 0, ax: 0, spec: SPEC };
    const name = `${path.join(" to ")}, heading ${psi.toFixed(2)}`;
    const to = path.at(-1);
    view.setCamera(path[0]);
    view.updateCamera(ego, 0);
    if (path.length === 3) {
      view.setCamera(path[1]);
      for (let i = 0; i < 2; i++) view.updateCamera(ego, 1 / HZ);
      assert.equal(view.arrived, false, name);
    }
    const start = camera.position.clone();
    const eye = start.clone();
    const facing = camera.quaternion.clone();
    view.setCamera(to);
    assert.equal(view.arrived, false);
    let frames = 0,
      step = 0,
      turn = 0;
    while (!view.arrived) {
      view.updateCamera(ego, 1 / HZ);
      step = Math.max(step, camera.position.distanceTo(eye));
      turn = Math.max(turn, camera.quaternion.angleTo(facing));
      if (!frames) {
        assert.ok(step < 1.5, `${name} starts where the picture was`);
        assert.ok(turn < 0.05, `${name} starts facing the same way`);
      }
      eye.copy(camera.position);
      facing.copy(camera.quaternion);
      assert.ok(Number.isFinite(eye.lengthSq() + facing.lengthSq()), name);
      if (++frames > 60) assert.fail(`${name} never arrives`);
    }
    assert.ok(frames >= BLEND.seconds * HZ - 1 && frames <= BLEND.high * HZ + 1, `${name}: ${frames} frames`);
    assert.ok(turn < 0.35, `${name} turns ${turn.toFixed(2)} rad in a frame`);
    // Allow easing and a curved path, scaling the step with the distance to the new view.
    const cut = makeView();
    cut.view.setCamera(to);
    cut.view.updateCamera(ego, 0);
    const average = start.distanceTo(cut.camera.position) / frames;
    assert.ok(step < 2.5 * average, `${name} moves ${step.toFixed(2)} m in a frame`);
    for (const settle of [0, 90]) {
      for (let i = 0; i < settle; i++) view.updateCamera(ego, 1 / HZ);
      assert.ok(cut.camera.position.distanceTo(camera.position) < 0.02, name);
      assert.ok(cut.camera.quaternion.angleTo(camera.quaternion) < 0.002, name);
      assert.equal(cut.camera.near, camera.near, name);
    }
  }
});

test("a glide keeps up with a moving car, and going round it never loses it", () => {
  const { view, camera } = makeView();
  const drive = () => ({});
  const { ego } = film(1, { v: 14 }, drive, { view, camera });
  view.setCamera("orbit");
  view.orbit.lookFrom("front-quarter");
  while (!view.arrived) {
    ego.x += 14 / HZ;
    view.updateCamera(ego, 1 / HZ);
    const { across, front, distance } = place(camera, ego);
    assert.ok(front && across > 0.15 && across < 0.85, `the car is in view (${across.toFixed(2)})`);
    assert.ok(distance > 4 && distance < 16, `${distance.toFixed(1)} m off`);
  }
});

test("a view is cut to when it should be", () => {
  const ego = { x: 0, y: 0, psi: 0, v: 0, r: 0, ax: 0, spec: SPEC };
  const cuts = {
    "with camera motion reduced": (view) => {
      view.cameraMotion = false;
      view.setCamera("hood");
      view.updateCamera(ego, 1 / HZ);
    },
    "while time stands still": (view) => {
      view.setCamera("hood");
      view.updateCamera(ego, 0);
    },
    "after a seek": (view) => {
      view.setCamera("hood");
      view.snapCamera = true;
      view.updateCamera(ego, 1 / HZ);
    },
    "into the cinematic view": (view) => {
      view.setCamera("cinematic");
      view.updateCamera(ego, 1 / HZ);
    },
  };
  for (const [when, change] of Object.entries(cuts)) {
    const { view } = makeView();
    for (let i = 0; i < 10; i++) view.updateCamera(ego, 1 / HZ);
    change(view);
    assert.equal(view.arrived, true, when);
  }
  // and a car placed elsewhere mid-glide takes the camera with it
  const { view, camera } = makeView();
  for (let i = 0; i < 10; i++) view.updateCamera(ego, 1 / HZ);
  view.setCamera("far");
  view.updateCamera(ego, 1 / HZ);
  view.updateCamera({ ...ego, x: 900 }, 1 / HZ);
  assert.equal(view.arrived, true);
  assert.ok(Math.abs(camera.position.x - 872) < 1e-6);
});

// A wall and a post, as the chase camera's index gives them.
const { openShare } = await import("../static/js/render/sight-line.js");
const street = (...things) => ({ query: () => things });
const wallAt = (x0, y0, x1, y1) => ({
  kind: "building",
  pts: [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ],
});

test("a sight line stops at walls, and at posts when they count", () => {
  const wall = wallAt(5, -3, 8, 3),
    post = { kind: "lamp_post", x: 5, y: 0.1, radius: 0.2 };
  assert.ok(Math.abs(openShare(street(wall), [0, 0], [10, 0]) - 0.5) < 1e-9);
  assert.equal(openShare(street(wall), [0, 0], [4.9, 0]), 1);
  assert.equal(openShare(street(wall), [0, 4], [10, 4]), 1);
  assert.equal(openShare(street(post), [0, 0], [10, 0]), 1);
  const share = openShare(street(post), [0, 0], [10, 0], { slim: true });
  assert.ok(share > 0.47 && share < 0.5);
  const padded = (x) =>
    openShare(street({ ...post, x, y: 0.3, radius: 0.22 }), [0, 0], [10, 0], { slim: true, pad: 0.15 });
  assert.equal(padded(-0.3), 1, "the post is wholly behind the camera");
  assert.equal(padded(-0.1), 0, "the camera is inside the padded post");
  assert.equal(openShare(null, [0, 0], [10, 0]), 1);
});

test("the 360 degree camera comes in ahead of a wall and eases back out", () => {
  const { view, camera } = makeView();
  view.setCamera("orbit");
  const ego = { x: 0, y: 0, psi: 0, v: 0, r: 0, ax: 0, latAccel: 0, delta: 0, spec: SPEC };
  view.chaseObstacles = street(wallAt(-9, -4, -6, 4)); // (behind the car, where the view starts)
  view.updateCamera(ego, 0);
  assert.ok(camera.position.x > -6, "in front of the wall");
  assert.ok(camera.position.x < -1.4, "and outside the car");
  const near = camera.position.x;
  view.chaseObstacles = street();
  view.updateCamera(ego, 1 / HZ);
  assert.ok(near - camera.position.x < 0.4, "no jump as the wall goes by");
  for (let i = 0; i < 3 * HZ; i++) view.updateCamera(ego, 1 / HZ);
  assert.ok(camera.position.x < -7.5, "back at its own distance");
});

test("the cinematic camera films from where it can see the car", () => {
  const ego = { x: 0, y: 0, psi: 0, v: 10, spec: SPEC };
  const side = new CinematicCamera().pose(ego, 0).position[1] > 0 ? 1 : -1;
  const clearOf = (index) => (from, to) => openShare(index, from, to, { slim: true }) === 1;
  // a wall on the side it would choose, near enough to hide the car: it stands on the other
  const wall = wallAt(5, side > 0 ? 3 : -5, 60, side > 0 ? 5 : -3);
  const moved = new CinematicCamera().pose(ego, 0, 1.45, true, clearOf(street(wall)));
  assert.equal(moved.shot, "trackside");
  assert.equal(Math.sign(moved.position[1]), -side);
  // walls on both: that shot is passed over
  const walls = street(wallAt(5, 2, 60, 5), wallAt(5, -5, 60, -2));
  assert.equal(new CinematicCamera().pose(ego, 0, 1.45, true, clearOf(walls)).shot, "bumper");
  // and a shot that something has come to stand in is cut short
  const rig = new CinematicCamera();
  rig.setShots(["bumper", "lead"]);
  let hidden = false;
  const sight = () => !hidden;
  assert.equal(rig.pose(ego, 0, 1.45, true, sight).shot, "bumper");
  rig.pose(ego, 1, 1.45, true, sight);
  hidden = true;
  let cuts = 0;
  for (let i = 0; i < 40 && !cuts; i++) cuts += rig.pose(ego, 1 / HZ, 1.45, true, sight).cut ? 1 : 0;
  assert.equal(cuts, 1);
});
