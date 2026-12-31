// Streets: asphalt, curbs, boulevards, sidewalks, junction fills, lane markings, stop lines and
// crosswalks, traffic-signal mast arms, stop signs, and street lights (citylights.js).
//
// This is the geometry: where each surface and marking lies. How they look is in road-surface.js (the
// asphalt, curbs and sidewalks, worn by what each vertex says of its place in the street) and
// road-marks.js (the paint). Lane lines turn solid on the approach to a signal; storm drains sit in the
// gutters near the corners and manhole lids in the lanes.
//
// Ground layers are painted in a fixed order (see LAYER in scene.js): sidewalk < curb < asphalt <
// markings. Where one street's sidewalk runs into another street, the other street's asphalt is
// painted over it, which is what a real intersection looks like.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { pointAt, headingAt } from "../map/mapdata.js";
import { atOnce } from "../slices.js";
import { GeoBuilder, RibbonPath, Room } from "./geo.js";
import { CURB_RAMP_M, fixedScenery, streetOpenings } from "./street-space.js";
import { coverSpace, tally } from "./fixture-spacing.js";
export { CURB_RAMP_M, LETDOWN_M } from "./street-space.js";
import { LAYER, groundLayer, toThree } from "./scene.js";
import {
  CURB_TILE,
  LID_SHARE,
  crosswalkSignTexture,
  zoneSignTexture,
  stopSignTexture,
  yieldSignTexture,
  YIELD_FACE,
  utilityCoverTexture,
  tactileTexture,
  walkSignalTexture,
  handSignalTexture,
  leftArrowTexture,
} from "./textures.js";
import {
  ARTERIAL,
  ASPHALT_TILE,
  CURB_BACK_M,
  CURB_M,
  LETDOWN_DEEP,
  ROAD_ATTRIBUTES,
  WALK_ATTRIBUTES,
  asphaltMaterial,
  curbMaterial,
  curbUv,
  roadFrame,
  setRoadCity,
  sidewalkMaterial,
  streetAge,
} from "./road-surface.js";
import {
  MARK_ATTRIBUTES,
  WHITE,
  YELLOW,
  laneArrow,
  markLine,
  markPolygon,
  markRect,
  paintAge,
  paintBlend,
  paintMaterial,
} from "./road-marks.js";
export { ASPHALT_TILE, ROAD_ATTRIBUTES, asphaltMaterial, roadFrame, streetAge, paintMaterial };
import { glowsAtNight } from "./atmosphere.js";
import { hash01 } from "./geo.js";
import { snowable } from "./weather.js";
import { lawnPlanSteps, naturalLawn, setLawnField } from "./lawn.js";
import { lawnRasterSteps } from "../map/lawn-field.js";
import { buildStreetLights } from "./citylights.js";
import { wetReflective } from "./reflection.js";
import { SignalBatch, signalGlowMaterial, signalLensMaterial } from "./signal-lamps.js";
import { BatchBuilder, multiDrawAvailable, shadowGeometry, shareSites } from "./batching.js";
import { SHADOW_ONLY_LAYER } from "./lod.js";

import { GUTTER, CURB, streetOf } from "../map/streets.js";
import { sceneryFor, analyzeStreets, trimAt } from "../map/scenery.js";
import { junctionFills } from "../map/junctions.js";
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const SIGNAL_MASKS = { dark: 0, red: 1, yellow: 2, green: 4, arrow_yellow: 9, arrow_green: 16, arrow: 17 };
const FLASH_MASKS = { flashing_red: 1, flashing_amber: 2, advance: 4 };
const APPROACH_SOLID = 30; // meters of solid lane line before a signal's stop line
const TACTILE_DEPTH_M = 0.6; // a kerb's tactile plate, from the gutter line into the kerb ramp
const CURB_TAPER_M = 0.8;
// How far a letdown's normals lean the way it falls, in metres a metre: hardly at all. Headlights skim the flat ground
// it is drawn on, and night-lights.js lights only what faces them, so a face turned from a lamp 0.72 m up goes black
// once the car is farther off than 0.72 / LETDOWN_FALL. A low beam reaches 70 m.
const LETDOWN_FALL = 0.004;

// Include both ends of every slope even on a long straight. Sampling just once
// every two metres can put a raised face across the edge of the tactile paving.
export function curbProfile(from, to, cuts) {
  const stations = new Set([from, to]);
  for (let s = from + 2; s < to; s += 2) stations.add(s);
  for (const { s, half } of cuts)
    for (const side of [-1, 1]) {
      for (const offset of [half, half + CURB_TAPER_M]) {
        const end = s + side * offset;
        if (end > from && end < to) stations.add(end);
      }
    }
  return [...stations]
    .sort((a, b) => a - b)
    .map((s) => {
      let height = CURB_M;
      for (const cut of cuts)
        height = Math.min(height, (CURB_M * Math.max(0, Math.abs(s - cut.s) - cut.half)) / CURB_TAPER_M);
      return { s, height: height < 1e-6 ? 0 : height };
    });
}

// Split the landing around existing trunks and poles. A sign in the middle
// of a wide crossing leaves two paths to the same flush kerb. Neither its
// visible post nor the driver's collision circle moves.
export function clearOpenings(index, e, s, half, sign) {
  const [blvd] = streetOf(e);
  const h = headingAt(e.pts, e.cum, s),
    ux = Math.cos(h),
    uy = Math.sin(h);
  const [cx, cy] = pointAt(e.pts, e.cum, s);
  const lat = (sign > 0 ? e.asphalt[1] : e.asphalt[0]) + sign * (GUTTER + CURB + blvd / 2);
  const x = cx + uy * lat,
    y = cy - ux * lat;
  let spans = [[Math.max(-half, -s), Math.min(half, e.cum.at(-1) - s)]];
  for (const item of index.near(x, y, half + blvd + 1)) {
    const dx = item.x - x,
      dy = item.y - y;
    const pad = item.radius + 0.14;
    if (Math.abs(dx * uy - dy * ux) > blvd / 2 + pad) continue;
    const along = dx * ux + dy * uy;
    const next = [];
    for (const [a, b] of spans) {
      if (a < along - pad) next.push([a, Math.min(b, along - pad)]);
      if (b > along + pad) next.push([Math.max(a, along + pad), b]);
    }
    spans = next;
  }
  return spans.filter(([a, b]) => b - a >= 0.65);
}

// Keep concrete joints in the same station and lateral coordinates as
// the sidewalk. The worn path in snow runs from the gutter to the walk.
function curbLanding(walk, index, e, lat, sign, { s, half }) {
  const [blvd] = streetOf(e);
  if (!blvd || s < 0 || s > e.cum.at(-1)) return;
  for (const [a, b] of clearOpenings(index, e, s, half, sign)) {
    const inset = Math.min(0.4, (b - a) * 0.14);
    const points = [],
      uvs = [];
    for (const [along, depth] of [
      [a, 0],
      [b, 0],
      [b - inset, blvd],
      [a + inset, blvd],
    ]) {
      const station = s + along;
      const [x, y] = pointAt(e.pts, e.cum, station);
      const h = headingAt(e.pts, e.cum, station),
        offset = lat + sign * (CURB + depth);
      points.push([x + Math.sin(h) * offset, y - Math.cos(h) * offset, 0]);
      uvs.push([station / 1.5, offset / 1.5]);
    }
    const wide = b - a;
    walk.quad(
      ...points,
      uvs,
      null,
      [0, 0, 1],
      [{ aWalk: [0, wide] }, { aWalk: [1, wide] }, { aWalk: [1, wide] }, { aWalk: [0, wide] }],
    );
  }
}

