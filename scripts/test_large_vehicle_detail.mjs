// node --experimental-default-type=module scripts/test_large_vehicle_detail.mjs
// What a bus or a truck costs, and that its plainer versions (render/coachwork.js) look like it: the same
// outline from every side, in the same colours, with every lamp, door, blade, ladder and sign where it was.
import { test } from "node:test";
import "./render_actor_test_support.mjs";
import assert from "./safe_assert.mjs";

const THREE = await import("three");
const { createBusMesh } = await import("../static/js/render/bus.js");
const { createStreetcarMesh } = await import("../static/js/render/streetcar.js");
const { createSchoolBusMesh } = await import("../static/js/render/school-bus.js");
const { createEmergencyMesh } = await import("../static/js/render/emergency.js");
const { createPlowMesh } = await import("../static/js/render/snow-plow.js");
const { createTruckMesh } = await import("../static/js/render/collection-truck.js");
const { createVanMesh } = await import("../static/js/render/delivery-van.js");
const { createRoadsideMesh } = await import("../static/js/render/roadside.js");
const { LARGE_DETAIL_M, VehicleDetail } = await import("../static/js/render/coachwork.js");
const { SHADOW_ONLY_LAYER } = await import("../static/js/render/lod.js");

const pose = { id: "v", x: 0, y: 0, psi: 0 };
const EIGHT = {
  bus: () => createBusMesh("b", "14 Downtown"),
  "fire truck": () => createEmergencyMesh("fire_truck"),
  "collection truck": () => createTruckMesh(pose),
  streetcar: () => createStreetcarMesh("t", "504 King"),
  van: () => createVanMesh(pose),
  "school bus": () => createSchoolBusMesh("s"),
  plow: () => createPlowMesh(pose),
  ambulance: () => createEmergencyMesh("ambulance"),
};
const FLEET = { ...EIGHT, "tow truck": () => createRoadsideMesh({ ...pose, kind: "tow_truck", color: 0xffffff }) };

const vehicle = (create) => {
  const mesh = create();
  const draws = { view: 0, shadow: 0 };
  mesh.traverse((o) => {
    if (o.isMesh) draws.view++;
    if (o.isMesh && o.castShadow) draws.shadow++;
  });
  const detail = new VehicleDetail(mesh);
  detail.prepare(true);
  mesh.add(detail);
  mesh.updateMatrixWorld(true);
  return { mesh, detail, draws };
};
const triangles = ({ index, attributes, drawRange }) =>
  Math.min((index ?? attributes.position).count - drawRange.start, drawRange.count) / 3;
const camera = new THREE.PerspectiveCamera();
// (behind its tail, `away` metres from the nearest part of it)
const stand = ({ detail }, away) => {
  camera.position.set(detail.box.min.x - away, 1.5, 0);
  detail.update(camera);
  return detail.level;
};
const sun = (half) => new THREE.OrthographicCamera(-half, half, half, -half);
// What a vehicle draws in one frame: in view, and in a shadow map this wide.
const inView = ({ mesh }) => {
  const cost = { triangles: 0, draws: 0 };
  mesh.traverse((o) => {
    if (!o.isMesh || !o.layers.test(camera.layers)) return;
    cost.triangles += triangles(o.geometry);
    cost.draws++;
  });
  return cost;
};
const inShadow = ({ mesh }, half) => {
  const cost = { triangles: 0, draws: 0 };
  mesh.traverse((o) => {
    if (!o.isMesh || !o.castShadow) return;
    o.onBeforeShadow(null, o, camera, sun(half), o.geometry, o.material);
    cost.triangles += triangles(o.geometry);
    cost.draws++;
  });
  return cost;
};

// (first, as every kind is built once)
test("the plainer versions of a kind are built one a frame, once its first has been drawn whole", () => {
  const street = new THREE.Group();
  const details = Object.values(FLEET).map((create) => {
    const mesh = create(),
      detail = new VehicleDetail(mesh);
    mesh.add(detail);
    street.add(mesh);
    return detail;
  });
  const models = new Set(details.flatMap(({ parts }) => parts.map(({ mesh }) => mesh.geometry.userData.plainer)));
  const left = () => [...models].reduce((n, { build, lists }) => n + (build ? 3 - lists.length : 0), 0);
  const frame = () => {
    const before = left();
    for (const detail of details) detail.update(camera);
    return before - left();
  };
  camera.position.set(500, 1.5, 0);
  assert.equal(left(), 2 * models.size, "none with the vehicle");
  assert.equal(frame(), 0, "nor in its first frame");
  assert.ok(details.every(({ level, ready }) => level === 0 && !ready));
  // (one that leaves half way lets the next have its turn)
  frame();
  street.remove(details[0].parent);
  details.shift();
  let frames = 0;
  for (; details.some(({ ready }) => !ready) && frames < 200; frames++) assert.ok(frame() <= 1, "one a frame");
  assert.ok(frames < 200 && details.every(({ level }) => level === 2), `all of them, in ${frames} frames`);
});

