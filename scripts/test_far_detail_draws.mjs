// What Low's cheaper distance (render/far-detail.js) puts on screen: each shape against the one it stands in
// for, the far sun shadow's draw lists, and that the view tells the scenery and the fleet which preset is on.
import { KITSILANO, loadMap, THREE } from "./k2_render_world_env.mjs";
import { actorWorld } from "./render_actor_fixtures.mjs";
import assert from "./safe_assert.mjs";

const { FAR_DETAIL, farDetail, KEEP_M, NEVER } = await import("../static/js/render/far-detail.js");
const { BatchLOD, batchStaticMeshes, setMultiDraw } = await import("../static/js/render/batching.js");
const map = loadMap(KITSILANO);
const low = farDetail("low");

const lodsOf = (root) => {
  const lods = [];
  root.traverse((o) => o.isLOD && lods.push(o));
  return lods;
};
// The vertices a batch draws for one of its shapes, three a triangle.
const cornersOf = (batch, shape) => {
  const { start, count } = batch._geometryInfo[shape],
    index = batch.geometry.getIndex();
  return Array.from({ length: count }, (_, i) => (index ? index.getX(start + i) : start + i));
};
const trianglesOf = (corners) => {
  const out = [];
  for (let i = 0; i < corners.length; i += 3) out.push(corners.slice(i, i + 3));
  return out;
};
const at = (attribute, i) => new THREE.Vector3().fromBufferAttribute(attribute, i);
// A triangle's normal, as long as twice its area.
const across = (position, [a, b, c]) => {
  const p = at(position, a);
  return at(position, b).sub(p).cross(at(position, c).sub(p));
};

setMultiDraw(true);

// 1. A far chunk draws some of its own triangles, as they were, and is culled by a sphere that holds it all.
const { buildStreetFurniture } = await import("../static/js/render/furniture.js");
const streetChunks = () =>
  lodsOf(batchStaticMeshes(buildStreetFurniture(map))).find((lod) => lod.name === "Far chunks");
const holds = (batch, far, own, what, slack = 1e-4) => {
  const a = batch.getBoundingSphereAt(far, new THREE.Sphere()),
    b = batch.getBoundingSphereAt(own, new THREE.Sphere());
  const out = a.center.distanceTo(b.center) + b.radius - a.radius;
  assert.ok(out <= slack, `${what} is in view whenever its own shape is, but for ${out.toFixed(4)} m`);
};
{
  let later = 0;
  const chunks = streetChunks();
  chunks.setFarDetail(low);
  for (const { parts } of chunks.objects)
    for (const { batch, ids, farId } of parts) {
      assert.equal(batch.plainOf[ids[0]], farId < 0 ? ids[0] : farId, "a mirror draws it, or the shape it has");
      if (farId < 0) continue;
      const own = new Set(trianglesOf(cornersOf(batch, ids[0])).map(String)),
        far = trianglesOf(cornersOf(batch, farId)).map(String);
      assert.ok(far.length > 0 && far.length < own.size, `${far.length} of a chunk's ${own.size} triangles`);
      assert.ok(
        far.every((t) => own.delete(t)),
        "each one its own, drawn once",
      );
      holds(batch, farId, ids[0], "a far chunk");
      if (batch._geometryInfo[farId].vertexStart > 0) later++;
    }
  assert.ok(later > 0, "chunks past the first in a batch count from their own vertices");
}

// (a mirror's plainer shapes, `plainOf`, leave out no chunk for want of a far one)
{
  const group = new THREE.Group();
  const stone = new THREE.MeshBasicMaterial();
  for (let i = 0; i < 2; i++) {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(4, 0.15, 0.1).translate(i * 90, 0, 0), stone);
    curb.geometry.clearGroups();
    curb.geometry.userData.near = true;
    curb.matrixAutoUpdate = false;
    group.add(curb);
  }
  const [lod] = lodsOf(batchStaticMeshes(group));
  lod.setFarDetail(low);
  const [{ batch }] = lod.objects[0].parts;
  assert.equal([...batch.farOf].join(), "-1,-1", "two curbs have nothing for the far end");
  assert.equal([...batch.plainOf].join(), "0,1", "and a mirror draws them as they are");
}

