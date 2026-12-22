// How the gardens, fences and parking lots are drawn (render/yards.js, yard-kit.js):
// - every shape fits the size the planner keeps clear for it, with its winter snow on top, and gets plainer with
//   distance;
// - a map's yards are one batch of ground and one of pieces, the same on every build. The batch of pieces
//   holds the groups near the car and no others, through a drive, a jump and changes to Low and back;
// - Low draws them less far out (render/far-detail.js), and the same ones near the car; a photo ignores it;
// - the packed ground stays on its plan, faces up and is placed where it was planned, with and without
//   WEBGL_multi_draw (yard_plan_check.mjs asks that of every bundled map);
// - without multi-draw, squares of pieces are merged near the car only, and freed behind it;
// - the pieces are never drawn in the wet road's mirror, and wide shadow cameras skip them;
// - the cars of a lot far away are left out and come back, on Low too, where a parked car has another shape;
// - no car, plant or fence is drawn without the paving or the bed under it, in any size of window;
// - every shader edit still finds its text in Three and in the weather and reflection patches.
// Also: with multi-draw the distant city (surroundings.js) is one batch per material, with the same
// buildings, roofs and trees in the same places as the instanced one; and the quick water lookup gives the
// slow one's answers.
// node --experimental-default-type=module scripts/test_yards.mjs
import assert from "./safe_assert.mjs";
import { SASKATOON, THREE, loadMap, patched } from "./k2_render_world_env.mjs";
import { checkGround } from "./yard_ground_check.mjs";

const MAPS = {
  winnipeg: "19bb885c9cae",
  edmonton: "3e794edbefcb",
  halifax: "49db0d437c8c",
  toronto: "4a96d42cb3f2",
  kitsilano: "623b012bc8b5",
  mount_pleasant: "7165f1c807a8",
  quebec_city: "8e99888cb743",
  calgary: "a53c5bcf6438",
  montreal: "bb9df59633e0",
  ottawa: "d25b07def0d2",
  victoria: "d7454a9751b7",
};

const { setMultiDraw } = await import("../static/js/render/batching.js");
const { buildingSteps } = await import("../static/js/render/buildings.js");
const { parkedCarSteps } = await import("../static/js/render/cars.js");
const { FAR_DETAIL, KEEP_M, farDetail } = await import("../static/js/render/far-detail.js");
const { streetFurniture } = await import("../static/js/render/furniture.js");
const { MIRROR_SKIP_LAYER } = await import("../static/js/render/reflection.js");
const { buildSurroundings, outskirtsOf } = await import("../static/js/render/surroundings.js");
const { inWater, waterBodies, waterFinder } = await import("../static/js/render/water.js");
const { KIT_KINDS, YardKit, shaderEdits, yardMaterialSteps } = await import("../static/js/render/yard-kit.js");
const { BACK_KINDS, BACK_TOP_M, PIECES, YARD_TOP_M, yardPlanSteps } = await import("../static/js/render/yard-plan.js");
const { YARD_STYLES, yardStyle } = await import("../static/js/render/yard-styles.js");
const { LotCars, YARD_GROUND, walksOf, yardGroundMaterial, yardSteps } = await import("../static/js/render/yards.js");
const { LAYER } = await import("../static/js/render/scene.js");
const { atOnce } = await import("../static/js/slices.js");

const matrix = new THREE.Matrix4(),
  p = new THREE.Vector3();

// --- the shapes ---
// (snow lies on top of a piece in winter, a hand deep at most: vertices marked SNOW in yard-kit.js)
const SNOW = 2,
  CAP_M = 0.15;
