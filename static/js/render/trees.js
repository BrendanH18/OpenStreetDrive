// Street and yard trees. Each belongs to a species with a shape of its own (tree-shapes.js): leaf cards hang in
// clumps on the limbs that carry them, conifers hold boughs round a stem, and in snow the broadleaf trees stand
// bare. Two materials draw all of them, wood and foliage; the foliage sways, casts dappled shadows and changes
// its detail with distance in the vertex shader.

import * as THREE from "three";
import { sceneryFor } from "../map/scenery.js";
import { PointGrid } from "./street-space.js";
import { GeoBuilder, hash01 } from "./geo.js";
import { snowable } from "./weather.js";
import { facadeLit } from "./night-lights.js";
import { lighting } from "./atmosphere.js";
import { barkTexture, mulchTexture, treeTexture, LEAF_CUTOFF } from "./textures.js";
import { KEEP_M, MeshSwap, NearGround, detailLimits } from "./far-detail.js";
import { chunkLOD } from "./lod.js";
import { BatchCells, BatchLOD, joinable, multiDrawAvailable } from "./batching.js";
import { LAYER, groundLayer } from "./scene.js";
import { inWater, waterBodies } from "./water.js";
import { TREE_COLUMNS } from "../paint/tree-atlas.js";
import { treeLevels } from "./tree-geometry.js";
import { BAND, CONIFER_SLENDER, LEAN, SPECIES, VARIANTS } from "./tree-shapes.js";

export { CONIFER_SLENDER };

const CHUNK = 180;
const PLUM = 0x7d4650; // purple-leaf plums line many Vancouver side streets
// Late September: a share of the broadleaf trees has begun to turn, each part of the way to its species' autumn
// colour, and drops leaves beneath it.
export const AUTUMN_SHARE = 0.2;

const pick = (list, t, salt) => list[Math.floor(hash01(t.key, salt) * list.length)];

// What kind of tree stands here. Most of a block face was planted at once, so its trees mostly match.
const STREET = [
  ["maple", 0.4],
  ["elm", 0.24],
  ["ash", 0.22],
  ["cherry", 0.14],
];
const YARD = [
  ["maple", 0.28],
  ["birch", 0.24],
  ["cherry", 0.2],
  ["ash", 0.16],
  ["elm", 0.12],
];
function drawFrom(weights, roll) {
  for (const [name, share] of weights) {
    if (roll < share) return name;
    roll -= share;
  }
  return weights[0][0];
}
export function speciesOf(t) {
  if (t.kind === "plum") return "cherry";
  if (t.kind === "conifer") return hash01(t.key, 36) < 0.36 ? "pine" : "spruce";
  if (!isStreetTree(t)) return drawFrom(YARD, hash01(t.key, 36));
  if (hash01(t.key, 37) < 0.7) return drawFrom(STREET, hash01(t.key.slice(0, t.key.lastIndexOf(":")), 38));
  return drawFrom(STREET, hash01(t.key, 36));
}

// A broadleaf tree's crown tint and how far it has turned (0 still green).
export function crownTint(t) {
  const { tint, turn } = SPECIES[speciesOf(t)];
  const base = new THREE.Color(t.kind === "plum" ? PLUM : pick(tint, t, 25));
  base.multiplyScalar(0.9 + hash01(t.key, 27) * 0.2);
  let turned = 0;
  if (t.kind === "leaf" && hash01(t.key, 28) < AUTUMN_SHARE) {
    turned = 0.35 + 0.55 * hash01(t.key, 29);
    base.lerp(new THREE.Color(pick(turn, t, 30)), turned);
  }
  return { color: base, turned };
}

