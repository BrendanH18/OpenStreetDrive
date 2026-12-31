// What stands on the front of a house: its porch (deck, posts, beam, a roof with some thickness, railings and
// steps), a stoop where the lot has no room for one, a Montréal plex's balconies and outside stair, a balcony
// across a Vancouver special, and the dormers, bays and chimneys above. house-looks.js says which.
//
// The simulation knows a porch by its boxes (map/building-scenery.js houseExterior), and none of this moves
// them: the deck, the steps and the posts are dressed where they stand, a roof keeps to the plan of the box
// it replaces, a bay stands over the porch and a dormer inside its roof's own edge. A stair comes down in the
// front yard, on ground the yards then leave clear (`reserve`).
//
// Every function takes a `kit` (buildings.js houseKit): the builders of the house's chunk, its colours and
// `near`, which keeps a function for the fine parts, drawn only close to the car (near-trim.js).
import * as THREE from "three";
import { hash01 } from "./geo.js";
import { chance, pick } from "./house-looks.js";

const DECK_TOP = 0.62; // a porch's floor and its door's foot (houseExterior)
export const CEILING = 2.85; // the underside of its roof
const EDGE = 0.17; // how deep a porch roof's edge is
const BEAM = 0.24;
export const ROOF_MAX = 3.68; // a porch roof meets the wall under the sills of the first floor's windows
export const PORCH_ROOFS = Object.freeze(["shed", "hip", "gable"]);

const rgb = (hex) => new THREE.Color(hex);
const CONCRETE = rgb(0xa9a59c),
  SHADE = rgb(0x4a4640),
  BOARDS = [0x8d8172, 0x7a7f80, 0x9a8a74, 0x6e665c].map(rgb),
  BRICK_TONES = [0x8a5c4e, 0x795045, 0x956a5a].map(rgb);
export const BRASS = rgb(0xb98f4a),
  IRON = rgb(0x2b2e31),
  STONE = rgb(0xb6b0a2);
const shaded = (color, by) => color.clone().multiplyScalar(by);

// Places on a wall: s along it, d out of it, z up, from the point (x, y) of its face with outward normal (nx, ny).
export function frameOn(x, y, nx, ny) {
  const tx = -ny,
    ty = nx;
  const at = (s, d) => [x + tx * s + nx * d, y + ty * s + ny * d];
  return {
    at,
    n: [nx, ny, 0],
    t: [tx, ty, 0],
    P: (s, d, z) => [x + tx * s + nx * d, y + ty * s + ny * d, z],
    // a box centred at (s, d), its half extents along the wall and out of it
    box(b, s, d, hs, hd, z0, z1, color, sides) {
      const [cx, cy] = at(s, d);
      b.box(cx, cy, tx, ty, hs, hd, z0, z1, color, sides);
    },
    // the same standing against something, so that nothing sees its back (`ends`: nor its two ends)
    fixed(b, s, d, hs, hd, z0, z1, color, { top = true, bottom = false, ends = true } = {}) {
      const P = (a, c, z) => {
        const along = s + a * hs,
          out = d + c * hd;
        return [x + tx * along + nx * out, y + ty * along + ny * out, z];
      };
      const wide = 2 * hs,
        deep = 2 * hd,
        high = z1 - z0;
      b.face(P(-1, 1, z0), P(1, 1, z0), P(1, 1, z1), P(-1, 1, z1), [nx, ny, 0], Math.min(wide, high), color);
      if (ends)
        for (const e of [-1, 1]) {
          const out = [tx * e, ty * e, 0];
          b.face(P(e, -1, z0), P(e, 1, z0), P(e, 1, z1), P(e, -1, z1), out, Math.min(deep, high), color, e > 0);
        }
      const flat = Math.min(wide, deep);
      if (top) b.face(P(-1, -1, z1), P(1, -1, z1), P(1, 1, z1), P(-1, 1, z1), [0, 0, 1], flat, color, true);
      if (bottom) b.face(P(-1, -1, z0), P(1, -1, z0), P(1, 1, z0), P(-1, 1, z0), [0, 0, -1], flat, color);
    },
  };
}
const frameOfDeck = (deck) => frameOn(deck.cx - deck.ux * deck.hl, deck.cy - deck.uy * deck.hl, deck.ux, deck.uy);

// A post whose section changes on the way up: `rings` [[half width, height], ...], `sides` 4 or 8 of them.
function lathe(b, F, s, d, rings, color, sides = 4) {
  const { n, t } = F;
  const step = Math.PI / sides,
    k = 1 / Math.cos(step);
  // (the ground plan of a ring of half width 1, and the way each of its sides faces)
  const ways = Array.from({ length: 2 * sides + 1 }, (_, j) => {
    const c = Math.cos((j + 1) * step),
      e = Math.sin((j + 1) * step);
    return [t[0] * c + n[0] * e, t[1] * c + n[1] * e];
  });
  const [x, y] = F.at(s, d);
  const P = (half, j, z) => [x + half * k * ways[2 * j][0], y + half * k * ways[2 * j][1], z];
  for (let i = 0; i + 1 < rings.length; i++) {
    const [h0, z0] = rings[i],
      [h1, z1] = rings[i + 1];
    const l = Math.hypot(z1 - z0, h1 - h0),
      wide = 2 * Math.max(h0, h1) * Math.tan(step);
    for (let j = 0; j < sides; j++) {
      const [ox, oy] = ways[2 * j + 1],
        flat = (z1 - z0) / l;
      const out = [ox * flat, oy * flat, (h0 - h1) / l];
      b.face(P(h0, j, z0), P(h0, j + 1, z0), P(h1, j + 1, z1), P(h1, j, z1), out, Math.min(wide, l), color, true);
    }
  }
}

// There are thousands of these slim bars on the outside stairs and balconies of a single
// Montréal block. Three sides keep a profile from every direction. Both ends are inside a rail.
const PLEX_RAIL = { iron: true, high: 1, slim: true };
function ironBar(b, x, y, ux, uy, z0, z1) {
  const P = (w, d) => [x + w * ux - d * uy, y + w * uy + d * ux];
  const corners = [P(-0.009, -0.005), P(0.009, -0.005), P(0, 0.011)];
  const low = corners.map(([x, y]) => [x, y, z0]),
    high = corners.map(([x, y]) => [x, y, z1]);
  for (let k = 0; k < 3; k++) {
    const j = (k + 1) % 3;
    b.quad(low[k], low[j], high[j], high[k], null, IRON);
  }
}

