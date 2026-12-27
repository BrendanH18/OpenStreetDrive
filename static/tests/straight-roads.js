import { MapData } from "../js/map/mapdata.js";

export function streetMap(extent, edges, lanes) {
  const { from, to, pts } = edges[0];
  const node = (id, [x, y]) => ({ id, x, y });
  return new MapData({
    bbox: [0, 0, 1, 1],
    extent,
    nodes: [node(from, pts[0]), node(to, pts.at(-1))],
    edges,
    lanes,
    intersections: [],
    stops: [],
    buildings: [],
  });
}

export function twoWay(
  {
    start = 0,
    end,
    y = 0,
    nodes = ["a", "b"],
    ids = ["in", "out"],
    extent = [-20, -40, end + 20, 40],
    transform = (p) => p,
  },
  forward,
  reverse = forward,
) {
  const lanes = [];
  function arm(id, from, to, x0, x1, profile) {
    const line = (at) => [transform([x0, at]), transform([x1, at])];
    for (const [idx, offset] of profile.lane_offsets.entries()) {
      lanes.push({ edge: id, idx, pts: line(x0 < x1 ? y - offset : y + offset) });
    }
    return {
      id,
      from,
      to,
      pts: line(y),
      length: end - start,
      lanes: profile.lane_offsets.length,
      cls: "residential",
      oneway: false,
      ...profile,
    };
  }
  const east = arm(ids[0], nodes[0], nodes[1], start, end, forward);
  const west = arm(ids[1], nodes[1], nodes[0], end, start, reverse);
  return { map: streetMap(extent, [east, west], lanes), east, west };
}

export function parkingStreet({ end = 220, limit = 11.2, name = "Test Street", cls = "residential" } = {}) {
  const LANE = 1.75,
    KERB = 5.9;
  const { map } = twoWay(
    { end },
    {
      name,
      cls,
      lane_width: 3.5,
      width: 11.8,
      lane_offsets: [LANE],
      asphalt: [-KERB, KERB],
      parking: [2.4, 2.4],
      limit,
    },
  );
  return { MAP: map, LANE, KERB, PARKED_Y: -(KERB - 1.25) };
}
