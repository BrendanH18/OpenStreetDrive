import assert from "./safe_assert.mjs";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const { SceneView } = await import("../static/js/render/scene.js");
const { ViewRigs, DRIVER } = await import("../static/js/render/view-rigs.js");
const { CLIP, DRIVER_FOV, fovForAspect } = await import("../static/js/render/camera-lens.js");
const { seatSurfaces } = await import("../static/js/render/car-body.js");
const { cabinShape, drawInstruments, driverEye, DriverSeat, CABIN_LAYER } = await import(
  "../static/js/render/driver-seat.js"
);
const { MIRROR, RearMirrors, UNSEEN_PAST } = await import("../static/js/render/rear-mirrors.js");
const { MIRROR_SKIP_LAYER } = await import("../static/js/render/reflection.js");
const { createCarMesh, addHeadlights } = await import("../static/js/render/cars.js");
const { Reach } = await import("../static/js/render/reach.js");
const { VEHICLE_MODELS } = await import("../static/js/sim/vehicle-models.js");

const DT = 1 / 60;
const still = { x: 0, y: 0, psi: 0, v: 0, r: 0, ax: 0, latAccel: 0, delta: 0 };

// The lens of a parked car's driver, in the car's own frame (the car stands at the origin facing +X).
function lens(eye, spec, aspect = 1.6) {
  const pose = new ViewRigs().driver({ ...still, spec }, 0, { eye, pivot: [1.4, 0.5], pitch: 0, roll: 0 });
  const fov = fovForAspect(DRIVER_FOV, aspect, "driver");
  const camera = new THREE.PerspectiveCamera(fov, aspect, CLIP.driver.near, CLIP.driver.far);
  camera.position.set(pose.position[0], pose.position[2], -pose.position[1]);
  camera.lookAt(pose.look[0], pose.look[2], -pose.look[1]);
  camera.updateMatrixWorld();
  return camera;
}
// Where a flat pane at `at`, turned to the eye, lies in the picture, as shares of it from the top left.
function onScreen(camera, { at, size }) {
  const m = new THREE.Matrix4().lookAt(camera.position, new THREE.Vector3(...at), new THREE.Vector3(0, 1, 0));
  m.setPosition(...at);
  const xs = [],
    ys = [];
  for (const u of [-0.5, 0.5])
    for (const v of [-0.5, 0.5]) {
      const p = new THREE.Vector3(u * size[0], v * size[1], 0).applyMatrix4(m).project(camera);
      assert.ok(Math.abs(p.z) < 1, "the pane clears both camera clip planes");
      xs.push(0.5 + p.x / 2);
      ys.push(0.5 - p.y / 2);
    }
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}
const apart = (a, b) => a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top;

