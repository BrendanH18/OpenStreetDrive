import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const { mountActorViews, mountFeatureScenery, mountFeatureViews, replayActorPose } = await import(
  "../static/js/render/feature-views.js"
);
const { createCarMesh, addHeadlights, createDoorMesh, parkedSteer } = await import("../static/js/render/cars.js");
const { streetLook } = await import("../static/js/render/car-body.js");
const { setMultiDraw } = await import("../static/js/render/batching.js");
const { paintAhead } = await import("../static/js/render/paint-ahead.js");
const { SOLE } = await import("../static/js/render/walk-cycle.js");
const { CAR } = await import("../static/js/sim/vehicle.js");

const pose = (id, values = {}) => ({ id, x: 22, y: -3, psi: 0, v: 4, delta: 0.1, spec: CAR, ...values });
const person = (id, values = {}) => ({ id, look: id, x: 28, y: 4, psi: 0.5, v: 1.3, phase: 0.6, ...values });
const drawKinds = [
  "bike",
  "ambulance",
  "fire_truck",
  "bus",
  "streetcar",
  "train",
  "school_bus",
  "snow_plow",
  "collection_truck",
  "delivery_van",
  "constructor",
];

function sample() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const view = { scene, camera, addScenery: (group) => scene.add(group) };
  const edge = {
    id: "road",
    pts: [
      [0, 0],
      [110, 0],
    ],
    cum: [0, 110],
    length: 110,
    lane_width: 3.5,
    lane_offsets: [1.75, 5.25],
    asphalt: [-3.5, 7],
  };
  const map = {
    edges: new Map([["road", edge]]),
    transit: [],
    intersections: new Map(),
    calming: [{ type: "hump", at: [{ edge: "road", s: 22 }] }],
    rail: [],
    buslanes: [],
    extent: [0, -10, 110, 10],
  };
  const tow = pose("tow", { roadside: true, kind: "tow_truck", flashing: true });
  const cruiser = pose("cruiser", { roadside: true, kind: "police", flashing: true });
  const van = pose("van", { doubleParked: true, hazards: true, kind: "delivery_van" });
  const work = pose("work", { workzone: true });
  const closure = pose("closure", { closure: true });
  const base = pose("parked", { color: 0x335577, curb: "right" });
  const workZone = {
    id: "work",
    closed: "road",
    r: 24,
    f: 56,
    heading: 0.2,
    x: 20,
    y: 0,
    phase: "open",
    closure: work,
    flaggers: { closed: [24, -6], open: [57, 4] },
    signs: { closed: [12, -6], open: [72, 4] },
  };
  const laneClosure = {
    id: "merge",
    edge: "road",
    closed: 1,
    open: 0,
    m: 15,
    r: 34,
    f: 58,
    heading: 0,
    x: 30,
    y: 0,
    closure,
    signs: { ahead: [9, -9], merge: [21, -9] },
  };
  const hole = { x: 22, y: -3.76, a: 0.9, b: 0.9, heading: 0, depth: 0.15, shape: 18 };
  const list = [base, tow, cruiser, van, work, closure];
  const world = {
    map,
    t: 0.1,
    weather: "rain",
    clock: { hour: 23 },
    ego: pose("ego", { highBeam: true }),
    busLanes: true,
    sunGlare: { enabled: false },
    geese: { enabled: false },
    visibility: { night: 1, occluded: () => false },
    streetLightsOut: true,
    parked: {
      list,
      added: list.slice(),
      removed: [],
      revision: 0,
      activeDoors: [{ id: "open", owner: base, x: 23, y: -3.7, psi: 0.5 }],
    },
    npcs: [],
    crowd: {
      list: [
        person("adult"),
        person("kid_1", { child: true }),
        person("guard", { worker: true, crossingGuard: true, paddle: "up" }),
      ],
    },
    contraflow: { riders: [pose("contra", { kind: "bike", x: 40 })] },
    driveways: { cars: [pose("driveway", { x: 43, reverseLamps: true })] },
    roadside: { vehicles: [tow] },
    officers: { enabled: false, list: [{ cruiser: { parked: true, id: cruiser.id, vehicle: cruiser } }] },
    workZones: { zones: [workZone] },
    laneClosures: { zones: [laneClosure] },
    doubleParked: { vans: [{ van }, { truck: true, van: pose("collection_truck") }] },
    highBeams: true,
    calming: true,
    potholes: { enabled: true, list: [hole], near: () => [hole] },
    parkers: { enabled: true },
    tailgaters: { enabled: true },
  };
  const fleet = {
    vehicles: drawKinds.map((kind, i) =>
      pose(kind, {
        kind,
        x: 22 + i * 3,
        color: 0x224466 + i * 0x050201,
        ref: "14",
        headsign: "Downtown",
        doors: true,
        signal: "left",
        siren: true,
        beacons: true,
        hazards: true,
        school: { stage: "loading" },
        ...(kind === "constructor" && { reverseLamps: true, tailgate: { close: true, phase: 0, since: 0 } }),
      }),
    ),
  };
  return { view, world, fleet };
}

