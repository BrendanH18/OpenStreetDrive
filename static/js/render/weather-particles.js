import * as THREE from "three";
import { rng } from "../common.js";
import { NIGHT_LIGHT_PARS, nightLights } from "./night-lights.js";

// How much a lamp or headlight brightens a drop or flake it shines through (night-lights.js).
export const AIR_LIGHT = 0.12;

// Volumes round the camera with world-anchored motion: only the origin, the clock and the camera's own
// velocity change each frame. Every third drop or flake falls in a small volume close by, the next in one
// twice as wide and the rest in the widest, so the air has depth: many near ones, large and quick across the
// view, in front of fainter ones as far as the houses.
const weatherVolume = `
  uniform vec3 weatherCamera;
  uniform vec3 weatherMotion;
  uniform float weatherTime;
  uniform float weatherShelter;
  // The wind gusts slowly: drops slant further and flakes drift faster for a few seconds at a time.
  // weatherWind is the wind speed (m/s, toward +x) and weatherDrift its integral over time.
  float weatherWind(float base, float gust) { return base + gust * 0.6 * sin(weatherTime * 0.23); }
  float weatherDrift(float base, float gust) { return base * weatherTime - gust * 0.6 * cos(weatherTime * 0.23) / 0.23; }
  // What falls close to the eye fades out, and from the driver's seat what would fall inside the cabin.
  float weatherNear(float ahead, float from, float to) {
    return smoothstep(weatherShelter + from, weatherShelter + to, ahead);
  }
  // How wide and how tall this instance's volume is (m).
  vec2 weatherReach() {
    int layer = gl_InstanceID % 3;
    return layer == 0 ? vec2(15.0, 9.0) : layer == 1 ? vec2(34.0, 18.0) : vec2(76.0, 32.0);
  }
  // Where a drop at p is from the camera, wrapped into its volume, whose floor is the ground or, from high
  // up, half its height below the camera.
  vec3 weatherPosition(vec3 p, vec2 reach) {
    vec2 xz = mod(p.xz - weatherCamera.xz, reach.x) - 0.5 * reach.x;
    float below = min(max(weatherCamera.y, 0.0), 0.5 * reach.y);
    return vec3(xz.x, mod(p.y - weatherCamera.y + below, reach.y) - below, xz.y);
  }
  // A quad drawn out along the way something moves past the eye: "tail" metres behind it in the view's
  // space, at least "wide" across. "corner" is the quad's own corner, from the head (y 0) to the tail (y 1).
  vec2 weatherStreak(vec3 tail, vec4 at, vec2 corner, float wide) {
    vec2 along = tail.xy - at.xy * tail.z / min(at.z, -0.3);
    float len = length(along);
    vec2 way = len > 1e-4 ? along / len : vec2(0.0, 1.0);
    return way * (min(len, 1.4) * corner.y + wide * (corner.y - 0.5)) + vec2(way.y, -way.x) * corner.x * wide;
  }
`;

const weatherUniforms = () => ({
  weatherCamera: { value: new THREE.Vector3() },
  weatherMotion: { value: new THREE.Vector3() },
  weatherTime: { value: 0 },
  weatherShelter: { value: 0 },
});

