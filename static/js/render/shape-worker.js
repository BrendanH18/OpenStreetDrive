// Makes the shapes the page asks for (shape-makers.js), in their order, and sends each back as it is done
// (paint-ahead.js). None of that needs Three.js, a canvas or a document; scripts/import_graph.mjs holds it to that.

import { transferOf } from "../paint/pictures.js";
import { makeShape } from "./shape-makers.js";

export function send(name, make) {
  try {
    const made = make();
    postMessage({ name, made }, transferOf(made));
  } catch (error) {
    postMessage({ name, error: String(error?.message || error) });
  }
}

addEventListener("message", ({ data: orders }) => {
  for (const { name, maker, args } of orders) send(name, () => makeShape(maker, args));
});
