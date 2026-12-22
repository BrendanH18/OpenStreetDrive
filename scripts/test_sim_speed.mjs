// Node 22: node --experimental-default-type=module scripts/test_sim_speed.mjs
// What a step of the simulation reads thousands of times stays quick for V8 to read. An object made with all its
// fields has one compact layout, and code compiled for it goes straight to each field. An object that is given
// fields later has a layout of its own for each order they came in, and one given a dozen, or that has one deleted,
// becomes a table of names: every function that ever meets it is then slower for all the others too. One parking
// car in Toronto cost its whole city a tenth of its speed that way. Nothing here measures time, which a shared
// machine cannot promise.
import fs from "node:fs";
import path from "node:path";
import v8 from "node:v8";
import assert from "./safe_assert.mjs";
import { load } from "./drive_lab_maps.mjs";
import { map as kitsilano } from "./k2_sim_brain_fixture.mjs";
import { Autopilot } from "../static/js/brain/brain.js";
import { browserRoute } from "../static/js/demo/routing.js";
import { cloneState } from "../static/js/lab/recorder.js";
import { Route } from "../static/js/map/route.js";
import { freeDriveOptions } from "../static/js/sim/free-drive.js";
import { NpcFleet } from "../static/js/sim/npc.js";
import { stepWorld } from "../static/js/sim/step.js";
import { World } from "../static/js/sim/world.js";

v8.setFlagsFromString("--allow-natives-syntax");
const compact = new Function("o", "return %HasFastProperties(o)");
v8.setFlagsFromString("--no-allow-natives-syntax");

const test = async (name, fn) => {
  await fn();
  console.log(`✓ ${name}`);
};
const options = freeDriveOptions();
function drive(map, seed, weather) {
  const world = new World(map, { seed, weather, ...options.world }),
    fleet = new NpcFleet(world, { count: 40, seed, ...options.fleet }),
    autopilot = new Autopilot(world);
  autopilot.setBrain("rules");
  const { x, y, psi } = world.ego;
  for (const lane of map.lanes.values()) {
    const goal = { x: lane.pts.at(-1)[0], y: lane.pts.at(-1)[1] },
      far = Math.hypot(goal.x - x, goal.y - y);
    const data = far > 500 && far < 900 ? browserRoute(map, { x, y, heading: psi }, goal) : null;
    if (!data) continue;
    world.route = new Route(data, map, world.ego.spec);
    world.destination = [goal.x, goal.y];
    break;
  }
  assert.equal(!!world.route, true);
  autopilot.setEnabled(true);
  return { world, fleet, autopilot };
}

await test("this check can tell a compact object from a table", () => {
  const plain = { a: 1, b: 2 },
    cut = { a: 1, b: 2, c: 3 };
  delete cut.a;
  assert.equal(compact(plain), true);
  assert.equal(compact(cut), false);
});

// The fields anything in the simulation or the driver sets on a World, or a World on itself, which one has from
// the start: features/index.js WORLD_FIELDS and NOTES, and world.js.
await test("a new World has every field that is ever set on one", () => {
  const world = new World(kitsilano, { seed: 1 }),
    missing = new Set(),
    root = new URL("../static/js/", import.meta.url).pathname;
  const files = ["sim", "brain", "lab"].flatMap((directory) =>
    fs.readdirSync(path.join(root, directory), { recursive: true }).map((file) => path.join(root, directory, file)),
  );
  for (const file of files) {
    if (!file.endsWith(".js")) continue;
    const text = fs.readFileSync(file, "utf8");
    const sets = [/\bworld\.([A-Za-z]\w*)\s*(?:\|\||\?\?|&&|[-+*])?=(?![=>])/g];
    if (file.endsWith("sim/world.js")) sets.push(/\bthis\.([A-Za-z]\w*)\s*(?:\|\||\?\?|&&|[-+*])?=(?![=>])/g);
    for (const set of sets) for (const [, name] of text.matchAll(set)) if (!(name in world)) missing.add(name);
  }
  assert.deepEqual([...missing], []);
  assert.equal(compact(world), true);
});

// A minute in the city that has the most kinds of traffic, and half of one in the snow.
for (const [id, map, seconds, weather] of [
  ["toronto", load("toronto"), 60, "dry"],
  ["kitsilano", kitsilano, 30, "snow"],
])
  await test(`${id} in ${weather}: everything a step reads stays compact, and gains no field`, async () => {
    const ctx = drive(map, 1, weather),
      { world, fleet, autopilot } = ctx,
      tables = new Set(), // what V8 keeps as tables
      grown = new Set(), // fields that came, or went, after the start
      layouts = new Map(), // the fields of each kind of thing
      moved = new Set(); // parked cars that moved unannounced
    const look = (kind, o, { fields = true } = {}) => {
      if (!compact(o)) tables.add(kind);
      if (!fields) return;
      const names = Object.keys(o),
        had = layouts.get(kind);
      if (!had) layouts.set(kind, new Set(names));
      else {
        for (const name of names) if (!had.has(name)) grown.add(`${kind}.${name}`);
        if (names.length !== had.size) grown.add(`${kind}: ${names.length} fields, not ${had.size}`);
      }
    };
    const stood = new Map();
    let revision = -1;
    for (let tick = 0; tick < seconds * 60; tick++) {
      stepWorld(ctx, 1 / 60, world.t * 1000);
      if (autopilot.firing) await autopilot.firing;
      // Drivers measure a parked car once and rely on `revision` to say when one has moved (sim/parked-beside.js).
      const { parked } = world;
      if (parked.revision !== revision) stood.clear();
      revision = parked.revision;
      for (const car of tick % 10 ? [] : parked.list) {
        const at = stood.get(car);
        if (!at) stood.set(car, [car.x, car.y, car.psi]);
        else if (at[0] !== car.x || at[1] !== car.y || at[2] !== car.psi) moved.add(car.id);
      }
      if (tick % 60) continue;
      look("world", world);
      look("ego", world.ego);
      look("route", world.route, { fields: false });
      look("snapshot", autopilot.snap, { fields: false });
      for (const n of world.npcs) {
        look(n.constructor.name, n, { fields: n.kind !== "train" });
        if (n.path)
          look(`${n.path.constructor.name} (${n.kind === "bike" ? "bike" : "car"})`, n.path, { fields: false });
      }
      for (const rider of world.contraflow?.riders ?? []) look("contraflow rider", rider);
      for (const car of world.driveways?.cars ?? []) look("reversing car", car);
      for (const person of world.crowd.list) look("person", person);
      for (const car of parked.list) look(car.constructor.name, car);
      for (const door of parked.activeDoors) look("open door", door);
    }
    assert.deepEqual([...tables], []);
    assert.deepEqual([...grown], []);
    assert.deepEqual([...moved], []);
    assert.equal(world.npcs.length > 20 && fleet.vehicles.length > 20, true);
    // A drive taken up again from a rewind checkpoint is as quick as it was.
    const again = cloneState({ world, fleet }, new Set([map, map.pack]));
    assert.equal(compact(again.world) && compact(again.world.ego), true);
    assert.equal(
      again.world.npcs.every((n) => compact(n)),
      true,
    );
  });

process.exit(0);