// Camera-facing quads with a single draw and the same fog and depth testing as the world.
export function particleQuads(count, uniforms, vertex, fragment, name) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute("position", quad.attributes.position);
  geometry.setAttribute("uv", quad.attributes.uv);
  geometry.instanceCount = count;
  const material = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...nightLights, ...uniforms },
    transparent: true,
    depthWrite: false,
    fog: true,
    vertexShader: `
      #include <fog_pars_vertex>
      varying vec2 vParticleUV;
      varying float vOpacity;
      varying vec3 vAirLight;
      ${NIGHT_LIGHT_PARS}
      ${vertex}
    `,
    fragmentShader: `
      #include <fog_pars_fragment>
      varying vec2 vParticleUV;
      varying float vOpacity;
      varying vec3 vAirLight;
      uniform vec3 particleColor;
      float particleHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float particleNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(particleHash(i), particleHash(i + vec2(1.0, 0.0)), f.x), mix(particleHash(i + vec2(0.0, 1.0)), particleHash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      // A soft, uneven puff of mist or powder. Whole pairs added to the coordinate pick another puff.
      float particlePuff(vec2 at) {
        vec2 p = 2.0 * mod(at, 2.0) - 1.0;
        float body = 1.0 - smoothstep(0.0, 1.0, dot(p, p));
        float wisps = 0.65 * particleNoise(at * 3.1) + 0.35 * particleNoise(at * 7.7);
        return body * smoothstep(0.18, 0.75, wisps + 0.25 * body);
      }
      void main() {
        ${fragment}
        gl_FragColor = vec4(particleColor + vAirLight, alpha * vOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  if (material.uniforms.particleColor) mesh.userData.baseColor = material.uniforms.particleColor.value.clone();
  return mesh;
}

// The lamp and headlight glow on a particle at world position p (a vertex-shader expression).
export const airLightAt = (p) => `min(nightAirLight(${p}, cameraPosition) * ${AIR_LIGHT}, vec3(1.5))`;

// Precipitation in the light of the sky it falls through: dim at night and greyer under cloud.
export function tintPrecipitation({ mesh }, a) {
  const base = mesh?.userData.baseColor;
  if (!base || !a?.fogColor) return;
  const day = Number.isFinite(a.day) ? Math.max(0, Math.min(1, a.day)) : 1;
  const color = mesh.material.uniforms?.particleColor?.value ?? mesh.material.color;
  color
    .copy(base)
    .multiplyScalar(0.12 + 0.88 * day)
    .lerp(a.fogColor, 0.2);
  // rain glints toward the sun (or moon) in proportion to its light
  const glint = mesh.material.uniforms?.particleSun?.value;
  if (glint && a.key?.color) {
    glint.copy(a.key.color).multiplyScalar(0.06 * (a.key.intensity ?? 0));
    mesh.material.uniforms.sunDirection.value.copy(a.key.dir);
  }
}

export function makeRain(count = 5000) {
  const uniforms = weatherUniforms();
  const mesh = particleQuads(
    count,
    {
      ...uniforms,
      particleColor: { value: new THREE.Color(0xb8c2cc) },
      particleSun: { value: new THREE.Color() },
      sunDirection: { value: new THREE.Vector3(0, 1, 0) },
    },
    `
      ${weatherVolume}
      uniform vec3 particleSun, sunDirection;
      attribute vec3 dropSeed;
      void main() {
        vec2 reach = weatherReach();
        float speed = 8.0 + 2.5 * dropSeed.z;
        vec3 p = dropSeed * vec3(reach.x, reach.y, reach.x) + vec3(weatherDrift(1.2, 1.6), -speed * weatherTime, 0.0);
        vec3 drop = weatherPosition(p, reach);
        vec4 mvPosition = modelViewMatrix * vec4(drop, 1.0);
        vec3 dropWorld = (modelMatrix * vec4(drop, 1.0)).xyz;
        vAirLight = ${airLightAt("dropWorld")};
        // drops between the eye and the sun or moon glitter
        vAirLight += particleSun * pow(max(dot(normalize(dropWorld - cameraPosition), sunDirection), 0.0), 16.0);
        // A streak is where the drop was a moment ago as the eye saw it, so driving into rain slants it.
        vec3 fall = vec3(weatherWind(1.2, 1.6), -speed, 0.0) - weatherMotion;
        vec3 tail = mat3(viewMatrix) * -fall * mix(0.03, 0.046, dropSeed.x);
        float away = length(mvPosition.xyz);
        mvPosition.xy += weatherStreak(tail, mvPosition, vec2(position.x, uv.y), 0.012 + 0.0021 * away);
        vParticleUV = uv;
        vOpacity = mix(0.5, 0.26, smoothstep(4.0, 26.0, away)) * weatherNear(-mvPosition.z, 0.4, 1.7);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    `
      float across = 2.0 * vParticleUV.x - 1.0;
      float alpha = (1.0 - across * across) * smoothstep(0.0, 0.12, vParticleUV.y) * pow(1.0 - vParticleUV.y, 0.8);
    `,
    "rain",
  );
  const seeds = new Float32Array(count * 3);
  const random = rng(32051);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  mesh.geometry.setAttribute("dropSeed", new THREE.InstancedBufferAttribute(seeds, 3));
  return { mesh, uniforms };
}

