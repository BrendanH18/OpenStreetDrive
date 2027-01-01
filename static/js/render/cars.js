import {
  rollWheels,
  advanceRotation,
  animationTime,
  vehicleBrakeLevel,
  flashPhase,
  followAnimation,
  springToward,
} from "./actor-motion.js";
// Cars on the road: the meshes built from their shapes (car-body.js, car-geometry.js) and materials (car-finish.js), and
// what moves on them each frame: wheels, suspension, lamps, wipers and doors. Parked cars and cyclists
// are here too; pedestrians are in people.js. Local +X is forward, +Z is right, rear axle at origin.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { shareActorResources } from "./actor-resources.js";
import { carHeight, rimOf, rimRadius, streetLook, streetPaint, wheelRadius, wheelsAt } from "./car-body.js";
import { carShapes, hullShapes, parkedShapes, wheelShape } from "./car-geometry.js";
import { brakeCaliper } from "./car-wheels.js";
import { geometryOf } from "./solid-geometry.js";
import { carMaterials, carPaint, finished, rearLamp, setCarFilm } from "./car-finish.js";
import { BIKE, CAR } from "../sim/vehicle.js";
import { getVehicleModel } from "../sim/vehicle-models.js";
import { glowSprite } from "./signal-lamps.js";
import { vehicleShadow, poolTexture } from "./textures.js";
import { EGO_SPOT, analyticHeadlights } from "./night-lights.js";
import { hash01 } from "./geo.js";
import { setHeadGlare } from "./head-glare.js";
import { createPersonMesh, peopleAhead } from "./people.js";
import { BIKE_BAR, BIKE_CRANK, BIKE_SEAT, CRANK_M, PEDAL_Z, poseRider } from "./bike-rig.js";
import {
  BIKE_HEAD,
  BIKE_R,
  FORK_FOOT,
  STEER_AXIS,
  bikeGeometry,
  crankGeometry,
  fittingsGeometry,
} from "./bicycle-shape.js";
import { SHADOW_ONLY_LAYER } from "./lod.js";
import { multiDrawAvailable } from "./batching.js";
import { atOnce } from "../slices.js";
import { batchedParkedCarSteps } from "./parked-batch.js";
import { buildInstancedParkedCars } from "./parked-instances.js";
import { skipInMirror } from "./reflection.js";
import { addEgoEffects, syncEgoEffects, syncRearGlow } from "./ego-effects.js";
import { addTouringPlate } from "./car-plate.js";
import { frontDoor } from "./car-door.js";
import { carContact, addParkedContacts } from "./car-contact.js";
import { addBeaconSpill } from "./actor-details.js";

const W = CAR.width;
const PITCH_PER_MS2 = 0.0045; // rad of nose dive per m/s^2 of braking (about 2 deg at 8 m/s^2)
const ROLL_PER_MS2 = 0.007; // rad of body roll per m/s^2 of cornering (about 3.5 deg at 0.9 g)
// Those are the sedan's. A body leans by the leverage its weight has over its wheels: a coupe about a
// quarter less, a pickup a third more.
const lever = (spec, across) => (spec.cgHeight || 0.55) / across;
const softness = (spec) => ({
  pitch: lever(spec, spec.wheelbase) / lever(CAR, CAR.wheelbase),
  roll: lever(spec, spec.track || CAR.track) / lever(CAR, CAR.track),
});
export const carPitch = (u, ax) => (Number.isFinite(ax) ? ax : 0) * PITCH_PER_MS2 * (u.softness?.pitch ?? 1);

const shared = {
  // (for what has no vertex colours: a door's surround, a police car's push bar)
  trim: new THREE.MeshStandardMaterial({ color: 0x17191c, roughness: 0.68 }),
  // headlamps are a lens over a chrome reflector: pale and shiny by day, blazing (and blooming) at night
  head: new THREE.MeshStandardMaterial({
    color: 0xdfe6ee,
    emissive: 0xfff1dc,
    emissiveIntensity: 0.35,
    roughness: 0.08,
    metalness: 0.4,
  }),
  drl: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xf4f8ff, emissiveIntensity: 2.2, roughness: 0.2 }),
  stop: new THREE.MeshStandardMaterial({ color: 0x390803, emissive: 0xff0804, emissiveIntensity: 1.7 }),
  blink: new THREE.MeshStandardMaterial({
    color: 0xffa31a,
    emissive: 0xff8c00,
    emissiveIntensity: 1.55,
    roughness: 0.3,
  }),
  // Lit lenses, shown over the pale unlit ones in the plates' draw; shared, so batches stay batched.
  reverseOn: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xf6f8ff, emissiveIntensity: 5 }),
  cabin: new THREE.MeshStandardMaterial({
    color: 0x4a3a28,
    emissive: 0xb68553,
    emissiveIntensity: 0.9,
    roughness: 0.8,
  }),
  fogOn: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d2, emissiveIntensity: 6 }),
  blob: vehicleShadow(),
  pool: new THREE.MeshBasicMaterial({
    map: poolTexture(),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    color: 0xfff0d8,
    opacity: 0,
    toneMapped: true,
  }),
};
// (high beams: one lens for every car that has them up, so those cars share a traffic batch too)
shared.headHigh = shared.head.clone();
shareActorResources(Object.values(shared));
const paints = new Map();
function paint(hex = 0x2f7cff) {
  if (!paints.has(hex)) {
    const material = carPaint(hex);
    // (every colour's paint is the same finish: the traffic batches draw them all with one material
    // and the colour per instance)
    material.userData.batchTint = "car-paint";
    paints.set(hex, material);
    shareActorResources([material]);
  }
  return paints.get(hex);
}

