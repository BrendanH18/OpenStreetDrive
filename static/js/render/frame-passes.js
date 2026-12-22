// Count only when the live readout or a profiler has taken over Three's resets.
// Mark the ends of the large passes instead of intercepting individual draws.
// The shadow renderer can run *inside* either camera. Charge its work here
// and advance the outer counter past it, leaving camera draws on both sides.
export class FramePasses {
  constructor(renderer, frameId, cascades = []) {
    this.frameId = frameId;
    this.cascades = cascades;
    this.requested = this.pendingMask();
    this.counts = renderer.info.render;
    this.calls = this.startCalls = this.counts.calls;
    this.triangles = this.startTriangles = this.counts.triangles;
    this.passes = {
      shadow: { draws: 0, triangles: 0 },
      reflection: { draws: 0, triangles: 0 },
      prepass: { draws: 0, triangles: 0 },
      main: { draws: 0, triangles: 0 },
      post: { draws: 0, triangles: 0 },
    };
    this.shadowMap = renderer.shadowMap;
    this.original = this.shadowMap.render;
    this.shadowMap.render = (...args) => {
      const { calls, triangles } = this.counts;
      try {
        return this.original.apply(this.shadowMap, args);
      } finally {
        this.add("shadow", this.counts.calls - calls, this.counts.triangles - triangles);
      }
    };
  }

  pendingMask() {
    return this.cascades.reduce((mask, light, i) => (light.shadow.needsUpdate ? mask | (1 << i) : mask), 0);
  }

  add(pass, calls, triangles) {
    this.passes[pass] ??= { draws: 0, triangles: 0 }; // (the driver's mirrors, only from the driver's seat)
    this.passes[pass].draws += calls;
    this.passes[pass].triangles += triangles;
    this.calls += calls;
    this.triangles += triangles;
  }

  end(pass) {
    this.add(pass, this.counts.calls - this.calls, this.counts.triangles - this.triangles);
  }

  result() {
    // Three clears needsUpdate only when it has rendered that cascade. A reused
    // shadow texture or an update skipped by the renderer must not set a bit.
    return {
      frame_id: this.frameId,
      cascade_mask: this.requested & ~this.pendingMask(),
      draw_calls: this.counts.calls - this.startCalls,
      triangles: this.counts.triangles - this.startTriangles,
      passes: this.passes,
    };
  }

  restore() {
    this.shadowMap.render = this.original;
  }
}
