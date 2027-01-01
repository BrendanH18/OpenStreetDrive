import * as THREE from "three";
import { rng } from "../common.js";
import { POWDER, POWDER_S, airLightAt, particleQuads } from "./weather-particles.js";

const MAX_VEHICLES = 24;
const FAN = 4;
const FAN_ROOT = 0.24; // width at the tread as a fraction of the tip width
const MIST = 6;
const PER_TIRE = FAN + MIST;
const DROPLETS = 2 * PER_TIRE;
const LIFETIME = 0.5;

// The vehicles near enough and quick enough to throw something up behind them: their trailing axle, half
// their track, speed and heading, for a vertex shader.
class Wake {
  constructor(most, lifetime) {
    this.most = most;
    this.lifetime = lifetime;
    this.vehicles = new Float32Array(most * 8);
    this.distances = new Float32Array(most);
    this.frustum = new THREE.Frustum();
    this.viewProjection = new THREE.Matrix4();
    this.bounds = new THREE.Sphere();
    this.anchor = new THREE.Vector3();
    this.phase = { value: 0 };
    this.count = 0;
  }

  begin(camera, time) {
    camera.getWorldPosition(this.anchor);
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProjection);
    this.phase.value = (time % this.lifetime) / this.lifetime;
    this.count = 0;
  }

  add = (pose) => {
    const speed = pose.v;
    const track = pose.spec?.track;
    if (!(speed > 3 && track > 0)) return;
    const distance = (pose.x - this.anchor.x) ** 2 + (pose.y + this.anchor.z) ** 2;
    if (distance > 50 ** 2) return;
    this.bounds.center.set(pose.x, 0, -pose.y);
    this.bounds.radius = track * 0.5 + speed * this.lifetime + 1;
    if (!this.frustum.intersectsSphere(this.bounds)) return;

    let slot = this.count;
    if (slot === this.most) {
      slot = 0;
      for (let j = 1; j < this.most; j++) if (this.distances[j] > this.distances[slot]) slot = j;
      if (distance >= this.distances[slot]) return;
    } else {
      this.count++;
    }
    this.distances[slot] = distance;
    const i = slot * 8;
    this.vehicles[i] = pose.x;
    this.vehicles[i + 1] = -pose.y;
    this.vehicles[i + 2] = track * 0.5;
    this.vehicles[i + 3] = speed;
    this.vehicles[i + 4] = Math.cos(pose.psi);
    this.vehicles[i + 5] = -Math.sin(pose.psi);
  };
}

// Powder swirling behind vehicles in snow, drawn with the falling flakes (weather-particles.js makeSnow).
export const SNOW_WAKES = 12;
export class SnowWake extends Wake {
  constructor(snow) {
    super(SNOW_WAKES, POWDER_S);
    this.mesh = snow.mesh;
    this.flakes = snow.count;
    snow.mesh.material.uniforms.wakeVehicles.value = this.vehicles;
    snow.mesh.material.uniforms.wakePhase = this.phase;
  }

  end() {
    this.mesh.geometry.instanceCount = this.flakes + this.count * POWDER;
  }
}

