// Pedestrians. Each person is one skinned mesh: who they are and what they wear comes from their look and
// the weather (person-look.js), their body and clothes are built as one skin (person-shape.js), and one
// material draws everybody (person-material.js). This file is the skeleton and how it moves: a walk paced by
// the distance covered (walk-cycle.js), waiting, looking about, running, and holding things. All of it is
// render-only: the simulation never sees it, and clothes never hint at what someone will do.
//
// People far from the camera are not drawn; from about 30 m they are a plainer figure in the same draw.
import * as THREE from "three";
import { personMaterial } from "./person-material.js";
import { makeAhead, painted } from "./paint-ahead.js";
import { carriedOf, headwearOf, outfitFor, personTraits } from "./person-look.js";
import { BALL, ELBOW_TO_PALM, HIP_OUT, NECK, SHOULDER, UPPER_ARM, WAIST, shoulderOut } from "./person-shape.js";
import { makeShape, order } from "./shape-makers.js";
import { HIP, SEGMENT, SOLE, gaitPhase, poseSteps } from "./walk-cycle.js";

export { carriedOf, headwearOf };

const DRAW_WITHIN_M = 130;
export const FAR_POSE_M = 60;
// The plain figure takes over here, through a lens as wide as the chase view's; a longer lens keeps the
// whole one further out. (Coming back it waits a few metres, so nobody flickers between the two.)
const PLAIN_M = 30;
const CHASE_LENS = 1 / Math.tan((58 / 2) * (Math.PI / 180));
const RUN_MPS = 2.2; // a runner leans in, bends their elbows and lifts their heels higher
const KEEP_CLOTHES_M = 45; // nobody changes clothes within sight when the weather turns

const seasonOf = (weather) =>
  weather === true ? "rain" : weather === "rain" || weather === "fog" || weather === "snow" ? weather : "dry";

function personOrder({ look, child, worker, helmet = false }, season, wear) {
  return order("person", look, { child: !!child, worker: !!worker, helmet }, season, wear);
}

// Have a worker make the shapes of the people of a street (paint-ahead.js) before createPersonMesh asks for them.
export function peopleAhead(people, weather) {
  const wear = { hardHat: false, police: false, seated: false };
  const season = seasonOf(weather);
  makeAhead(people.map((person) => personOrder(person, season, wear)));
}

// The driver has nothing in either hand. We know their look before the street's people, in time to
// ask for the seated figure with the car. The cabin stays dry in every weather.
function driverLook() {
  let look = 0;
  while (Object.values(carriedOf(`driver-${look}`)).some(Boolean)) look++;
  return `driver-${look}`;
}
const DRIVER = { look: driverLook() };

export function driverOrder() {
  return personOrder(DRIVER, "dry", { hardHat: false, police: false, seated: true });
}

export function createDriverMesh(seat) {
  return createPersonMesh(DRIVER.look, { seat });
}

// Dress someone for a season. Only the geometry changes; the skeleton stays.
function dress(mesh, season, seated = false) {
  const u = mesh.userData;
  const wear = { hardHat: u.hardHat, police: u.police, seated };
  const outfit = outfitFor(u.traits, season, wear);
  const { name, maker, args } = order("person", ...u.who, season, wear);
  const shape = painted(name, () => makeShape(maker, args));
  mesh.geometry?.dispose();
  mesh.geometry = bodyGeometry(shape);
  const { ranges, spread } = shape;
  u.season = season;
  u.ranges = ranges;
  u.umbrellaStart = ranges.umbrella;
  u.spread = spread;
  u.hat = outfit.head;
  u.pack = !!outfit.pack;
  show(mesh, false);
}

function bodyGeometry({ index, position, normal, color, bones, weights, ranges, spread }) {
  const g = new THREE.BufferGeometry();
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.setAttribute("position", new THREE.BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  g.setAttribute("color", new THREE.BufferAttribute(color, 4, true));
  g.setAttribute("skinIndex", new THREE.BufferAttribute(bones, 4));
  g.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4, true));
  g.userData = { ranges, spread };
  return g;
}

// Draw the whole figure or the plain one, with the umbrella or without: one run of the index either way.
function show(mesh, umbrellaUp) {
  const { ranges, plain } = mesh.userData;
  const from = plain ? (umbrellaUp ? ranges.umbrella : ranges.far) : 0;
  const to = plain ? ranges.end : umbrellaUp ? ranges.far : ranges.umbrella;
  mesh.geometry.setDrawRange(from, to - from);
}

