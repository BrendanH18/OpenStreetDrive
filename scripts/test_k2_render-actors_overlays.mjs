import assert from "node:assert/strict";
import { test } from "node:test";
import { cumulative as cumOf } from "../static/js/map/mapdata.js";
import { shaderInput as shader } from "./render_actor_test_support.mjs";

const THREE = await import("three");
const ov = await import("../static/js/render/overlays.js");
const { Overlays, routeTurns, ringSize, arrival, formatDistance, distanceToGo, nextTurnEnds, TURN } = ov;
const perception = await import("../static/js/render/perception.js");
const { PerceptionView, stoppingDistance, footprintTint, facingTip } = perception;

// An L-shaped route: 60 m east, a right-angle left turn, 60 m north.
const L = [
  ...Array.from({ length: 31 }, (_, i) => [i * 2, 0]),
  ...Array.from({ length: 30 }, (_, i) => [60, (i + 1) * 2]),
];
const routeOf = (pts, hint = 0) => ({ pts, cum: cumOf(pts), hint, endPoint: () => pts.at(-1) });

test("the route starts ahead of the car, gives way to chevrons at the next two turns and fades out", () => {
  const turns = routeTurns(L);
  assert.equal(turns.length, 1);
  assert.ok(Math.abs(turns[0] - 60) < 3, `the turn at ${turns[0]} m`);
  assert.deepEqual(routeTurns(Array.from({ length: 50 }, (_, i) => [i * 2, 0])), [], "none on a straight road");
  assert.deepEqual(routeTurns(null), []);
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  overlays.setRoute(routeOf(L, 5));
  // one ribbon, whose u and v are metres along and across the route
  const uv = overlays.routeMesh.geometry.attributes.uv;
  let across = 0,
    along = 0;
  for (let i = 0; i < uv.count; i++) {
    across = Math.max(across, Math.abs(uv.getY(i)));
    along = Math.max(along, uv.getX(i));
  }
  assert.ok(Math.abs(across - ov.ROUTE_HALF_M) < 1e-6 && Math.abs(along - 120) < 1e-3);
  const s = shader();
  overlays.routeMesh.material.onBeforeCompile(s);
  const u = s.uniforms;
  overlays.tick(1, null, { x: 10, y: 0 }, false);
  assert.ok(u.uStart.value >= 3.7, "ahead of a car that does not give its size");
  assert.equal(u.uReach.value, 130);
  assert.equal(u.uLength.value, 120);
  assert.deepEqual(u.uTurns.value.toArray(), [turns[0] + TURN.after, 0]);
  // Turn east again at 120 m, with another 60 m of road to see the fade before the destination.
  overlays.setRoute(routeOf([...L, [120, 60]], 5));
  overlays.tick(1, null, { x: 10, y: 0, spec: { length: 10, rearOverhang: 1.5 } }, false);
  assert.equal(u.uProgress.value, 10);
  assert.ok(u.uStart.value > 8.5, "past the long vehicle's bumper");
  assert.equal(u.uLength.value, 180);
  assert.ok(u.uReach.value > u.uStart.value);
  assert.ok(u.uTurns.value.y > u.uTurns.value.x, "both turns reach the route material");
  // the ends of the next two turns, from the car's progress
  assert.deepEqual(nextTurnEnds([60, 200, 300], 10), [60 + TURN.after, 200 + TURN.after]);
  assert.deepEqual(nextTurnEnds([60, 200], 70), [200 + TURN.after, 0]);
  assert.deepEqual(nextTurnEnds([60], 70), [0, 0]);
  overlays.setRoute(null);
  assert.equal(overlays.routeMesh, null);
  assert.deepEqual(overlays.turns, []);
});

test("the route follows the car smoothly between its points", () => {
  const route = routeOf(L, 5);
  const seen = [9, 9.5, 10, 10.6].map((x) => ov.routeStation(route, { x, y: 0.4 }));
  seen.forEach((s, i) => assert.ok(Math.abs(s - [9, 9.5, 10, 10.6][i]) < 1e-6, `${s}`));
  assert.equal(ov.routeStation(route, null), 10, "without a car, where the route tracks it");
  assert.equal(ov.routeStation(null, { x: 0, y: 0 }), 0);
});

