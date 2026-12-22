// Paint on the road: lane lines, stop lines, crossings, arrows and the symbols of bus and bicycle lanes.
// Each marking's quad is a little larger than its paint, and says where on it a point lies in metres
// (aMark), so the shader draws the paint's own edge: ragged and gritty up close, and far off the share of
// each pixel it covers, which keeps a thin line steady where geometry would break up. Worn paint is thin:
// the asphalt under it shows, as blended over the road in ground order.
//
// Lines that carry a rule (stop lines, crossings) are repainted more often and wear less than lane lines.

import * as THREE from "three";
import { hash01 } from "./geo.js";
import { wetReflective } from "./reflection.js";
import { withRoadDetail } from "./road-surface.js";
import { macroTexture } from "./textures.js";
import { snowable } from "./weather.js";

// aMark = (metres across from the marking's middle, half its width, metres along from its middle, half its
// length); aFresh, how much of its paint is left (1 new, 0 a ghost). The defaults fill the whole shape.
export const MARK_ATTRIBUTES = { aMark: [0, 99, 0, 99], aFresh: [0.85] };
export const WHITE = 0xe6e6df,
  YELLOW = 0xe0b52c;
const MARGIN = 0.07; // metres of clear road drawn round each marking, for its edge to fade over

// Blend the paint with the asphalt in ground order. Use source-over alpha as well, so markings stay
// opaque in photos.
export const paintBlend = Object.freeze({
  blending: THREE.CustomBlending,
  blendSrc: THREE.SrcAlphaFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
});

// How fresh a street's lane lines are, by hash: some were painted this summer, some are half gone.
export const paintAge = (e, salt = 0) => 0.42 + 0.53 * hash01(e.id, 510 + salt);

// A line along `path` (a RibbonPath or points), `half` metres to each side of lateral offset `lat`.
export function markLine(builder, path, lat, half, { from, to, fresh = 0.85 }) {
  if (!(to > from)) return;
  const mid = (from + to) / 2,
    reach = (to - from) / 2;
  builder.ribbon(path, lat - half - MARGIN, lat + half + MARGIN, 0, {
    from: Math.max(0, from - MARGIN),
    to: to + MARGIN,
    attrs: (l, s) => ({ aMark: [l - lat, half, s - mid, reach], aFresh: fresh }),
  });
}

// A painted rectangle centred at (x, y): `length` along its heading, `width` across it. `fresh` may be a
// function of the metres across from its middle, sampled at `cuts` between the edges.
export function markRect(builder, x, y, heading, length, width, fresh = 0.9, cuts = []) {
  if (!(length > 0 && width > 0)) return;
  const c = Math.cos(heading),
    s = Math.sin(heading),
    hl = length / 2,
    hw = width / 2;
  const left = typeof fresh === "function" ? fresh : () => fresh;
  const stations = [-hw - MARGIN, ...cuts.filter((b) => Math.abs(b) < hw).sort((a, b) => a - b), hw + MARGIN];
  const at = (a, b) => [x + a * c + b * s, y + a * s - b * c, 0];
  const mark = (a, b) => ({ aMark: [b, hw, a, hl], aFresh: left(b) });
  const end = hl + MARGIN;
  for (let i = 1; i < stations.length; i++) {
    const b0 = stations[i - 1],
      b1 = stations[i];
    builder.quad(
      at(-end, b1),
      at(end, b1),
      at(end, b0),
      at(-end, b0),
      null,
      null,
      [0, 0, 1],
      [mark(-end, b1), mark(end, b1), mark(end, b0), mark(-end, b0)],
    );
  }
}

// A painted polygon (an arrow's head, a yield line's triangle), whose edges are its geometry's.
export function markPolygon(builder, pts, fresh = 0.9) {
  builder.use("aFresh", fresh);
  builder.polygon(pts, 0);
  builder.use("aFresh", null);
}

// A lane's arrow, its middle at (x, y) and pointing along `heading`: `turns` says which ways the lane goes
// ("left", "straight", "right"). Drawn long, as road arrows are, to read from a driver's seat.
export function laneArrow(builder, x, y, heading, turns, fresh = 0.9) {
  const c = Math.cos(heading),
    s = Math.sin(heading);
  // (a metres ahead of the middle, b to the right; polygons are wound counter-clockwise seen from above)
  const at = ([a, b]) => [x + a * c + b * s, y + a * s - b * c];
  const ahead = turns.includes("straight");
  const [bx, by] = at([ahead ? -0.55 : -0.8, 0]);
  markRect(builder, bx, by, heading, ahead ? 2.7 : 2.2, 0.15, fresh);
  const tip = [
    [0.75, 0.36],
    [2, 0],
    [0.75, -0.36],
  ];
  if (ahead) markPolygon(builder, tip.map(at), fresh);
  for (const side of [-1, 1]) {
    if (!turns.includes(side < 0 ? "left" : "right")) continue;
    // (leaving the shaft earlier where the lane also goes on, so the two heads stay apart)
    const from = ahead ? -0.9 : 0.1;
    const turn = [
      [from, 0.075],
      [from + 0.75, 0.42],
      [from + 1.1, 0.42],
      [from + 0.35, -0.075],
    ];
    const head = [
      [from + 0.3, 0.42],
      [from + 0.95, 0.98],
      [from + 1.6, 0.42],
    ];
    for (const pts of [turn, head]) {
      const placed = pts.map(([a, b]) => at([a, b * side]));
      markPolygon(builder, side < 0 ? placed.reverse() : placed, fresh);
    }
  }
}