// `worker`: a hi-vis vest over the top, as a tow truck's operator wears; `hardHat`: a road worker's;
// `police`: an officer's uniform under it; `helmet`: a cyclist, whose helmet the caller adds; `weather`: the
// drive's, to dress for. With a `seat`, dress and pose the driver directly after binding the skeleton.
export function createPersonMesh(
  look = 0,
  { child = false, worker = false, helmet = false, hardHat = false, police = false, weather = null, seat = null } = {},
) {
  const traits = personTraits(look, { child, worker, helmet });
  const bones = [];
  const joint = (parent, x, y, z) => {
    const bone = new THREE.Bone();
    bone.position.set(x, y, z);
    parent?.add(bone);
    bones.push(bone);
    return bone;
  };
  // (in the order person-shape.js BONE names them)
  const body = joint(null, 0, HIP, 0); // the pelvis: bobs with each step, leans on a bike
  const chest = joint(body, 0, WAIST - HIP, 0);
  const neck = joint(chest, 0, NECK - WAIST, 0);
  const legs = [],
    arms = [];
  for (const side of [-1, 1]) {
    const hip = joint(body, 0, 0, side * HIP_OUT);
    const knee = joint(hip, 0, -SEGMENT, 0);
    const ankle = joint(knee, 0, -SEGMENT, 0);
    const toe = joint(ankle, BALL, -SOLE, 0);
    legs.push({ hip, knee, ankle, toe, side });
    const shoulder = joint(chest, 0, SHOULDER - WAIST, side * shoulderOut(traits));
    const elbow = joint(shoulder, 0, -UPPER_ARM, 0);
    arms.push({ shoulder, elbow, side });
  }
  const g = new THREE.SkinnedMesh(undefined, personMaterial);
  g.userData = {
    who: [look, { child, worker, helmet }],
    traits,
    legs,
    arms,
    body,
    chest,
    neck,
    ...traits.extras,
    child,
    hardHat,
    police,
    step: traits.step,
    stoop: traits.stoop,
    carries: traits.carries,
    idle: traits.idle,
    lead: traits.idle > Math.PI ? 1 : -1,
    lift: 0.14 * traits.build,
    plain: false,
    season: seasonOf(weather),
  };
  g.add(body);
  g.updateMatrixWorld(true);
  g.bind(new THREE.Skeleton(bones));
  // Bounds in person space enclose the longest arm reach, stride and open umbrella in every pose.
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, HIP, 0), 1.5);
  g.castShadow = true;
  g.receiveShadow = true;
  g.scale.setScalar(traits.size);
  if (seat) poseDriver(g, seat);
  else dress(g, g.userData.season);
  return g;
}

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const held = new THREE.Quaternion();
const heldElbow = new THREE.Quaternion();
const twist = new THREE.Quaternion();
const upAxis = new THREE.Vector3(0, 1, 0);