// Fallen leaves beneath the trees that have begun to turn: one ground disc per tree, about as wide
// as its crown, where the shader keeps only scattered leaf shapes, thickest near the trunk. It lies
// over the grass, sidewalks and gutters, under the lane markings, as one mesh for the whole map.
export const LITTER_LAYER = -21; // (scene.js LAYER: above asphalt -30, below markings -20)
const LITTER_SIDES = 14;
export function leafLitter(spots, forms) {
  const pos = [],
    col = [],
    centre = [];
  const SEG = LITTER_SIDES;
  for (const t of spots) {
    if (t.kind === "conifer") continue;
    const { color, turned } = crownTint(t);
    if (!turned) continue;
    const { rx, rz } = forms?.get(t) ?? broadleafForm(t);
    const r = Math.sqrt(rx * rz) * 0.9;
    for (let i = 0; i < SEG; i++) {
      const a0 = (i / SEG) * Math.PI * 2,
        a1 = ((i + 1) / SEG) * Math.PI * 2;
      for (const [x, y, d] of [
        [t.x, t.y, 0],
        [t.x + Math.cos(a1) * r, t.y + Math.sin(a1) * r, 1],
        [t.x + Math.cos(a0) * r, t.y + Math.sin(a0) * r, 1],
      ]) {
        pos.push(x, 0, -y);
        col.push(color.r, color.g, color.b);
        centre.push(d, turned);
      }
    }
  }
  if (!pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute(
    "normal",
    new THREE.Float32BufferAttribute(
      new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute("aLitter", new THREE.Float32BufferAttribute(centre, 2));
  geo.computeBoundingSphere();
  const material = snowable(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), "grass");
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute vec2 aLitter;\nvarying vec2 vLitter;\nvarying vec2 vLitterXZ;",
      )
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvLitter = aLitter;\nvLitterXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec2 vLitter;
        varying vec2 vLitterXZ;
        float litterHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        {
          // one leaf at most in each 12 cm cell, more of them near the trunk and under a tree that
          // has turned further; each a small ellipse at its own angle and shade
          vec2 cell = floor( vLitterXZ / 0.12 );
          float h = litterHash( cell );
          float keep = ( 1.0 - smoothstep( 0.2, 1.0, vLitter.x ) ) * ( 0.25 + 0.6 * vLitter.y );
          if ( h > keep ) discard;
          float turn = litterHash( cell + 5.0 ) * 6.2832;
          vec2 at = ( fract( vLitterXZ / 0.12 ) - 0.5 ) * mat2( cos( turn ), sin( turn ), - sin( turn ), cos( turn ) );
          if ( length( at * vec2( 1.0, 2.0 ) ) > 0.42 ) discard;
          diffuseColor.rgb *= 0.65 + 0.6 * litterHash( cell + 9.0 );
        }`,
      );
  };
  material.customProgramCacheKey = () => `leaf-litter-${prevKey}`;
  material.needsUpdate = true;
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = "Fallen leaves";
  mesh.userData.noSnow = true; // (buried)
  groundLayer(mesh, LITTER_LAYER);
  mesh.matrixAutoUpdate = false;
  mesh.userData.count = pos.length / 3 / SEG / 3;
  return mesh;
}

// Street trees stand in a ring of bark mulch in the boulevard grass (yard trees, in lawns, do not):
// one disc per tree, as one ground mesh for the map under the sidewalks.
export const TREE_BASE_LAYER = LAYER.water + 3;
export const isStreetTree = (t) => typeof t.key === "string" && t.key.split(":").length === 3;
const BASE_SIDES = 12;
export function treeBases(spots) {
  const b = new GeoBuilder({ colors: true, floats: true });
  for (const t of spots) {
    if (!isStreetTree(t) || t.kind === "conifer") continue;
    b.disc(t.x, t.y, 0.55 + 0.15 * t.size, 0, {
      segments: BASE_SIDES,
      color: new THREE.Color().setScalar(0.86 + 0.26 * hash01(t.key, 31)),
    });
  }
  if (b.empty) return null;
  const mesh = new THREE.Mesh(
    b.toGeometry(),
    snowable(
      new THREE.MeshStandardMaterial({ map: mulchTexture(), vertexColors: true, roughness: 1, alphaTest: 0.5 }),
      "grass",
    ),
  );
  mesh.name = "Tree bases";
  groundLayer(mesh, TREE_BASE_LAYER);
  mesh.matrixAutoUpdate = false;
  return mesh;
}

// What lies on the ground under the trees (fallen leaves and mulch rings), as its own group so the
// tree group keeps only its detail levels.
export function buildTreeGround(map) {
  const group = new THREE.Group();
  group.name = "Under the trees";
  const spots = drawnTrees(map);
  for (const [mesh, sides] of [
    [leafLitter(spots, broadleaves(map, spots)), LITTER_SIDES],
    [treeBases(spots), BASE_SIDES],
  ])
    if (mesh) {
      new NearGround(mesh, sides * 3);
      group.add(mesh);
    }
  return group;
}

// A conifer's height, crown radius and tint, from its key: the same in both render paths.
// Slenderness varies a little from tree to tree around CONIFER_SLENDER.
export function coniferForm(t) {
  const hgt = (8 + hash01(t.key, 21) * 6) * t.size;
  const r = hgt * CONIFER_SLENDER * (0.9 + 0.2 * hash01(t.key, 35));
  const color = new THREE.Color(pick(SPECIES[speciesOf(t)].tint, t, 22));
  return { hgt, r, color };
}

// The trees the map's scenery places, less those standing in mapped water: the scenery plants open
// ground without knowing the parks layer's ponds and rivers, which water.js draws. Render-only, so
// the simulation's own list (sceneryFor) is untouched.
export function drawnTrees(map) {
  const spots = sceneryFor(map).trees;
  const bodies = waterBodies(map);
  return bodies.length ? spots.filter((t) => !inWater(bodies, t.x, t.y)) : spots;
}

// Each species spreads and climbs in its own proportions, and each tree a little in its own.
// Raise the lower canopy around crossing, stop, yield and zone signs.
export function broadleafForm(t, signs) {
  const { spread, reach } = SPECIES[speciesOf(t)];
  const lean = 0.94 + 0.12 * hash01(t.key, 33); // (a wider tree is a lower one)
  const trimmed = signs?.near(t.x, t.y, 8).length > 0;
  const radius = (2.3 + hash01(t.key, 24) * 1.5) * t.size * (trimmed ? 0.8 : 1);
  const rx = radius * spread * lean,
    rz = rx * (0.84 + 0.2 * hash01(t.key, 34)),
    ry = (radius * reach) / lean;
  // Allow for the lowest leaf corners at every level of detail.
  const clearance = trimmed ? 3.4 : 2.4;
  const trunkH = Math.max(clearance + (1.24 - 0.64) * ry, (2.6 + hash01(t.key, 23) * 1.2) * t.size);
  const cz = trunkH + ry * 0.64;
  return { trunkH, rx, ry, rz, cz };
}

// Share the actual crown dimensions across both render paths, the camera
// and the litter on the ground. The map placements stay untouched.
const formsByMap = new WeakMap();
function broadleaves(map, spots) {
  if (formsByMap.has(map)) return formsByMap.get(map);
  const scenery = sceneryFor(map);
  const signs = new PointGrid([
    ...scenery.crosswalkSigns,
    ...scenery.stopSigns,
    ...scenery.yieldSigns,
    ...scenery.zoneSigns,
  ]);
  const forms = new Map();
  for (const t of spots) if (t.kind !== "conifer") forms.set(t, broadleafForm(t, signs));
  formsByMap.set(map, forms);
  return forms;
}

// --- how the trees are shaded ---

export const LEAF_GLOW = 0.32;

// Where the viewer stands, for the change of detail, in shadow and mirror passes too, and the distances over
// which the first two levels turn into the next: [from, to, from, to].
const NEVER_MORPH = [1e6, 2e6, 1e6, 2e6];
const eye = { treeEye: { value: new THREE.Vector3() }, treeMorph: { value: new THREE.Vector4(...NEVER_MORPH) } };
const morphSpan = ([inward]) => [inward * 0.76, inward * 0.98];

// The leaves sway, the higher and further out the more, each tree on its own phase; and as the viewer leaves, a
// level's cards take the size they have in the next one, or shrink away if it has none (tree-shapes.js).
// `cells`: also tell the atlas's pictures apart (twigs keep their own colours and snow; boughs hold it).
function moving(material, cells = false) {
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.uTime = lighting.time;
    Object.assign(shader.uniforms, eye);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uTime;
        uniform vec3 treeEye;
        uniform vec4 treeMorph;
        #define TWIGS ${(1 / TREE_COLUMNS).toFixed(4)}
        attribute vec4 aLeaf;
        ${cells ? "varying float vEdge;" : ""}`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 treePos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #elif defined( USE_BATCHING )
          vec3 treePos = batchingMatrix[3].xyz;
        #else
          vec3 treePos = vec3(0.0);
        #endif
        bool twig = uv.y > 0.5 && uv.x < TWIGS, bough = uv.y > 0.5 && !twig;
        float later = step(${(BAND / 2).toFixed(1)}, aLeaf.w);
        vec2 span = mix(treeMorph.xy, treeMorph.zw, later);
        float turning = smoothstep(span.x, span.y, distance(vec3(treePos.x, 0.0, treePos.z), treeEye));
        transformed += aLeaf.xyz * turning * (aLeaf.w - later * ${BAND.toFixed(1)} - 1.0);
        float ph = dot(treePos.xz, vec2(0.13, 0.071));
        float sway = clamp(length(position.xz) * 0.8 + position.y * 0.4, 0.0, 1.5)
          * (bough || twig ? 0.018 : 0.045) * (0.6 + 0.4 * sin(uTime * 0.45 + ph * 0.3));
        transformed.x += sway * (sin(uTime * 1.7 + ph + position.y * 2.0) + 0.4 * sin(uTime * 4.1 + ph * 2.3 + position.x * 5.0));
        transformed.z += sway * 0.7 * cos(uTime * 1.3 + ph * 1.4 + position.z * 3.0);
        ${
          cells
            ? `vEdge = bough ? 0.3 : twig ? 0.0 : smoothstep(0.45, 1.0, length(position));
        if (bough) vUp = 0.35 + 0.65 * smoothstep(0.42, 0.75, color.r); // (none deep in the tree)
        if (twig) {
          vUp = -1.0;
          vColor.rgb = color;
        }`
            : ""
        }`,
      );
  };
  material.customProgramCacheKey = () => `tree-moving-${cells}-${prevKey}`;
  return material;
}

// The normals follow the crown, not each card, so they hold on both of a card's faces: flipping them on the back
// turned the shading inside out on half of the leaves. They also bend a little toward the sun, for a softer turn
// from light to shade.
function foliageShading(material) {
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying float vEdge;
        // Snow lies along the middle of a bough's upper side, in clumps.
        #define SNOW_TRACK (vMapUv.y > 0.5 ? (gl_FrontFacing ? 1.1 : 0.35) * smoothstep(0.5, 0.2, abs(fract(vMapUv.x * ${TREE_COLUMNS.toFixed(1)}) - 0.5)) * (0.4 + 1.2 * snowNoise(snowAt * 3.1)) : 1.0)`,
      )
      .replace(
        "#include <normal_fragment_begin>",
        `#include <normal_fragment_begin>
        #ifdef DOUBLE_SIDED
          normal *= faceDirection;
        #endif
        #if NUM_DIR_LIGHTS > 0
          normal = normalize(normal + 0.35 * directionalLights[0].direction);
        #endif
        nonPerturbedNormal = normal;`,
      )
      // (a finer picture than the distance asks for: the soft edges of coverage take care of the sparkle)
      .replace("#include <map_fragment>", "#ifdef USE_MAP\ndiffuseColor *= texture2D( map, vMapUv, - 0.6 );\n#endif")
      .replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>
        // Leaves are thin: looking toward the sun (or moon) through the outer leaves of a crown,
        // the light comes through them, yellow-green, most strongly near the sun.
        #if NUM_DIR_LIGHTS > 0
        {
          float through = max(dot(-normalize(vViewPosition), directionalLights[0].direction), 0.0);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.05, 1.15, 0.7) * directionalLights[0].color
            * (pow(through, 6.0) + 0.12) * vEdge * (1.0 - snowCover) * ${LEAF_GLOW.toFixed(2)};
        }
        #endif`,
      );
  };
  material.customProgramCacheKey = () => `foliage-${prevKey}`;
  return material;
}

