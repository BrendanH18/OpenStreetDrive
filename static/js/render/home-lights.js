// The light homes give a residential street after dark, without real lights: two draws (one on
// Low), shown only at night (atmosphere.js showsAtNight), so by day they cost nothing.
//
// - Porch lamps (buildings.js houseDetails: userData.porchLamps) light their porch. Thin quads laid
//   on the deck, the steps, the wall around the door, the porch ceiling and the ground before the
//   steps add the lamp's light to each, by distance and angle (Lambert, with an assumed albedo per
//   part), in one merged mesh.
// - Lit rooms spill a faint warm patch on the ground below their ground-floor windows. One strip
//   per wall that faces a street, instanced, lies on the ground along it (High and Ultra; Low
//   leaves the spill out). Each strip carries its wall's facade as the wall itself does
//   (buildings.js facadeWalls: its run's corners and plane, its door, its style and seed), and its shader
//   lays the windows and seeds the rooms with the facade shader's own GLSL (buildings.js
//   FACADE_ROOMS), so a patch lies under each window the wall draws, from a lit room only, in its
//   lamp's colour, and goes dark at the window's bedtime. Shop fronts spill more until the shop
//   closes.
//
// Both are additive and depth-tested, write no depth, cast no shadow and stay out of the wet-road
// mirror; the fog swallows them with distance. The simulation never sees them.

