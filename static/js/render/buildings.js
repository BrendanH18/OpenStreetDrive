// Buildings from OSM footprints. Houses (most of Kitsilano) get walls with windows and a gabled or
// hipped roof when the footprint is roughly rectangular; larger or taller buildings get flat roofs
// and an apartment/storefront facade. Each building picks one of three facade styles for its kind
// (textures.js): houses in lap siding, cedar shakes or stucco; blocks in render, brick or a glass
// curtain wall. Houses facing a street get the details that make a Kitsilano block: a front porch
// with steps and posts, a brick chimney, a clipped hedge along the front yard, and under the eaves
// a soffit, a gutter and a downspout. Flat roofs sit inside a parapet and carry a stair penthouse,
// air handlers and vent stacks; blocks get a cornice, and shop fronts on a street get awnings.
// Walls stop in the plain band between two window rows (wallTop), so no eave or cornice crosses a
// window, and each apartment block draws its own balcony scheme (balconyScheme).
// Geometry is merged in chunks of the map so the camera and the shadow pass can skip what they cannot
// see; the styles share one atlas, so they add no draws.

import * as THREE from "three";
import { segmentHitsBox } from "../sim/crosswalk.js";
import { atOnce } from "../slices.js";
import { batchStaticMeshes, multiDrawAvailable } from "./batching.js";
import { shaderNoise } from "./shader-noise.js";
import { snowable } from "./weather.js";
import { wetReflective } from "./reflection.js";
import { IndexedGeoBuilder, Room, hash01, planarUV } from "./geo.js";
import {
  COURSES,
  DETAIL_TILE,
  FACADE_STYLES,
  FACADE_TILE,
  casingWidth,
  facadeLayout,
  isMasonry,
  facadeRepeat,
  facadeTextures,
  headBoard,
  flatRoofSurface,
  flatRoofTexture,
  concreteTexture,
  facadeReliefMaterial,
  shingleSurface,
  shingleTexture,
  seamedMetal,
  hedgeTexture,
  solarTexture,
} from "./textures.js";
import { masonryWindows, pairedEntrance, streetDoor } from "./frontage.js";
import { PLEX_FLOOR, chimney, dormers, entry, frameOn, frontColors, oriel, plexEntry, porch } from "./house-fronts.js";
import { chance, lookOf, pick } from "./house-looks.js";
import { NearTrim } from "./near-trim.js";
import { dressShop, drawMarket, lobbyFront, shopFront, shopSign, shopTexture } from "./storefronts.js";
import { bounds } from "../map/polygon.js";
import { area, boxPolygon, buildingShapes, minRect } from "../map/building-scenery.js";
import { outskirtsOf } from "./surroundings.js";
import {
  streetHouses,
  clearShop,
  commercialFronts,
  gardenWalk,
  offStreet,
  walkToSidewalk,
  buildingSites,
  reservedSites,
  fringeObstacles,
} from "./street-fronts.js";
import { RoofSnow } from "./roof-snow.js";
import { groundLayer, LAYER } from "./scene.js";
import { NIGHT_LIGHT_FRAGMENT, NIGHT_LIGHT_PARS, facadeLit, nightLights, withoutPointLights } from "./night-lights.js";
import { lighting } from "./atmosphere.js";

const PLAIN_LOOK = Object.freeze(lookOf()); // a house in no city (house-looks.js)
// How wide a chunk is (m). Low opens a map with the houses' walls and all trim in small ones, so each camera takes less
// that it cannot see: they are nearly nine triangles in ten, and with the rest in small ones too the street would open
// later. A multi-draw draws them all at once, and without it each would be a draw.
const CHUNK = 180,
  SMALL_CHUNK = 60; // (a third of one, so that it lies in one)
const DIRECTIONAL_INFO = "getDirectionalLightInfo( directionalLight, directLight );";
const SHINGLE_TILE = 4;
const FLAT_TILE = 9;
const EAVE = 0.4;
const PARAPET = 0.55; // how far a flat roof sits below the top of its walls
const PARAPET_WIDTH = 0.25;

const HOUSE_COLORS = [
  0xf2eee6, 0xe9dfc8, 0xd8d3c6, 0xb6c3ae, 0x9fb1c2, 0x707d88, 0x414c58, 0xc9b99c, 0xeadba4, 0x8f604b, 0xf5f3ec,
  0x5f705d, 0xc6cfd4, 0xa77b5c,
];
const BLOCK_COLORS = [0xdad2c4, 0xc9b9a0, 0xaba59c, 0x9d6c56, 0xe4dfd5, 0x8f9296, 0xb98b6b, 0xcfc8bb];
// stained cedar, weathered grey shakes, and the clay-to-chocolate range of brick
const CEDAR_COLORS = [0x9a6b47, 0x7d5a40, 0xa98a6c, 0x8c8a84, 0x6f6a62, 0xb08b62];
const BRICK_COLORS = [0x94594a, 0x834f43, 0xa36e59, 0x70483d, 0x93705f, 0xad8b72];
const STONE_COLORS = [0xa39c8e, 0x928d84, 0xb3a994, 0x85837f];
const CURTAIN_COLORS = [0x5d7480, 0x4f6670, 0x6e8792, 0x55636c, 0x708a8a];
const ROOF_COLORS = [0x6d7075, 0x585b60, 0x80695a, 0x777b80, 0x5d6e67, 0x8c7765, 0x4c4e53, 0x9a6452];
const FLAT_COLORS = [0x9c9c98, 0x8b8d8f, 0xa9a59c, 0x7a7d80];
const AWNING_COLORS = [0x7a1f24, 0x1f4a3a, 0x1d2f4f, 0x2b2b2b, 0x8a6a3a, 0x4a2a4a, 0x9c3b22];
const METAL = new THREE.Color(0x9ea3a7),
  DARK_METAL = new THREE.Color(0x4d5257);

const color = (list, key, salt, jitter = 0.08) => {
  const c = new THREE.Color(list[Math.floor(hash01(key, salt) * list.length)]);
  return c.multiplyScalar(1 - jitter + 2 * jitter * hash01(key, salt + 1));
};

// Which facade style a building wears: a house one of its city's (`look`, house-looks.js), a block mostly the
// plain one, with taller blocks more often glazed and low ones more often brick.
export function facadeStyle(kind, key, height = 0, look = PLAIN_LOOK) {
  if (kind === "house") return pick(look.styles, key, 13);
  const r = hash01(key, 13);
  const glass = height > 18 ? 0.45 : 0.12;
  return r < glass ? "curtain" : r < glass + (height > 18 ? 0.2 : 0.4) ? "brick" : "render";
}

// The facade shader: samples the kind's atlas at the building's style column (on a block, the tile's
// shop row on the ground storey only and its upper floors above: facadeRepeat), adds the fine wall
// finish (siding boards, shakes, brick), and behind each window a room seen in depth (interior
// mapping: a ray through the glass into a box one bay wide, one storey tall and one bay deep).
// After dark rooms light up one by one as night deepens, each wall with its own pattern seeded in
// world space, a few flickering blue with a television; shop windows stay lit.
//
// Near the camera (while a pixel covers less than about 7 cm of wall) the shader also traces the eye's
// ray through the relief of each window, which the texture only paints: the glass stands back in its
// opening behind jambs, a head and a sill that show their sides; the sill and the head stand out of
// the wall; and on a wood house a corner board stands out at each corner of the wall. In sunshine,
// each of them casts its shadow, and so does the butt of every course of siding and shakes. Every
// building wears a foundation at its foot, and a house paints its casings, sills, head boards and
// corner boards in its own trim colour (uTrim, from the city's identity), with its own wear. A house
// wall lays the tile from its corners (aWall: bayMargin, bayPhase), so its windows sit in whole bays.
const ROOM_DEPTH = 1; // in bays (3 m)
// How each style's windows sit in the wall: how far the glass stands back behind the wall's face, how
// far the sill and the head (a wood house's head board, a brick wall's stone lintel) stand out of it,
// and how wide a wood house's corner boards are (0: none). A shop window stands back SHOP_RECESS.
export const WINDOW_RELIEF = Object.freeze({
  siding: Object.freeze({ recess: 0.11, sill: 0.05, head: 0.035, boards: 0.13 }),
  shakes: Object.freeze({ recess: 0.11, sill: 0.05, head: 0.035, boards: 0.12 }),
  stucco: Object.freeze({ recess: 0.16, sill: 0.04, head: 0, boards: 0 }),
  stone: Object.freeze({ recess: 0.2, sill: 0.06, head: 0.03, boards: 0 }),
  render: Object.freeze({ recess: 0.18, sill: 0, head: 0, boards: 0 }),
  brick: Object.freeze({ recess: 0.2, sill: 0.06, head: 0.025, boards: 0 }),
  curtain: Object.freeze({ recess: 0, sill: 0, head: 0, boards: 0 }),
});
export const SHOP_RECESS = 0.12;
export const BOARD_PROUD = 0.022; // how far a corner board stands out of the siding
// A window whose glass would come closer than this to an end of a house's run of walls is left out (the
// shader takes that bay from the pier, as on a gable): the part bay at the end of a wall whose bays are
// laid from its ends (bayMargin), so no corner, jog or bend cuts a window or crowds its board.
export const CORNER_CLEAR = 0.3;
// aWall's distances for a wall laid in world space (every wall of a block, and what stands off a house's
// walls).
export const WORLD_LAID = 10000;
// Where a house's outline has a corner board: it turns by more than CORNER_TURN between two walls at least
// CORNER_EDGE long. (A jog, a narrow bay or a slight bend, of which Ottawa's and Toronto's outlines have
// many, ends its walls' window bays as a corner does, with no board.)
export const CORNER_TURN = (25 * Math.PI) / 180;
export const CORNER_EDGE = 2;
// Where the outline runs straight on (it turns by less than STRAIGHT_TURN, as where a neighbour's
// footprint added a point), the walls either side are one run: it lays its bays from the run's ends
// and seeds its rooms by the run's plane, as one wall, so no window is cut at the split. Anywhere else
// the outline turns, a run ends.
export const STRAIGHT_TURN = (3 * Math.PI) / 180;
// Where the shader stops tracing: metres of wall height per pixel.
export const RELIEF_PX = [0.035, 0.075];
// aFinish of a wall in its own style's finish, as far under an eave as makes no difference (metres).
export const OWN_FINISH = -1;
export const NO_SHOPS = -2; // and with no shop behind a block's ground floor glass: an entrance hall or an office
export const NO_EAVE = 90;
export const FOUNDATION = { house: [0.3, 0.62], block: [0.22, 0.22] }; // its height at the foot of the wall
// The house trim colours: one of TRIMS a house (its key's hash) for its casings, sills, boards and eaves.
export const TRIMS = 4;
export const DEFAULT_TRIMS = Object.freeze([0xf4f2ec, 0xf4f2ec, 0xe6dcc4, 0x33403a]);
// The per-building number the facade shader reads beside the style (aFacade = style + facadeSeed): the
// trim colour in its whole quarters, the wear (0 to 1) within the quarter.
export const trimIndex = (key) => Math.floor(hash01(key, 33) * TRIMS);
// (the wear in 64 steps, so the shader can read the bay phase from its step exactly)
const wearStep = (key) => Math.floor(hash01(key, 34) * 64);
export const wearOf = (key) => (wearStep(key) + 0.5) / 64;
export const facadeSeed = (key) => (trimIndex(key) + 0.25 + 0.5 * wearOf(key)) / TRIMS;
// Where a house wall's window bays fall. Between the two ends of its run as many whole bays (BAY wide, at
// least one) as fit are centred on the wall, bayMargin from each end, and a part bay beyond them has no
// window (the corner would cut it); every block runs the tile on in world space. BAY_BIAS keeps the step
// between one whole bay more or less away from round wall lengths, and the house's bayPhase (from its
// wear's step) says which bay of the tile comes first.
export const BAY = 3;
const BAY_BIAS = 0.013;
export const bayMargin = (span) => (span - BAY * Math.max(1, Math.floor((span + BAY_BIAS) / BAY))) / 2;
// A run one bay long takes one of its style's two ONE_BAYS instead: the narrowest bays of the tile with a
// window on each of its three lowest storeys, so the tile's blank bays leave no such wall bare.
export const ONE_BAYS = Object.freeze(
  FACADE_STYLES.house.map((style) => {
    const bays = [0, 1, 2, 3].map((bay) => {
      const low = facadeLayout("house", style).filter((w) => w.bay === bay && w.floor < 3);
      return { bay, low: low.length, w: low.reduce((sum, w) => sum + w.w, 0) };
    });
    const [a, b] = bays.sort((m, n) => n.low - m.low || m.w - n.w || m.bay - n.bay);
    return Object.freeze([a.bay * BAY, b.bay * BAY]);
  }),
);
export function bayPhase(key, style, span) {
  const first = wearStep(key) % 4;
  return span + BAY_BIAS < 2 * BAY ? ONE_BAYS[FACADE_STYLES.house.indexOf(style)][first % 2] : first * BAY;
}
// Where a wall's bay boundaries fall along it (metres from its start, modulo BAY) as the facade shader
// lays them (facadeWallU): from its run's ends on a house wall (`edge`, wallEdges; the phase moves whole
// bays), on the world's grid elsewhere (u0: the planar u of its start).
export function bayOrigin(edge, u0 = 0) {
  const at = edge ? bayMargin(edge.s0 + edge.l + edge.s1) - edge.s0 : -u0;
  return ((at % BAY) + BAY) % BAY;
}
// The third number of a house wall's aWall: its run's plane (wallPlane) and which ends of its run have a
// corner board ([start, end]; the shader draws them only on a wall laid from its ends).
export const wallCode = (plane, [start, end] = [true, true]) => 4 * plane + (start ? 0 : 1) + (end ? 0 : 2);

// A house's front door (map/building-scenery.js houseExterior: 1 m wide, from the porch deck at 0.62 m up
// to 2.7 m). On a wall of the outline the facade shader draws it: set DOOR.recess back in its opening, a
// casing DOOR.case wide in the house's trim round it and a stone threshold DOOR.sill deep under it. The
// porch lamp hangs LAMP_BESIDE.gap past its edge, toward the wall's end. A wall leaves out each window of
// its ground storey whose frame (WINDOW_FRAME round the glass) would come within DOOR_CLEAR of a door's
// centre (its casing, the lamp and a hand's width more): a door on it, one standing in front of it
// (DOOR_FRONT at most) and a paired entrance (frontage.js, PAIR_CLEAR). A door in front of its wall stands in
// an entry as wide as DOOR_CLEAR, under the porch's ceiling (doorEntry), whose face the same shader draws.
export const DOOR = Object.freeze({ half: 0.5, foot: 0.62, top: 2.7, recess: 0.06, case: 0.1, sill: 0.05 });
export const LAMP_BESIDE = Object.freeze({ gap: 0.28, half: 0.07, cap: 0.09 });
export const WINDOW_FRAME = 0.15;
export const DOOR_CLEAR = Object.freeze([
  -(DOOR.half + DOOR.case + 0.05),
  DOOR.half + LAMP_BESIDE.gap + LAMP_BESIDE.cap + 0.05,
]);
export const PAIR_CLEAR = Object.freeze([-1.37, 1.37]);
export const DOOR_REACH = 0.9; // the shader draws no part of a door farther than this from its centre
export const DOOR_FRONT = 3;
const ENTRY_DEEP = 1.2; // an entry with no wall behind it in reach
// aDoor, a house wall's door: its centre along the wall (as aWall counts from the start; DOOR_SLACK
// before the start at most) for a door the shader draws, DOOR_STEP more for a door the wall only keeps
// its windows clear of (one in an entry in front of it, or one beside it in the same plane),
// twice that for a paired entrance, DOOR_NONE for none (FACADE_ROOMS facadeDoor). Each balcony
// entrance directly above adds another three steps, so it carries no new vertex attribute.
export const DOOR_STEP = 5000;
export const BALCONY_STEP = 3 * DOOR_STEP;
export const DOOR_SLACK = 250;
export const DOOR_NONE = -10000;
// A house's door paint (one of the city's `doors`, else DOOR_COLORS) and the door itself: four raised
// panels, a glass lite over two panels, or three small lites over two tall panels. Both come from the
// trim and the wear step, which the shader reads from aFacade.
export const DOOR_COLORS = Object.freeze([0x3f6e4e, 0x8e3229, 0x35557a, 0x9a6a3c]);
export const doorIndex = (key) => (trimIndex(key) + Math.floor(wearStep(key) / 4)) % DOOR_COLORS.length;
export const DOOR_STYLES = Object.freeze(["panels", "lite", "lites"]);
export const doorStyle = (key) => DOOR_STYLES[(Math.floor(wearStep(key) / 16) + trimIndex(key)) % DOOR_STYLES.length];
// (houseDetails: a porch lamp is on at night at about two houses in three)
export const porchLampLit = (key) => hash01(key, 130) < 0.68;
const sameDoor = (b) =>
  Math.abs(b.hw - DOOR.half) < 1e-6 && Math.abs(b.z0 - DOOR.foot) < 1e-6 && Math.abs(b.z1 - DOOR.top) < 1e-6;
// The entry a door box stands in where the wall is no place for it (houseDoors: `on` false), for house-fronts.js
// to draw: an entry whose face, in the plane of the box's, runs `from` to `to` along it from the door's centre
// (DOOR_CLEAR, the stretch the wall keeps clear of windows, with the lamp on it). `back`: how far each of its
// two sides runs back to the outline (`edges`), and `shut`, whether it needs a back of its own, as a side
// meets no wall within DOOR_FRONT.
export function doorEntry(edges, b) {
  const [from, to] = DOOR_CLEAR;
  const behind = (s) => {
    const x = b.cx + b.ux * b.hl - b.uy * s,
      y = b.cy + b.uy * b.hl + b.ux * s;
    let nearest = Infinity;
    for (const { p, q } of edges) {
      const a = (p[1] - y) * b.ux - (p[0] - x) * b.uy,
        c = (q[1] - y) * b.ux - (q[0] - x) * b.uy;
      if (a > 0 === c > 0) continue;
      const k = a / (a - c);
      const d = (x - p[0] - (q[0] - p[0]) * k) * b.ux + (y - p[1] - (q[1] - p[1]) * k) * b.uy;
      if (d > 0) nearest = Math.min(nearest, d);
    }
    return nearest <= DOOR_FRONT + 2 * b.hl ? nearest : null;
  };
  const sides = [behind(from), behind(to)];
  const deep = sides[0] ?? sides[1] ?? ENTRY_DEEP;
  return { from, to, back: [deep, sides[1] ?? deep], shut: sides.includes(null) };
}
// The walls of the outline (`edges`) that run through the footprint of the entry `lobby` (doorEntry) of the door
// box b, { wall, at, wide }: a door's centre along each that keeps its ground windows clear of the stretch inside,
// `wide` where that takes a paired entrance's clear zone. (The wall an entry is built out from may turn behind it.)
const ENTRY_REACH = 0.05; // (past its back, to take in a wall that is its back)
export function entryCrossings(edges, b, { from, to, back }) {
  const out = [];
  edges.forEach(({ p, q, l }, wall) => {
    if (!(l > 0)) return;
    // the ends in the door's frame: s along its face, d in from it
    const [m, n] = [p, q].map(([x, y]) => [
      (y - b.cy) * b.ux - (x - b.cx) * b.uy,
      b.hl - (x - b.cx) * b.ux - (y - b.cy) * b.uy,
    ]);
    const lean = (back[1] - back[0]) / (to - from);
    const inside = ([s, d]) => [s - from, to - s, d, back[0] + ENTRY_REACH + lean * (s - from) - d];
    const [u, v] = [inside(m), inside(n)];
    let a = 0,
      c = 1;
    u.forEach((g, k) => {
      if (g < 0 && v[k] < 0) c = -1;
      else if (g < 0) a = Math.max(a, g / (g - v[k]));
      else if (v[k] < 0) c = Math.min(c, g / (g - v[k]));
    });
    if (!((c - a) * l > 0.02)) return;
    // (the zone ends where the stretch does, and what it has to spare goes past the wall's end if one is inside)
    const wide = (c - a) * l > DOOR_CLEAR[1] - DOOR_CLEAR[0];
    const [lo, hi] = wide ? PAIR_CLEAR : DOOR_CLEAR;
    const at = a === 0 ? c * l - hi : c === 1 ? a * l - lo : ((a + c) * l - lo - hi) / 2;
    out.push({ wall, at, wide });
  });
  return out;
}
// Where each front door of a house (its boxes) stands against its outline (`edges`, wallEdges): the
// wall it stands on (its face within 10 cm of the wall's, casing and all inside the wall's run: `on`, the
// shader draws it there) or nearest in front of (within DOOR_FRONT, some of its width over the wall: it
// has an entry, doorEntry), its centre along that wall, and every wall whose ground storey could reach its
// casing or its lamp, in that plane or as far back as its entry runs (`clear`: each wall and the door's
// centre along it); where the door's centre
// lies on that wall's face, with the wall's outward normal (`face`); and how far that face runs on
// either side of the door's centre (`span`: [from, to] along the wall, from the door's centre, within
// PORCH_REACH, the most of it the porch lamp lights): as far as a wall of the outline, facing the same
// way, lies within FACE_OFF of it, unbroken. A door with no wall behind it is left out.
export const PORCH_REACH = 2.1;
export const FACE_OFF = 0.03;
export function houseDoors(edges, boxes) {
  const out = [];
  for (const b of boxes ?? []) {
    if (b.part !== "door") continue;
    const facing = [];
    edges.forEach((e, wall) => {
      if (!(e.l > 0)) return;
      const tx = (e.q[0] - e.p[0]) / e.l,
        ty = (e.q[1] - e.p[1]) / e.l;
      if (ty * b.ux - tx * b.uy < 0.99) return; // (the wall faces out along (ty, -tx))
      const at = (b.cx - e.p[0]) * tx + (b.cy - e.p[1]) * ty,
        gap = (b.cx - e.p[0]) * ty - (b.cy - e.p[1]) * tx - b.hl;
      if (gap >= -0.1 && gap <= DOOR_FRONT) facing.push({ wall, at, gap, l: e.l });
    });
    // (of two walls in one plane, the one with more of the door over it)
    const over = ({ at, l }) => Math.min(at + b.hw, l) - Math.max(at - b.hw, 0);
    let best = null;
    for (const w of facing)
      if (over(w) > 0 && (!best || w.gap < best.gap - 0.02 || (w.gap < best.gap + 0.02 && over(w) > over(best))))
        best = w;
    if (!best) continue;
    const e = edges[best.wall],
      along = best.at + (e.s0 ?? 0),
      inside = along - DOOR.half - DOOR.case >= 0 && along + DOOR.half + DOOR.case <= (e.run?.l ?? e.l),
      on = best.gap < 0.1 && inside && sameDoor(b),
      tx = (e.q[0] - e.p[0]) / e.l,
      ty = (e.q[1] - e.p[1]) / e.l;
    const reach = on ? 0 : Math.max(...doorEntry(edges, b).back) - 2 * b.hl;
    const plane = facing.filter((w) => Math.abs(w.gap - best.gap) < 0.02 || w.gap < reach + 0.02);
    const clear = plane.filter(
      (w) => w.at + DOOR_CLEAR[0] - WINDOW_FRAME < w.l && w.at + DOOR_CLEAR[1] + WINDOW_FRAME > 0,
    );
    // the stretch of face round the door: the part of each wall facing its way that lies within FACE_OFF
    // of it, joined where they meet (2 cm), the stretch at the door's centre or nearest it
    const fx = e.p[0] + tx * best.at,
      fy = e.p[1] + ty * best.at;
    const pieces = [];
    for (const w of edges) {
      if (!(w.l > 0) || ((w.q[0] - w.p[0]) * tx + (w.q[1] - w.p[1]) * ty) / w.l < 0.99) continue;
      const dp = (w.p[0] - fx) * ty - (w.p[1] - fy) * tx,
        dq = (w.q[0] - fx) * ty - (w.q[1] - fy) * tx;
      let a = 0,
        c = 1;
      if (Math.abs(dq - dp) > 1e-9) {
        const t0 = (-FACE_OFF - dp) / (dq - dp),
          t1 = (FACE_OFF - dp) / (dq - dp);
        a = Math.max(0, Math.min(t0, t1));
        c = Math.min(1, Math.max(t0, t1));
      } else if (Math.abs(dp) > FACE_OFF) continue;
      if (!(c > a)) continue;
      const along = (s) => (w.p[0] + (w.q[0] - w.p[0]) * s - fx) * tx + (w.p[1] + (w.q[1] - w.p[1]) * s - fy) * ty;
      pieces.push([along(a), along(c)]);
    }
    pieces.sort((m, n) => m[0] - n[0]);
    const joined = [];
    for (const [a, c] of pieces) {
      const last = joined[joined.length - 1];
      if (last && a <= last[1] + 0.02) last[1] = Math.max(last[1], c);
      else joined.push([a, c]);
    }
    const off = ([a, c]) => Math.max(a, -c, 0);
    const span = joined.reduce((m, s) => (!m || off(s) < off(m) ? s : m), null) ?? [0, 0];
    out.push({
      box: b,
      wall: best.wall,
      at: best.at,
      on,
      face: { x: e.p[0] + tx * best.at, y: e.p[1] + ty * best.at, nx: ty, ny: -tx },
      span: [Math.max(-PORCH_REACH, span[0]), Math.min(PORCH_REACH, span[1])],
      clear: clear.map(({ wall, at }) => ({ wall, at })),
    });
  }
  return out;
}
const glslFloat = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(+x.toFixed(5)));
const vec4s = (name, rows) =>
  `const vec4 ${name}[ ${rows.length} ] = vec4[ ${rows.length} ]( ${rows.map((r) => `vec4( ${r.map(glslFloat).join(", ")} )`).join(", ")} );`;