// Snow driven against one side of the trunks and limbs, in patches, besides what lies on top of them.
function windward(material) {
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      vUp = max(vUp, 0.6 * dot(normalize(transpose(mat3(viewMatrix)) * transformedNormal), vec3(-0.8, 0.0, 0.6)));`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      `#include <common>
      #define SNOW_TRACK (vUp > 0.62 ? 1.0 : smoothstep(0.35, 0.7, snowNoise(vMapUv * vec2(11.0, 7.0))))`,
    );
  };
  material.customProgramCacheKey = () => `windward-${prevKey}`;
  return material;
}

let materials = null;
// { wood, leaves, shadow }: one of each for every tree, made with the first.
function treeMaterials() {
  if (materials) return materials;
  const map = treeTexture();
  const cut = { map, alphaTest: LEAF_CUTOFF, side: THREE.DoubleSide };
  const leaves = foliageShading(
    moving(
      snowable(
        new THREE.MeshStandardMaterial({
          ...cut,
          vertexColors: true,
          roughness: 0.8,
          // Alpha to coverage turns the cutout edge into a partial-coverage edge wherever the target is
          // multisampled (Low draws to the antialiased canvas, High to a multisampled scene target). The
          // view switches it off on single-sample targets (see SceneView.applyCoverage).
          alphaToCoverage: true,
          // Alpha chooses the covered MSAA samples. Each covered sample
          // replaces the colour but keeps the sky or street's opaque alpha.
          // Otherwise a PNG still shows through to the page along every leaf.
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.ZeroFactor,
          blendSrcAlpha: THREE.ZeroFactor,
          blendDstAlpha: THREE.OneFactor,
        }),
        "leaf",
        1.6,
      ),
      true,
    ),
  );
  leaves.userData.coverageEdges = true;
  // Shadows sway with the leaves. A still shadow caster under moving leaves shadowed each card by
  // its own offset copy, so dark blotches swam across the crowns in any wind.
  const shadow = moving(new THREE.MeshDepthMaterial({ ...cut, depthPacking: THREE.RGBADepthPacking }));
  const wood = facadeLit(
    windward(snowable(new THREE.MeshStandardMaterial({ map: barkTexture(), roughness: 0.95 }), "bark")),
  );
  materials = { wood, leaves, shadow };
  return materials;
}