for (const model of VEHICLE_MODELS)
  test(`${model.id}: the driver sees the road, the instruments and both mirrors`, () => {
    const surfaces = seatSurfaces(model.style, model.spec);
    const { d, house } = surfaces;
    const eye = driverEye(surfaces);
    assert.ok(eye.y < house.roofY(Math.min(eye.x, d.header), eye.z), "the eye is under the roof");
    assert.ok(eye.z < -0.15 && eye.z > -model.spec.width / 2 + 0.3, "on the left, clear of the door");
    assert.ok(eye.x < house.point(0, 0)[0] - 0.5, "and behind the glass");
    const cabin = cabinShape(surfaces);
    const camera = lens(eye, model.spec);
    const cluster = onScreen(camera, cabin.cluster),
      centre = onScreen(camera, cabin.mirrors.centre),
      left = onScreen(camera, cabin.mirrors.left);
    for (const [name, box] of Object.entries({ cluster, centre, left }))
      assert.ok(box.left > 0 && box.right < 1 && box.top > 0 && box.bottom < 1, `${name} is in the picture`);
    assert.ok(apart(cluster, centre) && apart(cluster, left) && apart(centre, left), "none covers another");
    assert.ok(cluster.right - cluster.left > 0.2, "the speed is large enough to read at a glance");
    // A display too far towards the passenger drops the distance off the right edge.
    for (const aspect of [1.6, 4 / 3, 1, 390 / 844]) {
      const camera = lens(eye, model.spec, aspect);
      const display = onScreen(camera, cabin.display);
      const speed = onScreen(camera, cabin.cluster);
      assert.ok(
        display.left > speed.right && display.right < 1,
        `the full turn cue fits beside the speed at ${aspect}`,
      );
      assert.ok(display.top > 0.5 && display.bottom < 1, "the cue sits below the road and above the bottom edge");
    }
    // (the horizon is level with the eye; the dashboard's displays stay well below it)
    const horizon = 0.5 - new THREE.Vector3(1000, eye.y, eye.z).project(camera).y / 2;
    assert.ok(cluster.top > horizon + 0.12, "the road ahead shows above the instruments");
    assert.ok(centre.bottom < horizon - 0.15 && centre.left > 0.58, "the mirror is clear of the road ahead");
    // (and of the interface's corners at 1440 x 900)
    assert.ok(centre.right < 0.83 && left.top > 0.4, "the mirrors are clear of the panels in the corners");
    const p = cabin.shape.getAttribute("position");
    assert.ok(p.count > 0 && p.array.every(Number.isFinite), "the cabin has vertices and every coordinate is finite");
  });

test("the head rides with the body and turns half as far, and keeps level with camera motion off", () => {
  const seat = { eye: { x: 1.2, y: 1.18, z: -0.3 }, pivot: [1.5, 0.55], pitch: -0.03, roll: 0.05 };
  const ego = { ...still, v: 10, ax: -6, latAccel: 6, r: 0.6, spec: VEHICLE_MODELS[1].spec };
  const rigs = new ViewRigs();
  let pose;
  for (let i = 0; i < 120; i++) pose = rigs.driver(ego, DT, seat);
  assert.ok(Math.abs(Math.asin(pose.up[1])) > 0.4 * seat.roll * DRIVER.share, "the picture leans with the car");
  assert.ok(Math.abs(Math.asin(pose.up[1])) < 0.7 * seat.roll, "but by less than the car does");
  assert.ok(pose.look[1] - pose.position[1] > 1, "it looks into a left-hand bend");
  assert.ok(pose.position[0] > seat.eye.x, "and nods forward under braking");
  const calm = new ViewRigs().driver(ego, DT, seat, false);
  assert.equal(calm.up[2], 1);
  assert.ok(Math.hypot(calm.position[0] - 1.2, calm.position[1] - 0.3, calm.position[2] - 1.18) < 1e-9);
  assert.ok(Math.abs(calm.look[1] - calm.position[1]) < 1e-9, "with motion off it looks straight ahead");
});

// A view as far as the seat asks of it.
function stand(mode = "driver") {
  const view = Object.assign(Object.create(SceneView.prototype), {
    mode,
    camera: new THREE.PerspectiveCamera(DRIVER_FOV, 1.6, CLIP.driver.near, CLIP.driver.far),
    scene: new THREE.Scene(),
    renderer: {},
    post: null,
  });
  const mesh = createCarMesh(0x3355aa, "ego", "sedan");
  addHeadlights(mesh);
  view.scene.add(mesh);
  return { view, mesh, seat: new DriverSeat(view) };
}
const readings = () => ({ speed: 42, unit: "km/h", limit: 50, over: false, blink: "left", clock: "15:30", night: 0 });

