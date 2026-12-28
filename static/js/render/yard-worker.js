// Plans a street's yards away from the page's thread (render/yards-ahead.js): the longest arithmetic of a load, and
// all of it numbers. The page sends the map as soon as it has it, then what the yards keep clear of once the
// buildings are drawn, and gets back where the parking lots cross the curbs (the roads wait for that), the front
// yards, and the side and back yards, each as soon as it is done. It loads no Three.js, for a worker has no import
// map; scripts/import_graph.mjs holds it to that.
import { MapData } from "../map/mapdata.js";
import { atOnce } from "../slices.js";
import { YardWork, buffersOf } from "./yard-pack.js";

let work = null;

addEventListener("message", ({ data }) => {
  try {
    if (data.pack) {
      work = new YardWork(new MapData(data.pack));
      atOnce(work.planner.prepareMap());
      return;
    }
    work.setInputs(data.inputs);
    const front = atOnce(work.front((entrances) => postMessage({ part: "entrances", plan: entrances })));
    postMessage({ part: "front", plan: front }, buffersOf(front));
    const back = atOnce(work.back());
    postMessage({ part: "back", plan: back }, buffersOf(back));
  } catch (error) {
    postMessage({ error: String(error?.message || error) });
  }
  work = null;
});
