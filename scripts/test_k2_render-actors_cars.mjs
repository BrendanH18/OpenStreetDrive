import assert from "node:assert/strict";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const cars = await import("../static/js/render/cars.js");
const { createCarMesh, syncCar, syncCarLights, addHeadlights, createBikeMesh, syncBike } = cars;
const { springToward, SUSPENSION, resetActorMotion } = await import("../static/js/render/actor-motion.js");
const ego = await import("../static/js/render/ego-effects.js");
const { retireActor } = await import("../static/js/render/actor-resources.js");
const { TrafficCarBatches } = await import("../static/js/render/traffic-cars.js");
const { VEHICLE_MODELS } = await import("../static/js/sim/vehicle-models.js");

const pose = { x: 0, y: 0, psi: 0, v: 5, ax: 0, latAccel: 0, delta: 0 };
const STYLES = [0, 2, 3, 5, 6, 7]; // sedan, hatch, suv, sport, wagon, pickup
const box = (geometry) => new THREE.Box3().setFromBufferAttribute(geometry.attributes.position);
const ranges = (mesh, part) => mesh.geometry.userData.parts?.[part] ?? [];

function drivenCar(model = "compact") {
  const car = createCarMesh(0x2f7cff, "ego", model);
  addHeadlights(car);
  return car;
}

function rearPlate(car) {
  car.updateMatrixWorld(true);
  const { body, platePlace } = car.userData;
  const ray = new THREE.Raycaster(new THREE.Vector3(-3, platePlace[1], 0), new THREE.Vector3(1, 0, 0));
  const panels = body.children.filter((o) => o.isMesh && o.visible);
  return ray.intersectObjects(panels, false)[0]?.object.name;
}

test("every car has reversing lamps that light only while it backs up, in the plates' draw when unlit", () => {
  for (const style of STYLES) {
    const car = createCarMesh(0x335577, `car-${style}`, style);
    const u = car.userData;
    assert.equal(u.reverse.name, "reverse-lamps");
    syncCar(car, pose, 0.1, 0.1);
    assert.equal(u.reverse.visible, false, "driving forward: dark");
    syncCar(car, { ...pose, v: -1.2 }, 0.1, 0.2);
    assert.equal(u.reverse.visible, true, "backing up: lit");
    syncCar(car, { ...pose, v: -0.1 }, 0.1, 0.3);
    assert.equal(u.reverse.visible, false, "creeping: not yet");
    // the unlit lenses are part of the plates' merge, so batched parked cars show them too
    const plates = car.getObjectByName("plates");
    assert.equal(rearPlate(car), "plates", `${style}: a plain rear plate on traffic`);
    assert.equal(ranges(plates, "reverse-lamp").length, 2);
    assert.equal(ranges(plates, "fog-lamp").length, 2);
    // the lit lens lies just behind the unlit one at the rear bumper
    const lit = box(u.reverse.geometry),
      body = box(car.getObjectByName("bodywork").geometry);
    assert.ok(lit.max.x < body.min.x + 0.1, `${style}: at the rear`);
    assert.ok(lit.min.y > 0.25 && lit.max.y < u.windshield.base[1] - 0.3, `${style}: in the bumper`);
  }
});

test("a garage car stands alone: any model by its id and paint, with no scene, vehicle or frame loop", () => {
  for (const model of VEHICLE_MODELS) {
    const car = cars.createGarageCar(model.id, 0xa32932);
    const u = car.userData;
    assert.equal(car.parent, null);
    assert.equal(u.modelId, model.id);
    assert.equal(car.getObjectByName("bodywork").material.color.getHex(), 0xa32932);
    assert.equal(car.getObjectByName("windows").material.transparent, true, "a cabin to look into");
    assert.equal(rearPlate(car), "touring-plate", `${model.id}: the number faces the road`);
    assert.ok(!car.getObjectByProperty("isSkinnedMesh", true), "unoccupied on the turntable");
    const bounds = new THREE.Box3();
    for (const { wheel } of u.wheels) bounds.union(new THREE.Box3().setFromObject(wheel));
    assert.ok(Math.abs(bounds.min.y) < 0.02, `${model.id}: its tires on the ground`);
    bounds.union(new THREE.Box3().setFromObject(car.getObjectByName("bodywork")));
    const size = bounds.getSize(new THREE.Vector3());
    assert.ok(Math.abs(size.x - model.spec.length) < 0.12 && size.y <= model.height + 0.02, `${model.id}: its size`);
    syncCar(car, { ...pose, v: 0, ax: -3, hazards: true }, 0.1, 0.1);
    assert.ok(u.blinkers.left.visible && u.blinkers.right.visible && u.tail.emissiveIntensity > 1, "its lamps work");
    const print = u.plate;
    addHeadlights(car);
    assert.ok(u.plate === print, "adding lamps keeps the garage plate");
    assert.equal(car.getObjectsByProperty("name", "touring-plate").length, 1);
    retireActor(car);
    const driven = drivenCar(model.id);
    assert.ok(driven.getObjectByName("driver")?.isSkinnedMesh, `${model.id}: occupied on a drive`);
    assert.equal(rearPlate(driven), "touring-plate");
    retireActor(driven);
  }
});