// The driven and garage models steer their calipers separately. A parked wheel can draw both
// pieces together. Moving street traffic keeps just the spinning part.
const wheelParts = new WeakMap();
function detailedWheelParts(style, rim) {
  const wheel = wheelShape(style, rim);
  if (!wheelParts.has(wheel)) {
    const caliper = geometryOf(brakeCaliper(rimRadius(style, rim), rimOf(style, rim)));
    shareActorResources([caliper]);
    wheelParts.set(wheel, { wheel, caliper });
  }
  return wheelParts.get(wheel);
}

function parkedWheel(style, rim) {
  const parts = detailedWheelParts(style, rim);
  if (!parts.parked) {
    const { wheel, caliper } = parts;
    const parked = mergeGeometries([wheel, caliper]);
    const tire = wheel.groups[0].count;
    parked.addGroup(0, tire, 0);
    parked.addGroup(tire, parked.index.count - tire, 1);
    shareActorResources([parked]);
    parts.parked = parked;
  }
  return parts.parked;
}

// One car. `styleIndex` is a garage model's id ("compact", "sport", ...) for that model with its cabin,
// or a street car's style number. `id` seeds a street car's look. `driver` selects finer body panels.
// addHeadlights seats the driver through addEgoEffects.
export function createCarMesh(
  color = 0x2f7cff,
  id = "ego",
  styleIndex = null,
  { rack = null, driver = id === "ego" } = {},
) {
  const model = typeof styleIndex === "string" ? getVehicleModel(styleIndex) : null;
  const look =
    model || id === "ego" ? { style: model?.style ?? "sedan", rim: 0, rack: "" } : streetLook(id, styleIndex);
  const { style } = look;
  const spec = model?.spec || CAR;
  const height = model?.height || carHeight(style);
  const geo = carShapes(style, spec, { driver, cabin: !!model, rack: rack ?? look.rack });
  const { d, place, seat } = geo;
  const cgX = spec.wheelbase - spec.cgToFront,
    cgY = spec.cgHeight || 0.5;
  const g = new THREE.Group();
  g.name = `car-${style}`;
  // Pitch/roll hang from this model's centre of gravity; both axles remain grounded.
  const pivot = new THREE.Group();
  pivot.position.set(cgX, cgY, 0);
  const body = new THREE.Group();
  body.position.set(-cgX, -cgY, 0);
  pivot.add(body);
  g.add(pivot);
  const add = (geometry, material, shadow, part) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = part;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    body.add(mesh);
    return mesh;
  };
  const tail = rearLamp();
  add(geo.paint, paint(model || id === "ego" ? color : streetPaint(color, id)), true, "bodywork");
  add(geo.glass, model ? carMaterials.clearGlass : carMaterials.glass, true, "windows");
  add(geo.trim, carMaterials.part, false, "trim-and-interior");
  add(geo.chrome, carMaterials.part, false, "brightwork");
  add(geo.plate, carMaterials.part, false, "plates");
  const head = add(geo.head, shared.head, false, "headlamp-lenses");
  add(geo.drl, shared.drl, false, "daytime-running-lights");
  add(geo.tail, tail, false, "rear-lamps");
  const stop = add(geo.stop, shared.stop, false, "centre-stop");
  stop.visible = false;
  const blinkers = { left: new THREE.Mesh(geo.blinkL, shared.blink), right: new THREE.Mesh(geo.blinkR, shared.blink) };
  blinkers.left.visible = blinkers.right.visible = false;
  body.add(blinkers.left, blinkers.right);
  const reverse = add(geo.reverse, shared.reverseOn, false, "reverse-lamps");
  const fog = add(geo.fog, shared.fogOn, false, "fog-lamps");
  reverse.visible = fog.visible = false;

  // Brake glows sit on this body's own rear lamps.
  const brake = [];
  for (const z of [-place.tail[2], place.tail[2]]) {
    const sprite = glowSprite({ color: 0xff1a0a, opacity: 0 });
    sprite.position.set(place.tail[0] - 0.14, place.tail[1], z);
    sprite.scale.setScalar(0.75);
    sprite.visible = false;
    body.add(sprite);
    brake.push(sprite);
  }

  const blob = carContact(spec);
  g.add(blob);
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(16, 7).rotateX(-Math.PI / 2), shared.pool.clone());
  pool.position.set(d.xf + 8, 0.03, 0);
  pool.renderOrder = 2;
  pool.visible = false;
  g.add(skipInMirror(pool));

  const { wheel: wg, caliper: caliperShape } = detailedWheelParts(style, look.rim);
  const wheels = [];
  for (const [lx, lz] of wheelsAt(spec)) {
    const axle = new THREE.Group();
    axle.position.set(lx, d.tire, lz);
    const wheel = new THREE.Mesh(wg, carMaterials.part);
    wheel.castShadow = true;
    axle.add(wheel);
    const caliper = model ? new THREE.Mesh(caliperShape, carMaterials.part) : null;
    if (caliper) {
      caliper.name = "brake-caliper";
      caliper.castShadow = true;
      axle.add(caliper);
    }
    g.add(axle);
    wheels.push({ pivot: axle, wheel, caliper, steer: lx === spec.wheelbase });
  }
  g.userData = {
    softness: softness(spec),
    wheels,
    blob,
    spin: 0,
    tire: d.tire,
    tail,
    head,
    brake,
    blinkers,
    reverse,
    fog,
    prevV: null,
    brakeLevel: 0,
    pivot,
    pitch: 0,
    roll: 0,
    pool,
    body,
    spec,
    style,
    modelId: model?.id || null,
    height,
    headlampPosition: { x: place.head[0] + 0.02, y: place.head[1], z: place.head[2] },
    platePlace: [place.plateX - 0.016, place.plateY],
    stop,
    exhaust: geo.exhaust,
    seat,
    // (a car of the fleet's own make: the driven car and the garage's models are never far)
    farShapes: model || id === "ego" ? null : () => farBody(look),
    rimRadius: rimRadius(style, look.rim),
    windshield: geo.windshield,
    hoodCamera: seat.camera,
  };
  return g;
}