test("the cabin is made when it is first sat in, and the plain car comes back whole", () => {
  const { view, mesh, seat } = stand("chase");
  const { body, egoEffects } = mesh.userData;
  const named = (name) => body.children.find((part) => part.name === name);
  const trim = named("trim-and-interior"),
    paint = named("bodywork"),
    before = [trim.geometry.id, paint.geometry.id];
  seat.update(mesh, still, DT, readings);
  assert.equal(seat.group, null, "nothing is built for another view");
  assert.equal(trim.geometry.id, before[0]);
  view.mode = "driver";
  seat.update(mesh, still, DT, readings);
  assert.equal(seat.group.visible, true);
  assert.equal(named("windows").visible, false, "nothing stands between the driver and the road");
  assert.equal(egoEffects.driver.visible, false, "the driver does not see their own head");
  assert.ok(
    trim.geometry.id !== before[0] && paint.geometry.id !== before[1],
    "the plain cabin and mirrors step aside",
  );
  const layers = [];
  seat.group.traverse((part) => part.isMesh && layers.push(part.layers.mask));
  assert.ok(layers.length >= 4 && layers.length <= 6, `${layers.length} parts to draw`);
  assert.ok(
    layers.every((mask) => mask === 1 << CABIN_LAYER),
    "on a layer the road's reflection and the mirrors leave out",
  );
  // the wheel turns the way the car does: its top goes left in a left-hand bend
  seat.update(mesh, { ...still, delta: 0.1 }, DT, readings);
  const top = new THREE.Vector3(0, 1, 0).applyEuler(seat.wheel.rotation);
  assert.ok(top.z < -0.5, "the top of the wheel goes to the left");
  view.mode = "chase";
  seat.update(mesh, still, DT, readings);
  assert.equal(seat.group.visible, false);
  assert.equal(trim.geometry.id, before[0]);
  assert.equal(paint.geometry.id, before[1]);
  assert.equal(named("windows").visible, true);
  assert.equal(egoEffects.driver.visible, true);
  assert.equal(view.mirrors.active, false, "and the mirrors draw nothing");
});

test("the cabin can be made ahead, a part to a frame, and is not drawn until it is sat in", () => {
  const { view, mesh, seat } = stand("chase");
  assert.equal(seat.prepare(), false, "nothing to do before there is a car");
  seat.update(mesh, still, DT, readings);
  let steps = 1;
  while (seat.prepare()) steps++;
  assert.ok(steps >= 6, `in ${steps} parts`);
  const { group } = seat;
  assert.equal(group.visible, false);
  assert.equal(seat.prepare(), false, "and only once");
  seat.update(mesh, still, DT, readings);
  assert.equal(view.mirrors.eyes().length, 0, "the mirrors see nothing from another view");
  view.mode = "driver";
  seat.update(mesh, still, DT, readings);
  assert.ok(seat.group === group && group.visible, "the first look from the seat makes nothing new");
  // another car half way through: its own cabin, from the start
  const next = createCarMesh(0x3355aa, "ego", "suv");
  addHeadlights(next);
  view.mode = "chase";
  seat.update(next, still, DT, readings);
  seat.prepare();
  view.mode = "driver";
  seat.update(next, still, DT, readings);
  assert.ok(seat.group !== group && seat.group.visible && seat.group.parent, "the rest is made as it is sat in");
});

test("a glide into the seat draws the mirrors on its way, one to a frame", () => {
  const { view, mesh, seat } = stand("chase");
  seat.update(mesh, still, DT, readings);
  while (seat.prepare());
  const draw = () => {
    seat.update(mesh, still, DT, readings);
    const due = view.mirrors.due();
    for (const mirror of due) {
      mirror.stale = false;
      mirror.material.uniforms.drawn.value = 1;
    }
    return due.map((mirror) => mirror.name).join();
  };
  view.mode = "driver";
  view.blend = { active: true, from: "chase", to: "driver", after: () => 0.4 };
  assert.deepEqual([draw(), draw()], ["centre", "left"]);
  view.blend.after = () => 0.97;
  assert.equal(draw(), "left", "the door's again once its housing is out of the way, and no other");
  view.mirrors.reset();
  assert.equal(draw(), "centre,left", "and no glass in view is ever blank");
});

