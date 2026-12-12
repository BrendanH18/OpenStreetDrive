// node --experimental-default-type=module scripts/test_500_render-actors_bodies.mjs
// Lofted car bodies and their trim, the driven car's wipers, bicycles and pedestrians (render-only).
import assert from "node:assert/strict";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const cars = await import("../static/js/render/cars.js");
const loft = await import("../static/js/render/car-loft.js");
const { createPersonMesh, syncPerson, headwearOf } = await import("../static/js/render/people.js");
const { VEHICLE_MODELS } = await import("../static/js/sim/vehicle-models.js");
const { CAR } = await import("../static/js/sim/vehicle.js");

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
const extent = (points, axis) => [Math.min(...points.map((p) => p[axis])), Math.max(...points.map((p) => p[axis]))];
const part = (mesh, name) => mesh.getObjectByName(name);
// The widest the body is in a slice of x.
function halfWidthNear(points, x, slack = 0.03) {
  return Math.max(...points.filter((p) => Math.abs(p[0] - x) < slack).map((p) => Math.abs(p[2])));
}

test("every garage body is lofted within its model's length, width and height", () => {
  for (const model of VEHICLE_MODELS) {
    const car = createCarMesh(0x3366aa, "ego", model.id);
    const { spec, height } = car.userData;
    const body = vertices(part(car, "bodywork").geometry);
    assert.equal(
      body.every((p) => p.every(Number.isFinite)),
      true,
      `${model.id}: finite`,
    );
    const [x0, x1] = extent(body, 0),
      [, y1] = extent(body, 1),
      [z0, z1] = extent(body, 2);
    assert.ok(x0 > -spec.rearOverhang - 0.25 && x1 < spec.length - spec.rearOverhang + 0.05, `${model.id}: length`);
    assert.ok(z1 <= spec.width / 2 + 0.2 && z0 >= -spec.width / 2 - 0.2, `${model.id}: width (mirrors included)`);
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
  for (const end of [tip - 0.02, tail + 0.02]) {
    const width = halfWidthNear(body, end, 0.02);
    assert.ok(width < middle - 0.04, `${width} at ${end} against ${middle}`);
  }
  // across the hood, the centre stands higher than the shoulders
  const hood = body.filter((p) => Math.abs(p[0] - (nose - 0.6)) < 0.04);
  const top = (inner) =>
    Math.max(...hood.filter((p) => (inner ? Math.abs(p[2]) < 0.1 : Math.abs(p[2]) > 0.55)).map((p) => p[1]));
  assert.ok(top(true) > top(false) + 0.01);
});

test("the greenhouse wraps: windshield and rear glass curve across the car", () => {
  for (const name of ["sedan", "suv"]) {
    const car = createCarMesh(0x3366aa, "ego", name);
    const glass = vertices(part(car, "windows").geometry);
    const st = car.userData;
    const x = st.windshield.base[0] - 0.25; // part way up the windshield
    const slice = glass.filter((p) => Math.abs(p[0] - x) < 0.04);
    const centre = Math.max(...slice.filter((p) => Math.abs(p[2]) < 0.1).map((p) => p[1]));
    const edge = Math.max(...slice.filter((p) => Math.abs(p[2]) > 0.45).map((p) => p[1]));
    assert.ok(centre > edge, `${name}: crowned windshield`);
  }
});

test("the painted roof lies just over the glass and the pillars on it", () => {
  const car = createCarMesh(0x3366aa, "ego", "wagon");
  const paint = part(car, "bodywork").geometry,
    glass = vertices(part(car, "windows").geometry);
  const roof = vertices(paint, "roof");
  assert.ok(roof.length > 100);
  const glassTop = extent(glass, 1)[1];
  const [low, high] = extent(roof, 1);
  assert.ok(high > glassTop && high < glassTop + 0.02, "the roof skin is a few millimetres proud of the glass");
  assert.ok(low > car.userData.windshield.base[1] + 0.2, "and covers only the top of the greenhouse");
  const bPillar = vertices(part(car, "trim-and-interior").geometry, "b-pillar");
  const glassAtPillar = halfWidthNear(glass, extent(bPillar, 0)[0] + 0.02, 0.05);
  assert.ok(Math.abs(extent(bPillar, 2)[1] - glassAtPillar) < 0.06, "the B-pillar sits on the side glass");
});

test("trunk recess, diffuser, intake, arch liners and shut lines are where they belong", () => {
  const sedan = createCarMesh(0x3366aa, "ego", "sedan");
  const coupe = createCarMesh(0x3366aa, "ego", "sport");
  const wagon = createCarMesh(0x3366aa, "ego", "wagon");
  const trim = (car) => part(car, "trim-and-interior").geometry;
  const { spec } = sedan.userData;
  assert.ok(vertices(trim(sedan), "trunk-lid").length > 0);
  assert.equal(vertices(trim(wagon), "trunk-lid").length, 0, "a wagon has a tailgate, not a trunk lid");
  // the sedan's lid sits lower at its centre than the fenders either side of it
  const deck = vertices(part(sedan, "bodywork").geometry, "body").filter(
    (p) => Math.abs(p[0] - (-spec.rearOverhang + 0.3)) < 0.05,
  );
  const crown = (inner) =>
    Math.max(...deck.filter((p) => (inner ? Math.abs(p[2]) < 0.1 : Math.abs(p[2]) > 0.6)).map((p) => p[1]));
  assert.ok(crown(true) < crown(false), "the trunk lid is recessed");
  const strakes = (car) => trim(car).userData.parts["diffuser-strake"].length;
  assert.equal(strakes(coupe), 4);
  assert.equal(strakes(sedan), 2);
  assert.ok(extent(vertices(trim(sedan), "diffuser"), 0)[1] < -spec.rearOverhang + 0.6);
  assert.ok(extent(vertices(trim(sedan), "intake"), 0)[0] > spec.length - spec.rearOverhang - 0.1);
  assert.equal(trim(coupe).userData.parts.splitter.length, 1);
  assert.equal(trim(sedan).userData.parts.splitter, undefined);
  assert.equal(trim(sedan).userData.parts["arch-liner"].length, 4);
  // each liner stays within its wheel arch, inside the body side
  const liners = vertices(trim(sedan), "arch-liner");
  assert.ok(extent(liners, 1)[0] >= sedan.userData.tire - 0.01 && extent(liners, 2)[1] < spec.width / 2);
  // a sedan has front and rear door shut lines (three uprights and a sill line a side); a coupe one door
  assert.equal(trim(sedan).userData.parts["shut-line"].length, 8);
  assert.equal(trim(coupe).userData.parts["shut-line"].length, 6);
});

test("trim follows the leaning panel instead of floating off it", () => {
  const car = createCarMesh(0x3366aa, "ego", "sedan");
  const body = vertices(part(car, "bodywork").geometry, "body");
  for (const name of ["door-handle", "belt-crease"]) {
    const pieces = vertices(part(car, "brightwork").geometry, name).filter((p) => p[2] > 0);
    const [x0, x1] = extent(pieces, 0),
      y = (extent(pieces, 1)[0] + extent(pieces, 1)[1]) / 2;
    const x = (x0 + x1) / 2;
    const side = Math.max(
      ...body.filter((p) => Math.abs(p[0] - x) < 0.05 && Math.abs(p[1] - y) < 0.1).map((p) => p[2]),
    );
    assert.ok(Math.abs(extent(pieces, 2)[1] - side) < 0.03, `${name} sits on the panel`);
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
    const cabin = [part(car, "bodywork"), part(car, "windows")];
    const ray = new THREE.Raycaster();
    ray.ray.direction.set(0, -1, 0);
    const point = new THREE.Vector3();
    for (const turn of [0, -0.48, 0.48]) {
      driver.userData.neck.rotation.y = turn;
      car.updateMatrixWorld(true);
      const neck = driver.userData.neck.getWorldPosition(new THREE.Vector3());
      let high = -Infinity;
      const crown = [];
      for (let index = 0; index < driver.geometry.drawRange.count; index++) {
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
        assert.ok(hit && hit.point.y - p.y > 0.02, `${id}: head at ${p.y} under ${hit?.point.y}`);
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
    assert.ok(chmsl.length > 0);
    assert.ok(extent(chmsl, 1)[0] > u.windshield.base[1] - 0.05, `${model.id}: high-mounted`);
    const repeater = vertices(u.blinkers.left.geometry, "side-repeater");
    assert.ok(extent(repeater, 2)[1] < -u.spec.width / 2, `${model.id}: repeater outboard on the left mirror`);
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

// Test the actual loft triangles in body space. A whole-car bounding box
// would also contain the air between a rounded panel and loose trim.
function bodyContact(paint) {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(paint, material);
  const { body, "load-bed": bed = [] } = paint.userData.parts;
  const surfaces = [...body, ...bed];
  return (origin, direction) => {
    const hits = new THREE.Raycaster(new THREE.Vector3(...origin), new THREE.Vector3(...direction)).intersectObject(
      mesh,
    );
    return hits.find((h) => surfaces.some(({ start, count }) => h.face.a >= start && h.face.a < start + count))?.point;
  };
}

function checkPocketDepth(paint, trim, style) {
  const contact = bodyContact(paint);
  for (const label of ["lamp-panel", "plate-pocket", "valance"]) {
    const points = vertices(trim, label);
    const [back, front] = extent(points, 0);
    // The lower lip projects below the body. Test its attachment above
    // the sill at the same lateral station as each point on that lip.
    const low = extent(points, 1)[0];
    const corners = new Map(points.filter(([x, , z]) => x === back && z > 0).map((p) => [p.join(","), p]));
    assert.ok(corners.size >= 2, label);
    for (const [, height, z] of corners.values()) {
      const y = label === "valance" ? Math.max(height, low + 0.04) : height;
      const hit = contact([back - 0.01, y, z], [1, 0, 0]);
      assert.ok(
        hit && hit.x > back + 0.001 && hit.x <= front,
        `${style} ${label} y=${y.toFixed(3)} z=${z.toFixed(3)} ends at x=${front.toFixed(3)}, body at ${hit?.x.toFixed(3)}`,
      );
    }
  }
}

test("mirrors join the shoulder and running boards stay between the arches", () => {
  const cars = [
    ...VEHICLE_MODELS.map((m) => createCarMesh(0x3366aa, "ego", m.id)),
    ...[0, 2, 3, 5, 6, 7].map((style) => createCarMesh(0x3366aa, "traffic", style)),
  ];
  for (const car of cars) {
    const { spec, tire, style } = car.userData;
    const paint = part(car, "bodywork").geometry;
    const trim = part(car, "trim-and-interior").geometry;
    checkPocketDepth(paint, trim, style);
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
    assert.equal(lamps.userData.parts["light-blade"].length, 2);
    assert.equal(lamps.userData.parts["light-return"].length, 2);
    contours.add(
      JSON.stringify(
        blade.map(([, y, w]) => [Math.round((y - u.windshield.base[1]) * 1000), Math.round((w / z) * 1000)]),
      ),
    );
    const plate = part(car, "touring-plate");
    const [lo, hi] = extent(vertices(part(car, "trim-and-interior").geometry, "plate-pocket"), 1);
    assert.ok(plate.position.y - 0.083 >= lo && plate.position.y + 0.083 <= hi, id);
    const lampBottom = extent([...blade, ...detail], 1)[0];
    const reverseTop = extent(vertices(u.reverse.geometry), 1)[1];
    for (const signal of Object.values(u.blinkers)) {
      const rear = vertices(signal.geometry).filter((p) => p[0] < 0);
      const [bottom, top] = extent(rear, 1);
      assert.ok(bottom > reverseTop && top < lampBottom, id);
    }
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
  const lamps = part(car, "rear-lamps").geometry.userData.parts;
  assert.equal(lamps["light-blade"].length, 2);
  assert.equal(lamps["light-return"].length, 2);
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
    const { hoodCamera: eye, headlampPosition: lamp } = car.userData;
    const lens = [
      ...vertices(part(car, "headlamp-lenses").geometry),
      ...vertices(part(car, "daytime-running-lights").geometry),
    ];
    const top = extent(lens, 1)[1];
    const body = vertices(part(car, "bodywork").geometry, "body");
    // the hood's height over the lamp at x: its top edge, interpolated across to the lamp's z
    const hoodAt = (x) => {
      const slice = body.filter((p) => Math.abs(p[0] - x) < 1e-4 && p[2] >= 0);
      const mid = (extent(slice, 1)[0] + extent(slice, 1)[1]) / 2;
      const topEdge = slice.filter((p) => p[1] > mid).sort((a, b) => a[2] - b[2]);
      for (let i = 0; i + 1 < topEdge.length; i++) {
        const [, y0, z0] = topEdge[i],
          [, y1, z1] = topEdge[i + 1];
        if (z0 <= lamp.z && lamp.z <= z1 && z1 > z0) return y0 + ((lamp.z - z0) / (z1 - z0)) * (y1 - y0);
      }
      return -Infinity;
    };
    // somewhere between the eye and the lens, the hood stands above the line of sight
    const stations = [...new Set(body.map((p) => p[0]))].filter((x) => x > eye.x && x < lamp.x - 0.04);
    const hidden = stations.some((x) => hoodAt(x) > eye.y + ((top - eye.y) * (x - eye.x)) / (lamp.x - eye.x));
    assert.ok(hidden, `${model.id}: lamps hidden under the hood`);
  }
});

test("every parked style keeps its outline through the shell and silhouette switches", () => {
  for (let style = 0; style < 8; style++) {
    const lod = buildParkedCars([{ id: "p", x: 0, y: 0, psi: 0, color: 0x777777, style }]).children[0];
    const [full, shell, far] = [lod.full, lod.shell, lod.distant].map((group) => group.children);
    assert.equal(full[2].geometry.userData.parts.cabin, undefined, "no seats behind opaque windows");
    checkPocketDepth(shell[0].geometry, shell[2].geometry, `parked ${style}`);
    assert.deepEqual(vertices(shell[0].geometry, "mirror-cap"), vertices(full[0].geometry, "mirror-cap"));
    assert.ok(vertices(shell[0].geometry, "window-frame").length);
    assert.deepEqual(vertices(shell[0].geometry, "window-frame"), vertices(full[0].geometry, "window-frame"));
    for (const name of ["body-edge", "mirror-stem", "b-pillar"])
      assert.deepEqual(vertices(shell[2].geometry, name), vertices(full[2].geometry, name));
    assert.deepEqual(extent(vertices(shell[0].geometry), 2), extent(vertices(full[0].geometry), 2));
    for (const [name, near, other] of [
      ["light-blade", full[6], shell[5]],
      ["light-return", full[6], shell[5]],
      ...["lamp-panel", "plate-pocket", "valance"].map((name) => [name, full[2], shell[2]]),
    ]) {
      // Dropping the side walls must leave the complete outward face at the same depth.
      const face = (mesh) => {
        const points = vertices(mesh.geometry, name);
        assert.ok(points.length, name);
        const [back] = extent(points, 0);
        return new Set(points.filter(([x]) => x === back).map((p) => p.join(",")));
      };
      assert.deepEqual(face(near), face(other), `${style}: ${name}`);
      if (near === full[2]) {
        const minimum = extent(vertices(near.geometry, name), 0)[0];
        const points = vertices(far[2].geometry, name);
        assert.ok(points.length > 0 && points.every(([x]) => Math.abs(x - minimum) < 1e-5), `distant ${name} moved`);
        for (const axis of [1, 2]) assert.deepEqual(extent(points, axis), extent(vertices(near.geometry, name), axis));
      }
    }
    const wheel = lod.plain.children[0].geometry;
    const disc = lod.discs.children[0].geometry;
    for (const g of [wheel, disc]) {
      const [tire, rim] = g.groups;
      const p = g.attributes.position;
      const radii = ({ start, count }) =>
        Array.from({ length: count }, (_, i) => Math.hypot(p.getX(i + start), p.getY(i + start)));
      const isBacking = (i) => Math.abs(p.getZ(i)) < 0.08;
      const opening = Math.min(...radii(tire).filter((_, i) => !isBacking(tire.start + i)));
      if (g === wheel) {
        const backing = radii(tire).filter((_, i) => isBacking(tire.start + i));
        const brake = radii(rim).filter((_, i) => isBacking(rim.start + i));
        assert.ok(
          Math.abs(Math.max(...backing) - opening) < 1e-6 && Math.abs(Math.min(...backing) - Math.max(...brake)) < 1e-6,
          "no see-through gap around the disc",
        );
      }
      assert.ok(opening > 0.12, "open tyre centre");
      assert.ok(Math.abs(Math.max(...radii(rim)) - opening) < 1e-6, "the tyre and rim meet without overlapping caps");
    }
    const depths = (g) =>
      new Set(
        Array.from({ length: g.groups[1].count }, (_, i) =>
          Math.round(1000 * g.attributes.position.getZ(g.groups[1].start + i)),
        ),
      );
    assert.deepEqual(depths(disc), new Set([120, -120]));
    for (const z of [50, 97, 115, 120, 121]) for (const side of [-1, 1]) assert.ok(depths(wheel).has(side * z));
    assert.ok(disc.attributes.position.count < wheel.attributes.position.count / 2);
    for (const meshes of [shell, far]) {
      for (const mesh of meshes) {
        const { position, normal } = mesh.geometry.attributes;
        assert.ok(position.count > 0 && position.array.every(Number.isFinite));
        if (mesh.castShadow) assert.equal(normal, undefined, "the depth-only proxy has no normals");
        else assert.ok(normal.array.every(Number.isFinite));
      }
      for (const [part, shape] of [
        [0, "body"],
        [0, "roof"],
        [1, null],
      ]) {
        const a = vertices(full[part].geometry, shape),
          b = vertices(meshes[part].geometry, shape);
        for (const axis of [0, 1, 2])
          for (const end of [0, 1]) {
            const delta = Math.abs(extent(a, axis)[end] - extent(b, axis)[end]);
            assert.ok(
              delta < (shape === "roof" ? 0.12 : 0.05),
              `${style} ${shape ?? "glass"} axis ${axis} end ${end} changed by ${delta} m`,
            );
          }
      }
      const wheels = meshes === shell ? lod.plain : lod.discs;
      assert.equal(wheels.children.at(-1).instanceMatrix.count, 4);
      assert.ok(meshes[0].geometry.index.count < full[0].geometry.index.count / 5);
    }
    assert.ok(far[0].geometry.index.count < shell[0].geometry.index.count * 0.6);
  }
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
      const windows = part(createCarMesh(car.color, car.id, style), "windows");
      const windshield = new THREE.Mesh(windows.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      const y = opening.position.y + top,
        x = opening.position.x + extent(header, 0)[1];
      const frontRay = new THREE.Raycaster(new THREE.Vector3(4, y, side * 0.5), new THREE.Vector3(-1, 0, 0));
      const front = frontRay.intersectObject(windshield)[0]?.point;
      assert.ok(
        front && x <= front.x + 0.015 && x >= front.x - 0.13,
        `style ${style} header at ${x} misses the glass at ${front?.x}`,
      );
      const sideRay = new THREE.Raycaster(
        new THREE.Vector3(opening.position.x + extent(header, 0)[0] + 0.07, y, side * 1.5),
        new THREE.Vector3(0, 0, -side),
      );
      const edge = sideRay.intersectObject(windshield)[0]?.point;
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

test("a bicycle's cranks turn with its rider and some bicycles carry mudguards", () => {
  const bike = cars.createBikeMesh(0x2b6cb0, "rider_1");
  cars.syncBike(bike, { x: 0, y: 0, psi: 0, v: 5, latAccel: 0 }, 0.1);
  assert.ok(Math.abs(bike.userData.crankset.rotation.z + bike.userData.crank) < 1e-12);
  assert.ok(bike.userData.crank > 0);
  let fitted = 0;
  for (let i = 0; i < 200; i++)
    if (cars.createBikeMesh(0x2b6cb0, `rider_${i}`).getObjectByName("mudguards-and-rack")) fitted++;
  assert.ok(fitted > 60 && fitted < 130, `${fitted} of 200`);
});

test("pedestrians: headwear, a child's head, a sway at rest, a run and a fall", () => {
  const looks = Array.from({ length: 400 }, (_, i) => `ped_${i}`);
  const kinds = looks.map(headwearOf);
  assert.ok(kinds.filter((k) => k === "toque").length > 30 && kinds.filter((k) => k === "cap").length > 20);
  const toqued = looks[kinds.indexOf("toque")];
  const count = (mesh) => mesh.userData.umbrellaStart;
  assert.ok(count(createPersonMesh(toqued)) > count(createPersonMesh(toqued, { worker: true })));
  assert.equal(createPersonMesh(toqued, { helmet: true }).userData.hat, null, "no toque under a cyclist's helmet");
  // a child's head is larger for their height than an adult's
  const look = looks.find((l) => !headwearOf(l));
  const headTop = (mesh) => {
    const p = mesh.geometry.attributes.position;
    let top = 0;
    for (let i = 0; i < mesh.userData.umbrellaStart; i++) top = Math.max(top, p.getY(i));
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
  assert.equal(person.userData.body.rotation.x, 0, "walking, no sway");
  assert.equal(person.userData.body.rotation.z, 0, "walking upright");
  syncPerson(person, { ...at, v: 4, phase: 0.3 }, camera, false, 3);
  assert.ok(person.userData.body.rotation.z < -0.15, "running leans in");
  assert.ok(person.userData.arms[0].elbow.rotation.z > 1, "with elbows bent");
  syncPerson(person, { ...at, frozen: 1 }, camera, false, 3);
  assert.ok(person.position.y > 0.08, "a fallen person lies on the road, not half under it");
  syncPerson(person, at, camera, false, 3);
  assert.equal(person.position.y, 0);
});

test("loft helpers: spans, rows and section rings are consistent", () => {
  const square = [
    [0, 0],
    [2, 0],
    [2, 1],
    [0, 1],
  ];
  assert.deepEqual(loft.outlineSpan(square, 1), [0, 1]);
  assert.equal(loft.outlineSpan(square, 3), null);
  assert.deepEqual(loft.outlineRow(square, 0.5), [0, 2]);
  const ring = loft.sectionRing(0.3, 1.0, 0.9, { crown: 0.03, tumble: 0.07, top: 1.4 });
  assert.equal(ring.length, loft.sectionRing(0.5, 0.6, 0.4).length, "every section has the same points");
  assert.ok(loft.ringSideZ(ring, 0.6) > loft.ringSideZ(ring, 0.95), "the side leans in toward the top");
  assert.ok(loft.planHalfWidth(0, 1, 0, 4, 0.1) < loft.planHalfWidth(2, 1, 0, 4, 0.1));
  assert.equal(loft.planHalfWidth(2, 1, 0, 4, 0.1), 1);
  assert.equal(CAR.width, 1.9);
});
