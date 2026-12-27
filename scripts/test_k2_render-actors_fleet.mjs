import { test } from "node:test";
import assert, { near, same } from "./safe_assert.mjs";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const { syncBodySway, resetActorMotion } = await import("../static/js/render/actor-motion.js");
const { createBusMesh, syncBus, kneel } = await import("../static/js/render/bus.js");
const { createStreetcarMesh, syncStreetcar } = await import("../static/js/render/streetcar.js");
const { createSchoolBusMesh, syncSchoolBus, CROSSING_ARM_M } = await import("../static/js/render/school-bus.js");
const { createEmergencyMesh, syncEmergency } = await import("../static/js/render/emergency.js");
const { createPlowMesh, syncPlow } = await import("../static/js/render/snow-plow.js");
const { createTruckMesh, syncTruck } = await import("../static/js/render/collection-truck.js");
const { createVanMesh, syncVan } = await import("../static/js/render/delivery-van.js");
const { createRoadsideMesh, syncRoadside } = await import("../static/js/render/roadside.js");
const { ROADSIDE_SPECS } = await import("../static/js/sim/roadside.js");
const rail = await import("../static/js/render/rail.js");
const { retireActor } = await import("../static/js/render/actor-resources.js");
const { Coach, fleetPaint } = await import("../static/js/render/coachwork.js");
const { AMBULANCE, BUS, COLLECTION_TRUCK, DELIVERY_VAN, FIRE_TRUCK, SCHOOL_BUS, SNOW_PLOW, STREETCAR, TOW_TRUCK } =
  await import("../static/js/sim/vehicle.js");

const pose = { x: 0, y: 0, psi: 0, v: 8, ax: 0, latAccel: 0, delta: 0 };
const run = (mesh, sync, state, frames = 60, dt = 1 / 60) => {
  for (let i = 0; i < frames; i++) sync(mesh, state, dt, i * dt, 0);
};

test("heavy vehicles' bodies dip under braking and lean out of turns, about their middle", () => {
  const kinds = [
    ["bus", createBusMesh("b1", "14 Downtown"), syncBus],
    ["school bus", createSchoolBusMesh("s1"), syncSchoolBus],
    ["ambulance", createEmergencyMesh("ambulance", "a1"), syncEmergency],
    ["fire truck", createEmergencyMesh("fire_truck", "f1"), syncEmergency],
    ["plow", createPlowMesh({ id: "p1", x: 0, y: 0, psi: 0 }), syncPlow],
    ["collection truck", createTruckMesh({ id: "c1", x: 0, y: 0, psi: 0 }), syncTruck],
    ["van", createVanMesh({ id: "v1", x: 0, y: 0, psi: 0 }), syncVan],
  ];
  for (const [name, mesh, sync] of kinds) {
    const body = mesh.userData.body;
    run(mesh, sync, { ...pose, ax: -5 });
    assert.ok(body.rotation.z < -0.008, `${name}: nose down braking`);
    run(mesh, sync, { ...pose, latAccel: 3 }, 120);
    assert.ok(body.rotation.x > 0.01, `${name}: leans out of a left turn`);
    // the wheels stay on the road: only the body moves
    same(mesh.userData.wheels[0].pivot.parent, mesh, `${name}: wheels on the chassis`);
    resetActorMotion(mesh);
    assert.equal(body.rotation.x + body.rotation.z + body.position.y, 0, `${name}: a seek levels it`);
  }
  // pivoting about the middle keeps the body's middle where it was
  const actor = {},
    body = new THREE.Group();
  syncBodySway(actor, body, { ax: -8, latAccel: 0 }, 0.5, { pitchPer: 0.01, pivot: [3, 1] });
  const middle = new THREE.Vector3(3, 1, 0).applyEuler(body.rotation).add(body.position);
  assert.ok(middle.distanceTo(new THREE.Vector3(3, 1, 0)) < 1e-9);
});