// The window of every bay and storey of each style's tile (textures.js facadeLayout), as GLSL: x0, y0,
// x1, y1 of its glass in metres, or zeros for blank wall; and each style's relief.
export function facadeWindows(kind) {
  const windows = [];
  for (const style of FACADE_STYLES[kind]) {
    const cells = Array.from({ length: 16 }, () => [0, 0, 0, 0]);
    for (const w of facadeLayout(kind, style)) cells[w.floor * 4 + w.bay] = [w.x, w.y, w.x + w.w, w.y + w.h];
    windows.push(...cells);
  }
  return windows;
}
export function facadeTables(kind) {
  const styles = FACADE_STYLES[kind];
  const windows = facadeWindows(kind);
  const relief = styles.map((s) => [
    WINDOW_RELIEF[s].recess,
    WINDOW_RELIEF[s].sill,
    WINDOW_RELIEF[s].head,
    WINDOW_RELIEF[s].boards,
  ]);
  // the head over the glass and the sill under it, as textures.js facadeTile paints them: how far they
  // reach past the glass on each side, and their foot and top (above the glass's top, below its foot)
  const heads = styles.map((s) => {
    const c = casingWidth(s);
    return isMasonry(s) ? [2 * c, c, 3 * c, 0] : headBoard(s) ? [c + 0.03, c, c + headBoard(s), 0] : [0, 0, 0, 0];
  });
  const sills = styles.map((s) => [1.6 * casingWidth(s), 2.4 * casingWidth(s), casingWidth(s), 0]);
  // (and whether a house paints this style's window frames in its trim)
  const courses = styles.map((s) => [...(COURSES[s] ?? [0, 0]), kind === "house" && s !== "stucco" ? 1 : 0, 0]);
  return [
    vec4s("FACADE_WINDOWS", windows),
    vec4s("FACADE_RELIEF", relief),
    vec4s("FACADE_HEAD", heads),
    vec4s("FACADE_SILL", sills),
    vec4s("FACADE_COURSE", courses),
  ].join("\n");
}
// The windows of every style's ground storey, the house styles' rows and then the block styles' (a block
// style's row is FACADE_STYLES.house.length more), as a GLSL table: the window spill's (home-lights.js).
export function groundWindowTable(name) {
  return vec4s(
    name,
    ["house", "block"].flatMap((kind) => facadeWindows(kind).filter((_, k) => k % 16 < 4)),
  );
}
const gf = glslFloat;
// Where a facade's windows fall and the rooms behind them, in GLSL that the facade shader (wallMaterial)
// and the window spill (home-lights.js) share, so a lit room spills light under its own window:
// - facadeWallU: where along the tile a point of a wall lies (its bays laid from the wall's corners,
//   aWall, the house's bay phase coming first; in world space on a block);
// - facadeCut: a window a corner of the wall would cut, or one by a door (aDoor: facadeDoor), left out;
// - facadeRoom: the room behind a window, seeded by its wall's plane and its 3 m cell;
// - facadeRoomLight: whether that room is lit tonight, from when, until its bedtime, and its lamp.
export const FACADE_ROOMS = `
        float facadeHash( vec3 p ) {
          p = fract( p * 0.1031 );
          p += dot( p, p.zyx + 31.32 );
          return fract( ( p.x + p.y ) * p.z );
        }
        // a house's wear (0 to 1) from its facade seed (aFacade's fraction: facadeSeed), and the bay its
        // tile starts with along a run of walls that long (bayPhase, from the wear's step and the style)
        float facadeWear( float seed ) { return clamp( fract( seed * ${gf(TRIMS)} ) * 2.0 - 0.5, 0.0, 1.0 ); }
        float facadeBayFirst( float wear, float style, float span ) {
          float first = mod( floor( wear * 64.0 ), 4.0 );
          if ( span >= ${gf(2 * BAY - BAY_BIAS)} ) return first * ${gf(BAY)};
          vec2 one = ${ONE_BAYS.map((at, i) => `${i < ONE_BAYS.length - 1 ? `style < ${i}.5 ? ` : ""}vec2( ${at.map(gf).join(", ")} )`).join(" : ")};
          return mod( first, 2.0 ) < 0.5 ? one.x : one.y;
        }
        // where along the tile (m) a point of a wall lies, from its distances along its run to the run's
        // start and end (aWall; bayMargin), and on a wall laid in world space (WORLD_LAID) from its planar u
        float facadeWallU( float fromStart, float toEnd, float bayFirst, float planarU ) {
          return fromStart < ${gf(WORLD_LAID / 2)}
            ? fromStart - 0.5 * ( fromStart + toEnd - ${gf(BAY)} * max( 1.0, floor( ( fromStart + toEnd + ${BAY_BIAS} ) / ${gf(BAY)} ) ) ) + bayFirst
            : planarU;
        }
        // aDoor: the kind of a wall's door (-1 none, 0 drawn on it, 1 one in an entry before it or beside it
        // in its plane, 2 a paired entrance) and its centre, as fromStart counts along the wall
        vec2 facadeDoor( float v ) {
          float kind = v < ${gf(DOOR_NONE / 2)} ? -1.0 : floor( ( v + ${gf(DOOR_SLACK)} ) / ${gf(DOOR_STEP)} );
          return vec2( kind < 3.0 ? kind : mod( kind, 3.0 ), v - kind * ${gf(DOOR_STEP)} );
        }
        // 1 where the window win (x0, y0, x1, y1 in the tile; none where x1 <= x0) of the bay at tileX is
        // left out: its glass would come within CORNER_CLEAR of a corner of the wall, or, on the ground
        // storey, its frame within DOOR_CLEAR (PAIR_CLEAR) of a door's centre
        float facadeCut( vec4 win, float tileX, float fromStart, float toEnd, vec2 door, bool ground ) {
          if ( win.z <= win.x ) return 0.0;
          float cut = step( min( fromStart - ( tileX - win.x ), toEnd - ( win.z - tileX ) ), ${CORNER_CLEAR.toFixed(2)} );
          if ( ground && door.x >= 0.0 ) {
            float doorX = fromStart - door.y;
            vec2 clear = door.x > 1.5 ? vec2( ${gf(PAIR_CLEAR[0])}, ${gf(PAIR_CLEAR[1])} ) : vec2( ${gf(DOOR_CLEAR[0])}, ${gf(DOOR_CLEAR[1])} );
            float winFrom = doorX - ( tileX - win.x ) - ${gf(WINDOW_FRAME)}, winTo = doorX + ( win.z - tileX ) + ${gf(WINDOW_FRAME)};
            cut = max( cut, step( clear.x, winTo ) * step( winFrom, clear.y ) );
          }
          return cut;
        }
        // The room behind a window, seeded in world space by its wall's plane (n.p in half metres) and its
        // cell (the 3 m bay along the wall's tile, the storey), so every wall has its own pattern while
        // overlapping copies of one wall (two footprints sharing it) agree and cannot flicker.
        float facadeRoom( vec2 cell, float plane ) { return facadeHash( vec3( cell, mod( plane, 4096.0 ) + 0.5 ) ); }
        // Its light tonight: the lamp's tone (rgb) and how lit it is (a), at night level night, late hours
        // late and shops' closing closed (atmosphere.js lighting); shop 1 for a shop window.
        vec4 facadeRoomLight( float roomSeed, float shop, float night, float late, float closed, float time ) {
          // about two rooms in five are in use tonight; each switches on at its own point in the dusk
          float occupancy = fract( roomSeed * 11.3 );
          float inUse = step( occupancy, 0.42 );
          float onAt = fract( roomSeed * 17.9 ) * 0.7;
          // after 23:00 people go to bed one by one, until about one room in five is still lit
          float bedtime = fract( roomSeed * 31.7 ) * 0.8;
          float overnight = step( occupancy, 0.20 ) * ( 1.0 - shop );
          inUse = mix( inUse, overnight, smoothstep( bedtime, bedtime + 0.05, late ) );
          // shop windows dim to a night light once the shop has closed
          // (each window as bright as its shop keeps it, and one in nine already shut for the day)
          float shopLit = shop * step( 0.12, night ) * mix( 0.6 + 0.5 * fract( roomSeed * 53.9 ), 0.22, max( closed, step( fract( roomSeed * 37.3 ), 0.11 ) ) );
          float lit = max( inUse * smoothstep( onAt, onAt + 0.08, night ), shopLit );
          float screen = step( 0.94, fract( roomSeed * 23.1 ) ) * ( 1.0 - shop );
          // warm incandescent and halogen in most rooms, a few cool LED ceilings
          float bulb = fract( roomSeed * 29.7 );
          vec3 lamp = bulb < 0.55 ? vec3( 1.0, 0.68, 0.36 ) : bulb < 0.86 ? vec3( 1.0, 0.83, 0.6 ) : vec3( 0.86, 0.9, 1.0 );
          vec3 tone = mix( lamp, vec3( 0.62, 0.74, 1.0 ), screen );
          tone *= 1.0 - screen * 0.35 * ( 0.5 + 0.5 * sin( time * ( 7.0 + 9.0 * roomSeed ) ) * sin( time * 3.1 + roomSeed * 40.0 ) );
          return vec4( tone, lit );
        }`;
// How a wall has weathered, as a factor on its colour, at u along it and z up it, `below` metres under its top
// (aFinish): a tone that wanders over the wall, streaks where rain runs off the eaves, and the shade under
// them. Low takes the shade alone.
const FACADE_WALLS = `
        float wallNoise( vec2 p ) {
          vec2 i = floor( p ), f = fract( p );
          f = f * f * ( 3.0 - 2.0 * f );
          return mix( mix( facadeHash( vec3( i, 7.0 ) ), facadeHash( vec3( i + vec2( 1.0, 0.0 ), 7.0 ) ), f.x ), mix( facadeHash( vec3( i + vec2( 0.0, 1.0 ), 7.0 ) ), facadeHash( vec3( i + 1.0, 7.0 ) ), f.x ), f.y );
        }
        vec3 facadeWeather( float u, float z, float below, float wear, float seed ) {
          vec3 tone = mix( vec3( 0.64, 0.68, 0.76 ), vec3( 1.0 ), smoothstep( 0.0, 1.15, below ) );
          #ifdef FACADE_TRACE
            vec2 at = vec2( u + floor( seed * 97.0 ) * 5.0, z );
            float broad = wallNoise( at * vec2( 0.31, 0.43 ) ) - 0.5, blot = wallNoise( at * vec2( 1.2, 1.6 ) + 9.0 ) - 0.5;
            tone *= 1.0 + ( 0.17 + 0.12 * wear ) * broad + 0.1 * blot;
            tone = mix( tone, tone * vec3( 1.05, 1.0, 0.92 ), clamp( 0.5 + 1.5 * broad, 0.0, 1.0 ) * wear );
            float run = wallNoise( vec2( at.x * 3.3, z * 0.21 ) );
            tone *= 1.0 - ( 0.08 + 0.17 * wear ) * smoothstep( 0.5, 0.85, run ) * smoothstep( 3.2, 0.3, below );
          #endif
          return tone;
        }`;
// What a block's upper walls are clad in, so two of a style do not match: darker panels between the windows of
// a stack, darker piers between the stacks, or pairs of bays in two tones; on a curtain wall, panes and spandrels
// of slightly different glass. Taller ones stand on a darker ground storey, and some end in a darker top one.
const BLOCK_CLADDING = `{
          float tall = wallZ + vFinish.y, scheme = fract( facadeSeed * 57.3 ), upper = step( 3.0, wallZ );
          float bayN = floor( wallUv.x * 4.0 ), storeyN = floor( wallZ / 3.0 );
          float inBay = win.z > win.x ? step( win.x - 0.16, tileM.x ) * step( tileM.x, win.z + 0.16 ) : 0.0;
          vec3 clad = vec3( 1.0 );
          if ( facadeStyle == ${FACADE_STYLES.block.indexOf("curtain")} ) {
            float pane = facadeHash( vec3( bayN, storeyN, floor( facadeSeed * 64.0 ) ) );
            clad = mix( vec3( 0.72, 0.78, 0.86 ), vec3( 1.18, 1.14, 1.08 ), scheme < 0.5 ? pane : step( 0.5, fract( bayN * 0.25 + 0.1 ) ) );
          } else if ( upper > 0.5 ) {
            if ( scheme < 0.3 ) clad = mix( vec3( 1.0 ), vec3( 0.52, 0.55, 0.6 ), inBay );
            else if ( scheme < 0.52 ) clad = mix( vec3( 0.66, 0.64, 0.62 ), vec3( 1.0 ), inBay );
            else if ( scheme < 0.72 ) clad = mix( vec3( 1.0 ), vec3( 0.7, 0.66, 0.62 ), step( 0.5, fract( bayN * 0.25 + 0.1 ) ) );
          }
          if ( tall > 14.0 ) {
            if ( fract( facadeSeed * 23.7 ) < 0.5 ) clad *= mix( vec3( 0.6, 0.62, 0.66 ), vec3( 1.0 ), step( 3.1, vFinish.y ) );
            clad = mix( mix( vec3( 0.5 ), vec3( 0.62, 0.56, 0.5 ), fract( facadeSeed * 71.9 ) ), clad, upper );
          }
          diffuseColor.rgb *= mix( vec3( 1.0 ), clad, facadeMask.r );
        }`;
// The inside of a shop as the eye's ray d meets it from `at` on the glass (metres along the wall and up from the
// ground): shelves of goods along the back, rows of lamps in the ceiling, a floor, and on a low stand behind the
// glass what the window shows. With no shop there (`hall`: NO_SHOPS), a panelled hall with pictures, and a plant or
// a seat by the glass. `px`: the wall a pixel covers, past which each part goes to its average. Returns its colour,
// and how much of it is a lamp (a); `goods`, how much of the window's own display stands there.
const SHOP_ROOM = `
        // (goods in earth, cream and muted colours, a bright one here and there)
        vec3 shopTone( float h ) {
          float k = fract( h * 7.7 );
          vec3 hue = 0.5 + 0.5 * cos( 6.2832 * ( h * 1.7 + vec3( 0.0, 0.14, 0.3 ) ) );
          return mix( vec3( 0.2, 0.15, 0.11 ), vec3( 0.95, 0.88, 0.74 ), k ) * mix( vec3( 1.0 ), 0.55 + 0.75 * hue, 0.5 + 0.35 * step( 0.8, fract( h * 13.3 ) ) );
        }
        vec4 shopRoom( vec2 at, vec3 d, float shop, float hall, float px, out float goods ) {
          goods = 0.0;
          vec3 paint = mix( vec3( 0.86, 0.79, 0.68 ), shopTone( shop * 3.1 ), 0.3 );
          if ( d.z > -0.02 ) return vec4( paint * 0.6, 0.0 );
          const float deep = 4.4, high = 2.72;
          float crisp = 1.0 - smoothstep( 0.03, 0.12, px );
          float tz = - deep / d.z;
          float ty = d.y > 1e-4 ? ( high - at.y ) / d.y : d.y < -1e-4 ? ( 0.05 - at.y ) / d.y : 1e5;
          vec3 q = vec3( at + d.xy * min( tz, ty ), d.z * min( tz, ty ) );
          vec4 seen;
          if ( tz <= ty ) {
            float row = floor( q.y / 0.45 ), up = fract( q.y / 0.45 );
            float ware = facadeHash( vec3( floor( q.x / 0.24 ), row, shop * 97.0 ) );
            float stands = step( 0.1, up ) * step( up, 0.4 + 0.5 * fract( ware * 7.3 ) ) * step( 0.09, fract( q.x / 0.24 ) ) * step( 0.18, ware );
            // (a gap for the counter or a doorway now and then)
            float rack = ( 1.0 - hall ) * step( q.y, 2.05 ) * step( 0.24, facadeHash( vec3( floor( q.x / 1.9 ), shop * 31.0, 2.0 ) ) );
            float art = abs( fract( q.x / 2.3 ) - 0.5 );
            vec3 hung = mix( mix( paint, paint * 0.58, step( q.y, 0.95 ) ), shopTone( floor( q.x / 2.3 ) * 0.37 + shop ), step( art, 0.17 ) * step( abs( q.y - 1.62 ), 0.3 ) * crisp );
            paint = mix( paint, hung, hall );
            vec3 shelf = mix( vec3( 0.3, 0.22, 0.16 ), shopTone( ware ), stands );
            seen = vec4( mix( paint, mix( mix( vec3( 0.42, 0.34, 0.27 ), paint, 0.3 ), shelf, crisp ), rack ), 0.0 );
          } else if ( d.y > 0.0 ) {
            float lamp = smoothstep( 0.3, 0.34, abs( fract( q.x / 1.5 + shop ) - 0.5 ) ) * step( 0.45, fract( q.z / 1.4 ) );
            seen = vec4( vec3( 0.78, 0.76, 0.72 ), mix( 0.12, lamp, crisp ) );
          } else seen = vec4( mix( vec3( 0.46, 0.37, 0.28 ), vec3( 0.5, 0.49, 0.47 ), step( 0.5, fract( shop * 13.7 ) ) ) * ( 0.92 + 0.16 * step( 0.5, fract( q.x / 1.2 ) ) * crisp ), 0.0 );
          seen.rgb *= 1.0 - 0.45 * clamp( - q.z / deep, 0.0, 1.0 );
          // the stand and what is on it, 35 cm behind the glass
          vec2 show = at + d.xy * ( - 0.35 / d.z );
          float place = floor( show.x / 0.46 ), item = facadeHash( vec3( place, shop * 53.0, 5.0 ) );
          float off = abs( fract( show.x / 0.46 ) - 0.5 ) * 2.0;
          float topAt = 0.52 + step( 0.3, item ) * ( 0.14 + 0.62 * fract( item * 9.7 ) ) * ( fract( item * 3.3 ) < 0.5 ? 1.0 : sqrt( max( 0.0, 1.0 - off * off ) ) ) * step( off, 0.35 + 0.5 * fract( item * 5.1 ) );
          vec3 shown = show.y < 0.52 ? paint * 0.5 : shopTone( item * 2.3 + shop );
          if ( hall > 0.5 ) {
            place = floor( show.x / 0.92 );
            item = facadeHash( vec3( place, shop * 53.0, 6.0 ) );
            off = abs( fract( show.x / 0.92 ) - 0.5 ) * 2.0;
            // (a plant in its pot, a low seat, or nothing)
            float leaf = 0.34 * ( 0.75 + 0.25 * sin( show.y * 31.0 + item * 9.0 ) );
            topAt = item < 0.3 ? ( show.y > 0.38 ? step( off, leaf * 1.6 ) * ( 0.85 + 0.5 * item ) : step( off, 0.3 ) * 0.4 ) : item < 0.52 ? 0.42 * step( off, 0.9 ) : 0.0;
            shown = item < 0.3 ? ( show.y > 0.38 ? vec3( 0.13, 0.24, 0.1 ) * ( 0.7 + 0.5 * fract( show.y * 9.0 ) ) : vec3( 0.42, 0.36, 0.31 ) ) : shopTone( item * 5.0 ) * 0.7;
          }
          goods = ( 1.0 - smoothstep( topAt - 0.01, topAt + 0.02, show.y ) ) * mix( 0.35 * step( show.y, 0.9 ) * ( 1.0 - hall ), 1.0, crisp );
          return vec4( mix( seen.rgb, shown, goods ), seen.a * ( 1.0 - goods ) );
        }`;
// The facade shader's house door (aDoor, houseDoors). DOOR_PARS: its uniforms and the raised panel of a
// leaf. DOOR_CUT: the wall's door, whose windows facadeCut keeps clear. DOOR_DRAW: a door on the wall,
// traced near the camera like a window: the threshold and the head cap standing out, the leaf in its
// opening behind jambs, its panels or lites, and the knob. It never glows (facadeMask.g stays 0); at
// night a porch lamp that is on lights it with the wall round it (home-lights.js porchQuads).
const DOOR_LEAF_FOOT = DOOR.foot + 0.035; // (on its threshold)
const DOOR_PARS = `
        uniform vec3 uDoor[ ${DOOR_COLORS.length} ];
        varying float vDoor;
        // A raised panel over rect r of a door's leaf, at p: 1 inside it, the normal of its bevel (it
        // falls toward the panel's nearest edge) and the shadow in the groove round it, which fades out
        // (fine: near) before it is thinner than a pixel.
        float doorPanel( vec2 p, vec4 r, float fine, inout vec3 n, inout float shade ) {
          if ( ! facadeInside( p, r ) ) return 0.0;
          vec4 e = vec4( p.x - r.x, p.y - r.y, r.z - p.x, r.w - p.y );
          float m = min( min( e.x, e.y ), min( e.z, e.w ) );
          if ( m < 0.045 ) n = normalize( vec3( m == e.x ? -0.7 : m == e.z ? 0.7 : 0.0, m == e.y ? -0.7 : m == e.w ? 0.7 : 0.0, 1.0 ) );
          shade = min( shade, mix( 1.0, 0.55 + 0.45 * smoothstep( 0.0, 0.01, m ), fine ) );
          return 1.0;
        }`;
const DOOR_CUT = (plex) => `
        // the wall's door (aDoor), and where along the wall from its centre this point lies
        vec2 door = facadeDoor( vDoor );
        float doorZ = wallZ, flatIndex = 0.0;
        ${
          plex
            ? `// Above a porch or a pair, reuse the same door at the balcony's height.
        float level = floor( wallZ / 3.0 );
        bool landing = level >= 1.0 && vDoor >= level * ${gf(BALCONY_STEP)} - ${gf(DOOR_SLACK)};
        if ( landing ) {
          door.x = 0.0;
          flatIndex = level;
          doorZ -= ( level - 1.0 ) * 3.0 + ${gf(PLEX_FLOOR - DOOR.foot)};
        }`
            : ""
        }
        float doorKind = door.x, doorX = fromStart - door.y;`;