function graphDigest(scene) {
  const hash = createHash("sha256");
  const add = (value) => hash.update(JSON.stringify(value));
  scene.traverse((object) => {
    add([
      object.name,
      object.type,
      object.children.length,
      object.position.toArray(),
      object.quaternion.toArray(),
      object.scale.toArray(),
      object.visible,
      object.castShadow,
      object.receiveShadow,
      object.renderOrder,
      object.intensity,
    ]);
    if (object.geometry) {
      for (const [name, attribute] of Object.entries(object.geometry.attributes)) {
        add([name, attribute.itemSize, attribute.normalized]);
        hash.update(Buffer.from(attribute.array.buffer, attribute.array.byteOffset, attribute.array.byteLength));
      }
      if (object.geometry.index) hash.update(Buffer.from(object.geometry.index.array.buffer));
      add(object.geometry.groups);
    }
    if (object.instanceMatrix) hash.update(Buffer.from(object.instanceMatrix.array.buffer));
    if (object.instanceColor) hash.update(Buffer.from(object.instanceColor.array.buffer));
    for (const material of [object.material].flat().filter(Boolean)) {
      add([
        material.type,
        material.color?.getHex(),
        material.emissive?.getHex(),
        material.emissiveIntensity,
        material.roughness,
        material.metalness,
        material.visible,
        material.opacity,
        material.transparent,
        material.depthWrite,
        material.depthTest,
        material.side,
        material.map?.image?.trace,
      ]);
    }
  });
  return hash.digest("hex");
}

test("mixed traffic, parked features, pedestrians and replay go through the browser actor adapter", () => {
  const { view, world, fleet } = sample();
  mountFeatureScenery(view, world.map);
  const features = mountFeatureViews(view, world);
  const actors = mountActorViews(view, world, fleet);
  const ego = createCarMesh(0x2f7cff);
  addHeadlights(ego);
  view.scene.add(ego);

  const frames = [];
  const render = (replay = null) => {
    actors.sync();
    actors.updateEgo(ego, { ...world.ego }, 0.1, 0.6);
    actors.updateVehicles(0.1, 0.6, 0.25, replay, 0.5);
    actors.updatePeople(0.25, replay, 0.5);
    features.update(fleet, actors.people, 0.1, 0.6);
    if (process.argv.includes("--scene-digest")) frames.push(graphDigest(view.scene));
  };

  render();
  assert.equal(ego.userData.headlights[0].intensity, 108);
  assert.equal(actors.people.get("guard").userData.guardSign.position.y, 0.5);
  assert.equal(view.scene.getObjectByName("work-zone-work").userData.workZone.arrow.emissiveIntensity, 6);
  assert.equal(view.scene.getObjectByName("lane-closure-merge").userData.laneClosure.arrow.emissiveIntensity, 6);
  assert.equal(view.scene.children.filter((child) => child.userData.bus).length, 1);
  assert.equal(view.scene.children.filter((child) => child.userData.streetcar).length, 1);
  assert.equal(view.scene.children.filter((child) => child.userData.train).length, 1);
  assert.equal(view.scene.children.filter((child) => child.userData.bike).length, 2);
  assert.equal(view.scene.children.filter((child) => child.userData.van).length, 2);
  assert.equal(view.scene.children.filter((child) => child.userData.plow).length, 1);
  assert.equal(view.scene.children.filter((child) => child.userData.truck).length, 1);
  assert.equal(view.scene.children.filter((child) => child.userData.roadside).length, 2);

  const bus = view.scene.children.find((child) => child.userData.bus);
  const before = bus.position.x;
  const initialIdle = bus.userData.open;
  actors.capture();
  for (const v of [...fleet.vehicles, ...world.contraflow.riders, ...world.driveways.cars]) v.x += 4;
  const guard = world.crowd.list[2];
  guard.paddle = "down";
  world.t = 0.7;
  render();
  assert.equal(bus.position.x, before + 1);
  assert.equal(bus.userData.open > initialIdle, true);
  assert.equal(actors.people.get("guard").userData.guardSign.position.y, 0.05);
  assert.equal(view.scene.getObjectByName("work-zone-work").userData.workZone.arrow.emissiveIntensity, 0);

  world.parked.activeDoors.length = 0;
  world.crowd.list.splice(1, 1);
  world.parked.list = world.parked.list.filter((car) => !car.doubleParked);
  actors.restore();
  render({
    fleet: { vehicles: fleet.vehicles.map((v) => ({ ...v, x: v.x + 2 })) },
    world: { crowd: { list: world.crowd.list.map((p) => ({ ...p, y: p.y + 4 })) } },
  });
  assert.equal(bus.position.x, before + 5);
  assert.equal(actors.people.has("kid_1"), false);
  assert.equal(actors.people.get("guard").position.z, -6);
  assert.equal(view.scene.children.filter((child) => child.userData.van && child.visible).length, 1);
  if (process.argv.includes("--scene-digest")) console.log(frames.join("\n"));
});