// The same opening where the sidewalk lies against the curb, with no grass to cross: the walk's own edge dips to the
// gutter, scored where cars drive over it, between two flares that rise with the curb's slopes. It is drawn over
// the walk in the walk's own mesh, on the walk's own rows (`path`), so the two turn together at a bend. The ground is
// flat: its joints and its colour (road-surface.js) show the dip.
function walkLetdown(walk, e, path, lat, sign, { s, half }, from, to) {
  const deep = LETDOWN_DEEP * streetOf(e)[1];
  if (s - half - CURB_TAPER_M < from || s + half + CURB_TAPER_M > to) return;
  const corner = (station, fall) => {
    const offset = lat + sign * (CURB + fall * deep);
    const off = station - s;
    const along = Math.abs(off) <= half ? off / half : Math.sign(off) * (1 + (Math.abs(off) - half) / CURB_TAPER_M);
    return {
      p: [...path.at(station, offset), 0],
      uv: [station / 1.5, offset / 1.5],
      extras: { aWalk: [2 + fall, along] },
    };
  };
  // (`down`: which way it falls, along the street and away from the curb, in metres a metre)
  const face = (corners, along, out) => {
    const h = headingAt(e.pts, e.cum, s),
      l = Math.hypot(along, out, 1);
    const nx = (Math.cos(h) * along + sign * Math.sin(h) * out) / l,
      ny = (Math.sin(h) * along - sign * Math.cos(h) * out) / l;
    const order = sign > 0 ? corners.toReversed() : corners; // (facing up)
    for (let k = 2; k < order.length; k++)
      for (const { p, uv, extras } of [order[0], order[k - 1], order[k]])
        walk.vert(p, [nx, ny, 1 / l], uv, null, extras);
  };
  const stations = [s - half, ...e.cum.filter((c) => c > s - half + 0.05 && c < s + half - 0.05), s + half];
  for (let k = 1; k < stations.length; k++) {
    const [a, b] = [stations[k - 1], stations[k]];
    face([corner(a, 0), corner(b, 0), corner(b, 1), corner(a, 1)], 0, -LETDOWN_FALL);
  }
  for (const end of [-1, 1]) {
    const fold = s + end * half;
    const flare = [corner(fold, 0), corner(fold + end * CURB_TAPER_M, 0), corner(fold, 1)];
    face(end > 0 ? flare : flare.toReversed(), -end * LETDOWN_FALL, 0);
  }
}

// The lane frame of a street's asphalt ribbon, in the edge's lateral coordinate: two-way streets
// count lanes out from the centreline either way, one-way streets from their first lane's edge.
export function laneFrame(e, twin = null) {
  const w = e.lane_width > 0 && Number.isFinite(e.lane_width) ? e.lane_width : 3.3;
  const first = Number.isFinite(e.lane_offsets?.[0]) ? e.lane_offsets[0] : w / 2;
  const right = Number.isInteger(e.lanes) && e.lanes > 0 ? e.lanes : 1;
  if (e.oneway) return { base: first - w / 2, width: w, left: 0, right };
  return { base: 0, width: w, left: Number.isInteger(twin?.lanes) && twin.lanes > 0 ? twin.lanes : 0, right };
}

// Every layer over the same asphalt uses the street's direction, stop lines and wear.
export function asphaltAttributes(e, twin) {
  const frame = laneFrame(e, twin),
    age = streetAge(e),
    road = roadFrame(e, twin);
  const lo = e.asphalt && e.asphalt[0] - GUTTER,
    hi = e.asphalt && e.asphalt[1] + GUTTER;
  return (lat, s) => ({
    aLane: [(lat - frame.base) / frame.width, frame.left, frame.right],
    aCurb: e.asphalt ? [lat - lo, hi - lat] : ROAD_ATTRIBUTES.aCurb,
    aAge: age,
    aRoad: road(s),
  });
}

// The paint follows the heading at the crossing. Project the actual mitred
// corners onto that axis so the worn snow lines up on bends too. Cut a short
// piece of the same asphalt ribbon, including the gutter. Its extra row at
// each end stays outside the track even on a bend like West 11th Avenue.
function crossingTreads(builder, e, path, lo, hi, attrs, stations) {
  const centres = [...new Set(stations)].sort((a, b) => a - b);
  for (const [i, s] of centres.entries()) {
    const [x, y] = pointAt(e.pts, e.cum, s);
    const h = headingAt(e.pts, e.cum, s),
      dx = Math.cos(h),
      dy = Math.sin(h);
    // Don't paint one track over the next where a mapped crossing and
    // a signal's crossing are close together.
    const from = i ? Math.max(s - 6, (s + centres[i - 1]) / 2) : s - 6;
    const to = i + 1 < centres.length ? Math.min(s + 6, (s + centres[i + 1]) / 2) : s + 6;
    builder.ribbon(path, lo, hi, 0, {
      from,
      to,
      scale: ASPHALT_TILE,
      attrs: (lat, station, p) => ({ ...attrs(lat, station), aCrossing: (p[0] - x) * dx + (p[1] - y) * dy }),
    });
  }
}

export const buildRoads = (map, options) => atOnce(roadSteps(map, options));