// A railing from (s0, d0) to (s1, d1) on a floor at z0, which may climb to z1: a top and a bottom rail and
// balusters between. `iron`: slim bars; else turned wood in the house's trim.
function railing(b, F, [s0, d0, z0], [s1, d1, z1], color, { iron = false, high = 0.92, slim = false } = {}) {
  const l = Math.hypot(s1 - s0, d1 - d0);
  const climbing = iron && z1 !== z0;
  if (!(l > (climbing ? 0.01 : 0.12))) return;
  const [ax, ay] = F.at(s0, d0),
    [bx, by] = F.at(s1, d1);
  const ux = (bx - ax) / l,
    uy = (by - ay) / l;
  const rail = (up, half, thick) => {
    const c = (e, side, z) => [
      e ? bx - uy * side * half : ax - uy * side * half,
      e ? by + ux * side * half : ay + ux * side * half,
      z,
    ];
    const a0 = z0 + up,
      a1 = z1 + up;
    b.quad(c(0, -1, a0), c(1, -1, a1), c(1, 1, a1), c(0, 1, a0), null, color, [0, 0, 1]);
    b.quad(
      c(0, -1, a0 - thick),
      c(1, -1, a1 - thick),
      c(1, 1, a1 - thick),
      c(0, 1, a0 - thick),
      null,
      color,
      [0, 0, -1],
    );
    for (const side of [-1, 1])
      b.quad(c(0, side, a0 - thick), c(1, side, a1 - thick), c(1, side, a1), c(0, side, a0), null, color, [
        -uy * side,
        ux * side,
        0,
      ]);
  };
  rail(high, iron ? 0.02 : 0.045, iron ? 0.035 : 0.06);
  // On a climbing iron rail the stair string itself holds the bars at the foot.
  if (!climbing) rail(0.13, iron ? 0.012 : 0.03, iron ? 0.025 : 0.05);
  const n = Math.max(1, Math.round(l / (iron ? 0.14 : 0.155))),
    half = iron ? 0.008 : 0.019;
  for (let k = 1; k < n; k++) {
    const t = k / n,
      z = z0 + (z1 - z0) * t;
    const x = ax + (bx - ax) * t,
      y = ay + (by - ay) * t;
    if (slim) ironBar(b, x, y, ux, uy, z + (climbing ? 0 : 0.11), z + high - 0.03);
    else b.box(x, y, ux, uy, half, half, z + 0.1, z + high - 0.04, color, { top: false });
  }
}

// The solid steps of a porch or a stoop. Close to the car each tread has a lighter slab with a nosing, and two
// cheek walls follow them down to the walk.
function steps(kit, F, treads, tone) {
  const { detail, near } = kit;
  const riser = shaded(tone, 0.8);
  const half = Math.max(...treads.map((t) => t.wide));
  for (const { from, to, wide, z } of treads) F.fixed(detail, 0, (from + to) / 2, wide, (to - from) / 2, 0, z, riser);
  near.push((b) => {
    // (a hair over the step it lies on)
    for (const { from, to, wide, z } of treads)
      F.fixed(b, 0, (from + to) / 2 + 0.012, wide, (to - from) / 2 + 0.012, z - 0.045, z + 0.004, tone, {
        ends: false,
      });
    cheeks(b, F, treads, half, tone, riser);
  });
  return half + 0.13;
}
function cheeks(b, F, treads, half, tone, riser) {
  const foot = treads.at(-1);
  const start = treads[0].from;
  for (const side of [-1, 1]) {
    const inner = side * half,
      outer = side * (half + 0.13);
    // (its top falls with the steps, to a flat end at the walk)
    const line = [
      [start, DECK_TOP + 0.04],
      [foot.to - 0.1, foot.z + 0.12],
      [foot.to + 0.02, foot.z + 0.12],
    ];
    const P = (s, [d, z]) => F.P(s, d, z);
    for (let k = 0; k + 1 < line.length; k++) {
      const a = line[k],
        c = line[k + 1];
      b.quad(P(inner, a), P(outer, a), P(outer, c), P(inner, c), null, tone, [0, 0, 1]);
      for (const s of [inner, outer])
        b.quad(
          P(s, [a[0], 0]),
          P(s, [c[0], 0]),
          P(s, c),
          P(s, a),
          null,
          riser,
          scaled(F.t, s === outer ? side : -side),
        );
    }
    const end = line.at(-1);
    b.quad(P(inner, [end[0], 0]), P(outer, [end[0], 0]), P(outer, end), P(inner, end), null, tone, F.n);
  }
}
const scaled = (v, k) => [v[0] * k, v[1] * k, v[2] * k];

// The roof over a porch: a ceiling, a trimmed edge all round it and slopes over them up to the wall, `W` to
// either side of its middle and `D` out. `rise` is what the wall leaves it (its top at ROOF_MAX at most), and
// `back` how far behind the wall's face a shed roof starts, up on the slope of a low house's own roof.
function porchRoof(kit, F, kind, W, D, { top = ROOF_MAX, back = 0, ceiling = CEILING }) {
  const { detail, roof, roofCol, trim, gable, snow, key } = kit;
  const { P, n, t } = F;
  const z = ceiling + EDGE;
  const up = [0, 0, 1];
  detail.quad(P(-W, 0, ceiling), P(W, 0, ceiling), P(W, D, ceiling), P(-W, D, ceiling), null, kit.ceiling, [0, 0, -1]);
  const edge = (a, b, out) => detail.quad(P(...a, ceiling), P(...b, ceiling), P(...b, z), P(...a, z), null, trim, out);
  edge([-W, D], [W, D], n);
  for (const s of [-1, 1]) edge([s * W, 0], [s * W, D], scaled(t, s));
  const lip = (a, b, out) => snow.push({ key, edge: [P(...a), P(...b)], out });
  // (the shingles reach a little past the boards)
  const o = 0.04;
  if (kind === "shed" || back) {
    const from = -back;
    roof.quad(P(-W - o, D + o, z), P(W + o, D + o, z), P(W + o, from, top), P(-W - o, from, top), null, roofCol, up);
    for (const s of [-1, 1])
      detail.quad(
        P(s * W, D, z - 0.02),
        P(s * W, 0, z - 0.02),
        P(s * W, from, top - 0.02),
        P(s * W, D, z - 0.01),
        null,
        gable,
        scaled(t, s),
      );
    lip([-W - o, D + o, z], [W + o, D + o, z], n);
  } else if (kind === "hip") {
    const inset = Math.min(W - 0.25, D * 0.9);
    const A = P(-W - o, D + o, z),
      B = P(W + o, D + o, z),
      C = P(W - inset, 0, top),
      E = P(inset - W, 0, top);
    roof.quad(A, B, C, E, null, roofCol, up);
    roof.tri(B, P(W + o, 0, z), C, null, roofCol, up);
    roof.tri(P(-W - o, 0, z), A, E, null, roofCol, up);
    lip([-W - o, D + o, z], [W + o, D + o, z], n);
    for (const s of [-1, 1]) lip([s * (W + o), 0, z], [s * (W + o), D + o, z], scaled(t, s));
  } else {
    for (const s of [-1, 1]) {
      roof.quad(P(s * (W + o), 0, z), P(s * (W + o), D + o, z), P(0, D + o, top), P(0, 0, top), null, roofCol, up);
      lip([s * (W + o), 0, z], [s * (W + o), D + o, z], scaled(t, s));
      // the bargeboard under each slope's end
      const drop = 0.15;
      detail.quad(
        P(s * W, D + o, z),
        P(0, D + o, top),
        P(0, D + o, top - drop),
        P(s * W, D + o, z - drop),
        null,
        trim,
        n,
      );
    }
    // the gable's face, a hand's width back behind the bargeboards
    kit.siding(
      F,
      [
        [-W + 0.1, z],
        [W - 0.1, z],
        [0, top - 0.05],
      ],
      D - 0.14,
      gable,
      "shakes",
    );
  }
}

