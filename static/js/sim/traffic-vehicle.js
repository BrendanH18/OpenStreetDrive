// The vehicles of traffic and the cars parked along the streets. Each has a place from the start for everything
// the simulation comes to note on one, most of it `undefined` until then, which reads like a field that is not
// there. Added one by one as they came up, in another order for each driver, those fields gave 60 vehicles some 20
// hidden classes. Code that meets more than four stops being compiled for them, and makes an object of every
// number it reads: most of a step's garbage came from that. A field missing here costs only that, so add the ones
// that many vehicles get; `parker` and `tailgate` are left out because they are deleted again.

import { Vehicle } from "./vehicle.js";

export class TrafficVehicle extends Vehicle {
  // what it is
  id;
  kind;
  color;
  style;
  ref;
  headsign;
  siren;
  beacons;
  transit;
  school;
  collect;
  relation;
  age;

  // its driver, its way and what it is doing (sim/npc.js)
  path;
  v0;
  driver;
  stopMem;
  frozen;
  waiting;
  ready;
  lead;
  signal;
  standoff;
  backoff;
  holdFor;
  contact;
  clearFor;
  lc;
  lcCooldown;
  pull;
  parking;
  parkerTried;
  parkWait;
  reverseLamps;

  // how far over in its lane, and for what
  side;
  strip;
  stripHold;
  nudge;
  phShift;
  pdShift;
  cfShift;
  sbShift;
  evShift;
  evRejoin;
  yieldEv;
  cyc;
  cycWait;
  cpShift;

  // what it waits for, has made up its mind about, or has been counted for
  amberChoices;
  runDrawn;
  runner;
  darkGo;
  busYield;
  flagger;
  vanGo;
  vanHeld;
  letIn;
  mergeWait;
  guardStop;
  officerHeld;
  railOwed;
  schoolOwed;
  streetcarOwed;
  cornerSweep;
  cornerChecked;
  cornerHeld;
  tgPeek;
  doors;
  doubleParked;
  hazards;
  blockedBy;
  blockedFor;
  stuck;

  // once it has parked
  parked;
  edge;
  curb;
  slot;
  door;
  stay;
}

export class ParkedVehicle extends Vehicle {
  id;
  kind;
  parked;
  color;
  style;
  edge;
  curb;
  slot;
  door;
  stay;
  // what stands there for a reason: a tow truck, a work zone's closed lane, a van double-parked
  roadside;
  flashing;
  officer;
  workzone;
  closure;
  doubleParked;
  hazards;
}