// One of the garage's cars by its model's id and its paint, for a page with no drive in it: a turntable, a
// picker or a portrait. It needs no scene, map or frame loop, stands on the ground facing +X with the middle
// of its rear axle at the origin, and answers syncCar with a pose as the driven car does (lamps, wheels, sway).
// `userData.spec` and `height` give its size. retireActor (actor-resources.js) takes it away.
export function createGarageCar(modelId, paintHex = 0x2f7cff, { driver = false } = {}) {
  const mesh = createCarMesh(paintHex, "ego", getVehicleModel(modelId).id, { driver });
  const u = mesh.userData;
  u.plate = addTouringPlate(u.body, u.platePlace);
  return mesh;
}

// The driven car's wipers: two blades parked along the base of the windshield, lying on the glass,
// that sweep up it while it rains or snows. Only the driven car has them, so traffic draws no more.
const WIPE_PERIOD_S = { rain: 1.3, snow: 1.9 };
const WIPE_ANGLE = 1.45;
let wipePeriod = 0;
export function addWipers(mesh) {
  const u = mesh.userData;
  if (u.wipers || !u.windshield) return;
  const blade = finished(new THREE.BoxGeometry(0.018, 0.016, 0.52).translate(0, 0.008, 0.26), 0x101113, 0.1);
  const { at, width } = u.windshield;
  u.wipers = [-0.325 * width, 0.015 * width].map((z) => {
    // (each blade turns about the way out of the glass at its foot, lying along the glass)
    const foot = at(z, 0.07),
      tip = at(z + 0.52, 0.07);
    const out = new THREE.Vector3(...foot.n).add(new THREE.Vector3(...tip.n)).normalize();
    const along = new THREE.Vector3(...tip.p).sub(new THREE.Vector3(...foot.p));
    along.addScaledVector(out, -along.dot(out)).normalize();
    const mount = new THREE.Group();
    mount.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(out, along), out, along),
    );
    mount.position.set(...foot.p).addScaledVector(out, 0.012);
    const arm = new THREE.Mesh(blade, carMaterials.part);
    arm.name = "wiper";
    mount.add(arm);
    u.body.add(mount);
    return arm;
  });
}

// How far the wipers are through a sweep at time t: 0 parked, 1 at the top of the stroke.
export function wiperSweep(t, period = wipePeriod) {
  if (!(period > 0)) return 0;
  return 0.5 - 0.5 * Math.cos(2 * Math.PI * flashPhase(t, period));
}

