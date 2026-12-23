// The shapes a worker makes while the page fetches the map (paint-worker.js, paint-ahead.js), as plain numbers and
// by name, so that the worker and the page make one from the same words. Nothing here may reach Three.js.
import { CAR } from "../sim/vehicle.js";
import { carSolids, nearTrim, parkedSolids } from "./car-body.js";
import { detailedWheel, plainWheel } from "./car-wheels.js";
import { outfitFor, personTraits } from "./person-look.js";
import { personShape } from "./person-shape.js";
import { treeSolids } from "./tree-shapes.js";

export const MAKERS = {
  car: carSolids,
  // A street car up close, driven or parked: its shapes, and its dark parts in one as a parked car draws them.
  street(style, rack) {
    const car = carSolids(style, CAR, { rack });
    return { ...car, parkedTrim: nearTrim(car) };
  },
  parked: parkedSolids,
  wheel: (rim, radius, level) => ({
    wheel: level === "near" ? detailedWheel(radius, rim) : plainWheel(radius, rim, level === "distant"),
  }),
  tree: treeSolids,
  // Someone (`who`: child, worker, helmet) dressed for a season (`wear`: hardHat, police, seated): people.js.
  person(look, who, season, wear) {
    const traits = personTraits(look, who);
    return personShape(traits, outfitFor(traits, season, wear), { fists: who.helmet || who.worker || wear.seated });
  },
};

export const shapeName = (maker, args) => `${maker} ${JSON.stringify(args)}`;
export const order = (maker, ...args) => ({ name: shapeName(maker, args), maker, args });