assert.deepEqual([...KIT_KINDS].sort(), Object.keys(PIECES).sort());
for (const id of Object.keys(YARD_STYLES)) {
  const kit = new YardKit(yardStyle(id));
  for (const kind of KIT_KINDS) {
    const { hl, hw, top } = PIECES[kind];
    // (only what stands behind the houses is taller than a metre: yard_plan_check.mjs)
    assert.ok(top <= (BACK_KINDS.has(kind) ? BACK_TOP_M : YARD_TOP_M), kind);
    for (let v = 0; v < (kind === "post" ? 5 : 12); v++) {
      const levels = kit.levels(kind, v);
      const triangles = levels.map((g) => (g ? g.index.count / 3 : 0));
      assert.ok(triangles[0] > 0 && triangles[0] <= 100, `${kind}: ${triangles}`);
      assert.ok(triangles[0] >= triangles[1] && triangles[1] >= triangles[2], `${kind} gets plainer: ${triangles}`);
      assert.ok(triangles[2] <= 16, `${kind} is a sketch far away: ${triangles}`);
      for (const geometry of levels.filter(Boolean)) {
        const { position, soft } = geometry.attributes;
        for (const cap of [false, true]) {
          const box = new THREE.Box3();
          for (let i = 0; i < position.count; i++)
            if ((soft.getX(i) === SNOW) === cap) box.expandByPoint(p.fromBufferAttribute(position, i));
          if (box.isEmpty()) continue;
          const { min, max } = box;
          assert.ok(
            max.y <= top + (cap ? CAP_M : 0.02) && min.y >= -0.2,
            `${kind} ${v}: ${min.y.toFixed(2)} to ${max.y.toFixed(2)} m high`,
          );
          assert.ok(Math.max(-min.x, max.x) <= hl + 0.1, `${kind} ${v}: ${max.x.toFixed(2)} m long`);
          assert.ok(Math.max(-min.z, max.z) <= hw + 0.1, `${kind} ${v}: ${max.z.toFixed(2)} m wide`);
        }
      }
    }
  }
}

const planOf = (map, id, buildings = atOnce(buildingSteps(map, {}))) =>
  atOnce(
    yardPlanSteps(map, {
      id,
      shapes: buildings.userData.shapes,
      doors: buildings.userData.doors,
      keep: walksOf(buildings),
      water: outskirtsOf(map).water,
      furniture: streetFurniture(map),
    }),
  );
function checkWater(id, bodies, reach) {
  const wet = waterFinder(bodies);
  let same = 0;
  const step = reach / 25;
  for (let i = 0; i < 2500; i++) {
    const [x, y] = [(i % 50) * step - reach + 0.37, Math.floor(i / 50) * step - reach + 0.41];
    same += wet(x, y) === inWater(bodies, x, y);
  }
  assert.equal(same, 2500, `${id}: the quick water lookup is right`);
}
const square = (r, x = 0) => [
  [x - r, -r],
  [x + r, -r],
  [x + r, r],
  [x - r, r],
];
const lakes = [{ outer: square(60), holes: [square(20, -25), square(9, 30)] }];
lakes.push({ outer: square(5, 30), holes: [] }); // (a pond on an island)
checkWater("a lake with islands", lakes, 80);
for (const [id, key] of Object.entries(MAPS)) checkWater(id, waterBodies(loadMap(key)), 1500);

// --- a map with multi-draw ---
const map = loadMap(SASKATOON);
const id = "saskatoon";
const buildings = atOnce(buildingSteps(map, {}));
const plan = planOf(map, id, buildings);
checkGround(id, plan.ground);
checkWater(id, waterBodies(map), 1500);
assert.ok(plan.ground.filter(({ surface }) => surface === "asphalt").length > 50, "lots are paved");
// --- a lot's entrance: the curb drops to a letdown, with an apron across the grass, and nothing else moves ---
{
  const { roadSteps } = await import("../static/js/render/roads.js");
  const { streetOpenings } = await import("../static/js/render/street-space.js");
  const { analyzeStreets } = await import("../static/js/map/scenery.js");
  const { pointAt, headingAt } = await import("../static/js/map/mapdata.js");
  const pack = JSON.stringify(map.pack);
  const openings = () => JSON.stringify([...streetOpenings(map, analyzeStreets(map).streets)]);
  const shared = openings();
  const plain = atOnce(roadSteps(map)).group.children,
    cut = atOnce(roadSteps(map, { entrances: plan.entrances })).group.children;
  assert.ok(JSON.stringify(map.pack) === pack && openings() === shared, "the map and the street furniture's gaps stay");
  // (the kerb faces and the walks change, and only they)
  const face = (mesh) => mesh.material?.userData.surface === "curb" && mesh.renderOrder === 0;
  const walk = (mesh) => mesh.renderOrder === LAYER.sidewalk;
  assert.equal(cut.length, plain.length, "the same meshes");
  const same = (a, b) => {
    const p = a.geometry?.getAttribute("position")?.array,
      q = b.geometry?.getAttribute("position")?.array;
    return p === q || (p?.length === q?.length && p.every((v, i) => v === q[i]));
  };
  const moved = plain.filter((mesh, i) => !face(mesh) && !walk(mesh) && !same(mesh, cut[i])).length;
  assert.equal(moved, 0, "the asphalt, stop lines, markings and plates are as they were");
  const size = (meshes, which) =>
    meshes.filter(which).reduce((n, mesh) => n + mesh.geometry.getAttribute("position").count, 0);
  assert.ok(size(cut, walk) > size(plain, walk), "an apron across the grass at each");
  const faces = (meshes) => {
    const near = new Map();
    for (const mesh of meshes.filter(face)) {
      const p = mesh.geometry.getAttribute("position"),
        n = mesh.geometry.getAttribute("normal");
      for (let i = 0; i < p.count; i += 6)
        if (Math.abs(n.getY(i)) < 0.5) {
          const key = `${Math.floor(p.getX(i) / 10)},${Math.floor(-p.getZ(i) / 10)}`;
          if (!near.has(key)) near.set(key, []);
          near.get(key).push([p.getX(i), -p.getZ(i)]);
        }
    }
    return (x, y, r) => {
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++)
          for (const [fx, fy] of near.get(`${Math.floor(x / 10) + i},${Math.floor(y / 10) + j}`) ?? [])
            if (Math.hypot(fx - x, fy - y) < r) return true;
      return false;
    };
  };
  const [before, after] = [faces(plain), faces(cut)];
  let cuts = 0,
    raised = 0,
    lowered = 0;
  for (const [edgeId, bySide] of plan.entrances)
    for (const sign of [-1, 1])
      for (const { s, half } of bySide[sign]) {
        const e = map.edges.get(edgeId);
        const p = pointAt(e.pts, e.cum, s),
          h = headingAt(e.pts, e.cum, s);
        const lat = sign > 0 ? e.asphalt[1] + 0.3 : e.asphalt[0] - 0.3;
        const [x, y] = [p[0] + Math.sin(h) * lat, p[1] - Math.cos(h) * lat];
        cuts++;
        if (before(x, y, half - 1.2)) raised++;
        if (!after(x, y, half - 1.2)) lowered++;
      }
  assert.ok(cuts > 20 && raised === cuts && lowered === cuts, `${lowered} of ${cuts} lot entrances lowered`);
}

