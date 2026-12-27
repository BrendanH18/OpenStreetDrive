import assert from "node:assert/strict";
import { test } from "node:test";
import { shaderInput } from "./render_actor_test_support.mjs";

const THREE = await import("three");
const { Overlays, PATH_HALF_M, pinSize, routeProgress, traceLength } = await import("../static/js/render/overlays.js");
const { PerceptionView, easeRanges, outlineSegments } = await import("../static/js/render/perception.js");
const { ChaseCamera, CHASE } = await import("../static/js/render/chase-camera.js");
const { OrbitCamera } = await import("../static/js/render/orbit-camera.js");
const { CinematicCamera, CINEMATIC_SHOTS } = await import("../static/js/render/cinematic-camera.js");
const { createEmergencyMesh, syncEmergency } = await import("../static/js/render/emergency.js");
const { createPlowMesh, syncPlow } = await import("../static/js/render/snow-plow.js");
const { createTruckMesh, syncTruck } = await import("../static/js/render/collection-truck.js");
const { createBusMesh, syncBus } = await import("../static/js/render/bus.js");
const { createStreetcarMesh, syncStreetcar } = await import("../static/js/render/streetcar.js");
const { bandMaterial, syncReflectiveBands } = await import("../static/js/render/work-zone.js");
const { retireActor } = await import("../static/js/render/actor-resources.js");

const straight = (n = 30, step = 1) => Array.from({ length: n + 1 }, (_, i) => [i * step, 0]);

test("candidate paths fade along their length and the chosen one carries chevrons", () => {
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  const trace = [7, 10, 18, 37].map((x) => [x, 0]);
  overlays.setCandidates(
    [
      { id: "a", trace, eligible: true },
      { id: "b", trace: trace.map(([x]) => [x, 2]), eligible: true },
    ],
    "a",
  );
  const chosen = overlays.candidateMeshes.find((m) => m.material === overlays.mats.chosen);
  const { position, uv } = chosen.geometry.attributes;
  const stations = new Set();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    stations.add(x);
    assert.ok(Math.abs(uv.getX(i) - (x - 7) / 30) < 1e-6, `path fade at x=${x}`);
  }
  assert.deepEqual(stations, new Set(trace.map(([x]) => x)));
  const eligible = overlays.candidateMeshes.find((m) => m.material === overlays.mats.eligible);
  const halfWidth = (mesh) => {
    const at = mesh.geometry.attributes.uv;
    return Math.max(...Array.from({ length: at.count }, (_, i) => Math.abs(at.getY(i))));
  };
  assert.ok(Math.abs(halfWidth(chosen) - PATH_HALF_M.chosen) < 1e-6);
  assert.ok(Math.abs(halfWidth(eligible) - PATH_HALF_M.other) < 1e-6);
  // the fade is compiled into the material, and the chevrons, whose spacing only the chosen path gives
  const compiled = (material) => {
    const shader = shaderInput();
    material.onBeforeCompile(shader);
    return shader;
  };
  const drawn = compiled(overlays.mats.chosen);
  assert.ok(drawn.fragmentShader.includes("mix( 1.0, 0.3, clamp( vGuide.x"));
  assert.match(drawn.fragmentShader, /chevrons\(\s*vGuide\.x\s*\*\s*uPath\.w,\s*vGuide\.y,\s*uPath\.z,/);
  assert.ok(drawn.uniforms.uPath.value.z > 2, "chevrons a few metres apart");
  assert.equal(drawn.uniforms.uPath.value.w, 30, "over the path's own length");
  assert.equal(compiled(overlays.mats.eligible).uniforms.uPath.value.z, 0, "no chevrons on the others");
  assert.equal(traceLength(trace), 30);
});

test("the route dims behind the car and the destination pin stays readable far away", () => {
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  const route = { pts: straight(100, 2), cum: straight(100, 2).map(([x]) => x), hint: 12, endPoint: () => [200, 0] };
  overlays.setRoute(route);
  assert.equal(routeProgress(route), 24);
  assert.equal(routeProgress({ cum: [0, 5], hint: 9 }), 5);
  assert.equal(routeProgress(null), 0);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(200, 2, 0);
  overlays.tick(1, camera);
  assert.equal(overlays.progress.value, 24);
  assert.equal(overlays.pin.scale.x, 1.5, "close by, the pin keeps its own size");
  camera.position.set(-100, 30, 0);
  overlays.tick(1.2, camera);
  assert.ok(overlays.pin.scale.x > 8, "300 m off it grows to stay visible");
  assert.equal(pinSize(Number.NaN), 1.5);
  assert.equal(pinSize(1e6), 9);
  const shader = shaderInput();
  overlays.mats.route.onBeforeCompile(shader);
  assert.equal(shader.uniforms.uProgress, overlays.progress);
});

