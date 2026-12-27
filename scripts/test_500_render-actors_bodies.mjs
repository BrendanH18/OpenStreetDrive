import assert from "node:assert/strict";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const cars = await import("../static/js/render/cars.js");
const loft = await import("../static/js/render/car-loft.js");
const { createPersonMesh, syncPerson, headwearOf } = await import("../static/js/render/people.js");
const { VEHICLE_MODELS } = await import("../static/js/sim/vehicle-models.js");
const { CAR } = await import("../static/js/sim/vehicle.js");
const { streetLook, streetPaint } = await import("../static/js/render/car-body.js");
const { carShapes, parkedShapes, wheelShape } = await import("../static/js/render/car-geometry.js");
const { DESIGN_HEIGHT, designFor } = await import("../static/js/render/car-designs.js");
const { createCarMesh, buildParkedCars, createDoorMesh, parkedSteer, syncCar, syncCarLights, addHeadlights } = cars;
const camera = new THREE.PerspectiveCamera();

// Vertices of a geometry, or of one named part of it, as [x, y, z] triples.
function vertices(geometry, part = null) {
  const p = geometry.attributes.position;
  const ranges = part ? geometry.userData.parts?.[part] : [{ start: 0, count: p.count }];
  const out = [];
  for (const { start, count } of ranges ?? [])
    for (let i = start; i < start + count; i++) out.push([p.getX(i), p.getY(i), p.getZ(i)]);
  return out;
}
function extent(points, axis) {
  const values = points.map((p) => p[axis]);
  assert.ok(values.length && values.every(Number.isFinite), `expected finite vertices on axis ${axis}`);
  return [Math.min(...values), Math.max(...values)];
}
const part = (mesh, name) => mesh.getObjectByName(name);

test("every garage body is lofted within its model's length, width and height", () => {
  for (const model of VEHICLE_MODELS) {
    const car = createCarMesh(0x3366aa, "ego", model.id);
    const { spec, height } = car.userData;
    const body = vertices(part(car, "bodywork").geometry);
    const [x0, x1] = extent(body, 0),
      [, y1] = extent(body, 1),
      [z0, z1] = extent(body, 2);
    assert.ok(x0 > -spec.rearOverhang - 0.25 && x1 < spec.length - spec.rearOverhang + 0.05, `${model.id}: length`);
    assert.ok(z1 < spec.width / 2 + 0.135 && z0 > -spec.width / 2 - 0.135, `${model.id}: width (mirrors included)`);
    assert.ok(y1 < height + 0.1, `${model.id}: height`);
  }
});

test("the plan view rounds at the nose and tail and the hood crowns", () => {
  const car = createCarMesh(0x3366aa, "ego", "sedan");
  const body = vertices(part(car, "bodywork").geometry, "body");
  const { spec } = car.userData;
  const nose = spec.length - spec.rearOverhang;
  const [tail, tip] = extent(body, 0);
  const middle = extent(body, 2)[1];
  for (const end of [tip, tail]) {
    const slice = body.filter(([x]) => Math.abs(x - end) < 0.04);
    const [left, right] = extent(slice, 2);
    assert.ok(slice.some((p) => Math.abs(p[2]) < 0.1) && left < -0.1 && right > 0.1);
    assert.ok(Math.max(-left, right) < middle - 0.04, `width at ${end} against ${middle}`);
  }
  // across the hood, the centre stands higher than the shoulders
  const hood = body.filter((p) => Math.abs(p[0] - (nose - 0.6)) < 0.04);
  const centre = hood.filter((p) => Math.abs(p[2]) < 0.1);
  const shoulders = hood.filter((p) => Math.abs(p[2]) > 0.55);
  assert.ok(extent(centre, 1)[1] > extent(shoulders, 1)[1] + 0.01);
});

test("the greenhouse wraps: windshield and rear glass curve across the car", () => {
  for (const name of ["sedan", "suv"]) {
    const car = createCarMesh(0x3366aa, "ego", name);
    const glass = part(car, "windows");
    for (const end of [1, -1]) {
      const depth = (z) => firstHit([glass], [end * 5, car.userData.height - 0.3, z], [-end, 0, 0])?.distance;
      const centre = depth(0),
        edge = depth(0.48);
      assert.ok(centre > 0 && centre + 0.03 < edge && edge < 5, `${name} pane ${end}: centre ${centre}, edge ${edge}`);
    }
  }
});

// What a straight line first meets of a car's solid parts and windows, as { point, name }.
function firstHit(meshes, origin, direction) {
  const ray = new THREE.Raycaster(new THREE.Vector3(...origin), new THREE.Vector3(...direction).normalize());
  return ray.intersectObjects(meshes, false)[0];
}
const solid = (shapes) =>
  ["paint", "glass", "trim"].map((name) => {
    const mesh = new THREE.Mesh(shapes[name], new THREE.MeshBasicMaterial());
    mesh.name = name;
    return mesh;
  });

