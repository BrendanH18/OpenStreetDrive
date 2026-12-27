"""The first frames link no shader program that the startup precompile left out, nor does the first look
from the driver's seat, whose mirrors keep to a budget.

Each case loads `/?drive=manual&stats=1` in a fresh page with the frame loop held, records the
programs Three holds once startup has finished, draws the first two frames by hand and lists every
program they linked: the pass it belongs to, the material and object that asked for it, and how its
parameters differ from the programs that material already had. With no options it runs CHECKS and
fails on any program EXCUSED does not explain, a WebGL error or a WebGL console message. Then it takes
the driver's seat, as the camera button does: no frame on the way draws more than one mirror, and no
mirror's pass more than MIRROR_BUDGET. `--check-group dry` or `wet` runs part of that gate. `--cases`
lists the misses for other cases instead,
`--changes` also what a camera, weather, time and quality change links in the frame after it, and
`--timing N` measures startup N times per case with the frame loop free.
"""

import argparse
import json
import sys
import time
from pathlib import Path

TIMEOUT_MS = 300_000

# The cases CI checks: the canvas, the HDR target with its reflection and the Ultra prepass, the
# driven car's headlamps (which add two spot lights, one with a shadow, to every lit program), snow
# with its flakes and black ice, fog, night, and the traffic drawn without WEBGL_multi_draw. Every
# quality and every weather is drawn at least once. Last, a challenge, which opens with its route on
# the road.
CHECKS = (
    ("low", "rain", None, True, None),
    ("high", "rain", None, True, None),
    ("ultra", "dry", None, True, None),
    ("high", "snow", None, True, None),
    ("low", "fog", None, True, None),
    ("ultra", "snow", None, True, None),
    ("high", "dry", "night", False, None),
    ("low", "dry", None, True, "school-bus"),
)

# makeBatches prepares the fleet and the driven car before precompile. Other actors can join later.
EXCUSED = (
    (
        "traffic batches introduced after precompile",
        lambda item: (
            item["object_kind"] == "batched"
            and item["object"].startswith("moving traffic ")
            and not item["in_scene_at_precompile"]
            and not item["had_programs"]
        ),
    ),
)

# The most triangles one of the driver's mirrors may draw (render/rear-mirrors.js), by day and in the dry, and
# with the lamps lit or in rain or snow. Low draws about half as much of the street, but the same cars.
MIRROR_BUDGET = {"low": (250_000, 275_000), "high": (350_000, 500_000), "ultra": (350_000, 500_000)}
# Where they look: from the start of the drive, down a residential street and a main street of the default map.
MIRROR_VIEWS = {
    "start": None,
    "West 13th Avenue": [-515.369, -500.817, 3.121],
    "West Broadway": [-1186.483, -85.001, 3.1156],
}

# Patch SceneView.precompile before boot reaches it: what the scene held and how many programs
# existed when it ran. Module instances are shared by URL, so the app uses the patched prototype.
HOOK_PRECOMPILE = """async () => {
  const { SceneView } = await import('/js/render/scene.js');
  const proto = SceneView.prototype;
  const original = proto.precompile;
  window.__probe = { precompile: [] };
  proto.precompile = function (...args) {
    const r = this.renderer;
    const prepared = new Set();
    this.scene.traverse((o) => {
      if (o.isBatchedMesh) prepared.add(o); // shadow passes can use an override material
      for (const m of [o.material].flat()) if (m) prepared.add(m);
    });
    const record = { before: r.info.programs.length, prepared, start: performance.now(),
      parallel: !!r.extensions.has('KHR_parallel_shader_compile') };
    window.__probe.precompile.push(record);
    const result = original.apply(this, args);
    record.sync_after = r.info.programs.length;
    Promise.resolve(result).then((ok) => {
      record.ok = ok;
      record.ms = Math.round(performance.now() - record.start);
      record.after = r.info.programs.length;
    });
    return result;
  };
}"""