test("eight large vehicles along a street cost at most 30,000 triangles, on every preset", () => {
  let sum = 0;
  for (const [i, create] of Object.values(EIGHT).entries()) {
    const one = vehicle(create),
      away = 12 + 8 * i;
    stand(one, away);
    sum += inView(one).triangles;
    if (away < 40) sum += inShadow(one, 18).triangles; // (as far as the closest map reaches)
    sum += inShadow(one, 50).triangles + inShadow(one, 130).triangles;
  }
  console.log(`eight large vehicles: ${sum} triangles`);
  assert.ok(sum <= 30_000, `${sum} triangles`);
});

test("a large vehicle keeps all its detail close by, changes past the same distance either way, and adds no draw", () => {
  const [[backTo0, to1], [backTo1, to2]] = LARGE_DETAIL_M;
  for (const [name, create] of Object.entries(FLEET)) {
    const one = vehicle(create);
    const own = create();
    const full = inView({ mesh: own }).triangles;
    assert.equal(stand(one, 3), 0);
    assert.equal(inView(one).triangles, full, `${name}: whole up close`);
    assert.equal(stand(one, to1 - 0.1), 0, `${name}: whole up to ${to1} m`);
    const levels = [to1 + 0.1, backTo0 + 0.1, to2 + 0.1, backTo1 + 0.1, backTo0 - 0.1].map((m) => stand(one, m));
    assert.deepEqual(levels, [1, 1, 2, 2, 0], `${name}: no flicker at a switch`);
    for (const [level, away] of [0, to1 + 1, to2 + 1].entries()) {
      stand(one, away);
      const view = inView(one);
      assert.equal(view.draws, one.draws.view, `${name}: as many draws at level ${level}`);
      assert.ok(level === 0 || view.triangles < full * [1, 0.62, 0.36][level], `${name}: ${view.triangles} of ${full}`);
      for (const half of [18, 50, 130]) assert.equal(inShadow(one, half).draws, 1, `${name}: one draw for its shadow`);
    }
    camera.position.set(500, 1.5, 0);
    one.detail.update(camera, true);
    assert.equal(one.detail.level, 0, `${name}: whole in a photo`);
  }
});

// A flat picture of a vehicle from one side, a pixel every `CELL` metres: what part shows at each, and its colour.
const CELL = 0.03;
const SIDES = {
  right: [1, 0, 0, 1],
  left: [-1, 0, 0, -1],
  front: [0, -1, 1, 0],
  rear: [0, 1, -1, 0],
};
function picture(mesh, box, [ux, uz, wx, wz], only = null) {
  const reach = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z) + 0.6;
  const wide = Math.ceil((2 * reach) / CELL),
    tall = Math.ceil((box.max.y + 0.6) / CELL);
  const depth = new Float32Array(wide * tall).fill(-Infinity),
    part = new Int16Array(wide * tall).fill(-1),
    color = new Float32Array(wide * tall * 3);
  const names = [],
    tint = new THREE.Color();
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  mesh.traverse((o) => {
    // (not its glow on the road, nor its soft shadow)
    if (!o.isMesh || !o.layers.test(camera.layers) || o.material.transparent || (only && !only(o))) return;
    for (let up = o; up; up = up.parent) if (!up.visible) return;
    const { index, attributes } = o.geometry;
    const name = o.name || "wheel";
    if (!names.includes(name)) names.push(name);
    const id = names.indexOf(name),
      painted = o.material.vertexColors ? attributes.color : null;
    const count = (index ?? attributes.position).count;
    for (let i = 0; i < count; i += 3) {
      const corners = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k));
      const [p, q, r] = [a, b, c].map((v, k) => {
        v.fromBufferAttribute(attributes.position, corners[k]).applyMatrix4(o.matrixWorld);
        return [(v.x * ux + v.z * uz + reach) / CELL, tall - v.y / CELL, v.x * wx + v.z * wz];
      });
      const area = (q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]);
      if (Math.abs(area) < 1e-9 || (area > 0 && o.material.side !== THREE.DoubleSide)) continue;
      if (painted) tint.fromBufferAttribute(painted, corners[0]);
      else tint.set(o.material.color ?? 0x808080); // (a sign, painted by its texture)
      const [x0, x1, y0, y1] = [0, 1].flatMap((k) => [
        Math.max(0, Math.floor(Math.min(p[k], q[k], r[k]))),
        Math.min((k ? tall : wide) - 1, Math.ceil(Math.max(p[k], q[k], r[k]))),
      ]);
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const [px, py] = [x + 0.5, y + 0.5];
          const u = ((q[0] - px) * (r[1] - py) - (r[0] - px) * (q[1] - py)) / area,
            v = ((r[0] - px) * (p[1] - py) - (p[0] - px) * (r[1] - py)) / area;
          if (u < 0 || v < 0 || u + v > 1) continue;
          const z = u * p[2] + v * q[2] + (1 - u - v) * r[2],
            at = y * wide + x;
          if (z <= depth[at]) continue;
          depth[at] = z;
          part[at] = id;
          color.set([tint.r, tint.g, tint.b], at * 3);
        }
    }
  });
  const areas = new Map(names.map((name) => [name, 0]));
  for (const id of part) if (id >= 0) areas.set(names[id], areas.get(names[id]) + 1);
  return { part, color, areas };
}

