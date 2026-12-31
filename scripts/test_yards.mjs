// Compare clearance and placement across yard LODs, winter cover and both batching paths.
import assert from "./safe_assert.mjs";
import { THREE, loadMap, patched } from "./k2_render_world_env.mjs";
import { checkGround } from "./yard_ground_check.mjs";
import { MAPS as neighbourhoods, streetBands } from "./yard_plan_check.mjs";

const { saskatoon: SASKATOON, ...MAPS } = neighbourhoods;

const { setMultiDraw } = await import("../static/js/render/batching.js");
const { buildingSteps } = await import("../static/js/render/buildings.js");
const { parkedCarSteps } = await import("../static/js/render/cars.js");
const { FAR_DETAIL, KEEP_M, farDetail } = await import("../static/js/render/far-detail.js");
const { streetFurniture } = await import("../static/js/render/furniture.js");
const { MIRROR_SKIP_LAYER } = await import("../static/js/render/reflection.js");
const { buildSurroundings, outskirtsOf } = await import("../static/js/render/surroundings.js");
const { inWater, waterBodies, waterFinder } = await import("../static/js/render/water.js");
const { BUILT, DRIVE, GroundGrid, KEEP, Nearby } = await import("../static/js/render/yard-grid.js");
const { KIT_KINDS, YardKit, shaderEdits, yardMaterialSteps } = await import("../static/js/render/yard-kit.js");
const { GROUND_M, packPieces } = await import("../static/js/render/yard-pack.js");
const { BACK_KINDS, BACK_TOP_M, PIECES, SURFACES, YARD_TOP_M, yardPlanSteps } = await import(
  "../static/js/render/yard-plan.js"
);
const { YARD_STYLES, yardStyle } = await import("../static/js/render/yard-styles.js");
const { LotCars, YARD_GROUND, walksOf, yardGroundMaterial, yardSteps } = await import("../static/js/render/yards.js");
const { LAYER } = await import("../static/js/render/scene.js");
const { atOnce } = await import("../static/js/slices.js");

const matrix = new THREE.Matrix4(),
  p = new THREE.Vector3();

// A concave outline spans three batches of scanlines. Horizontal edges land on cell centres.
// A driveway crosses its notch and overlaps the building without erasing its flags.
for (const cell of [0.5, 1, 2]) {
  const grid = new GroundGrid(cell);
  const ring = (points) => points.map(([x, y]) => [x * cell, y * cell]);
  const wall = ring([
    [-4, -131.5],
    [6, -131.5],
    [7.3, 130.5],
    [3, 130.5],
    [3, -2.5],
    [-1, -2.5],
    [-1, 130.5],
    [-4, 130.5],
  ]);
  const drive = ring([
    [-2, -3],
    [1, -3],
    [1, 4],
    [-2, 4],
  ]);
  grid.polygon(wall, BUILT);
  grid.polygon(drive, KEEP | DRIVE);
  for (let j = -133; j <= 131; j++)
    for (let i = -5; i <= 8; i++) {
      const x = (i + 0.5) * cell,
        y = (j + 0.5) * cell;
      const flags = inWater([{ outer: wall, holes: [] }], x, y) ? BUILT : 0;
      const apron = inWater([{ outer: drive, holes: [] }], x, y) ? KEEP | DRIVE : 0;
      assert.equal(grid.at(x, y), flags | apron, `yard grid at ${x}, ${y}`);
    }
  for (const x of [-2, -0.5, 0, 0.25, 1, 5])
    for (const y of [-128 * cell, -1.5, 0, 1, 130 * cell])
      for (const r of [0.24, 0.3, 0.4, 0.5, 1])
        for (const mask of [DRIVE, BUILT])
          assert.equal(grid.hitsSquare(x, y, r, mask), grid.hits(x, y, 1, 0, r, r, mask), "fence clearance");
}

// --- the shapes ---
// (snow lies on top of a piece in winter, a hand deep at most: vertices marked SNOW in yard-kit.js)
const SNOW = 2,
  CAP_M = 0.15;