// The driven car gets two real spot lights at its actual lamp lenses, and its wipers.
export function addHeadlights(mesh) {
  addWipers(mesh);
  addEgoEffects(mesh);
  if (mesh.userData.headlights) return;
  const u = mesh.userData;
  u.plate ??= addTouringPlate(u.body, u.platePlace);
  u.stop.material = shared.stop.clone();
  u.stop.material.emissiveIntensity = 0;
  u.stop.visible = true;
  const lights = [],
    lamp = mesh.userData.headlampPosition;
  for (const z of [-lamp.z, lamp.z]) {
    const light = new THREE.SpotLight(0xfff1dc, 0, 70, EGO_SPOT.angle, EGO_SPOT.penumbra, 1.6);
    light.position.set(lamp.x, lamp.y, z);
    light.target.position.set(lamp.x + EGO_SPOT.ahead, EGO_SPOT.aim.low, z * 0.4);
    light.castShadow = lights.length === 0;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.bias = -0.0006;
    light.shadow.camera.near = 0.5;
    light.shadow.camera.layers.enable(SHADOW_ONLY_LAYER);
    light.visible = false; // dark until syncCar turns the lamps on
    mesh.userData.body.add(light, light.target);
    lights.push(light);
  }
  mesh.userData.headlights = lights;
}

// Lights that follow the time of day: every car's headlamps and running lights, the ground they
// light, and the driven car's real spot lights.
// `weather` (dry, rain, snow, fog) also sets the driven car's wipers going.
// (how dark it is, for a parked car's cabin light when its door opens: syncDoor)
let lightLevel = 0;
// The daytime running lights dim to position lamps once the headlamps are on. `weather` is also
// remembered for the driven car's fog lamps and exhaust.
let lightWeather = null;
// How hard the brakes light the lamps: enough to tell from the tail lamps by day (scripts/graphics_drive.py
// shows them; the tone curve keeps them red). Night exposure needs less light for the same colour.
const stopIntensity = (lightsOn) => 3.2 - 1.5 * lightsOn;

// How strongly the headlamps burn (0 by day in the dry): what syncCarLights returns.
export function headlampLevel(night, poorWeather = false) {
  return Math.max(night, poorWeather ? 0.6 : 0);
}

// The driven car's spot lights take part in a frame only while lit (syncCar shows them while their
// intensity, `lightsOn` times a beam's strength, is above zero). Every lit material's shader program
// counts the scene's lights, so a precompile ahead of a frame shows them as that frame will.
export function lightHeadlamps(mesh, lightsOn) {
  for (const light of mesh?.userData.headlights ?? []) light.visible = lightsOn > 0;
}

export function syncCarLights(night, poorWeather = false, weather = null, wipers = true) {
  wipePeriod = wipers ? (WIPE_PERIOD_S[weather] ?? 0) : 0;
  lightWeather = weather;
  setCarFilm(weather);
  const on = headlampLevel(night, poorWeather);
  shared.head.emissiveIntensity = 0.35 + on * 7;
  shared.stop.emissiveIntensity = stopIntensity(on);
  shared.pool.opacity = on * 0.55;
  setHeadGlare(on);
  shared.drl.emissiveIntensity = 2.2 - 1.4 * Math.min(1, on);
  lightLevel = Math.max(0, Math.min(1, night));
  return on;
}

// Settle at the load on the first sample of a seek. Later samples follow the same
// damped springs whether driven by the frame loop or the studio's fixed clock.
export function carSuspension(u, vehicle, dt) {
  const lat = Number.isFinite(vehicle.latAccel) ? vehicle.latAccel : 0;
  const dive = carPitch(u, vehicle.ax);
  const lean = lat * ROLL_PER_MS2 * (u.softness?.roll ?? 1);
  if (dt === undefined) {
    u.pitch = dive;
    u.roll = lean;
    u.pitchRate = u.rollRate = 0;
  } else {
    springToward(u, "pitch", dive, dt);
    springToward(u, "roll", lean, dt);
  }
}

