// Low's cheaper distance (render/far-detail.js): what it may change, how close, and that switching
// presets in a running drive gives exactly what a fresh load gives.
import { KITSILANO, loadMap, THREE } from "./k2_render_world_env.mjs";
import assert from "./safe_assert.mjs";

const { detailLimits, FAR_DETAIL, farDetail, KEEP_M, NearGround, NEVER } = await import(
  "../static/js/render/far-detail.js"
);
const { batchStaticMeshes, setMultiDraw } = await import("../static/js/render/batching.js");
const { buildTrees, buildTreeGround, drawnTrees } = await import("../static/js/render/trees.js");
const { buildParkedCars } = await import("../static/js/render/cars.js");
const { buildStreetFurniture } = await import("../static/js/render/furniture.js");
// 1. The table: only Low, and nothing a driver has to see.
assert.equal(farDetail("high"), null);
assert.equal(farDetail("ultra"), null);
assert.equal(farDetail("toString"), null);
assert.deepEqual(Object.keys(FAR_DETAIL), ["low"]);
const { farShadows, backdrop, ...ranges } = FAR_DETAIL.low;
assert.equal(farShadows, true);
assert.deepEqual(backdrop, [0, 0], "the backdrop starts past the map's edge, so it needs no distance");
assert.deepEqual(
  Object.keys(ranges).sort(),
  ["bank", "ground", "lamp", "parked", "traffic", "tree", "trim"],
  "people, cyclists, animals, signals, signs, markings and lamps have no entry",
);
for (const [kind, [inward, outward]] of Object.entries(ranges)) {
  assert.ok(inward >= KEEP_M && outward > inward, kind);
  for (const scale of [0.25, 0.5, 1, 2, 4])
    for (const size of [0.6, 1, 2.5])
      for (const own of [NEVER, [180, 200], [130, 145]]) {
        const base = own === NEVER ? [own] : [[own[0] / 2, own[1] / 2], own];
        const [inner, outer] = detailLimits(base, scale).at(-1),
          [near, far] = detailLimits(base, scale, ranges[kind], KEEP_M / size).at(-1);
        const what = `${kind} at detail ${scale}, projection ${size}, own ${own}`;
        assert.ok(near * size >= KEEP_M - 1e-9, `${what}: the first 40 m keep their detail`);
        if (inner * size > KEEP_M && outer * size > KEEP_M * 1.2)
          assert.ok(near <= inner && far <= outer, `${what}: never farther than the builder's`);
        assert.ok(far > near, `${what}: hysteresis`);
      }
}

// 2. Real scenery under the camera: what each instance draws, as the corners' own positions.
const map = loadMap(KITSILANO);
const trees = drawnTrees(map);
// (a row of parked cars out from a tree in the middle of the map)
const middle = trees[Math.floor(trees.length / 2)];
const cars = Array.from({ length: 120 }, (_, i) => ({
  id: `parked_${i}`,
  x: middle.x + i * 7,
  y: middle.y,
  psi: 0,
  color: 0x335577 + i * 999,
  style: i,
}));
const build = () => {
  const parts = [
    buildTrees(map),
    buildTreeGround(map),
    buildParkedCars(cars),
    batchStaticMeshes(buildStreetFurniture(map)),
  ];
  const lods = [];
  for (const part of parts) part.traverse((o) => o.isLOD && lods.push(o));
  return { parts, lods };
};
const camera = new THREE.PerspectiveCamera(58, 1.6, 0.1, 2000);
const here = cars[4];
const look = ({ lods }, { x = here.x + 5, z = -here.y, photo = false } = {}) => {
  camera.position.set(x, 3, z);
  camera.updateMatrixWorld();
  for (const lod of lods) lod.update(camera, photo, 1);
};
const preset = ({ lods }, quality) => lods.forEach((lod) => lod.setFarDetail?.(farDetail(quality)));
// Every drawn mesh as numbers: for each instance its shape's triangle count and a sum of the shape's corners.
const picture = ({ parts }) => {
  const out = [];
  const corners = (geometry, start, count) => {
    const index = geometry.getIndex(),
      { array, itemSize } = geometry.getAttribute("position");
    let sum = 0;
    for (let i = start; i < start + count; i++) {
      const at = (index ? index.getX(i) : i) * itemSize;
      sum = (sum * 31 + array[at] + 2 * array[at + 1] + 3 * array[at + 2]) % 1e9;
    }
    return `${count}:${sum}`;
  };
  for (const part of parts)
    part.traverseVisible((o) => {
      if (!o.isMesh) return;
      if (o.isBatchedMesh) {
        const shapes = o._geometryInfo.map(({ start, count }) => corners(o.geometry, start, count));
        for (let i = 0; i < o.instanceCount; i++) out.push(o.getVisibleAt(i) ? shapes[o.getGeometryIdAt(i)] : "-");
      } else {
        const { start, count } = o.geometry.drawRange;
        const all = (o.geometry.getIndex() ?? o.geometry.getAttribute("position")).count;
        const times = o.isInstancedMesh ? o.count : 1;
        if (times > 0) out.push(`${times}x${corners(o.geometry, start, Math.min(count, all - start))}`);
      }
    });
  return out.sort(); // (the order in which the instanced layout fills its slots says nothing)
};
const triangles = (shown) =>
  shown.reduce((sum, row) => {
    const [, times = "1", count = "0"] = /^(?:(\d+)x)?(\d+):/.exec(row) ?? [];
    return sum + (times ?? 1) * (count / 3);
  }, 0);