test("the perception footprint follows the car every frame and glides between samples", () => {
  const eased = easeRanges(Float64Array.from([10, 10]), [20, 0], 0.05);
  assert.deepEqual([...eased], [15, 5]);
  assert.deepEqual([...easeRanges(null, [3, 4], 0.1)], [3, 4], "a first sample is drawn as it is");
  assert.deepEqual([...easeRanges(Float64Array.from([1]), [9], Number.NaN)], [1]);
  assert.equal(outlineSegments([0, 0], [4, 0], false).length, 1);
  const dashes = outlineSegments([0, 0], [4, 0], true);
  assert.equal(dashes.length, 3);
  assert.deepEqual(dashes[1], [
    [1.4, 0],
    [2.2, 0],
  ]);
  const view = new PerceptionView(new THREE.Scene());
  view.setEnabled(true);
  view.heading = 0;
  view.ranges = Float64Array.from({ length: 64 }, () => 10);
  view.target = Float64Array.from({ length: 64 }, () => 30);
  for (const [time, x, radius] of [
    [1000, 5, 10],
    [1040, 9, 18],
  ]) {
    view.follow({ x, y: 7 }, time);
    for (const mesh of [view.footprint, view.rim]) {
      const vertex = new THREE.Vector3().fromBufferAttribute(mesh.geometry.attributes.position, 1);
      assert.deepEqual(mesh.localToWorld(vertex).toArray(), [x + radius, 0.08, -7]);
      assert.ok(Math.abs(mesh.geometry.boundingSphere.radius - radius) < 1e-5);
    }
    assert.ok(view.rim.geometry.boundingSphere.equals(view.footprint.geometry.boundingSphere));
  }
  assert.equal(view.rim.geometry.attributes.position, view.footprint.geometry.attributes.position);
  view.setEnabled(false);
  assert.equal(view.ranges, null);
});

test("the chase camera trails the car's heading, moves in and widens with speed and looks into curves", () => {
  const rig = new ChaseCamera();
  const ego = { x: 0, y: 0, psi: 0, v: 0, r: 0, spec: { length: 4.5 } };
  const state = JSON.stringify(ego);
  const rest = rig.pose(ego, 0.016);
  assert.deepEqual(rest.position, [-CHASE.back, 0, CHASE.up], "at rest, straight behind");
  assert.deepEqual(rest.look, [CHASE.ahead, 0, CHASE.aim]);
  assert.equal(rest.fov, 58);
  // a sudden turn of the car swings the camera round over time, not at once
  const turned = rig.pose({ ...ego, psi: 1 }, 0.05);
  assert.ok(rig.heading > 0.02 && rig.heading < 0.5);
  assert.ok(turned.position[1] < 0, "still mostly behind the old heading");
  for (let i = 0; i < 200; i++) rig.pose({ ...ego, psi: 1 }, 0.05);
  assert.ok(Math.abs(rig.heading - 1) < 1e-3, "and settles behind the car");
  // speed: closer and a little lower behind a wider lens, so the car keeps its size
  const fast = new ChaseCamera();
  for (let i = 0; i < 200; i++) fast.pose({ ...ego, v: 20 }, 0.05);
  const quick = fast.pose({ ...ego, v: 20 }, 0.05);
  assert.ok(quick.position[0] > -CHASE.back && quick.position[2] < CHASE.up && quick.fov > CHASE.fov + 8);
  const size = (pose) => 1 / (-pose.position[0] * Math.tan((pose.fov * Math.PI) / 360));
  assert.ok(Math.abs(size(quick) / size(rest) - 1) < 0.12, "the car is drawn within an eighth of its size at rest");
  // a left turn (positive yaw rate) moves the aim to the left
  const curve = new ChaseCamera();
  for (let i = 0; i < 100; i++) curve.pose({ ...ego, v: 10, r: 0.5 }, 0.05);
  assert.ok(curve.pose({ ...ego, v: 10, r: 0.5 }, 0.05).look[1] > 1);
  // reduced motion: none of that
  const still = new ChaseCamera();
  for (let i = 0; i < 100; i++) still.pose({ ...ego, v: 20, r: 0.3 }, 0.05, 1.45, false);
  assert.deepEqual(still.pose({ ...ego, v: 20, r: 0.3 }, 0.05, 1.45, false), rest);
  // a seek puts it straight behind the car again
  rig.pose({ ...ego, x: 500, psi: -2 }, 0.05);
  assert.equal(rig.heading, -2);
  assert.equal(JSON.stringify(ego), state, "never modifies the vehicle");
  const broken = new ChaseCamera().pose({ x: Number.NaN, y: 0, psi: Number.NaN, v: Infinity }, Number.NaN, Number.NaN);
  assert.equal([...broken.position, ...broken.look, broken.fov].every(Number.isFinite), true);
});

test("the orbit zoom glides to the requested distance", () => {
  const rig = new OrbitCamera();
  const ego = { x: 0, y: 0, psi: 0, spec: { length: 4.5, rearOverhang: 0.9 } };
  const first = rig.pose(ego, 1.45, 0.016);
  rig.zoom(800, ego.spec);
  assert.ok(rig.distance > 25, "the requested distance changes at once");
  const step = rig.pose(ego, 1.45, 0.016);
  const reach = (p) => Math.hypot(p.x - p.look[0], p.y - p.look[1]);
  assert.ok(reach(step) > reach(first) && reach(step) < rig.distance * Math.cos(rig.elevation) - 1);
  for (let i = 0; i < 120; i++) rig.pose(ego, 1.45, 0.016);
  assert.ok(Math.abs(reach(rig.pose(ego, 1.45, 0.016)) - rig.distance * Math.cos(rig.elevation)) < 1e-3);
  // without a frame time it is where it was asked to be
  rig.zoom(-800, ego.spec);
  assert.ok(Math.abs(reach(rig.pose(ego)) - rig.distance * Math.cos(rig.elevation)) < 1e-9);
});

