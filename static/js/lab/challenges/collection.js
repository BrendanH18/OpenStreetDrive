// The crew waits at the back of a stopped garbage truck. At the trigger one worker
// fetches bins from the near kerb and one crosses behind the truck to the far kerb.
import { projectPoint } from "../../map/mapdata.js";
import { COLLECTION_TRUCK } from "../../sim/vehicle.js";
import { NpcPath } from "../../sim/npc.js";
import { truckSites } from "../../sim/collection-truck.js";
import { rng } from "../../common.js";
import { placeVanTraffic, releaseVanTraffic, stoppedVehicleSites } from "./double-parked.js";
import { byLaneEdge, frontWithin, streetScenario, stepAuthored } from "./shared/kit.js";

export const challenge = {
  id: "collection",
  title: "Collection day",
  map: "kitsilano",
  weather: "dry",
  time: "afternoon",
  seed: 33042,
  icon: "♻",
  difficulty: "Patience",
  hazard: "collection",
  description:
    "A collection truck stops in your lane on a two-way street. A crew member fetches bins from the far side and crosses behind the truck.",
  lesson:
    "Wait far enough back to see the work area. Check the rear of the truck and both kerbs for crew, then check that the opposing lane is clear all the way around. Keep your distance when the truck starts moving again.",
};

const TR_TRIGGER_M = 38;
const layout = { start: 60, past: 45, parked: 4, count: 2, gap: 16, distance: 75 };
export const scenario = streetScenario(
  (map) => stoppedVehicleSites(map, truckSites(map).sites, COLLECTION_TRUCK, layout).sort(byLaneEdge),
  "This map has no straight block of a quiet two-way street with one lane each way and a parking lane, long enough for a garbage truck to stop on.",
  ({ stop, ...route }) => ({ ...route, extend: 0, fields: { collection: stop } }),
);

function placeTruck(world, fleet, { edge, rear }, seed) {
  const map = world.map,
    random = rng(seed),
    e = map.edges.get(edge),
    lane = map.lane(edge, 0);
  const truck = fleet.collection.add(lane, ((rear + COLLECTION_TRUCK.rearOverhang) * lane.length) / e.length, 0, [], {
    color: 0x2f6b3a,
    path: new NpcPath(map, random),
  });
  truck.collect.held = true;
  truck.collect.stop = { edge, rear };
  fleet.collection.arrive(truck, { cross: true });
  for (const p of truck.collect.crew) p.held = true;
  const traffic = placeVanTraffic(world, fleet, truck.collect.record, random, { ...layout, rear });
  return { truckId: truck.id, ...traffic };
}

export function install(world, fleet, challenge, scenario) {
  Object.assign(world.challenge, placeTruck(world, fleet, scenario.collection, challenge.seed));
}

export const step = (world, fleet) =>
  stepAuthored(world, fleet, {
    trigger: frontWithin(TR_TRIGGER_M),
    release: (world, fleet, state) => {
      releaseVanTraffic(world, fleet, state);
      // (the garbage crew goes to the bins, one across the street)
      for (const p of world.crowd.list) if (p.crew && p.truck === state.truckId) p.held = false;
    },
    // (the garbage truck drives on once the car is past it: sim/collection-truck.js)
    follow: (world, fleet, state) => {
      const truck = state.truckId && fleet.vehicles.find((v) => v.id === state.truckId);
      if (truck?.collect.held && truck.collect.record) {
        const d = truck.collect.record,
          e = world.map.edges.get(d.edge),
          q = projectPoint(e.pts, e.cum, [world.ego.x, world.ego.y], null);
        if (q && q.s - world.ego.spec.rearOverhang > d.front + 3) truck.collect.held = false;
      }
    },
  });
