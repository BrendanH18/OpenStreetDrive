// node --experimental-default-type=module scripts/test_k2_render-actors_people.mjs
// Pedestrians: how they move, look about and what they carry (render-only).
import assert from "node:assert/strict";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const people = await import("../static/js/render/people.js");
const { createPersonMesh, syncPerson, carriedOf, lookAbout, FAR_POSE_M } = people;

const camera = new THREE.PerspectiveCamera();
const at = { x: 0, y: 0, psi: 0, v: 0, phase: 0, frozen: 0 };
const looks = Array.from({ length: 600 }, (_, i) => `ped_${i}`);
const find = (test, options = {}) => looks.find((l) => test(carriedOf(l, options)));

// The highest and lowest vertices of a person's bind-pose skin inside a bone's section.
function boneSection(mesh, bone) {
  const index = mesh.skeleton.bones.indexOf(bone);
  const p = mesh.geometry.attributes.position,
    s = mesh.geometry.attributes.skinIndex;
  const box = new THREE.Box3();
  for (let i = 0; i < mesh.userData.umbrellaStart; i++)
    if (s.getX(i) === index) box.expandByPoint(new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i)));
  return box;
}

test("the head turns on its own neck: people waiting look up and down the street", () => {
  const person = createPersonMesh(looks[0]);
  const neck = person.userData.neck;
  assert.ok(neck?.isBone);
  const head = boneSection(person, neck);
  assert.ok(head.min.y > 1.45 && head.max.y > 1.8, "the head and hair are the neck's");
  const turns = new Set();
  for (let t = 0; t < 40; t += 0.5) {
    syncPerson(person, at, camera, false, t);
    turns.add(Math.sign(Math.round(neck.rotation.y * 10)));
  }
  assert.ok(turns.has(1) && turns.has(-1), "looks both ways");
  syncPerson(person, { ...at, v: 1.3, phase: 1 }, camera, false, 41);
  assert.equal(neck.rotation.y, 0, "walking, eyes ahead");
  assert.ok(Math.abs(lookAbout(3, 1)) <= 0.75);
});

test("the stride eases out when someone stops and back in when they set off", () => {
  const person = createPersonMesh(looks[1]);
  const hip = person.userData.legs[0].hip;
  syncPerson(person, { ...at, v: 1.3, phase: 0.4 }, camera, false, 1);
  const walking = Math.abs(hip.rotation.z);
  assert.ok(walking > 0.1);
  syncPerson(person, { ...at, v: 0, phase: 0.4 }, camera, false, 1.05);
  const easing = Math.abs(hip.rotation.z);
  assert.ok(easing > 0.02 && easing < walking, "a frame after stopping, the legs are still coming together");
  for (let t = 1.1; t < 2.5; t += 0.05) syncPerson(person, { ...at, v: 0, phase: 0.4 }, camera, false, t);
  assert.ok(Math.abs(hip.rotation.z) < 1e-3, "then at rest");
  // a seek or a first frame snaps
  syncPerson(person, { ...at, v: 1.3, phase: 0.4 }, camera, false, 50);
  assert.ok(Math.abs(hip.rotation.z - walking) < 1e-9);
});

test("people turn toward their heading over a few frames instead of spinning on the spot", () => {
  const person = createPersonMesh(looks[2]);
  syncPerson(person, { ...at, psi: 0 }, camera, false, 1);
  syncPerson(person, { ...at, psi: Math.PI / 2 }, camera, false, 1.05);
  assert.ok(person.rotation.y > 0.2 && person.rotation.y < Math.PI / 2 - 0.2);
  for (let t = 1.1; t < 2; t += 0.05) syncPerson(person, { ...at, psi: Math.PI / 2 }, camera, false, t);
  assert.ok(Math.abs(person.rotation.y - Math.PI / 2) < 0.01);
  // the short way round
  syncPerson(person, { ...at, psi: Math.PI / 2 }, camera, false, 3);
  syncPerson(person, { ...at, psi: -Math.PI + 0.1 }, camera, false, 3.05);
  assert.ok(person.rotation.y > Math.PI / 2, "turning through the back, not the front");
});