test("a worker is asked for everyone in the street while it is mounted, and ends once they are drawn", () => {
  const { view, world, fleet } = sample();
  world.npcs = [pose("rider", { kind: "bike" }), pose("truck")];
  const asked = [];
  let ended = false;
  const worker = {
    postMessage: (orders) => asked.push(...orders),
    terminate() {
      ended = true;
    },
  };
  assert.ok(paintAhead({ start: () => worker }));
  mountFeatureScenery(view, world.map);
  mountFeatureViews(view, world);
  assert.deepEqual(asked.map(({ maker, args }) => `${maker} ${args[0]}`).sort(), [
    "person adult",
    "person guard",
    "person kid_1",
    "person rider",
  ]);
  assert.equal(ended, false);
  mountActorViews(view, world, fleet);
  assert.equal(ended, true);
});

test("paddles stay in the hand and the raised crossing sign faces traffic through a turn and seek", () => {
  const { view, world, fleet } = sample();
  const post = { id: "guard-1", heading: 1.27 };
  world.crossingGuards = { posts: [post] };
  const guard = world.crowd.list[2];
  guard.crossingGuard = post.id;
  const actors = mountActorViews(view, world, fleet);
  const heading = new THREE.Vector3(Math.cos(post.heading), 0, -Math.sin(post.heading));
  const held = (pole, arm) => {
    const palm = arm.elbow.localToWorld(new THREE.Vector3(0, -0.28, 0));
    const reach = pole.worldToLocal(palm);
    assert.ok(Math.hypot(reach.x, reach.z) < 0.001 && reach.y > 0 && reach.y < 1.55, "hand on shaft");
  };
  actors.sync();
  for (const [state, turn, seek] of [
    ["down", 0, false],
    ["up", 1.5, false],
    ["up", -1.5, true],
    ["down", 1.5, true],
    ["down", -1.5, true],
  ]) {
    guard.paddle = state;
    guard.psi = post.heading + Math.PI + turn;
    world.t += 0.075;
    if (seek) actors.restore();
    actors.updatePeople(1, null, 0, "rain");
    const mesh = actors.people.get(guard.id);
    const { guardSign, guardArm, umbrellaStart } = mesh.userData;
    assert.equal(mesh.geometry.drawRange.count, umbrellaStart, "the paddle takes the umbrella hand");
    held(guardSign, guardArm);
    const normal = new THREE.Vector3(1, 0, 0).applyQuaternion(guardSign.getWorldQuaternion(new THREE.Quaternion()));
    const alignment = Math.abs(normal.dot(heading));
    assert.ok(state === "up" ? alignment > 0.999 : alignment < 0.02, `${state} face alignment ${alignment}`);
  }
  // The face changes immediately. The arm takes 300 ms, even on a seek
  // between checkpoints and when restoring a different post object.
  const mesh = actors.people.get(guard.id);
  const { guardSign, guardArm } = mesh.userData;
  for (const [state, phase] of [
    ["up", "out"],
    ["down", "idle"],
  ]) {
    guard.paddle = state;
    world.crossingGuards.posts = [{ ...post, phase, t: 0 }];
    const next = { world: { t: world.t + 0.5, crowd: { list: [guard] } } };
    for (const fraction of [0, 0.25, 0.5, 0.75, 1, 0.5, 0]) {
      if (fraction === 0.5) actors.restore();
      actors.updatePeople(1, next, 0.6 * fraction, "snow");
      const s = THREE.MathUtils.smoothstep(fraction, 0, 1);
      assert.ok(Math.abs(guardSign.position.y - (0.05 + 0.45 * (state === "up" ? s : 1 - s))) < 1e-6);
      held(guardSign, guardArm);
      const normal = new THREE.Vector3(1, 0, 0).applyQuaternion(guardSign.getWorldQuaternion(new THREE.Quaternion()));
      assert.ok(state === "up" ? Math.abs(normal.dot(heading)) > 0.98 : Math.abs(normal.dot(heading)) < 0.02);
    }
  }
  world.crossingGuards.posts = [];
  guard.paddle = "up";
  actors.updatePeople(1, null, 0);
  assert.equal(guardSign.rotation.y, 0, "without an assigned post, face where the guard faces");
  assert.equal(guardSign.position.y, 0.5);
  held(guardSign, guardArm);
  actors.updateVehicles(0.1, 1, 1, null, 0);
  const { flaggers } = view.scene.getObjectByName("work-zone-work").userData.workZone;
  for (const { pole, arm } of Object.values(flaggers)) held(pole, arm);
});

