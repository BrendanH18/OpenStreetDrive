// Photo mode's lens (static/js/render/photo-lens.js) and the lens and framing choices beside it
// (ui/photo-mode.js): what is in focus stays still from every point of the glass and the rest moves by its
// distance from there, the camera is put back exactly, and the picture always fits the room beside the controls.
//   node --experimental-default-type=module scripts/test_photo_lens.mjs
import { registerHooks } from "node:module";
import assert from "./safe_assert.mjs";

const vendor = new URL("../static/vendor/three/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "three") return next(new URL("build/three.module.js", vendor).href, context);
    if (specifier.startsWith("three/addons/"))
      return next(new URL(`examples/jsm/${specifier.slice(13)}`, vendor).href, context);
    return next(specifier, context);
  },
});
globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.querySelector = () => null;

const THREE = await import("three");
const { PhotoLens, lensPoint, openingRadius } = await import("../static/js/render/photo-lens.js");
const photo = await import("../static/js/ui/photo-mode.js");

// The points spread evenly over a disc, the middle first.
{
  const points = Array.from({ length: 96 }, (_, i) => lensPoint(i));
  assert.equal(Math.hypot(...points[0]), 0);
  assert.ok(points.every(([x, y]) => Math.hypot(x, y) <= 1));
  for (const axis of [0, 1]) {
    const mean = points.reduce((sum, p) => sum + p[axis], 0) / points.length;
    assert.ok(Math.abs(mean) < 0.05, `the picture does not drift: ${mean}`);
  }
  const inside = points.filter(([x, y]) => Math.hypot(x, y) < Math.SQRT1_2).length;
  assert.ok(Math.abs(inside - 48) <= 3, `as much of it inside as out: ${inside}`);
}

// The opening: none for a pinhole, twice as wide at half the f-number, and wider on a longer lens.
assert.equal(openingRadius(30, 0), 0);
assert.ok(Math.abs(openingRadius(30, 1.4) - 2 * openingRadius(30, 2.8)) < 1e-9);
assert.ok(openingRadius(photo.fovOf(85), 2.8) > openingRadius(photo.fovOf(35), 2.8));

// A stand-in for the view that notes where three things land in the picture each time it is drawn.
function drawn(focus, stop, views) {
  const camera = new THREE.PerspectiveCamera(photo.fovOf(50), 1.6, 0.1, 500);
  camera.position.set(12, 3, -7);
  camera.lookAt(30, 1, 20);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const ahead = (metres) => new THREE.Vector3(0.3, -0.2, -metres).applyMatrix4(camera.matrixWorld);
  const things = { near: ahead(focus / 2), sharp: ahead(focus), far: ahead(focus * 4) };
  const seen = { near: [], sharp: [], far: [] };
  const view = {
    camera,
    look: {},
    renderer: { domElement: { width: 1600, height: 1000 }, setRenderTarget() {}, copyFramebufferToTexture() {} },
    render() {
      camera.updateMatrixWorld();
      for (const [name, at] of Object.entries(things)) seen[name].push(at.clone().project(camera).toArray());
    },
  };
  const lens = new PhotoLens(view);
  lens.quad = () => {};
  Object.assign(lens, { focus, stop });
  const before = [camera.position, camera.projectionMatrix, camera.projectionMatrixInverse, camera.matrixWorld];
  const read = () => before.flatMap((part) => part.toArray()).join();
  const kept = read();
  lens.expose(views);
  const spread = (name) =>
    Math.max(...seen[name].map(([x, y]) => Math.hypot((x - seen[name][0][0]) * 800, (y - seen[name][0][1]) * 500)));
  return {
    views: seen.sharp.length,
    same: read() === kept,
    near: spread("near"),
    sharp: spread("sharp"),
    far: spread("far"),
  };
}
{
  const open = drawn(12, 1.4, 40),
    narrow = drawn(12, 5.6, 40);
  assert.equal(open.views, 40);
  assert.ok(open.same && narrow.same, "the camera is put back exactly");
  assert.ok(open.sharp < 0.05, `what is in focus holds still: ${open.sharp} px`);
  assert.ok(open.near > 5 && open.far > 3, `the rest spreads: ${open.near} and ${open.far} px`);
  assert.ok(Math.abs(open.near / narrow.near - 4) < 0.2, "four times as far at a quarter of the f-number");
}

// Focal lengths and the field of view say the same thing both ways, and the focus slider covers its range.
for (const mm of photo.FOCAL_LENGTHS) assert.equal(photo.focalOf(photo.fovOf(mm)), mm);
assert.ok(photo.FOCAL_LENGTHS.every((mm) => photo.fovOf(mm) >= photo.FOV_RANGE.min));
{
  const { min, max, steps } = photo.FOCUS_RANGE;
  assert.ok(Math.abs(photo.focusAt(0) - min) < 1e-9 && Math.abs(photo.focusAt(steps) - max) < 1e-9);
  for (let step = 0; step <= steps; step++) assert.equal(photo.focusStep(photo.focusAt(step)), step);
  assert.equal(photo.focusStep(Infinity), steps, "the sky is as far as it goes");
  assert.equal(photo.focusText(4), "4.0 m");
  assert.equal(photo.focusText(24.4), "24 m");
  assert.equal(photo.focusText(200), "Far away");
}

// Whatever the window, crop and border, the whole picture sits in the room it is given, in the middle, and
// has the shape it is saved in.
for (const [width, height] of [
  [1440, 900],
  [390, 844],
  [844, 390],
])
  for (const guide of Object.keys(photo.CROPS))
    for (const frame of Object.keys(photo.PHOTO_FRAMES)) {
      const box = { x: 10, y: 4, width: width - 30, height: height * 0.6 };
      const at = photo.framePicture(width, height, box, { guide, crop: true, frame, margin: 12 });
      const name = `${guide}, ${frame}, ${width} × ${height}`;
      const outer = {
        left: at.area.x - at.edge,
        top: at.area.y - at.edge,
        width: at.area.width + 2 * at.edge,
        height: at.area.height + 2 * at.edge + at.foot,
      };
      assert.ok(outer.left >= box.x + 11.99 && outer.top >= box.y + 11.99, name);
      assert.ok(outer.left + outer.width <= box.x + box.width - 11.99, name);
      assert.ok(outer.top + outer.height <= box.y + box.height - 11.99, name);
      assert.ok(Math.abs(2 * outer.left + outer.width - 2 * box.x - box.width) < 1e-6, `${name}: centred`);
      const saved = photo.outputSize(width, height, { guide, crop: true, frame });
      assert.ok(Math.abs(outer.width / outer.height - saved.width / saved.height) < 0.01, `${name}: as it is saved`);
    }

console.log("The lens keeps what is in focus still and puts the camera back; the picture fits beside the controls.");
process.exit(0);
