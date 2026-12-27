import assert from "./safe_assert.mjs";
import "./k2_render_world_env.mjs";

const THREE = await import("three");
const { mergeGeometries } = await import("three/addons/utils/BufferGeometryUtils.js");
const S = await import("../static/js/render/solid.js");
const { geometryOf } = await import("../static/js/render/solid-geometry.js");
const L = await import("../static/js/render/hex-light.js");

const bytes = (array) => Buffer.from(array.buffer, array.byteOffset, array.byteLength);
const equal = (a, b) => a.constructor === b.constructor && Buffer.compare(bytes(a), bytes(b)) === 0;
function matches(solid, geometry, what) {
  assert.equal(Object.keys(solid.attributes).join(), Object.keys(geometry.attributes).join(), `${what}: attributes`);
  for (const [name, array] of Object.entries(solid.attributes))
    assert.ok(equal(array, geometry.attributes[name].array), `${what}: ${name}`);
  assert.ok(equal(solid.index, geometry.index.array), `${what}: index`);
  assert.equal(JSON.stringify(solid.groups), JSON.stringify(geometry.groups), `${what}: groups`);
}

const lathe = [
  [0, 0],
  [0.31, 0.02],
  [0.34, 0.11],
  [0.34, 0.11],
  [0.2, 0.23],
];
const shapes = {
  box: [() => S.boxSolid(0.42, 0.03, 1.14), () => new THREE.BoxGeometry(0.42, 0.03, 1.14)],
  cylinder: [() => S.cylinderSolid(0.3, 0.31, 0.2, 13), () => new THREE.CylinderGeometry(0.3, 0.31, 0.2, 13)],
  cone: [() => S.cylinderSolid(0, 0.7, 0.2, 7, 3), () => new THREE.CylinderGeometry(0, 0.7, 0.2, 7, 3)],
  tube: [
    () => S.cylinderSolid(0.36, 0.36, 0.34, 6, 2, true, -Math.PI / 2, Math.PI),
    () => new THREE.CylinderGeometry(0.36, 0.36, 0.34, 6, 2, true, -Math.PI / 2, Math.PI),
  ],
  circle: [() => S.circleSolid(0.36, 12, 0.3, Math.PI), () => new THREE.CircleGeometry(0.36, 12, 0.3, Math.PI)],
  ring: [() => S.ringSolid(0.21, 0.29, 28), () => new THREE.RingGeometry(0.21, 0.29, 28)],
  sphere: [() => S.sphereSolid(0.7, 9, 5), () => new THREE.SphereGeometry(0.7, 9, 5)],
  torus: [() => S.torusSolid(0.15, 0.017, 6, 18), () => new THREE.TorusGeometry(0.15, 0.017, 6, 18)],
  lathe: [
    () => S.latheSolid(lathe, 11),
    () =>
      new THREE.LatheGeometry(
        lathe.map(([x, y]) => new THREE.Vector2(x, y)),
        11,
      ),
  ],
};
const UP = new THREE.Vector3(0, 1, 0);
const lean = (to) => [
  (solid) => solid.lean(to.x, to.y, to.z),
  (geometry) => geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, to)),
];
const same = (move) => [move, move];
const moves = {
  "as made": same((shape) => shape),
  translate: same((shape) => shape.translate(1.37, 0.31, -0.77)),
  scale: same((shape) => shape.scale(1.2, 0.4, -0.9)),
  "a flat scale": same((shape) => shape.scale(1, 0, 1)),
  rotateX: same((shape) => shape.rotateX(-0.7)),
  rotateY: same((shape) => shape.rotateY(2.1)),
  rotateZ: same((shape) => shape.rotateZ(Math.PI / 2)),
  lean: lean(new THREE.Vector3(0.3, -0.8, 0.45).normalize()),
  "lean right over": lean(new THREE.Vector3(0, -1, 0)),
  "one after another": same((shape) => shape.rotateX(0.2).scale(0.98, 1.1, 1).translate(3, 0.36, 0.8).rotateY(-0.3)),
};
for (const [name, [solid, geometry]] of Object.entries(shapes))
  for (const [move, [ours, theirs]] of Object.entries(moves))
    matches(ours(solid()), theirs(geometry()), `${name}, ${move}`);

// Faces turned inside out on a clone with its own writable buffers.
{
  const solid = shapes.sphere[0]();
  const { index } = solid;
  const copy = solid.clone().invert();
  for (const [name, array] of Object.entries(solid.attributes))
    assert.ok(copy.attributes[name].buffer !== array.buffer, `independent ${name}`);
  assert.ok(copy.index.buffer !== index.buffer, "independent index");
  matches(solid, shapes.sphere[1](), "a clone's change leaves the first alone");
  for (let i = 0; i < index.length; i += 3)
    assert.ok(copy.index[i + 1] === index[i + 2] && copy.index[i + 2] === index[i + 1], "each face is wound back");
  assert.ok(
    copy.attributes.normal.every((c, i) => c === -solid.attributes.normal[i]),
    "and looks the other way",
  );
}

// Several as one, with and without a material to each, and past 65,535 vertices.
for (const grouped of [false, true])
  matches(
    S.merged([shapes.box[0](), shapes.sphere[0](), shapes.box[0]()], grouped),
    mergeGeometries([shapes.box[1](), shapes.sphere[1](), shapes.box[1]()], grouped),
    `merged, grouped ${grouped}`,
  );
{
  const many = 65600 / 24;
  const solid = S.merged(Array.from({ length: many + 1 }, shapes.box[0]));
  assert.ok(solid.index instanceof Uint32Array, "a big shape's index is wide enough");
  matches(
    solid,
    mergeGeometries(
      Array.from({ length: many + 1 }, () => {
        const box = shapes.box[1]();
        box.clearGroups();
        return box;
      }),
    ),
    "a big shape",
  );
}

// A geometry of one draws from the same arrays.
{
  const solid = shapes.box[0]();
  solid.shaded = true;
  solid.parts = { lid: [{ start: 0, count: 24 }] };
  const geometry = geometryOf(solid);
  matches(solid, geometry, "as a geometry");
  const box = shapes.box[1]();
  for (const [name, expected] of Object.entries({ ...box.attributes, index: box.index })) {
    const actual = name === "index" ? geometry.index : geometry.attributes[name];
    assert.equal(actual.itemSize, expected.itemSize, name);
    assert.equal(actual.count, expected.count, name);
  }
  assert.ok(geometry.attributes.position.array === solid.attributes.position, "the very same array");
  assert.ok(geometry.userData.shaded && geometry.userData.parts === solid.parts);
}

// Colours: every byte as light, and mixes as light and back as a hex colour.
const color = new THREE.Color(),
  other = new THREE.Color();
for (let i = 0; i < 256; i++) {
  const hex = i * 65536 + (255 - i) * 256 + ((i * 7) & 255);
  assert.equal(L.lightOf(hex).join(), color.setHex(hex).toArray().join(), `light of ${hex.toString(16)}`);
  const to = ((i * 97) & 255) * 65536 + ((i * 31) & 255) * 256 + i;
  for (const t of [0, 0.06, 0.35, 0.5, 1]) {
    color.setHex(hex).lerp(other.setHex(to), t);
    assert.equal(L.mixLight(L.lightOf(hex), L.lightOf(to), t).join(), color.toArray().join(), "mixed as light");
    assert.equal(L.mixHex(hex, to, t), color.getHex(), "and back as a hex colour");
  }
}
console.log(`solid: ${Object.keys(shapes).length} shapes, ${Object.keys(moves).length} moves, the same as Three.js`);