// (with the side and back yards, which a drive adds once its street is ready)
const build = (later = true) => {
  const root = atOnce(yardSteps(map, { id, buildings }));
  if (later) atOnce(root.userData.later());
  return root;
};
const set = (quality, ...scenery) => scenery.forEach((one) => one.setFarDetail(farDetail(quality)));
const REACH = { high: 210, low: (FAR_DETAIL.low.yard[0] + FAR_DETAIL.low.yard[1]) / 2 };
const named = (root, name) => root.children.filter((child) => child.name === name);
const camera = (x, y, z) => ({ position: new THREE.Vector3(x, y, z) });

setMultiDraw(true);
const yards = build();
const [pieces] = named(yards, "Yards");
const [ground] = named(yards, "Yard ground");
const [lod] = named(yards, "Yard detail");
assert.deepEqual(
  ["Yards", "Yard ground", "Back yard ground"].map((name) => named(yards, name).length),
  [1, 1, 1],
  "three draws",
);
const [behind] = named(yards, "Back yard ground");
const [backGround] = named(behind, "Yard ground");
const [backTiles] = named(behind, "Yard ground detail");
assert.equal(backGround.material, ground.material, "the same ground");
assert.equal(ground.renderOrder, YARD_GROUND);
assert.ok(YARD_GROUND < LAYER.sidewalk && YARD_GROUND > LAYER.water, "over the lawns, under the sidewalks");
const skipped = 1 << MIRROR_SKIP_LAYER;
assert.equal(pieces.layers.mask, skipped, "a wet road's mirror leaves the pieces out");

