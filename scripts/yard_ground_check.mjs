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
// Only a search index. Several triangles can have the same middle, even on one surface.
const CELL_M = 0.05,
  STRIDE = 2 ** 21;
const cell = (kind, a, b, c) =>
  (kind + 1) * 2 ** 40 +
  Math.round((a[0] + b[0] + c[0]) / (3 * CELL_M)) * STRIDE +
  Math.round((a[1] + b[1] + c[1]) / (3 * CELL_M));
const neighbours = [0, -1, 1].flatMap((i) => [0, -1, 1].map((j) => i * STRIDE + j));
const close = (a, b, tolerance) => Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance;
function takeFace(pending, kind, a, b, c, tolerance) {
  const key = cell(kind, a, b, c);
  for (const offset of neighbours) {
    const faces = pending.get(key + offset);
    if (!faces) continue;
    for (const [i, face] of faces.entries())
      for (let j = 0; j < 3; j++) {
        if (!close(a, face[j], tolerance)) continue;
        const p = face[(j + 1) % 3],
          q = face[(j + 2) % 3];
        if ((close(b, p, tolerance) && close(c, q, tolerance)) || (close(b, q, tolerance) && close(c, p, tolerance))) {
          faces.splice(i, 1);
          return true;
        }
      }
  }
  return false;
}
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
  for (const multiDraw of [true, false]) {
    setMultiDraw(multiDraw);
    const root = new THREE.Group();
    atOnce(groundSteps(root, atOnce(groundChunks(sheets, multiDraw))));
    checkDrawnGround(`${id}, ${multiDraw ? "with" : "without"} multi-draw`, sheets, root);
  }
}

export function checkDrawnGround(how, sheets, root) {
  const pending = new Map();
  let area = 0,
    planned = 0;
  const plan = (kind, a, b, c) => {
    const key = cell(kind, a, b, c);
    const faces = pending.get(key);
    if (faces) faces.push([a, b, c]);
    else pending.set(key, [[a, b, c]]);
    planned++;
  };
  for (const { surface, quads } of sheets) {
    const kind = SURFACES.indexOf(surface);
    for (const [a, b, c, d] of quads) {
      plan(kind, a, b, c);
      if (d !== c) plan(kind, a, c, d);
      area += Math.abs((c[0] - a[0]) * (d[1] - b[1]) - (d[0] - b[0]) * (c[1] - a[1])) / 2;
    }
  }
  let drawn = 0,
    faces = 0;
  for (const [geometry, start, count, pose] of chunksOf(root)) {
    const position = geometry.getAttribute("position"),
      yard = geometry.getAttribute("yard"),
      { array } = geometry.index;
    assert.equal(position.array.BYTES_PER_ELEMENT * position.itemSize, 8, "packed positions");
    // Half a packing step on each axis, plus the batch's Float32 translation and scale error.
    const tolerance = pose.elements[0] / 2 + 0.0005;
    const at = new Map();
    const corner = (v) => {
      if (!at.has(v)) {
        const { x, y, z } = p.fromBufferAttribute(position, v).applyMatrix4(pose);
        if (Math.abs(y) > 1e-6) assert.fail(`${how}: ground above or below zero at ${x}, ${-z}`);
        at.set(v, [x, -z]);
      }
      return at.get(v);
    };
    for (let k = start; k < start + count; k += 3) {
      const [a, b, c] = [corner(array[k]), corner(array[k + 1]), corner(array[k + 2])];
      const surface = yard.getW(array[k]);
      if (yard.getW(array[k + 1]) !== surface || yard.getW(array[k + 2]) !== surface)
        assert.fail(`${how}: mixed surface codes in a face at ${a}`);
      const kind = Math.round(surface * 255);
      if (!takeFace(pending, kind, a, b, c, tolerance))
        assert.fail(`${how}: unplanned or repeated ${SURFACES[kind]} face at ${a}, ${b}, ${c}`);
      const twice = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (twice < -0.02) assert.fail(`${how}: downward face at ${a}`); // rounding can turn a sliver over
      drawn += twice / 2;
      faces++;
    }
  }
  assert.equal(faces, planned, `${how}: as many triangles as planned`);
  assert.ok(Math.abs(drawn / area - 1) < 0.005, `${how}: ${drawn.toFixed(0)} of ${area.toFixed(0)} m² is drawn`);
}
