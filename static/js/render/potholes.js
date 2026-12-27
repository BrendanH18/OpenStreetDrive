import { animationTime, onMotionReset } from "./actor-motion.js";
// Spring potholes (sim/potholes.js), drawn as broken asphalt: a ragged rim of cracked, crumbled surface
// round a dark hole with rubble on its floor, one wall catching the light. In rain or snow the hole holds water, a puddle that mirrors the sky like the wet
// road round it, so it is much harder to tell from it. And the cars driving over them: a tyre dropping
// into one jolts the body (render only; the sim's car stays on the road).
//
// They are coplanar ground (render/scene.js LAYER): the rim on the `patch` layer, above the asphalt, and
// the hole just above it, below the markings, nothing below y = 0.

import * as THREE from "three";
import { rng } from "../common.js";
import { rememberActorMaterial } from "./actor-resources.js";
import { LAYER, groundLayer } from "./scene.js";
import { paintBlend } from "./road-marks.js";
import { ASPHALT_TILE, asphaltTexture, macroTexture } from "./textures.js";
import { snowable } from "./weather.js";
import { wetReflective } from "./reflection.js";
import { NearGround } from "./far-detail.js";
import { dipAt, wheelPoints } from "../sim/potholes.js";

const POINTS = 18;
// The rim reaches this far past the hole (a share of its size), raggedly.
const RIM = 1.28;

// A ragged outline round a pothole: unit radii at POINTS angles, from its shape seed.
function outline(seed, rough) {
  const random = rng(seed),
    waves = [1, 2, 3, 5, 7].map((k) => ({
      k,
      a: ((random() - 0.5) * rough) / Math.sqrt(k),
      p: random() * Math.PI * 2,
    }));
  return Array.from({ length: POINTS }, (_, i) => {
    const t = (i / POINTS) * Math.PI * 2;
    return 1 + waves.reduce((sum, w) => sum + w.a * Math.cos(w.k * t + w.p), 0) + (random() - 0.5) * rough * 0.35;
  });
}

// A fan of triangles round the pothole's centre, `scale` times its size, ragged by `radii`. aPit points out
// from the centre in world x and z, 0 long there and 1 at the edge.
function fan(h, radii, scale, { P, U, D, I }) {
  const base = P.length / 3,
    c = Math.cos(h.heading),
    s = Math.sin(h.heading);
  P.push(h.x, 0, -h.y);
  U.push(h.x / ASPHALT_TILE, h.y / ASPHALT_TILE);
  D.push(0, 0);
  for (let i = 0; i < POINTS; i++) {
    const t = (i / POINTS) * Math.PI * 2,
      u = Math.cos(t) * h.a * scale * radii[i],
      v = Math.sin(t) * h.b * scale * radii[i];
    // (u along the lane, v right of it: right is (sin h, -cos h))
    const x = h.x + c * u + s * v,
      y = h.y + s * u - c * v;
    P.push(x, 0, -y);
    U.push(x / ASPHALT_TILE, y / ASPHALT_TILE);
    const reach = Math.hypot(x - h.x, y - h.y) || 1;
    D.push((x - h.x) / reach, (h.y - y) / reach);
  }
  for (let i = 0; i < POINTS; i++) I.push(base, base + 1 + ((i + 1) % POINTS), base + 1 + i);
}

// Broken asphalt close up. In the `hole`: loose stones on a dark floor, and a wall leaning in all round it,
// so the side facing the sun is lit and the other in shade. In the rim: cracks running out from the hole
// between crumbling pieces, the outermost of them lost in the road.
function broken(material, hole) {
  const macro = macroTexture();
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.pitNoise = { value: macro };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec2 aPit;\nvarying vec2 vPit;\nvarying vec2 vPitXZ;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPit = aPit;\nvPitXZ = position.xz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform sampler2D pitNoise;\nvarying vec2 vPit;\nvarying vec2 vPitXZ;",
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        float pitOut = length( vPit );
        vec3 pitN = texture2D( pitNoise, vPitXZ * 0.83 ).rgb;
        float pitStone = texture2D( pitNoise, vPitXZ * 3.1 ).b;
        ${
          hole
            ? `float pitWall = smoothstep( 0.66, 0.84, pitOut + ( pitN.b - 0.5 ) * 0.3 );
        diffuseColor.rgb *= mix( 0.8 + 1.1 * smoothstep( 0.54, 0.68, pitStone ), 0.85, pitWall );`
            : `float pitTurn = atan( vPit.y, vPit.x ) * 1.75 + ( pitN.g - 0.5 ) * 2.6 + pitOut * ( pitN.r - 0.5 ) * 3.0;
        float pitCrack = 1.0 - smoothstep( 0.03, 0.1, abs( fract( pitTurn ) - 0.5 ) );
        diffuseColor.rgb *= ( 1.35 + 0.9 * smoothstep( 0.42, 0.66, pitStone ) ) * ( 1.0 - 0.6 * pitCrack );
        diffuseColor.a *= 1.0 - smoothstep( 0.9, 1.0, pitOut + ( pitStone - 0.5 ) * 0.2 + ( pitN.b - 0.5 ) * 0.24 );`
        }`,
      );
    if (hole)
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        normal = normalize( normal - 0.85 * pitWall * ( viewMatrix * vec4( vPit.x, 0.0, vPit.y, 0.0 ) ).xyz );`,
      );
  };
  material.customProgramCacheKey = () => `pothole-${hole ? "hole" : "rim"}-${prevKey}`;
  return material;
}

