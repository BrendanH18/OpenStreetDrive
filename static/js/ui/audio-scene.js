// What there is to hear from the driven car this moment, read from the world once a frame: the loudest few
// vehicles about it (where, how fast, coming or going), a siren or a level crossing's bell, the things that
// happen (a cyclist's bell, a car door, a bus letting its brakes go, a wheel in a pothole), and the place
// itself (the trees overhead, the hour, the city). ui/drive-audio.js sounds it and ui/captions.js words it, so
// what a driver hears and what one who cannot hear reads are the same.
//
// The world is only read here: nothing is written to it and none of its random streams is drawn from. The
// scene is one object filled in again each frame, so listening makes no garbage.

import { rng } from "../common.js";
import { sceneryFor } from "../map/scenery.js";
import { GONG_M, railIndex } from "../sim/rail.js";
import { deviceOf } from "../sim/traffic-calming.js";

// How far a passing vehicle is heard, and how many are at once.
export const EARSHOT_M = 95;
export const VOICES = 6;

// How each kind of vehicle sounds: `level` against a car's, and its `engine` (ui/audio-street.js).
export const SOURCES = Object.freeze({
  car: { level: 1, engine: "petrol" },
  police: { level: 1, engine: "petrol" },
  delivery_van: { level: 1.25, engine: "diesel" },
  tow_truck: { level: 1.5, engine: "diesel" },
  ambulance: { level: 1.5, engine: "diesel" },
  bus: { level: 2, engine: "diesel", heavy: true },
  school_bus: { level: 2, engine: "diesel", heavy: true },
  collection_truck: { level: 2.2, engine: "diesel", heavy: true },
  snow_plow: { level: 2.4, engine: "diesel", heavy: true, blade: true },
  fire_truck: { level: 2.3, engine: "diesel", heavy: true },
  streetcar: { level: 1.9, engine: "electric", rail: true },
  train: { level: 1.9, engine: "electric", rail: true },
  bike: { level: 0.16, engine: null },
});
const sourceOf = (vehicle) => SOURCES[vehicle?.kind] ?? SOURCES.car;

// How loud a source `distance` m away is against the same one beside the car: it halves with each doubling
// of the distance past 5 m, and is gone at the edge of earshot.
export function falloff(distance, reach = EARSHOT_M) {
  if (!Number.isFinite(distance) || distance >= reach) return 0;
  const near = 5 / Math.max(5, distance),
    edge = Math.min(1, (reach - distance) / (reach * 0.35));
  return near * edge;
}

// The cities' own sounds: how much traffic hums in the distance (`hum`), and who sings (`crows`; `coast`:
// gulls). A place that is not one of the built-in maps is a mid-sized inland city.
const CITIES = Object.freeze({
  kitsilano: { hum: 0.55, crows: 1, coast: true },
  mount_pleasant: { hum: 0.75, crows: 1, coast: true },
  victoria: { hum: 0.35, crows: 0.6, coast: true },
  halifax: { hum: 0.45, crows: 0.6, coast: true },
  toronto: { hum: 1, crows: 0.25, coast: false },
  montreal: { hum: 0.95, crows: 0.4, coast: false },
  calgary: { hum: 0.7, crows: 0.35, coast: false },
  ottawa: { hum: 0.6, crows: 0.5, coast: false },
  quebec_city: { hum: 0.5, crows: 0.4, coast: false },
  winnipeg: { hum: 0.55, crows: 0.5, coast: false },
  edmonton: { hum: 0.6, crows: 0.4, coast: false },
  saskatoon: { hum: 0.4, crows: 0.5, coast: false },
});
const ANY_CITY = Object.freeze({ hum: 0.6, crows: 0.4, coast: false });
export const cityOf = (id) => (Object.hasOwn(CITIES, id) ? CITIES[id] : ANY_CITY);

const CELL_M = 30;
const cellOf = (x, y) => (Math.floor(x / CELL_M) + 4096) * 8192 + Math.floor(y / CELL_M) + 4096;
const REFRESH_M = 8; // the bumps about the car are looked up again after it has moved this far
const BUMPS_M = 26;
const MAX_BUMPS = 48;
const MAX_EVENTS = 8;
const DOOR_M = 32,
  GEESE_M = 60,
  BIKE_M = 15,
  CROSSING_M = 170;
