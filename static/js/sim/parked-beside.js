// The cars parked around a traffic driver, with where each stands along the driver's path. Every driver
// looks for parked cars that stick out into its way 60 times a second, and they hardly ever move: each is
// measured once, and again only when the path, the car or the set of parked cars changes.

import { CAR } from "./vehicle.js";

export const LOOK_M = 60; // how far around a driver looks for them (and ahead for anything, sim/npc.js)
// Those standing further than this to either side of a path (their rear axles), none long or wider than WIDEST_M,
// are in the way of nobody who keeps to its lane there: closeBeside leaves them out.
export const CLOSE_M = 4;
export const WIDEST_M = 2.6;
// Cars this much further away than asked for are kept too, so that the same list does until the driver has
// moved that far.
const SLACK_M = 12;
const STILL_NEAR2 = (SLACK_M - 0.01) ** 2;

// A parked car beside a path. `s` and `lateral`: where its rear axle is along the path and to the right of it, as
// projectPoint has it; `width`: how wide it is; `cx`, `cy`: its middle, and `midS`, `midLateral`, `midHeading`: where
// that is, and which way the path goes there, once middleBeside has been asked; `kind`: its registered feature's
// obstacle record, or null, once traffic has asked for it (it is not looked up here: that would load the registry).
class Beside {
  constructor(car) {
    this.car = car;
    this.kind = undefined;
    this.x = this.y = this.psi = NaN;
    this.spec = null;
    this.width = this.cx = this.cy = NaN;
    this.s = this.lateral = NaN;
    this.midS = this.midLateral = this.midHeading = NaN;
  }

  measure(index) {
    const { car } = this;
    this.x = car.x;
    this.y = car.y;
    this.psi = car.psi;
    this.spec = car.spec;
    this.width = (car.spec || CAR).width;
    [this.cx, this.cy] = car.center;
    index.find(car.x, car.y);
    this.s = index.s;
    this.lateral = index.lateral;
    this.midS = NaN;
  }
}

// `beside`, with where its middle is along the path of `index` worked out.
export function middleBeside(index, beside) {
  if (Number.isNaN(beside.midS)) {
    index.find(beside.cx, beside.cy);
    beside.midS = index.s;
    beside.midLateral = index.lateral;
    beside.midHeading = index.headings[index.at];
  }
  return beside;
}

// The parked cars within `r` metres of (x, y), and some further away, in the order ParkedCars.near gives
// them. `index`: the path's PolylineIndex (map/polyline-index.js), which keeps the list. `still`: no parked car
// has been moved but through ParkedCars.move, so none needs a look.
export function parkedBeside(index, parked, x, y, r = LOOK_M, still = false) {
  let kept = index.beside;
  if (
    !kept ||
    kept.grid !== parked.grid ||
    kept.revision !== parked.revision ||
    kept.r !== r ||
    !((x - kept.x) * (x - kept.x) + (y - kept.y) * (y - kept.y) < STILL_NEAR2)
  ) {
    const cars = parked.near(x, y, r + SLACK_M).map((car) => {
      const beside = new Beside(car);
      beside.measure(index);
      return beside;
    });
    kept = index.beside = { grid: parked.grid, revision: parked.revision, r, x, y, cars, close: null };
    return cars;
  }
  const { cars } = kept;
  if (still) return cars;
  for (let i = 0; i < cars.length; i++) {
    const beside = cars[i],
      { car } = beside;
    if (car.x !== beside.x || car.y !== beside.y || car.psi !== beside.psi || car.spec !== beside.spec) {
      beside.measure(index);
      kept.close = null;
    }
  }
  return cars;
}

// Those of the cars parkedBeside gave last that stand close to the path (CLOSE_M), or are long or wide, in the same
// order. `kindOf`: gives a car's registered feature's obstacle record, or null (featureObstacle).
export function closeBeside(index, kindOf) {
  const kept = index.beside;
  kept.close ??= kept.cars.filter((b) => {
    if (b.kind === undefined) b.kind = kindOf(b.car);
    return !(Math.abs(b.lateral) > CLOSE_M) || b.width > WIDEST_M || !!b.kind?.long;
  });
  return kept.close;
}