test("checkpoint motion preserves lights, door latches, and other discrete state", () => {
  const old = pose("bus", { kind: "bus", doors: false, signal: "left" });
  const next = pose("bus", { kind: "bus", doors: true, signal: "right", x: old.x + 6, psi: 0.4 });
  const between = replayActorPose(old, next, 0.5);
  assert.equal(between.x, old.x + 3);
  assert.ok(Math.abs(between.psi - 0.2) < 1e-8);
  assert.equal(between.doors, false);
  assert.equal(between.signal, "left");
  assert.equal(next.doors, true);
  const waiting = { ...old, pull: Object.freeze({ wait: 1 }) };
  const ready = { ...next, pull: Object.freeze({ wait: 0.5 }) };
  assert.equal(replayActorPose(waiting, ready, 0.5).pull.wait, 0.75);
  assert.equal(waiting.pull.wait, 1);
  assert.equal(replayActorPose(old, { ...next, x: 113 }, 0.5) === old, true);
  assert.equal(replayActorPose(old, { ...next, kind: "bike" }, 0.5) === old, true);
  assert.equal(replayActorPose(old, null, 0.5) === old, true);
});

test("braking traffic keeps its lamps through a seek, playback and the last checkpoint", () => {
  const { view, world } = sample();
  const saved = pose("slowing", { x: 29, style: 0, ax: -2 });
  const fleet = { vehicles: [saved] };
  const actors = mountActorViews(view, world, fleet);
  const next = { world: { t: world.t + 0.5 }, fleet: { vehicles: [{ ...saved, x: 31, v: 3, ax: 0 }] } };
  actors.sync();
  actors.restore();
  actors.updateVehicles(0, 1, 1, next, 0);
  const car = view.scene.children.find((node) => node.name === "car-sedan" && node.position.x === saved.x);
  assert.equal(car.userData.brakeLevel, 1);
  assert.ok(car.userData.pivot.rotation.z < 0);
  actors.updateVehicles(0.1, 1, 1, next, 0.2);
  assert.equal(car.userData.brakeLevel, 1);
  actors.restore();
  actors.updateVehicles(0, 1, 1, null, 0, null, true);
  assert.equal(car.userData.brakeLevel, 1);
  Object.assign(saved, next.fleet.vehicles[0]);
  actors.updateVehicles(0.1, 1, 1, null, 0, null, true);
  assert.equal(car.userData.brakeLevel, 0, "coasting with a lower saved speed does not count as braking");
});

