// The display transform: scene light to screen colour, one curve for every quality preset. High and
// Ultra apply it in the display pass (post.js); Low has no such pass, so each material applies it as it
// draws, through Three's CustomToneMapping, which this module fills in.
//
// Mid-greys and highlights sit where the film curve the game used before put them. The dark end differs:
// that curve and the contrast step after it took anything under about 1% grey to pure black, which is
// where most of a street lies after sunset. This one leaves black in a straight line, so a surface twice
// as bright always looks brighter.
//
// Hue: bending each channel alone washes a bright red out to amber and turns a strong blue purple, and
// bending them together keeps the hue but leaves a lamp a flat coloured patch. KEEP_HUE mixes the two.

import * as THREE from "three";

// y = x (A x + TOE) / (x (A x + KNEE) + 1), at most 1. TOE is the slope at black. A and KNEE are solved so
// that mid-grey, 0.18, shows as 0.2 and white, 1, as 0.78, with the rest of the range left to highlights.
export const TONE = Object.freeze({ A: 5.73, TOE: 0.55, KNEE: 1.322, KEEP_HUE: 0.55 });
const BRIGHTEST = 1000; // (a half-float overflow would divide infinity by infinity)

const curve = (x) => (x * (TONE.A * x + TONE.TOE)) / (x * (TONE.A * x + TONE.KNEE) + 1);

// The transform on linear [r, g, b], as the shader does it: linear display colour, 0 to 1.
export function toneMap(rgb, exposure = 1) {
  const c = rgb.map((v) => Math.min(BRIGHTEST, Math.max(0, v * exposure)));
  const peak = Math.max(...c);
  const kept = curve(peak) / Math.max(peak, 1e-6);
  return c.map((v) => curve(v) + (v * kept - curve(v)) * TONE.KEEP_HUE);
}

const f = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));
export const TONE_GLSL = `vec3 CustomToneMapping( vec3 color ) {
	color = clamp( color * toneMappingExposure, 0.0, ${f(BRIGHTEST)} );
	vec4 x = vec4( color, max( color.r, max( color.g, color.b ) ) );
	vec4 y = x * ( ${f(TONE.A)} * x + ${f(TONE.TOE)} ) / ( x * ( ${f(TONE.A)} * x + ${f(TONE.KNEE)} ) + 1.0 );
	return mix( y.rgb, color * ( y.a / max( x.a, 1e-6 ) ), ${f(TONE.KEEP_HUE)} );
}`;

const EMPTY = "vec3 CustomToneMapping( vec3 color ) { return color; }";
function patchTone() {
  const chunks = THREE.ShaderChunk;
  if (chunks.tonemapping_pars_fragment.includes(TONE_GLSL)) return true;
  if (!chunks.tonemapping_pars_fragment.includes(EMPTY)) {
    console.warn("tone: Three's tone mapping chunk changed; using its film curve");
    return false;
  }
  chunks.tonemapping_pars_fragment = chunks.tonemapping_pars_fragment.replace(EMPTY, TONE_GLSL);
  return true;
}
export const TONE_PATCHED = patchTone();
// What the renderer and the display pass use: this curve, or Three's own where it could not be put in.
export const TONE_MAPPING = TONE_PATCHED ? THREE.CustomToneMapping : THREE.ACESFilmicToneMapping;
export const TONE_FUNCTION = TONE_PATCHED ? "CustomToneMapping" : "ACESFilmicToneMapping";
