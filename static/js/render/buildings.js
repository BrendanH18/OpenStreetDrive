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
// Geometry is merged per ~180 m chunk so the camera and the shadow pass can skip what they cannot
// see; the styles share one atlas, so they add no draws.

import * as THREE from "three";
import { segmentHitsBox } from "../sim/crosswalk.js";
import { atOnce } from "../slices.js";
import { snowable } from "./weather.js";
import { wetReflective } from "./reflection.js";
import { IndexedGeoBuilder, hash01, planarUV } from "./geo.js";
import {
  COURSES,
  DETAIL_TILE,
  FACADE_STYLES,
  FACADE_TILE,
  casingWidth,
  facadeLayout,
  facadeRepeat,
  facadeTextures,
  headBoard,
  flatRoofSurface,
  flatRoofTexture,
  concreteTexture,
  facadeReliefMaterial,
  shingleSurface,
  shingleTexture,
  hedgeTexture,
  solarTexture,
} from "./textures.js";
import { masonryWindows, pairedEntrance } from "./frontage.js";
import { dressShop, drawMarket, shopSign, shopTexture } from "./storefronts.js";
import { buildingShapes, minRect } from "../map/building-scenery.js";
import { outskirtsOf } from "./surroundings.js";
import {
  streetHouses,
  clearShop,
  commercialFronts,
  gardenWalk,
  walkToSidewalk,
  buildingSites,
  reservedSites,
  fringeObstacles,
} from "./street-fronts.js";
import { RoofSnow } from "./roof-snow.js";
import { groundLayer, LAYER } from "./scene.js";
import { NIGHT_LIGHT_FRAGMENT, NIGHT_LIGHT_PARS, facadeLit, nightLights, withoutPointLights } from "./night-lights.js";
import { lighting } from "./atmosphere.js";

const CHUNK = 180;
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
const BRICK_COLORS = [0xa4553f, 0x8e4a3a, 0xb26a4e, 0x7a4636, 0x9c6a52, 0xb98a6a];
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

// Which facade style a building wears: mostly the plain one of its kind, with taller blocks more
// often glazed and low ones more often brick.
export function facadeStyle(kind, key, height = 0) {
  const r = hash01(key, 13);
  if (kind === "house") return r < 0.55 ? "siding" : r < 0.8 ? "shakes" : "stucco";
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
  render: Object.freeze({ recess: 0.18, sill: 0, head: 0, boards: 0 }),
  brick: Object.freeze({ recess: 0.2, sill: 0.06, head: 0.025, boards: 0 }),
  curtain: Object.freeze({ recess: 0, sill: 0, head: 0, boards: 0 }),
});
export const SHOP_RECESS = 0.12;
export const BOARD_PROUD = 0.022; // how far a corner board stands out of the siding
// A window whose glass would come closer than this to a corner of a house's wall is left out (the
// shader takes that bay from the pier, as on a gable): the part bay at the end of a wall whose bays are
// laid from its corners (bayMargin), so no corner cuts a window or crowds its board.
export const CORNER_CLEAR = 0.3;
// aWall's distance for a house wall's end that is no corner of the outline (the distance along the run
// to that end, and on a run with no corner at all its tile's start, come on top), and for a wall laid in
// world space (every wall of a block, a gable over no wall of the outline) WORLD_LAID.
export const NOT_A_CORNER = 1000;
export const WORLD_LAID = 10000;
// A corner of a house's outline: it turns there by more than CORNER_TURN between two walls at least
// CORNER_EDGE long. (A jog or a narrow bay, of which Ottawa's and Toronto's outlines have many, keeps the
// windows that run across it, as the texture lays them, and no board.)
export const CORNER_TURN = (25 * Math.PI) / 180;
export const CORNER_EDGE = 2;
// Where the outline runs straight on (it turns by less than STRAIGHT_TURN, as where a neighbour's
// footprint added a point), the walls either side are one run: it lays its bays from the run's corners
// and seeds its rooms by the run's plane, as one wall, so no window is cut at the split.
export const STRAIGHT_TURN = (3 * Math.PI) / 180;
// Where the shader stops tracing: metres of wall height per pixel.
export const RELIEF_PX = [0.035, 0.075];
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
// Where a house wall's window bays fall. Between two corners as many whole bays (BAY wide, at least one)
// as fit are centred on the wall, bayMargin from each corner, and a part bay beyond them has no window
// (the corner would cut it); from a single corner they start at it; a wall with none, and every block,
// runs the tile on in world space. BAY_BIAS keeps the step between one whole bay more or less away from
// round wall lengths, and the house's bayPhase (from its wear's step) says which bay of the tile comes
// first.
export const BAY = 3;
const BAY_BIAS = 0.013;
export const bayMargin = (span) => (span - BAY * Math.max(1, Math.floor((span + BAY_BIAS) / BAY))) / 2;
export const bayPhase = (key) => (wearStep(key) % 4) * BAY;
// Where a wall's bay boundaries fall along it (metres from its start, modulo BAY) as the facade shader
// lays them (facadeWallU): from its run's corners on a house wall (`edge`, wallEdges; the phase moves
// whole bays), or from its run's own start on a run with none, on the world's grid elsewhere (u0: the
// planar u of its start).
export function bayOrigin(edge, u0 = 0) {
  const half = NOT_A_CORNER / 2;
  const { l, s0, s1 } = edge ?? { s0: WORLD_LAID, s1: WORLD_LAID };
  const at =
    s0 < half && s1 < half
      ? bayMargin(s0 + l + s1) - s0
      : s0 < half
        ? -s0
        : s1 < half
          ? l + s1
          : s0 < WORLD_LAID / 2
            ? NOT_A_CORNER - s0
            : -u0;
  return ((at % BAY) + BAY) % BAY;
}

// A house's front door (map/building-scenery.js houseExterior: 1 m wide, from the porch deck at 0.62 m up
// to 2.7 m). On a wall of the outline the facade shader draws it: set DOOR.recess back in its opening, a
// casing DOOR.case wide in the house's trim round it and a stone threshold DOOR.sill deep under it. The
// porch lamp hangs LAMP_BESIDE.gap past its edge, toward the wall's end. A wall leaves out each window of
// its ground storey whose frame (WINDOW_FRAME round the glass) would come within DOOR_CLEAR of a door's
// centre (its casing, the lamp and a hand's width more): a door on it, one standing in front of it
// (DOOR_FRONT at most) and a paired entrance (frontage.js, PAIR_CLEAR).
export const DOOR = Object.freeze({ half: 0.5, foot: 0.62, top: 2.7, recess: 0.06, case: 0.1, sill: 0.05 });
export const LAMP_BESIDE = Object.freeze({ gap: 0.28, half: 0.07, cap: 0.09 });
export const WINDOW_FRAME = 0.15;
export const DOOR_CLEAR = Object.freeze([
  -(DOOR.half + DOOR.case + 0.05),
  DOOR.half + LAMP_BESIDE.gap + LAMP_BESIDE.cap + 0.05,
]);
export const PAIR_CLEAR = Object.freeze([-1.37, 1.37]);
export const DOOR_FRONT = 3;
// aDoor, a house wall's door: its centre along the wall (as aWall counts from the start; DOOR_SLACK
// before the start at most) for a door the shader draws, DOOR_STEP more for a door the wall only keeps
// its windows clear of (a box door standing on or in front of it, or one beside it in the same plane),
// twice that for a paired entrance, DOOR_NONE for none (FACADE_ROOMS facadeDoor).
export const DOOR_STEP = 5000;
export const DOOR_SLACK = 250;
export const DOOR_NONE = -10000;
// A house's door paint (one of the city's `doors`, else DOOR_COLORS) and the door itself: four raised
// panels, a glass lite over two panels, or three small lites over two tall panels. Both come from the
// trim and the wear step, which the shader reads from aFacade, so a box door and a drawn one agree.
export const DOOR_COLORS = Object.freeze([0x3f6e4e, 0x8e3229, 0x35557a, 0x9a6a3c]);
export const doorIndex = (key) => (trimIndex(key) + Math.floor(wearStep(key) / 4)) % DOOR_COLORS.length;
export const DOOR_STYLES = Object.freeze(["panels", "lite", "lites"]);
export const doorStyle = (key) => DOOR_STYLES[(Math.floor(wearStep(key) / 16) + trimIndex(key)) % DOOR_STYLES.length];
// (houseDetails: a porch lamp is on at night at about two houses in three)
export const porchLampLit = (key) => hash01(key, 130) < 0.68;
const sameDoor = (b) =>
  Math.abs(b.hw - DOOR.half) < 1e-6 && Math.abs(b.z0 - DOOR.foot) < 1e-6 && Math.abs(b.z1 - DOOR.top) < 1e-6;