// Raindrops landing on the ground around the camera, in one draw: rings that spread on the wet road, and
// small crowns that flick up and are gone. Each is at a fresh place every time round, close by where they can
// be made out.
export const SPLASH_S = 0.28;
const RIPPLE_S = 0.75;
export function makeSplashes(count = 1200) {
  const uniforms = weatherUniforms();
  const mesh = particleQuads(
    count,
    { ...uniforms, particleColor: { value: new THREE.Color(0xc8d0d8) } },
    `
      ${weatherVolume}
      attribute vec3 splashSeed;
      void main() {
        bool ring = gl_InstanceID % 5 < 3;
        float cycle = weatherTime / (ring ? ${RIPPLE_S} : ${SPLASH_S}) + splashSeed.z;
        float life = fract(cycle);
        float turn = floor(cycle);
        float reach = ring ? 24.0 : 32.0;
        vec2 jitter = fract(sin(vec2(turn * 12.9898 + splashSeed.x * 78.233, turn * 39.346 + splashSeed.y * 11.135)) * 43758.5453);
        vec2 local = mod((splashSeed.xy + jitter) * reach - weatherCamera.xz, reach) - 0.5 * reach;
        vec3 splash = vec3(local.x, 0.034 - weatherCamera.y, local.y);
        vAirLight = ${airLightAt("(modelMatrix * vec4(splash, 1.0)).xyz")};
        float away = length(local);
        if (ring) splash += vec3(position.x, 0.0, -position.y) * mix(0.03, 0.17 + 0.13 * splashSeed.z, sqrt(life));
        vec4 mvPosition = modelViewMatrix * vec4(splash, 1.0);
        if (!ring) {
          float up = sin(3.1416 * min(1.0, life * 1.25)) + 0.15;
          mvPosition.xy += vec2(position.x * mix(0.03, 0.1, life), (position.y + 0.5) * 0.075 * up);
        }
        // (the rings' half of the pattern is marked by a texture coordinate past 2)
        vParticleUV = uv + (ring ? 2.0 : 0.0);
        vOpacity = (ring ? 0.42 * (1.0 - life) : 0.6 * (1.0 - life * life)) * smoothstep(0.5, 2.0, -mvPosition.z)
          * (1.0 - smoothstep(0.25 * reach, 0.5 * reach, away));
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    `
      float alpha;
      if (vParticleUV.x > 1.5) {
        float r = length(2.0 * (vParticleUV - 2.0) - 1.0);
        alpha = (1.0 - smoothstep(0.0, 0.16, abs(r - 0.82))) + 0.45 * (1.0 - smoothstep(0.0, 0.14, abs(r - 0.45)));
      } else {
        vec2 p = vec2(abs(2.0 * vParticleUV.x - 1.0), vParticleUV.y);
        // a cup of water with droplets leaving its rim
        float cup = 1.0 - smoothstep(0.04, 0.24, abs(p.x - 0.7 * sqrt(p.y)));
        float drops = 1.0 - smoothstep(0.06, 0.14, length(p - vec2(0.42, 0.88)));
        alpha = max(cup * (1.0 - smoothstep(0.35, 0.8, p.y)), drops);
      }
    `,
    "rain-splashes",
  );
  const seeds = new Float32Array(count * 3);
  const random = rng(70913);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  mesh.geometry.setAttribute("splashSeed", new THREE.InstancedBufferAttribute(seeds, 3));
  return { mesh, uniforms };
}

// Snow in one draw: flakes falling, some of them blowing along the ground in streams, and powder swirling
// behind the vehicles tire-spray.js SnowWake lists (`wake`: that many vehicles, POWDER flakes each, drawn
// after the falling ones).
export const POWDER = 36;
export const POWDER_S = 1.3;
export function makeSnow(count = 6000, wake = 0) {
  const uniforms = {
    ...weatherUniforms(),
    wakeVehicles: { value: new Float32Array(Math.max(1, wake) * 8) },
    wakePhase: { value: 0 },
  };
  const mesh = particleQuads(
    count,
    { ...uniforms, particleColor: { value: new THREE.Color(0xffffff) } },
    `
      ${weatherVolume}
      uniform vec4 wakeVehicles[${Math.max(1, wake) * 2}];
      uniform float wakePhase;
      attribute vec4 flakeSeed;
      void main() {
        vec4 mvPosition;
        if (gl_InstanceID >= ${count}) {
          int i = ((gl_InstanceID - ${count}) / ${POWDER}) * 2;
          vec4 axle = wakeVehicles[i];
          vec2 forward = wakeVehicles[i + 1].xy;
          vec2 across = vec2(-forward.y, forward.x);
          float age = fract(wakePhase + flakeSeed.x);
          float heat = smoothstep(3.0, 14.0, axle.w);
          // it hangs back behind the car, curling in from either side over its wake
          float trail = 0.2 + age * axle.w * ${POWDER_S} * mix(0.55, 0.95, flakeSeed.z);
          float curl = sin(age * 5.0 + flakeSeed.w * 6.28) * 0.5 * age;
          float side = (flakeSeed.y * 2.0 - 1.0) * axle.z * (1.0 + 0.9 * age) + curl;
          vec2 p = axle.xy - forward * trail + across * side;
          float height = 0.1 + (0.12 + 0.75 * heat) * flakeSeed.w * (1.0 - (1.0 - age) * (1.0 - age));
          mvPosition = viewMatrix * vec4(p.x, height, p.y, 1.0);
          vAirLight = ${airLightAt("vec3(p.x, height, p.y)")};
          mvPosition.xy += position.xy * mix(0.16, 1.05, age) * mix(0.5, 1.0, heat);
          vParticleUV = uv + 2.0 + 2.0 * floor(flakeSeed.z * 8.0);
          vOpacity = 0.3 * heat * smoothstep(0.0, 0.12, age) * (1.0 - age) * smoothstep(0.7, 2.6, -mvPosition.z);
        } else {
          vec2 reach = weatherReach();
          bool blowing = gl_InstanceID % 9 == 1;
          float gust = weatherWind(0.7, 0.8);
          vec3 swirl = vec3(sin(weatherTime * 0.9 + flakeSeed.w * 6.28), 0.0, cos(weatherTime * 0.7 + flakeSeed.w * 9.4)) * 0.35;
          vec3 p = flakeSeed.xyz * vec3(reach.x, reach.y, reach.x) + swirl;
          vec3 speed;
          if (blowing) {
            speed = vec3(3.0 * gust, 0.0, 0.0);
            p.x += 3.0 * weatherDrift(0.7, 0.8);
          } else {
            speed = vec3(gust, -0.95 - 0.7 * flakeSeed.w, 0.0);
            p += vec3(weatherDrift(0.7, 0.8), speed.y * weatherTime, 0.0);
          }
          vec3 flake = weatherPosition(p, reach);
          float shown = 0.95;
          if (blowing) {
            // snaking low over the road in bands, a hand's height at most
            vec2 at = flake.xz + weatherCamera.xz;
            float bands = sin(at.y * 1.1 + 1.6 * sin(at.x * 0.24 - weatherTime * 0.5));
            flake.y = 0.04 + 0.2 * flakeSeed.y * flakeSeed.y - weatherCamera.y;
            shown = 0.7 * smoothstep(-0.1, 0.8, bands);
          }
          mvPosition = modelViewMatrix * vec4(flake, 1.0);
          vAirLight = ${airLightAt("(modelMatrix * vec4(flake, 1.0)).xyz")};
          vec3 tail = mat3(viewMatrix) * (weatherMotion - speed) * (blowing ? 0.03 : 0.011);
          float away = length(mvPosition.xyz);
          mvPosition.xy += weatherStreak(tail, mvPosition, vec2(position.x, uv.y), mix(0.022, 0.05, flakeSeed.w * flakeSeed.w) + 0.0016 * away);
          vParticleUV = uv;
          vOpacity = shown * mix(1.0, 0.7, smoothstep(6.0, 34.0, away)) * weatherNear(-mvPosition.z, 0.35, 1.3);
        }
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    `
      float alpha;
      if (vParticleUV.x > 1.5) alpha = particlePuff(vParticleUV);
      else {
        float r = length(2.0 * vParticleUV - 1.0);
        alpha = 1.0 - smoothstep(0.35, 1.0, r);
      }
    `,
    "snow",
  );
  const total = count + wake * POWDER;
  const seeds = new Float32Array(total * 4);
  const random = rng(91041);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  mesh.geometry.setAttribute("flakeSeed", new THREE.InstancedBufferAttribute(seeds, 4));
  return { mesh, uniforms, count };
}

const lastCamera = new THREE.Vector3();
const CABIN_M = 0.9; // the windshield, ahead of the driver's eye
// `seated`: the camera is in the driver's seat (driver-seat.js), where nothing falls.
export function updatePrecipitation({ mesh, uniforms }, dt, camera, seated = false) {
  uniforms.weatherShelter.value = seated ? CABIN_M : 0;
  lastCamera.copy(uniforms.weatherCamera.value);
  camera.getWorldPosition(mesh.position);
  uniforms.weatherCamera.value.copy(mesh.position);
  // how fast the eye moves through the air (a cut to another place is not motion)
  if (dt > 0) {
    const motion = lastCamera.sub(mesh.position).multiplyScalar(-1 / dt);
    if (motion.lengthSq() < 60 * 60) uniforms.weatherMotion.value.lerp(motion, Math.min(1, dt * 8));
  }
  uniforms.weatherTime.value += dt;
}
