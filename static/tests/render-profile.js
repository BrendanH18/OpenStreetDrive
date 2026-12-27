// Compare CPU render submission and geometry in the current view, without advancing the world.
// Warm-up excludes shader compilation. This does not measure GPU time or delivered frame rate.
export function profileRendering(app = window.__jev, { frames = 60, warmup = 12, top = null, subtree = null } = {}) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  if (!Number.isInteger(frames) || frames < 1 || !Number.isInteger(warmup) || warmup < 0) {
    throw new Error("frames must be positive and warmup must be nonnegative integers");
  }
  const { world, view } = app,
    info = view.renderer.info;
  const paused = world.paused,
    autoReset = info.autoReset;
  world.paused = true;
  info.autoReset = false;
  try {
    for (let i = 0; i < warmup; i++) view.render(0);
    const times = [],
      samples = [];
    // The comparison runner requests a breakdown. Trace every frame there,
    // including on older servers, so both sides pay for the same per-draw hook.
    // Resolve scene membership once, outside the timed region. Include every
    // matching node (for example, each cell named "Surrounding trees").
    let members;
    if (subtree) {
      members = new WeakSet();
      let found = false;
      view.scene.traverse((o) => {
        // Before the compacted instance renderer, the fallback's parking group
        // had no name. Identify it by its handles on this world's parked cars.
        const oldParking =
          subtree === "Parked cars" &&
          !o.name &&
          o.isGroup &&
          o.userData.instances instanceof WeakMap &&
          (world.parked?.list.length === 0
            ? o.userData.count === 0
            : world.parked?.list.some((car) => o.userData.instances.has(car)));
        if (o.name !== subtree && !oldParking) return;
        found = true;
        o.traverse((child) => members.add(child));
      });
      if (!found) throw new Error(`No scene object named ${subtree}`);
    }
    const traced = top !== null || view.frameId == null || !!members;
    let breakdown;
    for (let i = 0; i < frames; i++) {
      const label = top !== null && i === frames - 1;
      let measured;
      if (traced) {
        measured = profileDrawCalls(app, { top: label ? top : 0, members });
        // Walking ancestors to label objects would distort render submission time.
        if (!label || frames === 1) times.push(measured.cpu_ms);
      } else {
        info.reset();
        const start = performance.now();
        view.render(0);
        times.push(performance.now() - start);
      }
      const sample = view.lastFrame ?? {
        frame_id: i + 1,
        cascade_mask: measured.cascade_mask,
        draw_calls: measured.draw_calls,
        triangles: measured.triangles,
        passes: measured.passes,
      };
      checkTotals(sample, info.render);
      samples.push(members ? { ...sample, subtree: measured.subtree } : sample);
      if (label) breakdown = { ...measured, frame_id: sample.frame_id };
    }
    const last = samples.at(-1);
    const draws = samples.map((sample) => sample.draw_calls);
    const triangles = samples.map((sample) => sample.triangles);
    const mean = (values) => values.reduce((sum, n) => sum + n, 0) / values.length;
    const worst = (key) => samples.reduce((a, b) => (b[key] > a[key] ? b : a)).frame_id;
    const sorted = [...times].sort((a, b) => a - b);
    return {
      quality: view.quality,
      weather: world.weather,
      camera: view.mode,
      frames,
      viewport: [view.canvas.width, view.canvas.height],
      frame_source: view.lastFrame ? "renderer" : "trace",
      frame_id: last.frame_id,
      cascade_mask: last.cascade_mask,
      samples,
      ...(members
        ? {
            subtree,
            subtree_triangles_mean: mean(samples.map((s) => s.subtree.triangles)),
            subtree_draws_mean: mean(samples.map((s) => s.subtree.draws)),
          }
        : {}),
      breakdown,
      draw_calls: last.draw_calls,
      draw_calls_mean: mean(draws),
      draw_calls_worst_frame: worst("draw_calls"),
      draw_calls_range: [Math.min(...draws), Math.max(...draws)],
      triangles: last.triangles,
      triangles_mean: mean(triangles),
      triangles_worst_frame: worst("triangles"),
      triangles_range: [Math.min(...triangles), Math.max(...triangles)],
      cpu_ms: {
        traced,
        frames: times.length,
        mean: mean(times),
        p50: sorted[Math.floor(times.length * 0.5)],
        p95: sorted[Math.floor(times.length * 0.95)],
      },
    };
  } finally {
    world.paused = paused;
    info.autoReset = autoReset;
  }
}

