// Red-only signs do not remove turns from routes: the same turn is legal on green.
import { restrictionActive } from "./turn-restrictions.js";

export function redTurnSigns(world) {
  return world.redTurnSigns ? world.map.redTurns : [];
}
export function redTurnBanned(world, from, to) {
  return (
    world.redTurnSigns &&
    redTurnSigns(world).some((r) => r.from === from && r.to.includes(to) && restrictionActive(r, world.clock))
  );
}

// A route may visit the same approach twice. Its control identifies this visit and the
// whole movement, including straight links before the turn.
export function routeRedTurnEdges(world, control) {
  const route = world.route;
  if (!control || !Array.isArray(route?.edges)) return [];
  const { edges } = route;
  if (control.edgeIndex != null && control.exitIndex != null)
    return edges.slice(control.edgeIndex, control.exitIndex + 1);
  // Older controls only identify the approach and stop line.
  const i =
    Number.isFinite(control.sRoute) && route.edgeEndingAfter
      ? route.edgeEndingAfter(control.sRoute - 1e-6, (id) => id === control.edge)
      : edges.indexOf(control.edge);
  if (i < 0 || i + 1 >= edges.length) return [];
  const inter = world.map?.intersections?.get(control.control?.id);
  const at = inter ? world.map.turnThrough(edges, i, world.map.junctionNodes(inter)).at : i + 1;
  return edges.slice(i, at + 1);
}

export function routeRedTurnBanned(world, control) {
  if (!world.redTurnSigns || !world.map.redTurns.length) return false;
  const edges = routeRedTurnEdges(world, control);
  return edges.some((id, i) => i > 0 && redTurnBanned(world, edges[i - 1], id));
}

// At entry there may be no navigation. Follow only links that turnThrough would
// cross inside this junction, testing each actual pair before taking it.
export function reachableRedTurnEdges(map, from, allowed) {
  const inter = map.intersections?.get(map.edges.get(from).control?.id);
  const nodes = inter && map.junctionNodes(inter);
  const reached = new Set();
  const paths = [[from]];
  for (const path of paths) {
    const last = map.edges.get(path.at(-1));
    for (const id of map.out.get(last.to) || []) {
      if (id === from || reached.has(id) || (allowed && !allowed(last.id, id))) continue;
      const next = [...path, id];
      if (path.length > 1 && map.turnThrough(next, 0, nodes).at !== path.length) continue;
      reached.add(id);
      if (nodes?.has(map.edges.get(id).to)) paths.push(next);
    }
  }
  return reached;
}

export function redTurnExits(world, from) {
  if (!redTurnSigns(world).length) return [];
  const open = reachableRedTurnEdges(world.map, from, (a, b) => !redTurnBanned(world, a, b));
  return [...reachableRedTurnEdges(world.map, from)].filter((id) => !open.has(id));
}