// The entry of a door that stands in front of its wall, `box` ({ from, to, back, shut }: buildings.js doorEntry):
// a lobby of the house's own wall built out to it, so that the facade shader draws the door in its face as it does
// one on the wall. Returns the face, for the porch lamp.
export function entry(kit, box, { from, to, back, shut }) {
  const { cx, cy, ux, uy, hl } = box;
  const F = frameOn(cx, cy, ux, uy);
  const top = Math.min(CEILING, kit.wallH);
  kit.entryFace(F, hl, from, to, top);
  const [a, b] = [F.at(from, hl), F.at(to, hl)],
    [c, d] = [F.at(from, hl - back[0]), F.at(to, hl - back[1])];
  kit.entrySide(c, a, top, scaled(F.t, -1));
  kit.entrySide(b, d, top, F.t);
  if (shut) kit.entrySide(d, c, top, scaled(F.n, -1));
  kit.detail.quad([...a, top], [...b, top], [...d, top], [...c, top], null, shaded(kit.roofCol, 0.9), [0, 0, 1]);
  return { from, to, top };
}

// The posts under a porch roof's beam, at `at` ([s, d] each), in the style of the house.
function posts(kit, F, style, at, z0, z1) {
  const { detail, near, trim, key } = kit;
  for (const [s, d] of at) {
    if (style === "craftsman") {
      kit.masonry(F, s, d, 0.2, 0.2, 0, 1.5, kit.pier, kit.pierFinish);
      lathe(
        detail,
        F,
        s,
        d,
        [
          [0.145, 1.5],
          [0.1, z1],
        ],
        trim,
      );
      near.push((b) => {
        F.box(b, s, d, 0.24, 0.24, 1.5, 1.57, STONE, { bottom: true });
        F.box(b, s, d, 0.135, 0.135, z1 - 0.12, z1, trim, { bottom: true, top: false });
      });
    } else if (style === "pier") {
      kit.masonry(F, s, d, 0.19, 0.19, 0, z1, kit.pier, kit.pierFinish);
      near.push((b) => {
        F.box(b, s, d, 0.225, 0.225, z1 - 0.13, z1, STONE, { bottom: true, top: false });
        F.box(b, s, d, 0.22, 0.22, z0 + 0.86, z0 + 0.94, STONE, { bottom: true });
      });
    } else if (style === "square") {
      F.box(detail, s, d, 0.095, 0.095, z0, z1, trim, { top: false });
      near.push((b) => {
        F.box(b, s, d, 0.13, 0.13, z0, z0 + 0.2, trim);
        F.box(b, s, d, 0.125, 0.125, z1 - 0.1, z1, trim, { bottom: true, top: false });
        F.box(b, s, d, 0.112, 0.112, z1 - 0.2, z1 - 0.17, trim, { bottom: true });
      });
    } else if (style === "iron") {
      F.box(detail, s, d, 0.035, 0.035, z0, z1, IRON, { top: false });
    } else {
      // turned: a square foot and head, and a round shaft swelling between two rings
      F.box(detail, s, d, 0.05, 0.05, z0, z1, trim, { top: false });
      near.push((b) => {
        F.box(b, s, d, 0.085, 0.085, z0, z0 + 0.62, trim);
        F.box(b, s, d, 0.085, 0.085, z1 - 0.32, z1, trim, { bottom: true, top: false });
        const foot = z0 + 0.62,
          head = z1 - 0.32,
          h = head - foot;
        const rings = [
          [0.05, foot],
          [0.075, foot + 0.05],
          [0.05, foot + 0.1],
          [0.078, foot + 0.32 * h],
          [0.055, head - 0.12],
          [0.078, head - 0.07],
          [0.05, head],
        ];
        lathe(b, F, s, d, rings, trim, 8);
        if (hash01(key, 271) < 0.8) bracketPair(b, F, s, d, z1, trim, at);
      });
    }
  }
}
// Curved brackets from a post up to the beam, toward its neighbours.
function bracketPair(b, F, s, d, z, color, at) {
  for (const side of [-1, 1]) {
    if (!at.some(([o]) => Math.sign(o - s) === side && Math.abs(o - s) > 0.7)) continue;
    const reach = 0.34,
      line = [0, 0.25, 0.6, 1].map((k) => [s + side * (0.05 + reach * k), z - reach * (1 - k) ** 2 - 0.02]);
    for (let k = 0; k + 1 < line.length; k++) {
      const [s0, z0] = line[k],
        [s1, z1] = line[k + 1];
      for (const face of [-1, 1])
        b.quad(
          F.P(s0, d + face * 0.018, z0),
          F.P(s1, d + face * 0.018, z1),
          F.P(s1, d + face * 0.018, z),
          F.P(s0, d + face * 0.018, z),
          null,
          color,
          scaled(F.n, face),
        );
      b.quad(
        F.P(s0, d - 0.018, z0),
        F.P(s0, d + 0.018, z0),
        F.P(s1, d + 0.018, z1),
        F.P(s1, d - 0.018, z1),
        null,
        color,
        [side * F.t[0], side * F.t[1], -1],
      );
    }
  }
}

