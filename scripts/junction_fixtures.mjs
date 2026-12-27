// Small street packs and routes for the junction checks. Each call builds a fresh pack.
import { cumulative, dist, joinLanes, pointAt } from "../static/js/map/mapdata.js";

const cardinal = { w: 180, e: 0, n: 90, s: -90 };
export const names = { w: "West Street", e: "West Street", n: "North Street", s: "North Street" };
export const groups = { w: "A", e: "A", n: "B", s: "B" };

export function right(a, b) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    d = Math.hypot(dx, dy);
  return [dy / d, -dx / d];
}

// Each named link is [from, to, optional road overrides], with one lane on its centreline.
export function singleLanePack({ nodes, links, road, ...bounds }) {
  const edges = Object.entries(links).map(([id, [from, to, overrides]]) => {
    const pts = [nodes[from].slice(), nodes[to].slice()];
    return {
      id,
      from,
      to,
      pts,
      length: dist(...pts),
      lanes: 1,
      lane_offsets: [0],
      parking: [0, 0],
      cls: "residential",
      ...road,
      ...overrides,
    };
  });
  return {
    ...bounds,
    nodes: Object.entries(nodes).map(([id, [x, y]]) => ({ id, x, y })),
    edges,
    lanes: edges.map(({ id, pts }) => ({ edge: id, idx: 0, pts })),
    intersections: [],
    stops: [],
    buildings: [],
  };
}

// The lead audit uses a residential tee. The box check needs a one-way crossing from the north.
export function emergencyJunction({ wideCrossing = false } = {}) {
  const nodes = { a: [0, 0], b: [120, 0], c: [200, 0], d: [120, -100] };
  const links = { street: ["a", "b"], exit: ["b", "c"] };
  const road = { lane_width: 3.5, asphalt: [-5, 5], limit: 13.9 };
  if (wideCrossing) {
    nodes.e = [120, 100];
    road.oneway = true;
    road.asphalt = [-1.75, 1.75];
    const cross = { cls: "secondary", asphalt: [-5.3, 5.3] };
    links.south = ["b", "d", cross];
    links.north = ["e", "b", cross];
  } else links.right = ["b", "d"];
  const pack = singleLanePack({ extent: [-10, -110, 210, wideCrossing ? 110 : 10], nodes, links, road });
  const route = { id: "straight", polyline: [nodes.a, nodes.c], edges: ["street", "exit"], turns: [] };
  return { pack, route };
}

// Keep node order and add both directions of each arm, inbound first.
function packFromEnds(length, ends, edgeOptions) {
  const edges = [],
    lanes = [];
  for (const arm of Object.keys(ends)) {
    if (arm === "c") continue;
    for (const [id, from, to] of [
      [`${arm}_in`, arm, "c"],
      [`${arm}_out`, "c", arm],
    ]) {
      const pts = [ends[from], ends[to]],
        [rx, ry] = right(...pts);
      const { lane_offsets: offsets = [1.6], ...options } = edgeOptions(arm, id, to === "c");
      edges.push({
        id,
        from,
        to,
        pts,
        length,
        lanes: offsets.length,
        lane_width: 3.2,
        lane_offsets: offsets,
        asphalt: [-3.2, 3.2],
        parking: [0, 0],
        cls: "residential",
        limit: 11.1,
        oneway: false,
        name: names[arm] || "North Street",
        ...options,
      });
      offsets.forEach((d, idx) => lanes.push({ edge: id, idx, pts: pts.map(([x, y]) => [x + rx * d, y + ry * d]) }));
    }
  }
  return {
    bbox: [0, 0, 1, 1],
    extent: [-length - 20, -length - 20, length + 20, length + 20],
    edges,
    lanes,
    nodes: Object.entries(ends).map(([id, [x, y]]) => ({ id, x, y })),
    intersections: [],
    stops: [],
    buildings: [],
  };
}

// Arm angles in degrees counter-clockwise from east.
export function junctionPack(length, edgeOptions, arms = cardinal) {
  const ends = { c: [0, 0] };
  for (const [arm, deg] of Object.entries(arms))
    ends[arm] = [length * Math.cos((deg * Math.PI) / 180), length * Math.sin((deg * Math.PI) / 180)].map(
      (v) => Math.round(v * 1e6) / 1e6,
    );
  return packFromEnds(length, ends, edgeOptions);
}