test("no body has a hole in it, at any level of detail", () => {
  for (const style of Object.keys(DESIGN_HEIGHT)) {
    const look = { style, rim: 0, rack: "" };
    const d = designFor(style, CAR),
      tub = new loft.Tub(d);
    for (const [level, shapes] of [
      ["driven", carShapes(style, CAR, { driver: true, cabin: true })],
      ...["near", "shell", "distant"].map((name) => [name, parkedShapes(look, name)]),
    ]) {
      const meshes = solid(shapes);
      // Look at the cabin from all round, and down on the car from above: every line meets an outward face.
      const middle = (d.header + d.rearHeader) / 2;
      const belt = d.shoulder(middle);
      for (const up of [0.15, 0.5, 0.85])
        for (let k = 0; k < 24; k++) {
          const a = ((k + 0.37) / 24) * Math.PI * 2;
          const y = belt + (d.height - 0.06 - belt) * up;
          const hit = firstHit(meshes, [middle + 6 * Math.cos(a), y, 6 * Math.sin(a)], [-Math.cos(a), 0, -Math.sin(a)]);
          assert.ok(hit && hit.distance < 6, `${style} ${level}: open at ${up} up, bearing ${k}`);
        }
      for (let x = d.xr + 0.12; x < d.xf - 0.12; x += 0.17)
        for (const z of [0.03, 0.31, 0.6, 0.76]) {
          if (z > tub.edgeZ(x) - (level === "distant" ? 0.12 : 0.03)) continue; // (past the edge of the deck)
          const hit = firstHit(meshes, [x, 4, z], [0, -1, 0]);
          assert.ok(
            hit && hit.point.y > d.sill(x) + 0.2,
            `${style} ${level}: open from above at ${x.toFixed(2)}, ${z}`,
          );
        }
    }
  }
});

test("a body's normals point out of it and its two halves mirror each other", () => {
  for (const style of Object.keys(DESIGN_HEIGHT)) {
    const { paint } = carShapes(style, CAR, {});
    const { position, normal } = paint.attributes;
    const at = (attribute, i) => new THREE.Vector3().fromBufferAttribute(attribute, i);
    let against = 0;
    for (let i = 0; i < paint.index.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => paint.index.getX(i + k));
      const face = new THREE.Triangle(at(position, a), at(position, b), at(position, c)).getNormal(new THREE.Vector3());
      if ([a, b, c].some((k) => face.dot(at(normal, k)) < -0.2)) against++;
    }
    assert.ok(against < paint.index.count / 3 / 100, `${style}: ${against} faces turn from their normals`);
    for (let i = 0; i < normal.count; i++)
      assert.ok(Math.abs(at(normal, i).length() - 1) < 1e-3, `${style}: a normal of unit length`);
    // Each lofted range stores the right half followed by its reflection.
    for (const name of ["body", "roof", "pillar"]) {
      const points = vertices(paint, name);
      const half = points.length / 2;
      assert.ok(half > 0 && Number.isInteger(half), `${style}: ${name}`);
      for (let i = 0; i < half; i++) {
        const [x, y, z] = points[i],
          [a, b, c] = points[i + half];
        assert.ok(Math.hypot(x - a, y - b, z + c) < 1e-5, `${style}: ${name} vertex ${i}`);
      }
    }
  }
});

test("lids, diffusers, intakes, arch liners and shut lines are where they belong", () => {
  const sedan = createCarMesh(0x3366aa, "ego", "sedan");
  const coupe = createCarMesh(0x3366aa, "ego", "sport");
  const wagon = createCarMesh(0x3366aa, "ego", "wagon");
  const trim = (car) => part(car, "trim-and-interior").geometry;
  const { spec } = sedan.userData;
  assert.ok(vertices(trim(sedan), "trunk-lid").length > 0);
  assert.equal(vertices(trim(wagon), "trunk-lid").length, 0, "a wagon has a tailgate, not a trunk lid");
  assert.ok(vertices(trim(wagon), "lid-line").length > 0);
  const strakes = (car) => trim(car).userData.parts["diffuser-strake"].length;
  assert.equal(strakes(coupe), 4);
  assert.equal(strakes(sedan), 2);
  assert.ok(extent(vertices(trim(sedan), "diffuser"), 0)[1] < -spec.rearOverhang + 0.6);
  assert.ok(extent(vertices(trim(sedan), "intake"), 0)[0] > spec.wheelbase + sedan.userData.tire);
  assert.equal(trim(coupe).userData.parts.splitter.length, 1);
  assert.equal(trim(sedan).userData.parts.splitter, undefined);
  assert.equal(trim(sedan).userData.parts["arch-liner"].length, 4);
  // each liner stays within its wheel arch, inside the body side
  const liners = vertices(trim(sedan), "arch-liner");
  assert.ok(extent(liners, 1)[0] >= sedan.userData.tire - 0.01 && extent(liners, 2)[1] < spec.width / 2);
  // a sedan has front and rear door shut lines (three uprights and a sill line); a coupe one door
  assert.equal(trim(sedan).userData.parts["shut-line"].length, 4);
  assert.equal(trim(coupe).userData.parts["shut-line"].length, 3);
});

test("trim follows the panel under it instead of floating off it or sinking in", () => {
  for (const { id } of VEHICLE_MODELS) {
    const car = createCarMesh(0x3366aa, "ego", id);
    const contact = bodyContact(part(car, "bodywork").geometry);
    for (const [mesh, name, most] of [
      ["brightwork", "door-handle", 0.024],
      ["trim-and-interior", "side-marker", 0.012],
      ["trim-and-interior", "shut-line", 0.008],
    ]) {
      const pieces = vertices(part(car, mesh).geometry, name).filter((p) => p[2] > 0);
      assert.ok(pieces.length, `${id}: ${name}`);
      let near = 0;
      for (const [x, y, z] of pieces) {
        const hit = contact([x, y, 2], [0, 0, -1]);
        if (hit && z - hit.z < most && z - hit.z > -0.02) near++;
      }
      assert.ok(near > pieces.length * 0.93, `${id}: ${pieces.length - near} of ${pieces.length} corners off: ${name}`);
    }
  }
});

