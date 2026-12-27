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

// Bounds of a bone's section in the bind pose or after posing the joints.
function boneSection(mesh, bone, posed = false) {
  if (posed) mesh.updateMatrixWorld(true);
  const index = mesh.skeleton.bones.indexOf(bone);
  const p = mesh.geometry.attributes.position,
    s = mesh.geometry.attributes.skinIndex,
    w = mesh.geometry.attributes.skinWeight;
  const box = new THREE.Box3();
  for (let i = 0; i < mesh.userData.ranges.vertices; i++) {
    // (a vertex shared by two bones belongs to the one it follows more)
    const owner = w.getX(i) >= w.getY(i) ? s.getX(i) : s.getY(i);
    if (owner === index)
      box.expandByPoint(
        posed ? mesh.getVertexPosition(i, new THREE.Vector3()) : new THREE.Vector3().fromBufferAttribute(p, i),
      );
  }
  return box;
}
// How far the trunk leans (rad, back positive).
const leaning = ({ userData: { body, chest } }) => body.rotation.z + chest.rotation.z;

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
  const { body, chest } = person.userData;
  assert.ok(Math.abs(neck.rotation.y + chest.rotation.y + body.rotation.y) < 1e-6, "walking, eyes ahead");
  assert.ok(Math.abs(lookAbout(3, 1)) <= 0.75);
});

test("the stride eases out when someone stops and back in when they set off", () => {
  const person = createPersonMesh(looks[1]);
  const hip = person.userData.legs[0].hip;
  const walk = { ...at, v: 1.3, phase: 0.4 },
    stop = { ...at, phase: 0.4, psi: 1 };
  syncPerson(person, walk, camera, false, 1);
  const walking = hip.rotation.z;
  assert.ok(walking > 0.1);
  syncPerson(person, stop, camera, false, 1.05);
  const easing = Math.abs(hip.rotation.z);
  assert.ok(easing > 0.02 && easing < walking, "a frame after stopping, the legs are still coming together");
  const { stride, look } = person.userData;
  const heading = person.rotation.y;
  assert.ok(Math.abs(stride - 0.7) < 1e-9);
  syncPerson(person, { ...stop, x: 1 }, camera, false, 1.05);
  assert.equal(person.position.x, 1);
  assert.equal(person.userData.stride, stride);
  assert.equal(person.userData.look, look);
  assert.equal(person.rotation.y, heading);
  assert.equal(Math.abs(hip.rotation.z), easing);
  for (let i = 1; i <= 28; i++) syncPerson(person, stop, camera, false, 1.05 + i / 20);
  const settled = createPersonMesh(looks[1]);
  syncPerson(settled, stop, camera, false, 2.45);
  const rest = settled.userData.legs[0].hip.rotation.z;
  assert.ok(
    Math.abs(hip.rotation.z - rest) < 0.02 && Math.abs(rest) < 0.16,
    `then at rest (${hip.rotation.z}, ${rest})`,
  );
  syncPerson(person, walk, camera, false, 2.5);
  assert.ok(Math.abs(person.userData.stride - 0.3) < 1e-9, "first 50 ms of the restart");
  for (let i = 1; i <= 30; i++) syncPerson(person, walk, camera, false, 2.5 + i / 20);
  assert.ok(Math.abs(hip.rotation.z - walking) < 0.001);
  // A restored first frame and a long seek both snap.
  person.userData.lastT = null;
  syncPerson(person, stop, camera, false, 4);
  assert.equal(person.userData.stride, 0);
  syncPerson(person, walk, camera, false, 50);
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
    const { body, chest, arms } = adult.userData;
    const turned = body.rotation.y + chest.rotation.y;
    const [left, right] = arms.map(({ shoulder }) => shoulder.rotation.z);
    assert.ok(turned * (right - left) > 0, "the forward shoulder follows its arm");
    assert.ok(body.rotation.y * chest.rotation.y < 0, "and the hips turn the other way");
    twist.add(Math.sign(turned));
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
  assert.ok(c > a * 1.2 && a > 0.045, "a child bends more at each step");
});

