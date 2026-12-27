// The browser side of the feature registry (docs/feature-interface.md). The simulation registry
// (sim/features/index.js) loads in Node without Three.js, so a record only says where its render module is:
//
//   view: () => import(RENDER_MODULE)        (the path of render/geese.js, say, from the record's file)
//
// This adapter loads those modules once and reads the `view` each exports. It draws traffic, parked cars
// and people itself and never names a feature: whatever a feature draws, it declares in its own view.
//
// A view (every field optional; `order` places it among the other features' and is unique within a field):
//   scenery     { order, build(map) }               scenery of the map alone, added before the World exists
//   mount       { order, run({ view, scene, world, map }), frame?(mounted, { view, world, fleet, people,
//               camera, dt, lightsOn, t, seek, drawDt, cut }), signals?(mounted), end?(mounted) }
//               `run` returns null while the feature is off, or what it mounted, kept under the record's key for
//               its notices to read; `frame` then runs once a frame, and `signals` as the signal lamps change.
//               What it adds to `scene`, then or later, goes with the drive (drive-stage.js); `end` takes away
//               anything it put elsewhere on the page
//   vehicles    { [kind]: { create(vehicle), sync(mesh, pose, dt, t, lightsOn, replay), roadEffects?, onRails?,
//               minimap? } }   the mesh and animator of a kind of traffic. `roadEffects: false` leaves it out
//               of the road effects below, `onRails: true` tells them it runs on rails, and `minimap` marks
//               it on the minimap as "emergency" or "transit" (an ordinary dot otherwise).
//   traffic     { order, list(world), after?(mesh, actor), minimap? }   road users it keeps outside the
//               fleet, drawn and interpolated as traffic (`list` is also read from a replay's next
//               checkpoint); `after` runs once the mesh is in place, `minimap` shows them on the minimap
//   parked      { order, flag?, create?(car, world), sync?(world, meshOf, { dt, t, lightsOn, camera, replay }) }
//               a parked car with `car[flag]` set gets a mesh of its own instead of a place in the batch.
//               `create` returns it, placed (or null to leave it to the next feature, then to an ordinary
//               car), and `sync` animates the feature's own each frame (`meshOf(car)` finds one).
//   car         { order, pose?(world, vehicle, pose), effect?(world, mesh, vehicle) }   ordinary cars in
//               traffic: fields added to the pose they are drawn from, and an effect after they are drawn
//   ego         { order, pose(world, pose) }        fields added to the pose the driven car is drawn from
//   roadEffect  { order, run(world, mesh, pose, dt, { onRails }) }   what the road does to a vehicle's mesh
//               (the adapter levels `rotation.z` first, so effects compose in order)
//   person      { order, mount(mesh, person), sync(mesh, person, world, t) }   something a person carries
//   transientPeople  [prefix, ...]                  ids of people who come and go, whose meshes are retired
//                                                   once they leave
import { actorTime, resetActorMotion, rollWheels } from "./actor-motion.js";
import { retireActor } from "./actor-resources.js";
import { createPersonMesh, peopleAhead, syncPerson } from "./people.js";
import { DriveStage } from "./drive-stage.js";
import { shapesDone } from "./paint-ahead.js";
import { FootContacts } from "./foot-contacts.js";
import { addHeadGlare } from "./head-glare.js";
import { VehicleDetail } from "./coachwork.js";
import { posed, unseen } from "./frame-scene.js";
import { Reach } from "./reach.js";
import { TrafficCarBatches } from "./traffic-cars.js";
import {
  createCarMesh,
  syncCar,
  buildParkedCars,
  parkedCarSteps,
  parkedSteer,
  createBikeMesh,
  ridersAhead,
  syncBike,
  hideParkedCar,
  restoreParkedCar,
  createDoorMesh,
  syncDoor,
} from "./cars.js";
import { Vector3 } from "three";
import { capturePose, interpolatePose } from "../sim/interpolate.js";
import { CHANGE_LOG } from "../sim/parking.js";
import { FEATURE_VIEWS } from "../sim/features/index.js";

