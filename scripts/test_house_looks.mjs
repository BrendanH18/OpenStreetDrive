// Check how cities vary their house fronts and storefronts.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { names } from "./drive_lab_maps.mjs";
import { loadMap } from "./k2_render_world_env.mjs";
import { streetBands } from "./yard_plan_check.mjs";

const { buildBuildings, DOOR, FootprintIndex, houseDoors, wallEdges } = await import(
  "../static/js/render/buildings.js"
);
const { walksOf } = await import("../static/js/render/yards.js");
const { obbPolygonOverlap } = await import("../static/js/sim/collision.js");
const { boxPolygon, buildingShapes } = await import("../static/js/map/building-scenery.js");
const { CITY_STYLES } = await import("../static/js/render/city-identity.js");
const { apronSites } = await import("../static/js/render/street-space.js");
const { FACADE_STYLES } = await import("../static/js/render/textures.js");
const { HOUSE_LOOKS, lookOf, pick } = await import("../static/js/render/house-looks.js");
const { NEAR_TRIM_M, trimBuilder } = await import("../static/js/render/near-trim.js");
const { farDetail } = await import("../static/js/render/far-detail.js");
const { NAMES, shopTexture } = await import("../static/js/render/storefronts.js");
const { PLEX_FLOOR, PORCH_ROOFS, plexEntry } = await import("../static/js/render/house-fronts.js");
const { decodeDoor, facadeWallsOf, keyOf } = await import("./facade_layout.mjs");

// --- the looks ---
const POSTS = ["craftsman", "turned", "square", "pier"];
for (const [id, style] of Object.entries(CITY_STYLES))
  assert.ok(Object.hasOwn(HOUSE_LOOKS, style.look), `${id}'s look`);
for (const name of [...Object.keys(HOUSE_LOOKS), "none"]) {
  const look = lookOf(name);
  // (the facade atlas holds the styles its city uses, 4 MB each)
  assert.ok(Object.keys(look.styles).length <= 3, `${name}: at most three kinds of wall`);
  for (const [shares, known] of [
    [look.styles, FACADE_STYLES.house],
    [look.porch, PORCH_ROOFS],
    [look.posts, POSTS],
  ]) {
    assert.ok(
      Object.keys(shares).every((key) => known.includes(key)),
      `${name}: ${Object.keys(shares)}`,
    );
    assert.ok(Math.abs(Object.values(shares).reduce((a, b) => a + b, 0) - 1) < 1e-9, `${name}: shares of a whole`);
  }
  assert.ok(look.signs in NAMES, `${name}: the language of its shops`);
}
const tally = { a: 0, b: 0 };
for (let key = 0; key < 4000; key++) tally[pick({ a: 0.75, b: 0.25 }, key, 5)]++;
assert.ok(Math.abs(tally.a / 4000 - 0.75) < 0.03, "a look's shares are the shares of its houses");

function trimGeometry(nearTrim) {
  const builder = trimBuilder();
  for (const cell of nearTrim.cells) for (const f of cell.fronts) for (const draw of f.draw) draw(builder);
  return builder.toGeometry();
}

