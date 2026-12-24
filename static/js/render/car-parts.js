// What a part of a car carries for its material (car-finish.js): its colour, how open each spot is to the sky and
// what it is made of. Numbers only, so that a worker can finish the parts it builds.
import { lightOf } from "./hex-light.js";

// The second number of a part's `uv`: matte plastic and rubber, a glossy black panel or lens, a painted alloy, bright metal.
export const FINISH = Object.freeze({ matte: 0, satin: 0.25, gloss: 0.5, alloy: 0.72, metal: 1 });

// A street car's glass has its cabin in millimetres instead, two numbers to each: the belt and roof, and the two
// seat rows.
export const packCabin = (a, b) => Math.round(a * 1000 + 1000) * 8192 + Math.round(b * 1000 + 1000);

// The colour and `uv` of `count` vertices. `shade`: how open they all are, or null for what `shades` (their `uv`
// so far, where that holds shading) says of each.
export function partNumbers(count, [red, green, blue], finish, shade, shades) {
  const color = new Float32Array(count * 3),
    uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    color[i * 3] = red;
    color[i * 3 + 1] = green;
    color[i * 3 + 2] = blue;
    uv[i * 2] = shade ?? (shades ? shades[i * 2] : 1);
    uv[i * 2 + 1] = finish;
  }
  return { color, uv };
}

// Give a solid (solid.js) its colour (a hex colour, or its light), its shading and its finish.
export function finishedSolid(solid, color, finish = FINISH.matte, shade = null) {
  const { attributes } = solid;
  Object.assign(
    attributes,
    partNumbers(
      solid.count,
      Array.isArray(color) ? color : lightOf(color),
      finish,
      shade,
      solid.shaded ? attributes.uv : null,
    ),
  );
  return solid;
}