const { x: cx, y: cy } = plan.pieces[Math.floor(plan.pieces.length / 2)];
// what the batch draws (within so many metres of the middle), as sorted text: each piece's pose, colour and shape
const contents = (batch, within = Infinity) => {
  const color = new THREE.Color();
  const out = [];
  for (let i = 0; i < batch.instanceCount; i++) {
    if (!batch.getVisibleAt(i)) continue;
    batch.getMatrixAt(i, matrix);
    if (Math.hypot(matrix.elements[12] - cx, matrix.elements[14] + cy) > within) continue;
    batch.getColorAt(i, color);
    const pose = [...matrix.elements, ...color].map((v) => Math.round(v * 1000)).join();
    out.push(`${pose}/${batch.getGeometryIdAt(i)}`);
  }
  return out.sort();
};
// Every planned piece well within the reach is drawn, and none far beyond it. (A fence's end posts are left
// out of its far sketch.)
const kit = new YardKit(yardStyle(id));
const placeAt = (x, y) => `${Math.fround(x).toFixed(2)},${Math.fround(y).toFixed(2)}`;
const standing = (x, y, reach) => {
  const want = new Map();
  for (const piece of plan.pieces) {
    const away = Math.hypot(piece.x - x, piece.y - y);
    if (away < reach * 1.1 + 20)
      want.set(placeAt(piece.x, piece.y), away < reach * 0.9 - 10 && kit.levels(piece.kind, piece.v).every(Boolean));
  }
  let strangers = 0;
  const seen = new Map();
  for (let i = 0; i < pieces.instanceCount; i++) {
    if (!pieces.getVisibleAt(i)) continue;
    pieces.getMatrixAt(i, matrix);
    p.setFromMatrixPosition(matrix);
    const key = placeAt(p.x, -p.z);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    if (!want.has(key)) strangers++;
  }
  const missing = [...want].filter(([key, close]) => close && !seen.has(key)).length;
  return { strangers, missing, drawn: seen.size };
};
assert.equal(contents(pieces).length, 0, "nothing is placed before the first frame");
lod.update(camera(cx, 2, -cy));
const start = contents(pieces);
const near = standing(cx, cy, REACH.high);
assert.deepEqual([near.strangers, near.missing], [0, 0], "the pieces near the car stand where they were planned");
assert.ok(near.drawn > 300 && pieces.maxInstanceCount < plan.pieces.length / 3, `${pieces.maxInstanceCount} places`);
const shown = () =>
  lod
    .levelCounts()
    .slice(0, 3)
    .reduce((a, b) => a + b, 0);
const high = shown();
assert.ok(high > 20 && high < lod.objects.length / 2, `${high} of ${lod.objects.length} groups near the car`);

const again = build();
named(again, "Yard detail")[0].update(camera(cx, 2, -cy));
assert.ok(contents(named(again, "Yards")[0]).join() === start.join(), "the same street after a restart");

// the shadow cameras: the wide ones skip the pieces
const inShadow = (half) => {
  const sun = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 500);
  sun.position.set(cx, 100, -cy);
  sun.lookAt(cx, 0, -cy);
  sun.updateMatrixWorld();
  pieces.onBeforeShadow({}, pieces, sun, sun, pieces.geometry, pieces.material, null);
  return pieces._multiDrawCount;
};
assert.ok(inShadow(20) > 0, "a near shadow map draws the pieces in it");
assert.equal(inShadow(150), 0, "a wide one leaves them out");

// a drive, with the setting changed on the way
const rooms = new Set();
let quality = "high";
for (let k = 1; k <= 300; k++) {
  if (k % 100 === 0) set((quality = k === 100 ? "low" : "high"), lod);
  const [x, y] = [cx + 2.5 * k, cy + 100 * Math.sin(k / 40)];
  lod.update(camera(x, 2, -y));
  rooms.add(pieces.maxInstanceCount);
  if (k % 50 && k !== 101 && k !== 201) continue;
  const { strangers, missing } = standing(x, y, REACH[quality]);
  assert.deepEqual([strangers, missing], [0, 0], `frame ${k} of a drive on ${quality}`);
}
assert.ok(rooms.size <= 4 && Math.max(...rooms) < plan.pieces.length / 3, `places: ${[...rooms]}`);
lod.update(camera(cx + 1e6, 2, -cy));
assert.deepEqual([shown(), contents(pieces).length], [0, 0], "nothing far away");
assert.equal(lod.free.length, pieces.instanceCount, "every place is free again");
set("low", lod);
lod.update(camera(cx, 2, -cy));
const low = shown();
assert.ok(low > 0 && low < high * 0.6, `Low draws ${low} groups where High draws ${high}`);
assert.ok(contents(pieces).length < start.length * 0.6);
const unused = named(again, "Yard detail")[0];
const other = named(again, "Yards")[0];
unused.update(camera(cx, 2, -cy));
const beside = contents(pieces, KEEP_M);
assert.ok(
  beside.length > 20 && beside.join() === contents(other, KEEP_M).join(),
  `Low draws the same ${beside.length} pieces within ${KEEP_M} m`,
);
// (a small window and the smallest detail scale bring Low's own distances closer, but not inside that)
for (const one of [lod, unused]) one.setDetailScale(0.25);
for (const one of [lod, unused]) one.update(camera(cx, 2, -cy), false, 0.5);
assert.ok(contents(pieces, KEEP_M - 10).length >= contents(other, KEEP_M - 10).length, "nor is any left out there");
for (const one of [lod, unused]) {
  one.setDetailScale(1);
  for (const k of [1e6, 0]) one.update(camera(cx + k, 2, -cy), true);
}
assert.ok(contents(pieces).join() === contents(other).join(), "a photo on Low is a photo on High");
lod.update(camera(cx, 2, -cy));
assert.equal(shown(), low, "and Low comes back after it");
const squaresOfGround = (root) => {
  const [tiles] = named(root, "Yard ground detail");
  tiles.update(camera(cx, 2, -cy));
  return tiles.levelCounts()[0];
};
const wideOpen = squaresOfGround(yards);
set("low", named(yards, "Yard ground detail")[0]);
const few = squaresOfGround(yards);
assert.ok(few > 0 && few < wideOpen * 0.6, `${few} squares of ground on Low, ${wideOpen} on High`);
set("high", lod, named(yards, "Yard ground detail")[0]);
for (const k of [0, 1e6, 0]) lod.update(camera(cx + k, 2, -cy));
for (const k of [1e6, 0]) unused.update(camera(cx + k, 2, -cy));
assert.ok(contents(pieces).join() === contents(other).join(), "after all that the street is the one a new drive sees");
// Low holds only what it draws when the drive starts there
const small = build();
set("low", named(small, "Yard detail")[0]);
named(small, "Yard detail")[0].update(camera(cx, 2, -cy));
assert.ok(named(small, "Yards")[0].maxInstanceCount < Math.min(...rooms), "a smaller table on Low");