test("knees and elbows bend as one skin and both soles keep the bind-pose footprint", () => {
  const person = createPersonMesh("ped_7");
  const { skinIndex, skinWeight } = person.geometry.attributes;
  const shared = (one, other) => {
    const pair = [one, other].map((bone) => person.skeleton.bones.indexOf(bone));
    let count = 0;
    for (let i = 0; i < person.userData.ranges.vertices; i++)
      if (
        skinIndex.getX(i) === pair[0] &&
        skinIndex.getY(i) === pair[1] &&
        Math.min(skinWeight.getX(i), skinWeight.getY(i)) > 0.2
      )
        count++;
    return count;
  };
  for (const { hip, knee, ankle, toe, side } of person.userData.legs) {
    assert.ok(shared(hip, knee) >= 8, "the knee's skin follows both links");
    const bounds = boneSection(person, ankle).union(boneSection(person, toe));
    assert.ok(Math.abs(bounds.min.y) < 1e-6);
    assert.ok(Math.abs(bounds.min.x + 0.07) < 1e-6 && Math.abs(bounds.max.x - 0.17) < 1e-6);
    assert.ok(Math.abs((bounds.min.z + bounds.max.z) / 2 - side * 0.085) < 1e-6);
    assert.ok(Math.abs(bounds.max.z - bounds.min.z - 0.1) < 0.01);
  }
  for (const { shoulder, elbow } of person.userData.arms) assert.ok(shared(shoulder, elbow) >= 8, "and the elbow's");
});