// A front porch, dressed over its boxes. `wall`: { eave, slope, low }, the height of the eave over the porch's
// wall (none on a gable end), the fall of the roof there, and whether that eave is too low for a roof under it.
export function porch(kit, boxes, wall) {
  const { look, key, detail, near, trim } = kit;
  const deck = boxes.find((b) => b.part === "porch");
  if (!deck) return null;
  const F = frameOfDeck(deck);
  const depth = 2 * deck.hl,
    half = deck.hw;
  const treads = stepsOf(boxes, deck, depth);
  if (kit.special) return balconyFront(kit, F, depth, half, treads);
  if (kit.plex) {
    F.fixed(detail, 0, depth / 2, half, depth / 2, 0, DECK_TOP, CONCRETE);
    const open = steps(kit, F, treads, CONCRETE);
    // Beside the flight, guard the open edge of the lower flat's porch down to its own walk.
    const side = kit.plex.stairSide;
    if (side)
      near.push((b) => {
        const end = -side * (half - 0.08),
          start = -side * (open - 0.06),
          front = depth - 0.06;
        railing(b, F, [start, front, DECK_TOP], [end, front, DECK_TOP], IRON, { iron: true });
        railing(b, F, [end, front, DECK_TOP], [end, 0.04, DECK_TOP], IRON, { iron: true });
        for (const s of [start, end]) F.box(b, s, front, 0.026, 0.026, DECK_TOP, DECK_TOP + 0.92, IRON);
        handrail(b, F, start, [front, DECK_TOP + 0.06], [treads.at(-1).to - 0.06, 0.1], IRON);
      });
    return kit.plex;
  }
  if (deck.stoop) return stoop(kit, F, depth, half, treads, wall.eave ?? Infinity);
  const kind = wall.low ? "shed" : pick(look.porch, key, 270);
  const style = pick(look.posts, key, 272);
  const tone = kit.stepTone;
  floor(kit, F, depth, half);
  const open = steps(kit, F, treads, tone);
  // the beam round the open sides, on its posts
  const beam = CEILING - BEAM,
    inset = style === "craftsman" || style === "pier" ? 0.24 : 0.13,
    ps = half - inset,
    pd = depth - inset;
  F.box(detail, 0, pd, ps + 0.1, 0.08, beam, CEILING, trim, { top: false, bottom: true });
  for (const s of [-1, 1])
    F.box(detail, s * ps, pd / 2, 0.08, pd / 2, beam, CEILING, trim, { top: false, bottom: true });
  const at = [
    [-ps, pd],
    [ps, pd],
  ];
  // (a wide porch has a pair by the steps as well)
  if (ps > open + 0.75 && style !== "pier") at.push([-open - 0.12, pd], [open + 0.12, pd]);
  posts(kit, F, style, at, DECK_TOP, beam);
  const D = depth + 0.45,
    W = half + 0.25;
  // (as high as the wall lets it, but a wide gable no steeper than its house's)
  const top = Math.min(
    ROOF_MAX,
    wall.eave ? wall.eave - 0.06 : ROOF_MAX,
    CEILING + EDGE + (kind === "gable" ? W * 0.62 : 0.7),
  );
  if (wall.low) porchRoof(kit, F, "shed", W, D, { top: wall.top + 0.9 * wall.slope + 0.03, back: 0.9 });
  else
    porchRoof(kit, F, top < CEILING + EDGE + 0.2 ? "shed" : kind, W, D, { top: Math.max(top, CEILING + EDGE + 0.06) });
  const rails = trim;
  near.push((b) => {
    for (const s of [-1, 1]) {
      railing(b, F, [s * (open + (at.length > 2 ? 0.2 : 0)), pd, DECK_TOP], [s * (ps - 0.08), pd, DECK_TOP], rails);
      railing(b, F, [s * ps, 0.02, DECK_TOP], [s * ps, pd - 0.08, DECK_TOP], rails);
      // (a rail beside the steps, from the post by them down to the walk)
      if (hash01(key, 273) < 0.6)
        handrail(b, F, s * (open - 0.06), [pd, DECK_TOP + 0.04], [treads.at(-1).to - 0.05, 0.12], rails);
    }
    // rafter tails under the edge of a craftsman's roof
    if (look.brackets && style === "craftsman" && kind !== "gable")
      for (let s = -W + 0.2; s < W; s += 0.42)
        F.box(b, s, D - 0.24, 0.035, 0.2, CEILING - 0.09, CEILING, trim, { top: false, bottom: true });
    if (kind === "gable" && look.brackets)
      for (const s of [-1, 0, 1])
        F.box(
          b,
          s * (W - 0.32),
          D - 0.05,
          0.045,
          0.12,
          CEILING - 0.02 + (s ? 0 : top - CEILING - 0.42),
          CEILING + 0.1 + (s ? 0 : top - CEILING - 0.42),
          trim,
          { bottom: true },
        );
    floorboards(b, F, depth, half, kit.floor);
  });
  return { F, depth, half, top, W, D, stair: false };
}

// The underside of what stands over a door in place of its porch's roof, for its lamp (home-lights.js): a slab
// about (s, d) at height z, as a box.
const underside = (F, s, d, hs, hd, z) => ({ part: "porch_roof", ...slabOf(F, s, d, hs, hd, z), z0: z, z1: z + 0.1 });

// Where a porch's steps lie: from and to out of the wall, their half width and their height.
function stepsOf(boxes, deck, depth) {
  const treads = [];
  let from = depth;
  // (each tread starts where the one above it ends)
  for (const b of boxes) {
    if (b.part !== "porch_step" || b.stair) continue;
    const to = (b.cx - deck.cx) * deck.ux + (b.cy - deck.cy) * deck.uy + deck.hl + b.hl;
    treads.push({ from, to, wide: b.hw, z: b.z1 });
    from = to;
  }
  return treads;
}

// The deck: a boarded floor with its edge in the trim, over a skirt set back in its shade.
function floor(kit, F, depth, half, { z = DECK_TOP } = {}) {
  const { detail, near, trim } = kit;
  F.fixed(detail, 0, depth / 2, half, depth / 2, z - 0.05, z, kit.floor);
  F.fixed(detail, 0, depth / 2 - 0.02, half - 0.03, depth / 2 - 0.02, z - 0.2, z - 0.05, trim, { top: false });
  if (kit.brickBase) {
    kit.masonry(F, 0, depth / 2 - 0.04, half - 0.06, depth / 2 - 0.04, 0, z - 0.2, kit.pier, kit.pierFinish);
    return;
  }
  F.fixed(detail, 0, depth / 2 - 0.07, half - 0.09, depth / 2 - 0.07, 0, z - 0.2, SHADE, { top: false });
  // upright boards over the dark
  const boards = shaded(trim, 0.82);
  near.push((b) => {
    const d = depth - 0.05;
    for (let s = -half + 0.12; s < half - 0.05; s += 0.13)
      b.quad(
        F.P(s - 0.045, d, 0.02),
        F.P(s + 0.045, d, 0.02),
        F.P(s + 0.045, d, z - 0.2),
        F.P(s - 0.045, d, z - 0.2),
        null,
        boards,
        F.n,
      );
    for (const side of [-1, 1])
      for (let q = 0.1; q < depth - 0.08; q += 0.13)
        b.quad(
          F.P(side * (half - 0.05), q - 0.045, 0.02),
          F.P(side * (half - 0.05), q + 0.045, 0.02),
          F.P(side * (half - 0.05), q + 0.045, z - 0.2),
          F.P(side * (half - 0.05), q - 0.045, z - 0.2),
          null,
          boards,
          scaled(F.t, side),
        );
  });
}
// The gaps between its boards.
function floorboards(b, F, depth, half, tone) {
  const gap = shaded(tone, 0.55),
    z = DECK_TOP + 0.004;
  for (let s = -half + 0.14; s < half; s += 0.14)
    b.quad(
      F.P(s - 0.006, 0.02, z),
      F.P(s + 0.006, 0.02, z),
      F.P(s + 0.006, depth, z),
      F.P(s - 0.006, depth, z),
      null,
      gap,
      [0, 0, 1],
    );
}
function handrail(b, F, s, [d0, z0], [d1, z1], color) {
  const high = 0.86;
  F.box(b, s, d1, 0.035, 0.035, 0, z1 + high, color);
  const P = (side, d, z) => F.P(s + side * 0.03, d, z);
  const a = z0 + high,
    c = z1 + high;
  b.quad(P(-1, d0, a), P(1, d0, a), P(1, d1, c), P(-1, d1, c), null, color, [0, 0, 1]);
  b.quad(P(-1, d0, a - 0.05), P(1, d0, a - 0.05), P(1, d1, c - 0.05), P(-1, d1, c - 0.05), null, color, [0, 0, -1]);
  for (const side of [-1, 1])
    b.quad(
      P(side, d0, a - 0.05),
      P(side, d1, c - 0.05),
      P(side, d1, c),
      P(side, d0, a),
      null,
      color,
      scaled(F.t, side),
    );
}