const DOOR_DRAW = `
        // a door the shader draws (doorX: along the wall from its centre), as far out as the pixel's
        // footprint on the wall (half its breadth and height, doorPx) reaches its edge
        vec2 doorPx = 0.5 * max( vec2( uPerPx, zPerPx ), vec2( 1e-4 ) );
        if ( doorKind == 0.0 && traced < 0.5 && abs( doorX ) < ${gf(DOOR_REACH)} + doorPx.x && doorZ > ${gf(DOOR.foot - 0.1)} - doorPx.y && doorZ < ${gf(DOOR.top + 0.3)} + doorPx.y ) {
          vec2 dq = vec2( doorX, doorZ );
          vec4 opening = vec4( ${gf(-DOOR.half)}, ${gf(DOOR_LEAF_FOOT)}, ${gf(DOOR.half)}, ${gf(DOOR.top)} );
          vec4 casing = vec4( ${gf(-DOOR.half - DOOR.case)}, ${gf(DOOR.foot)}, ${gf(DOOR.half + DOOR.case)}, ${gf(DOOR.top + DOOR.case)} );
          vec4 cap = vec4( ${gf(-DOOR.half - DOOR.case - 0.035)}, ${gf(DOOR.top + DOOR.case)}, ${gf(DOOR.half + DOOR.case + 0.035)}, ${gf(DOOR.top + DOOR.case + 0.045)} );
          vec4 sill = vec4( ${gf(-DOOR.half - 0.06)}, ${gf(DOOR.foot)}, ${gf(DOOR.half + 0.06)}, ${gf(DOOR_LEAF_FOOT)} );
          const float capOut = 0.035, sillOut = ${gf(DOOR.sill)};
          float trimN = floor( facadeSeed * ${TRIMS.toFixed(1)} ), wearN = floor( houseWear * 64.0 );
          vec3 paint = uDoor[ int( mod( trimN + floor( wearN / 4.0 ) + flatIndex, ${DOOR_COLORS.length.toFixed(1)} ) ) ];
          float style = mod( floor( wearN / 16.0 ) + trimN + flatIndex, ${DOOR_STYLES.length.toFixed(1)} );
          vec3 stone = vec3( 0.6, 0.58, 0.54 ), glassCol = mix( vec3( 0.05, 0.06, 0.07 ), vec3( 0.36, 0.34, 0.31 ), 0.22 );
          // the lite: one tall, or three small over the two tall panels (in the leaf's own frame)
          vec4 lite = style == 1.0 ? vec4( -0.36, 0.98, 0.36, 1.9 ) : vec4( -0.36, 1.5, 0.36, 1.9 );
          // Up close (near), traced: the threshold and the head cap standing out, the leaf in its
          // opening behind jambs, its panels or lites and the knob.
          float nearSolid = 0.0, nearRough = 0.62, nearSun = 1.0;
          vec3 nearCol = houseTrim, nearN = vec3( 0.0, 0.0, 1.0 );
          if ( near > 0.0 ) {
            vec3 face = nearN;
            float best = facadeBox( dq, - d, cap, capOut, face );
            if ( best >= 0.0 ) { nearN = face; nearCol = houseTrim; }
            float t = facadeBox( dq, - d, sill, sillOut, face );
            if ( t > best ) { best = t; nearN = face; nearCol = stone; }
            if ( best >= 0.0 ) {
              nearSolid = 1.0;
              nearRough = nearCol == stone ? 0.85 : 0.55;
            } else if ( facadeInside( dq, opening ) ) {
              nearSolid = 1.0;
              // (the leaf stands back as far as the trace reaches: no jump where it fades out)
              float leafBack = ${gf(DOOR.recess)} * near;
              vec2 at = dq + d.xy * ( leafBack / - d.z );
              vec3 q = vec3( at, - leafBack );
              if ( ! facadeInside( at, opening ) ) {
                // a jamb, the head or the threshold's top
                float tx = abs( d.x ) > 1e-5 ? ( ( d.x > 0.0 ? opening.z : opening.x ) - dq.x ) / d.x : 1e5;
                float ty = abs( d.y ) > 1e-5 ? ( ( d.y > 0.0 ? opening.w : opening.y ) - dq.y ) / d.y : 1e5;
                float th = min( tx, ty );
                q = vec3( dq + d.xy * th, d.z * th );
                nearN = tx <= ty ? vec3( - sign( d.x ), 0.0, 0.0 ) : vec3( 0.0, - sign( d.y ), 0.0 );
                nearCol = tx > ty && d.y < 0.0 ? stone : houseTrim * 0.94;
              } else {
                // the leaf: stiles and rails round its panels or lites, and its knob (the grooves, the
                // glazing beads and bars and the knob fade out with near before they are thinner
                // than a pixel)
                vec2 p = vec2( at.x, at.y - ${gf(DOOR_LEAF_FOOT)} );
                vec3 leafN = vec3( 0.0, 0.0, 1.0 );
                float shade = 1.0, glass = 0.0;
                float lowTop = style == 2.0 ? 1.36 : 0.84;
                doorPanel( p, vec4( -0.385, 0.2, -0.045, lowTop ), near, leafN, shade );
                doorPanel( p, vec4( 0.045, 0.2, 0.385, lowTop ), near, leafN, shade );
                if ( style == 0.0 ) {
                  doorPanel( p, vec4( -0.385, 0.98, -0.045, 1.92 ), near, leafN, shade );
                  doorPanel( p, vec4( 0.045, 0.98, 0.385, 1.92 ), near, leafN, shade );
                } else if ( facadeInside( p, lite ) ) {
                  // its glazing bead, and in three lites the bars between them
                  float bead = min( min( p.x - lite.x, lite.z - p.x ), min( p.y - lite.y, lite.w - p.y ) );
                  float bar = style == 2.0 ? abs( abs( p.x ) - 0.12 ) : 1.0;
                  glass = mix( 1.0, step( 0.02, bead ) * step( 0.014, bar ), near );
                  shade = min( shade, mix( 1.0, 0.6 + 0.4 * smoothstep( 0.0, 0.01, min( bead, bar ) ), near ) );
                }
                float worn = 1.0 - 0.14 * houseWear * ( 1.0 - smoothstep( 0.0, 0.3, p.y ) );
                // dark glass over a sheer curtain, with the sky's sheen up high
                nearCol = mix( paint * shade * worn, glassCol * ( 1.0 + 0.4 * smoothstep( 1.3, 1.9, p.y ) ), glass );
                nearRough = mix( 0.5, 0.1, glass );
                vec2 knob = p - vec2( 0.385, 0.98 );
                float r = length( knob );
                if ( r < 0.032 ) {
                  nearCol = mix( nearCol, vec3( 0.66, 0.5, 0.26 ) * ( 0.75 + 0.25 * smoothstep( 0.032, 0.0, r ) ), near );
                  nearRough = mix( nearRough, 0.3, near );
                  leafN = normalize( vec3( knob / 0.032 * 0.8, 1.0 ) );
                }
                nearN = normalize( mix( vec3( 0.0, 0.0, 1.0 ), leafN, near ) );
              }
              // the sun reaches into the opening only past its jambs and its head
              if ( sunW.z > 0.0 ) {
                vec2 e = q.xy + sunW.xy * ( - q.z / sunW.z );
                vec2 inside = min( e - opening.xy, opening.zw - e );
                nearSun = smoothstep( -0.006, 0.012, min( inside.x, inside.y ) );
                if ( facadeBox( e, sunW, cap, capOut, face ) >= 0.0 ) nearSun = 0.0;
              }
            } else if ( facadeInside( dq, casing ) ) {
              // the casing round the opening, with the shadow line at its outer edge
              nearSolid = 1.0;
              float edge = min( casing.z - abs( dq.x ), casing.w - dq.y );
              nearCol = houseTrim * mix( 1.0, 0.8 + 0.2 * smoothstep( 0.0, 0.012, edge ), near );
              nearRough = 0.55;
              if ( sunW.z > 0.0 && facadeBox( dq, sunW, cap, capOut, face ) >= 0.0 ) nearSun = 0.0;
            } else if ( sunW.z > 0.0 && ( facadeBox( dq, sunW, cap, capOut, face ) >= 0.0 || facadeBox( dq, sunW, sill, sillOut, face ) >= 0.0 ) ) reliefSun = 0.0;
          }
          // Further off, the door filtered over the pixel's footprint (facadeCover), as a texture's mip
          // would draw it: the casing and its cap in the trim, the threshold in stone, the leaf in its
          // paint and its lite in glass; the two blend as near fades.
          float cCase = facadeCover( dq, doorPx, casing ), cCap = facadeCover( dq, doorPx, cap );
          float cSill = facadeCover( dq, doorPx, sill ), cLeaf = facadeCover( dq, doorPx, opening );
          float cLite = style > 0.5 ? facadeCover( dq, doorPx, lite + vec4( 0.0, ${gf(DOOR_LEAF_FOOT)}, 0.0, ${gf(DOOR_LEAF_FOOT)} ) ) : 0.0;
          float cTrim = max( cCase - cLeaf - cSill, 0.0 ) + cCap;
          float farSolid = min( 1.0, cCase + cCap );
          vec3 farCol = ( houseTrim * cTrim + stone * cSill + paint * ( cLeaf - cLite ) + glassCol * 1.15 * cLite ) / max( farSolid, 1e-4 );
          float farRough = ( 0.55 * cTrim + 0.85 * cSill + 0.5 * ( cLeaf - cLite ) + 0.1 * cLite ) / max( farSolid, 1e-4 );
          doorSolid = mix( farSolid, nearSolid, near );
          if ( doorSolid > 0.0 ) {
            solidColor = ( farCol * farSolid * ( 1.0 - near ) + nearCol * nearSolid * near ) / doorSolid;
            doorRough = ( farRough * farSolid * ( 1.0 - near ) + nearRough * nearSolid * near ) / doorSolid;
            solidTint = 0.0;
            reliefN = normalize( mix( vec3( 0.0, 0.0, 1.0 ), nearN, nearSolid * near ) );
            if ( nearSolid > 0.5 ) reliefSun = nearSun;
            board = 0.0;
            if ( doorSolid > 0.5 ) onFoot = 0.0;
          }
        }`;
function wallMaterial(kind, trims = DEFAULT_TRIMS, doors = DOOR_COLORS, used = null, plex = false) {
  const { map, mask, normalMap, detailMap, columns, columnOf } = facadeTextures(kind, used);
  const finishes = FACADE_STYLES[kind].length;
  // the tile's height (in tiles) for a height z up the wall
  const { from, span } = facadeRepeat(kind),
    f = from.toFixed(1),
    tileV =
      from > 0
        ? `z < ${f} ? uv.y : ( ${f} + mod( z - ${f}, ${span.toFixed(1)} ) ) / ${FACADE_TILE.toFixed(1)}`
        : "uv.y";
  const block = kind === "block";
  // (a house's foundation takes the stucco column's grain, a block's the render column's)
  const groundColumn = FACADE_STYLES[kind].indexOf(block ? "render" : "stucco");
  const [footLow, footHigh] = FOUNDATION[kind];
  const trimColors = new Float32Array(3 * TRIMS);
  for (let k = 0; k < TRIMS; k++)
    new THREE.Color(trims[k % trims.length] ?? DEFAULT_TRIMS[k]).toArray(trimColors, k * 3);
  const doorColors = new Float32Array(3 * DOOR_COLORS.length);
  for (let k = 0; k < DOOR_COLORS.length; k++)
    new THREE.Color(doors[k % doors.length] ?? DOOR_COLORS[k]).toArray(doorColors, k * 3);
  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(1, 1),
    vertexColors: true,
    roughness: 0.88,
    metalness: 0,
  });
  // (its snow lies along the window sills: weather.js sets how much)
  mat.userData.surface = "ledge";
  mat.userData.snow = { value: 0 };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, nightLights);
    shader.uniforms.uSnow = mat.userData.snow;
    shader.uniforms.tintMask = { value: mask };
    shader.uniforms.detailMap = { value: detailMap };
    shader.uniforms.uNight = lighting.night;
    shader.uniforms.uTime = lighting.time;
    shader.uniforms.uWet = lighting.wet;
    shader.uniforms.uLate = lighting.late;
    shader.uniforms.uClosed = lighting.closed;
    shader.uniforms.uSunDir = lighting.sunDir;
    shader.uniforms.uTrim = { value: trimColors };
    if (!block) shader.uniforms.uDoor = { value: doorColors };
    const doorAttr = block ? "" : "\nattribute float aDoor;\nvarying float vDoor;";
    // (a house wall's aWall carries its run's plane as well: wallEdges)
    const wallVec = block ? "vec2" : "vec3";
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>\nattribute float aFacade;\nattribute ${wallVec} aWall;\nattribute vec2 aFinish;\nvarying float vFacade;\nvarying ${wallVec} vWall;\nvarying vec2 vFinish;${doorAttr}`,
      )
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>\nvFacade = aFacade;\nvWall = aWall;\nvFinish = aFinish;${block ? "" : "\nvDoor = aDoor;"}`,
      );
    // The driven car's real spots cast shadows on walls. Only traffic needs analytic beams here
    // (EGO_SPOTLIGHTS: facadeLit defines it).
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${NIGHT_LIGHT_PARS}`)
      .replace(
        "#include <lights_fragment_begin>",
        `${withoutPointLights(THREE.ShaderChunk.lights_fragment_begin)}\n${NIGHT_LIGHT_FRAGMENT}`,
      )
      // the sun's light on the wall's relief (the shadows of sills, heads, boards and courses)
      .replace(
        DIRECTIONAL_INFO,
        `${DIRECTIONAL_INFO}\n#if UNROLLED_LOOP_INDEX == 0\ndirectLight.color *= facadeSunLit;\n#endif`,
      )
      .replace(
        "#include <normalmap_pars_fragment>",
        `#include <normalmap_pars_fragment>
        uniform sampler2D tintMask;
        uniform sampler2D detailMap;
        uniform float uNight;
        uniform float uTime;
        uniform float uWet, uLate, uClosed, uSnow;
        uniform vec3 uSunDir;
        uniform vec3 uTrim[ ${TRIMS} ];
        varying float vFacade;
        varying ${wallVec} vWall;
        varying vec2 vFinish; // a finish other than the style's own (or OWN_FINISH), and the metres to the wall's top
        ${facadeTables(kind)}
        // (the colour atlas holds the city's styles, the fine one every style of the kind)
        const float FACADE_COLUMN[ ${finishes} ] = float[ ${finishes} ]( ${columnOf.map((c) => c.toFixed(1)).join(", ")} );
        // (set in main: 1 on a gable's plain piece and in a bay whose window a corner would cut, where
        // the window texture comes from the pier; and the facade coordinates' screen derivatives, taken
        // where every pixel of a quad runs the same code)
        float facadePlain = 0.0;
        vec2 facadeDx, facadeDy;
        // One style's column of the atlas at tile height v, repeating, with the derivatives of the
        // unwrapped coordinates so the mip level does not jump at the tile seams.
        vec4 facadeAt( sampler2D t, vec2 uv, float v, vec2 gx, vec2 gy, float column, float share ) {
          vec2 k = vec2( share, 1.0 );
          return textureGrad( t, vec2( ( fract( uv.x ) + column ) * k.x, v ), gx * k, gy * k );
        }
        // The fine finish (detailMap) of a column at a point of the wall.
        vec4 facadeFineAt( vec2 uv, float column ) {
          return facadeAt( detailMap, uv * ${(FACADE_TILE / DETAIL_TILE).toFixed(3)}, uv.y * ${(FACADE_TILE / DETAIL_TILE).toFixed(3)}, facadeDx * ${(FACADE_TILE / DETAIL_TILE).toFixed(3)}, facadeDy * ${(FACADE_TILE / DETAIL_TILE).toFixed(3)}, column, ${(1 / finishes).toFixed(6)} );
        }
        float facadeTileV( vec2 uv ) {
          float z = uv.y * ${FACADE_TILE.toFixed(1)};
          return ${tileV};
        }
        // The facade tile itself, laid up the wall as textures.js facadeRepeat says: on a block the
        // ground storey shows the tile's ground floor and every storey above it the upper floors.
        // A plain piece (facadePlain) takes it from the pier at GABLE_PIER, with no sideways gradient
        // so no window texel bleeds in; the finish, the tangent frame and the streaks keep the wall's
        // own coordinates.
        vec4 facadeWall( sampler2D t, vec2 uv ) {
          vec2 keep = vec2( 1.0 - facadePlain, 1.0 );
          return facadeAt( t, vec2( mix( uv.x, ${(GABLE_PIER / FACADE_TILE).toFixed(4)}, facadePlain ), uv.y ), facadeTileV( uv ), facadeDx * keep, facadeDy * keep, FACADE_COLUMN[ int( vFacade ) ], ${(1 / columns).toFixed(6)} );
        }
        ${FACADE_ROOMS}
        bool facadeInside( vec2 p, vec4 r ) { return p.x > r.x && p.x < r.z && p.y > r.y && p.y < r.w; }
        // How much of a pixel's footprint on the wall (centre p, half its breadth and height px) the
        // rect r covers: a box filter, so a part narrower than a pixel blends in as a texture's mip
        // would, rather than flickering and crawling as the camera moves.
        float facadeCover( vec2 p, vec2 px, vec4 r ) {
          vec2 c = clamp( ( min( r.zw, p + px ) - max( r.xy, p - px ) ) / ( 2.0 * px ), 0.0, 1.0 );
          return c.x * c.y;
        }
        // A ray from point p of the wall's face (metres in the tile) along dir (in the wall's frame, dir.z
        // > 0 out of the wall) through a block standing out of the wall over rect (x0, y0, x1, y1) by
        // proud: where it leaves the block (-1 if it misses), and the face it leaves through.
        float facadeBox( vec2 p, vec3 dir, vec4 rect, float proud, out vec3 face ) {
          vec3 inv = 1.0 / ( dir + vec3( dir.x < 0.0 ? -1e-6 : 1e-6, dir.y < 0.0 ? -1e-6 : 1e-6, 1e-6 ) );
          vec3 t0 = ( vec3( rect.xy - p, 0.0 ) ) * inv, t1 = ( vec3( rect.zw - p, proud ) ) * inv;
          vec3 lo = min( t0, t1 ), hi = max( t0, t1 );
          float enter = max( max( lo.x, lo.y ), max( lo.z, 0.0 ) ), leave = min( min( hi.x, hi.y ), hi.z );
          face = hi.x <= hi.y && hi.x <= hi.z ? vec3( sign( dir.x ), 0.0, 0.0 ) : hi.y <= hi.z ? vec3( 0.0, sign( dir.y ), 0.0 ) : vec3( 0.0, 0.0, 1.0 );
          return leave >= enter ? leave : -1.0;
        }
        ${block ? "" : DOOR_PARS}
        ${FACADE_WALLS}
        ${block ? SHOP_ROOM : ""}
        float facadeSunLit = 1.0;`,
      )
      .replace(
        "#include <map_fragment>",
        `facadeDx = dFdx( vMapUv );
        facadeDy = dFdy( vMapUv );
        // the wall's own frame, worked out from its normal (walls are vertical and their texture's u
        // runs along them): steadier than screen-space derivatives at grazing angles. d is the eye's ray
        // and sunW the way to the sun in it (x along u, y up, z out of the wall).
        vec3 wallN = normalize( vNormal );
        vec3 worldN = ( vec4( wallN, 0.0 ) * viewMatrix ).xyz;
        vec3 worldT = normalize( vec3( worldN.z, 0.0, - worldN.x ) + 1e-6 );
        vec3 wallT = ( viewMatrix * vec4( worldT, 0.0 ) ).xyz;
        vec3 wallB = ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz;
        vec3 ray = - normalize( vViewPosition );
        vec3 d = vec3( dot( ray, wallT ), dot( ray, wallB ), dot( ray, wallN ) );
        vec3 sunW = vec3( dot( uSunDir, worldT ), uSunDir.y, dot( uSunDir, worldN ) );
        int facadeStyle = int( vFacade );
        float facadeSeed = fract( vFacade );
        vec3 houseTrim = uTrim[ int( facadeSeed * ${TRIMS.toFixed(1)} ) ];
        float houseWear = facadeWear( facadeSeed );
        vec4 relief = FACADE_RELIEF[ facadeStyle ];
        float wood = step( 0.001, relief.w );
        float wallZ = vMapUv.y * ${FACADE_TILE.toFixed(1)};
        // aWall: the distances along the wall's run to its start and its end (a gable's plain piece, and a
        // wall that stands off the house's, carries the first as -1 - d)
        float gablePlain = step( vWall.x, -0.5 );
        float fromStart = gablePlain > 0.5 ? -1.0 - vWall.x : vWall.x, toEnd = vWall.y;
        // the wall's own facade coordinates, its bays laid from its corners (bayMargin, bayPhase)
        float wallU = facadeWallU( fromStart, toEnd, facadeBayFirst( houseWear, floor( vFacade ), fromStart + toEnd ), vMapUv.x * ${FACADE_TILE.toFixed(1)} );
        vec2 wallUv = vec2( wallU / ${FACADE_TILE.toFixed(1)}, vMapUv.y );
        vec2 tileM = vec2( fract( wallUv.x ), facadeTileV( wallUv ) ) * ${FACADE_TILE.toFixed(1)};
        ivec2 bay = ivec2( clamp( floor( tileM / 3.0 ), 0.0, 3.0 ) );
        vec4 win = FACADE_WINDOWS[ facadeStyle * 16 + bay.y * 4 + bay.x ];
        ${block ? "vec2 door = vec2( -1.0, 0.0 );" : DOOR_CUT(plex)}
        // (a window a corner of the wall would cut, or one by a door, shows plain wall)
        facadePlain = max( gablePlain, facadeCut( win, tileM.x, fromStart, toEnd, door, bay.y == 0${plex ? " || landing" : ""} ) );
        bool hasWindow = win.z > win.x && facadePlain < 0.5;
        // metres of wall a pixel covers, up it and along it
        float zPerPx = length( vec2( dFdx( wallZ ), dFdy( wallZ ) ) );
        float uPerPx = length( vec2( facadeDx.x, facadeDy.x ) ) * ${FACADE_TILE.toFixed(1)};
        // how much of the relief is traced (High and Ultra, FACADE_TRACE: up close; Low: none)
        #ifdef FACADE_TRACE
          float near = ( 1.0 - smoothstep( ${RELIEF_PX[0].toFixed(3)}, ${RELIEF_PX[1].toFixed(3)}, zPerPx ) ) * smoothstep( 0.03, 0.15, - d.z );
        #else
          const float near = 0.0;
        #endif
        float footTop = ${footLow.toFixed(2)} + ${(footHigh - footLow).toFixed(2)} * fract( facadeSeed * 37.0 );
        // (a pier, a cheek or a gable in a finish of its own stands on none)
        bool ownFinish = vFinish.x < -0.5;
        float onFoot = ownFinish ? 1.0 - step( footTop, wallZ ) : 0.0;
        int fineStyle = ownFinish ? facadeStyle : int( vFinish.x + 0.5 );
        ${
          block
            ? "float boardStart = fromStart, boardEnd = toEnd;"
            : `// (aWall's third number, wallCode: the run's plane, and which of its ends have no corner board)
        float wallCode = floor( vWall.z + 0.5 ), noBoards = mod( wallCode, 4.0 );
        float boardStart = fromStart + ${gf(WORLD_LAID)} * mod( noBoards, 2.0 ), boardEnd = toEnd + ${gf(WORLD_LAID)} * floor( noBoards / 2.0 );`
        }
        float corner = min( boardStart, boardEnd );
        float cornerSign = boardStart < boardEnd ? 1.0 : -1.0; // the way along u from the nearest corner into the wall
        // --- the relief the eye meets ---
        vec2 fUv = wallUv; // where the facade is seen: the glass behind its opening when traced
        vec3 reliefN = vec3( 0.0, 0.0, 1.0 );
        float traced = 0.0; // the eye meets a sill, a head or a jamb in place of the wall's face
        float board = 0.0; // or a corner board
        vec3 solidColor = houseTrim;
        float solidTint = 0.0; // (a masonry or stucco reveal takes the wall's own colour)
        float reliefSun = 1.0; // the sunlight the relief leaves this point
        if ( near > 0.0 && hasWindow ) {
          vec4 headA = FACADE_HEAD[ facadeStyle ], sillA = FACADE_SILL[ facadeStyle ];
          bool shop = ${block ? "bay.y == 0" : "false"};
          float sillOut = shop ? 0.0 : relief.y, headOut = shop ? 0.0 : relief.z;
          vec4 sillBox = vec4( win.x - sillA.x, win.y - sillA.y, win.z + sillA.x, win.y - sillA.z );
          vec4 headBox = vec4( win.x - headA.x, win.w + headA.y, win.z + headA.x, win.w + headA.z );
          vec3 face = vec3( 0.0, 0.0, 1.0 );
          float best = -1.0;
          if ( sillOut > 0.0 ) {
            float t = facadeBox( tileM, - d, sillBox, sillOut, face );
            if ( t > best ) { best = t; reliefN = face; solidColor = wood > 0.5 ? houseTrim * 0.9 : vec3( 0.62, 0.6, 0.56 ); }
          }
          if ( headOut > 0.0 ) {
            float t = facadeBox( tileM, - d, headBox, headOut, face );
            if ( t > best ) { best = t; reliefN = face; solidColor = wood > 0.5 ? houseTrim : vec3( 0.6, 0.57, 0.52 ); }
          }
          float recess = shop ? ${SHOP_RECESS.toFixed(2)} : relief.x;
          if ( best >= 0.0 ) traced = 1.0;
          else if ( recess > 0.0 && facadeInside( tileM, win ) ) {
            // (the glass stands back as far as the trace reaches, so it does not jump where the
            // trace fades out)
            float back = recess * near;
            vec2 g = tileM + d.xy * ( back / - d.z );
            vec3 q = vec3( g, - back );
            if ( facadeInside( g, win ) ) fUv = wallUv + ( g - tileM ) / ${FACADE_TILE.toFixed(1)};
            else {
              // a jamb, the head or the stool of the opening
              float tx = abs( d.x ) > 1e-5 ? ( ( d.x > 0.0 ? win.z : win.x ) - tileM.x ) / d.x : 1e5;
              float ty = abs( d.y ) > 1e-5 ? ( ( d.y > 0.0 ? win.w : win.y ) - tileM.y ) / d.y : 1e5;
              float th = min( tx, ty );
              q = vec3( tileM + d.xy * th, d.z * th );
              reliefN = tx <= ty ? vec3( - sign( d.x ), 0.0, 0.0 ) : vec3( 0.0, - sign( d.y ), 0.0 );
              traced = 1.0;
              solidTint = 1.0 - wood;
              solidColor = wood > 0.5 ? houseTrim * 0.94 : vec3( 0.86, 0.84, 0.8 );
            }
            // sunlight into the opening reaches only what it can see through it, past the head
            if ( sunW.z > 0.0 ) {
              vec2 e = q.xy + sunW.xy * ( - q.z / sunW.z );
              vec2 inside = min( e - win.xy, win.zw - e );
              reliefSun = smoothstep( -0.006, 0.012, min( inside.x, inside.y ) );
              if ( headOut > 0.0 && facadeBox( e, sunW, headBox, headOut, face ) >= 0.0 ) reliefSun = 0.0;
            }
          } else if ( sunW.z > 0.0 ) {
            // the wall round the window, in the shadow of its sill and its head
            if ( sillOut > 0.0 && facadeBox( tileM, sunW, sillBox, sillOut, face ) >= 0.0 ) reliefSun = 0.0;
            if ( headOut > 0.0 && facadeBox( tileM, sunW, headBox, headOut, face ) >= 0.0 ) reliefSun = 0.0;
          }
        }
        // corner boards: their front at any distance, filtered over the pixel's breadth across it so a
        // far board neither flickers nor crawls; near the camera their inner edge, and the strip of wall
        // the board hides or shades beside it
        if ( relief.w > 0.0 && onFoot < 0.5 && gablePlain < 0.5 ) {
          float kx = cornerSign * d.x; // how fast the eye's ray runs away from the corner
          float halfPx = 0.5 * max( uPerPx, 1e-4 );
          board = clamp( ( min( relief.w, corner + halfPx ) - max( 0.0, corner - halfPx ) ) / ( 2.0 * halfPx ), 0.0, 1.0 );
          if ( corner < relief.w ) {
            if ( near > 0.0 && kx < 0.0 && ( relief.w - corner ) * - d.z < ${BOARD_PROUD} * - kx ) {
              reliefN = vec3( cornerSign, 0.0, 0.0 );
              traced = 1.0;
            }
          } else if ( near > 0.0 && traced < 0.5 ) {
            if ( kx > 0.0 && ( corner - relief.w ) * - d.z < ${BOARD_PROUD} * kx ) board = 1.0;
            else if ( sunW.z > 0.0 && cornerSign * sunW.x < 0.0 && ( corner - relief.w ) * sunW.z < ${BOARD_PROUD} * - cornerSign * sunW.x ) reliefSun = 0.0;
          }
        }
        // the foundation, with the shadow of the wall standing over it
        if ( onFoot > 0.5 && near > 0.0 && sunW.z > 0.0 && sunW.y > 0.0 && ( footTop - wallZ ) * sunW.z < 0.02 * sunW.y ) reliefSun = 0.0;
        float doorSolid = 0.0, doorRough = 0.62;
        ${block ? "" : DOOR_DRAW}
        float solid = max( max( board, traced * near ), doorSolid );
        vec4 facadeMask = facadeWall( tintMask, fUv );
        vec4 facadeFine = facadeFineAt( wallUv, float( fineStyle ) );
        #ifdef USE_MAP
          diffuseColor *= facadeWall( map, fUv );
        #endif
        // a house's trim in its own colour (the atlas paints its casings white)
        diffuseColor.rgb = mix( diffuseColor.rgb, houseTrim * min( 1.0, diffuseColor.g / 0.96 ), facadeMask.a * FACADE_COURSE[ facadeStyle ].z );
        diffuseColor.rgb *= mix( 1.0, facadeFine.b * 2.0, facadeMask.r );
        diffuseColor.rgb *= mix( vec3( 1.0 ), facadeWeather( wallUv.x * ${FACADE_TILE.toFixed(1)}, wallZ, vFinish.y, houseWear, facadeSeed ), facadeMask.r * ( 1.0 - onFoot ) );
        ${block ? BLOCK_CLADDING : ""}
        // the butt of each course of siding or shakes shades the top of the course below it
        vec4 course = FACADE_COURSE[ fineStyle ];
        float courseSun = 1.0;
        if ( course.x > 0.0 && sunW.z > 0.0 && sunW.y > 0.0 ) {
          float lap = fract( wallZ / course.x ), w = zPerPx / course.x;
          float shaded = min( 1.0, course.y * sunW.y / ( sunW.z * course.x ) );
          float crisp = clamp( ( lap - 1.0 + shaded ) / max( w, 1e-3 ) + 0.5, 0.0, 1.0 );
          courseSun = 1.0 - mix( crisp, shaded, smoothstep( 0.25, 0.8, w ) ) * facadeMask.r * ( 1.0 - solid ) * ( 1.0 - onFoot );
        }
        facadeSunLit = mix( 1.0, reliefSun, near ) * courseSun;
        // Weathering of the wall itself: dirt washed down from each sill in uneven streaks, the
        // splash-back of rain along the foot of the wall, and in rain the whole wall a shade
        // darker and a little glossier (glass is left as it is). Some houses are more worn than others.
        float streakCol = facadeHash( vec3( floor( wallUv.x * ${(FACADE_TILE / 0.17).toFixed(3)} ), floor( wallZ / 3.0 ), 3.0 ) );
        float sillDirt = max( facadeWall( tintMask, wallUv + vec2( 0.0, ${(0.3 / FACADE_TILE).toFixed(5)} ) ).g, 0.5 * facadeWall( tintMask, wallUv + vec2( 0.0, ${(0.85 / FACADE_TILE).toFixed(5)} ) ).g );
        sillDirt *= ( 1.0 - facadeMask.g ) * step( 0.45, streakCol ) * ( 0.4 + 0.6 * streakCol ) * ( 0.4 + 1.2 * houseWear );
        float splashBack = 1.0 - smoothstep( footTop, footTop + 0.4 + 0.25 * houseWear, wallZ );
        float wallWet = uWet * ( 0.7 + 0.3 * streakCol );
        diffuseColor.rgb *= 1.0 - facadeMask.r * ( 0.2 * sillDirt + ( 0.12 + 0.16 * houseWear ) * splashBack + 0.18 * wallWet );
        // The room behind this bay's window (facadeRoom), by the wall's plane in half metres: a house
        // wall's run's (aWall, wallEdges), so a window across a point where its outline runs straight on
        // lights as one; a block wall's own
        ${
          block
            ? "float wallPlane = floor( dot( - vViewPosition - viewMatrix[ 3 ].xyz, wallN ) * 2.0 + 0.5 );"
            : "float wallPlane = floor( wallCode / 4.0 );"
        }
        vec2 roomCell = floor( fUv * 4.0 ), roomAt = fract( fUv * 4.0 );
        float roomSeed = facadeRoom( roomCell, wallPlane );
        vec3 roomColor = vec3( 0.0 );
        float shopGoods = 0.0, shopLamp = 0.0, drawnShade = 0.0;
        ${
          block
            ? `if ( facadeMask.b > 0.5 ) {
          // (a shop runs over two bays)
          vec4 inside = shopRoom( vec2( fUv.x * ${FACADE_TILE.toFixed(1)}, wallZ + ( fUv.y - wallUv.y ) * ${FACADE_TILE.toFixed(1)} ), d, facadeRoom( vec2( floor( roomCell.x * 0.5 ), 0.0 ), wallPlane ), step( vFinish.x, -1.5 ), zPerPx, shopGoods );
          roomColor = inside.rgb;
          shopLamp = inside.a;
        } else`
            : ""
        } {
          vec3 roomAverage = mix( vec3( 0.80, 0.73, 0.62 ), vec3( 0.62, 0.69, 0.74 ), fract( roomSeed * 3.7 ) ) * 0.6;
          roomColor = roomAverage;
          if ( d.z < -1e-4 ) {
            float tx = d.x > 1e-5 ? ( 1.0 - roomAt.x ) / d.x : d.x < -1e-5 ? - roomAt.x / d.x : 1e5;
            float ty = d.y > 1e-5 ? ( 1.0 - roomAt.y ) / d.y : d.y < -1e-5 ? - roomAt.y / d.y : 1e5;
            float tz = - ${ROOM_DEPTH.toFixed(1)} / d.z;
            // pick the face the ray meets first with ordered comparisons (exact float equality
            // flickers between faces at grazing angles)
            bool back = tz <= tx && tz <= ty;
            bool side = ! back && tx <= ty;
            float t = back ? tz : side ? tx : ty;
            vec3 hit = vec3( roomAt, 0.0 ) + d * t;
            vec3 wallTone = mix( vec3( 0.80, 0.73, 0.62 ), vec3( 0.62, 0.69, 0.74 ), fract( roomSeed * 3.7 ) );
            if ( back ) {
              // (a picture on the wall, and something low before it)
              roomColor = wallTone;
              vec2 frame = abs( hit.xy - vec2( 0.3 + 0.4 * fract( roomSeed * 5.9 ), 0.6 ) );
              if ( frame.x < 0.12 && frame.y < 0.09 ) roomColor = mix( vec3( 0.3, 0.36, 0.42 ), vec3( 0.62, 0.4, 0.26 ), fract( roomSeed * 8.3 ) );
              if ( hit.y < 0.28 && abs( hit.x - 0.25 - 0.5 * fract( roomSeed * 2.9 ) ) < 0.24 ) roomColor = mix( vec3( 0.24, 0.27, 0.31 ), vec3( 0.42, 0.28, 0.2 ), fract( roomSeed * 6.7 ) );
            }
            else if ( side ) roomColor = wallTone * 0.7;
            else if ( d.y < 0.0 ) roomColor = vec3( 0.40, 0.29, 0.20 ) * mix( 0.75, 1.15, fract( roomSeed * 5.3 ) );
            else roomColor = vec3( 0.95 );
            roomColor *= 1.0 - 0.4 * clamp( - hit.z / ${ROOM_DEPTH.toFixed(1)}, 0.0, 1.0 );
            // seen almost edge-on the room flattens to its average rather than flickering
            roomColor = mix( roomAverage, roomColor, smoothstep( 0.04, 0.2, - d.z ) );
          }
          // drawn curtains on some windows, closing in from both sides
          float curtain = step( 0.62, fract( roomSeed * 13.1 ) ) * step( 0.12 + 0.3 * fract( roomSeed * 7.7 ), abs( roomAt.x - 0.5 ) );
          roomColor = mix( roomColor, mix( vec3( 0.85, 0.80, 0.70 ), vec3( 0.55, 0.30, 0.25 ), fract( roomSeed * 19.3 ) ), curtain );
          // and a blind or a shade let down some of the way on others
          if ( hasWindow && fract( roomSeed * 47.1 ) < 0.46 ) {
            float down = ( win.w - float( bay.y ) * 3.0 - roomAt.y * 3.0 ) / ( win.w - win.y );
            drawnShade = step( down, 0.16 + 0.7 * fract( roomSeed * 61.7 ) );
            float slats = fract( roomSeed * 27.7 ) < 0.5 ? 1.0 - 0.22 * step( 0.6, fract( roomAt.y * 42.0 ) ) * ( 1.0 - smoothstep( 0.008, 0.03, zPerPx ) ) : 1.0;
            roomColor = mix( roomColor, mix( vec3( 0.88, 0.85, 0.78 ), vec3( 0.66, 0.68, 0.7 ), fract( roomSeed * 71.3 ) ) * slats, drawnShade );
          }
          drawnShade = max( drawnShade, curtain );
        }
        diffuseColor.rgb = mix( diffuseColor.rgb, roomColor * 0.6, facadeMask.g * ( 0.4 + 0.3 * drawnShade + 0.25 * facadeMask.b ) );
        // what the trace found in place of the wall's face: painted trim, or the wall's own reveal
        vec3 seenSolid = solidTint > 0.5 ? solidColor * mix( 1.0, facadeFine.b * 2.0, 0.6 ) : solidColor;
        diffuseColor.rgb = mix( diffuseColor.rgb, seenSolid, solid );
        facadeMask = mix( facadeMask, vec4( solidTint, 0.0, 0.0, 0.0 ), solid );
        // the foundation: parged concrete, darker on some houses, with the grain of the stucco or render
        // (fetched only there: facadeFineAt takes its gradients from the whole quad)
        vec4 footFine = vec4( 0.5 );
        if ( onFoot > 0.5 ) {
          footFine = facadeFineAt( wallUv, ${groundColumn.toFixed(1)} );
          float tone = fract( facadeSeed * 53.0 );
          vec3 concrete = mix( vec3( 0.3, 0.29, 0.27 ), vec3( 0.17, 0.165, 0.155 ), step( 0.7, tone ) ) * ( 0.9 + 0.2 * tone );
          // (darker where it meets the ground and in the line under the wall's foot)
          concrete *= footFine.b * 2.0 * ( 0.82 + 0.18 * smoothstep( 0.0, 0.12, wallZ ) ) * ( 1.0 - 0.3 * smoothstep( footTop - 0.03, footTop, wallZ ) );
          diffuseColor.rgb = concrete * ( 1.0 - 0.25 * uWet );
          facadeMask = vec4( 0.0 );
        }
        // snow along the sill of each window
        if ( uSnow > 0.0 && hasWindow && onFoot < 0.5 && relief.y > 0.0 ) {
          float foot = win.y - FACADE_SILL[ facadeStyle ].z, out1 = FACADE_SILL[ facadeStyle ].x;
          float drift = 0.065 + 0.018 * sin( tileM.x * 7.0 + wallPlane * 3.0 ) + 0.01 * sin( tileM.x * 23.0 + wallPlane );
          float lying = facadeCover( tileM, 0.5 * max( vec2( uPerPx, zPerPx ), vec2( 1e-4 ) ), vec4( win.x - out1, foot - 0.02, win.z + out1, foot + drift ) );
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.9, 0.925, 0.96 ), lying * uSnow );
          facadeMask *= 1.0 - lying * uSnow;
        }`,
      )
      .replace(
        "#include <color_fragment>",
        `#if defined( USE_COLOR )
          // (paint fades and greys a little on a worn house)
          vec3 houseColor = mix( vColor.rgb, vec3( dot( vColor.rgb, vec3( 0.3, 0.59, 0.11 ) ) ), 0.12 * houseWear );
          diffuseColor.rgb *= mix( vec3( 1.0 ), houseColor, facadeMask.r );
        #endif`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `float roughnessFactor = mix( roughness * mix( 1.0, facadeFine.a, facadeMask.r ), 0.12, facadeMask.g );
        roughnessFactor = mix( roughnessFactor, 0.62, solid * ( 1.0 - solidTint ) );
        roughnessFactor = mix( roughnessFactor, 0.95, onFoot );
        roughnessFactor = mix( roughnessFactor, 0.42, wallWet * facadeMask.r * 0.6 );
        roughnessFactor = mix( roughnessFactor, doorRough * ( 1.0 - 0.3 * uWet ), doorSolid );`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `vec3 mapN = facadeWall( normalMap, fUv ).xyz * 2.0 - 1.0;
        mapN.xy = mapN.xy * normalScale + ( facadeFine.xy * 2.0 - 1.0 ) * facadeMask.r;
        if ( onFoot > 0.5 ) mapN = vec3( ( footFine.xy * 2.0 - 1.0 ) * 1.5, 1.0 );
        normal = normalize( tbn * mapN );
        normal = normalize( mix( normal, wallT * reliefN.x + wallB * reliefN.y + wallN * reliefN.z, solid ) );`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        if ( facadeMask.g > 0.01 && uNight > 0.0 ) {
          // the room's lamp, if it is lit tonight (a shop window's until the shop closes)
          vec4 room = facadeRoomLight( roomSeed, facadeMask.b, uNight, uLate, uClosed, uTime );
          // (the lamp hangs somewhere in the upper half of the room and its light falls off from there; what
          // a shop has in its window stands dark against it, up close where it is wider than a few pixels)
          vec2 fromLamp = roomAt - vec2( 0.3 + 0.4 * fract( roomSeed * 41.3 ), 0.74 );
          float goods = facadeMask.b * shopGoods;
          // (an entrance hall is lit lower than a shop, and an office after hours lower still)
          float hall = ${block ? "facadeMask.b * step( vFinish.x, -1.5 ) * ( 0.3 + 0.45 * fract( roomSeed * 61.7 ) )" : "0.0"};
          totalEmissiveRadiance += facadeMask.g * room.rgb * room.a * uNight * ( 0.08 + 0.92 * roomColor ) * ( 1.0 - 0.6 * goods ) * ( 1.0 - hall )
            * ( 0.2 + mix( 1.05, 0.8, facadeMask.b ) / ( 1.0 + 7.0 * dot( fromLamp, fromLamp ) ) + 1.1 * shopLamp );
        }`,
      );
  };
  // (the shader holds this city's own table of wall styles)
  mat.customProgramCacheKey = () => `facade-atlas-v4-${columnOf.join(".")}${plex ? "-plex" : ""}-${kind}`;
  return facadeReliefMaterial(facadeLit(mat));
}

// Moss in this wet climate: on the slopes of a pitched roof that face away from the sun (north),
// patchy, thickest low on the roof where water runs off slowest, and greener on some roofs than
// others (world-space noise, so each roof has its own).
function roofMoss(material) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vRoofW;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvRoofW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vRoofW;
        #define SNOW_TRACK (gl_FrontFacing ? 1.0 : 0.0) // (none under the overhang)
        ${shaderNoise("moss")}`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        {
          vec3 roofN = ( vec4( normalize( vNormal ), 0.0 ) * viewMatrix ).xyz;
          float north = smoothstep( 0.05, 0.45, - roofN.z ) * step( 0.2, roofN.y );
          float mossN = 0.6 * mossNoise( vRoofW.xz * 0.9 ) + 0.4 * mossNoise( vRoofW.xz * 3.7 + 9.0 );
          float roofMossy = mossNoise( vRoofW.xz * 0.05 + 3.0 );
          float moss = north * smoothstep( 0.62 - 0.25 * roofMossy, 0.8 - 0.25 * roofMossy, mossN );
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.29, 0.34, 0.16 ) * ( 0.8 + 0.4 * mossN ), moss * 0.75 );
        }`,
      );
  };
  material.customProgramCacheKey = () => "roof-moss-v1";
  return material;
}

// Québec City's steep roofs: painted sheet metal in upright pans, bright where it catches the sky.
function metalRoof() {
  const { map, normalMap, roughnessMap } = seamedMetal();
  return snowable(
    new THREE.MeshStandardMaterial({
      map,
      normalMap,
      roughnessMap,
      vertexColors: true,
      roughness: 0.62,
      metalness: 0.25,
      side: THREE.DoubleSide,
    }),
    "roof",
  );
}

// Rain stands in shallow ponds on a flat roof's membrane, where it sags between the drains: dark,
// glossy patches in world-space noise, only while it is wet.
function roofPonding(material) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.pondWet = lighting.wet;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vPondXZ;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvPondXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float pondWet;
        varying vec2 vPondXZ;
        ${shaderNoise("pond")}`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        float pond = pondWet * smoothstep( 0.62, 0.7, 0.65 * pondNoise( vPondXZ * 0.35 ) + 0.35 * pondNoise( vPondXZ * 1.3 + 5.0 ) );
        diffuseColor.rgb *= 1.0 - 0.35 * pond;`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = mix( roughnessFactor, 0.05, pond );`,
      );
  };
  material.customProgramCacheKey = () => "roof-ponding-v1";
  return material;
}

