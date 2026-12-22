// The guidance drawn on the road: the route ahead, the paths the driver is weighing and the destination
// marker. They are light laid over the street, not paint on it: soft-edged lines in the interface's sky
// blue, each with a darker border that holds it apart from pale concrete and snow, that begin ahead of
// the car and fade with distance. The shapes are worked out in the shader, in metres across the ribbon
// and pixels on screen, so a line keeps its softness near by and never thins to a flicker far off.

import * as THREE from "three";
import { lighting } from "./atmosphere.js";
import { GeoBuilder } from "./geo.js";
import { destinationPinTexture } from "./textures.js";
import { headingAt } from "../map/mapdata.js";

// (the interface's own colours, static/css/app.css: accent, good, warn, bad and gold)
const COLORS = {
  route: 0x4cc2ff,
  chosen: 0xdcf2ff,
  eligible: 0x57d27f,
  flagged: 0xf2b84b,
  rejected: 0xff6b6b,
  arrived: 0xffdf8a,
};

// Transparent, unlit, depth-tested against cars and buildings; the ground layers never write depth,
// so these always sit on top of the road.
const overlayMat = (color, opacity) =>
  new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });

// What every guidance shader shares. `line` is how much of a pixel a line covers, `x` metres from its
// middle: soft over `soft` metres, and at least about a pixel wide, dimming instead of breaking up.
// `chevrons` are arrow heads every `every` metres of `along`, `reach` metres to each side.
const GUIDE_GLSL = `
varying vec2 vGuide;
uniform float uLevel;
uniform float uContrast;
uniform float uSnowy;
float line( float x, float halfWidth, float soft, float px ) {
  float w = max( halfWidth, 0.7 * px );
  float edge = soft + 0.5 * px;
  return ( 1.0 - smoothstep( w - edge, w + edge, abs( x ) ) ) * mix( 0.6, 1.0, halfWidth / w );
}
float chevrons( float along, float x, float every, float reach, float halfWidth, vec2 px ) {
  float back = mod( along, every ) - 0.8 * every + abs( x ) * 2.6;
  float aa = 0.04 + 0.5 * ( px.x + 2.6 * px.y );
  float arm = ( 1.0 - smoothstep( halfWidth - aa, halfWidth + aa, abs( back ) ) ) * min( 1.0, 2.0 * halfWidth / aa );
  return arm * ( 1.0 - smoothstep( reach - 0.05 - px.y, reach + px.y, abs( x ) ) );
}
// The light over its border, as one colour and opacity: deeper on snow, which is nearly as bright as it is.
vec4 over( vec3 light, float a, float border ) {
  border = mix( border, min( 1.0, 2.2 * border ), uSnowy );
  light = mix( light, light * light * vec3( 0.3, 0.8, 0.94 ), 0.85 * uSnowy );
  float sum = a + border * ( 1.0 - a );
  return vec4( mix( vec3( 0.004, 0.02, 0.045 ), light, a / max( sum, 1e-4 ) ), sum );
}`;

