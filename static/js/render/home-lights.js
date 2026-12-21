// The light homes give a residential street after dark, without real lights: two draws (one on
// Low), shown only at night (atmosphere.js showsAtNight), so by day they cost nothing.
//
// - Porch lamps (buildings.js houseDetails: userData.porchLamps) light their porch. Thin quads laid
//   on the deck, the steps, the wall around the door, the porch ceiling and the ground before the
//   steps add the lamp's light to each, by distance and angle (Lambert, with an assumed albedo per
//   part), in one merged mesh.
// - Lit rooms spill a faint warm patch on the ground below their ground-floor windows. One strip
//   per wall that faces a street, instanced, lies on the ground along it (High and Ultra; Low
//   leaves the spill out). Its shader works out which room each patch lies under, in the facade
//   shader's own world-space seeding (buildings.js wallMaterial: roomSeed, inUse, onAt, bedtime,
//   shopLit), so only lit windows spill, in their own lamp's colour, and they go dark at bedtime
//   with their window. Shop fronts spill more until the shop closes. scripts/test_home_lights.mjs
//   holds the copy to the facade shader's.
//
// Both are additive and depth-tested, write no depth, cast no shadow and stay out of the wet-road
// mirror; the fog swallows them with distance. The simulation never sees them.

import * as THREE from "three";
import { facadeLayout, FACADE_TILE } from "./textures.js";
import { facadeStyle } from "./buildings.js";
import { LAYER, FOG_PATCHED } from "./scene.js";
import { skipInMirror } from "./reflection.js";
import { lighting, showsAtNight } from "./atmosphere.js";
import { drawnAboveLow } from "./night-lights.js";
import { atOnce } from "../slices.js";

export const PORCH_LIGHT = { intensity: 3.2, reach: 5, color: 0xffc98a };
// How far a room's light reaches onto the ground (m), and how bright it is from a house window and
// from a shop front.
export const SPILL = { depth: 3, house: 0.05, shop: 0.11 };
const SPILL_NEAR_ROAD_M = 40; // walls further from a street than this are not seen from one
const SPILL_FACING_M = 6; // how far out from a wall the facing test looks for the road
const DECAL_Y = 0.035; // the lamp pools' height (citylights.js)
const BAY = FACADE_TILE / 4;

const ALBEDO = {
  deck: new THREE.Color(0x7d746a),
  step: new THREE.Color(0xa9a59c),
  wall: new THREE.Color(0x9a958c),
  ceiling: new THREE.Color(0x8a8580),
  ground: new THREE.Color(0x6b6a60),
};

// Fog that swallows an additive light rather than tinting it (the scene's own height fog and banks
// where scene.js has patched them).
const FOG_PARS = `
#include <fog_pars_fragment>
float homeFogKeep() {
	#ifdef USE_FOG
		${
      FOG_PATCHED
        ? "float fogDepth = vFogDepth * fogHeightScale( fogDensity ) * fogBanks( fogDensity );"
        : "float fogDepth = vFogDepth;"
    }
		return exp( - fogDensity * fogDensity * fogDepth * fogDepth );
	#else
		return 1.0;
	#endif
}`;