// --- building them ---

const Y = new THREE.Vector3(0, 1, 0);
const pose = (x, y, z, sx, sy, sz, rot) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, z, -y),
    new THREE.Quaternion().setFromAxisAngle(Y, rot),
    new THREE.Vector3(sx, sy, sz),
  );

// What a tree is drawn from: [{ part, species, variant, matrix, color }].
function partsOf(t, forms) {
  const rot = hash01(t.key, 20) * Math.PI * 2;
  const species = speciesOf(t),
    variant = Math.floor(hash01(t.key, 26) * VARIANTS);
  const bark = new THREE.Color(SPECIES[species].bark).multiplyScalar(0.88 + 0.24 * hash01(t.key, 39));
  if (t.kind === "conifer") {
    const { hgt, r, color } = coniferForm(t);
    const crown = pose(t.x, t.y, 0, r, hgt, r, rot);
    return [
      { part: "trunk", species, variant, matrix: pose(t.x, t.y, 0, 1.2, hgt * 0.94, 1.2, rot), color: bark },
      ...(species === "pine" ? [{ part: "limbs", species, variant, matrix: crown, color: bark }] : []),
      { part: "crown", species, variant, matrix: crown, color },
    ];
  }
  const { trunkH, rx, ry, rz, cz } = forms.get(t);
  const wide = 1.5 * t.size,
    out = LEAN * wide; // (the crown stands over the fork of a leaning trunk)
  const crown = pose(t.x + Math.cos(rot) * out, t.y + Math.sin(rot) * out, cz, rx, ry, rz, rot);
  return [
    { part: "trunk", species, variant, matrix: pose(t.x, t.y, 0, wide, trunkH, wide, rot), color: bark },
    { part: "limbs", species, variant, matrix: crown, color: bark },
    { part: "crown", species, variant, matrix: crown, color: crownTint(t).color },
  ];
}