test("guidance dims at night, deepens on snow and answers the high-contrast setting", () => {
  assert.equal(ov.guideLevel(0), 1);
  assert.equal(ov.guideLevel(1), 0.5);
  assert.equal(ov.guideLevel(Number.NaN), 1);
  const body = (...names) => ({ body: { classList: { contains: (name) => names.includes(name) } } });
  assert.equal(ov.highContrast(body()), false);
  assert.equal(ov.highContrast(body("high-contrast")), true);
  const overlays = new Overlays(new THREE.Scene());
  for (const [name, mat] of Object.entries(overlays.mats)) {
    if (name === "end") continue;
    const s = shader();
    mat.onBeforeCompile(s);
    assert.equal(s.uniforms.uSnowy, overlays.snowy, name);
    assert.equal(s.uniforms.uContrast, overlays.contrast, name);
    assert.equal(s.uniforms.uLevel, overlays.level, name);
  }
  overlays.root.userData.onWeather("snow");
  assert.equal(overlays.snowy.value, 1);
  overlays.root.userData.onWeather("rain");
  assert.equal(overlays.snowy.value, 0);
});

test("rejected candidate paths are dashed and flagged ones dotted; the chosen path ends in a ring", () => {
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  const paths = ["chosen", "eligible", "flagged", "rejected"];
  overlays.setCandidates(
    paths.map((status, i) => ({
      id: i + 1,
      trace: [0, 10].map((x) => [x, 3 * i]),
      eligible: status !== "rejected",
      flagged: status === "flagged",
    })),
    1,
  );
  assert.equal(overlays.candidateMeshes.length, paths.length);
  const dash = {};
  for (const [i, status] of paths.entries()) {
    const mesh = overlays.candidateMeshes.find((m) => m.material === overlays.mats[status]);
    assert.ok(mesh, `missing ${status} ribbon`);
    const p = mesh.geometry.attributes.position;
    assert.ok(p.count >= 4, `empty ${status} ribbon`);
    for (let k = 0; k < p.count; k++) assert.ok(Math.abs(p.getZ(k) + 3 * i) < 1, `wrong trace for ${status}`);
    const s = shader();
    mesh.material.onBeforeCompile(s);
    assert.ok(s.fragmentShader.includes("fract( vGuide.x * uDash.x )"), status);
    dash[status] = s.uniforms.uDash.value.toArray();
  }
  assert.ok(dash.rejected[0] > 0 && dash.rejected[1] > 0, "rejected: dashes, with gaps between them");
  assert.ok(dash.flagged[0] >= 2 * dash.rejected[0] && dash.flagged[1] > dash.rejected[1], "flagged: short dots");
  assert.equal(dash.eligible[0], 0);
  assert.equal(dash.chosen[0], 0);
  assert.ok(overlays.endMark, "an end ring");
  overlays.endMark.geometry.computeBoundingSphere();
  const sphere = overlays.endMark.geometry.boundingSphere;
  assert.ok(Math.hypot(sphere.center.x - 10, sphere.center.z) < 1e-6 && sphere.radius < 0.4, "at the chosen end");
  assert.equal(overlays.candidateMeshes.includes(overlays.endMark), false);
  overlays.setCandidates(null);
  assert.equal(overlays.endMark, null);
  assert.equal(overlays.group.children.length, 0);
});

