// Street and yard trees, instanced per chunk. Broadleaf crowns use outward normals from the crown
// center so light wraps the volume; alpha-tested cards cast dappled shadows and sway in the vertex
// shader. Conifers are stacked drooping branch tiers with alpha-tested needle fringes.

import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { sceneryFor } from "../map/scenery.js";
import { PointGrid } from "./street-space.js";
import { GeoBuilder, hash01 } from "./geo.js";
import { snowable } from "./weather.js";
import { facadeLit } from "./night-lights.js";
import { lighting } from "./atmosphere.js";
import { leafTexture, coniferTexture, barkTexture, mulchTexture, LEAF_CUTOFF } from "./textures.js";
import { MeshSwap, NearGround } from "./far-detail.js";
import { chunkLOD } from "./lod.js";
import { BatchCells, BatchLOD, multiDrawAvailable } from "./batching.js";
import { LAYER, groundLayer } from "./scene.js";
import { inWater, waterBodies } from "./water.js";

const CHUNK = 180;
const LEAF = [0x4d7a2e, 0x5a8a34, 0x668f3a, 0x42692c, 0x6f9440, 0x547f31, 0x5b7a2f];
const PLUM = 0x7a3c4c; // purple-leaf plums line many Vancouver side streets
const NEEDLE = [0x3d6237, 0x365a43, 0x486a42];
const VARIANTS = 3;
// Late September: a share of the broadleaf trees has begun to turn, each part of the way to its
// autumn colour (maples to red and orange, others to yellow), and drops leaves beneath it.
export const AUTUMN_SHARE = 0.2;
const AUTUMN = [0xd2a12a, 0xc8781f, 0xb5401f, 0xd9b545, 0x9c3a24];

// A broadleaf tree's crown tint and how far it has turned (0 still green).
export function crownTint(t) {
  const base = new THREE.Color(t.kind === "plum" ? PLUM : LEAF[Math.floor(hash01(t.key, 25) * LEAF.length)]);
  base.multiplyScalar(0.9 + hash01(t.key, 27) * 0.2);
  let turned = 0;
  if (t.kind === "leaf" && hash01(t.key, 28) < AUTUMN_SHARE) {
    turned = 0.35 + 0.55 * hash01(t.key, 29);
    base.lerp(new THREE.Color(AUTUMN[Math.floor(hash01(t.key, 30) * AUTUMN.length)]), turned);
  }
  return { color: base, turned };
}

// A unit crown (radius ~1, centered on the origin) of leaf cards around a core. Distant crowns
// have fewer, larger cards, so they keep the same leaf cover with fewer triangles.
function crownGeometry(seed, count = 150, cardScale = 1) {
  const rnd = mulberry(seed * 7919 + 13);
  const cards = [];
  for (let i = 0; i < count; i++) {
    // points biased toward the surface of a slightly flattened, lumpy ellipsoid
    const u = rnd() * 2 - 1,
      th = rnd() * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    const dir = new THREE.Vector3(r * Math.cos(th), u * 0.85, r * Math.sin(th));
    const lump = 0.8 + 0.25 * Math.sin(th * 3 + seed) * Math.cos(u * 4 + seed);
    const depth = 0.55 + 0.45 * rnd() ** 0.5;
    // larger cards sit a little deeper, so the crown's silhouette keeps its size
    const c = dir.clone().multiplyScalar((lump * depth) / Math.sqrt(cardScale));
    const size = (0.55 + rnd() * 0.35) * cardScale;
    const g = new THREE.PlaneGeometry(size, size);
    g.rotateX(rnd() * Math.PI);
    g.rotateY(rnd() * Math.PI * 2);
    g.rotateZ(rnd() * Math.PI);
    g.translate(c.x, c.y, c.z);
    // crown-space normals: out from the center, a little toward the card's own position
    const pos = g.attributes.position,
      nrm = g.attributes.normal;
    for (let k = 0; k < pos.count; k++) {
      const n = new THREE.Vector3(pos.getX(k), pos.getY(k) * 1.2, pos.getZ(k)).normalize();
      nrm.setXYZ(k, n.x, n.y, n.z);
    }
    cards.push(g);
  }
  return mergeGeometries(cards, false);
}

