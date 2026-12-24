// Snowbanks (sim/snowbanks.js) along the kerbs: white, lumpy mounds on the gutter and the boulevard,
// higher at the corners, grey-brown with road grit and slush where they face the street. Cull the
// cells separately for every camera and light. These banks are scenery only.

import * as THREE from "three";
import { headingAt, pointAt } from "../map/mapdata.js";
import { batchStaticMeshes, multiDrawAvailable } from "./batching.js";
import { snowable } from "./weather.js";

// Drawn after the ground's markings (render/scene.js LAYER.marking), like a speed hump: the banks rise
// above the ground and write depth, so cars hide them.
const RENDER_ORDER = -18;
const STEP_M = 1.0; // along the kerb
const ACROSS = 7; // points across a bank
const STRIDE = (ACROSS - 1) * 6; // two triangles between each pair of columns
// The smaller cells share one multi-draw. Separate meshes trade a little
// extra geometry for fewer calls in browsers without WEBGL_multi_draw.
const BATCH_CELL_M = 50;
const FALLBACK_CELL_M = 100;
const LIFT = 0.012; // the foot of a bank, just above the ground
const CLEAN = [0.93, 0.94, 0.96],
  GRIT = [0.43, 0.4, 0.36],
  ICE = [0.8, 0.84, 0.88];

// A small deterministic noise: lumps that stay put frame to frame.
const hash = (x, y) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const smooth = (u) => {
  const t = Math.max(0, Math.min(1, u));
  return t * t * (3 - 2 * t);
};

// The height of run `run` at `s` along it, from its lumps (evenly along it), tapering at its ends.
function heightAt(run, s) {
  const k = (s - run.s0) / ((run.s1 - run.s0) / (run.h.length - 1)),
    i = Math.max(0, Math.min(run.h.length - 2, Math.floor(k))),
    f = smooth(k - i);
  const h = run.h[i] * (1 - f) + run.h[i + 1] * f;
  const taper = Math.min(smooth((s - run.s0) / 1.2), smooth((run.s1 - s) / 1.2));
  return h * (0.35 + 0.65 * taper);
}

// What a far cell draws on a lighter preset (far-detail.js): the foot, ridge and back of the bank on every
// third cross-section, over the vertices the cell already has. A strip keeps its first and last section, so
// it still meets the next cell's.
const FAR_STEP = 3;
function farBank(spans) {
  const corners = [];
  let first = 0;
  for (const { length, side } of spans) {
    for (let i = 0; i < length; i += FAR_STEP) {
      const a = first + i * ACROSS,
        b = first + Math.min(length, i + FAR_STEP) * ACROSS;
      for (let j = 0; j < ACROSS - 1; j += FAR_STEP) {
        const k = j + FAR_STEP;
        if (side > 0) corners.push(a + j, b + j, a + k, a + k, b + j, b + k);
        else corners.push(a + j, a + k, b + j, a + k, b + k, b + j);
      }
    }
    first += (length + 1) * ACROSS;
  }
  return new Uint32Array(corners);
}

// A cell owns complete strips between consecutive cross-sections. Copy the
// shared end row from the whole bank *after* computing its normals.
// This preserves the exact narrowing edge, colours and lighting.
function cellGeometry(bank, spans) {
  const vertices = spans.reduce((n, span) => n + (span.length + 1) * ACROSS, 0);
  const geometry = new THREE.BufferGeometry();
  for (const [name, whole] of Object.entries(bank)) {
    const array = new Float32Array(vertices * 3);
    let offset = 0;
    for (const { start, length } of spans) {
      const size = (length + 1) * ACROSS * 3;
      array.set(whole.subarray(start * 3, start * 3 + size), offset);
      offset += size;
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(array, 3));
  }
  const corners = spans.reduce((n, span) => n + span.length * STRIDE, 0);
  const index = vertices > 65535 ? new Uint32Array(corners) : new Uint16Array(corners);
  let at = 0,
    first = 0;
  for (const { length, side } of spans) {
    for (let i = 0; i < length; i++)
      for (let j = 0; j < ACROSS - 1; j++) {
        const a = first + i * ACROSS + j,
          b = a + ACROSS;
        // (wound so the faces look up whichever kerb it is)
        index[at] = a;
        index[at + 1] = side > 0 ? b : a + 1;
        index[at + 2] = side > 0 ? a + 1 : b;
        index[at + 3] = a + 1;
        index[at + 4] = side > 0 ? b : b + 1;
        index[at + 5] = side > 0 ? b + 1 : b;
        at += 6;
      }
    first += (length + 1) * ACROSS;
  }
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  geometry.userData.far = () => farBank(spans);
  return geometry;
}