function checkTotals(sample, counters) {
  const passes = Object.values(sample.passes);
  if (
    sample.draw_calls !== counters.calls ||
    sample.triangles !== counters.triangles ||
    passes.reduce((n, p) => n + p.draws, 0) !== counters.calls ||
    passes.reduce((n, p) => n + p.triangles, 0) !== counters.triangles
  )
    throw new Error(`Passes do not account for frame ${sample.frame_id}`);
}

// Hardware timer queries measure GPU work, including shadows and reflections. They complete
// asynchronously; report unavailable/disjoint samples explicitly instead of inferring FPS from CPU.
export async function profileGPU(app = window.__jev, { frames = 10, warmup = 6 } = {}) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  if (!Number.isInteger(frames) || frames < 1 || !Number.isInteger(warmup) || warmup < 0) {
    throw new Error("frames must be positive and warmup must be nonnegative integers");
  }
  const { world, view } = app,
    gl = view.renderer.getContext();
  const extension = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  if (!extension) return { available: false, reason: "GPU timer queries are unavailable" };
  const paused = world.paused,
    queries = [];
  world.paused = true;
  try {
    for (let i = 0; i < warmup; i++) view.render(0);
    for (let i = 0; i < frames; i++) {
      const query = gl.createQuery();
      queries.push(query);
      gl.beginQuery(extension.TIME_ELAPSED_EXT, query);
      try {
        view.render(0);
      } finally {
        gl.endQuery(extension.TIME_ELAPSED_EXT);
      }
    }
    const start = performance.now();
    while (!queries.every((query) => gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE))) {
      if (gl.isContextLost() || performance.now() - start > 5000) {
        return { available: false, reason: "GPU timer queries did not complete" };
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (gl.getParameter(extension.GPU_DISJOINT_EXT))
      return { available: false, reason: "GPU clock changed during the sample" };
    const times = queries.map((query) => gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6).sort((a, b) => a - b);
    return {
      available: true,
      quality: view.quality,
      weather: world.weather,
      frames,
      viewport: [view.canvas.width, view.canvas.height],
      gpu_ms: {
        mean: times.reduce((a, b) => a + b, 0) / frames,
        p50: times[Math.floor(frames * 0.5)],
        p95: times[Math.floor(frames * 0.95)],
      },
    };
  } finally {
    for (const query of queries) gl.deleteQuery(query);
    world.paused = paused;
  }
}