// `winter`: the season to build first (the other's shapes are made when the weather first asks for them).
export function buildTrees(map, { winter = false } = {}) {
  const spots = drawnTrees(map);
  const forms = broadleaves(map, spots);
  const group = new THREE.Group();
  group.name = "Street trees";
  const canopy = new PointGrid();
  canopy.reach = 0;
  for (const [t, { rx, ry, rz, cz }] of forms) {
    const radius = Math.max(rx, rz) * 1.1;
    canopy.add({ x: t.x, y: t.y, radius, bottom: cz - 1.24 * ry });
    canopy.reach = Math.max(canopy.reach, radius);
  }
  group.userData.canopy = canopy;
  group.userData.count = spots.length;
  if (!spots.length) return group;
  const trees = spots.map((t) => [t, partsOf(t, forms)]);
  const dressed = multiDrawAvailable() ? batchedTrees(group, trees, winter) : chunkedTrees(group, trees, winter);
  // (ambient occlusion fills the gaps between bare twigs with black smudges: post.js prepassRole)
  const { leaves } = treeMaterials();
  leaves.userData.unshaded = winter;
  group.userData.onWeather = (name) => {
    leaves.userData.unshaded = name === "snow";
    dressed.setWinter(name === "snow");
  };
  return group;
}

// With multi-draw, each material costs one draw per cell in the same grid as parked cars, and TreeLOD switches
// each tree on its own.
export const TREE_DETAIL_M = [
  [46, 52],
  [180, 200],
];
class TreeLOD extends BatchLOD {
  constructor(winter) {
    super(TREE_DETAIL_M, { kind: "tree" });
    this.winter = winter;
    this.looks = new Map(); // each part of each kind of tree in a batch: its shapes in both seasons
  }

