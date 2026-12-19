// The cars parked around a traffic driver, with where each stands along the driver's path. Every driver
// looks for parked cars that stick out into its way 60 times a second, and they hardly ever move: each is
// measured once, and again only when the path, the car or the set of parked cars changes.

import { featureObstacle } from "./features/index.js";
import { CAR } from "./vehicle.js";

// Cars this much further away than asked for are kept too, so that the same list does until the driver has
// moved that far.
const SLACK_M = 12;
const STILL_NEAR2 = (SLACK_M - 0.01) ** 2;

// `s` and `lateral`: where the car's rear axle is along the path and to the right of it, as projectPoint has
// it; `width`: how wide it is; `cx`, `cy`: its centre; `kind`: its registered feature's obstacle record, or null.
function measure(index, beside) {
  const { car } = beside;
  beside.x = car.x;
  beside.y = car.y;
  beside.psi = car.psi;
  beside.spec = car.spec;
  beside.width = (car.spec || CAR).width;
  [beside.cx, beside.cy] = car.center;
  index.find(car.x, car.y);
  beside.s = index.s;
  beside.lateral = index.lateral;
}

// The parked cars within `r` metres of (x, y), and some further away, in the order ParkedCars.near gives
// them. `index`: the path's PolylineIndex (map/polyline-index.js), which keeps the list.
export function parkedBeside(index, parked, x, y, r) {
  let kept = index.beside;
  if (
    !kept ||
    kept.grid !== parked.grid ||
    kept.revision !== parked.revision ||
    kept.r !== r ||
    !((x - kept.x) * (x - kept.x) + (y - kept.y) * (y - kept.y) < STILL_NEAR2)
  ) {
    const cars = parked.near(x, y, r + SLACK_M).map((car) => {
      const beside = {
        car,
        kind: featureObstacle(car),
        x: 0,
        y: 0,
        psi: 0,
        spec: null,
        width: 0,
        cx: 0,
        cy: 0,
        s: 0,
        lateral: 0,
      };
      measure(index, beside);
      return beside;
    });
    kept = index.beside = { grid: parked.grid, revision: parked.revision, r, x, y, cars };
    return cars;
  }
  for (const beside of kept.cars) {
    const { car } = beside;
    if (car.x !== beside.x || car.y !== beside.y || car.psi !== beside.psi || car.spec !== beside.spec)
      measure(index, beside);
  }
  return kept.cars;
}