test("whatever part of a shoe is on the ground stays where it landed, heel to toe", () => {
  for (const [options, weather, speed] of [
    [{}, "dry", 1.3],
    [{ child: true }, "snow", 1.1],
    [{ worker: true }, "rain", 1.6],
  ]) {
    const person = createPersonMesh("ped_7", { ...options, weather });
    const heading = Math.PI / 5;
    const feet = person.userData.legs.map(({ ankle, toe }) => {
      const bones = [ankle, toe].map((bone) => person.skeleton.bones.indexOf(bone));
      const { skinIndex, position } = person.geometry.attributes;
      const indices = [];
      for (let i = 0; i < person.userData.ranges.vertices; i++)
        if (bones.includes(skinIndex.getX(i)) && position.getY(i) < 0.001) indices.push(i);
      assert.ok(indices.length >= 8);
      return { indices, down: new Map(), runs: new Map(), held: 0, longest: 0, heelFirst: false, toeLast: false };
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
      let support = 0;
      for (const foot of feet) {
        const down = new Map();
        for (const i of foot.indices) {
          const p = person.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(person.matrixWorld);
          assert.ok(p.y >= -0.001, "no part of the shoe goes under the pavement");
          if (p.y > 0.001) continue;
          down.set(i, p);
          // (all the time a point is down: the frames it touches and leaves in are part of the swing)
          const held = foot.runs.get(i) ?? [];
          foot.runs.set(i, held);
          held.push(p);
          const slip = held.length > 3 ? held.at(-3).distanceTo(held.at(-2)) : 0;
          assert.ok(slip < 0.0015, `what is on the ground slid ${slip} m (frame ${frame}, ${weather})`);
        }
        const ahead = person.geometry.attributes.position;
        const along = [...down.keys()].map((i) => ahead.getX(i));
        if (down.size && !foot.down.size && frame) foot.heelFirst ||= Math.max(...along) < 0;
        if (down.size && Math.min(...along) > 0.08) foot.toeLast = true;
        for (const i of foot.runs.keys()) if (!down.has(i)) foot.runs.delete(i);
        foot.down = down;
        foot.held = down.size ? foot.held + 1 : 0;
        foot.longest = Math.max(foot.longest, foot.held);
        support += Number(down.size > 0);
      }
      assert.ok(support, "walking always has a foot on the ground");
    }
    for (const foot of feet) {
      assert.ok(foot.longest > 12, "both feet carried the body");
      assert.ok(foot.heelFirst && foot.toeLast, "the heel lands first and the toes leave last");
    }
  }
});

test("the umbrella shaft passes through the palm as the shoulders turn", () => {
  const person = createPersonMesh(looks.find((l) => createPersonMesh(l).userData.carries));
  for (const phase of [0, 0.4, 0.96]) {
    syncPerson(person, { ...at, v: 1.4, phase }, camera, "rain");
    person.updateMatrixWorld(true);
    const arm = person.userData.arms.find((a) => a.side > 0);
    const palm = arm.elbow.localToWorld(new THREE.Vector3(0, -0.28, 0));
    const local = person.userData.chest.worldToLocal(palm);
    assert.ok(Math.abs(local.x - 0.21) < 0.01 && Math.abs(local.z - arm.shoulder.position.z) < 0.01);
    assert.ok(Math.abs(local.y + 1.1 - 1.28) < 0.01);
  }
});

test("in the rain, someone without an umbrella hunches into it", () => {
  const look = looks.find((l) => !createPersonMesh(l).userData.carries);
  const person = createPersonMesh(look);
  syncPerson(person, { ...at, v: 1.2, phase: 1 }, camera, true, 0);
  const wet = leaning(person),
    head = person.userData.neck.rotation.z;
  syncPerson(person, { ...at, v: 1.2, phase: 1 }, camera, false, 0);
  assert.ok(wet < leaning(person) - 0.07, "leaning into the rain");
  assert.ok(head < person.userData.neck.rotation.z, "head down");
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
  assert.ok(boneSection(plain, plain.userData.body).min.y > 0.77);
});

test("standing still, a phone comes up and its owner looks down at it; walking, it goes down", () => {
  const person = createPersonMesh(find((c) => c.phone));
  syncPerson(person, at, camera, false, 0);
  const right = person.userData.arms.find((a) => a.side > 0);
  person.updateMatrixWorld(true);
  const palm = right.elbow.localToWorld(new THREE.Vector3(0, -0.28, 0));
  assert.ok(palm.y / person.scale.y > 1.2 && palm.x / person.scale.y > 0.2, "in front of the chest");
  assert.ok(person.userData.neck.rotation.z < -0.3);
  syncPerson(person, { ...at, v: 1.3, phase: 1 }, camera, false, 10);
  assert.ok(right.elbow.rotation.z < 1);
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
    const x = i * 0.04,
      y = i * 0.06;
    syncPerson(person, { ...at, x, y, v: 1.3, phase: 0.1 + i * 0.07 }, far, false, i / 60);
    if (hip.rotation.z !== last) posed++;
    last = hip.rotation.z;
    assert.equal(person.position.x, x, "placed even on skipped frames");
    assert.equal(person.position.z, -y);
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
  const cold = leaning(person);
  syncPerson(person, { ...at, v: 1.2, phase: 1 }, camera, "dry", 0);
  assert.ok(cold < leaning(person) - 0.07);
  syncPerson(person, { ...at, v: 1.2, phase: 1 }, camera, "snow", 0);
  assert.equal(person.geometry.drawRange.count, person.userData.umbrellaStart, "no umbrella in the snow");
  syncPerson(person, { ...at, v: 1.2, phase: 1 }, camera, "rain", 0);
  assert.ok(person.geometry.drawRange.count > person.userData.umbrellaStart, "the weather's name opens it in rain");
});

test("people dress for the weather, by their look alone", async () => {
  const worn = (weather) => looks.slice(0, 120).map((look) => createPersonMesh(look, { weather }).userData);
  const hats = (list) => list.filter((u) => u.hat).length;
  const [dry, rain, snow] = ["dry", "rain", "snow"].map(worn);
  assert.ok(hats(snow) > hats(dry) * 1.8, "toques and hoods in the snow");
  assert.ok(rain.some((u) => u.hat === "hood") && !dry.some((u) => u.hat === "hood"));
  assert.ok(rain.every((u) => !(u.carries && u.hat === "hood")));
  assert.ok(rain.every((u) => !u.carries || !(u.phone || u.cane)));
  // (pale shirts would vanish in the fog)
  const { outfitFor, personTraits } = await import("../static/js/render/person-look.js");
  const tops = new Set(looks.slice(0, 120).map((look) => outfitFor(personTraits(look), "fog").top.cut));
  assert.deepEqual([...tops].sort(), ["coat", "jacket"], "everybody has a jacket or a coat on in the fog");
  // The same person at the kerb, waiting, held or about to run out is dressed the same.
  const person = createPersonMesh(looks[8]);
  const clothes = person.geometry;
  for (const state of [
    { dart: true, v: 3 },
    { waiting: 2 },
    { held: true },
    { crossing: { from: [0, 0], to: [9, 0] }, v: 1 },
  ]) {
    syncPerson(person, { ...at, ...state }, camera, "dry", 60);
    assert.equal(person.geometry === clothes, true);
  }
  // Someone in view keeps their clothes when the weather turns; a seek or the distance changes them.
  syncPerson(person, at, camera, "snow", 60.02);
  assert.equal(person.userData.season, "dry");
  syncPerson(person, at, camera, "snow", 90);
  assert.equal(person.userData.season, "snow");
  syncPerson(person, at, camera, undefined, 120);
  assert.equal(person.userData.season, "snow", "a caller that names no weather leaves the clothes alone");
});

test("a person is one run of triangles near and far, with the umbrella or without", () => {
  const person = createPersonMesh(looks.find((l) => createPersonMesh(l).userData.carries));
  const { ranges } = person.userData;
  const away = new THREE.PerspectiveCamera(58);
  const shown = (x, weather) => {
    away.position.set(x, 2, 0);
    syncPerson(person, at, away, weather, x);
    const { start, count } = person.geometry.drawRange;
    return [start, start + count];
  };
  assert.deepEqual(shown(10, "dry"), [0, ranges.umbrella]);
  assert.deepEqual(shown(50, "dry"), [ranges.far, ranges.end]);
  assert.ok((ranges.end - ranges.far) * 3 < ranges.umbrella, "the far figure is under a third of the near one");
  const wet = shown(10, "rain");
  assert.deepEqual(wet, [0, person.userData.ranges.far]);
  assert.deepEqual(shown(50, "rain"), [person.userData.ranges.umbrella, person.userData.ranges.end]);
  // a long lens brings the whole figure back
  away.fov = 15;
  away.updateProjectionMatrix();
  assert.equal(shown(50, "dry")[0], 0);
});

test("people look left, then right, as they step out; a child who runs out does not", () => {
  const person = createPersonMesh(looks[9]);
  const kerb = [10, 0];
  const cross = { from: kerb, to: [10, 8] };
  const walk = (y, extra = {}) => {
    const crossing = y > 0;
    const path = crossing ? [{ p: cross.to, cross }] : [{ p: kerb }, { p: cross.to, cross }];
    syncPerson(
      person,
      { ...at, x: 10, y, v: 1.2, psi: Math.PI / 2, path, crossing: crossing ? cross : null, ...extra },
      camera,
      "dry",
      100 + y * 10,
    );
    return person.userData.look;
  };
  assert.equal(walk(-4), 0);
  assert.ok(walk(-0.6) > 0.8, "left, where the near traffic comes from");
  assert.ok(walk(0.9) < -0.8, "then right");
  assert.equal(walk(3), 0, "then where they are going");
  assert.equal(walk(0.9, { dart: true }), 0);
  // Held up at the kerb, they face the far side.
  syncPerson(person, { ...at, x: 10, psi: 0, waiting: 1.5, path: [{ p: cross.to, cross }] }, camera, "dry", 500);
  assert.ok(Math.abs(person.rotation.y - Math.PI / 2) < 1e-6);
});

test("the driven car's beams reach a person down the road, more in rain, fog and snow", async () => {
  const { WeatherView } = await import("../static/js/render/weather.js");
  const { material } = createPersonMesh(looks[0]);
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  material.onBeforeCompile(shader, null);
  assert.equal(shader.fragmentShader.split("personBeam(").length, 3, "defined once and used once");
  const band = shader.fragmentShader.replace(/\s/g, "").match(/floatpersonBand\([^}]+}/)?.[0];
  assert.ok(
    band?.includes("mix(1.0-smoothstep(share-w,share+w,d),share,smoothstep(0.4,1.2,w))"),
    "cloth bands fade to their average with ascending smoothstep edges",
  );
  const strength = shader.uniforms.personBeamGain,
    damp = shader.uniforms.personDamp;
  const weather = new WeatherView({ scene: new THREE.Scene(), camera });
  const seen = {},
    cloth = {};
  for (const name of ["dry", "rain", "fog", "snow"]) {
    weather.apply(name);
    seen[name] = strength.value;
    cloth[name] = damp.value;
  }
  // (measured with people_shots.py --measure: weaker beams leave someone at an unlit kerb harder to find)
  assert.ok(seen.dry >= 1, `in clear air (${seen.dry})`);
  for (const name of ["rain", "fog", "snow"]) assert.ok(seen[name] >= 2, `in ${name} (${seen[name]})`);
  // By day it is damp, darker cloth that shows them against a wet street or pale fog (measured the same way).
  assert.ok(cloth.rain <= 0.35 && cloth.fog <= 0.4, `darker in rain (${cloth.rain}) and fog (${cloth.fog})`);
  assert.equal(cloth.dry === 1 && cloth.snow === 1, true);
});