test("the camera is in the cabin only once a glide has passed the roof", () => {
  const { view } = stand("driver");
  assert.equal(view.sits(DT), true);
  view.viewedFrom = { x: 0, y: 0, psi: 0 };
  view.snapCamera = false;
  view.mode = "chase";
  view.viewChange = { from: "driver", seconds: null };
  assert.equal(view.sits(DT), true, "a glide out starts inside");
  assert.equal(view.sits(0), false, "a cut does not");
  view.cameraMotion = false;
  assert.equal(view.sits(DT), false, "nor does a change with camera motion off");
  view.cameraMotion = true;
  view.viewChange = null;
  view.mode = "driver";
  view.blend = { active: true, from: "chase", to: "driver", after: () => 0.5 };
  assert.equal(view.sits(DT), false, "half way in it is still above the car");
  view.blend.after = () => 0.97;
  assert.equal(view.sits(DT), true);
});

test("the instruments say the speed, the limit, the gear and the signal", () => {
  const said = [],
    lit = [];
  const at = Object.assign(document.createElement("canvas").getContext("2d"), {
    beginPath() {
      this.tip = null;
    },
    moveTo(x) {
      this.tip = x;
    },
    fill() {
      if (this.fillStyle === "#57d27f") lit.push(this.tip);
    },
    fillText: (text) => said.push(text),
  });
  const shown = {
    speed: 42,
    unit: "km/h",
    limit: 50,
    gear: "D",
    left: true,
    right: false,
    over: false,
    clock: "15:30",
  };
  drawInstruments(at, shown);
  for (const text of ["42", "km/h", "MAX", "50", "D", "15:30"]) assert.ok(said.includes(text), `shows ${text}`);
  assert.deepEqual(lit.splice(0), [34], "only the left arrow is lit");
  drawInstruments(at, { ...shown, left: false, right: true });
  assert.deepEqual(lit.splice(0), [990], "only the right arrow is lit");
  said.length = 0;
  drawInstruments(at, { ...shown, left: false, limit: null });
  assert.equal(lit.length, 0, "neither arrow is lit");
  assert.equal(said.includes("MAX"), false, "no limit, no sign");
});

test("the centre display follows the next turn and only uploads a changed picture", () => {
  const { mesh, seat } = stand();
  seat.update(mesh, still, DT, readings);
  const { screen } = seat;
  const { trace } = screen.image;
  trace.length = 0; // discard the first frame and font warmup
  function draw(guidance, changed = true) {
    const before = screen.version;
    seat.update(mesh, still, DT, () => ({ ...readings(), guidance }));
    assert.equal(screen.version, before + Number(changed));
    if (!changed) assert.equal(trace.length, 0, "the canvas was left alone");
    return trace.splice(0);
  }
  // The clock and the cue share the lower left of the instrument texture.
  const onDisplay = ([op, , x, y]) => op === "fillText" && x >= 0 && x < 444 && y >= 290 && y < 512;
  const labels = (calls) => calls.filter(onDisplay).map(([, text]) => text);
  const paths = (calls) => calls.filter(([op]) => op !== "fillText");
  const left = draw({ action: "left", distance: "120 m" });
  assert.ok(labels(left).includes("15:30"));
  assert.ok(labels(left).includes("120 m"));
  draw({ action: "left", distance: "120 m" }, false);
  const right = draw({ action: "right", distance: "120 m" });
  assert.notDeepEqual(paths(left), paths(right), "turn direction changes the arrow even at the same distance");
  assert.ok(labels(right).includes("120 m"));
  const closer = draw({ action: "right", distance: "90 m" });
  assert.ok(labels(closer).includes("90 m"));
  const directions = ["straight", "slight left", "slight right", "sharp_left", "sharp_right", "uturn", "roundabout"];
  const shapes = [left, right, ...directions.map((action) => draw({ action, distance: "120 m" }))];
  const unique = new Set(shapes.map((calls) => JSON.stringify(paths(calls))));
  assert.equal(unique.size, shapes.length, "each manoeuvre has a distinct shape");
  // A roundabout can have a different exit at the same distance after a route change.
  for (const exit of [2, 3]) {
    const calls = draw({ action: "roundabout", distance: "120 m", exit });
    assert.ok(calls.some(([op, text]) => op === "fillText" && text === String(exit)));
  }
  assert.deepEqual(labels(draw(null)), ["15:30"], "the clock remains when guidance ends");
  draw(undefined, false);
});