test("snow and road dirt lie on a car's own colour, and black paint keeps something to shade", () => {
  // Batched cars carry their colour per instance: multiplied in last, it would turn the snow on a black car black.
  const { material } = createCarMesh(0x0f1114).getObjectByName("bodywork");
  const { vertexShader, fragmentShader } = THREE.ShaderLib.physical;
  const shader = { vertexShader, fragmentShader, uniforms: {} };
  material.onBeforeCompile(shader);
  const code = shader.fragmentShader;
  const steps = ["#include <color_fragment>", "carInk = max", "diffuseColor.rgb, mix(", "snowColor, snowCover"];
  const at = steps.map((step) => code.indexOf(step));
  assert.ok(at[0] > 0, "the colour");
  for (let i = 1; i < at.length; i++) assert.ok(at[i] > at[i - 1], `${steps[i]} after ${steps[i - 1]}`);
  assert.equal(code.split(steps[0]).length, 2, "the colour goes on once");
  // (a name used before its declaration fails the whole shader, and the bodywork is not drawn at all)
  for (const [type, name] of [
    ["vec3", "snowColor"],
    ["float", "snowCover"],
    ["float", "carDirt"],
  ]) {
    const declared = code.indexOf(`${type} ${name} =`);
    assert.ok(
      declared > 0 && code.search(new RegExp(`\\b${name}\\b`)) === declared + type.length + 1,
      `${name} declared first`,
    );
  }
  // what the panels mirror below the horizon follows the light on the car, so it never falls to black by day
  assert.match(code, /carRoad = [^;]*irradiance/);
});