test("a bus kneels toward the curb at a stop; its destination signs read brighter after dark", () => {
  const bus = createBusMesh("b2", "99 B-Line");
  const body = bus.userData.body;
  run(bus, syncBus, { ...pose, v: 0, doors: true }, 120);
  assert.ok(body.position.y < -0.07, "lowered");
  assert.ok(body.rotation.x > 0.02, "leaning toward the curb (+Z)");
  run(bus, syncBus, { ...pose, v: 0, doors: false }, 180);
  assert.ok(body.position.y > -0.01, "back up to ride height");
  assert.deepEqual(kneel(Number.NaN), { drop: 0, roll: 0, pitch: 0 });
  const [front] = bus.userData.signs;
  syncBus(bus, pose, 0.1, 0, 0);
  const day = front.emissiveIntensity;
  syncBus(bus, pose, 0.1, 0, 1);
  assert.ok(front.emissiveIntensity > day + 1);
  syncBus(bus, pose, 0.1, 0, 0);
  // a folded bike rack across the front bumper
  const details = bus.children[0].children.find((m) => m.geometry?.userData?.parts?.["bike-rack-tray"]);
  assert.ok(details, "bike-rack parts in the batched details");
  assert.equal(details.geometry.userData.parts["bike-rack-arm"].length, 2);
});

test("a streetcar sways on its bogies, with the lean taken from how its heading turns", () => {
  const car = createStreetcarMesh("t1", "504 King");
  // (no lateral acceleration reported, as for a vehicle placed along its rails)
  const onRails = { x: 0, y: 0, v: 8, ax: 0 };
  for (let i = 0; i < 120; i++) syncStreetcar(car, { ...onRails, psi: i * 0.004 }, 1 / 60, i / 60, 0);
  assert.ok(car.userData.body.rotation.x > 0.003, "leans out of the curve");
  for (let i = 0; i < 200; i++) syncStreetcar(car, { ...onRails, psi: 0.48 }, 1 / 60, 2 + i / 60, 0);
  assert.ok(Math.abs(car.userData.body.rotation.x) < 1e-3, "upright on the straight");
  syncStreetcar(car, pose, 0.1, 0, 1);
  assert.ok(car.userData.sign.emissiveIntensity > 2, "destination sign brighter at night");
});

// Read the print from both approaches. A mirrored back, tilted UVs or hardware in front of the letters fails.
function checkPrint(face, along, objects) {
  assert.ok(face.material.map.image.trace.some(([op, text]) => op === "fillText" && text === "STOP"));
  const center = new THREE.Box3().setFromObject(face).getCenter(new THREE.Vector3());
  const up = new THREE.Vector3(0, 1, 0);
  for (const side of [-1, 1]) {
    const direction = along.clone().multiplyScalar(side);
    const right = direction.clone().cross(up);
    const sample = (x, y) => {
      const origin = center.clone().sub(direction).addScaledVector(right, x).addScaledVector(up, y);
      const [hit] = new THREE.Raycaster(origin, direction).intersectObjects(objects);
      same(hit?.object, face, "the lettering faces the viewer and is unobstructed");
      return hit.uv;
    };
    const left = sample(-0.1, 0),
      rightEdge = sample(0.1, 0),
      top = sample(0, 0.1);
    assert.ok(rightEdge.x > left.x && top.y > left.y);
    near(rightEdge.y, left.y, 1e-5);
    near(top.x, (left.x + rightEdge.x) / 2, 1e-5);
  }
}