const carView = {
  create: (car, seed = car.id) => createCarMesh(car.color, seed, car.style ?? null),
  sync: syncCar,
};

// (a bicycle keeps to its own line over humps and holes)
const bikeView = {
  create: (bike, weather) => createBikeMesh(bike.color, bike.id, weather),
  sync: syncBike,
  roadEffects: false,
};

const ORDERED = {
  scenery: ["order", "build"],
  mount: ["order", "run", "frame", "signals", "end"],
  traffic: ["order", "list", "after", "minimap"],
  parked: ["order", "flag", "create", "sync"],
  car: ["order", "pose", "effect"],
  ego: ["order", "pose"],
  roadEffect: ["order", "run"],
  person: ["order", "mount", "sync"],
};
const REQUIRED = {
  scenery: ["build"],
  mount: ["run"],
  traffic: ["list"],
  ego: ["pose"],
  roadEffect: ["run"],
  person: ["mount", "sync"],
};
const VEHICLE_FIELDS = ["create", "sync", "roadEffects", "onRails", "minimap"];
const MINIMAP_MARKS = ["emergency", "transit"];
const RESERVED = ["update", "updateSignals", "end"];

function viewProblem(key, view) {
  if (!view || typeof view !== "object") return "its render module exports no `view`";
  if (RESERVED.includes(key)) return "its key is a name the adapter uses";
  for (const [field, value] of Object.entries(view)) {
    if (field === "transientPeople") {
      if (!Array.isArray(value) || !value.every((prefix) => typeof prefix === "string" && prefix))
        return "transientPeople must list id prefixes";
    } else if (field === "warm") {
      if (typeof value !== "function") return "warm must be a function";
    } else if (field === "vehicles") {
      for (const [kind, adapter] of Object.entries(value)) {
        const unknown = Object.keys(adapter).find((name) => !VEHICLE_FIELDS.includes(name));
        if (unknown) return `vehicles.${kind} has an unknown field "${unknown}"`;
        if (typeof adapter.create !== "function" || typeof adapter.sync !== "function")
          return `vehicles.${kind} needs create and sync`;
        if (adapter.minimap !== undefined && !MINIMAP_MARKS.includes(adapter.minimap))
          return `vehicles.${kind}.minimap must be one of ${MINIMAP_MARKS.join(", ")}`;
      }
    } else if (Object.hasOwn(ORDERED, field)) {
      const unknown = Object.keys(value).find((name) => !ORDERED[field].includes(name));
      if (unknown) return `${field} has an unknown field "${unknown}"`;
      if (!Number.isSafeInteger(value.order)) return `${field}.order must be an integer`;
      for (const name of ORDERED[field]) {
        if (name === "order" || name === "flag" || name === "minimap") continue;
        if (value[name] === undefined && !REQUIRED[field]?.includes(name)) continue;
        if (typeof value[name] !== "function") return `${field} needs a ${name} function`;
      }
      if (field === "parked") {
        if (!value.create !== !value.flag) return "parked needs a flag and a create function together";
        if (value.flag !== undefined && (typeof value.flag !== "string" || !value.flag))
          return "parked.flag must name a field of a parked car";
        if (!value.create && !value.sync) return "parked needs create or sync";
      }
    } else return `has an unknown field "${field}"`;
  }
  return null;
}

