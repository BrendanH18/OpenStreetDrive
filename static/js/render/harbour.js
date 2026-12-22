// The sea and its harbour edges, from a map's coast layer (jev/osm/coast.py; map.coast): the open water
// out to the far shore, and where a street runs along it (a `quay` in the layer), a granite coping
// at the water's edge with a timber boardwalk behind it, an iron railing broken by mooring berths
// with a bollard in each, lamp standards along the walk, timber wharves (`piers`) with bollards round
// their edges, and boats tied up alongside where the water beside a berth is open. Beyond the surveyed
// map, where the filler city would lay lawn between the map's streets and a harbour, the waterfront is
// a paved apron with a stone edge to the water.
//
// The data says only where the shore, the wharves and the streets are: the dressing is stylised and
// the same in every harbour town, laid out from hashes of the positions (never the simulation's random
// numbers). Nothing here is driving geometry, and the layer is outside the map's fingerprint. The
// whole harbour is four draws: the water, the decks, the iron and boats, and the lanterns, plus the
// iron's shadow. Vancouver's maps keep their hand-drawn English Bay (surroundings.js) instead of the
// mapped sea (`sea: false`); their quays would still be dressed (they have none near their streets).

import * as THREE from "three";
import { glowsAtNight } from "./atmosphere.js";
import { GeoBuilder, hash01 } from "./geo.js";
import { LAYER, groundLayer } from "./scene.js";
import { waterGeometry, waterMaterial } from "./water.js";
import { snowable } from "./weather.js";
import { APRON_ROW_M, harbourShore } from "../map/waterfront.js";
import { seaBodies } from "../map/waters.js";

export {
  APRON_REACH_M,
  APRON_ROW_M,
  APRON_STREET_M,
  KERB_M,
  MIN_APRON_M,
  harbourGround,
  quayRows,
  waterfrontRuns,
} from "../map/waterfront.js";

export const COPING_M = 0.7; // the granite edge of a quay
export const COPING_Z = 0.28; // how far the quay stands above the water
export const DECK_Z = 0.14; // the boardwalk behind it
export const PIER_Z = 0.32;
export const MIN_WALK_M = 1.5; // a boardwalk narrower than this is left out
export const POST_M = 2; // railing posts
export const BERTH_M = 30; // a gap in the railing with a bollard, this often along a quay
export const BERTH_GAP_M = 4;
export const LAMP_M = 24;
export const BOAT_M = 36; // a boat may lie alongside this often
const APRON_Z = 0.08;
const RAIL_Z = [0.78, 1.26];

const STONE = new THREE.Color(0xb8b2a6),
  STONE_FACE = new THREE.Color(0x6d6a63),
  WOOD = new THREE.Color(0x8d7458),
  WOOD_EDGE = new THREE.Color(0x4f4234),
  IRON = new THREE.Color(0x26292c),
  BOLLARD = new THREE.Color(0x1f2224),
  LAMP = new THREE.Color(0x2b3a34),
  PAVING = new THREE.Color(0x9d988e);
const HULLS = [0xf1efe8, 0x1f2c3c, 0x8c2a22, 0x2a4a3a, 0xe9e5d6];

// A point `lat` meters to the right of a quay row (negative: inland), at height z.
const at = (r, lat, z = 0) => [r.x + r.nx * lat, r.y + r.ny * lat, z];

function signedArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return a / 2;
}

// Positions every `step` meters along a quay, from `offset`, each as a row (interpolated).
export function along(rows, step, offset = 0) {
  const out = [];
  if (rows.length < 2) return out;
  let i = 0;
  for (let s = offset; s <= rows.at(-1).s; s += step) {
    while (i < rows.length - 2 && rows[i + 1].s < s) i++;
    const a = rows[i],
      b = rows[i + 1];
    const t = b.s > a.s ? Math.min(1, Math.max(0, (s - a.s) / (b.s - a.s))) : 0;
    const nx = a.nx + (b.nx - a.nx) * t,
      ny = a.ny + (b.ny - a.ny) * t,
      l = Math.hypot(nx, ny) || 1;
    out.push({ s, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, nx: nx / l, ny: ny / l, w: Math.min(a.w, b.w) });
  }
  return out;
}