test("the seated driver clears each cabin, holds the rim and rests both heels in the footwell", () => {
  for (const { id } of VEHICLE_MODELS) {
    const car = createCarMesh(0x3366aa, "ego", id);
    addHeadlights(car);
    const driver = car.userData.egoEffects.driver;
    const { seat } = car.userData;
    const cabinParts = vertices(part(car, "trim-and-interior").geometry, "cabin");
    assert.ok(cabinParts.length && extent(cabinParts, 1)[0] >= seat.floor - 1e-5, `${id}: cabin above floor`);
    car.updateMatrixWorld(true);
    for (const { shoulder, elbow, side } of driver.userData.arms) {
      const palm = elbow.localToWorld(new THREE.Vector3(0, -0.28, 0));
      const grip = new THREE.Vector3(...seat.wheel, seat.z + 0.15 * side);
      assert.ok(palm.distanceTo(grip) < 0.001, `${id}: hand on wheel`);
      for (const joint of [shoulder, elbow]) {
        const p = joint.getWorldPosition(new THREE.Vector3());
        assert.ok(Math.abs(p.z) + 0.06 < car.userData.spec.width / 2 - 0.08, `${id}: elbow room`);
      }
    }
    for (const { hip, knee, ankle } of driver.userData.legs) {
      const heel = ankle.localToWorld(new THREE.Vector3(-0.07, -0.06, 0));
      assert.ok(Math.abs(heel.y - seat.floor) < 0.001, `${id}: heel on floor`);
      // Check the thigh along its length against the torus of the wheel.
      const a = hip.getWorldPosition(new THREE.Vector3());
      const b = knee.getWorldPosition(new THREE.Vector3());
      for (let step = 0; step <= 20; step++) {
        const p = a.clone().lerp(b, step / 20);
        const radial = Math.hypot(p.y - seat.wheel[1], p.z - seat.z);
        const distance = Math.hypot(p.x - seat.wheel[0], radial - 0.15);
        assert.ok(distance > 0.021 + 0.056 * driver.scale.x, `${id}: thigh to rim centreline ${distance}`);
      }
    }
    // Test the posed head against the local roof slope and windshield.
    const cabin = [part(car, "bodywork"), part(car, "windows"), part(car, "trim-and-interior")];
    const ray = new THREE.Raycaster();
    ray.ray.direction.set(0, -1, 0);
    const point = new THREE.Vector3();
    for (const turn of [0, -0.48, 0.48]) {
      driver.userData.neck.rotation.y = turn;
      car.updateMatrixWorld(true);
      const neck = driver.userData.neck.getWorldPosition(new THREE.Vector3());
      let high = -Infinity;
      const crown = [];
      for (let index = 0; index < driver.geometry.userData.ranges.vertices; index++) {
        driver.getVertexPosition(index, point).applyMatrix4(driver.matrixWorld);
        if (point.y < neck.y + 0.14) continue;
        high = Math.max(high, point.y);
        crown.push(point.clone());
      }
      assert.ok(crown.length > 0, id);
      for (const p of crown) {
        if (p.y < high - 0.09) continue;
        ray.ray.origin.set(p.x, 3, p.z);
        const [hit] = ray.intersectObjects(cabin, false);
        assert.ok(hit && hit.point.y - p.y > 0.02, `${id}: head at ${p.toArray()} under ${hit?.point.y}`);
      }
    }
  }
});

test("lamps: a high-mounted stop lamp, side repeaters, brake glows on the rear lamps, exhausts", () => {
  for (const model of VEHICLE_MODELS) {
    const car = createCarMesh(0x3366aa, "ego", model.id);
    const u = car.userData;
    addHeadlights(car);
    assert.equal(vertices(part(car, "rear-lamps").geometry, "high-mount-stop-lamp").length, 0);
    const chmsl = vertices(u.stop.geometry);
    assert.ok(extent(chmsl, 1)[0] > u.windshield.base[1] - 0.05, `${model.id}: high-mounted`);
    for (const side of ["left", "right"]) {
      const [lo, hi] = extent(vertices(u.blinkers[side].geometry, "side-repeater"), 2);
      assert.ok((side === "left" ? -hi : lo) > u.spec.width / 2, `${model.id}: repeater on the ${side} mirror`);
    }
    const lamps = vertices(part(car, "rear-lamps").geometry).filter((p) => p[1] < u.windshield.base[1] - 0.05);
    for (const sprite of u.brake) {
      const z = sprite.position.z,
        same = lamps.filter((p) => Math.sign(p[2]) === Math.sign(z));
      const [z0, z1] = extent(same, 2);
      assert.ok(z0 <= z && z <= z1, `${model.id}: brake glow over a lamp`);
    }
  }
  const tips = (style) =>
    part(createCarMesh(0x3366aa, "ego", style), "brightwork").geometry.userData.parts.exhaust.length;
  assert.deepEqual(["sedan", "sport", "wagon", "suv", "pickup", "compact"].map(tips), [1, 2, 2, 2, 1, 1]);
});

function partIndices(geometry, name) {
  const ranges = geometry.userData.parts[name] ?? [];
  return geometry.index.array.filter((i) => ranges.some(({ start, count }) => i >= start && i < start + count));
}

// Test the actual loft triangles in body space. A whole-car bounding box
// would also contain the air between a rounded panel and loose trim.
function bodyContact(paint, trim) {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const panel = (g, name) => {
    const skin = new THREE.BufferGeometry().setAttribute("position", g.attributes.position);
    skin.setIndex(new THREE.BufferAttribute(partIndices(g, name), 1));
    return new THREE.Mesh(skin, material);
  };
  const meshes = [panel(paint, "body")];
  // Low intakes and the pickup's plate pocket can be backed by the bumper cladding.
  if (trim?.userData.parts.cladding) meshes.push(panel(trim, "cladding"));
  return (origin, direction) => firstHit(meshes, origin, direction)?.point;
}