test("a school bus swings out its crossing arm and flashes its stop-arm lamps with the reds", () => {
  const bus = createSchoolBusMesh("s2");
  const u = bus.userData;
  syncSchoolBus(bus, { ...pose, v: 0, school: { arm: false } }, 0.1, 0);
  assert.ok(Math.abs(u.gate.rotation.y - Math.PI / 2) < 1e-9, "folded across the bumper");
  run(bus, syncSchoolBus, { ...pose, v: 0, doors: true, school: { arm: true, lights: "red" } }, 120);
  assert.ok(Math.abs(u.gate.rotation.y) < 0.02, "square ahead of the bus");
  const tip = new THREE.Vector3(CROSSING_ARM_M, 0, 0);
  bus.updateMatrixWorld(true);
  checkPrint(bus.getObjectByName("stop-arm"), new THREE.Vector3(1, 0, 0), u.arm.children);
  u.gate.localToWorld(tip);
  const front = new THREE.Box3().setFromObject(u.body.getObjectByName("bumpers"));
  assert.ok(tip.x > front.max.x + 1.4, "reaching out ahead");
  const lit = new Set();
  for (let i = 0; i < 20; i++) {
    syncSchoolBus(bus, { ...pose, v: 0, doors: true, school: { arm: true, lights: "red" } }, 0.05, i * 0.05);
    lit.add(u.armLamps.map((l) => l.material.emissiveIntensity > 0).join());
  }
  assert.ok(lit.has("true,false") && lit.has("false,true"), "in turn");
  assert.equal(lit.has("true,true"), false);
  run(bus, syncSchoolBus, { ...pose, v: 0, school: { arm: false } }, 120);
  assert.equal(
    u.armLamps.some((l) => l.material.emissiveIntensity > 0),
    false,
  );
});

test("emergency headlamps wig-wag with the siren; turn indicators blink on emergency vehicles and plows", () => {
  const amb = createEmergencyMesh("ambulance", "a2");
  const u = amb.userData;
  const headlamps = amb.getObjectByName("headlamps");
  assert.equal(headlamps.material.length, 2);
  assert.deepEqual(
    headlamps.geometry.groups.filter((g) => g.count > 0).map((g) => g.materialIndex),
    [0, 1],
  );
  u.phase = 0;
  const [left, right] = headlamps.material;
  for (const t of [0.1, 0.6]) {
    syncEmergency(amb, { ...pose, siren: true }, 0.05, t);
    assert.ok(left.emissiveIntensity > right.emissiveIntensity + 1, "left flash");
    syncEmergency(amb, { ...pose, siren: true }, 0.05, t + 0.25);
    assert.ok(right.emissiveIntensity > left.emissiveIntensity + 1, "right flash");
  }
  syncEmergency(amb, pose, 0.05, 0.3, 0);
  assert.equal(left.emissiveIntensity, right.emissiveIntensity, "steady without the siren");
  for (const mesh of [amb, createPlowMesh({ id: "p2", x: 0, y: 0, psi: 0 })]) {
    const sync = mesh === amb ? syncEmergency : syncPlow;
    const turns = mesh.userData.turns;
    assert.equal(turns.length, 4);
    sync(mesh, { ...pose, signal: "left" }, 0.05, 0.1);
    assert.ok(turns.filter((l) => l.side === "left").every((l) => l.mesh.material.emissiveIntensity > 0));
    assert.ok(turns.filter((l) => l.side === "right").every((l) => l.mesh.material.emissiveIntensity === 0));
    sync(mesh, { ...pose, signal: "left" }, 0.05, 0.6);
    assert.ok(turns.every((l) => l.mesh.material.emissiveIntensity === 0));
  }
});

test("the plow's salt spinner turns while it works", () => {
  const plow = createPlowMesh({ id: "p3", x: 0, y: 0, psi: 0 });
  const spinner = plow.userData.spinner;
  syncPlow(plow, { ...pose, beacons: false }, 0.1, 0);
  assert.equal(spinner.rotation.y, 0);
  syncPlow(plow, { ...pose, beacons: true }, 0.1, 0.1);
  assert.ok(spinner.rotation.y !== 0);
  const turned = spinner.rotation.y;
  syncPlow(plow, { ...pose, v: 0, beacons: true }, 0.1, 0.2);
  assert.equal(spinner.rotation.y, turned, "parked, it stops");
});

