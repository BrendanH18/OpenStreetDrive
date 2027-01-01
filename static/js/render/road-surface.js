// What a street is made of: the asphalt, the curbs and the sidewalks, as materials. The geometry
// (roads.js) says where each patch of road lies in its street, and the shaders work out from that what
// years of traffic, frost and repairs have done there: tyre-polished wheel paths, seams where the paver
// stopped, sealed and open cracks, patches and service trenches with tarred edges, oil and rubber where
// cars wait, grit along the gutters. Nothing repeats, because every street draws its own from its seed,
// and nothing needs geometry or a texture of its own. Lines finer than a pixel are drawn as the share of
// the pixel they cover, so they fade with distance and never shimmer.
//
// Render-only: none of it is anywhere the simulation looks. Hazards it does know (potholes, puddles,
// black ice) have their own meshes, and nothing here is as dark or as deep as they are.

import { extendShader } from "./material-shader.js";
import * as THREE from "three";
import { lighting } from "./atmosphere.js";
import { hash01 } from "./geo.js";
import { wetReflective } from "./reflection.js";
import {
  ASPHALT_TILE,
  CRACK_TILE,
  CURB_TILE,
  WEAR_TILE,
  asphaltSurface,
  asphaltTexture,
  concreteSurface,
  concreteTexture,
  crackSealTexture,
  curbSurface,
  curbTexture,
  macroTexture,
  withMacroVariation,
} from "./textures.js";
import { snowable } from "./weather.js";
import { CURB, GUTTER } from "../map/streets.js";

export { ASPHALT_TILE }; // meters per asphalt texture tile
export const ARTERIAL = new Set([
  "primary",
  "secondary",
  "tertiary",
  "primary_link",
  "secondary_link",
  "tertiary_link",
]);

// Asphalt vertex attributes: aLane = (position in lane widths from the first lane's edge, lanes to
// its left, lanes to its right); aCurb = (meters from the left and right curbs). aAge (0 new to 1 old)
// is the street's surface age. aRoad = (meters along the street, where traffic stops driving along it
// and against it, and the street's own seed, a whole number of 1024ths, plus 1 on a main street). Junction fills and
// roundabouts keep the defaults: outside every lane, far from a curb and in no street's frame.
// Only crossing treads add aCrossing, the signed distance in metres along the road from the stripe centre.
const NO_STOP = 1e5;
export const ROAD_ATTRIBUTES = {
  aLane: [0, -1, -1],
  aCurb: [99, 99],
  aAge: [0.5],
  aRoad: [0, NO_STOP, -NO_STOP, -1],
};
// aWalk: position across a sidewalk, 0 at its street side to 1 at its far side, and its width in metres. On a
// letdown (LETDOWN_DEEP): 2 at the curb to 3 where it meets the level walk, and how far along it is from its middle,
// 1 (or -1) where its flat ends and 2 (or -2) at the end of the flare beside that.
export const WALK_ATTRIBUTES = { aWalk: [0.5, 1.5] };
// How much of the width of a sidewalk beside the curb, with no grass between them, slopes down at a letdown.
export const LETDOWN_DEEP = 0.4;

// How old a street's asphalt looks, by hash: arterials are resurfaced more often, so they are
// darker and newer on the whole than side streets.
export function streetAge(e) {
  const k = hash01(e.id, 500);
  return ARTERIAL.has(e.cls) ? 0.15 + 0.5 * k : 0.3 + 0.7 * k;
}

// aRoad at station `s` of an edge; `twin` is the other direction of a two-way street, whose stop line is
// measured from its own start.
export function roadFrame(e, twin = null) {
  const stop = (edge) => (Number.isFinite(edge?.control?.s_line) ? edge.control.s_line : NO_STOP);
  const ahead = stop(e),
    back = twin ? e.cum.at(-1) - stop(twin) : -NO_STOP;
  const style = (ARTERIAL.has(e.cls) ? 1 : 0) + Math.floor(1023 * hash01(e.id, 501)) / 1024;
  return (s) => [s, ahead, back, style];
}

// How each city's streets wear: cracks and seams, patches and trenches, grit along the edges, and how
// warm the stone in the mix is. Deep frost and road salt break Québec's and the Prairies' streets up; the
// coast's stay whole; the Prairies' are dusty with the winter's sand.
export const CITY_ROADS = Object.freeze({
  kitsilano: [0.85, 0.9, 0.7, 0.3],
  mount_pleasant: [0.9, 1, 0.75, 0.3],
  victoria: [0.75, 0.75, 0.7, 0.45],
  toronto: [1, 1.35, 0.9, 0.35],
  montreal: [1.35, 1.5, 1.1, 0.4],
  quebec_city: [1.25, 1.25, 1.1, 0.3],
  ottawa: [1.15, 1.2, 1, 0.35],
  halifax: [1.05, 1, 0.9, 0.15],
  winnipeg: [1.35, 1.2, 1.35, 0.7],
  calgary: [1.05, 0.9, 1.5, 0.75],
  edmonton: [1.2, 1.05, 1.45, 0.65],
  saskatoon: [1.2, 1, 1.5, 0.8],
});
// (one city to a page: every piece of asphalt on the map shares it, so a bus lane's tint shows the same
// cracks and patches as the road under it)
const roadCity = { value: new THREE.Vector4(1, 1, 1, 0.35) };
export function setRoadCity(city) {
  roadCity.value.set(...(Object.hasOwn(CITY_ROADS, city) ? CITY_ROADS[city] : [1, 1, 1, 0.35]));
}