import * as THREE from "three";
import { FACADE_STYLES, FACADE_TILE } from "./textures.js";
import {
  BAY,
  facadeCode,
  facadeStyle,
  facadeWalls,
  facadeWindows,
  FACADE_ROOMS,
  groundWindowTable,
} from "./buildings.js";
import { lookOf } from "./house-looks.js";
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
// porch's `boxes` come from map/building-scenery.js houseExterior (via buildings.js); `wall`, the face of
// the wall behind the door (buildings.js houseDoors: the point of it at the door's centre and its outward
// normal), `span`, how far that face runs on either side of the door's centre, `drawn`, whether the facade
// shader draws the door in the wall, and `top`, the wall's height.
export function porchQuads({ x, y, z, door, wall, span, drawn, top: wallTop, boxes }) {
  const quads = [];
  const nx = wall ? wall.nx : door.ux,
    ny = wall ? wall.ny : door.uy; // out of the house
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
  // the wall the door is in, from the deck to the porch roof (no higher than the wall), laid just before
  // its face and only as far as it runs (span), so no light hangs past the house's corner; a drawn door
  // takes its light with the wall
  const z0 = deck ? deck.z1 : door.z0,
    z1 = Math.min(roof ? roof.z0 : door.z1 + 0.3, Number.isFinite(wallTop) ? wallTop : Infinity);
  const upright = (cx, cy, ux, uy, from, to, zTop, albedo) => {
    if (!(to - from > 0.05 && zTop - z0 > 0.05)) return;
    quads.push([
      [
        [cx + ux * from, cy + uy * from, z0],
        [cx + ux * to, cy + uy * to, z0],
        [cx + ux * to, cy + uy * to, zTop],
        [cx + ux * from, cy + uy * from, zTop],
      ],
      [uy, -ux, 0],
      albedo,
    ]);
  };
  if (wall && span) upright(wall.x + nx * 0.005, wall.y + ny * 0.005, tx, ty, span[0], span[1], z1, ALBEDO.wall);
  // a door the shader does not draw is a box (6 cm deep) standing on or before the wall: its own face
  if (!drawn) {
    const dx = -door.uy,
      dy = door.ux;
    const fx = door.cx + door.ux * (door.hl + 0.005),
      fy = door.cy + door.uy * (door.hl + 0.005);
    upright(fx, fy, dx, dy, -door.hw, door.hw, door.z1, ALBEDO.wall);
  }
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

// Whether a style's ground storey has any window (a strip on a wall without one would light nothing).
const groundLitStyles = new Map();
function groundLit(kind, style) {
  const key = `${kind}:${style}`;
  if (!groundLitStyles.has(key)) {
    const at = FACADE_STYLES[kind].indexOf(style) * 16;
    groundLitStyles.set(
      key,
      facadeWindows(kind)
        .slice(at, at + 4)
        .some(([x0, , x1]) => x1 > x0),
    );
  }
  return groundLitStyles.get(key);
}

// One strip per wall of a building that faces a street near it: [x0, y0, x1, y1] (sim, with the
// outside on the right), the wall's plane (its run's, as its aWall carries it: the room seed's third
// coordinate), its aFacade (a block's FACADE_STYLES.house.length more: its row of the window table, and a
// shop's), its distances along its run to the run's corners at its start and its end (aWall) and its
// aDoor, as buildings.js facadeWalls gives them (`faces`: the buildings' userData.facadeWalls, the very
// walls the facade was built from; without it they are worked out again, with no doors). `look`: its city's
// (house-looks.js), which sets each house's style.
export function spillWalls(shapes = [], map = null, faces = null, look = undefined) {
  return atOnce(spillWallSteps(shapes, map, faces, look));
}
// The same in steps (slices.js), a step to every 16 buildings.
function* spillWallSteps(shapes, map, faces, look) {
  const walls = [];
  let done = 0;
  const near = typeof map?.roadDistance === "function" ? (x, y) => map.roadDistance(x, y).distance : null;
  for (const shape of shapes) {
    const { pts, kind } = shape ?? {};
    if ((kind !== "house" && kind !== "block") || !Array.isArray(pts) || pts.length < 3) continue;
    if (++done % 16 === 0) yield;
    const style = facadeStyle(kind, shape.i, shape.h, look);
    if (!groundLit(kind, style)) continue;
    // (a building the facade did not draw has none)
    const own = faces ? faces.get(shape) : facadeWalls(shape);
    if (!own) continue;
    // (a building none of whose walls can come within reach of a street: one look from its middle)
    if (near) {
      let cx = 0,
        cy = 0,
        reach = 0;
      for (const [x, y] of pts) {
        cx += x / pts.length;
        cy += y / pts.length;
      }
      for (const [x, y] of pts) reach = Math.max(reach, Math.hypot(x - cx, y - cy));
      if (near(cx, cy) - reach > SPILL_NEAR_ROAD_M) continue;
    }
    const facade = facadeCode(kind, style, shape.i) + (kind === "block" ? FACADE_STYLES.house.length : 0);
    // (in the order buildings.js draws the walls, so the frame is the facade's own: the outside
    // of a counter-clockwise footprint, which buildingShapes ensures, is on the right)
    for (const { p, q, l, s0, s1, plane, door } of own) {
      if (!(l > 1.2) || !Number.isFinite(l)) continue;
      if (near) {
        // the outward normal (the facade's own, from the wall's winding: geo.js normalOf)
        const nx = (q[1] - p[1]) / l,
          ny = -(q[0] - p[0]) / l;
        // only a wall that faces a street: a step out from it comes nearer the road
        const mx = (p[0] + q[0]) / 2,
          my = (p[1] + q[1]) / 2;
        const d0 = near(mx, my);
        if (d0 > SPILL_NEAR_ROAD_M) continue;
        const toward = Math.min(SPILL_FACING_M / 3, d0 / 2);
        if (!(near(mx + nx * SPILL_FACING_M, my + ny * SPILL_FACING_M) < d0 - toward)) continue;
      }
      walls.push([p[0], p[1], q[0], q[1], plane, facade, s0, s1, door]);
    }
  }
  return walls;
}

const SPILL_VERTEX = `
attribute vec4 aWall; // start x, z and the wall's run x, z (Three axes)
attribute vec4 aSpill; // the wall's plane, its aFacade (a block's in its row), its run distances (aWall)
attribute float aDoor; // its aDoor
varying vec3 vWall; // along the wall from its start (m), out from it (m), and its planar u (m)
varying vec4 vSpill;
varying float vDoor;
varying float vLength;
#include <fog_pars_vertex>
void main() {
	vec2 run = aWall.zw;
	float len = length( run );
	vec2 along = run / max( len, 1e-4 );
	vec2 away = vec2( - along.y, along.x );
	vec2 xz = aWall.xy + run * position.x + away * ( position.y * ${SPILL.depth.toFixed(2)} );
	vec4 world = modelMatrix * vec4( xz.x, ${DECAL_Y}, xz.y, 1.0 );
	// (the planar u: the position along the wall's tangent, in sim axes, as geo.js planarUV lays the
	// facade of a wall laid in world space)
	vWall = vec3( position.x * len, position.y * ${SPILL.depth.toFixed(2)}, dot( world.xz, along ) );
	vSpill = aSpill;
	vDoor = aDoor;
	vLength = len;
	vec4 mvPosition = viewMatrix * world;
	gl_Position = projectionMatrix * mvPosition;
	#include <fog_vertex>
}`;

const SPILL_FRAGMENT = `
uniform float uNight, uLate, uClosed, uTime;
varying vec3 vWall;
varying vec4 vSpill;
varying float vDoor;
varying float vLength;
${FOG_PARS}
${FACADE_ROOMS}
${groundWindowTable("SPILL_WINDOWS")}
void main() {
	if ( uNight <= 0.0 ) discard;
	float along = vWall.x, away = vWall.y;
	// (a whole number again: an interpolated varying can arrive a hair off)
	float plane = floor( vSpill.x + 0.5 ), row = floor( vSpill.y );
	float shop = step( ${(FACADE_STYLES.house.length - 0.5).toFixed(1)}, row );
	// the wall's distances along its run to the run's corners, as its aWall carries them
	float fromStart = vSpill.z + along, toEnd = vSpill.w + vLength - along;
	// the window above this patch, where the facade shader lays it, unless a corner or a door leaves it out
	float wallU = facadeWallU( fromStart, toEnd, facadeBayFirst( facadeWear( fract( vSpill.y ) ) ), vWall.z );
	float tileX = fract( wallU / ${FACADE_TILE.toFixed(1)} ) * ${FACADE_TILE.toFixed(1)};
	float bay = clamp( floor( tileX / ${BAY.toFixed(1)} ), 0.0, 3.0 );
	vec4 win = SPILL_WINDOWS[ int( row * 4.0 + bay ) ];
	if ( win.z <= win.x || facadeCut( win, tileX, fromStart, toEnd, facadeDoor( vDoor ), true ) > 0.5 ) discard;
	// the room behind it, as the facade shader seeds and lights it
	vec4 room = facadeRoomLight( facadeRoom( vec2( floor( wallU / ${BAY.toFixed(1)} ), 0.0 ), plane ), shop, uNight, uLate, uClosed, uTime );
	if ( room.a <= 0.0 ) discard;
	// a patch under the window, widening and fading away from the wall
	float halfWidth = mix( 0.75, 1.35, shop ) + 0.3 * away;
	float across = abs( tileX - 0.5 * ( win.x + win.z ) );
	float pool = ( 1.0 - smoothstep( halfWidth - 0.45, halfWidth + 0.25, across ) )
		* smoothstep( 0.05, 0.55, away ) * exp( - 1.1 * max( away - 0.55, 0.0 ) );
	float level = mix( ${SPILL.house.toFixed(3)}, ${SPILL.shop.toFixed(3)}, shop );
	gl_FragColor = vec4( room.rgb * ( level * room.a * pool * uNight * homeFogKeep() ), 1.0 );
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
    spill = new Float32Array(walls.length * 4),
    door = new Float32Array(walls.length);
  let x0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity;
  walls.forEach(([ax, ay, bx, by, plane, facade, s0, s1, aDoor], i) => {
    // sim (x, y) to Three (x, -z); the run's outward side stays on the right in both
    wall.set([ax, -ay, bx - ax, -(by - ay)], i * 4);
    spill.set([plane, facade, s0, s1], i * 4);
    door[i] = aDoor;
    x0 = Math.min(x0, ax, bx);
    x1 = Math.max(x1, ax, bx);
    z0 = Math.min(z0, -ay, -by);
    z1 = Math.max(z1, -ay, -by);
  });
  quad.setAttribute("aWall", new THREE.InstancedBufferAttribute(wall, 4));
  quad.setAttribute("aSpill", new THREE.InstancedBufferAttribute(spill, 4));
  quad.setAttribute("aDoor", new THREE.InstancedBufferAttribute(door, 1));
  // (the strips are placed by their attributes: bound them by hand)
  const pad = SPILL.depth + 1;
  quad.boundingBox = new THREE.Box3(new THREE.Vector3(x0 - pad, 0, z0 - pad), new THREE.Vector3(x1 + pad, 1, z1 + pad));
  quad.boundingSphere = quad.boundingBox.getBoundingSphere(new THREE.Sphere());
  const material = decalMaterial("Window spill", SPILL_VERTEX, SPILL_FRAGMENT);
  material.customProgramCacheKey = () => "window-spill-v3";
  const mesh = new THREE.Mesh(quad, material);
  mesh.name = "Window spill";
  mesh.userData.walls = walls.length;
  return mesh;
}

// A porch's quads and a wall's strip in the porch light's and the window spill's materials, for the
// start's precompile (main.js, precompile.js laterGroup): the home lights are built after the first
// frame, and the first frame after dark must link no program of theirs. Cheap: two quads and one strip.
export function homeLightSamples() {
  const door = { part: "door", cx: 0, cy: 0, ux: 1, uy: 0, hl: 0.03, hw: 0.5, z0: 0.62, z1: 2.7 };
  return [
    buildPorchLights([{ x: 0.8, y: 0, z: 2.28, door, boxes: [door], drawn: false }]),
    buildWindowSpill([[0, 0, 10, 0, 0, 0.3, 0, 0, -10000]]),
  ];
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
  const { shapes = [], facadeWalls: faces = null } = buildings?.userData ?? {};
  const spill = buildWindowSpill(yield* spillWallSteps(shapes, map, faces, lookOf(buildings?.userData?.look)));
  // (the buildings' walls were kept only to lay the spill by: let them go)
  if (buildings?.userData) buildings.userData.facadeWalls = null;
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