// The water leaving the tread opens into a short fan. Finer mist drifts on behind it in the same draw.
export class TireSpray extends Wake {
  constructor() {
    super(MAX_VEHICLES, LIFETIME);
    this.mesh = particleQuads(
      0,
      {
        sprayVehicles: { value: this.vehicles },
        sprayPhase: this.phase,
        particleColor: { value: new THREE.Color(0xb9c4cc) },
      },
      `
        uniform vec4 sprayVehicles[${MAX_VEHICLES * 2}];
        uniform float sprayPhase;
        attribute vec4 spraySeed;
        void main() {
          int i = int(spraySeed.w) * 2;
          vec4 axle = sprayVehicles[i];
          vec2 forward = sprayVehicles[i + 1].xy;
          vec2 outward = vec2(-forward.y, forward.x) * spraySeed.y;
          float heat = smoothstep(3.0, 13.0, axle.w);
          float lift = spraySeed.z;
          vec2 p = axle.xy + outward * (axle.z + 0.08) - forward * 0.12;
          float height = 0.05;
          float pattern = 2.0 * floor(lift * 9.0);
          vec4 mvPosition;
          if (gl_InstanceID % ${PER_TIRE} < ${FAN}) {
            // Streaks open out from the shoulder of the tire. The lowest travel furthest out.
            float age = fract(2.0 * sprayPhase + spraySeed.x);
            float extent = 0.45 + 0.55 * age;
            float reach = extent * axle.w * ${LIFETIME / 2};
            vec2 travel = -forward * reach + outward * (0.35 - 0.24 * lift) * min(reach, 2.0);
            float rise = (0.05 + 0.42 * lift) * (0.4 + heat) * extent;
            p += uv.x * travel;
            height += uv.x * rise;
            // Keep the ends at their own depth. Widen across the projected streak, from either side.
            vec3 along = mat3(viewMatrix) * vec3(travel.x, rise, travel.y);
            mvPosition = viewMatrix * vec4(p.x, height, p.y, 1.0);
            vec2 axis = along.xy - mvPosition.xy * along.z / min(mvPosition.z, -0.3);
            // Interpolate the actual distance across the fan. Interpolating a plain UV across
            // a trapezoid would bend every streak along the diagonal between its triangles.
            float across = position.y * mix(${FAN_ROOT}, 1.0, uv.x);
            mvPosition.xy += vec2(-axis.y, axis.x) / max(length(axis), 0.001)
              * across * (0.18 + 0.2 * heat);
            vParticleUV = vec2(uv.x, pattern + 0.5 + across);
            vOpacity = 0.42 * heat * (4.0 * age * (1.0 - age));
          } else {
            float age = fract(sprayPhase + spraySeed.x);
            float trail = age * axle.w * ${LIFETIME} * mix(0.78, 1.0, lift);
            p += -forward * trail + outward * age * (0.18 + 0.46 * (1.0 - lift));
            height += (0.1 + 0.42 * heat) * (0.35 + 0.65 * lift) * (4.0 * age * (1.0 - age));
            mvPosition = viewMatrix * vec4(p.x, height, p.y, 1.0);
            mvPosition.xy += position.xy * mix(0.18, 0.94, age) * mix(0.55, 1.0, heat);
            vParticleUV = uv + 2.0 + pattern;
            vOpacity = 0.3 * heat * smoothstep(0.04, 0.3, age) * (1.0 - age);
          }
          // spray thrown up in a lamp's or another car's beam catches the light
          vAirLight = ${airLightAt("vec3(p.x, height, p.y)")};
          vOpacity *= smoothstep(0.6, 2.3, -mvPosition.z);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      `
        float alpha;
        if (vParticleUV.x < 1.5) {
          // Water breaks into narrow, ragged streaks as it fans out.
          float t = vParticleUV.x;
          float centre = 2.0 * floor(0.5 * vParticleUV.y) + 0.5;
          float across = (vParticleUV.y - centre) / mix(${FAN_ROOT}, 1.0, t);
          vec2 p = vec2(t, centre + across) * vec2(9.0, 12.0);
          float streak = 0.6 * particleNoise(p) + 0.4 * particleNoise(p * vec2(2.7, 1.4));
          // Thin, distant streaks blend into mist once the eye can't resolve them.
          streak = mix(streak, 0.5, smoothstep(0.55, 1.5, fwidth(p.y)));
          alpha = smoothstep(0.32, 0.72, streak) * (1.0 - smoothstep(0.1, 1.0, abs(2.0 * across)))
            * smoothstep(0.0, 0.15, t) * (1.0 - smoothstep(0.25, 1.0, t));
        } else {
          alpha = particlePuff(vParticleUV);
        }
      `,
      "tire-spray",
    );
    const seeds = new Float32Array(MAX_VEHICLES * DROPLETS * 4);
    const random = rng(92653);
    for (let i = 0; i < MAX_VEHICLES * DROPLETS; i++) {
      const offset = i * 4;
      // Stagger the two lifetimes separately so neither tire runs out of water between bursts.
      const n = i % PER_TIRE;
      seeds[offset] = n < FAN ? (n + random()) / FAN : (n - FAN + random()) / MIST;
      seeds[offset + 1] = i % DROPLETS < PER_TIRE ? -1 : 1;
      seeds[offset + 2] = random();
      seeds[offset + 3] = Math.floor(i / DROPLETS);
    }
    this.mesh.geometry.setAttribute("spraySeed", new THREE.InstancedBufferAttribute(seeds, 4));
    this.mesh.visible = false;
  }

  end() {
    this.mesh.geometry.instanceCount = this.count * DROPLETS;
    this.mesh.visible = this.count > 0;
  }
}