// High and Ultra draw everything; Low, whose road fills as much of a much slower phone, leaves out the open
// cracks, trenches and oil spots, the broken sidewalk slabs and the paint's grit (road-marks.js).
let detail = true;
const detailed = new Set();
export function setRoadDetail(quality) {
  const next = quality !== "low";
  if (next === detail) return;
  detail = next;
  for (const material of detailed) markDetail(material);
}
function markDetail(material) {
  material.defines ??= {};
  if (detail) material.defines.ROAD_DETAIL = "";
  else delete material.defines.ROAD_DETAIL;
  material.needsUpdate = true;
}
function forgetDetail({ target }) {
  detailed.delete(target);
  target.removeEventListener("dispose", forgetDetail);
}
// Have a material follow the quality setting through its ROAD_DETAIL define.
export function withRoadDetail(material) {
  detailed.add(material);
  material.addEventListener("dispose", forgetDetail);
  markDetail(material);
  return material;
}

// Shared by the three materials: `band` is the share of a pixel `px` wide, `d` from the middle of a line,
// that the line covers (all or none of it up close, less and less far off), and `roadRandom` four random
// numbers for a cell of a street.
const COVER_GLSL = `
float band( float d, float halfWidth, float px ) {
  return clamp( ( min( d + 0.5 * px, halfWidth ) - max( d - 0.5 * px, - halfWidth ) ) / px, 0.0, 1.0 );
}
vec4 roadRandom( float cell, float salt ) {
  vec4 p = fract( vec4( cell + 0.5, salt, cell * 0.37 + salt, salt * 1.7 - cell ) * vec4( 0.1031, 0.1030, 0.0973, 0.1099 ) );
  p += dot( p, p.wzxy + 33.33 );
  return fract( ( p.xxyz + p.yzzw ) * p.zywx );
}`;

const ROAD_PARS = `
uniform sampler2D crackMap, wearMacro;
uniform float roadWet;
uniform vec4 roadCity;
varying vec3 vLane;
varying vec2 vCurb;
varying float vAge;
varying vec4 vRoad;
#ifdef CROSSING_TREAD
  varying float vCrossing;
#endif
${COVER_GLSL}
// the two polished bands tyres wear in every lane, about 1.8 m apart (0 outside the lanes)
float roadWheelPath() {
  float laneIn = step( - vLane.y - 0.001, vLane.x ) * step( vLane.x, vLane.z + 0.001 );
  float lanePos = fract( vLane.x );
  float wheelLeft = ( lanePos - 0.27 ) / 0.075, wheelRight = ( lanePos - 0.73 ) / 0.075;
  return laneIn * ( exp( - wheelLeft * wheelLeft ) + exp( - wheelRight * wheelRight ) );
}
// a rectangle cut out of the road and filled again: how much of the pixel is inside it, and how much is
// the bead of tar along its edge
vec2 roadCut( vec2 at, vec2 middle, vec2 halfSize, vec2 px ) {
  vec2 d = at - middle;
  vec2 outer = halfSize + 0.03, inner = max( halfSize - 0.022, 0.0 );
  float within = band( d.x, halfSize.x, px.x ) * band( d.y, halfSize.y, px.y );
  float rim = band( d.x, outer.x, px.x ) * band( d.y, outer.y, px.y ) - band( d.x, inner.x, px.x ) * band( d.y, inner.y, px.y );
  return vec2( within, max( rim, 0.0 ) );
}
#ifdef ROAD_DETAIL
  float rutDetail() { return 1.0 - smoothstep( 12.0, 32.0, vViewPosition.z ); }
#endif
// the share of the snow left in place: worn through to wet asphalt in the wheel paths, ragged along
// their edges, scraped thin in streaks by the plough's blade between them, banked in the gutters
float roadSnowTrack( float drift, float streak ) {
  #ifdef CROSSING_TREAD
    // Wear away the snow from ramp to ramp. Outside the track
    // keep the underlying junction surface exactly as it was.
    float walk = 1.0 - smoothstep( 1.0, 2.4, abs( vCrossing ) + ( drift - 0.5 ) * 1.2 );
    if ( walk <= 0.0 ) discard;
    // The underlying road already has wheel tracks. Repeating them
    // here would cut them off abruptly over a junction fill.
    return 1.0 - 0.91 * walk;
  #else
    float gutter = 1.0 - smoothstep( 0.2, 0.9, min( vCurb.x, vCurb.y ) );
    float wheel = min( roadWheelPath(), 1.0 );
    float pressure = wheel + ( streak - 0.5 ) * 0.42 + ( drift - 0.5 ) * 0.2;
    float bank = 1.0 + 0.7 * gutter;
    #ifdef ROAD_DETAIL
      // The tyres throw slush out to either side. Break the ridges into
      // clumps along the track, keeping the centre pressed clear.
      float ridge = smoothstep( 0.01, 0.18, wheel ) * ( 1.0 - smoothstep( 0.45, 0.88, wheel ) );
      ridge *= rutDetail();
      pressure += ridge * ( streak - 0.5 + 0.5 * ( drift - 0.5 ) );
      bank += 0.65 * ridge;
    #endif
    float bare = smoothstep( 0.16, 0.5, pressure );
    float scraped = smoothstep( 0.5, 0.68, streak ) * step( 0.0, vRoad.w ) * ( 1.0 - gutter );
    return ( 1.0 - 0.94 * bare ) * ( 1.0 - 0.4 * scraped ) * bank;
  #endif
}
// Road grit stains the drifts unevenly at the gutter, and the tyres turn the snow beside
// their tracks to grey-brown slush. Clean snow stays along the lane and above the junction fills.
vec3 shoulderSnow( float drift, float streak ) {
  float edge = 1.0 - smoothstep( 0.1, 1.25, min( vCurb.x, vCurb.y ) );
  float grit = edge * smoothstep( 0.12, 0.75, drift );
  float slush = smoothstep( 0.02, 0.4, roadWheelPath() ) * ( 0.55 + 0.6 * streak );
  vec3 snow = mix( vec3( 0.9, 0.92, 0.95 ), vec3( 0.42, 0.39, 0.34 ), grit );
  return mix( snow, vec3( 0.4, 0.375, 0.34 ), clamp( slush, 0.0, 0.85 ) );
}
#define SNOW_TINT shoulderSnow( snowN, roadStreak )
#define SNOW_TRACK roadSnowTrack( snowN, roadStreak )
#define PUDDLE_BIAS puddleBias`;