PARAMS = (
    "precision outputColorSpace envMapMode envMapPMREM envMapMaxLod envMapSize mapUv alphaMapUv lightMapUv "
    "aoMapUv bumpMapUv normalMapUv displacementMapUv emissiveMapUv metalnessMapUv roughnessMapUv "
    "anisotropyMapUv clearcoatMapUv clearcoatNormalMapUv clearcoatRoughnessMapUv diffuseRoughnessMapUv "
    "iridescenceMapUv iridescenceThicknessMapUv sheenColorMapUv sheenRoughnessMapUv specularMapUv "
    "specularColorMapUv specularIntensityMapUv transmissionMapUv thicknessMapUv combine fogExp2 "
    "sizeAttenuation morphTargetsCount numSunLights numDirLights numPointLights numSpotLights "
    "numSpotLightMaps numHemiLights numRectAreaLights numSunLightShadows numDirLightShadows "
    "numPointLightShadows numSpotLightShadows numSpotLightShadowsWithMaps numLightProbes "
    "numLightProbeGrids shadowMapType toneMapping numClippingPlanes numClipIntersection depthPacking"
).split()
FLAGS_A = (
    "instancing instancingColor instancingMorph matcap envMap normalMapObjectSpace normalMapTangentSpace "
    "clearcoat iridescence alphaTest vertexColors vertexAlphas vertexUv1s vertexUv2s vertexUv3s "
    "vertexTangents anisotropy alphaHash batching dispersion batchingColor gradientMap packedNormalMap "
    "vertexNormals retroreflection diffuseRoughness"
).split()
FLAGS_B = (
    "fog useFog flatShading logarithmicDepthBuffer reversedDepthBuffer skinning morphTargets morphNormals "
    "morphColors premultipliedAlpha shadowMapEnabled doubleSided flipSided useDepthPacking dithering "
    "transmission sheen opaque pointsUvs decodeVideoTexture decodeVideoTextureEmissive alphaToCoverage "
    "lightProbeGrids hasPositionAttribute"
).split()

