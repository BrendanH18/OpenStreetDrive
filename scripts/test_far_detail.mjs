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
const { buildStreetLights } = await import("../static/js/render/citylights.js");
const { setLodScale } = await import("../static/js/render/lod.js");
const { buildSurroundings } = await import("../static/js/render/surroundings.js");
// 1. The table: only Low, and nothing a driver has to see.
assert.equal(KEEP_M, 40, "the first 40 m keep their detail");
assert.equal(farDetail("high"), null);
assert.equal(farDetail("ultra"), null);
assert.equal(farDetail("toString"), null);
assert.deepEqual(Object.keys(FAR_DETAIL), ["low"]);
const { farShadows, backdrop, ...ranges } = FAR_DETAIL.low;
assert.equal(farShadows, true);
assert.deepEqual(backdrop, [0, 0], "the backdrop starts past the map's edge, so it needs no distance");
assert.deepEqual(
  Object.keys(ranges).sort(),
  ["bank", "fronts", "ground", "lamp", "lotCars", "parked", "traffic", "tree", "trim", "yard", "yardGround"],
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
    buildSurroundings(map),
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

const backdrops = { low: [], high: [] }; // triangles past the map's edge, with and without multi-draw
for (const multi of [true, false]) {
  const layout = multi ? "with multi-draw" : "without multi-draw";
  setMultiDraw(multi);
  const fresh = {};
  for (const quality of ["low", "high"]) {
    const made = build();
    preset(made, quality);
    look(made);
    fresh[quality] = picture(made);
    backdrops[quality].push(triangles(picture({ parts: made.parts.slice(-1) })));
  }
  // (the street's own; the backdrop's are compared below)
  const full = triangles(fresh.high) - backdrops.high.at(-1),
    light = triangles(fresh.low) - backdrops.low.at(-1);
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

  // Everything within 40 m draws its own shape, even at the smallest detail the user can pick, all along
  // the map. (Parts and chunks of it with a place in a batch, parked cars in slots, and whole meshes of trees.)
  for (const lod of live.lods) setLodScale(lod, 0.25);
  const matrix = new THREE.Matrix4(),
    point = new THREE.Vector3();
  let cheapened = 0;
  for (let k = 0; k < 24; k++) {
    const tree = trees[Math.floor(((k + 0.5) * trees.length) / 24)];
    look(live, k ? { x: tree.x + 6, z: -tree.y } : undefined);
    const apart = (x, z) => Math.hypot(x - camera.position.x, 3, z - camera.position.z);
    for (const lod of live.lods) {
      for (const { x, z, level, radius = 0, parts } of lod.objects ?? []) {
        const cheap = parts
          ? parts.some((p) => p.far && p.farId !== p.ids.at(-1) && p.batch.getGeometryIdAt(p.id) === p.farId)
          : lod.cheap && level === lod.limits.length;
        if (!cheap) continue;
        cheapened++;
        const away = apart(x, z) - radius;
        assert.ok(away > KEEP_M, `${layout}: ${lod.name || lod.kind} ${away.toFixed(0)} m away is cheapened`);
      }
      // (the backdrop starts past the map's edge)
      for (const { mesh, cheap } of (lod.kind !== "backdrop" && lod.meshes) || []) {
        if (mesh.geometry !== cheap || !mesh.parent.visible) continue;
        cheapened++;
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, matrix);
          const away = apart(point.setFromMatrixPosition(matrix).x, point.z);
          assert.ok(away > KEEP_M, `${layout}: a tree ${away.toFixed(0)} m away is cheapened`);
        }
      }
    }
  }
  assert.ok(cheapened > 0, `${layout}: something was cheap to look at`);

  // A longer lens or a taller window brings the far end closer, so every distance in the table goes out with
  // it, whether or not High's own do. (How far from the first object, or a mesh's edge, the swap comes.)
  const lamps = new THREE.Group();
  buildStreetLights(map, lamps);
  const scenery = build().lods.concat(lamps.children.filter((o) => o.isLOD));
  const kinds = { tree: 200, lamp: Infinity, trim: Infinity, parked: Infinity }; // where High's last level starts
  for (const [kind, own] of Object.entries(kinds)) {
    const lod = scenery.find((o) => o.kind === kind);
    if (!lod) {
      assert.ok(!multi && kind === "lamp", `${layout}: there is a ${kind}`); // (that layout's lamps never swap)
      continue;
    }
    lod.setFarDetail(farDetail("low"));
    const item = lod.objects?.[0] ?? lod.meshes[0];
    const { x, z, radius = 0 } = item.around ? { ...item.around, ...item.around.center } : item;
    // (a chunk's height is its shape's own, not what the object was given)
    const chunk = radius > 0 && item.parts?.[0];
    const bound =
      chunk &&
      (chunk.batch.mesh?.geometry.boundingSphere ?? chunk.batch.getBoundingSphereAt(chunk.ids[0], new THREE.Sphere()));
    const y = item.around?.center.y ?? (bound ? bound.center.y : 0);
    const swapped = (d, projection, above = false) => {
      const away = radius + d;
      camera.position.set(above ? x : x + away, above ? y + away : y, z);
      lod.update(camera, false, projection);
      return lod.objects ? item.level === lod.limits.length : item.swapped;
    };
    for (const projection of [0.6, 1, 1.6, 2.5]) {
      assert.ok(!swapped(0, projection), `${layout}: a ${kind} beside the camera has its own shape`);
      let d = 0;
      while (d < 500 && !swapped(d, projection)) d++;
      const want = Math.min(multi ? own : Infinity, FAR_DETAIL.low[kind][1] * projection);
      assert.ok(
        Math.abs(d - want) <= 1,
        `${layout}: a ${kind} swaps at ${d} m, not ${want}, at projection ${projection}`,
      );
    }
    // (and a camera that zooms where it stands brings its own shape back)
    const past = FAR_DETAIL.low[kind][1] + 2;
    assert.ok(swapped(past, 1) && !swapped(past, 2.5), `${layout}: a ${kind} follows a zoom on the spot`);
    // (a tall roof is as near to the overhead camera above it as a wall is to one beside it)
    const limit = FAR_DETAIL.low[kind][1];
    assert.ok(
      !swapped(0, 1) && !swapped(limit - 0.5, 1, true) && swapped(limit + 0.5, 1, true),
      `${layout}: a ${kind} swaps as far off from above`,
    );
  }
}