function decalMaterial(name, vertexShader, fragmentShader) {
  const material = new THREE.ShaderMaterial({
    name,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uNight: lighting.night,
      uLate: lighting.late,
      uClosed: lighting.closed,
      uTime: lighting.time,
    },
    vertexShader,
    fragmentShader,
    fog: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  return material;
}

// --- Porch lamps ---------------------------------------------------------------------------------

// The quads one porch lamp lights, in sim coordinates: [corners, normal, albedo]. `door` and the
// porch's `boxes` come from map/building-scenery.js houseExterior (via buildings.js).
export function porchQuads({ x, y, z, door, boxes }) {
  const quads = [];
  const nx = door.ux,
    ny = door.uy; // out of the house
  const tx = -ny,
    ty = nx; // along the wall
  const top = (b, z) => {
    const vx = -b.uy,
      vy = b.ux;
    return [
      [-b.hl, -b.hw],
      [b.hl, -b.hw],
      [b.hl, b.hw],
      [-b.hl, b.hw],
    ].map(([a, c]) => [b.cx + b.ux * a + vx * c, b.cy + b.uy * a + vy * c, z]);
  };
  // (the deck's front and the risers face away from the lamp above and behind them: no quads)
  const deck = boxes.find((b) => b.part === "porch");
  const roof = boxes.find((b) => b.part === "porch_roof");
  if (deck) quads.push([top(deck, deck.z1), [0, 0, 1], ALBEDO.deck]);
  for (const step of boxes.filter((b) => b.part === "porch_step"))
    quads.push([top(step, step.z1), [0, 0, 1], ALBEDO.step]);
  // the wall the door is in, from the deck to the porch roof, laid just before the door's face (it
  // stands 6 cm proud of the wall) so the door takes the light too
  const wx = door.cx + nx * (door.hl + 0.005),
    wy = door.cy + ny * (door.hl + 0.005);
  const z0 = deck ? deck.z1 : door.z0,
    z1 = roof ? roof.z0 : door.z1 + 0.3,
    half = 2.1;
  quads.push([
    [
      [wx - tx * half, wy - ty * half, z0],
      [wx + tx * half, wy + ty * half, z0],
      [wx + tx * half, wy + ty * half, z1],
      [wx - tx * half, wy - ty * half, z1],
    ],
    [nx, ny, 0],
    ALBEDO.wall,
  ]);
  if (roof) quads.push([top(roof, roof.z0), [0, 0, -1], ALBEDO.ceiling]);
  // the ground before the porch, the front walk and the lawn beside it, as far as the lamp reaches
  // (the deck hides the part under it)
  const lz = Number.isFinite(z) ? z : door.z1 - 0.42;
  const ground = Math.sqrt(Math.max(1, PORCH_LIGHT.reach ** 2 - (lz - DECAL_Y) ** 2));
  const ox = Number.isFinite(x) ? x : door.cx,
    oy = Number.isFinite(y) ? y : door.cy;
  const near = 0.3,
    far = ground,
    wide = Math.min(3.2, ground);
  quads.push([
    [
      [ox + nx * near - tx * wide, oy + ny * near - ty * wide, DECAL_Y],
      [ox + nx * far - tx * wide, oy + ny * far - ty * wide, DECAL_Y],
      [ox + nx * far + tx * wide, oy + ny * far + ty * wide, DECAL_Y],
      [ox + nx * near + tx * wide, oy + ny * near + ty * wide, DECAL_Y],
    ],
    [0, 0, 1],
    ALBEDO.ground,
  ]);
  return quads;
}

const PORCH_VERTEX = `
attribute vec3 aLamp;
varying vec3 vWorld;
varying vec3 vNormalW;
varying vec3 vLamp;
varying vec3 vAlbedo;
#include <fog_pars_vertex>
void main() {
	vec4 world = modelMatrix * vec4( position, 1.0 );
	vWorld = world.xyz;
	vNormalW = normal;
	vLamp = aLamp;
	vAlbedo = color;
	vec4 mvPosition = viewMatrix * world;
	gl_Position = projectionMatrix * mvPosition;
	#include <fog_vertex>
}`;

const PORCH_FRAGMENT = `
uniform float uNight;
varying vec3 vWorld;
varying vec3 vNormalW;
varying vec3 vLamp;
varying vec3 vAlbedo;
${FOG_PARS}
void main() {
	vec3 L = vLamp - vWorld;
	float d2 = dot( L, L );
	float x = d2 / ${(PORCH_LIGHT.reach * PORCH_LIGHT.reach).toFixed(2)};
	float w = clamp( 1.0 - x * x, 0.0, 1.0 );
	float cosine = max( dot( normalize( vNormalW ), L * inversesqrt( max( d2, 1e-6 ) ) ), 0.0 );
	// (no nearer than 0.6 m, so the wall behind the lamp glows without blooming)
	float irradiance = ${PORCH_LIGHT.intensity.toFixed(2)} * cosine * w * w / max( d2, 0.36 );
	vec3 lamp = vec3( ${new THREE.Color(PORCH_LIGHT.color)
    .toArray()
    .map((v) => v.toFixed(4))
    .join(", ")} );
	gl_FragColor = vec4( vAlbedo * lamp * ( irradiance * uNight * homeFogKeep() / 3.14159265 ), 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`;

export function buildPorchLights(porchLamps = []) {
  return atOnce(porchSteps(porchLamps));
}
// The same in steps (slices.js), a step to every 64 lamps.
function* porchSteps(porchLamps) {
  const positions = [],
    normals = [],
    colors = [],
    lamps = [],
    index = [];
  let done = 0;
  for (const porch of porchLamps) {
    if (!porch?.door || !Array.isArray(porch.boxes)) continue;
    if (![porch.x, porch.y, porch.z].every(Number.isFinite)) continue;
    for (const [corners, n, albedo] of porchQuads(porch)) {
      const base = positions.length / 3;
      for (const [x, y, z] of corners) {
        positions.push(x, z, -y);
        normals.push(Math.round(n[0] * 127), Math.round(n[2] * 127), Math.round(-n[1] * 127));
        colors.push(Math.round(albedo.r * 255), Math.round(albedo.g * 255), Math.round(albedo.b * 255));
        lamps.push(porch.x, porch.z, -porch.y);
      }
      index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    if (++done % 64 === 0) yield;
  }
  if (!index.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  // (normals and albedos in bytes: two fifths less memory than floats)
  geometry.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(normals), 3, true));
  geometry.setAttribute("color", new THREE.BufferAttribute(new Uint8Array(colors), 3, true));
  geometry.setAttribute("aLamp", new THREE.Float32BufferAttribute(lamps, 3));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  const material = decalMaterial("Porch light", PORCH_VERTEX, PORCH_FRAGMENT);
  material.vertexColors = true;
  material.customProgramCacheKey = () => "porch-light-v1";
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "Porch light";
  mesh.userData.porches = porchLamps.length;
  return mesh;
}

// --- Window spill --------------------------------------------------------------------------------

// The ground-floor bays of a facade tile that hold a window, as bits 0 to 3, and bit 4 for a shop
// row (a block's ground storey, lit until the shop closes).
export function spillCode(kind, style) {
  let bits = 0;
  for (const w of facadeLayout(kind, style)) if (w.floor === 0) bits |= 1 << w.bay;
  return bits | (kind === "house" ? 0 : 16);
}

// One strip per wall of a building that faces a street near it: [x0, y0, x1, y1] (sim, with the
// outside on the right), the facade shader's wall plane (floor(2 n.p + 0.5), the room seed's third
// coordinate) and the code above.
export function spillWalls(shapes = [], map = null) {
  return atOnce(spillWallSteps(shapes, map));
}
// The same in steps (slices.js), a step to every 16 buildings.
function* spillWallSteps(shapes, map) {
  const walls = [];
  let done = 0;
  const near = typeof map?.roadDistance === "function" ? (x, y) => map.roadDistance(x, y).distance : () => 0;
  for (const shape of shapes) {
    const { pts, kind } = shape ?? {};
    if ((kind !== "house" && kind !== "block") || !Array.isArray(pts) || pts.length < 3) continue;
    const code = spillCode(kind, facadeStyle(kind, shape.i, shape.h));
    if ((code & 15) === 0) continue;
    // (in the order buildings.js draws the walls, so the frame is the facade's own: the outside
    // of a counter-clockwise footprint, which buildingShapes ensures, is on the right)
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k],
        q = pts[(k + 1) % pts.length];
      const dx = q[0] - p[0],
        dy = q[1] - p[1],
        len = Math.hypot(dx, dy);
      if (!(len > 1.2) || !Number.isFinite(len)) continue;
      // the outward normal (the facade's own, from the wall's winding: geo.js normalOf)
      const nx = dy / len,
        ny = -dx / len;
      // only a wall that faces a street: a step out from it comes nearer the road
      const mx = (p[0] + q[0]) / 2,
        my = (p[1] + q[1]) / 2;
      const d0 = near(mx, my);
      if (d0 > SPILL_NEAR_ROAD_M) continue;
      const toward = Math.min(SPILL_FACING_M / 3, d0 / 2);
      if (map && !(near(mx + nx * SPILL_FACING_M, my + ny * SPILL_FACING_M) < d0 - toward)) continue;
      const plane = Math.floor((p[0] * nx + p[1] * ny) * 2 + 0.5);
      walls.push([p[0], p[1], q[0], q[1], plane, code]);
    }
    if (++done % 16 === 0) yield;
  }
  return walls;
}