// Follow the simulation: place, face, and animate. `camera` culls the far ones; `time` (seconds) lets someone
// standing shift their weight now and then. Between frames a few tenths of a second apart, the stride eases
// in and out and the body turns toward its heading, so people neither snap to a halt nor spin on the spot;
// any other gap (a first frame, a seek) snaps. `weather`: "rain" (or true) opens umbrellas, "snow" has people
// hunch in the cold, and people dress for either; left out, they keep the clothes they have.
export function syncPerson(mesh, ped, camera, weather = null, time = null) {
  const rain = weather === true || weather === "rain",
    cold = weather === "snow";
  const far =
    Math.abs(ped.x - camera.position.x) > DRAW_WITHIN_M || Math.abs(-ped.y - camera.position.z) > DRAW_WITHIN_M;
  mesh.visible = !far;
  if (far) return;
  const u = mesh.userData;
  const down = ped.frozen > 0;
  const t = Number.isFinite(time) ? time : 0;
  const dt = Number.isFinite(time) && Number.isFinite(u.lastT) ? time - u.lastT : -1;
  u.lastT = time;
  const continuous = dt >= 0 && dt < 0.5;
  const easing = continuous && !down;
  const distance = Math.hypot(ped.x - camera.position.x, -ped.y - camera.position.z);
  const season = seasonOf(weather);
  if (weather != null && season !== u.season && (!continuous || distance > KEEP_CLOTHES_M)) dress(mesh, season);
  mesh.position.set(ped.x, 0, -ped.y);
  const moving = !down && ped.v > 0.1;
  // Waiting to cross, a person faces the far side rather than the way they came.
  const kerb = !moving && !down && ped.waiting > 0 && !ped.crossing;
  const across = kerb && ped.path?.[0]?.cross ? ped.path[0].p : null;
  const psi =
    across && Math.hypot(across[0] - ped.x, across[1] - ped.y) > 0.5
      ? Math.atan2(across[1] - ped.y, across[0] - ped.x)
      : Number.isFinite(ped.psi)
        ? ped.psi
        : 0;
  mesh.rotation.y = easing ? turnToward(mesh.rotation.y, psi, dt, moving ? 9 : 6) : psi;
  mesh.rotation.x = down ? Math.PI / 2 : 0; // knocked down
  // (lying on their side, a person's shoulder rests on the road rather than half under it)
  mesh.position.y = down ? (u.lift ?? 0) * mesh.scale.y : 0;
  const umbrellaUp = rain && u.carries && !down;
  const lens = camera.projectionMatrix?.elements[5] || CHASE_LENS;
  u.plain = distance * CHASE_LENS > (PLAIN_M - (u.plain ? 3 : 0)) * lens;
  show(mesh, umbrellaUp);
  // Far off (a few pixels tall), a person's joints are posed every third frame, which nobody can see.
  if (easing && dt > 0 && distance > FAR_POSE_M && (u.skipped = ((u.skipped ?? 0) + 1) % 3) !== 0) return;

  const run = moving ? clamp((ped.v - RUN_MPS) / 1.5, 0, 1) : 0;
  const goal = Number(moving);
  const stride = easing ? (u.stride ?? 0) + (goal - (u.stride ?? 0)) * Math.min(1, dt * 6) : goal;
  u.stride = stride > 0.01 ? stride : 0;
  // (breaking into a run lengthens the steps from here on, not the ones already taken)
  const phase = (pace) => gaitPhase(ped.phase, mesh.scale.y, u.step, pace);
  if (!easing) u.shift = 0;
  else if (dt > 0 && run !== u.run) u.shift = (u.shift ?? 0) + phase(u.run ?? 0) - phase(run);
  u.run = run;
  const phi = phase(run) + (u.shift ?? 0);
  poseTrunk(u, phi, run, down, (rain || cold) && !umbrellaUp && !down ? 1 : 0, t);
  poseHead(u, ped, { moving, down, kerb, umbrellaUp, t, quick: easing ? Math.min(1, dt * 7) : 1 });
  for (const arm of u.arms) poseArm(mesh, arm, { phi, run, down, umbrellaUp, t });
}

function poseTrunk(u, phi, run, down, hunch, t) {
  const { chest, stride } = u;
  // Someone standing rests on one leg, then slowly on the other, each on their own rhythm.
  const sway = Math.sin(t * 0.31 + (u.idle ?? 0));
  const weight = down ? 0 : sway * (1.5 - 0.5 * sway * sway);
  const lean = -0.17 * run * stride;
  poseSteps(u, phi, stride, run, down, lean, weight);
  u.hunch = hunch;
  if (down) {
    chest.rotation.set(0, 0, 0);
    return;
  }
  // A child standing about twists on the spot now and then.
  const fidget = u.child
    ? 0.16 * Math.sin(t * 1.9 + u.idle) * smoothstep(Math.sin(t * 0.43 + u.idle * 2), 0.1, 0.7)
    : 0;
  // The shoulders turn with the arms, against the hips, and stay level over them.
  const swing = (u.child ? 0.2 : 0.165) * stride * Math.sin(phi);
  chest.rotation.set(
    -0.8 * u.body.rotation.x,
    swing + fidget * (1 - stride),
    -0.09 * hunch - (u.stoop ?? 0) - 0.05 * run * stride + 0.008 * Math.sin(t * 1.6 + u.idle),
  );
}

// Where the face is turned (rad, left positive) against the way the person faces.
function poseHead(u, ped, { moving, down, kerb, umbrellaUp, t, quick }) {
  const { neck, body, chest } = u;
  if (down) {
    neck.rotation.set(0, 0, 0);
    return;
  }
  const phone = onPhone(u, umbrellaUp) && !kerb;
  let turn = 0;
  if (moving) turn = glance(ped);
  else if (!phone) turn = lookAbout(kerb ? t * 2.1 : t, u.idle ?? 0) * (kerb ? 1.25 : 1);
  turn = u.look = lerp(u.look ?? 0, turn, quick);
  const level = 1 - 0.35 * Number(!moving);
  neck.rotation.set(
    0,
    turn - level * (body.rotation.y + chest.rotation.y),
    phone && !moving ? -0.42 : -0.1 * u.hunch - 0.75 * (body.rotation.z + chest.rotation.z),
  );
}