# Held frame loop; then, once boot has finished: hooks on the renderer that attribute each program
# the next draw links to the pass, material and object that drew it.
ARM = """([params, flagsA, flagsB]) => {
  const app = window.__jev, view = app.view, r = view.renderer;
  const initial = new Set(r.info.programs);
  const known = new Set(initial);
  const stack = [];
  const target = (t) => {
    if (t === null) return 'canvas';
    if (view.post) {
      if (t === view.post.sceneRT) return 'hdr';
      if (t === view.post.depthRT) return 'prepass';
      if (t === view.post.displayRT) return 'display';
    }
    if (t === view.reflection?.rt) return 'reflection';
    return 'other';
  };
  const render = r.render;
  r.render = function (scene, camera) {
    stack.push(scene === view.scene ? `scene:${target(r.getRenderTarget())}${scene.overrideMaterial ? '+override' : ''}`
      : `quad:${scene.material?.name || scene.material?.type || scene.type}`);
    try { return render.apply(this, arguments); } finally { stack.pop(); }
  };
  const shadowMap = r.shadowMap, shadowRender = shadowMap.render;
  shadowMap.render = function () {
    stack.push('shadow');
    try { return shadowRender.apply(this, arguments); } finally { stack.pop(); }
  };
  const precompiled = window.__probe.precompile.at(-1)?.prepared ?? new Set();
  const keysOf = (material) => {
    const programs = r.properties.get(material)?.programs;
    return programs ? [...programs.values()].filter((p) => initial.has(p)).map((p) => p.cacheKey) : [];
  };
  // material -> the keys it held before the draw (read before any new program joins them)
  const prior = new Map();
  const decode = (material, key) => {
    const tokens = key.split(',');
    if (material.isRawShaderMaterial) return null;
    const start = (material.isShaderMaterial ? 2 : 1) + 2 * Object.keys(material.defines ?? {}).length;
    const out = {};
    params.forEach((name, i) => { out[name] = tokens[start + i]; });
    const a = Number(tokens[start + params.length]), b = Number(tokens[start + params.length + 1]);
    flagsA.forEach((name, i) => { out[name] = (a >>> i) & 1; });
    flagsB.forEach((name, i) => { out[name] = (b >>> i) & 1; });
    out.rendererColorSpace = tokens[start + params.length + 2];
    out.custom = tokens.slice(start + params.length + 3).join(',').slice(0, 80);
    return out;
  };
  const differences = (material, key) => {
    const keys = prior.get(material) ?? [];
    if (!keys.length) return null;
    const now = decode(material, key);
    if (!now) return { raw: true };
    let best = null;
    for (const k of keys) {
      const was = decode(material, k);
      const diff = Object.keys(now).filter((name) => now[name] !== was[name]).map((name) => `${name}: ${was[name]} -> ${now[name]}`);
      if (!best || diff.length < best.length) best = diff;
    }
    return best;
  };
  const path = (o) => {
    const names = [];
    for (let p = o; p && names.length < 4; p = p.parent) names.push(p.name || p.type);
    return names.join(' < ');
  };
  const found = [];
  const direct = r.renderBufferDirect;
  r.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
    if (material && !prior.has(material)) prior.set(material, keysOf(material));
    const n = r.info.programs.length;
    const result = direct.apply(this, arguments);
    if (r.info.programs.length !== n) {
      for (const program of r.info.programs) {
        if (known.has(program)) continue;
        known.add(program);
        found.push({
          pass: stack.join(' > ') || 'outside render',
          program: program.name,
          material: material?.name || material?.type,
          material_type: material?.type,
          owner_material: material && object && material !== object.material
            ? [object.material].flat().map((m) => m?.name || m?.type).join('|') : null,
          object: path(object),
          object_kind: object?.isBatchedMesh ? 'batched' : object?.isInstancedMesh ? 'instanced'
            : object?.isPoints ? 'points' : object?.isLine ? 'line' : object?.isSprite ? 'sprite' : 'mesh',
          in_scene_at_precompile: precompiled.has(material) || precompiled.has(object),
          had_programs: (prior.get(material) ?? []).length,
          differs: differences(material, program.cacheKey),
        });
      }
    }
    return result;
  };
  window.__probe.found = found;
  window.__probe.sync = () => { for (const p of r.info.programs) known.add(p); };
  const pre = window.__probe.precompile ?? [];
  return { programs: r.info.programs.length,
    precompile: pre.map(({ before, sync_after, after, ok, ms, parallel }) => ({ before, sync_after, after, ok, ms, parallel })) };
}"""

FIRST_DRAW = """() => {
  window.__jev.advance(0);
  const view = window.__jev.view;
  const timing = view.frameStats?.startup?.timing ?? null;
  return { programs: view.renderer.info.programs.length, found: window.__probe.found, timing,
    gl_error: view.renderer.getContext().getError() };
}"""

# Further frames after a change (quality, weather, time or camera), each listed the same way.
NEXT_DRAW = """([script, seconds]) => {
  const r = window.__jev.view.renderer;
  const before = r.info.programs.length;
  (0, eval)(script)();
  const changed = r.info.programs.length;
  window.__probe.sync();
  const found = window.__probe.found.length;
  window.__jev.advance(seconds);
  return { programs_before: before, programs_after_change: changed, programs_after_frame: r.info.programs.length,
    linked: window.__probe.found.slice(found), gl_error: r.getContext().getError(),
    lost: r.getContext().isContextLost() };
}"""