const SPILL_VERTEX = `
attribute vec4 aWall; // start x, z and the wall's run x, z (Three axes)
attribute vec2 aSpill; // the wall plane and the code
varying vec2 vWall; // along the wall (the facade's u, m) and out from it (m)
varying float vPlane;
varying float vCode;
#include <fog_pars_vertex>
void main() {
	vec2 run = aWall.zw;
	float len = length( run );
	vec2 along = run / max( len, 1e-4 );
	vec2 away = vec2( - along.y, along.x );
	vec2 xz = aWall.xy + run * position.x + away * ( position.y * ${SPILL.depth.toFixed(2)} );
	vec4 world = modelMatrix * vec4( xz.x, ${DECAL_Y}, xz.y, 1.0 );
	// the facade's u: the position along the wall's tangent, in sim axes (geo.js planarUV)
	vWall = vec2( dot( world.xz, along ), position.y * ${SPILL.depth.toFixed(2)} );
	vPlane = aSpill.x;
	vCode = aSpill.y;
	vec4 mvPosition = viewMatrix * world;
	gl_Position = projectionMatrix * mvPosition;
	#include <fog_vertex>
}`;

const SPILL_FRAGMENT = `
uniform float uNight, uLate, uClosed, uTime;
varying vec2 vWall;
varying float vPlane;
varying float vCode;
${FOG_PARS}
// buildings.js wallMaterial: facadeHash
float facadeHash( vec3 p ) {
	p = fract( p * 0.1031 );
	p += dot( p, p.zyx + 31.32 );
	return fract( ( p.x + p.y ) * p.z );
}
void main() {
	float u = vWall.x, away = vWall.y;
	// (whole numbers again: an interpolated varying can arrive a hair off, and the bits would flicker)
	float code = floor( vCode + 0.5 ), plane = floor( vPlane + 0.5 );
	float bay = floor( fract( u / ${FACADE_TILE.toFixed(1)} ) * 4.0 );
	float window = mod( floor( code / exp2( bay ) ), 2.0 );
	float shop = step( 15.5, code );
	if ( window < 0.5 || uNight <= 0.0 ) discard;
	// the room above this patch, as the facade shader seeds it
	float roomSeed = facadeHash( vec3( floor( u / ${BAY.toFixed(1)} ), 0.0, mod( plane, 4096.0 ) + 0.5 ) );
	float inUse = step( fract( roomSeed * 11.3 ), 0.42 );
	float onAt = fract( roomSeed * 17.9 ) * 0.7;
	float bedtime = fract( roomSeed * 31.7 ) * 0.8;
	inUse *= 1.0 - smoothstep( bedtime, bedtime + 0.05, uLate );
	float shopLit = shop * step( 0.12, uNight ) * ( 1.0 - 0.75 * uClosed );
	float lit = max( inUse * smoothstep( onAt, onAt + 0.08, uNight ), shopLit );
	if ( lit <= 0.0 ) discard;
	float screen = step( 0.94, fract( roomSeed * 23.1 ) ) * ( 1.0 - shop );
	float bulb = fract( roomSeed * 29.7 );
	vec3 lamp = bulb < 0.55 ? vec3( 1.0, 0.68, 0.36 ) : bulb < 0.86 ? vec3( 1.0, 0.83, 0.6 ) : vec3( 0.86, 0.9, 1.0 );
	vec3 tone = mix( lamp, vec3( 0.62, 0.74, 1.0 ), screen );
	tone *= 1.0 - screen * 0.35 * ( 0.5 + 0.5 * sin( uTime * ( 7.0 + 9.0 * roomSeed ) ) * sin( uTime * 3.1 + roomSeed * 40.0 ) );
	// a patch under the window, widening and fading away from the wall
	float halfWidth = mix( 0.75, 1.35, shop ) + 0.3 * away;
	float across = abs( fract( u / ${BAY.toFixed(1)} ) * ${BAY.toFixed(1)} - ${(BAY / 2).toFixed(1)} );
	float pool = ( 1.0 - smoothstep( halfWidth - 0.45, halfWidth + 0.25, across ) )
		* smoothstep( 0.05, 0.55, away ) * exp( - 1.1 * max( away - 0.55, 0.0 ) );
	float level = mix( ${SPILL.house.toFixed(3)}, ${SPILL.shop.toFixed(3)}, shop );
	gl_FragColor = vec4( tone * ( level * lit * pool * uNight * homeFogKeep() ), 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`;