// 2. The far sun shadow draws every caster's cheapest shape wherever it stands, and only on a camera marked so.
const { buildParkedCars } = await import("../static/js/render/cars.js");
const cars = buildParkedCars(
  Array.from({ length: 24 }, (_, i) => ({ id: `parked_${i}`, x: i * 7, y: 0, psi: 0, color: 0x335577, style: i })),
);
const parked = lodsOf(cars).find((lod) => lod.kind === "parked");
{
  const sun = new THREE.OrthographicCamera(-9000, 9000, 9000, -9000, 1, 2000);
  sun.position.set(0, 1000, 0);
  sun.rotation.x = -Math.PI / 2;
  sun.updateMatrixWorld();
  const drawn = (batch, farShapes) => {
    sun.farShapes = farShapes;
    batch._updateDrawParameters(sun, batch.geometry, batch.material);
    let corners = 0;
    for (let i = 0; i < batch._multiDrawCount; i++) corners += batch._multiDrawCounts[i] * batch._multiDrawInstances[i];
    return corners;
  };
  const eye = new THREE.PerspectiveCamera();
  for (const [lod, what] of [
    [streetChunks(), "street furniture"],
    [parked, "parked cars"],
  ]) {
    lod.setFarDetail(null);
    lod.update(eye);
    const cheapest = new Map(); // each casting batch -> its instances' parts, by id
    for (const { parts } of lod.objects)
      for (const part of parts) {
        if (!part.batch.castShadow) continue;
        if (!cheapest.has(part.batch)) cheapest.set(part.batch, new Map());
        cheapest.get(part.batch).set(part.id, part);
      }
    const corners = (batch, shapeOf) => {
      let sum = 0;
      for (let id = 0; id < batch.instanceCount; id++) {
        const shape = batch.getVisibleAt(id) ? shapeOf(id) : -1;
        if (shape >= 0) sum += batch._geometryInfo[shape].count;
      }
      return sum;
    };
    for (const batch of cheapest.keys())
      assert.equal(
        drawn(batch, true),
        corners(batch, (id) => batch.getGeometryIdAt(id)),
        `${what}: before any preset asks, the far shadow is whole`,
      );
    lod.setFarDetail(low);
    for (const [batch, parts] of cheapest) {
      const own = corners(batch, (id) => batch.getGeometryIdAt(id)),
        far = corners(batch, (id) => parts.get(id)?.farId ?? batch.getGeometryIdAt(id));
      assert.equal(drawn(batch, true), far, `${what}: the far shadow draws the cheapest shapes`);
      assert.equal(drawn(batch, false), own, `${what}: other cameras draw what stands there`);
    }
    const cast = [...cheapest.keys()];
    assert.ok(cast.length > 0 && cast.every((batch) => drawn(batch, true) > 0), `${what}: still casts`);
    assert.ok(
      cast.some((batch) => drawn(batch, true) < drawn(batch, false) * 0.8),
      `${what}: for less`,
    );
  }
}

// 3. A far car is as long, wide and tall as the car it stands for, with the same hood, roof and trunk line
// (to 15 cm, about a pixel where it takes over).
{
  const spans = (parts, pick) => {
    const all = new THREE.Box3(),
      box = new THREE.Box3();
    for (const part of parts) {
      const shape = pick(part);
      if (shape >= 0) all.union(part.batch.getBoundingBoxAt(shape, box));
    }
    return all;
  };
  // The height of a car's top at `x`, from its body and windows.
  const topAt = (parts, pick, x) => {
    let top = 0;
    for (const part of parts) {
      if (!/paint|glass/.test(part.batch.name) || pick(part) < 0) continue;
      const position = part.batch.geometry.getAttribute("position");
      for (const t of trianglesOf(cornersOf(part.batch, pick(part))))
        for (let i = 0; i < 3; i++) {
          const [p, q] = [at(position, t[i]), at(position, t[(i + 1) % 3])];
          if ((p.x - x) * (q.x - x) > 0 || p.x === q.x) continue;
          top = Math.max(top, p.y + ((q.y - p.y) * (x - p.x)) / (q.x - p.x));
        }
    }
    return top;
  };
  for (const { parts } of parked.objects.slice(0, 8)) {
    const last = (p) => p.ids.at(-1),
      cheap = (p) => p.farId;
    const { min, max } = spans(parts, last);
    for (let k = 1; k < 20; k++) {
      const x = min.x + ((max.x - min.x) * k) / 20;
      const [own, far] = [topAt(parts, last, x), topAt(parts, cheap, x)];
      assert.ok(own > 0.5 && Math.abs(own - far) < 0.15, `${far.toFixed(2)} m tall, not ${own.toFixed(2)}, at ${k}/20`);
    }
  }
  for (const { parts } of parked.objects) {
    const own = spans(parts, (p) => p.ids.at(-1)),
      far = spans(parts, (p) => p.farId);
    for (const side of ["min", "max"])
      for (const axis of ["x", "y", "z"])
        assert.ok(
          Math.abs(own[side][axis] - far[side][axis]) < 0.12,
          `${side} ${axis}: ${own[side][axis].toFixed(2)} and ${far[side][axis].toFixed(2)}`,
        );
    // (cars with their wheels turned share the straight ones' far rims, a few centimetres off)
    for (const part of parts) if (part.farId >= 0) holds(part.batch, part.farId, part.ids.at(-1), "a far car", 0.06);
  }
}