// Which pass and which scene object each draw call belongs to, for one frame of the current view.
// Draws are grouped by the nearest named ancestors (a batch counts once per pass that draws it) and
// by the top-level scene object they hang from, so a draw-call target can be traced to its source.
export function profileDrawCalls(app = window.__jev, { top = 40, members = null } = {}) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  if (!Number.isInteger(top) || top < 0) throw new Error("top must be a nonnegative integer");
  const { world, view } = app,
    renderer = view.renderer;
  // Every shadow-casting light's camera (each sun cascade, the headlamps) draws into a shadow map.
  const shadowCameras = new Set();
  let cascadeMask = 0;
  view.scene.traverse((o) => {
    if (o.isLight && o.shadow?.camera) shadowCameras.add(o.shadow.camera);
  });
  const subtree = { draws: 0, triangles: 0, passes: {} };
  const passes = {},
    labels = new Map(),
    roots = new Map();
  // An unnamed top-level group is told apart by its index and the first names found inside it
  // ("#10 Group: Static batch, Sign posts"), so the roads, buildings and the rest read in a profile.
  const rootNames = new Map();
  const rootOf = (object) => {
    let o = object;
    while (o.parent && o.parent !== view.scene) o = o.parent;
    if (o.parent !== view.scene) return "(outside the scene)";
    if (o.name) return o.name;
    if (!rootNames.has(o)) {
      const inside = new Set();
      o.traverse((child) => {
        if (child !== o && child.name && inside.size < 2) inside.add(child.name);
      });
      const base = `#${(view.frameScene?.roots ?? view.scene.children).indexOf(o)} ${o.type}`;
      rootNames.set(o, inside.size ? `${base}: ${[...inside].join(", ")}` : base);
    }
    return rootNames.get(o);
  };
  const passOf = (camera) => {
    const target = renderer.getRenderTarget();
    if (shadowCameras.has(camera)) {
      const i = view.cascades?.findIndex((light) => light.shadow.camera === camera);
      if (i >= 0) cascadeMask |= 1 << i;
      return "shadow";
    }
    // The driver's mirrors use their own targets with post-processing and the main canvas on Low.
    if (camera === view.mirrors?.centre?.camera || camera === view.mirrors?.left?.camera) return "mirrors";
    if (target && target === view.reflection?.rt) return "reflection";
    if (target && target === view.post?.depthRT) return "prepass";
    if (view.post ? target === view.post.sceneRT : target === null) return "main";
    return "post";
  };
  const original = renderer.renderBufferDirect;
  const paused = world.paused;
  world.paused = true;
  const autoReset = renderer.info.autoReset;
  const info = renderer.info.render;
  let skipped = 0,
    driverDraws = 0;
  renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
    const pass = passOf(camera);
    // Count what reaches the GPU: a batch whose every instance is culled submits nothing.
    const calls = info.calls,
      triangles = info.triangles;
    const result = original.call(this, camera, scene, geometry, material, object, group);
    if (info.calls === calls) {
      skipped++;
      return result;
    }
    const drawn = (info.triangles ?? 0) - (triangles ?? 0);
    // (a batch's instances that survived its per-instance culling for this camera)
    const batched = object.isBatchedMesh ? (object.drawnInstances ?? object._multiDrawCount ?? 1) : 1;
    const instances = object.isInstancedMesh ? object.count : batched;
    const entry = (passes[pass] ??= { draws: 0, instances: 0, triangles: 0 });
    const submitted = info.calls - calls;
    // (a driver without native multi-draw issues each entry of one as a draw of its own)
    driverDraws += object.isBatchedMesh ? Math.max(submitted, object._multiDrawCount) : submitted;
    entry.draws += submitted;
    entry.instances += instances;
    entry.triangles += drawn;
    if (members?.has(object)) {
      subtree.draws += submitted;
      subtree.triangles += drawn;
      const cost = (subtree.passes[pass] ??= { draws: 0, triangles: 0 });
      cost.draws += submitted;
      cost.triangles += drawn;
    }
    if (!top) return result;
    const names = [];
    for (let o = object; o && names.length < 2; o = o.parent) if (o.name) names.push(o.name);
    // Unnamed meshes are told apart by their shape and material (with the material's own name, which
    // tells post-processing's full-screen passes apart), and the object they hang from.
    const shape =
      object.isMesh && !object.isInstancedMesh && !object.isBatchedMesh ? `${object.geometry?.type ?? "?"} ` : "";
    const named = material?.name && material.name !== "unspecified" ? ` "${material.name}"` : "";
    const kind = `${shape}${material?.type ?? "?"}${named}`;
    const label = object.name
      ? names.join(" < ")
      : names.length
        ? `${kind} < ${names.join(" < ")}`
        : `${object.type} ${kind} in ${rootOf(object)}`;
    const row = labels.get(label) ?? { label, draws: 0, instances: 0, triangles: 0, passes: {} };
    row.draws += submitted;
    row.instances += instances;
    row.triangles += drawn;
    row.passes[pass] = (row.passes[pass] ?? 0) + submitted;
    labels.set(label, row);
    const root = rootOf(object);
    roots.set(root, (roots.get(root) ?? 0) + submitted);
    return result;
  };
  let cpu;
  try {
    renderer.info.autoReset = false;
    renderer.info.reset?.();
    const start = performance.now();
    view.render(0);
    cpu = performance.now() - start;
  } finally {
    renderer.info.autoReset = autoReset;
    renderer.renderBufferDirect = original;
    world.paused = paused;
  }
  // Classifying individual GPU submissions by camera and render target gives
  // an independent check on the cheaper pass boundaries in the live readout.
  const frame = view.lastFrame;
  for (const [pass, counts] of Object.entries(frame?.passes ?? {})) {
    if ((passes[pass]?.draws ?? 0) !== counts.draws || (passes[pass]?.triangles ?? 0) !== counts.triangles) {
      throw new Error(`Frame ${frame.frame_id}: ${pass} disagrees with the draw trace`);
    }
  }
  const total = Object.values(passes).reduce((sum, p) => sum + p.draws, 0);
  return {
    quality: view.quality,
    weather: world.weather,
    frame_id: frame?.frame_id ?? null,
    cpu_ms: cpu,
    cascade_mask: frame?.cascade_mask ?? cascadeMask,
    draw_calls: total,
    driver_draws: driverDraws,
    triangles: Object.values(passes).reduce((sum, p) => sum + p.triangles, 0),
    empty_draws: skipped,
    ...(members ? { subtree } : {}),
    passes,
    roots: [...roots].map(([root, draws]) => ({ root, draws })).sort((a, b) => b.draws - a.draws),
    top: [...labels.values()].sort((a, b) => b.draws - a.draws).slice(0, top),
  };
}

