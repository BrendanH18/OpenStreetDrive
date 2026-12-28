// What the page draws of a car's shapes (car-body.js): Three.js geometries, each made once and shared by every car
// that wears it. The shapes most streets need are the same whatever the map, so a worker makes them while the page
// fetches it (`carsAhead`); one it has not sent yet is made here, the same to the bit.

import { CAR } from "../sim/vehicle.js";
import { getVehicleModel } from "../sim/vehicle-models.js";
import { shareActorResources } from "./actor-resources.js";
import { carPlaces, hullSolids, rimOf, STREET_CARS, wheelRadius } from "./car-body.js";
import { makeAhead, painted } from "./paint-ahead.js";
import { driverOrder } from "./people.js";
import { makeShape, order, shapeName } from "./shape-makers.js";
import { geometryOf } from "./solid-geometry.js";

const kept = new Map();
const keep = (name, make) => {
  if (!kept.has(name)) kept.set(name, make());
  return kept.get(name);
};
const geometriesOf = (solids) => {
  const shapes = Object.fromEntries(Object.entries(solids).map(([part, solid]) => [part, geometryOf(solid)]));
  // (kept while any car wears them: actor-resources.js)
  shareActorResources(Object.values(shapes));
  return shapes;
};
// The geometries of what `maker` (shape-makers.js) makes of `args`: { part: geometry }.
function shapesOf(maker, ...args) {
  const name = shapeName(maker, args);
  return keep(name, () => geometriesOf(painted(name, () => makeShape(maker, args))));
}

// The full car: its shapes, and where the rest of it goes (carPlaces). `driver`: the driven car (finer panels, its
// own printed plate); `cabin`: seats behind clear glass; `rack`: what a street car's look has on the roof.
export function carShapes(style, spec = CAR, { driver = false, cabin = false, rack = "" } = {}) {
  const street = spec === CAR && !driver && !cabin;
  const shapes = street ? shapesOf("street", style, rack) : shapesOf("car", style, spec, { driver, cabin, rack });
  return keep(shapes, () => ({ ...shapes, ...carPlaces(style, spec) }));
}

// The bodies parked cars step down to: "near" is the full car, "shell" from about 30 m, "distant" past 110 m.
export function parkedShapes({ style, rack }, level) {
  if (level !== "near") return shapesOf("parked", style, rack, level);
  const { paint, glass, parkedTrim } = shapesOf("street", style, rack);
  return { paint, glass, trim: parkedTrim };
}

export const wheelShape = (style, rim, level = "near") =>
  shapesOf("wheel", rimOf(style, rim), wheelRadius(style), level).wheel;

export const hullShapes = ({ style, rim, rack = "" }) =>
  keep(`hull ${style} ${rim} ${rack === "box"}`, () => geometriesOf(hullSolids({ style, rim, rack })));

// Have a worker make the car to be driven (sim/vehicle-models.js) and its driver, then every street car.
export function carsAhead(modelId) {
  const { style, spec } = getVehicleModel(modelId);
  const orders = [
    order("car", style, spec, { driver: true, cabin: true, rack: "" }),
    order("wheel", rimOf(style, 0), wheelRadius(style), "near"),
    driverOrder(),
  ];
  for (const { style, rims, racks } of STREET_CARS) {
    for (const rack of racks)
      orders.push(
        order("street", style, rack),
        order("parked", style, rack, "shell"),
        order("parked", style, rack, "distant"),
      );
    for (const rim of rims)
      for (const level of ["near", "plain", "distant"]) orders.push(order("wheel", rim, wheelRadius(style), level));
  }
  makeAhead(orders.filter(({ name }) => !kept.has(name)));
}