// A pair of doors on a straight wall split at the edge of a bay. The flight needs both
// pieces of wall, enough yard, and a walk to the sidewalk that starts at the first tread.
function flight(side, { blocked = false, yard = 3.2, porch = false, offWall = false } = {}) {
  const kit = { detail: trimBuilder(), near: [], snow: [], tread: {}, wallH: 9.6, clear: () => true, reserve() {} };
  const wall = { l: 3, on: [3, 3], nx: 1, ny: 0 };
  const pair = { x: 0, y: 0, length: yard + 0.14, entrance: { wall, at: 1.5 } };
  const walk = (p) => (Math.sign(p.y) === side ? { ...p, length: pair.length - p.x, width: 1 } : null);
  let entry;
  if (porch) {
    const axis = { ux: 1, uy: 0, cy: 0 };
    const boxes = [
      { ...axis, part: "porch", cx: 1, hl: 1, hw: 2.3 },
      { ...axis, part: "porch_roof", cx: 1.15, hl: 1.3, hw: 2.55 },
      { ...axis, part: "door", cx: offWall ? 0.4 : 0.03, hl: 0.03, hw: 0.5, z0: 0.62, z1: 2.7 },
      ...[0, 1, 2].map((k) => ({ ...axis, part: "porch_step", cx: 2.16 + k * 0.3, hl: 0.16, hw: 0.7 })),
    ];
    const [door] = houseDoors([{ p: [0, -3], q: [0, 3], l: 6, s0: 0, run: { l: 6 } }], boxes);
    const sites = new FootprintIndex(boxes.map(boxPolygon));
    // A neighbour's step just inside the old roof line, behind the start of the walk.
    if (blocked) sites.add([boxPolygon({ ...axis, cx: 2.2, cy: side * 1.8, hl: 0.1, hw: 0.3 })]);
    entry = plexEntry(kit, boxes, door, null, walk, sites);
  } else entry = plexEntry(kit, [], null, pair, walk, { overlaps: () => blocked });
  const tops = [];
  for (const draw of kit.near)
    draw({
      box() {},
      quad(a, b, c, d, _uv, colour, out) {
        if (colour === kit.tread && out?.[2] === 1) tops.push([a, b, c, d]);
      },
    });
  return { tops, entry, snow: kit.snow };
}
for (const side of [-1, 1]) {
  const { tops, entry, snow } = flight(side);
  assert.equal(tops.length, 14);
  assert.equal(entry.levels, 2);
  assert.deepEqual(
    snow.map(({ slab }) => slab.z),
    [PLEX_FLOOR, PLEX_FLOOR + 3],
  );
  const { path } = entry;
  assert.equal(Math.sign(path.y), side);
  assert.ok(Math.abs(path.x + path.length - 3.34) < 1e-6);
  assert.ok(Math.abs(tops[0][0][0] - path.x) < 1e-6);
  assert.ok(Math.abs((tops[0][0][1] + tops[0][1][1]) / 2 - path.y) < 1e-6);
  const span = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let turns = 0;
  for (const [k, [a, b, c, d]] of tops.entries()) {
    assert.ok(Math.abs(span(a, b) - 0.86) < 1e-6, "the stair keeps its width through the bend");
    assert.ok(span(a, d) > 0.04 && span(b, c) > 0.04, "even the inside of a winder has depth");
    if (span(b, c) - span(a, d) > 0.05) turns++;
    const bottom = k ? tops[k - 1][0][2] : 0.045;
    assert.ok(a[2] - bottom > 0.19 && a[2] - bottom < 0.2, "a regular rise");
    if (k) assert.ok(span(a, tops[k - 1][3]) + span(b, tops[k - 1][2]) < 1e-6, "tread edges meet in plan");
  }
  assert.ok(turns >= 3, "the stair winds round the turn");
  const landing = tops.at(-1)[2];
  assert.ok(Math.abs(landing[1] - side * (snow[0].slab.hl + 0.04)) < 1e-6);
  assert.ok(PLEX_FLOOR - landing[2] > 0.19 && PLEX_FLOOR - landing[2] < 0.2);
}
for (const side of [-1, 1]) {
  const { tops, entry, snow } = flight(side, { porch: true });
  assert.equal(tops.length, 14);
  assert.equal(entry.stairSide, side);
  assert.equal(entry.levels, 2);
  assert.ok(Math.abs(tops.at(-1)[2][1] - side * 0.68) < 1e-6, "the landing clears the casing");
  assert.ok(snow[0].slab.hl > Math.abs(snow[0].slab.cy) + DOOR.half + DOOR.case, "the slab spans the door");
  for (const [x, y, z] of tops.flat())
    if (z < 0.62) assert.ok(x >= 2 && side * y > 0.83, "the bottom steps clear the deck and the porch steps");
}
for (const options of [
  { blocked: true },
  { yard: 1.3 },
  { porch: true, blocked: true },
  { porch: true, offWall: true },
]) {
  const { tops, entry } = flight(1, options);
  assert.equal(tops.length, 0, "no stair to a blocked site, over a narrow yard or at a door off its wall");
  if (options.offWall) assert.equal(entry.levels, 0);
  assert.equal(entry.path, undefined);
}

// --- a street in each: what stands there, and where ---
const HEADROOM = 2.1, // an awning, a sign or a canopy may hang over the sidewalk above this
  FOOT = 0.35; // (and a downspout's foot kicks out below this)