export function syncCar(mesh, vehicle, dt = 0, t = 0, lightsOn = 0, replay = false) {
  mesh.position.set(vehicle.x, 0, -vehicle.y);
  mesh.rotation.y = vehicle.psi;
  const u = mesh.userData;
  // Keep the parked wheel pose while signalling. Ease it out as the gap
  // opens, before the half-second retry wait. Actual steering and motion
  // always take precedence. The wait is recorded, so seeking gives the same angle.
  const angle =
    u.parkedAngle && vehicle.pull?.wait > 0.5 && !vehicle.v && !vehicle.delta
      ? u.parkedAngle * THREE.MathUtils.smoothstep(vehicle.pull.wait, 0.5, 1)
      : vehicle.delta;
  rollWheels(u, vehicle, dt, u.tire, angle);
  // pitch and roll follow the car's accelerations through a soft suspension
  if (animationTime(dt) || (replay && u.prevV == null)) {
    carSuspension(u, vehicle, replay && u.prevV == null ? undefined : dt);
    u.pivot.rotation.set(u.roll, 0, u.pitch);
  }
  // indicators blink at about 75 per minute; hazard lights flash both sides together
  const on = flashPhase(t, 0.8) < 0.45 / 0.8;
  u.blinkers.left.visible = on && (vehicle.signal === "left" || !!vehicle.hazards);
  u.blinkers.right.visible = on && (vehicle.signal === "right" || !!vehicle.hazards);
  // reversing lamps whenever the car backs up; the driven car's fog lamps in fog
  if (u.reverse) u.reverse.visible = vehicle.v < -0.2;
  if (u.fog) u.fog.visible = !!u.headlights && lightWeather === "fog";
  if (u.wipers) {
    const sweep = wiperSweep(t),
      angle = sweep > 0 ? -WIPE_ANGLE * sweep : 0;
    for (const arm of u.wipers) arm.rotation.y = angle;
  }
  if (u.egoEffects) syncEgoEffects(mesh, vehicle, dt, lightWeather, lightsOn);
  // (the road lit by headlights is drawn analytically in the road's shader: night-lights.js)
  u.pool.visible = lightsOn > 0.02 && !analyticHeadlights.enabled;
  const high = !!vehicle.highBeam;
  if (high) shared.headHigh.emissiveIntensity = 0.35 + lightsOn * 14;
  u.head.material = high ? shared.headHigh : shared.head;
  u.pool.material.opacity = lightsOn * (high ? 0.9 : 0.55);
  u.pool.scale.set(high ? 3 : 1, 1, high ? 1.4 : 1);
  u.pool.position.x = u.headlampPosition.x + (high ? 24 : 8);
  if (u.headlights)
    for (const l of u.headlights) {
      l.intensity = lightsOn * (high ? 180 : 60);
      // An unlit lamp still costs every lit fragment a light, and the shadowed one a whole shadow
      // pass over the nearby scene (about 90 draws a frame). Leave dark lamps out of the frame.
      l.visible = l.intensity > 0;
      l.distance = high ? 125 : 70;
      l.target.position.y = high ? EGO_SPOT.aim.high : EGO_SPOT.aim.low;
    }
  // brake lights: on while decelerating or held stopped; the tail lamps glow dimly at night
  const level = vehicleBrakeLevel(u, vehicle, dt, replay);
  const brake = emergencyStop(vehicle, t) ? 0 : level;
  u.tail.emissiveIntensity = 0.095 + lightsOn * 0.23 + brake * (1.55 - 0.72 * lightsOn);
  if (u.headlights) {
    u.stop.material.emissiveIntensity = brake * stopIntensity(lightsOn);
    u.plate.material.emissiveIntensity = 0.16 * lightsOn;
  } else u.stop.visible = brake > 0.1;
  if (u.egoEffects) syncRearGlow(u.egoEffects, brake, vehicle.v < -0.2, lightsOn);
  for (const sprite of u.brake) {
    sprite.material.opacity = u.headlights
      ? brake * 0.26 + lightsOn * 0.08
      : brake * (1 - 0.4 * lightsOn) + lightsOn * 0.25;
    sprite.visible = sprite.material.opacity > 0.02;
  }
}

// The emergency stop signal: braking harder than 6 m/s^2 from above 50 km/h, the brake lamps flash
// four times a second instead of shining steadily (this is whether they are off at time t).
export function emergencyStop(vehicle, t) {
  const hard = Number(vehicle?.ax) < -6 && Math.abs(Number(vehicle?.v)) > 13.9;
  return hard && flashPhase(t, 0.25) >= 0.5;
}

// What a moving car's parts become past a lighter preset's range (traffic-cars.js setFarBody): the parked
// cars' middle level, by the names createCarMesh gives the parts.
const farBodies = new Map();
function farBody(look) {
  const key = `${look.key}`;
  if (!farBodies.has(key)) {
    const { paint: body, glass, trim } = parkedShapes(look, "shell");
    const wheels = wheelShape(look.style, look.rim, "distant");
    farBodies.set(key, { bodywork: body, windows: glass, "trim-and-interior": trim, wheels });
  }
  return farBodies.get(key);
}

export const buildParkedCars = (cars) => atOnce(parkedCarSteps(cars));

// The same cars in steps (slices.js), where the browser draws them in batches.
export function* parkedCarSteps(cars) {
  const kit = parkedKit();
  const group = multiDrawAvailable() ? yield* batchedParkedCarSteps(cars, kit) : buildInstancedParkedCars(cars, kit);
  addParkedContacts(group, cars, CAR);
  return group;
}