// The matched poses in docs/render-performance.md (and "cyclist", 10 m behind the first bicycle).
// Each pauses the drive, places the ego, snaps
// the camera and draws one frame so the actor views catch up. "traffic" first runs the drive for
// one second, so call it on a freshly loaded drive (sim time zero) for a matched pose.
export function setProfilePose(app = window.__jev, pose = "spawn") {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  const { world, view, fleet } = app;
  const ego = world.ego;
  const behind = (target, gap) => {
    const psi = Number.isFinite(target.psi) ? target.psi : 0;
    Object.assign(ego, { x: target.x - Math.cos(psi) * gap, y: target.y - Math.sin(psi) * gap, psi, v: 0, a: 0 });
  };
  if (pose === "traffic") {
    const paused = world.paused;
    world.paused = false;
    try {
      app.advance(1);
    } finally {
      world.paused = paused;
    }
    const car = fleet?.vehicles?.find((v) => /^car_\d+$/.test(v.id ?? "") && v.v > 0.2);
    if (!car) throw new Error("No ordinary moving car to stand behind");
    behind(car, 12);
  } else if (pose === "cyclist") {
    // (bicycles ride in the fleet from the start: no need to run the drive)
    const bike = fleet?.vehicles?.find((v) => v.kind === "bike");
    if (!bike) throw new Error("No bicycle in this drive");
    behind(bike, 10);
  } else if (pose === "pedestrian") {
    const ped = world.crowd?.list?.find((p) => p.id === "ped_1");
    if (!ped) throw new Error("No ped_1 in this drive");
    behind(ped, 12);
  } else if (pose !== "spawn") throw new Error(`Unknown pose ${pose}: use spawn, pedestrian, traffic or cyclist`);
  world.paused = true;
  view.snapCamera = true;
  // The reference is the original unimpeded eye, even at a foreground post.
  // A console call should release the camera back to the driver afterwards.
  const clearance = view.chaseClearance;
  view.chaseClearance = false;
  try {
    view.chase?.reset();
    app.advance(1 / 30);
  } finally {
    view.chaseClearance = clearance;
  }
  const camera = view.camera
    ? { eye: view.camera.position.toArray(), rotation: view.camera.quaternion.toArray(), fov: view.camera.fov }
    : null;
  return { pose, t: world.t, ego: { x: ego.x, y: ego.y, psi: ego.psi }, camera };
}