const ROAD_WEAR = `
float wheelPath = roadWheelPath();
float laneIn = step( - vLane.y - 0.001, vLane.x ) * step( vLane.x, vLane.z + 0.001 );
float lanePos = fract( vLane.x );
float curbDist = min( vCurb.x, vCurb.y );
// in the street's own frame: metres along it and across it from its left curb (elsewhere, the map's)
float inStreet = step( 0.0, vRoad.w );
// (rounded: a hash of the interpolated number would turn its last bit into noise)
float roadStyle = floor( vRoad.w * 1024.0 + 0.5 );
float mainRoad = step( 1024.0, roadStyle );
float roadKey = roadStyle - 1024.0 * mainRoad, roadSeed = roadKey / 1024.0;
vec2 roadAt = mix( vMapUv * ${ASPHALT_TILE.toFixed(1)}, vec2( vRoad.x, vCurb.x ), inStreet );
vec2 roadPx = max( fwidth( roadAt ), vec2( 1e-4 ) );
// broad drifts, metre-wide clumps, and streaks drawn out along the way the traffic runs
vec3 roadDrift = texture2D( wearMacro, roadAt * 0.031 + roadSeed * vec2( 3.1, 1.7 ) ).rgb;
float roadStreak = texture2D( wearMacro, roadAt * vec2( 0.021, 0.19 ) + roadSeed ).b;
#ifdef ROAD_DETAIL
  vec3 roadWear = texture2D( crackMap, roadAt * ${(1 / WEAR_TILE).toFixed(5)} + roadSeed * vec2( 5.3, 3.7 ) ).rgb;
#else
  const vec3 roadWear = vec3( 0.0 );
#endif
// (older streets have cracked and been sealed more; a newly paved one hardly at all)
float crackSeal = texture2D( crackMap, roadAt * ${(1 / CRACK_TILE).toFixed(5)} + roadSeed * vec2( 7.1, 2.9 ) ).r * smoothstep( 0.1, 0.7, vAge );
crackSeal = smoothstep( 0.3, 0.62, crackSeal );
float worn = clamp( vAge * roadCity.x, 0.0, 1.2 );
float crackOpen = roadWear.g * smoothstep( 0.2, 0.95, worn ) * smoothstep( 0.44, 0.6, roadDrift.g );
float gutterGrime = 1.0 - smoothstep( 0.05, 0.6, curbDist );
// the gutter pan: a strip of concrete along the curb, with a crisp seam where the asphalt meets it
float panW = fwidth( curbDist ) + 1e-4;
float gutterPan = 1.0 - smoothstep( ${GUTTER.toFixed(2)} - panW, ${GUTTER.toFixed(2)} + panW, curbDist );
float panSeam = band( curbDist - ${GUTTER.toFixed(2)}, 0.012, panW ) * inStreet;

// Repairs, each in its own stretch of the street: a patch, a service trench from the curb to the middle
// or right across, and on some streets a long cut along a buried pipe.
float cutIn = 0.0, cutTar = 0.0;
vec3 cutTone = vec3( 1.0 );
if ( inStreet > 0.5 ) {
  float across = vCurb.x + vCurb.y;
  float ragged = ( roadStreak - 0.5 ) * 0.06;
  vec2 cutAt = roadAt + ragged;
  float cell = floor( roadAt.x / 16.0 );
  vec4 r = roadRandom( cell, roadKey * 0.913 ), q = roadRandom( cell, roadKey * 0.377 + 51.0 );
  if ( r.x < ( 0.08 + 0.4 * vAge ) * roadCity.y ) {
    vec2 halfSize = vec2( 0.55 + 2.4 * r.y * r.y, 0.35 + 0.75 * r.z );
    float room = max( 0.0, across * 0.5 - halfSize.y - 0.55 );
    vec2 cut = roadCut( cutAt, vec2( ( cell + 0.25 + 0.5 * r.w ) * 16.0, across * 0.5 + ( q.x * 2.0 - 1.0 ) * room ), halfSize, roadPx );
    cutIn = cut.x;
    cutTar = cut.y;
    cutTone = mix( vec3( 0.7, 0.7, 0.71 ), vec3( 1.17, 1.15, 1.1 ), step( 0.55, q.y ) * ( 0.4 + 0.6 * q.z ) );
  }
#ifdef ROAD_DETAIL
  cell = floor( roadAt.x / 41.0 );
  r = roadRandom( cell, roadKey * 0.611 + 7.0 );
  if ( r.x < 0.34 * roadCity.y ) {
    float whole = step( 0.6, r.y );
    vec2 halfSize = vec2( 0.24 + 0.2 * r.z, across * 0.25 * ( 1.0 + whole ) - ${GUTTER.toFixed(2)} * ( 0.5 + 0.5 * whole ) );
    float middle = mix( across * ( r.w < 0.5 ? 0.25 : 0.75 ) + ( r.w < 0.5 ? 0.5 : -0.5 ) * ${GUTTER.toFixed(2)}, across * 0.5, whole );
    vec2 cut = roadCut( cutAt, vec2( ( cell + 0.2 + 0.6 * fract( r.w * 7.0 ) ) * 41.0, middle ), halfSize, roadPx );
    cutTone = mix( cutTone, vec3( 0.76, 0.76, 0.77 ), cut.x );
    cutIn = max( cutIn, cut.x );
    cutTar = max( cutTar * ( 1.0 - cut.x ), cut.y );
  }
  cell = floor( roadAt.x / 70.0 + roadSeed );
  r = roadRandom( cell, 19.0 );
  q = roadRandom( 3.0, roadKey * 0.733 );
  if ( q.x < 0.36 * roadCity.y && r.x < 0.7 && across > 5.0 ) {
    float middle = mix( 1.3, across - 1.3, q.y );
    vec2 cut = roadCut( cutAt, vec2( ( cell + 0.5 - roadSeed ) * 70.0 + ( r.y - 0.5 ) * 16.0, middle ), vec2( 26.0 * ( 0.4 + 0.6 * r.z ), 0.32 + 0.22 * q.z ), roadPx );
    cutTone = mix( cutTone, vec3( 0.86, 0.86, 0.87 ), cut.x );
    cutIn = max( cutIn, cut.x );
    cutTar = max( cutTar * ( 1.0 - cut.x ), cut.y );
  }
#endif
}
cutIn *= 1.0 - gutterPan;
cutTar *= 1.0 - gutterPan;
crackOpen *= 1.0 - cutIn;
crackSeal *= 1.0 - cutIn;

// Seams: between one pass of the paver and the next, a hand's breadth off the lane line, and right
// across where a day's paving stopped. Each day's stretch of each lane is a shade of its own.
float dayAt = roadAt.x / 47.0 + roadSeed * 5.0;
vec4 day = roadRandom( floor( dayAt ) + 31.0 * floor( vLane.x - 0.07 ), roadKey * 0.71 );
float seam = band( ( fract( vLane.x - 0.07 + 0.5 ) - 0.5 ) * 3.4, 0.013, roadPx.y ) * laneIn * smoothstep( 0.4, 0.62, roadDrift.g + 0.25 * vAge );
seam = max( seam, band( ( fract( dayAt + 0.5 ) - 0.5 ) * 47.0, 0.016, roadPx.x ) * inStreet );
seam *= ( 1.0 - cutIn ) * ( 1.0 - gutterPan );

// Where cars wait for the line ahead: how near it is.
float toStop = vLane.x >= 0.0 ? vRoad.y - vRoad.x : vRoad.x - vRoad.z;
float waiting = laneIn * step( -0.5, toStop ) * ( 1.0 - smoothstep( 2.0, 17.0, toStop ) );
// drips from engines and exhausts down the middle of each lane, broken up along it
float dripAt = ( lanePos - 0.5 ) / 0.09;
float dripBreak = smoothstep( 0.32, 0.66, roadStreak );
float oilDrip = laneIn * exp( - dripAt * dripAt ) * dripBreak * ( 1.0 - gutterPan );
float oilSpot = laneIn * roadWear.b * exp( - dripAt * dripAt * 0.3 ) * ( 0.2 + 0.8 * waiting ) * ( 1.0 - gutterPan );
// sand, dust and crumbs of stone the traffic throws clear, along the gutter
float edgeGrit = ( 1.0 - smoothstep( 0.35, 1.5 - 0.4 * mainRoad, curbDist ) ) * inStreet * smoothstep( 0.3, 0.62, 0.55 * roadStreak + 0.45 * roadDrift.b ) * roadCity.z;

float stone = dot( diffuseColor.rgb, vec3( 0.333 ) );
// age: new surface dark and even, old surface paler and greyer, with more stone showing
vec3 aged = mix( diffuseColor.rgb, vec3( stone ) * vec3( 1.02, 1.0, 0.975 ), 0.5 ) * 1.5;
diffuseColor.rgb = mix( diffuseColor.rgb * 1.02, aged, clamp( vAge, 0.0, 1.0 ) );
diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 1.07, 1.0, 0.91 ), roadCity.w * 0.55 );
diffuseColor.rgb *= 0.93 + 0.14 * mix( 0.5, day.x, inStreet ) + 0.14 * ( roadDrift.r - 0.5 );
diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * cutTone, cutIn );
// tyres polish old asphalt pale and leave rubber on it where they brake; oil darkens the lane's middle
float polish = wheelPath * ( 0.55 + 0.9 * roadStreak );
diffuseColor.rgb *= 1.0 + polish * mix( -0.1, 0.085, clamp( vAge * 1.3, 0.0, 1.0 ) ) - 0.2 * waiting * polish;
diffuseColor.rgb *= ( 1.0 - 0.1 * laneIn * exp( - dripAt * dripAt * 0.35 ) * ( 0.5 + waiting ) ) * ( 1.0 - 0.16 * oilDrip ) * ( 1.0 - 0.55 * oilSpot );
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.25, 0.225, 0.19 ) * ( 0.6 + 5.0 * stone ), 0.42 * edgeGrit * ( 1.0 - 0.6 * roadWet ) );
diffuseColor.rgb *= ( 1.0 - 0.6 * crackSeal ) * ( 1.0 - 0.62 * crackOpen ) * ( 1.0 - ( 0.2 + 0.3 * roadDrift.b ) * seam ) * ( 1.0 - 0.6 * cutTar );
// the pan: concrete of its own, jointed like the curb, stained by what washes down it
vec3 pan = vec3( 0.42, 0.405, 0.375 ) * ( 0.72 + 3.0 * stone ) * ( 0.86 + 0.28 * roadDrift.b );
pan *= 1.0 - 0.3 * band( ( fract( roadAt.x / ${CURB_TILE.toFixed(1)} ) - 0.5 ) * ${CURB_TILE.toFixed(1)}, 0.006, roadPx.x );
pan *= 1.0 - 0.3 * smoothstep( 0.42, 0.7, roadStreak ) * ( 1.0 - smoothstep( 0.02, 0.2, curbDist ) );
diffuseColor.rgb = mix( diffuseColor.rgb, pan, gutterPan );
diffuseColor.rgb *= ( 1.0 - 0.16 * gutterGrime ) * ( 1.0 - 0.5 * panSeam );
// rain runs off the crown and stands along the curb
float ponding = roadWet * ( 1.0 - smoothstep( 0.15, 0.75, curbDist ) ) * smoothstep( 0.3, 0.6, roadDrift.r );
// puddles gather in the ruts and along the gutters, not on the crown
float puddleBias = inStreet * ( 0.1 * ( 1.0 - smoothstep( 0.3, 1.3, curbDist ) ) + 0.05 * min( wheelPath, 1.0 ) * vAge + 0.05 * cutIn - 0.045 * smoothstep( 1.3, 3.2, curbDist ) );
#ifndef CROSSING_TREAD
#ifdef ROAD_DETAIL
  // Water fills the worn wheel paths in broken stretches. Where it covers the
  // aggregate, smooth the stones and sharpen the same patch of reflection.
  if ( rainRings > 0.0 ) {
    float runoff = 0.7 * roadStreak + 0.3 * roadDrift.b + 0.08 * vAge;
    float rutFilm = rutDetail() * smoothstep( 0.03, 0.55, wheelPath ) * smoothstep( 0.28, 0.58, runoff - 3.0 * ( stone - 0.06 ) );
    ponding = max( ponding, 0.9 * rutFilm );
    puddleBias += 0.16 * rutFilm;
  } else if ( uSnow > 0.0 ) {
    // Let the same grain break up the slush at the edges of the ruts.
    roadStreak += rutDetail() * wheelPath * clamp( ( stone - 0.095 ) * 10.0, -0.35, 0.35 );
  }
#endif
#endif
diffuseColor.rgb *= 1.0 - 0.22 * ponding;
// (what shows between the snow is wet)
float thaw = smoothstep( 0.0, 0.2, uSnow );
diffuseColor.rgb *= 1.0 - 0.42 * thaw;`;

