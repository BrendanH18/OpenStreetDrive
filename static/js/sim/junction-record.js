// The junction a car has just entered, as auditOncoming() judges it: its approach heading and, on a
// route, the heading of the street it turns into (null without one).
export function junctionRecord(world, { centre, nodes, approaches, edge, rc }, extra = () => ({})) {
  const exit = Number.isFinite(rc?.sJunction)
    ? world.route.headingAt(Math.min(world.route.length, rc.sJunction + 15))
    : null;
  const approach = rc ? world.route.headingAt(rc.sRoute) : world.map.headingIn(edge.id);
  return {
    centre,
    nodes,
    approaches,
    edge: edge.id,
    facing: approach + Math.PI,
    exit,
    counted: false,
    ...extra({ approach, exit }),
  };
}
