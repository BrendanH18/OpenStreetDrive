import assert from "node:assert/strict";
import { loadMap, meshes, patched } from "./k2_render_world_env.mjs";
import { names } from "./drive_lab_maps.mjs";

const B = await import("../static/js/render/buildings.js");
const { decodeDoor } = await import("./facade_layout.mjs");
const { FACADE_STYLES, FACADE_TILE, facadeLayout, facadeRepeat, headBoard } = await import(
  "../static/js/render/textures.js"
);
const { FACADE_PX, facadeFields } = await import("../static/js/paint/facades.js");
const { buildingShapes } = await import("../static/js/map/building-scenery.js");
const { FLAG_SHARE, flagPoles } = await import("../static/js/render/flags.js");
const { hash01 } = await import("../static/js/render/geo.js");
const { CITY_STYLES } = await import("../static/js/render/city-identity.js");
const { lookOf } = await import("../static/js/render/house-looks.js");
const { streetHouses, reservedSites } = await import("../static/js/render/street-fronts.js");
const { outskirtsOf } = await import("../static/js/render/surroundings.js");

// The openings as the texture paints them (textures.js facadeTile): the frame around the glass,
// the sill under it and, on brick and stone, the lintel over it. Worked out here from the layout, not taken
// from buildings.js.
function openings(kind, style) {
  const frame = style === "curtain" ? 0.05 : 0.09;
  return facadeLayout(kind, style).map(({ y, h }) => [y - frame * 2.4, y + h + frame * 3]);
}
// Where a height up the wall falls in the tile, as the facade shader lays it: a house repeats the
// whole tile; a block shows the tile's ground floor (its shop row) on the ground storey only, and
// the tile's three upper floors in turn on every storey above.
const tileZ = (kind, z) =>
  kind === "block" && z >= 3 ? 3 + ((z - 3) % 9) : ((z % FACADE_TILE) + FACADE_TILE) % FACADE_TILE;
// (sampled every centimetre and at both ends: every opening is far taller than that, and none
// reaches a seam of the tile)
function hitsOpening(kind, style, z0, z1) {
  const rows = openings(kind, style);
  for (let z = z0; ; z = Math.min(z1, z + 0.01)) {
    const t = tileZ(kind, z);
    if (rows.some(([lo, hi]) => t > lo + 1e-6 && t < hi - 1e-6)) return true;
    if (z >= z1) return false;
  }
}

// --- a tower's shop windows stay on its ground storey ---
assert.deepEqual(facadeRepeat("block"), { from: 3, span: FACADE_TILE - 3 });
assert.deepEqual(facadeRepeat("house"), { from: 0, span: FACADE_TILE });
// (the shop row lies wholly in the part of the tile drawn once, at the foot of the wall)
for (const style of FACADE_STYLES.block) {
  const shop = facadeLayout("block", style).filter((w) => w.store);
  assert.ok(shop.length > 0 && shop.every((w) => w.y + w.h < facadeRepeat("block").from), `${style}`);
}
// (the glass is painted where the layout has the windows, the tile's foot in the picture's first row)
for (const [kind, styles] of Object.entries(FACADE_STYLES))
  for (const style of styles) {
    const { mask } = facadeFields(kind, style);
    const at = (metres) => Math.floor((metres / FACADE_TILE) * FACADE_PX);
    for (const { x, y, w, h, store } of facadeLayout(kind, style))
      for (const share of [0.2, 0.5, 0.8]) {
        const i = (at(y + h * share) * FACADE_PX + at(x + w / 2)) * 4;
        assert.deepEqual([...mask.subarray(i + 1, i + 3)], [255, store ? 255 : 0], `${kind} ${style}: glass`);
      }
  }

// What hangs below the top of the walls, from the geometry's own numbers: the fascia's foot
// (zE - EAVE_FASCIA) under a pitched roof, the cornice on a block, the cap on a flat house.
function trimBand(shape, style) {
  const { wallH, section } = B.wallTop(shape, style);
  if (shape.pitched) return [section.zE - B.EAVE_FASCIA, wallH];
  return [wallH - (shape.kind === "block" ? B.corniceTall(style) : 0.05), wallH];
}