// Up on the phone while standing, unless that hand holds an umbrella.
const onPhone = (u, umbrellaUp) => u.phone && !(u.stride > 0) && !umbrellaUp;

// Walking up to a crossing, people look left and, stepping out, right, then straight ahead again a couple of
// steps into the road. (A child running out without looking does not: the simulation's `dart`.)
function glance(ped) {
  if (ped.dart || ped.v > RUN_MPS) return 0;
  const crossing = ped.crossing ?? null;
  const kerb = crossing ? crossing.from : ped.path?.[1]?.cross && !ped.path[0].cross ? ped.path[0].p : null;
  if (!kerb) return 0;
  const past = Math.hypot(ped.x - kerb[0], ped.y - kerb[1]) * (crossing ? 1 : -1);
  return 0.95 * (smoothstep(past, -1.8, -0.9) - 2 * smoothstep(past, 0.25, 0.7) + smoothstep(past, 1.3, 1.9));
}

// Where the hands are of someone waiting (ahead, up, and out from the middle), by how they stand.
const WAITING = {
  pockets: [0.075, 0.93, 0.165],
  clasped: [0.155, 0.985, 0.036],
  crossed: [0.17, 1.235, -0.1],
};

function poseArm(mesh, arm, { phi, run, down, umbrellaUp, t }) {
  const u = mesh.userData;
  const { shoulder, elbow, side } = arm;
  const { stride, hunch } = u;
  const right = side > 0;
  if (down) {
    // (arms flung out to the sides)
    shoulder.rotation.set(-side * 1.1, 0, 0.4);
    elbow.rotation.set(0, 0, 0.35);
    return;
  }
  if (umbrellaUp && right) {
    // Bend the elbow back to put the palm around the shaft at chest height.
    shoulder.rotation.set(0, 0, -0.19);
    elbow.rotation.set(0, 0, 2.075);
    return;
  }
  const out = u.spread ?? 0.1;
  const p = phi + (right ? 0 : Math.PI);
  const ahead = Math.sin(p);
  const laden = (!right && u.bag) || (right && u.cane);
  // A bag's weight, or a cane planted with each step, keeps that arm from swinging far. Children swing more.
  const swing = (laden ? 0.14 : u.child ? 0.46 : 0.35) * stride * (1 + 0.7 * run);
  const lean = u.body.rotation.z + u.chest.rotation.z; // (arms hang plumb whatever the back does)
  const bend = laden
    ? 0.12
    : 0.16 + 0.08 * u.traits.build + stride * (0.08 + 0.17 * ahead) + 1.15 * run * stride + 0.3 * hunch;
  shoulder.rotation.set(-side * (out - 0.03 * hunch), 0, swing * ahead - 0.03 - 0.8 * lean - 0.25 * run * stride);
  elbow.rotation.set(side * 0.75 * out, 0, bend);
  if (stride > 0.99 || laden) return;
  const wait = u.traits.worker || u.guardSign ? "sides" : u.traits.wait;
  let spot = null;
  if (onPhone(u, umbrellaUp) && right) spot = [0.29, 1.3, 0.06];
  else if (u.child) {
    // hands up on the straps of the bag, some of the time
    if (u.pack && Math.sin(t * 0.37 + u.idle * 3) > 0.1) spot = [0.115, 1.27, side * 0.12];
  } else if (WAITING[wait] && !(umbrellaUp || u.bag || u.cane)) {
    const [x, y, z] = WAITING[wait];
    spot = [x + (wait === "crossed" && !right ? 0.035 : 0), y + (wait === "crossed" && !right ? -0.045 : 0), side * z];
    if (wait === "pockets") spot[2] = side * (z + 0.3 * out);
  }
  if (!spot) return;
  held.copy(shoulder.quaternion);
  heldElbow.copy(elbow.quaternion);
  // (the spots are for someone upright: the hands go with the chest)
  gripAt(mesh, arm, spot[0] - (spot[1] - WAIST) * lean, spot[1], spot[2] + u.body.position.z);
  // the phone's screen turns up to its owner
  if (right && u.phone && !umbrellaUp) elbow.quaternion.multiply(twist.setFromAxisAngle(upAxis, -1.25));
  shoulder.quaternion.slerp(held, stride);
  elbow.quaternion.slerp(heldElbow, stride);
}