test("walking, the shoulders turn with the swinging arms and a child's step is bouncier", () => {
  const adult = createPersonMesh(looks[3]),
    child = createPersonMesh(looks[3], { child: true });
  const twist = new Set();
  for (const phase of [0.2, 1]) {
    syncPerson(adult, { ...at, v: 1.3, phase }, camera, false, 0);
    const { body, arms } = adult.userData;
    for (const { shoulder, side } of arms)
      assert.ok(body.rotation.y * side * shoulder.rotation.z > 0, "the forward shoulder follows its arm");
    twist.add(Math.sign(body.rotation.y));
  }
  assert.ok(twist.has(1) && twist.has(-1));
  let a = 0,
    c = 0;
  for (let phase = 0; phase < 2; phase += 0.05) {
    syncPerson(adult, { ...at, v: 1.3, phase }, camera, false, 0);
    syncPerson(child, { ...at, v: 1.3, phase }, camera, false, 0);
    a = Math.max(a, 0.92 - adult.userData.body.position.y);
    c = Math.max(c, 0.92 - child.userData.body.position.y);
  }
  assert.ok(c > a * 1.25 && a > 0.07, "a child bends more at each step");
});

test("bent limbs cover their pivots and both soles keep the bind-pose footprint", () => {
  const person = createPersonMesh("ped_7");
  const pivotHeight = (bone) => person.worldToLocal(bone.getWorldPosition(new THREE.Vector3())).y;
  for (const { knee, ankle } of person.userData.legs) {
    const top = boneSection(person, knee).max.y;
    assert.ok(top > pivotHeight(knee) + 0.05);
    const bounds = boneSection(person, ankle);
    assert.ok(Math.abs(bounds.min.y) < 1e-6);
    assert.ok(Math.abs(bounds.min.x + 0.07) < 1e-6 && Math.abs(bounds.max.x - 0.17) < 1e-6);
    assert.ok(Math.abs(bounds.max.z - bounds.min.z - 0.095) < 1e-6);
  }
  for (const { elbow } of person.userData.arms)
    assert.ok(boneSection(person, elbow).max.y > pivotHeight(elbow) + 0.035);
});

test("a planted foot stays flat and stationary in world space for a complete step", () => {
  for (const [options, weather, speed] of [
    [{}, "dry", 1.3],
    [{ child: true }, "snow", 1.1],
    [{ worker: true }, "rain", 1.6],
  ]) {
    const person = createPersonMesh("ped_7", options);
    const heading = Math.PI / 5;
    const feet = person.userData.legs.map(({ ankle }) => {
      const bone = person.skeleton.bones.indexOf(ankle);
      const { skinIndex, position } = person.geometry.attributes;
      const indices = [];
      for (let i = 0; i < skinIndex.count; i++)
        if (skinIndex.getX(i) === bone && position.getY(i) < 0.001) indices.push(i);
      assert.ok(indices.length >= 4);
      return { indices, support: null, held: 0, longest: 0 };
    });
    for (let frame = 0; frame < 160; frame++) {
      const d = (speed * frame) / 60;
      syncPerson(
        person,
        { ...at, x: d * Math.cos(heading), y: d * Math.sin(heading), psi: heading, v: speed, phase: d },
        camera,
        weather,
        frame / 60,
      );
      person.updateMatrixWorld(true);
      let support = false;
      for (const foot of feet) {
        const vertices = foot.indices.map((i) =>
          person.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(person.matrixWorld),
        );
        assert.ok(
          vertices.every((p) => p.y >= -0.001),
          "the toe stays above pavement",
        );
        if (vertices.every((p) => Math.abs(p.y) < 0.001)) {
          support = true;
          foot.support ??= vertices[0];
          assert.ok(foot.support.distanceTo(vertices[0]) < 0.001, "the supporting shoe stays planted");
          foot.longest = Math.max(foot.longest, ++foot.held);
        } else {
          foot.support = null;
          foot.held = 0;
        }
      }
      assert.ok(support, "walking always has a planted sole");
    }
    assert.ok(
      feet.every((f) => f.longest > 12),
      "both feet carried the body",
    );
  }
});

