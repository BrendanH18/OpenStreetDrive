// Facade details on buildings (render/buildings.js): roof trim (a pitched roof's fascia and soffit,
// a block's cornice, a flat roof's cap) never crosses a window row of the facade texture, and the
// balconies of apartment towers vary from block to block instead of repeating one grid.
import assert from "node:assert/strict";
import { loadMap } from "./k2_render_world_env.mjs";
import { names } from "./drive_lab_maps.mjs";

const B = await import("../static/js/render/buildings.js");
const { FACADE_STYLES, FACADE_TILE, facadeLayout } = await import("../static/js/render/textures.js");
const { buildingShapes } = await import("../static/js/map/building-scenery.js");
const { flagPoles } = await import("../static/js/render/flags.js");
const { streetHouses, reservedSites } = await import("../static/js/render/street-fronts.js");
const { outskirtsOf } = await import("../static/js/render/surroundings.js");

// The openings as the texture paints them (textures.js facadeTile): the frame around the glass,
// the sill under it and, on brick, the lintel over it. Worked out here from the layout, not taken
// from buildings.js.
function openings(kind, style) {
  const frame = style === "curtain" ? 0.05 : 0.09;
  return facadeLayout(kind, style).map(({ y, h }) => [y - frame * 2.4, y + h + frame * 3]);
}
function hitsOpening(kind, style, z0, z1) {
  for (const [lo, hi] of openings(kind, style))
    for (let t = Math.floor(z0 / FACADE_TILE) - 1; t <= Math.floor(z1 / FACADE_TILE) + 1; t++)
      if (z0 < hi + t * FACADE_TILE - 1e-6 && z1 > lo + t * FACADE_TILE + 1e-6) return true;
  return false;
}
// What hangs below the top of the walls, from the geometry's own numbers: the fascia's foot
// (zE - EAVE_FASCIA) under a pitched roof, the cornice on a block, the cap on a flat house.
function trimBand(shape, style) {
  const { wallH, section } = B.wallTop(shape, style);
  if (shape.pitched) return [section.zE - B.EAVE_FASCIA, wallH];
  return [wallH - (shape.kind === "block" ? B.corniceTall(style) : 0.05), wallH];
}

// --- the sweep: every form, style and height ---
let swept = 0,
  moved = 0,
  crossedBefore = 0,
  shift = 0;
for (const kind of ["house", "block"])
  for (const style of FACADE_STYLES[kind]) {
    const forms =
      kind === "house"
        ? [{ pitched: false }].concat(
            Array.from({ length: 29 }, (_, k) => ({ pitched: true, hw: 1.5 + k * 0.25, hl: 6 + k * 0.3 })),
          )
        : [{ pitched: false }];
    for (const form of forms)
      for (let h = kind === "house" ? 2.5 : 3; h <= (kind === "house" ? 13 : 70); h += 0.07)
        for (const i of form.pitched ? [0, 1, 2, 3, 5, 8, 13, 21] : [0]) {
          const shape = { h, kind, i, pitched: form.pitched, r: form.pitched ? { hw: form.hw, hl: form.hl } : null };
          const [z0, z1] = trimBand(shape, style);
          assert.equal(
            hitsOpening(kind, style, z0, z1),
            false,
            `${kind} ${style} h=${h.toFixed(2)} trim crosses a window`,
          );
          const { wallH, section } = B.wallTop(shape, style);
          // the old wall height, for the record of what moved
          const first = form.pitched ? Math.max(2.8, h - Math.min(4.2, form.hw * 0.7)) : h;
          const old = form.pitched
            ? [B.roofSection(form.hw, first, i).zE - B.EAVE_FASCIA, first]
            : [h - (kind === "block" ? B.corniceTall(style) : 0.05), h];
          if (hitsOpening(kind, style, ...old)) crossedBefore++;
          if (Math.abs(wallH - first) > 1e-9) moved++;
          shift += Math.abs(wallH - first);
          // at most one window row, never below a storey's height, and the roof follows the walls
          assert.ok(Math.abs(wallH - first) < 3, `${kind} ${style} h=${h}: moved ${wallH - first}`);
          assert.ok(wallH >= Math.min(first, 2.8) - 1e-9);
          if (form.pitched) {
            assert.ok(section.top > wallH && section.zE < wallH);
            assert.deepEqual(section, B.roofSection(form.hw, wallH, i));
          }
          swept++;
        }
  }
assert.ok(crossedBefore > swept * 0.2, `the old heights crossed windows: ${crossedBefore}/${swept}`);
// (buildings.js keeps 2 cm clear of each frame, so a few heights just clear before move too)
assert.ok(moved >= crossedBefore && moved <= crossedBefore * 1.02, `moved ${moved}, crossed ${crossedBefore}`);

// --- the review view: Rue de la Tourelle, Québec City ---
const quebec = loadMap(names.quebec_city);
const reviewEye = [380.9, 167.7]; // the car (sim x, y) in docs/validation/graphics-2026-12-12/cities/quebec_city.json
let crossedNear = 0;
for (const shape of buildingShapes(quebec)) {
  if (Math.hypot(shape.cx - reviewEye[0], shape.cy - reviewEye[1]) > 60 || !shape.pitched) continue;
  const style = B.facadeStyle(shape.kind, shape.i, shape.h);
  const first = Math.max(2.8, shape.h - Math.min(4.2, shape.r.hw * 0.7));
  if (hitsOpening(shape.kind, style, B.roofSection(shape.r.hw, first, shape.i).zE - B.EAVE_FASCIA, first))
    crossedNear++;
  assert.equal(hitsOpening(shape.kind, style, ...trimBand(shape, style)), false);
}
assert.ok(crossedNear > 0, "the houses at the review pose had an eave across a window");

