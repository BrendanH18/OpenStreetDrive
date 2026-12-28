// Shared setup for the render-world checks (scripts/test_k2_render-world_*.mjs): Three resolved from
// the vendored copy, a canvas stub for the procedural textures, the bundled packs with every layer,
// and a helper that runs a material's shader hook on Three's standard shader.
import "./three_test_hooks.mjs";
import { fixtureMap, names } from "./drive_lab_maps.mjs";

export const drawn = [];
globalThis.document = {
  querySelector: () => null,
  createElement() {
    const context = {
      font: "",
      fillText(text) {
        drawn.push(text);
      },
      measureText: (text) => ({ width: String(text).length * 20 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      getImageData(_x, _y, w, h) {
        return this.createImageData(w, h);
      },
    };
    for (const name of "fillRect strokeRect roundRect quadraticCurveTo bezierCurveTo ellipse clearRect beginPath moveTo lineTo closePath stroke fill arc save restore translate rotate scale putImageData drawImage".split(
      " ",
    ))
      context[name] = () => {};
    return { getContext: () => context, width: 0, height: 0 };
  },
};

export const THREE = await import("three");

const LAYERS = [
  "transit",
  "crossings",
  "zones",
  "rail",
  "calming",
  "scrambles",
  "buslanes",
  "restrictions",
  "contraflow",
  "driveways",
  "parks",
  "bridges",
  "coast",
  "parcels",
];
// A bundled map by its key, with every layer beside it (crossings v2 where present).
export function loadMap(key) {
  return fixtureMap(key, { layers: LAYERS });
}
export const KITSILANO = names.kitsilano;
export const SASKATOON = names.saskatoon;

// Run a material's shader hook on Three's standard shader and return the patched source.
export function patched(material, base = "standard") {
  const lib = THREE.ShaderLib[base];
  const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
  material.onBeforeCompile(shader, {});
  return shader;
}

// Every mesh (or line set) under an object.
export function meshes(object) {
  const out = [];
  object.traverse((o) => {
    if (o.isMesh || o.isLineSegments) out.push(o);
  });
  return out;
}
