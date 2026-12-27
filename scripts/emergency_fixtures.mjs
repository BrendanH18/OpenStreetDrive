// Ambulances on the 400 m through street, pull-over probes and fixed-duration Rules drives.
import { Autopilot } from "../static/js/brain/brain.js";
import { cumulative } from "../static/js/map/mapdata.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import { auditEmergency } from "../static/js/sim/emergency-audit.js";
import { AMBULANCE, Vehicle } from "../static/js/sim/vehicle.js";
import { decide } from "./drive_checks.mjs";
import { drive } from "./drive_steps.mjs";

function addAmbulance(world, { id, x, heading, speed, start, s }) {
  const pts = [
    [start, 1.6],
    [-start, 1.6],
  ];
  const ev = Object.assign(new Vehicle(x, 1.6, heading, speed, AMBULANCE), {
    id,
    kind: "ambulance",
    siren: true,
    path: { pts, cum: cumulative(pts), length: 400, s },
  });
  world.npcs.push(ev);
  return ev;
}

export function oncomingAmbulance(world) {
  const x = world.ego.x + 80;
  return addAmbulance(world, { id: "ambulance_1", x, heading: Math.PI, speed: 8, start: 200, s: 200 - x });
}

// Coming up behind in the other lane, possibly still short of the start of the street.
export function ambulance(world) {
  const x = world.ego.x - 60;
  return addAmbulance(world, { id: "ambulance", x, heading: 0, speed: 6, start: -200, s: x + 200 });
}

export const lateralOf = (world) => -1.6 - world.ego.y;

export function pullOver(world, executing = null) {
  const { snap, candidates } = decide(world, executing);
  const c = candidates.find((x) => x.id === "pull_over");
  return { snap, c, reject: c ? (c.reject ?? null) : "missing" };
}

// The westbound ambulance crosses the car's centre in the next two audit ticks.
export function drawLevel(world, ev) {
  const middle = world.ego.spec.length / 2 - world.ego.spec.rearOverhang;
  for (const ahead of [0.1, -0.1]) {
    ev.x = world.ego.x + middle + ahead + (ev.spec.length / 2 - ev.spec.rearOverhang);
    ev.y = 1.6;
    ev.path.s = 200 - ev.x;
    world.t += 0.1;
    auditEmergency(world, world.roadInfo());
  }
  return world.violations.failed_to_yield;
}

// Control-line checks put the westbound passage at 10 s, regardless of when the car settled.
export function pass(world, ev, origin = 100) {
  const middle = world.ego.spec.length / 2 - world.ego.spec.rearOverhang;
  for (const [t, ahead] of [
    [9.9, 0.1],
    [10, -0.1],
  ]) {
    ev.x = world.ego.x + middle + ahead + ev.spec.length / 2 - ev.spec.rearOverhang;
    ev.path.s = origin - ev.x;
    world.t = t;
    auditEmergency(world, world.roadInfo());
  }
  return world.violations.failed_to_yield;
}

export async function drivePullOver(world, seconds, options = {}) {
  const autopilot = new Autopilot(world);
  autopilot.setBrain("rules");
  autopilot.setEnabled(true);
  const { fleet = { vehicles: world.npcs, step() {} }, obstacles = [], margin = 0 } = options;
  let touched = false;
  await drive({ world, fleet, autopilot }, seconds, () => {
    touched ||= obstacles.some((obstacle) => obbOverlap(world.ego.obb(), obstacle.obb(), margin));
  });
  return { touched, autopilot };
}