// 4. A far street light keeps its pole, its head and as much lit lens.
{
  const { buildStreetLights } = await import("../static/js/render/citylights.js");
  const group = new THREE.Group();
  buildStreetLights(map, group);
  const [lod] = lodsOf(group);
  lod.setFarDetail(low);
  const lit = (batch, shape) =>
    trianglesOf(cornersOf(batch, shape)).reduce(
      (sum, t) => sum + Math.max(0, -across(batch.geometry.getAttribute("position"), t).y) / 2,
      0,
    );
  for (const { parts } of lod.objects) {
    assert.equal(parts.filter(({ farId, ids }) => farId >= 0 && farId !== ids[0]).length, 3);
    const lens = parts.find(({ batch }) => batch.name === "Street light lenses");
    const own = lit(lens.batch, lens.ids[0]),
      far = lit(lens.batch, lens.farId);
    assert.ok(Math.abs(far / own - 1) < 0.1, `${far.toFixed(3)} m² of lens for ${own.toFixed(3)}`);
  }
}

// 5. A far snowbank runs the whole length of its own and faces the same way, on both kerbs in both directions.
setMultiDraw(false);
{
  const { buildSnowbanks } = await import("../static/js/render/snowbanks.js");
  const line = (y, from, to) => ({
    pts: [
      [from, y],
      [to, y],
    ],
    cum: [0, Math.abs(to - from)],
  });
  const edges = new Map([
    ["east", line(11, -134, 134)],
    ["west", line(46, 134, -134)],
  ]);
  const runs = [...edges.keys()].flatMap((edge) =>
    [-1, 1].map((side) => ({
      edge,
      side,
      inner: side * 3.8,
      outer: side * 6.5,
      s0: 2,
      s1: 266,
      h: [0.33, 0.69, 0.36, 0.48],
      dirt: 0.4,
    })),
  );
  const cells = buildSnowbanks({ map: { edges }, snowbanks: { geo: { runs } } }, 50).children.filter((o) => o.isMesh);
  assert.ok(cells.length > 4);
  for (const { geometry } of cells) {
    const { position, normal } = geometry.attributes;
    const own = geometry.getIndex().array,
      far = [...geometry.userData.far()];
    assert.ok(far.length > 0 && far.length < own.length / 4);
    for (const t of trianglesOf(far)) {
      const n = t.reduce((sum, i) => sum.add(at(normal, i)), new THREE.Vector3());
      assert.ok(across(position, t).dot(n) > 0, "faces out of the snow");
    }
    const reach = (corners) => {
      const x = [...corners].map((i) => position.getX(i));
      return [Math.min(...x), Math.max(...x)];
    };
    assert.deepEqual(reach(far), reach(own), "meets the next cell's");
  }
}

