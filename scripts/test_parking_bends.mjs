// A long body on the inside of a tight bend can protrude into the travel lane.
import assert from "node:assert/strict";
import fs from "node:fs";
import { MapData, cumulative } from "../static/js/map/mapdata.js";
import { ParkedCars, bayIntrusion } from "../static/js/sim/parking.js";
import { Vehicle } from "../static/js/sim/vehicle.js";

// A synthetic two-way street with parking: straight, then a right-angle bend of about 12 m radius.
const pts = [
  [0, 0],
  [40, 0],
];
for (let k = 1; k <= 8; k++) {
  const a = ((k / 8) * Math.PI) / 2;
  pts.push([40 + 12 * Math.sin(a), -12 + 12 * Math.cos(a)]);
}
pts.push([52, -60]);
const edge = { pts, cum: cumulative(pts), asphalt: [-5.6, 5.6], parking: [2.1, 2.1] };
const lat = edge.asphalt[1] - edge.parking[1] / 2 - 0.05;
assert.ok(bayIntrusion(edge, 15, lat) < 0.05, "a bay on the straight stays inside the parking lane");
assert.ok(
  bayIntrusion(edge, 40 + (6 * Math.PI) / 2, lat) > 0.3,
  "a bay on the inside of the bend reaches into the travel lane",
);
assert.ok(bayIntrusion(edge, 40 + (6 * Math.PI) / 2, -lat) < 0.05, "the outside of the bend does not");

// Seed 7 shifts the second car back toward the bend. A sharper turn rules out the bay itself.
function seededBend(rise) {
  const bend = [
    [-12.9, -rise],
    [0, 0],
    [10, 0],
  ];
  const next = [
    [20, 0],
    [44, 0],
  ];
  const edges = new Map();
  for (const [id, pts] of Object.entries({ bend, next })) edges.set(id, { ...edge, id, pts, cum: cumulative(pts) });
  return new ParkedCars({ edges, inn: new Map(), out: new Map() }, { seed: 7, density: 1 });
}
const placement = ({ id, edge, x, y, psi, color, style }) => [id, edge, x, y, psi, color, style];
const occupants = (parked) => parked.slots.map((slot) => slot.occupant?.id ?? null);
const straight = seededBend(0);
assert.deepEqual(occupants(straight), ["parked_1", "parked_2", "parked_3", "parked_4"]);
for (const [rise, expected] of [
  [3.2, ["parked_1", null, "parked_3", "parked_4"]],
  [4, ["parked_1", "parked_3", "parked_4"]],
]) {
  const bent = seededBend(rise);
  assert.deepEqual(occupants(bent), expected);
  assert.deepEqual(bent.list.slice(1).map(placement), straight.list.slice(2).map(placement));
}

// Winnipeg: keep the straight stretches and exclude both bays that used to block Lily Street.
const key = "19bb885c9cae";
const map = new MapData(JSON.parse(fs.readFileSync(`data/maps/${key}.v7.pack.json`)));
const parked = new ParkedCars(map, { seed: 7, density: 1 });
const lily = parked.slots.filter((slot) => slot.edge === "e637");
assert.equal(lily.length, 1, "the straight part of the same edge keeps its bay");
const [bay] = lily;
assert.equal(bay.occupant?.edge, "e637");
const [cx, cy] = new Vehicle(bay.x, bay.y, bay.psi).center;
for (const [x, y] of [
  [560.4, 525.7],
  [557.3, 521.8],
]) {
  assert.ok(Math.hypot(cx - x, cy - y) > 2.5, "no bay on Lily Street's bend");
  assert.ok(!parked.near(x, y, 2.5).some((c) => c.edge === "e637"), "no car on the inside of Lily Street's bend");
}
console.log("Bend exclusions preserve later placements and keep the straight bay on Lily Street");
process.exit(0);