test("from every side a plainer version keeps its outline, its colours and each of its parts", () => {
  for (const [name, create] of Object.entries(FLEET)) {
    const { mesh, detail } = vehicle(create);
    for (const [side, axes] of Object.entries(SIDES)) {
      const [own, ...others] = [0, 1, 2].map((level) => {
        for (const { mesh: part, versions } of detail.parts) part.geometry = versions[level];
        return picture(mesh, detail.box, axes);
      });
      const filled = own.part.reduce((n, id) => n + (id >= 0), 0);
      for (const [i, other] of others.entries()) {
        let outline = 0,
          repainted = 0;
        for (let k = 0; k < own.part.length; k++) {
          const [here, there] = [own.part[k] >= 0, other.part[k] >= 0];
          if (here !== there) outline++;
          else if (here && [0, 1, 2].some((c) => Math.abs(own.color[k * 3 + c] - other.color[k * 3 + c]) > 0.15))
            repainted++;
        }
        const what = `${name} from the ${side}, version ${i + 1}`;
        if (process.env.SHOW) console.log(what, outline / filled, repainted / filled);
        assert.ok(outline / filled < [0.014, 0.024][i], `${what}: ${outline} of ${filled} cells off its outline`);
        assert.ok(repainted / filled < [0.036, 0.055][i], `${what}: ${repainted} of ${filled} cells another colour`);
        for (const [part, area] of own.areas) {
          if (area < 9) continue; // (a corner of it past something else)
          const kept = other.areas.get(part) ?? 0;
          assert.ok(kept > area * 0.6 - 4 && kept < area * 1.6 + 12, `${what}: ${part}, ${kept} cells of ${area}`);
        }
      }
    }
  }
});

test("a plainer body keeps its wheel arches open", () => {
  const paint = (o) => o.name === "bodywork";
  for (const [name, create] of Object.entries(FLEET)) {
    const { mesh, detail } = vehicle(create);
    const [own, ...others] = [0, 1, 2].map((level) => {
      for (const { mesh: part, versions } of detail.parts) part.geometry = versions[level];
      return picture(mesh, detail.box, SIDES.right, paint);
    });
    const { radius } = mesh.userData.wheels?.[0]?.wheel.geometry.userData.round ?? { radius: 0.3 };
    for (const [i, other] of others.entries()) {
      const closed = other.part.reduce((n, id, k) => n + (id >= 0 && own.part[k] < 0), 0);
      if (process.env.SHOW) console.log(name, "arches", i + 1, closed * CELL ** 2);
      assert.ok(closed * CELL ** 2 < [0.01, 0.036][i] * radius * 4, `${name}, version ${i + 1}: ${closed} cells`);
    }
  }
});

test("a large vehicle's one shadow is the shadow of its body and wheels", () => {
  for (const [name, create] of Object.entries(FLEET)) {
    const own = create();
    const casts = new Set();
    own.traverse((o) => o.isMesh && o.castShadow && !o.geometry.userData.bars && casts.add(o.uuid));
    own.updateMatrixWorld(true);
    const { mesh, detail } = vehicle(create);
    const shape = detail.shadow;
    assert.equal(shape.layers.mask, 1 << SHADOW_ONLY_LAYER, `${name}: no camera sees it`);
    shape.layers.enable(0); // (so the picture does)
    for (const axes of [SIDES.right, SIDES.front]) {
      const real = picture(own, detail.box, axes, (o) => casts.has(o.uuid)); // (but for thin bars)
      const whole = picture(own, detail.box, axes);
      const filled = real.part.reduce((n, id) => n + (id >= 0), 0);
      for (const [half, slack] of [
        [18, 0.045],
        [130, 0.06], // (a few long boxes, for texels of 5 cm and more)
      ]) {
        shape.onBeforeShadow(null, shape, camera, sun(half), shape.geometry);
        const { start, count } = shape.geometry.drawRange;
        const drawn = new THREE.BufferGeometry();
        const { array } = shape.geometry.attributes.position;
        drawn.setAttribute("position", new THREE.BufferAttribute(array.slice(start * 3, (start + count) * 3), 3));
        const stand = new THREE.Mesh(drawn, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
        shape.add(stand);
        mesh.updateMatrixWorld(true);
        const cast = picture(mesh, detail.box, axes, (o) => o === stand);
        shape.remove(stand);
        let off = 0;
        // (it may fill a gap that a part without a shadow of its own stands in)
        for (let k = 0; k < real.part.length; k++) {
          const lit = cast.part[k] < 0;
          if (lit ? real.part[k] >= 0 : whole.part[k] < 0) off++;
        }
        if (process.env.SHOW) console.log(name, half, off / filled);
        assert.ok(off / filled < slack, `${name}: ${off} of ${filled} cells off its shadow in a ${half} m map`);
      }
    }
  }
});
