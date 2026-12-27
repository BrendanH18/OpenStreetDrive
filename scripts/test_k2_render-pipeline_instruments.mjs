// Frame timing and GPU memory estimates from the stats readout.
import "./render_actor_test_support.mjs";
import assert, { assertFields } from "./safe_assert.mjs";

const THREE = await import("three");
const { estimateGPUMemory, textureBytes, targetBytes, texelBytes, viewTargets, megabytes } = await import(
  "../static/js/render/gpu-memory.js"
);
const multisampled = new THREE.WebGLRenderTarget(100, 50, { type: THREE.HalfFloatType, samples: 4 });
const extensions = { has: (name) => name === "WEBGL_multisampled_render_to_texture" };

// 1. Texture, target and geometry sizes.
{
  const data = new THREE.DataTexture(new Uint8Array(64 * 32 * 4), 64, 32);
  assert.equal(texelBytes(data), 4);
  assert.equal(textureBytes(data), 64 * 32 * 4, "no mipmaps on a data texture");
  const canvas = new THREE.Texture({ width: 256, height: 128 });
  assert.equal(textureBytes(canvas), Math.round(256 * 128 * 4 * (4 / 3)), "a mipmapped texture adds its chain");
  const half = new THREE.DataTexture(new Uint16Array(4 * 4 * 4), 4, 4, THREE.RGBAFormat, THREE.HalfFloatType);
  assert.equal(texelBytes(half), 8);
  const red = new THREE.DataTexture(new Float32Array(16), 4, 4, THREE.RedFormat, THREE.FloatType);
  assert.equal(texelBytes(red), 4);
  const target = multisampled;
  assert.equal(targetBytes(target), 300000, "the resolve framebuffer has its own depth buffer");
  const implicit = { extensions };
  assert.equal(targetBytes(target, implicit), 280000, "implicit resolve shares the multisample depth buffer");
  implicit.properties = new Map([[target, { __useRenderToTexture: false }]]);
  assert.equal(targetBytes(target, implicit), 300000, "the target can opt out of implicit resolve");
  const flat = new THREE.WebGLRenderTarget(10, 10, { depthBuffer: false });
  assert.equal(targetBytes(flat), 400);
  assert.equal(targetBytes(null), 0);

  const scene = new THREE.Scene();
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshStandardMaterial({ map: data });
  scene.add(new THREE.Mesh(geometry, material), new THREE.Mesh(geometry, material)); // shared: counted once
  const instanced = new THREE.InstancedMesh(geometry, material, 10);
  scene.add(instanced);
  const shader = new THREE.ShaderMaterial({ uniforms: { tex: { value: canvas } } });
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), shader));
  const geoBytes = (g) =>
    g.index.array.byteLength + Object.values(g.attributes).reduce((n, a) => n + a.array.byteLength, 0);
  const estimate = estimateGPUMemory(scene, { targets: [target, null] });
  assert.equal(estimate.geometries, 2);
  assert.equal(
    estimate.geometry_bytes,
    geoBytes(geometry) + geoBytes(new THREE.PlaneGeometry()) + instanced.instanceMatrix.array.byteLength,
  );
  assert.equal(estimate.textures, 2, "material maps and shader uniforms");
  assert.equal(estimate.texture_bytes, textureBytes(data) + textureBytes(canvas));
  assert.equal(estimate.target_bytes, targetBytes(target));
  assert.equal(
    estimate.total_bytes,
    estimate.geometry_bytes + estimate.texture_bytes + estimate.target_bytes + estimate.shadow_bytes,
  );
  // A light's shadow map counts as shadow memory, not as a texture.
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  sun.shadow.map = new THREE.WebGLRenderTarget(512, 512);
  scene.add(sun);
  assert.equal(estimateGPUMemory(scene).shadow_bytes, targetBytes(sun.shadow.map));
  assert.equal(megabytes(1024 * 1024), 1);
  // The view's own targets: post-processing, bloom, SMAA and the mirror.
  const fakeView = {
    reflection: { rt: target },
    post: {
      sceneRT: flat,
      displayRT: flat.clone(),
      bloom: {
        renderTargetBright: flat.clone(),
        renderTargetsHorizontal: [flat.clone()],
        renderTargetsVertical: [flat.clone()],
      },
      smaa: { _edgesRT: flat.clone(), _weightsRT: flat.clone() },
    },
  };
  const viewBytes = () => estimateGPUMemory(scene, { targets: viewTargets(fakeView) }).target_bytes;
  const withoutAO = viewBytes();
  assert.equal(withoutAO, targetBytes(target) + 7 * targetBytes(flat));
  const gtaoRenderTarget = new THREE.WebGLRenderTarget(17, 9, { type: THREE.HalfFloatType, depthBuffer: false });
  fakeView.post.ao = { gtaoRenderTarget, pdRenderTarget: gtaoRenderTarget.clone() };
  assert.equal(viewBytes() - withoutAO, 2 * 17 * 9 * 8, "occlusion and denoising each keep an RGBA16F target");
}