// A small landing with steps before a door, under a hood on two brackets where the eave leaves it the room.
function stoop(kit, F, depth, half, treads, eave) {
  const { detail, near, trim, roof, roofCol, snow, key } = kit;
  F.fixed(detail, 0, depth / 2, half, depth / 2, 0, DECK_TOP - 0.05, shaded(kit.stepTone, 0.82), { top: false });
  F.fixed(detail, 0, depth / 2 + 0.01, half + 0.02, depth / 2 + 0.01, DECK_TOP - 0.05, DECK_TOP, kit.stepTone);
  const open = steps(kit, F, treads, kit.stepTone);
  const W = 0.86,
    D = 0.72,
    z = 2.93,
    top = 3.4;
  const hood = eave > top + 0.1,
    gabled = hood && hash01(key, 274) < 0.55;
  if (hood) F.fixed(detail, 0, D / 2, W, D / 2, z, z + 0.09, trim, { top: false, bottom: true });
  if (gabled) {
    for (const s of [-1, 1])
      roof.quad(
        F.P(s * (W + 0.04), 0, z + 0.09),
        F.P(s * (W + 0.04), D + 0.04, z + 0.09),
        F.P(0, D + 0.04, top),
        F.P(0, 0, top),
        null,
        roofCol,
        [0, 0, 1],
      );
    detail.tri(F.P(-W, D, z + 0.09), F.P(W, D, z + 0.09), F.P(0, D, top - 0.03), null, trim, F.n);
  } else if (hood) {
    roof.quad(
      F.P(-W - 0.04, D + 0.04, z + 0.09),
      F.P(W + 0.04, D + 0.04, z + 0.09),
      F.P(W + 0.04, 0, top),
      F.P(-W - 0.04, 0, top),
      null,
      roofCol,
      [0, 0, 1],
    );
    for (const s of [-1, 1])
      detail.tri(F.P(s * W, 0, z + 0.09), F.P(s * W, D, z + 0.09), F.P(s * W, 0, top), null, trim, scaled(F.t, s));
    snow.push({ key, edge: [F.P(-W - 0.04, D + 0.04, z + 0.09), F.P(W + 0.04, D + 0.04, z + 0.09)], out: F.n });
  }
  near.push((b) => {
    for (const s of [-1, 1]) {
      // the brackets, and an iron rail beside the steps
      const at = s * (W - 0.12);
      for (const face of hood ? [-1, 1] : [])
        b.quad(
          F.P(at + face * 0.03, 0, z - 0.5),
          F.P(at + face * 0.03, 0.09, z - 0.5),
          F.P(at + face * 0.03, D - 0.1, z),
          F.P(at + face * 0.03, 0, z),
          null,
          trim,
          scaled(F.t, face),
        );
      if (hood)
        b.quad(
          F.P(at - 0.03, 0.09, z - 0.5),
          F.P(at + 0.03, 0.09, z - 0.5),
          F.P(at + 0.03, D - 0.1, z),
          F.P(at - 0.03, D - 0.1, z),
          null,
          trim,
          [F.n[0], F.n[1], -1],
        );
      railing(b, F, [s * (open - 0.06), 0.04, DECK_TOP], [s * (open - 0.06), depth, DECK_TOP], IRON, { iron: true });
      handrail(b, F, s * (open - 0.06), [depth, DECK_TOP + 0.04], [treads.at(-1).to, 0.1], IRON);
    }
  });
  return { F, depth, half, top, W, D, balcony: true };
}

// A Vancouver special: a balcony right across the first floor, over the entrance.
function balconyFront(kit, F, depth, half, treads) {
  const { detail, near, trim, key } = kit;
  F.fixed(detail, 0, depth / 2, half, depth / 2, 0, DECK_TOP, CONCRETE);
  steps(kit, F, treads, CONCRETE);
  const W = half + 0.2,
    D = depth + 0.25,
    top = CEILING + 0.24;
  F.fixed(detail, 0, D / 2, W, D / 2, CEILING, top, trim, { bottom: true });
  F.fixed(detail, 0, D / 2, W - 0.02, D / 2 - 0.02, top, top + 0.02, kit.floor);
  const iron = hash01(key, 276) < 0.6;
  posts(
    kit,
    F,
    iron ? "iron" : "square",
    [
      [-half + 0.13, depth - 0.13],
      [half - 0.13, depth - 0.13],
    ],
    DECK_TOP,
    CEILING,
  );
  const rail = iron ? IRON : trim;
  // (the top rail shows from down the street)
  F.box(detail, 0, D - 0.07, W - 0.05, 0.03, top + 0.96, top + 1.02, rail, { bottom: true });
  for (const s of [-1, 1])
    F.box(detail, s * (W - 0.07), D / 2, 0.03, D / 2 - 0.07, top + 0.96, top + 1.02, rail, { bottom: true });
  near.push((b) => {
    railing(b, F, [-W + 0.07, D - 0.07, top], [W - 0.07, D - 0.07, top], rail, { iron, high: 0.97 });
    for (const s of [-1, 1])
      railing(b, F, [s * (W - 0.07), 0.02, top], [s * (W - 0.07), D - 0.07, top], rail, { iron, high: 0.97 });
  });
  kit.snow.push({ key, slab: slabOf(F, 0, D / 2, W, D / 2, top + 0.02), deep: 0.1 });
  return { F, depth, half, top, W, D, balcony: true, under: underside(F, 0, D / 2, W, D / 2, CEILING) };
}
function slabOf(F, s, d, hs, hd, z) {
  const [cx, cy] = F.at(s, d);
  return { cx, cy, ux: F.t[0], uy: F.t[1], hl: hs, hw: hd, z };
}