// 6. The open sea in larger pieces covers what its squares did, once.
{
  const { buildSurroundings } = await import("../static/js/render/surroundings.js");
  const around = buildSurroundings(map);
  const backdrop = around.children.find((o) => o.name === "Backdrop detail");
  const { near, far } = backdrop.meshes.find(({ mesh }) => mesh.name === "Sea");
  const surface = (geometry) => {
    const { position } = geometry.attributes,
      index = geometry.getIndex();
    const corners = Array.from({ length: (index ?? position).count }, (_, i) => index?.getX(i) ?? i);
    // Opposite edges cancel at shared coordinates, including between separate squares.
    const boundary = new Set();
    for (const triangle of trianglesOf(corners)) {
      assert.ok(across(position, triangle).y > 0, "every piece faces up");
      const points = triangle.map((i) => at(position, i).toArray().join());
      for (const [i, a] of points.entries()) {
        const b = points[(i + 1) % 3];
        if (boundary.delete(`${b}>${a}`)) continue;
        const edge = `${a}>${b}`;
        assert.ok(!boundary.has(edge), `duplicate sea edge ${edge}`);
        boundary.add(edge);
      }
    }
    return { pieces: corners.length / 3, boundary: [...boundary].sort() };
  };
  const own = surface(near),
    open = surface(far(near));
  assert.ok(open.pieces < own.pieces / 2);
  assert.deepEqual(open.boundary, own.boundary, "same directed coastline and no unpaired interior edges");
}

// 7. A steel balcony keeps the side of its railing that faces the street, or all of it would vanish at once.
{
  const { buildBuildings } = await import("../static/js/render/buildings.js");
  const { throughStreet } = await import("./straight_roads.mjs");
  const steel = new THREE.Color(0x3a3e42);
  // Block 26 has steel balconies. Its only street is to the south, so every front faces +Z.
  const street = throughStreet({ y: -14 });
  street.pack.buildings = [
    {
      part_of: 26,
      h: 24,
      pts: [
        [0, 0],
        [24, 0],
        [24, 12],
        [0, 12],
      ],
    },
  ];
  let own = 0,
    far = 0;
  buildBuildings(street).traverse((o) => {
    const ranges = o.geometry?.userData.near;
    const color = o.geometry?.getAttribute("color");
    if (!ranges || !color) return;
    const index = o.geometry.getIndex();
    const rail = (i) => {
      const k = index ? index.getX(i) : i;
      return Math.abs(color.getX(k) - steel.r) + Math.abs(color.getZ(k) - steel.b) < 1e-5;
    };
    const { count } = index ?? color;
    for (let i = 0; i < count; i += 3) own += rail(i);
    const { position } = o.geometry.attributes;
    let at = 0;
    for (const [from, to] of [...ranges, [count, count]]) {
      for (; at < from; at += 3) {
        if (!rail(at)) continue;
        far++;
        const triangle = [at, at + 1, at + 2].map((i) => index?.getX(i) ?? i);
        assert.ok(across(position, triangle).z > 0, "the street side of the railing stays");
      }
      at = to;
    }
  });
  assert.ok(own > 1000, `${own} triangles of railing`);
  assert.ok(far > own * 0.1 && far < own * 0.4, `${far} of ${own} triangles of railing stay`);
}

// 7b. Low opens a map with its houses' walls and trim in small chunks, so a camera takes fewer it cannot see: the same
// houses, and without multi-draw, where a chunk is a draw, the same chunks as High's.
{
  const { buildBuildings } = await import("../static/js/render/buildings.js");
  const measure = (options) => {
    const size = new THREE.Vector3(),
      widths = [];
    let corners = 0;
    buildBuildings(map, options).traverse(({ geometry }) => {
      if (!geometry?.getAttribute("position")) return;
      corners += (geometry.getIndex() ?? geometry.getAttribute("position")).count;
      geometry.computeBoundingBox();
      geometry.boundingBox.getSize(size);
      widths.push(Math.max(size.x, size.z));
    });
    widths.sort((a, b) => a - b);
    return { corners, chunks: widths.length, middle: widths[widths.length >> 1] };
  };
  setMultiDraw(true);
  const own = measure({}),
    small = measure({ smallChunks: true });
  assert.equal(small.corners, own.corners, "the same houses");
  assert.ok(small.middle < 90 && own.middle > 120, `chunks ${small.middle} m wide for ${own.middle} m`);
  setMultiDraw(false);
  assert.equal(measure({ smallChunks: true }).chunks, measure({}).chunks, "without multi-draw");
}