// The same roads a few at a time (slices.js): a step is one street's surface or curbs, or the geometry of
// one chunk's layer.
// `entrances`: where the yards' parking lots cross each side of a street's curb (yard-plan.js), by edge id and
// side, which drops to a letdown there as at a driveway.
// `lawnLater`: leave the lawns' field to the caller, which takes its plan as `lawnPlan` (lawn.js, lawnFieldLater)
// and bakes it off the path to the first frame; otherwise the field is baked here and shown.
// `city`: the map's id, for how its streets wear (road-surface.js, CITY_ROADS).
export function* roadSteps(map, { stopText = "STOP", entrances = null, lawnLater = false, city = null } = {}) {
  const group = new THREE.Group();
  setRoadCity(city);
  const { streets, legs, nodeR } = analyzeStreets(map);
  const chunks = new Map(),
    rooms = {}; // each surface's builders share one
  const surface = (name, attributes = null) => new GeoBuilder({ attributes, room: (rooms[name] ??= new Room()) });
  function chunk([x, y]) {
    const key = `${Math.floor(x / 260)},${Math.floor(y / 260)}`;
    if (!chunks.has(key))
      chunks.set(key, {
        asphalt: surface("asphalt", ROAD_ATTRIBUTES),
        curb: surface("curb"),
        walk: surface("walk", WALK_ATTRIBUTES),
        tactile: surface("tactile"),
        curbFace: surface("curbFace"),
        white: surface("white", MARK_ATTRIBUTES),
        yellow: surface("yellow", MARK_ATTRIBUTES),
        cover: surface("cover"),
        islandCurb: surface("islandCurb"),
        island: surface("island"),
      });
    return chunks.get(key);
  }
  yield;
  const openings = streetOpenings(map, streets);
  const fixed = fixedScenery(map);
  const coverClear = coverSpace(map);
  yield;
  // (where every lawn lies against the curbs, walks and walls, for the grass shader: lawn.js)
  const lawnPlan = yield* lawnPlanSteps(map, { streets, openings, entrances });
  if (!lawnLater) setLawnField(yield* lawnRasterSteps(lawnPlan));
  const treads = new GeoBuilder({ attributes: { ...ROAD_ATTRIBUTES, aCrossing: [99] }, floats: true });
  const edgeChunk = (e) => chunk(e.pts[e.pts.length >> 1]);

  for (const st of streets) {
    const e = st.edge;
    const { asphalt, curb, walk, white, yellow } = edgeChunk(e);
    const path = new RibbonPath(e.pts);
    const lo = e.asphalt[0] - GUTTER,
      hi = e.asphalt[1] + GUTTER;
    const attrs = asphaltAttributes(e, st.twin);
    asphalt.ribbon(path, lo, hi, 0, { scale: ASPHALT_TILE, attrs });
    crossingTreads(treads, e, path, lo, hi, attrs, openings.get(e.id).crossings);
    const [blvd, side] = streetOf(e);
    for (const sign of [1, -1]) {
      const edge = sign > 0 ? hi : lo;
      const a = edge,
        b = edge + sign * CURB;
      curb.ribbon(path, Math.min(a, b), Math.max(a, b), 0, { uv: "along", scale: CURB_TILE });
      const w0 = b + sign * blvd,
        w1 = w0 + sign * side;
      walk.ribbon(path, Math.min(w0, w1), Math.max(w0, w1), 0, {
        uv: "along",
        scale: 1.5,
        attrs: (lat) => ({ aWalk: [(lat - w0) / (w1 - w0), side] }),
      });
    }
    const [from, to] = markingRange(st, nodeR, legs);
    if (to - from > 2) {
      if (st.twin && ARTERIAL.has(e.cls)) {
        const fresh = paintAge(e, 1);
        for (const lat of [-0.14, 0.14]) markLine(yellow, path, lat, 0.06, { from, to, fresh });
      }
      laneDashes(white, e, from, to, path);
      drawLids(edgeChunk(e).cover, e, from, to, openings.get(e.id).crossings, coverClear);
      if (st.twin)
        laneDashes(
          white,
          st.twin,
          st.twin.cum[st.twin.cum.length - 1] - to,
          st.twin.cum[st.twin.cum.length - 1] - from,
        );
    }
    yield;
  }

  // raised curbs: a 15 cm face along each side of the street between junctions (the flat curb
  // strip above is its top); they stop at the junction mouths
  for (const st of streets) {
    const e = st.edge;
    const L = e.cum[e.cum.length - 1];
    const from = trimAt(nodeR, legs, e.from) + 1.5,
      to = L - trimAt(nodeR, legs, e.to) - 1.5;
    const { curbFace, cover, walk } = edgeChunk(e);
    const lo = e.asphalt[0] - GUTTER,
      hi = e.asphalt[1] + GUTTER;
    // storm drains in the gutter where the water runs off before each corner, clear of the stop line
    if (to - from > 8) {
      const twinL = st.twin ? st.twin.cum[st.twin.cum.length - 1] : 0;
      const right = Math.min(to - 2.5, e.control ? e.control.s_line - 2 : Infinity);
      const left = st.twin
        ? Math.max(from + 2.5, st.twin.control ? twinL - st.twin.control.s_line + 2 : -Infinity)
        : right;
      if (right > from + 1) drain(cover, e, right, hi - 0.3);
      if (left < to - 1) drain(cover, e, left, lo + 0.3);
    }
    // the curb drops flush to a ramp at a mid-block crosswalk, and to a letdown where a driveway or the
    // entrance to a parking lot crosses it, on that side only
    for (const [lat, sign] of [
      [hi, 1],
      [lo, -1],
    ]) {
      const lots = entrances?.get(e.id)?.[sign];
      const cuts = lots?.length ? [...openings.get(e.id)[sign], ...lots] : openings.get(e.id)[sign];
      const { crossings } = openings.get(e.id);
      const bare = !streetOf(e)[0];
      const path = bare && cuts.length ? new RibbonPath(e.pts) : null;
      for (const cut of cuts)
        if (!bare) curbLanding(walk, fixed, e, lat, sign, cut);
        // (a crossing has its tactile plate instead)
        else if (!crossings.some((c) => Math.abs(c - cut.s) < cut.half + CURB_RAMP_M))
          walkLetdown(walk, e, path, lat, sign, cut, from, to);
      if (to - from < 3) continue;
      let prev = null;
      // (texture coordinates in metres along the street, and up the face and on over the top)
      const back = CURB_BACK_M - CURB_M;
      for (const { s: s0, height } of curbProfile(from, to, cuts)) {
        const p = pointAt(e.pts, e.cum, s0),
          h = headingAt(e.pts, e.cum, s0);
        const nx = Math.sin(h),
          ny = -Math.cos(h);
        const a = [p[0] + nx * lat, p[1] + ny * lat],
          b = [p[0] + nx * (lat + sign * CURB), p[1] + ny * (lat + sign * CURB)];
        if (prev && (prev.height || height)) {
          const face = [-nx * sign, -ny * sign, 0]; // faces the road
          curbFace.quad(
            [prev.a[0], prev.a[1], 0],
            [a[0], a[1], 0],
            [a[0], a[1], height],
            [prev.a[0], prev.a[1], prev.height],
            [curbUv(prev.s, 0), curbUv(s0, 0), curbUv(s0, height), curbUv(prev.s, prev.height)],
            null,
            face,
          );
          curbFace.quad(
            [prev.a[0], prev.a[1], prev.height],
            [a[0], a[1], height],
            [b[0], b[1], height],
            [prev.b[0], prev.b[1], prev.height],
            [
              curbUv(prev.s, prev.height),
              curbUv(s0, height),
              curbUv(s0, height + back),
              curbUv(prev.s, prev.height + back),
            ],
            null,
            [0, 0, 1],
          );
        }
        prev = { a, b, s: s0, height };
      }
    }
    yield;
  }

  // roundabouts: a disc of asphalt out to the ring's outer edge; the island is painted over it
  for (const rb of (map.roundabouts || new Map()).values()) {
    const { asphalt, islandCurb, island } = chunk([rb.x, rb.y]);
    asphalt.polygon(circle(rb.x, rb.y, rb.outer_r + GUTTER, 40), 0, { scale: ASPHALT_TILE });
    if (rb.island_r > 0) islandCurb.polygon(circle(rb.x, rb.y, rb.island_r, 32), 0);
    if (rb.island_r > 0.3) island.polygon(circle(rb.x, rb.y, rb.island_r - 0.3, 32), 0, { scale: 14 });
  }

  // junction fills: hull of each leg's cross-section a little way out from the node (map/junctions.js,
  // which the driving checks count as road too)
  for (const { poly } of junctionFills(map)) chunk(poly[0]).asphalt.polygon(poly, 0, { scale: ASPHALT_TILE });

  // stop lines and, at signals, crosswalks
  for (const e of map.edges.values()) {
    const c = e.control;
    if (!c) continue;
    const { white } = edgeChunk(e);
    const L = e.cum[e.cum.length - 1];
    const left = e.oneway ? e.asphalt[0] + 0.15 : 0.12,
      right = e.asphalt[1] + GUTTER - 0.1;
    if (c.type === "yield") {
      sharkTeeth(white, e, c.s_line, left, right - (e.parking ? e.parking[1] : 0));
      continue;
    }
    stopBar(white, e, c.s_line, left, right, c.type === "signal" ? 0.6 : 0.5);
    laneArrows(white, map, e, trimAt(nodeR, legs, e.from));
    if (c.type === "signal" && c.s_line + 4.2 < L) {
      crosswalk(white, e, c.s_line + 1.0, c.s_line + 4.0);
      tactilePads(edgeChunk(e).tactile, e, c.s_line + 1.0, c.s_line + 4.0);
    }
  }
  // marked crosswalks between junctions (jev/osm/crossings.py): bars along the traffic, or two lines
  // across it, 3 m apart
  for (const c of map.crosswalks || []) {
    const e = map.edges.get(c.edge);
    if (!e) continue;
    const { white, tactile } = edgeChunk(e);
    markCrossing(white, e, c);
    tactilePads(tactile, e, c.s - 1.5, c.s + 1.5);
  }

  // Chunks share their layer materials, but cull independently in the view and shadow passes.
  const surfaces = {
    asphalt: [LAYER.asphalt, () => asphaltMaterial()],
    curb: [LAYER.curb, () => curbMaterial()],
    walk: [LAYER.sidewalk, sidewalkMaterial],
    tactile: [
      LAYER.marking,
      () =>
        wetReflective(
          // Traffic on foot also clears the tactile strip over the lowered kerb.
          snowable(new THREE.MeshStandardMaterial({ map: tactileTexture(), roughness: 0.5 }), "paint", 0.28),
          0.5,
        ),
    ],
    islandCurb: [LAYER.islandCurb, () => curbMaterial()],
    island: [LAYER.island, () => naturalLawn(new THREE.MeshStandardMaterial({ roughness: 0.95 }))],
    white: [LAYER.marking, () => paintMaterial(WHITE, { shaped: true })],
    yellow: [LAYER.marking, () => paintMaterial(YELLOW, { shaped: true })],
    cover: [
      LAYER.marking,
      () =>
        wetReflective(
          snowable(
            new THREE.MeshStandardMaterial({
              map: utilityCoverTexture(),
              roughness: 0.55,
              metalness: 0.35,
              ...paintBlend,
            }),
            "paint",
          ),
          0.6,
        ),
    ],
  };
  const materials = {};
  const layers = Object.entries(surfaces);
  const own = multiDrawAvailable(); // (soon copied into batches: batchStaticMeshes)
  for (const builders of chunks.values()) {
    for (const [name, [layer, make]] of layers) {
      if (builders[name].empty) continue;
      materials[name] ??= make();
      add(group, builders[name], materials[name], layer, own);
      yield;
    }
    if (!builders.curbFace.empty) {
      materials.curbFace ??= curbMaterial({ color: 0xb8b4aa, face: true });
      const faces = new THREE.Mesh(builders.curbFace.toGeometry({ own }), materials.curbFace);
      // (15 cm high, over a flat curb strip of the same stone: a lighter preset draws only the strip in
      // its far chunks, far-detail.js)
      faces.geometry.userData.near = true;
      faces.receiveShadow = true;
      faces.matrixAutoUpdate = false;
      group.add(faces);
    }
  }

  if (!treads.empty) {
    // Junction fills can extend under the entire crossing. Draw its tread
    // once above every fill, then the paint. Other weather needs no draw.
    // At an intersection the two approaches can overlap. The darker of
    // the two worn tracks wins regardless of draw order. Draw above
    // coloured asphalt too so its snow cannot cover the worn path.
    const material = asphaltMaterial();
    material.defines.CROSSING_TREAD = 1;
    material.blending = THREE.CustomBlending;
    material.blendEquation = THREE.MinEquation;
    material.blendSrc = material.blendDst = THREE.OneFactor;
    const mesh = add(group, treads, material, LAYER.asphalt + 1.5);
    mesh.name = "Crossing treads";
    mesh.userData.snowOnly = true;
    mesh.visible = false;
  }
  // Opaque street hardware shares one depth draw per shadow camera. Keep
  // the cut-out sign faces separate so their transparent corners stay clear.
  const shadows = multiDrawAvailable()
    ? new BatchBuilder(metal(), {
        name: "Street hardware shadows",
        castShadow: true,
        receiveShadow: false,
      })
    : null;
  yield;
  const signals = buildSignals(map, group, shadows);
  yield;
  // Every regulatory sign's post is the same galvanised steel and every back the same grey, so all
  // of them merge into one post mesh and one back mesh for the map (a draw each, not one per kind).
  // Their printed faces (stop, yield, crosswalk and each zone kind) share one atlas and one mesh.
  const hardware = { posts: [], backs: [], faces: new Map() };
  buildStopSigns(map, hardware, stopText);
  buildYieldSigns(map, hardware);
  buildCrosswalkSigns(map, hardware);
  buildZoneSigns(map, hardware);
  yield;
  if (shadows) {
    hardware.posts.forEach((post, i) => shadows.add(shadowGeometry([post, hardware.backs[i]]), IDENTITY));
  }
  addMerged(group, hardware.posts, signPostMaterial(), "Sign posts", shadows);
  addMerged(group, hardware.backs, signBackMaterial(), "Sign backs", shadows);
  addSignFaces(group, hardware.faces);
  yield;
  const streetLights = buildStreetLights(map, group, shadows);
  yield;
  const caster = shadows?.build();
  if (caster) {
    shareSites([caster]);
    caster.layers.set(SHADOW_ONLY_LAYER);
    caster.userData.geometryIds.clear();
    group.add(caster);
  }
  return { group, signals, streets, nodeR, legs, streetLights, lawnPlan: lawnLater ? lawnPlan : null };
}