// The road surface (see ROAD_ATTRIBUTES).
export function asphaltMaterial() {
  const { normalMap, roughnessMap } = asphaltSurface();
  const material = new THREE.MeshStandardMaterial({
    map: asphaltTexture(),
    normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap,
    aoMap: roughnessMap,
    aoMapIntensity: 0.8,
    roughness: 0.92,
    metalness: 0,
  });
  // Each patch inserts immediately after map_fragment. Install snow
  // first so the gutter, sealant and aggregate stay underneath it.
  snowable(material, "asphalt");
  roadWear(withRoadDetail(material));
  return wetReflective(withMacroVariation(material, 0.0286, 0.16), 1);
}

// Everything the traffic, the weather and the repair crews leave on the asphalt (ROAD_WEAR), over the
// aggregate and under the snow (SNOW_TRACK, read by snowable in weather.js) and the water (PUDDLE_BIAS,
// read by wetReflective in reflection.js).
function roadWear(material) {
  const cracks = crackSealTexture();
  const macro = macroTexture();
  extendShader(material, "road-wear-v8", (shader) => {
    shader.uniforms.crackMap = { value: cracks };
    shader.uniforms.wearMacro = { value: macro };
    shader.uniforms.roadWet = lighting.wet;
    shader.uniforms.roadCity = roadCity;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec3 aLane;
        attribute vec2 aCurb;
        attribute float aAge;
        attribute vec4 aRoad;
        varying vec3 vLane;
        varying vec2 vCurb;
        varying float vAge;
        varying vec4 vRoad;
        #ifdef CROSSING_TREAD
          attribute float aCrossing;
          varying float vCrossing;
        #endif`,
      )
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        vLane = aLane;
        vCurb = aCurb;
        vAge = aAge;
        vRoad = aRoad;
        #ifdef CROSSING_TREAD
          vCrossing = aCrossing;
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <map_pars_fragment>", `#include <map_pars_fragment>${ROAD_PARS}`)
      .replace("#include <map_fragment>", `#include <map_fragment>${ROAD_WEAR}`)
      // (a film of water fills in the grain of the stones)
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        normal = normalize( mix( normal, nonPerturbedNormal, max( 0.6 * roadWet, ponding ) ) );`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor *= ( 1.0 - 0.2 * polish ) * ( 1.0 - 0.45 * max( crackSeal, cutTar ) ) * ( 1.0 - 0.25 * max( oilDrip, oilSpot ) ) * ( 1.0 - 0.1 * ( 1.0 - vAge ) );
        roughnessFactor = mix( roughnessFactor, 0.88, gutterPan * ( 1.0 - roadWet ) );
        roughnessFactor = mix( roughnessFactor, 0.38, thaw * ( 1.0 - snowCover ) );
        roughnessFactor = mix( roughnessFactor, 0.04, ponding );`,
      );
  });
}