test("the destination ring grows with distance, turns gold on arrival and holds still for reduced motion", () => {
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  overlays.setRoute(routeOf(L));
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(60, 2, -120);
  overlays.tick(1, camera, { x: 0, y: 0 });
  const near = overlays.ring.scale.x;
  camera.position.set(-300, 80, 0);
  overlays.tick(1, camera, { x: 0, y: 0 });
  assert.ok(overlays.ring.scale.x > near * 2.5, "seen from far off, it is larger");
  assert.equal(ringSize(Number.NaN), 1);
  assert.equal(ringSize(1e6), 4);
  // arriving
  const colour = overlays.ring.material.color.clone();
  overlays.tick(1, camera, { x: 60, y: 58 });
  assert.notEqual(overlays.ring.material.color.getHex(), colour.getHex());
  assert.ok(arrival({ x: 60, y: 60 }, overlays.marker.position) === 1);
  assert.equal(arrival({ x: 0, y: 0 }, overlays.marker.position), 0);
  assert.equal(arrival(null, overlays.marker.position), 0);
  // reduced motion: no pulse, no bob
  camera.position.set(60, 2, -120);
  const still = [];
  for (const t of [1, 1.3, 1.7]) {
    overlays.tick(t, camera, null, false);
    still.push([overlays.ring.scale.x, overlays.pin.position.y]);
  }
  assert.deepEqual(still[0], still[1]);
  assert.deepEqual(still[1], still[2]);
  const moving = new Set();
  for (const t of [1, 1.3, 1.7]) {
    overlays.tick(t, camera, null, true);
    moving.add(overlays.pin.position.y);
  }
  assert.equal(moving.size, 3, "the pin bobs");
});

test("the pin carries the distance left to drive", () => {
  assert.equal(formatDistance(347), "350 m");
  assert.equal(formatDistance(1234), "1.25 km");
  assert.equal(formatDistance(12_340), "12.3 km");
  assert.equal(formatDistance(Number.NaN), null);
  const route = routeOf(L, 10);
  assert.equal(distanceToGo(route, 20, null, null), 100);
  assert.equal(distanceToGo(null, 0, { x: 0, y: 0 }, { x: 3, z: -4 }), 5);
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  overlays.setRoute(route);
  const camera = new THREE.PerspectiveCamera();
  overlays.tick(1, camera, { x: 20, y: 0 });
  assert.equal(overlays.tagText, "100 m");
  const map = overlays.tag.material.map;
  overlays.tick(1.1, camera, { x: 20, y: 0 });
  assert.equal(overlays.tag.material.map, map, "the same text draws no new texture");
  assert.ok(overlays.tag.position.y > overlays.pin.position.y);
});

function checkDisposal(owner, owned, shared) {
  const counts = new Map(owned.map((item) => [item, 0]));
  if (shared) counts.set(shared, 0);
  const count = ({ target }) => counts.set(target, counts.get(target) + 1);
  for (const item of counts.keys()) item.addEventListener("dispose", count);
  owner.dispose();
  for (const [item, n] of counts) {
    item.removeEventListener("dispose", count);
    assert.equal(n, item === shared ? 0 : 1, `${item.type} #${item.id}`);
  }
}

test("photo mode leaves every overlay out; dispose releases them", () => {
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  overlays.setRoute(routeOf(L));
  overlays.setCandidates([{ id: "a", trace: L.slice(0, 5), eligible: true }], "a");
  overlays.tick(1, null, { x: 0, y: 0 });
  assert.equal(overlays.routeMesh.parent, overlays.root);
  assert.equal(overlays.marker.parent, overlays.root);
  overlays.setVisible(false);
  assert.equal(overlays.root.visible, false);
  overlays.setVisible(true);
  assert.equal(overlays.root.visible, true);
  const { routeMesh, candidateMeshes, endMark, ring, pin, tag, mats } = overlays;
  const geometries = [routeMesh, ...candidateMeshes, endMark, ring].map((m) => m.geometry);
  const owned = [...geometries, ...Object.values(mats), pin.material, tag.material, tag.material.map];
  assert.ok(pin.material.map?.isTexture);
  checkDisposal(overlays, owned, pin.material.map);
  assert.equal(scene.children.includes(overlays.root), false);
});