// A trim band in a window can move below or above it. Check both choices and
// the tie at the midpoint, including a minimum height that rules out going down.
for (const style of FACADE_STYLES.house) {
  const [lo, hi] = B.windowRows("house", style)[0];
  const depth = 0.05;
  const above = hi + depth;
  const halfway = (lo + above) / 2;
  const top = (z, min = 0) => B.clearWallTop("house", style, z, depth, min);
  assert.equal(top(halfway - 0.01), lo, style);
  assert.equal(top(halfway), above, style);
  assert.equal(top(halfway + 0.01), above, style);
  assert.equal(top(halfway - 0.01, lo + 0.1), above, style);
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

// --- gable ends: a window there is drawn whole under the slope or not at all ---
// Worked out here from the layout: the frame round the glass, the sill under it, and the dirt the
// facade shader streaks down to 0.85 m under the glass. Pieces and openings are in the face's
// coordinates (x along the texture's u, z up); `overlap` is the area of a rectangle in a piece.
function clip(pts, axis, value, sign) {
  const out = [];
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length],
      dp = sign * (p[axis] - value),
      dq = sign * (q[axis] - value);
    if (dp >= 0) out.push(p);
    if (dp * dq < 0) out.push([p[0] + (dp / (dp - dq)) * (q[0] - p[0]), p[1] + (dp / (dp - dq)) * (q[1] - p[1])]);
  });
  return out;
}
const area = (pts) =>
  Math.abs(pts.reduce((a, [x, z], i) => a + x * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * z, 0)) /
  2;
const overlap = (pts, [x0, x1, z0, z1]) => {
  const seen = clip(clip(clip(clip(pts, 0, x0, 1), 0, x1, -1), 1, z0, 1), 1, z1, -1);
  return seen.length < 3 ? 0 : area(seen);
};
let gables = 0,
  gablesCut = 0,
  windowsShown = 0,
  windowsBlanked = 0;