// The curb: `face` is the raised one, its uv in CURB_TILE metres along the street and up the face and over
// its top; the other is the flat strip under it, which shows alone round the corners.
export function curbMaterial({ color = 0xaaa69c, face = false } = {}) {
  const { normalMap, roughnessMap } = curbSurface();
  const material = new THREE.MeshStandardMaterial({
    map: curbTexture(),
    normalMap,
    roughnessMap,
    aoMap: roughnessMap,
    aoMapIntensity: 0.6,
    roughness: 0.88,
    color,
  });
  const macro = macroTexture();
  if (face) material.defines = { ...material.defines, CURB_FACE: "" };
  snowable(material, "curb");
  return extendShader(material, `curb-v2-${face ? "face" : "flat"}`, (shader) => {
    shader.uniforms.curbMacro = { value: macro };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <map_pars_fragment>",
        `#include <map_pars_fragment>\nuniform sampler2D curbMacro;${COVER_GLSL}`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        // each length between joints cast on its own, the joint a dark line a centimetre wide
        float curbAlong = vMapUv.x * ${CURB_TILE.toFixed(1)}, curbUp = vMapUv.y * ${CURB_TILE.toFixed(1)};
        float curbUnit = floor( vMapUv.x + 0.5 );
        vec4 poured = roadRandom( curbUnit, floor( vMapUv.y ) * 0.3 + 3.0 );
        vec3 curbN = texture2D( curbMacro, vec2( curbAlong * 0.043, curbUp * 0.31 ) ).rgb;
        diffuseColor.rgb *= ( 0.93 + 0.14 * poured.x ) * ( 0.88 + 0.24 * curbN.g );
        float curbJoint = band( ( fract( vMapUv.x ) - 0.5 ) * ${CURB_TILE.toFixed(1)}, 0.006, fwidth( curbAlong ) + 1e-4 );
        diffuseColor.rgb *= 1.0 - 0.55 * curbJoint;
        #ifdef CURB_FACE
          // splashed from the road, scuffed by tyres in stretches, and rubbed pale along the edge
          float splash = 1.0 - smoothstep( 0.0, 0.085, curbUp + ( curbN.b - 0.5 ) * 0.06 );
          diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.6, 0.57, 0.52 ), splash );
          float scuff = smoothstep( 0.56, 0.68, curbN.r ) * smoothstep( 0.02, 0.05, curbUp ) * ( 1.0 - smoothstep( 0.1, 0.14, curbUp ) );
          diffuseColor.rgb *= 1.0 - 0.45 * scuff * smoothstep( 0.35, 0.6, curbN.b );
          float curbLip = smoothstep( 0.105, 0.15, curbUp ) * ( 1.0 - smoothstep( 0.15, 0.19, curbUp ) );
          diffuseColor.rgb *= 1.0 + 0.1 * curbLip;
        #endif`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        #ifdef CURB_FACE
          // (the edge is rounded: the light turns over it from the face to the top)
          normal = normalize( normal + 0.9 * smoothstep( 0.105, 0.15, curbUp ) * ( 1.0 - step( 0.1501, curbUp ) ) * ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
        #endif`,
      );
  });
}