export const PLEX_FLOOR = 3.02; // the balcony and the foot of its door (buildings.js)
const LANDING = 0.97; // the front rail stands 4 cm in, in line with the stair's inner string
const PAD = 0.045;
const HALF = 0.43;
const CENTRE = LANDING - 0.04 - HALF; // metres from the wall at the top
const TREADS = 14; // fifteen equal rises, the last onto the balcony

// A quarter-turn up to a balcony. Sample BOTH edges of each tread along the same walking line.
// The steps fan round the bend, so neither the outer gaps nor the overlapping inner ends of a
// pair of straight flights survive it. The strings and handrails follow those very edges.
function stairRun(outer, foot, reach) {
  const radius = Math.min(0.9, outer - reach, foot - CENTRE);
  const straight = foot - CENTRE - radius;
  const bend = (Math.PI / 2) * radius;
  const length = straight + bend + outer - reach - radius;
  if (radius < 0.59 || length < 2.52) return null;
  return { radius, straight, bend, length };
}

function flight({ detail, near, tread }, F, { side, outer, foot, run }) {
  const { radius, straight, bend, length } = run;
  const station = (k) => (k * length) / TREADS;
  const edge = (m, offset) => {
    if (m <= straight) return [side * (outer + offset), foot - m];
    const turn = m - straight;
    if (turn >= bend) return [side * (outer - radius - (turn - bend)), CENTRE - offset];
    const angle = turn / radius;
    return [
      side * (outer - radius + (radius + offset) * Math.cos(angle)),
      CENTRE + radius - (radius + offset) * Math.sin(angle),
    ];
  };
  const rows = Array.from({ length: TREADS + 1 }, (_, k) => [edge(station(k), -HALF), edge(station(k), HALF)]);
  const rise = (PLEX_FLOOR - PAD) / (TREADS + 1);
  // The straight parts take a single face. The strings run just above the fronts of the treads.
  const turns = [0];
  for (let k = 1; k < TREADS; k++) if (station(k + 1) > straight && station(k - 1) < straight + bend) turns.push(k);
  turns.push(TREADS);
  const z = (k) => PAD + (k + 1) * rise;
  // Only the outer faces make the silhouette down the block. Draw the inside with the treads.
  const strings = (b, outside) => {
    for (let j = 1; j < turns.length; j++) {
      const a = turns[j - 1],
        c = turns[j];
      for (const edge of [0, 1]) {
        const lower = rows[a][edge],
          upper = rows[c][edge];
        const p = F.P(...lower, Math.max(0, z(a) - 0.27)),
          q = F.P(...upper, z(c) - 0.27),
          r = F.P(...upper, z(c) + 0.015),
          s = F.P(...lower, z(a) + 0.015);
        const outward = edge === (side > 0 ? 1 : 0);
        if (outside === outward) b.quad(p, q, r, s, null, IRON);
        else b.quad(s, r, q, p, null, IRON);
      }
    }
  };
  strings(detail, true);
  F.box(detail, side * outer, foot - 0.09, 0.5, 0.2, 0, PAD, CONCRETE);
  near.push((b) => {
    strings(b, false);
    for (let k = 0; k < TREADS; k++) {
      const [a, c] = rows[k].map((v) => F.P(...v, z(k)));
      const [d, e] = rows[k + 1].map((v) => F.P(...v, z(k)));
      const [p, q, r, s] = [a, c, d, e].map(([x, y, h]) => [x, y, h - 0.045]);
      b.quad(a, c, e, d, null, tread, [0, 0, 1]);
      b.quad(p, q, s, r, null, tread, [0, 0, -1]);
      const out = [a[0] - d[0], a[1] - d[1], 0];
      b.quad(p, q, c, a, null, tread, out);
      b.quad(r, s, e, d, null, tread, scaled(out, -1));
    }
    for (const edge of [0, 1]) {
      for (const [j, k] of turns.entries()) {
        const at = rows[k][edge],
          end = k === 0 || k === TREADS;
        const h = end ? 0.027 : 0.012;
        F.box(b, ...at, h, h, k ? z(k) - rise : PAD, z(k) + 1, IRON);
        if (!j) continue;
        const i = turns[j - 1];
        railing(b, F, [...rows[i][edge], z(i)], [...at, z(k)], IRON, PLEX_RAIL);
      }
    }
  });
}
// An iron balcony from s0 to s1, `deep` out, its floor at z. `gap` leaves the "left" or "right" end open for a stair.
function ironBalcony(kit, F, s0, s1, deep, z, gap = null) {
  const { detail, near } = kit;
  F.fixed(detail, (s0 + s1) / 2, deep / 2, (s1 - s0) / 2, deep / 2, z - 0.12, z, kit.tread, { bottom: true });
  near.push((b) => {
    if (s1 - s0 > 0.15) railing(b, F, [s0, deep - 0.04, z], [s1, deep - 0.04, z], IRON, PLEX_RAIL);
    if (gap !== "left") railing(b, F, [s0 + 0.03, 0.02, z], [s0 + 0.03, deep - 0.04, z], IRON, PLEX_RAIL);
    if (gap !== "right") railing(b, F, [s1 - 0.03, 0.02, z], [s1 - 0.03, deep - 0.04, z], IRON, PLEX_RAIL);
    // its brackets
    for (const s of [s0 + 0.1, s1 - 0.1])
      for (const face of [-1, 1])
        b.quad(
          F.P(s + face * 0.012, 0, z - 0.62),
          F.P(s + face * 0.012, 0.06, z - 0.62),
          F.P(s + face * 0.012, deep - 0.12, z - 0.12),
          F.P(s + face * 0.012, 0, z - 0.12),
          null,
          IRON,
          scaled(F.t, face),
        );
  });
  kit.snow.push({
    key: kit.key,
    slab: slabOf(F, (s0 + s1) / 2, deep / 2, (s1 - s0) / 2 - 0.04, deep / 2 - 0.04, z),
    deep: 0.08,
  });
}
// Try the roomier end of a pair's wall first. A porch has its own steps in the middle, so its
// flight stays on one side of them. Leave the balcony closed if neither end has a clear walk to
// the sidewalk. A path starts just beyond any porch roof's box and keeps clear of the other
// houses, driveways, trunks and poles (walkToSidewalk).
function fitStair(kit, F, deck, room, walk, sites, roof) {
  const reach = deck ? 0.68 : 1.36;
  const depth = deck ? 2 * deck.hl : 0;
  const start = deck ? depth + 0.46 : 0.01;
  const first = deck ? (hash01(kit.key, 277) < 0.5 ? -1 : 1) : room[1] > room[0] ? 1 : -1;
  for (const side of [first, -first]) {
    const outer = Math.min(room[side > 0 ? 1 : 0] - 0.5, reach + 2.05);
    if (outer < reach + 0.59) continue;
    const [x, y] = F.at(side * outer, start);
    const path = walk({ x, y, ux: F.n[0], uy: F.n[1] });
    if (!path) continue;
    // The pad ends 11 cm past the first riser. Leave room for it, even at a slant to the street.
    const foot = Math.min(deck ? depth + 1.08 : 3.35, start + path.length - 0.36);
    if (deck && foot < depth + 0.86) continue;
    const run = stairRun(outer, foot, reach);
    if (!run || ![-0.5, 0.5].every((s) => kit.clear(...F.at(side * outer + s, foot + 0.12)))) continue;
    const from = deck ? outer - 0.5 : reach;
    const hs = (outer + 0.5 - from) / 2,
      hd = (foot + 0.12 - depth) / 2;
    const s = side * (from + hs),
      d = depth + hd;
    // Check right back to the deck, including the strip under the old porch roof.
    // Only the roof this balcony replaces may overlap it.
    const [cx, cy] = F.at(s, d);
    if (sites.overlaps({ cx, cy, ux: F.t[0], uy: F.t[1], hl: hs, hw: hd - 0.01 }, roof)) continue;
    kit.reserve(F, s, d, hs, hd);
    const [px, py] = F.at(side * outer, foot);
    return { side, outer, foot, reach, run, path: { ...path, x: px, y: py, length: path.length - (foot - start) } };
  }
  return null;
}