test("moving car batches follow the animated parts and release draws as cars leave", () => {
  const { view, world } = sample();
  const first = pose("first", { x: 29, style: 0, signal: "left" });
  // (a second sedan on the same rims, which share a draw)
  const { key } = streetLook("first", 0);
  const twin = Array.from({ length: 99 }, (_, i) => `twin_${i}`).find((id) => streetLook(id, 0).key === key);
  const second = pose(twin, { x: 38, style: 0, psi: 0.45, signal: "left" });
  const fleet = { vehicles: [first, second] };
  const actors = mountActorViews(view, world, fleet);
  const draw = () => {
    actors.sync();
    actors.updateVehicles(0.1, 0.6, 1, null, 0);
  };
  draw();
  const car = view.scene.children.find((node) => node.name === "car-sedan" && node.position.x === first.x);
  const batchFor = (mesh) =>
    view.scene.children.find((node) => node.name === "moving-traffic-batch" && node.geometry === mesh.geometry);
  const bodywork = car.getObjectByName("bodywork");
  const bodies = batchFor(bodywork);
  const lens = car.userData.blinkers.left;
  const indicators = batchFor(lens);
  const wheel = car.userData.wheels.find(({ steer }) => steer).wheel;
  const wheels = batchFor(wheel);
  assert.deepEqual([bodies.count, indicators.count, wheels.count], [2, 2, 8]);
  assert.equal(bodywork.layers.mask, 0);
  assert.equal(lens.visible, true);
  assert.equal(car.getObjectByName("rear-lamps").layers.mask, 1);
  assert.equal(wheels.castShadow, wheel.castShadow);
  const matrix = new THREE.Matrix4();
  const wheelIndex = car.userData.wheels.findIndex((entry) => entry.wheel === wheel);
  wheels.getMatrixAt(wheelIndex, matrix);
  assert.deepEqual(matrix.elements, wheel.matrixWorld.elements.map(Math.fround));

  assert.throws(() => {
    actors.updateVehicles(0, 0.6, 1, null, 0, () => {
      throw new Error("interrupted road effects");
    });
  }, /interrupted road effects/);
  draw();
  assert.deepEqual([bodies.count, indicators.count, wheels.count], [2, 2, 8]);

  world.t = 0.6; // Both indicators blink off but will reuse the same batch.
  draw();
  assert.equal(indicators.count, 0);
  assert.equal(indicators.parent, view.scene);
  world.t = 0.9;
  draw();
  assert.equal(indicators.count, 2);

  car.visible = false;
  draw();
  assert.equal(wheels.count, 4);
  assert.equal(bodies.count, 0);
  car.visible = true;
  draw();
  assert.equal(wheels.count, 8);
  assert.equal(bodies.count, 2);

  first.x = 30;
  first.delta = 0.4;
  second.signal = null;
  draw();
  wheels.getMatrixAt(wheelIndex, matrix);
  assert.deepEqual(matrix.elements, wheel.matrixWorld.elements.map(Math.fround));
  assert.equal(lens.layers.mask, 1);
  assert.equal(indicators.visible, false);

  fleet.vehicles.pop();
  draw();
  assert.equal(bodywork.layers.mask, 1);
  assert.equal(bodies.count, 0);
  assert.equal(wheels.count, 4);
  let disposed = 0;
  wheels.addEventListener("dispose", () => disposed++);
  fleet.vehicles.pop();
  draw();
  assert.equal(disposed, 1);
  assert.equal(batchFor(wheel), undefined);
});

function parkedBody(view, original) {
  const { lod, index } = view.scene.children.find((node) => node.userData.instances).userData.instances.get(original);
  return () => {
    const slot = lod.full.slots[index];
    if (slot < 0) {
      assert.ok(
        lod.children.every((group) => group.slots[index] === -1),
        "the bay has no remaining parts",
      );
      return null;
    }
    const mesh = lod.full.children[0],
      matrix = new THREE.Matrix4();
    assert.ok(slot < mesh.count);
    mesh.getMatrixAt(slot, matrix);
    return matrix.elements[12];
  };
}

test("moving, parking again and reinstating an earlier bay preserve one drawing", () => {
  const { view, world, fleet } = sample();
  const original = world.parked.list[0];
  Object.freeze(original);
  const actors = mountActorViews(view, world, fleet);
  assert.equal(world.parked.added.length, world.parked.list.length);
  const body = parkedBody(view, original);
  assert.equal(body(), original.x);
  world.parked.list.shift();
  world.parked.removed.push(original);
  const sameIdElsewhere = pose(original.id, { x: 65 });
  world.parked.list.push(sameIdElsewhere);
  world.parked.added.push(sameIdElsewhere, sameIdElsewhere);
  world.parked.revision++;
  actors.sync();
  assert.equal(body(), null);
  assert.equal(world.parked.added.at(-1) === sameIdElsewhere, true);
  assert.equal(world.parked.removed.length, 1);
  const at = () => view.scene.children.filter((node) => node.userData.style && node.position.x === 65);
  assert.equal(at().length, 1);

  world.parked.list.pop();
  world.parked.list.unshift({ ...original });
  world.parked.removed.push(original);
  world.parked.revision++;
  const transient = at()[0].userData.pool.geometry;
  let retired = 0;
  transient.addEventListener("dispose", () => retired++);
  actors.restore();
  actors.sync();
  assert.equal(body(), original.x);
  assert.equal(at().length, 0);
  assert.equal(retired, 1);
  assert.equal(world.parked.added.at(-1) === sameIdElsewhere, true);
  assert.equal(world.parked.removed.length, 2);
});