// The potholes of `world`, in its weather: one mesh for the rims and one for the holes.
export function buildPotholes(world) {
  const group = new THREE.Group();
  group.name = "potholes";
  const rim = { P: [], U: [], D: [], I: [] },
    hole = { P: [], U: [], D: [], I: [] };
  for (const h of world.potholes?.list || []) {
    fan(h, outline(h.shape * 7 + 1, 0.5), RIM, rim);
    fan(h, outline(h.shape, 0.35), 1, hole);
  }
  if (!hole.I.length) return group;
  const mesh = ({ P, U, D, I }, material, order) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
    g.setAttribute("aPit", new THREE.Float32BufferAttribute(D, 2));
    g.setIndex(I);
    g.computeVertexNormals();
    const drawn = groundLayer(new THREE.Mesh(g, material), order);
    new NearGround(drawn, POINTS * 3);
    group.add(drawn);
    return drawn;
  };
  // (the rim: crumbled asphalt, lighter and rougher than the road; the weather wets and snows it as it
  // does the road)
  const edge = mesh(
    rim,
    wetReflective(
      broken(
        snowable(
          new THREE.MeshStandardMaterial({
            map: asphaltTexture(),
            roughness: 1,
            side: THREE.DoubleSide,
            ...paintBlend,
          }),
          "asphalt",
        ),
        false,
      ),
      0.8,
    ),
    LAYER.patch,
  );
  // (the hole: dark, or full of water, mirroring the sky as the wet road does, and much like it)
  const floors = new Map();
  const floorFor = (weather) => {
    const wet = weather === "rain" || weather === "snow";
    const rimMaterial = edge.material;
    rimMaterial.color.set(wet ? 0x8a8984 : 0x9d9a93);
    rimMaterial.userData.base?.color.copy(rimMaterial.color);
    if (!floors.has(wet)) floors.set(wet, rememberActorMaterial(group, holeMaterial(wet)));
    return floors.get(wet);
  };
  const floor = mesh(hole, floorFor(world.weather), LAYER.patch + 0.5);
  group.userData.onWeather = (name) => {
    floor.material = floorFor(name);
    groundLayer(floor, LAYER.patch + 0.5);
  };
  return group;
}

function holeMaterial(wet) {
  if (wet)
    return wetReflective(
      new THREE.MeshStandardMaterial({
        color: 0x3e4349,
        roughness: 0.06,
        metalness: 0.05,
        envMapIntensity: 1.6,
        side: THREE.DoubleSide,
      }),
      1.6,
    );
  return broken(
    new THREE.MeshStandardMaterial({
      map: asphaltTexture(),
      color: 0x2c2a27,
      roughness: 1,
      side: THREE.DoubleSide,
    }),
    true,
  );
}

// Jolt a vehicle's mesh (placed with rotation.y = heading) as its tyres drop into potholes: the body
// heaves down and pitches, then settles in a few tenths of a second. Call after the mesh's own sync
// (and render/traffic-calming.js rideOver), every frame. `calmed`: rideOver has set the pitch already.
const SETTLE_S = 0.16,
  PERIOD_S = 0.32,
  MAX_DROP_M = 0.06;
const forgetJolt = (mesh) => {
  delete mesh.userData.potholeJolt;
};

export function potholeJolt(world, mesh, vehicle, dt, calmed = false) {
  if (!mesh || !vehicle) return;
  if (!mesh.userData.potholeJolt) onMotionReset(mesh, "potholeJolt", forgetJolt);
  const u = (mesh.userData.potholeJolt ||= { t: Infinity, amp: 0, pitch: 0, inside: false });
  const wheels = wheelPoints(vehicle),
    dips = wheels.map(([x, y]) => dipAt(world.potholes, x, y));
  const inside = dips.some((d) => d > 0);
  if (inside && !u.inside) {
    const front = Math.max(dips[0], dips[1]) > 0;
    u.t = 0;
    u.amp = Math.min(MAX_DROP_M, Math.max(...dips) * (0.4 + Math.abs(vehicle.v) / 8));
    u.pitch = front ? 1 : -1;
  }
  u.inside = inside;
  u.t += animationTime(dt);
  const k = u.t < 6 * SETTLE_S ? Math.exp(-u.t / SETTLE_S) * Math.cos((2 * Math.PI * u.t) / PERIOD_S) : 0;
  const wb = vehicle.spec?.wheelbase || 2.7;
  mesh.position.y -= u.amp * k;
  mesh.rotation.z = (calmed ? mesh.rotation.z : 0) - u.pitch * Math.atan2(u.amp * k, wb);
}

export const view = {
  mount: {
    order: 7,
    run({ view, world }) {
      if (!world.potholes.enabled) return null;
      view.addScenery(buildPotholes(world));
      return true;
    },
  },
  // (after a hump's lift, which the jolt adds to; nothing on rails drops into a hole)
  roadEffect: {
    order: 2,
    run(world, mesh, pose, dt, { onRails }) {
      if (!onRails && world.potholes.enabled) potholeJolt(world, mesh, pose, dt, true);
      else if (mesh.userData.potholeJolt) delete mesh.userData.potholeJolt;
    },
  },
};