// The crown's dark interior, so gaps between cards read as shade rather than sky.
function coreGeometry(seed, detail = 2) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  g = mergeVertices(g);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = 0.5 + 0.12 * hash01(i, seed);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.82, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(p.count * 2), 2));
  return g;
}

// The core used to be a smooth, evenly lit ball that showed through every gap as a dark sphere.
// Texture it with the leaf clusters themselves (projected along the three axes, so the
// icosphere needs no UV seams): leaves where the card is opaque, deep shade between them.
function leafyCore(material, leafMap) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.coreLeaves = { value: leafMap };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vCorePos;\nvarying vec3 vCoreNormal;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCorePos = position;\nvCoreNormal = normal;");
    shader.fragmentShader = shader.fragmentShader
      // The leaf card texture clamps at its edges; tile it here, with gradients taken from the
      // continuous coordinate so the wrap does not pick a blurry mip level along a seam.
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D coreLeaves;
        varying vec3 vCorePos;
        varying vec3 vCoreNormal;
        vec4 coreLeafSample(vec2 uv) { return textureGrad(coreLeaves, fract(uv), dFdx(uv), dFdy(uv)); }`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        vec3 coreW = pow(abs(normalize(vCoreNormal)), vec3(4.0));
        coreW /= coreW.x + coreW.y + coreW.z;
        vec4 leaves = coreLeafSample(vCorePos.yz * 2.2) * coreW.x
          + coreLeafSample(vCorePos.xz * 2.2 + 0.31) * coreW.y
          + coreLeafSample(vCorePos.xy * 2.2 + 0.67) * coreW.z;
        diffuseColor.rgb *= mix(vec3(0.35), leaves.rgb * 1.8, leaves.a);`,
      );
  };
  const prevKey = material.customProgramCacheKey ? material.customProgramCacheKey.bind(material) : () => "";
  material.customProgramCacheKey = () => `leafy-core-${prevKey()}`;
  return material;
}

// Crown normals point out of the crown, not out of each card. A double-sided material normally
// flips the normal on a card's back face, which turned the shading inside out on about half of
// all leaves: a salt-and-pepper mix of lit and dark cards. Keep the crown normal on both faces,
// and let leaves deeper inside the crown take less sky light, as the outer leaves shade them.
function crownShading(material) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vCrownDepth;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCrownDepth = length(position);");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vCrownDepth;")
      .replace(
        "#include <normal_fragment_begin>",
        `#include <normal_fragment_begin>
        #ifdef DOUBLE_SIDED
          normal *= faceDirection;
          nonPerturbedNormal = normal;
        #endif`,
      )
      .replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= mix(0.45, 1.0, smoothstep(0.35, 1.0, vCrownDepth));
        // Leaves are thin: looking toward the sun (or moon) through the outer leaves of a crown,
        // the light comes through them, yellow-green, most strongly near the sun.
        #if NUM_DIR_LIGHTS > 0
        {
          float through = max(dot(-normalize(vViewPosition), directionalLights[0].direction), 0.0);
          float edge = smoothstep(0.55, 1.0, vCrownDepth);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.05, 1.15, 0.7) * directionalLights[0].color
            * pow(through, 6.0) * edge * ${LEAF_GLOW.toFixed(2)};
        }
        #endif`,
      );
  };
  const prevKey = material.customProgramCacheKey ? material.customProgramCacheKey.bind(material) : () => "";
  material.customProgramCacheKey = () => `crown-shading-v2-${prevKey()}`;
  return material;
}

export const LEAF_GLOW = 0.32;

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
  const b = new GeoBuilder({ colors: true });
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

// Lean in local space, before each tree's own yaw, so neighbouring trunks
// incline in different directions. Keep the root at the mapped obstacle and
// the fork at the same height and offset in both detail levels.
const trunkLean = new THREE.Matrix4().makeShear(0, 0, 0.145, 0, 0, 0);

