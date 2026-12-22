// Unpacks the ground that yards.js draws and compares it with the plan it was made from: every corner where
// the plan put it, every triangle of every quad in its place and facing up, and the same area, with and without
// WEBGL_multi_draw. Used by yard_plan_check.mjs (every bundled map) and test_yards.mjs.
import assert from "./safe_assert.mjs";
import { THREE } from "./k2_render_world_env.mjs";

const { setMultiDraw } = await import("../static/js/render/batching.js");
const { SURFACES } = await import("../static/js/render/yard-plan.js");
const { groundChunks } = await import("../static/js/render/yard-pack.js");
const { groundSteps } = await import("../static/js/render/yards.js");
const { atOnce } = await import("../static/js/slices.js");

const matrix = new THREE.Matrix4(),
  p = new THREE.Vector3();
const NEAR = 0.05;
const spot = (x, y) => Math.round(x / NEAR) * 2097152 + Math.round(y / NEAR);
// The middle of a triangle, kept apart for each surface: a bed's mulch lies on its stone.
const middle = (kind, ...corners) => [
  corners.reduce((sum, c) => sum + c[0], 0) / 3,
  corners.reduce((sum, c) => sum + c[1], 0) / 3,
  (kind + 1) * 2 ** 40,
];
// [geometry, first index, index count, its matrix in the world] of every chunk of ground under `root`
function* chunksOf(root) {
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse((mesh) => mesh.isMesh && mesh.name === "Yard ground" && meshes.push(mesh));
  for (const mesh of meshes)
    if (mesh.isBatchedMesh)
      for (let i = 0; i < mesh.instanceCount; i++) {
        mesh.getMatrixAt(i, matrix);
        const { indexStart, indexCount } = mesh.getGeometryRangeAt(mesh.getGeometryIdAt(i));
        yield [mesh.geometry, indexStart, indexCount, matrix.premultiply(mesh.matrixWorld)];
      }
    else yield [mesh.geometry, 0, mesh.geometry.index.count, mesh.matrixWorld];
}
export function checkGround(id, sheets) {
  const planned = new Set(),
    triangles = [];
  let area = 0;
  for (const { surface, quads } of sheets)
    for (const [a, b, c, d] of quads) {
      for (const [x, y] of [a, b, c, d]) planned.add(spot(x, y));
      const kind = SURFACES.indexOf(surface);
      triangles.push(middle(kind, a, b, c));
      if (d !== c) triangles.push(middle(kind, a, c, d));
      area += Math.abs((c[0] - a[0]) * (d[1] - b[1]) - (d[0] - b[0]) * (c[1] - a[1])) / 2;
    }
  // (a point can round to the next spot)
  const near = (spots, x, y, layer = 0) => {
    for (const m of [0, -1, 1])
      for (const n of [0, -1, 1]) if (spots.has(spot(x + m * NEAR, y + n * NEAR) + layer)) return true;
    return false;
  };
  for (const multiDraw of [true, false]) {
    setMultiDraw(multiDraw);
    const root = new THREE.Group();
    atOnce(groundSteps(root, atOnce(groundChunks(sheets, multiDraw))));
    const wrong = { stray: 0, missing: 0, down: 0, high: 0 };
    const met = new Set();
    let drawn = 0,
      faces = 0,
      first = "";
    for (const [geometry, start, count, pose] of chunksOf(root)) {
      const position = geometry.getAttribute("position"),
        yard = geometry.getAttribute("yard"),
        { array } = geometry.index;
      assert.equal(position.array.BYTES_PER_ELEMENT * position.itemSize, 8, "packed positions");
      const at = new Map();
      const corner = (v) => {
        if (!at.has(v)) {
          const { x, y, z } = p.fromBufferAttribute(position, v).applyMatrix4(pose);
          at.set(v, [x, -z]);
          if (Math.abs(y) > 1e-6) wrong.high++;
          if (!near(planned, x, -z) && !wrong.stray++) first = `${x.toFixed(1)}, ${(-z).toFixed(1)}`;
        }
        return at.get(v);
      };
      for (let k = start; k < start + count; k += 3) {
        const [a, b, c] = [corner(array[k]), corner(array[k + 1]), corner(array[k + 2])];
        const twice = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (twice < -0.02) wrong.down++; // (rounding to the packed steps can turn a sliver over)
        drawn += twice / 2;
        faces++;
        const [x, y, layer] = middle(Math.round(yard.getW(array[k]) * 255), a, b, c);
        met.add(spot(x, y) + layer);
      }
    }
    for (const [x, y, layer] of triangles)
      if (!near(met, x, y, layer) && !wrong.missing++) first ||= `${x.toFixed(1)}, ${y.toFixed(1)}`;
    const how = `${id}, ${multiDraw ? "with" : "without"} multi-draw`;
    assert.deepEqual(
      wrong,
      { stray: 0, missing: 0, down: 0, high: 0 },
      `${how}: ${JSON.stringify(wrong)}, first at ${first}`,
    );
    assert.equal(faces, triangles.length, `${how}: as many triangles as planned`);
    assert.ok(Math.abs(drawn / area - 1) < 0.005, `${how}: ${drawn.toFixed(0)} of ${area.toFixed(0)} m² is drawn`);
  }
}
