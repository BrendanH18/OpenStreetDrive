// Opt-in diagnostics for the parked cars and their bays (sim/parking.js). Like the traffic inspection
// (sim/traffic-inspection.js) they read the live state without changing it or drawing a random number:
// call them on a paused drive, `window.__jev.world.inspectParking()`, or from a test.
//
// Each issue is { code, message, ...where }: `slot` is the bay's index in `parked.slots`, `car` a
// parked car's id. An empty `issues` list means every check passed.

import { CHANGE_LOG, PARKED_CELL_M } from "./parking.js";

const finite = (...numbers) => numbers.every(Number.isFinite);
function cellOf(car) {
  if (!car || !finite(car.x, car.y, car.psi)) return null;
  let center;
  try {
    center = car.center;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
  if (!Array.isArray(center) || center.length !== 2 || !finite(...center)) return null;
  const [x, y] = center;
  return `${Math.floor(x / PARKED_CELL_M)},${Math.floor(y / PARKED_CELL_M)}`;
}

export const PARKING_ISSUES = Object.freeze({
  parked_list: "The parked cars or their bays are not arrays.",
  slot_edge: "A bay on an edge the map does not have.",
  slot_pose: "A bay whose rear-axle position or heading is not finite.",
  slot_reservation_shape:
    "A reservation that is not { owner, sFrom, sTo } with an owner and an increasing finite span.",
  slot_reserved_and_occupied: "A bay both reserved and occupied: parking a car there clears its reservation.",
  slot_occupant_link: "A bay whose occupant is not a parked car in the list that points back at it.",
  slot_duplicate_occupant: "One car occupying two bays.",
  car_duplicate: "The same parked car appears more than once in the parked list or the spatial grid.",
  car_duplicate_id: "Two parked cars with one id, which replays and the renderer would confuse.",
  car_pose: "A parked car with an invalid position, heading or body centre.",
  car_not_parked: "A car in the parked list without its parked flag.",
  car_moving: "A parked car with a speed.",
  grid_missing: "The spatial grid or a parked car's entry in it is missing.",
  grid_cell: "A parked car filed in a grid cell that does not contain its centre.",
  grid_stray: "The spatial grid holds a car that is not in the parked list.",
  grid_cell_invalid: "A spatial grid cell that is not a list of cars.",
  door_owner: "An open door whose car does not point back at it, or whose car has left the parked list.",
  door_pose: "An open door whose pose or opening time is not finite.",
  change_log: "The newest-arrivals or newest-departures log has grown past its cap.",
});

function issue(out, code, where = {}) {
  out.push({ code, message: PARKING_ISSUES[code], ...where });
}

function reservationProblem(reserved) {
  if (!reserved || typeof reserved !== "object") return true;
  const { owner, sFrom, sTo } = reserved;
  if (!owner || (typeof owner !== "object" && typeof owner !== "function")) return true;
  return !finite(sFrom, sTo) || sFrom >= sTo;
}

// The bays and cars of `parked` (a ParkedCars), checked against `map` (a MapData) when given.
export function inspectParking(parked, map = parked?.map) {
  const issues = [];
  if (!parked || !Array.isArray(parked.list) || !Array.isArray(parked.slots)) {
    issue(issues, "parked_list");
    return { cars: 0, slots: 0, reserved: 0, occupied: 0, doors: 0, issues };
  }
  const listed = new Map(); // car -> expected cell, or null if its centre cannot be projected
  const ids = new Set();
  for (const car of parked.list) {
    const id = car?.id ?? null;
    if (listed.has(car)) issue(issues, "car_duplicate", { car: id });
    if (id != null) {
      if (ids.has(id)) issue(issues, "car_duplicate_id", { car: id });
      ids.add(id);
    }
    const home = cellOf(car);
    listed.set(car, home);
    if (home === null) {
      issue(issues, "car_pose", { car: id });
      continue;
    }
    if (car.parked !== true) issue(issues, "car_not_parked", { car: id });
    if (car.v !== 0 && car.v !== undefined) issue(issues, "car_moving", { car: id });
  }
  if (!(parked.grid instanceof Map)) issue(issues, "grid_missing");
  else {
    const indexed = new Set();
    for (const [cell, cars] of parked.grid) {
      // (a cell that is not a list is itself the problem: report it rather than throw)
      if (!Array.isArray(cars)) {
        issue(issues, "grid_cell_invalid", { cell });
        continue;
      }
      for (const car of cars) {
        const id = car?.id ?? null;
        const home = listed.get(car);
        if (home === undefined) issue(issues, "grid_stray", { cell, car: id });
        else if (home !== null && home !== cell) issue(issues, "grid_cell", { cell, car: id });
        if (indexed.has(car)) issue(issues, "car_duplicate", { cell, car: id });
        indexed.add(car);
      }
    }
    for (const [car, home] of listed)
      if (home !== null && !indexed.has(car)) issue(issues, "grid_missing", { car: car.id ?? null });
  }

  let reserved = 0,
    occupied = 0;
  const occupants = new Set();
  parked.slots.forEach((slot, index) => {
    if (!slot || typeof slot !== "object") {
      issue(issues, "slot_pose", { slot: index });
      return;
    }
    if (map?.edges instanceof Map && !map.edges.has(slot.edge))
      issue(issues, "slot_edge", { slot: index, edge: slot.edge });
    if (!finite(slot.x, slot.y, slot.psi)) issue(issues, "slot_pose", { slot: index });
    if (slot.reserved != null) {
      reserved++;
      if (reservationProblem(slot.reserved)) issue(issues, "slot_reservation_shape", { slot: index });
    }
    const car = slot.occupant;
    if (car != null) {
      occupied++;
      if (slot.reserved != null) issue(issues, "slot_reserved_and_occupied", { slot: index, car: car.id ?? null });
      if (car.slot !== slot || !listed.has(car))
        issue(issues, "slot_occupant_link", { slot: index, car: car.id ?? null });
      if (occupants.has(car)) issue(issues, "slot_duplicate_occupant", { slot: index, car: car.id ?? null });
      occupants.add(car);
    }
  });

  const doors = Array.isArray(parked.activeDoors) ? parked.activeDoors : [];
  for (const door of doors) {
    const owner = door?.owner;
    if (!owner || owner.door !== door || !listed.has(owner)) issue(issues, "door_owner", { door: door?.id ?? null });
    if (!door || !finite(door.x, door.y, door.psi, door.t, door.angle))
      issue(issues, "door_pose", { door: door?.id ?? null });
  }
  for (const log of ["added", "removed"])
    if (Array.isArray(parked[log]) && parked[log].length > CHANGE_LOG) issue(issues, "change_log", { log });

  return { cars: parked.list.length, slots: parked.slots.length, reserved, occupied, doors: doors.length, issues };
}