const EXPECT = {
  kitsilano: { dormers: 300, stoops: 20, specials: 60, shopfronts: 0 },
  montreal: { stairs: 700, rows: 400 },
  toronto: { dormers: 60, bays: 10, stoops: 100 },
  quebec_city: { dormers: 60, stoops: 40 },
};
const cities = process.argv[2]?.split(",") ?? Object.keys(EXPECT);
for (const id of cities) {
  const map = loadMap(names[id]),
    style = CITY_STYLES[id];
  const options = {
    houseColors: style.houses,
    frontage: style.frontage,
    trims: style.trims,
    doors: style.doors,
    look: style.look,
  };
  const before = JSON.stringify(buildingShapes(map));
  const group = buildBuildings(map, options);
  assert.ok(JSON.stringify(buildingShapes(map)) === before, `${id}: the map's buildings are not touched`);
  const { counts, nearTrim, shapes } = group.userData;
  if (id === "montreal") {
    const faces = facadeWallsOf(group);
    const occupied = new FootprintIndex([...shapes.map((s) => s.pts), ...apronSites(map).map(boxPolygon)]);
    const walks = new FootprintIndex(walksOf(group));
    const ownRoof = new Map();
    for (const s of shapes)
      for (const b of s.boxes) {
        if (b.stair) continue;
        const poly = boxPolygon(b);
        if (b.part === "porch_roof") ownRoof.set(s, poly);
        occupied.add([poly]);
      }
    let porch = 0,
      paired = 0;
    for (const shape of shapes) {
      const { i, pts, boxes } = shape;
      const stair = boxes.find((b) => b.stair);
      const source = group.userData.facadeWalls.get(shape);
      const edges = wallEdges(pts);
      if (!stair && !source.some((w) => decodeDoor(w.door).levels)) continue;
      const deck = boxes.some((b) => b.part === "porch");
      const hasDoor = pts.some((p, k) => {
        const wall = faces.get(`${keyOf(...p)}>${keyOf(...pts[(k + 1) % pts.length])}`);
        if (!wall) return false;
        const d = decodeDoor(wall.door);
        if (d.kind !== (deck ? 0 : 2) || !d.levels) return false;
        assert.ok(Math.abs(wall.door - source[k].door) < 0.002, "the uploaded door stays within 2 mm");
        const half = DOOR.half + DOOR.case;
        // (a door may stand across a point where the wall runs straight on)
        return d.at - half >= 0 && d.at + half <= edges[k].run.l;
      });
      assert.ok(hasDoor, `Montréal house ${i}: the entire upper door fits its wall`);
      if (!stair) continue;
      // Check the actual walk triangles and every other footprint independently of placement.
      // One paving slab (two triangles) should meet the pad at the foot. The reservation reaches
      // 1 cm past the pad in front and back to the wall, which can jog slightly at a joint.
      const { cx, cy, ux, uy, hl, hw } = stair;
      const box = { center: [cx, cy], heading: Math.atan2(uy, ux), halfLength: hl - 0.001, halfWidth: hw - 0.01 };
      const overlaps = (poly) => obbPolygonOverlap(box, poly);
      const reach = Math.hypot(hl, hw);
      assert.ok(
        !occupied.some(cx, cy, reach, (poly) => poly !== ownRoof.get(shape) && overlaps(poly)),
        `Montréal house ${i}: the stair fits in the yard`,
      );
      occupied.add([boxPolygon(stair)]);
      let joins = 0;
      walks.some(cx, cy, reach, (poly) => {
        if (overlaps(poly)) joins++;
        return false;
      });
      assert.equal(joins, 2, `Montréal house ${i}: only its own walk meets the flight`);
      if (deck) porch++;
      else paired++;
    }
    assert.equal(porch + paired, counts.stairs);
    assert.ok(porch > 200 && paired > 500, "flights serve both porches and paired entrances");
  }
  for (const [what, least] of Object.entries(EXPECT[id] ?? {}))
    assert.ok(counts[what] >= least, `${id}: ${counts[what]} ${what}, at least ${least}`);
  if (counts.signs) {
    const atlas = shopTexture(id === "montreal" || id === "quebec_city" ? "fr" : "en");
    assert.ok(
      group.children.some((m) => m.material.map === atlas && m.geometry.attributes.uv.array.some((v) => v > 0)),
      `${id}: its shops are named in its language`,
    );
  }

  // the fine trim is drawn as the car comes near, and dropped again
  const camera = { position: { x: 1e5, z: 1e5 } };
  nearTrim.update(camera);
  const [shownFar] = nearTrim.levelCounts();
  assert.equal(shownFar, 0, `${id}: no trim is drawn far away`);
  const front = nearTrim.cells.find((cell) => cell.fronts.some((f) => f.draw.length));
  camera.position = { x: front.x, z: front.z };
  nearTrim.update(camera);
  assert.ok(front.mesh.visible, `${id}: the trim beside the car is drawn`);
  assert.ok(nearTrim.levelCounts()[0] < nearTrim.cells.length / 2, `${id}: and little else`);
  // on Low its shadow is in the closest map alone, whose texels are fine enough for it
  for (const [quality, casts] of [
    ["high", [true, true, true]],
    ["low", [true, false, false]],
  ]) {
    nearTrim.setFarDetail(farDetail(quality));
    nearTrim.update(camera);
    const { mesh } = front;
    const drawn = [18, 50, 130].map((right) => {
      mesh.onBeforeShadow(null, mesh, null, { right }, mesh.geometry);
      const { start } = mesh.geometry.drawRange;
      mesh.onAfterShadow(null, mesh, null, { right }, mesh.geometry);
      return start === 0;
    });
    assert.deepEqual(drawn, casts, `${id}: the trim's shadows on ${quality}`);
    assert.equal(mesh.geometry.drawRange.start, 0, `${id}: and all of it in view`);
  }
  camera.position = { x: front.x + 60 + NEAR_TRIM_M[1], z: front.z };
  nearTrim.update(camera);
  assert.ok(!front.mesh.visible, `${id}: and dropped behind it`);

  // nothing below head height stands on the road or the sidewalk, but where the map itself has a wall or a porch
  const index = new FootprintIndex(shapes.map((s) => s.pts));
  const mapped = shapes.flatMap((s) => s.boxes.filter((b) => !b.stair && !b.id?.startsWith("stoop_")));
  index.add(mapped.map((b) => boxPolygon(b)));
  const bands = streetBands(map);
  const seen = new Set();
  let points = 0;
  const stray = [];
  const check = (x, y, z, of) => {
    if (!(z > FOOT && z < HEADROOM)) return;
    const at = `${Math.round(x * 5)},${Math.round(y * 5)}`;
    if (seen.has(at)) return;
    seen.add(at);
    points++;
    const where = bands(x, y, 0.25);
    if ((where === "road" || where === "sidewalk") && !index.near(x, y, 0.35))
      stray.push([of, where, x.toFixed(1), y.toFixed(1), z.toFixed(2)]);
  };
  for (const mesh of group.children) {
    if (!mesh.isMesh || mesh.name === "Garden walks" || mesh.material.map?.name === "hedge") continue;
    const p = mesh.geometry.getAttribute("position");
    for (let k = 0; k < p.count; k++) check(p.getX(k), -p.getZ(k), p.getY(k), "walls and trim");
  }
  const trim = trimGeometry(nearTrim);
  const p = trim.getAttribute("position");
  let finite = true;
  for (let k = 0; k < p.count; k++) {
    finite &&= Number.isFinite(p.getX(k) + p.getY(k) + p.getZ(k));
    check(p.getX(k), -p.getZ(k), p.getY(k), "near trim");
  }
  assert.ok(finite, `${id}: the trim has no broken corner`);
  console.log(
    `${id}: ${points} places round its buildings, ${stray.length} on the street; ` +
      ["stoops", "stairs", "streetDoors", "dormers", "bays", "rows", "specials", "shopfronts", "lobbies"]
        .map((what) => `${what} ${counts[what] ?? 0}`)
        .join(", "),
  );
  assert.equal(stray.length, 0, `${id}: ${JSON.stringify(stray.slice(0, 8))}`);

  // the same streets again, to the last corner
  if (id === cities[0]) {
    const again = buildBuildings(loadMap(names[id]), options);
    assert.deepEqual(again.userData.counts, counts);
    const buffers = ({ attributes, index }) => [index?.array, ...Object.values(attributes).map((a) => a.array)];
    const compare = (a, b, label) => assert.ok(isDeepStrictEqual(buffers(a), buffers(b)), `${id}: same ${label}`);
    assert.equal(again.children.length, group.children.length);
    for (const [i, mesh] of group.children.entries()) compare(mesh.geometry, again.children[i].geometry, `mesh ${i}`);
    compare(trim, trimGeometry(again.userData.nearTrim), "near trim");
  }
}
process.exit(0);
