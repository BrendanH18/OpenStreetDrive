// A lane closure with a zipper merge (sim/lane-closure.js): orange cones angled across the closed lane
// from the merge point, lining it past the work and angling back after it, the crew's truck with its
// amber light bar and flashing arrow board pointing traffic left, two workers in hi-vis, an orange "right
// lane closed ahead" sign AHEAD_M before the merge point and a "take turns" sign beside it. Everything is
// placed in world coordinates in one group at the origin.

import * as THREE from "three";
import { addCones, addCrew, coneSample, diamond, place, signMesh, syncCrew, texture } from "./work-zone.js";

const CONE_EVERY_M = 3;
const EXIT_TAPER_M = 9; // the cones angle back across the closed lane over this much, after the work

// "Right lane closed ahead": an orange diamond with two lane lines, the right one ending and bending in.
const closedSign = () =>
  texture("lane-closed-ahead", (ctx, n) => {
    diamond(ctx, n, 4, "#111111");
    diamond(ctx, n, 14, "#ff7a1a");
    ctx.strokeStyle = "#111111";
    ctx.lineWidth = n * 0.05;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(n * 0.4, n * 0.78);
    ctx.lineTo(n * 0.4, n * 0.22);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(n * 0.6, n * 0.78);
    ctx.lineTo(n * 0.6, n * 0.5);
    ctx.quadraticCurveTo(n * 0.6, n * 0.4, n * 0.47, n * 0.32);
    ctx.stroke();
  });
// "Take turns": the merge sign Ontario posts at a zipper merge, black on orange.
const turnsSign = () =>
  texture("take-turns", (ctx, n) => {
    ctx.fillStyle = "#111111";
    ctx.fillRect(0, n * 0.18, n, n * 0.64);
    ctx.fillStyle = "#ff7a1a";
    ctx.fillRect(n * 0.03, n * 0.21, n * 0.94, n * 0.58);
    ctx.fillStyle = "#111111";
    ctx.font = `bold ${n * 0.15}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("TAKE TURNS", n / 2, n * 0.38);
    ctx.fillText("AT MERGE", n / 2, n * 0.62);
  });

const laneSign = (map, size) =>
  signMesh(new THREE.MeshStandardMaterial({ map, transparent: true, alphaTest: 0.5, roughness: 0.5 }), size);

export function createLaneClosureMesh(zone, map, weather) {
  const e = map.edges.get(zone.edge),
    g = new THREE.Group();
  g.name = `lane-closure-${zone.id}`;
  const co = e.lane_offsets[zone.closed],
    oo = e.lane_offsets[zone.open],
    inner = (co + oo) / 2 + 0.3,
    edge = Math.min(e.asphalt[1], co + e.lane_width / 2) - 0.3;
  // cones: across the closed lane over the taper, along its line past the work, and back after it
  const spots = [],
    taper = zone.r - zone.m;
  for (let d = 0; d <= taper; d += CONE_EVERY_M) spots.push(place(e, zone.m + d, edge - ((edge - inner) * d) / taper));
  for (let s = zone.r + CONE_EVERY_M; s < zone.f; s += CONE_EVERY_M) spots.push(place(e, s, inner));
  for (let d = 0; d <= EXIT_TAPER_M; d += CONE_EVERY_M)
    spots.push(place(e, zone.f + d, inner + ((edge - inner) * d) / EXIT_TAPER_M));
  addCones(g, spots);
  g.userData.laneClosure = addCrew(g, e, zone, weather, co + 0.2, [
    [1, 12, co - 0.4, 2.0],
    [2, 18, co + 0.6, -1.3],
  ]);
  // the signs, facing the traffic coming
  for (const [key, map] of [
    ["ahead", closedSign()],
    ["merge", turnsSign()],
  ]) {
    const p = zone.signs[key];
    if (!p) continue;
    const s = laneSign(map, key === "merge" ? 1.1 : 0.9);
    s.position.set(p[0], 0, -p[1]);
    s.rotation.y = zone.heading + Math.PI;
    g.add(s);
  }
  return g;
}

// Flash the truck's lights and arrow board, and pose the workers (culled by `camera` when given).
export function syncLaneClosure(mesh, zone, t = 0, camera = null, weather = null) {
  const u = mesh?.userData.laneClosure;
  if (u) syncCrew(u, zone, t, camera, weather);
}

export const view = {
  warm: ({ world }) =>
    world.laneClosures?.count ? [coneSample(), laneSign(closedSign()), laneSign(turnsSign(), 1.1)] : [],
  parked: {
    order: 4,
    flag: "closure",
    create(car, world) {
      const zone = world.laneClosures.zones.find((z) => z.closure === car);
      if (!zone) return null;
      const mesh = createLaneClosureMesh(zone, world.map, world.weather);
      syncLaneClosure(mesh, zone, world.t, null, world.weather);
      return mesh;
    },
    sync(world, meshOf, { t, camera }) {
      for (const z of world.laneClosures.zones) syncLaneClosure(meshOf(z.closure), z, t, camera, world.weather);
    },
  },
};