// The city past the map's edge is one batch per material or one instanced mesh per chunk and shape. Low draws
// the same plainer shapes from either.
{
  const { low, high } = backdrops;
  assert.deepEqual([low[0], high[0]], [low[1], high[1]], "the same backdrop with and without multi-draw");
  assert.ok(low[0] < high[0] * 0.8, `the backdrop on Low: ${low[0]} of ${high[0]} triangles`);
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
    assert.deepEqual(geometry.userData.near, [[30, 60]], "only the post's faces, as one range of drawn corners");
    // (a thin part that must not vanish keeps the side a viewer sees)
    const rail = Object.assign(new Builder({ colors: true }), { thin: 0.2 });
    rail.box(0, 0, 0.6, 0.8, 1, 0.02, 1, 1.05, null, { bottom: true, face: [0.8, -0.6] });
    const { userData, index, attributes } = rail.toGeometry();
    const gone = new Set(userData.near.flatMap(([from, to]) => Array.from({ length: to - from }, (_, i) => from + i)));
    const kept = Array.from({ length: 36 }, (_, i) => i).filter((i) => !gone.has(i));
    assert.equal(kept.length, 6, "one of a rail's six sides stays");
    for (const i of kept) {
      const at = index ? index.getX(i) : i;
      assert.ok(attributes.normal.getX(at) > 0.79 && attributes.normal.getZ(at) > 0.59, "the one that faces that way");
    }
    assert.equal(rail.thin, 0.2, "and the next part is judged as before");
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
    const { start, count: drawn } = geometry.drawRange;
    const corners = geometry.getIndex().array.subarray(start, start + drawn);
    const shown = new Set();
    for (let i = 0; i < drawn; i += 3) {
      const first = corners[i];
      assert.ok(first % 3 === 0 && first < count * 3 && corners[i + 1] === first + 1 && corners[i + 2] === first + 2);
      shown.add(first / 3);
    }
    assert.equal(shown.size * 3, drawn, "each ground triangle drawn once");
    return shown;
  };
  const [inward, outward] = FAR_DETAIL.low.ground;
  for (const x of [0, 300, 302, 310, 600, 20]) {
    const shown = at(x);
    for (let i = 0; i < count; i++) {
      const away = Math.abs(i * 5 - x);
      if (away < inward - 4) assert.ok(shown.has(i), `${away} m away shows from ${x}`);
      if (away > outward + 4) assert.ok(!shown.has(i), `${away} m away does not show from ${x}`);
    }
  }
  assert.ok(at(500, 48).size > 3 * at(500).size, "a camera high above sees four times as far");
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
  const { retireActor } = await import("../static/js/render/actor-resources.js");
  const { MIRROR_SKIP_LAYER } = await import("../static/js/render/reflection.js");
  const [inward, outward] = FAR_DETAIL.low.traffic;
  for (const multiDraw of [true, false]) {
    let asked = 0;
    const eye = new THREE.PerspectiveCamera();
    eye.layers.enable(MIRROR_SKIP_LAYER); // contact shadows belong to the main camera
    const scene = new THREE.Scene();
    const traffic = new TrafficCarBatches(scene, {
      multiDraw,
      camera: eye,
      farRange: () => {
        asked++;
        return FAR_DETAIL.low.traffic;
      },
    });
    const car = createCarMesh(0xf0f0f0, "car_1");
    scene.add(car);
    car.rotation.y = 0.4;
    const { body, blob, wheels } = car.userData;
    const worn = [...body.children, ...wheels.map(({ wheel }) => wheel)];
    const parts = [...worn.filter((part) => part.isMesh && !part.material.transparent), blob];
    for (const part of parts) part.visible = true; // include the switchable lamps
    const shapes = () => worn.map((part) => part.geometry.id).join();
    const own = shapes();
    const submitted = new Set();
    if (multiDraw) {
      const add = traffic.multi.addPart;
      traffic.multi.addPart = function (part, ...rest) {
        submitted.add(part);
        return add.call(this, part, ...rest);
      };
    }
    const pose = (matrix) => matrix.elements.map(Math.fround).join();
    const at = (x, far) => {
      submitted.clear();
      car.position.x = x;
      car.updateMatrixWorld();
      const expected = parts.map((part) => pose(part.matrixWorld));
      traffic.add(car);
      traffic.flush();
      assert.equal(shapes() !== own, far, `cheaper body at ${x} m`);
      if (multiDraw) {
        const missing = parts.filter((part) => !submitted.has(part)).map((part) => part.name);
        assert.deepEqual(missing, far ? ["brightwork"] : [], "parts submitted before culling");
      } else {
        const drawn = [];
        scene.traverseVisible((mesh) => {
          if (!mesh.isMesh || !mesh.layers.test(eye.layers) || mesh.material.visible === false) return;
          if (!mesh.isInstancedMesh) drawn.push([mesh.geometry.id, pose(mesh.matrixWorld)]);
          else {
            const matrix = new THREE.Matrix4();
            for (let i = 0; i < mesh.count; i++) {
              mesh.getMatrixAt(i, matrix);
              drawn.push([mesh.geometry.id, pose(matrix.premultiply(mesh.matrixWorld))]);
            }
          }
        });
        assert.deepEqual(drawn.sort(), parts.map((part, i) => [part.geometry.id, expected[i]]).sort(), "visible poses");
      }
    };
    at(outward - 1, false);
    at(outward + 1, true);
    at(inward + 1, true); // hysteresis
    at(inward - 1, false);
    // (the far shapes belong to every car of the style, so one that leaves must not free them)
    at(outward + 1, true);
    let freed = 0;
    const swapped = worn.filter((part) => part.userData.ownShape && part.geometry !== part.userData.ownShape);
    assert.equal(swapped.length, 3 + wheels.length, "body, windows, trim and wheels");
    for (const part of swapped) part.geometry.addEventListener("dispose", () => freed++);
    retireActor(car);
    assert.equal(freed, 0);
    asked = 0;
    for (const id of ["car_2", "car_3"]) traffic.add(createCarMesh(0xf0f0f0, id));
    traffic.flush();
    assert.equal(asked, 1, "the range is looked up once a frame");
  }
}

console.log("far detail: the table, the first 40 m, live switching and photos hold with and without multi-draw");
process.exit(0);
