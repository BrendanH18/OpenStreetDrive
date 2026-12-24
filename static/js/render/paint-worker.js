// Paints every picture of paint/pictures.js PAINTERS away from the page's thread, in their order, as soon as it
// has loaded, and sends each back as it is done (render/paint-ahead.js). It waits for no word from the page, which
// could reach it only once the page's thread is free. Then it makes the shapes the page has asked for meanwhile, as
// shape-worker.js does.

import { PAINTERS } from "../paint/pictures.js";
import { send } from "./shape-worker.js";

for (const [name, paint] of Object.entries(PAINTERS)) send(name, paint);