// A guidance material: `body` sets diffuseColor from vGuide (metres, or a share of the path, along the
// ribbon and metres across it) and `px`, how much of each a pixel covers.
function guideMat(color, name, body, uniforms) {
  const material = overlayMat(color, 1);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const declare = Object.entries(uniforms)
      .filter(([key]) => !GUIDE_GLSL.includes(` ${key};`))
      .map(([key, { value }]) => `uniform ${value.isVector4 ? "vec4" : value.isVector2 ? "vec2" : "float"} ${key};`)
      .join("\n");
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vGuide;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGuide = uv;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${GUIDE_GLSL}\n${declare}`)
      .replace(
        "#include <alphamap_fragment>",
        `#include <alphamap_fragment>
        vec2 px = vec2( length( vec2( dFdx( vGuide.x ), dFdy( vGuide.x ) ) ), length( vec2( dFdx( vGuide.y ), dFdy( vGuide.y ) ) ) );
        ${body}
        diffuseColor.rgb *= uLevel;`,
      );
  };
  material.customProgramCacheKey = () => `guide:${name}`;
  return material;
}

// Where the route turns, and how it shows: chevrons every CHEVRON_M from TURN.before metres before a
// turn to TURN.after past it.
export const CHEVRON_M = 4.6;
export const TURN = Object.freeze({ angle: 0.6, look: 10, before: 15, after: 8, gap: 25 });
const TURN_SPAN = TURN.before + TURN.after;

// The route, `s` metres ahead of the car: nothing under or behind it, all there a few metres past its
// bumper, gone by uReach. Into the next turns (uTurns, where each one ends) the line gives way to
// chevrons that show which way it goes.
const ROUTE_BODY = `
  float s = vGuide.x - uProgress;
  float shown = smoothstep( uStart, uStart + 9.0, s ) * ( 1.0 - smoothstep( uReach * 0.25, uReach, s ) );
  shown *= 1.0 - smoothstep( uLength - 2.5, uLength - 2.0, vGuide.x );
  vec2 turns = smoothstep( uTurns - ${(TURN_SPAN).toFixed(1)}, uTurns - ${(TURN_SPAN).toFixed(1)} + 5.0, vec2( vGuide.x ) ) * ( 1.0 - smoothstep( uTurns - 1.5, uTurns, vec2( vGuide.x ) ) );
  float turn = max( turns.x, turns.y );
  float wide = mix( 0.075, 0.15, uContrast );
  float core = line( vGuide.y, wide, 0.03, px.y ) * ( 1.0 - turn );
  float border = line( vGuide.y, wide + 0.11, 0.1, px.y ) * ( 1.0 - turn );
  float arrow = chevrons( vGuide.x, vGuide.y, ${CHEVRON_M.toFixed(1)}, 0.62, 0.36 + 0.1 * uContrast, px ) * turn;
  arrow *= 0.86 + 0.14 * sin( 6.2832 * ( vGuide.x / ${CHEVRON_M.toFixed(1)} * 0.25 - uWave ) );
  float shade = chevrons( vGuide.x, vGuide.y, ${CHEVRON_M.toFixed(1)}, 0.7, 0.62, px ) * turn;
  diffuseColor = over( diffuseColor.rgb, max( core, arrow ) * mix( 0.78, 1.0, uContrast ), max( border, shade ) * mix( 0.3, 0.9, uContrast ) );
  diffuseColor.a *= shown;`;

// A path the driver is weighing (vGuide.x from 0 at the car to 1 at its end, three seconds ahead):
// strongest near the car and fading toward its end. uDash (dashes along it, and the share left out)
// makes rejected paths dashed and flagged ones dotted, so they differ by more than their colours.
// uPath: half the line's width, half the lane-like band about it, the chevrons' spacing and the length.
const PATH_BODY = `
  float shown = smoothstep( 0.0, 0.14, vGuide.x ) * mix( 1.0, 0.3, clamp( vGuide.x, 0.0, 1.0 ) );
  shown *= uDash.x > 0.0 ? smoothstep( uDash.y - uDash.x * px.x, uDash.y + uDash.x * px.x, fract( vGuide.x * uDash.x ) ) : 1.0;
  float core = line( vGuide.y, uPath.x * ( 1.0 + 0.6 * uContrast ), 0.02, px.y );
  float band = uPath.y > 0.0 ? line( vGuide.y, uPath.y, 0.12, px.y ) * 0.16 : 0.0;
  if ( uPath.z > 0.0 ) band = max( band, 0.5 * chevrons( vGuide.x * uPath.w, vGuide.y, uPath.z, uPath.y * 0.72, 0.13, vec2( px.x * uPath.w, px.y ) ) );
  float border = line( vGuide.y, uPath.x + 0.07, 0.07, px.y ) * mix( 0.26, 0.9, uContrast );
  diffuseColor = over( diffuseColor.rgb, max( core * mix( 0.85, 1.0, uContrast ), band ), border );
  diffuseColor.a *= shown;`;

// The destination: a thin ring on the road with a breath of light inside it.
const RING_R = 2.4;
const RING_BODY = `
  float r = length( vGuide - 0.5 ) * ${(2 * RING_R).toFixed(1)};
  float edge = max( px.x, px.y ) * ${(2 * RING_R).toFixed(1)};
  float core = line( r - 1.95, 0.09 + 0.06 * uContrast, 0.03, edge );
  float inside = ( 1.0 - smoothstep( 1.8, 1.95, r ) ) * ( 0.05 + 0.16 * r * r / 3.8 );
  float border = line( r - 1.95, 0.24, 0.12, edge ) * mix( 0.3, 0.9, uContrast );
  diffuseColor = over( diffuseColor.rgb, max( core * 0.9, inside ), border );`;

// Half the width of the ribbons the shader draws in, metres.
export const ROUTE_HALF_M = 0.75;
export const PATH_HALF_M = Object.freeze({ chosen: 0.7, other: 0.25 });
// The route is clear for this far ahead of the car, and gone by it (farther from a high camera).
export const ROUTE_REACH_M = 130;
const FRONT_M = 3.6; // (from the point the simulation tracks to the bumper, for a car that does not say)
const PIN_M = 1.5;
// Within this distance of the destination, the ring turns gold and quickens: nearly there.
export const ARRIVE_M = 30;

function overlayMesh(b, material, order) {
  const mesh = new THREE.Mesh(b.toGeometry(), material);
  mesh.renderOrder = order;
  return mesh;
}

// How bright guidance is after dark: the same light as by day would glare against a dim street.
export const guideLevel = (night) => 1 - 0.5 * Math.min(1, Math.max(0, Number(night) || 0));

// The high-contrast setting, or the system's own preference for more contrast.
let moreContrast;
export function highContrast(doc = globalThis.document) {
  moreContrast ??= globalThis.matchMedia?.("(prefers-contrast: more)") ?? { matches: false };
  return !!doc?.body?.classList?.contains?.("high-contrast") || !!moreContrast.matches;
}

export class Overlays {
  constructor(scene) {
    this.scene = scene;
    // (everything the overlays draw hangs off one root, so photo mode can leave it all out)
    this.root = new THREE.Group();
    this.root.name = "overlays";
    scene.add(this.root);
    this.group = new THREE.Group();
    this.root.add(this.group);
    this.routeMesh = null;
    this.candidateMeshes = [];
    this.progress = { value: 0 };
    this.level = { value: 1 };
    this.contrast = { value: 0 };
    this.snowy = { value: 0 };
    this.root.userData.onWeather = (name) => {
      this.snowy.value = name === "snow" ? 1 : 0;
    };
    this.guide = {
      uProgress: this.progress,
      uStart: { value: FRONT_M + 1 },
      uReach: { value: ROUTE_REACH_M },
      uLength: { value: 0 },
      uTurns: { value: new THREE.Vector2() },
      uWave: { value: 0 },
    };
    this.offRoute = 0;
    this.routeColor = new THREE.Color(COLORS.route);
    this.offColor = new THREE.Color(COLORS.flagged);
    this.arriveColor = new THREE.Color(COLORS.arrived);
    this.chosenColor = new THREE.Color(COLORS.chosen);
    this.turns = [];
    const shared = { uLevel: this.level, uContrast: this.contrast, uSnowy: this.snowy };
    const path = (color, dash, shape) =>
      guideMat(color, "path", PATH_BODY, {
        ...shared,
        uDash: { value: new THREE.Vector2(...dash) },
        uPath: { value: shape },
      });
    // (half the line, half the band, the chevrons' spacing, and the path's length: setCandidates)
    this.chosenShape = new THREE.Vector4(0.08, 0.55, 4.4, 1);
    this.mats = {
      route: guideMat(COLORS.route, "route", ROUTE_BODY, { ...shared, ...this.guide }),
      eligible: path(COLORS.eligible, [0, 0], new THREE.Vector4(0.05, 0, 0, 1)),
      // (the open track's flagged manoeuvres: offered, though they failed a road-rule check)
      flagged: path(COLORS.flagged, [20, 0.62], new THREE.Vector4(0.055, 0, 0, 1)),
      rejected: path(COLORS.rejected, [9, 0.42], new THREE.Vector4(0.05, 0, 0, 1)),
      chosen: path(COLORS.chosen, [0, 0], this.chosenShape),
      // (the chosen path's end, where the car will be in three seconds)
      end: overlayMat(COLORS.chosen, 0.75),
      ring: guideMat(COLORS.route, "ring", RING_BODY, shared),
    };
    this.endMark = null;
    this.marker = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.CircleGeometry(RING_R, 48).rotateX(-Math.PI / 2), this.mats.ring);
    ring.position.y = 0.05;
    ring.renderOrder = 4;
    const pin = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: destinationPinTexture(),
        depthWrite: false,
        toneMapped: false,
      }),
    );
    pin.center.set(0.5, 0);
    pin.scale.set(PIN_M, PIN_M, 1);
    pin.position.y = ring.position.y;
    pin.renderOrder = 5;
    this.marker.add(ring, pin);
    this.ring = ring;
    this.pin = pin;
    this.marker.visible = false;
    this.root.add(this.marker);
    this.showCandidates = true;
  }

  setRoute(route) {
    if (this.route === route) return;
    this.route = route;
    if (this.routeMesh) {
      this.root.remove(this.routeMesh);
      this.routeMesh.geometry.dispose();
      this.routeMesh = null;
    }
    this.turns = [];
    if (!route) {
      this.marker.visible = false;
      return;
    }
    const ribbon = new GeoBuilder();
    // (u in metres along the route, v in metres across it)
    ribbon.ribbon(route.pts, -ROUTE_HALF_M, ROUTE_HALF_M, 0.04, { uv: "along" });
    if (!ribbon.empty) {
      this.routeMesh = overlayMesh(ribbon, this.mats.route, 1);
      this.root.add(this.routeMesh);
      this.turns = routeTurns(route.pts);
      this.guide.uLength.value = traceLength(route.pts);
    }
    const end = route.endPoint();
    this.marker.visible = Number.isFinite(end?.[0]) && Number.isFinite(end?.[1]);
    if (this.marker.visible) this.marker.position.set(end[0], 0, -end[1]);
  }

  setCandidates(candidates, chosenId) {
    const shown = this.showCandidates ? (candidates ?? null) : null;
    if (this.candidates === shown && this.chosenId === chosenId) return;
    this.candidates = shown;
    this.chosenId = chosenId;
    for (const m of this.candidateMeshes) {
      this.group.remove(m);
      m.geometry.dispose();
    }
    this.candidateMeshes = [];
    if (this.endMark) {
      this.group.remove(this.endMark);
      this.endMark.geometry.dispose();
      this.endMark = null;
    }
    if (!shown) return;
    const end = new GeoBuilder();
    const batches = new Map();
    for (const c of shown) {
      if (!c.trace || c.trace.length < 2) continue;
      const status = c.id === chosenId ? "chosen" : c.flagged ? "flagged" : c.eligible ? "eligible" : "rejected";
      if (!batches.has(status)) batches.set(status, new GeoBuilder());
      const halfWidth = status === "chosen" ? PATH_HALF_M.chosen : PATH_HALF_M.other;
      const length = traceLength(c.trace);
      if (!(length > 0)) continue;
      pathRibbon(batches.get(status), c.trace, halfWidth, length);
      if (status === "chosen") {
        this.chosenShape.w = length;
        endRing(end, ...c.trace.at(-1));
      }
    }
    if (!end.empty) {
      this.endMark = overlayMesh(end, this.mats.end, 3);
      this.group.add(this.endMark);
    }
    for (const [status, batch] of batches) {
      if (batch.empty) continue;
      const mesh = overlayMesh(batch, this.mats[status], status === "chosen" ? 3 : 2);
      this.group.add(mesh);
      this.candidateMeshes.push(mesh);
    }
  }

  // `camera` keeps the pin and ring readable from afar and the route in view from high above. `ego` (sim
  // coordinates) is where the route starts from, and turns the ring gold as the car arrives; with `motion`
  // false (reduced motion) the ring holds still, the pin does not bob and nothing runs along the route.
  tick(t, camera = null, ego = null, motion = true) {
    this.level.value = guideLevel(lighting.night.value);
    this.contrast.value = highContrast() ? 1 : 0;
    const distance = camera ? camera.position.distanceTo(this.marker.position) : null;
    if (this.marker.visible && Number.isFinite(t)) {
      const near = arrival(ego, this.marker.position);
      const pulse = motion ? 1 + (0.05 + 0.07 * near) * Math.sin(t * (2.4 + 3 * near)) : 1;
      this.ring.scale.setScalar(pulse * ringSize(distance));
      this.ring.material.color.copy(this.routeColor).lerp(this.arriveColor, near);
      this.pin.position.y =
        this.ring.position.y + (motion ? 0.1 * (1 + Math.sin(t * 2.2)) * (this.pin.scale.y / PIN_M) : 0);
    }
    if (this.marker.visible && camera) {
      const size = pinSize(distance);
      this.pin.scale.set(size, size, 1);
    }
    this.pin.material.color.setScalar(this.level.value);
    this.mats.end.color.copy(this.chosenColor).multiplyScalar(this.level.value);
    const guide = this.guide;
    this.progress.value = routeStation(this.route, ego);
    guide.uTurns.value.set(...nextTurnEnds(this.turns, this.progress.value));
    const front = ego?.spec ? ego.spec.length - ego.spec.rearOverhang : FRONT_M;
    guide.uStart.value = (Number.isFinite(front) ? front : FRONT_M) + 1;
    guide.uReach.value = routeReach(camera, ego) * (1 + this.contrast.value);
    guide.uWave.value = motion && Number.isFinite(t) ? (t * 0.4) % 1 : 0;
    // Off the route (a wrong turn, before it re-plans), the line turns amber.
    const off = offRoute(this.route, ego);
    this.offRoute = Number.isFinite(t) && motion ? this.offRoute + (off - this.offRoute) * 0.15 : off;
    this.mats.route.color.copy(this.routeColor).lerp(this.offColor, this.offRoute);
    if (this.marker.visible && ego) this.label(ego);
  }

  // The distance left to the destination, on a tag above the pin, in 10 m steps (50 m past 1 km).
  label(ego) {
    const left = distanceToGo(this.route, this.progress.value, ego, this.marker.position);
    const text = formatDistance(left);
    if (!text) return;
    if (!this.tag) {
      this.tag = new THREE.Sprite(new THREE.SpriteMaterial({ depthWrite: false, toneMapped: false }));
      this.tag.center.set(0.5, 0);
      this.tag.renderOrder = 5;
      this.marker.add(this.tag);
    }
    this.tag.material.color.setScalar(this.level.value);
    if (text !== this.tagText) {
      this.tagText = text;
      this.tag.material.map?.dispose();
      this.tag.material.map = distanceTexture(text);
      this.tag.material.needsUpdate = true;
    }
    // (just over the pin, its size following the pin's)
    const size = this.pin.scale.y;
    this.tag.scale.set(size * 0.9, size * 0.3, 1);
    this.tag.position.y = this.pin.position.y + size * 1.02;
  }

  // One flat mesh per overlay material, to precompile (precompile.js): the route, its destination
  // and each kind of candidate path first appear in mid-drive.
  samples() {
    const geometry = new THREE.PlaneGeometry(1, 1);
    return Object.values(this.mats).map((material) => new THREE.Mesh(geometry, material));
  }

  // Show or leave out every overlay at once (photo mode's pictures carry none), keeping their state.
  setVisible(on) {
    this.root.visible = !!on;
  }

  // Release every buffer and material the overlays own.
  dispose() {
    this.setRoute(null);
    this.setCandidates(null);
    this.scene.remove(this.root);
    this.ring.geometry.dispose();
    this.pin.material.dispose();
    this.tag?.material.map?.dispose();
    this.tag?.material.dispose();
    for (const material of Object.values(this.mats)) material.dispose();
  }
}

// 1 when the car (sim coordinates) is more than OFF_ROUTE_M from where its route tracks it, else 0.
export const OFF_ROUTE_M = 12;
export function offRoute(route, ego) {
  const p = Number.isInteger(route?.hint) ? route.pts?.[route.hint] : null;
  if (!p || !Number.isFinite(ego?.x) || !Number.isFinite(ego?.y)) return 0;
  return Math.hypot(p[0] - ego.x, p[1] - ego.y) > OFF_ROUTE_M ? 1 : 0;
}

// Where the chevrons of the next two turns end (metres along the route; 0 for none), for a car
// `progress` metres along it: the second is drawn too, so a turn just past another does not pop up.
export function nextTurnEnds(turns, progress) {
  const ends = (turns ?? []).map((s) => s + TURN.after).filter((end) => end > progress);
  return [ends[0] ?? 0, ends[1] ?? 0];
}

// How far ahead the route shows: ROUTE_REACH_M from the street, farther for a camera well above it.
export function routeReach(camera, ego) {
  if (!camera || !Number.isFinite(ego?.x) || !Number.isFinite(ego?.y)) return ROUTE_REACH_M;
  const { x, y, z } = camera.position;
  return ROUTE_REACH_M + 2.5 * Math.max(0, Math.hypot(x - ego.x, y, z + ego.y) - 15);
}

// Metres left to drive: along the route from the car's progress, or straight to the pin without one.
export function distanceToGo(route, progress, ego, marker) {
  const total = route?.cum?.at?.(-1);
  if (Number.isFinite(total) && total > 0) return Math.max(0, total - (Number(progress) || 0));
  if (!ego || !marker || !Number.isFinite(ego.x) || !Number.isFinite(ego.y)) return NaN;
  return Math.hypot(ego.x - marker.x, -ego.y - marker.z);
}

export function formatDistance(m) {
  if (!Number.isFinite(m) || m < 0) return null;
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${((Math.round(m / 50) * 50) / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
}

function distanceTexture(text) {
  const c = document.createElement("canvas");
  c.width = 192;
  c.height = 64;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "rgba(11, 20, 31, 0.86)";
  ctx.beginPath();
  ctx.roundRect?.(4, 6, 184, 52, 14);
  ctx.fill();
  ctx.fillStyle = "#e7f5ff";
  ctx.font = "600 30px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 96, 33, 176);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// How close the car is to arriving, from 0 (ARRIVE_M away or more) to 1 (on the spot).
export function arrival(ego, marker) {
  if (!ego || !marker || !Number.isFinite(ego.x) || !Number.isFinite(ego.y)) return 0;
  const d = Math.hypot(ego.x - marker.x, -ego.y - marker.z);
  return Number.isFinite(d) ? Math.max(0, Math.min(1, 1 - d / ARRIVE_M)) : 0;
}

// The ring's scale for a camera `distance` away: its own size near by, up to four times from far off.
export function ringSize(distance) {
  return Number.isFinite(distance) ? Math.min(4, Math.max(1, distance * 0.012)) : 1;
}

// Where the route turns (metres along it): the heading TURN.look metres either side differs by more
// than TURN.angle, at the sharpest point of each bend, bends at least TURN.gap apart.
export function routeTurns(pts) {
  if (!Array.isArray(pts) || pts.length < 3) return [];
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum.at(-1);
  const turnAt = (s) => {
    const a = headingAt(pts, cum, Math.max(0, s - TURN.look)),
      b = headingAt(pts, cum, Math.min(total, s + TURN.look));
    return Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
  };
  const out = [];
  // (each bend: the run of samples past the threshold; its turn, the middle of its sharpest stretch)
  let run = [];
  const close = () => {
    if (!run.length) return;
    const peak = Math.max(...run.map((r) => r.angle));
    const sharp = run.filter((r) => r.angle >= peak - 0.02);
    const s = (sharp[0].s + sharp.at(-1).s) / 2;
    if (!out.length || s - out.at(-1) >= TURN.gap) out.push(s);
    run = [];
  };
  for (let s = TURN.before; s <= total - 2; s += 1) {
    const angle = turnAt(s);
    if (angle > TURN.angle) run.push({ s, angle });
    else close();
  }
  close();
  return out;
}

// A candidate path's ribbon: u runs from 0 at the car to 1 at the path's end, v in metres across it.
function pathRibbon(builder, trace, halfWidth, length) {
  const from = builder.vertexCount;
  builder.ribbon(trace, -halfWidth, halfWidth, 0.04, { uv: "along", scale: length });
  const uv = builder.uv;
  for (let i = from * 2 + 1; i < uv.length; i += 2) uv[i] *= length;
}

// A small ring on the road at (x, y): the end of the chosen path.
export function endRing(builder, x, y, inner = 0.2, outer = 0.32, segments = 16) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2,
      b = ((i + 1) / segments) * Math.PI * 2;
    const at = (r, t) => [x + Math.cos(t) * r, y + Math.sin(t) * r, 0.05];
    builder.quad(
      at(inner, a),
      at(outer, a),
      at(outer, b),
      at(inner, b),
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      null,
      [0, 0, 1],
    );
  }
}

// The pin's height for a camera `distance` away: its own size close by, growing so it keeps about
// the same size on screen out to a few hundred metres.
export function pinSize(distance) {
  return Number.isFinite(distance) ? Math.min(9, Math.max(PIN_M, distance * 0.035)) : PIN_M;
}

// How far along its route the car is, from the route's own tracking of it (read, never moved).
export function routeProgress(route) {
  const cum = route?.cum;
  if (!cum?.length || !Number.isInteger(route.hint)) return 0;
  return cum[Math.max(0, Math.min(cum.length - 1, route.hint))];
}

// The same to the nearest point of the route beside the car, so the line's start glides with it instead
// of stepping from one of the route's points to the next.
export function routeStation(route, ego) {
  const at = routeProgress(route),
    { cum, pts } = route ?? {};
  if (!cum?.length || !pts?.length || !Number.isInteger(route.hint)) return at;
  if (!Number.isFinite(ego?.x) || !Number.isFinite(ego?.y)) return at;
  let best = at,
    nearest = OFF_ROUTE_M ** 2;
  const to = Math.min(pts.length - 1, route.hint + 5);
  for (let i = Math.max(0, route.hint - 3); i < to; i++) {
    const [ax, ay] = pts[i],
      dx = pts[i + 1][0] - ax,
      dy = pts[i + 1][1] - ay,
      f = Math.min(1, Math.max(0, ((ego.x - ax) * dx + (ego.y - ay) * dy) / (dx * dx + dy * dy || 1)));
    const d = (ax + dx * f - ego.x) ** 2 + (ay + dy * f - ego.y) ** 2;
    if (d < nearest) {
      nearest = d;
      best = cum[i] + (cum[i + 1] - cum[i]) * f;
    }
  }
  return best;
}

export function traceLength(trace) {
  let length = 0;
  for (let i = 1; i < trace.length; i++)
    length += Math.hypot(trace[i][0] - trace[i - 1][0], trace[i][1] - trace[i - 1][1]);
  return length;
}