// The same balcony, doors and stair on a plex with a porch or a pair of doors on the street.
// A balcony doorway needs a real wall behind it. A box door in front of a jog in the outline
// keeps its porch, without hanging an upper door in the air.
export function plexEntry(kit, boxes, door, pair, walk, sites) {
  const deck = boxes.find((b) => b.part === "porch");
  if (!deck && (!pair?.entrance || pair.length - 0.14 < 1.2 || kit.wallH < 5.6)) return null;
  let F, room;
  if (deck) {
    F = frameOfDeck(deck);
    if (kit.wallH < 5.6) {
      const W = Math.min(deck.hw, 1.3);
      F.box(kit.detail, 0, 0.55, W, 0.55, CEILING, CEILING + 0.12, kit.trim, { bottom: true });
      return { under: underside(F, 0, 0.55, W, 0.55, CEILING) };
    }
    room = [deck.hw, deck.hw];
  } else {
    const { wall: w, at } = pair.entrance;
    F = frameOn(pair.x, pair.y, w.nx, w.ny);
    // The entrance may span two edges of one straight wall, as its windows do.
    room = [at + w.on[0], w.l - at + w.on[1]];
  }
  const half = deck ? deck.hw : 1.36;
  const doors = (!deck || door?.on) && half >= 0.7;
  const roof = deck && boxes.find((b) => b.part === "porch_roof");
  const stair = doors ? fitStair(kit, F, deck, room, walk, sites, roof) : null;
  const from = stair?.side < 0 ? -stair.reach : -half;
  const to = stair?.side > 0 ? stair.reach : half;
  const gap = stair ? (stair.side > 0 ? "right" : "left") : null;
  ironBalcony(kit, F, from, to, LANDING, PLEX_FLOOR, gap);
  if (stair) flight(kit, F, stair);
  const levels = kit.wallH > 8.6 ? 2 : 1;
  if (levels === 2) ironBalcony(kit, F, from, to, 0.8, PLEX_FLOOR + 3);
  return {
    balcony: true,
    levels: doors ? levels : 0,
    stairSide: stair?.side,
    path: stair?.path,
    under: underside(F, (from + to) / 2, LANDING / 2, (to - from) / 2, LANDING / 2, PLEX_FLOOR - 0.12),
  };
}
// A bay standing over a porch, up the first floor: three faces with a window in each, under a small hipped
// roof. `top`: the height its walls may reach.
export function oriel(kit, over, centre, top) {
  const { F } = over;
  const { detail, roof, roofCol, trim } = kit;
  const deep = 0.62,
    front = 0.78,
    side = 1.22,
    z0 = 3.05,
    z1 = Math.min(5.72, top);
  if (z1 < 5.55 || over.depth < 1.2) return false;
  const out = [
    [centre - side, 0],
    [centre - front, deep],
    [centre + front, deep],
    [centre + side, 0],
  ];
  for (let k = 0; k < 3; k++) kit.windowWall(F, out[k], out[k + 1], z0, z1, k === 1 ? 1 : 0.62);
  const o = 0.16;
  const rim = [
    [centre - side - o, 0],
    [centre - front - o * 0.6, deep + o],
    [centre + front + o * 0.6, deep + o],
    [centre + side + o, 0],
  ];
  const peak = [
    [centre - front * 0.7, 0],
    [centre + front * 0.7, 0],
  ];
  const P = ([s, d], z) => F.P(s, d, z);
  const h = z1 + 0.14,
    t = z1 + 0.5;
  for (let k = 0; k < 3; k++) {
    const a = rim[k],
      b = rim[k + 1];
    const away = [
      F.t[0] * (b[1] - a[1]) * -1 + F.n[0] * (b[0] - a[0]),
      F.t[1] * (b[1] - a[1]) * -1 + F.n[1] * (b[0] - a[0]),
      0,
    ];
    detail.quad(P(a, z1), P(b, z1), P(b, h), P(a, h), null, trim, away);
  }
  detail.quad(P(rim[0], z1), P(rim[1], z1), P(rim[2], z1), P(rim[3], z1), null, trim, [0, 0, -1]);
  const up = [0, 0, 1];
  roof.quad(P(rim[1], h), P(rim[2], h), P(peak[1], t), P(peak[0], t), null, roofCol, up);
  roof.tri(P(rim[0], h), P(rim[1], h), P(peak[0], t), null, roofCol, up);
  roof.tri(P(rim[2], h), P(rim[3], h), P(peak[1], t), null, roofCol, up);
  // the belt under the windows
  for (let k = 0; k < 3; k++) {
    const [a, b] = [out[k], out[k + 1]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]),
      ns = -(b[1] - a[1]) / l,
      nd = (b[0] - a[0]) / l,
      e = 0.03;
    detail.quad(
      F.P(a[0] + ns * e, a[1] + nd * e, 3.66),
      F.P(b[0] + ns * e, b[1] + nd * e, 3.66),
      F.P(b[0] + ns * e, b[1] + nd * e, 3.74),
      F.P(a[0] + ns * e, a[1] + nd * e, 3.74),
      null,
      trim,
      [F.t[0] * ns + F.n[0] * nd, F.t[1] * ns + F.n[1] * nd, 0],
    );
  }
  return true;
}