// --- the cars in the lots ---
const { cars, lots: records } = yards.userData;
assert.equal(cars.length, plan.cars.length);
const parked = atOnce(parkedCarSteps(cars));
const handles = cars.map((car) => parked.userData.instances.get(car));
assert.ok(handles.every(Boolean), "every lot car has an instance");
const lotCars = new LotCars(records, parked);
const visible = () => handles.filter(({ lod: cells, index: n }) => !cells.objects[n].hidden).length;
const busy = records.reduce((a, b) => (b.cars.length > a.cars.length ? b : a));
lotCars.update(camera(busy.x, 2, -busy.y));
const close = visible();
assert.ok(close >= busy.cars.length && close < cars.length, `${close} of ${cars.length} lot cars near`);
lotCars.update(camera(busy.x + 1e5, 2, -busy.y));
assert.equal(visible(), 0);
lotCars.update(camera(busy.x, 2, -busy.y));
// (a lot between the two limits stays as it was)
assert.ok(visible() >= busy.cars.length && visible() <= close, "they come back");
// On Low a parked car far away has a plainer shape of its own, and its lot is left out sooner than that. Every
// order of hiding a car, changing its shape and changing the setting leaves it drawn as a fresh load would.
{
  const own = new Set(busy.cars);
  const mine = cars.flatMap((car, i) => (own.has(car) ? [handles[i]] : []));
  const [{ lod: cells }] = mine;
  // the shapes one lot's cars draw: none, their own farthest ones, or Low's
  const look = () => {
    const kinds = new Set();
    for (const { lod: at, index } of mine)
      for (const { batch, id: n, ids, farId } of at.objects[index].parts) {
        if (!batch.getVisibleAt(n)) continue;
        const shape = batch.getGeometryIdAt(n);
        kinds.add(shape === farId && farId !== ids.at(-1) ? "Low's" : "own");
      }
    return [...kinds].sort().join() || "none";
  };
  const from = (away, scenery, lens = 1) => {
    for (const one of scenery) one.update(camera(busy.x + away, 2, -busy.y), false, lens);
    return look();
  };
  const all = [cells, lotCars];
  const FAR = 160; // (past Low's limits, inside High's)
  assert.equal(from(FAR, all), "own", "High draws them from afar");
  set("low", cells);
  assert.equal(from(FAR, [cells]), "Low's", "a parked car's plainer shape");
  set("low", lotCars);
  assert.equal(from(FAR, all), "none", "Low leaves out a lot that far away");
  assert.equal(from(FAR + 1, all), "none", "and the cars' own levels do not bring it back");
  assert.equal(from(0, all), "own", "they come back beside the car");
  assert.equal(from(FAR, all), "none");
  set("high", ...all);
  assert.equal(from(FAR, all), "own", "High shows them again, in High's shapes");
  set("low", ...all);
  assert.equal(from(FAR, all), "none", "and Low hides them again");
  for (const one of all) one.update(camera(busy.x + FAR, 2, -busy.y), true);
  assert.equal(look(), "own", "a photo on Low has them");
  assert.equal(from(FAR, all), "none");
  assert.equal(from(0, [lotCars, cells]), "own", "in either order");
  assert.equal(from(FAR, all), "none");
  assert.equal(from(FAR, all, 2), "own", "a longer lens or a taller window reaches farther");
  assert.notEqual(from(KEEP_M - 2, all, 0.2), "none", "and a small one never inside 40 m");
}