for (const style of FACADE_STYLES.house) {
  const f = 0.09;
  for (let k = 0; k < 29; k++)
    for (let h = 2.5; h <= 13; h += 0.14) {
      const hw = 1.5 + k * 0.25;
      const i = [0, 1, 2, 3, 5, 8].find((key) => !B.roofSection(hw, 3, key).hip);
      const { wallH, section } = B.wallTop({ h, kind: "house", i, pitched: true, r: { hw, hl: 6 } }, style);
      const top = section.top,
        rise = top - wallH;
      for (const c of [0, 1.3, 4.1, 7.7]) {
        const under = (x, z) => z <= top + 1e-9 && Math.abs(x - c) <= hw * (1 - (z - wallH) / rise) + 1e-9;
        // (the tile starts at `origin` in the face: a house's gable lays its bays as its wall does)
        const origin = c === 0 ? 0 : (c * 0.37) % 3;
        const pieces = B.gablePieces("house", style, c, hw, wallH, top, origin);
        assert.ok(
          Math.abs(pieces.reduce((a, p) => a + area(p.pts), 0) - hw * rise) < 1e-6,
          "the pieces cover the gable",
        );
        gables++;
        if (pieces.length > 1) gablesCut++;
        for (const { x, y, w, h: tall } of facadeLayout("house", style))
          for (let t = 0; t <= 1; t++)
            for (let n = Math.floor((c - hw) / FACADE_TILE) - 2; n <= Math.ceil((c + hw) / FACADE_TILE) + 1; n++) {
              const X = x + n * FACADE_TILE + origin,
                Y = y + t * FACADE_TILE;
              if (X + w + 2 * f < c - hw || X - 2 * f > c + hw || Y + tall + 3 * f < wallH || Y - 0.85 > top) continue;
              // (on siding and shakes a head board 3 cm wider than the casing tops the frame)
              const board = headBoard(style),
                frame = [X - f, X + w + f, Y - f, Y + tall + f],
                head =
                  style === "brick" || style === "stone"
                    ? [X - 2 * f, X + w + 2 * f, Y + tall + f, Y + tall + 3 * f]
                    : board
                      ? [X - f - 0.03, X + w + f + 0.03, Y + tall + f, Y + tall + f + board]
                      : frame,
                sill = [X - 1.6 * f, X + w + 1.6 * f, Y - 2.4 * f, Y - f],
                dirt = [X, X + w, Y - 0.85, Y];
              const shown = pieces.some(
                (p) =>
                  !p.plain &&
                  (overlap(p.pts, frame) > 1e-6 || overlap(p.pts, sill) > 1e-6 || overlap(p.pts, head) > 1e-6),
              );
              const where = `${style} hw=${hw} h=${h.toFixed(2)} c=${c} window at ${X.toFixed(2)},${Y.toFixed(2)}`;
              if (shown) {
                windowsShown++;
                for (const [x0, x1, , z1] of [frame, sill, head])
                  assert.ok(under(x0, z1) && under(x1, z1), `${where}: crosses the slope`);
                assert.ok(
                  pieces.every(
                    (p) =>
                      !p.plain ||
                      (overlap(p.pts, frame) < 1e-6 && overlap(p.pts, sill) < 1e-6 && overlap(p.pts, head) < 1e-6),
                  ),
                  `${where}: partly blanked`,
                );
              } else {
                if (pieces.some((p) => overlap(p.pts, frame) > 1e-6)) windowsBlanked++;
                assert.ok(
                  pieces.every((p) => p.plain || overlap(p.pts, dirt) < 1e-6),
                  `${where}: dirt under a window that is not there`,
                );
              }
            }
      }
    }
}
assert.ok(gablesCut > gables * 0.5, `gables cut where the slope meets a window: ${gablesCut}/${gables}`);
assert.ok(
  windowsShown > 1000 && windowsBlanked > 1000,
  `gable windows shown ${windowsShown}, blanked ${windowsBlanked}`,
);
// On this Québec gable the casing fits under the slope but the stone lintel would be clipped.
{
  const { x, y, w, h } = facadeLayout("house", "stone").find((pane) => pane.floor === 1 && pane.w === 1.05);
  const pieces = B.gablePieces("house", "stone", x + w / 2, 2.43, 3.45, 3.45 + 2.43 * 1.17);
  const blank = pieces.reduce((sum, p) => sum + (p.plain ? overlap(p.pts, [x, x + w, y, y + h]) : 0), 0);
  assert.ok(Math.abs(blank - w * h) < 1e-6, "plain wall covers the entire pane under the cut lintel");
}

