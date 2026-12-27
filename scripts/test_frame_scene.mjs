// FrameScene (static/js/render/frame-scene.js) lists what Three's own walk of the scene would reach, in
// the same order, with the world matrices Object3D.updateMatrixWorld gives, and puts the scene back.
import "./render_actor_test_support.mjs";
import assert from "./safe_assert.mjs";
const THREE = await import("three");
const { FrameScene, posed } = await import("../static/js/render/frame-scene.js");

let seed = 5;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const geometry = new THREE.BoxGeometry(),
  material = new THREE.MeshBasicMaterial();

// A group with a rule of its own for placing what it holds (ego-effects.js has one).
class Pinned extends THREE.Group {
  updateMatrixWorld(force) {
    this.matrixWorld.identity();
    for (const child of this.children) child.updateMatrixWorld(force);
  }
}

// Two copies of one random scene: `own` goes through FrameScene, `three` through Three.
function twins() {
  const plan = [];
  const grow = (depth) => {
    const kind = ["group", "mesh", "bone", "sprite", "light", "line", "points", "pinned"][Math.floor(random() * 8)];
    const node = { kind, seed: random(), children: [] };
    if (depth < 4) for (let i = 0; i < random() * 4; i++) node.children.push(grow(depth + 1));
    return node;
  };
  for (let i = 0; i < 60; i++) plan.push(grow(0));
  const make = ({ kind, seed: s, children }) => {
    const object = {
      group: () => new THREE.Group(),
      mesh: () => new THREE.Mesh(geometry, material),
      bone: () => new THREE.Bone(),
      sprite: () => new THREE.Sprite(),
      light: () => new THREE.PointLight(),
      line: () => new THREE.LineSegments(geometry, material),
      points: () => new THREE.Points(geometry, material),
      pinned: () => new Pinned(),
    }[kind]();
    object.position.set(s * 40 - 20, s * 3, s * 70 - 30);
    object.rotation.set(s, s * 5, 0);
    object.scale.setScalar(0.5 + s);
    object.visible = s > 0.15;
    if (s > 0.9) object.layers.mask = 0; // (its batch draws it)
    if (s > 0.6 && s < 0.7) {
      object.updateMatrix();
      object.matrixAutoUpdate = false;
    }
    for (const child of children) object.add(make(child));
    return object;
  };
  return [0, 1].map(() => {
    const scene = new THREE.Scene();
    for (const node of plan) scene.add(make(node));
    return scene;
  });
}
const flat = (scene) => {
  const all = [];
  scene.traverse((object) => all.push(object));
  return all;
};
const drawable = (o) => o.isMesh || o.isLine || o.isPoints || o.isSprite || o.isLight;
const reached = (object, out = []) => {
  if (!object.visible) return out;
  if (object.layers.mask !== 0 && drawable(object)) out.push(object);
  for (const child of object.children) reached(child, out);
  return out;
};

const [own, three] = twins();
const all = flat(own),
  twin = flat(three);
const frames = new FrameScene();
const ids = new Map(all.map((object, i) => [object, i]));
const twinIds = new Map(twin.map((object, i) => [object, i]));
const tree = () => all.map((object) => object.children.map((child) => ids.get(child)).join()).join(";");
const before = tree();
for (let frame = 0; frame < 40; frame++) {
  // Things move, hide and show between frames, parents and children alike.
  for (let k = 0; k < 25; k++) {
    const i = 1 + Math.floor(random() * (all.length - 1));
    const what = random(),
      to = random();
    for (const object of [all[i], twin[i]]) {
      if (what < 0.5) object.position.x += to;
      else if (what < 0.8) object.visible = to > 0.4;
      else object.rotation.y = to;
      if (!object.matrixAutoUpdate && what < 0.5 && to > 0.5) object.updateMatrix();
    }
  }
  three.updateMatrixWorld();
  frames.enter(own);
  const list = own.children.map((object) => ids.get(object));
  const leaves = own.children.every((object) => object.children.length === 0);
  frames.exit();
  assert.equal(leaves, true, "a listed object's children are listed beside it");
  assert.equal(
    list.join(),
    reached(three)
      .map((object) => twinIds.get(object))
      .join(),
    `frame ${frame}`,
  );
  assert.equal(tree(), before, "the scene is put back");
  own.traverseVisible((object) => {
    const want = twin[ids.get(object)].matrixWorld.elements;
    assert.equal(
      object.matrixWorld.elements.every((v, k) => v === want[k]),
      true,
      `frame ${frame}: ${object.type} ${ids.get(object)} is where Three puts it`,
    );
  });
}

// A hidden subtree is not placed, so it is all placed when it shows again though nothing moves then.
{
  const scene = new THREE.Scene(),
    car = new THREE.Group(),
    lamp = new THREE.Mesh(geometry, material),
    lens = new THREE.Mesh(geometry, material);
  scene.add(car.add(lamp.add(lens)));
  for (const object of [car, lamp, lens]) object.matrixAutoUpdate = false;
  lamp.visible = false;
  frames.enter(scene);
  frames.exit();
  car.matrix.setPosition(7, 0, 0);
  car.matrixWorldNeedsUpdate = true;
  frames.enter(scene);
  frames.exit();
  lamp.visible = true;
  // The lamp can join a batch and return to direct drawing. Its lens always draws separately.
  for (const mask of [1, 0, 1]) {
    lamp.layers.mask = mask;
    frames.enter(scene);
    assert.deepEqual(
      scene.children.map((object) => object.id),
      mask ? [lamp.id, lens.id] : [lens.id],
    );
    frames.exit();
    assert.equal(lens.matrixWorld.elements[12], 7);
  }
}

// A group with a render order, and a level of detail each camera picks, are left for Three to walk.
{
  const scene = new THREE.Scene(),
    ordered = new THREE.Group(),
    lod = new THREE.LOD();
  ordered.renderOrder = 3;
  ordered.position.x = 2;
  ordered.add(new THREE.Mesh(geometry, material));
  lod.addLevel(new THREE.Mesh(geometry, material), 0);
  scene.add(ordered, lod);
  frames.enter(scene);
  assert.equal(scene.children.length, 2);
  assert.equal(scene.children[0] === ordered && scene.children[1] === lod, true);
  assert.equal(ordered.children.length === 1 && ordered.children[0].matrixWorld.elements[12] === 2, true);
  frames.exit();
}

// An actor its batch has placed is listed without being placed again, for one frame.
{
  const scene = new THREE.Scene(),
    car = new THREE.Group(),
    body = new THREE.Mesh(geometry, material);
  scene.add(car.add(body));
  car.updateMatrixWorld();
  posed.add(car);
  car.position.x = 4;
  frames.enter(scene);
  assert.equal(scene.children.length, 1);
  frames.exit();
  assert.equal(body.matrixWorld.elements[12], 0, "taken as placed");
  assert.equal(posed.size, 0);
  frames.enter(scene);
  frames.exit();
  assert.equal(body.matrixWorld.elements[12], 4);
}
