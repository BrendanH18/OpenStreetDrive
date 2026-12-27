import { twinOf } from "../../../map/mapdata.js";
import { CAR } from "../../../sim/vehicle.js";
import { legalStretches, straight as straightKerb } from "../../../sim/parallel-park.js";
import { curbOffset } from "../../../sim/roadside.js";
import { parkCar } from "./kit.js";

// A legal, straight parking row with room for the lesson before the next stop line.
export function parkingBlocks(map, lo, hi, goal, accept) {
  return [...map.edges.values()].filter(
    (e) =>
      e.parking?.[1] &&
      !e.ring &&
      !e.oneway &&
      e.lanes === 1 &&
      accept(e) &&
      !map.zoneSpans.get(e.id)?.length &&
      goal <= (e.control?.s_line ?? e.length) - 4 &&
      legalStretches(map, e).some(([a, b]) => a <= lo && b >= hi) &&
      straightKerb(e, lo - 2, hi + 2),
  );
}

// The parker and the ball use the first suitable residential block on the named street.
export function residentialSites(find) {
  const cache = new WeakMap();
  return (map, street = null) => {
    if (!cache.has(map)) {
      const residential = (e) => e.cls === "residential" && !map.calmingSpans?.get?.(e.id)?.length;
      cache.set(map, find(map, residential));
    }
    const sites = cache.get(map);
    const on = sites.filter((s) => s.name === street);
    return on.length ? on : sites;
  };
}

// Work outwards from the opening, then place cars in street order to keep seeded colours stable.
export function rowRears(lo, hi, gapStart, gapEnd, spacing) {
  const rears = [];
  const step = CAR.length + spacing;
  for (let rear = gapEnd; rear + CAR.length <= hi; rear += step) rears.push(rear);
  for (let rear = gapStart - CAR.length; rear >= lo; rear -= step) rears.push(rear);
  return rears.sort((a, b) => a - b);
}

export function parkBothSides(world, e, random, rears, { at, row, spacing, jitter }) {
  const lat = curbOffset(e, CAR);
  const colors = [0x8d9299, 0x2b3a55, 0xeeeeea, 0x1a1c20, 0x6b7f5e, 0x9b1e1e, 0xc4c8cc];
  let n = 0;
  const park = (side, s, l) => parkCar(world, side, s, l, ++n, colors[Math.floor(random() * colors.length)], n % 6);
  for (const rear of rears) park(e, rear + CAR.rearOverhang, lat);
  // The far kerb is the right side of the reverse edge.
  const twin = twinOf(world.map, e);
  if (twin?.parking?.[1] > 0) {
    const tl = curbOffset(twin, CAR);
    const mid = twin.cum.at(-1) - at;
    for (let r = mid - row[1]; r + CAR.length <= mid + row[0]; r += CAR.length + spacing + random() * jitter)
      park(twin, r + CAR.rearOverhang, tl);
  }
  return lat;
}