const BIKE_AGAIN_S = 22,
  TRAM_AGAIN_S = 14;

class Heard {
  constructor() {
    this.vehicle = null;
    this.source = SOURCES.car;
    this.serial = 0; // (changes with the vehicle, so its voice knows to start afresh)
    this.reset();
  }
  reset() {
    this.distance = Infinity;
    this.pan = 0;
    this.closing = 0; // m/s, positive as it nears
    this.speed = 0;
    this.level = 0;
    this.seen = false;
    this.moved = false; // (going properly since it last stood still)
    this.stoodAt = -Infinity;
  }
}

// Whether something ahead is now behind, or the other way about (never for a first look, which is NaN).
const crossed = (before, now) => (before > 0 && now <= 0) || (before < 0 && now >= 0);

// One lasting sound with a place: a siren, a gong, a crossing's bell.
const placed = () => ({ distance: Infinity, pan: 0, closing: 0, kind: "", x: 0, y: 0 });

export class SoundScene {
  constructor({ voices = VOICES, seed = 11 } = {}) {
    this.links = { camera: null, city: "", wiper: null };
    this.vehicles = Array.from({ length: voices }, () => new Heard());
    this.events = Array.from({ length: MAX_EVENTS }, () => ({ name: "", distance: 0, pan: 0, level: 0 }));
    this.eventCount = 0;
    this.siren = placed();
    this.gong = placed();
    this.crossing = placed();
    this.city = ANY_CITY;
    this.random = rng(seed);
    this.serial = 0;
    // (set by whoever asks: ui/drive-assists.js)
    this.throttle = undefined;
    this.rearGap = undefined;
    this.traffic = 0;
    this.map = null;
    this.trees = 0;
    this.night = 0;
    this.hour = 13;
    this.wiper = 0;
    this.bumps = [];
    this.fronts = new Float32Array(MAX_BUMPS);
    this.rears = new Float32Array(MAX_BUMPS);
    this.reset();
  }

  // Where to listen from: `camera` (Three's, for left and right), `city` (a built-in map's id) and
  // `wiper()`, how far through its sweep the blade is (0 parked to 1).
  hear(links) {
    Object.assign(this.links, links);
    this.city = cityOf(this.links.city);
  }

  // Forget what was in earshot: a new drive, a rewind or a jump.
  reset() {
    this.t = null;
    this.doors = new WeakMap();
    this.nextBike = this.nextTram = this.nextGoose = -Infinity;
    this.lastBike = null;
    this.bumpsAt = null;
    this.bumps.length = 0;
    this.cell = NaN;
    for (const heard of this.vehicles) {
      heard.vehicle = null;
      heard.reset();
    }
  }

  // Fill the scene in from `world` for this frame, and return it.
  read(world) {
    this.eventCount = 0;
    const ego = world?.ego;
    if (!ego || !Number.isFinite(ego.x) || !Number.isFinite(ego.y)) return this;
    if (this.map !== world.map) {
      this.map = world.map;
      this.treeCount = null;
      this.tracks = null;
      this.reset();
    }
    const t = Number.isFinite(world.t) ? world.t : 0;
    if (this.t !== null && (t < this.t || t > this.t + 2)) this.reset();
    const fresh = this.t === null;
    this.t = t;
    this.night = Number.isFinite(world.visibility?.night) ? world.visibility.night : 0;
    this.hour = Number.isFinite(world.clock?.hour) ? world.clock.hour : 13;
    this.wiper = this.links.wiper?.() ?? 0;
    this.face(ego);
    this.hearVehicles(world, ego, t);
    this.hearCrossing();
    this.hearDoors(world);
    this.hearGeese(world, t);
    this.lookAround(world, ego);
    this.findBumps(world, ego);
    this.feelBumps(ego, fresh);
    return this;
  }