// The apron's runs as pieces to draw, { a, b, wet0, wet1 } with a and b the { x0, x1, y } of their
// lower and upper edges: where a run has one partner in the next row (and it one in this), the two
// are joined from row middle to row middle so a slanting edge is smooth; elsewhere each run's half
// rows stand on their own.
export function apronPieces(runs) {
  const rows = new Map();
  for (const r of runs) {
    if (!rows.has(r.y0)) rows.set(r.y0, []);
    rows.get(r.y0).push(r);
  }
  const overlaps = (p, q) => Math.max(p.x0, q.x0) < Math.min(p.x1, q.x1);
  const up = new Map(),
    joined = new Set();
  for (const [y0, list] of rows) {
    const next = rows.get(y0 + APRON_ROW_M) ?? [];
    for (const r of list) {
      const hits = next.filter((q) => overlaps(r, q));
      if (hits.length === 1 && list.filter((p) => overlaps(p, hits[0])).length === 1) {
        up.set(r, hits[0]);
        joined.add(hits[0]);
      }
    }
  }
  const pieces = [];
  for (const r of runs) {
    const mid = (r.y0 + r.y1) / 2;
    const edge = (y, q = r) => ({ x0: q.x0, x1: q.x1, y });
    if (!joined.has(r)) pieces.push({ a: edge(r.y0), b: edge(mid), wet0: r.wet0, wet1: r.wet1 });
    const q = up.get(r);
    if (q)
      pieces.push({
        a: edge(mid),
        b: edge((q.y0 + q.y1) / 2, q),
        wet0: r.wet0 && q.wet0,
        wet1: r.wet1 && q.wet1,
      });
    else pieces.push({ a: edge(mid), b: edge(r.y1), wet0: r.wet0, wet1: r.wet1 });
  }
  return pieces;
}

// Is a point along a quay in one of its mooring berths (where the railing opens)?
export const inBerth = (s) => {
  const k = (s + BERTH_GAP_M / 2) % BERTH_M;
  return k >= 0 && k < BERTH_GAP_M && s > BERTH_M / 2;
};