# The first glide into the driver's seat, a frame at a time, then each of MIRROR_VIEWS from there. What is
# drawn is counted as Three asks for it, and the browser is spared drawing it.
TAKE_SEAT = """async (views) => {
  const app = window.__jev, view = app.view, r = view.renderer, gl = r.getContext(), { render } = r.info;
  const spare = (owner) => {
    for (const name in owner)
      if (/^(draw(Arrays|Elements|Range)|multiDraw)/.test(name))
        Object.defineProperty(owner, name, { value: () => {}, configurable: true });
  };
  spare(gl);
  const multi = gl.getExtension('WEBGL_multi_draw');
  if (multi) spare(multi);
  while (view.compileMore(Infinity));
  for (let i = 0; i < 80; i++) {
    app.advance(1 / 60);
    await new Promise((done) => setTimeout(done));
  }
  const ahead = !!view.mirrors;
  window.__probe.sync();
  const linked = window.__probe.found.length;
  r.info.autoReset = false;
  let passes = [];
  const watch = (mirrors) => {
    const draw = mirrors.draw;
    mirrors.draw = function (mirror) {
      const before = render.triangles, calls = render.calls;
      draw.call(this, mirror);
      passes.push({ mirror: mirror.name, triangles: render.triangles - before, draws: render.calls - calls });
    };
  };
  if (ahead) watch(view.mirrors);
  view.setCamera('driver');
  let most = 0, frames = 0, glide = false;
  while (frames < 200 && !(view.mirrors?.shown && frames > 20)) {
    passes.length = 0;
    app.advance(1 / 60);
    most = Math.max(most, passes.length);
    if (!view.mirrors?.shown && passes.some(p => p.draws > 0 && p.triangles > 0)) glide = true;
    frames++;
  }
  const shown = !!view.mirrors?.shown;
  if (!ahead && shown) watch(view.mirrors);
  const seen = {};
  for (const [name, pose] of Object.entries(shown ? views : {})) {
    if (pose) Object.assign(app.world.ego, { x: pose[0], y: pose[1], psi: pose[2], v: 0 });
    view.snapCamera = true;
    app.advance(0); // (the detail and the traffic for the new place)
    passes = [];
    for (const mirror of [view.mirrors.centre, view.mirrors.left]) mirror.stale = true;
    for (let i = 0; passes.length < 2 && i < 8; i++) app.advance(0);
    seen[name] = passes.slice();
  }
  return { ahead, shown, glide, frames, most, seen, linked: window.__probe.found.slice(linked) };
}"""


def hide_multi_draw(page):
    page.add_init_script("""{
      const proto = WebGL2RenderingContext.prototype;
      const extension = proto.getExtension;
      proto.getExtension = function(name) {
        if (name.toLowerCase() === "webgl_multi_draw") return null;
        return extension.call(this, name);
      };
    }""")


# A change made the way the app's own controls make it, then the frames that follow.
def select(name, value):
    return f"""() => {{
  const el = window.__jev.hud.el.{name};
  el.value = {json.dumps(value)};
  el.dispatchEvent(new Event('change'));
}}"""


def camera(mode):
    return f"() => {{ const {{ view }} = window.__jev; view.setCamera({json.dumps(mode)}); view.snapCamera = true; }}"


def change_steps(quality, weather):
    other_weather = "dry" if weather != "dry" else "rain"
    other_quality = {"low": "high", "high": "ultra", "ultra": "low"}[quality]
    return [
        ("camera driver", camera("driver")),
        ("camera hood", camera("hood")),
        ("camera chase", camera("chase")),
        (f"weather {other_weather}", select("weather", other_weather)),
        ("time night", select("time", "night")),
        (f"quality {other_quality}", select("quality", other_quality)),
        ("frame after", "() => {}"),
    ]


# What Chromium and Three.js write to the console about WebGL: errors, lost contexts and GPU stalls.
def is_webgl_message(text):
    return "WebGL" in text or "GL_" in text or "GL ERROR" in text