// The middles of a named part's faces on the right half of the car, each with the way it faces.
function faces(geometry, name) {
  const index = partIndices(geometry, name),
    p = geometry.attributes.position,
    out = [];
  const corner = (i) => new THREE.Vector3().fromBufferAttribute(p, index[i]);
  for (let i = 0; i < index.length; i += 3) {
    const face = new THREE.Triangle(corner(i), corner(i + 1), corner(i + 2));
    const middle = face.getMidpoint(new THREE.Vector3());
    if (middle.z >= 0) out.push({ middle, normal: face.getNormal(new THREE.Vector3()) });
  }
  return out;
}

// Openings and lamp housings are laid on the panel: the paint must never show through one.
function checkOverlays(paint, trim, style, names, maxDepth = 0.06) {
  const contact = bodyContact(paint, trim);
  for (const [name, end] of names) {
    const found = faces(trim, name);
    let samples = 0,
      hits = 0;
    const tip = Math.max(...found.map(({ middle }) => middle.x * end));
    for (const { middle, normal } of found) {
      // (the thin walls round its edge go down to the panel)
      const out = new THREE.Vector3(middle.x - (tip - 0.6) * end, 0, middle.z * 0.6).normalize();
      if (normal.dot(out) < 0.5) continue;
      samples++;
      const from = middle.clone().addScaledVector(normal, 0.2);
      const hit = contact(from.toArray(), normal.clone().negate().toArray());
      if (!hit) continue;
      hits++;
      const depth = hit.distanceTo(from) - 0.2;
      assert.ok(depth > 0 && depth < maxDepth, `${style}: ${name} clearance ${depth} m at ${middle.toArray()}`);
    }
    assert.ok(samples > 0 && hits === samples, `${style}: ${name} hit the body on ${hits}/${samples} outward faces`);
  }
}
const REAR = [
  ["lamp-panel", -1],
  ["plate-pocket", -1],
];
const FRONT = [
  ["headlamp-housing", 1],
  ["intake", 1],
];

test("mirrors join the shoulder and running boards stay between the arches", () => {
  const cars = [
    ...VEHICLE_MODELS.map((m) => createCarMesh(0x3366aa, "ego", m.id)),
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((style) => createCarMesh(0x3366aa, "traffic", style)),
  ];
  for (const car of cars) {
    const { spec, tire, style } = car.userData;
    const paint = part(car, "bodywork").geometry;
    const trim = part(car, "trim-and-interior").geometry;
    checkOverlays(paint, trim, style, [...REAR, ...FRONT]);
    const contact = bodyContact(paint);
    assert.equal(trim.userData.parts["mirror-stem"].length, 2);
    for (const sign of [-1, 1]) {
      const bounds = (g, name) =>
        new THREE.Box3().setFromPoints(
          vertices(g, name)
            .filter((p) => Math.sign(p[2]) === sign)
            .map((p) => new THREE.Vector3(...p)),
        );
      const arm = bounds(trim, "mirror-stem");
      assert.ok(arm.intersectsBox(bounds(paint, "mirror-cap")), style);
      const midway = (arm.min.z + arm.max.z) / 2;
      const inner = vertices(trim, "mirror-stem").filter((p) => Math.sign(p[2]) === sign && sign * (p[2] - midway) < 0);
      // Average the four corners at the inner end of the sloping arm.
      const center = inner
        .reduce((p, v) => p.add(new THREE.Vector3(...v)), new THREE.Vector3())
        .divideScalar(inner.length);
      const hit = contact([center.x, center.y, sign * 2], [0, 0, -sign]);
      assert.ok(hit && sign * (hit.z - center.z) > 0, style);
    }
    if (style === "suv" || style === "pickup") {
      const [back, front] = extent(vertices(trim, "running-board"), 0);
      assert.ok(back > tire + 0.07 && front < spec.wheelbase - tire - 0.07, style);
    }
  }
});

test("six different rear lights leave room for the plate, signals and reversing lenses", () => {
  const contours = new Set();
  for (const { id } of VEHICLE_MODELS) {
    const car = createCarMesh(0x3366aa, "ego", id);
    addHeadlights(car);
    const u = car.userData;
    const z = u.spec.width / 2;
    const lamps = part(car, "rear-lamps").geometry;
    const blade = vertices(lamps, "light-blade"),
      detail = vertices(lamps, "light-return");
    for (const lamp of [blade, detail]) {
      const [left, right] = extent(lamp, 2);
      assert.ok(Math.abs(left + right) < 1e-5, id);
    }
    contours.add(
      JSON.stringify(
        blade.map(([, y, w]) => [Math.round((y - u.windshield.base[1]) * 1000), Math.round((w / z) * 1000)]),
      ),
    );
    const plate = part(car, "touring-plate");
    const [lo, hi] = extent(vertices(part(car, "trim-and-interior").geometry, "plate-pocket"), 1);
    assert.ok(plate.position.y - 0.083 >= lo && plate.position.y + 0.083 <= hi, id);
    const reverseTop = extent(vertices(u.reverse.geometry), 1)[1];
    const housing = extent(vertices(part(car, "trim-and-interior").geometry, "lamp-panel"), 1);
    for (const signal of Object.values(u.blinkers)) {
      const rear = vertices(signal.geometry).filter((p) => p[0] < 0);
      const [bottom, top] = extent(rear, 1);
      assert.ok(bottom > reverseTop && bottom > housing[0] - 0.01 && top < housing[1] + 0.01, id);
    }
    // the running signature glows with the tail lamps; the rest of the lamp is marked for the brakes alone
    const marks = (name) => {
      const uv = lamps.attributes.uv;
      return new Set(
        lamps.userData.parts[name].flatMap(({ start, count }) =>
          Array.from({ length: count }, (_, i) => uv.getY(start + i)),
        ),
      );
    };
    assert.deepEqual([...marks("light-blade")], [0], id);
    assert.deepEqual([...marks("light-return")], [1], id);
  }
  assert.equal(contours.size, 6);
});

