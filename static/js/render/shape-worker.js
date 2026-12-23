// Makes the shapes the page asks for (shape-makers.js), in their order, and sends each back as it is done
// (paint-ahead.js). None of that needs Three.js, a canvas or a document; scripts/import_graph.mjs holds it to that.

import { transferOf } from "../paint/pictures.js";
import { MAKERS } from "./shape-makers.js";

export function send(name, make) {
  try {
    const made = make();
    postMessage({ name, made }, transferOf(made));
  } catch (error) {
    postMessage({ name, error: String(error?.message || error) });
  }
}

// A message can select only a registered maker. Inherited names such as "constructor" are absent.
const makers = new Map(Object.entries(MAKERS));
addEventListener("message", ({ data: orders }) => {
  for (const { name, maker, args } of orders) {
    const make = makers.get(maker);
    if (make) send(name, () => make(...args));
    else postMessage({ name, error: "Unknown shape maker." });
  }
});