for (const multi of [false, true]) {
  test(`a body stays with the car as it leaves the kerb, parks and rewinds (multi-draw ${multi})`, () => {
    const { view, world, fleet } = sample();
    const original = Object.freeze(pose("challenge_parked", { x: 12, v: 0, delta: 0, color: 0xd9b685, curb: "right" }));
    const pull = Object.freeze(
      pose("car_p1", { x: original.x, v: 0, delta: 0, color: original.color, pull: { wait: 2 } }),
    );
    const body = createCarMesh(original.color, original.id);
    assert.notEqual(
      body.userData.style,
      createCarMesh(pull.color, pull.id).userData.style,
      "the two IDs seed different bodies",
    );
    const { parked } = world;
    parked.list = [original];
    parked.activeDoors = [];
    fleet.vehicles = [];
    setMultiDraw(multi);
    try {
      const actors = mountActorViews(view, world, fleet);
      const { lod, index } = view.scene.getObjectByName("Parked cars").userData.instances.get(original);
      const bay = lod.objects[index];
      const paint = multi ? bay.parts[0].levels[0] : lod.full.children[0].geometry;
      assert.equal(paint === body.getObjectByName("bodywork").geometry, true);
      const sync = (seek = false) => {
        parked.revision++;
        if (seek) actors.restore();
        actors.sync();
        actors.updateVehicles(0, 0, 1, null, 0, null, seek);
      };
      const at = (x) =>
        view.scene.children.filter((m) => m.userData.style && m.position.x === x).map((m) => m.userData.style);
      parked.list = [];
      parked.removed.push(
        { ...original, id: "old" },
        original,
        { ...original, id: "other", x: 20 },
        { ...original, id: "wrong", color: 0xff0000 },
      );
      fleet.vehicles = [pull];
      sync();
      assert.ok(bay.hidden);
      assert.deepEqual(at(12), [body.userData.style]);
      const steeringAt = (x) =>
        view.scene.children
          .find((m) => m.userData.style && m.position.x === x)
          .userData.wheels.filter((w) => w.steer)
          .map((w) => w.pivot.rotation.y);
      assert.deepEqual(steeringAt(12), [parkedSteer(original), parkedSteer(original)]);
      const moving = pose(pull.id, { x: 15, color: original.color });
      fleet.vehicles = [moving];
      sync();
      assert.deepEqual(at(15), [body.userData.style]);

      fleet.vehicles = [];
      const reparked = Object.freeze({ ...moving, x: 55, curb: "right", v: 0, delta: -0.24 });
      parked.list = [reparked];
      parked.activeDoors = [{ id: "door", owner: reparked, x: 56, y: -2, psi: -0.7 }];
      const doorHeights = (root) =>
        ["door-panel", "door-window"].map((name) => root.getObjectByName(name).geometry.parameters.height);
      const expected = doorHeights(createDoorMesh(original));
      assert.notDeepEqual(expected, doorHeights(createDoorMesh(reparked)), "the glass distinguishes these two bodies");
      for (const seek of [false, true]) {
        sync(seek);
        assert.deepEqual(at(55), [body.userData.style]);
        assert.deepEqual(steeringAt(55), [-0.24, -0.24]);
        assert.deepEqual(doorHeights(view.scene), expected);
      }
      parked.activeDoors = [];
      parked.list = [];
      parked.removed.push(reparked);
      for (const [wait, delta, angle] of [
        [2, 0, -0.24],
        [0.75, 0, -0.12],
        [0.5, 0, 0],
        [0.75, 0.14, 0.14],
      ]) {
        fleet.vehicles = [Object.freeze(pose("car_p2", { x: 55, color: original.color, pull: { wait }, v: 0, delta }))];
        sync();
        assert.deepEqual(at(55), [body.userData.style], "a second departure follows the first seed");
        assert.deepEqual(steeringAt(55), [angle, angle]);
      }
      fleet.vehicles = [];
      sync();
      fleet.vehicles = [pose("car_p2", { x: 55, color: original.color, pull: { wait: 0.75 }, v: 0, delta: 0 })];
      sync(true);
      assert.deepEqual(steeringAt(55), [-0.12, -0.12]);
      fleet.vehicles = [];
      parked.list = [{ ...original }];
      parked.removed = [];
      sync(true);
      assert.equal(bay.hidden, false);
      assert.deepEqual(at(55), []);
      parked.list = [];
      fleet.vehicles = [{ ...moving }];
      sync(true);
      assert.ok(bay.hidden);
      assert.deepEqual(at(15), [body.userData.style], "a jump past the merge still uses the original body");
      fleet.vehicles = [{ ...moving, color: 0xff0000 }];
      sync(true);
      assert.deepEqual(
        at(15),
        [createCarMesh(0xff0000, moving.id).userData.style],
        "the same ID with a different paint gets its own seed",
      );
      fleet.vehicles = [{ ...moving, style: 7 }];
      sync(true);
      assert.deepEqual(at(15), ["pickup"], "an explicit body takes precedence");
    } finally {
      setMultiDraw(false);
    }
  });
}

