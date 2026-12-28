// Compare shared batch lists with the lists each batch computes for itself.
import "./render_actor_test_support.mjs";
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import assert from "./safe_assert.mjs";
import { testAsync as test } from "./named_checks.mjs";
const THREE = await import("three");
const { FrameScene, unseen } = await import("../static/js/render/frame-scene.js");
const { estimateGPUMemory } = await import("../static/js/render/gpu-memory.js");
const { SceneBatch } = await import("../static/js/render/scene-batch.js");
const { Reach } = await import("../static/js/render/reach.js");
const { ProgramPrimer } = await import("../static/js/render/precompile.js");

let seed = 23;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const between = (a, b) => a + random() * (b - a);

const box = new THREE.BoxGeometry(2, 1, 4),
  ball = new THREE.SphereGeometry(1.5, 6, 4);
function batchOf(count, place, { transparent = false, roaming = false } = {}) {
  const batch = new SceneBatch(count, 2000, 6000, new THREE.MeshBasicMaterial({ transparent }));
  const ids = [batch.addGeometry(box), batch.addGeometry(ball)];
  for (let i = 0; i < count; i++)
    batch.setMatrixAt(batch.addInstance(ids[i % 2]), new THREE.Matrix4().setPosition(...place(i)));
  batch.castShadow = true;
  batch.sortObjects = false;
  batch.frustumCulled = !roaming;
  return batch;
}
const camera = new THREE.PerspectiveCamera(60, 1.6, 0.1, 300);
const look = (x, z, turn) => {
  camera.position.set(x, 4, z);
  camera.rotation.set(-0.1, turn, 0, "YXZ");
  camera.updateMatrixWorld();
};
// The instances a batch would draw now, in order, read back as the shader reads them.
const listed = (batch) => {
  const ids = batch._indirectTexture.image.data,
    start = batch.batchingIdStart ?? 0,
    out = [];
  for (let entry = 0; entry < batch._multiDrawCount; entry++) {
    const first = ids[start + entry];
    for (let k = 0; k < batch._multiDrawInstances[entry]; k++) out.push(ids[first + k]);
  }
  return out;
};
const own = (batch, material = batch.material) => {
  batch._updateDrawParameters(camera, batch.geometry, material);
  return listed(batch);
};

const scatter = () => [between(-250, 250), 0, between(-250, 250)];
const batches = [
  batchOf(400, scatter),
  batchOf(90, scatter, { roaming: true }),
  batchOf(60, scatter, { transparent: true }),
  batchOf(30, () => [between(2000, 2100), 0, 0]), // out of every camera's sight
  batchOf(30, () => [between(-2100, -2000), 0, 0], { roaming: true }),
];
const scene = new THREE.Scene();
scene.add(...batches);
const sent = [];
const renderer = {
  capabilities: { maxTextureSize: 4096 },
  shadowMap: { enabled: false },
  initTexture: (texture) => sent.push(texture),
};
const frames = new FrameScene();