  // Which way is right: the camera's, or the car's own.
  face(ego) {
    const m = this.links.camera?.matrixWorld?.elements;
    let x = m ? m[0] : 0,
      y = m ? -m[2] : 0;
    const flat = Math.hypot(x, y);
    if (!(flat > 0.2)) {
      const psi = Number.isFinite(ego.psi) ? ego.psi : 0;
      x = Math.sin(psi);
      y = -Math.cos(psi);
    } else {
      x /= flat;
      y /= flat;
    }
    this.rightX = x;
    this.rightY = y;
    const c = Math.cos(ego.psi),
      s = Math.sin(ego.psi),
      spec = ego.spec ?? {};
    const mid = (spec.length ?? 4.5) / 2 - (spec.rearOverhang ?? 0.9);
    this.x = ego.x + c * mid;
    this.y = ego.y + s * mid;
    this.vx = (ego.v || 0) * c;
    this.vy = (ego.v || 0) * s;
  }

  // From -1 (left) to 1 (right); something right beside the car is not all in one ear.
  panOf(dx, dy, distance) {
    const side = (dx * this.rightX + dy * this.rightY) / (distance + 2.5);
    return Math.max(-0.9, Math.min(0.9, side * 0.95));
  }

  emit(name, x, y, level = 1) {
    if (this.eventCount >= MAX_EVENTS) return;
    const dx = x - this.x,
      dy = y - this.y,
      ev = this.events[this.eventCount++];
    ev.name = name;
    ev.distance = Math.hypot(dx, dy);
    ev.pan = this.panOf(dx, dy, ev.distance);
    ev.level = level;
  }