def open_case(browser, url, quality, weather, *, multi_draw=True, time_of_day=None, challenge=None, manual=True):
    page = browser.new_page(viewport={"width": 1440, "height": 900}, bypass_csp=True)
    errors, messages = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    # (a program that does not compile is still counted, and its meshes are missing from the picture: Three.js says so here)
    page.on("console", lambda said: messages.append(said.text[:2000]) if is_webgl_message(said.text) else None)
    page.add_init_script("window.requestAnimationFrame = () => 0;" if manual else FIRST_FRAME_COMPLETE)
    if not multi_draw:
        hide_multi_draw(page)
    query = f"drive=manual&stats=1&seed=1&quality={quality}&weather={weather}"
    if time_of_day:
        query += f"&time={time_of_day}"
    if challenge:
        query += f"&challenge={challenge}"
    page.goto(f"{url.rstrip('/')}/?{query}", wait_until="domcontentloaded", timeout=TIMEOUT_MS)
    return page, errors, messages


def case_settings(page, quality, weather, multi_draw, time_of_day, challenge=None):
    # Keep independent expectations for the two clocks in CHECKS. Diagnostic cases also accept
    # arbitrary named, fractional and HH:MM times, interpreted from the request, not the page URL.
    hour = {None: 15.5, "night": 22.5}.get(time_of_day)
    if hour is None:
        hour = page.evaluate("t => import('/js/sim/world-clock.js').then(m => m.parseHour(t, null))", time_of_day)
    return {
        "requested": {
            "quality": quality,
            "weather": weather,
            "multi_draw": multi_draw,
            "hour": hour,
            "challenge": challenge,
        },
        "time": time_of_day,
        **page.evaluate("""() => {
          const {view, world, clock} = window.__jev;
          return {quality: view.quality, weather: world.weather, multi_draw: !!view.multiDraw,
            hour: clock.hour, challenge: world.challenge?.id ?? null, route: !!world.route,
            parallel: !!view.renderer.extensions.has('KHR_parallel_shader_compile')};
        }"""),
    }


def run_case(browser, url, quality, weather, *, multi_draw=True, time_of_day=None, challenge=None, changes=False):
    started = time.monotonic()
    page, errors, messages = open_case(
        browser, url, quality, weather, multi_draw=multi_draw, time_of_day=time_of_day, challenge=challenge
    )
    try:
        page.evaluate(HOOK_PRECOMPILE)
        page.wait_for_function("!!window.__jev?.advance", polling=250, timeout=TIMEOUT_MS)
        settings = case_settings(page, quality, weather, multi_draw, time_of_day, challenge)
        armed = page.evaluate(ARM, [PARAMS, FLAGS_A, FLAGS_B])
        first = page.evaluate(FIRST_DRAW)
        second = page.evaluate(NEXT_DRAW, ["() => {}", 0.02])
        record = {
            **settings,
            **armed,
            "after_first_draw": first["programs"],
            "missed": first["found"],
            "second_frame": second["linked"],
            "timing": first["timing"],
            "gl_error": first["gl_error"],
            "second_gl_error": second["gl_error"],
            "lost": second["lost"],
            "wall_s": round(time.monotonic() - started, 1),
        }
        if changes:
            record["changes"] = []
            for label, script in change_steps(quality, weather):
                record["changes"].append({"change": label, **page.evaluate(NEXT_DRAW, [script, 0.02])})
        elif not challenge:
            record["seat"] = page.evaluate(TAKE_SEAT, MIRROR_VIEWS)
        record["programs_at_end"] = page.evaluate("window.__jev.view.renderer.info.programs.length")
        record["page_errors"] = errors[:10]
        record["webgl_messages"] = messages[:10]
        return record
    finally:
        page.close()