// Every feature's declarations, each list in the order its features asked for.
export function compileViews(views) {
  const out = { vehicles: new Map([["bike", bikeView]]), transient: [], minimapMarks: new Map(), warm: [] };
  for (const { key, view } of views) {
    const problem = viewProblem(key, view);
    if (problem) throw new Error(`Feature views: ${key}: ${problem}.`);
  }
  for (const field of Object.keys(ORDERED)) {
    const list = views
      .filter(({ view }) => view[field])
      .map(({ key, view }) => ({ key, ...view[field] }))
      .sort((a, b) => a.order - b.order);
    for (let i = 1; i < list.length; i++)
      if (list[i].order === list[i - 1].order)
        throw new Error(`Feature views: ${list[i].key}: ${field} order ${list[i].order} is ${list[i - 1].key}'s.`);
    out[field] = list;
  }
  for (const { key, view } of views) {
    for (const [kind, adapter] of Object.entries(view.vehicles ?? {})) {
      if (out.vehicles.has(kind))
        throw new Error(`Feature views: ${key}: the vehicle kind "${kind}" is already drawn.`);
      out.vehicles.set(kind, adapter);
      if (adapter.minimap) out.minimapMarks.set(kind, adapter.minimap);
    }
    out.transient.push(...(view.transientPeople ?? []));
    if (view.warm) out.warm.push(view.warm);
  }
  out.parkedOwn = out.parked.filter((entry) => entry.flag);
  const flags = out.parkedOwn.map((entry) => entry.flag);
  if (new Set(flags).size !== flags.length) throw new Error("Feature views: two features share a parked flag.");
  return out;
}

export async function loadViews(registered = FEATURE_VIEWS) {
  return compileViews(await Promise.all(registered.map(async ({ key, load }) => ({ key, view: (await load()).view }))));
}

// (the registry is complete before any view loads, and the views before anything is mounted)
const VIEWS = await loadViews();

export function mountFeatureScenery(view, map) {
  for (const { build } of VIEWS.scenery) view.addScenery(build(map));
}

export function mountFeatureViews(view, world, stage = new DriveStage(view)) {
  // (a worker shapes the people while the page mounts these and the parked cars, for mountActorViews)
  peopleAhead(world.crowd.list, world.weather);
  ridersAhead(
    world.npcs.filter((n) => n.kind === "bike").map((bike) => bike.id),
    world.weather,
  );
  const handles = {},
    live = [];
  for (const mount of VIEWS.mount) {
    const before = view.scene.children.length;
    const mounted = mount.run({ view, scene: stage.scene, world, map: world.map }) ?? null;
    // (what a feature adds to the scene unnamed takes its key, so render profiles can say whose it is)
    for (const child of stage.adopt(before)) if (!child.name) child.name = `feature ${mount.key}`;
    handles[mount.key] = mounted;
    if (mounted) live.push({ mount, mounted });
  }
  return {
    ...handles,
    updateSignals() {
      for (const { mount, mounted } of live) mount.signals?.(mounted);
    },
    end() {
      for (const { mount, mounted } of live.splice(0)) mount.end?.(mounted);
    },
    update(fleet, people, dt, lightsOn, { t = world.t, seek = false, drawDt = dt, cut = false } = {}) {
      const frame = { view, world, fleet, people, camera: view.camera, dt, lightsOn, t, seek, drawDt, cut };
      for (const { mount, mounted } of live) mount.frame?.(mounted, frame);
    },
  };
}

const ON_ROAD = Object.freeze({ onRails: false }),
  ON_RAILS = Object.freeze({ onRails: true });
function updateRoadEffects(world, mesh, pose, dt, adapter = carView) {
  mesh.rotation.z = 0;
  const context = adapter.onRails === true ? ON_RAILS : ON_ROAD;
  for (const effect of VIEWS.roadEffect) effect.run(world, mesh, pose, dt, context);
}

const hasIndividualMesh = (car) => VIEWS.parkedOwn.some(({ flag }) => car[flag]);
const parkedKeys = ["x", "y", "psi", "color", "style", "kind", ...VIEWS.parkedOwn.map(({ flag }) => flag)];
const parkedLook = (car) => parkedKeys.map((key) => car[key]);
const sameParkedLook = (look, car) => parkedKeys.every((key, i) => look[i] === car[key]);