// A tactile warning plate at both kerbs of a signal's crosswalk, from the gutter line into the
// kerb ramp, as long as the crossing is wide.
function tactilePads(builder, e, s0, s1) {
  const s = (s0 + s1) / 2,
    len = s1 - s0 - 0.6;
  const p = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  if (!p || !Number.isFinite(h) || !(len > 0.5)) return;
  const rx = Math.sin(h),
    ry = -Math.cos(h);
  for (const lat of [e.asphalt[1] + GUTTER + TACTILE_DEPTH_M / 2, e.asphalt[0] - GUTTER - TACTILE_DEPTH_M / 2])
    builder.rect(p[0] + rx * lat, p[1] + ry * lat, h, len, TACTILE_DEPTH_M);
}

// A storm-drain grate in the gutter: 0.9 m along the curb, 0.5 m across, on the left half of the
// utility cover texture.
function drain(cover, e, s, lat) {
  const p = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  if (!p || !Number.isFinite(h)) return;
  const c = Math.cos(h),
    sn = Math.sin(h);
  const P = (a, b) => [p[0] + a * c + (lat + b) * sn, p[1] + a * sn - (lat + b) * c, 0];
  cover.quad(
    P(-0.45, -0.25),
    P(0.45, -0.25),
    P(0.45, 0.25),
    P(-0.45, 0.25),
    [
      [0.02, 0.04],
      [0.48, 0.04],
      [0.48, 0.96],
      [0.02, 0.96],
    ],
    null,
    [0, 0, 1],
  );
}