const differ = (a, b) => a.filter((row, i) => row !== b[i]).length + Math.abs(a.length - b.length);

for (const multi of [true, false]) {
  const layout = multi ? "with multi-draw" : "without multi-draw";
  setMultiDraw(multi);
  const fresh = {};
  for (const quality of ["low", "high"]) {
    fresh[quality] = build();
    preset(fresh[quality], quality);
    look(fresh[quality]);
    fresh[quality] = picture(fresh[quality]);
  }
  const full = triangles(fresh.high),
    light = triangles(fresh.low);
  assert.ok(light < full * 0.6, `${layout}: Low draws ${light} of ${full} triangles`);

  // Low to High and back, with a drive down the street between.
  const live = build();
  const shared = ({ lods }) => {
    const batches = new Set(
      lods.flatMap((lod) => (lod.objects ?? []).flatMap((o) => (o.parts ?? []).map((p) => p.batch))),
    );
    return [...batches].filter((batch) => batch.site).length;
  };
  const sites = shared(live);
  preset(live, "low");
  look(live);
  if (multi) assert.ok(sites > 0, "some batches share one cull");
  assert.equal(shared(live), sites, `${layout}: batches that share one cull still do`);
  // (Three's own chunk levels, without multi-draw, remember the way there on every preset)
  if (multi) look(live, { x: here.x + 400 });
  preset(live, "high");
  look(live);
  assert.equal(differ(picture(live), fresh.high), 0, `${layout}: Low to High is a fresh High`);
  preset(live, "low");
  look(live);
  // (a fresh load settles from full detail; hysteresis keeps nothing here because the camera stood still)
  assert.equal(differ(picture(live), fresh.low), 0, `${layout}: High to Low is a fresh Low`);

  // A photo ignores the preset, and the frame after it is Low again.
  const still = build();
  preset(still, "high");
  look(still, { photo: true });
  look(live, { photo: true });
  assert.equal(differ(picture(live), picture(still)), 0, `${layout}: photo mode is the same on Low`);
  look(live);
  assert.equal(differ(picture(live), fresh.low), 0, `${layout}: Low comes back after a photo`);

  // Everything within 40 m draws its own shape, even at the smallest detail the user can pick.
  if (multi) {
    for (const lod of live.lods) {
      lod.setDetailScale(0.25);
      lod.update(camera, false, 1);
      for (const { x, z, radius = 0, parts = [] } of lod.objects ?? []) {
        const away = Math.hypot(x - camera.position.x, 3, z - camera.position.z) - radius;
        if (away > KEEP_M) continue;
        const cheap = parts.filter(
          (p) => p.far && p.farId !== p.ids.at(-1) && p.batch.getGeometryIdAt(p.id) === p.farId,
        );
        assert.equal(cheap.length, 0, `${lod.name}: nothing ${away.toFixed(0)} m away is cheapened`);
      }
    }
  }
}

