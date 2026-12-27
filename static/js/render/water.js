// Open water: the sea around Vancouver (surroundings.js) and the ponds, lakes and rivers a map's
// parks layer outlines (parks.js). One material for both. Two copies of a tileable ripple normal
// map scroll across each other in world space, so the surface moves and never shows its tile; a
// glossy surface then mirrors the sky through the environment map, with the Fresnel rise toward
// grazing angles that the standard BRDF gives. Rain roughens and chops it, and the water near the
// shore is lighter where the bed shows through (`aShore`, 0 at the edge to 1 a few meters out).

import * as THREE from "three";
import { bounds } from "../map/polygon.js";
import { lighting } from "./atmosphere.js";
import { WATER_TILE, waterSurface } from "./textures.js";
import { snowable } from "./weather.js";

export { inWater, joinBanks, seaBodies, waterBodies, waterFinder, waterMask } from "../map/waters.js";

const SHORE_M = 6; // the shallow band along a shore, in meters

// `deep` is the colour of open water, `shallow` the colour close in; `chop` scales the ripples
// (the open sea is rougher than a park pond).
export function waterMaterial({ deep = 0x1b3440, shallow = 0x3d5a52, chop = 1, haze = false, whitecaps = false } = {}) {
  const ripples = waterSurface();
  const material = new THREE.MeshStandardMaterial({
    color: deep,
    roughness: 0.07,
    metalness: 0,
    envMapIntensity: 1.35,
    fog: !haze,
  });
  // (snowable: water is lit by the street lamps at night and takes the cloud shadows; it never
  // keeps snow, since its surface has no entry in the snow cover table)
  snowable(material, "water");
  material.userData.water = true;
  const shallowColor = new THREE.Color(shallow);
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.waterRipples = { value: ripples };
    shader.uniforms.waterTime = lighting.time;
    shader.uniforms.waterWet = lighting.wet;
    shader.uniforms.waterNight = lighting.night;
    shader.uniforms.waterShallow = { value: shallowColor };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float aShore;\nvarying float vShore;\nvarying vec2 vWaterXZ;",
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vWaterXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;
        vShore = aShore;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D waterRipples;
        uniform float waterTime, waterWet, waterNight;
        uniform vec3 waterShallow;
        varying float vShore;
        varying vec2 vWaterXZ;`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        // lighter over the shallows, where the bed shows through
        diffuseColor.rgb = mix( waterShallow, diffuseColor.rgb, smoothstep( 0.0, 1.0, vShore ) );`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        // raindrops break the mirror
        roughnessFactor = mix( roughnessFactor, 0.22, waterWet );`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `{
          // (ground water faces up: its tangent frame is the world's x and -z, as sim x and y)
          vec2 at = vec2( vWaterXZ.x, - vWaterXZ.y ) / ${WATER_TILE.toFixed(1)};
          vec3 a = texture2D( waterRipples, at + vec2( 0.031, 0.017 ) * waterTime ).xyz * 2.0 - 1.0;
          vec3 b = texture2D( waterRipples, at * 1.73 + vec2( -0.023, 0.029 ) * waterTime + 0.37 ).xyz * 2.0 - 1.0;
          // the ripples flatten with distance, where a pixel covers many of them and only their
          // average tilt (none) would show
          float rippleFade = 1.0 - smoothstep( 0.6, 3.0, length( fwidth( at ) ) * 4.0 );
          vec2 tilt = ( a.xy + b.xy ) * ${(0.5 * chop).toFixed(3)} * ( 1.0 + 1.5 * waterWet ) * rippleFade;
          vec3 worldN = normalize( vec3( tilt.x, 1.0, - tilt.y ) );
          normal = normalize( ( viewMatrix * vec4( worldN, 0.0 ) ).xyz );
          // whitecaps fleck rough open water in rain, on the steepest ripple crests
          #ifdef WATER_WHITECAPS
          float whitecap = waterWet * smoothstep( 0.75, 1.05, length( a.xy + b.xy ) ) * rippleFade;
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.82, 0.86, 0.88 ), whitecap * 0.7 );
          roughnessFactor = mix( roughnessFactor, 0.8, whitecap );
          #endif
        }`,
      )
      .replace(
        "#include <aomap_fragment>",
        `// After sunset the environment map lights the street as strongly as the sky itself (atmosphere.js env).
        // Mirrored whole, that made water paler than the sky over it, like a sheet of snow: ripples tilt most of
        // the mirror up to the darker sky overhead.
        reflectedLight.indirectSpecular *= mix( 1.0, 0.45, waterNight );
        #include <aomap_fragment>`,
      );
    if (whitecaps) shader.fragmentShader = `#define WATER_WHITECAPS\n${shader.fragmentShader}`;
  };
  material.customProgramCacheKey = () => `water-${chop}-${haze}-${whitecaps}-${prevKey}`;
  material.needsUpdate = true;
  return material;
}

// Distance from (x, y) to the nearest shore of a body: its outline and islands', or its `shores`
// when it has them. `near` lists the segments close by when a body has many (shoreGrid).
export function shoreDistance(body, x, y, near = null) {
  let best = Infinity;
  const segment = (ax, ay, bx, by) => {
    const dx = bx - ax,
      dy = by - ay,
      l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  };
  if (near) {
    for (const [a, b] of near(x, y)) segment(a[0], a[1], b[0], b[1]);
    return best;
  }
  for (const ring of [body.outer, ...body.holes])
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
      segment(ring[j][0], ring[j][1], ring[i][0], ring[i][1]);
  return best;
}