// Markings stay out of junctions and stop short of stop lines: the stations they run between.
function markingRange({ edge: e, twin }, nodeR, legs) {
  let from = trimAt(nodeR, legs, e.from),
    to = e.cum[e.cum.length - 1] - trimAt(nodeR, legs, e.to);
  if (e.control) to = Math.min(to, e.control.s_line - 0.6);
  if (twin?.control) from = Math.max(from, twin.cum[twin.cum.length - 1] - twin.control.s_line + 0.6);
  return [from, to];
}

// Every manhole lid of the map, as buildRoads draws them: { edge, s, lat, x, y }. `report` (from
// spacingReport) counts the lids the spacing rule moved to another lane or left out.
export function streetLids(map, report = null) {
  const { streets, legs, nodeR } = analyzeStreets(map);
  const openings = streetOpenings(map, streets);
  const space = coverSpace(map);
  const out = [];
  for (const st of streets) {
    const [from, to] = markingRange(st, nodeR, legs);
    if (to - from > 2)
      for (const lid of manholeLids(st.edge, from, to, openings.get(st.edge.id).crossings, space, report))
        out.push({ edge: st.edge.id, ...lid });
  }
  return out;
}

export const LID_R = 0.34;
// Manhole lids every so often, placed by hash so every load matches, clear of mid-block
// crosswalks: { s, lat, x, y } on `e` between stations `from` and `to`. Each lies in the first
// lane where the spacing rule's `space` (fixture-spacing.js) lets it, trying the others in turn,
// or is left out.
export function manholeLids(e, from, to, crossings = [], space = null, report = null) {
  const L = to - from;
  if (L < 24 || !(e.lane_offsets?.length > 0)) return [];
  const lids = [];
  for (let k = 0, n = Math.floor(L / 70) + 1; k < n; k++) {
    if (hash01(e.id, 300 + k) < 0.35) continue;
    const s = from + 10 + ((k + 0.25 + 0.5 * hash01(e.id, 320 + k)) / n) * (L - 20);
    const p = pointAt(e.pts, e.cum, s);
    if (!p || !crossings.every((c) => Math.abs(c - s) > 0.4 + 3)) continue;
    const h = headingAt(e.pts, e.cum, s);
    const spot = (lat) => ({ s, lat, x: p[0] + Math.sin(h) * lat, y: p[1] - Math.cos(h) * lat });
    const lid = space
      ? e.lane_offsets.map(spot).find((q) => space(e, q.lat, LID_R, q.x, q.y))
      : spot(e.lane_offsets[0]);
    if (!lid) tally(report, "dropped", "cover");
    else {
      if (lid.lat !== e.lane_offsets[0]) tally(report, "moved", "cover");
      lids.push(lid);
    }
  }
  return lids;
}

// The lids, each in its ring and a collar of newer asphalt.
function drawLids(cover, e, from, to, crossings, space) {
  for (const { x, y } of manholeLids(e, from, to, crossings, space))
    cover.disc(x, y, LID_R / LID_SHARE, 0, { segments: 20, uvRect: [0.5, 0, 0.5, 1] });
}

// (a feature that paints the road adds its marking the same way)
export { add as addGroundMesh };
function add(group, builder, material, order, own = false) {
  if (builder.empty) return;
  const mesh = new THREE.Mesh(builder.toGeometry({ own }), material);
  groundLayer(mesh, order);
  mesh.matrixAutoUpdate = false;
  group.add(mesh);
  return mesh;
}

// White dashes between same-direction lanes (3 m paint, 6 m gap), turning into a solid line for the
// last APPROACH_SOLID meters before a signal's stop line, where changing lanes is discouraged.
// Now and then the crew that repainted them missed the old line by a hand, and its ghost shows beside it.
export function laneDashes(white, e, from, to, path = e.lanes > 1 ? new RibbonPath(e.pts) : null) {
  const solid = e.control?.type === "signal" ? Math.max(from, to - APPROACH_SOLID) : to;
  const fresh = paintAge(e);
  for (let i = 1; i < e.lanes; i++) {
    const lat = (e.lane_offsets[i - 1] + e.lane_offsets[i]) / 2;
    const ghost = fresh > 0.7 && hash01(e.id, 520 + i) < 0.45;
    for (let s = from + 1; s + 3 <= solid; s += 9) {
      if (ghost) markLine(white, path, lat + 0.13, 0.07, { from: s + 0.9, to: Math.min(solid, s + 3.9), fresh: 0.02 });
      markLine(white, path, lat, 0.075, { from: s, to: s + 3, fresh });
    }
    if (to - solid > 1) markLine(white, path, lat, 0.075, { from: solid, to, fresh: Math.max(0.7, fresh) });
  }
}

// Which ways each lane of a signal's approach goes, as the traffic and the router drive it: left turns from
// the first lane, right turns from the curb lane, straight on from any. Null where the paint could say
// something the road's rules don't: one lane, a turn banned (at some hours, perhaps), a junction whose
// other half lies a short link further on, or a lane kept for buses.
export function laneTurns(map, e) {
  if (e.control?.type !== "signal" || !(e.lanes > 1)) return null;
  if ((map.restrictions || []).some((r) => r.from === e.id)) return null;
  const ways = new Set();
  for (const id of map.successors(e.id)) {
    const way = map.classifyTurn(map.turnAngle(e.id, id));
    if (way === "uturn") continue;
    if (!way || map.edges.get(id).length < JUNCTION_LINK) return null;
    ways.add(way);
  }
  const buses = new Set((map.buslanes || []).filter((lane) => lane.edge === e.id).map((lane) => lane.lane));
  return Array.from({ length: e.lanes }, (_, i) => {
    if (buses.size && (buses.has(i) || i === e.lanes - 1)) return [];
    return ["left", "straight", "right"].filter(
      (way) => ways.has(way) && (way === "straight" || i === (way === "left" ? 0 : e.lanes - 1)),
    );
  });
}
const JUNCTION_LINK = 20; // metres: an edge this short after a junction is a link inside it (map/mapdata.js)

// The arrows, near the stop line and again before the solid lane lines begin.
function laneArrows(white, map, e, from) {
  const lanes = laneTurns(map, e);
  for (const back of lanes ? [6.5, APPROACH_SOLID + 6] : []) {
    const s = e.control.s_line - back;
    if (s < from + 4) break;
    const p = pointAt(e.pts, e.cum, s),
      h = headingAt(e.pts, e.cum, s);
    lanes.forEach((turns, i) => {
      const lat = e.lane_offsets[i];
      const fresh = 0.72 + 0.24 * hash01(e.id, 530 + i);
      if (turns.length) laneArrow(white, p[0] + Math.sin(h) * lat, p[1] - Math.cos(h) * lat, h, turns, fresh);
    });
  }
}