  addTree(x, z, parts) {
    for (const part of parts) {
      const { batch, shape } = part;
      const key = `${batch.id}:${shape.join(":")}`;
      let look = this.looks.get(key);
      if (!look) {
        const ids = batch.userData.geometryIds;
        const levels = treeLevels(...shape, this.winter);
        const own = { ids: levels.map((g) => (g ? ids.get(g) : -1)), farId: levels.low ? ids.get(levels.low) : -1 };
        look = { batch, shape, [this.winter]: own };
        this.looks.set(key, look);
      }
      part.look = look;
      Object.assign(part, look[this.winter]);
    }
    this.objects.push({ x, y: 0, z, parts, radius: 0, level: 0, hidden: false });
  }

  // Bare trees in snow, leaves otherwise.
  setWinter(winter) {
    if (winter === this.winter) return;
    this.winter = winter;
    this.dress();
    if (this.prepared) this.prepareFar();
    for (const object of this.objects) {
      for (const part of object.parts) Object.assign(part, part.look[winter]);
      this.apply(object);
    }
  }

  // Add this season's shapes to the batches, the first time it comes.
  dress() {
    const joining = new Map(); // batch -> its new shapes
    for (const look of this.looks.values()) {
      if (look[this.winter]) continue;
      const levels = treeLevels(...look.shape, this.winter);
      if (levels === treeLevels(...look.shape, !this.winter)) {
        look[this.winter] = look[!this.winter];
        continue;
      }
      if (!joining.has(look.batch)) joining.set(look.batch, new Set());
      for (const g of [...levels, levels.low]) if (g) joining.get(look.batch).add(g);
    }
    for (const [batch, shapes] of joining) {
      const sources = [...shapes];
      const ids = batch.addShapes(sources.map((g) => joinable(batch.geometry, g)));
      sources.forEach((g, i) => batch.userData.geometryIds.set(g, ids[i]));
    }
    for (const look of this.looks.values()) {
      const ids = look.batch.userData.geometryIds,
        levels = treeLevels(...look.shape, this.winter);
      look[this.winter] ??= {
        ids: levels.map((g) => (g ? ids.get(g) : -1)),
        farId: levels.low ? ids.get(levels.low) : -1,
      };
    }
  }