function mirrorsOn(mesh) {
  const mirrors = new RearMirrors({ post: {} });
  mirrors.fit(mesh, seatSurfaces("sedan", mesh.userData.spec));
  mirrors.active = true;
  return mirrors;
}

test("the mirrors look back down the road from outside the car", () => {
  const { mesh } = stand();
  mesh.rotation.y = 0.7;
  mesh.position.set(40, 0, -25);
  mesh.updateMatrixWorld(true);
  const ahead = new THREE.Vector3(1, 0, 0).applyQuaternion(mesh.quaternion);
  const [centre, left] = mirrorsOn(mesh).eyes();
  for (const camera of [centre, left]) {
    const sight = camera.getWorldDirection(new THREE.Vector3());
    assert.ok(sight.dot(ahead) < -0.9, "it looks back");
    assert.ok(sight.y < 0 && sight.y > -0.12, "and a little down");
  }
  const local = (camera) => mesh.worldToLocal(camera.position.clone());
  assert.ok(local(centre).x < -mesh.userData.spec.rearOverhang, "one from the tail");
  assert.ok(local(left).z < -mesh.userData.spec.width / 2, "one from beside the driver's door");
});

test("one small mirror is drawn every other frame, in turn, and none from another view", () => {
  const { mesh } = stand();
  const mirrors = mirrorsOn(mesh);
  const due = () => mirrors.due().map((mirror) => mirror.name);
  assert.deepEqual(due(), ["centre"], "one at a time at first too");
  mirrors.shown = true;
  assert.deepEqual(due(), ["centre", "left"], "but both where the driver would see a blank glass");
  const drawn = () => {
    for (const mirror of [mirrors.centre, mirrors.left]) {
      mirror.stale = false;
      mirror.material.uniforms.drawn.value = 1;
    }
  };
  drawn();
  assert.deepEqual([due(), due(), due(), due()], [["centre"], [], ["left"], []]);
  mirrors.view.post = null; // (Low)
  const low = Array.from({ length: 12 }, due);
  assert.deepEqual(low, [[], [], ["centre"], [], [], ["left"], [], [], ["centre"], [], [], ["left"]]);
  mirrors.active = false;
  assert.equal(due().length, 0);
  mirrors.active = true;
  mirrors.reset();
  assert.equal(due().length, 2, "and both again when the preset changes");
});

