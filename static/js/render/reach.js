// Where a moving thing could show in the next frame: in the camera's view, in the wet road's mirror of
// it, in the driver's mirrors (rear-mirrors.js), or in a shadow map. Two thirds of the traffic is behind the car or round a corner, and posing it in
// full (every wheel, lamp and crank) for no camera to draw was a tenth of a frame's work on the page.
//
// A thing is a circle on the ground. Its sphere reaches as far below the road as above it, so the test
// holds for the mirror too. A view without a camera and sun of its own (a check's stand-in) sees everything.
import * as THREE from "three";

const clip = new THREE.Matrix4(),
  frustum = new THREE.Frustum(),
  PLANES = 24, // six planes of four numbers
  CASCADE = 9; // a cascade's two axes, where its centre lies along each, and how far it reaches

// The headlamps' spot lights cast shadows out to `distance` in a cone this wide (tangent of its half angle).
const LAMP_SPREAD = 0.55;

export class Reach {
  constructor(view) {
    this.view = view;
    this.known = false;
    this.now = new Float64Array(PLANES);
    this.next = new Float64Array(PLANES);
    this.eyes = 1; // the cameras looked through: the view's own, and the driver's mirrors
    this.cascades = 0;
    this.lamp = null; // the driven car while its headlamps cast shadows
  }

  // Look again at what the view's camera and sun can show. Returns whether that has changed.
  look() {
    const { camera, _basis: basis } = this.view;
    const lights = this.view.shadowLights?.();
    this.known = !!(camera?.isCamera && basis && lights);
    if (!this.known) return true;
    const mirrors = this.view.mirrors?.eyes() ?? [];
    this.eyes = 1 + mirrors.length;
    this.cascades = lights.length;
    const size = this.eyes * PLANES + lights.length * CASCADE;
    if (this.next.length !== size) {
      this.now = new Float64Array(size);
      this.next = new Float64Array(size);
    }
    const { next } = this;
    let k = 0;
    for (let i = 0; i < this.eyes; i++) {
      const eye = i ? mirrors[i - 1] : camera;
      eye.updateMatrixWorld();
      clip.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse);
      frustum.setFromProjectionMatrix(clip, eye.coordinateSystem, eye.reversedDepth);
      for (const { normal, constant } of frustum.planes) {
        next[k++] = normal.x;
        next[k++] = normal.y;
        next[k++] = normal.z;
        next[k++] = constant;
      }
    }
    for (const light of lights) {
      const { right, up } = basis,
        centre = light.target.position;
      next[k++] = right.x;
      next[k++] = right.y;
      next[k++] = right.z;
      next[k++] = up.x;
      next[k++] = up.y;
      next[k++] = up.z;
      next[k++] = right.dot(centre);
      next[k++] = up.dot(centre);
      next[k++] = light.shadow.camera.right;
    }
    let same = true;
    for (let i = 0; i < size && same; i++) same = next[i] === this.now[i];
    this.next = this.now;
    this.now = next;
    return !same;
  }

  // Whether something within `radius` metres of (x, z) on the ground could show.
  sees(x, z, radius) {
    if (!this.known) return true;
    const { now } = this;
    const planes = this.eyes * PLANES;
    for (let eye = 0; eye < planes; eye += PLANES) {
      let inside = true;
      for (let p = eye; p < eye + PLANES && inside; p += 4)
        inside = now[p] * x + now[p + 2] * z + now[p + 3] >= -radius;
      if (inside) return true;
    }
    for (let c = 0, k = planes; c < this.cascades; c++, k += CASCADE) {
      const half = now[k + 8] + radius;
      if (
        Math.abs(now[k] * x + now[k + 2] * z - now[k + 6]) < half &&
        Math.abs(now[k + 3] * x + now[k + 5] * z - now[k + 7]) < half
      )
        return true;
    }
    return this.lamp !== null && this.inLamps(x, z, radius);
  }

  inLamps(x, z, radius) {
    const { position, rotation, userData } = this.lamp;
    let distance = 0;
    for (const light of userData.headlights ?? []) if (light.visible) distance = Math.max(distance, light.distance);
    if (!distance) return false;
    const dx = x - position.x,
      dz = z - position.z,
      ahead = dx * Math.cos(rotation.y) - dz * Math.sin(rotation.y),
      aside = Math.abs(dx * Math.sin(rotation.y) + dz * Math.cos(rotation.y));
    return ahead > -radius && ahead < distance + radius && aside < Math.max(0, ahead) * LAMP_SPREAD + 2 * radius;
  }
}