test("parked cars reconcile only when the parked revision changes", () => {
  const { view, world, fleet } = sample();
  const original = world.parked.list[0];
  const actors = mountActorViews(view, world, fleet);
  const body = parkedBody(view, original);
  const at = () => view.scene.children.filter((node) => node.userData.style && node.position.x === 65);

  world.parked.list[0] = pose(original.id, { x: 65 });
  actors.sync();
  assert.equal(body(), original.x);
  assert.equal(at().length, 0);

  world.parked.revision++;
  actors.sync();
  assert.equal(body(), null);
  assert.equal(at().length, 1);
});

test("a traffic car that finishes parking has unlit rear lamps", () => {
  const { view, world, fleet } = sample();
  const car = pose("parker", { x: 70 });
  fleet.vehicles.push(car);
  const actors = mountActorViews(view, world, fleet);
  fleet.vehicles.pop();
  car.v = 0;
  world.parked.list.push(car);
  world.parked.added.push(car);
  world.parked.revision++;
  actors.sync();
  const mesh = view.scene.children.find((node) => node.userData.style && node.position.x === car.x);
  assert.equal(mesh.userData.tail.emissiveIntensity, 0);
  assert.equal(
    mesh.userData.brake.some((lamp) => lamp.visible),
    false,
  );
});

test("retired traffic frees its resources and a reused ID can show a new vehicle kind", () => {
  const { view, world, fleet } = sample();
  const actors = mountActorViews(view, world, fleet);
  const bus = view.scene.children.find((node) => node.userData.bus);
  const destination = bus.getObjectByName("destination").material;
  const ownedHead = bus.userData.head;
  let ownedDisposed = 0;
  let sharedDisposed = 0;
  ownedHead.addEventListener("dispose", () => ownedDisposed++);
  destination.addEventListener("dispose", () => sharedDisposed++);
  const busState = fleet.vehicles.find((v) => v.id === "bus");
  busState.kind = "bike";
  actors.sync();
  assert.equal(bus.parent === null, true);
  assert.equal(ownedDisposed, 1);
  assert.equal(sharedDisposed, 0);
  actors.updateVehicles(0, 0, 1, null, 0);
  assert.equal(view.scene.children.filter((node) => node.userData.bike).length, 3);
});

test("render-side high-beam policy cannot overwrite the pose supplied by the simulation", () => {
  const { view, world, fleet } = sample();
  const actors = mountActorViews(view, world, fleet);
  const ego = createCarMesh();
  addHeadlights(ego);
  const supplied = { ...world.ego, highBeam: false };
  actors.updateEgo(ego, supplied, 0, 1);
  assert.equal(supplied.highBeam, false);
  assert.equal(ego.userData.headlights[0].intensity, 180);
});

test("feature badges retain their references to mounted visual state", () => {
  const { view, world } = sample();
  world.balls = { enabled: true };
  world.ice = { enabled: true, version: 0, list: [] };
  world.roadClosures = { enabled: true };
  const features = mountFeatureViews(view, world);
  assert.equal(features.balls.meshes.size, 0);
  assert.equal(features.roadClosures.meshes.size, 0);
  assert.equal(features.ice.group.visible, false);
  assert.equal(features.puddles, null);
});