test("roadside tow trucks and police cars wash the road with their flashing lights", () => {
  for (const [kind, colors] of [
    ["tow_truck", [0xffa21a, 0xffe0a0]],
    ["police", [0xff1a1a, 0x1a4dff]],
  ]) {
    const vehicle = { ...pose, v: 0, id: `r-${kind}`, kind, spec: ROADSIDE_SPECS[kind], flashing: false };
    const mesh = createRoadsideMesh(vehicle);
    const spill = mesh.userData.roadside.spill;
    syncRoadside(mesh, vehicle, 0.1, 0, 1);
    assert.equal(spill.visible, false, `${kind}: dark when not flashing`);
    const seen = new Set();
    let flashes = 0;
    vehicle.flashing = true;
    for (let i = 0; i < 40; i++) {
      const lit = spill.visible;
      syncRoadside(mesh, vehicle, 0.025, i * 0.025, 1);
      if (spill.visible && !lit) flashes++;
      if (spill.visible) assert.ok(spill.material.opacity > 0.3);
      seen.add(spill.visible ? spill.material.color.getHex() : null);
    }
    assert.ok(flashes > 1, `${kind}: repeated flashes`);
    assert.deepEqual(seen, new Set([null, ...colors]), `${kind}: both colours and dark between flashes`);
    retireActor(mesh);
  }
});

test("level crossings: red lamps under each crossbuck flash in turn while a train comes", () => {
  const crossing = [10, 20];
  const lamps = [-1, 1].map((side) => {
    const m = new THREE.Mesh(new THREE.CircleGeometry(0.1), null);
    m.userData = { crossing, side };
    return m;
  });
  const far = [{ x: 600, y: 20, rail: { gong: true } }];
  const near = [{ x: 60, y: 20, rail: { gong: true } }];
  const quiet = [{ x: 15, y: 20, rail: { gong: false } }];
  assert.equal(rail.crossingActive(...crossing, far), false);
  assert.equal(rail.crossingActive(...crossing, near), true);
  assert.equal(rail.crossingActive(...crossing, quiet), false, "a train standing silent sets nothing off");
  assert.equal(rail.crossingActive(...crossing, undefined), false);
  rail.crossingLampsFrame(lamps, near, 0.1);
  const first = lamps.map((l) => l.material.emissiveIntensity > 0);
  rail.crossingLampsFrame(lamps, near, 0.6);
  const second = lamps.map((l) => l.material.emissiveIntensity > 0);
  assert.deepEqual(first, [true, false]);
  assert.deepEqual(second, [false, true]);
  rail.crossingLampsFrame(lamps, far, 0.1);
  assert.equal(
    lamps.some((l) => l.material.emissiveIntensity > 0),
    false,
  );
  // the view mounts only where the map has crossing lamps, and leaves them alone when it has none
  assert.equal(rail.view.mount.run({ scene: new THREE.Scene() }), null);
  const scene = new THREE.Scene(),
    group = new THREE.Group();
  group.name = "crossing-lamps";
  group.add(...lamps);
  scene.add(group);
  const mounted = rail.view.mount.run({ scene });
  assert.equal(mounted.length, 2);
  rail.view.mount.frame(mounted, { world: { t: 0.1 }, fleet: { trains: { list: near } } });
  assert.ok(lamps[0].material.emissiveIntensity > 0);
  rail.view.mount.frame(mounted, { world: { t: 0.1 }, fleet: {} });
  assert.equal(lamps[0].material.emissiveIntensity, 0, "trains off: dark");
});

function arcTimes(mesh, sync) {
  const { arc } = mesh.userData;
  const times = [];
  for (let i = 0; i < 600; i++) {
    sync(mesh, pose, 0.1, i * 0.1, 1);
    if (arc.visible) times.push(i * 0.1);
  }
  assert.ok(times.length > 5 && times.length < 60, `${arc.name}: ${times.length} flashes in a minute`);
  for (const [v, dark] of [
    [pose.v, 0],
    [0, 1],
  ]) {
    sync(mesh, pose, 0.1, times[0], 1);
    assert.equal(arc.visible, true);
    sync(mesh, { ...pose, v }, 0.1, times[0], dark);
    assert.equal(arc.visible, false, `${arc.name}: ${dark ? "standing" : "by day"}`);
  }
  return times;
}

test("the heritage car's trolley shoe arcs at the wire now and then, only after dark and moving", () => {
  const trolley = (id) => arcTimes(rail.createTrainMesh(id), rail.syncTrain);
  assert.notDeepEqual(trolley("h1"), trolley("h2"), "each car on its own");
});