test("only rain beads on the lacquer and both kinds of window, before Three lights them", () => {
  const driven = drivenCar(),
    traffic = createCarMesh(0x335577, "street", 0);
  const { vertexShader, fragmentShader } = THREE.ShaderLib.physical;
  let film;
  for (const [car, part] of [
    [driven, "bodywork"],
    [driven, "windows"],
    [traffic, "windows"],
  ]) {
    const shader = { vertexShader, fragmentShader, uniforms: {} };
    car.getObjectByName(part).material.onBeforeCompile(shader);
    film ??= shader.uniforms.uCarFilm;
    assert.ok(film && shader.uniforms.uCarFilm === film, "one weather change reaches every finish");
    assert.match(shader.vertexShader, /vCarAt\s*=\s*position\s*;/, "the drops follow the car, independent of its UVs");
    const code = shader.fragmentShader;
    assert.match(code, /if\s*\(\s*uCarFilm\.x\s*<\s*0\.5\s*\)\s*return n;/);
    const start = code.indexOf("#include <clearcoat_normal_fragment_maps>");
    const end = code.indexOf("#include <lights_physical_fragment>");
    assert.ok(start > 0 && end > start);
    const rain = code.slice(start, end);
    assert.match(rain, /#ifdef USE_CLEARCOAT\s+clearcoatNormal\s*=\s*carRainNormal\(\s*clearcoatNormal,\s*vCarAt\s*\)/);
    assert.match(rain, /#else\s+normal\s*=\s*carRainNormal\(\s*normal,\s*vCarAt\s*\)/);
  }
  for (const weather of ["rain", "fog", "snow", "dry"]) {
    syncCarLights(0, weather !== "dry", weather);
    assert.equal(film.value.x >= 0.5, weather === "rain", weather);
  }
});

test("hazard lights flash both indicators together", () => {
  const car = createCarMesh();
  syncCar(car, { ...pose, hazards: true }, 0.1, 0.1);
  assert.equal(car.userData.blinkers.left.visible && car.userData.blinkers.right.visible, true);
  syncCar(car, { ...pose, hazards: true }, 0.1, 0.6);
  assert.equal(car.userData.blinkers.left.visible || car.userData.blinkers.right.visible, false);
  syncCar(car, { ...pose, signal: "left" }, 0.1, 0.1);
  assert.equal(car.userData.blinkers.right.visible, false);
});

test("the driven car's fog lamps light in fog; traffic's never do; running lights dim at night", () => {
  const driven = drivenCar(),
    traffic = createCarMesh(0x2f7cff, "n1", 0);
  syncCarLights(0, true, "fog");
  syncCar(driven, pose, 0.1, 0);
  syncCar(traffic, pose, 0.1, 0);
  assert.equal(driven.userData.fog.visible, true);
  assert.equal(traffic.userData.fog.visible, false);
  syncCarLights(0, false, "dry");
  syncCar(driven, pose, 0.1, 0);
  assert.equal(driven.userData.fog.visible, false);
  const drl = driven.getObjectByName("daytime-running-lights").material;
  const day = drl.emissiveIntensity;
  syncCarLights(1, false, "dry");
  assert.ok(drl.emissiveIntensity < day * 0.5, "position-lamp level at night");
  syncCarLights(0, false, "dry");
  // fog lamps stay inside the body's rounded nose for every style
  for (const style of STYLES) {
    const car = createCarMesh(0x777777, `fog-${style}`, style);
    const fog = box(car.userData.fog.geometry),
      body = box(car.getObjectByName("bodywork").geometry);
    assert.ok(fog.max.z < body.max.z && fog.min.z > body.min.z, `${style}: within the body's width`);
    assert.ok(fog.max.x <= body.max.x + 0.06, `${style}: not ahead of the bumper`);
  }
});

test("new trim: a roof antenna, mirror glass, a rear wiper on hatchbacks, wagons and SUVs, brake discs", () => {
  const byStyle = Object.fromEntries(STYLES.map((s) => [s, createCarMesh(0x777777, `trim-${s}`, s)]));
  for (const [style, car] of Object.entries(byStyle)) {
    const trim = car.getObjectByName("trim-and-interior"),
      chrome = car.getObjectByName("brightwork");
    assert.equal(ranges(trim, "antenna").length, 1, `${style}: antenna`);
    assert.equal(ranges(chrome, "mirror-glass").length, 2, `${style}: mirror glass`);
    // the antenna stands on the roof, at its highest point
    const top = box(car.getObjectByName("bodywork").geometry).max.y;
    const p = trim.geometry.attributes.position,
      [{ start, count }] = ranges(trim, "antenna");
    let high = -Infinity;
    for (let i = start; i < start + count; i++) high = Math.max(high, p.getY(i));
    assert.ok(high > top - 0.03 && high < top + 0.12, `${style}: on the roof, not buried in it`);
  }
  const wiper = (car) => ranges(car.getObjectByName("trim-and-interior"), "rear-wiper").length;
  assert.deepEqual(
    STYLES.map((s) => wiper(byStyle[s])),
    [0, 1, 1, 0, 1, 0],
  );
  // the brake disc sits inside the rim, between the spokes' faces
  const wheel = byStyle[0].userData.wheels[0].wheel;
  const rim = wheel.geometry.groups.find((g) => g.materialIndex === 1);
  let inside = 0;
  const { index } = wheel.geometry,
    p = wheel.geometry.attributes.position;
  for (let i = rim.start; i < rim.start + rim.count; i++) if (Math.abs(p.getZ(index.getX(i))) < 0.015) inside++;
  assert.ok(inside >= 40, "disc vertices at the wheel's mid-plane");
});

test("the body rocks back past level once after a hard stop, then settles (damped spring)", () => {
  const car = createCarMesh();
  for (let i = 0; i < 60; i++) syncCar(car, { ...pose, ax: -7 }, 1 / 60, i / 60);
  const dive = car.userData.pitch;
  assert.ok(dive < -0.025, "nose dives under braking");
  let rebound = 0;
  for (let i = 0; i < 90; i++) {
    syncCar(car, { ...pose, v: 0, ax: 0 }, 1 / 60, 1 + i / 60);
    rebound = Math.max(rebound, car.userData.pitch);
  }
  assert.ok(rebound > 0.002, "rocks back past level");
  for (let i = 0; i < 240; i++) syncCar(car, { ...pose, v: 0, ax: 0 }, 1 / 60, 3 + i / 60);
  assert.ok(Math.abs(car.userData.pitch) < 1e-3, "settles");
  resetActorMotion(car);
  assert.equal(car.userData.pitchRate, 0);
  // stable and finite at any frame time
  const u = { x: 0 };
  springToward(u, "x", 1, 5);
  assert.ok(Number.isFinite(u.x) && Math.abs(u.x) < 2);
  springToward(u, "x", 1, Number.NaN);
  assert.ok(Number.isFinite(u.x));
  assert.ok(SUSPENSION.zeta < 1, "under-damped");
});

test("lit lenses keep traffic batched: lamps on or off, cars share their batches", () => {
  const scene = new THREE.Scene();
  const batches = new TrafficCarBatches(scene, { multiDraw: false });
  const a = createCarMesh(0x335577, "a", 0),
    b = createCarMesh(0x335577, "b", 0);
  syncCar(a, { ...pose, v: -1 }, 0.1, 0);
  syncCar(b, { ...pose, x: 5, v: -1 }, 0.1, 0);
  batches.add(a);
  batches.add(b);
  batches.flush();
  const lit = scene.children.filter((m) => m.isInstancedMesh && m.material === a.userData.reverse.material);
  assert.equal(lit.length, 1, "both cars' lit reversing lamps in one instanced draw");
  assert.equal(lit[0].count, 2);
});

test("the driven car seats a driver who looks into turns, and its wheels blur at speed", () => {
  const car = drivenCar();
  const fx = car.userData.egoEffects;
  assert.ok(fx.driver?.isSkinnedMesh);
  assert.equal(car.userData.body.children.includes(fx.driver), false, "not a body part traffic batches");
  const head = new THREE.Vector3();
  fx.driver.updateWorldMatrix(true, true);
  fx.driver.userData.neck.getWorldPosition(head);
  const roof = box(car.getObjectByName("bodywork").geometry).max.y;
  assert.ok(head.y < roof - 0.15 && head.y > 0.8, `head ${head.y.toFixed(2)} under a ${roof.toFixed(2)} m roof`);
  syncCar(car, { ...pose, signal: "left" }, 0.5, 0);
  assert.ok(fx.driver.userData.neck.rotation.y > 0.2, "looks left before a left turn");
  syncCar(car, { ...pose, signal: "right" }, 1, 1);
  assert.ok(fx.driver.userData.neck.rotation.y < -0.2);
  assert.equal(car.userData.wheels.length, 4);
  assert.equal(fx.blur.length, 4);
  const discs = car.userData.wheels.map(({ pivot }) => {
    const faces = pivot.children.filter((o) => o.name === "wheel-blur");
    assert.equal(faces.length, 1);
    const [face] = faces;
    assert.ok(face.isMesh && fx.blur.includes(face) && face.position.z * pivot.position.z > 0);
    assert.equal(face.visible, false, "at 5 m/s the spokes are still seen");
    return face;
  });
  syncCar(car, { ...pose, v: 18 }, 0.1, 2.1);
  assert.ok(discs.every((face) => face.visible && face.material.opacity > 0.7));
  syncCar(car, { ...pose, v: 2 }, 0.1, 2.2);
  assert.ok(
    discs.every((face) => !face.visible),
    "the spokes return when slowing",
  );
  assert.equal(ego.blurOpacity(Number.NaN, 0.3), 0);
  // traffic has none of this
  const traffic = createCarMesh(0x2f7cff, "n2", 0);
  syncCar(traffic, { ...pose, v: 20 }, 0.1, 0);
  assert.equal(traffic.userData.egoEffects, undefined);
  assert.equal(traffic.getObjectByName("driver"), undefined);
});

test("tyre marks: laid under a slide or a hard stop, in world space, cleared on a seek", () => {
  const car = drivenCar();
  const scene = new THREE.Scene();
  scene.add(car);
  const fx = car.userData.egoEffects;
  assert.equal(ego.skidIntensity({ v: 10, ax: -2, slipping: 0 }), 0);
  assert.equal(ego.skidIntensity({ v: 10, ax: 0, slipping: 0.8 }), 1);
  const brake = ego.skidIntensity({ v: 2.5, ax: -9.5, slipping: 0 });
  assert.ok(brake > 0.6);
  assert.equal(ego.skidIntensity({ v: -2.5, ax: 9.5, slipping: 0 }), brake, "same mark braking in reverse");
  for (const sign of [-1, 1]) {
    const accelerating = { v: sign * 2.5, ax: sign * 9.5 };
    assert.equal(ego.skidIntensity({ ...accelerating, slipping: 0 }), 0);
    assert.equal(ego.skidIntensity({ ...accelerating, slipping: 0.8 }), 1);
  }
  assert.equal(ego.skidIntensity({ v: 1, ax: -9.5, slipping: 1 }), 0, "too slow to mark");
  let x = 0;
  for (let i = 0; i < 30; i++) {
    x += 0.5;
    syncCar(car, { ...pose, x, v: 15, ax: -9 }, 1 / 30, i / 30);
  }
  assert.ok(fx.skids.laid > 50, `${fx.skids.laid} strips`);
  assert.equal(fx.skids.mesh.visible, true);
  // the marks stay where they were laid when the car moves on
  scene.updateMatrixWorld(true);
  assert.equal(fx.world.matrixWorld.equals(new THREE.Matrix4()), true);
  const p = fx.skids.mesh.geometry.attributes.position;
  assert.ok(p.getX(0) > -1 && p.getX(0) < 4.5, "the first strip is near where braking began");
  assert.ok(Math.abs(p.getY(0) - 0.012) < 1e-6, "on the asphalt, never under it");
  resetActorMotion(car);
  assert.equal(fx.skids.mesh.visible, false);
  assert.equal(fx.skids.laid, 0);
  // a jump starts a new strip rather than painting one across the map
  syncCar(car, { ...pose, x: 0, v: 15, ax: -9 }, 1 / 30, 5);
  syncCar(car, { ...pose, x: 400, v: 15, ax: -9 }, 1 / 30, 5.03);
  assert.equal(fx.skids.laid, 0);
});

test("snow tracks separate through a curve and exhaust vapour clears in the dry", () => {
  const car = drivenCar();
  const fx = car.userData.egoEffects;
  syncCarLights(0, false, "dry");
  for (let i = 0; i < 20; i++) syncCar(car, { ...pose, x: i * 0.6, v: 8 }, 1 / 20, i / 20);
  assert.equal(fx.tracks.laid, 0);
  assert.equal(fx.vapour.points.visible, false);
  syncCarLights(0.2, true, "snow");
  // In the first tenth of a second the puff rises 3.5 cm and drifts 7 cm behind the outlet.
  syncCar(car, { ...pose, x: 12, y: -7, psi: Math.PI / 3, v: 0 }, 0.1, 1.9);
  const pipe = car.userData.exhaust;
  const { position, color } = fx.vapour.points.geometry.attributes;
  const point = fx.vapour.points.localToWorld(new THREE.Vector3().fromBufferAttribute(position, 0));
  const puff = car.worldToLocal(point);
  assert.ok(pipe.x < 0 && color.getW(0) > 0);
  assert.ok(puff.distanceTo(new THREE.Vector3(pipe.x - 0.07, pipe.y + 0.035, pipe.z[0])) < 1e-5);
  for (let i = 0; i < 20; i++) syncCar(car, { ...pose, x: i * 0.6, v: 8 }, 1 / 20, 2 + i / 20);
  assert.ok(fx.tracks.laid > 20, "tracks behind the rear wheels");
  // On a straight the front and rear paths coincide.
  assert.equal(fx.tracks.last.size, 2);
  assert.equal(fx.tracks.mesh.geometry.drawRange.count, fx.tracks.laid * 6);
  assert.equal(fx.vapour.points.visible, true);
  let alive = 0;
  for (let i = 0; i < color.count; i++) if (color.getW(i) > 0) alive++;
  assert.ok(alive >= 2, `${alive} puffs`);
  const snowCount = fx.tracks.laid;
  syncCarLights(0, false, "dry");
  syncCar(car, pose, 0, 3);
  assert.equal(fx.tracks.mesh.visible || fx.vapour.points.visible, false, "hide snow effects for a dry photo");
  syncCarLights(0.2, true, "snow");
  syncCar(car, pose, 0, 3);
  assert.equal(fx.tracks.laid, snowCount);
  assert.ok(fx.tracks.mesh.visible && fx.vapour.points.visible, "the paused pose comes back");
  const radius = 6;
  for (let i = 0; i < 8; i++) {
    const a = i / 8;
    syncCar(
      car,
      {
        ...pose,
        x: 11.4 + radius * Math.sin(a),
        y: radius * (1 - Math.cos(a)),
        psi: a,
        delta: Math.atan(car.userData.spec.wheelbase / radius),
      },
      1 / 10,
      3 + i / 10,
    );
  }
  assert.equal(fx.tracks.last.size, 4, "all four contact points track through the turn");
  // Seven steps of 0.75 m exceed the 0.5 m spacing, on four tyres.
  assert.equal(fx.tracks.laid - snowCount, 28);
  // Every strip, including the curved front and rear marks, faces the sky.
  const geo = fx.tracks.mesh.geometry;
  const at = (i) => new THREE.Vector3().fromBufferAttribute(geo.attributes.position, geo.index.getX(i));
  for (let i = 0; i < geo.drawRange.count; i += 3) {
    const triangle = new THREE.Triangle(at(i), at(i + 1), at(i + 2));
    assert.ok(triangle.getNormal(new THREE.Vector3()).y > 0.99);
  }
  const outer = [...fx.tracks.last.values()].map(([x, y]) => Math.hypot(x - 11.4, y - radius));
  assert.ok(Math.max(...outer) > radius + car.userData.spec.track / 2 + 0.25, "front tread runs outside the rear arc");
  // A slipping car can go straight with the wheel turned or slide
  // sideways with the wheel straight. Trust the motion of its axles.
  const move = (x, vy, delta = 0) => syncCar(car, { ...pose, x, vy, r: 0, delta }, 0.1, 4 + x / 10);
  fx.tracks.clear();
  move(0, 0, 0.45);
  assert.equal(fx.tracks.last.size, 2);
  move(1, 1);
  assert.equal(fx.tracks.last.size, 4);
  move(2, 1);
  const tones = fx.tracks.mesh.geometry.attributes.color;
  const max = tones.getW(0);
  assert.ok(max > 0 && Math.abs(tones.getW(8) - max) < 1e-6);
  move(3, 0.25);
  const visible = new Set();
  for (let i = 6; i < 10; i++) visible.add(tones.getW(i * 4));
  assert.equal(visible.size, 2);
  assert.ok(Math.min(...visible) > 0 && Math.min(...visible) < max, "partial front tread in the fade band");
  // Exercise the live yaw velocity path with no steering input. A rear
  // axle travelling on a radius R puts the front axle at hypot(R, L).
  const { wheelbase, cgToFront } = car.userData.spec;
  const arc = (x, radius) => {
    const r = pose.v / radius;
    syncCar(car, { ...pose, x, vy: (wheelbase - cgToFront) * r, r }, 0.1, 4 + x / 10);
  };
  arc(4, 6);
  assert.equal(fx.tracks.last.size, 4);
  const halfFade = 1.5 * ego.TRACKS.halfWidth;
  const radiusAtHalf = (wheelbase ** 2 - halfFade ** 2) / (2 * halfFade);
  const next = fx.tracks.next;
  arc(5, radiusAtHalf);
  const alphas = Array.from({ length: 4 }, (_, i) => tones.getW(4 * (i + next))).sort((a, b) => a - b);
  for (let i = 0; i < 4; i++) assert.ok(Math.abs(alphas[i] - max * (i < 2 ? 0.5 : 1)) < 1e-6);
  const pos = fx.tracks.mesh.geometry.attributes.position;
  const steps = (fx.tracks.quads - 2 - fx.tracks.laid) / 4;
  for (let i = 0; i < steps; i++) move(6 + i, 1);
  assert.equal(fx.tracks.next, fx.tracks.quads - 2);
  const oldest = pos.getX(0);
  pos.clearUpdateRanges();
  tones.clearUpdateRanges();
  move(6 + steps, 1);
  assert.equal(fx.tracks.laid, fx.tracks.quads);
  assert.equal(geo.drawRange.count, fx.tracks.quads * 6);
  assert.equal(fx.tracks.next, 2);
  assert.ok(pos.getX(0) > oldest + steps - 2, "the new strip replaces the oldest");
  for (const attr of [pos, tones]) {
    const count = attr.itemSize * 8;
    assert.deepEqual(attr.updateRanges, [
      { start: attr.array.length - count, count },
      { start: 0, count },
    ]);
  }
  syncCarLights(0, false, "dry");
  for (let i = 0; i < 60; i++) syncCar(car, { ...pose, v: 8 }, 1 / 20, 5 + i / 20);
  assert.equal(fx.vapour.points.visible, false, "the vapour clears once out of the cold");
  assert.equal(fx.tracks.mesh.visible, false);
  assert.equal(fx.tracks.laid, 0, "old tracks cannot reappear in the next snowfall");
  // the instrument glow is dark by day and lit at night
  syncCar(car, pose, 0.1, 9, 0);
  assert.equal(fx.instruments.visible, false);
  syncCar(car, pose, 0.1, 9.1, 1);
  assert.ok(fx.instruments.visible && fx.instruments.material.opacity > 0.5);
  // released with the car
  let disposed = 0;
  fx.skids.mesh.geometry.addEventListener("dispose", () => disposed++);
  fx.vapour.points.geometry.addEventListener("dispose", () => disposed++);
  retireActor(car);
  assert.equal(disposed, 2);
});

test("bicycles: cranks still while coasting, a foot down at a stop, out of the saddle pulling away", () => {
  const bike = createBikeMesh(0x2b6cb0, "rider_7");
  const u = bike.userData,
    rider = u.rider.userData;
  syncBike(bike, { ...pose, v: 5 }, 0.1, 0);
  syncBike(bike, { ...pose, v: 5 }, 0.1, 0.1);
  assert.equal(u.state, "pedalling");
  for (let i = 0; i < 10; i++) syncBike(bike, { ...pose, v: 5 - i * 0.2 }, 0.1, 0.2 + i / 10);
  assert.equal(u.state, "coasting");
  const held = u.crank;
  syncBike(bike, { ...pose, v: 2.9 }, 0.1, 1.3);
  assert.equal(u.crank, held, "the cranks hold while coasting");
  for (let i = 0; i < 20; i++) syncBike(bike, { ...pose, v: 0 }, 0.1, 2 + i / 10);
  assert.equal(u.state, "stopped");
  assert.ok(bike.rotation.x < -0.08, "leans onto the foot down");
  const left = rider.legs.find((l) => l.side < 0);
  assert.ok(Math.abs(left.ankle.localToWorld(new THREE.Vector3(0.05, -0.06, 0)).y) < 1e-6, "left foot down");
  for (let i = 0; i < 6; i++) syncBike(bike, { ...pose, v: 0.4 + i * 0.25 }, 0.1, 4 + i / 10);
  assert.equal(u.state, "standing");
  assert.ok(u.rider.position.y > rider.seatY + 0.05, "out of the saddle");
  assert.equal(cars.riderState(Number.NaN, Number.NaN), "stopped");
  // cadence: riders change gear, so the cranks turn at a steady rate at any speed
  assert.ok(cars.cadence(8) / cars.cadence(4) < 1.35);
  assert.ok(cars.cadence(8) < 10 && cars.cadence(8) > 8);
  assert.equal(cars.cadence(Number.NaN), 0);
});

test("bicycle shoes follow the level platforms and both hands steer on the bars", () => {
  const bike = createBikeMesh(0x2b6cb0, "challenge_cyclist");
  const u = bike.userData;
  const { arms, legs } = u.rider.userData;
  const vector = (x, y, z) => new THREE.Vector3(x, y, z);
  const top = (pedal) => {
    pedal.geometry.computeBoundingBox();
    return pedal.localToWorld(vector(0, pedal.geometry.boundingBox.max.y, 0));
  };
  for (const scale of [0.9, 1, 1.08]) {
    u.rider.scale.setScalar(scale);
    for (const [state, v, ax] of [
      ["pedalling", 5, 0],
      ["standing", 2, 1],
      ["coasting", 4, -1],
      ["stopped", 0, 0],
    ]) {
      resetActorMotion(bike);
      for (let i = 0; i < 24; i++) {
        const delta = (((i % 3) - 1) * 40 * Math.PI) / 180;
        u.crank = (i * Math.PI) / 12;
        const signal = i === 6 ? "left" : i === 12 ? "right" : null;
        const recorded = Object.freeze({ ...pose, x: 20, y: -3, psi: 1.8, latAccel: delta * 2, v, ax, delta, signal });
        syncBike(bike, recorded, 0, 4, 1, true);
        assert.equal(u.state, state);
        assert.ok(u.bars.quaternion.angleTo(u.fork.quaternion) < 1e-6);
        const stem = bike.worldToLocal(u.bars.localToWorld(vector(0.903 - 0.82, 0.882 - 1, 0)));
        assert.ok(stem.distanceTo(vector(0.903, 0.882, 0)) < 1e-6, "the stem turns around the steering axis");
        for (const { hip, knee, ankle, side } of legs) {
          const sole = ankle.localToWorld(vector(0.05, -0.06, 0));
          if (state === "stopped" && side < 0) {
            const foot = bike.worldToLocal(ankle.getWorldPosition(vector()));
            const joint = bike.worldToLocal(hip.getWorldPosition(vector()));
            assert.ok(Math.abs(foot.x - joint.x - 0.14) < 1e-6, "short step under the rider");
            if (scale > 1) assert.ok(knee.rotation.z < -0.2, "tall riders bend the supporting knee");
            const left = u.pedals.find((p) => p.position.z < 0);
            const rim = left.position.z - left.geometry.parameters.depth / 2;
            for (const x of [-0.07, 0.17]) {
              const inside = bike.worldToLocal(ankle.localToWorld(vector(x, -0.06, 0.0475)));
              assert.ok(inside.z < rim, "the planted shoe clears the pedal");
            }
            for (const x of [-0.07, 0.17])
              for (const z of [-0.0475, 0.0475])
                assert.ok(
                  Math.abs(ankle.localToWorld(vector(x, -0.06, z)).y) < 1e-6,
                  "shoe flat on the road at a stop",
                );
            continue;
          }
          const pedal = u.pedals.find((p) => Math.sign(p.position.z) === side);
          const gap = sole.distanceTo(top(pedal));
          assert.ok(gap < 1e-6, `${state} at ${i} scale ${scale} foot ${side} missed the pedal by ${gap} m`);
          assert.ok(Math.abs(pedal.rotation.z + u.crankset.rotation.z) < 1e-6);
        }
        for (const { elbow, side } of arms) {
          const palm = elbow.localToWorld(vector(0, -0.28, 0));
          const handle = u.bars.localToWorld(vector(0, 0, side * 0.23));
          const gap = palm.distanceTo(handle);
          if (signal === (side < 0 ? "left" : "right")) assert.ok(gap > 0.35, "the signalling hand leaves the bars");
          else assert.ok(gap < 1e-6, `${state} at ${i} scale ${scale} hand ${side} missed the bar by ${gap} m`);
        }
      }
    }
  }
});

test("a stopped rider steps back onto the pedal smoothly, holds on pause and resets on seek", () => {
  const bike = createBikeMesh();
  const u = bike.userData;
  const left = u.rider.userData.legs.find((l) => l.side < 0);
  const shoe = () => left.ankle.localToWorld(new THREE.Vector3(0.05, -0.06, 0));
  const stop = { ...pose, v: 0, ax: 0, latAccel: 0 };
  const start = { ...stop, v: 1.1, ax: 1.2 };
  syncBike(bike, stop, 0, 0, 0, true);
  const planted = shoe();
  assert.ok(Math.abs(planted.y) < 1e-6);
  const seat = u.rider.position.clone();
  syncBike(bike, start, 1 / 60, 1 / 60, 0, true);
  assert.ok(seat.distanceTo(u.rider.position) < 0.01);
  const lifting = shoe();
  assert.ok(lifting.distanceTo(planted) < 0.03 && lifting.y > 0);
  syncBike(bike, start, 0, 1 / 60, 0, true);
  assert.ok(shoe().distanceTo(lifting) < 1e-6, "no motion on pause");
  let last = lifting;
  for (let i = 2; i <= 18; i++) {
    syncBike(bike, start, 1 / 60, i / 60, 0, true);
    const next = shoe();
    assert.ok(next.distanceTo(last) < 0.09 && next.y >= 0, "no snap or shoe below the road");
    last = next;
  }
  assert.ok(u.rider.position.y > seat.y + 0.05);
  resetActorMotion(bike);
  syncBike(bike, stop, 0, 0, 0, true);
  assert.ok(shoe().distanceTo(planted) < 1e-6, "seek goes directly to the planted foot");
});

test("bicycles: a replay holds the pedals still while slowing between checkpoints", () => {
  const bike = createBikeMesh();
  syncBike(bike, { ...pose, ax: -1.6 }, 0, 4, 0, true);
  syncBike(bike, { ...pose, ax: -1.6 }, 0.08, 4.08, 0, true);
  assert.equal(bike.userData.crank, 0);
  assert.ok(bike.userData.spin > 0);
  syncBike(bike, { ...pose, ax: 0 }, 0.08, 4.16, 0, true);
  assert.ok(bike.userData.crank > 0);
});

test("bicycles: hand signals, blinking rear lamps after dark, helmets in several colours", () => {
  const bike = createBikeMesh(0x2b6cb0, "rider_3");
  syncBike(bike, { ...pose, signal: "left" }, 0.1, 0);
  const arms = bike.userData.rider.userData.arms;
  const leftArm = arms.find((a) => a.side < 0),
    rightArm = arms.find((a) => a.side > 0);
  assert.ok(leftArm.shoulder.rotation.x > 1.2, "left arm out");
  assert.ok(rightArm.shoulder.rotation.x < 0.5);
  syncBike(bike, { ...pose, signal: "right" }, 0.1, 0.1);
  assert.ok(rightArm.shoulder.rotation.x < -1.2, "right arm out");
  assert.ok(leftArm.shoulder.rotation.x < 0.5);
  const rear = bike.userData.rear;
  const day = rear.material;
  const states = new Set();
  for (let i = 0; i < 10; i++) {
    syncBike(bike, pose, 0.05, i * 0.05, 1);
    states.add(rear.material);
  }
  assert.equal(states.size, 2, "blinks at night");
  syncBike(bike, pose, 0.05, 1, 0);
  assert.equal(rear.material, day, "a plain reflector by day");
  const helmet = (rider) => {
    const mesh = rider.getObjectByName("helmet");
    assert.ok(mesh?.isMesh && mesh.parent.isBone, "a helmet on the rider");
    return mesh.material.color.getHex();
  };
  const colors = Array.from({ length: 16 }, (_, i) => helmet(createBikeMesh(0x2b6cb0, `rider_${i}`)));
  assert.equal(colors[3], helmet(bike), "the same rider keeps the same helmet colour");
  assert.ok(new Set(colors).size >= 4, "at least four helmet colours");
});

test("emergency stop signal: hard braking at speed flashes the brake lamps; ordinary braking does not", () => {
  const car = createCarMesh();
  assert.equal(cars.emergencyStop({ ax: -8, v: 20 }, 0.2), true, "off in the second half of each flash");
  assert.equal(cars.emergencyStop({ ax: -8, v: 20 }, 0.05), false);
  assert.equal(cars.emergencyStop({ ax: -4, v: 20 }, 0.2), false, "ordinary braking: steady");
  assert.equal(cars.emergencyStop({ ax: -8, v: 8 }, 0.2), false, "below 50 km/h: steady");
  const levels = new Set();
  for (let i = 0; i < 16; i++) {
    syncCar(car, { ...pose, v: 22 - i * 0.13, ax: -8 }, 1 / 60, i / 60);
    levels.add(car.userData.tail.emissiveIntensity > 1);
  }
  assert.equal(levels.size, 2, "the lamps flash");
});

test("NA side markers, a tow hitch, pickup mud flaps, SUV running boards and a hatch spoiler", () => {
  const parts = (style, mesh, part) =>
    ranges(createCarMesh(0x777777, `p-${style}`, style).getObjectByName(mesh), part).length;
  for (const style of STYLES) assert.equal(parts(style, "rear-lamps", "side-marker"), 2, `${style}: rear side markers`);
  assert.deepEqual(
    STYLES.map((s) => parts(s, "trim-and-interior", "tow-hitch")),
    [0, 0, 1, 0, 0, 1],
  );
  assert.equal(parts(7, "trim-and-interior", "mud-flap"), 4);
  assert.equal(parts(0, "trim-and-interior", "mud-flap"), 0);
  assert.equal(parts(3, "trim-and-interior", "running-board"), 2);
  assert.equal(parts(2, "bodywork", "roof-spoiler"), 1);
  assert.equal(parts(0, "bodywork", "roof-spoiler"), 0);
});

test("a parked car's open door shows its cabin light after dark", () => {
  const owner = { id: "p9", x: 0, y: 0, psi: 0, color: 0x445566, style: 0, curb: "right", spec: { width: 1.8 } };
  const door = { id: "d", owner, x: 1.5, y: 0.9, psi: 0.6, spec: { length: 1.1, width: 0.12 } };
  const mesh = cars.createDoorMesh(owner, door);
  syncCarLights(0, false, "dry");
  cars.syncDoor(mesh, door);
  const day = mesh.userData.opening.material;
  syncCarLights(1, false, "dry");
  cars.syncDoor(mesh, door);
  assert.notEqual(mesh.userData.opening.material, day);
  assert.ok(mesh.userData.opening.material.emissiveIntensity > 0.5);
  syncCarLights(0, false, "dry");
  cars.syncDoor(mesh, door);
  assert.equal(mesh.userData.opening.material, day);
});

test("the driven car's brake and reversing lamps light the road behind it after dark", () => {
  const car = drivenCar();
  const glow = car.userData.egoEffects.rearGlow;
  assert.ok(glow.position.x < -1.5, "behind the car");
  syncCar(car, { ...pose, v: 0 }, 0.1, 0, 0);
  assert.equal(glow.visible, false, "not by day");
  for (let i = 0; i < 10; i++) syncCar(car, { ...pose, v: 0 }, 0.1, i / 10, 1);
  assert.equal(glow.visible, true, "held on the brakes at night");
  assert.equal(glow.material.color.getHex(), 0xff2410);
  syncCar(car, { ...pose, v: -1.5 }, 0.1, 2, 1);
  assert.equal(glow.material.color.getHex(), 0xf4f6ff, "white backing up");
  ego.syncRearGlow(null, 1, false, 1); // (no effects: nothing to do)
});

test("bicycles share a frame material per colour, look over the shoulder before turning, and light the road", () => {
  const a = createBikeMesh(0x2b6cb0, "x1"),
    b = createBikeMesh(0x2b6cb0, "x2"),
    c = createBikeMesh(0xaa3311, "x3");
  const paint = a.getObjectByName("frame").material;
  assert.ok(paint === b.getObjectByName("frame").material);
  assert.ok(paint !== c.getObjectByName("frame").material);
  let disposed = 0;
  const onDispose = () => disposed++;
  paint.addEventListener("dispose", onDispose);
  retireActor(a);
  paint.removeEventListener("dispose", onDispose);
  assert.equal(disposed, 0, "retiring a bike keeps the other bike's shared paint");
  assert.equal(b.getObjectByName("frame").material.color.getHex(), 0x2b6cb0);
  syncBike(b, { ...pose, signal: "left" }, 0.1, 0, 0);
  assert.ok(b.userData.rider.userData.neck.rotation.y > 0.4, "looks left");
  syncBike(b, pose, 0.1, 0.1, 0);
  assert.equal(b.userData.rider.userData.neck.rotation.y, 0);
  assert.equal(b.userData.pool.visible, false);
  syncBike(b, pose, 0.1, 0.2, 1);
  assert.ok(b.userData.pool.visible && b.userData.pool.position.x > 1.5, "a pool ahead after dark");
});