export function stopPack(length, line, { stops = [], allWay = false, cls = {}, asphalt = {}, arms } = {}) {
  const pack = junctionPack(
    length,
    (arm, id) => ({ cls: cls[arm] || "residential", asphalt: asphalt[id] || [-3.2, 3.2] }),
    arms,
  );
  for (const edge of pack.edges) {
    if (edge.to !== "c" || (!allWay && !stops.includes(edge.from))) continue;
    const id = `stop_${edge.from}`;
    edge.control = { type: "stop", id, s_line: line, all_way: allWay };
    pack.stops.push({ id, edge: edge.id, s_line: line, all_way: allWay, junction: "c" });
  }
  return pack;
}

export function parkingPack(length, { offsets = [1.6], parking = 2.1, limit = 11.1 } = {}) {
  const outer = offsets.length * 3.2 + parking;
  return junctionPack(length, (arm) => ({
    lane_offsets: offsets,
    asphalt: [-outer, outer],
    parking: [parking, parking],
    cls: arm === "w" || arm === "e" ? "secondary" : "residential",
    limit,
  }));
}

export function uncontrolledPack(length, line) {
  return junctionPack(length, (arm, _id, inbound) => {
    const major = arm === "w" || arm === "e";
    const options = { cls: major ? "secondary" : "residential", limit: 13.9 };
    if (inbound) options.control = { type: "uncontrolled", id: "j", s_line: line, rule: major ? "major" : "minor" };
    return options;
  });
}

function addSignal(pack, line, headings) {
  const approaches = [];
  for (const edge of pack.edges) {
    if (edge.to !== "c") continue;
    const group = groups[edge.from];
    edge.control = { type: "signal", id: "sig", s_line: line, group };
    const approach = { edge: edge.id, group, s_line: line };
    if (headings) {
      const deg = headings[edge.from];
      approach.heading_deg = deg > 0 ? deg - 180 : deg + 180;
    }
    approaches.push(approach);
  }
  pack.intersections.push({ id: "sig", x: 0, y: 0, offset_s: 0, vertices: ["c"], approaches });
  return pack;
}

export function signalPack(length, line, { arms = cardinal, westLanes = 1, headings = false } = {}) {
  const pack = junctionPack(
    length,
    (arm, id) => ({
      cls: "secondary",
      limit: 13.9,
      name: names[arm],
      lane_offsets: id === "w_in" && westLanes === 2 ? [-1.6, 1.6] : [1.6],
    }),
    arms,
  );
  return addSignal(pack, line, headings && arms);
}

// The amber and fresh-green checks use grid order and a different street name on each arm.
export function signalGrid(length, line) {
  const ends = { w: [-length, 0], c: [0, 0], e: [length, 0], n: [0, length], s: [0, -length] };
  const pack = packFromEnds(length, ends, (arm) => ({ cls: "secondary", limit: 13.9, name: `${arm} Street` }));
  return addSignal(pack, line);
}

export function resample(pts) {
  const cum = cumulative(pts),
    out = [];
  for (let s = 0; s < cum.at(-1); s += 1) out.push(pointAt(pts, cum, s));
  out.push(pts.at(-1));
  return out;
}

function westRoute(map, exit, from, turns) {
  return {
    id: `to_${exit}`,
    polyline: resample(joinLanes(map.lane("w_in", from).pts, map.lane(exit, 0).pts)),
    edges: ["w_in", exit],
    turns,
    start_s: 0,
    goal_s: 120,
  };
}

export function westRoutes(map, length) {
  return (exit) => {
    const turns = exit === "e_out" ? [] : [{ at_m: length, dir: exit === "n_out" ? "left" : "right" }];
    return westRoute(map, exit, 0, turns);
  };
}

export function signalRoutes(map, length, lane = 0) {
  return (exit, dir, from = lane) => {
    const turns = dir ? [{ at_m: length, dir, street: names[exit[0]] }] : [];
    return westRoute(map, exit, from, turns);
  };
}