test("rail vehicles light the road ahead after dark and the streetcar's pantograph arcs too", () => {
  const tram = createStreetcarMesh("t3", "501");
  for (const [mesh, sync] of [
    [rail.createTrainMesh("h3"), rail.syncTrain],
    [tram, syncStreetcar],
  ]) {
    const { pool } = mesh.userData;
    sync(mesh, pose, 0.1, 0, 0);
    assert.equal(pool.visible, false, "not by day");
    sync(mesh, pose, 0.1, 0, 1);
    assert.ok(pool.visible && pool.material.opacity > 0.3 && pool.position.x > 5, "ahead of the vehicle");
  }
  arcTimes(tram, syncStreetcar);
});

test("grazing geese look up as the car comes", async () => {
  const zone = await import("../static/js/render/geese.js");
  const scene = new THREE.Scene();
  const geese = new zone.GeeseView(scene);
  const gaggle = {
    phase: "waiting",
    geo: { uIn: 10, uOut: 20 },
    geese: Array.from({ length: 6 }, (_, i) => ({ x: i, y: 0, v: 0, psi: 0, u: 0, wobble: i * 0.3, gosling: false })),
  };
  const grazing = (ego) => {
    geese.sync({ ego, geese: { gaggles: [gaggle] } }, 1, null);
    return geese.meshes["false:true"].count;
  };
  const far = grazing({ x: 60, y: 0 }); // (within drawing distance, beyond ALERT_M)
  assert.ok(far > 0, "some grazing with no car near");
  assert.equal(grazing({ x: 10, y: 3 }), 0, "every head up with the car near");
  assert.equal(geese.meshes["false:false"].count, 6);
});

test("a school bus's flashing warning lamps wash the road round it, amber then red", async () => {
  const { warningWash } = await import("../static/js/render/school-bus.js");
  const bus = createSchoolBusMesh("s3");
  const spill = bus.userData.spill;
  syncSchoolBus(bus, { ...pose, school: {} }, 0.1, 0, 1);
  assert.equal(spill.visible, false, "no lamps, no wash");
  syncSchoolBus(bus, { ...pose, v: 2, school: { lights: "amber" } }, 0.1, 0.1, 1);
  assert.ok(spill.visible && spill.material.color.getHex() === 0xffa21a && spill.material.opacity > 0.4);
  syncSchoolBus(bus, { ...pose, v: 0, school: { lights: "red", arm: true } }, 0.1, 0.2, 0);
  assert.equal(spill.material.color.getHex(), 0xff2414);
  assert.ok(spill.material.opacity < 0.1, "faint by day");
  assert.equal(warningWash("green", 1), null);
});