  // The batches hold a lighter preset's shapes already: only the far sun cascade needs telling (scene-batch.js).
  prepareFar() {
    for (const look of this.looks.values()) {
      const { batch } = look;
      const shapes = batch._geometryInfo.length;
      if (!(batch.farOf?.length >= shapes))
        batch.farOf = Int32Array.from({ length: shapes }, (_, shape) => batch.farOf?.[shape] ?? shape);
      for (const season of [false, true])
        for (const id of look[season]?.ids ?? []) if (id >= 0) batch.farOf[id] = look[season].farId;
    }
  }

  update(camera, photoMode = false, projection = 1) {
    eye.treeEye.value.copy(camera.position);
    const limits =
      this.preset && !photoMode
        ? detailLimits(
            this.baseLimits,
            this.detailScale,
            this.preset.map((m) => m * projection),
            KEEP_M,
          )
        : this.limits;
    eye.treeMorph.value.fromArray(photoMode ? NEVER_MORPH : limits.flatMap(morphSpan));
    super.update(camera, photoMode, projection);
  }
}

function batchedTrees(group, trees, winter) {
  const cells = new BatchCells();
  const { wood, leaves, shadow } = treeMaterials();
  const lod = new TreeLOD(winter);
  lod.name = "Street tree detail";
  const objects = trees.map(([t, parts]) => [
    t,
    parts.map(({ part, species, variant, matrix, color }) => {
      const kind = part === "crown" ? "crown" : "trunk";
      const builder = cells.at(kind, kind === "crown" ? leaves : wood, t.x, -t.y, {
        name: `Street trees ${kind}`,
        castShadow: true,
      });
      const shape = [part, species, variant];
      const levels = treeLevels(...shape, winter);
      const id = builder.add(levels[0], matrix, color);
      // (the batch holds every level; the LOD picks one per tree)
      for (const g of [...levels, levels.low]) builder.shape(g);
      return { builder, id, shape };
    }),
  ]);
  for (const batch of cells.build(group)) if (batch.material === leaves) batch.customDepthMaterial = shadow;
  for (const [t, parts] of objects)
    lod.addTree(
      t.x,
      -t.y,
      parts.map(({ builder, id, shape }) => ({ batch: builder.batch, id, shape })),
    );
  // Every tree starts detailed; the first update from the camera sets each one's level.
  group.add(lod);
  group.userData.batched = true;
  return lod;
}

// Without it, instanced chunks with two levels. The far one draws every broadleaf crown in one shape. A near one
// takes the trees' middle level once its closest edge is far enough for it, and on Low their last level after that.
const NEAR_CHUNK_LOW_M = [62, 70];
class TreeSwap extends MeshSwap {
  constructor(winter) {
    super("tree");
    this.winter = winter;
    // { mesh, shape, level, near, around }: near is the level a near chunk's mesh draws now, by the camera's distance
    // to the edge of `around` (the same sphere in both seasons).
    this.dressed = [];
  }