# The submit of a frame can return before the GPU process has compiled its programs and drawn it, so
# the first draw after main.js has published advance is followed by a read of one pixel, which waits for it.
FIRST_FRAME_COMPLETE = """{
  const raf = window.requestAnimationFrame;
  window.requestAnimationFrame = (callback) => {
    if (!window.__jev?.advance || window.__firstFrame) return raf.call(window, callback);
    window.__firstFrame = {};
    const { view } = window.__jev, { render } = view, gl = view.renderer.getContext();
    view.render = (...args) => {
      view.render = render;
      render.apply(view, args);
      const bound = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, bound);
      window.__firstFrame.complete_ms = Math.round(performance.now());
    };
    return raf.call(window, callback);
  };
}"""


# Startup timing only: the frame loop runs as it does for a visitor.
def run_timing(browser, url, quality, weather, *, multi_draw=True, time_of_day=None):
    page, errors, _ = open_case(
        browser, url, quality, weather, multi_draw=multi_draw, time_of_day=time_of_day, manual=False
    )
    try:
        page.wait_for_function(
            "!!window.__jev?.view?.frameStats?.startup && window.__firstFrame?.complete_ms > 0",
            polling=250,
            timeout=TIMEOUT_MS,
        )
        startup = page.evaluate("window.__jev.view.frameStats.startup")
        return {
            **case_settings(page, quality, weather, multi_draw, time_of_day),
            "first_frame_complete_ms": page.evaluate("window.__firstFrame.complete_ms"),
            "timing": startup["timing"],
            "page_errors": errors[:10],
        }
    finally:
        page.close()


def excuse(item):
    return next((reason for reason, applies in EXCUSED if applies(item)), None)


def reason(item):
    if item["had_programs"]:
        return "; ".join(item["differs"] or []) or "same parameters"
    return "in scene, never compiled" if item["in_scene_at_precompile"] else "never compiled"


def summarise(missed):
    groups = {}
    for item in missed:
        owner = f" for {item['owner_material']}" if item["owner_material"] else ""
        groups.setdefault((item["pass"], reason(item)), []).append(f"{item['material']}{owner} [{item['object_kind']}]")
    return groups


def print_groups(missed, indent="  "):
    for (pass_, why), materials in sorted(summarise(missed).items()):
        print(f"{indent}{len(materials):3d}  {pass_} | {why} | {', '.join(sorted(set(materials)))[:400]}")


# The programs a frame linked as --out writes them: grouped by pass, reason and excuse, with the
# materials that asked for them and the first ten of their objects by name.
def grouped(items):
    groups = {}
    for item in items:
        key = (item["pass"], reason(item), excuse(item))
        group = groups.setdefault(key, {"materials": set(), "objects": set(), "programs": 0})
        group["programs"] += 1
        owner = f" for {item['owner_material']}" if item["owner_material"] else ""
        group["materials"].add(f"{item['material']}{owner} [{item['object_kind']}]")
        group["objects"].add(item["object"])
    return [
        {
            "pass": pass_,
            "reason": why,
            "excused": excused,
            "programs": group["programs"],
            "materials": sorted(group["materials"]),
            "objects": sorted(group["objects"])[:10],
            "object_count": len(group["objects"]),
        }
        for (pass_, why, excused), group in sorted(groups.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2] or ""))
    ]


def compact(record):
    out = dict(record)
    for name in ("missed", "second_frame"):
        if name in out:
            out[name] = grouped(out[name])
    if "changes" in out:
        out["changes"] = [{**step, "linked": grouped(step["linked"])} for step in out["changes"]]
    return out


def launch(p, chromium=None):
    return p.chromium.launch(
        headless=True,
        executable_path=chromium,
        args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    )


def describe(record):
    challenge = f" {record['challenge']}" if record["challenge"] else ""
    return f"{record['quality']}:{record['weather']}:{record['hour']:g}{challenge} multi_draw={record['multi_draw']}"


