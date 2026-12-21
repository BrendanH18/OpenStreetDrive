// Paints every picture of paint/pictures.js PAINTERS away from the page's thread, in their order, as soon as it
// has loaded, and sends each back as it is done (render/paint-ahead.js). It waits for no word from the page, which
// could reach it only once the page's thread is free. It loads only paint/, which needs no Three.js, no canvas and
// no document; scripts/import_graph.mjs holds it to that.

import { PAINTERS, transferOf } from "../paint/pictures.js";

for (const [name, paint] of Object.entries(PAINTERS)) {
  try {
    const pixels = paint();
    postMessage({ name, pixels }, transferOf(pixels));
  } catch (error) {
    postMessage({ name, error: String(error?.message || error) });
  }
}