// Timber decks get plank seams across the walk and a little tone from plank to plank (aDeck: 1 on a
// deck, its seams along `uv.x`, in meters); the apron's setts are laid in running bond (aDeck: 2, uv
// in meters east and north).
function deckMaterial() {
  const material = snowable(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 }), "concrete");
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float aDeck;\nvarying float vDeck;\nvarying vec2 vDeckUv;",
      )
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvDeck = aDeck;\nvDeckUv = uv;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying float vDeck;
        varying vec2 vDeckUv;
        float deckHash( float p ) { return fract( sin( p * 91.17 ) * 43758.5453 ); }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        if ( vDeck > 0.5 ) {
          float plank = vDeckUv.x / 0.16;
          float fw = max( fwidth( plank ), 1e-4 );
          float seam = 1.0 - smoothstep( 0.0, 0.12 + fw, abs( fract( plank ) - 0.5 ) * 2.0 - ( 1.0 - 0.12 ) );
          float tone = 0.88 + 0.24 * deckHash( floor( plank ) );
          // (seams and plank tones fade where a pixel spans several planks)
          float near = 1.0 - smoothstep( 0.35, 0.9, fw );
          diffuseColor.rgb *= mix( 1.0, tone * ( 1.0 - 0.45 * seam ), near );
        }
        if ( vDeck > 1.5 ) {
          // granite setts in running bond, 0.6 by 0.3 m (uv: meters east and north)
          vec2 g = vDeckUv / vec2( 0.6, 0.3 );
          g.x += 0.5 * mod( floor( g.y ), 2.0 );
          vec2 f = abs( fract( g ) - 0.5 ) * 2.0;
          vec2 gw = max( fwidth( g ), vec2( 1e-4 ) );
          float joint = max( smoothstep( 0.86 - gw.x, 0.86 + gw.x, f.x ), smoothstep( 0.8 - gw.y, 0.8 + gw.y, f.y ) );
          float sett = 0.9 + 0.2 * deckHash( floor( g.x ) + 57.0 * floor( g.y ) );
          float near = 1.0 - smoothstep( 0.35, 0.9, max( gw.x, gw.y ) );
          diffuseColor.rgb *= mix( 0.96, sett * ( 1.0 - 0.4 * joint ), near );
        }`,
      );
  };
  material.customProgramCacheKey = () => `harbour-deck-${prevKey}`;
  material.needsUpdate = true;
  return material;
}

// A boat's hull: square stern, pointed bow, from just under the water to `z1`, with its deck on top.
function hull(b, x, y, ux, uy, L, B, z1, color, deck) {
  const vx = -uy,
    vy = ux;
  const P = (a, c, z) => [x + ux * a + vx * c, y + uy * a + vy * c, z];
  const outline = [
    [-L / 2, -B / 2],
    [L / 5, -B / 2],
    [L / 2, 0],
    [L / 5, B / 2],
    [-L / 2, B / 2],
  ];
  for (let i = 0; i < outline.length; i++) {
    const [a0, c0] = outline[i],
      [a1, c1] = outline[(i + 1) % outline.length];
    const mid = P((a0 + a1) / 2, (c0 + c1) / 2, 0);
    b.quad(P(a0, c0, -0.2), P(a1, c1, -0.2), P(a1, c1, z1), P(a0, c0, z1), null, color, [mid[0] - x, mid[1] - y, 0]);
  }
  b.polygon(
    outline.map(([a, c]) => P(a, c, z1).slice(0, 2)),
    z1,
    { color: deck },
  );
}

// A boat tied up beside a quay or wharf, its side `off` meters out from the edge along the normal
// (nx, ny) into the water: { kind, x, y, ux, uy, L, B, key }.
function boatAt(key, r) {
  const h = hash01(key, 21);
  const kind = h < 0.12 ? "schooner" : h < 0.5 ? "workboat" : "sailboat";
  const L =
    kind === "schooner"
      ? 26 + 10 * hash01(key, 22)
      : kind === "workboat"
        ? 13 + 8 * hash01(key, 22)
        : 9 + 4 * hash01(key, 22);
  const B = kind === "sailboat" ? L * 0.34 : L * 0.3;
  const off = B / 2 + 1.1;
  return { kind, x: r.x + r.nx * off, y: r.y + r.ny * off, ux: -r.ny, uy: r.nx, L, B, key };
}

function boatInto(b, boat) {
  const { x, y, ux, uy, L, B, kind, key } = boat;
  const hullColor = new THREE.Color(kind === "schooner" ? 0x1a1d20 : HULLS[Math.floor(hash01(key, 23) * HULLS.length)]);
  const deck = new THREE.Color(kind === "sailboat" ? 0xd9d4c8 : 0x9c8a6e);
  const free = kind === "schooner" ? 1.6 : kind === "workboat" ? 1.2 : 0.8;
  hull(b, x, y, ux, uy, L, B, free, hullColor, deck);
  const P = (a) => [x + ux * a, y + uy * a];
  const white = new THREE.Color(0xeeece4);
  if (kind === "sailboat") {
    const [cx, cy] = P(-L * 0.08);
    b.box(cx, cy, ux, uy, L * 0.16, B * 0.3, free, free + 0.7, white);
    const [mx, my] = P(L * 0.08);
    b.box(mx, my, ux, uy, 0.07, 0.07, free, free + L * 1.25, IRON);
    const [bx, by] = P(-L * 0.08);
    b.box(bx, by, ux, uy, L * 0.16, 0.05, free + 1.4, free + 1.5, IRON);
  } else if (kind === "workboat") {
    const [cx, cy] = P(-L * 0.05);
    b.box(cx, cy, ux, uy, L * 0.14, B * 0.36, free, free + 2.4, white);
    b.box(cx, cy, ux, uy, L * 0.15, B * 0.38, free + 2.4, free + 2.55, IRON);
    const [mx, my] = P(-L * 0.05);
    b.box(mx, my, ux, uy, 0.08, 0.08, free + 2.55, free + 5.5, IRON);
  } else {
    // a two-masted schooner: deckhouse, masts and a bowsprit
    const [cx, cy] = P(-L * 0.12);
    b.box(cx, cy, ux, uy, L * 0.12, B * 0.3, free, free + 1.1, new THREE.Color(0x8a6c4c));
    for (const a of [0.18, -0.12]) {
      const [mx, my] = P(L * a);
      b.box(mx, my, ux, uy, 0.14, 0.14, free, free + L * (a > 0 ? 0.95 : 1.05), new THREE.Color(0x6d5236));
      b.box(mx, my, ux, uy, 0.06, B * 0.45, free + L * 0.7, free + L * 0.7 + 0.08, IRON);
    }
    const [sx, sy] = P(L * 0.58);
    b.box(sx, sy, ux, uy, L * 0.09, 0.07, free + 0.4, free + 0.55, new THREE.Color(0x6d5236));
  }
}

// Everything the harbour lays out, before any geometry: for tests and the counts.
export function harbourPlan(map, { sea: mappedSea = true } = {}) {
  const { quays, piers, wet, onPier, apron } = harbourShore(map);
  const sea = mappedSea ? seaBodies(map) : [];
  const posts = [],
    rails = [],
    bollards = [],
    lamps = [],
    boats = [];
  const taken = [];
  const open = (boat) => {
    const { x, y, ux, uy, L, B } = boat;
    for (const [a, c] of [
      [-L / 2, -B / 2 - 1],
      [L / 2, -B / 2 - 1],
      [-L / 2, B / 2 + 1],
      [L / 2, B / 2 + 1],
      [0, B / 2 + 4],
      [0, 0],
    ]) {
      const px = x + ux * a - uy * c,
        py = y + uy * a + ux * c;
      if (!wet(px, py) || onPier(px, py)) return false;
    }
    return !taken.some((t) => Math.hypot(t.x - x, t.y - y) < (t.L + L) / 2 + 2);
  };
  quays.forEach((rows) => {
    const id = rows.id;
    for (const r of along(rows, POST_M, POST_M / 2)) {
      if (inBerth(r.s)) continue;
      posts.push({ x: r.x - r.nx * 0.35, y: r.y - r.ny * 0.35 });
    }
    // rails between posts, unbroken except at the berths
    let run = null;
    for (const r of along(rows, 1, 0)) {
      const ok = !inBerth(r.s);
      const p = [r.x - r.nx * 0.35, r.y - r.ny * 0.35];
      if (ok && !run) run = [p];
      else if (ok) run.push(p);
      if ((!ok || r.s + 1 > rows.at(-1).s) && run) {
        if (run.length >= 2) rails.push(run);
        run = null;
      }
    }
    for (const r of along(rows, BERTH_M, BERTH_M)) {
      if (r.s > rows.at(-1).s - 2) continue;
      bollards.push({ x: r.x - r.nx * 0.32, y: r.y - r.ny * 0.32 });
    }
    for (const r of along(rows, LAMP_M, LAMP_M / 2)) {
      const lat = r.w >= 2.5 ? -(COPING_M + r.w - 0.45) : -COPING_M * 0.5;
      lamps.push({ x: r.x + r.nx * lat, y: r.y + r.ny * lat });
    }
    for (const r of along(rows, BOAT_M, BOAT_M / 2)) {
      const key = `${id}:${Math.round(r.x)}:${Math.round(r.y)}`;
      if (hash01(key, 20) < 0.45) continue;
      const boat = boatAt(key, r);
      if (open(boat)) {
        boats.push(boat);
        taken.push(boat);
      }
    }
  });
  // lamp standards along the apron's land edge (its kerb), about every LAMP_M
  const every = Math.round(LAMP_M / APRON_ROW_M);
  for (const r of apron) {
    const k = Math.round(r.y0 / APRON_ROW_M);
    if (((k % every) + every) % every) continue;
    for (const [x, wetEnd, inward] of [
      [r.x0, r.wet0, 1],
      [r.x1, r.wet1, -1],
    ]) {
      if (wetEnd) continue;
      const lamp = { x: x + inward * 1.2, y: (r.y0 + r.y1) / 2 };
      if (!lamps.some((q) => Math.hypot(q.x - lamp.x, q.y - lamp.y) < LAMP_M * 0.6)) lamps.push(lamp);
    }
  }
  const pierBollards = [];
  piers.forEach((ring, p) => {
    const ccw = signedArea(ring) > 0;
    let carry = 6;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!(len > 0)) continue;
      const ux = (b[0] - a[0]) / len,
        uy = (b[1] - a[1]) / len;
      // outward: right of travel round a counter-clockwise ring
      const nx = ccw ? uy : -uy,
        ny = ccw ? -ux : ux;
      for (let s = carry; s < len; s += 12) {
        const x = a[0] + ux * s,
          y = a[1] + uy * s;
        if (!wet(x + nx * 3, y + ny * 3)) continue;
        pierBollards.push({ x: x - nx * 0.35, y: y - ny * 0.35, z: PIER_Z });
        if (len >= 14 && hash01(`${p}:${i}:${Math.round(s)}`, 24) < 0.4) {
          const key = `pier:${p}:${i}:${Math.round(s)}`;
          const boat = boatAt(key, { x, y, nx, ny });
          if (open(boat)) {
            boats.push(boat);
            taken.push(boat);
          }
        }
      }
      carry = Math.max(0, 12 - ((len - carry) % 12));
    }
  });
  return { sea, quays, piers, apron, posts, rails, bollards: [...bollards, ...pierBollards], lamps, boats };
}

export function buildHarbour(map, options = {}) {
  const group = new THREE.Group();
  group.name = "Harbour";
  const plan = harbourPlan(map, options);
  group.userData.counts = {
    sea: plan.sea.length,
    quays: plan.quays.length,
    piers: plan.piers.length,
    bollards: plan.bollards.length,
    lamps: plan.lamps.length,
    boats: plan.boats.length,
  };
  if (plan.sea.length) {
    const water = new THREE.Mesh(
      waterGeometry(plan.sea, { shore: 25 }),
      waterMaterial({ deep: 0x1c3742, shallow: 0x2b4b50, chop: 1.2, whitecaps: true }),
    );
    water.name = "Harbour water";
    groundLayer(water, LAYER.water);
    water.matrixAutoUpdate = false;
    group.add(water);
  }
  const decks = new GeoBuilder({ colors: true, attributes: { aDeck: [0] } }),
    iron = new GeoBuilder({ colors: true }),
    heads = new GeoBuilder();
  for (const rows of plan.quays) {
    // the granite coping, its face down to the water and its inland lip
    for (let i = 0; i + 1 < rows.length; i++) {
      const a = rows[i],
        b = rows[i + 1];
      const uvs = (l0, l1) => [
        [a.s, l0],
        [b.s, l0],
        [b.s, l1],
        [a.s, l1],
      ];
      decks.quad(
        at(a, -COPING_M, COPING_Z),
        at(b, -COPING_M, COPING_Z),
        at(b, 0, COPING_Z),
        at(a, 0, COPING_Z),
        uvs(0, 1),
        STONE,
        [0, 0, 1],
      );
      decks.quad(at(a, 0, COPING_Z), at(b, 0, COPING_Z), at(b, 0, -0.1), at(a, 0, -0.1), null, STONE_FACE, [
        a.nx,
        a.ny,
        0,
      ]);
      const walk = a.w >= MIN_WALK_M && b.w >= MIN_WALK_M;
      const lipZ = walk ? DECK_Z : 0;
      decks.quad(
        at(a, -COPING_M, lipZ),
        at(b, -COPING_M, lipZ),
        at(b, -COPING_M, COPING_Z),
        at(a, -COPING_M, COPING_Z),
        null,
        STONE_FACE,
        [-a.nx, -a.ny, 0],
      );
      if (!walk) continue;
      // the boardwalk behind it, as wide as the ground allows, and its inland edge
      const wa = COPING_M + a.w,
        wb = COPING_M + b.w;
      decks.use("aDeck", [1]);
      decks.quad(
        at(a, -wa, DECK_Z),
        at(b, -wb, DECK_Z),
        at(b, -COPING_M, DECK_Z),
        at(a, -COPING_M, DECK_Z),
        [
          [a.s, wa],
          [b.s, wb],
          [b.s, COPING_M],
          [a.s, COPING_M],
        ],
        WOOD,
        [0, 0, 1],
      );
      decks.use("aDeck", [0]);
      decks.quad(at(a, -wa, 0), at(b, -wb, 0), at(b, -wb, DECK_Z), at(a, -wa, DECK_Z), null, WOOD_EDGE, [
        -a.nx,
        -a.ny,
        0,
      ]);
    }
  }
  // the waterfront apron: granite setts, a low kerb on the land side and a stone edge to the water
  decks.use("aDeck", [2]);
  for (const { a, b, wet0, wet1 } of apronPieces(plan.apron)) {
    const top = (x, y) => [x, y, APRON_Z];
    decks.quad(
      top(a.x0, a.y),
      top(a.x1, a.y),
      top(b.x1, b.y),
      top(b.x0, b.y),
      [
        [a.x0, a.y],
        [a.x1, a.y],
        [b.x1, b.y],
        [b.x0, b.y],
      ],
      PAVING,
      [0, 0, 1],
    );
    decks.use("aDeck", [0]);
    for (const [xa, xb, out, edgeWet] of [
      [a.x0, b.x0, -1, wet0],
      [a.x1, b.x1, 1, wet1],
    ]) {
      const z0 = edgeWet ? -0.1 : 0;
      decks.quad([xa, a.y, z0], [xb, b.y, z0], top(xb, b.y), top(xa, a.y), null, edgeWet ? STONE_FACE : STONE, [
        out * (b.y - a.y),
        -out * (xb - xa),
        0,
      ]);
    }
    decks.use("aDeck", [2]);
  }
  decks.use("aDeck", [0]);
  for (const ring of plan.piers) {
    decks.use("aDeck", [1]);
    decks.polygon(ring, PIER_Z, { color: WOOD });
    decks.use("aDeck", [0]);
    const ccw = signedArea(ring) > 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length];
      const ux = b[0] - a[0],
        uy = b[1] - a[1];
      const out = ccw ? [uy, -ux, 0] : [-uy, ux, 0];
      decks.quad(
        [a[0], a[1], -0.1],
        [b[0], b[1], -0.1],
        [b[0], b[1], PIER_Z],
        [a[0], a[1], PIER_Z],
        null,
        WOOD_EDGE,
        out,
      );
    }
  }
  for (const p of plan.posts) iron.box(p.x, p.y, 1, 0, 0.03, 0.03, COPING_Z, RAIL_Z[1] + 0.04, IRON, { top: true });
  for (const run of plan.rails)
    for (let i = 0; i + 1 < run.length; i++) {
      const [ax, ay] = run[i],
        [bx, by] = run[i + 1];
      const len = Math.hypot(bx - ax, by - ay);
      if (!(len > 0)) continue;
      const ux = (bx - ax) / len,
        uy = (by - ay) / len;
      for (const z of RAIL_Z) iron.box((ax + bx) / 2, (ay + by) / 2, ux, uy, len / 2, 0.025, z, z + 0.05, IRON);
    }
  for (const p of plan.bollards) {
    const z0 = Number.isFinite(p.z) ? p.z : COPING_Z;
    iron.box(p.x, p.y, 1, 0, 0.14, 0.14, z0, z0 + 0.5, BOLLARD);
    iron.box(p.x, p.y, 1, 0, 0.19, 0.19, z0 + 0.5, z0 + 0.6, BOLLARD);
  }
  for (const { x, y } of plan.lamps) {
    iron.box(x, y, 1, 0, 0.13, 0.13, 0, 0.5, LAMP);
    iron.box(x, y, 1, 0, 0.06, 0.06, 0.5, 4.1, LAMP);
    iron.box(x, y, 1, 0, 0.2, 0.2, 4.1, 4.18, LAMP, { bottom: true });
    heads.box(x, y, 1, 0, 0.15, 0.15, 4.18, 4.62);
    iron.box(x, y, 1, 0, 0.21, 0.21, 4.62, 4.72, LAMP, { bottom: true });
  }
  for (const boat of plan.boats) boatInto(iron, boat);
  if (!decks.empty) {
    const mesh = new THREE.Mesh(decks.toGeometry(), deckMaterial());
    mesh.name = "Harbour quays and wharves";
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  if (!iron.empty) {
    const mesh = new THREE.Mesh(
      iron.toGeometry(),
      snowable(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 }), "roof"),
    );
    mesh.name = "Harbour railings, bollards and boats";
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  if (!heads.empty) {
    const glass = glowsAtNight(
      new THREE.MeshStandardMaterial({ color: 0xf2ead8, emissive: 0xffd9a0, roughness: 0.3 }),
      0,
      2.2,
    );
    const mesh = new THREE.Mesh(heads.toGeometry(), glass);
    mesh.name = "Harbour lanterns";
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  return group;
}