// --- the ground under them ---
// From anywhere on the road, in any window and on either setting, whatever is drawn has the ground it was planned on,
// and no ground is left out close to the car.
{
  const [tiles] = named(yards, "Yard ground detail");
  const SIZE = 4;
  const key = (x, y) => Math.floor(x / SIZE) * 65536 + Math.floor(y / SIZE);
  const faces = new Map(); // the triangles of ground by the 4 m squares they touch
  const corners = []; // each chunk's
  // (the front yards' batch and the side and back yards': a chunk is batch * CHUNKS + its number)
  const batches = [ground, backGround];
  const CHUNKS = 1 << 20;
  for (const [b, batch] of batches.entries())
    for (let n = 0; n < batch.instanceCount; n++) {
      const i = b * CHUNKS + n;
      batch.getMatrixAt(n, matrix);
      const { indexStart, indexCount } = batch.getGeometryRangeAt(batch.getGeometryIdAt(n));
      const at = [];
      for (let k = indexStart; k < indexStart + indexCount; k++) {
        p.fromBufferAttribute(batch.geometry.getAttribute("position"), batch.geometry.index.getX(k));
        p.applyMatrix4(matrix);
        at.push([p.x, -p.z]);
      }
      corners[i] = at;
      for (let k = 0; k < at.length; k += 3) {
        const face = at.slice(k, k + 3);
        const [xs, ys] = [face.map(([x]) => x), face.map(([, y]) => y)];
        for (let x = Math.min(...xs); x < Math.max(...xs) + SIZE; x += SIZE)
          for (let y = Math.min(...ys); y < Math.max(...ys) + SIZE; y += SIZE) {
            if (!faces.has(key(x, y))) faces.set(key(x, y), []);
            faces.get(key(x, y)).push({ face, i });
          }
      }
    }
  const under = (x, y) => {
    const found = new Set();
    for (const { face, i } of faces.get(key(x, y)) ?? []) {
      const side = face.map(([ax, ay], k) => {
        const [bx, by] = face[(k + 1) % 3];
        return (bx - ax) * (y - ay) - (by - ay) * (x - ax);
      });
      if (side.every((d) => d >= 0)) found.add(i); // (they all face up)
    }
    return [...found];
  };
  const standing = ({ pieces: { place }, from, count }) =>
    Array.from({ length: count }, (_, k) => [place[(from + k) * 5], place[(from + k) * 5 + 1]]);
  const groups = lod.objects.map((group) => [...new Set(standing(group).flatMap(([x, y]) => under(x, y)))]);
  assert.ok(
    groups.flat().some((i) => i >= CHUNKS),
    "the back yards' things stand on their own ground",
  );
  const paved = lotCars.lots.map(({ x, z }) => records.find((lot) => lot.x === x && lot.y === -z));
  const stalls = paved.map((lot) => [...new Set(lot.cars.flatMap(({ x, y }) => under(x, y)))]);
  assert.ok(stalls.every((found) => found.length) && groups.flat().length > 1000, "there is ground under them");
  const spots = [...map.edges.values()].map(({ pts }) => pts[Math.floor(pts.length / 2)]);
  const every = Math.ceil(spots.length / 60);
  for (const setting of ["low", "high"]) {
    set(setting, lod, lotCars, tiles, backTiles);
    for (const lens of [0.6, 1, 1.6]) {
      const bare = { lots: 0, groups: 0, near: 0 };
      for (let k = 0; k < spots.length; k += every) {
        const [x, y] = spots[k];
        for (const one of [lod, lotCars, tiles, backTiles]) one.update(camera(x, 2, -y), false, lens);
        const gone = (i) => !batches[Math.floor(i / CHUNKS)].getVisibleAt(i % CHUNKS);
        bare.lots += stalls.filter((found, i) => lotCars.lots[i].shown && found.some(gone)).length;
        bare.groups += groups.filter((found, i) => lod.objects[i].level < 3 && found.some(gone)).length;
        corners.forEach((at, i) => {
          if (gone(i) && at.some(([a, b]) => Math.hypot(a - x, b - y) < KEEP_M)) bare.near++;
        });
      }
      assert.deepEqual(bare, { lots: 0, groups: 0, near: 0 }, `${setting}, lens ${lens}: ${JSON.stringify(bare)}`);
    }
  }
  set("high", lod, lotCars, tiles, backTiles);
}