// Where each front door of a house (its boxes) stands against its outline (`edges`, wallEdges): the
// wall it stands on (its face within 10 cm of the wall's, casing and all inside the wall: `on`, the
// shader draws it) or nearest in front of (within DOOR_FRONT, some of its width over the wall: the box
// is drawn), its centre along that wall, and every wall in that plane whose ground storey could reach
// its casing or its lamp (`clear`: each wall and the door's centre along it); where the door's centre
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
    const inside = best.at - DOOR.half - DOOR.case >= 0 && best.at + DOOR.half + DOOR.case <= best.l;
    const e = edges[best.wall],
      tx = (e.q[0] - e.p[0]) / e.l,
      ty = (e.q[1] - e.p[1]) / e.l;
    const plane = facing.filter((w) => Math.abs(w.gap - best.gap) < 0.02);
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
      on: best.gap < 0.1 && inside && sameDoor(b),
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
    return s === "brick" ? [2 * c, c, 3 * c, 0] : headBoard(s) ? [c + 0.03, c, c + headBoard(s), 0] : [0, 0, 0, 0];
  });
  const sills = styles.map((s) => [1.6 * casingWidth(s), 2.4 * casingWidth(s), casingWidth(s), 0]);
  const courses = styles.map((s) => [...(COURSES[s] ?? [0, 0]), 0, 0]);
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
//   aWall, the house's bay phase coming first; in world space on a wall with no corner and on a block);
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
        // tile starts with along a wall laid from its corners (bayPhase, from the wear's step)
        float facadeWear( float seed ) { return clamp( fract( seed * ${gf(TRIMS)} ) * 2.0 - 0.5, 0.0, 1.0 ); }
        float facadeBayFirst( float wear ) { return mod( floor( wear * 64.0 ), 4.0 ) * ${gf(BAY)}; }
        // where along the tile (m) a point of a wall lies, from its distances along its run to the run's
        // start and end corners (aWall: NOT_A_CORNER more from an end that is none; bayMargin between two),
        // on a run with no corner from its distance from the run's start (less NOT_A_CORNER: the tile's
        // start comes in it), and on a wall laid in world space (WORLD_LAID) from its planar u
        float facadeWallU( float fromStart, float toEnd, float bayFirst, float planarU ) {
          return fromStart < ${gf(NOT_A_CORNER / 2)}
            ? ( toEnd < ${gf(NOT_A_CORNER / 2)} ? fromStart - 0.5 * ( fromStart + toEnd - ${gf(BAY)} * max( 1.0, floor( ( fromStart + toEnd + ${BAY_BIAS} ) / ${gf(BAY)} ) ) ) : fromStart ) + bayFirst
            : toEnd < ${gf(NOT_A_CORNER / 2)} ? bayFirst - toEnd
            : fromStart < ${gf(WORLD_LAID / 2)} ? fromStart - ${gf(NOT_A_CORNER)} : planarU;
        }
        // aDoor: the kind of a wall's door (-1 none, 0 drawn on it, 1 a box in front of it or one beside it
        // in its plane, 2 a paired entrance) and its centre, as fromStart counts along the wall
        vec2 facadeDoor( float v ) {
          float kind = v < ${gf(DOOR_NONE / 2)} ? -1.0 : floor( ( v + ${gf(DOOR_SLACK)} ) / ${gf(DOOR_STEP)} );
          return vec2( kind, v - kind * ${gf(DOOR_STEP)} );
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
          float inUse = step( fract( roomSeed * 11.3 ), 0.42 );
          float onAt = fract( roomSeed * 17.9 ) * 0.7;
          // after 23:00 people go to bed one by one, until about one room in five is still lit
          float bedtime = fract( roomSeed * 31.7 ) * 0.8;
          inUse *= 1.0 - smoothstep( bedtime, bedtime + 0.05, late );
          // shop windows dim to a night light once the shop has closed
          float shopLit = shop * step( 0.12, night ) * ( 1.0 - 0.75 * closed );
          float lit = max( inUse * smoothstep( onAt, onAt + 0.08, night ), shopLit );
          float screen = step( 0.94, fract( roomSeed * 23.1 ) ) * ( 1.0 - shop );
          // warm incandescent and halogen in most rooms, a few cool LED ceilings
          float bulb = fract( roomSeed * 29.7 );
          vec3 lamp = bulb < 0.55 ? vec3( 1.0, 0.68, 0.36 ) : bulb < 0.86 ? vec3( 1.0, 0.83, 0.6 ) : vec3( 0.86, 0.9, 1.0 );
          vec3 tone = mix( lamp, vec3( 0.62, 0.74, 1.0 ), screen );
          tone *= 1.0 - screen * 0.35 * ( 0.5 + 0.5 * sin( time * ( 7.0 + 9.0 * roomSeed ) ) * sin( time * 3.1 + roomSeed * 40.0 ) );
          return vec4( tone, lit );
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
const DOOR_CUT = `
        // the wall's door (aDoor), and where along the wall from its centre this point lies
        vec2 door = facadeDoor( vDoor );
        float doorKind = door.x, doorX = fromStart - door.y;`;
const DOOR_DRAW = `
        // a door the shader draws (doorX: along the wall from its centre), as far out as the pixel's
        // footprint on the wall (half its breadth and height, doorPx) reaches its edge
        vec2 doorPx = 0.5 * max( vec2( uPerPx, zPerPx ), vec2( 1e-4 ) );
        if ( doorKind == 0.0 && traced < 0.5 && abs( doorX ) < 0.9 + doorPx.x && wallZ > ${gf(DOOR.foot - 0.1)} - doorPx.y && wallZ < ${gf(DOOR.top + 0.3)} + doorPx.y ) {
          vec2 dq = vec2( doorX, wallZ );
          vec4 opening = vec4( ${gf(-DOOR.half)}, ${gf(DOOR_LEAF_FOOT)}, ${gf(DOOR.half)}, ${gf(DOOR.top)} );
          vec4 casing = vec4( ${gf(-DOOR.half - DOOR.case)}, ${gf(DOOR.foot)}, ${gf(DOOR.half + DOOR.case)}, ${gf(DOOR.top + DOOR.case)} );
          vec4 cap = vec4( ${gf(-DOOR.half - DOOR.case - 0.035)}, ${gf(DOOR.top + DOOR.case)}, ${gf(DOOR.half + DOOR.case + 0.035)}, ${gf(DOOR.top + DOOR.case + 0.045)} );
          vec4 sill = vec4( ${gf(-DOOR.half - 0.06)}, ${gf(DOOR.foot)}, ${gf(DOOR.half + 0.06)}, ${gf(DOOR_LEAF_FOOT)} );
          const float capOut = 0.035, sillOut = ${gf(DOOR.sill)};
          float trimN = floor( facadeSeed * ${TRIMS.toFixed(1)} ), wearN = floor( houseWear * 64.0 );
          vec3 paint = uDoor[ int( mod( trimN + floor( wearN / 4.0 ), ${DOOR_COLORS.length.toFixed(1)} ) ) ];
          float style = mod( floor( wearN / 16.0 ) + trimN, ${DOOR_STYLES.length.toFixed(1)} );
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
                if ( glass > 0.5 ) leafN = vec3( 0.0, 0.0, 1.0 );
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
function wallMaterial(kind, trims = DEFAULT_TRIMS, doors = DOOR_COLORS) {
  const { map, mask, normalMap, detailMap, columns } = facadeTextures(kind);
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
        `#include <common>\nattribute float aFacade;\nattribute ${wallVec} aWall;\nvarying float vFacade;\nvarying ${wallVec} vWall;${doorAttr}`,
      )
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>\nvFacade = aFacade;\nvWall = aWall;${block ? "" : "\nvDoor = aDoor;"}`,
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
        ${facadeTables(kind)}
        // (set in main: 1 on a gable's plain piece and in a bay whose window a corner would cut, where
        // the window texture comes from the pier; and the facade coordinates' screen derivatives, taken
        // where every pixel of a quad runs the same code)
        float facadePlain = 0.0;
        vec2 facadeDx, facadeDy;
        // One style's column of the atlas at tile height v, repeating, with the derivatives of the
        // unwrapped coordinates so the mip level does not jump at the tile seams.
        vec4 facadeAt( sampler2D t, vec2 uv, float v, vec2 gx, vec2 gy, float column ) {
          vec2 k = vec2( ${(1 / columns).toFixed(6)}, 1.0 );
          return textureGrad( t, vec2( ( fract( uv.x ) + column ) * k.x, v ), gx * k, gy * k );
        }
        // The fine finish (detailMap) of a column at a point of the wall.
        vec4 facadeFineAt( vec2 uv, float column ) {
          return facadeAt( detailMap, uv * ${(FACADE_TILE / DETAIL_TILE).toFixed(3)}, uv.y * ${(FACADE_TILE / DETAIL_TILE).toFixed(3)}, facadeDx * ${(FACADE_TILE / DETAIL_TILE).toFixed(3)}, facadeDy * ${(FACADE_TILE / DETAIL_TILE).toFixed(3)}, column );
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
          return facadeAt( t, vec2( mix( uv.x, ${(GABLE_PIER / FACADE_TILE).toFixed(4)}, facadePlain ), uv.y ), facadeTileV( uv ), facadeDx * keep, facadeDy * keep, floor( vFacade ) );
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
        // aWall: the distances along the wall to its start and its end corner (a gable's plain piece
        // carries the first as -1 - d)
        float gablePlain = step( vWall.x, -0.5 );
        float fromStart = gablePlain > 0.5 ? -1.0 - vWall.x : vWall.x, toEnd = vWall.y;
        // the wall's own facade coordinates, its bays laid from its corners (bayMargin, bayPhase)
        float wallU = facadeWallU( fromStart, toEnd, facadeBayFirst( houseWear ), vMapUv.x * ${FACADE_TILE.toFixed(1)} );
        vec2 wallUv = vec2( wallU / ${FACADE_TILE.toFixed(1)}, vMapUv.y );
        vec2 tileM = vec2( fract( wallUv.x ), facadeTileV( wallUv ) ) * ${FACADE_TILE.toFixed(1)};
        ivec2 bay = ivec2( clamp( floor( tileM / 3.0 ), 0.0, 3.0 ) );
        vec4 win = FACADE_WINDOWS[ facadeStyle * 16 + bay.y * 4 + bay.x ];
        ${block ? "vec2 door = vec2( -1.0, 0.0 );" : DOOR_CUT}
        // (a window a corner of the wall would cut, or one by a door, shows plain wall)
        facadePlain = max( gablePlain, facadeCut( win, tileM.x, fromStart, toEnd, door, bay.y == 0 ) );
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
        float onFoot = 1.0 - step( footTop, wallZ );
        float corner = min( fromStart, toEnd );
        float cornerSign = fromStart < toEnd ? 1.0 : -1.0; // the way along u from the nearest corner into the wall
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
        vec4 facadeFine = facadeFineAt( wallUv, floor( vFacade ) );
        #ifdef USE_MAP
          diffuseColor *= facadeWall( map, fUv );
        #endif
        // a house's trim in its own colour (the atlas paints a wood house's casings white)
        diffuseColor.rgb = mix( diffuseColor.rgb, houseTrim * min( 1.0, diffuseColor.g / 0.96 ), facadeMask.a * wood );
        diffuseColor.rgb *= mix( 1.0, facadeFine.b * 2.0, facadeMask.r );
        // the butt of each course of siding or shakes shades the top of the course below it
        vec4 course = FACADE_COURSE[ facadeStyle ];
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
            : "float wallPlane = floor( vWall.z + 0.5 );"
        }
        vec2 roomCell = floor( fUv * 4.0 ), roomAt = fract( fUv * 4.0 );
        float roomSeed = facadeRoom( roomCell, wallPlane );
        vec3 roomColor = vec3( 0.0 );
        {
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
            if ( back ) roomColor = wallTone * ( 0.9 + 0.1 * step( 0.55, fract( hit.x * 1.7 + roomSeed ) ) );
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
        }
        diffuseColor.rgb = mix( diffuseColor.rgb, roomColor * 0.6, facadeMask.g * 0.4 );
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
          float goods = 0.1 + 0.3 * facadeHash( vec3( floor( roomAt.x * 7.0 ), roomSeed * 91.0, 3.0 ) );
          goods = facadeMask.b * ( 1.0 - smoothstep( goods - 0.02, goods + 0.02, roomAt.y ) ) * ( 1.0 - smoothstep( 0.06, 0.2, zPerPx ) );
          totalEmissiveRadiance += facadeMask.g * room.rgb * room.a * uNight * ( 0.08 + 0.92 * roomColor ) * ( 1.0 - 0.75 * goods )
            * ( 0.2 + mix( 1.05, 0.8, facadeMask.b ) / ( 1.0 + 7.0 * dot( fromLamp, fromLamp ) ) );
        }`,
      );
  };
  mat.customProgramCacheKey = () => `facade-atlas-v3-${kind}`;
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
        float mossHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
        float mossNoise( vec2 p ) {
          vec2 i = floor( p ), f = fract( p );
          f = f * f * ( 3.0 - 2.0 * f );
          return mix( mix( mossHash( i ), mossHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( mossHash( i + vec2( 0.0, 1.0 ) ), mossHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
        }`,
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
        float pondHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
        float pondNoise( vec2 p ) {
          vec2 i = floor( p ), f = fract( p );
          f = f * f * ( 3.0 - 2.0 * f );
          return mix( mix( pondHash( i ), pondHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( pondHash( i + vec2( 0.0, 1.0 ) ), pondHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
        }`,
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
function glowMaterial(retail) {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.45,
    map: retail ? shopTexture() : null,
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
      .replace("#include <common>", "#include <common>\nvarying vec3 vBeaconW;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvBeaconW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float beaconNight, beaconTime;\nvarying vec3 vBeaconW;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        {
          vec2 site = floor( vBeaconW.xz / 60.0 );
          float phase = fract( sin( dot( site, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
          float flash = smoothstep( 0.0, 0.08, fract( beaconTime * 0.5 + phase ) ) * ( 1.0 - smoothstep( 0.3, 0.42, fract( beaconTime * 0.5 + phase ) ) );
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

class Chunk {
  constructor(retail) {
    const facade = (house) => {
      const b = new IndexedGeoBuilder({
        colors: true,
        // (a house wall's aWall carries its run's plane too: wallEdges)
        attributes: house
          ? { aFacade: 1, aWall: [WORLD_LAID, WORLD_LAID, 0], aDoor: [DOOR_NONE] }
          : { aFacade: 1, aWall: [WORLD_LAID, WORLD_LAID] },
      });
      b.uvScale = 1 / FACADE_TILE;
      return b;
    };
    this.house = facade(true);
    this.block = facade(false);
    this.roof = new IndexedGeoBuilder({ colors: true });
    this.roof.uvScale = 1 / SHINGLE_TILE;
    this.flat = new IndexedGeoBuilder({ colors: true });
    // Untextured trim, porch lights and beacons use vertex colour and world position.
    const solid = () => new IndexedGeoBuilder({ colors: true, uvs: false });
    this.detail = Object.assign(solid(), { thin: FINE_M });
    this.hedge = new IndexedGeoBuilder({ colors: true });
    this.hedge.uvScale = 1 / 3;
    this.glow = new IndexedGeoBuilder({ colors: true, uvs: retail });
    this.glow.uvScale = 0; // white corner of the shop atlas for all unlettered lights
    this.solar = new IndexedGeoBuilder();
    this.beacon = solid();
    this.snow = []; // what carries a depth of snow in winter (roof-snow.js)
  }
}

const DOOR_PAINT = DOOR_COLORS.map((c) => new THREE.Color(c));
const WHITE = new THREE.Color(0xf4f2ec),
  DECK = new THREE.Color(0x7d746a),
  BRICK = new THREE.Color(0x8a4c3c),
  STEP = new THREE.Color(0xa9a59c);
const HEDGE = [0x6f9a50, 0x7fa85a, 0x648c48];
const CAP_STONE = new THREE.Color(0x9c978d),
  FLUE = new THREE.Color(0x8a4a32),
  PORCH_LAMP = new THREE.Color(0xffd28c),
  LAMP_OFF = new THREE.Color(0xcfc9b8),
  BEACON = new THREE.Color(0xff2a1a);
export const ANTENNA_SHARE = 0.12;
const ANTENNA = new THREE.Color(0x8a8f94),
  LOBBY = new THREE.Color(0xf6ead2),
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

// The details of a house with a street in front: porch, chimney, hedge.
// `doors` (houseDoors): a door the facade shader draws (`on`) has no box; a box door takes a colour of
// `doorColors`.
function houseDetails(chunk, r, wallH, roofTop, key, roofCol, boxes, chimneys, doors = [], doorColors = null) {
  if (chunk && hash01(key, 41) < 0.45) {
    // a chimney up through the roof near one gable end
    const end = hash01(key, 42) < 0.5 ? -1 : 1;
    const a = end * Math.max(0, r.hl - 0.9),
      c = r.hw * 0.35 * (hash01(key, 43) < 0.5 ? -1 : 1);
    chunk.detail.box(
      r.cx + r.ux * a - r.uy * c,
      r.cy + r.uy * a + r.ux * c,
      r.ux,
      r.uy,
      0.35,
      0.3,
      wallH - 0.5,
      roofTop + 0.7,
      BRICK,
    );
    // its concrete cap and a clay flue pot
    const cx = r.cx + r.ux * a - r.uy * c,
      cy = r.cy + r.uy * a + r.ux * c;
    chunk.detail.box(cx, cy, r.ux, r.uy, 0.41, 0.36, roofTop + 0.7, roofTop + 0.78, CAP_STONE);
    chunk.detail.box(cx, cy, r.ux, r.uy, 0.1, 0.1, roofTop + 0.78, roofTop + 1.02, FLUE);
    chunk.snow.push({ key, slab: { cx, cy, ux: r.ux, uy: r.uy, hl: 0.41, hw: 0.36, z: roofTop + 0.78 }, deep: 0.1 });
    chimneys?.push([cx, cy, roofTop + 1.02]);
  }
  if (chunk && hash01(key, 150) < ANTENNA_SHARE) {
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
  for (const box of boxes) {
    const { part, cx, cy, ux, uy, hl, hw, z0, z1 } = box;
    if (part === "hedge") {
      clippedHedge(chunk.hedge, box, key, new THREE.Color(HEDGE[Math.floor(hash01(key, 48) * HEDGE.length)]));
      continue;
    }
    const materialColor =
      part === "porch"
        ? DECK
        : part === "porch_step"
          ? STEP
          : part === "porch_roof"
            ? roofCol
            : part === "door"
              ? (doorColors ?? DOOR_PAINT)[doorIndex(key) % (doorColors ?? DOOR_PAINT).length]
              : WHITE;
    const front = part === "door" ? doors.find((d) => d.box === box) : null;
    const drawn = front?.on ? front : null;
    if (!drawn) chunk.detail.box(cx, cy, ux, uy, hl, hw, z0, z1, materialColor);
    if (part === "porch_roof") chunk.snow.push({ key, slab: { cx, cy, ux, uy, hl, hw, z: z1 } });
    if (part === "door" && chunk.glow) {
      // a porch lamp beside the door, toward the wall's end, on at night at about two houses in three
      const tx = -uy,
        ty = ux;
      const { gap, half, cap } = LAMP_BESIDE;
      const lx = cx + tx * (hw + gap) + ux * 0.09,
        ly = cy + ty * (hw + gap) + uy * 0.09;
      const lit = porchLampLit(key);
      // (home-lights.js lights the wall's face round the door, as far as it runs (houseDoors: face and
      // span) and no higher than the wall, and the door: the facade shader draws it in the wall, or its
      // box stands before it)
      if (lit)
        (chunk.porchLamps ??= []).push({
          x: lx,
          y: ly,
          z: z1 - 0.42,
          door: box,
          wall: front?.face,
          span: front?.span,
          drawn: !!drawn,
          top: wallH,
          boxes,
        });
      (lit ? chunk.glow : chunk.detail).box(
        lx,
        ly,
        ux,
        uy,
        half,
        half,
        z1 - 0.55,
        z1 - 0.3,
        lit ? PORCH_LAMP : LAMP_OFF,
      );
      chunk.detail.box(lx, ly, ux, uy, cap, cap, z1 - 0.3, z1 - 0.26, DARK_METAL);
    }
  }
}

// A footprint's walls. On a house each wall carries (aWall) its distance along itself to its start and
// its end where they are corners (cornerTurns; NOT_A_CORNER where not): the facade shader draws a corner
// board there and leaves out a window the corner would cut.
export function cornerTurns(pts) {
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
    return lu >= CORNER_EDGE && lv >= CORNER_EDGE && (ux * vx + uy * vy) / (lu * lv) < Math.cos(CORNER_TURN);
  });
}
// The vertices of an outline where it runs straight on (it turns by less than STRAIGHT_TURN).
export function straightOn(pts) {
  const n = pts.length,
    cos = Math.cos(STRAIGHT_TURN);
  return pts.map((p, k) => {
    const a = pts[(k + n - 1) % n],
      c = pts[(k + 1) % n];
    const ux = p[0] - a[0],
      uy = p[1] - a[1],
      vx = c[0] - p[0],
      vy = c[1] - p[1];
    const lu = Math.hypot(ux, uy),
      lv = Math.hypot(vx, vy);
    return lu > 0 && lv > 0 && (ux * vx + uy * vy) / (lu * lv) > cos;
  });
}
// The plane of a wall through p with outward normal n, in whole half metres: the third coordinate of
// the seed of the rooms behind its windows (FACADE_ROOMS facadeRoom).
export const wallPlane = (p, nx, ny) => Math.floor((p[0] * nx + p[1] * ny) * 2 + 0.5);
// A house's walls, { p, q, l, s0, s1, plane, run }. The walls between two vertices where the outline runs
// straight on (straightOn) are one run, { p, q, l, s0, s1, plane }, from its first wall's start to its last
// wall's end. A wall's s0 is its start's distance along the run from the run's start where that is a
// corner (cornerTurns), and s1 its end's from the run's end where that is one; NOT_A_CORNER more where
// it is not, and on a run with neither the tile's start along its first wall's planar u (mod
// FACADE_TILE) more in s0 as well. Its plane (wallPlane) is the run's, through its start along the
// normal of the line from its start to its end. (For aWall, the gable ends' gableWall and the doors'
// houseDoors.)
export function wallEdges(pts) {
  const n = pts.length;
  const turns = cornerTurns(pts);
  let straight = straightOn(pts);
  // (an outline that runs straight on everywhere, a polygon of a round building, has no run's start)
  if (straight.every(Boolean)) straight = straight.map(() => false);
  const edges = pts.map((p, i) => {
    const q = pts[(i + 1) % n];
    return { p, q, l: Math.hypot(q[0] - p[0], q[1] - p[1]), s0: 0, s1: 0, plane: 0, run: null };
  });
  const first = straight.indexOf(false);
  for (let k = 0; k < n; ) {
    const from = (first + k) % n;
    let to = from;
    while (straight[(to + 1) % n] && to !== (from + n - 1) % n) to = (to + 1) % n;
    const count = ((to - from + n) % n) + 1;
    k += count;
    let length = 0;
    for (let j = 0; j < count; j++) length += edges[(from + j) % n].l;
    const p = pts[from],
      q = pts[(to + 1) % n];
    const chord = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const plane = wallPlane(p, (q[1] - p[1]) / chord, -(q[0] - p[0]) / chord);
    const start = turns[from],
      end = turns[(to + 1) % n];
    // (a run with no corner starts its tile where its first wall's planar u puts it, as on main)
    const e0 = edges[from];
    const u0 = e0.l > 0 ? (p[0] * (e0.q[0] - p[0]) + p[1] * (e0.q[1] - p[1])) / e0.l : 0;
    const tile = start || end ? 0 : ((u0 % FACADE_TILE) + FACADE_TILE) % FACADE_TILE;
    const run = { p, q, l: length, s0: start ? 0 : NOT_A_CORNER + tile, s1: end ? 0 : NOT_A_CORNER, plane };
    // (each wall's distance to the run's end summed from that end, so the last wall's is the run's own)
    let along = 0,
      after = 0;
    for (let j = count - 1; j >= 0; j--) {
      const e = edges[(from + j) % n];
      e.s1 = run.s1 + after;
      after += e.l;
    }
    for (let j = 0; j < count; j++) {
      const e = edges[(from + j) % n];
      e.s0 = run.s0 + along;
      e.plane = plane;
      e.run = run;
      along += e.l;
    }
  }
  return edges;
}
// A building's walls as the facade shader lays their windows, { p, q, l, s0, s1, plane, door }: each wall
// of its outline, its distances along its run to the run's corners and its plane (aWall: wallEdges on a
// house; a block's are laid in world space, WORLD_LAID) and its door (aDoor, from `doors`: a wall's index
// to it). The walls carry them (walls) and the window spill lays its light by them (home-lights.js), so
// both put the same windows in the same places. (`edges`: the house's wallEdges, if already at hand.)
export function facadeWalls({ pts, kind }, doors = null, edges = null) {
  if (kind !== "house")
    return pts.map((p, i) => {
      const q = pts[(i + 1) % pts.length];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const plane = l > 0 ? wallPlane(p, (q[1] - p[1]) / l, -(q[0] - p[0]) / l) : 0;
      return { p, q, l, s0: WORLD_LAID, s1: WORLD_LAID, plane, door: DOOR_NONE };
    });
  return (edges ?? wallEdges(pts)).map(({ p, q, l, s0, s1, plane }, k) => ({
    p,
    q,
    l,
    s0,
    s1,
    plane,
    door: doors?.get(k) ?? DOOR_NONE,
  }));
}
// A building's aFacade: its style's column (FACADE_STYLES) and its seed (facadeSeed).
export const facadeCode = (kind, style, key) => FACADE_STYLES[kind].indexOf(style) + facadeSeed(key);
// On a house `faces` (facadeWalls) gives each wall its aWall (its distances along its run and its plane)
// and its aDoor.
function walls(b, pts, h, col, faces = null) {
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i],
      q = pts[(i + 1) % pts.length];
    let extras = null;
    if (faces) {
      const { l, s0, s1, plane, door } = faces[i];
      const atP = { aWall: [s0, l + s1, plane], aDoor: door },
        atQ = { aWall: [l + s0, s1, plane], aDoor: door };
      extras = [atP, atQ, atQ, atP];
    }
    b.quad([p[0], p[1], 0], [q[0], q[1], 0], [q[0], q[1], h], [p[0], p[1], h], null, col, null, extras);
  }
}

// The run of walls of a house's outline (wallEdges) under the end `s` of its roof rectangle r, if one
// stands in that end's plane along the whole foot of the gable (from c - hw to c + hw in the face's u):
// where it runs in that u, its corner distances and its plane, so the gable's bays fall and its rooms are
// seeded as on it. Null where none does.
export function gableWall(edges, r, s) {
  const nx = s * r.ux,
    ny = s * r.uy;
  const plane = s * (r.cx * r.ux + r.cy * r.uy) + r.hl;
  const c = s * (r.cy * r.ux - r.cx * r.uy);
  const inPlane = (p) => Math.abs(p[0] * nx + p[1] * ny - plane) <= 0.05;
  const runs = new Set();
  for (const { p, q, l, run } of edges ?? []) {
    if (!(l > 0.5) || ((q[1] - p[1]) * nx - (q[0] - p[0]) * ny) / l < 0.995) continue;
    if (!inPlane(p) || !inPlane(q)) continue;
    const { p: a, l: length, s0, s1 } = run ?? { p, l, s0: NOT_A_CORNER, s1: NOT_A_CORNER };
    if (run && runs.has(run)) continue;
    runs.add(run);
    // (every wall of the run in the plane: a run bends by no more than STRAIGHT_TURN at each point)
    if (run && !edges.every((e) => e.run !== run || (inPlane(e.p) && inPlane(e.q)))) continue;
    const xp = -a[0] * ny + a[1] * nx,
      xq = xp + length;
    if (xp <= c - r.hw + 0.05 && xq >= c + r.hw - 0.05) return { xp, xq, s0, s1, l: length, plane: run?.plane };
  }
  return null;
}
// Where the tile starts in a gable face's u (gablePieces' origin) when its bays fall as on `wall`
// (gableWall), as the facade shader lays them: from its run's corners (bayMargin, bayPhase), from its
// run's start on a run with none, or in world space.
export function gableOrigin(wall, key) {
  if (!wall) return 0;
  const phase = bayPhase(key);
  if (wall.s0 === 0 && wall.s1 === 0) return wall.xp + bayMargin(wall.l) - phase;
  if (wall.s0 === 0) return wall.xp - phase;
  if (wall.s1 === 0) return wall.xq - phase;
  if (wall.s0 < WORLD_LAID / 2) return wall.xp - (wall.s0 - NOT_A_CORNER);
  return 0;
}

// A house's trim (its window casings, corner boards, soffit and fascia, in the colour the facade
// shader gives it: uTrim[trimIndex]) and its gutters: white, aluminium, bronze or black, white more
// often on a house trimmed white. `front`: its front door, if it has one.
export const GUTTER_COLORS = Object.freeze([0xf0efea, 0xb9bcbd, 0x4a3a2e, 0x232323]);
const GUTTERS = GUTTER_COLORS.map((c) => new THREE.Color(c));
function houseTrim(trimOf, key, boxes) {
  const trim = trimOf[trimIndex(key) % trimOf.length];
  const g = hash01(key, 35),
    light = trim.r + trim.g + trim.b > 1.5;
  const gutter = light && g < 0.5 ? trim : GUTTERS[Math.floor(hash01(key, 36) * GUTTERS.length)];
  const door = boxes?.find((b) => b.part === "door");
  return { trim, gutter, front: door ? [door.cx, door.cy] : null };
}

// Under a pitched roof's overhang: a soffit board from the wall out to the eave, and along the eave a
// fascia board with a gutter hung on it (its dark trough on top); a downspout comes down from the gutter
// at one corner of a long side (by the front door where there is one), bends back to the wall and runs
// down it to a kick-out at the foot. Colours: `trim` for the soffit and fascia, `gutter` for the rest.
export const GUTTER = { out: 0.11, foot: 0.1, top: 0.03 }; // its depth out of the fascia, and its foot and top about the eave
export const DOWNSPOUT = { at: 0.12, half: 0.04, off: 0.02, deep: 0.06, bend: 0.45, kick: 0.3 };
function eaves(detail, r, zE, hip, key, trim, gutter, front = null) {
  const P = (u, v, z) => [r.cx + u * r.ux - v * r.uy, r.cy + u * r.uy + v * r.ux, z];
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
  const A = (t, d, z) => P(t, s * d, z);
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
    detail.quad(A(t0 - w, ...hi0), A(t0 + w, ...hi0), A(t0 + w, ...hi1), A(t0 - w, ...hi1), null, gutter, face);
    for (const side of [-1, 1]) {
      const t = t0 + side * w;
      detail.quad(A(t, ...lo0), A(t, ...hi0), A(t, ...hi1), A(t, ...lo1), null, gutter, [side * r.ux, side * r.uy, 0]);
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
function roofTrim(detail, r, section, top, trim, roofCol) {
  const { hip, zE } = section;
  const P = (u, v, z) => [r.cx + u * r.ux - v * r.uy, r.cy + u * r.uy + v * r.ux, z];
  const run = r.hw + EAVE,
    slope = (top - zE) / run;
  const fine = detail.fine;
  detail.fine = true;
  if (!hip)
    for (const e of [-1, 1]) {
      const u = e * (r.hl + EAVE),
        face = [e * r.ux, e * r.uy, 0];
      for (const v of [-run, run])
        detail.quad(P(u, v, zE), P(u, 0, top), P(u, 0, top - RAKE), P(u, v, zE - RAKE), null, trim, face);
    }
  const ridge = hip ? Math.max(0, r.hl - r.hw) : r.hl + EAVE;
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

// Does a horizontal band of trim from z0 to z1 cross a window row of this style?
export function crossesWindow(kind, style, z0, z1) {
  return drawnRows(kind, style, z0, z1).some(([lo, hi]) => z0 < hi - 1e-6 && z1 > lo + 1e-6);
}

// The nearest wall top to `top` (and not below `min`) whose trim, hanging `depth` below it (the
// cornice, or the fascia and soffit of a pitched roof's eave), sits in the plain wall between two
// window rows: trim never crosses an opening and no window is cut off by the roof. Ties go up.
export function clearWallTop(kind, style, top, depth, min = 0) {
  if (!crossesWindow(kind, style, top - depth, top)) return top;
  let best = null;
  for (const [lo, hi] of drawnRows(kind, style, top - 6, top + 6))
    for (const z of [hi + depth, lo]) {
      if (z < min || crossesWindow(kind, style, z - depth, z)) continue;
      const d = Math.abs(z - top);
      if (best === null || d < Math.abs(best - top) - 1e-9 || (Math.abs(d - Math.abs(best - top)) <= 1e-9 && z > best))
        best = z;
    }
  return best ?? top;
}

// How far each kind of roof's trim hangs below the top of the walls: a pitched roof's fascia
// (zE - 0.16) under its soffit, a block's cornice, or the cap of a house's flat roof.
export const EAVE_FASCIA = 0.16;
export function trimDepth(pitched, kind, style, section = null, wallH = 0) {
  if (pitched) return wallH - section.zE + EAVE_FASCIA + 0.02;
  if (kind === "block") return corniceTall(style) + 0.02;
  return 0.08;
}

// The height of a building's walls as drawn, and for a pitched roof its section: the mapped
// height, moved by at most one window row so the roof's trim stays in the plain wall between rows.
export function wallTop({ h, kind, r, pitched, i }, style = facadeStyle(kind, i, h)) {
  if (pitched) {
    const first = Math.max(2.8, h - Math.min(4.2, r.hw * 0.7));
    const depth = trimDepth(true, kind, style, roofSection(r.hw, first, i), first);
    const wallH = clearWallTop(kind, style, first, depth, 2.8);
    return { wallH, section: roofSection(r.hw, wallH, i), depth };
  }
  const depth = trimDepth(false, kind, style);
  return { wallH: clearWallTop(kind, style, h, depth, Math.min(h, 2.8)), section: null, depth };
}

// The entry and the roof must agree on the height of the soffit.
export function roofSection(hw, wallH, key) {
  const hip = hash01(key, 5) < 0.4;
  const rise = hip ? Math.min(3.4, Math.max(1.3, hw * 0.62)) : Math.min(4.2, Math.max(1.5, hw * 0.78));
  return { hip, top: wallH + rise, zE: wallH - EAVE * (rise / hw) };
}

// A gable end cut into convex pieces so the roof's slope never cuts off a window of the facade
// texture: a window row the slope would cross keeps the windows that fit whole under it, and the
// rest of that row shows plain wall: its vertices carry a negative aWall, and the facade shader takes their
// window texture from the pier at GABLE_PIER (no glass, so nothing lights up at night) while the
// finish, normals and weathering keep the wall's own coordinates. In the face's coordinates, x is the texture's u in metres and z the height: the foot runs
// from c - hw to c + hw at wallH, the apex is (c, top); the tile starts at x = origin (a house lays the
// bays of its gable as on the wall under it: gableOrigin). Returns [{ pts: [[x, z], ...], plain }].
export const GABLE_PIER = 6; // metres into the tile: the pier between the second and third bays
export const GABLE_CLEAR = 0.05; // a kept window's frame stays this far inside the roof's edge
const SILL_DIRT = 0.9; // the facade shader streaks dirt down to 0.85 m under each window's glass
export function gablePieces(kind, style, c, hw, wallH, top, origin = 0) {
  const whole = [
    [c - hw, wallH],
    [c + hw, wallH],
    [c, top],
  ];
  const rise = top - wallH;
  if (!(rise > 0 && hw > 0)) return [{ pts: whole, plain: false }];
  const half = (z) => hw * Math.max(0, 1 - (z - wallH) / rise);
  const fits = (x0, x1, z) => z <= top && x0 >= c - half(z) + GABLE_CLEAR && x1 <= c + half(z) - GABLE_CLEAR;
  // each opening as the texture paints it (textures.js facadeTile): the frame round the glass, on
  // brick a lintel over it, on wood a head board over the casing, and the wider sill under it
  const frame = casingWidth(style),
    board = headBoard(style),
    head = style === "brick" ? 3 * frame : frame + board,
    jamb = style === "brick" ? 2 * frame : board ? frame + 0.03 : frame,
    sill = 1.6 * frame;
  const floors = new Map();
  for (const w of facadeLayout(kind, style)) {
    const row = floors.get(w.floor) ?? { lo: Infinity, hi: -Infinity, windows: [] };
    row.lo = Math.min(row.lo, w.y - SILL_DIRT);
    row.hi = Math.max(row.hi, w.y + w.h + head);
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
          if (fits(x - jamb, x + w.w + jamb, y + w.h + head) && fits(x - sill, x + w.w + sill, y - frame)) {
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
    let area = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x0, z0] = pts[i],
        [x1, z1] = pts[(i + 1) % pts.length];
      area += x0 * z1 - x1 * z0;
    }
    if (Math.abs(area) > 1e-6) pieces.push({ pts, plain });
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

function pitchedRoof(chunk, wallsB, r, wallH, key, wallCol, roofCol, section, kind, style, trim, edges = null) {
  const { hw, hl } = r;
  const { hip, top, zE } = section;
  const P = (u, v, z) => [r.cx + u * r.ux - v * r.uy, r.cy + u * r.uy + v * r.ux, z];
  const up = [0, 0, 1];
  const A = P(-hl - EAVE, -hw - EAVE, zE),
    B = P(hl + EAVE, -hw - EAVE, zE);
  const C = P(hl + EAVE, hw + EAVE, zE),
    D = P(-hl - EAVE, hw + EAVE, zE);
  if (hip) {
    const rl = Math.max(0, hl - hw);
    const R1 = P(-rl, 0, top),
      R2 = P(rl, 0, top);
    chunk.roof.quad(A, B, R2, R1, null, roofCol, up);
    chunk.roof.quad(C, D, R1, R2, null, roofCol, up);
    chunk.roof.tri(B, C, R2, null, roofCol, up);
    chunk.roof.tri(D, A, R1, null, roofCol, up);
  } else {
    const R1 = P(-hl - EAVE, 0, top),
      R2 = P(hl + EAVE, 0, top);
    chunk.roof.quad(A, B, R2, R1, null, roofCol, up);
    chunk.roof.quad(C, D, R1, R2, null, roofCol, up);
    // gable ends, in the wall material, with no window cut off by the slope (gablePieces). The
    // face's planar u is s * (c0 + v) metres, so a piece's x maps back to v = s * x - c0. Over a run of
    // walls of the house's outline (gableWall) a gable carries that run's corner distances and plane
    // (aWall), so the shader lays its bays and seeds its rooms as on the wall under it; elsewhere, and
    // on a block, they run on in world space (a house's gable with the plane of its own face).
    const c0 = r.cy * r.ux - r.cx * r.uy;
    const house = kind === "house";
    for (const s of [-1, 1]) {
      const out = [s * r.ux, s * r.uy, 0];
      const under = house ? gableWall(edges, r, s) : null;
      const plane = under?.plane ?? wallPlane(P(s * hl, 0, 0), out[0], out[1]);
      for (const { pts, plain } of gablePieces(kind, style, s * c0, hw, wallH, top, gableOrigin(under, key))) {
        const at = pts.map(([x, z]) => P(s * hl, s * x - c0, z));
        // (a plain piece keeps the wall's own texture coordinates; aWall's negative start moves only
        // its window texture to the pier, in the shader)
        const wallAt = ([x]) => {
          const from = under ? x - under.xp + under.s0 : WORLD_LAID,
            to = under ? under.xq - x + under.s1 : WORLD_LAID;
          const wall = [plain ? -1 - Math.max(0, from) : from, to];
          return { aWall: house ? [...wall, plane] : wall };
        };
        const flags = house || plain ? pts.map(wallAt) : null;
        for (let j = 1; j + 1 < at.length; j++)
          wallsB.tri(at[0], at[j], at[j + 1], null, wallCol, out, flags && [flags[0], flags[j], flags[j + 1]]);
      }
    }
    if (chunk.solar) solarPanels(chunk.solar, r, zE, top, key, P);
  }
  roofTrim(chunk.detail, r, section, top, trim.trim, roofCol);
  chunk.snow.push({ key, r, hip, top, zE, eave: EAVE, gutter: GUTTER.out + 0.03 });
  eaves(chunk.detail, r, zE, hip, key, trim.trim, trim.gutter, trim.front);
  return top;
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
// What stands on a flat roof: on larger roofs a stair penthouse, then one to three air handlers
// and a few vent stacks, each kept clear of the parapet and inside the footprint.
export function rooftopUnits(pts, key, height) {
  const r = minRect(pts);
  if (!r || r.hl < 3 || r.hw < 2.5 || height < 5) return [];
  const units = [];
  const fits = (u, v, hl, hw) =>
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].every(([a, b]) => {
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
  if (r.area > 260 && height > 9) place("penthouse", 61, 1.6, 1.3, 2.6);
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
function cornice(detail, pts, h, style, trim) {
  const depth = style === "curtain" ? 0.08 : 0.24,
    tall = corniceTall(style);
  const z0 = h - tall,
    z1 = h + 0.04;
  for (let k = 0; k < pts.length; k++) {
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
  for (const { p, tx, ty, nx, ny, l, u0, streetClass } of streetWalls(map, pts)) {
    if (row && nx * row.ux + ny * row.uy < 0.99) continue;
    const named = retail && (streetClass === "primary" || streetClass === "secondary");
    for (let c = Math.ceil((u0 + 1.4 - 1.5) / 3) * 3 + 1.5; c + 1.4 <= u0 + l; ) {
      const last = Math.floor((u0 + l - (c + 1.4)) / 3);
      const extra = named ? Math.min(last, hash01(key, 300 + out.length) < 0.5 ? 1 : 2) : 0;
      const s = c - u0 + extra * 1.5;
      const a = { x: p[0] + tx * s, y: p[1] + ty * s, ux: tx, uy: ty, nx, ny, half: 1.35 + extra * 1.5 };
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
  const pick = (salt, weights) => {
    let r = hash01(key, salt) * weights.reduce((a, [, w]) => a + w, 0);
    for (const [value, w] of weights) if ((r -= w) < 0) return value;
    return weights[weights.length - 1][0];
  };
  const pattern = pick(111, [
    [0, 0.2],
    [1, 0.35],
    [2, 0.2],
    [3, 0.13],
    [4, 0.12],
  ]);
  const stacks = STACK_PATTERNS[pattern];
  const type = pick(112, [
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
      : pick(115, [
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
function balcony(detail, b, style) {
  const { x, y, ux, uy, nx, ny, z } = b;
  const type = b.type ?? "projecting",
    front = b.front ?? (style === "curtain" ? "glass" : "steel");
  const { half } = BALCONY;
  const depth = BALCONY_DEPTH[type];
  const at = (s, d) => [x + ux * s + nx * d, y + uy * s + ny * d];
  if (type === "juliet") {
    // a glazing rail across the lower part of the window, just off the wall
    balconyFront(detail, at, { ...b, front }, depth, false);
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
    balconyFront(detail, at, { ...b, front }, depth - 0.03, false);
    return;
  }
  balconyFront(detail, at, { ...b, front }, depth - 0.03, true);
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

// A shop's fascia sign above its awning, in its own colour, lit from within after dark (the glow
// builder's vertex colour is its light).
const SIGN_COLORS = [0xe9e2cf, 0x1f3b5a, 0x7a1f24, 0x223a2a, 0xd9a53a, 0x2b2b2b, 0xf2f0ea, 0x5a2e4a];
function fasciaSign(glow, a, key, i) {
  const { x, y, ux, uy, nx, ny, half } = a;
  const c = new THREE.Color(SIGN_COLORS[Math.floor(hash01(`${key}:${i >> 1}`, 120) * SIGN_COLORS.length)]);
  const cx = x + nx * 0.06,
    cy = y + ny * 0.06;
  glow.box(cx, cy, ux, uy, half * (0.7 + 0.25 * hash01(key, 121)), 0.05, 3.2, 3.62, c);
}

export const STRIPED_SHARE = 0.4;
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

// The same buildings a few at a time (slices.js): a step is one building, or the geometry of one block.
export function* buildingSteps(
  map,
  {
    houseColors = HOUSE_COLORS,
    blockColors = BLOCK_COLORS,
    frontage = null,
    trims = DEFAULT_TRIMS,
    doors: doorPaint = DOOR_COLORS,
  } = {},
) {
  const group = new THREE.Group();
  const chunks = new Map();
  const retail = ["arcade", "shop-row", "market"].includes(frontage);
  const chunkAt = (cx, cy) => {
    const key = `${Math.floor(cx / CHUNK)},${Math.floor(cy / CHUNK)}`;
    if (!chunks.has(key)) chunks.set(key, new Chunk(retail));
    return chunks.get(key);
  };
  const chimneys = []; // the top of each flue, for the smoke (chimney-smoke.js)
  const wallColors = houseColors?.length ? houseColors : HOUSE_COLORS;
  const towerColors = blockColors?.length ? blockColors : BLOCK_COLORS;
  const trimColors = trims?.length ? trims : DEFAULT_TRIMS;
  const trimOf = trimColors.map((c) => new THREE.Color(c));
  const doorList = doorPaint?.length ? doorPaint : DOOR_COLORS;
  const doorColors = doorList.map((c) => new THREE.Color(c));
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
  const drawBuilding = (shape) => {
    const { pts, i, h, kind, r, pitched, cx, cy, boxes, shopRow } = shape;
    const chunk = chunkAt(cx, cy);
    const style = facadeStyle(kind, i, h);
    counts.styles[style] = (counts.styles[style] ?? 0) + 1;
    const palette =
      style === "shakes"
        ? CEDAR_COLORS
        : style === "brick"
          ? BRICK_COLORS
          : style === "curtain"
            ? CURTAIN_COLORS
            : kind === "house"
              ? wallColors
              : towerColors;
    const wallCol = color(palette, i, 11);
    const builder = kind === "house" ? chunk.house : chunk.block;
    builder.use("aFacade", facadeCode(kind, style, i));
    // (flat roofs: `top` is the drawn wall height; `h`, the mapped one, still decides what stands on it)
    const { wallH, section } = wallTop({ h, kind, r, pitched, i }, style);
    const top = wallH;
    const house = kind === "house";
    // a house's walls with their corners, and the doors that keep each wall's windows clear (aDoor)
    const edges = house ? wallEdges(pts) : null;
    const doorOf = new Map();
    // (only a pitched house draws its porch and door: houseDetails)
    const frontDoors = house && pitched ? houseDoors(edges, boxes) : [];
    // (a wall carries one door: a second on it keeps its box)
    for (const door of frontDoors) {
      if (doorOf.has(door.wall)) door.on = false;
      else doorOf.set(door.wall, edges[door.wall].s0 + door.at + (door.on ? 0 : DOOR_STEP));
    }
    // (and the walls beside it in its plane that could reach it, and every wall of its run, whose windows
    // run on across the points between them, keep their windows clear of it)
    const runOf = (k, at) => edges.forEach((e, j) => e.run === edges[k].run && !doorOf.has(j) && doorOf.set(j, at));
    for (const door of frontDoors) {
      for (const { wall, at } of door.clear) if (!doorOf.has(wall)) doorOf.set(wall, edges[wall].s0 + at + DOOR_STEP);
      runOf(door.wall, edges[door.wall].s0 + door.at + DOOR_STEP);
    }
    let path = house ? gardenWalk(map, boxes, sites) : null;
    if (frontage === "paired" && house && !boxes.length) {
      // (its bays are the wall's own, bayOrigin, and may stand across a point where its run goes on straight)
      const fronts = streetWalls(map, pts).map((w) => {
        const e = edges[w.index];
        const on = e?.run ? [e.s0 - e.run.s0, e.s1 - e.run.s1] : [0, 0];
        return { ...w, origin: bayOrigin(e, w.u0), on };
      });
      path = pairedEntrance(chunk.detail, fronts, sites, i, section?.zE ?? wallH, ({ x, y, ux, uy }) =>
        walkToSidewalk(map, x, y, ux, uy, 1.12, sites),
      );
      if (path) {
        counts.pairedEntrances++;
        const { wall: w, at } = path.entrance;
        const x = w.p[0] + w.tx * at,
          y = w.p[1] + w.ty * at;
        pairedEntrances.push({ i, x, y, nx: w.nx, ny: w.ny });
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
    // (the window spill lays its light by the same walls: userData.facadeWalls)
    const faces = facadeWalls(shape, doorOf, edges);
    facadeWallsOf.set(shape, faces);
    if (path) {
      counts.gardenWalks++;
      const { x, y, ux, uy, length, width } = path;
      const n = Math.ceil(length / 1.6);
      for (let p = 0; p < n; p++) {
        const mid = ((p + 0.5) * length) / n;
        const stone = new THREE.Color(0xc6bfb2).multiplyScalar(0.92 + hash01(i, p + 182) * 0.14);
        paths.rect(x + ux * mid, y + uy * mid, Math.atan2(uy, ux), length / n - 0.018, width, 0, stone, 1.5);
      }
    }
    if (pitched) {
      walls(builder, pts, wallH, wallCol, house ? faces : null);
      const roofCol = color(ROOF_COLORS, i, 21, 0.12);
      const trim = house ? houseTrim(trimOf, i, boxes) : { trim: WHITE, gutter: WHITE, front: null };
      const ridge = pitchedRoof(chunk, builder, r, wallH, i, wallCol, roofCol, section, kind, style, trim, edges);
      if (!section.hip && solarSlope(r, i)) counts.solar++;
      if (kind === "house") {
        houseDetails(chunk, r, wallH, ridge, i, roofCol, boxes, chimneys, frontDoors, doorColors);
      }
    } else {
      walls(builder, pts, top, wallCol, house ? faces : null);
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
        chunk.detail.box(u.x, u.y, u.ux, u.uy, u.hl, u.hw, roofZ, roofZ + u.tall, tint);
        counts.rooftop++;
      }
      if (kind === "block") {
        cornice(chunk.detail, pts, top, style, wallCol.clone().lerp(WHITE, 0.35));
        const fabric = new THREE.Color(AWNING_COLORS[Math.floor(hash01(i, 82) * AWNING_COLORS.length)]);
        const shops = shopAwnings(map, pts, i, h >= 3.5 ? commercial : null, shopRow ? r : null);
        const striped = hash01(i, 83) < STRIPED_SHARE;
        shops.forEach((a, n) => {
          doors.push({ i, x: a.x, y: a.y, nx: a.nx, ny: a.ny, half: a.half, shop: true });
          if (a.sign !== undefined) {
            dressShop(chunk, paths, a, map, sites, awning);
            counts.shopfronts++;
          } else {
            awning(chunk.detail, a, fabric, striped);
            fasciaSign(chunk.glow, a, i, n);
          }
          counts.awnings++;
          counts.signs++;
        });
        const lobby = shops.length ? null : lobbyDoor(map, pts);
        if (lobby && (!commercial || clearShop(map, lobby, commercial))) {
          // the lit glass doors of the lobby, under a canopy
          const { x, y, ux, uy, nx, ny } = lobby;
          chunk.glow.box(x + nx * 0.04, y + ny * 0.04, ux, uy, 0.9, 0.04, 0.05, 2.5, LOBBY);
          chunk.detail.box(x + nx * 0.8, y + ny * 0.8, ux, uy, 1.4, 0.8, 2.75, 2.9, DARK_METAL, { bottom: true });
          doors.push({ i, x, y, nx, ny, half: 1.4 });
          counts.lobbies++;
        }
        const ledges = shopRow ? [] : balconies(map, pts, i, top, style);
        if (frontage === "masonry" && style === "brick") {
          counts.masonryWindows += masonryWindows(chunk.detail, streetWalls(map, pts), index, top, ledges);
        }
        for (const b of ledges) {
          balcony(chunk.detail, b, style);
          counts.balconies++;
        }
      }
      if (h >= BEACON_MIN_H) {
        // red aircraft-warning lamps on short masts at the roof's corners
        const rr = minRect(pts);
        if (rr)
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
  };
  for (const shape of shapes) {
    drawBuilding(shape);
    yield;
  }
  for (const market of markets) drawMarket(chunkAt(market.cx, market.cy), paths, market);

  const makeMaterial = {
    house: () => wallMaterial("house", trimColors, doorList),
    block: () => wallMaterial("block"),
    roof: () => {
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
    glow: () => glowMaterial(retail),
    // (glass: tilted and smooth, the panels shed the snow the shingles keep)
    solar: () =>
      snowable(
        new THREE.MeshStandardMaterial({ map: solarTexture(), roughness: 0.22, metalness: 0.35, envMapIntensity: 1.2 }),
        "glass",
      ),
    beacon: () => beaconMaterial(),
    hedge: () =>
      facadeLit(
        // (clipped tops hold the snow as the ground does)
        snowable(
          new THREE.MeshStandardMaterial({ map: hedgeTexture(), vertexColors: true, roughness: 0.95 }),
          "leaf",
          1.65,
        ),
      ),
  };
  const mats = {};
  const NO_SHADOW = new Set(["glow", "solar", "beacon"]);
  for (const chunk of chunks.values()) {
    for (const name of Object.keys(makeMaterial)) {
      const b = chunk[name];
      if (b.empty) continue;
      mats[name] ??= makeMaterial[name]();
      const mesh = new THREE.Mesh(b.toGeometry(), mats[name]);
      // (lamps, signs, beacons and the panels lying on a roof cast no shadow worth a shadow draw)
      mesh.castShadow = !NO_SHADOW.has(name);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      yield;
    }
  }
  if (!paths.empty) {
    const material = snowable(
      new THREE.MeshStandardMaterial({ map: concreteTexture(), roughness: 0.92, vertexColors: true }),
      "concrete",
    );
    const mesh = new THREE.Mesh(paths.toGeometry(), wetReflective(material, 0.35));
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
  group.userData.porchLamps = [...chunks.values()].flatMap((chunk) => chunk.porchLamps ?? []);
  return group;
}

// "Is this point inside or near a building?" for placing trees.
export class FootprintIndex {
  constructor(polys, cell = 25) {
    this.polys = [];
    this.cell = Number.isFinite(cell) && cell > 0 ? cell : 25;
    this.grid = new Map();
    this.add(polys);
  }

  add(polys) {
    for (const pts of polys) {
      const i = this.polys.push(pts) - 1;
      if (pts.length < 3 || pts.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) continue;
      let x0 = Infinity,
        y0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity;
      for (const [x, y] of pts) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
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
  overlaps({ cx, cy, ux, uy, hl, hw }) {
    const box = { center: [cx, cy], heading: Math.atan2(uy, ux), halfLength: hl, halfWidth: hw };
    return this.some(
      cx,
      cy,
      Math.hypot(hl, hw),
      (pts) => insideOrNear(pts, cx, cy, 0) || pts.some((p, i) => segmentHitsBox(p, pts[(i + 1) % pts.length], box)),
    );
  }

  some(x, y, margin, matches) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(margin) || margin < 0) return false;
    const ix = Math.floor((x - margin) / this.cell),
      iy = Math.floor((y - margin) / this.cell),
      ax = Math.floor((x + margin) / this.cell),
      ay = Math.floor((y + margin) / this.cell);
    // A very wide query is cheaper to check against occupied cells than to span empty tiles.
    const candidates = new Set();
    if (![ix, iy, ax, ay].every(Number.isSafeInteger) || (ax - ix + 1) * (ay - iy + 1) > this.grid.size) {
      for (const [key, indices] of this.grid) {
        const [gx, gy] = key.split(",").map(Number);
        if (ix <= gx && gx <= ax && iy <= gy && gy <= ay) for (const idx of indices) candidates.add(idx);
      }
      return [...candidates].some((idx) => matches(this.polys[idx]));
    }
    for (let i = ix; i <= ax; i++)
      for (let j = iy; j <= ay; j++) {
        for (const idx of this.grid.get(`${i},${j}`) ?? []) {
          if (candidates.has(idx)) continue;
          candidates.add(idx);
          if (matches(this.polys[idx])) return true;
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