// 2. The live readout: slow frames, hitches, the mirror's share and the memory line.
{
  const appended = [];
  globalThis.document.body = { append: (el) => appended.push(el) };
  const realCreate = globalThis.document.createElement;
  globalThis.document.createElement = () => ({
    style: {},
    setAttribute() {},
    remove() {},
  });
  const { FrameStats, HITCH_MS, DRAW_BUDGET, percentile, GPUTimer } = await import(
    "../static/js/render/frame-stats.js"
  );
  assert.equal(percentile([5, 1, 3, 2, 4], 0.5), 3);
  assert.equal(percentile([], 0.95), 0);
  const info = {
    autoReset: true,
    render: { calls: 0, triangles: 0 },
    memory: { geometries: 12, textures: 7 },
    programs: [1, 2, 3],
    reset() {
      this.render.calls = 0;
      this.render.triangles = 0;
    },
  };
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  const { FramePasses } = await import("../static/js/render/frame-passes.js");
  const renderer = { info, extensions, shadowMap: { render() {} } };
  const view = { scene, renderer };
  const stats = new FrameStats(renderer, { view, every: 500, memoryEvery: 2000 });
  let frameId = 0;
  const frame = (now, calls, mirror = 0) => {
    stats.begin();
    const passes = new FramePasses(renderer, ++frameId);
    info.render.calls += mirror;
    passes.end("reflection");
    info.render.calls += calls - mirror;
    passes.end("main");
    view.lastFrame = passes.result();
    passes.restore();
    return stats.end(now);
  };
  frame(0, 100);
  assert.equal(stats.snapshot(), null, "nothing before the first refresh");
  let t = 0;
  for (let i = 0; i < 20; i++) frame((t += 16), 300, 80);
  assert.equal(frame((t += 80), 300, 80), null, "a hitch, inside the half-second window");
  const text = frame((t += 400), 300, 80); // and a long one that closes it
  assert.ok(HITCH_MS < 80);
  const lines = text.split("\n");
  assert.equal(lines.length, 7, text);
  assert.match(lines[6], /^1% low \d+ fps {2}jitter \d+\.\d ms$/, "the third-thousand line comes last");
  assert.match(lines[0], /^\d+ fps {2}\d+\.\d ms$/);
  assert.equal(lines[1], "300 draws  0.00 M tris", "at the budget, not over it");
  assert.match(lines[2], /^p95 80\.0 ms {2}worst 400\.0 ms {2}2 hitches$/);
  assert.match(lines[3], /^render CPU \d+\.\d ms$/, "no GPU timer or long-task support here");
  assert.equal(lines[4], `#${frameId}  mirror 80  main 220 draws`);
  assert.match(lines[5], /^GPU 0 MB {2}12 geo {2}7 tex {2}3 prog$/);
  assert.equal(stats.memory.geometries, 1, "the estimate counts the scene's geometries");
  const snap = stats.snapshot();
  assert.equal(snap.draw_calls, 300);
  assert.equal(snap.hitches, 2);
  assert.equal(snap.worst_ms, 400);
  assert.equal(snap.mirror_draws, 80);
  assert.equal(snap.over_budget, false);
  assert.equal(snap.gpu_ms, null);
  assert.equal(typeof snap.gpu_memory_bytes, "number");
  snap.draw_calls = 0;
  assert.equal(stats.snapshot().draw_calls, 300, "a copy, not the readout's own");
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial()));
  view.reflection = { rt: multisampled };
  frame(t + 500, DRAW_BUDGET + 1);
  assert.match(
    stats.el.textContent.split("\n")[1],
    new RegExp(`^${DRAW_BUDGET + 1} draws {2}0.00 M tris {2}over ${DRAW_BUDGET}$`),
  );
  frame(t + 1000, 300);
  frame(t + 1500, 300);
  assert.equal(stats.memory.geometries, 1, "the readout keeps the previous sample between memory refreshes");
  frame(t + 2000, 300);
  assert.equal(stats.memory.geometries, 2, "the first refresh due includes the new mesh");
  assert.equal(stats.memory.target_bytes, 280000, "the readout uses the renderer's multisample mode");
  assert.ok(!stats.el.textContent.includes("mirror"), "no mirror line in a dry frame");
  stats.dispose();
  assert.equal("frameStats" in view, false);
  // The GPU timer: one query at a time, results as they arrive, disjoint samples dropped.
  const queries = [];
  let available = false,
    disjoint = false;
  const ext = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 };
  const gl = {
    QUERY_RESULT_AVAILABLE: 3,
    QUERY_RESULT: 4,
    getExtension: (name) => (name === "EXT_disjoint_timer_query_webgl2" ? ext : null),
    createQuery: () => queries.push({ deleted: false }) && queries.at(-1),
    beginQuery() {},
    endQuery() {},
    deleteQuery: (q) => (q.deleted = true),
    getQueryParameter: (_q, what) => (what === 3 ? available : 4e6),
    getParameter: () => disjoint,
  };
  const timer = new GPUTimer(gl);
  timer.begin();
  timer.end();
  assert.equal(timer.take(), null, "the result is not back yet");
  const run = [];
  timer.begin();
  timer.end(run);
  assert.equal(queries.length, 2, "a new query while the last waits");
  available = true;
  timer.end(run);
  assert.deepEqual(run, [4], "ignore a query issued before the timed drive");
  assert.equal(timer.take(), 4, "4 ms, each query read once");
  assert.equal(
    queries.every((q) => q.deleted),
    true,
  );
  available = false;
  timer.begin();
  timer.end(run);
  timer.begin();
  timer.end(run);
  available = true;
  disjoint = true;
  gl.getParameter = () => {
    const value = disjoint;
    disjoint = false;
    return value;
  };
  timer.begin();
  timer.end(run);
  assert.ok(
    queries.every((q) => q.deleted),
    "a clock change drops every outstanding query",
  );
  assert.deepEqual(run, [4], "a disjoint sample stays out of the timed drive");
  assert.equal(timer.take(), null, "a disjoint clock's sample is dropped");
  assert.equal(new GPUTimer(null).ext, null);
  assert.equal(info.autoReset, true);
  // Ultra on wet roads: the shadow pass nests inside the mirror, with draws on both sides.
  const add = (calls) => {
    info.render.calls += calls;
    info.render.triangles += 100 * calls;
  };
  const cascades = [{ shadow: {} }, { shadow: {} }, { shadow: {} }];
  const renderShadows = () => {
    add(40);
    cascades[0].shadow.needsUpdate = false;
    cascades[2].shadow.needsUpdate = false;
  };
  renderer.shadowMap.render = renderShadows;
  const shadowed = new FrameStats(renderer, { view });
  const ultraFrame = (now) => {
    shadowed.begin();
    for (const light of cascades) light.shadow.needsUpdate = true;
    const counts = new FramePasses(renderer, ++frameId, cascades);
    add(10);
    renderer.shadowMap.render();
    add(20);
    counts.end("reflection");
    add(70);
    counts.end("prepass");
    add(132);
    counts.end("main");
    add(8);
    counts.end("post");
    view.lastFrame = counts.result();
    counts.restore();
    assert.equal(renderer.shadowMap.render, renderShadows);
    return shadowed.end(now);
  };
  ultraFrame(0);
  const ultra = ultraFrame(600).split("\n");
  assert.equal(ultra[4], `#${frameId}  shadow 40  mirror 30  prepass 70  main 132  post 8 draws`);
  const record = shadowed.snapshot();
  assert.equal(record.frame_id, frameId);
  assert.equal(record.cascade_mask, 5, "an update left pending never ran");
  assertFields(record, { mirror_triangles: 3000, shadow_draws: 40, draw_calls: 280, triangles: 28000 });
  assert.match(shadowed.toCSV(), /frame_id,cascade_mask,main_draws,main_triangles/);
  shadowed.dispose();
  globalThis.document.createElement = realCreate;
}