// --- the drawn walls stop at those heights ---
{
  const group = B.buildBuildings(quebec);
  const tops = new Set([0]);
  // (the houses the renderer adds along streets past the survey get the same treatment)
  const { lots, water } = outskirtsOf(quebec);
  const mapped = buildingShapes(quebec);
  const fringe = streetHouses(quebec, lots, new B.FootprintIndex(reservedSites(quebec, mapped)), water);
  assert.ok(fringe.length > 0);
  for (const shape of mapped.concat(fringe)) {
    const { wallH, section } = B.wallTop(shape);
    tops.add(wallH.toFixed(3));
    if (section) tops.add(section.top.toFixed(3));
  }
  let facades = 0,
    strays = 0;
  for (const mesh of group.children) {
    const g = mesh.geometry;
    if (!g?.getAttribute("aFacade")) continue;
    const z = g.getAttribute("position");
    // (Three's y is up)
    for (let k = 0; k < z.count; k++) {
      const y = z.getY(k);
      if (y !== 0 && !tops.has(y.toFixed(3))) {
        strays++;
      }
    }
    facades++;
  }
  assert.ok(facades > 0);
  assert.equal(strays, 0, "every facade corner is on the ground, a wall top or a gable's apex");
}

// --- flags stand on the roof as drawn ---
const ottawa = loadMap(names.ottawa);
{
  const shapes = buildingShapes(ottawa);
  let flagged = 0;
  for (const pole of flagPoles(ottawa)) {
    const tops = shapes.filter((b) => b.kind === "block" && !b.pitched).map((b) => B.wallTop(b).wallH - 0.5);
    assert.ok(
      tops.some((z) => Math.abs(z - pole.z) < 1e-9),
      "the pole's foot is half a metre under a drawn roof",
    );
    flagged++;
  }
  assert.ok(flagged > 0);
}

// --- balconies: a scheme per tower ---
{
  const shapes = buildingShapes(ottawa).filter((b) => b.kind === "block");
  const schemes = new Set(),
    types = new Map(),
    fronts = new Map();
  let towers = 0,
    tall = 0,
    fullGrids = 0,
    total = 0;
  for (const shape of shapes) {
    const style = B.facadeStyle(shape.kind, shape.i, shape.h);
    const { wallH } = B.wallTop(shape, style);
    const list = B.balconies(ottawa, shape.pts, shape.i, wallH, style);
    assert.equal(
      JSON.stringify(list),
      JSON.stringify(B.balconies(ottawa, shape.pts, shape.i, wallH, style)),
      "seeded by the building",
    );
    if (!list.length) continue;
    towers++;
    total += list.length;
    const s = B.balconyScheme(shape.i, style);
    schemes.add(JSON.stringify(s));
    for (const b of list) {
      types.set(b.type, (types.get(b.type) ?? 0) + 1);
      fronts.set(b.front, (fronts.get(b.front) ?? 0) + 1);
      assert.ok(b.z >= 3 && b.z + B.BALCONY.rail < wallH + 0.01, "between the first floor and the roof");
      assert.ok(B.BALCONY_DEPTH[b.type] > 0, b.type);
      if (style === "curtain") assert.equal(b.front, "glass");
      if (b.type === "inset") assert.ok(b.z + 2.84 < wallH, "an inset's fins stay under the roof");
    }
    // a full grid: a balcony on every bay of every floor above the shops
    const bays = new Set(list.map((b) => `${b.x.toFixed(2)},${b.y.toFixed(2)}`)).size;
    const floors = Math.floor((wallH - 1.5) / 3) - 1;
    if (floors >= 7) {
      tall++;
      if (list.length >= bays * floors && new Set(list.map((b) => b.type)).size === 1) fullGrids++;
    }
  }
  assert.ok(towers > 100, `towers with balconies: ${towers}`);
  assert.ok(schemes.size > towers * 0.5, `schemes: ${schemes.size} for ${towers} towers`);
  for (const t of Object.keys(B.BALCONY_DEPTH))
    assert.ok(types.get(t) > total * 0.08, `${t}: ${types.get(t)}/${total}`);
  for (const f of ["steel", "panel", "glass"])
    assert.ok(fronts.get(f) > total * 0.08, `${f}: ${fronts.get(f)}/${total}`);
  // the old look: one kind of balcony on every floor of every stack it uses
  assert.ok(tall > 30 && fullGrids < tall * 0.2, `uniform grids: ${fullGrids} of ${tall} towers of 8 floors or more`);
  console.log(
    `facades ok: ${swept} trim heights (${crossedBefore} crossed before, mean shift ${(shift / swept).toFixed(2)} m), ${towers} Ottawa towers, ${schemes.size} schemes, ${total} balconies (${[...types].map(([k, v]) => `${k} ${v}`).join(", ")})`,
  );
}
