// Straight test streets with fresh map geometry and the source edges used by clearance checks.
import { streetMap, twoWay } from "../static/tests/straight-roads.js";

export function deadEnd({ wide = false, transform } = {}) {
  const END = 60,
    LANE = 1.6;
  const { map } = twoWay(
    { end: END, transform, extent: transform && [-100, -100, 100, 100] },
    {
      name: "Dead End",
      lane_width: 3.2,
      width: 6.4,
      lane_offsets: [LANE],
      asphalt: wide ? [-5.3, 5.3] : [-3.2, 3.2],
      parking: wide ? [2.1, 2.1] : [0, 0],
      limit: 11.2,
    },
  );
  return { map, END, LANE };
}

export function emergencyStreet() {
  return twoWay(
    { end: 400, ids: ["east", "west"] },
    { lane_width: 3.2, width: 6.4, lane_offsets: [1.6], asphalt: [-5.3, 5.3], parking: [2.1, 2.1], limit: 8.3 },
  );
}

// The car heads east on "in". A second lane can widen just its side of the street.
export function throughStreet({ end = 200, y = 0, both, east } = {}) {
  const street = {
    lane_width: 3.2,
    lane_offsets: [1.6],
    asphalt: [-5.3, 5.3],
    parking: [2.1, 2.1],
    limit: 11.1,
    ...both,
  };
  return twoWay(
    { start: -200, end, y, nodes: ["w", "c"], extent: [-220, -20, 220, 20] },
    { ...street, ...east },
    street,
  ).map;
}

export function oneWay({ length = 400, via, margin = 20, halfHeight = 50, separateLane = false, ...profile }) {
  const points = (via === undefined ? [0, length] : [0, via, length]).map((x) => [x, 0]);
  const edge = {
    from: "a",
    to: "b",
    pts: points,
    length,
    lanes: 1,
    lane_offsets: [0],
    cls: "residential",
    oneway: true,
    ...profile,
  };
  const lane = { edge: edge.id, idx: 0, pts: separateLane ? points.map((p) => p.slice()) : points };
  const map = streetMap([margin ? -margin : 0, -halfHeight, length + margin, halfHeight], [edge], [lane]);
  return { map, edge, points };
}

export function planningRoad(via, length, halfHeight) {
  return oneWay({
    id: "in",
    via,
    length,
    margin: 0,
    halfHeight,
    lane_width: 3.5,
    width: 3.5,
    asphalt: [-1.75, 1.75],
    limit: 13.9,
  });
}

export function simulationRoad(length, asphalt, parking) {
  return oneWay({ id: "road", length, margin: 10, halfHeight: 10, asphalt, parking, limit: 11.2 }).map;
}

export function clearanceStreet({ parking = true } = {}) {
  return oneWay({
    id: "street",
    lane_width: 3.2,
    limit: 11.1,
    ...(parking
      ? { name: "Curb Street", asphalt: [-1.6, 3.7], parking: [0, 2.1] }
      : { asphalt: [-1.6, 1.6], parking: [0, 0] }),
  });
}