test("a walker keeps phase with the displayed feet live and between replay checkpoints", () => {
  const { view, world, fleet } = sample();
  const walker = { id: "walker", look: "ped_7", x: 0, y: 0, psi: 0, v: 1.3, phase: 0 };
  world.crowd.list = [walker];
  const actors = mountActorViews(view, world, fleet);
  actors.capture();
  walker.x = walker.phase = 0.4;
  actors.updatePeople(0.5, null, 0, "dry");
  const mesh = actors.people.get("walker");
  const contacts = view.scene.getObjectByName("Pedestrian contact");
  assert.ok(contacts.isInstancedMesh && contacts.count > 0 && !contacts.castShadow);
  assert.equal(contacts.layers.mask, 2);
  const sole = () => mesh.userData.legs.map(({ ankle }) => ankle.getWorldPosition(new THREE.Vector3()).toArray());
  const halfway = sole();
  assert.equal(mesh.position.x, 0.2);
  assert.equal(walker.phase, 0.4, "live interpolation leaves simulation phase alone");
  const next = { ...walker };
  walker.x = walker.phase = 0;
  actors.updatePeople(1, { world: { crowd: { list: [next] } } }, 0.5, "dry");
  assert.deepEqual(sole(), halfway);
  assert.equal(walker.phase, 0);
  assert.equal(next.phase, 0.4);
  walker.x = walker.phase = 0.2;
  actors.updatePeople(1, null, 0, "dry");
  assert.deepEqual(sole(), halfway, "matches the exact step");
  walker.frozen = 1;
  actors.updatePeople(1, null, 0, "dry");
  assert.equal(contacts.count, 0, "no floating contacts under a fallen person");
  world.crowd.list = Array.from({ length: 25 }, (_, i) => ({ ...walker, id: `walker-${i}`, frozen: 0, x: i, v: 0 }));
  actors.updatePeople(1, null, 0, "dry");
  const grown = view.scene.getObjectsByProperty("name", "Pedestrian contact");
  assert.equal(grown.length, 1);
  assert.equal(grown[0].count, 50);
  // Compare the uploaded points with the soles before rendering the first frame and after a jump.
  const checkSoles = () => {
    let index = 0;
    for (const walker of world.crowd.list) {
      const person = actors.people.get(walker.id);
      person.updateMatrixWorld(true);
      for (const { ankle } of person.userData.legs) {
        const matrix = new THREE.Matrix4();
        grown[0].getMatrixAt(index++, matrix);
        const point = new THREE.Vector3(0.05, -SOLE, 0).applyMatrix4(ankle.matrixWorld);
        assert.ok(Math.hypot(point.x - matrix.elements[12], point.z - matrix.elements[14]) < 1e-5);
      }
    }
    assert.equal(index, grown[0].count);
  };
  checkSoles();
  for (const walker of world.crowd.list) {
    walker.y = -8;
    walker.psi = 1.5;
  }
  world.t += 2;
  actors.updatePeople(1, null, 0, "dry");
  checkSoles();
  view.camera.position.x = 150;
  actors.updatePeople(1, null, 0, "dry");
  assert.equal(grown[0].visible, false);
});

test("unbatched feature poses follow their own scenario records", () => {
  const { view, world, fleet } = sample();
  const actors = mountActorViews(view, world, fleet);
  actors.updateVehicles(0, 0, 1, null, 0);
  const reversing = view.scene.children.find((node) => node.position.x === 43 && node.userData.reverseLamps);
  assert.equal(
    reversing.userData.reverseLamps.every((m) => m.visible),
    true,
  );
  const tow = view.scene.getObjectByName("roadside-tow_truck") ?? view.scene.getObjectByName("roadside-tow");
  assert.ok(tow?.userData.roadside);
  assert.equal(view.scene.getObjectByName("roadside-police").userData.roadside.kind, "police");
  assert.equal(view.scene.children.filter((node) => node.userData.schoolBus).length, 1);
  assert.ok(view.scene.children.some((node) => node.userData.emergency && node.userData.kind === "fire_truck"));
  const ordinary = view.scene.children.find((node) => node.userData.style && node.userData.flashHead);
  assert.ok(!!ordinary?.userData.flashHead);
  assert.equal(view.scene.children.filter((node) => node.position.x === 40 && node.userData.bike).length, 1);
  const { world: state } = sample();
  const frozen = mountActorViews(view, state, { vehicles: [] });
  frozen.updatePeople(1, null, 0, "dry");
  const person = frozen.people.get("adult");
  assert.equal(person.geometry.drawRange.count, person.userData.umbrellaStart);
});