// How much paint is left `lat` metres across an edge on a line that traffic drives over: least in the
// wheel paths. `cuts` are the offsets where it changes, for markRect.
function trafficWear(e, fresh) {
  const { base, width } = laneFrame(e);
  const at = (lat) => {
    const lane = (((lat - base) / width) % 1) + 1;
    const off = Math.min(Math.abs((lane % 1) - 0.27), Math.abs((lane % 1) - 0.73));
    return fresh - 0.3 * Math.max(0, 1 - off / 0.17);
  };
  const cuts = [];
  for (let k = Math.floor((e.asphalt[0] - base) / width); k * width + base < e.asphalt[1]; k++)
    for (const f of [0.1, 0.27, 0.44, 0.56, 0.73, 0.9]) cuts.push(base + (k + f) * width);
  return { at, cuts };
}

function stopBar(white, e, s, left, right, thickness) {
  const p = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  const mid = (left + right) / 2;
  const wear = trafficWear(e, 0.97);
  markRect(
    white,
    p[0] + Math.sin(h) * mid,
    p[1] - Math.cos(h) * mid,
    h,
    thickness,
    right - left,
    (lat) => wear.at(lat + mid),
    wear.cuts.map((lat) => lat - mid),
  );
}

// A regular polygon approximating a circle, counter-clockwise.
function circle(cx, cy, r, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

// Yield line: a row of white triangles across the lane, each pointing at the approaching driver.
function sharkTeeth(white, e, s, left, right) {
  const p = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  const fx = Math.cos(h),
    fy = Math.sin(h),
    rx = Math.sin(h),
    ry = -Math.cos(h);
  const base = 0.55,
    depth = 0.6;
  for (let lat = left + 0.15; lat + base <= right; lat += base + 0.25) {
    const a = [p[0] + rx * lat, p[1] + ry * lat],
      b = [p[0] + rx * (lat + base), p[1] + ry * (lat + base)];
    const tip = [p[0] + rx * (lat + base / 2) - fx * depth, p[1] + ry * (lat + base / 2) - fy * depth];
    markPolygon(white, [a, tip, b], 0.92);
  }
}

export function markCrossing(white, e, { s, markings }) {
  if (markings === "lines") {
    for (const at of [s - 1.5, s + 1.5]) stopBar(white, e, at, e.asphalt[0], e.asphalt[1], 0.3);
  } else crosswalk(white, e, s - 1.5, s + 1.5);
}

// Continental crosswalk: bars parallel to traffic across the whole roadway.
function crosswalk(white, e, s0, s1) {
  const s = (s0 + s1) / 2,
    len = s1 - s0;
  const p = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  const lo = e.asphalt[0],
    hi = e.asphalt[1];
  const rx = Math.sin(h),
    ry = -Math.cos(h);
  const wear = trafficWear(e, 0.98);
  for (let lat = lo + 0.5; lat <= hi - 0.3; lat += 1.2)
    markRect(white, p[0] + rx * lat, p[1] + ry * lat, h, len, 0.55, wear.at(lat));
}

// Place a geometry at sim (x, y, z) turned to heading h; local +x = heading, +z = right of it.
function placement(x, y, z, h) {
  return new THREE.Matrix4().compose(
    toThree(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(Y_AXIS, h),
    new THREE.Vector3(1, 1, 1),
  );
}
function placed(geo, matrix, local = null) {
  // (a box's own clone would first make another box)
  const copy = new THREE.BufferGeometry().copy(geo);
  return copy.applyMatrix4(local ? matrix.clone().multiply(local) : matrix);
}
const T = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);

const metal = () => new THREE.MeshStandardMaterial({ color: 0x4a4f55, roughness: 0.45, metalness: 0.7 });

// Far-side mast arms: a pole on the far right corner of each approach with one head over each lane,
// the Vancouver style of yellow heads on black backplates. At a junction with an advance green
// (sim/signals.js) each approach's heads light on their own, and where it shows as a left arrow the
// head over the approach's left lane has two more sections below: a yellow arrow and a green arrow.
// Where it shows as a flashing green, the green ball blinks.
function buildSignals(map, group, shadows) {
  const approaches = sceneryFor(map).signals;
  if (!approaches.length) return { set() {}, setPed() {} };
  const pole = new THREE.CylinderGeometry(0.13, 0.17, 6.4, 12).translate(0, 3.2, 0);
  const arm = (len) => new THREE.CylinderGeometry(0.07, 0.1, len, 8).rotateX(Math.PI / 2).translate(0, 6.1, -len / 2);
  const housing = new THREE.BoxGeometry(0.36, 1.08, 0.4);
  const backplate = new THREE.BoxGeometry(0.03, 1.42, 0.78);
  const hanger = new THREE.BoxGeometry(0.06, 0.4, 0.06);
  const hood = new THREE.BoxGeometry(0.22, 0.03, 0.34);
  const poles = [],
    housings = [],
    plates = [];
  // pedestrian heads: on each far-corner pole, facing back across the cross street, for people
  // walking alongside this approach's traffic
  const pedHousing = new THREE.BoxGeometry(0.22, 0.42, 0.36);
  const pedestrianHeads = new Map(); // "inter|group" -> pedestrian head instances
  const vehicleHeads = new Map(); // "inter|head" -> mast approaches (head: the group, or "@edge")
  const colors = [0xff2a1a, 0xffb21a, 0x1aff8c, 0xffb21a, 0x1aff8c];
  const arrowHousing = new THREE.BoxGeometry(0.36, 0.72, 0.4);
  const arrowPlate = new THREE.BoxGeometry(0.03, 0.72, 0.78);
  const lens = new THREE.CircleGeometry(0.135, 20).rotateY(-Math.PI / 2);
  const balls = new SignalBatch(
    "Traffic signal lenses",
    lens,
    signalLensMaterial({ color: 0x1a1a1a, roughness: 0.3, colorLens: true }),
  );
  const arrows = new SignalBatch(
    "Traffic signal arrows",
    lens.clone(),
    signalLensMaterial({ color: 0x1a1a1a, roughness: 0.3, texture: leftArrowTexture() }),
  );
  const pedLens = new THREE.PlaneGeometry(0.3, 0.3).rotateY(-Math.PI / 2);
  const walks = new SignalBatch(
    "Pedestrian walk signals",
    pedLens,
    signalLensMaterial({ color: 0x111111, roughness: 0.4, texturedFace: true, texture: walkSignalTexture() }),
  );
  const hands = new SignalBatch(
    "Pedestrian hand signals",
    pedLens.clone(),
    signalLensMaterial({ color: 0x111111, roughness: 0.4, texturedFace: true, texture: handSignalTexture() }),
  );
  const glowMaterial = signalGlowMaterial();
  function at(matrix, x, y, z) {
    return matrix.clone().multiply(T(x, y, z));
  }
  for (const { inter, a, e, heading: h, poleLat, x: px, y: py } of approaches) {
    const firstPole = poles.length,
      firstHousing = housings.length,
      firstPlate = plates.length;
    const matrix = placement(px, py, 0, h);
    const adv = inter.plan?.advance,
      head = adv ? `@${a.edge}` : a.group;
    const hasArrow = adv?.style === "arrow" && adv.edge === a.edge;
    const pedKey = `${inter.id}|${a.group}`;
    if (!pedestrianHeads.has(pedKey)) pedestrianHeads.set(pedKey, []);
    const position = at(matrix, -0.305, 2.75, 0.3);
    const walk = walks.add(position, 0xf4f6ff, -1);
    const hand = hands.add(position, 0xff8a1e, 0);
    pedestrianHeads.get(pedKey).push({ walk, hand });
    housings.push(placed(pedHousing, matrix, T(-0.19, 2.75, 0.3)));
    const lanes = e.lane_offsets.slice(0, 3);
    poles.push(placed(pole, matrix));
    if (lanes.length) {
      const reach = poleLat - Math.min(...lanes) + 0.6;
      const mast = arm(reach);
      poles.push(placed(mast, matrix));
      mast.dispose();
    }
    const heads = lanes.map((off) => poleLat - off);
    heads.push(0.35); // a second head on the pole, at eye level
    const key = `${inter.id}|${head}`;
    if (!vehicleHeads.has(key)) vehicleHeads.set(key, []);
    const lamps = [];
    // Additive glows can share draws along a mast, but must sort at that mast's depth
    // relative to glass and weather, even when other signals are much closer or farther away.
    const glows = new SignalBatch("Traffic signal glows", new THREE.PlaneGeometry(1, 1), glowMaterial);
    heads.forEach((dz, i) => {
      const onPole = i === heads.length - 1;
      const y = onPole ? 3.4 : 5.25,
        z = onPole ? -0.35 : -dz;
      const x = onPole ? -0.2 : 0;
      housings.push(placed(housing, matrix, T(x, y, z)));
      plates.push(placed(backplate, matrix, T(x + 0.2, y, z)));
      if (!onPole) poles.push(placed(hanger, matrix, T(x, 5.9, z)));
      // (the left arrow: under the head over the left lane)
      const withArrow = hasArrow && i === 0;
      if (withArrow) {
        housings.push(placed(arrowHousing, matrix, T(x, y - 0.9, z)));
        plates.push(placed(arrowPlate, matrix, T(x + 0.2, y - 0.9, z)));
      }
      for (let k = 0; k < (withArrow ? 5 : 3); k++) {
        const ly = y + 0.34 - k * 0.34;
        housings.push(placed(hood, matrix, T(x - 0.28, ly + 0.15, z)));
        const arrow = k >= 3;
        const batch = arrow ? arrows : balls;
        const index = batch.add(at(matrix, x - 0.185, ly, z), colors[k], 0.04);
        const position = new THREE.Vector3(x - 0.3, ly, z).applyMatrix4(matrix);
        const size = arrow ? 0.7 : 1.1;
        const glow = glows.add(new THREE.Matrix4().makeScale(size, size, size).setPosition(position), colors[k], 0);
        lamps.push({ bit: 1 << k, batch, index, glow });
      }
    });
    if (shadows) {
      const mast = [...poles.slice(firstPole), ...housings.slice(firstHousing), ...plates.slice(firstPlate)];
      shadows.add(shadowGeometry(mast), IDENTITY);
    }
    const glowMesh = glows.mount(group, false);
    glowMesh.userData.drawsSoon = true; // (render/precompile.js)
    glowMesh.visible = false;
    vehicleHeads.get(key).push({ lamps, glows, glowMesh, mask: hasArrow ? 0b11111 : 0b00111 });
  }
  // (named, so a render profile says what each merged mesh is)
  addMerged(group, poles, shadows?.material ?? metal(), "Signal poles", shadows);
  addMerged(
    group,
    housings,
    new THREE.MeshStandardMaterial({ color: 0xd7a91e, roughness: 0.55, metalness: 0.1 }),
    "Signal housings",
    shadows,
  );
  addMerged(
    group,
    plates,
    new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.7 }),
    "Signal backplates",
    shadows,
  );
  for (const batch of [balls, arrows, walks, hands]) batch.mount(group);
  const last = new Map();
  const pedestrians = new Map();
  const heads = new Set([...vehicleHeads.keys(), ...pedestrianHeads.keys()].map((key) => key.split("|")[0]));
  return {
    // whether any head stands at an intersection
    has: (intersectionId) => heads.has(String(intersectionId)),
    // the pedestrian heads: walk, flashing hand, or a steady hand, for each group's side
    setPed(intersectionId, pedByGroup, t = 0) {
      const blink = t % 1 < 0.55;
      for (const g of ["A", "B"]) {
        const state = pedByGroup[g];
        const key = `${intersectionId}|${g}`;
        const shown = state === "walk" ? 1 : state === "dont" || (state === "flash" && blink) ? 2 : 0;
        if ((pedestrians.get(key) ?? 0) === shown) continue;
        const heads = pedestrianHeads.get(key);
        if (!heads) continue;
        pedestrians.set(key, shown);
        for (const { walk, hand } of heads) {
          // The faces share a plane. Hide the other face and retain the unlit hand face in the dark.
          walks.setStrength(walk, shown === 1 ? 3 : -1);
          hands.setStrength(hand, shown === 1 ? -1 : shown === 2 ? 3 : 0);
        }
      }
    },
    // `phases`: what each group shows ({ A, B }), or at a junction with an advance green, each
    // approach ("@<edge>": sim/signals.js approachPhase), "dark" while its lights are out
    // (sim/outage.js); `t` blinks a flashing green
    set(intersectionId, phases, t = 0) {
      const blink = t % 1 < 0.5;
      for (const [head, state] of Object.entries(phases)) {
        if (head === "u") continue;
        const key = `${intersectionId}|${head}`;
        const shown = Object.hasOwn(FLASH_MASKS, state)
          ? blink
            ? FLASH_MASKS[state]
            : 0
          : Object.hasOwn(SIGNAL_MASKS, state)
            ? SIGNAL_MASKS[state]
            : state
              ? 0
              : SIGNAL_MASKS.red;
        const previous = last.get(key) ?? 0;
        if (previous === shown) continue;
        last.set(key, shown);
        for (const { lamps, glows, glowMesh, mask } of vehicleHeads.get(key) ?? []) {
          if ((previous & mask) === (shown & mask)) continue;
          glowMesh.visible = (shown & mask) !== 0;
          for (const { bit, batch, index, glow } of lamps) {
            if ((previous & bit) === (shown & bit)) continue;
            const on = (shown & bit) !== 0;
            batch.setStrength(index, on ? 5 : 0.04);
            glows.setStrength(glow, on ? 1 : 0);
          }
        }
      }
    },
  };
}