// A body's shore segments by `reach`-sized cell: (x, y) => the segments within reach of the point's cell.
function shoreGrid(lines, reach) {
  const grid = new Map();
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1],
        b = line[i];
      const cx0 = Math.floor(Math.min(a[0], b[0]) / reach),
        cx1 = Math.floor(Math.max(a[0], b[0]) / reach);
      const cy0 = Math.floor(Math.min(a[1], b[1]) / reach),
        cy1 = Math.floor(Math.max(a[1], b[1]) / reach);
      for (let i2 = cx0; i2 <= cx1; i2++)
        for (let j = cy0; j <= cy1; j++) {
          const k = `${i2},${j}`;
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push([a, b]);
        }
    }
  return (x, y) => {
    const gx = Math.floor(x / reach),
      gy = Math.floor(y / reach),
      out = [];
    for (let i = gx - 1; i <= gx + 1; i++)
      for (let j = gy - 1; j <= gy + 1; j++) for (const s of grid.get(`${i},${j}`) ?? []) out.push(s);
    return out;
  };
}

// The surface of every mapped water body as one geometry (sim coordinates in, Three out), with
// `aShore` from each vertex's distance to the shore. Long edges are split first and each triangle
// of the outline is split up to twice into four, so a lake has interior vertices that carry the
// shallows' gradient instead of only its outline.
export function waterGeometry(bodies, { step: minStep = 12, shore: shoreM = SHORE_M } = {}) {
  const pos = [],
    nrm = [],
    shore = [];
  const edgeLength = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  for (const body of bodies) {
    let perimeter = 0;
    for (let i = 0; i < body.outer.length; i++) {
      const p = body.outer[i],
        q = body.outer[(i + 1) % body.outer.length];
      perimeter += edgeLength(p, q);
    }
    // (a big river's outline is sampled more coarsely, so its shore distances stay cheap)
    const step = Math.max(minStep, perimeter / 150);
    const densify = (ring) => {
      const out = [];
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i],
          q = ring[(i + 1) % ring.length];
        const n = Math.max(1, Math.ceil(edgeLength(p, q) / step));
        for (let k = 0; k < n; k++) out.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
      }
      return out;
    };
    const outer = densify(body.outer),
      holes = body.holes.map(densify);
    // triangles smaller than this are not split further
    const [x0, y0, x1, y1] = bounds(outer);
    const grid = Math.max(step * 2, Math.sqrt(((x1 - x0) * (y1 - y0)) / 4000));
    const contour = outer.map(([x, y]) => new THREE.Vector2(x, y));
    const holeContours = holes.map((h) => h.map(([x, y]) => new THREE.Vector2(x, y)));
    const points = [...outer, ...holes.flat()];
    const tris = THREE.ShapeUtils.triangulateShape(contour, holeContours);
    const near = body.shores ? shoreGrid(body.shores, Math.max(shoreM, 10)) : null;
    const value = (x, y) => Math.min(1, shoreDistance(body, x, y, near) / shoreM);
    const push = (p) => {
      pos.push(p[0], 0, -p[1]);
      nrm.push(0, 1, 0);
      shore.push(value(p[0], p[1]));
    };
    // Each split halves all three edges, so the longest edge sets the depth for all four children.
    const split = (a, b, c, depth) => {
      if (depth === 0) {
        // Subdivision can put distinct vertices at the same Float32 position in the mesh.
        const x = Math.fround(a[0]),
          y = Math.fround(a[1]);
        const bx = Math.fround(b[0]) - x,
          by = Math.fround(b[1]) - y;
        const cx = Math.fround(c[0]) - x,
          cy = Math.fround(c[1]) - y;
        if (bx * cy - by * cx <= 1e-4 * Math.hypot(bx, by) * Math.hypot(cx, cy)) return;
        for (const p of [a, b, c]) push(p);
        return;
      }
      const m = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const ab = m(a, b),
        bc = m(b, c),
        ca = m(c, a);
      split(a, ab, ca, depth - 1);
      split(ab, b, bc, depth - 1);
      split(ca, bc, c, depth - 1);
      split(ab, bc, ca, depth - 1);
    };
    const faces = [];
    for (const [i, j, k] of tris) {
      let a = points[i],
        b = points[j],
        c = points[k];
      // keep the winding counter-clockwise in sim coordinates, and leave out the slivers the
      // triangulation makes of nearly straight runs of shore (they cover nothing, and rounding
      // to 32-bit positions can turn one face down)
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const ab = edgeLength(a, b),
        ac = edgeLength(a, c);
      if (Math.abs(cross) <= 1e-3 * ab * ac) continue;
      if (cross < 0) [b, c] = [c, b];
      const big = Math.max(ab, ac, edgeLength(b, c));
      faces.push({ a, b, c, depth: big >= 2 * grid ? 2 : big >= grid ? 1 : 0 });
    }
    // In a small pond all original vertices may be on shore. Two splits put samples inside
    // even a triangular pond, where a single split only adds points along the bank.
    const small = faces.length === 1 || faces.every((f) => f.depth === 0);
    for (const { a, b, c, depth } of faces) split(a, b, c, small ? 2 : depth);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute("aShore", new THREE.Float32BufferAttribute(shore, 1));
  geo.computeBoundingSphere();
  return geo;
}