// Trunk with three or four limbs forking into the crown; unit height of trunk to the fork.
function trunkGeometry(seed) {
  const rnd = mulberry(seed * 104729 + 1);
  const parts = [new THREE.CylinderGeometry(0.1, 0.17, 1, 7).translate(0, 0.5, 0)];
  const limbs = 3 + Math.floor(rnd() * 2);
  for (let i = 0; i < limbs; i++) {
    const len = 0.7 + rnd() * 0.4;
    const g = new THREE.CylinderGeometry(0.035, 0.08, len, 5).translate(0, len / 2, 0);
    g.rotateZ(0.45 + rnd() * 0.35);
    g.rotateY((i / limbs) * Math.PI * 2 + rnd());
    g.translate(0, 0.92, 0);
    parts.push(g);
  }
  return mergeGeometries(
    parts.map((p) => (p.index ? p.toNonIndexed() : p)),
    false,
  ).applyMatrix4(trunkLean);
}

// A conifer's height, crown radius and tint, from its key: the same in both render paths.
// Slenderness varies a little from tree to tree around CONIFER_SLENDER.
export const CONIFER_SLENDER = 0.26;
export function coniferForm(t) {
  const hgt = (8 + hash01(t.key, 21) * 6) * t.size;
  const r = hgt * CONIFER_SLENDER * (0.9 + 0.2 * hash01(t.key, 35));
  const color = new THREE.Color(NEEDLE[Math.floor(hash01(t.key, 22) * NEEDLE.length)]);
  return { hgt, r, color };
}

// Conifer: drooping branch tiers, each wider and lower than the one above, in a unit space that
// the tree scales to its radius (x, z) and height (y). Every tier arches out from the trunk and
// droops at its tips; its rim is scalloped into branch sprays at uneven angles, turned differently
// on each tier so they never line up, and the needle texture's fringe (CONIFER_FRINGE) cuts the
// rim into tufts. Vertex colours run from deep shade by the trunk to lit tips, and normals lean
// out of the tree and up, so the tiers read as soft layers rather than flat cone facets. The
// distant form keeps the tiers and sprays with one ring per tier.
export function coniferGeometry(seed, detailed = true) {
  const rnd = mulberry(seed * 3571 + 5);
  const tiers = detailed ? 6 : 5;
  const seg = detailed ? 12 : 8;
  const rings = detailed ? [0.55, 1] : [1]; // radial fractions of each ring past the trunk
  const position = [],
    color = [],
    uv = [],
    angle = [],
    index = [];
  const vertex = (a, radius, y, u, v, shade) => {
    position.push(Math.cos(a) * radius, y, Math.sin(a) * radius);
    const k = shade * (0.94 + 0.12 * rnd());
    color.push(k, k, k);
    uv.push(u, v);
    angle.push(a);
    return angle.length - 1;
  };
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const R = (1 - 0.72 * f) * (0.95 + 0.1 * rnd());
    const rimY = 0.07 + 0.78 * f + 0.02 * (rnd() - 0.5);
    // the top tier rises to the leader
    const drop = 0.3 - 0.06 * f + (t === tiers - 1 ? 0.1 : 0);
    const turn = rnd() * Math.PI * 2;
    const repeats = Math.max(1, Math.round(4 * R)); // needle tiles around the tier
    const tone = 0.84 + 0.2 * f; // lower tiers sit in the upper ones' shade
    // A spray's tip at every even rim vertex, a notch between: reach, extra droop and angle.
    const rim = [];
    for (let i = 0; i < seg; i++) {
      const tip = i % 2 === 0;
      rim.push({
        reach: tip ? 1 + 0.08 * rnd() : 0.86 + 0.06 * rnd(),
        sag: tip ? 0.03 + 0.02 * rnd() : -0.01,
        a: turn + ((i + (rnd() - 0.5) * 0.5) / seg) * Math.PI * 2,
        tip,
      });
    }
    const at = (i) => (i < seg ? rim[i] : { ...rim[0], a: rim[0].a + Math.PI * 2 });
    // One apex per segment, so each keeps its own u; each ring repeats its first vertex at the seam.
    const apex = [];
    for (let i = 0; i < seg; i++) {
      const a = (at(i).a + at(i + 1).a) / 2;
      apex.push(vertex(a, 0, rimY + drop, ((i + 0.5) / seg) * repeats, 1, 0.5 * tone));
    }
    let inner = null;
    for (const s of rings) {
      const ring = [];
      for (let i = 0; i <= seg; i++) {
        const { reach, sag, a, tip } = at(i);
        const radius = R * s * (1 + (reach - 1) * s ** 1.5);
        // arched: the inner branch rises above the straight line from trunk to tip
        const y = rimY + drop - drop * s ** 1.6 - sag * s ** 3;
        const shade = s < 1 ? 0.78 : tip ? 1.1 : 0.92;
        ring.push(vertex(a, radius, y, (i / seg) * repeats, 1 - s, shade * tone));
      }
      for (let i = 0; i < seg; i++) {
        if (!inner) index.push(apex[i], ring[i + 1], ring[i]);
        else index.push(inner[i], inner[i + 1], ring[i], inner[i + 1], ring[i + 1], ring[i]);
      }
      inner = ring;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(index);
  // Normals in the tree's own proportions (a crown CONIFER_SLENDER as wide as it is tall): the
  // surface's, half bent toward a direction out of the trunk and 40 degrees up. Stored for the unit
  // space, so the tree's non-uniform scale turns them back into these.
  const K = CONIFER_SLENDER;
  geo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      position.map((p, i) => (i % 3 === 1 ? p : p * K)),
      3,
    ),
  );
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal;
  const n = new THREE.Vector3(),
    out = new THREE.Vector3();
  const up = Math.sin(THREE.MathUtils.degToRad(40)),
    across = Math.cos(THREE.MathUtils.degToRad(40));
  for (let i = 0; i < nrm.count; i++) {
    n.fromBufferAttribute(nrm, i);
    out.set(Math.cos(angle[i]) * across, up, Math.sin(angle[i]) * across);
    n.lerp(out, 0.5).normalize();
    n.set(n.x * K, n.y, n.z * K).normalize();
    nrm.setXYZ(i, n.x, n.y, n.z);
  }
  geo.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  geo.computeBoundingSphere();
  return geo;
}