def report(record):
    print(
        f"== {describe(record)} parallel={record['parallel']} "
        f"programs {record['programs']} -> {record['after_first_draw']} "
        f"precompile {record['precompile']} wall {record['wall_s']} s",
        flush=True,
    )
    print_groups(record["missed"])
    print(f"  second frame: {len(record['second_frame'])} linked")
    print_groups(record["second_frame"], indent="      ")
    if seat := record.get("seat"):
        print(f"  driver's seat: {len(seat['linked'])} linked, at most {seat['most']} mirror a frame on the way in")
        print_groups(seat["linked"], indent="      ")
        for place, passes in seat["seen"].items():
            drawn = ", ".join(f"{p['mirror']} {p['triangles']:,} triangles in {p['draws']} draws" for p in passes)
            print(f"      {place}: {drawn}")
    for step in record.get("changes", []):
        print(
            f"  after {step['change']}: programs {step['programs_before']} -> {step['programs_after_change']} "
            f"on the change, {len(step['linked'])} linked in the next frame"
        )
        print_groups(step["linked"], indent="      ")
    for name in ("page_errors", "webgl_messages"):
        if record[name]:
            print(f"  {name.replace('_', ' ')}:", record[name])


def link_failures(when, items):
    unexplained = [item for item in items if not excuse(item)]
    if not unexplained:
        return []
    return [f"{when} linked {len(unexplained)} program(s) the precompile left out:"] + [
        f"    {pass_} | {why} | {', '.join(sorted(set(materials)))[:400]}"
        for (pass_, why), materials in sorted(summarise(unexplained).items())
    ]


def seat_failures(record, seat):
    out = []
    if not seat["ahead"]:
        out.append("the driver's seat was not made ready before it was asked for")
    if not seat["shown"]:
        out.append("the driver's seat never became visible")
    if not seat["glide"] or seat["most"] < 1:
        out.append("no mirror drew during the glide into the driver's seat")
    out += link_failures("the way into the driver's seat", seat["linked"])
    if seat["most"] > 1:
        out.append(f"a frame on the way into the driver's seat drew {seat['most']} mirrors")
    dry_day, otherwise = MIRROR_BUDGET[record["quality"]]
    budget = dry_day if record["weather"] == "dry" and not record["time"] else otherwise
    for place in MIRROR_VIEWS:
        passes = seat["seen"].get(place, [])
        if sorted(p["mirror"] for p in passes) != ["centre", "left"]:
            out.append(f"expected one centre and one left mirror pass at {place}, got {passes}")
        for drawn in passes:
            if not (drawn["draws"] > 0 and drawn["triangles"] > 0):
                out.append(f"empty mirror pass at {place}: {drawn}")
            elif record["multi_draw"] and drawn["triangles"] > budget:
                out.append(
                    f"the {drawn['mirror']} mirror draws {drawn['triangles']:,} triangles at {place}, over its {budget:,}"
                )
    return out


def settings_failures(record):
    out = []
    for setting, wanted in record["requested"].items():
        actual = record[setting]
        if setting == "hour" and wanted is not None and abs(actual - wanted) < 1e-9:
            continue
        if actual != wanted:
            out.append(f"requested {setting}={wanted}, got {actual}")
    if record["requested"]["challenge"] and not record["route"]:
        out.append("the challenge has no active route")
    if record["page_errors"]:
        out.append(f"page errors: {record['page_errors']}")
    return out


# What a checked case got wrong: a program the first two frames linked that EXCUSED does not explain,
# a precompile that failed or never ran, a page error, a GL error or a WebGL message in the console.
def failures(record):
    out = settings_failures(record)
    if not record["precompile"] or not all(run["ok"] for run in record["precompile"]):
        out.append(f"the startup precompile did not finish: {record['precompile']}")
    out += link_failures("the first frame", record["missed"])
    out += link_failures("the second frame", record["second_frame"])
    if seat := record.get("seat"):
        out += seat_failures(record, seat)
    if record["webgl_messages"]:
        out.append(f"WebGL messages: {record['webgl_messages']}")
    if record["gl_error"]:
        out.append(f"GL error {record['gl_error']} after the first frame")
    if record["second_gl_error"]:
        out.append(f"GL error {record['second_gl_error']} after the second frame")
    if record["lost"]:
        out.append("WebGL context lost")
    return out