test("cinematic shots follow a reversing car, keep their height to the vehicle and end on a hero shot", () => {
  assert.equal(CINEMATIC_SHOTS.at(-1), "hero");
  const shoot = (name, ego, height) => {
    const rig = new CinematicCamera();
    rig.index = CINEMATIC_SHOTS.indexOf(name) - 1;
    rig.cut(ego);
    return rig.pose(ego, 0, height);
  };
  const ego = { x: 0, y: 0, psi: 0, v: 8, spec: { length: 4.5, rearOverhang: 0.9 } };
  const back = { ...ego, v: -3 };
  assert.ok(shoot("bumper", ego).position[0] < 0 && shoot("bumper", back).position[0] > 0);
  assert.ok(shoot("lead", ego).position[0] > 0 && shoot("lead", back).position[0] < 0);
  assert.ok(shoot("bumper", ego, 1.87).position[2] > shoot("bumper", ego, 1.29).position[2]);
  const hero = shoot("hero", ego);
  assert.ok(hero.position[0] > 4 && hero.position[1] > 0 && hero.position[2] < 1 && hero.fov < 40);
});

test("beacons wash the road with their colour and fleets light their cabins after dark", () => {
  const ambulance = createEmergencyMesh("ambulance", "amb_1");
  const pose = { x: 0, y: 0, psi: 0, v: 0, siren: true };
  let colours = new Set(),
    lit = 0;
  for (let t = 0; t < 1; t += 0.02) {
    syncEmergency(ambulance, pose, 0.02, t, 1);
    if (ambulance.userData.spill.visible) {
      lit++;
      colours.add(ambulance.userData.spill.material.color.getHex());
    }
  }
  assert.ok(lit > 5 && colours.size >= 2, "the wash changes colour with the bars");
  syncEmergency(ambulance, { ...pose, siren: false }, 0.02, 0.5, 1);
  assert.equal(ambulance.userData.spill.visible, false, "dark when the siren is off");
  let flash = 0;
  for (; flash < 1; flash += 0.01) {
    syncEmergency(ambulance, pose, 0.02, flash, 0);
    if (ambulance.userData.spill.visible) break;
  }
  const day = ambulance.userData.spill.material.opacity;
  syncEmergency(ambulance, pose, 0.02, flash, 1);
  assert.ok(day > 0 && ambulance.userData.spill.material.opacity > day * 4, "much stronger at night");
  const plow = createPlowMesh({ id: "plow_1", x: 0, y: 0, psi: 0 });
  colours = new Set();
  for (let t = 0; t < 1; t += 0.05) {
    syncPlow(plow, { ...pose, beacons: true }, 0.05, t, 1);
    if (plow.userData.spill.visible) colours.add(plow.userData.spill.material.color.getHex());
  }
  assert.ok(colours.size === 2, "amber and blue in turn");
  const truck = createTruckMesh({ id: "truck_1", x: 0, y: 0, psi: 0 });
  syncTruck(truck, { ...pose, beacons: false }, 0.05, 0.1, 1);
  assert.equal(truck.userData.spill.visible, false);
  syncTruck(truck, { ...pose, beacons: true }, 0.05, 0.1, 1);
  assert.equal(truck.userData.spill.visible, true);
  // the spill's material is the vehicle's own and leaves with it
  const material = ambulance.userData.spill.material;
  let disposed = false;
  material.addEventListener("dispose", () => {
    disposed = true;
  });
  retireActor(ambulance);
  assert.equal(disposed, true);
  // cabin lights and reflective bands
  const bus = createBusMesh("bus_1", "14 Hastings"),
    tram = createStreetcarMesh("tram_1", "501 Queen");
  const glass = (vehicle) => vehicle.getObjectByName("windows").material;
  syncBus(bus, pose, 0.02, 0, 0);
  syncStreetcar(tram, pose, 0.02, 0, 0);
  assert.equal(glass(bus).emissiveIntensity, 0);
  assert.equal(glass(tram).emissiveIntensity, 0);
  syncBus(bus, pose, 0.02, 0, 1);
  syncStreetcar(tram, pose, 0.02, 0, 1);
  assert.ok(glass(bus).emissiveIntensity > 0.3 && glass(tram).emissiveIntensity > 0.3);
  syncReflectiveBands(0);
  const plain = bandMaterial.emissiveIntensity;
  syncReflectiveBands(1);
  assert.ok(bandMaterial.emissiveIntensity > plain * 5);
  syncReflectiveBands(Number.NaN);
  assert.equal(bandMaterial.emissiveIntensity, plain);
});