  setWinter(winter) {
    if (winter === this.winter) return;
    this.winter = winter;
    for (const dressed of this.dressed) {
      const { mesh, shape, level } = dressed;
      if (!level) {
        this.wear(dressed);
        mesh.computeBoundingSphere();
        continue;
      }
      const levels = treeLevels(...shape, winter);
      const item = this.meshes.find((m) => m.mesh === mesh);
      if (item) {
        item.near = levels[level];
        item.far = () => levels.low;
        item.cheap = levels.low;
      }
      mesh.geometry = item?.swapped ? item.cheap : levels[level];
      mesh.computeBoundingSphere();
    }
  }

  wear({ mesh, shape, near }) {
    const geometry = treeLevels(...shape, this.winter)[near];
    mesh.visible = !!geometry;
    if (geometry) mesh.geometry = geometry;
  }

  update(camera, photoMode = false, projection = 1) {
    eye.treeEye.value.copy(camera.position);
    const [first] = detailLimits(TREE_DETAIL_M, this.detailScale);
    eye.treeMorph.value.fromArray(photoMode ? NEVER_MORPH : [...morphSpan(first), 1e6, 2e6]);
    for (const item of this.dressed) {
      if (item.level) continue;
      const { center, radius } = item.around;
      const edge = camera.position.distanceTo(center) - radius;
      const past = (limits, level) => edge > limits[item.near >= level ? 0 : 1];
      // (the first switch is where the leaves finish their morph, whatever the window's size)
      const low =
        this.row &&
        past(
          NEAR_CHUNK_LOW_M.map((m) => m * projection),
          2,
        );
      const near = photoMode || !past(first, 1) ? 0 : low ? 2 : 1;
      if (near === item.near) continue;
      item.near = near;
      this.wear(item);
    }
    super.update(camera, photoMode, projection);
  }
}

function chunkedTrees(group, trees, winter) {
  const { wood, leaves, shadow } = treeMaterials();
  const swap = new TreeSwap(winter);
  const chunks = new Map();
  for (const [t, parts] of trees) {
    const key = `${Math.floor(t.x / CHUNK)},${Math.floor(t.y / CHUNK)}`;
    if (!chunks.has(key)) chunks.set(key, { count: 0, near: new Map(), far: new Map() });
    const chunk = chunks.get(key);
    chunk.count++;
    for (const item of parts) {
      const { conifer } = SPECIES[item.species];
      const list = (sets, species) => {
        const shape = [item.part, species, 0],
          id = shape.join(":");
        if (!sets.has(id)) sets.set(id, { shape, items: [] });
        sets.get(id).items.push(item);
      };
      list(chunk.near, item.part === "trunk" ? (conifer ? "spruce" : "maple") : item.species);
      if (item.part !== "limbs")
        list(chunk.far, conifer && item.part === "crown" ? item.species : conifer ? "spruce" : "maple");
    }
  }
  const at = new THREE.Vector3();
  const emit = (sets, level) => {
    const out = new THREE.Group();
    for (const { shape, items } of sets.values()) {
      const crown = shape[0] === "crown";
      const levels = treeLevels(...shape, winter);
      const mesh = new THREE.InstancedMesh(levels[level], crown ? leaves : wood, items.length);
      const reach = new THREE.Box3();
      items.forEach(({ matrix, color }, i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, color);
        const size = 1.2 * matrix.getMaxScaleOnAxis();
        at.setFromMatrixPosition(matrix);
        reach.expandByPoint(at.addScalar(size)).expandByPoint(at.addScalar(-2 * size));
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (crown) mesh.customDepthMaterial = shadow;
      mesh.computeBoundingSphere();
      out.add(mesh);
      // (the instances' matrices are in world space, and so is the sphere round them)
      if (level && levels.low !== levels[level]) swap.swap(mesh, () => levels.low, mesh.boundingSphere);
      swap.dressed.push({ mesh, shape, level, near: 0, around: reach.getBoundingSphere(new THREE.Sphere()) });
    }
    return out;
  };
  for (const { count, near, far } of chunks.values()) {
    const lod = chunkLOD(emit(near, 0), emit(far, 2));
    lod.sceneryCount = count;
    group.add(lod);
  }
  group.add(swap);
  return swap;
}