// The dormers of a pitched roof r ({ cx, cy, ux, uy, hl, hw }) with section { top, zE, hip }, on the slopes `sides`
// (±1). Each keeps inside the roof's edge and under its ridge. `clear`: [u, v] a chimney comes through at.
export const DORMER_BACK = 0.5; // from the wall's face in to the dormer's
export function dormers(kit, r, { top, zE, hip }, eave, sides, clear = null) {
  const { look, key, detail, roof, roofCol, trim, near } = kit;
  const slope = (top - zE) / (r.hw + eave);
  const zAt = (v) => top - slope * v;
  const face = r.hw - DORMER_BACK;
  const base = zAt(face) - 0.03;
  const room = top - 0.12 - base;
  const scale = Math.min(0.84, (room - 0.35) / 1.8);
  if (scale < 0.62 || face < 1.2) return 0;
  const high = 1.8 * scale,
    half = 0.98 * scale + 0.06;
  const gabled = room - high > half * 0.62 + 0.05;
  const ridge = base + high + (gabled ? Math.min(half * 0.95, room - high) : Math.min(0.32, room - high));
  const run = (hip ? Math.max(0, r.hl - r.hw) + (r.hw * (top - ridge)) / (top - zE) : r.hl - 0.4) - half - 0.35;
  if (run < 0) return 0;
  const most = Math.min(4, 1 + Math.floor((2 * run) / (half * 2 + (look.cover === "metal" ? 0.95 : 1.7))));
  const n = Math.max(1, Math.min(most, 1 + Math.floor(hash01(key, 281) * (look.dormers > 0.6 ? 3.4 : 2.2))));
  let count = 0;
  for (const side of sides) {
    // (its frame: s along the ridge, d out from the roof's middle toward this side)
    const F = frameOn(r.cx, r.cy, -side * r.uy, side * r.ux);
    const along = F.t[0] * r.ux + F.t[1] * r.uy;
    for (let k = 0; k < n; k++) {
      const s = n === 1 ? (hash01(key, 282) - 0.5) * run : -run * 0.86 + (1.72 * run * k) / (n - 1);
      if (clear && Math.sign(clear[1]) === side && Math.abs(s * along - clear[0]) < half + 0.6) continue;
      const eaveZ = base + high,
        o = 0.13,
        front = face + 0.2;
      kit.dormerFace(F, s, face, base, half, high, gabled ? ridge - 0.04 : eaveZ, scale, k);
      // cheeks back to the roof
      const back = (top - eaveZ) / slope;
      for (const e of [-1, 1])
        kit.siding(
          { ...F, P: (x, _d, z) => F.P(s + e * half, x, z), n: scaled(F.t, e) },
          [
            [face, base],
            [face, eaveZ],
            [back, eaveZ],
          ],
          0,
          kit.dormerCol,
          kit.dormerFinish,
        );
      const up = [0, 0, 1];
      if (gabled) {
        const fall = ((ridge - eaveZ) * o) / half;
        const low = eaveZ - fall,
          lowBack = (top - low) / slope,
          topBack = (top - ridge) / slope;
        for (const e of [-1, 1]) {
          roof.quad(
            F.P(s + e * (half + o), front, low),
            F.P(s, front, ridge),
            F.P(s, topBack, ridge),
            F.P(s + e * (half + o), lowBack, low),
            null,
            roofCol,
            up,
          );
          detail.quad(
            F.P(s + e * (half + o), front, low),
            F.P(s, front, ridge),
            F.P(s, front, ridge - 0.12),
            F.P(s + e * (half + o), front, low - 0.12),
            null,
            trim,
            F.n,
          );
        }
      } else {
        const low = eaveZ + 0.02,
          topBack = Math.max(0.05, (top - ridge) / slope);
        roof.quad(
          F.P(s - half - o, front, low),
          F.P(s + half + o, front, low),
          F.P(s + half + o, topBack, ridge),
          F.P(s - half - o, topBack, ridge),
          null,
          roofCol,
          up,
        );
        detail.quad(
          F.P(s - half - o, front, low - 0.12),
          F.P(s + half + o, front, low - 0.12),
          F.P(s + half + o, front, low),
          F.P(s - half - o, front, low),
          null,
          trim,
          F.n,
        );
        for (const e of [-1, 1])
          detail.tri(
            F.P(s + e * half, front, low),
            F.P(s + e * half, back, low),
            F.P(s + e * half, topBack, ridge),
            null,
            trim,
            scaled(F.t, e),
          );
      }
      // (corner boards, and flashing where it meets the roof)
      near.push((b) => {
        for (const e of [-1, 1])
          F.box(b, s + e * (half - 0.03), face + 0.005, 0.045, 0.02, base, eaveZ, trim, { top: false });
        F.box(b, s, face + 0.05, half + 0.04, 0.06, base - 0.02, base + 0.05, shaded(roofCol, 0.7));
      });
      count++;
    }
  }
  return count;
}

// A chimney in brick or stone with a corbelled head, a cap and one or two clay pots.
export function chimney(kit, x, y, ux, uy, z0, z1, finish, color) {
  const { detail, near } = kit;
  const F = frameOn(x, y, -uy, ux);
  const hs = 0.36,
    hd = 0.3;
  kit.masonry(F, 0, 0, hs, hd, z0, z1 - 0.2, color, finish);
  kit.masonry(F, 0, 0, hs + 0.045, hd + 0.045, z1 - 0.2, z1, shaded(color, 0.9), finish);
  F.box(detail, 0, 0, hs + 0.07, hd + 0.07, z1, z1 + 0.08, STONE, { bottom: true });
  const pots = hash01(kit.key, 284) < 0.5 ? [-0.16, 0.16] : [0];
  const pot = [
    [0.1, z1 + 0.08],
    [0.085, z1 + 0.28],
    [0.115, z1 + 0.28],
    [0.115, z1 + 0.33],
  ];
  near.push((b) => {
    for (const s of pots) lathe(b, F, s, 0, pot, POT, 8);
  });
}
const POT = rgb(0x9a5a3c);

// The colours and finishes a house's front takes from its look, for a kit.
export function frontColors(look, key, { style, wallCol, trim }) {
  const masonry = style === "brick" || style === "stone";
  const timber = !masonry && !look.bricks;
  const brick = BRICK_TONES[Math.floor(hash01(key, 285) * BRICK_TONES.length)];
  // (a craftsman's piers in river stone on some, else in brick; a masonry house's in its own wall's)
  const cobble = timber && hash01(key, 286) < 0.4;
  return {
    pier: masonry ? shaded(wallCol, 0.95) : cobble ? shaded(STONE, 0.85) : brick,
    pierFinish: masonry ? style : cobble ? "stone" : "brick",
    brickBase: masonry || (style === "stucco" && chance(0.5, key, 287)),
    floor: BOARDS[Math.floor(hash01(key, 288) * BOARDS.length)],
    stepTone: masonry || hash01(key, 289) < 0.65 ? CONCRETE : BOARDS[Math.floor(hash01(key, 288) * BOARDS.length)],
    tread: rgb(0x55585a),
    ceiling: shaded(trim, 0.78).lerp(rgb(0xa9bcc0), 0.35),
  };
}
