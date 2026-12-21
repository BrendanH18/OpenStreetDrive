// Bakes a map's lawn field away from the page's thread (render/lawn.js, lawnFieldLater, starts it): the plan's
// typed arrays come in and the field goes back. It loads only the bake (map/lawn-field.js), which needs no
// Three.js, no map and no document; scripts/import_graph.mjs holds it to that.

import { bakeLawnField } from "../map/lawn-field.js";

addEventListener("message", ({ data }) => {
  try {
    const field = bakeLawnField(data);
    postMessage({ field }, [field.data.buffer]);
  } catch (error) {
    postMessage({ error: String(error?.message || error) });
  }
});