const signPostMaterial = () => new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.4, metalness: 0.8 });
const signBackMaterial = () => new THREE.MeshStandardMaterial({ color: 0x8d9298, roughness: 0.5, metalness: 0.6 });

const IDENTITY = new THREE.Matrix4();
// One mesh of them all, or one for each square of the map: batchStaticMeshes draws those with one call too, and
// each view leaves out the squares it does not see.
const MERGED_CELL_M = 160;
function addMerged(group, geos, material, name, shadows) {
  if (!geos.length) {
    material.dispose();
    return;
  }
  const squares = new Map();
  for (const source of geos) {
    const at = source.getAttribute("position");
    const square = multiDrawAvailable()
      ? `${Math.floor(at.getX(0) / MERGED_CELL_M)},${Math.floor(at.getZ(0) / MERGED_CELL_M)}`
      : "";
    if (!squares.has(square)) squares.set(square, []);
    squares.get(square).push(source);
  }
  for (const sources of squares.values()) {
    const mesh = new THREE.Mesh(mergeGeometries(sources), material);
    mesh.name = name;
    mesh.castShadow = !shadows;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  for (const source of geos) source.dispose();
}

function octagon(r, facing) {
  // in the local YZ plane facing -x (facing = -1) or +x (+1); u runs along +z seen from the front
  const pos = [0, 0, 0],
    uv = [0.5, 0.5],
    idx = [];
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    pos.push(0, Math.sin(a) * r, -facing * Math.cos(a) * r);
    uv.push(0.5 + Math.cos(a) / 2, 0.5 + Math.sin(a) / 2);
  }
  for (let i = 0; i < 8; i++) idx.push(0, 1 + i, 1 + ((i + 1) % 8));
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Keep each post paired with its back for the shadow batch. The face atlas groups by cached texture.
function collectSigns(hardware, signs, pole, face, back, textureFor) {
  for (const sign of signs) {
    const matrix = placement(sign.x, sign.y, 0, sign.heading);
    hardware.posts.push(placed(pole, matrix));
    hardware.backs.push(placed(back, matrix));
    const texture = textureFor(sign);
    if (!hardware.faces.has(texture)) hardware.faces.set(texture, []);
    hardware.faces.get(texture).push(placed(face, matrix));
  }
  for (const g of [pole, face, back]) g.dispose();
}

function buildStopSigns(map, hardware, text) {
  const signs = sceneryFor(map).stopSigns;
  if (!signs.length) return;
  const pole = new THREE.CylinderGeometry(0.035, 0.035, 2.35, 8).translate(0, 1.175, 0);
  const face = octagon(0.38, -1).translate(-0.07, 2.25, 0);
  const back = octagon(0.38, 1).translate(-0.06, 2.25, 0);
  collectSigns(hardware, signs, pole, face, back, () => stopSignTexture(text));
}

// The printed faces of every kind of sign drawn into one atlas, a 256-texel cell each (the
// crosswalk's 128-texel face scaled up), and merged into one cut-out mesh: one draw a pass for every
// stop, crosswalk and zone sign on the map instead of one per kind. The faces keep their own
// shapes, so the cut-out only trims each face's own transparent corners.
export const SIGN_CELL = 256;
export function signFaceAtlas(textures) {
  const n = textures.length;
  const cols = n <= 1 ? 1 : n <= 2 ? 2 : 4;
  const rows = THREE.MathUtils.ceilPowerOfTwo(Math.ceil(n / cols));
  const canvas = document.createElement("canvas");
  canvas.width = cols * SIGN_CELL;
  canvas.height = rows * SIGN_CELL;
  const ctx = canvas.getContext("2d");
  const rects = new Map();
  textures.forEach((texture, i) => {
    const x = (i % cols) * SIGN_CELL,
      y = Math.floor(i / cols) * SIGN_CELL;
    ctx.drawImage?.(texture.image, x, y, SIGN_CELL, SIGN_CELL);
    // (half a texel in from the cell's edge, so filtering stays on this face)
    rects.set(texture, [
      (x + 0.5) / canvas.width,
      1 - (y + SIGN_CELL - 0.5) / canvas.height,
      (x + SIGN_CELL - 0.5) / canvas.width,
      1 - (y + 0.5) / canvas.height,
    ]);
  });
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = Math.max(1, ...textures.map((t) => t.anisotropy ?? 1));
  return { texture: atlas, rects };
}

function addSignFaces(group, faces) {
  if (!faces.size) return;
  const { texture, rects } = signFaceAtlas([...faces.keys()]);
  const geos = [];
  for (const [source, placedFaces] of faces) {
    const [u0, v0, u1, v1] = rects.get(source);
    for (const g of placedFaces) {
      const uv = g.getAttribute("uv");
      for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
      geos.push(g);
    }
  }
  // Sign faces shine back the headlights at night.
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    alphaTest: 0.5,
    roughness: 0.45,
    emissive: 0xffffff,
    emissiveMap: texture,
  });
  glowsAtNight(material, 0.05, 0.45);
  addMerged(group, geos, material, "Sign faces");
}