// Light the printed faces and the plain porch lights in the same draw.
export const GLOW_NIGHT = 1.6;
function glowMaterial(signs) {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.45,
    map: shopTexture(signs),
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.glowNight = lighting.night;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float glowNight;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        #if defined( USE_COLOR )
          totalEmissiveRadiance += diffuseColor.rgb * glowNight * ${GLOW_NIGHT.toFixed(2)};
        #endif`,
      );
  };
  material.customProgramCacheKey = () => "building-glow-v1";
  return material;
}

// Aircraft-warning lamps: dark red glass by day; at night each building's set flashes together
// about once every two seconds, out of step with its neighbours.
function beaconMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.beaconNight = lighting.night;
    shader.uniforms.beaconTime = lighting.time;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float aBeaconPhase;\nflat varying float vBeaconPhase;",
      )
      .replace("#include <project_vertex>", "#include <project_vertex>\nvBeaconPhase = aBeaconPhase;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform float beaconNight, beaconTime;\nflat varying float vBeaconPhase;",
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        {
          float cycle = fract( beaconTime * 0.5 + vBeaconPhase );
          float flash = smoothstep( 0.0, 0.08, cycle ) * ( 1.0 - smoothstep( 0.3, 0.42, cycle ) );
          totalEmissiveRadiance += vec3( 1.0, 0.12, 0.05 ) * ( 0.15 + 3.0 * flash ) * beaconNight;
        }`,
      );
  };
  material.customProgramCacheKey = () => "aircraft-beacon-v1";
  return material;
}

// Trim narrower than this is about a pixel wide from where a lighter preset leaves it out of a chunk
// (far-detail.js): gutters' undersides, downspouts, posts, antennas and the edges of slabs. The eaves' white
// line (20 cm), soffits, porches, balcony slabs and fronts, awnings and cornices stay.
const FINE_M = 0.18;

const ROOMS = ["house", "block", "roof", "flat", "hedge", "glow", "detail", "beacon"];
class Chunk {
  // `rooms`: a Room for the builders of each material. `whole`: the chunk this one is a corner of, and shares all with
  // but its houses' walls and the trim.
  constructor(rooms, whole = null) {
    const facade = (house) => {
      const b = new IndexedGeoBuilder({
        colors: true,
        room: house ? rooms.house : rooms.block,
        // (a house wall's aWall carries its run's plane too: wallEdges)
        attributes: house
          ? { aFacade: 1, aWall: [WORLD_LAID, WORLD_LAID, 0], aDoor: [DOOR_NONE], aFinish: [OWN_FINISH, NO_EAVE] }
          : { aFacade: 1, aWall: [WORLD_LAID, WORLD_LAID], aFinish: [OWN_FINISH, NO_EAVE] },
      });
      b.uvScale = 1 / FACADE_TILE;
      return b;
    };
    const solid = (room, attributes) => new IndexedGeoBuilder({ colors: true, uvs: false, room, attributes });
    Object.assign(this, whole, { house: facade(true), detail: Object.assign(solid(rooms.detail), { thin: FINE_M }) });
    if (whole) return;
    this.block = facade(false);
    this.roof = new IndexedGeoBuilder({ colors: true, room: rooms.roof });
    this.roof.uvScale = 1 / SHINGLE_TILE;
    this.flat = new IndexedGeoBuilder({ colors: true, room: rooms.flat });
    this.hedge = new IndexedGeoBuilder({ colors: true, room: rooms.hedge });
    this.hedge.uvScale = 1 / 3;
    this.glow = new IndexedGeoBuilder({ colors: true, room: rooms.glow });
    this.glow.uvScale = 0; // white corner of the shop atlas for all unlettered lights
    this.solar = new IndexedGeoBuilder();
    this.beacon = solid(rooms.beacon, { aBeaconPhase: 1 });
    this.snow = []; // what carries a depth of snow in winter (roof-snow.js)
    this.fronts = []; // the fine parts of each building, drawn only near the car (near-trim.js)
    this.porchLamps = [];
  }
}

const WHITE = new THREE.Color(0xf4f2ec);
const HEDGE = [0x6f9a50, 0x7fa85a, 0x648c48];
const PORCH_LAMP = new THREE.Color(0xffd28c),
  LAMP_OFF = new THREE.Color(0xcfc9b8),
  BEACON = new THREE.Color(0xff2a1a);
export const ANTENNA_SHARE = 0.12;
const ANTENNA = new THREE.Color(0x8a8f94),
  SKYLIGHT = new THREE.Color(0xb9c9cf);
export const BEACON_MIN_H = 45; // flat roofs this tall carry red aircraft-warning lamps at their corners

// Follow the existing solid hedge footprint. A shaded foot, sloping
// shoulders and gently uneven clipped top keep long hedges from reading
// as straight walls. The texture runs continuously over both shoulders.
export function clippedHedge(b, { cx, cy, ux, uy, hl, hw, z0, z1 }, key, color) {
  const start = b.vertexCount * 3;
  const n = Math.ceil((2 * hl) / 3.6);
  const row = (u, i) => {
    const top = z1 - 0.12 * hash01(key, 220 + i);
    const shoulder = top - 0.175;
    return [
      [-hw, z0],
      [-hw, shoulder],
      [-hw + 0.14, top],
      [hw - 0.14, top],
      [hw, shoulder],
      [hw, z0],
    ].map(([v, z]) => [cx + u * ux - v * uy, cy + u * uy + v * ux, z]);
  };
  const cap = (pts, dir) => {
    const out = [dir * ux, dir * uy, 0];
    for (let j = 1; j < pts.length - 1; j++) b.tri(pts[0], pts[j], pts[j + 1], null, color, out);
  };
  let left = row(-hl, 0);
  cap(left, -1);
  const v = [0, z1 - 0.175, z1 + 0.05, z1 + 0.05 + 2 * (hw - 0.14), z1 + 2 * hw, 2 * z1 + 2 * hw - 0.175];
  const du = (2 * hl) / n;
  const uv = (i, j) => [du * i * b.uvScale, v[j] * b.uvScale];
  for (let i = 0; i < n; i++) {
    const right = row(-hl + (i + 1) * du, i + 1);
    for (let j = 0; j < left.length - 1; j++)
      b.quad(
        left[j],
        right[j],
        right[j + 1],
        left[j + 1],
        [uv(i, j), uv(i + 1, j), uv(i + 1, j + 1), uv(i, j + 1)],
        color,
      );
    left = right;
  }
  cap(left, 1);
  const { pos, col } = b;
  for (let i = start; i < pos.length; i += 3) {
    const shade = Math.min(1, 0.49 + (0.56 * (pos[i + 1] - z0)) / (z1 - z0));
    for (let j = 0; j < 3; j++) col[i + j] *= shade;
  }
}

// What house-fronts.js needs to build on a house: the builders of its chunk, its colours, `near` (functions
// that draw its fine parts into a builder) and `ground` (boxes the yards leave clear), and the parts of its walls
// that stand off the wall itself, in a finish of FACADE_STYLES.house.
export const STANDING = Object.freeze([-1 - WORLD_LAID, WORLD_LAID, 0]); // (aWall: plain, laid in world space)
// The walls of the entry round a porch door (house-fronts.js entry), in its house's own finish and colour or
// the ground floor's (`band`, walls' first part): `entryFace`, its face from `from` to `to` about the door,
// as a wall of the house that carries the door (aDoor), so that the facade shader draws it, and `entrySide`,
// another.
function entryWalls(b, wallCol, band) {
  const aFinish = [band?.finish ?? OWN_FINISH, NO_EAVE],
    colour = band?.color ?? wallCol;
  return {
    entryFace(F, d, from, to, top) {
      const at = [from, to].map((s) => ({ aFinish, aWall: [-1 - (s - from), to - s, wallCode(0)], aDoor: [-from] }));
      const corners = [F.P(from, d, 0), F.P(to, d, 0), F.P(to, d, top), F.P(from, d, top)];
      b.quad(...corners, null, colour, F.n, [at[0], at[1], at[1], at[0]]);
    },
    entrySide(p, q, top, out) {
      b.use("aWall", STANDING).use("aFinish", aFinish);
      b.quad([...p, 0], [...q, 0], [...q, top], [...p, top], null, colour, out);
      b.use("aWall", null).use("aFinish", null);
    },
  };
}
function houseKit(chunk, i, { look, style, form, wallH, wallCol, roofCol, trim, gable, band, clear }) {
  const b = chunk.house;
  const near = [],
    ground = [];
  const finishOf = (finish) => FACADE_STYLES.house.indexOf(finish);
  const plainly = (finish, draw) => {
    b.use("aWall", STANDING).use("aFinish", [finishOf(finish), NO_EAVE]);
    draw();
    b.use("aWall", null).use("aFinish", null);
  };
  // a window of the style's own tile above the ground storey: { x, floor } its centre and its storey
  const windowAt = (k) => {
    const narrow = facadeLayout("house", style)
      .filter((w) => w.floor >= 1 && w.floor < 3)
      .sort((m, n) => m.w - n.w || hash01(i, 290 + m.bay + 4 * m.floor) - hash01(i, 290 + n.bay + 4 * n.floor));
    const least = narrow.filter((w) => w.w < narrow[0].w + 0.01);
    const w = least[(Math.floor(hash01(i, 291) * least.length) + k) % least.length];
    return { x: w.x + w.w / 2, floor: w.floor };
  };
  const planeOf = (F, s, d) => {
    const [x, y] = F.at(s, d);
    return wallPlane([x, y], F.n[0], F.n[1]);
  };
  return {
    detail: chunk.detail,
    roof: chunk.roof,
    snow: chunk.snow,
    near,
    ground,
    clear,
    key: i,
    look,
    trim,
    roofCol,
    wallH,
    ...entryWalls(b, wallCol, wallParts(wallH, band)[0][2]),
    gable: gable?.color ?? wallCol,
    dormerCol: gable?.color ?? wallCol,
    dormerFinish: gable || isMasonry(style) ? "shakes" : style,
    special: form.special,
    ...frontColors(look, i, { style, wallCol, trim }),
    masonry(F, s, d, hs, hd, z0, z1, colour, finish) {
      plainly(finish, () => F.box(b, s, d, hs, hd, z0, z1, colour, { top: false }));
    },
    // a flat polygon of [s, z] points facing F.n
    siding(F, pts, d, colour, finish) {
      plainly(finish, () => {
        const at = pts.map(([s, z]) => F.P(s, d, z));
        for (let j = 1; j + 1 < at.length; j++) b.tri(at[0], at[j], at[j + 1], null, colour, F.n);
      });
    },
    // one face of a bay on the first floor, from [s0, d0] to [s1, d1], with a window in its middle drawn `scale`
    // times its width
    windowWall(F, [s0, d0], [s1, d1], z0, z1, scale) {
      const l = Math.hypot(s1 - s0, d1 - d0);
      const upper = facadeLayout("house", style)
        .filter((w) => w.floor === 1)
        .sort((m, n) => m.w - n.w)[0];
      const out = [F.t[0] * -(d1 - d0) + F.n[0] * (s1 - s0), F.t[1] * -(d1 - d0) + F.n[1] * (s1 - s0), 0];
      const centre = (upper ? upper.x + upper.w / 2 : GABLE_PIER) / FACADE_TILE,
        reach = l / 2 / scale / FACADE_TILE;
      const v = (z) => z / FACADE_TILE;
      b.use("aWall", [WORLD_LAID, WORLD_LAID, wallCode(planeOf(F, (s0 + s1) / 2, (d0 + d1) / 2))]);
      b.quad(
        F.P(s0, d0, z0),
        F.P(s1, d1, z0),
        F.P(s1, d1, z1),
        F.P(s0, d0, z1),
        [
          [centre - reach, v(z0)],
          [centre + reach, v(z0)],
          [centre + reach, v(z1)],
          [centre - reach, v(z1)],
        ],
        wallCol,
        out,
        [z0, z0, z1, z1].map((z) => ({ aFinish: [OWN_FINISH, z1 - z] })),
      );
      b.use("aWall", null);
    },
    // the face of a dormer about s at d, `half` to either side and `high` up from `base` to its eaves, then up to a
    // point at topZ where that is higher; the k-th of its roof
    dormerFace(F, s, d, base, half, high, topZ, scale, k) {
      const { x, floor } = windowAt(k);
      const eave = base + high;
      const pts = [
        [-half, base],
        [half, base],
        [half, eave],
        ...(topZ > eave + 0.02 ? [[0, topZ]] : []),
        [-half, eave],
      ];
      const at = pts.map(([a, z]) => F.P(s + a, d, z)),
        uv = pts.map(([a, z]) => [(x + a / scale) / FACADE_TILE, (floor * 3 + 0.7 + (z - base) / scale) / FACADE_TILE]);
      b.use("aWall", [WORLD_LAID, WORLD_LAID, wallCode(planeOf(F, s, d))]);
      b.use("aFinish", [gable || isMasonry(style) ? finishOf("shakes") : OWN_FINISH, 0.6]);
      for (let j = 1; j + 1 < at.length; j++)
        b.tri(at[0], at[j], at[j + 1], [uv[0], uv[j], uv[j + 1]], gable?.color ?? wallCol, F.n);
      b.use("aWall", null).use("aFinish", null);
    },
    reserve(F, s, d, hs, hd) {
      const [cx, cy] = F.at(s, d);
      ground.push({
        part: "porch_step",
        stair: true,
        cx,
        cy,
        ux: F.t[0],
        uy: F.t[1],
        hl: hs,
        hw: hd,
        z0: 0,
        z1: 0.05,
        id: `porch_stair:${i}:${ground.length}`,
      });
    },
  };
}

// The details of a house with a street in front: its porch or stoop, the bay over it, its door and lamp and
// its hedge. `doors` (houseDoors): a door the facade shader draws on its wall (`on`) needs nothing here; any
// other stands in an entry of its own, whose face the shader draws. `edges`: the house's walls (wallEdges).
// `wall`: what is over the door's wall (house-fronts.js porch).
function houseFront(chunk, kit, wall, boxes, doors, edges, bayAt) {
  const { key, wallH, look } = kit;
  const over = porch(kit, boxes, wall);
  let bay = false;
  if (
    over &&
    !over.balcony &&
    bayAt !== null &&
    !wall.low &&
    Math.abs(bayAt) + 1.22 <= over.W &&
    chance(look.oriel, key, 15)
  )
    bay = oriel(kit, over, bayAt, wall.eave ? wall.eave - 0.55 : wallH - 0.1);
  for (const box of boxes) {
    const { part, cx, cy, ux, uy, hw, z1 } = box;
    if (part === "hedge") {
      clippedHedge(chunk.hedge, box, key, new THREE.Color(HEDGE[Math.floor(hash01(key, 48) * HEDGE.length)]));
      continue;
    }
    if (part !== "door") continue;
    const front = doors.find((d) => d.box === box);
    const drawn = front?.on ? front : null;
    const lobby = drawn ? null : entry(kit, box, doorEntry(edges, box));
    // a porch lamp beside the door, toward the wall's end, on at night at about two houses in three
    const tx = -uy,
      ty = ux;
    const { gap, half, cap } = LAMP_BESIDE;
    const lx = cx + tx * (hw + gap) + ux * 0.09,
      ly = cy + ty * (hw + gap) + uy * 0.09;
    const lit = porchLampLit(key);
    // (home-lights.js lights the wall's face round the door, as far as it runs (houseDoors: face and
    // span) and no higher than the wall, and the door: the facade shader draws it in the wall, or in the
    // face of its entry before it; and the underside of what is drawn over it, `under`, in place of its box's)
    if (lit)
      chunk.porchLamps.push({
        x: lx,
        y: ly,
        z: z1 - 0.42,
        door: box,
        wall: front?.face,
        span: front?.span,
        entry: lobby,
        top: wallH,
        boxes: over?.under ? boxes.map((b) => (b.part === "porch_roof" ? over.under : b)) : boxes,
      });
    (lit ? chunk.glow : chunk.detail).box(lx, ly, ux, uy, half, half, z1 - 0.55, z1 - 0.3, lit ? PORCH_LAMP : LAMP_OFF);
    chunk.detail.box(lx, ly, ux, uy, cap, cap, z1 - 0.3, z1 - 0.26, DARK_METAL);
  }
  return { over, bay };
}

// What stands on a house's roof: a chimney up through it near one end ([u, v] in the roof's frame, or null) and
// an old television aerial.
function roofChimney(r, key, look) {
  if (!chance(look.chimneys, key, 41)) return null;
  const end = hash01(key, 42) < 0.5 ? -1 : 1;
  return [end * Math.max(0, r.hl - 0.9), r.hw * 0.35 * (hash01(key, 43) < 0.5 ? -1 : 1)];
}
function roofDetails(chunk, kit, r, wallH, roofTop, flue, chimneys) {
  const { key } = kit;
  if (flue) {
    const cx = r.cx + r.ux * flue[0] - r.uy * flue[1],
      cy = r.cy + r.uy * flue[0] + r.ux * flue[1];
    chimney(kit, cx, cy, r.ux, r.uy, wallH - 0.5, roofTop + 0.7, kit.pierFinish, kit.pier);
    chunk.snow.push({ key, slab: { cx, cy, ux: r.ux, uy: r.uy, hl: 0.41, hw: 0.36, z: roofTop + 0.78 }, deep: 0.1 });
    chimneys?.push([cx, cy, roofTop + 1.02]);
  }
  if (hash01(key, 150) < ANTENNA_SHARE) {
    // an old rooftop TV antenna on the ridge: a mast with its elements across the top
    const a = (hash01(key, 151) - 0.5) * r.hl;
    const mx = r.cx + r.ux * a,
      my = r.cy + r.uy * a;
    chunk.detail.box(mx, my, r.ux, r.uy, 0.025, 0.025, roofTop - 0.1, roofTop + 2.2, ANTENNA);
    chunk.detail.box(mx, my, r.ux, r.uy, 0.9, 0.012, roofTop + 2.05, roofTop + 2.08, ANTENNA);
    for (let k = -3; k <= 3; k++) {
      const ex = mx + r.ux * k * 0.26,
        ey = my + r.uy * k * 0.26;
      const half = 0.55 - Math.abs(k) * 0.06;
      chunk.detail.box(ex, ey, -r.uy, r.ux, half, 0.01, roofTop + 2.08, roofTop + 2.1, ANTENNA);
    }
  }
}

// A stoop for a house whose lot leaves no porch (houseExterior gives it none): a landing, three steps and a door
// in the bay nearest the middle of a wall on the street, as the boxes of a porch. `fronts`: its street walls,
// nearest the street first; `pathFrom`: the walk from a point of one to the sidewalk (walkToSidewalk); `clear(x, y)`:
// whether a point is off the street.
const STOOP = Object.freeze({ half: 0.85, deep: [0.55, 1.15], steps: 0.92, yard: 1.6 });
function stoopBoxes(fronts, i, pathFrom, clear) {
  for (const w of fronts) {
    if (w.streetDistance > 20) break;
    const at = [];
    for (let s = w.origin - 1.5; s < w.l; s += BAY) if (s > 1.1 && s < w.l - 1.1) at.push(s);
    if (!at.length && w.l > 2.3) at.push(w.l / 2);
    at.sort((a, b) => Math.abs(a - w.l / 2) - Math.abs(b - w.l / 2));
    for (const s of at.slice(0, 2)) {
      const x = w.p[0] + w.tx * s,
        y = w.p[1] + w.ty * s;
      const path = pathFrom({ x, y, ux: w.nx, uy: w.ny });
      if (!path || path.length - 0.14 < STOOP.yard) continue;
      const depth = Math.min(STOOP.deep[1], Math.max(STOOP.deep[0], path.length - 0.14 - STOOP.steps - 0.13));
      // (where the sidewalk runs at a slant, the steps' corners must be off it too)
      const out = depth + STOOP.steps + 0.08;
      if (![-0.95, 0.95].every((s2) => clear(x + w.tx * s2 + w.nx * out, y + w.ty * s2 + w.ny * out))) continue;
      const box = (part, d, hl, hw, z0, z1, k = 0) => ({
        part,
        cx: x + w.nx * d,
        cy: y + w.ny * d,
        ux: w.nx,
        uy: w.ny,
        hl,
        hw,
        z0,
        z1,
        id: `stoop_${part}:${i}:${k}`,
      });
      return [
        { ...box("porch", depth / 2, depth / 2, STOOP.half, 0, DOOR.foot), stoop: true },
        ...[0, 1, 2].map((k) => box("porch_step", depth + 0.16 + k * 0.3, 0.16, 0.7, 0, DOOR.foot - (k + 1) * 0.18, k)),
        box("door", 0.03, 0.03, DOOR.half, DOOR.foot, DOOR.top),
      ];
    }
  }
  return null;
}

function mapTurns(pts, test) {
  const n = pts.length;
  return pts.map((p, k) => {
    const a = pts[(k + n - 1) % n],
      c = pts[(k + 1) % n];
    const ux = p[0] - a[0],
      uy = p[1] - a[1],
      vx = c[0] - p[0],
      vy = c[1] - p[1];
    const lu = Math.hypot(ux, uy),
      lv = Math.hypot(vx, vy);
    return lu > 0 && lv > 0 && test((ux * vx + uy * vy) / (lu * lv), lu, lv);
  });
}
// The vertices of a house's outline that have a corner board.
export function cornerTurns(pts) {
  const limit = Math.cos(CORNER_TURN);
  return mapTurns(pts, (cos, lu, lv) => lu >= CORNER_EDGE && lv >= CORNER_EDGE && cos < limit);
}
// The vertices of an outline where it runs straight on (it turns by less than STRAIGHT_TURN).
export function straightOn(pts) {
  const limit = Math.cos(STRAIGHT_TURN);
  return mapTurns(pts, (cos) => cos > limit);
}
// The plane of a wall through p with outward normal n, in whole half metres: the third coordinate of
// the seed of the rooms behind its windows (FACADE_ROOMS facadeRoom).
export const wallPlane = (p, nx, ny) => Math.floor((p[0] * nx + p[1] * ny) * 2 + 0.5);
// A house's walls, { p, q, l, s0, s1, plane, boards, run }. The walls between two vertices where the outline
// turns (by STRAIGHT_TURN or more: a corner, a jog or a bend) are one run, { p, q, l, plane, boards }, from
// its first wall's start to its last wall's end. A wall's s0 is its start's distance along the run from the
// run's start, and s1 its end's from the run's end. Its plane (wallPlane) is the run's, through its start
// along the normal of the line from its start to its end, and `boards` says which ends of the run have a
// corner board (cornerTurns). (For aWall, the gable ends' gableWall and the doors' houseDoors.)
export function wallEdges(pts) {
  const n = pts.length;
  const turns = cornerTurns(pts);
  let straight = straightOn(pts);
  // (an outline that runs straight on everywhere, a polygon of a round building, has no run's start)
  if (straight.every(Boolean)) straight = straight.map(() => false);
  const edges = pts.map((p, i) => {
    const q = pts[(i + 1) % n];
    return { p, q, l: Math.hypot(q[0] - p[0], q[1] - p[1]), s0: 0, s1: 0, plane: 0, boards: null, run: null };
  });
  const first = straight.indexOf(false);
  for (let k = 0; k < n; ) {
    const from = (first + k) % n;
    let to = from;
    while (straight[(to + 1) % n] && to !== (from + n - 1) % n) to = (to + 1) % n;
    const count = ((to - from + n) % n) + 1;
    k += count;
    const walls = Array.from({ length: count }, (_, j) => edges[(from + j) % n]);
    const p = pts[from],
      q = pts[(to + 1) % n];
    const chord = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const plane = wallPlane(p, (q[1] - p[1]) / chord, -(q[0] - p[0]) / chord);
    const boards = [turns[from], turns[(to + 1) % n]];
    const run = { p, q, l: walls.reduce((sum, e) => sum + e.l, 0), plane, boards };
    // (each wall's distance to the run's end summed from that end, so the last wall's is 0)
    let along = 0,
      after = 0;
    for (const e of walls) {
      Object.assign(e, { s0: along, plane, boards, run });
      along += e.l;
    }
    for (const e of walls.reverse()) {
      e.s1 = after;
      after += e.l;
    }
  }
  return edges;
}
// A building's walls as the facade shader lays their windows, { p, q, l, s0, s1, plane, boards, door }: each
// wall of its outline, its distances along its run to the run's ends, its plane and its run's corner boards
// (aWall: wallEdges on a house; a block's are laid in world space, WORLD_LAID) and its door (aDoor, from
// `doors`: a wall's index to it). The walls carry them (walls) and the window spill lays its light by them (home-lights.js), so
// both put the same windows in the same places. (`edges`: the house's wallEdges, if already at hand.)
export function facadeWalls({ pts, kind }, doors = null, edges = null) {
  if (kind !== "house")
    return pts.map((p, i) => {
      const q = pts[(i + 1) % pts.length];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const plane = l > 0 ? wallPlane(p, (q[1] - p[1]) / l, -(q[0] - p[0]) / l) : 0;
      return { p, q, l, s0: WORLD_LAID, s1: WORLD_LAID, plane, door: DOOR_NONE };
    });
  return (edges ?? wallEdges(pts)).map(({ p, q, l, s0, s1, plane, boards }, k) => ({
    p,
    q,
    l,
    s0,
    s1,
    plane,
    boards,
    door: doors?.get(k) ?? DOOR_NONE,
  }));
}
// A building's aFacade: its style's column (FACADE_STYLES) and its seed (facadeSeed).
export const facadeCode = (kind, style, key) => FACADE_STYLES[kind].indexOf(style) + facadeSeed(key);
// The parts of a wall h high, [foot, top, material]: two where `band` (walls) gives it two materials.
const wallParts = (h, band) =>
  band && h > band.z + 0.5
    ? [
        [0, band.z, band.foot],
        [band.z, h, band.rest],
      ]
    : [[0, h, null]];
// On a house `faces` (facadeWalls) gives each wall its aWall (its distances along its run and its plane)
// and its aDoor. `over(i)`: the height of the eave or the coping over wall i, whose shade lies on it (aFinish),
// or null for none. `band`: { z, foot, rest }, a wall in two parts at z, each { finish, color } or null for
// the wall's own. `own(i)`: the aFinish of wall i in its own finish.
function walls(b, pts, h, col, faces = null, over = () => null, band = null, own = () => OWN_FINISH) {
  const parts = wallParts(h, band);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i],
      q = pts[(i + 1) % pts.length];
    const eave = over(i);
    for (const [z0, z1, part] of parts) {
      const finish = part?.finish ?? own(i);
      const low = [finish, eave === null ? NO_EAVE : eave - z0],
        high = [finish, eave === null ? NO_EAVE : eave - z1];
      let extras;
      if (faces) {
        const { l, s0, s1, plane, boards, door } = faces[i];
        const code = wallCode(plane, boards),
          atP = [s0, l + s1, code],
          atQ = [l + s0, s1, code],
          aDoor = [door];
        extras = [
          { aFinish: low, aWall: atP, aDoor },
          { aFinish: low, aWall: atQ, aDoor },
          { aFinish: high, aWall: atQ, aDoor },
          { aFinish: high, aWall: atP, aDoor },
        ];
      } else extras = [low, low, high, high].map((aFinish) => ({ aFinish }));
      b.quad(
        [p[0], p[1], z0],
        [q[0], q[1], z0],
        [q[0], q[1], z1],
        [p[0], p[1], z1],
        null,
        part?.color ?? col,
        null,
        extras,
      );
    }
  }
}

// What a gable end lays its window bays by, at the end `s` of its house's roof rectangle r: from xp to xq in
// the face's u, a plane and corner boards. That is the run of walls of the outline (wallEdges) under it, if one
// stands in that end's plane along the whole foot of the gable (from c - hw to c + hw), so the gable's bays
// fall and its rooms are seeded as on it. Over walls that bend or jog, or no wall at all, no one run's bays
// would do: the gable takes the ends of its own foot (`own`), or half a bay past each where its foot holds an even
// number of bays, so that a bay and not a pier stands under the ridge, where a window has the most room.
export function gableWall(edges, r, s) {
  const nx = s * r.ux,
    ny = s * r.uy;
  const plane = s * (r.cx * r.ux + r.cy * r.uy) + r.hl;
  const c = s * (r.cy * r.ux - r.cx * r.uy);
  const inPlane = (p) => Math.abs(p[0] * nx + p[1] * ny - plane) <= 0.05;
  const runs = new Set();
  for (const { p, q, l, run } of edges) {
    if (!(l > 0.5) || ((q[1] - p[1]) * nx - (q[0] - p[0]) * ny) / l < 0.995) continue;
    if (!inPlane(p) || !inPlane(q) || runs.has(run)) continue;
    runs.add(run);
    // (every wall of the run in the plane: a run bends by no more than STRAIGHT_TURN at each point)
    if (!edges.every((e) => e.run !== run || (inPlane(e.p) && inPlane(e.q)))) continue;
    const xp = -run.p[0] * ny + run.p[1] * nx,
      xq = xp + run.l;
    if (xp <= c - r.hw + 0.05 && xq >= c + r.hw - 0.05)
      return { xp, xq, l: run.l, plane: run.plane, boards: run.boards, own: false };
  }
  const face = wallPlane([r.cx + nx * r.hl, r.cy + ny * r.hl], nx, ny);
  const past = Math.max(1, Math.floor((2 * r.hw + BAY_BIAS) / BAY)) % 2 ? 0 : BAY / 2;
  const half = r.hw + past;
  return { xp: c - half, xq: c + half, l: 2 * half, plane: face, boards: [false, false], own: true };
}
// Where the tile starts in a gable face's u (gablePieces' origin) when its bays fall as on `wall`
// (gableWall), as the facade shader lays them (bayMargin, bayPhase).
export const gableOrigin = (wall, key, style) => wall.xp + bayMargin(wall.l) - bayPhase(key, style, wall.l);
// How a gable end lays its bays, { wall, origin, windows }: as gableWall gives them, unless the slope or the tile's blank
// bays leave it no whole window there. Then it starts the tile a bay or more earlier, which keeps its bays where they are
// and brings another of the tile's columns under the ridge, the first that has a window (none may).
export function gableLay(edges, r, s, key, style, wallH, top) {
  const under = gableWall(edges, r, s);
  const c = s * (r.cy * r.ux - r.cx * r.uy);
  let first = null;
  for (let k = 0; k <= FACADE_TILE / BAY; k++) {
    const more = k * BAY;
    const wall = k ? { ...under, xp: under.xp - more, xq: under.xq + more, l: under.l + 2 * more } : under;
    const origin = gableOrigin(wall, key, style);
    const windows = gableWindows(style, c, r.hw, wallH, top, origin).filter(
      ([a, b]) => a - wall.xp > CORNER_CLEAR && wall.xq - b > CORNER_CLEAR,
    ).length;
    first ??= { wall, origin, windows };
    if (windows) return { wall, origin, windows };
  }
  return first;
}

// A house's trim (its window casings, corner boards, soffit and fascia, in the colour the facade
// shader gives it: uTrim[trimIndex]) and its gutters: white, aluminium, bronze or black, white more
// often on a house trimmed white. `front`: its front door, if it has one.
export const GUTTER_COLORS = Object.freeze([0xf0efea, 0xb9bcbd, 0x4a3a2e, 0x232323]);
const GUTTERS = GUTTER_COLORS.map((c) => new THREE.Color(c));
export const SPOUT_PAINTED = 0.7; // the share of downspouts painted with the wall they run down
function houseTrim(trimOf, key, boxes, wallCol) {
  const trim = trimOf[trimIndex(key) % trimOf.length];
  const g = hash01(key, 35),
    light = trim.r + trim.g + trim.b > 1.5;
  const gutter = light && g < 0.5 ? trim : GUTTERS[Math.floor(hash01(key, 36) * GUTTERS.length)];
  const door = boxes?.find((b) => b.part === "door");
  const spout = hash01(key, 37) < SPOUT_PAINTED ? wallCol.clone().multiplyScalar(0.94) : gutter;
  return { trim, gutter, spout, front: door ? [door.cx, door.cy] : null };
}
// The paint of a house's shingled gable ends: an accent of its city's, or the wall's own a shade darker.
function gableColor(look, key, style, wallCol) {
  if (!isMasonry(style) && hash01(key, 38) < 0.45) return wallCol.clone().multiplyScalar(0.8);
  return color(look.accents ?? CEDAR_COLORS, key, 39);
}
// Two storeys of a house in two materials (walls' `band`): brick or stone round the ground floor of a Vancouver
// special, or shingles over boards on some wooden houses, with a belt board between.
const STOREY = 2.98;
export const TWO_STOREY_SHARE = 0.34;
function wallBand(look, form, key, style, wallH, wallCol) {
  const finishOf = (finish) => FACADE_STYLES.house.indexOf(finish);
  if (form.special) {
    const brick = hash01(key, 16) < 0.6;
    const foot = {
      finish: finishOf(brick ? "brick" : "stone"),
      color: color(brick ? BRICK_COLORS : STONE_COLORS, key, 17),
    };
    return { z: STOREY, foot, rest: null };
  }
  if (!look.brackets || isMasonry(style) || form.row || wallH < 5.2 || hash01(key, 16) >= TWO_STOREY_SHARE) return null;
  const upper = style === "shakes" ? "siding" : "shakes";
  return { z: STOREY, foot: null, rest: { finish: finishOf(upper), color: gableColor(look, key, style, wallCol) } };
}

// Under a pitched roof's overhang: a soffit board from the wall out to the eave, and along the eave a
// fascia board with a gutter hung on it (its dark trough on top); a downspout comes down from the gutter
// at one corner of a long side (by the front door where there is one), bends back to the wall and runs
// down it to a kick-out at the foot. Colours: `trim` for the soffit and fascia, `gutter` for the rest.
export const GUTTER = { out: 0.11, foot: 0.1, top: 0.03 }; // its depth out of the fascia, and its foot and top about the eave
export const DOWNSPOUT = { at: 0.12, half: 0.04, off: 0.02, deep: 0.06, bend: 0.45, kick: 0.3 };
function eaves(detail, r, P, zE, hip, key, { trim, gutter, front, spout }) {
  const trough = gutter.clone().multiplyScalar(0.35);
  const sides = hip ? [-1, 1, -2, 2] : [-1, 1];
  const { out, foot, top } = GUTTER;
  for (const side of sides) {
    const along = Math.abs(side) === 1; // the long sides (±hw); ±2 are a hip roof's ends (±hl)
    const s = Math.sign(side);
    const half = along ? r.hl + EAVE : r.hw + EAVE;
    const inner = along ? r.hw : r.hl,
      outer = inner + EAVE;
    const at = (t, d, z) => (along ? P(t, s * d, z) : P(s * d, t, z));
    const away = along ? [-s * r.uy, s * r.ux, 0] : [s * r.ux, s * r.uy, 0];
    const quad = (a, b, c, d, col, face) => detail.quad(a, b, c, d, null, col, face);
    quad(at(-half, inner, zE), at(half, inner, zE), at(half, outer, zE), at(-half, outer, zE), trim, [0, 0, -1]);
    // the fascia's face, up behind the gutter (20 cm: a lighter preset keeps it far off)
    quad(
      at(-half, outer, zE - EAVE_FASCIA),
      at(half, outer, zE - EAVE_FASCIA),
      at(half, outer, zE + top),
      at(-half, outer, zE + top),
      trim,
      away,
    );
    const g = outer + out,
      z0 = zE - foot,
      z1 = zE + top;
    quad(at(-half, g, z0), at(half, g, z0), at(half, g, z1), at(-half, g, z1), gutter, away);
    quad(at(-half, outer, z0), at(half, outer, z0), at(half, g, z0), at(-half, g, z0), gutter, [0, 0, -1]);
    quad(at(-half, outer, z1), at(half, outer, z1), at(half, g, z1), at(-half, g, z1), trough, [0, 0, 1]);
    // (a hip roof's gutters run into each other at the corners; a gable roof's end under its rake)
    if (!hip)
      for (const e of [-1, 1])
        quad(
          at(e * half, outer, z0),
          at(e * half, g, z0),
          at(e * half, g, z1),
          at(e * half, outer, z1),
          gutter,
          along ? [e * r.ux, e * r.uy, 0] : [-e * r.uy, e * r.ux, 0],
        );
  }
  // the downspout, at the front corner of a long side where the front door says which one is
  let s = hash01(key, 51) < 0.5 ? -1 : 1,
    e = hash01(key, 52) < 0.5 ? -1 : 1;
  if (front) {
    const du = (front[0] - r.cx) * r.ux + (front[1] - r.cy) * r.uy,
      dv = -(front[0] - r.cx) * r.uy + (front[1] - r.cy) * r.ux;
    if (Math.abs(du) / Math.max(r.hl, 1e-3) > Math.abs(dv) / Math.max(r.hw, 1e-3)) e = Math.sign(du) || e;
    else s = Math.sign(dv) || s;
  }
  const { at: inset, half: w, off, deep, bend, kick } = DOWNSPOUT;
  const t0 = e * (r.hl - inset);
  // (in the wall's section: d out from the centre line, z up)
  const A = (t, [d, z]) => P(t, s * d, z);
  const pipe = (d0, z0, d1, z1, upper) => {
    // the face toward the street and the eye (under the bend, over the kick-out), and the two sides
    const k = Math.hypot(d1 - d0, z1 - z0) || 1,
      kd = (d1 - d0) / k,
      kz = (z1 - z0) / k;
    let md = upper ? -kz : kz,
      mz = upper ? kd : -kd;
    if (md < 0) [md, mz] = [-md, -mz];
    const h = deep / 2,
      lo0 = [d0 - md * h, z0 - mz * h],
      lo1 = [d1 - md * h, z1 - mz * h],
      hi0 = [d0 + md * h, z0 + mz * h],
      hi1 = [d1 + md * h, z1 + mz * h];
    const face = [-s * r.uy * md, s * r.ux * md, mz];
    detail.quad(A(t0 - w, hi0), A(t0 + w, hi0), A(t0 + w, hi1), A(t0 - w, hi1), null, spout, face);
    for (const side of [-1, 1]) {
      const t = t0 + side * w;
      detail.quad(A(t, lo0), A(t, hi0), A(t, hi1), A(t, lo1), null, spout, [side * r.ux, side * r.uy, 0]);
    }
  };
  const wall = r.hw + off + deep / 2,
    under = r.hw + EAVE + out / 2;
  pipe(wall, kick, wall, zE - bend, false);
  pipe(wall, zE - bend, under, zE - foot, false);
  pipe(wall, kick, wall + kick, 0.1, true);
}

// The rake boards of a gable roof: the trim under the sloped edge of each gable end's overhang, and a
// ridge cap of two sloped boards along the top. Both are near detail (a lighter preset leaves them out
// of a far chunk).
export const RAKE = 0.18;
export const RIDGE_CAP = { half: 0.13, over: 0.015, rise: 0.05 };
function roofTrim(detail, r, P, section, ridge, trim, roofCol) {
  const { hip, top, zE } = section;
  const run = r.hw + EAVE,
    slope = (top - zE) / run;
  const fine = detail.fine;
  detail.fine = true;
  if (!hip)
    for (const e of [-1, 1]) {
      const u = e * ridge,
        face = [e * r.ux, e * r.uy, 0];
      for (const v of [-run, run])
        detail.quad(P(u, v, zE), P(u, 0, top), P(u, 0, top - RAKE), P(u, v, zE - RAKE), null, trim, face);
    }
  if (ridge > 0.2) {
    const { half, over, rise } = RIDGE_CAP;
    const cap = roofCol.clone().multiplyScalar(0.8),
      foot = top - half * slope + over,
      apex = top + rise;
    for (const v of [-half, half])
      detail.quad(P(-ridge, v, foot), P(ridge, v, foot), P(ridge, 0, apex), P(-ridge, 0, apex), null, cap, [0, 0, 1]);
    for (const e of [-1, 1])
      detail.tri(P(e * ridge, -half, foot), P(e * ridge, half, foot), P(e * ridge, 0, apex), null, cap, [
        e * r.ux,
        e * r.uy,
        0,
      ]);
  }
  detail.fine = fine;
}

// The window rows of a facade style within one tile (FACADE_TILE tall, laid up the wall as
// facadeRepeat says), as [bottom, top] heights widened by the frame, sill and lintel the texture
// paints around each opening.
const ROWS = new Map();
export function windowRows(kind, style) {
  const id = `${kind}:${style}`;
  if (!ROWS.has(id)) {
    const frame = style === "curtain" ? 0.05 : 0.09;
    const rows = new Map();
    for (const { floor, y, h } of facadeLayout(kind, style)) {
      const lo = y - 2.4 * frame,
        hi = y + h + 3 * frame,
        row = rows.get(floor);
      rows.set(floor, row ? [Math.min(row[0], lo), Math.max(row[1], hi)] : [lo, hi]);
    }
    ROWS.set(
      id,
      [...rows.values()].sort((a, b) => a[0] - b[0]),
    );
  }
  return ROWS.get(id);
}

// The window rows a wall of this style draws from about z0 to z1, as [bottom, top] heights, with the
// tile laid up the wall as facadeRepeat says: below `from` as painted (and repeating under the
// ground), above it the rows from `from` up, every `span`. A block's shop row is on its ground storey only.
export function drawnRows(kind, style, z0, z1) {
  const rows = windowRows(kind, style),
    { from, span } = facadeRepeat(kind),
    out = [];
  for (let t = Math.min(0, Math.floor(z0 / FACADE_TILE) - 1); t <= 0; t++)
    for (const [lo, hi] of rows)
      if (t < 0 || lo < from) out.push([lo + t * FACADE_TILE, (t < 0 ? hi : Math.min(hi, from)) + t * FACADE_TILE]);
  for (let t = Math.max(0, Math.floor((z0 - from) / span) - 1); t <= Math.floor((z1 - from) / span) + 1; t++)
    for (const [lo, hi] of rows) if (hi > from) out.push([Math.max(lo, from) + t * span, hi + t * span]);
  return out;
}

// Does a horizontal band of trim from z0 to z1 cross a window row of this style? (Asked many times a building.)
export function crossesWindow(kind, style, z0, z1) {
  const rows = windowRows(kind, style),
    { from, span } = facadeRepeat(kind);
  const meets = (lo, hi) => z0 < hi - 1e-6 && z1 > lo + 1e-6;
  for (let t = Math.min(0, Math.floor(z0 / FACADE_TILE) - 1); t <= 0; t++)
    for (const [lo, hi] of rows)
      if ((t < 0 || lo < from) && meets(lo + t * FACADE_TILE, (t < 0 ? hi : Math.min(hi, from)) + t * FACADE_TILE))
        return true;
  for (let t = Math.max(0, Math.floor((z0 - from) / span) - 1); t <= Math.floor((z1 - from) / span) + 1; t++)
    for (const [lo, hi] of rows) if (hi > from && meets(Math.max(lo, from) + t * span, hi + t * span)) return true;
  return false;
}

// The nearest wall top to `top` (and not below `min`) whose trim, hanging `depth` below it (the
// cornice, or the fascia and soffit of a pitched roof's eave), sits in the plain wall between two
// window rows: trim never crosses an opening and no window is cut off by the roof. Ties go up.
export function clearWallTop(kind, style, top, depth, min = 0) {
  if (!crossesWindow(kind, style, top - depth, top)) return top;
  let best = top,
    distance = Infinity;
  for (const [lo, hi] of drawnRows(kind, style, top - 6, top + 6))
    for (const z of [hi + depth, lo]) {
      if (z < min) continue;
      // Checking the opening is the expensive part. Only check a candidate that can win.
      const d = Math.abs(z - top);
      if (d < distance - 1e-9 || (Math.abs(d - distance) <= 1e-9 && z > best)) {
        if (crossesWindow(kind, style, z - depth, z)) continue;
        best = z;
        distance = d;
      }
    }
  return best;
}

// How far each kind of roof's trim hangs below the top of the walls: a pitched roof's fascia
// (zE - 0.16) under its soffit, a block's cornice or a flat-roofed row house's (`row`), or the cap of
// another house's flat roof.
export const EAVE_FASCIA = 0.16;
export function trimDepth(pitched, kind, style, section = null, wallH = 0, row = false) {
  if (pitched) return wallH - section.zE + EAVE_FASCIA + 0.02;
  if (kind === "block") return corniceTall(style) + 0.02;
  return row ? ROW_CORNICE.tall + 0.02 : 0.08;
}
export const ROW_CORNICE = Object.freeze({ tall: 0.52, depth: 0.3 });

// What a city makes of a house's roof (house-looks.js): `row`, a flat roof behind a cornice on two storeys or
// more, `special`, a Vancouver special's low gable, else the pitched roof (or none) the footprint gives it.
export function houseForm({ h, kind, pitched, i, boxes }, look = PLAIN_LOOK) {
  if (kind !== "house") return { row: false, special: false };
  const row = h >= 5.5 && (pitched ? chance(look.flat, i, 6) : !!look.cornices);
  const special = pitched && !row && h > 6.4 && !!boxes?.length && chance(look.special, i, 14);
  return { row, special: special && boxes.some((b) => b.part === "porch") };
}

// The height of a building's walls as drawn, and for a pitched roof its section: the mapped
// height, moved by at most one window row so the roof's trim stays in the plain wall between rows.
export function wallTop(shape, style = facadeStyle(shape.kind, shape.i, shape.h), look = PLAIN_LOOK) {
  const { h, kind, r, pitched, i } = shape;
  const { row, special } = houseForm(shape, look);
  if (pitched && !row) {
    const first = Math.max(2.8, h - Math.min(4.2, r.hw * 0.7));
    const depth = trimDepth(true, kind, style, roofSection(r.hw, first, i, look, special), first);
    const wallH = clearWallTop(kind, style, first, depth, 2.8);
    return { wallH, section: roofSection(r.hw, wallH, i, look, special), depth };
  }
  const depth = trimDepth(false, kind, style, null, 0, row);
  return { wallH: clearWallTop(kind, style, h, depth, Math.min(h, 2.8)), section: null, depth };
}

// The entry and the roof must agree on the height of the soffit.
export function roofSection(hw, wallH, key, look = PLAIN_LOOK, special = false) {
  const hip = !special && hash01(key, 5) < look.hip;
  const k = special ? 0.5 : look.pitch,
    least = Math.min(1, k);
  const rise = hip
    ? Math.min(3.4 * k, Math.max(1.3 * least, hw * 0.62 * k))
    : Math.min(4.2 * k, Math.max(1.5 * least, hw * 0.78 * k));
  return { hip, top: wallH + rise, zE: wallH - EAVE * (rise / hw) };
}

// How far an opening of the facade texture reaches past its glass (textures.js facadeTile): the frame round it, on
// masonry a lintel over it, on wood a head board over the casing, and the wider sill under it.
function openingReach(style) {
  const frame = casingWidth(style),
    board = headBoard(style),
    masonry = isMasonry(style);
  return {
    frame,
    head: masonry ? 3 * frame : frame + board,
    jamb: masonry ? 2 * frame : board ? frame + 0.03 : frame,
    sill: 1.6 * frame,
  };
}
const gableHalf = (hw, wallH, rise, z) => hw * Math.max(0, 1 - (z - wallH) / rise);
// Whether window w of the tile, its glass from x (counted from the ridge) and y up, is whole under a gable's slope.
function underSlope(style, x, y, w, hw, wallH, top) {
  const { frame, head, jamb, sill } = openingReach(style);
  const fits = (reach, z) => {
    const room = gableHalf(hw, wallH, top - wallH, z) - GABLE_CLEAR;
    return z <= top && x - reach >= -room && x + w.w + reach <= room;
  };
  return fits(jamb, y + w.h + head) && fits(sill, y - frame);
}
// The whole windows of a house's gable whose tile starts at `origin` (gablePieces): the ends of their glass.
export function gableWindows(style, c, hw, wallH, top, origin) {
  const out = [];
  if (!(top > wallH && hw > 0)) return out;
  for (const w of facadeLayout("house", style))
    for (let y = w.y + FACADE_TILE * Math.floor(wallH / FACADE_TILE); y < top; y += FACADE_TILE) {
      if (y < wallH) continue;
      const k0 = Math.floor((c - hw - origin - w.x) / FACADE_TILE);
      for (let x = w.x + origin + k0 * FACADE_TILE; x < c + hw; x += FACADE_TILE)
        if (underSlope(style, x - c, y, w, hw, wallH, top)) out.push([x, x + w.w]);
    }
  return out;
}

// A gable end cut into convex pieces so the roof's slope never cuts off a window of the facade
// texture: a window row the slope would cross keeps the windows that fit whole under it, and the
// rest of that row shows plain wall: its vertices carry a negative aWall, and the facade shader takes their
// window texture from the pier at GABLE_PIER (no glass, so nothing lights up at night) while the
// finish, normals and weathering keep the wall's own coordinates. In the face's coordinates, x is the texture's u in metres and z the height: the foot runs
// from c - hw to c + hw at wallH, the apex is (c, top); the tile starts at x = origin (a house lays the
// bays of its gable as on the wall under it: gableLay). Returns [{ pts: [[x, z], ...], plain }].
export const GABLE_PIER = 6; // metres into the tile: the pier between the second and third bays
export const GABLE_CLEAR = 0.05; // a kept window's frame stays this far inside the roof's edge
const SILL_DIRT = 0.9; // the facade shader streaks dirt down to 0.85 m under each window's glass
const HEAD_BLUR = 0.1; // from across a street a house's texture blurs a window's head this far up the wall
export function gablePieces(kind, style, c, hw, wallH, top, origin = 0) {
  const whole = [
    [c - hw, wallH],
    [c + hw, wallH],
    [c, top],
  ];
  const rise = top - wallH;
  if (!(rise > 0 && hw > 0)) return [{ pts: whole, plain: false }];
  const half = (z) => gableHalf(hw, wallH, rise, z);
  const { head, sill } = openingReach(style);
  const floors = new Map();
  for (const w of facadeLayout(kind, style)) {
    const row = floors.get(w.floor) ?? { lo: Infinity, hi: -Infinity, windows: [] };
    row.lo = Math.min(row.lo, w.y - SILL_DIRT);
    row.hi = Math.max(row.hi, w.y + w.h + head + (kind === "house" ? HEAD_BLUR : 0));
    row.windows.push(w);
    floors.set(w.floor, row);
  }
  const bands = [];
  for (let t = Math.floor(wallH / FACADE_TILE) - 1; t <= Math.ceil(top / FACADE_TILE); t++)
    for (const { lo, hi, windows } of floors.values()) {
      const z0 = Math.max(wallH, lo + t * FACADE_TILE),
        z1 = hi + t * FACADE_TILE;
      if (z1 <= wallH || z0 >= top) continue;
      let cut = false,
        keep0 = Infinity,
        keep1 = -Infinity;
      const k0 = Math.floor((c - hw - origin) / FACADE_TILE) - 1,
        k1 = Math.ceil((c + hw - origin) / FACADE_TILE);
      for (const w of windows)
        for (let k = k0; k <= k1; k++) {
          const x = w.x + k * FACADE_TILE + origin,
            y = w.y + t * FACADE_TILE;
          // (nothing of it, its dirt included, on the gable)
          const foot = half(Math.max(wallH, y - SILL_DIRT));
          if (x + w.w + sill <= c - foot || x - sill >= c + foot) continue;
          if (underSlope(style, x - c, y, w, hw, wallH, top)) {
            // whole under the slope: keep its bay as it is
            keep0 = Math.min(keep0, w.bay * 3 + k * FACADE_TILE + origin);
            keep1 = Math.max(keep1, w.bay * 3 + 3 + k * FACADE_TILE + origin);
          } else cut = true;
        }
      if (cut) bands.push([z0, Math.min(z1, top), keep0, keep1]);
    }
  if (!bands.length) return [{ pts: whole, plain: false }];
  bands.sort((a, b) => a[0] - b[0]);
  const pieces = [];
  const add = (pts, plain) => {
    if (Math.abs(area(pts)) > 5e-7) pieces.push({ pts, plain });
  };
  const slab = (z0, z1) => clipPolygon(clipPolygon(whole, 1, z0, 1), 1, z1, -1);
  let z = wallH;
  for (const [z0, z1, keep0, keep1] of bands) {
    add(slab(z, z0), false);
    const band = slab(z0, z1);
    if (keep0 < keep1) {
      add(clipPolygon(band, 0, keep0, -1), true);
      add(clipPolygon(clipPolygon(band, 0, keep0, 1), 0, keep1, -1), false);
      add(clipPolygon(band, 0, keep1, 1), true);
    } else add(band, true);
    z = z1;
  }
  add(slab(z, top), false);
  return pieces;
}

// The part of a convex polygon of [x, z] points on one side of a line: coordinate `axis` at least
// `value` (sign 1) or at most `value` (sign -1).
function clipPolygon(pts, axis, value, sign) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i],
      q = pts[(i + 1) % pts.length];
    const dp = sign * (p[axis] - value),
      dq = sign * (q[axis] - value);
    if (dp >= 0) out.push(p);
    if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) {
      const t = dp / (dp - dq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

// `gable`: { finish, color } its gable ends take in place of the wall's own (shingles over the eaves), or null.
function pitchedRoof(chunk, wallsB, r, wallH, key, wallCol, roofCol, section, style, trim, edges, gable) {
  const { hw, hl } = r;
  const { hip, top, zE } = section;
  const P = (u, v, z) => [r.cx + u * r.ux - v * r.uy, r.cy + u * r.uy + v * r.ux, z];
  const up = [0, 0, 1];
  const A = P(-hl - EAVE, -hw - EAVE, zE),
    B = P(hl + EAVE, -hw - EAVE, zE);
  const C = P(hl + EAVE, hw + EAVE, zE),
    D = P(-hl - EAVE, hw + EAVE, zE);
  const rl = hip ? Math.max(0, hl - hw) : hl + EAVE;
  const R1 = P(-rl, 0, top),
    R2 = P(rl, 0, top);
  chunk.roof.quad(A, B, R2, R1, null, roofCol, up);
  chunk.roof.quad(C, D, R1, R2, null, roofCol, up);
  if (hip) {
    chunk.roof.tri(B, C, R2, null, roofCol, up);
    chunk.roof.tri(D, A, R1, null, roofCol, up);
  } else {
    // gable ends, in the wall material, with no window cut off by the slope (gablePieces). The
    // face's planar u is s * (c0 + v) metres, so a piece's x maps back to v = s * x - c0. A gable
    // carries the distances to the ends of what it lays its bays by, and its plane (aWall: gableLay).
    const c0 = r.cy * r.ux - r.cx * r.uy;
    if (gable) wallsB.use("aFinish", [gable.finish, NO_EAVE]);
    for (const s of [-1, 1]) {
      const out = [s * r.ux, s * r.uy, 0];
      const { wall: under, origin } = gableLay(edges, r, s, key, style, wallH, top);
      const code = wallCode(under.plane, under.boards);
      for (const { pts, plain } of gablePieces("house", style, s * c0, hw, wallH, top, origin)) {
        const at = pts.map(([x, z]) => P(s * hl, s * x - c0, z));
        // (a plain piece keeps the wall's own texture coordinates; aWall's negative start moves only
        // its window texture to the pier, in the shader)
        const flags = pts.map(([x]) => {
          const from = x - under.xp;
          return { aWall: [plain ? -1 - Math.max(0, from) : from, under.xq - x, code] };
        });
        for (let j = 1; j + 1 < at.length; j++)
          wallsB.tri(at[0], at[j], at[j + 1], null, gable?.color ?? wallCol, out, [flags[0], flags[j], flags[j + 1]]);
      }
      // the belt board under the shingles
      if (gable) beltBoard(chunk.detail, P(s * hl, -s * hw, 0), P(s * hl, s * hw, 0), wallH, trim.trim);
    }
    if (gable) wallsB.use("aFinish", null);
    if (chunk.solar) solarPanels(chunk.solar, r, zE, top, key, P);
  }
  roofTrim(chunk.detail, r, P, section, rl, trim.trim, roofCol);
  chunk.snow.push({ key, r, hip, top, zE, eave: EAVE, gutter: GUTTER.out + 0.03 });
  eaves(chunk.detail, r, P, zE, hip, key, trim);
}
// A board across a wall from p to q (the outside on its right), its top at z.
const BELT = 0.14;
function beltBoard(detail, [x0, y0], [x1, y1], z, trim) {
  const l = Math.hypot(x1 - x0, y1 - y0);
  if (!(l > 0.4)) return;
  const nx = (y1 - y0) / l,
    ny = -(x1 - x0) / l,
    d = 0.03;
  const a = [x0 + nx * d, y0 + ny * d, z],
    b = [x1 + nx * d, y1 + ny * d, z];
  const { thin } = detail;
  detail.thin = 0; // (it parts two finishes, so it stays as far off as they do)
  detail.quad([a[0], a[1], z - BELT], [b[0], b[1], z - BELT], b, a, null, trim, [nx, ny, 0]);
  detail.thin = thin;
  detail.quad([x0, y0, z], [x1, y1, z], b, a, null, trim, [0, 0, 1]);
}

// The fine woodwork of a gable end: the knee braces that carry the overhang and a louvred vent under the peak.
function gableTrim({ near, trim, look, key, roofCol }, r, { hip, top, zE }, wallH) {
  if (hip) return;
  const slope = (top - zE) / (r.hw + EAVE);
  const vent = hash01(key, 292) < 0.6 && top - wallH > 1.9;
  if (!look.brackets && !vent) return;
  near.push((b) => {
    for (const s of [-1, 1]) {
      const F = frameOn(r.cx + s * r.ux * r.hl, r.cy + s * r.uy * r.hl, s * r.ux, s * r.uy);
      if (look.brackets)
        for (const at of [-(r.hw - 0.15), 0, r.hw - 0.15]) {
          const z = top - slope * Math.abs(at) - 0.14;
          F.box(b, at, 0.17, 0.045, 0.17, z - 0.1, z, trim, { bottom: true });
          F.box(b, at, 0.045, 0.045, 0.045, z - 0.5, z - 0.1, trim, { bottom: true, top: false });
          for (const face of [-1, 1])
            b.quad(
              F.P(at + face * 0.035, 0.07, z - 0.46),
              F.P(at + face * 0.035, 0.07, z - 0.36),
              F.P(at + face * 0.035, 0.32, z - 0.1),
              F.P(at + face * 0.035, 0.24, z - 0.1),
              null,
              trim,
              [F.t[0] * face, F.t[1] * face, 0],
            );
          b.quad(
            F.P(at - 0.035, 0.07, z - 0.46),
            F.P(at + 0.035, 0.07, z - 0.46),
            F.P(at + 0.035, 0.32, z - 0.1),
            F.P(at - 0.035, 0.32, z - 0.1),
            null,
            trim,
            [F.n[0], F.n[1], -1],
          );
        }
      if (vent) {
        const z = top - 0.95,
          dark = roofCol.clone().multiplyScalar(0.35);
        F.box(b, 0, 0.012, 0.24, 0.012, z - 0.34, z + 0.1, trim);
        F.box(b, 0, 0.02, 0.18, 0.01, z - 0.28, z + 0.04, dark);
        for (let k = 0; k < 4; k++) F.box(b, 0, 0.034, 0.18, 0.008, z - 0.26 + k * 0.08, z - 0.22 + k * 0.08, trim);
      }
    }
  });
}

// The cornice of a flat-roofed row house on its street walls: a deep painted moulding on brackets with a
// raised panel in the middle, over a frieze.
function rowCornice(chunk, kit, pts, top, fronts) {
  const { look, key, near, trim } = kit;
  const on = new Set(fronts.map((w) => w.index));
  if (!on.size) return;
  const paint = look.cornices ? color(look.cornices, key, 293) : trim;
  cornice(chunk.detail, pts, top, "render", paint, { depth: ROW_CORNICE.depth, tall: 0.2, on });
  const dark = paint.clone().multiplyScalar(0.82);
  const crown = hash01(key, 294) < 0.55;
  for (const w of fronts) {
    const F = frameOn(w.p[0] + (w.tx * w.l) / 2, w.p[1] + (w.ty * w.l) / 2, w.nx, w.ny);
    const half = w.l / 2;
    F.box(chunk.detail, 0, 0.035, half, 0.035, top - ROW_CORNICE.tall, top - 0.2, dark, { bottom: true, top: false });
    if (crown && w.l > 4) {
      // a stepped or pointed crown over the middle
      const wide = Math.min(1.5, half * 0.45);
      F.box(chunk.detail, 0, -0.03, wide, 0.1, top + 0.04, top + 0.42, paint);
      F.box(chunk.detail, 0, 0, wide + 0.12, 0.16, top + 0.42, top + 0.5, dark, { bottom: true });
    }
    near.push((b) => {
      const n = Math.max(2, Math.round(w.l / 0.85));
      for (let k = 0; k <= n; k++) {
        const s = -half + 0.12 + ((w.l - 0.24) * k) / n;
        F.box(b, s, 0.15, 0.05, 0.11, top - 0.36, top - 0.2, paint, { bottom: true, top: false });
        F.box(b, s, 0.1, 0.045, 0.06, top - 0.5, top - 0.36, paint, { bottom: true, top: false });
      }
    });
  }
}

// Solar panels on the slope of a gable roof that faces the sun (south, give or take 70 degrees),
// on about one roof in seven: a block of 1 x 1.65 m modules a few centimetres above the shingles.
export const SOLAR_SHARE = 0.15;
export function solarSlope(r, key) {
  if (hash01(key, 140) >= SOLAR_SHARE || r.hl < 2.5) return 0;
  // the slope at v = -hw faces (uy, -ux); south is (0, -1)
  const south = r.ux;
  return Math.abs(south) < 0.35 ? 0 : south > 0 ? -1 : 1;
}
function solarPanels(solar, r, zE, top, key, P) {
  const side = solarSlope(r, key);
  if (!side) return;
  const run = r.hw + EAVE;
  const cols = Math.max(1, Math.floor((r.hl * 2 - 1.2) / 1.0));
  const rows = Math.max(1, Math.min(3, Math.floor((Math.hypot(run, top - zE) * 0.75) / 1.65)));
  const slope = Math.hypot(run, top - zE);
  const t0 = 0.12,
    t1 = t0 + (rows * 1.65) / slope;
  if (t1 > 0.95) return;
  const at = (u, t) => P(u, side * run * (1 - t), zE + (top - zE) * t + 0.07);
  const u = (cols * 1.0) / 2;
  solar.quad(
    at(-u, t0),
    at(u, t0),
    at(u, t1),
    at(-u, t1),
    [
      [0, 0],
      [cols, 0],
      [cols, rows],
      [0, rows],
    ],
    null,
    [0, 0, 1],
  );
}

// A flat roof: the membrane sits a little below the top of the walls, inside a parapet with a cap.
function flatRoof(chunk, pts, h, key, wallCol) {
  const roofZ = h - PARAPET;
  chunk.flat.polygon(pts, roofZ, { scale: FLAT_TILE, color: color(FLAT_COLORS, key, 31) });
  const inner = wallCol.clone().multiplyScalar(0.82);
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k],
      q = pts[(k + 1) % pts.length];
    const dx = q[0] - p[0],
      dy = q[1] - p[1],
      l = Math.hypot(dx, dy) || 1;
    const nx = (-dy / l) * PARAPET_WIDTH,
      ny = (dx / l) * PARAPET_WIDTH; // inward for a counter-clockwise ring
    chunk.flat.quad(
      [p[0], p[1], h],
      [q[0], q[1], h],
      [q[0] + nx, q[1] + ny, h],
      [p[0] + nx, p[1] + ny, h],
      [
        [0, 0],
        [1, 0],
        [1, 0.1],
        [0, 0.1],
      ],
      wallCol,
      [0, 0, 1],
    );
    // the parapet's inner face, down to the membrane
    chunk.detail.quad(
      [p[0] + nx, p[1] + ny, roofZ],
      [q[0] + nx, q[1] + ny, roofZ],
      [q[0] + nx, q[1] + ny, h],
      [p[0] + nx, p[1] + ny, h],
      null,
      inner,
      [nx, ny, 0],
    );
  }
  return roofZ;
}

export const SKYLIGHT_SHARE = 0.4;
const TOWER_H = 24; // a roof this high carries a plant storey
// What stands on a flat roof: on larger roofs a stair penthouse or a plant storey, then one to three air handlers
// and a few vent stacks, each kept clear of the parapet and inside the footprint.
export function rooftopUnits(pts, key, height) {
  const r = minRect(pts);
  if (!r || r.hl < 3 || r.hw < 2.5 || height < 5) return [];
  const units = [];
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  // (a plant storey is large enough to bridge a light well or a courtyard between its corners)
  const across = corners.concat(
    [-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75].flatMap((a) => [-1, -0.5, 0, 0.5, 1].map((b) => [a, b])),
  );
  const fits = (u, v, hl, hw) =>
    (hl > 2 ? across : corners).every(([a, b]) => {
      const x = r.cx + r.ux * (u + a * hl) - r.uy * (v + b * hw),
        y = r.cy + r.uy * (u + a * hl) + r.ux * (v + b * hw);
      return insideOrNear(pts, x, y, 0);
    });
  const place = (part, salt, hl, hw, tall) => {
    for (let attempt = 0; attempt < 6; attempt++) {
      const u = (hash01(key, salt + attempt * 2) - 0.5) * 2 * Math.max(0, r.hl - hl - 1.2),
        v = (hash01(key, salt + attempt * 2 + 1) - 0.5) * 2 * Math.max(0, r.hw - hw - 1.2);
      const clear = units.every((o) => Math.abs(o.u - u) > o.hl + hl + 0.4 || Math.abs(o.v - v) > o.hw + hw + 0.4);
      if (clear && fits(u, v, hl + 0.3, hw + 0.3)) {
        units.push({
          part,
          u,
          v,
          hl,
          hw,
          tall,
          x: r.cx + r.ux * u - r.uy * v,
          y: r.cy + r.uy * u + r.ux * v,
          ux: r.ux,
          uy: r.uy,
        });
        return;
      }
    }
  };
  // (a tower's plant and lift motors fill a storey set back on its roof; a smaller one on a lower block or where
  // the outline leaves no room)
  if (height > TOWER_H && r.area > 200)
    for (const share of [0.62, 0.46, 0.32]) {
      if (units.length) break;
      place("plant", 66, Math.min(11, r.hl * share), Math.min(8, r.hw * share), 3.4 + 1.6 * hash01(key, 67));
    }
  if (!units.length && r.area > 260 && height > 9) place("penthouse", 61, 1.6, 1.3, 2.6);
  const handlers = 1 + Math.floor(hash01(key, 62) * (r.area > 200 ? 3 : 2));
  for (let n = 0; n < handlers; n++)
    place(
      "hvac",
      70 + n * 12,
      0.6 + 0.5 * hash01(key, 63 + n),
      0.45 + 0.25 * hash01(key, 64 + n),
      1 + 0.5 * hash01(key, 65 + n),
    );
  for (let n = 0; n < 3; n++)
    if (hash01(key, 90 + n) < 0.7) place("vent", 100 + n * 12, 0.09, 0.09, 0.7 + 0.5 * hash01(key, 93 + n));
  // skylights over the top floor of some lower blocks
  if (height < 20 && r.area > 90 && hash01(key, 160) < SKYLIGHT_SHARE)
    for (let n = 0; n < 2 + Math.floor(hash01(key, 161) * 3); n++) place("skylight", 170 + n * 12, 0.9, 0.6, 0.35);
  return units;
}

// A cornice along the top of a block's walls (a deep moulded band on render and brick, a slim metal
// coping on a curtain wall): a projecting strip with its face, soffit and top.
export const corniceTall = (style) => (style === "curtain" ? 0.16 : 0.38);
function cornice(
  detail,
  pts,
  h,
  style,
  trim,
  { depth = style === "curtain" ? 0.08 : 0.24, tall = corniceTall(style), on = null } = {},
) {
  const z0 = h - tall,
    z1 = h + 0.04;
  for (let k = 0; k < pts.length; k++) {
    if (on && !on.has(k)) continue;
    const p = pts[k],
      q = pts[(k + 1) % pts.length];
    const dx = q[0] - p[0],
      dy = q[1] - p[1],
      l = Math.hypot(dx, dy);
    if (l < 0.5) continue;
    const tx = dx / l,
      ty = dy / l,
      ox = ty * depth,
      oy = -tx * depth; // outward for a counter-clockwise ring
    // run past the corners so neighbouring strips meet
    const a = [p[0] - tx * depth, p[1] - ty * depth],
      b = [q[0] + tx * depth, q[1] + ty * depth];
    const A = [a[0] + ox, a[1] + oy],
      B = [b[0] + ox, b[1] + oy];
    const out = [ty, -tx, 0];
    detail.quad([A[0], A[1], z0], [B[0], B[1], z0], [B[0], B[1], z1], [A[0], A[1], z1], null, trim, out);
    detail.quad([a[0], a[1], z0], [b[0], b[1], z0], [B[0], B[1], z0], [A[0], A[1], z0], null, trim, [0, 0, -1]);
    detail.quad([a[0], a[1], z1], [b[0], b[1], z1], [B[0], B[1], z1], [A[0], A[1], z1], null, trim, [0, 0, 1]);
  }
}

// Awnings line up with the facade texture's three-metre bays. Shops on the
// commercial streets can share two or three bays under a single canopy.
export function shopAwnings(map, pts, key, retail = null, row = null) {
  if (typeof map?.nearestLane !== "function" || (!row && hash01(key, 81) > 0.65)) return [];
  const out = [];
  for (const { p, tx, ty, nx, ny, l, u0, streetClass, index } of streetWalls(map, pts)) {
    if (row && nx * row.ux + ny * row.uy < 0.99) continue;
    const named = retail && (streetClass === "primary" || streetClass === "secondary");
    for (let c = Math.ceil((u0 + 1.4 - 1.5) / 3) * 3 + 1.5; c + 1.4 <= u0 + l; ) {
      const last = Math.floor((u0 + l - (c + 1.4)) / 3);
      const extra = named ? Math.min(last, hash01(key, 300 + out.length) < 0.5 ? 1 : 2) : 0;
      const s = c - u0 + extra * 1.5;
      const a = { x: p[0] + tx * s, y: p[1] + ty * s, ux: tx, uy: ty, nx, ny, half: 1.35 + extra * 1.5, wall: index };
      c += 3 * (extra + 1);
      if (named) {
        if (!clearShop(map, a, retail)) continue;
        a.sign = shopSign(key, out.length);
        a.canopy = (Math.floor(hash01(key, 211) * 3) + out.length) % 3;
      }
      out.push(a);
    }
  }
  return out;
}

// The walls of a footprint (counter-clockwise) that face a street, each with its direction along
// the wall (tx, ty), its outward normal (nx, ny), its length and u0, where the facade texture's
// horizontal coordinate (meters) begins on it, so details line up with the texture's 3 m bays.
export function streetWalls(map, pts) {
  if (typeof map?.nearestLane !== "function") return [];
  const out = [];
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k],
      q = pts[(k + 1) % pts.length];
    const dx = q[0] - p[0],
      dy = q[1] - p[1],
      l = Math.hypot(dx, dy);
    if (l < 3.2) continue;
    const tx = dx / l,
      ty = dy / l,
      nx = ty,
      ny = -tx;
    const mx = (p[0] + q[0]) / 2,
      my = (p[1] + q[1]) / 2;
    const near = map.nearestLane(mx + nx * 6, my + ny * 6, null, 18);
    if (!near?.point) continue;
    const fx = near.point[0] - mx,
      fy = near.point[1] - my;
    if (fx * nx + fy * ny < 4 || Math.hypot(fx, fy) > 24) continue; // the street is not in front of this wall
    const [u0] = planarUV([p[0], p[1], 0], [nx, ny, 0]);
    out.push({
      index: k,
      p,
      q,
      tx,
      ty,
      nx,
      ny,
      l,
      u0,
      streetDistance: Math.hypot(fx, fy),
      streetClass: near.lane?.edgeRef?.cls,
    });
  }
  return out;
}

// Balconies on the street walls of an apartment block, in stacks over the texture's 3 m bays,
// above the shops. Each block draws its own scheme from its key (balconyScheme), so neighbouring
// towers do not repeat one grid: which bays carry a stack, whether alternate floors step over by a
// bay, what kind of balcony each stack is (projecting, inset between side fins, or a glazing rail
// flush with the window), its front (steel posts, a solid panel or glass), and which floors stay
// plain (the lowest, a band every few floors, the top). Each is { x, y, ux, uy, nx, ny, z, type,
// front } (z the slab's top) for a balcony 2.4 m wide; BALCONY_DEPTH gives each type's depth.
export const BALCONY = { half: 1.2, depth: 1.2, rail: 1.05 };
export const BALCONY_DEPTH = { projecting: 1.2, inset: 0.5, juliet: 0.14 };
const STACK_PATTERNS = [[1], [1, 0], [1, 1, 0], [1, 0, 0], [0, 1, 1, 0]];
export function balconyScheme(key, style) {
  const choose = (salt, weights) => pick(weights, key, salt);
  const pattern = choose(111, [
    [0, 0.2],
    [1, 0.35],
    [2, 0.2],
    [3, 0.13],
    [4, 0.12],
  ]);
  const stacks = STACK_PATTERNS[pattern];
  const type = choose(112, [
    ["projecting", 0.5],
    ["inset", 0.3],
    ["juliet", 0.2],
  ]);
  // on some blocks every other stack is another kind, and on some the kinds swap above a floor
  const others = ["projecting", "inset", "juliet"].filter((t) => t !== type);
  const mixed = hash01(key, 113) < 0.4;
  const alternate = others[Math.floor(hash01(key, 114) * 2)];
  const front =
    style === "curtain"
      ? "glass"
      : choose(115, [
          ["steel", 0.5],
          ["panel", 0.25],
          ["glass", 0.25],
        ]);
  return {
    stacks,
    phase: Math.floor(hash01(key, 116) * stacks.length),
    stagger: stacks.length > 1 && hash01(key, 117) < 0.3,
    type,
    alternate: mixed ? alternate : type,
    // (from this floor up the stacks swap kinds; 0: never)
    swap: hash01(key, 122) < 0.3 ? 3 + Math.floor(hash01(key, 123) * 4) : 0,
    swapTo: alternate,
    front,
    lowest: hash01(key, 118) < 0.25 ? 2 : 1,
    band: hash01(key, 119) < 0.4 ? 3 + Math.floor(hash01(key, 120) * 3) : 0,
    plainTop: hash01(key, 121) < 0.5,
  };
}
export function balconies(map, pts, key, height, style) {
  if (hash01(key, 110) > (style === "curtain" ? 0.7 : 0.5) || height < 9) return [];
  const scheme = balconyScheme(key, style);
  const { stacks, phase, stagger, lowest, band, plainTop } = scheme;
  const floors = Math.floor((height - 1.5) / 3);
  const out = [];
  for (const { p, tx, ty, nx, ny, l, u0 } of streetWalls(map, pts)) {
    let column = 0;
    for (let c = Math.ceil((u0 + BALCONY.half + 0.3 - 1.5) / 3) * 3 + 1.5; c + BALCONY.half + 0.3 <= u0 + l; c += 3) {
      const s = c - u0,
        n = column++;
      for (let f = lowest; f < floors; f++) {
        if ((band && f % band === 0) || (plainTop && f === floors - 1 && f > lowest)) continue;
        const k = n + phase + (stagger ? f : 0);
        if (!stacks[k % stacks.length]) continue;
        let type = Math.floor((n + phase) / stacks.length) % 2 ? scheme.alternate : scheme.type;
        if (scheme.swap && f >= scheme.swap) type = type === scheme.type ? scheme.swapTo : scheme.type;
        out.push({ x: p[0] + tx * s, y: p[1] + ty * s, ux: tx, uy: ty, nx, ny, z: f * 3, type, front: scheme.front });
      }
    }
  }
  return out;
}

const RAILING = new THREE.Color(0x3a3e42),
  GLASS_RAIL = new THREE.Color(0x8ea3aa),
  PANEL = new THREE.Color(0x5d6266),
  SLAB = new THREE.Color(0xb9b6ae),
  FIN = new THREE.Color(0xa9a59d);
// A balcony's front across its width at distance `d` from the wall, with its sides back to the
// wall when `sides`: steel (a top rail, a bottom rail and a few posts: thin parts that would
// shimmer at a distance are kept few), a solid metal panel, or frosted glass. A whole steel front is thin
// parts, so a far chunk keeps the street side of its rails and of every other post.
function balconyFront(detail, at, b, d, sides) {
  const { ux, uy, nx, ny, z, front } = b;
  const { half, rail } = BALCONY;
  const [fx, fy] = at(0, d);
  if (front !== "steel") {
    const fill = front === "glass" ? GLASS_RAIL : PANEL;
    detail.box(fx, fy, ux, uy, half, 0.015, z, z + rail, fill);
    if (sides)
      for (const s of [-1, 1]) {
        const [sx, sy] = at(s * (half - 0.015), d / 2);
        detail.box(sx, sy, nx, ny, d / 2, 0.015, z, z + rail, fill);
      }
    if (front === "panel") detail.box(fx, fy, ux, uy, half, 0.03, z + rail - 0.04, z + rail + 0.01, RAILING);
    return;
  }
  const face = [nx, ny];
  detail.box(fx, fy, ux, uy, half, 0.03, z + rail - 0.05, z + rail, RAILING, { bottom: true, face });
  detail.box(fx, fy, ux, uy, half, 0.02, z + 0.1, z + 0.14, RAILING, { bottom: true, face });
  // (the posts stop under the top rail, so they need no lids)
  for (let k = -2; k <= 2; k++) {
    const [px, py] = at((k / 2) * (half - 0.03), d);
    detail.box(px, py, ux, uy, 0.02, 0.02, z, z + rail - 0.05, RAILING, { top: false, face: k % 2 ? null : face });
  }
  if (sides)
    for (const s of [-1, 1]) {
      const [sx, sy] = at(s * (half - 0.03), d / 2);
      detail.box(sx, sy, nx, ny, d / 2, 0.02, z + rail - 0.05, z + rail, RAILING);
    }
}
function balcony(detail, b) {
  const { x, y, ux, uy, nx, ny, z, type } = b;
  const { half } = BALCONY;
  const depth = BALCONY_DEPTH[type];
  const at = (s, d) => [x + ux * s + nx * d, y + uy * s + ny * d];
  if (type === "juliet") {
    // a glazing rail across the lower part of the window, just off the wall
    balconyFront(detail, at, b, depth, false);
    return;
  }
  const [cx, cy] = at(0, depth / 2);
  // (boxes take their long axis along the wall)
  detail.box(cx, cy, ux, uy, half, depth / 2, z - 0.16, z, SLAB, { bottom: true });
  if (type === "inset") {
    // side fins up to the slab above read as a loggia set into the wall
    for (const s of [-1, 1]) {
      const [sx, sy] = at(s * (half + 0.06), depth / 2);
      detail.box(sx, sy, nx, ny, depth / 2, 0.06, z - 0.16, z + 2.84, FIN);
    }
    balconyFront(detail, at, b, depth - 0.03, false);
    return;
  }
  balconyFront(detail, at, b, depth - 0.03, true);
}

// The main entrance of an apartment block without shops: in the middle bay of its longest street
// wall, so it lines up with the facade's 3 m bays.
export function lobbyDoor(map, pts) {
  const walls = streetWalls(map, pts).filter((w) => w.l >= 6);
  if (!walls.length) return null;
  const w = walls.reduce((a, b) => (b.l > a.l ? b : a));
  const c = Math.round((w.u0 + w.l / 2 - 1.5) / 3) * 3 + 1.5;
  const s = Math.max(1.5, Math.min(w.l - 1.5, c - w.u0));
  return { x: w.p[0] + w.tx * s, y: w.p[1] + w.ty * s, ux: w.tx, uy: w.ty, nx: w.nx, ny: w.ny };
}

export const STRIPED_SHARE = 0.4;
export const AWNING_SHARE = 0.66;
const CANVAS = new THREE.Color(0xefe9dc);
function awning(detail, a, col, striped = false) {
  const { x, y, ux, uy, nx, ny, half } = a;
  const depth = 1.1,
    top = a.sign === undefined ? 3.05 : 2.8,
    low = 2.6,
    valance = a.sign === undefined ? 0.22 : 0.42;
  const P = (s, d, z) => [x + ux * s + nx * d, y + uy * s + ny * d, z];
  const slope = [nx * (top - low), ny * (top - low), depth];
  // Wider stripes on the long, shared awnings.
  const strips = striped ? Math.max(3, Math.round((half * 2) / (a.sign === undefined ? 0.3 : 0.5))) : 1;
  for (let k = 0; k < strips; k++) {
    const s0 = -half + (2 * half * k) / strips,
      s1 = -half + (2 * half * (k + 1)) / strips;
    const c = striped && k % 2 ? CANVAS : col;
    detail.quad(P(s0, 0.02, top), P(s1, 0.02, top), P(s1, depth, low), P(s0, depth, low), null, c, slope);
    detail.quad(
      P(s0, depth, low - valance),
      P(s1, depth, low - valance),
      P(s1, depth, low),
      P(s0, depth, low),
      null,
      c,
      [nx, ny, 0],
    );
  }
  detail.quad(
    P(-half, 0.02, top),
    P(half, 0.02, top),
    P(half, depth, low),
    P(-half, depth, low),
    null,
    col.clone().multiplyScalar(0.6),
    [-slope[0], -slope[1], -slope[2]],
  );
  for (const s of [-1, 1])
    detail.tri(P(s * half, 0.02, top), P(s * half, depth, low), P(s * half, depth, low - valance), null, col, [
      s * ux,
      s * uy,
      0,
    ]);
}

export const buildBuildings = (map, options) => atOnce(buildingSteps(map, options));

// The street can give buildingSteps an empty set for this build's slabs. Return
// scratch space before the first batch, then each material's slabs as it finishes.
// A mesh left on its own can still draw from one. Keep the whole slab for that view.
export function batchBuildings(group, slabs) {
  if (!slabs.size) return batchStaticMeshes(group);
  const release = () => {
    if (!slabs.size) return;
    const live = new Set();
    group.traverse(({ geometry }) => {
      if (!geometry) return;
      for (const attr of Object.values(geometry.attributes)) live.add(attr.array.buffer);
      if (geometry.index) live.add(geometry.index.array.buffer);
    });
    for (const slab of slabs) {
      if (live.has(slab)) continue;
      slab.transfer(0);
      slabs.delete(slab);
    }
  };
  release();
  batchStaticMeshes(group, "trim", release);
  slabs.clear();
  return group;
}

// The same buildings a few at a time (slices.js): a step is one building, or the geometry of one block.
export function* buildingSteps(
  map,
  {
    houseColors = HOUSE_COLORS,
    blockColors = BLOCK_COLORS,
    frontage = null,
    trims = DEFAULT_TRIMS,
    doors: doorPaint = DOOR_COLORS,
    look: lookName = null,
    smallChunks = false,
    slabs = null,
  } = {},
) {
  const look = lookOf(lookName);
  const group = new THREE.Group();
  const chunks = new Map(),
    corners = new Map(); // the houses' walls and the trim of each, in small chunks
  const retail = ["arcade", "shop-row", "market"].includes(frontage);
  const small = smallChunks && multiDrawAvailable();
  const rooms = Object.fromEntries(ROOMS.map((name) => [name, new Room(slabs)]));
  const cell = (cells, wide, cx, cy, whole) => {
    const key = `${Math.floor(cx / wide)},${Math.floor(cy / wide)}`;
    if (!cells.has(key)) cells.set(key, new Chunk(rooms, whole));
    return cells.get(key);
  };
  const chunkAt = (cx, cy) => {
    const chunk = cell(chunks, CHUNK, cx, cy);
    return small ? cell(corners, SMALL_CHUNK, cx, cy, chunk) : chunk;
  };
  const chimneys = []; // the top of each flue, for the smoke (chimney-smoke.js)
  const wallColors = houseColors?.length ? houseColors : HOUSE_COLORS;
  const towerColors = blockColors?.length ? blockColors : BLOCK_COLORS;
  const trimColors = trims?.length ? trims : DEFAULT_TRIMS;
  const trimOf = trimColors.map((c) => new THREE.Color(c));
  const doorList = doorPaint?.length ? doorPaint : DOOR_COLORS;
  const counts = {
    styles: {},
    rooftop: 0,
    awnings: 0,
    signs: 0,
    balconies: 0,
    beacons: 0,
    solar: 0,
    lobbies: 0,
    skylights: 0,
    pairedEntrances: 0,
    masonryWindows: 0,
    shopfronts: 0,
    dormers: 0,
    bays: 0,
    stoops: 0,
    streetDoors: 0,
    stairs: 0,
    rows: 0,
    specials: 0,
  };
  const mapped = buildingShapes(map);
  yield;
  const { lots, water } = outskirtsOf(map);
  const sites = new FootprintIndex(reservedSites(map, mapped));
  yield;
  const commercial = retail && map.lanesNear ? { sites, water } : null;
  const fringe = lots.length ? streetHouses(map, lots, sites, water) : [];
  if (fringe.length) sites.add(buildingSites(fringe));
  yield;
  const { shops: row, markets } = commercialFronts(map, frontage, sites, water);
  yield;
  counts.streetShops = row.length;
  counts.markets = markets.length;
  const paths = new IndexedGeoBuilder({ colors: true });
  counts.streetHouses = fringe.length;
  counts.gardenWalks = 0;
  const shapes = mapped.concat(fringe, row);
  const doors = []; // shop fronts and lobby doors, which the yards leave clear (yards.js)
  const pairedEntrances = []; // where each paired entrance stands on its house's wall (frontage.js)
  const facadeWallsOf = new Map(); // each building's walls as its facade lays them (facadeWalls)
  const index = new FootprintIndex(shapes.map((b) => b.pts));
  // (returns the shape as drawn: with a stoop's boxes, or the ground an outside stair takes, where it has one)
  const drawBuilding = (shape) => {
    const { pts, i, h, kind, r, cx, cy, shopRow } = shape;
    let { boxes } = shape;
    const chunk = chunkAt(cx, cy);
    const style = facadeStyle(kind, i, h, look);
    counts.styles[style] = (counts.styles[style] ?? 0) + 1;
    const palette =
      style === "shakes"
        ? CEDAR_COLORS
        : style === "brick"
          ? ((kind === "house" ? look.bricks : null) ?? BRICK_COLORS)
          : style === "stone"
            ? (look.stones ?? STONE_COLORS)
            : style === "curtain"
              ? CURTAIN_COLORS
              : kind === "house"
                ? wallColors
                : towerColors;
    const wallCol = color(palette, i, 11);
    const builder = kind === "house" ? chunk.house : chunk.block;
    builder.use("aFacade", facadeCode(kind, style, i));
    // (flat roofs: `top` is the drawn wall height; `h`, the mapped one, still decides what stands on it)
    const { wallH, section } = wallTop(shape, style, look);
    const top = wallH;
    const house = kind === "house";
    const form = houseForm(shape, look);
    const pitched = !!section;
    // a house's walls with their corners, and the doors that keep each wall's windows clear (aDoor)
    const edges = house ? wallEdges(pts) : null;
    const doorOf = new Map();
    // (its bays are the wall's own, bayOrigin, and may stand across a point where its run goes on straight)
    const fronts =
      house && (form.row || !boxes.length)
        ? streetWalls(map, pts)
            .map((w) => {
              const e = edges[w.index];
              return { ...w, origin: bayOrigin(e, w.u0), on: [e?.s0 ?? 0, e?.s1 ?? 0] };
            })
            .sort((a, b) => a.streetDistance - b.streetDistance)
        : [];
    const clear = (x, y) => offStreet(map, x, y);
    const pathFrom =
      (half) =>
      ({ x, y, ux, uy }) =>
        walkToSidewalk(map, x, y, ux, uy, half, sites);
    const paired = frontage === "paired" && house && !boxes.length;
    if (house && !boxes.length && !paired && wallH > 2.75) {
      const stoop = stoopBoxes(fronts, i, pathFrom(0.62), clear);
      if (stoop) {
        boxes = stoop;
        counts.stoops++;
      }
    }
    const frontDoors = house ? houseDoors(edges, boxes) : [];
    // (a wall carries one door: a second on it has an entry. A door may stand across a point where its run
    // goes on straight, and each wall it reaches then carries it)
    for (const door of frontDoors) {
      const { run, s0 } = edges[door.wall],
        at = s0 + door.at;
      if (doorOf.has(door.wall)) door.on = false;
      else if (!door.on) doorOf.set(door.wall, at + DOOR_STEP);
      else
        edges.forEach((e, k) => {
          if (e.run === run && at + DOOR_REACH > e.s0 && at - DOOR_REACH < e.s0 + e.l) doorOf.set(k, at);
        });
    }
    // (and every wall of its run, whose windows run on across the points between them, and of the runs beside
    // or behind it that could reach it keep their windows clear of it)
    const runOf = (k, at) => edges.forEach((e, j) => e.run === edges[k].run && !doorOf.has(j) && doorOf.set(j, at));
    for (const door of frontDoors) {
      for (const { wall, at } of [door, ...door.clear]) runOf(wall, edges[wall].s0 + at + DOOR_STEP);
    }
    // (so do the walls that run through an entry at an angle, which have no balcony door over them)
    const facing = new Set(doorOf.keys());
    for (const box of house ? boxes : []) {
      // (a door with no wall behind it, which houseDoors leaves out, has an entry too)
      if (box.part !== "door" || frontDoors.some((door) => door.box === box && door.on)) continue;
      for (const { wall, at, wide } of entryCrossings(edges, box, doorEntry(edges, box)))
        runOf(wall, edges[wall].s0 + at + (wide ? 2 : 1) * DOOR_STEP);
    }
    const aside = new Set([...doorOf.keys()].filter((k) => !facing.has(k)));
    let path = house ? gardenWalk(map, boxes, sites) : null;
    if (house && !boxes.length) {
      // (a pair of doors at the sidewalk on a city of flats, and one on a house with no room for a stoop)
      path = (paired ? pairedEntrance : streetDoor)(
        chunk.detail,
        fronts,
        sites,
        i,
        section?.zE ?? wallH,
        pathFrom(paired ? 1.12 : 0.62),
      );
      if (path) {
        const { wall: w, at } = path.entrance;
        const x = w.p[0] + w.tx * at,
          y = w.p[1] + w.ty * at;
        if (paired) {
          counts.pairedEntrances++;
          pairedEntrances.push({ i, x, y, nx: w.nx, ny: w.ny });
        } else counts.streetDoors++;
        // (its wall, and any wall beside it in its plane, keep their windows clear of it)
        edges.forEach((e, k) => {
          const tx = (e.q[0] - e.p[0]) / e.l,
            ty = (e.q[1] - e.p[1]) / e.l;
          const along = (x - e.p[0]) * tx + (y - e.p[1]) * ty;
          if (doorOf.has(k) || !(ty * w.nx - tx * w.ny > 0.99)) return;
          if (Math.abs((x - e.p[0]) * ty - (y - e.p[1]) * tx) > 0.02) return;
          if (along + PAIR_CLEAR[0] - WINDOW_FRAME < e.l && along + PAIR_CLEAR[1] + WINDOW_FRAME > 0)
            doorOf.set(k, e.s0 + along + 2 * DOOR_STEP);
        });
        if (edges[w.index]) runOf(w.index, edges[w.index].s0 + at + 2 * DOOR_STEP);
      }
    }
    // the trim, the roof and what the house is built with
    const trim = house ? houseTrim(trimOf, i, boxes, wallCol) : { trim: WHITE, gutter: WHITE, front: null };
    const roofCol = color(look.roofs ?? ROOF_COLORS, i, 21, 0.12);
    const gable =
      house && pitched && !section.hip && chance(look.gables, i, 7)
        ? { finish: FACADE_STYLES.house.indexOf("shakes"), color: gableColor(look, i, style, wallCol) }
        : null;
    const band = house ? wallBand(look, form, i, style, wallH, wallCol) : null;
    const kit = house
      ? houseKit(chunk, i, { look, style, form, wallH, wallCol, roofCol, trim: trim.trim, gable, band, clear })
      : null;
    const near = house ? kit.near : [];
    if (form.row && look.stairs) {
      kit.plex = plexEntry(kit, boxes, frontDoors[0], paired ? path : null, pathFrom(0.5), sites);
      if (kit.plex?.levels)
        for (const [k, at] of doorOf) if (!aside.has(k)) doorOf.set(k, at + kit.plex.levels * BALCONY_STEP);
      if (kit.plex?.path) {
        // Two fronts facing into the same corner must not claim the same yard.
        sites.add(kit.ground.map(boxPolygon));
        counts.stairs++;
      }
    }
    // (the window spill lays its light by the same walls: userData.facadeWalls)
    const faces = facadeWalls(shape, doorOf, edges);
    const pave = (walk) => {
      counts.gardenWalks++;
      const { x, y, ux, uy, length, width } = walk;
      // A later flight around a corner must leave this entrance and its approach clear.
      if (look.stairs) {
        const hl = length / 2;
        sites.add([boxPolygon({ cx: x + ux * hl, cy: y + uy * hl, ux, uy, hl, hw: width / 2 })]);
      }
      const n = Math.ceil(length / 1.6);
      for (let p = 0; p < n; p++) {
        const mid = ((p + 0.5) * length) / n;
        const stone = new THREE.Color(0xc6bfb2).multiplyScalar(0.92 + hash01(i, p + 182) * 0.14);
        paths.rect(x + ux * mid, y + uy * mid, Math.atan2(uy, ux), length / n - 0.018, width, 0, stone, 1.5);
      }
    };
    if (path) pave(path);
    if (kit?.plex?.path) pave(kit.plex.path);
    // (a gable end has no eave over its wall)
    const slope = pitched ? (section.top - section.zE) / (r.hw + EAVE) : 0;
    const eaveOver = (k) => {
      if (!pitched) return top;
      const { p, q, l } = faces[k];
      return !section.hip && Math.abs((q[0] - p[0]) * r.uy - (q[1] - p[1]) * r.ux) > 0.7 * l ? null : section.zE;
    };
    const shops = house ? [] : shopAwnings(map, pts, i, h >= 3.5 ? commercial : null, shopRow ? r : null);
    const shopWalls = new Set(shops.map((a) => a.wall));
    const own = (k) => (house || shopWalls.has(k) ? OWN_FINISH : NO_SHOPS);
    walls(builder, pts, wallH, wallCol, house ? faces : null, eaveOver, band, own);
    if (band) for (const { p, q, l } of faces) if (l > 1.5) beltBoard(chunk.detail, p, q, band.z + 0.02, trim.trim);
    if (house) {
      const door = frontDoors[0];
      // (the bay of its wall nearest the door's, for a bay window over the porch)
      let bayAt = null;
      if (door?.on) {
        const e = edges[door.wall];
        const from = bayOrigin(e, 0) + BAY / 2 - door.at;
        bayAt = from - BAY * Math.round(from / BAY);
      }
      const gabled = pitched && !section.hip && door && Math.abs(door.box.ux * r.ux + door.box.uy * r.uy) > 0.7;
      const over =
        pitched && !gabled
          ? { eave: section.zE, slope, top: wallH, low: section.zE < 3.3 }
          : { eave: pitched ? null : top };
      const { bay } = houseFront(chunk, kit, over, boxes, frontDoors, edges, bayAt);
      if (bay) counts.bays++;
      if (form.row) counts.rows++;
      if (form.special) counts.specials++;
      if (pitched) {
        const flue = roofChimney(r, i, look);
        // (on the slopes the street sees: both from a gable end, else the front one and some at the back)
        if (chance(look.dormers, i, 8) && !form.special) {
          const facing = door ? Math.sign((door.box.cx - r.cx) * -r.uy + (door.box.cy - r.cy) * r.ux) || 1 : 0;
          const sun = section.hip ? 0 : solarSlope(r, i);
          const sides = [-1, 1].filter(
            (s) =>
              s !== sun && !(over.low && s === facing) && (!facing || gabled || s === facing || hash01(i, 9) < 0.3),
          );
          counts.dormers += dormers(kit, r, section, EAVE, sides, flue);
        }
        roofDetails(chunk, kit, r, wallH, section.top, flue, chimneys);
        gableTrim(kit, r, section, wallH);
      }
    }
    if (pitched) {
      pitchedRoof(chunk, builder, r, wallH, i, wallCol, roofCol, section, style, trim, edges, gable);
      if (!section.hip && solarSlope(r, i)) counts.solar++;
    } else {
      const roofZ = flatRoof(chunk, pts, top, i, wallCol);
      for (const u of shopRow ? [] : rooftopUnits(pts, i, h)) {
        if (u.part === "skylight") {
          // a curb with a pane on it, lit from below after dark in some
          chunk.detail.box(u.x, u.y, u.ux, u.uy, u.hl, u.hw, roofZ, roofZ + u.tall, METAL);
          const lit = hash01(`${i}:${counts.skylights}`, 1) < 0.6;
          (lit ? chunk.glow : chunk.detail).box(
            u.x,
            u.y,
            u.ux,
            u.uy,
            u.hl - 0.08,
            u.hw - 0.08,
            roofZ + u.tall,
            roofZ + u.tall + 0.06,
            SKYLIGHT,
          );
          counts.skylights++;
          continue;
        }
        const tint =
          u.part === "penthouse" ? wallCol.clone().multiplyScalar(0.9) : u.part === "vent" ? DARK_METAL : METAL;
        if (u.part === "plant") {
          // louvred screens round it, between a plain base and a capping
          const skin = wallCol.clone().multiplyScalar(0.72),
            box = (d, z0, z1, col) =>
              chunk.detail.box(u.x, u.y, u.ux, u.uy, u.hl + d, u.hw + d, roofZ + z0, roofZ + z1, col);
          box(0, 0, u.tall, skin);
          box(0.06, u.tall - 0.22, u.tall + 0.04, METAL);
          for (let z = 0.9; z < u.tall - 0.6; z += 0.7) box(0.04, z, z + 0.34, DARK_METAL);
          const [mx, my] = [u.x + u.ux * u.hl * 0.6, u.y + u.uy * u.hl * 0.6];
          chunk.detail.box(mx, my, u.ux, u.uy, 0.05, 0.05, roofZ + u.tall, roofZ + u.tall + 3.2, DARK_METAL);
          counts.rooftop++;
          continue;
        }
        chunk.detail.box(u.x, u.y, u.ux, u.uy, u.hl, u.hw, roofZ, roofZ + u.tall, tint);
        counts.rooftop++;
      }
      if (form.row) rowCornice(chunk, kit, pts, top, fronts);
      else if (fronts.length) {
        // (all round a simple outline, and on the street's side of a long one)
        const on = pts.length > 14 ? new Set(fronts.map((w) => w.index)) : null;
        cornice(chunk.detail, pts, top, "render", trim.trim, { depth: 0.12, tall: 0.07, on });
      }
      if (kind === "block") {
        cornice(chunk.detail, pts, top, style, wallCol.clone().lerp(WHITE, 0.35));
        const fabric = new THREE.Color(AWNING_COLORS[Math.floor(hash01(i, 82) * AWNING_COLORS.length)]);
        const striped = hash01(i, 83) < STRIPED_SHARE;
        shops.forEach((a, n) => {
          doors.push({ i, x: a.x, y: a.y, nx: a.nx, ny: a.ny, half: a.half, shop: true });
          if (a.sign !== undefined) {
            dressShop(chunk, paths, a, map, sites, awning);
            counts.shopfronts++;
            counts.awnings++;
          } else {
            // (each shop its own canvas, and some none)
            const own = `${i}:shop:${n}`;
            if (hash01(own, 84) < AWNING_SHARE) {
              awning(chunk.detail, a, n % 2 ? color(AWNING_COLORS, own, 85) : fabric, striped);
              counts.awnings++;
            }
            shopFront(chunk, near, a, i, n, { lang: look.signs });
          }
          counts.signs++;
        });
        const lobby = shops.length ? null : lobbyDoor(map, pts);
        if (lobby && (!commercial || clearShop(map, lobby, commercial))) {
          const { x, y, nx, ny } = lobby;
          lobbyFront(chunk, near, lobby, i, clear);
          doors.push({ i, x, y, nx, ny, half: 1.4 });
          counts.lobbies++;
        }
        const ledges = shopRow ? [] : balconies(map, pts, i, top, style);
        if (frontage === "masonry" && style === "brick") {
          counts.masonryWindows += masonryWindows(chunk.detail, streetWalls(map, pts), index, top, ledges);
        }
        for (const b of ledges) {
          balcony(chunk.detail, b);
          counts.balconies++;
        }
      }
      if (h >= BEACON_MIN_H) {
        // red aircraft-warning lamps on short masts at the roof's corners
        const rr = minRect(pts);
        if (rr) {
          chunk.beacon.use("aBeaconPhase", hash01(i, 141));
          for (const [a, b] of [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ]) {
            const x = rr.cx + rr.ux * a * (rr.hl - 0.5) - rr.uy * b * (rr.hw - 0.5),
              y = rr.cy + rr.uy * a * (rr.hl - 0.5) + rr.ux * b * (rr.hw - 0.5);
            if (!insideOrNear(pts, x, y, 0)) continue;
            chunk.detail.box(x, y, rr.ux, rr.uy, 0.04, 0.04, top, top + 0.9, DARK_METAL);
            chunk.beacon.box(x, y, rr.ux, rr.uy, 0.12, 0.12, top + 0.9, top + 1.12, BEACON);
            counts.beacons++;
          }
        }
      }
    }
    if (near.length) chunk.fronts.push({ x: cx, y: cy, draw: near });
    const drawn = boxes === shape.boxes && !kit?.ground.length ? shape : { ...shape, boxes: boxes.concat(kit.ground) };
    facadeWallsOf.set(drawn, faces);
    return drawn;
  };
  for (const [k, shape] of shapes.entries()) {
    shapes[k] = drawBuilding(shape);
    yield (k + 1) / shapes.length; // (how far it has got, for the loading page)
  }
  for (const market of markets) drawMarket(chunkAt(market.cx, market.cy), paths, market);

  const makeMaterial = {
    house: () => wallMaterial("house", trimColors, doorList, Object.keys(look.styles), look.stairs),
    block: () => wallMaterial("block"),
    roof: () => {
      if (look.cover === "metal") return metalRoof();
      const { normalMap, roughnessMap } = shingleSurface();
      return snowable(
        roofMoss(
          new THREE.MeshStandardMaterial({
            map: shingleTexture(),
            normalMap,
            roughnessMap,
            aoMap: roughnessMap,
            aoMapIntensity: 0.6,
            vertexColors: true,
            roughness: 0.92,
            side: THREE.DoubleSide,
          }),
        ),
        "roof",
      );
    },
    flat: () => {
      const { normalMap, roughnessMap } = flatRoofSurface();
      return snowable(
        roofPonding(
          new THREE.MeshStandardMaterial({
            map: flatRoofTexture(),
            normalMap,
            roughnessMap,
            aoMap: roughnessMap,
            aoMapIntensity: 0.5,
            vertexColors: true,
            roughness: 0.95,
          }),
        ),
        "roof",
      );
    },
    detail: () => facadeLit(snowable(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), "roof")),
    glow: () => glowMaterial(look.signs),
    // (glass: tilted and smooth, the panels shed the snow the shingles keep)
    solar: () =>
      snowable(
        new THREE.MeshStandardMaterial({ map: solarTexture(), roughness: 0.22, metalness: 0.35, envMapIntensity: 1.2 }),
        "glass",
      ),
    beacon: () => beaconMaterial(),
    hedge: () => {
      const material = new THREE.MeshStandardMaterial({ map: hedgeTexture(), vertexColors: true, roughness: 0.95 });
      // (clipped tops hold the snow as the ground does, and tufts of it sit among the leaves of the sides, too fine
      // to draw from far off)
      const tufts = "0.55 * snowNoise(vMapUv * 38.0) + 0.45 * snowNoise(vMapUv * 95.0)";
      material.defines.SNOW_CLING = `mix(0.6 * smoothstep(0.56, 0.78, ${tufts}), 0.14, smoothstep(0.3, 1.0, 38.0 * length(fwidth(vMapUv))))`;
      return facadeLit(snowable(material, "leaf", 1.8));
    },
  };
  const mats = {};
  const NO_SHADOW = new Set(["glow", "solar", "beacon"]);
  // (the facades keep the normals in floats: their shader works out the plane of a wall from them)
  const LAID_BY_NORMAL = new Set(["house", "block"]);
  // Corners own only their house walls and trim. Their chunk draws and releases the rest.
  for (const [cells, names] of [
    [chunks, Object.keys(makeMaterial)],
    [corners, ["house", "detail"]],
  ])
    for (const chunk of cells.values())
      for (const name of names) {
        const b = chunk[name];
        const geometry = b.empty
          ? null
          : b.toGeometry({ smallNormals: !LAID_BY_NORMAL.has(name), own: multiDrawAvailable() });
        b.release();
        if (!geometry) continue;
        mats[name] ??= makeMaterial[name]();
        const mesh = new THREE.Mesh(geometry, mats[name]);
        // (lamps, signs, beacons and the panels lying on a roof cast no shadow worth a shadow draw)
        mesh.castShadow = !NO_SHADOW.has(name);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
        yield;
      }
  for (const room of Object.values(rooms)) room.letGo(); // (the houses' drawing functions hold them too: near-trim.js)
  // Without multi-draw toGeometry copied every attribute out of its builder.
  if (slabs && !multiDrawAvailable()) {
    for (const slab of slabs) slab.transfer(0);
    slabs.clear();
  }
  if (!paths.empty) {
    const material = snowable(
      new THREE.MeshStandardMaterial({ map: concreteTexture(), roughness: 0.92, vertexColors: true }),
      "concrete",
    );
    const mesh = new THREE.Mesh(paths.toGeometry(), wetReflective(material, 0.35));
    paths.release();
    mesh.name = "Garden walks";
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(groundLayer(mesh, LAYER.sidewalk - 1));
  }
  group.userData.index = index;
  group.userData.shapes = shapes;
  group.userData.doors = doors;
  group.userData.pairedEntrances = pairedEntrances;
  // (home-lights.js lays the window spill by them, and lets them go)
  group.userData.facadeWalls = facadeWallsOf;
  group.userData.fringe = fringeObstacles(fringe.concat(row, markets));
  group.userData.counts = counts;
  group.userData.chimneys = chimneys;
  // (its own scenery, so that every mesh in here is a part of a building)
  group.userData.roofSnow = new RoofSnow([...chunks.values()].flatMap((chunk) => chunk.snow));
  group.userData.nearTrim = new NearTrim(
    [...chunks.values()].flatMap((chunk) => chunk.fronts),
    mats.detail ?? makeMaterial.detail(),
  );
  group.userData.look = lookName;
  group.userData.porchLamps = [...chunks.values()].flatMap((chunk) => chunk.porchLamps);
  return group;
}

// "Is this point inside or near a building?" for placing trees.
export class FootprintIndex {
  constructor(polys, cell = 25) {
    this.polys = [];
    this.bounds = []; // [x0, y0, x1, y1] of each
    this.cell = Number.isFinite(cell) && cell > 0 ? cell : 25;
    this.grid = new Map();
    this.add(polys);
  }

  add(polys) {
    for (const pts of polys) {
      const i = this.polys.push(pts) - 1;
      if (pts.length < 3 || pts.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) continue;
      const box = bounds(pts);
      this.bounds[i] = box;
      const [x0, y0, x1, y1] = box;
      for (let gx = Math.floor(x0 / this.cell); gx <= Math.floor(x1 / this.cell); gx++)
        for (let gy = Math.floor(y0 / this.cell); gy <= Math.floor(y1 / this.cell); gy++) {
          const k = `${gx},${gy}`;
          if (!this.grid.has(k)) this.grid.set(k, []);
          this.grid.get(k).push(i);
        }
    }
  }

  near(x, y, margin) {
    return this.some(x, y, margin, (pts) => insideOrNear(pts, x, y, margin));
  }

  // An edge can cross a long walk without covering a single corner.
  // If there is no edge crossing, test for a walk wholly inside the footprint.
  overlaps({ cx, cy, ux, uy, hl, hw }, except = null) {
    const box = { center: [cx, cy], heading: Math.atan2(uy, ux), halfLength: hl, halfWidth: hw };
    // buildingSites indexes a box by these same four corners, in this order.
    const skip = except && boxPolygon(except);
    return this.some(cx, cy, Math.hypot(hl, hw), (pts) => {
      if (skip && pts.length === 4 && pts.every(([x, y], i) => x === skip[i][0] && y === skip[i][1])) return false;
      return insideOrNear(pts, cx, cy, 0) || pts.some((p, i) => segmentHitsBox(p, pts[(i + 1) % pts.length], box));
    });
  }

  some(x, y, margin, matches) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(margin) || margin < 0) return false;
    const ix = Math.floor((x - margin) / this.cell),
      iy = Math.floor((y - margin) / this.cell),
      ax = Math.floor((x + margin) / this.cell),
      ay = Math.floor((y + margin) / this.cell);
    // (a footprint whose bounds are out of reach matches nothing; a hair over, for the rounding)
    const reach = margin + 1e-6;
    const inReach = (idx) => {
      const [x0, y0, x1, y1] = this.bounds[idx];
      return x > x0 - reach && x < x1 + reach && y > y0 - reach && y < y1 + reach;
    };
    // A very wide query is cheaper to check against occupied cells than to span empty tiles.
    const candidates = new Set();
    if (![ix, iy, ax, ay].every(Number.isSafeInteger) || (ax - ix + 1) * (ay - iy + 1) > this.grid.size) {
      for (const [key, indices] of this.grid) {
        const [gx, gy] = key.split(",").map(Number);
        if (ix <= gx && gx <= ax && iy <= gy && gy <= ay) for (const idx of indices) candidates.add(idx);
      }
      return [...candidates].some((idx) => inReach(idx) && matches(this.polys[idx]));
    }
    for (let i = ix; i <= ax; i++)
      for (let j = iy; j <= ay; j++) {
        for (const idx of this.grid.get(`${i},${j}`) ?? []) {
          if (candidates.has(idx)) continue;
          candidates.add(idx);
          if (inReach(idx) && matches(this.polys[idx])) return true;
        }
      }
    return false;
  }
}

function insideOrNear(pts, x, y, margin) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i],
      [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    if (!(margin > 0)) continue;
    const dx = xj - xi,
      dy = yj - yi,
      l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - xi) * dx + (y - yi) * dy) / l2)) : 0;
    if ((x - xi - dx * t) ** 2 + (y - yi - dy * t) ** 2 < margin ** 2) return true;
  }
  return inside;
}