  hearVehicles(world, ego, t) {
    const heard = this.vehicles;
    for (const h of heard) h.seen = false;
    this.siren.distance = this.gong.distance = Infinity;
    const list = Array.isArray(world.npcs) ? world.npcs : [];
    for (const v of list) {
      if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) continue;
      const rough = Math.max(Math.abs(v.x - this.x), Math.abs(v.y - this.y));
      if (rough > 330) continue;
      // (a long one is heard from the part of it nearest the car)
      const c = Math.cos(v.psi),
        s = Math.sin(v.psi),
        length = v.spec?.length ?? 4.5,
        rear = v.spec?.rearOverhang ?? 0.9;
      const beside = (this.x - v.x) * c + (this.y - v.y) * s,
        along = Math.max(1 - rear, Math.min(length - rear - 1, beside));
      const dx = v.x + c * along - this.x,
        dy = v.y + s * along - this.y,
        distance = Math.sqrt(dx * dx + dy * dy);
      const speed = Number.isFinite(v.v) ? v.v : 0,
        closing = distance > 0.5 ? ((this.vx - speed * c) * dx + (this.vy - speed * s) * dy) / distance : 0;
      if (v.siren === true && distance < this.siren.distance) this.place(this.siren, dx, dy, distance, closing, v.kind);
      if (v.rail?.gong && distance < this.gong.distance) this.place(this.gong, dx, dy, distance, closing, v.kind);
      if (distance >= EARSHOT_M) continue;
      const source = sourceOf(v),
        level = source.level * falloff(distance) * (0.35 + 0.65 * Math.min(1, Math.abs(speed) / 12));
      const h = this.slotFor(v, source, level);
      if (!h) continue;
      h.seen = true;
      h.distance = distance;
      h.pan = this.panOf(dx, dy, distance);
      h.closing = closing;
      h.speed = Math.abs(speed);
      h.level = level;
      this.follow(h, v, ego, t);
    }
    for (const h of heard)
      if (!h.seen && h.vehicle) {
        h.vehicle = null;
        h.reset();
      }
  }

  place(sound, dx, dy, distance, closing, kind) {
    sound.distance = distance;
    sound.pan = this.panOf(dx, dy, distance);
    sound.closing = closing;
    sound.kind = kind;
    sound.x = this.x + dx;
    sound.y = this.y + dy;
  }

  // The voice for a vehicle: the one it has, a free one, or the quietest's if this is clearly louder.
  slotFor(vehicle, source, level) {
    let quietest = null;
    for (const h of this.vehicles) {
      if (h.vehicle === vehicle) return h;
      if (!quietest || (h.vehicle ? h.level : -1) < (quietest.vehicle ? quietest.level : -1)) quietest = h;
    }
    if (quietest.vehicle && level < quietest.level * 1.6) return null;
    quietest.reset();
    quietest.vehicle = vehicle;
    quietest.source = source;
    quietest.serial = ++this.serial;
    return quietest;
  }

  // What a vehicle in earshot does that makes a sound of its own.
  follow(h, v, ego, t) {
    if (h.speed > 2.5) h.moved = true;
    if (h.speed < 0.25) {
      if (h.moved && h.source.heavy && !h.source.blade) this.emit("air", v.x, v.y);
      h.moved = false;
      if (h.stoodAt === -Infinity) h.stoodAt = t;
    } else if (h.speed > 0.6) {
      // (a streetcar rings its gong as it pulls away from a stop)
      if (v.kind === "streetcar" && t - h.stoodAt > 4 && t >= this.nextTram) {
        this.nextTram = t + TRAM_AGAIN_S;
        this.emit("tram", v.x, v.y);
      }
      h.stoodAt = -Infinity;
    }
    // A cyclist close by, coming up on the car or about to be passed by it, rings once.
    if (v.kind === "bike" && h.distance < BIKE_M && t >= this.nextBike && this.lastBike !== v) {
      if (h.speed > 1.5 && h.closing > 0.6 && Math.abs(ego.v || 0) > 0.3) {
        this.nextBike = t + BIKE_AGAIN_S;
        this.lastBike = v;
        this.emit("bike", v.x, v.y);
      }
    }
  }

  // The bell of the nearest level crossing with a train ringing its way toward it: the one whose lamps
  // flash (render/rail.js crossingActive).
  hearCrossing() {
    this.crossing.distance = Infinity;
    if (!(this.gong.distance < Infinity)) return;
    this.tracks ??= railIndex(this.map).crossings;
    for (const c of this.tracks) {
      const dx = c.x - this.x,
        dy = c.y - this.y,
        distance = Math.hypot(dx, dy);
      if (distance >= Math.min(CROSSING_M, this.crossing.distance)) continue;
      if (Math.hypot(c.x - this.gong.x, c.y - this.gong.y) > GONG_M + 40) continue;
      const closing = distance > 0.5 ? (this.vx * dx + this.vy * dy) / distance : 0;
      this.place(this.crossing, dx, dy, distance, closing, "crossing");
    }
  }

  hearDoors(world) {
    const doors = world.parked?.activeDoors;
    if (!doors?.length) return;
    for (const door of doors) {
      const stage = this.doors.get(door) ?? 0;
      if (stage === 2 || !Number.isFinite(door.x)) continue;
      const near = Math.abs(door.x - this.x) < DOOR_M && Math.abs(door.y - this.y) < DOOR_M;
      if (stage === 0) {
        this.doors.set(door, 1);
        if (near && door.t < 0.6) this.emit("doorOpen", door.x, door.y);
      } else if (door.t > 1.5 && door.angle < 0.12) {
        this.doors.set(door, 2);
        if (near) this.emit("doorShut", door.x, door.y);
      }
    }
  }

  hearGeese(world, t) {
    const gaggles = world.geese?.gaggles;
    if (!gaggles?.length || t < this.nextGoose) return;
    for (const g of gaggles) {
      const lead = g.geese?.[0];
      if (!lead || Math.abs(lead.x - this.x) > GEESE_M || Math.abs(lead.y - this.y) > GEESE_M) continue;
      this.nextGoose = t + 2.4 + 4 * this.random();
      this.emit("goose", lead.x, lead.y, 0.6 + 0.4 * this.random());
      return;
    }
  }

  // The trees overhead: how leafy the place is, 0 (none) to 1 (an avenue), counted as the car crosses from
  // one 30 m square to the next.
  lookAround(world, ego) {
    const cell = cellOf(ego.x, ego.y);
    if (cell === this.cell) return;
    this.cell = cell;
    if (!this.treeCount) {
      this.treeCount = new Map();
      for (const tree of sceneryFor(world.map).trees ?? []) {
        const key = cellOf(tree.x, tree.y);
        this.treeCount.set(key, (this.treeCount.get(key) ?? 0) + 1);
      }
    }
    let n = 0;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) n += this.treeCount.get(cellOf(ego.x + i * CELL_M, ego.y + j * CELL_M)) ?? 0;
    this.trees = Math.min(1, n / 28);
  }

  // The humps, potholes and rails about the car, looked up again every few metres.
  findBumps(world, ego) {
    const at = this.bumpsAt;
    if (at && Math.abs(ego.x - at[0]) < REFRESH_M && Math.abs(ego.y - at[1]) < REFRESH_M) return;
    this.bumpsAt = [ego.x, ego.y];
    const found = [];
    for (const { device, h, w } of this.map.calmingGrid?.get(`${Math.floor(ego.x / 20)},${Math.floor(ego.y / 20)}`) ??
      []) {
      const kind = deviceOf(device);
      found.push({ ref: device, x: device.x, y: device.y, half: w, along: h, mps: kind.mps, depth: kind.height });
    }
    if (world.potholes?.list?.length)
      for (const h of world.potholes.near(ego.x, ego.y, BUMPS_M))
        found.push({ ref: h, x: h.x, y: h.y, half: h.b, along: null, mps: 5.5, depth: h.depth });
    if (this.map.rail) {
      this.tracks ??= railIndex(this.map).crossings;
      for (const c of this.tracks)
        if (Math.abs(c.x - ego.x) < BUMPS_M && Math.abs(c.y - ego.y) < BUMPS_M)
          found.push({ ref: c, x: c.x, y: c.y, half: 7, along: null, mps: 14, depth: 0.05, rail: true });
    }
    found.length = Math.min(found.length, MAX_BUMPS);
    // (one already being followed keeps how far off it was)
    const fronts = new Float32Array(MAX_BUMPS).fill(NaN),
      rears = new Float32Array(MAX_BUMPS).fill(NaN);
    found.forEach((bump, i) => {
      const before = this.bumps.findIndex((b) => b.ref === bump.ref);
      if (before >= 0) {
        fronts[i] = this.fronts[before];
        rears[i] = this.rears[before];
      }
    });
    this.bumps = found;
    this.fronts = fronts;
    this.rears = rears;
  }

  // Each axle as it goes over one, harder the faster the car is for it and the deeper it is.
  feelBumps(ego, fresh) {
    const { bumps, fronts, rears } = this;
    if (!bumps.length) return;
    const c = Math.cos(ego.psi),
      s = Math.sin(ego.psi),
      base = ego.spec?.wheelbase ?? 2.7,
      half = (ego.spec?.track ?? 1.6) / 2,
      speed = Math.abs(ego.v || 0);
    for (let i = 0; i < bumps.length; i++) {
      const b = bumps[i],
        dx = b.x - ego.x,
        dy = b.y - ego.y,
        rear = dx * c + dy * s,
        front = rear - base,
        across = dx * s - dy * c;
      const wasFront = fronts[i],
        wasRear = rears[i];
      fronts[i] = front;
      rears[i] = rear;
      if (fresh || speed < 0.4) continue;
      const wide = b.along !== null || b.rail;
      const under = wide
        ? Math.abs(across) < b.half + 1 && (b.along === null || Math.abs(Math.cos(ego.psi - b.along)) > 0.7)
        : Math.min(Math.abs(across - half), Math.abs(across + half)) < b.half + 0.12;
      if (!under) continue;
      const hard = Math.min(1, 0.22 + 0.5 * (speed / b.mps) ** 1.4 * (b.depth / 0.075));
      const pan = wide ? 0 : Math.sign(across) * 0.35;
      if (crossed(wasFront, front)) this.bump(hard, pan, b.rail);
      if (crossed(wasRear, rear)) this.bump(hard * 0.8, pan, b.rail);
    }
  }
  bump(level, pan, rail) {
    if (this.eventCount >= MAX_EVENTS) return;
    const ev = this.events[this.eventCount++];
    ev.name = rail ? "rails" : "bump";
    ev.distance = 0;
    ev.pan = pan;
    ev.level = level;
  }
}