// Where someone waiting turns their head (rad, left positive): a slow glance up the street and down
// it, held for a while, on each person's own rhythm.
export function lookAbout(t, offset = 0) {
  const s = Math.sin(t * 0.37 + offset * 1.7);
  return 0.75 * Math.sign(s) * Math.min(1, Math.abs(s) * 2.2) * (0.6 + 0.4 * Math.sin(offset));
}

function turnToward(from, to, dt, rate) {
  const d = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + d * Math.min(1, dt * rate);
}

// Solve a two-link arm to a grip in the unscaled person's local coordinates.
// The preferred elbow direction is down and a little out from the torso.
// Reuse the working vectors on every frame of a pedestrian's walk.
const downArm = new THREE.Vector3(0, -1, 0);
const gripLine = new THREE.Vector3();
const bendDir = new THREE.Vector3();
const upperArm = new THREE.Vector3();
const forearm = new THREE.Vector3();
const trunk = new THREE.Quaternion();
const inverse = new THREE.Quaternion();
export function gripAt(mesh, arm, x, y, z) {
  const { body, chest } = mesh.userData;
  const { shoulder, elbow, side } = arm;
  gripLine
    .copy(shoulder.position)
    .applyQuaternion(chest.quaternion)
    .add(chest.position)
    .applyQuaternion(body.quaternion)
    .add(body.position)
    .negate();
  gripLine.x += x;
  gripLine.y += y;
  gripLine.z += z;
  const length = clamp(gripLine.length(), UPPER_ARM - ELBOW_TO_PALM, UPPER_ARM + ELBOW_TO_PALM);
  if (gripLine.lengthSq() < 1e-12) gripLine.copy(downArm);
  else gripLine.normalize();
  const along = (length * length + UPPER_ARM ** 2 - ELBOW_TO_PALM ** 2) / (2 * length);
  bendDir.set(0, -1, side * 0.18);
  bendDir.addScaledVector(gripLine, -bendDir.dot(gripLine));
  // Directly below and out from the shoulder, bend backwards instead.
  if (bendDir.lengthSq() < 1e-2) bendDir.set(-1, 0, side * 0.5).addScaledVector(gripLine, gripLine.x);
  upperArm
    .copy(gripLine)
    .multiplyScalar(along)
    .addScaledVector(bendDir.normalize(), Math.sqrt(Math.max(0, UPPER_ARM ** 2 - along * along)));
  forearm.copy(gripLine).multiplyScalar(length).sub(upperArm);
  inverse.copy(trunk.copy(body.quaternion).multiply(chest.quaternion)).invert();
  shoulder.quaternion.setFromUnitVectors(downArm, upperArm.applyQuaternion(inverse).normalize());
  forearm.applyQuaternion(inverse);
  inverse.copy(shoulder.quaternion).invert();
  elbow.quaternion.setFromUnitVectors(downArm, forearm.applyQuaternion(inverse).normalize());
}

// The driven car's driver: seated, leaning back a little, hands on the wheel. `seat` is the cushion
// (x, y, z on the car body) and `wheel` the steering wheel's centre (x, y).
export function poseDriver(mesh, seat) {
  const u = mesh.userData;
  if (!u.driver) dress(mesh, u.season, true);
  const s = 0.88;
  mesh.scale.setScalar(s);
  mesh.position.set(seat.x + 0.06, seat.y + 0.04 - HIP * s, seat.z);
  const lean = seat.recline ?? 0.28;
  u.body.rotation.z = lean;
  u.neck.rotation.z = 0.06 - lean;
  // Raise the knees in a low seat. Solve both links to the footwell and
  // tip the shoes against the pedals, independent of the backrest angle.
  const pedal = 0.32;
  const heelDrop = SOLE * Math.cos(pedal) + 0.07 * Math.sin(pedal);
  const down = seat.y + 0.04 - (seat.floor ?? seat.y - 0.22) - heelDrop * s;
  const reach = 0.59;
  const angle = Math.atan2(reach, down);
  const bend = Math.acos(Math.min(1, Math.hypot(reach, down) / (2 * SEGMENT * s)));
  for (const { hip, knee, ankle } of u.legs) {
    hip.rotation.z = angle + bend - lean;
    knee.rotation.z = -2 * bend;
    ankle.rotation.z = pedal - angle + bend;
  }
  // The seat and steering wheel are in car space. Convert the two grips
  // on the rim at nine and three o'clock to the driver's local space.
  const [wheelX, wheelY] = seat.wheel;
  for (const arm of u.arms)
    gripAt(mesh, arm, (wheelX - mesh.position.x) / s, (wheelY - mesh.position.y) / s, (arm.side * 0.15) / s);
  show(mesh, false);
  u.driver = true;
}