test("the driven sedan has distinct running and stop lamps, without a second plate on traffic", () => {
  const car = createCarMesh(0x3366aa, "ego", "sedan");
  addHeadlights(car);
  addHeadlights(car);
  const u = car.userData;
  assert.equal(u.body.children.filter((o) => o.name === "touring-plate").length, 1);
  const traffic = createCarMesh(0x3366aa, "other", 0);
  assert.equal(part(traffic, "touring-plate"), undefined);
  assert.ok(vertices(part(traffic, "trim-and-interior").geometry, "stop-housing").length > 0);
  const pose = { x: 0, y: 0, psi: 0, v: 5 };
  syncCarLights(1, true, "rain");
  syncCar(traffic, pose, 0.1, 0, 1);
  assert.ok(traffic.userData.tail.emissiveIntensity > 0);
  assert.equal(traffic.userData.stop.visible, false, "night running lights leave the centre lamp off");
  syncCar(traffic, { ...pose, v: 4 }, 0.1, 0.1, 1);
  assert.equal(traffic.userData.stop.visible, true);
  syncCar(traffic, { ...pose, ax: 0 }, 0, 0.2, 1, true);
  assert.equal(traffic.userData.stop.visible, false, "seeking back to coasting clears the traffic lamp");
  syncCar(car, pose, 0.1, 0, 1);
  assert.equal(u.stop.material.emissiveIntensity, 0);
  const running = u.tail.emissiveIntensity;
  syncCar(car, { ...pose, v: 4 }, 0.1, 0.1, 1);
  assert.ok(u.stop.material.emissiveIntensity > 1 && u.tail.emissiveIntensity > 2 * running);
  syncCarLights(0, false, "dry");
});

test("tire contact falls under each axle, softens away from it and fades out before the edge", () => {
  for (const model of VEHICLE_MODELS) {
    const { spec, blob } = createCarMesh(0x3366aa, "ego", model.id).userData;
    const { width, height, data } = blob.material.map.image;
    const bounds = new THREE.Box3().setFromBufferAttribute(blob.geometry.attributes.position).translate(blob.position);
    const alpha = (x, z) => {
      const col = Math.floor(((x - bounds.min.x) / (bounds.max.x - bounds.min.x)) * width);
      const row = Math.floor(((z - bounds.min.z) / (bounds.max.z - bounds.min.z)) * height);
      return data[(row * width + col) * 4 + 3];
    };
    for (const axle of [0, spec.wheelbase])
      for (const side of [-1, 1]) {
        const tire = (side * spec.track) / 2;
        assert.ok(alpha(axle, tire) >= 240, model.id);
        assert.ok(alpha(axle, tire) > alpha(axle + 0.6, tire) + 50);
        assert.ok(alpha(axle, side * (bounds.max.z - 0.01)) < 5);
      }
  }
});

test("from the hood camera the hood hides the car's own headlamps", () => {
  for (const model of VEHICLE_MODELS) {
    const car = createCarMesh(0x3366aa, "ego", model.id);
    const eye = car.userData.hoodCamera;
    const body = [new THREE.Mesh(part(car, "bodywork").geometry, new THREE.MeshBasicMaterial())];
    const lens = [
      ...vertices(part(car, "headlamp-lenses").geometry),
      ...vertices(part(car, "daytime-running-lights").geometry),
    ];
    for (const [x, y, z] of lens) {
      const to = new THREE.Vector3(x - eye.x, y - eye.y, z - (eye.z ?? 0));
      const hit = firstHit(body, [eye.x, eye.y, eye.z ?? 0], to.toArray());
      assert.ok(
        hit && hit.distance < to.length() - 0.01,
        `${model.id}: a lamp shows over the hood at ${x}, ${y}, ${z}`,
      );
    }
  }
});