// The shapes and materials the parked cars draw, whichever way they are batched.
const looks = new Map(); // a look's key -> the look
let parkedPaint = null;
function parkedKit() {
  parkedPaint ??= carPaint(0xffffff);
  return {
    styleOf(car) {
      const look = streetLook(car.id, car.style);
      looks.set(look.key, look);
      return look.key;
    },
    colorOf: (car) => streetPaint(car.color, car.id),
    steerOf: parkedSteer,
    style(key) {
      const look = looks.get(key);
      const { style, rim } = look;
      return {
        near: parkedShapes(look, "near"),
        shell: parkedShapes(look, "shell"),
        distant: parkedShapes(look, "distant"),
        far: () => hullShapes(look),
        wheels: [parkedWheel(style, rim), wheelShape(style, rim, "plain"), wheelShape(style, rim, "distant")],
        tire: wheelRadius(style),
      };
    },
    wheelOffsets: wheelsAt(CAR),
    materials: { paint: parkedPaint, glass: carMaterials.glass, trim: carMaterials.part },
  };
}

// About a third of parked cars were left with their front wheels turned toward the kerb, as
// drivers leave them after parallel parking (seeded by the car, render-only).
export function parkedSteer(car) {
  if (hash01(car.id, 21) >= 0.32) return 0;
  // The two render paths share a small set of fixed steering angles.
  const angle = (car.curb === "left" ? 1 : -1) * (0.16 + 0.2 * hash01(car.id, 22));
  return Math.round(angle / 0.08) * 0.08;
}

// Both rendering paths keep a stable car handle through detail changes and
// replay seeks. The small contact patch belongs to the shared fleet mesh.
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
function setParkedHidden({ lod, index, contact }, hidden) {
  lod.setHidden(index, hidden);
  const { mesh, i, matrix } = contact;
  mesh.setMatrixAt(i, hidden ? HIDDEN : matrix);
  mesh.instanceMatrix.needsUpdate = true;
}

export function hideParkedCar(handle) {
  setParkedHidden(handle, true);
}

export function restoreParkedCar(handle) {
  setParkedHidden(handle, false);
}

// Street-side door panel: match the simulation hinge, angle, length and thickness exactly.
export function createDoorMesh(car, door = null, seed = car.id) {
  const { length = 1.1, width = 0.12 } = door?.spec ?? {};
  const carWidth = car.spec?.width ?? W;
  // The door's panel and window follow the parked car's own body: an SUV's door is taller than a coupe's.
  const { style } = streetLook(seed, car.style);
  const { door: fit } = carShapes(style, CAR);
  return frontDoor({
    length,
    width,
    carWidth,
    side: car.curb === "right" ? -1 : 1,
    fit,
    paint: paint(streetPaint(car.color, seed)),
    glass: carMaterials.clearGlass,
    trim: shared.trim,
  });
}

export function syncDoor(mesh, door) {
  const car = door.owner,
    dx = door.x - car.x,
    dy = door.y - car.y;
  mesh.position.set(car.x, 0, -car.y);
  mesh.rotation.y = car.psi;
  const swing = mesh.userData.swing;
  swing.position.set(
    dx * Math.cos(car.psi) + dy * Math.sin(car.psi),
    0,
    dx * Math.sin(car.psi) - dy * Math.cos(car.psi),
  );
  swing.rotation.y = door.psi - car.psi;
  // At the closed endpoint the parked body already contains the entire door.
  mesh.visible = Math.abs(swing.rotation.y) > 1e-6;
  // After dark the cabin light comes on with the door open, and shows in the opening.
  if (mesh.userData.opening) mesh.userData.opening.material = lightLevel > 0.4 ? shared.cabin : shared.trim;
}

// A cyclist: a bicycle (two wheels, a diamond frame, bars, saddle) and a rider whose legs pedal
// with the wheels. Local +X is forward from the rear axle, as for the cars.
const bikeShared = {
  tire: new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.8, roughness: 0.35 }),
  rear: new THREE.MeshStandardMaterial({ color: 0xa82022, emissive: 0x75170f, emissiveIntensity: 0.8 }),
  rearLit: new THREE.MeshStandardMaterial({ color: 0xff3a2a, emissive: 0xff1a0a, emissiveIntensity: 5 }),
};
// Helmets come in a few colours, seeded by the rider. Like the frames they batch by tint: one white
// material in the moving-traffic batches, with each helmet's colour in its instance colour.
const HELMETS = [0xf2f2f2, 0x1b1d21, 0xd8312a, 0x2a62c9, 0xf1c232, 0x3e8e4a].map((color) => {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.4 });
  material.userData.batchTint = "bicycle-helmet";
  return material;
});
shareActorResources(HELMETS);
export { bikeGeometry };
export function helmetOf(look) {
  return HELMETS[Math.floor(hash01(String(look), 34) * HELMETS.length)];
}
shareActorResources(Object.values(bikeShared));
// The frame's paint: one material per colour, shared by the bikes of that colour. `batchTint` lets the
// moving-traffic batches draw every frame with one white material and the paint in each instance's colour.
const bikeFrames = new Map();
function bikeFrameMaterial(color) {
  const key = new THREE.Color(color).getHex();
  let material = bikeFrames.get(key);
  if (!material) {
    material = new THREE.MeshStandardMaterial({ color: key, metalness: 0.5, roughness: 0.35 });
    material.userData.batchTint = "bicycle-frame";
    shareActorResources([material]);
    bikeFrames.set(key, material);
  }
  return material;
}