test("a mirror leaves out clutter by name, the sea away from the shore and nothing a driver looks for", () => {
  const { mesh } = stand();
  const mirrors = mirrorsOn(mesh);
  mesh.updateMatrixWorld(true);
  mirrors.eyes();
  const named = (name, parent = new THREE.Group()) => {
    const object = new THREE.Mesh();
    object.name = name;
    parent.add(object);
    return object;
  };
  mirrors.camera = mirrors.centre.camera;
  for (const [name, near] of Object.entries(UNSEEN_PAST))
    if (!near) assert.equal(mirrors.omit(named(name)), true, name);
  const group = new THREE.Group();
  group.name = "potholes";
  assert.equal(mirrors.omit(named("", group)), true, "and whatever is in a group of that name");
  for (const name of ["Parked cars paint", "moving traffic bodywork", "bicycle", "person", "Static batch", ""])
    assert.equal(mirrors.omit(named(name)), false, name);
  const sea = named("Sea");
  let near = false;
  sea.userData.within = (_, reach) => near && reach === MIRROR.reach;
  assert.equal(mirrors.omit(sea), true);
  near = true;
  assert.equal(mirrors.omit(sea), false);
  const railing = named("Near trim");
  railing.geometry = new THREE.BoxGeometry(2, 1, 2);
  const at = (metres) => {
    railing.position.copy(mirrors.camera.position).add(new THREE.Vector3(metres + 1, 0, 0));
    railing.updateMatrixWorld(true);
    return mirrors.omit(railing);
  };
  assert.equal(at(UNSEEN_PAST["Near trim"] - 1), false, "a porch railing close behind is there");
  assert.equal(at(UNSEEN_PAST["Near trim"] + 1), true, "and one down the block is not");
  mirrors.view.farTable = {};
  assert.equal(at(UNSEEN_PAST["Near trim"] / 2 + 1), true, "nor, on Low, one half as far");
});

test("Low's mirrors take the plainer shapes of still things, but keep a curb's face and every car as it is", () => {
  const { mesh } = stand();
  const mirrors = mirrorsOn(mesh);
  mirrors.view.farTable = {};
  mesh.updateMatrixWorld(true);
  const [{ farShapes }] = mirrors.eyes();
  const batch = (farKind, layers = new THREE.Layers()) => ({ farKind, layers, farOf: [1, -1], plainOf: [1, 1] });
  assert.equal(farShapes(batch("trim")).join(), "1,1", "nothing goes missing for want of a far shape");
  for (const kind of ["parked", "traffic", "lotCars"]) assert.equal(farShapes(batch(kind)), null, kind);
  const ground = new THREE.Layers();
  ground.set(MIRROR_SKIP_LAYER);
  assert.equal(farShapes(batch("yardGround", ground)), null, "the ground stays too");
  assert.equal(farShapes({ farOf: [2], layers: new THREE.Layers() }).join(), "2", "a tree has only the one table");
  mirrors.view.farTable = null;
  assert.equal(mirrors.eyes()[0].farShapes, null, "the other presets draw everything as it is");
});

test("a mirror reaches as far as its haze hides the end, and no farther than the fog lets it", () => {
  const { mesh } = stand();
  const mirrors = mirrorsOn(mesh);
  mesh.updateMatrixWorld(true);
  const far = () => mirrors.eyes().map((eye) => Math.round(eye.far));
  mirrors.view.scene = { fog: { density: 0.0016 } };
  assert.deepEqual(far(), [MIRROR.reach, MIRROR.reach]);
  assert.ok(Math.exp(-((MIRROR.haze * MIRROR.reach) ** 2)) < 0.55, "half of a thing's colour is haze by then");
  mirrors.view.scene.fog.density = 0.02;
  assert.deepEqual(far(), [99, 99]);
  assert.equal(mirrors.centre.camera.far, 6000, "the sky and the ground still go on to the horizon");
});

test("traffic behind the car is placed while a mirror can show it", () => {
  const { view, mesh } = stand();
  mesh.updateMatrixWorld(true);
  view.camera.position.set(1.2, 1.2, 0.3);
  view.camera.lookAt(40, 0, 0);
  view._basis = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 0, 1) };
  view.shadowLights = () => [];
  view.mirrors = mirrorsOn(mesh);
  const reach = new Reach(view);
  reach.look();
  assert.equal(reach.sees(-40, 0, 3), true, "a car behind");
  assert.equal(reach.sees(0, 60, 3), false, "nothing to the side");
  assert.equal(reach.sees(-MIRROR.reach - 20, 0, 3), false, "nor past the mirrors' reach");
  view.mirrors.active = false;
  assert.equal(reach.look(), true, "leaving the seat is a change of view");
  assert.equal(reach.sees(-40, 0, 3), false);
  assert.equal(reach.sees(40, 0, 3), true);
});