await test("each batch draws what it would have listed for itself, from one texture sent before the pass", () => {
  let drew = 0;
  for (let turn = 0; turn < 24; turn++) {
    look(between(-80, 80), between(-80, 80), turn * 0.6);
    const alone = batches.map((batch) => own(batch));
    frames.enter(scene);
    try {
      sent.length = 0;
      scene.onBeforeRender(renderer, scene, camera);
      const lists = frames.lists;
      assert.equal(sent.filter((texture) => texture === lists.ring[lists.slot]).length, 1, "the lists go once");
      const before = sent.length;
      const frustum = new THREE.Frustum().setFromProjectionMatrix(
        new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
      batches.forEach((batch, i) => {
        assert.equal(batch.intersectsFrustum(frustum), alone[i].length > 0, `batch ${i}: a draw only with a list`);
        if (!alone[i].length) return;
        batch.onBeforeRender(renderer, scene, camera, batch.geometry, batch.material);
        assert.equal(batch._indirectTexture === lists.ring[lists.slot], true, "it reads the frame's texture");
        assert.equal(listed(batch).join(), alone[i].join(), `batch ${i}, turn ${turn}`);
        batch.onAfterRender();
        assert.equal(batch.batchingIdStart, 0, "and gives it back");
        drew++;
      });
      assert.equal(sent.length, before, "nothing is sent in the middle of the pass");
    } finally {
      frames.exit();
    }
    assert.deepEqual([batches[1].frustumCulled, batches[4].frustumCulled], [false, false], "put back after the frame");
  }
  assert.ok(drew > 40, `${drew} draws compared`);
  assert.ok(frames.lists.ring.length <= 6, "a few textures in turn");

  const slots = frames.lists.ring.filter(Boolean);
  assert.ok(slots.length > 1, "closed passes retain multiple textures");
  assert.equal(new Set(slots.map((texture) => texture.image.data)).size, 1, "one shared CPU array");
  const sceneOnly = estimateGPUMemory(scene);
  const retained = estimateGPUMemory(scene, { view: { frameScene: frames } });
  const texels = slots.reduce((sum, { image }) => sum + image.width * image.height, 0);
  assert.equal(retained.textures - sceneOnly.textures, slots.length);
  assert.equal(retained.texture_bytes - sceneOnly.texture_bytes, texels * 4, "one uint32 per texel in each slot");
});

await test("the first lists go without a question to the GPU process, which would wait for every program", () => {
  const three = readFileSync(new URL("../static/vendor/three/build/three.module.js", import.meta.url), "utf8");
  const body = three.slice(three.indexOf("function updateTexture("), three.indexOf("function uploadTexture("));
  const asked = [...body.matchAll(/state\.getParameter\( _gl\.(\w+) \)/g)].map(([, name]) => name);
  assert.equal(asked.length > 0, true, "what Three asks before it sends part of a texture");
  const told = new Map();
  const gl = new Proxy({}, { get: (_, name) => name });
  const opening = {
    ...renderer,
    getContext: () => gl,
    state: { pixelStorei: (name, value) => told.set(name, value) },
    initTexture: () => assert.deepEqual([...told.keys()].sort(), [...asked].sort(), "told before anything is sent"),
  };
  frames.enter(scene);
  scene.onBeforeRender(opening, scene, camera);
  frames.exit();
  assert.deepEqual([...told.values()], [0, 0, 0]);
});

await test("a batch that changes between frames is listed as it then is", () => {
  const [batch] = batches;
  look(0, 0, 0);
  const pass = () => {
    frames.enter(scene);
    scene.onBeforeRender(renderer, scene, camera);
    batch.onBeforeRender(renderer, scene, camera, batch.geometry, batch.material);
    const now = listed(batch);
    batch.onAfterRender();
    frames.exit();
    return now;
  };
  const first = pass();
  batch.setVisibleAt(first[0], false);
  const second = pass();
  assert.equal(second.includes(first[0]), false);
  assert.equal(second.length, first.length - 1);
  batch.setVisibleAt(first[0], true);
  assert.equal(pass().join(), first.join());
});

await test("an actor no camera can show is passed over, and placed when one can", () => {
  const actor = new THREE.Group(),
    part = new THREE.Mesh(box, new THREE.MeshBasicMaterial());
  actor.add(part);
  scene.add(actor);
  frames.enter(scene);
  frames.exit();
  actor.position.set(5, 0, -9);
  unseen.add(actor);
  frames.enter(scene);
  assert.equal(scene.children.includes(part), false, "not listed");
  frames.exit();
  assert.equal(part.matrixWorld.elements[12], 0, "nor placed");
  unseen.delete(actor);
  frames.enter(scene);
  assert.equal(scene.children.includes(part), true);
  frames.exit();
  assert.equal(part.matrixWorld.elements[12], 5);
  scene.remove(actor);
});

await test("nothing a camera, the wet road or a shadow map could show is out of reach", () => {
  const up = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
  const right = new THREE.Vector3(1, 0, 0).cross(up).normalize();
  const basis = { right, up: right.clone().cross(up).normalize() };
  const lights = [18, 50, 130].map((half) => ({
    half,
    target: new THREE.Object3D(),
    shadow: { camera: { right: half } },
  }));
  const reach = new Reach({ camera, _basis: basis, shadowLights: () => lights });
  const clip = new THREE.Matrix4(),
    frustum = new THREE.Frustum(),
    ball = new THREE.Sphere();
  let shown = 0,
    left = 0;
  for (let turn = 0; turn < 200; turn++) {
    look(between(-80, 80), between(-80, 80), turn);
    const ahead = camera.getWorldDirection(new THREE.Vector3());
    for (const light of lights)
      light.target.position
        .copy(camera.position)
        .addScaledVector(ahead, light.half * 0.8)
        .setY(0);
    reach.look();
    frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (let i = 0; i < 40; i++) {
      const x = camera.position.x + between(-320, 320),
        z = camera.position.z + between(-320, 320),
        radius = between(1, 9);
      // (anything at most that far from the place on the ground, above the road or mirrored below it)
      let could = false;
      for (const y of [-0.5, 0, 0.5]) {
        ball.center.set(x, y * radius, z);
        ball.radius = radius / 2;
        could ||= frustum.intersectsSphere(ball);
      }
      for (const { half, target } of lights) {
        const from = new THREE.Vector3(x, 0, z).sub(target.position);
        could ||= Math.abs(from.dot(basis.right)) < half + radius && Math.abs(from.dot(basis.up)) < half + radius;
      }
      const sees = reach.sees(x, z, radius);
      assert.ok(sees || !could, `turn ${turn}: missed one ${radius.toFixed(1)} m wide`);
      if (sees) shown++;
      else left++;
    }
  }
  assert.ok(left > shown, `most of what is around the car is left out: ${left} of ${left + shown}`);
  assert.equal(new Reach({}).sees(1e6, 1e6, 1), true, "without a camera of its own a view sees everything");
});

await test("programs are read a few a frame once linked, each once, and none that is still linking", () => {
  const read = [];
  let ready = false;
  const program = (id, isReady = () => true) => ({ isReady, getUniforms: () => read.push(id) });
  const programs = [program("a"), program("b", () => ready), program("c")];
  const primer = new ProgramPrimer({ info: { programs }, extensions: { has: () => true } });
  primer.update(0);
  assert.deepEqual(read, [], "nothing past the budget");
  primer.update(50);
  assert.deepEqual(read, ["a", "c"]);
  ready = true;
  primer.update(50);
  primer.update(50);
  assert.deepEqual(read, ["a", "c", "b"]);
  programs.push(program("d"));
  primer.update(50);
  assert.deepEqual(read, ["a", "c", "b", "d"], "one made later too");
  programs.splice(0, 1, programs.pop()); // (as Three releases one)
  programs.push(program("e"));
  primer.update(50);
  assert.deepEqual(read, ["a", "c", "b", "d", "e"], "or one that takes a released one's place");
});

await test("one passed fence covers startup slices until a program is replaced or a frame is drawn", async () => {
  let now = 1,
    issued = 0,
    passed = 0;
  const busy = new Set([2]); // the replacement program's fence needs a second poll
  const gl = {
    TIMEOUT_EXPIRED: 1,
    fenceSync: () => ++issued,
    clientWaitSync: (sync) => (busy.delete(sync) ? 1 : 2),
    deleteSync: (sync) => {
      passed = sync;
    },
    flush() {},
  };
  const read = [];
  const program = (id) => ({
    isReady: () => true,
    getUniforms() {
      read.push([id, passed]);
      now += 8; // one program per slice
      // Between slices Three replaces a middle entry, leaving the length and last program alone.
      if (id === "b") queueMicrotask(() => (programs[2] = program("x")));
      if (id === "x") queueMicrotask(() => primer.sent());
    },
  });
  const programs = ["a", "b", "c", "d", "e"].map(program);
  const primer = new ProgramPrimer({ info: { programs }, extensions: { has: () => false }, getContext: () => gl });
  const clock = mock.method(performance, "now", () => now);
  const timer = mock.method(globalThis, "setTimeout");
  try {
    const ahead = primer.all();
    assert.deepEqual(read, [["a", 1]], "the page gets a turn between slices");
    assert.equal(await ahead, true);
    assert.deepEqual(read, [
      ["a", 1],
      ["b", 1],
      ["x", 2],
      ["d", 3],
      ["e", 3],
    ]);
    assert.equal(issued, 3);
    assert.equal(timer.mock.callCount(), 1, "a polling delay only while the replacement is still linking");
    programs.push(program("f"), program("g"));
    assert.equal(
      await primer.all({ drawn: () => read.at(-1)[0] === "f" }),
      false,
      "a manual draw stops the next slice",
    );
    assert.deepEqual(read.at(-1), ["f", 4]);
    assert.equal(primer.update(50), false, "the next frame needs its own fence");
    primer.sent();
    assert.equal(primer.update(50), true);
    assert.deepEqual(read.at(-1), ["g", 5]);
  } finally {
    timer.mock.restore();
    clock.mock.restore();
  }
});

await test("startup still waits for each program where the browser reports links individually", async () => {
  let linked = false;
  const read = [];
  const programs = [
    { isReady: () => linked, getUniforms: () => read.push("late") },
    { isReady: () => true, getUniforms: () => read.push("ready") },
  ];
  const primer = new ProgramPrimer({ info: { programs }, extensions: { has: () => true } });
  const ahead = primer.all({ sliceMs: Infinity });
  assert.deepEqual(read, ["ready"]);
  linked = true;
  assert.equal(await ahead, true);
  assert.deepEqual(read, ["ready", "late"]);
});

await test("a browser that cannot say whether a program has linked is asked once nothing it was sent is left", async () => {
  const read = [];
  const program = (id) => ({ isReady: () => true, getUniforms: () => read.push(id) });
  const programs = [program("a"), program("b")];
  let passed = false,
    fences = 0;
  const gl = {
    TIMEOUT_EXPIRED: 1,
    fenceSync: () => ++fences,
    clientWaitSync: () => (passed ? 2 : 1),
    deleteSync: () => fences--,
    flush() {},
  };
  const primer = new ProgramPrimer({ info: { programs }, extensions: { has: () => false }, getContext: () => gl });
  // (a frame asks, then draws)
  const frame = () => {
    primer.update(50);
    primer.sent();
  };
  const ahead = primer.all({ limitMs: 5000 });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([read.length, fences], [0, 1], "one fence, and no question before it has passed");
  passed = true;
  assert.equal(await ahead, true);
  assert.deepEqual([read.join(), fences], ["a,b", 0], "all of them before anything is drawn");
  assert.equal(
    await new ProgramPrimer({ ...primer.renderer, info: { programs: [program("x")] } }).all({ limitMs: 0 }),
    false,
  );
  passed = false;
  const byHand = new ProgramPrimer({ ...primer.renderer, info: { programs: [program("x")] } });
  assert.equal(await byHand.all({ drawn: () => true }), false, "and it does not wait for a frame drawn by hand");
  programs.push(program("c"));
  frame();
  frame();
  assert.deepEqual([read.join(), fences], ["a,b", 1], "a new program waits for a fence of its own");
  passed = true;
  frame();
  assert.deepEqual([read.join(), fences], ["a,b", 1], "and not while a later frame may still be drawn");
  frame();
  assert.deepEqual([read.join(), fences], ["a,b,c", 0]);
  passed = false;
  programs.push(program("d"));
  frame();
  frame();
  passed = true;
  primer.asked -= 60_000;
  frame();
  assert.deepEqual(read.join(), "a,b,c,d", "unless a frame is always still being drawn");
  passed = false;
  programs.push(program("e"));
  frame();
  frame();
  passed = true;
  primer.asked -= 60_000;
  primer.fence.at -= 1000;
  frame();
  assert.deepEqual(read.join(), "a,b,c,d", "and never while the drawing is a second behind");
});

await test("the vendored renderer still has the patches this relies on (vendor/three/README.md)", () => {
  const at = new URL("../static/vendor/three/", import.meta.url);
  const three = readFileSync(new URL("build/three.module.js", at), "utf8");
  const notes = readFileSync(new URL("README.md", at), "utf8");
  for (const [patch, note] of [
    ["p_uniforms.setOptional( _gl, object, 'batchingIdStart' )", "batchingIdStart"],
    [
      "result = ( light.isPointLight === true ) ? _distanceMaterial : getDepthMaterialOfKind( object )",
      "depth material for each kind",
    ],
    ["new WebGLRenderTarget( _shadowMapSize.x, _shadowMapSize.y, { format: RedFormat } )", "one byte"],
    ["result.colorWrite = type === VSMShadowMap", "no colour"],
    ["gl.invalidateFramebuffer( gl.FRAMEBUFFER, _colorAttachment )", "discarded after a pass"],
  ]) {
    assert.equal(three.includes(patch), true, patch);
    assert.equal(notes.includes(note), true, note);
  }
});