def checked_cases(group=None):
    """Partition the blocking checks by weather without maintaining a second list of cases."""
    return [case for case in CHECKS if group is None or group == ("dry" if case[1] == "dry" else "wet")]


def parse_args(argv):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default="http://localhost:8322")
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument("--check-group", choices=("dry", "wet"), help="run part of the blocking checks")
    selection.add_argument("--cases", nargs="+", help="QUALITY:WEATHER[:TIME] to report on instead of the checks")
    parser.add_argument("--no-multi-draw", action="store_true", help="with --cases: hide WEBGL_multi_draw")
    parser.add_argument("--changes", action="store_true", help="with --cases: also list what later changes link")
    parser.add_argument("--timing", type=int, help="with --cases: startup timing only, this many runs each")
    parser.add_argument("--out", type=Path, help="write the records as JSON")
    parser.add_argument("--chromium", help="a Chromium executable instead of Playwright's")
    args = parser.parse_args(argv)
    if args.timing is not None and args.timing <= 0:
        parser.error("--timing must be a positive integer")
    if args.cases is None:
        cases = checked_cases(args.check_group)
        if not cases:
            parser.error(f"no checks for {args.check_group}")
    else:
        cases = []
        for case in args.cases:
            parts = case.split(":", 2)
            if len(parts) < 2 or not all(parts):
                parser.error(f"expected QUALITY:WEATHER[:TIME], got {case!r}")
            quality, weather, *rest = parts
            cases.append((quality, weather, rest[0] if rest else None, not args.no_multi_draw, None))
    return args, cases


def main(argv=None):
    args, cases = parse_args(argv)
    checking = args.cases is None
    from playwright.sync_api import sync_playwright

    records, problems = [], []
    with sync_playwright() as p:
        browser = launch(p, args.chromium)
        for quality, weather, time_of_day, multi_draw, challenge in cases:
            if args.timing is not None and not checking:
                for run in range(args.timing):
                    # (a fresh browser each run: no program or HTTP cache carried between runs)
                    browser.close()
                    browser = launch(p, args.chromium)
                    record = run_timing(
                        browser, args.url, quality, weather, multi_draw=multi_draw, time_of_day=time_of_day
                    )
                    if issues := settings_failures(record):
                        problems += [f"{describe(record)} run {run + 1}: {issue}" for issue in issues]
                        break
                    records.append({**record, "run": run + 1})
                    t = record["timing"]
                    print(
                        f"== {describe(record)} run {run + 1} "
                        f"programs {t['programs_before_draw']} -> {t['programs_after_draw']} "
                        f"shaders {t['phases_ms'].get('shaders')} ms submit {t['phases_ms'].get('frame_render')} ms "
                        f"first frame {t['first_frame_ms']} ms, complete {record['first_frame_complete_ms']} ms, "
                        f"precompiled {t['precompile_completed']}",
                        flush=True,
                    )
                continue
            record = run_case(
                browser,
                args.url,
                quality,
                weather,
                multi_draw=multi_draw,
                time_of_day=time_of_day,
                challenge=challenge,
                changes=args.changes and not checking,
            )
            records.append(record)
            report(record)
            issues = failures(record) if checking else settings_failures(record)
            problems += [f"{describe(record)}: {problem}" for problem in issues]
        browser.close()
    if args.out:
        args.out.write_text(json.dumps([compact(record) for record in records], indent=1, default=str) + "\n")
    if problems:
        print("\nShader precompile check failed:", *problems, sep="\n", file=sys.stderr)
        return 1
    if checking:
        print(f"Shader precompile checks passed ({len(records)} cases).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