test("every parked style keeps its outline through the shell and silhouette switches", () => {
  for (let style = 0; style < 8; style++) {
    const lod = buildParkedCars([{ id: "p", x: 0, y: 0, psi: 0, color: 0x777777, style }]).children[0];
    const names = ["paint", "glass", "trim"];
    const [full, shell, far] = [lod.full, lod.shell, lod.distant].map((group) =>
      Object.fromEntries(names.map((name, i) => [name, group.children[i].geometry])),
    );
    assert.equal(full.trim.userData.parts.cabin, undefined, "no seats behind opaque windows");
    // The parked shell has coarser, flatter panels under the curved lamps.
    checkOverlays(shell.paint, shell.trim, `parked ${style}`, REAR, 0.14);
    for (const [near, other, level] of [
      [full, shell, "shell"],
      [full, far, "distant"],
    ]) {
      for (const [name, shape, slack] of [
        ["paint", "body", 0.05],
        ["paint", "roof", 0.12],
        ["glass", null, 0.1], // (the full car's glass can reach into its roof)
        // (the cars' faces: lamps, grilles and plates hold their places)
        ["trim", "lamp-panel", 0.03],
        ["trim", "headlamp-housing", 0.03],
        ["trim", "plate-pocket", 0.03],
        ["trim", "light-blade", 0.04],
      ]) {
        // (far off, a rugged car's cladding is painted with its body)
        const all = (car) => [
          ...vertices(car[name], shape),
          ...(shape === "body" ? vertices(car.trim, "cladding") : []),
        ];
        const a = all(near),
          b = all(other);
        for (const axis of [0, 1, 2])
          for (const end of [0, 1]) {
            const delta = Math.abs(extent(a, axis)[end] - extent(b, axis)[end]);
            assert.ok(delta < slack, `${style} ${level} ${shape ?? name} axis ${axis} end ${end} moved ${delta} m`);
          }
      }
      assert.ok(other.paint.index.count < near.paint.index.count / 5);
    }
    assert.ok(far.paint.index.count < shell.paint.index.count * 0.6);
    // The wheels: the tire's face and the rim meet at one edge, so nothing shows between them.
    const wheels = [lod.spokes, lod.plain, lod.discs].map((group) => group.children[0].geometry);
    const look = streetLook("p", style);
    const rolling = wheelShape(look.style, look.rim);
    assert.ok(wheels[0].index.count > rolling.index.count, "the parked wheel includes the caliper");
    assert.equal(wheels[0].groups[0].count, rolling.groups[0].count, "the caliper stays out of the tire group");
    const radii = (g, { start, count }) =>
      Array.from({ length: count }, (_, i) => {
        const k = g.index.getX(start + i),
          p = g.attributes.position;
        return Math.hypot(p.getX(k), p.getY(k));
      });
    const radius = Math.max(...radii(rolling, rolling.groups[0]));
    for (const g of wheels) {
      const [rubber, metal] = g.groups;
      assert.deepEqual([g.groups.length, rubber.materialIndex, metal.materialIndex], [2, 0, 1]);
      assert.equal(rubber.start, 0);
      assert.equal(metal.start, rubber.count);
      assert.equal(metal.start + metal.count, g.index.count);
      const tire = radii(g, rubber),
        opening = Math.min(...tire);
      assert.ok(opening > 0.12, "an open tyre centre");
      assert.ok(Math.abs(Math.max(...radii(g, metal)) - opening) < 0.006, "the tyre and rim meet");
      assert.ok(Math.abs(Math.max(...tire) - radius) < 1e-6);
    }
    assert.ok(wheels[1].index.count < wheels[0].index.count / 3 && wheels[2].index.count < wheels[1].index.count / 2);
    for (const group of [lod.shell, lod.distant])
      for (const mesh of group.children) {
        const { position, normal } = mesh.geometry.attributes;
        assert.ok(position.count > 0 && position.array.every(Number.isFinite));
        if (mesh.castShadow) assert.equal(normal, undefined, "the depth-only proxy has no normals");
        else assert.ok(normal.array.every(Number.isFinite));
      }
  }
});

test("a street car's look and paint come from its id alone, in the shares Canadians drive", () => {
  const ids = Array.from({ length: 4000 }, (_, i) => `car_${i}`);
  const looks = ids.map((id) => streetLook(id));
  assert.deepEqual(
    looks,
    ids.map((id) => streetLook(id)),
  );
  const count = (test) => looks.filter(test).length;
  for (const style of Object.keys(DESIGN_HEIGHT)) assert.ok(count((l) => l.style === style) > 300, style);
  assert.ok(count((l) => l.rim === 1) > 1000 && count((l) => l.rack) > 250);
  assert.equal(
    count((l) => l.rack && ["sedan", "sport", "pickup", "liftback"].includes(l.style)),
    0,
  );
  assert.equal(streetLook("a", 9).style, streetLook("b", 1).style, "a style number wraps round");
  // The palette's earthy colours turn into common ones; every other colour stays as the simulation gave it.
  for (const color of [0xffffff, 0x123456, 0xc0392b]) assert.equal(streetPaint(color, "x"), color);
  const worn = ids.map((id) => streetPaint(0x6b7f5e, id));
  const plain = worn.filter((color) => {
    const { s } = new THREE.Color(color).getHSL({});
    return s < 0.2;
  });
  assert.ok(
    plain.length > worn.length * 0.55 && plain.length < worn.length * 0.85,
    `${plain.length} white, black or grey`,
  );
  assert.ok(!worn.includes(0x6b7f5e));
});

test("about a third of parked cars rest with their front wheels turned to the kerb", () => {
  let turned = 0,
    wrongWay = 0;
  for (let i = 0; i < 600; i++) {
    const curb = i % 2 ? "left" : "right";
    const steer = parkedSteer({ id: `car_${i}`, curb });
    if (steer) turned++;
    if (steer && Math.sign(steer) !== (curb === "left" ? 1 : -1)) wrongWay++;
    assert.equal(parkedSteer({ id: `car_${i}`, curb }), steer, "seeded");
  }
  assert.ok(turned > 140 && turned < 260, `${turned} turned`);
  assert.equal(wrongWay, 0);
  // the instanced front wheels carry the turn; the rear ones do not
  const id = Array.from({ length: 50 }, (_, i) => `car_${i}`).find((n) => parkedSteer({ id: n, curb: "right" }));
  const parked = buildParkedCars([{ id, x: 0, y: 0, psi: 0, color: 0x777777, style: 1, curb: "right" }]);
  const wheels = parked.children[0].spokes.children[0];
  const m = new THREE.Matrix4(),
    q = new THREE.Quaternion();
  const yaw = (i) => {
    wheels.getMatrixAt(i, m);
    m.decompose(new THREE.Vector3(), q, new THREE.Vector3());
    return new THREE.Euler().setFromQuaternion(q, "YXZ").y;
  };
  assert.ok(Math.abs(yaw(0) - parkedSteer({ id, curb: "right" })) < 1e-6);
  assert.ok(Math.abs(yaw(2)) < 1e-6);
});