export function buildWindowSpill(walls = []) {
  if (!walls.length) return null;
  // a unit strip, x along the wall and y out from it, drawn once per wall
  const quad = new THREE.InstancedBufferGeometry();
  quad.instanceCount = walls.length;
  quad.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
  quad.setIndex([0, 2, 1, 0, 3, 2]);
  const wall = new Float32Array(walls.length * 4),
    spill = new Float32Array(walls.length * 2);
  let x0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity;
  walls.forEach(([ax, ay, bx, by, plane, code], i) => {
    // sim (x, y) to Three (x, -z); the run's outward side stays on the right in both
    wall.set([ax, -ay, bx - ax, -(by - ay)], i * 4);
    spill.set([plane, code], i * 2);
    x0 = Math.min(x0, ax, bx);
    x1 = Math.max(x1, ax, bx);
    z0 = Math.min(z0, -ay, -by);
    z1 = Math.max(z1, -ay, -by);
  });
  quad.setAttribute("aWall", new THREE.InstancedBufferAttribute(wall, 4));
  quad.setAttribute("aSpill", new THREE.InstancedBufferAttribute(spill, 2));
  // (the strips are placed by their attributes: bound them by hand)
  const pad = SPILL.depth + 1;
  quad.boundingBox = new THREE.Box3(new THREE.Vector3(x0 - pad, 0, z0 - pad), new THREE.Vector3(x1 + pad, 1, z1 + pad));
  quad.boundingSphere = quad.boundingBox.getBoundingSphere(new THREE.Sphere());
  const material = decalMaterial("Window spill", SPILL_VERTEX, SPILL_FRAGMENT);
  material.customProgramCacheKey = () => "window-spill-v1";
  const mesh = new THREE.Mesh(quad, material);
  mesh.name = "Window spill";
  mesh.userData.walls = walls.length;
  return mesh;
}

// The porch lamps and window spill of a map's buildings (buildings.js group), as one group shown
// only after dark.
export function buildHomeLights(buildings, map = null) {
  return atOnce(homeLightSteps(buildings, map));
}
// The same in steps, for main.js to build in slices.
export function* homeLightSteps(buildings, map = null) {
  const group = new THREE.Group();
  group.name = "Home lights";
  const porch = yield* porchSteps(buildings?.userData?.porchLamps ?? []);
  const spill = buildWindowSpill(yield* spillWallSteps(buildings?.userData?.shapes ?? [], map));
  if (spill) drawnAboveLow(spill);
  for (const mesh of [porch, spill]) {
    if (!mesh) continue;
    mesh.renderOrder = LAYER.pool;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  skipInMirror(group);
  group.userData.porches = porch?.userData.porches ?? 0;
  group.userData.walls = spill?.userData.walls ?? 0;
  showsAtNight(group);
  return group;
}