// Close up a bank is old snow the plough threw: lumpy and grainy, the road's grit in it in patches rather than as
// an even stain, and lit by the street lamps like the ground beside it.
const SEEN_M = [18, 55]; // the grain fades between these
function bankMaterial() {
  const material = snowable(
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0, side: THREE.DoubleSide }),
    "bank",
  );
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <normalmap_pars_fragment>",
        `#include <normalmap_pars_fragment>
        // (the lumps' height in metres at a point of the ground)
        float bankLumps( vec2 p ) { return 0.05 * snowNoise( p * 4.3 ) + 0.018 * snowNoise( p * 15.0 + 5.0 ); }
        // (the grain needs height as a direction of its own: folded into the other two it cancels on banks
        // that face one way, and their dirt runs in spikes)
        float bankGrain( vec3 p ) {
          float k = floor( p.y ), f = p.y - k;
          return mix( snowNoise( p.xz + k * 17.3 ), snowNoise( p.xz + k * 17.3 + 17.3 ), f * f * ( 3.0 - 2.0 * f ) );
        }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec3 bankAt = ( ( vec4( - vViewPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
        float bankNear = 1.0 - smoothstep( ${SEEN_M.map((m) => m.toFixed(1)).join(", ")}, vViewPosition.z );
        #ifdef USE_COLOR
        {
          float stain = clamp( ( ${CLEAN[0]} - vColor.r ) / ${(CLEAN[0] - GRIT[0]).toFixed(3)}, 0.0, 1.0 );
          float patches = 0.6 * bankGrain( bankAt * 6.0 ) + 0.4 * bankGrain( bankAt * 31.0 );
          float grit = smoothstep( 0.25, 0.85, stain * 1.5 + ( patches - 0.5 ) * 1.1 * step( 0.01, stain ) );
          vec3 old = mix( vec3( ${CLEAN.join(", ")} ), vec3( ${GRIT.join(", ")} ), grit );
          diffuseColor.rgb = mix( diffuseColor.rgb, old * ( 0.95 + 0.1 * patches ), bankNear );
        }
        #endif`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        if ( bankNear > 0.0 ) {
          float lump = bankLumps( bankAt.xz );
          vec2 fall = vec2( bankLumps( bankAt.xz + vec2( 0.03, 0.0 ) ), bankLumps( bankAt.xz + vec2( 0.0, 0.03 ) ) ) - lump;
          normal = normalize( normal - ( viewMatrix * vec4( fall.x, 0.0, fall.y, 0.0 ) ).xyz * ( bankNear * 26.0 ) );
        }`,
      );
  };
  material.customProgramCacheKey = () => `snowbank-${prevKey}`;
  return material;
}

// The normals of a run of `n` cross-sections from vertex `base` on, as BufferGeometry.computeVertexNormals gives
// them to the bit: each triangle's, by its size, summed at its corners.
function addNormals({ position, normal }, base, n, side) {
  const face = (a, b, c) => {
    const bx = position[b],
      by = position[b + 1],
      bz = position[b + 2];
    const cx = position[c] - bx,
      cy = position[c + 1] - by,
      cz = position[c + 2] - bz;
    const ax = position[a] - bx,
      ay = position[a + 1] - by,
      az = position[a + 2] - bz;
    const x = cy * az - cz * ay,
      y = cz * ax - cx * az,
      z = cx * ay - cy * ax;
    normal[a] += x;
    normal[a + 1] += y;
    normal[a + 2] += z;
    normal[b] += x;
    normal[b + 1] += y;
    normal[b + 2] += z;
    normal[c] += x;
    normal[c + 1] += y;
    normal[c + 2] += z;
  };
  const row = ACROSS * 3;
  for (let i = 0; i < n - 1; i++)
    for (let j = 0; j < ACROSS - 1; j++) {
      const a = (base + i * ACROSS + j) * 3,
        b = a + row;
      if (side > 0) {
        face(a, b, a + 3);
        face(a + 3, b, b + 3);
      } else {
        face(a, a + 3, b);
        face(a + 3, b + 3, b);
      }
    }
  for (let at = base * 3; at < (base + n * ACROSS) * 3; at += 3) {
    const [x, y, z] = [normal[at], normal[at + 1], normal[at + 2]];
    const unit = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
    normal[at] = x * unit;
    normal[at + 1] = y * unit;
    normal[at + 2] = z * unit;
  }
}

// How high the bank stands at each point across it, of its height there.
const SHAPE = Array.from({ length: ACROSS }, (_, j) => {
  const u = j / (ACROSS - 1);
  return Math.sin(Math.PI * Math.min(1, u / 0.9)) ** 0.7 * (u > 0.9 ? 1 - (u - 0.9) * 6 : 1);
});

export function buildSnowbanks(world, cellSize = multiDrawAvailable() ? BATCH_CELL_M : FALLBACK_CELL_M) {
  const group = new THREE.Group();
  group.name = "snowbanks";
  const cells = new Map();
  const banks = []; // each run, its edge and how many cross-sections it has
  let vertices = 0;
  for (const run of world.snowbanks.geo.runs) {
    const e = world.map.edges.get(run.edge);
    if (!e) continue;
    const n = Math.max(2, Math.ceil((run.s1 - run.s0) / STEP_M) + 1);
    banks.push({ run, e, n });
    vertices += n * ACROSS;
  }
  if (!vertices) return group;
  const bank = {
    position: new Float32Array(vertices * 3),
    color: new Float32Array(vertices * 3),
    normal: new Float32Array(vertices * 3),
  };
  let base = 0;
  for (const { run, e, n } of banks) {
    const len = run.s1 - run.s0;
    let at = base * 3,
      key,
      span;
    for (let i = 0; i < n; i++) {
      const s = run.s0 + (len * i) / (n - 1),
        p = pointAt(e.pts, e.cum, s),
        h = headingAt(e.pts, e.cum, s),
        [sin, cos] = [Math.sin(h), Math.cos(h)];
      const top = heightAt(run, s);
      // (the face toward the street wanders in and out a little; the bank is highest just kerb-side of its middle)
      const inner = run.inner - run.side * (hash(s, run.inner) - 0.5) * 0.25,
        outer = run.outer + run.side * (hash(s, run.outer) - 0.5) * 0.3;
      if (i < n - 1) {
        // (the cell the middle of the strip begins in)
        const lat = inner + (outer - inner) * (3 / (ACROSS - 1));
        const x = Math.floor((p[0] + sin * lat) / cellSize),
          z = Math.floor(-(p[1] - cos * lat) / cellSize);
        if (key !== `${x},${z}`) {
          key = `${x},${z}`;
          span = { start: base + i * ACROSS, length: 0, side: run.side };
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(span);
        }
        span.length++;
      }
      for (let j = 0; j < ACROSS; j++) {
        const u = j / (ACROSS - 1),
          lat = inner + (outer - inner) * u;
        const lumpy = 1 + (hash(s * 1.7, u * 9.3 + run.dirt) - 0.5) * 0.18;
        const y = LIFT + Math.max(0, top * SHAPE[j] * lumpy);
        bank.position[at] = p[0] + sin * lat;
        bank.position[at + 1] = y;
        bank.position[at + 2] = -(p[1] - cos * lat);
        // (grit and slush thrown up by traffic on the street side, low down; icy where it is packed hard)
        const dirt = Math.max(0, 1 - u * 2.2) * (0.55 + 0.45 * run.dirt) * Math.max(0, 1 - (y / (top + 0.01)) * 0.8);
        const ice = 0.25 * (hash(s, u) > 0.85 ? 1 : 0);
        for (let c = 0; c < 3; c++, at++) bank.color[at] = CLEAN[c] * (1 - dirt - ice) + GRIT[c] * dirt + ICE[c] * ice;
      }
    }
    addNormals(bank, base, n, run.side);
    base += n * ACROSS;
  }
  const material = bankMaterial();
  for (const spans of cells.values()) {
    const mesh = new THREE.Mesh(cellGeometry(bank, spans), material);
    mesh.name = "Snowbank cell";
    mesh.renderOrder = RENDER_ORDER;
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  return batchStaticMeshes(group, "bank");
}

export const view = {
  mount: {
    order: 14,
    run({ view, world }) {
      if (!world.snowbanks?.geo.runs.length) return null;
      view.addScenery(buildSnowbanks(world));
      return true;
    },
  },
};