// Have a worker make the riders' shapes before createBikeMesh asks for them.
export function ridersAhead(looks, weather) {
  peopleAhead(
    looks.map((look) => ({ look, helmet: true })),
    weather,
  );
}

export function createBikeMesh(color = 0x2b6cb0, look = 0, weather = null) {
  const g = new THREE.Group();
  const R = BIKE_R,
    wb = BIKE.wheelbase;
  const shapes = bikeGeometry();
  const frameMat = bikeFrameMaterial(color);
  g.name = "bicycle";
  g.rotation.order = "YXZ"; // the bicycle banks about its own forward axis at every heading
  const wheels = [];
  for (const x of [0, wb]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, R, 0);
    const wheel = new THREE.Group();
    const tire = new THREE.Mesh(shapes.tire, bikeShared.tire);
    tire.name = "tire";
    wheel.add(tire);
    const metal = new THREE.Mesh(shapes.hub, bikeShared.metal);
    metal.name = "hub-and-spokes";
    wheel.add(metal);
    pivot.add(wheel);
    g.add(pivot);
    wheels.push({ pivot, wheel, steer: x === wb });
  }
  const crank = BIKE_CRANK,
    seat = BIKE_SEAT,
    head = BIKE_HEAD;
  const frame = new THREE.Mesh(shapes.frame, frameMat);
  frame.name = "frame";
  g.add(frame);
  const fork = new THREE.Mesh(shapes.fork, bikeShared.metal);
  fork.name = "fork";
  fork.position.set(FORK_FOOT[0], FORK_FOOT[1], 0);
  g.add(fork);
  const bars = new THREE.Mesh(shapes.bars, bikeShared.metal);
  bars.name = "handlebars";
  bars.position.set(BIKE_BAR[0], BIKE_BAR[1], 0);
  bars.pivot = fork.position.clone().sub(bars.position);
  g.add(bars);
  // rider: a person in the saddle, leaning over the bars, pedaling
  const rider = createPersonMesh(look, { helmet: true, weather });
  poseRider(rider, bars, 0);
  rider.userData.seatY = rider.position.y;
  const helmet = new THREE.Mesh(shapes.helmet, helmetOf(look));
  helmet.name = "helmet";
  helmet.position.set(0, 0.17, 0);
  rider.userData.neck.add(helmet);
  g.add(rider);
  const saddle = new THREE.Mesh(shapes.saddle, bikeShared.tire);
  saddle.name = "saddle";
  saddle.position.set(seat[0] + 0.02, seat[1] + 0.005, 0);
  g.add(saddle);
  const lampFront = new THREE.Mesh(shapes.lampFront, shared.head);
  lampFront.name = "bicycle-front-lamp";
  lampFront.position.set(head[0] + 0.03, head[1] + 0.08, 0);
  g.add(lampFront);
  const lampRear = new THREE.Mesh(shapes.lampRear, bikeShared.rear);
  lampRear.name = "bicycle-rear-reflector";
  lampRear.position.set(seat[0] - 0.16, seat[1] - 0.09, 0);
  g.add(lampRear);
  // the front lamp's small pool of light on the road ahead, after dark
  const pool = addBeaconSpill(g, 3.2, 1.6, wb + 2.1);
  pool.name = "bicycle-lamp-pool";
  pool.material.color.setHex(0xfff2d6);
  // The cranks turn with the rider's legs: two arms, a pedal on each, and the chainring.
  const crankset = new THREE.Group();
  crankset.name = "crankset";
  crankset.position.set(crank[0], crank[1], 0);
  crankset.add(new THREE.Mesh(crankGeometry(), bikeShared.metal));
  const pedals = [-1, 1].map((side) => {
    const pedal = new THREE.Mesh(shapes.pedal, bikeShared.metal);
    pedal.name = "pedal";
    pedal.position.set(0, side * CRANK_M, side * PEDAL_Z);
    crankset.add(pedal);
    return pedal;
  });
  g.add(crankset);
  // Some bicycles carry mudguards over both wheels and a rack over the back one (seeded by the bike).
  if (hash01(String(look), 31) < 0.45) {
    const guard = new THREE.Mesh(shapes.frontGuard, bikeShared.tire);
    guard.name = "front-mudguard";
    wheels[1].pivot.add(guard);
    const carries = hash01(String(look), 32);
    const fittings = new THREE.Mesh(fittingsGeometry(carries < 0.3 ? 2 : carries < 0.6 ? 1 : 0), bikeShared.tire);
    fittings.name = "mudguards-and-rack";
    g.add(fittings);
  }
  const blob = new THREE.Mesh(shapes.blob, shared.blob);
  blob.name = "bicycle-contact-shadow";
  blob.position.set(wb / 2, 0.02, 0);
  g.add(blob);
  // (the lamp's pool is light on the road, not a thing that casts a shadow)
  g.traverse((m) => {
    if (m.isMesh && m !== blob && m !== pool) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
  g.userData = {
    bike: true,
    wheels,
    rider,
    spin: 0,
    crank: 0,
    crankset,
    pedals,
    bars,
    fork,
    blob,
    rear: lampRear,
    pool,
    blinkOffset: hash01(String(look), 33) * 0.5,
    prevV: null,
  };
  return g;
}

// The rider's pedalling rate (rad/s of the cranks, signed with the speed): riders change gear, so it
// rises quickly to about 75 rpm and settles near 90 however fast they go.
export function cadence(speed) {
  const v = Number(speed);
  if (!Number.isFinite(v)) return 0;
  return Math.sign(v) * 9.4 * (1 - Math.exp(-Math.abs(v) / 2.5));
}

// How a rider rides at this moment: `stopped` (a foot down on the road), `coasting` (slowing, the
// cranks still), `standing` (out of the saddle, pulling away), or `pedalling`.
export function riderState(speed, accel) {
  const v = Math.abs(Number(speed) || 0),
    a = Number.isFinite(accel) ? accel : 0;
  if (v < 0.3) return "stopped";
  if (a < -0.15) return "coasting";
  if (a > 0.5 && v < 4) return "standing";
  return "pedalling";
}

// `t` and `lightsOn`: after dark the rear lamp blinks (about twice a second, each bicycle on its own
// phase) and the front lamp shines with the cars' headlamps.
export function syncBike(mesh, vehicle, dt = 0, t = 0, lightsOn = 0, replay = false) {
  mesh.position.set(vehicle.x, 0, -vehicle.y);
  mesh.rotation.y = vehicle.psi;
  const u = mesh.userData;
  // Checkpoint speeds step discretely. Use the saved acceleration on replay.
  const step = animationTime(dt);
  if (replay && Number.isFinite(vehicle.ax)) u.accel = Math.sign(vehicle.v) * vehicle.ax;
  else if (step && Number.isFinite(vehicle.v) && Number.isFinite(u.prevV))
    u.accel =
      (u.accel ?? 0) + ((Math.abs(vehicle.v) - Math.abs(u.prevV)) / step - (u.accel ?? 0)) * Math.min(1, step * 6);
  if (Number.isFinite(vehicle.v) && (step || !Number.isFinite(u.prevV))) u.prevV = vehicle.v;
  const state = riderState(vehicle.v, u.accel);
  // lean into turns: tan(lean) = v^2 * curvature / g; stopped, it leans onto the rider's left foot
  const lean = Math.atan((vehicle.latAccel || 0) / 9.81) * -0.9;
  const firstPose = u.lean == null;
  u.lean = followAnimation(u.lean, state === "stopped" ? -0.11 : lean, dt, 5);
  mesh.rotation.x = u.lean;
  rollWheels(u, vehicle, dt, 0.34);
  // the cranks turn only under power: coasting or stopped, they hold where they are
  if (state !== "coasting" && state !== "stopped") u.crank = advanceRotation(u.crank, cadence(vehicle.v), dt, 1);
  // Keep the platform level while its spindle goes around the crank.
  u.crankset.rotation.z = -u.crank;
  for (const pedal of u.pedals) pedal.rotation.z = u.crank;
  const steer = u.wheels[1].pivot.rotation.y;
  u.fork.quaternion.setFromAxisAngle(STEER_AXIS, steer);
  u.bars.quaternion.copy(u.fork.quaternion);
  poseRider(u.rider, u.bars, u.crank, state, vehicle.signal, mesh.rotation.x, firstPose ? null : step);
  if (u.pool) {
    u.pool.visible = lightsOn > 0.2;
    u.pool.material.opacity = 0.35 * Math.min(1, lightsOn);
  }
  if (u.rear) {
    const blink = lightsOn > 0.1 && flashPhase(t, 0.5, u.blinkOffset ?? 0) < 0.5;
    u.rear.material = blink ? bikeShared.rearLit : bikeShared.rear;
  }
  u.state = state;
}
