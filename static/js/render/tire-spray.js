import * as THREE from "three";
import { rng } from "../common.js";
import { POWDER, POWDER_S, airLightAt, particleQuads } from "./weather-particles.js";

const MAX_VEHICLES = 24;
const DROPLETS = 20;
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

// Mist off the tires on a wet road. Each instance uses an animated seed and its vehicle's trailing axle.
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
          vec2 across = vec2(-forward.y, forward.x);
          float side = spraySeed.y < 0.5 ? -1.0 : 1.0;
          float age = fract(sprayPhase + spraySeed.x);
          float heat = smoothstep(3.0, 13.0, axle.w);
          float trail = age * axle.w * ${LIFETIME} * mix(0.65, 1.0, spraySeed.z);
          float spread = 0.34 * age * spraySeed.z;
          vec2 p = axle.xy - forward * trail + across * side * (axle.z + spread);
          float height = 0.09 + (0.12 + 0.52 * heat) * sin(2.5 * age) * spraySeed.z;
          vec4 mvPosition = viewMatrix * vec4(p.x, height, p.y, 1.0);
          // spray thrown up in a lamp's or another car's beam catches the light
          vAirLight = ${airLightAt("vec3(p.x, height, p.y)")};
          mvPosition.xy += position.xy * mix(0.13, 0.95, age) * mix(0.45, 1.0, heat);
          vParticleUV = uv + 2.0 * floor(spraySeed.z * 9.0);
          vOpacity = 0.42 * heat * smoothstep(0.0, 0.1, age) * (1.0 - age)
            * smoothstep(0.6, 2.3, -mvPosition.z);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      `
        float alpha = particlePuff(vParticleUV);
      `,
      "tire-spray",
    );
    const seeds = new Float32Array(MAX_VEHICLES * DROPLETS * 4);
    const random = rng(92653);
    for (let i = 0; i < MAX_VEHICLES * DROPLETS; i++) {
      const offset = i * 4;
      seeds[offset] = random();
      seeds[offset + 1] = ((i % 2) + random()) * 0.5;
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