// --- without multi-draw ---
setMultiDraw(false);
const plain = build(false);
assert.deepEqual(
  [plain.userData.cars.length, plain.userData.lots.length],
  [0, 0],
  "no lot cars where each would cost draws",
);
const [squares] = named(plain, "Yard detail");
const [wide] = named(plain, "Yard ground detail");
const filled = () => squares.children.filter((mesh) => mesh.visible);
assert.equal(filled().length, 0, "nothing is merged before the first frame");
assert.ok(
  squares.children.every((mesh) => mesh.layers.mask === skipped),
  "nor does the mirror draw these",
);
squares.update(camera(cx, 2, -cy));
// (Three frees a geometry's buffers only when told to)
let merged = 0,
  freed = 0;
const watch = (mesh) => {
  merged++;
  mesh.geometry.addEventListener("dispose", () => freed++);
};
filled().forEach(watch);
const first = filled().length;
assert.ok(first > 1 && first <= 12, `${first} squares near the car`);
assert.ok(filled().every((mesh) => mesh.geometry.getAttribute("position").count > 0));
assert.ok(
  filled().some((mesh) => mesh.castShadow) && filled().some((mesh) => !mesh.castShadow),
  "shadows from the nearest",
);
// (towards the middle of the yards, wherever the plan's middle piece is)
const xs = plan.pieces.map(({ x }) => x).sort((a, b) => a - b);
const toward = Math.sign(xs[xs.length >> 1] - cx) || 1;
for (let k = 1; k <= 40; k++) {
  const before = filled();
  squares.update(camera(cx + toward * k * 5, 2, -cy));
  const added = filled().filter((mesh) => !before.includes(mesh));
  added.forEach(watch);
  assert.ok(added.length <= 1, "at most one square is merged in a frame while driving");
}
squares.update(camera(cx + 1e5, 2, -cy));
assert.equal(filled().length, 0);
assert.ok(
  squares.children.every((mesh) => mesh.geometry.getAttribute("position").count === 0),
  "and dropped behind it",
);
assert.ok(merged > first && freed === merged, `${freed} of ${merged} merged squares are freed`);
wide.update(camera(cx, 2, -cy));
const tiles = wide.children.filter((mesh) => mesh.visible).length;
assert.ok(tiles > 0 && tiles < wide.children.length, `${tiles} of ${wide.children.length} squares of ground`);
set("low", wide, squares);
for (const one of [wide, squares]) one.update(camera(cx, 2, -cy));
const fewer = wide.children.filter((mesh) => mesh.visible).length;
assert.ok(fewer > 0 && fewer < tiles, `${fewer} of those ${tiles} on Low`);
assert.equal(filled().length, first, "the pieces stop short of Low's distance as it is");
wide.update(camera(cx, 2, -cy), false, 2);
assert.ok(wide.children.filter((mesh) => mesh.visible).length > fewer, "more of them through a longer lens");
wide.update(camera(cx, 2, -cy));
for (const one of [wide, squares]) one.update(camera(cx, 2, -cy), true);
assert.equal(wide.children.filter((mesh) => mesh.visible).length, tiles, "a photo on Low has them all");
// The side and back yards join the squares of pieces and of ground: one merged already is merged again, a
// square a frame, and holds its old shapes until then.
set("high", wide, squares);
for (const one of [wide, squares]) one.update(camera(cx, 2, -cy));
const [ownSquares, ownGround] = [squares.children.length, wide.children.length];
const drawn = new Map(filled().map((mesh) => [mesh, mesh.geometry]));
const groundVertices = (mesh) => mesh.geometry.getAttribute("position").count;
const groundBefore = new Map(wide.children.map((mesh) => [mesh, groundVertices(mesh)]));
atOnce(plain.userData.later());
assert.equal(named(plain, "Back yard ground").length, 0, "no more draws of ground");
assert.equal(plain.userData.counts.pieces, plan.pieces.length);
assert.equal(
  squares.cells.reduce((n, { parts }) => n + parts.reduce((m, { from, to }) => m + to - from, 0), 0),
  plan.pieces.length,
  "every piece is in a square",
);
assert.ok(squares.children.length < ownSquares * 1.1, `${ownSquares} squares, then ${squares.children.length}`);
assert.ok(wide.children.length < ownGround * 1.2, `${ownGround} squares of ground, then ${wide.children.length}`);
assert.ok(
  [...groundBefore].some(([mesh, n]) => groundVertices(mesh) > n),
  "the back yards' ground is in the squares there were",
);
const stale = [...drawn].filter(([mesh]) => squares.cells.find((cell) => cell.mesh === mesh).stale);
assert.ok(stale.length > 0, "the squares near the car have new pieces");
let remade = 0;
for (let k = 0; k < stale.length; k++) {
  squares.update(camera(cx, 2, -cy));
  const now = [...drawn].filter(([mesh, geometry]) => mesh.geometry !== geometry).length;
  assert.ok(now - remade <= 1, "one square a frame");
  remade = now;
}
assert.equal(remade, stale.length, "each merged again");
assert.ok(filled().length === drawn.size && stale.every(([mesh]) => mesh.visible), "none is left out while it waits");