// The gables and the snow on each slope face outwards at both ends of the ridge.
function checkRoof(kind, { attributes: { position, normal, soft } }) {
  const gables = new Set(),
    snow = new Set();
  for (let i = 0; i < position.count; i += 4) {
    const corners = [i, i + 1, i + 2, i + 3];
    const x = position.getX(i);
    if (!corners.every((j) => position.getX(j) === x && position.getY(j) > 1.75)) continue;
    assert.ok(
      corners.every((j) => normal.getX(j) * x > 0),
      `${kind} roof end at ${x}`,
    );
    if (soft.getX(i) === SNOW) snow.add(`${Math.sign(x)},${Math.sign(position.getZ(i))}`);
    else gables.add(Math.sign(x));
  }
  assert.equal(gables.size, 2, kind);
  assert.equal(snow.size, 4, kind);
}
for (const id of Object.keys(YARD_STYLES)) {
  const kit = new YardKit(yardStyle(id));
  for (const kind of KIT_KINDS) {
    const { hl, hw, top } = PIECES[kind];
    // (only what stands behind the houses is taller than a metre: yard_plan_check.mjs)
    assert.ok(top <= (BACK_KINDS.has(kind) ? BACK_TOP_M : YARD_TOP_M), kind);
    for (let v = 0; v < (kind === "post" ? 5 : 12); v++) {
      const levels = kit.levels(kind, v);
      if (kind === "shed" || kind === "climber") checkRoof(kind, levels[0]);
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
const plan = atOnce(
  yardPlanSteps(map, {
    id,
    shapes: buildings.userData.shapes,
    doors: buildings.userData.doors,
    keep: walksOf(buildings),
    water: outskirtsOf(map).water,
    furniture: streetFurniture(map),
  }),
);
checkGround(id, plan.ground);
checkWater(id, waterBodies(map), 1500);
assert.ok(plan.ground.filter(({ surface }) => surface === "asphalt").length > 50, "lots are paved");
// --- a lot's entrance: the curb drops to a letdown, with an apron across the grass, and nothing else moves ---
{
  const { clearOpenings, roadSteps } = await import("../static/js/render/roads.js");
  const { fixedScenery, streetOpenings } = await import("../static/js/render/street-space.js");
  const { analyzeStreets } = await import("../static/js/map/scenery.js");
  const { headingAt, offsetPoint } = await import("../static/js/map/mapdata.js");
  const { FIELD_FAR, FIELD_NEAR, lawnFieldSteps } = await import("../static/js/render/lawn.js");
  const { CURB, GUTTER, streetOf } = await import("../static/js/map/streets.js");
  const { RibbonPath } = await import("../static/js/map/ribbon.js");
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
  const fixed = fixedScenery(map);
  const walks = cut.filter(walk),
    original = plain.filter(walk);
  const probe = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  probe.layers.enableAll();
  const aprons = new Set();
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
  // every corner of a letdown drawn on the walks themselves
  const letdowns = (meshes) =>
    meshes.filter(walk).flatMap((mesh) => {
      const { position: p, normal: n, aWalk: w } = mesh.geometry.attributes;
      return Array.from({ length: p.count }, (_, i) => i)
        .filter((i) => w.getX(i) > 1.5)
        .map((i) => ({
          x: p.getX(i),
          y: -p.getZ(i),
          nx: n.getX(i),
          ny: -n.getZ(i),
          across: w.getX(i),
          along: w.getY(i),
        }));
    });
  const down = letdowns(cut);
  assert.ok(down.length > letdowns(plain).length, "the entrances add letdowns to the walks beside the curb");
  // (a triangle facing down is culled, and nothing shows)
  let turned = 0;
  for (let i = 0; i < down.length; i += 3) {
    const [a, b, c] = down.slice(i, i + 3);
    if ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) <= 0) turned++;
  }
  assert.equal(turned, 0, `${turned} of ${down.length / 3} triangles of the letdowns face down`);
  // (nor may one lean away from a headlight anywhere in a low beam's reach: it would go black at night on ground that
  // is flat. The lamp is 0.72 m up, and the beam's light on the ground fades in over its first 0.005)
  const { BEAM } = await import("../static/js/render/night-lights.js");
  const lean = Math.max(...down.map((v) => Math.hypot(v.nx, v.ny)));
  assert.ok(lean < 0.72 / BEAM.low.range - 0.005, `a letdown leans ${lean.toFixed(4)}, dark in far headlights`);
  let cuts = 0,
    raised = 0,
    lowered = 0,
    dipped = 0,
    grassy = 0;
  for (const [edgeId, bySide] of plan.entrances)
    for (const sign of [-1, 1])
      for (const { s, half } of bySide[sign]) {
        const e = map.edges.get(edgeId);
        const lat = (sign > 0 ? e.asphalt[1] : e.asphalt[0]) + sign * GUTTER;
        const [x, y] = offsetPoint(e, s, lat);
        cuts++;
        if (before(x, y, half - 1.2)) raised++;
        if (!after(x, y, half - 1.2)) lowered++;
        const [verge, wide] = streetOf(e);
        if (!verge) {
          // (with no grass to cross, the walk itself dips: a scored panel between two flares, each tilted its own way)
          const [mx, my] = offsetPoint(e, s, lat + sign * (CURB + 0.2 * wide));
          const dip = down.filter((v) => Math.hypot(v.x - mx, v.y - my) < half + 1.2);
          if (!dip.length) continue; // (too near a corner for its slopes)
          dipped++;
          // (on the walk's own line, which turns with the street at a bend)
          const path = new RibbonPath(e.pts);
          for (const end of [-half, half]) {
            const [fx, fy] = path.at(s + end, lat + sign * CURB);
            const off = Math.min(...dip.map((v) => Math.hypot(v.x - fx, v.y - fy)));
            assert.ok(off < 0.002, `the letdown at ${edgeId}, ${s} is ${off.toFixed(3)} m off the walk`);
          }
          const h = headingAt(e.pts, e.cum, s);
          const tilt = (v) => v.nx * Math.cos(h) + v.ny * Math.sin(h);
          assert.ok(dip.some((v) => tilt(v) > 0.001) && dip.some((v) => tilt(v) < -0.001), `flares at ${edgeId}, ${s}`);
          assert.ok(
            dip.some((v) => (v.nx * Math.sin(h) - v.ny * Math.cos(h)) * sign < -0.001),
            `the letdown at ${edgeId}, ${s} falls to the road`,
          );
          assert.ok(
            dip.every((v) => v.across >= 2 && v.across <= 3 && Math.abs(v.along) <= 2),
            `its place in the letdown at ${edgeId}, ${s}`,
          );
          continue;
        }
        grassy++;
        for (const [a, b] of clearOpenings(fixed, e, s, half, sign)) {
          aprons.add(sign);
          for (const depth of [0.2, 0.5, 0.8]) {
            const [px, py] = offsetPoint(e, s + (a + b) / 2, lat + sign * (CURB + depth * verge));
            probe.ray.origin.set(px, 1, -py);
            assert.equal(probe.intersectObjects(original, false).length, 0, "grass before the lot");
            assert.ok(probe.intersectObjects(walks, false).length > 0, `apron at ${edgeId}, ${s}, side ${sign}`);
          }
        }
      }
  assert.equal(aprons.size, 2, "clear entrances on both sides of the street");
  assert.ok(
    grassy > 20 && dipped >= (cuts - grassy) * 0.9,
    `${dipped} of ${cuts - grassy} entrances with no grass dip the walk`,
  );

  // The lawn wears at the edge of a lot's paving as beside a walk: the paving is in the lawn's field.
  const field = atOnce(lawnFieldSteps(map, { entrances: plan.entrances }));
  const walkAt = (x, y) => {
    const [i, j] = [Math.floor((x - field.x0) / field.cell), Math.floor((y - field.y0) / field.cell)];
    return field.data[(j * field.width + i) * 4 + 1] * ((FIELD_FAR - FIELD_NEAR) / 255) + FIELD_NEAR;
  };
  const inField = ({ x, y }) =>
    Math.min(
      x - field.x0,
      y - field.y0,
      field.x0 + field.width * field.cell - x,
      field.y0 + field.height * field.cell - y,
    ) > 40;
  const covered = plan.lots.filter(inField); // (a few lots stand past its end, on plain grass)
  const bareField = atOnce(lawnFieldSteps(map));
  let unworn = 0,
    trodden = 0;
  for (const { at, u, v, W, front, back } of covered) {
    // (while the grass between the sidewalk and the lot stays as it was, away from the apron: both edges are so near
    // that the field cannot tell them apart)
    for (const a of [1, W - 1]) {
      const [x, y] = [0, 1].map((k) => at[k] + u[k] * a + v[k] * 1.25);
      const k = Math.floor((y - field.y0) / field.cell) * field.width + Math.floor((x - field.x0) / field.cell);
      if (bareField.data[k * 4 + 1] - field.data[k * 4 + 1] > 13) trodden++; // (half a metre nearer)
    }
    // (the texel over the middle of its back edge, at most one from it)
    const [x, y] = [0, 1].map((k) => at[k] + (u[k] * W) / 2 + v[k] * back);
    if (walkAt(x, y) > field.cell || walkAt(x - v[0] * (back - front) * 0.5, y - v[1] * (back - front) * 0.5) > 0)
      unworn++;
  }
  assert.ok(trodden <= covered.length * 0.05, `${trodden} pockets of grass before the lots read as worn through`);
  assert.ok(
    covered.length > 100 && unworn === 0,
    `${unworn} of ${covered.length} lots have no edge in the lawn's field`,
  );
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
const required = contents(other, KEEP_M - 10);
assert.ok(required.length > 0, "High still draws nearby pieces in a small window");
let matched = 0;
for (const pose of contents(pieces, KEEP_M - 10)) if (pose === required[matched]) matched++;
assert.equal(matched, required.length, "Low includes each nearby pose, including repeats");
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
  const mine = busy.cars.map((car) => parked.userData.instances.get(car));
  const [{ lod: cells }] = mine;
  const all = [cells, lotCars];
  const FAR = 160; // (past Low's limits, inside High's)
  const from = (away, expected, scenery = all, lens = 1, photo = false) => {
    const view = camera(busy.x + away, 2, -busy.y);
    for (const one of scenery) one.update(view, photo, lens);
    // A fresh load selects the level without any lot hiding. Geometry IDs belong to each part's own batch.
    const instances = expected && atOnce(parkedCarSteps(busy.cars)).userData.instances;
    const fresh = instances?.get(busy.cars[0]).lod;
    if (fresh) {
      set(expected, fresh);
      // Approaching the lot from afar uses the inward wheel-detail threshold.
      if (away === 0) fresh.update(camera(busy.x + FAR, 2, -busy.y));
      fresh.update(view, photo, lens);
    }
    for (const [i, { index }] of mine.entries()) {
      const reference = fresh?.objects[instances.get(busy.cars[i]).index];
      const { parts } = cells.objects[index];
      if (reference) assert.equal(parts.length, reference.parts.length, `car ${i} has all its parts`);
      if (reference && away === FAR && lens === 1) assert.equal(reference.level, fresh.limits.length);
      const far = expected === "low" && reference.level === fresh.limits.length;
      if (far) {
        assert.ok(
          parts.some(({ ids, farId }) => farId >= 0 && farId !== ids.at(-1)),
          "Low's plainer shape",
        );
        assert.ok(
          parts.some(({ farId }) => farId < 0),
          "wheels are part of the trim on Low",
        );
      }
      for (const { batch, id, ids, farId } of parts) {
        const shape = batch.getVisibleAt(id) ? batch.getGeometryIdAt(id) : -1;
        const want = !reference ? -1 : far ? farId : ids[reference.level];
        assert.equal(shape, want, `car ${i}, ${batch.name}, ${away} m at ${lens}x, ${expected ?? "hidden"}`);
      }
    }
  };
  from(FAR, "high");
  set("low", cells);
  from(FAR, "low", [cells]);
  set("low", lotCars);
  from(FAR);
  from(FAR + 1); // The cars' own levels do not bring the lot back.
  from(0, "low");
  from(FAR);
  set("high", ...all);
  from(FAR, "high");
  set("low", ...all);
  from(FAR);
  from(FAR, "high", all, 1, true); // Photos ignore Low.
  from(FAR);
  from(0, "low", [lotCars, cells]);
  from(FAR);
  from(FAR, "low", all, 2);
  from(KEEP_M - 2, "low", all, 0.2);
}

// --- the ground under them ---
// From anywhere on the road, in any window and on either setting, whatever is drawn has the ground it was planned on,
// and no ground is left out close to the car.
{
  const [tiles] = named(yards, "Yard ground detail");
  const faces = new Nearby(4); // the triangles of ground by the 4 m squares they touch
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
        const corner = batch.geometry.index.getX(indexStart + k);
        const surface = SURFACES[Math.round(batch.geometry.attributes.yard.getW(corner) * 255)];
        faces.add({ face, i, surface }, face);
      }
    }
  const under = (x, y, required) => {
    const found = new Set();
    let covered = !required;
    for (const { face, i, surface } of faces.at(x, y)) {
      const side = face.map(([ax, ay], k) => {
        const [bx, by] = face[(k + 1) % 3];
        return (bx - ax) * (y - ay) - (by - ay) * (x - ax);
      });
      if (side.every((d) => d >= 0)) {
        found.add(i);
        if (surface === required) covered = true;
      }
    }
    if (!covered) assert.fail(`missing ${required} at ${x}, ${y}`);
    return found;
  };
  const band = streetBands(map);
  const checked = new Set();
  const groups = lod.objects.map(({ pieces: { place, looks, look }, from, count }) => {
    const found = new Set();
    for (let k = from; k < from + count; k++) {
      const x = place[k * 5],
        y = place[k * 5 + 1];
      const { kind } = looks[look[k]];
      const surface =
        kind === "stop" ? "asphalt" : kind === "table" ? "paver" : band(x, y) === "verge" ? "mulch" : null;
      if (surface) checked.add(surface);
      for (const i of under(x, y, surface)) found.add(i);
    }
    return [...found];
  });
  assert.deepEqual([...checked].sort(), ["asphalt", "mulch", "paver"], "wheel stops, verge beds and patio tables");
  assert.ok(
    groups.flat().some((i) => i >= CHUNKS),
    "the back yards' things stand on their own ground",
  );
  const paved = lotCars.lots.map(({ x, z }) => records.find((lot) => lot.x === x && lot.y === -z));
  assert.equal(
    paved.reduce((n, lot) => n + lot.cars.length, 0),
    cars.length,
  );
  const stalls = paved.map((lot) => [...new Set(lot.cars.flatMap(({ x, y }) => [...under(x, y, "asphalt")]))]);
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
// square a frame, and holds its old shapes until then. Park at a square that gets both batches.
const joinKey = atOnce(packPieces(plan.later, GROUND_M)).keys.find((key) => squares.squares.has(key));
const joining = squares.squares.get(joinKey);
assert.ok(joining !== undefined, "a front square also gets back-yard pieces");
const parkedView = camera(joining.x, 2, joining.z);
set("high", wide, squares);
for (const one of [wide, squares]) one.update(parkedView);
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
const original = squares.cells.filter(({ mesh }) => drawn.has(mesh));
const stale = original.filter((cell) => cell.stale);
assert.ok(stale.includes(joining), "the square under the car has new pieces");
for (let k = 0; k <= stale.length; k++) {
  if (k) squares.update(parkedView);
  for (const cell of original) {
    const { mesh } = cell;
    assert.ok(mesh.visible && groundVertices(mesh) > 0, `no gap at frame ${k}`);
    assert.equal(mesh.geometry !== drawn.get(mesh), stale.includes(cell) && !cell.stale, "wait for its turn");
  }
  assert.equal(stale.filter((cell) => !cell.stale).length, k, "one square rebuilt per frame");
}
assert.equal(filled().length, drawn.size);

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
