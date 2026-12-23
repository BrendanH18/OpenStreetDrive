// The shapes a worker makes while the page fetches the map (paint-worker.js, paint-ahead.js), as plain numbers and
// by name, so that the worker and the page make one from the same words. Nothing here may reach Three.js.
import { CAR } from "../sim/vehicle.js";
import { carSolids, nearTrim, parkedSolids } from "./car-body.js";
import { detailedWheel, plainWheel } from "./car-wheels.js";
import { outfitFor, personTraits } from "./person-look.js";
import { personShape } from "./person-shape.js";
import { treeSolids } from "./tree-shapes.js";

// Both the page and the worker use these six orders. A message never supplies a method name to call.
export function makeShape(maker, args) {
  switch (maker) {
    case "car":
      return carSolids(...args);
    case "street": {
      // A street car up close, driven or parked: its dark parts are drawn together when parked.
      const [style, rack] = args;
      const car = carSolids(style, CAR, { rack });
      return { ...car, parkedTrim: nearTrim(car) };
    }
    case "parked":
      return parkedSolids(...args);
    case "wheel": {
      const [rim, radius, level] = args;
      return { wheel: level === "near" ? detailedWheel(radius, rim) : plainWheel(radius, rim, level === "distant") };
    }
    case "tree":
      return treeSolids(...args);
    case "person": {
      const [look, who, season, wear] = args;
      const traits = personTraits(look, who);
      return personShape(traits, outfitFor(traits, season, wear), { fists: who.helmet || who.worker || wear.seated });
    }
    default:
      throw new Error("Unknown shape maker.");
  }
}

export const shapeName = (maker, args) => `${maker} ${JSON.stringify(args)}`;
export const order = (maker, ...args) => ({ name: shapeName(maker, args), maker, args });
