// Provide the Three.js resolver, a tracing canvas and fresh overlay shader inputs for Node render checks.
import "./three_test_hooks.mjs";

// Three gathers visible lights from the target and the object being compiled.
export function compileLights(root, camera, scene = root) {
  const lights = [];
  let searched = 0;
  for (const tree of new Set([scene, root])) {
    tree.traverseVisible((object) => {
      if (tree === scene) searched++;
      if (object.isLight && object.layers.test(camera.layers)) lights.push(object.type);
    });
  }
  return { lights, searched };
}

// Canvas drawing is outside these scene-graph checks. Preserve the drawing inputs, including sign text.
const drawing = () => {
  const trace = [];
  return new Proxy(
    {
      trace,
      createRadialGradient: () => ({ addColorStop: () => {} }),
      createLinearGradient: () => ({ addColorStop: () => {} }),
      measureText: (value) => ({ width: String(value).length * 12 }),
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    },
    {
      get(target, key) {
        return (
          target[key] ?? ((...args) => trace.push([key, ...args.slice(0, 6).filter((a) => typeof a !== "object")]))
        );
      },
    },
  );
};
globalThis.document = {
  querySelector: () => null,
  createElement() {
    const ctx = drawing();
    return { width: 0, height: 0, trace: ctx.trace, getContext: () => ctx };
  },
};

export const shaderInput = () => ({
  uniforms: {},
  vertexShader: "#include <common>\n#include <begin_vertex>",
  fragmentShader: "#include <common>\n#include <alphamap_fragment>",
});