// 3. The draw-call breakdown: every shadow camera is a shadow pass, Ultra's prepass has its own,
// and unnamed objects are labelled by shape, material and the names around them.
{
  globalThis.window = globalThis;
  const { profileDrawCalls, profileRendering } = await import("../static/tests/render-profile.js");
  const scene = new THREE.Scene();
  const cascades = [0, 1, 2].map(() => {
    const light = new THREE.DirectionalLight();
    light.castShadow = true;
    scene.add(light);
    return light;
  });
  const roads = new THREE.Group(); // unnamed, holding a named mesh
  const posts = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  posts.name = "Sign posts";
  const plain = new THREE.Mesh(new THREE.CylinderGeometry(), new THREE.MeshStandardMaterial());
  roads.add(posts, plain);
  const car = new THREE.Group();
  car.name = "car-sedan";
  const sprite = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.SpriteMaterial());
  car.add(sprite);
  scene.add(roads, car);
  // (a post-processing pass's full-screen quad, outside the scene, its shader named)
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShaderMaterial({ name: "SMAAEdgesShader" }));
  const sceneRT = { name: "scene" },
    depthRT = { name: "depth" },
    mirrorRT = { name: "mirror" },
    shadowRT = { name: "shadow" };
  let target = null;
  const info = { render: { calls: 0, triangles: 0 } };
  const renderer = {
    info,
    getRenderTarget: () => target,
    renderBufferDirect(_camera, _scene, geometry) {
      info.render.calls++;
      info.render.triangles += geometry.index ? geometry.index.count / 3 : 0;
    },
  };
  const camera = new THREE.PerspectiveCamera();
  const draw = (cam, t, object) => {
    target = t;
    renderer.renderBufferDirect(cam, scene, object.geometry, object.material, object, null);
  };
  const view = {
    renderer,
    scene,
    sun: cascades[0],
    reflection: { rt: mirrorRT },
    post: { sceneRT, depthRT },
    render() {
      for (const light of cascades) draw(light.shadow.camera, shadowRT, posts);
      draw(camera, depthRT, posts);
      draw(camera, mirrorRT, posts);
      draw(camera, sceneRT, posts);
      draw(camera, sceneRT, plain);
      draw(camera, sceneRT, sprite);
      draw(camera, { name: "display" }, plain);
      draw(camera, { name: "display" }, quad);
    },
  };
  const breakdown = profileDrawCalls({ world: { paused: false }, view }, { top: 10 });
  assert.equal(breakdown.passes.shadow.draws, 3, "every cascade's shadow camera");
  assert.equal(breakdown.passes.prepass.draws, 1);
  assert.equal(breakdown.passes.reflection.draws, 1);
  assert.equal(breakdown.passes.main.draws, 3);
  assert.equal(breakdown.passes.post.draws, 2);
  assert.equal(breakdown.draw_calls, 10);
  // Triangles by pass and by label: the box has 12, the cylinder 96 and the plane 2.
  assert.equal(breakdown.passes.shadow.triangles, 36);
  assert.equal(breakdown.passes.main.triangles, 12 + new THREE.CylinderGeometry().index.count / 3 + 2);
  assert.equal(breakdown.top.find((row) => row.label === "Sign posts")?.triangles, 12 * 6);
  const labels = breakdown.top.map((row) => row.label);
  assert.ok(labels.includes("PlaneGeometry SpriteMaterial < car-sedan"), labels.join(" | "));
  const unnamed = labels.find((l) => l.startsWith("Mesh CylinderGeometry MeshStandardMaterial in #"));
  assert.ok(unnamed?.endsWith("Group: Sign posts"), unnamed);
  assert.ok(
    labels.includes('Mesh PlaneGeometry ShaderMaterial "SMAAEdgesShader" in (outside the scene)'),
    labels.join(" | "),
  );
  assert.ok(breakdown.roots.some((r) => r.root.endsWith("Group: Sign posts") && r.draws === 8));

  // Eight frames of the cascade schedule. A ninth draw for labels would
  // incorrectly report a different shadow count than the measured frame.
  const { FramePasses } = await import("../static/js/render/frame-passes.js");
  const world = { paused: false };
  const original = renderer.renderBufferDirect;
  info.autoReset = true;
  info.reset = () => {
    info.render.calls = info.render.triangles = 0;
  };
  view.canvas = { width: 480, height: 300 };
  view.frameId = 0;
  view.cascades = cascades;
  const renderShadows = () => {
    for (const light of cascades) {
      if (light.shadow.needsUpdate) draw(light.shadow.camera, shadowRT, posts);
      light.shadow.needsUpdate = false;
    }
  };
  renderer.shadowMap = { render: renderShadows };
  view.render = () => {
    const id = ++view.frameId;
    cascades.forEach((light, i) => {
      light.shadow.needsUpdate = id % 2 ** i === 0;
    });
    const counts = new FramePasses(renderer, id, cascades);
    try {
      renderer.shadowMap.render();
      draw(camera, mirrorRT, posts);
      counts.end("reflection");
      draw(camera, sceneRT, posts);
      counts.end("main");
      view.lastFrame = counts.result();
    } finally {
      counts.restore();
    }
  };
  const profile = profileRendering({ world, view }, { frames: 8, warmup: 4, top: 10, subtree: "Sign posts" });
  assert.equal(view.frameId, 12);
  assert.deepEqual(
    profile.samples.map((s) => s.cascade_mask),
    [1, 3, 1, 7, 1, 3, 1, 7],
  );
  assert.deepEqual(profile.draw_calls_range, [3, 5]);
  assert.equal(profile.draw_calls_mean, 3.75);
  assert.deepEqual(profile.triangles_range, [36, 60]);
  assertFields(profile, { triangles_mean: 45, subtree_triangles_mean: 45 });
  assert.equal(profile.samples[3].subtree.passes.shadow.triangles, 36);
  assert.equal(profile.subtree_draws_mean, 3.75);
  assert.equal(view.lastFrame.subtree, undefined);
  assert.throws(
    () => profileRendering({ world, view }, { frames: 1, warmup: 0, subtree: "absent" }),
    /No scene object/,
  );
  assert.equal(profile.frame_id, profile.breakdown.frame_id);
  assert.equal(profile.draw_calls, profile.breakdown.draw_calls);
  assert.equal(profile.triangles, profile.breakdown.triangles);
  assert.equal(profile.breakdown.passes.shadow.draws, 3);
  assert.equal(profile.cpu_ms.frames, 7);
  renderer.shadowMap.render = () => {
    throw new Error("render aborted");
  };
  assert.throws(() => profileRendering({ world, view }, { frames: 1, warmup: 0, top: 1 }), /render aborted/);
  assert.equal(renderer.renderBufferDirect, original);
  assert.equal(info.autoReset, true);
  assert.equal(world.paused, false);
}