// Leaves sway: the higher and further out on the crown, the more; each tree on its own phase.
function withWind(material, amount) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uTime = lighting.time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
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
        float ph = dot(treePos.xz, vec2(0.13, 0.071));
        float reach = clamp(length(position.xz) * 0.8 + position.y * 0.4, 0.0, 1.5);
        float gust = 0.6 + 0.4 * sin(uTime * 0.45 + ph * 0.3);
        transformed.x += ${amount.toFixed(3)} * reach * gust * (sin(uTime * 1.7 + ph + position.y * 2.0) + 0.4 * sin(uTime * 4.1 + ph * 2.3 + position.x * 5.0));
        transformed.z += ${amount.toFixed(3)} * reach * gust * 0.7 * cos(uTime * 1.3 + ph * 1.4 + position.z * 3.0);`,
      );
  };
  const prevKey = material.customProgramCacheKey ? material.customProgramCacheKey.bind(material) : () => "";
  material.customProgramCacheKey = () => `wind-${amount}-${prevKey()}`;
  return material;
}

// A lighter preset's distant trees (far-detail.js): the same crown on about half the leaf cards, each
// larger again so they cover as much, round a core with a quarter of the faces, on a three-sided trunk.
// The conifer's distant shape is already this plain.
const farShapes = {
  crown: () => crownGeometry(1, 22, 2.15),
  core: () => coreGeometry(1, 0).scale(1.12, 1.12, 1.12),
  trunk: () => new THREE.CylinderGeometry(0.1, 0.17, 1, 3, 1, true).translate(0, 0.5, 0).applyMatrix4(trunkLean),
};
const madeFar = {};
const farShape = (kind) => (madeFar[kind] ??= farShapes[kind]());

// The trees the map's scenery places, less those standing in mapped water: the scenery plants open
// ground without knowing the parks layer's ponds and rivers, which water.js draws. Render-only, so
// the simulation's own list (sceneryFor) is untouched.
export function drawnTrees(map) {
  const spots = sceneryFor(map).trees;
  const bodies = waterBodies(map);
  return bodies.length ? spots.filter((t) => !inWater(bodies, t.x, t.y)) : spots;
}

// Tall, spreading and columnar crowns share the same leaf and core geometry.
// Raise the lower canopy around crossing, stop, yield and zone signs.
export function broadleafForm(t, signs) {
  const shape = hash01(t.key, 33);
  const spread = shape < 0.33 ? 1.12 : shape < 0.7 ? 0.92 : 0.74;
  const reach = shape < 0.33 ? 0.74 : shape < 0.7 ? 0.98 : 1.14;
  const trimmed = signs?.near(t.x, t.y, 8).length > 0;
  const radius = (2.3 + hash01(t.key, 24) * 1.5) * t.size * (trimmed ? 0.8 : 1);
  const rx = radius * spread,
    rz = rx * (0.8 + 0.24 * hash01(t.key, 34)),
    ry = radius * reach;
  // Allow for the lowest leaf corners of both near and distant cards.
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

export function buildTrees(map) {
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
  const hasBroadleaf = spots.some((t) => t.kind !== "conifer");
  const hasConifer = spots.some((t) => t.kind === "conifer");
  const crowns = [],
    cores = [],
    trunks = [],
    conifers = [];
  const distantCrown = hasBroadleaf ? crownGeometry(1, 40, 1.6) : null;
  const distantCore = hasBroadleaf ? coreGeometry(1, 1) : null;
  const distantTrunk = new THREE.CylinderGeometry(0.1, 0.17, 1, 5).translate(0, 0.5, 0).applyMatrix4(trunkLean);
  const distantConifer = hasConifer ? coniferGeometry(1, false) : null;
  const leafMap = hasBroadleaf ? leafTexture() : null;
  // Alpha to coverage turns the cutout edge into a partial-coverage edge wherever the target is
  // multisampled (Low draws to the antialiased canvas, High to a multisampled scene target). The
  // view switches it off on single-sample targets (see SceneView.applyCoverage).
  const leafMat = withWind(
    crownShading(
      snowable(
        new THREE.MeshStandardMaterial({
          map: leafMap,
          alphaTest: LEAF_CUTOFF,
          alphaToCoverage: true,
          // Alpha chooses the covered MSAA samples. Each covered sample
          // replaces the colour but keeps the sky or street's opaque alpha.
          // Otherwise a PNG still shows through to the page along every leaf.
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.ZeroFactor,
          blendSrcAlpha: THREE.ZeroFactor,
          blendDstAlpha: THREE.OneFactor,
          side: THREE.DoubleSide,
          roughness: 0.78,
          metalness: 0,
        }),
        "leaf",
      ),
    ),
    0.05,
  );
  leafMat.userData.coverageEdges = true;
  // Shadows sway with the leaves. A still shadow caster under moving leaves shadowed each card by
  // its own offset copy, so dark blotches swam across the crowns in any wind.
  const leafDepth = withWind(
    new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: leafMap,
      alphaTest: LEAF_CUTOFF,
      side: THREE.DoubleSide,
    }),
    0.05,
  );
  const coreMat = leafyCore(snowable(new THREE.MeshStandardMaterial({ roughness: 0.95 }), "leaf"), leafMap);
  // The needle tiers cut their fringes like the leaf cards (alpha to coverage, same blending) and
  // shade with their vertex colours under each tree's tint. Their shadows keep the fringe.
  const needleMap = hasConifer ? coniferTexture() : null;
  const needleMat = withWind(
    snowable(
      new THREE.MeshStandardMaterial({
        map: needleMap,
        vertexColors: true,
        alphaTest: LEAF_CUTOFF,
        alphaToCoverage: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.ZeroFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor,
        side: THREE.DoubleSide,
        roughness: 0.85,
      }),
      "leaf",
    ),
    0.02,
  );
  needleMat.userData.coverageEdges = true;
  const needleDepth = withWind(
    new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: needleMap,
      alphaTest: LEAF_CUTOFF,
      side: THREE.DoubleSide,
    }),
    0.02,
  );
  const barkMat = facadeLit(new THREE.MeshStandardMaterial({ map: barkTexture(), color: 0xab9380, roughness: 0.95 }));
  barkMat.userData.surface = "bark"; // (rain darkens the trunks: weather.js)

  if (multiDrawAvailable()) {
    const geometry = {
      trunk: (v) => (trunks[v] ??= trunkGeometry(v + 1)),
      core: (v) => (cores[v] ??= coreGeometry(v + 1)),
      crown: (v) => (crowns[v] ??= crownGeometry(v + 1)),
      conifer: (v) => (conifers[v] ??= coniferGeometry(v + 1)),
    };
    const materials = { trunk: barkMat, core: coreMat, crown: leafMat, conifer: needleMat };
    const distant = { trunk: distantTrunk, core: distantCore, crown: distantCrown, conifer: distantConifer };
    const depth = { crown: leafDepth, conifer: needleDepth };
    buildBatchedTrees(group, spots, { geometry, materials, distant, depth, forms });
    return group;
  }

  const chunks = new Map();
  const bucket = (x, y) => {
    const k = `${Math.floor(x / CHUNK)},${Math.floor(y / CHUNK)}`;
    if (!chunks.has(k))
      chunks.set(k, { trunk: [[], [], []], crown: [[], [], []], core: [[], [], []], conifer: [[], [], []] });
    return chunks.get(k);
  };
  const q = new THREE.Quaternion(),
    Y = new THREE.Vector3(0, 1, 0),
    position = new THREE.Vector3(),
    scale = new THREE.Vector3();
  const inst = (x, y, z, sx, sy, sz, rot, col = null) => ({
    m: new THREE.Matrix4().compose(position.set(x, z, -y), q.setFromAxisAngle(Y, rot), scale.set(sx, sy, sz)),
    col,
  });
  for (const t of spots) {
    const b = bucket(t.x, t.y);
    const rot = hash01(t.key, 20) * Math.PI * 2;
    const v = Math.floor(hash01(t.key, 26) * VARIANTS);
    if (t.kind === "conifer") {
      const { hgt, r, color: c } = coniferForm(t);
      b.trunk[v].push(inst(t.x, t.y, 0, 1.2, hgt * 0.3, 1.2, rot));
      b.conifer[v].push(inst(t.x, t.y, 0, r, hgt, r, rot, c));
      continue;
    }
    const { trunkH, rx, ry, rz, cz } = forms.get(t);
    const base = crownTint(t).color;
    b.trunk[v].push(inst(t.x, t.y, 0, 1.5 * t.size, trunkH, 1.5 * t.size, rot));
    b.crown[v].push(inst(t.x, t.y, cz, rx, ry, rz, rot, base));
    b.core[v].push(inst(t.x, t.y, cz, rx, ry, rz, rot, base.clone().multiplyScalar(0.8)));
  }

  const emit = (level, geo, mat, list, depthMat = null) => {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => {
      mesh.setMatrixAt(i, it.m);
      if (it.col) mesh.setColorAt(i, it.col);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (depthMat) mesh.customDepthMaterial = depthMat;
    mesh.computeBoundingSphere();
    level.add(mesh);
  };
  const swap = new MeshSwap("tree");
  for (const c of chunks.values()) {
    const near = new THREE.Group(),
      far = new THREE.Group();
    for (let v = 0; v < VARIANTS; v++) {
      if (c.trunk[v].length) trunks[v] ??= trunkGeometry(v + 1);
      if (c.core[v].length) cores[v] ??= coreGeometry(v + 1);
      if (c.crown[v].length) crowns[v] ??= crownGeometry(v + 1);
      if (c.conifer[v].length) conifers[v] ??= coniferGeometry(v + 1);
      emit(near, trunks[v], barkMat, c.trunk[v]);
      emit(near, cores[v], coreMat, c.core[v]);
      emit(near, crowns[v], leafMat, c.crown[v], leafDepth);
      emit(near, conifers[v], needleMat, c.conifer[v], needleDepth);
    }
    // Merge distant variants into one batch per part; per-instance color and scale preserve variety.
    emit(far, distantTrunk, barkMat, c.trunk.flat());
    emit(far, distantCore, coreMat, c.core.flat());
    emit(far, distantCrown, leafMat, c.crown.flat(), leafDepth);
    emit(far, distantConifer, needleMat, c.conifer.flat());
    for (const mesh of far.children) {
      const kind = { [distantTrunk.id]: "trunk", [distantCore?.id]: "core", [distantCrown?.id]: "crown" }[
        mesh.geometry.id
      ];
      // (the instances' matrices are in world space, and so is the sphere round them)
      if (kind) swap.swap(mesh, () => farShape(kind), mesh.boundingSphere);
    }
    const lod = chunkLOD(near, far);
    lod.sceneryCount = c.trunk.reduce((n, list) => n + list.length, 0);
    group.add(lod);
  }
  group.add(swap);
  return group;
}

// With multi-draw, each material costs one draw per cell in the same grid as parked cars.
// BatchLOD switches each tree individually. Placement, colour, scale and the switch's 10%
// hysteresis match the chunked trees.
export const TREE_DETAIL_M = [180, 200];
function buildBatchedTrees(group, spots, { geometry, materials, distant, depth, forms }) {
  const cells = new BatchCells();
  const lod = new BatchLOD([TREE_DETAIL_M], { kind: "tree" });
  lod.name = "Street tree detail";
  const q = new THREE.Quaternion(),
    Y = new THREE.Vector3(0, 1, 0),
    position = new THREE.Vector3(),
    scale = new THREE.Vector3();
  const objects = [];
  const part = (kind, x, y, z, sx, sy, sz, rot, v, color = null) => {
    const builder = cells.at(kind, materials[kind], x, -y, { name: `Street trees ${kind}`, castShadow: true });
    const near = geometry[kind](v);
    builder.shape(distant[kind]); // the batch holds both levels; BatchLOD picks one per tree
    const matrix = new THREE.Matrix4().compose(
      position.set(x, z, -y),
      q.setFromAxisAngle(Y, rot),
      scale.set(sx, sy, sz),
    );
    const far = farShapes[kind] && (() => farShape(kind));
    return { builder, id: builder.add(near, matrix, color), levels: [near, distant[kind]], far };
  };
  for (const t of spots) {
    const rot = hash01(t.key, 20) * Math.PI * 2;
    const v = Math.floor(hash01(t.key, 26) * VARIANTS);
    if (t.kind === "conifer") {
      const { hgt, r, color: c } = coniferForm(t);
      objects.push([
        t,
        [part("trunk", t.x, t.y, 0, 1.2, hgt * 0.3, 1.2, rot, v), part("conifer", t.x, t.y, 0, r, hgt, r, rot, v, c)],
      ]);
      continue;
    }
    const { trunkH, rx, ry, rz, cz } = forms.get(t);
    const base = crownTint(t).color;
    objects.push([
      t,
      [
        part("trunk", t.x, t.y, 0, 1.5 * t.size, trunkH, 1.5 * t.size, rot, v),
        part("core", t.x, t.y, cz, rx, ry, rz, rot, v, base.clone().multiplyScalar(0.8)),
        part("crown", t.x, t.y, cz, rx, ry, rz, rot, v, base),
      ],
    ]);
  }
  for (const batch of cells.build(group)) {
    const kind = batch.name.slice("Street trees ".length);
    if (depth[kind]) batch.customDepthMaterial = depth[kind];
  }
  for (const [t, parts] of objects) lod.addObject(t.x, -t.y, parts);
  // Every tree starts detailed; the first update from the camera sets each one's level.
  group.add(lod);
  group.userData.batched = true;
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