test("the umbrella shaft passes through the palm as the shoulders turn", () => {
  const person = createPersonMesh(looks.find((l) => createPersonMesh(l).userData.carries));
  for (const phase of [0, 0.4, 0.96]) {
    syncPerson(person, { ...at, v: 1.4, phase }, camera, "rain");
    person.updateMatrixWorld(true);
    const arm = person.userData.arms.find((a) => a.side > 0);
    const palm = arm.elbow.localToWorld(new THREE.Vector3(0, -0.28, 0));
    const local = person.userData.body.worldToLocal(palm);
    assert.ok(Math.abs(local.x - 0.21) < 0.01 && Math.abs(local.z - arm.shoulder.position.z) < 0.01);
    assert.ok(local.y + 0.92 >= 1.28 - 0.01);
  }
});

test("in the rain, someone without an umbrella hunches into it", () => {
  const look = looks.find((l) => !createPersonMesh(l).userData.carries);
  const person = createPersonMesh(look);
  syncPerson(person, { ...at, v: 1.2, phase: 1 }, camera, true, 0);
  assert.ok(person.userData.body.rotation.z < -0.1, "leaning into the rain");
  assert.ok(person.userData.neck.rotation.z < 0, "head down");
  syncPerson(person, { ...at, v: 1.2, phase: 1 }, camera, false, 0);
  assert.equal(person.userData.body.rotation.z, 0);
});

test("phones, shopping bags, canes and skirts, seeded by look; workers carry none", () => {
  const counts = { phone: 0, bag: 0, skirt: 0, cane: 0 };
  for (const look of looks) for (const [k, v] of Object.entries(carriedOf(look))) if (v) counts[k]++;
  assert.ok(counts.phone > 70 && counts.phone < 170, `phones ${counts.phone}`);
  assert.ok(counts.bag > 50 && counts.bag < 130, `bags ${counts.bag}`);
  assert.ok(counts.skirt > 70 && counts.skirt < 180, `skirts ${counts.skirt}`);
  assert.ok(counts.cane > 8 && counts.cane < 50, `canes ${counts.cane}`);
  for (const look of looks.slice(0, 50)) {
    const w = carriedOf(look, { worker: true });
    assert.equal(w.phone || w.bag || w.skirt || w.cane, false);
    const kid = carriedOf(look, { child: true });
    assert.equal(kid.phone || kid.bag || kid.cane, false);
    const any = carriedOf(look);
    assert.equal(any.phone && any.cane, false, "a cane takes the phone's hand");
  }
  // each one is geometry in the right section: a phone in the right hand, a bag in the left
  const phone = createPersonMesh(find((c) => c.phone && !c.bag)),
    plain = createPersonMesh(find((c) => !c.phone && !c.bag && !c.cane && !c.skirt));
  const rightElbow = (m) => m.userData.arms.find((a) => a.side > 0).elbow;
  const leftElbow = (m) => m.userData.arms.find((a) => a.side < 0).elbow;
  const size = (b) => b.getSize(new THREE.Vector3());
  assert.ok(size(boneSection(phone, rightElbow(phone))).x > size(boneSection(plain, rightElbow(plain))).x);
  const bag = createPersonMesh(find((c) => c.bag));
  assert.ok(boneSection(bag, leftElbow(bag)).min.y < boneSection(plain, leftElbow(plain)).min.y - 0.2);
  const cane = createPersonMesh(find((c) => c.cane));
  assert.ok(boneSection(cane, rightElbow(cane)).min.y < 0.2, "the cane reaches the ground");
  // (the skirt hangs from the hips to the knees, part of the body's own section)
  const skirt = createPersonMesh(find((c) => c.skirt));
  assert.ok(boneSection(skirt, skirt.userData.body).min.y < 0.6);
  assert.ok(boneSection(plain, plain.userData.body).min.y > 0.8);
});