// 4. The startup precompile (render/precompile.js compiles each pass): with the extension it resolves
// true once every program is ready, false on a timeout or a failure; without it, true once the
// compiles are issued, and false when the renderer cannot compile at all.
{
  const { SceneView } = await import("../static/js/render/scene.js");
  const fakeRenderer = ({ parallel = true, ready = () => true, fail = false } = {}) => {
    const programs = [];
    let target = null;
    const renderer = {
      info: { programs },
      asked: [],
      extensions: { has: (name) => parallel && name === "KHR_parallel_shader_compile" },
      shadowMap: { enabled: false },
      getRenderTarget: () => target,
      getActiveCubeFace: () => 0,
      getActiveMipmapLevel: () => 0,
      setRenderTarget: (next) => {
        target = next;
      },
      compile(objects, camera, scene) {
        if (fail) throw new Error("lost");
        const lights = scene?.children.filter((object) => object.isLight).length;
        const drawn = objects.children.map((object) => street.indexOf(Object.getPrototypeOf(object)));
        renderer.asked.push({ scene: scene === view.scene, camera: camera === view.camera, target, drawn, lights });
        programs.push({ isReady: ready });
        return new Set();
      },
    };
    return renderer;
  };
  const view = Object.create(SceneView.prototype);
  const thing = (visible) => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    mesh.visible = visible;
    return mesh;
  };
  view.scene = new THREE.Scene().add(thing(true), thing(false), thing(false));
  const street = view.scene.children; // (a compile puts the scene's lights in their place for a moment)
  view.camera = new THREE.PerspectiveCamera();
  view.post = null;
  view.renderer = fakeRenderer();
  assert.equal(await view.precompile(), true);
  const [main] = view.renderer.asked;
  assert.equal(main.scene && main.camera && main.target === null, true, "Low's main pass draws onto the canvas");
  assert.equal(view.renderer.getRenderTarget(), null, "the render target is restored");
  let checks = 0;
  view.renderer = fakeRenderer({ ready: () => ++checks > 3 });
  assert.equal(await view.precompile(), true, "waits until every program is ready");
  assert.equal(checks > 3, true);
  // (a program an earlier precompile issued may still be compiling, and this frame may share it)
  let polls = 0;
  view.renderer = fakeRenderer();
  view.renderer.info.programs.push({ isReady: () => ++polls > 3 });
  assert.equal(await view.precompile(), true);
  assert.equal(polls > 3, true, "waits for a program an earlier precompile left compiling");
  view.renderer = fakeRenderer({ ready: () => false });
  assert.equal(await view.precompile(20), false, "a slow compile does not hold up the drive");
  view.renderer = fakeRenderer({ fail: true });
  assert.equal(await view.precompile(), false);
  // (a program released while it compiles, its material disposed, is not waited for)
  view.renderer = fakeRenderer({ ready: () => false });
  const waiting = view.precompile(1000);
  view.renderer.info.programs.length = 0;
  assert.equal(await waiting, true);
  // Without the extension the compiles are issued and the frame waits for what is left.
  view.renderer = fakeRenderer({
    parallel: false,
    ready: () => assert.fail("no completion query without the extension"),
  });
  assert.equal(await view.precompile(), true);
  // What is hidden is not waited for: it follows the first frame, a program a call.
  const asked = () => view.renderer.asked.splice(0).map(({ drawn }) => drawn.join());
  assert.deepEqual(asked(), ["0"], "what shows");
  assert.deepEqual(
    [view.compileMore(50), view.compileMore(50), asked().join()],
    [true, true, "1,2"],
    "a program a call",
  );
  assert.deepEqual([view.compileMore(50), view.compileMore(50), asked().length], [false, false, 0], "and then no more");
  assert.equal(await view.precompile(undefined, { all: true }), true);
  assert.deepEqual([asked().join(), view.compileMore()], ["0,1,2", false], "or all of it at once");
  // While the street is built, each piece once, for the lights the street will have.
  view.compileAhead({ point: 2 });
  view.scene.add(new THREE.PointLight(), thing(true));
  view.compileAhead({ point: 2 });
  view.compileAhead({ point: 2 });
  const ahead = view.renderer.asked.splice(0).map(({ drawn, lights }) => `${drawn.join()} by ${lights}`);
  assert.deepEqual(ahead, ["0 by 2", "4 by 2"]);
  view.renderer = { extensions: { has: () => false } };
  assert.equal(await view.precompile(), false);
}

process.exit(0);