// --- the shader edits ---
const warnings = [];
const { warn } = console;
console.warn = (text) => warnings.push(text);
assert.equal(shaderEdits("a b", [["b", "$&c"]]), "a $&c");
shaderEdits("a", [["z", "b"]]);
assert.equal(warnings.splice(0).length, 1, "an edit that finds nothing says so");
const { material, depth } = atOnce(yardMaterialSteps());
const groundMaterial = yardGroundMaterial();
const [shader, plants, shadows] = [patched(groundMaterial), patched(material), patched(depth, "depth")];
console.warn = warn;
assert.deepEqual(warnings, [], "every edit finds its text");
assert.match(shader.vertexShader, /vec3 objectNormal = vec3\( 0\.0, 1\.0, 0\.0 \)/);
assert.match(shader.vertexShader, /yardAt = batchingMatrix \* yardAt/);
assert.match(shader.fragmentShader, /diffuseColor\.rgb \*= yardTone/);
assert.match(shader.fragmentShader, /yardHard \* border \* reflStrength/, "only hard ground mirrors the sky in rain");
assert.match(shader.fragmentShader, /max\( roughnessFactor, 0\.84 \), roughnessFactor, yardHard/);
// (the weather reads this define, and needs the name it stands for)
assert.equal(groundMaterial.defines.SNOW_TRACK, "yardTrack");
const order = [/float yardTrack/, /#ifdef SNOW_TRACK\s/, /snowCover \* SNOW_TRACK\b/].map((text) =>
  shader.fragmentShader.search(text),
);
assert.ok(order[0] > 0 && order[1] > order[0] && order[2] > order[1], "snow lies on the surface, thinner on paving");
for (const { vertexShader } of [plants, shadows])
  assert.match(vertexShader, /transformed\.y \*= .* uSnow.*soft > 1\.5 \? 0\.0 : max\( soft, 0\.0 \)/);
// (white snow over the piece's own tint, not tinted by it)
const tint = plants.fragmentShader.split("#include <color_fragment>");
assert.equal(tint.length, 2, "the tint is applied once");
assert.ok(!plants.fragmentShader.includes("vColor.rgb"));
assert.ok(!tint[0].includes("snowColor, ") && tint[1].includes("mix(diffuseColor.rgb, snowColor"));
for (const name of ["faceDirection", "nonPerturbedNormal"])
  assert.ok(THREE.ShaderChunk.normal_fragment_begin.includes(name), `Three still has ${name}`);

// --- the distant city ---
const poses = (root) => {
  const found = {};
  root.traverse((mesh) => {
    const n = mesh.isBatchedMesh ? mesh.instanceCount : mesh.count;
    if (!n || !/^(Surrounding|Distant) /.test(mesh.name)) return;
    const name = mesh.name === "Distant trees" ? "Surrounding trees" : mesh.name; // (one batch)
    found[name] ??= [];
    const color = new THREE.Color();
    for (let i = 0; i < n; i++) {
      mesh.getMatrixAt(i, matrix);
      if (mesh.isBatchedMesh || mesh.instanceColor) mesh.getColorAt(i, color);
      found[name].push([...matrix.elements, ...color].map((v) => Math.round(v * 100)).join());
    }
  });
  for (const list of Object.values(found)) list.sort();
  return found;
};
const instanced = buildSurroundings(map);
const apart = poses(instanced);
setMultiDraw(true);
const batched = buildSurroundings(map);
const together = poses(batched);
assert.deepEqual(Object.keys(together).sort(), Object.keys(apart).sort());
for (const [name, list] of Object.entries(apart)) {
  assert.ok(list.length > 100, `${name}: ${list.length}`);
  assert.equal(together[name].length, list.length, name);
  assert.ok(
    list.every((pose, i) => pose === together[name][i]),
    `${name}: the batch stands where the instances stood`,
  );
}
const count = (root) => root.children.filter((mesh) => /^(Surrounding|Distant) /.test(mesh.name)).length;
assert.equal(count(batched), 3, "one draw each for the buildings, roofs and trees");
assert.ok(count(instanced) > count(batched));
setMultiDraw(false);
console.log(
  `yards OK: ${plan.pieces.length} pieces, ${high} groups near on High and ${low} on Low, ${first} squares merged`,
);
process.exit(0);