test("standing still, a phone comes up and its owner looks down at it; walking, it goes down", () => {
  const person = createPersonMesh(find((c) => c.phone));
  syncPerson(person, at, camera, false, 0);
  const right = person.userData.arms.find((a) => a.side > 0);
  assert.ok(right.elbow.rotation.z > 1.2);
  assert.ok(person.userData.neck.rotation.z < -0.3);
  syncPerson(person, { ...at, v: 1.3, phase: 1 }, camera, false, 10);
  assert.ok(right.elbow.rotation.z < 1);
  // with an umbrella up the phone stays down
  syncPerson(person, at, camera, true, 20);
  assert.ok(person.userData.neck.rotation.z === 0 || !person.userData.carries);
});

test("a knocked-down person lies with arms out and knees bent", () => {
  const person = createPersonMesh(looks[4]);
  syncPerson(person, { ...at, v: 1, phase: 1, frozen: 1 }, camera, false, 0);
  for (const { shoulder, side } of person.userData.arms) assert.ok(-side * shoulder.rotation.x > 0.9);
  for (const { knee, hip } of person.userData.legs) {
    assert.ok(knee.rotation.z < -0.4);
    assert.equal(hip.rotation.z, 0, "no walk cycle");
  }
});

test("road workers wear hard hats", () => {
  const worker = createPersonMesh("crew:1", { worker: true, hardHat: true }),
    bare = createPersonMesh("crew:1", { worker: true });
  assert.equal(worker.userData.hat, "hardhat");
  assert.equal(bare.userData.hat, null);
  assert.ok(boneSection(worker, worker.userData.neck).max.y > boneSection(bare, bare.userData.neck).max.y);
});

test("far off, a person's joints are posed every third frame; near by, every frame", () => {
  const person = createPersonMesh(looks[5]);
  const hip = person.userData.legs[0].hip;
  const far = new THREE.PerspectiveCamera();
  far.position.set(FAR_POSE_M + 20, 2, 0);
  syncPerson(person, { ...at, v: 1.3, phase: 0.1 }, far, false, 0);
  let posed = 0,
    last = hip.rotation.z;
  for (let i = 1; i <= 12; i++) {
    syncPerson(person, { ...at, v: 1.3, phase: 0.1 + i * 0.07 }, far, false, i / 60);
    if (hip.rotation.z !== last) posed++;
    last = hip.rotation.z;
    assert.equal(person.position.x, 0, "always placed");
  }
  assert.equal(posed, 4);
  posed = 0;
  for (let i = 13; i <= 24; i++) {
    syncPerson(person, { ...at, v: 1.3, phase: 0.1 + i * 0.07 }, camera, false, i / 60);
    if (hip.rotation.z !== last) posed++;
    last = hip.rotation.z;
  }
  assert.equal(posed, 12);
});

test("the driver pose sits a person with hands forward and is never drawn with an umbrella", () => {
  const driver = createPersonMesh("driver-0");
  people.poseDriver(driver, { x: 1, y: 0.5, z: -0.4, wheel: [1.3, 0.9] });
  assert.equal(driver.userData.driver, true);
  assert.ok(driver.userData.legs.every((l) => l.hip.rotation.z > 1.2));
  assert.equal(driver.geometry.drawRange.count, driver.userData.umbrellaStart);
  assert.ok(driver.scale.x < 1);
});

test("in the snow people hunch against the cold, but nobody opens an umbrella", () => {
  const look = looks.find((l) => createPersonMesh(l).userData.carries);
  const person = createPersonMesh(look);
  syncPerson(person, { ...at, v: 1.2, phase: 1 }, camera, "snow", 0);
  assert.ok(person.userData.body.rotation.z < -0.1);
  assert.equal(person.geometry.drawRange.count, person.userData.umbrellaStart, "no umbrella in the snow");
  syncPerson(person, { ...at, v: 1.2, phase: 1 }, camera, "rain", 0);
  assert.ok(person.geometry.drawRange.count > person.userData.umbrellaStart, "the weather's name opens it in rain");
});