// 3. A far chunk draws its own triangles less the fine ones, so its walls keep no holes.
{
  const { GeoBuilder, IndexedGeoBuilder } = await import("../static/js/render/geo.js");
  for (const Builder of [GeoBuilder, IndexedGeoBuilder]) {
    const b = Object.assign(new Builder({ colors: true }), { thin: 0.2 });
    const boxes = [
      [0, 2, 1],
      [9, 0.08, 3], // (a post: its four sides go, and its lid)
      [20, 3, 2],
    ];
    for (const [x, half, height] of boxes) b.box(x, 0, 1, 0, half, half, 0, height);
    const geometry = b.toGeometry();
    const dropped = geometry.userData.near.reduce((n, [from, to]) => n + to - from, 0);
    assert.equal(dropped, 5 * 6, "only the post's faces");
    const { near } = geometry.userData;
    assert.deepEqual(near, [[30, 60]], "as one range of drawn corners");
  }
}

// 4. The ground's small things: near ones drawn once each, and none twice.
{
  const count = 200;
  const position = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) position.set([i * 5, 0, 0, i * 5 + 1, 0, 0, i * 5, 0, 1], i * 9);
  const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(position, 3));
  const near = new NearGround(new THREE.Mesh(geometry), 3);
  near.setFarDetail(farDetail("low"));
  const at = (x, y = 3) => {
    camera.position.set(x, y, 0);
    near.update(camera);
    const { count: drawn } = geometry.drawRange;
    return [...geometry.getIndex().array.slice(0, drawn)].filter((_, i) => i % 3 === 0).map((corner) => corner / 3);
  };
  const [inward, outward] = FAR_DETAIL.low.ground;
  for (const x of [0, 300, 302, 310, 600, 20]) {
    const shown = new Set(at(x));
    for (let i = 0; i < count; i++) {
      const away = Math.abs(i * 5 - x);
      if (away < inward - 4) assert.ok(shown.has(i), `${away} m away shows from ${x}`);
      if (away > outward + 4) assert.ok(!shown.has(i), `${away} m away does not show from ${x}`);
    }
  }
  assert.ok(at(500, 48).length > 3 * at(500).length, "a camera high above sees four times as far");
  near.setFarDetail(null);
  near.update(camera);
  assert.equal(geometry.getIndex(), null);
  assert.equal(geometry.drawRange.count, Infinity, "High draws them all as built");
}

// 5. A moving car's cheaper body: every lamp, lens, plate and the contact shadow still draw, from the same
// poses, and its own shapes come back where they left.
{
  const { createCarMesh } = await import("../static/js/render/cars.js");
  const { TrafficCarBatches } = await import("../static/js/render/traffic-cars.js");
  const [inward, outward] = FAR_DETAIL.low.traffic;
  for (const multiDraw of [true, false]) {
    const eye = new THREE.PerspectiveCamera();
    const traffic = new TrafficCarBatches(new THREE.Scene(), {
      multiDraw,
      camera: eye,
      farRange: () => FAR_DETAIL.low.traffic,
    });
    const car = createCarMesh(0xf0f0f0, "car_1");
    const shapes = () => car.userData.body.children.map((part) => part.geometry.id).join();
    const own = shapes();
    const { body, blob } = car.userData;
    const drawn = new Set();
    if (multiDraw)
      for (const way of ["addPart", "addTinted", "addTail"]) {
        const own = traffic.multi[way];
        traffic.multi[way] = function (part, ...rest) {
          drawn.add(part);
          return own.call(this, part, ...rest);
        };
      }
    const missing = () =>
      multiDraw
        ? [...body.children.filter((part) => part.isMesh && !part.material.transparent), blob]
            .filter((part) => !drawn.has(part))
            .map((part) => part.name)
        : [];
    const at = (x) => {
      drawn.clear();
      car.position.x = x;
      traffic.add(car);
      traffic.flush();
      return shapes() === own;
    };
    assert.ok(at(outward - 1), "its own body up to the limit");
    assert.deepEqual(missing(), []);
    assert.ok(!at(outward + 1), "the cheaper one past it");
    assert.deepEqual(missing(), multiDraw ? ["brightwork"] : [], "only its chrome trim is left out");
    assert.ok(!at(inward + 1), "hysteresis");
    assert.ok(at(inward - 1), "its own body again");
  }
}

console.log("far detail: the table, the first 40 m, live switching and photos hold with and without multi-draw");
process.exit(0);