test("a coach's skin faces outward, its halves match, its wheel arches are open and what is laid on it stays on top", () => {
  const arch = { x: 0, y: 0.5, r: 0.6 };
  const coach = new Coach({
    arches: [arch],
    stations: [2, -1.2],
    rows: [
      { y: 0.4, front: 4, rear: -2, half: 1, nose: 0.3, tail: 0.1, bow: 0.1 },
      { y: 1.4, front: 3.8, half: 1.1 },
      { y: 2.4, front: 3.2, half: 0.95 },
      { y: 2.5, front: 2.9, half: 0.8 },
    ],
  });
  function* triangles({ attributes: { position, normal } }) {
    assert.ok(position.count > 0 && position.count % 3 === 0, "complete triangles");
    assert.equal(normal.count, position.count);
    const n = new THREE.Vector3();
    for (let i = 0; i < position.count; i += 3) {
      const corners = [0, 1, 2].map((j) => new THREE.Vector3().fromBufferAttribute(position, i + j));
      const tri = new THREE.Triangle(...corners);
      const face = tri.getNormal(new THREE.Vector3());
      assert.ok(face.lengthSq() > 0, "non-degenerate triangle");
      for (let j = i; j < i + 3; j++) {
        n.fromBufferAttribute(normal, j);
        near(n.length(), 1, 1e-4, `unit normal at ${j}`);
        assert.ok(n.dot(face) >= 0, `normal faces out at ${j}`);
      }
      yield { corners, face, at: tri.getMidpoint(new THREE.Vector3()) };
    }
  }
  const middle = new THREE.Vector3(1, 1.4, 0);
  const halves = [[], []];
  for (const { corners, face, at } of triangles(coach.skin())) {
    assert.ok(face.dot(at.clone().sub(middle)) >= -1e-9, "every face looks out");
    if (Math.abs(at.z) > 0.9) assert.ok(Math.hypot(at.x - arch.x, at.y - arch.y) >= arch.r * 0.9, "open wheel arch");
    for (const p of corners) halves[Number(at.z > 0)].push([p.x, p.y, Math.abs(p.z)].join());
  }
  assert.deepEqual(halves[0].sort(), halves[1].sort(), "the halves have mirrored vertices");
  // a pane on the front, round its corner, and one on the side: a steady height off the skin
  for (const [face, from, to] of [
    ["front", -0.95, 0.95],
    ["side", 1, 3.5],
  ]) {
    const pane = coach.patch(face, from, to, 0.7, 2.2, { lift: 0.01, cols: 6 });
    for (const { corners } of triangles(pane)) {
      for (const p of corners) {
        const u = face === "front" ? p.z : p.x;
        const gap = p.distanceTo(coach.point(face, u, p.y));
        assert.ok(gap > 0.006 && gap < 0.03, `${face}: ${gap.toFixed(4)} m off the skin`);
      }
    }
  }
});

test("commercial vehicles share one paint, stay within their width and keep to a triangle and draw budget", () => {
  const at = { x: 0, y: 0, psi: 0 };
  const fleet = [
    ["bus", () => createBusMesh("b1", "4 Powell"), BUS.width],
    ["school bus", () => createSchoolBusMesh("s1"), SCHOOL_BUS.width],
    ["streetcar", () => createStreetcarMesh("t1", "501 Queen"), STREETCAR.width],
    ["ambulance", () => createEmergencyMesh("ambulance", "a1"), AMBULANCE.width],
    ["fire truck", () => createEmergencyMesh("fire_truck", "f1"), FIRE_TRUCK.width],
    ["plow", () => createPlowMesh({ id: "p1", ...at }), SNOW_PLOW.width],
    ["collection truck", () => createTruckMesh({ id: "c1", ...at }), COLLECTION_TRUCK.width],
    ["van", () => createVanMesh({ id: "v1", ...at }), DELIVERY_VAN.width],
    ["tow truck", () => createRoadsideMesh({ id: "r1", kind: "tow_truck", ...at }), TOW_TRUCK.width],
  ];
  for (const [name, create, width] of fleet) {
    const mesh = create(),
      again = create();
    const paint = mesh.getObjectByName("bodywork");
    assert.equal(paint.material === fleetPaint, true, `${name}: the fleet's paint`);
    assert.equal(paint.geometry === again.getObjectByName("bodywork").geometry, true, `${name}: one shape for all`);
    const bounds = new THREE.Box3().setFromBufferAttribute(paint.geometry.attributes.position);
    assert.ok(Math.abs(bounds.max.z + bounds.min.z) < 0.02, `${name}: as wide to the left as to the right`);
    assert.ok(bounds.max.z * 2 < width + 0.13, `${name}: ${(bounds.max.z * 2).toFixed(2)} m wide`);
    let triangles = 0,
      draws = 0;
    // Budget all parts together, even temporarily hidden lamps. Three submits each visible material group.
    mesh.traverse((node) => {
      if (!node.isMesh) return;
      const { geometry, material } = node;
      draws += Array.isArray(material)
        ? geometry.groups.filter((g) => g.count > 0 && material[g.materialIndex]?.visible).length
        : Number(material.visible);
      triangles += (geometry.index ?? geometry.attributes.position).count / 3;
    });
    assert.ok(triangles > 6000 && triangles < 13_000, `${name}: ${triangles} triangles`);
    assert.ok(draws <= 34, `${name}: ${draws} draws`);
  }
});