function createParkedActor(car, world, seed) {
  for (const { flag, create } of VIEWS.parkedOwn) {
    const mesh = car[flag] ? create(car, world) : null;
    if (mesh) return mesh;
  }
  const mesh = carView.create(car, seed);
  rollWheels(mesh.userData, car, 0, mesh.userData.tire);
  mesh.position.set(car.x, 0, -car.y);
  mesh.rotation.y = car.psi;
  mesh.userData.tail.emissiveIntensity = 0;
  return mesh;
}

// People farther from the camera than this stop casting a shadow (and start again inside the nearer
// distance): past it a person's shadow falls in the far cascade, a few texels wide, while each caster
// costs a draw in every cascade that holds it.
export const PEOPLE_SHADOW_M = [72, 80];
const shadowDefaults = new WeakMap();
export function setShadowCasting(root, on) {
  if ((root.userData.castsShadow ?? true) === on) return false;
  root.userData.castsShadow = on;
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (!shadowDefaults.has(o)) shadowDefaults.set(o, o.castShadow);
    o.castShadow = on && shadowDefaults.get(o);
  });
  return true;
}

const lookKeys = ["kind", "color", "style", "ref", "headsign"];
const vehicleLook = (vehicle) => lookKeys.map((key) => vehicle[key]);
const sameVehicleLook = (look, vehicle) => lookKeys.every((key, i) => look[i] === vehicle[key]);

function indexReplay(list) {
  return list && new Map(list.map((actor) => [actor.id, actor]));
}

export function replayActorPose(actor, next, alpha) {
  if (!next || next.kind !== actor.kind) return actor;
  const pose = interpolatePose(next, actor, alpha);
  // If the interpolation rejected a jump, keep the current checkpoint visible until it advances.
  if (pose === next) return actor;
  // Geometry moves smoothly. Lights, doors and other state changes belong to the current checkpoint.
  const result = { ...actor, x: pose.x, y: pose.y, psi: pose.psi };
  // The parked wheels straighten over half a second, a whole checkpoint.
  // Only their visual pose needs the countdown between those two samples.
  if (actor.pull?.wait > 0.5 && Number.isFinite(next.pull?.wait)) {
    const wait = actor.pull.wait + (next.pull.wait - actor.pull.wait) * Math.max(0, Math.min(1, alpha));
    result.pull = { ...actor.pull, wait };
  }
  return result;
}

function actorPose(actor, previous, alpha, next, replayAlpha) {
  if (next) return replayActorPose(actor, next.get(actor.id), replayAlpha);
  return interpolatePose(actor, previous.get(actor.id), alpha);
}

// A pedestrian's phase is measured in metres. Interpolate it with the
// displayed position, including between replay checkpoints. The actor
// itself must never change, and a rejected teleport keeps its own phase.
function walkingPose(actor, previous, alpha, next, replayAlpha) {
  const pose = actorPose(actor, previous, alpha, next, replayAlpha);
  if (pose === actor) return actor;
  const start = (next ? actor : previous.get(actor.id))?.phase;
  const end = (next ? next.get(actor.id) : actor)?.phase;
  const mix = next ? replayAlpha : alpha;
  if (Number.isFinite(start) && Number.isFinite(end) && Number.isFinite(mix))
    pose.phase = start + (end - start) * Math.max(0, Math.min(1, mix));
  return pose;
}

// How far from its place on the ground a vehicle draws anything (m): a car's body and lamps (its painted
// pool of light, where the road does not light itself, reaches further), a bicycle, and any other vehicle.
const CAR_REACH_M = 9,
  POOL_REACH_M = 60,
  BIKE_REACH_M = 4,
  REACH_M = 40;
function reachOf(adapter, mesh) {
  if (adapter === bikeView) return BIKE_REACH_M;
  if (adapter !== carView) return REACH_M;
  return mesh.userData.pool?.visible ? POOL_REACH_M : CAR_REACH_M;
}

