globalThis.document = { querySelector: () => null };
const { default: assert } = await import("./safe_assert.mjs");
const { load } = await import("./drive_lab_maps.mjs");
const { EARSHOT_M, SoundScene, VOICES } = await import("../static/js/ui/audio-scene.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { freeDriveOptions } = await import("../static/js/sim/free-drive.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { countRandomDraws, worldDigest } = await import("../static/js/sim/determinism.js");
const { railIndex } = await import("../static/js/sim/rail.js");

const map = load("kitsilano");
const DT = 1 / 60;
const free = freeDriveOptions();
const drive = () => {
  const world = new World(map, { seed: 1, weather: "dry", ...free.world });
  const fleet = new NpcFleet(world, { count: 30, seed: 1, ...free.fleet });
  return { world, fleet, autopilot: new Autopilot(world) };
};
// Two twins, one of them listened to.
const heard = drive(),
  plain = drive(),
  scene = new SoundScene();
scene.hear({ city: "kitsilano" });
const places = [...scene.vehicles],
  slots = [...scene.events];
let passed = 0,
  draws = 0;
for (let i = 0; i < 60 * 12; i++) {
  for (const it of [heard, plain]) {
    it.world.ego.v = 0;
    stepWorld(it, DT, it.world.t * 1000);
  }
  draws += countRandomDraws(() => scene.read(heard.world)).calls;
  passed = Math.max(passed, scene.vehicles.filter((h) => h.vehicle).length);
  for (const h of scene.vehicles) {
    if (!h.vehicle) continue;
    if (!(h.distance < EARSHOT_M && Math.abs(h.pan) <= 0.9 && h.level > 0 && Number.isFinite(h.closing)))
      throw new Error(`a vehicle ${h.distance} m off at ${h.pan} is heard at ${h.level}`);
  }
}
assert.equal(worldDigest(heard.world).fingerprint, worldDigest(plain.world).fingerprint, "listening changes nothing");
assert.equal(draws, 0, "nor draws a random number");
assert.ok(passed > 0 && passed <= VOICES, `${passed} vehicles at once`);
assert.equal(
  scene.vehicles.every((h, i) => h === places[i]) && scene.events.every((e, i) => e === slots[i]),
  true,
  "the scene is filled in again, not made again",
);
assert.ok(scene.trees >= 0 && scene.trees <= 1);
assert.equal(scene.city.coast, true);

// A street of one's own: `t` seconds of it, `each(t, world)` moving things, and what was noticed.
function street(world, seconds, each) {
  const own = new SoundScene();
  own.hear({ city: "toronto" });
  const events = [];
  let nearest = Infinity;
  for (let i = 0; i < seconds * 60; i++) {
    world.t = i * DT;
    each(world.t, world);
    own.read(world);
    for (let k = 0; k < own.eventCount; k++) events.push({ ...own.events[k], t: world.t });
    nearest = Math.min(nearest, own.crossing.distance);
  }
  return { own, events, nearest, names: events.map((e) => e.name) };
}
const spec = { length: 4.5, rearOverhang: 0.9, wheelbase: 2.7, track: 1.6 };
const { x, y } = heard.world.ego;
const quiet = (extra) => ({ map, ego: { x, y, psi: 0, v: 0, spec }, npcs: [], t: 0, ...extra });
const at = (dx, dy, more) => ({ x: x + dx, y: y + dy, psi: 0, v: 0, spec, ...more });

// The ego faces east: north is on its left.
const north = street(quiet({ npcs: [at(1, 12, { v: 8 })] }), 0.1, () => {});
assert.ok(north.own.vehicles[0].pan < -0.5, "a car to the north is on the left");
const south = street(quiet({ npcs: [at(1, -12, { v: 8 })] }), 0.1, () => {});
assert.ok(south.own.vehicles[0].pan > 0.5);
// ... until the camera looks the other way.
const turned = new SoundScene();
turned.hear({ camera: { matrixWorld: { elements: [0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1] } } });
turned.read(quiet({ npcs: [at(1, 12, { v: 8 })] }));
assert.ok(turned.vehicles[0].pan > 0.5, "the ears are the camera's");

// The loudest few are kept when there are many.
const many = street(quiet({ npcs: Array.from({ length: 20 }, (_, i) => at(80 - i * 3, 3, { v: 8 })) }), 0.5, () => {});
assert.equal(many.own.vehicles.filter((h) => h.vehicle).length, VOICES);
assert.ok(Math.max(...many.own.vehicles.map((h) => h.distance)) < 60);

// A cyclist rings once as either catches the other, unless the car is parked.
const ride = (egoSpeed, start) => {
  const cyclist = at(start, 2, { kind: "bike", v: 5, spec: { length: 1.8, rearOverhang: 0.4 } });
  return street(quiet({ npcs: [cyclist] }), 8, (t, world) => {
    world.ego.v = egoSpeed;
    world.ego.x = x + egoSpeed * t;
    cyclist.x = x + start + 5 * t;
  });
};
const passing = ride(9, 30);
assert.equal(passing.names.join(), "bike");
assert.ok(passing.events[0].distance < 15);
assert.equal(ride(1, -8).names.join(), "bike");
assert.equal(ride(0, -8).names.join(), "");

// A door swings open and shuts: two sounds, from its own side.
const door = { x: x + 8, y: y - 4, t: 0, duration: 6, angle: 0 };
const doors = street(quiet({ parked: { activeDoors: [door] } }), 7, (t) => {
  door.t = t;
  door.angle = t < 0.5 ? t * 2 : t < 5 ? 1 : Math.max(0, 1 - (t - 5) * 2);
});
assert.equal(doors.names.join(), "doorOpen,doorShut");
assert.ok(doors.events[0].pan > 0 && doors.events[1].t > 5);

// A bus lets its brakes go as it stops, once; a car does not.
const pullIn = (kind) => {
  const bus = at(20, 3, { kind, v: 8, spec: { length: 12, rearOverhang: 2.5 } });
  return street(quiet({ npcs: [bus] }), 6, (t) => {
    bus.v = Math.max(0, 8 - 3 * t);
  });
};
assert.equal(pullIn("bus").names.join(), "air");
assert.equal(pullIn(undefined).names.join(), "");
// Thirty seconds of travel either side of a single stop, all in earshot.
const tram = at(-90, 3, { kind: "streetcar", spec: { length: 30, rearOverhang: 3 } });
const leaving = street(quiet({ npcs: [tram] }), 66, (t) => {
  tram.v = t >= 30 && t < 36 ? 0 : 3;
  tram.x += tram.v * DT;
});
assert.equal(leaving.names.join(), "tram");
assert.equal(leaving.events[0].t, 36);

// Geese honk now and then, not without end.
const geese = street(quiet({ geese: { gaggles: [{ geese: [{ x: x + 15, y }] }] } }), 20, () => {});
assert.ok(geese.names.every((n) => n === "goose") && geese.names.length >= 3 && geese.names.length <= 9);

// Over a speed hump: one thump for each axle, harder the faster.
const [cell] = [...map.calmingGrid.values()].filter((list) => list.length);
const { device, h } = cell[0];
const over = (speed) =>
  street(quiet({ ego: { x: 0, y: 0, psi: h, v: speed, spec } }), 24 / speed, (t, world) => {
    world.ego.x = device.x + Math.cos(h) * (speed * t - 12);
    world.ego.y = device.y + Math.sin(h) * (speed * t - 12);
  }).events.filter((e) => e.name === "bump");
assert.equal(over(5).length, 2);
assert.ok(over(12)[0].level > over(5)[0].level && over(12)[0].level <= 1);
assert.equal(over(0.2).length, 0, "not at a crawl");
// A pothole is felt by the wheel that finds it, on that side.
const hole = { x: x + 10, y: y - 0.8, b: 0.3, depth: 0.08 };
const potholes = { list: [hole], near: () => [hole] };
const dip = street(quiet({ potholes }), 3, (t, world) => {
  world.ego.v = 8;
  world.ego.x = x + 8 * t;
}).events.filter((e) => e.name === "bump" && e.pan !== 0);
assert.ok(dip.length === 2 && dip.every((e) => e.pan > 0), `${dip.length} axles felt the pothole`);

// A level crossing rings while a train is on its way, and not otherwise.
const railway = load("edmonton");
const [crossing] = railIndex(railway).crossings;
assert.ok(crossing);
const wait = (gong) =>
  street(
    {
      map: railway,
      ego: { x: crossing.x + 20, y: crossing.y, psi: 0, v: 0, spec },
      npcs: [
        { x: crossing.x + 60, y: crossing.y, psi: 0, v: 12, kind: "train", rail: { gong }, spec },
        { x: crossing.x + 30, y: crossing.y, psi: 0, v: 8, kind: "ambulance", siren: true, spec },
      ],
      t: 0,
    },
    0.5,
    () => {},
  );
const bell = wait(true).own;
assert.ok(bell.crossing.distance < 30 && bell.gong.distance < 50 && bell.siren.distance < 15);
bell.reset();
for (const sound of [bell.crossing, bell.gong, bell.siren]) assert.equal(sound.distance, Infinity);
assert.equal(wait(false).nearest, Infinity);

// A rewind forgets the moving bus, so seeing it stopped is no longer a braking event.
function busStopAt(t) {
  const bus = at(20, 3, { kind: "bus", v: 8 });
  const world = quiet({ npcs: [bus], t: 50 });
  const own = new SoundScene().read(world);
  bus.v = 0;
  world.t = t;
  return own.read(world);
}
const stopped = busStopAt(51);
assert.equal(stopped.eventCount, 1);
assert.equal(stopped.events[0].name, "air");
stopped.reset();
assert.equal(stopped.eventCount, 0);
assert.equal(busStopAt(10).eventCount, 0);
assert.equal(new SoundScene().read({}).eventCount, 0);
assert.equal(new SoundScene().read(null).vehicles.length, VOICES);

process.exit(0);
