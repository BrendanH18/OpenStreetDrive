// The ground past a map's edge: where the streets that run on past it lie, and what of it is water. The scenery out
// there (surroundings.js), the houses along those streets (buildings.js) and the yards (yard-plan.js) all ask. It
// loads no Three.js, so a worker can ask too (yard-worker.js).
import { seaBodies, waterBodies, waterFinder, waterMask } from "../map/waters.js";
import { harbourGround } from "../map/waterfront.js";
import { streetFringe } from "./street-fronts.js";

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const KITS = { lat: 49.265, lon: -123.16 };
const M_PER_DEG_LAT = 110574,
  M_PER_DEG_LON = 111320;

// A frame converter from a map's own coordinates to the Kitsilano frame and back.
export function frames(origin) {
  const o = Number.isFinite(origin?.lat) && Number.isFinite(origin?.lon) ? origin : KITS;
  const kxMap = M_PER_DEG_LON * Math.cos((o.lat * Math.PI) / 180),
    kxK = M_PER_DEG_LON * Math.cos((KITS.lat * Math.PI) / 180);
  return {
    toK: (x, y) => [(o.lon + x / kxMap - KITS.lon) * kxK, (o.lat + y / M_PER_DEG_LAT - KITS.lat) * M_PER_DEG_LAT],
    fromK: (x, y) => [(KITS.lon + x / kxK - o.lon) * kxMap, (KITS.lat + y / M_PER_DEG_LAT - o.lat) * M_PER_DEG_LAT],
  };
}

// Is the map in Vancouver (within 12 km of Kitsilano)?
export function inVancouver(origin) {
  if (!Number.isFinite(origin?.lat) || !Number.isFinite(origin?.lon)) return false;
  const [x, y] = frames(origin).fromK(0, 0);
  return Math.hypot(x, y) < 12000;
}

// Land or water? The south shore of English Bay runs along Kitsilano out to Kits Point, False
// Creek cuts east from there, downtown sits between it and Burrard Inlet, Stanley Park caps the
// peninsula, and the North Shore rises across the inlet.
export function isWater(x, y) {
  if (y > 5250 + 150 * Math.sin(x / 900)) return false; // the North Shore
  if (((x - 1450) / 1400) ** 2 + ((y - 4050) / 900) ** 2 < 1) return false; // Stanley Park
  const kits = 1000 + 55 * Math.sin(x / 380) + 320 * smooth(300, 1150, x);
  if (x < 1250) return y > kits;
  if (x < 1600) return y > 1340; // off Vanier Park
  if (x < 4150) {
    if (y > 960 + 40 * Math.sin(x / 300) && y < 1290 + 30 * Math.sin(x / 350)) return true; // False Creek
    return y > 2750 + 120 * Math.sin(x / 700); // Burrard Inlet
  }
  return y > 2900;
}
// The rendered land and the gap around streets continuing outside the building
// extract are shared with the generator for houses on those streets.
const outskirts = new WeakMap();
export function outskirtsOf(map) {
  if (!outskirts.has(map)) {
    const vancouver = inVancouver(map.pack?.origin);
    const { toK } = frames(map.pack?.origin);
    const mapped = waterFinder(waterBodies(map));
    // (outside Vancouver, the sea from the coast layer and the quays and wharves along it: harbour.js)
    const sea = vancouver ? () => false : waterMask(seaBodies(map), 4);
    const harbour = harbourGround(map);
    const inK = (x, y) => {
      const at = toK(x, y);
      return isWater(at[0], at[1]);
    };
    const water = (x, y) => (vancouver && inK(x, y)) || mapped(x, y) || sea(x, y) || harbour(x, y);
    outskirts.set(map, { ...streetFringe(map), water });
  }
  return outskirts.get(map);
}