// What the scene holds: objects by kind, how many instances the batches carry, materials and
// shader programs, and GPU memory the renderer reports. Counts only what is reachable from the
// scene (visible or not), so a leak shows as a number that grows between two identical frames.
export function profileScene(app = window.__jev) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  const { view } = app;
  // `batch_sources`: meshes kept only as animation targets while a batch draws them (no layer left).
  const counts = { objects: 0, meshes: 0, instanced: 0, batched: 0, skinned: 0, lods: 0, lights: 0, batch_sources: 0 };
  let instances = 0,
    batchedInstances = 0,
    batchedCapacity = 0;
  const materials = new Set(),
    geometries = new Set();
  // Each shadow-casting light and the size of its map (the sun's cascades, the driven car's headlamp).
  const shadows = [];
  view.scene.traverse((o) => {
    counts.objects++;
    if (o.isLight) {
      counts.lights++;
      if (o.castShadow && o.shadow)
        shadows.push({ name: o.name || o.type, map: o.shadow.mapSize.x, visible: o.visible });
    }
    if (o.isLOD) counts.lods++;
    if (o.isSprite && o.layers.mask === 0) counts.batch_sources++;
    if (!o.isMesh) return;
    counts.meshes++;
    if (o.layers.mask === 0) counts.batch_sources++;
    geometries.add(o.geometry);
    for (const m of [o.material].flat()) if (m) materials.add(m);
    if (o.isInstancedMesh) {
      counts.instanced++;
      instances += o.count;
    } else if (o.isBatchedMesh) {
      counts.batched++;
      batchedInstances += o.instanceCount;
      batchedCapacity += o.maxInstanceCount;
    } else if (o.isSkinnedMesh) counts.skinned++;
  });
  const info = view.renderer.info;
  // The shader programs most materials share (Three's cache name and how many materials use each).
  const programs = (info.programs ?? [])
    .map((program) => ({ name: program.name, used: program.usedTimes }))
    .sort((a, b) => b.used - a.used)
    .slice(0, 10);
  return {
    ...counts,
    shadow_lights: shadows,
    top_programs: programs,
    instances,
    batched_instances: batchedInstances,
    // (instances the batches have room for: the moving ones keep spare room to grow into)
    batched_capacity: batchedCapacity,
    materials: materials.size,
    geometries: geometries.size,
    programs: info.programs?.length ?? null,
    gpu: { geometries: info.memory.geometries, textures: info.memory.textures },
    multi_draw: !!view.multiDraw,
  };
}

// render_profile.py loads this file from a blob. Resolve optional modules on the page's own tree.
async function renderModule(file) {
  if (!globalThis.location) return null;
  const url = new URL(`js/render/${file}`, location.origin);
  try {
    return await import(url.href);
  } catch (error) {
    // import() does not distinguish an older tree's missing file from a broken module or dependency.
    if ((await fetch(url, { method: "HEAD" })).status === 404) return null;
    throw error;
  }
}

// The GPU memory the scene and the view's render targets hold, or null on a tree without the estimator.
export async function profileMemory(app = window.__jev) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  const memory = await renderModule("gpu-memory.js");
  if (!memory) return null;
  const { view } = app;
  const info = view.renderer.info;
  return {
    ...memory.estimateGPUMemory(view.scene, { view, targets: memory.viewTargets(view), largest: 8 }),
    renderer: { ...info.memory, programs: info.programs?.length ?? null },
  };
}

// The scene's issue counts and most severe issues first, or null on a tree without the inspector.
export async function profileInspection(app = window.__jev, { list = 20 } = {}) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  const inspection = await renderModule("scene-inspection.js");
  if (!inspection) return null;
  const { view } = app;
  const gl = view.renderer.getContext();
  const report = inspection.inspectScene(view.scene, { view, maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) });
  const order = { error: 0, warning: 1, note: 2 };
  return {
    meshes: report.meshes,
    errors: report.errors,
    warnings: report.warnings,
    notes: report.notes,
    counts: report.counts,
    issues: report.issues.sort((a, b) => order[a.level] - order[b.level]).slice(0, list),
  };
}

// The cost of the same moment from each camera: draw calls and triangles of one frame per view
// (the cycle's views and the rear and wheel views where the tree has them), with the drive paused.
// The view the page was on is put back afterwards.
export function profileCameras(app = window.__jev, { modes = null } = {}) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  const { world, view } = app,
    info = view.renderer.info;
  const wanted = modes ?? ["chase", "orbit", "driver", "hood", "top", "far", "cinematic", "rear", "wheel"];
  const paused = world.paused,
    autoReset = info.autoReset,
    before = view.mode;
  world.paused = true;
  info.autoReset = false;
  const rows = [];
  try {
    for (const mode of wanted) {
      // (a tree without the view falls back to chase: leave it out rather than measure chase twice)
      if (view.setCamera(mode) !== mode) continue;
      view.snapCamera = true; // (measured from the view itself, not from the glide to it)
      app.advance(1 / 30);
      view.render(0); // (a second frame, so every shadow cascade has been drawn from this view)
      info.reset();
      view.render(0);
      rows.push({ mode, draw_calls: info.render.calls, triangles: info.render.triangles });
    }
  } finally {
    try {
      view.setCamera(before);
      app.advance(1 / 30);
    } finally {
      world.paused = paused;
      info.autoReset = autoReset;
    }
  }
  return rows;
}