// 8. A chunk with nothing left to draw in the distance is hidden there, with no batch to hide it in.
{
  const group = new THREE.Group();
  const curb = new THREE.Mesh(new THREE.BoxGeometry(4, 0.15, 0.1), new THREE.MeshBasicMaterial());
  curb.geometry.userData.near = true;
  curb.matrixAutoUpdate = false;
  group.add(curb);
  const [lod] = lodsOf(batchStaticMeshes(group));
  const eye = new THREE.PerspectiveCamera();
  const shown = (x, table) => {
    lod.setFarDetail(table);
    eye.position.set(x, 0, 0);
    lod.update(eye);
    return curb.visible;
  };
  assert.equal(shown(300, null), true);
  assert.equal(shown(300, low), false);
  assert.equal(shown(30, low), true);
  assert.equal(shown(300, low), false);
  assert.equal(shown(300, null), true);
}

// 9. The view hands the preset to scenery it has and scenery it gets, marks the far sun's camera, and gives the
// fleet its range: never inside 40 m, and none for a photo.
{
  globalThis.window ??= { devicePixelRatio: 1 };
  const { SceneView } = await import("../static/js/render/scene.js");
  const { mountActorViews } = await import("../static/js/render/feature-views.js");
  const post = () => ({ setAO() {}, setBloom() {}, dispose() {} });
  const view = Object.assign(Object.create(SceneView.prototype), {
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(58, 1.6, 0.1, 2000),
    drawingBufferSize: { x: 1440, y: 900 },
    sceneryLODs: new Set(),
    cascades: Array.from({ length: 3 }, () => new THREE.DirectionalLight()),
    renderer: { getPixelRatio: () => 1, setPixelRatio() {} },
    sky: { material: { uniforms: { cloudTime: { value: 0 } } } },
    reflection: {},
    post: post(),
    shadowLights: () => [],
    tuneShadows() {},
    applyCoverage() {},
    resize() {},
  });
  const scenery = () => {
    const group = new THREE.Group();
    group.add(new BatchLOD([NEVER], { kind: "lamp" }));
    view.addScenery(group);
    return group.children[0];
  };
  const first = scenery();
  view.setQuality("low");
  assert.equal(first.preset, FAR_DETAIL.low.lamp, "scenery that was there");
  const second = scenery();
  assert.equal(second.preset, FAR_DETAIL.low.lamp, "scenery that comes later");
  const marked = () => view.cascades.map((light) => !!light.shadow.camera.farShapes);
  view.prepareFrame(0);
  assert.deepEqual(marked(), [false, false, true], "only the far cascade");
  assert.equal(view.cascades[2].userData.stale, true, "which is drawn again");
  view.prepareFrame(0, true);
  assert.deepEqual(marked(), [false, false, false], "a photo's shadows are whole");
  assert.equal(view.farRange("traffic"), null, "and so are its cars");

  view.prepareFrame(0);
  const [inward, outward] = view.farRange("traffic");
  assert.ok(
    Math.abs(inward - FAR_DETAIL.low.traffic[0]) < 0.01 && Math.abs(outward - FAR_DETAIL.low.traffic[1]) < 0.01,
  );
  view.drawingBufferSize.y = 300;
  view.setDetailScale(0.25);
  view.prepareFrame(0);
  const [near, far] = view.farRange("traffic");
  assert.ok(near >= KEEP_M - 1e-9 && far > near, `${near} to ${far} m in a small window at the least detail`);
  view.setDetailScale(1);
  view.drawingBufferSize.y = 900;
  view.prepareFrame(0);

  // The fleet takes that range: a car past it wears the cheaper body, and its own again on High.
  const world = actorWorld({ potholes: { enabled: false } });
  const { CAR } = await import("../static/js/sim/vehicle.js");
  const car = { id: "n1", x: outward + 20, y: 0, psi: 0, v: 0, delta: 0, spec: CAR, color: 0x335577, style: 0 };
  const actors = mountActorViews(view, world, { vehicles: [car] });
  const body = () => {
    actors.reconcile?.();
    actors.updateVehicles(1 / 60, false, 1, null, 0);
    let far = null;
    view.scene.traverse((o) => {
      if (o.userData.farShapes) far = !!o.userData.farBody;
    });
    return far;
  };
  assert.equal(body(), true, "a car past the range");
  view.post = post();
  view.setQuality("high");
  view.prepareFrame(0);
  assert.equal(first.preset ?? second.preset, null);
  assert.deepEqual(marked(), [false, false, false], "High's shadows are whole");
  assert.equal(body(), false, "its own body on High");
}

console.log(
  "far detail: every cheaper shape covers its own, the far shadow draws it, and the view hands out the preset",
);
process.exit(0);