const cameraAt = new Vector3();
// (a parked car a feature draws itself gets a mesh each, in mountActorViews)
const batchedCars = (world) => world.parked.list.filter((car) => !hasIndividualMesh(car));

// The parked cars mountActorViews takes ready made, in steps (slices.js), and with them any that are only
// scenery (the cars in the lots of yards.js).
export const parkedActorSteps = (world, scenery = []) => parkedCarSteps(batchedCars(world).concat(scenery));

export function mountActorViews(view, world, fleet, batch = null, stage = new DriveStage(view)) {
  const batched = batchedCars(world);
  batch ??= buildParkedCars(batched);
  stage.addScenery(batch);
  const initialInstances = new Map(
    batched.map((car) => [
      car.id,
      { look: parkedLook(car), handles: batch.userData.instances.get(car), visible: true },
    ]),
  );
  // (a mesh per person, by id: some come and go)
  const pedMeshes = new Map();
  const contacts = new FootContacts(stage.scene);
  const pedMesh = (p) => {
    if (!pedMeshes.has(p.id)) {
      const m = createPersonMesh(p.look, { child: !!p.child, worker: !!p.worker, weather: world.weather });
      for (const carried of VIEWS.person) carried.mount(m, p);
      stage.scene.add(m);
      pedMeshes.set(p.id, m);
    }
    return pedMeshes.get(p.id);
  };
  world.crowd.list.forEach(pedMesh);
  const npcMeshes = new Map();
  const trafficBatches = new TrafficCarBatches(stage.scene, {
    camera: view.camera,
    farRange: () => view.farRange?.("traffic") ?? null,
  });
  const parkedMeshes = new Map();
  const parkedMesh = (car) => parkedMeshes.get(car.id)?.mesh;
  // A departing car gets a new traffic ID. Most bays carry an explicit
  // style. For the rest the old ID chose the body. Match the stationary
  // handoff at the axle and keep the seed and wheel pose across seeks.
  // No Vehicle references from the recording belong in this map.
  const departures = new Map();
  function departure(car) {
    const prior = departures.get(car.id);
    return prior?.color === car.color && prior?.style === car.style ? prior : null;
  }
  const bodySeed = (car) => departure(car)?.id ?? car.id;
  function departingCar(car) {
    if (car.pull && !car.pull.moving) {
      const bay = world.parked.removed.findLast(
        (p) => p.x === car.x && p.y === car.y && p.color === car.color && p.style === car.style,
      );
      if (bay) {
        const initial = initialInstances.get(bay.id);
        const angle = initial && sameParkedLook(initial.look, bay) ? parkedSteer(bay) : (bay.delta ?? 0);
        const id = bodySeed(bay);
        departures.delete(car.id);
        departures.set(car.id, { id, angle, color: car.color, style: car.style });
        if (departures.size > CHANGE_LOG) {
          for (const key of departures.keys()) {
            if (key === car.id || parkedMeshes.has(key) || npcMeshes.has(key)) continue;
            departures.delete(key);
            if (departures.size <= CHANGE_LOG) break;
          }
        }
      }
    }
    const prior = departure(car);
    const mesh = carView.create(car, prior?.id);
    mesh.userData.parkedAngle = prior?.angle ?? 0;
    return mesh;
  }
  // (a bus or a truck is drawn by its distance: coachwork.js)
  function addVehicle(mesh) {
    const detail = new VehicleDetail(mesh);
    if (!detail.parts.length) return stage.scene.add(mesh);
    mesh.add(detail);
    stage.addScenery(mesh);
  }
  let reconciled = null;
  let lastVehicleTime = world.t;
  let resetNewActors = false;
  const doorMeshes = new Map();
  const previousCars = new Map(),
    previousPeople = new Map();
  function reconcileParked() {
    // Replays restore fresh actor objects. Match the batched cars by ID and their original pose and look.
    const current = new Map(world.parked.list.map((car) => [car.id, car]));
    for (const [id, instance] of initialInstances) {
      const car = current.get(id);
      const visible = !!car && sameParkedLook(instance.look, car);
      if (visible !== instance.visible) {
        (visible ? restoreParkedCar : hideParkedCar)(instance.handles);
        instance.visible = visible;
      }
      if (visible) current.delete(id);
    }
    for (const [id, { mesh, look }] of parkedMeshes) {
      const car = current.get(id);
      if (car && sameParkedLook(look, car)) {
        current.delete(id);
      } else {
        retireActor(mesh);
        parkedMeshes.delete(id);
      }
    }
    for (const car of current.values()) {
      const mesh = createParkedActor(car, world, bodySeed(car));
      addVehicle(mesh);
      parkedMeshes.set(car.id, { mesh, look: parkedLook(car), individual: hasIndividualMesh(car) });
    }
    const { list, revision } = world.parked;
    reconciled = { list, length: list.length, revision };
  }

  const parkedChanged = () =>
    !reconciled ||
    reconciled.list !== world.parked.list ||
    reconciled.length !== world.parked.list.length ||
    reconciled.revision !== world.parked.revision;

  // traffic changes as parked cars pull out and far-off cars leave: keep a mesh per vehicle
  const syncFleetMeshes = () => {
    const ids = new Set();
    // (the road users features keep outside the fleet too)
    for (const group of trafficGroups()) {
      for (const n of group) {
        ids.add(n.id);
        const previous = npcMeshes.get(n.id);
        if (previous && sameVehicleLook(previous.look, n)) continue;
        const adapter = VIEWS.vehicles.get(n.kind) ?? carView;
        if (previous) {
          retireActor(previous.mesh);
          previousCars.delete(n.id);
        }
        const mesh = adapter === carView ? departingCar(n) : adapter.create(n, world.weather);
        if (resetNewActors) resetActorMotion(mesh);
        if (adapter !== bikeView) addHeadGlare(mesh);
        addVehicle(mesh);
        npcMeshes.set(n.id, { adapter, mesh, look: vehicleLook(n) });
      }
    }
    for (const [id, { mesh }] of npcMeshes)
      if (!ids.has(id)) {
        retireActor(mesh);
        npcMeshes.delete(id);
        previousCars.delete(id);
      }
    if (parkedChanged()) reconcileParked();
    const doors = new Set();
    for (const door of world.parked.activeDoors) {
      doors.add(door.id);
      if (!doorMeshes.has(door.id)) {
        const m = createDoorMesh(door.owner, door, bodySeed(door.owner));
        stage.scene.add(m);
        doorMeshes.set(door.id, m);
      }
      syncDoor(doorMeshes.get(door.id), door);
    }
    for (const [id, m] of doorMeshes)
      if (!doors.has(id)) {
        retireActor(m);
        doorMeshes.delete(id);
      }
    resetNewActors = false;
  };
  const reach = new Reach(view);
  const beside = []; // the road users features keep outside the fleet, as last drawn
  let ego = null,
    placed = false;

  // Whether any camera could show an actor. One that none can is left where it is (frame-scene.js).
  function shows(mesh, radius) {
    if (reach.sees(mesh.position.x, mesh.position.z, radius)) return true;
    unseen.add(mesh);
    return false;
  }

  // Collect only after every callback succeeds, so an interrupted update leaves no pending parts.
  // (bicycles, in the fleet or kept beside it, share the batches too)
  // Joining a batch places every part, and nothing moves them again before the frame is drawn.
  function placeVehicles() {
    posed.clear();
    unseen.clear();
    joinEgo();
    for (const n of fleet.vehicles) {
      const { mesh, adapter } = npcMeshes.get(n.id);
      if (!shows(mesh, reachOf(adapter, mesh))) continue;
      if (adapter === carView && (n.kind == null || n.kind === "car")) trafficBatches.add(mesh);
      else if (adapter === bikeView) trafficBatches.addBike(mesh);
      else {
        trafficBatches.addGlows(mesh);
        continue;
      }
      posed.add(mesh);
    }
    for (const { mesh, adapter } of beside) {
      if (!shows(mesh, reachOf(adapter, mesh))) continue;
      // (a car kept beside the fleet draws its own parts, but its glows join the fleet's)
      if (adapter !== bikeView) {
        trafficBatches.addGlows(mesh);
        continue;
      }
      trafficBatches.addBike(mesh);
      posed.add(mesh);
    }
    // A feature can place parts in world space under an untranslated root. Cull those parts individually.
    for (const { mesh, individual } of parkedMeshes.values())
      if (individual || shows(mesh, REACH_M)) trafficBatches.thin(mesh);
    trafficBatches.flush();
  }

  const joinEgo = () => {
    if (ego?.userData.body && ego.userData.wheels) trafficBatches.add(ego);
  };

  // A frame may be drawn from somewhere else than its actors were placed for: a still at another shape,
  // a profiler's camera, or a sun that moved. Place them again if that brings any into reach.
  view.actorsInReach = () => {
    if (!placed || !unseen.size || !reach.look()) return;
    for (const mesh of unseen)
      if (reach.sees(mesh.position.x, mesh.position.z, POOL_REACH_M)) {
        placeVehicles();
        return;
      }
  };

  const trafficGroups = () => [fleet.vehicles, ...VIEWS.traffic.map(({ list }) => list(world) ?? [])];
  syncFleetMeshes();
  shapesDone(); // (whoever comes later is shaped as they come)

  return {
    people: pedMeshes,
    sync: syncFleetMeshes,
    // A mesh of each actor the enabled features may bring in later, to precompile (precompile.js).
    samples: () => VIEWS.warm.flatMap((make) => make({ world, fleet }) ?? []),
    // Make the batches the fleet and the driven car draw with, before anything is placed, so that the
    // precompile finds them: a batch's program is not its parts' own.
    makeBatches(egoMesh) {
      for (const n of fleet.vehicles) {
        const { mesh, adapter } = npcMeshes.get(n.id);
        if (adapter === carView && (n.kind == null || n.kind === "car")) trafficBatches.add(mesh);
        else if (adapter === bikeView) trafficBatches.addBike(mesh);
      }
      ego = egoMesh;
      joinEgo();
      trafficBatches.flush();
    },
    minimapMarks: VIEWS.minimapMarks,
    // The vehicles the minimap shows: the fleet, and the road users features keep outside it.
    minimapVehicles() {
      let all = null;
      for (const { list, minimap } of VIEWS.traffic) {
        const extra = minimap ? list(world) : null;
        if (extra?.length) (all ??= [...fleet.vehicles]).push(...extra);
      }
      return all ?? fleet.vehicles;
    },
    capture() {
      for (const group of trafficGroups())
        for (const actor of group) previousCars.set(actor.id, capturePose(actor, previousCars.get(actor.id)));
      for (const p of world.crowd.list) {
        const pose = capturePose(p, previousPeople.get(p.id));
        pose.phase = p.phase;
        previousPeople.set(p.id, pose);
      }
    },
    restore(egoMesh, seek = true) {
      if (seek || world.t < lastVehicleTime || world.t - lastVehicleTime > 1) {
        resetNewActors = true;
        if (egoMesh) resetActorMotion(egoMesh);
        for (const { mesh } of npcMeshes.values()) resetActorMotion(mesh);
        for (const { mesh } of parkedMeshes.values()) resetActorMotion(mesh);
        for (const mesh of pedMeshes.values()) mesh.userData.lastT = null;
      }
      previousCars.clear();
      previousPeople.clear();
      reconcileParked();
      for (const mesh of doorMeshes.values()) retireActor(mesh);
      doorMeshes.clear();
    },
    updateEgo(egoMesh, renderEgo, dt, lightsOn, t = world.t, replay = false) {
      for (const { pose } of VIEWS.ego) renderEgo = pose(world, renderEgo);
      syncCar(egoMesh, renderEgo, dt, t, lightsOn, replay);
      updateRoadEffects(world, egoMesh, renderEgo, dt);
      // (the driven car's parts join the traffic batches, flushed with the fleet in updateVehicles)
      ego = reach.lamp = egoMesh;
      return renderEgo;
    },
    updateVehicles(dt, lightsOn, alpha, replayNext, replayAlpha, visitRoadVehicle, replay = !!replayNext) {
      lastVehicleTime = world.t;
      const t = actorTime(world.t, replayNext?.world.t, replayAlpha);
      const fleetNext = indexReplay(replayNext?.fleet.vehicles);
      for (const n of fleet.vehicles) {
        let pose = actorPose(n, previousCars, alpha, fleetNext, replayAlpha);
        const { mesh, adapter } = npcMeshes.get(n.id);
        const car = adapter === carView;
        if (car) for (const drawn of VIEWS.car) if (drawn.pose) pose = drawn.pose(world, n, pose);
        adapter.sync(mesh, pose, dt, t, lightsOn, replay);
        if (adapter.roadEffects !== false) updateRoadEffects(world, mesh, pose, dt, adapter);
        if (car) for (const drawn of VIEWS.car) drawn.effect?.(world, mesh, n);
        if (visitRoadVehicle && adapter.roadEffects !== false && !adapter.onRails) visitRoadVehicle(pose);
      }
      beside.length = 0;
      for (const { list, after } of VIEWS.traffic) {
        const next = indexReplay(replayNext && list(replayNext.world));
        for (const n of list(world) ?? []) {
          const pose = actorPose(n, previousCars, alpha, next, replayAlpha);
          const entry = npcMeshes.get(n.id);
          if (!entry) continue;
          entry.adapter.sync(entry.mesh, pose, dt, t, lightsOn, replay);
          after?.(entry.mesh, n);
          beside.push(entry);
          if (visitRoadVehicle && entry.adapter.roadEffects !== false && !entry.adapter.onRails) visitRoadVehicle(pose);
        }
      }
      reach.look();
      placeVehicles();
      const frame = { dt, t, lightsOn, camera: view.camera, replay };
      for (const { sync } of VIEWS.parked) sync?.(world, parkedMesh, frame);
      placed = true;
    },
    updatePeople(alpha, replayNext, replayAlpha, weather = world.weather) {
      const here = new Set();
      const next = indexReplay(replayNext?.world.crowd.list);
      const t = actorTime(world.t, replayNext?.world.t, replayAlpha);
      const eye = view.camera.getWorldPosition(cameraAt);
      const [inward, outward] = PEOPLE_SHADOW_M;
      contacts.begin();
      for (const p of world.crowd.list) {
        here.add(p.id);
        const mesh = pedMesh(p);
        syncPerson(mesh, walkingPose(p, previousPeople, alpha, next, replayAlpha), view.camera, weather, t);
        for (const carried of VIEWS.person) carried.sync(mesh, p, world, t);
        // (someone too far to be drawn at all keeps the setting until they are drawn again)
        if (!mesh.visible) continue;
        const d2 = mesh.position.distanceToSquared(eye);
        contacts.add(mesh, d2);
        const casting = mesh.userData.castsShadow ?? true;
        if (casting ? d2 > outward * outward : d2 < inward * inward) setShadowCasting(mesh, !casting);
      }
      contacts.flush();
      for (const [id, m] of pedMeshes)
        if (!here.has(id)) {
          m.visible = false;
          if (VIEWS.transient.some((prefix) => id.startsWith(prefix))) {
            retireActor(m);
            pedMeshes.delete(id);
            previousPeople.delete(id);
          }
        }
    },
  };
}