test("an open door is as tall as its own car's door", () => {
  const door = (style) => createDoorMesh({ id: "d", style, color: 0x777777, curb: "right" });
  const height = (mesh, name) => mesh.getObjectByName(name).geometry.parameters.height;
  const suv = door(3),
    coupe = door(5);
  assert.ok(height(suv, "door-panel") > height(coupe, "door-panel") + 0.05);
  assert.ok(suv.getObjectByName("door-window").position.y > coupe.getObjectByName("door-window").position.y + 0.2);
});

test("the door glass, trim and reflector stay on the moving panel on both kerbs", () => {
  for (const style of [0, 2, 3, 5, 6, 7])
    for (const side of [-1, 1]) {
      const car = {
        id: "door-car",
        style,
        color: 0x8899aa,
        curb: side === -1 ? "right" : "left",
        x: 11,
        y: 6,
        psi: 1.23,
        spec: CAR,
      };
      const door = createDoorMesh(car);
      const { swing, opening } = door.userData;
      const parts = new THREE.Box3().setFromObject(swing);
      for (const axis of ["x", "z"]) {
        const radius = axis === "x" ? 0.55 : 0.06;
        assert.ok(
          Math.abs(parts.min[axis] + radius) < 1e-6 && Math.abs(parts.max[axis] - radius) < 1e-6,
          `style ${style} changes door ${axis} span`,
        );
      }
      const glass = swing.getObjectByName("door-window");
      const pane = vertices(glass.geometry);
      assert.ok(glass.material.transparent);
      assert.ok(
        extent(
          pane.filter((p) => p[1] > 0),
          0,
        )[1] <
          extent(
            pane.filter((p) => p[1] < 0),
            0,
          )[1] -
            0.07,
      );
      assert.ok(
        pane.every(([, y, z]) => y * z * side < 0),
        "the moving glass leans into the cabin",
      );
      const fixed = vertices(opening.geometry);
      const top = extent(fixed, 1)[1],
        header = fixed.filter((p) => p[1] === top);
      assert.ok(
        header.every((p) => side * p[2] < -0.16),
        "the fixed opening follows the roof taper",
      );
      const whole = createCarMesh(car.color, car.id, style);
      const upper = ["windows", "bodywork", "trim-and-interior"].map(
        (name) => new THREE.Mesh(part(whole, name).geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })),
      );
      const y = opening.position.y + top,
        x = opening.position.x + extent(header, 0)[1];
      const pillar = carShapes(whole.userData.style, CAR, {}).door.pillarX(y);
      assert.ok(
        x <= pillar + 0.01 && x >= pillar - 0.08,
        `style ${style} header at ${x} misses the windshield pillar at ${pillar}`,
      );
      const sideRay = new THREE.Raycaster(
        new THREE.Vector3(opening.position.x + extent(header, 0)[0] + 0.07, y, side * 1.5),
        new THREE.Vector3(0, 0, -side),
      );
      const edge = sideRay.intersectObjects(upper)[0]?.point;
      assert.ok(
        edge && header.every((p) => Math.abs(opening.position.z + p[2] - edge.z) < 0.065),
        "opening meets the side glass",
      );
      const lining = swing.getObjectByName("door-lining").geometry;
      const c = lining.attributes.color;
      const cardColor = new THREE.Color(0x222831);
      const inside = vertices(lining).filter((_, i) => Math.abs(c.getX(i) - cardColor.r) < 1e-6);
      assert.ok(inside.length && inside.every((p) => side * p[2] < -0.027), "the top of the door card stays inboard");
      const reflector = vertices(lining).filter((_, i) => c.getX(i) > 3 * c.getY(i));
      assert.ok(reflector.length && reflector.every(([x, _y, z]) => x < -0.3 && side * z < 0));
      const chrome = vertices(lining).filter((_, i) => c.getX(i) > 0.5 && c.getZ(i) > 0.5);
      const handle = chrome.filter(([x]) => x < 0),
        latch = chrome.filter(([x]) => x > 0);
      assert.ok(handle.length && handle.every((p) => side * p[2] > 0), "handle on the outside");
      assert.ok(latch.length && latch.every((p) => side * p[2] < 0), "latch on the inside");
      assert.ok(opening.getObjectByName("door-reveal"));
      const hinge = new THREE.Vector3(2.1, 0, (side * CAR.width) / 2)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), car.psi)
        .add(new THREE.Vector3(car.x, 0, -car.y));
      for (const a of [0, 0.12, Math.PI / 3, 0.4, 0]) {
        const psi = car.psi + side * a;
        cars.syncDoor(door, { owner: car, psi, x: hinge.x - 0.55 * Math.cos(psi), y: -hinge.z - 0.55 * Math.sin(psi) });
        assert.equal(door.visible, a > 0);
        assert.ok(swing.localToWorld(new THREE.Vector3(0.55, 0, 0)).distanceTo(hinge) < 1e-6);
      }
    }
});

test("the driven car's wipers rest in dry weather and sweep in rain and snow", () => {
  const ego = createCarMesh(0x3366aa, "ego", "suv");
  addHeadlights(ego);
  addHeadlights(ego);
  assert.equal(ego.userData.wipers.length, 2, "added once");
  const pose = { x: 0, y: 0, psi: 0, v: 5 };
  const angleAt = (weather, t, wipers = true) => {
    syncCarLights(0, weather !== "dry", weather, wipers);
    syncCar(ego, pose, 1 / 60, t, 0);
    return ego.userData.wipers[0].rotation.y;
  };
  assert.equal(angleAt("dry", 0.4), 0);
  assert.equal(angleAt("fog", 0.4), 0);
  assert.ok(angleAt("rain", 0.65) < -1.4, "the top of the stroke");
  assert.equal(angleAt("rain", 0.65, false), 0, "the cockpit setting parks the exterior blades too");
  assert.ok(Math.abs(angleAt("rain", 1.3)) < 1e-9, "parked again a period later");
  assert.ok(angleAt("snow", 0.95) < -1.4, "snow sweeps more slowly");
  syncCarLights(0, false, "dry");
  const traffic = createCarMesh(0x3366aa, "traffic_1", 2);
  assert.equal(traffic.userData.wipers, undefined, "traffic draws no wipers");
});

