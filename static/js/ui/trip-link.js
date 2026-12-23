// A planned trip as an address carries it, for a drive that has to be opened first: in another neighbourhood,
// or in this one from somewhere else. `trip=x,y,heading,x,y` is where the car starts, which way it faces (in
// degrees) and where it goes, in the map's metres. Explore (ui/explorer.js) writes it and main.js reads it.

const LIMIT_M = 20000;

export function tripText(from, to) {
  const heading = Math.round((from.heading * 180) / Math.PI);
  return [from.x, from.y, heading, to[0], to[1]].map((value) => String(Math.round(value * 10) / 10)).join(",");
}

export function plannedTrip(params) {
  const text = params.get("trip");
  if (!text) return null;
  const values = text.split(",").map((value) => (value.trim() ? Number(value) : Number.NaN));
  if (values.length !== 5 || !values.every((value) => Number.isFinite(value) && Math.abs(value) <= LIMIT_M))
    return null;
  const [x, y, degrees, tx, ty] = values;
  return { from: { x, y, heading: (degrees * Math.PI) / 180 }, to: [tx, ty] };
}

// The route picked for a trip goes beside its address, in this tab's storage: asked again once the street is
// built, the router often has other alternatives. An address opened anywhere else takes the best route.
// `under` is what the route holds for, as the street's page puts it: the first to read it says what that was.
const ROUTE_KEY = "jev-fsd-trip-route-v1";

export function keepRoute(trip, route, storage) {
  try {
    (storage ?? globalThis.sessionStorage)?.setItem(ROUTE_KEY, JSON.stringify({ trip, route }));
  } catch {
    // (no storage, or no room in it)
  }
}

export function keptRoute(trip, under, storage) {
  try {
    const items = storage ?? globalThis.sessionStorage;
    const kept = JSON.parse(items?.getItem(ROUTE_KEY) || "null");
    if (kept?.trip !== trip || (kept.under ?? under) !== under) return null;
    if (kept.under === undefined) items.setItem(ROUTE_KEY, JSON.stringify({ ...kept, under }));
    return kept.route ?? null;
  } catch {
    return null;
  }
}

// Puts the car at the start of a trip, in the nearest lane going its way and clear of the junction ahead.
// Called before any traffic is placed. False, and nothing moved, where the map has no such street.
export function startAt(world, map, { from }) {
  const near = map.nearestLane(from.x, from.y, from.heading, 60);
  if (!near) return false;
  world.placeOnLane(near.lane, Math.max(Math.min(6, near.lane.length / 2), Math.min(near.s, near.lane.length - 12)));
  return true;
}

// Where a trip from a corner begins: a little way along the street that leaves it most nearly toward `to`
// (the widest, when there is nowhere to go yet). From any other point: the nearest lane.
export function startSpot(map, place, to = null) {
  const [x, y] = place.point;
  const out = (map.out?.get(place.id) ?? []).map((id) => map.edges.get(id)).filter((edge) => edge?.length > 24);
  const toward = to && Math.atan2(to[1] - y, to[0] - x);
  let best = null;
  for (const edge of out) {
    const lane = map.lane(edge.id, edge.lanes - 1);
    if (!lane) continue;
    const s = Math.min(16, lane.length / 2);
    const at = along(lane, s);
    const off =
      toward === null
        ? -edge.width
        : Math.abs(Math.atan2(Math.sin(at.heading - toward), Math.cos(at.heading - toward)));
    if (!best || off < best.off) best = { off, x: at.x, y: at.y, heading: at.heading };
  }
  if (best) return { x: best.x, y: best.y, heading: best.heading };
  const near = map.nearestLane(x, y, null, 80);
  return near ? { x: near.point[0], y: near.point[1], heading: near.heading } : null;
}

function along(lane, s) {
  let i = 1;
  while (i < lane.cum.length - 1 && lane.cum[i] < s) i++;
  const [a, b] = [lane.pts[i - 1], lane.pts[i]];
  const t = Math.max(0, Math.min(1, (s - lane.cum[i - 1]) / Math.max(1e-6, lane.cum[i] - lane.cum[i - 1])));
  return {
    x: a[0] + (b[0] - a[0]) * t,
    y: a[1] + (b[1] - a[1]) * t,
    heading: Math.atan2(b[1] - a[1], b[0] - a[0]),
  };
}