// Crosswalk signs at marked crosswalks between junctions (map/scenery.js places them): a square
// sign on a post at the curb, facing the traffic coming toward the crosswalk.
function buildCrosswalkSigns(map, hardware) {
  const signs = sceneryFor(map).crosswalkSigns;
  if (!signs.length) return;
  // Keep the full walking figure legible above a parked truck from the hood camera.
  const pole = new THREE.CylinderGeometry(0.035, 0.035, 2.98, 8).translate(0, 1.49, 0);
  const face = new THREE.PlaneGeometry(0.78, 0.78).rotateY(-Math.PI / 2).translate(-0.07, 2.67, 0);
  const back = new THREE.PlaneGeometry(0.78, 0.78).rotateY(Math.PI / 2).translate(-0.06, 2.67, 0);
  collectSigns(hardware, signs, pole, face, back, crosswalkSignTexture);
}

// School and playground zone signs where each zone starts and ends (map/scenery.js places them): a
// square face on a post at the curb, facing the traffic going into the zone.
function buildZoneSigns(map, hardware) {
  const signs = sceneryFor(map).zoneSigns;
  if (!signs.length) return;
  const pole = new THREE.CylinderGeometry(0.035, 0.035, 2.6, 8).translate(0, 1.3, 0);
  const face = new THREE.PlaneGeometry(0.8, 0.8).rotateY(-Math.PI / 2).translate(-0.07, 2.3, 0);
  const back = new THREE.PlaneGeometry(0.62, 0.62).rotateY(Math.PI / 2).translate(-0.06, 2.3, 0);
  collectSigns(hardware, signs, pole, face, back, ({ kind, end }) => zoneSignTexture(kind, end));
}

// Yield signs at roundabout entries: a white inverted triangle with a red border, on a post at the
// right curb just before the yield line. The face is one triangle printed from the sign-face atlas
// (one draw for every sign's face, not a red and a white mesh), with a grey back like the others.
function buildYieldSigns(map, hardware) {
  const signs = sceneryFor(map).yieldSigns;
  if (!signs.length) return;
  const r = 0.45;
  // in the local YZ plane, point down, facing -x (the traffic) or +x (a back); u runs along +z seen
  // from the front, as on the other faces
  const tri = (x, facing) => {
    const { u, v, r: R } = YIELD_FACE;
    const g = new THREE.BufferGeometry();
    const corners = [
      [0, -r, 0, u, v - R],
      [0, r / 2, r * 0.866, u + 0.866 * R, v + R / 2],
      [0, r / 2, -r * 0.866, u - 0.866 * R, v + R / 2],
    ];
    g.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        corners.flatMap((c) => c.slice(0, 3)),
        3,
      ),
    );
    g.setAttribute(
      "uv",
      new THREE.Float32BufferAttribute(
        corners.flatMap((c) => c.slice(3)),
        2,
      ),
    );
    g.setIndex(facing < 0 ? [0, 1, 2] : [0, 2, 1]);
    g.computeVertexNormals();
    return g.translate(x, 2.2, 0);
  };
  const pole = new THREE.CylinderGeometry(0.035, 0.035, 2.3, 8).translate(0, 1.15, 0);
  const face = tri(-0.07, -1);
  const back = tri(-0.06, 1);
  collectSigns(hardware, signs, pole, face, back, yieldSignTexture);
}