// Paint, lit like the road it lies on. `shaped` paint takes its edge from aMark (MARK_ATTRIBUTES); the
// rest takes it from its alpha map or its geometry.
export function paintMaterial(color, { shaped = false, ...options } = {}) {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.62, ...paintBlend, ...options });
  if (shaped) material.defines = { ...material.defines, MARK_SHAPE: "" };
  // Both shader patches insert after map_fragment. Apply wear last so
  // it shades the paint before snow settles over it.
  return withRoadDetail(wornPaint(wetReflective(snowable(material, "paint"), 0.7)));
}

// Lane paint wears through in patches where traffic crosses it, and its grit lets the road through. Use
// wetReflective's world coordinates for both, including on repeated stencil instances.
function wornPaint(material) {
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.paintWearMap = { value: macroTexture() };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        #ifdef MARK_SHAPE
          attribute vec4 aMark;
          attribute float aFresh;
          varying vec4 vMark;
          varying float vFresh;
        #endif`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        #ifdef MARK_SHAPE
          vMark = aMark;
          vFresh = aFresh;
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D paintWearMap;
        #ifdef MARK_SHAPE
          varying vec4 vMark;
          varying float vFresh;
        #endif
        // the share of a pixel \`px\` wide, \`d\` from the middle of a marking, that the marking covers
        float markCover( float d, float halfWidth, float px ) {
          return clamp( ( min( d + 0.5 * px, halfWidth ) - max( d - 0.5 * px, - halfWidth ) ) / px, 0.0, 1.0 );
        }`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        vec2 paintPx = max( vec2( length( dFdx( vGroundXZ ) ), length( dFdy( vGroundXZ ) ) ), vec2( 1e-4 ) );
        // (up close: the grit and the broken edge, which blur away as a pixel grows past them)
        float paintNear = 1.0 - smoothstep( 0.006, 0.035, max( paintPx.x, paintPx.y ) );
        #ifdef ROAD_DETAIL
          float paintGrit = texture2D( paintWearMap, vGroundXZ * 4.3 ).b;
        #else
          const float paintGrit = 0.5;
        #endif
        #ifdef MARK_SHAPE
          float paintLeft = clamp( vFresh, 0.0, 1.0 );
          vec2 markPx = max( vec2( length( vec2( dFdx( vMark.x ), dFdy( vMark.x ) ) ), length( vec2( dFdx( vMark.z ), dFdy( vMark.z ) ) ) ), vec2( 1e-4 ) );
          float ragged = ( paintGrit - 0.5 ) * ( 0.05 - 0.03 * paintLeft ) * paintNear;
          float paintCover = markCover( vMark.x, vMark.y + ragged, markPx.x ) * markCover( vMark.z, vMark.w + ragged, markPx.y );
        #else
          float paintLeft = 0.85;
          float paintCover = 1.0;
        #endif
        float paintAt = texture2D( paintWearMap, vGroundXZ * 0.31 ).r * 0.65 + texture2D( paintWearMap, vGroundXZ * 1.9 + 0.17 ).r * 0.35;
        float paintWear = smoothstep( 0.24 + 0.36 * paintLeft, 0.5 + 0.4 * paintLeft, paintAt );
        // chips and pinholes over the stones, more of them where the paint is thin
        float paintChips = mix( 0.12, smoothstep( 0.5 + 0.16 * paintLeft, 0.62 + 0.16 * paintLeft, paintGrit + 0.35 * ( paintAt - 0.5 ) ), paintNear );
        float paintGone = clamp( paintWear * ( 1.05 - 0.45 * paintLeft ) + paintChips * ( 1.0 - 0.45 * paintLeft ), 0.0, 1.0 );
        diffuseColor.a *= paintCover * ( 1.0 - 0.9 * paintGone );
        // (dirt ground into it by the tyres)
        diffuseColor.rgb *= 0.8 + 0.2 * paintLeft - 0.12 * paintWear - 0.1 * ( paintAt - 0.5 );`,
      )
      // (where snow lies on it, the road's own snow shows: it knows its wheel tracks)
      .replace(
        "#include <alphamap_fragment>",
        "#include <alphamap_fragment>\ndiffuseColor.a *= 1.0 - 0.72 * snowCover;",
      )
      .replace(
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.9, paintWear * 0.6 );",
      );
  };
  material.customProgramCacheKey = () => `worn-paint-v2-${prevKey}`;
  return material;
}