// How high a raised curb stands, and its texture coordinates at a station: at the road, along its edge and
// at the back of its top.
export const CURB_M = 0.15;
export const curbUv = (s, up) => [s / CURB_TILE, up / CURB_TILE];
export const CURB_BACK_M = CURB_M + CURB;

const WALK_WEAR = `
// slabs about as wide as they are long: a broad walk is poured two or three abreast
float walkX = walkAcross();
bool walkDown = vWalk.x > 1.5;
float walkWide = walkDown ? 2.9 : max( vWalk.y, 0.1 );
float walkAbreast = max( 1.0, floor( walkWide / 1.45 + 0.5 ) );
float walkRow = walkX * walkAbreast;
vec2 slabCell = vec2( floor( vMapUv.x ), floor( vMapUv.y * 0.25 ) * 7.0 + min( floor( walkRow ), walkAbreast - 1.0 ) );
vec2 slabSize = vec2( 1.5, walkWide / walkAbreast );
vec2 slabAt = vec2( fract( vMapUv.x ), fract( min( walkRow, walkAbreast - 1e-3 ) ) ) * slabSize;
vec2 slabPx = vec2( fwidth( vMapUv.x ) * 1.5, fwidth( walkX ) * walkWide ) + 1e-4;
vec2 slabEdge = min( slabAt, slabSize - slabAt );
// each slab poured on its own day, a shade warmer or cooler than the next
float slab = walkHash( slabCell + 0.5 );
vec4 slabRandom = roadRandom( slabCell.x, slabCell.y * 3.7 + 1.3 );
diffuseColor.rgb *= 0.9 + 0.13 * slab;
diffuseColor.rgb *= mix( vec3( 1.02, 1.0, 0.965 ), vec3( 0.985, 1.0, 1.015 ), walkHash( slabCell + 5.5 ) );
// (one sample of the broad noise: red the puddles, green the soil washed onto the walk, blue mottling)
vec3 walkN = texture2D( macroMap, vGroundXZ * 0.11 ).rgb;
diffuseColor.rgb *= 0.95 + 0.1 * walkN.b;
// a slab taken up and poured again now and then: pale and clean, or filled with asphalt until it is
float walkNew = step( 0.93, slabRandom.x ), walkFill = step( 0.988, slabRandom.x );
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.52, 0.515, 0.49 ), 0.55 * walkNew );
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.105, 0.103, 0.1 ) * ( 0.8 + 0.5 * walkN.b ), walkFill );
// the trowel leaves a smooth border inside each joint, a little darker than the broomed middle
float walkBorder = 1.0 - smoothstep( 0.045, 0.06 + max( slabPx.x, slabPx.y ), min( slabEdge.x, walkAbreast > 1.5 ? slabEdge.y : 1.0 ) );
diffuseColor.rgb *= 1.0 - 0.06 * walkBorder * ( 1.0 - walkFill );
// soil in the joints: the one along a broad walk, and dirt working in from both sides
float walkJoint = walkAbreast > 1.5 ? band( min( walkRow, walkAbreast - walkRow ) < 0.5 ? 1.0 : slabEdge.y, 0.006, slabPx.y ) : 0.0;
diffuseColor.rgb *= 1.0 - 0.42 * walkJoint;
// soil and grime along the edges, in stretches, and a cleaner line down the middle where people walk
float walkSide = min( walkX, 1.0 - walkX ) * walkWide;
float walkWash = ( 1.0 - smoothstep( 0.0, 0.1 + 0.16 * walkN.b, walkSide ) ) * smoothstep( 0.36, 0.62, walkN.g );
diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.72, 0.68, 0.59 ), walkWash );
float walkTread = ( walkX - 0.5 ) / 0.22;
diffuseColor.rgb *= 1.0 + 0.04 * exp( - walkTread * walkTread );
#ifdef ROAD_DETAIL
// a hairline crack across some slabs and a broken corner on others, fading before they could shimmer
{
  float across = slabAt.y / slabSize.y - 0.5;
  float crackX = slabSize.x * ( 0.28 + 0.44 * slabRandom.y ) + across * ( slabRandom.z - 0.5 ) * 1.1;
  crackX += 0.018 * sin( slabAt.y * 21.0 + slab * 20.0 ) + 0.008 * sin( slabAt.y * 57.0 );
  float crack = step( 0.8, slabRandom.w ) * band( slabAt.x - crackX, 0.0025, slabPx.x );
  float corner = slabAt.x + slabAt.y * ( 0.7 + 0.6 * slabRandom.y ) - 0.32 - 0.25 * slabRandom.z + 0.014 * sin( slabAt.x * 43.0 );
  crack = max( crack, step( slabRandom.w, 0.09 ) * band( corner, 0.003, slabPx.x + slabPx.y ) );
  diffuseColor.rgb *= 1.0 - 0.5 * crack * ( 1.0 - walkNew );
}
#endif
// gum and drip stains
vec2 stainCell = floor( vGroundXZ / 0.9 );
vec2 stainAt = fract( vGroundXZ / 0.9 ) - 0.5 - ( vec2( walkHash( stainCell + 3.0 ), walkHash( stainCell + 7.0 ) ) - 0.5 ) * 0.6;
float stain = step( 0.86, walkHash( stainCell ) ) * ( 1.0 - smoothstep( 0.02, 0.05 + 0.1 * walkHash( stainCell + 11.0 ), length( stainAt ) ) );
diffuseColor.rgb *= 1.0 - 0.28 * stain;
// a letdown: concrete scored along the curb where cars cross, darkened by their tyres, between two smooth flares,
// with a tooled joint round it and at each fold
if ( walkDown ) {
  float fall = vWalk.x - 2.0, flare = max( abs( vWalk.y ) - 1.0, 0.0 );
  float fallPx = fwidth( vWalk.x ), sidePx = fwidth( vWalk.y );
  float level = 1.0 - smoothstep( 0.0, sidePx + 1e-4, flare );
  float groove = smoothstep( 0.24, 0.34, abs( fract( fall * 9.0 ) - 0.5 ) );
  groove = mix( groove, 0.4, smoothstep( 0.2, 0.5, fallPx * 9.0 ) );
  float tyres = exp( - pow( ( abs( vWalk.y ) - 0.42 ) / 0.2, 2.0 ) ) * ( 0.6 + 0.8 * walkN.b );
  diffuseColor.rgb *= mix( 0.86, ( 0.76 - 0.2 * groove ) * ( 1.0 - 0.16 * tyres ), level );
  float fold = band( abs( vWalk.y ) - 1.0, flare > 0.0 ? 0.012 : 0.004, sidePx );
  float rim = band( 1.0 - fall - flare, 0.022, fallPx + ( flare > 0.0 ? sidePx : 0.0 ) );
  diffuseColor.rgb *= 1.0 - 0.5 * max( fold, rim );
}
// rain stands in the hollows of old slabs
float walkPuddle = walkWet * smoothstep( 0.62, 0.7, walkN.r * 0.7 + slab * 0.3 );
diffuseColor.rgb *= 1.0 - 0.25 * walkPuddle;`;