test("a bicycle's cranks turn with its rider and its front mudguard steers without rolling", () => {
  let bike,
    fitted = 0;
  for (let i = 0; i < 200; i++) {
    const rider = cars.createBikeMesh(0x2b6cb0, `rider_${i}`);
    if (!part(rider, "mudguards-and-rack")) continue;
    bike ??= rider;
    fitted++;
  }
  assert.ok(fitted > 60 && fitted < 130, `${fitted} of 200`);
  const rotation = (mesh) => mesh.getWorldQuaternion(new THREE.Quaternion());
  const front = bike.userData.wheels[1];
  for (const delta of [0.25, 0.25, -0.15]) {
    const before = front.wheel.rotation.z;
    cars.syncBike(bike, { x: 0, y: 0, psi: 0, v: 5, latAccel: 0, delta }, 0.1);
    assert.notEqual(front.wheel.rotation.z, before);
    assert.equal(front.pivot.rotation.y, delta);
    assert.ok(rotation(part(bike, "front-mudguard")).angleTo(rotation(front.pivot)) < 1e-6);
    assert.ok(rotation(part(bike, "mudguards-and-rack")).angleTo(rotation(bike)) < 1e-6);
  }
  assert.ok(Math.abs(bike.userData.crankset.rotation.z + bike.userData.crank) < 1e-12);
  assert.ok(bike.userData.crank > 0);
});

test("pedestrians: headwear, a child's head, a sway at rest, a run and a fall", () => {
  const looks = Array.from({ length: 400 }, (_, i) => `ped_${i}`);
  const kinds = looks.map(headwearOf);
  assert.ok(kinds.filter((k) => k === "toque").length > 30 && kinds.filter((k) => k === "cap").length > 20);
  const toqued = looks[kinds.indexOf("toque")];
  assert.equal(createPersonMesh(toqued).userData.hat, "toque");
  assert.equal(createPersonMesh(toqued, { worker: true }).userData.hat, null);
  assert.equal(createPersonMesh(toqued, { helmet: true }).userData.hat, null, "no toque under a cyclist's helmet");
  // a child's head is larger for their height than an adult's
  const look = looks.find((l) => !headwearOf(l));
  const headTop = (mesh) => {
    const p = mesh.geometry.attributes.position;
    let top = 0;
    for (let i = 0; i < mesh.userData.ranges.vertices; i++) top = Math.max(top, p.getY(i));
    return top;
  };
  assert.ok(headTop(createPersonMesh(look, { child: true })) > headTop(createPersonMesh(look)) + 0.01);
  const person = createPersonMesh(look);
  const at = { x: 0, y: 0, psi: 0, v: 0, phase: 0, frozen: 0 };
  syncPerson(person, at, camera, false, 1);
  const first = person.userData.body.rotation.x;
  syncPerson(person, at, camera, false, 2.5);
  assert.ok(first !== person.userData.body.rotation.x && Math.abs(first) <= 0.025);
  syncPerson(person, { ...at, v: 1.2, phase: 0.3 }, camera, false, 3);
  const { body, chest, stoop } = person.userData;
  assert.ok(Math.abs(body.rotation.x + chest.rotation.x) < 0.015, "walking, the hips tip and the shoulders stay level");
  assert.ok(Math.abs(body.rotation.z + chest.rotation.z + stoop) < 0.01, "walking upright");
  syncPerson(person, { ...at, v: 4, phase: 0.3 }, camera, false, 3);
  assert.ok(body.rotation.z + chest.rotation.z < -0.15, "running leans in");
  assert.ok(person.userData.arms[0].elbow.rotation.z > 1, "with elbows bent");
  syncPerson(person, { ...at, frozen: 1 }, camera, false, 3);
  assert.ok(person.position.y > 0.08, "a fallen person lies on the road, not half under it");
  syncPerson(person, at, camera, false, 3);
  assert.equal(person.position.y, 0);
});

test("the body's curves pass through their points without overshooting, and the skin follows them", () => {
  const knots = [
    [0, 1],
    [1, 1.2],
    [2, 1.2],
    [3, 0.4],
  ];
  const line = loft.curve(knots);
  for (const [x, y] of knots) assert.ok(Math.abs(line(x) - y) < 1e-9);
  for (let x = -1; x <= 4; x += 0.05) assert.ok(line(x) <= 1.2 + 1e-9 && line(x) >= 0.4 - 1e-9);
  for (const style of Object.keys(DESIGN_HEIGHT)) {
    const d = designFor(style, CAR),
      tub = new loft.Tub(d);
    // place on the skin -> metres and back
    for (const x of [-0.5, 0.6, 1.4, 2.2, 3.1]) {
      const y = (d.sill(x) + d.shoulder(x)) / 2;
      const [px, py, pz] = tub.point(tub.gAt(x, tub.vAt(x, y)), tub.vAt(x, y));
      assert.ok(Math.abs(px - x) < 0.02 && Math.abs(py - y) < 0.02, `${style}: ${px}, ${py} for ${x}, ${y}`);
      assert.ok(Math.abs(pz - tub.sideZ(x, y)) < 0.01 && pz <= CAR.width / 2 + 1e-6, style);
    }
    assert.ok(tub.edgeZ(d.xf - 0.05) < tub.edgeZ(1.4) - 0.05, `${style}: the nose rounds in plan`);
  }
});
