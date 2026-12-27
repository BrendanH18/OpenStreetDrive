// Check how cities vary their house fronts and storefronts.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { names } from "./drive_lab_maps.mjs";
import { loadMap } from "./k2_render_world_env.mjs";
import { streetBands } from "./yard_plan_check.mjs";

const { buildBuildings, FootprintIndex } = await import("../static/js/render/buildings.js");
const { boxPolygon, buildingShapes } = await import("../static/js/map/building-scenery.js");
const { CITY_STYLES } = await import("../static/js/render/city-identity.js");
const { FACADE_STYLES } = await import("../static/js/render/textures.js");
const { HOUSE_LOOKS, lookOf, pick } = await import("../static/js/render/house-looks.js");
const { NEAR_TRIM_M, trimBuilder } = await import("../static/js/render/near-trim.js");
const { farDetail } = await import("../static/js/render/far-detail.js");
const { NAMES, shopTexture } = await import("../static/js/render/storefronts.js");
const { PORCH_ROOFS } = await import("../static/js/render/house-fronts.js");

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

// --- a street in each: what stands there, and where ---
const HEADROOM = 2.1, // an awning, a sign or a canopy may hang over the sidewalk above this
  FOOT = 0.35; // (and a downspout's foot kicks out below this)
const EXPECT = {
  kitsilano: { dormers: 300, stoops: 20, specials: 60, shopfronts: 0 },
  montreal: { stairs: 60, rows: 400 },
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
