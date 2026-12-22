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
// shared end row from the original mesh *after* computing the normals of the
// whole bank. This preserves the exact narrowing edge, colours and lighting.
function cellGeometry(source, spans) {
  const vertices = spans.reduce((n, span) => n + (span.length + 1) * ACROSS, 0);
  const geometry = new THREE.BufferGeometry();
  for (const name of ["position", "color", "normal"]) {
    const array = new Float32Array(vertices * 3);
    const original = source.getAttribute(name).array;
    let offset = 0;
    for (const { start, length } of spans) {
      const size = (length + 1) * ACROSS * 3;
      array.set(original.subarray(start * 3, start * 3 + size), offset);
      offset += size;
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(array, 3));
  }
  const indices = [];
  let vertex = 0;
  for (const { start, length, index } of spans) {
    for (let i = index; i < index + length * STRIDE; i++) indices.push(source.index.array[i] - start + vertex);
    vertex += (length + 1) * ACROSS;
  }
  geometry.setIndex(indices);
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

export function buildSnowbanks(world, cellSize = multiDrawAvailable() ? BATCH_CELL_M : FALLBACK_CELL_M) {
  const group = new THREE.Group();
  group.name = "snowbanks";
  const cells = new Map();
  const map = world.map,
    pos = [],
    col = [],
    idx = [];
  for (const run of world.snowbanks.geo.runs) {
    const e = map.edges.get(run.edge);
    if (!e) continue;
    const len = run.s1 - run.s0,
      n = Math.max(2, Math.ceil(len / STEP_M) + 1),
      base = pos.length / 3;
    for (let i = 0; i < n; i++) {
      const s = run.s0 + (len * i) / (n - 1),
        p = pointAt(e.pts, e.cum, s),
        h = headingAt(e.pts, e.cum, s);
      const top = heightAt(run, s);
      // (the face toward the street wanders in and out a little; the bank is highest just kerb-side of its middle)
      const inner = run.inner - run.side * (hash(s, run.inner) - 0.5) * 0.25,
        outer = run.outer + run.side * (hash(s, run.outer) - 0.5) * 0.3;
      for (let j = 0; j < ACROSS; j++) {
        const u = j / (ACROSS - 1),
          lat = inner + (outer - inner) * u;
        const shape = Math.sin(Math.PI * Math.min(1, u / 0.9)) ** 0.7 * (u > 0.9 ? 1 - (u - 0.9) * 6 : 1);
        const lumpy = 1 + (hash(s * 1.7, u * 9.3 + run.dirt) - 0.5) * 0.18;
        const y = LIFT + Math.max(0, top * shape * lumpy);
        pos.push(p[0] + Math.sin(h) * lat, y, -(p[1] - Math.cos(h) * lat));
        // (grit and slush thrown up by traffic on the street side, low down; icy where it is packed hard)
        const dirt = Math.max(0, 1 - u * 2.2) * (0.55 + 0.45 * run.dirt) * Math.max(0, 1 - (y / (top + 0.01)) * 0.8);
        const ice = 0.25 * (hash(s, u) > 0.85 ? 1 : 0);
        for (let c = 0; c < 3; c++) col.push(CLEAN[c] * (1 - dirt - ice) + GRIT[c] * dirt + ICE[c] * ice);
      }
    }
    let previous, span;
    for (let i = 0; i < n - 1; i++) {
      const start = base + i * ACROSS;
      const middle = (start + 3) * 3;
      const key = `${Math.floor(pos[middle] / cellSize)},${Math.floor(pos[middle + 2] / cellSize)}`;
      if (previous !== key) {
        span = { start, index: idx.length, length: 0, side: run.side };
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(span);
        previous = key;
      }
      span.length++;
      for (let j = 0; j < ACROSS - 1; j++) {
        const a = base + i * ACROSS + j,
          b = a + ACROSS;
        // (wound so the faces look up whichever kerb it is)
        if (run.side > 0) idx.push(a, b, a + 1, a + 1, b, b + 1);
        else idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  if (!idx.length) return group;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const material = bankMaterial();
  for (const spans of cells.values()) {
    const mesh = new THREE.Mesh(cells.size === 1 ? g : cellGeometry(g, spans), material);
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