test("perception: a stopping arc at the car's stopping distance, amber beyond what it can see", () => {
  assert.equal(stoppingDistance(0), 0);
  assert.equal(stoppingDistance(13), 26);
  assert.equal(stoppingDistance(26), 78);
  assert.equal(stoppingDistance(Number.NaN), 0);
  const view = new PerceptionView(new THREE.Scene());
  view.setEnabled(true);
  view.heading = 0;
  view.target.fill(60);
  view.ranges = view.target.slice();
  view.follow({ x: 0, y: 0, psi: 0, v: 0 }, 0);
  assert.equal(view.arc.visible, false, "standing still: no arc");
  view.follow({ x: 0, y: 0, psi: 0, v: 13 }, 16);
  assert.equal(view.arc.visible, true);
  const p = view.arc.geometry.attributes.position;
  const mid = (p.count - 1) / 2;
  assert.ok(Math.abs(p.getX(mid) - 26) < 1e-4 && Math.abs(p.getZ(mid)) < 1e-4, "26 m straight ahead");
  assert.equal(view.arc.material.color.getHex(), 0xffffff);
  view.follow({ x: 9, y: 7, psi: Math.PI / 2, v: 26 }, 32);
  assert.ok(Math.abs(p.getX(mid) - 9) < 1e-4 && Math.abs(p.getZ(mid) + 85) < 1e-4, "78 m north of the car");
  assert.equal(view.arc.material.color.getHex(), 0xf2b84b, "60 m of sight is too short at 26 m/s");
  view.ranges.fill(15);
  view.target.fill(15);
  view.follow({ x: 0, y: 0, psi: 0, v: 13 }, 48);
  assert.equal(view.arc.material.color.getHex(), 0xf2b84b, "the car cannot stop within what it sees");
});

test("perception: the footprint warms toward amber as sight limits the speed, and fades in", () => {
  const clear = footprintTint(14, 14),
    limited = footprintTint(5, 14);
  assert.equal(clear.getHex(), 0x4cc2ff);
  assert.notEqual(limited.getHex(), clear.getHex());
  assert.ok(limited.r > clear.r);
  assert.equal(footprintTint(Number.NaN, 14).getHex(), 0x4cc2ff);
  const view = new PerceptionView(new THREE.Scene());
  view.heading = 0;
  view.target.fill(10);
  for (const start of [0, 800]) {
    view.setEnabled(true);
    view.ranges = view.target.slice();
    for (const [elapsed, opacity] of [
      [0, 0],
      [150, 0.5],
      [400, 1],
    ]) {
      view.follow({ x: 0, y: 0, psi: 0, v: 0 }, start + elapsed);
      assert.equal(view.footprint.material.opacity, opacity);
      assert.equal(view.rim.material.opacity, 0.55 * opacity);
    }
    view.setEnabled(false);
  }
  // the facing tick of an outlined vehicle ends at its front
  assert.deepEqual(facingTip({ center: [1, 2], heading: 0, halfLength: 2 }), [3, 2]);
  const shapes = [view.footprint, view.bounds, view.arc, view.rim];
  checkDisposal(
    view,
    shapes.flatMap((o) => [o.geometry, o.material]),
  );
});

test("off the route, the ribbon turns amber; back on it, blue again", () => {
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  const route = routeOf(L, 5);
  overlays.setRoute(route);
  const blue = overlays.mats.route.color.getHex();
  assert.equal(ov.offRoute(route, { x: 10, y: 1 }), 0);
  assert.equal(ov.offRoute(route, { x: 10, y: 40 }), 1);
  assert.equal(ov.offRoute(null, { x: 0, y: 0 }), 0);
  overlays.tick(1, null, { x: 10, y: 40 }, false);
  assert.notEqual(overlays.mats.route.color.getHex(), blue);
  overlays.tick(1, null, { x: 10, y: 0 }, false);
  assert.equal(overlays.mats.route.color.getHex(), blue);
  // with motion, it eases there over a few frames
  overlays.tick(1, null, { x: 10, y: 40 }, true);
  assert.ok(overlays.offRoute > 0 && overlays.offRoute < 1);
});

test("perception: corner posts on each outline, and the footprint's edge orange where something blocks the view", () => {
  const { rimColours, postHeight, POST_VEHICLE_M, POST_OTHER_M } = perception;
  assert.equal(postHeight({ halfLength: 2.3, halfWidth: 0.9 }), POST_VEHICLE_M);
  assert.equal(postHeight({ halfLength: 0.3, halfWidth: 0.3 }), POST_OTHER_M);
  const attribute = new THREE.BufferAttribute(new Float32Array(3 * 5), 3);
  rimColours(attribute, Uint8Array.from([0, 1, 0, 1]));
  assert.notEqual(attribute.getX(1), attribute.getX(2));
  assert.equal(attribute.getX(2), attribute.getX(4));
});