// The sidewalk: broomed concrete slabs in a trowelled border, each a little different in tone from the
// next, some of them cracked or poured again; soil washed onto the edges, a cleaner line down the middle,
// scattered stains, puddles in the slab hollows when wet, and in snow a trodden line down the middle.
export function sidewalkMaterial() {
  const { normalMap, roughnessMap } = concreteSurface();
  const material = new THREE.MeshStandardMaterial({
    map: concreteTexture(),
    normalMap,
    roughnessMap,
    aoMap: roughnessMap,
    aoMapIntensity: 0.7,
    roughness: 0.9,
  });
  withRoadDetail(material);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.walkWet = lighting.wet;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec2 aWalk;\nvarying vec2 vWalk;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvWalk = aWalk;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <map_pars_fragment>",
        `#include <map_pars_fragment>
        uniform float walkWet;
        varying vec2 vWalk;
        ${COVER_GLSL}
        float walkHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
        float walkAcross() { return vWalk.x > 1.5 ? ( vWalk.x - 2.0 ) * ${LETDOWN_DEEP.toFixed(1)} : vWalk.x; }
        float roadSnowTrack( float drift ) {
          float tread = ( walkAcross() - 0.5 ) / 0.2 + ( drift - 0.5 ) * 0.9;
          return 1.0 - 0.6 * exp( - tread * tread );
        }
        #define SNOW_TRACK roadSnowTrack( snowN )`,
      )
      .replace("#include <map_fragment>", `#include <map_fragment>${WALK_WEAR}`)
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor *= 1.0 - 0.12 * walkBorder;
        roughnessFactor = mix( roughnessFactor, 0.05, walkPuddle );`,
      );
  };
  material.customProgramCacheKey = () => "sidewalk-wear-v4";
  return wetReflective(snowable(withMacroVariation(material, 0.07, 0.15), "concrete"), 0.35);
}