// --- a house wall's bays fall from its corners ---
for (let span = 0.6; span < 25; span += 0.137) {
  const m = B.bayMargin(span),
    n = Math.round((span - 2 * m) / B.BAY);
  assert.ok(n >= 1 && Math.abs(span - 2 * m - n * B.BAY) < 1e-9, `whole bays centred on a ${span.toFixed(3)} m wall`);
  assert.ok(m > -B.BAY / 2 - 1e-9 && m < B.BAY / 2, `less than a bay to spare at each end of ${span.toFixed(3)} m`);
}
// (a run one bay long takes a bay of the tile with a window on each of its three lowest storeys)
FACADE_STYLES.house.forEach((style, i) => {
  assert.equal(new Set(B.ONE_BAYS[i]).size, 2);
  for (const at of B.ONE_BAYS[i])
    assert.equal(facadeLayout("house", style).filter((w) => w.bay * B.BAY === at && w.floor < 3).length, 3, style);
});
{
  // a rectangular house: each gable end lays its bays as the end wall under it, from its two corners
  const pts = [
    [0, 0],
    [10, 0],
    [10, 7],
    [0, 7],
  ];
  const r = { cx: 5, cy: 3.5, ux: 1, uy: 0, hl: 5, hw: 3.5 };
  const edges = B.wallEdges(pts);
  for (const s of [-1, 1]) {
    const wall = B.gableWall(edges, r, s);
    assert.ok(!wall.own && wall.boards.every(Boolean), "the end wall stands under the gable, corner to corner");
    const c = s * (r.cy * r.ux - r.cx * r.uy);
    assert.ok(Math.abs(wall.xp - (c - r.hw)) < 1e-9 && Math.abs(wall.xq - (c + r.hw)) < 1e-9);
    for (const key of [3, 17, "w9"])
      assert.ok(
        Math.abs(B.gableOrigin(wall, key, "siding") - (wall.xp + B.bayMargin(7) - B.bayPhase(key, "siding", 7))) < 1e-9,
      );
  }
  // an L: the roof rectangle's end has no wall along its whole foot, and its gable sets a bay under its ridge
  const ell = [
    [0, 0],
    [10, 0],
    [10, 3],
    [6, 3],
    [6, 7],
    [0, 7],
  ];
  // (so does one over a wall that bends, by 5 degrees here, which is two runs)
  const bent = [
    [0, 0],
    [10, 0],
    [9.96, 3.5],
    [9.62, 7],
    [0, 7],
  ];
  for (const outline of [ell, bent]) {
    const wall = B.gableWall(B.wallEdges(outline), r, 1);
    assert.ok(wall.own && wall.boards.every((board) => !board), "a gable over no single run");
    assert.ok(Math.abs(wall.xp + 1.5) < 1e-9 && Math.abs(wall.xq - 8.5) < 1e-9 && wall.plane === 20);
    const from = B.gableOrigin(wall, 3, "siding") + B.bayPhase(3, "siding", wall.l);
    assert.ok(Math.abs(from + 1) < 1e-9, "three bays, the middle one from 2 to 5 m along the 7 m foot");
  }
  // where a blank bay of the tile falls under the ridge, another column that has a window takes its place, and the
  // bays stay where they were
  let moved = 0;
  for (const style of FACADE_STYLES.house)
    for (let key = 0; key < 64; key++) {
      const wall = B.gableWall(B.wallEdges(ell), r, 1);
      const [wallH, top] = [3, 8];
      const windows = (origin) => B.gableWindows(style, 3.5, r.hw, wallH, top, origin);
      const any = [0, 1, 2, 3].some((k) => windows(k * B.BAY - 1).length);
      const lay = B.gableLay(B.wallEdges(ell), r, 1, key, style, wallH, top);
      assert.equal(lay.windows > 0, any, `${style} ${key}: a gable with room for a window has one`);
      const steps = (wall.xp - lay.wall.xp) / B.BAY;
      assert.ok(Number.isInteger(steps) && Math.abs(lay.wall.xq - wall.xq - steps * B.BAY) < 1e-9);
      assert.equal(lay.wall.plane, wall.plane);
      if (steps) {
        moved++;
        assert.equal(windows(B.gableOrigin(wall, key, style)).length, 0, "only a bare gable moves");
      }
    }
  assert.ok(moved > 0, "some gables had a blank bay under the ridge");
  // a point where the outline runs straight on (a neighbour's footprint added it) splits the end wall:
  // its two walls are one run, laid from the run's corners and seeded by one plane, and the gable over
  // them lays its bays as over the whole run
  const split = [
    [0, 0],
    [10, 0],
    [10, 2.6],
    [10.03, 7],
    [0, 7],
  ];
  const parts = B.wallEdges(split);
  assert.ok(parts[1].run === parts[2].run && parts[1].plane === parts[2].plane, "the split wall is one run");
  assert.ok(parts[1].s0 === 0 && Math.abs(parts[2].s0 - parts[1].l) < 1e-9 && parts[2].s1 === 0);
  assert.ok(Math.abs(parts[1].s1 - parts[2].l) < 1e-9, "each piece counts to the run's far corner");
  const under = B.gableWall(parts, r, 1);
  assert.ok(!under.own && Math.abs(under.l - parts[1].l - parts[2].l) < 1e-9);
  assert.equal(B.gableWall(parts, r, 1).plane, parts[1].plane);
  // (a run's bays run on across its points: each piece's bay boundaries continue the one before's)
  // (straight on at B, C and F; corners at A, D, H and I; bends of about 4 degrees at E and G, where the
  // run E-F-G ends with no corner board)
  const outline = [
    [0, 0],
    [6, 0],
    [12, 0.2],
    [20, 0.3],
    [21, 4],
    [21.8, 8],
    [22.5, 12],
    [23.5, 16],
    [0, 16],
  ];
  const runs = B.wallEdges(outline);
  let joins = 0;
  runs.forEach((e, k) => {
    const next = runs[(k + 1) % runs.length];
    if (next.run !== e.run) return;
    joins++;
    const gap = (((B.bayOrigin(e) - e.l - B.bayOrigin(next)) % B.BAY) + B.BAY) % B.BAY;
    assert.ok(Math.min(gap, B.BAY - gap) < 1e-9, `bays run on across point ${k + 1}`);
  });
  assert.equal(joins, 3, "the outline's straight points");
  assert.ok(runs[0].s0 === 0 && runs[2].s1 === 0 && Math.abs(runs[2].s0 - runs[0].l - runs[1].l) < 1e-9);
  assert.ok(
    runs[4].s0 === 0 && runs[5].s1 === 0 && runs[4].boards.every((board) => !board),
    "a run between two bends lays its bays from them, with no board",
  );
  assert.deepEqual(
    [runs[0], runs[3], runs[6]].flatMap((e) => e.boards),
    [true, true, true, false, false, true],
  );
  // a jog's three walls are three runs, each with its own bays: no window runs round it
  const jog = B.wallEdges([
    [0, 0],
    [5, 0],
    [5, 0.4],
    [10, 0.4],
    [10, 8],
    [0, 8],
  ]);
  assert.ok(jog.every((e) => e.s0 === 0 && e.s1 === 0) && new Set(jog.map((e) => e.run)).size === 6);
  assert.deepEqual(
    jog.slice(0, 3).map((e) => e.boards),
    [
      [true, false],
      [false, false],
      [false, true],
    ],
  );
  // (the shader reads the plane and the boards back from one whole number, of either sign)
  for (const plane of [-4001, -1, 0, 7, 4000])
    for (const boards of [
      [true, true],
      [false, true],
      [true, false],
      [false, false],
    ]) {
      const code = Math.fround(B.wallCode(plane, boards)),
        none = ((code % 4) + 4) % 4;
      assert.deepEqual([Math.floor(code / 4), none % 2 === 0, none < 2], [plane, ...boards]);
    }
}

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
  const { look: lookName } = CITY_STYLES.quebec_city,
    look = lookOf(lookName);
  const group = B.buildBuildings(quebec, { look: lookName });
  const tops = new Set([0]);
  // (the houses the renderer adds along streets past the survey get the same treatment)
  const { lots, water } = outskirtsOf(quebec);
  const mapped = buildingShapes(quebec);
  const fringe = streetHouses(quebec, lots, new B.FootprintIndex(reservedSites(quebec, mapped)), water);
  assert.ok(fringe.length > 0);
  for (const shape of mapped.concat(fringe)) {
    const style = B.facadeStyle(shape.kind, shape.i, shape.h, look);
    const { wallH, section } = B.wallTop(shape, style, look);
    tops.add(wallH.toFixed(3));
    if (section) tops.add(section.top.toFixed(3));
    // (a gable end is cut where a window would cross its slope: those corners are on the gable; a
    // house's gable lays its bays as the wall under it does)
    if (section && !section.hip) {
      const { r, kind, i } = shape;
      const edges = kind === "house" ? B.wallEdges(shape.pts) : [];
      for (const s of [-1, 1]) {
        const lay = B.gableLay(edges, r, s, i, style, wallH, section.top);
        for (const { pts } of B.gablePieces(
          kind,
          style,
          s * (r.cy * r.ux - r.cx * r.uy),
          r.hw,
          wallH,
          section.top,
          lay.origin,
        ))
          for (const [, z] of pts) tops.add(Math.fround(z).toFixed(3));
      }
    }
  }
  let facades = 0,
    strays = 0,
    standing = 0;
  for (const mesh of group.children) {
    const g = mesh.geometry;
    if (!g?.getAttribute("aFacade")) continue;
    const z = g.getAttribute("position"),
      house = g.hasAttribute("aDoor"),
      wall = g.getAttribute("aWall"),
      door = g.getAttribute("aDoor");
    // (Three's y is up)
    for (let k = 0; k < z.count; k++) {
      const y = z.getY(k);
      // (what stands off a house's walls, its piers, chimney and dormers, is laid in world space)
      if (house && Math.abs(wall.getX(k)) > B.WORLD_LAID / 2) {
        standing++;
        continue;
      }
      // (an entry stops under its porch's ceiling)
      if (house && wall.getX(k) < -0.5 && decodeDoor(door.getX(k)).kind === 0) continue;
      if (y !== 0 && !tops.has(y.toFixed(3))) {
        strays++;
      }
    }
    facades++;
  }
  assert.ok(facades > 0);
  assert.ok(standing > 1000, `dormers, chimneys and piers: ${standing} corners`);
  assert.equal(strays, 0, "every facade corner is on the ground, a wall top or a gable's apex");
  // the plain pieces of gable ends keep the wall's own texture coordinates (the shader moves only
  // their window texture to the pier), so the finish runs on across them
  let plainTris = 0,
    mixedTris = 0,
    flatU = 0;
  for (const mesh of group.children) {
    const g = mesh.geometry,
      plain = g?.getAttribute("aWall");
    if (!plain) continue;
    const uv = g.getAttribute("uv"),
      index = g.index;
    const count = index ? index.count : plain.count;
    for (let t = 0; t < count; t += 3) {
      const v = [0, 1, 2].map((j) => (index ? index.getX(t + j) : t + j));
      // (a plain piece's vertices carry a negative distance to the wall's start)
      const flags = v.map((k) => (plain.getX(k) < -0.5 ? 1 : 0));
      if (flags.every((x) => x === 0)) continue;
      if (!flags.every((x) => x === 1)) {
        mixedTris++;
        continue;
      }
      plainTris++;
      const us = v.map((k) => uv.getX(k));
      if (Math.max(...us) - Math.min(...us) < 1e-6) flatU++;
    }
  }
  assert.ok(plainTris > 100, `plain gable triangles: ${plainTris}`);
  assert.equal(mixedTris, 0, "a triangle is plain or not as a whole");
  assert.equal(flatU, 0, "plain gable triangles keep the wall's own u");
  // the facade shader lays the tile up the wall the same way as tileZ
  const shaders = new Map();
  for (const mesh of meshes(group))
    if (mesh.geometry?.getAttribute("aFacade") && mesh.material?.onBeforeCompile)
      shaders.set(mesh.material.customProgramCacheKey(), patched(mesh.material).fragmentShader);
  const blockShader = [...shaders].find(([key]) => key.endsWith("-block"))?.[1] ?? "",
    houseShader = [...shaders].find(([key]) => key.endsWith("-house"))?.[1] ?? "";
  assert.ok(blockShader.includes("mod( z - 3.0, 9.0 )"), "a block's storeys above the ground repeat the upper floors");
  assert.ok(houseShader.includes("facadeWall") && !houseShader.includes("mod( z -"), "a house repeats the whole tile");
  for (const shader of [blockShader, houseShader])
    assert.equal(/facadeAtlas\( (map|tintMask|normalMap),/.test(shader), false, "the tile is sampled as laid");
}

// --- flags stand on the roof as drawn ---
const ottawa = loadMap(names.ottawa);
{
  const roofs = buildingShapes(ottawa)
    .filter((b) => b.kind === "block" && !b.pitched && b.h >= 9 && b.h <= 60 && hash01(b.i, 301) < FLAG_SHARE)
    .map((b) => ({ i: b.i, z: B.wallTop(b).wallH - 0.5, footprint: new B.FootprintIndex([b.pts]) }));
  const poles = flagPoles(ottawa);
  assert.ok(poles.length > 0);
  for (const { x, y, z } of poles) {
    assert.ok(
      roofs.some((roof) => Math.abs(roof.z - z) < 1e-9 && roof.footprint.near(x, y, 0)),
      "the pole's foot is half a metre under the roof at its own coordinates",
    );
  }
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
    `facades ok: ${swept} trim heights (${crossedBefore} crossed before, mean shift ${(shift / swept).toFixed(2)} m), ${gablesCut} of ${gables} gables cut (${windowsShown} windows shown, ${windowsBlanked} blanked), ${towers} Ottawa towers, ${schemes.size} schemes, ${total} balconies (${[...types].map(([k, v]) => `${k} ${v}`).join(", ")})`,
  );
}
