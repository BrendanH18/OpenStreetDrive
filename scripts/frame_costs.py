"""What a steady drive's frames cost the page thread and ask of the GPU, on one or more servers.

Run it on Boat, never on the Pi or the Mac. It starts this tree's server, and a second one for --base:

    sfw uv run --with playwright==1.65.3 python scripts/frame_costs.py --base main --case kitsilano:high:dry --out OUT

Each case opens one page per server, stops the page's own frame loop and drives both with Rules from the same
seed. The simulation gives the same drive on both, so frame N shows the same street on each. The pages take
turns, --slice frames at a time, so a host that slows down slows both. Four passes, each its own stretch:

  time     how long a frame's script takes with the draws skipped, whole and by part (simulation, actors,
           render, map, instruments). Compare the ratio between servers, not the milliseconds.
  trace    a Chrome trace of the same: garbage collections and their pauses, style, layout and paint work
  counts   what a frame sends WebGL: calls by kind, draws the driver may issue, triangles, bytes uploaded
  profile  (--profile) a CPU profile and an allocation profile by function, from the separate modules

Software WebGL draws on the CPU, so nothing here is a GPU time or a frame rate.
"""

import argparse
import json
import math
import statistics
import subprocess
import sys
import tempfile
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).parent))

from browser_driving_view import MANUAL_FRAMES
from frame_spikes import RETARGET, SKIP_DRAWS, percentile
from render_profile import hide_multi_draw, parse_size, parse_url
from screen_shots import ROOT, serve

TIMEOUT_MS = 300_000
FLAGS = [
    "--no-sandbox",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--enable-precise-memory-info",
    "--js-flags=--expose-gc",
]

# Time the parts of a frame by wrapping what the frame loop calls on the app's own objects.
SETUP = """() => {
  const app = window.__jev;
  if (app.lab?.dialog?.open) app.lab.dialog.close();
  app.advance(0);
  const parts = (window.__parts = {});
  const time = (object, name, part) => {
    const call = object?.[name];
    if (typeof call !== 'function') return;
    parts[part] ??= 0;
    object[name] = function (...args) {
      const t0 = performance.now();
      try { return call.apply(this, args); } finally { parts[part] += performance.now() - t0; }
    };
  };
  time(app.view, 'render', 'render');
  time(app.minimap, 'draw', 'minimap');
  time(app.hud, 'update', 'hud');
  time(app.extras, 'frame', 'hud');
  time(app.recorder, 'record', 'recorder');
  parts.simulation = 0;
  app.profiler = { now: () => performance.now(), add() {}, endStep: (ms) => { parts.simulation += ms; } };
}"""

# Frames by hand at a steady rate. Resolves with each frame's wall time and the parts' totals.
STEP = """async ([frames, fps, sync]) => {
  const app = window.__jev, { world, autopilot } = app;
  const asking = () => autopilot.inFlight || autopilot.rerouting || autopilot.detourRouting;
  const gl = app.view.renderer.getContext(), pixel = new Uint8Array(4);
  const parts = window.__parts;
  for (const name in parts) parts[name] = 0;
  const spans = [];
  for (let i = 0; i < frames; i++) {
    const t0 = performance.now();
    app.advance(1 / fps, fps - 0.00001);
    spans.push(performance.now() - t0);
    if (sync) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    if (app.simulationError || world.paused) break;
    const since = performance.now();
    while (asking() && performance.now() - since < 20000) await new Promise((resolve) => setTimeout(resolve, 1));
  }
  const route = world.route, ego = world.ego;
  return {
    spans, parts: { ...parts }, t: world.t, x: ego.x, y: ego.y, v: ego.v, paused: world.paused,
    error: app.simulationError ?? null, gl_error: gl.getError(),
    remaining: route ? route.remaining(route.project(ego.x, ego.y).s) : null,
  };
}"""

# Count every WebGL call by kind over some frames, then put the context back.
COUNT = """async ([frames, fps]) => {
  const app = window.__jev, { view } = app, gl = view.renderer.getContext(), { info } = view.renderer;
  const calls = {}, bytes = { buffer: 0, texture: 0 }, sent = {};
  let driver = 0;
  const undo = [];
  const names = new Set();
  for (let o = gl; o && o !== Object.prototype; o = Object.getPrototypeOf(o))
    for (const name of Object.getOwnPropertyNames(o)) names.add(name);
  const channels = { 6403: 1, 36244: 1, 33319: 2, 33320: 2, 6407: 3, 36248: 3 };
  for (const name of names) {
    const own = Object.getOwnPropertyDescriptor(gl, name);
    if (own && !own.writable && !own.configurable) continue;
    const call = gl[name];
    if (typeof call !== 'function') continue;
    Object.defineProperty(gl, name, { configurable: true, writable: true, value: function (...args) {
      calls[name] = (calls[name] ?? 0) + 1;
      if (/^draw(Arrays|Elements|Range)/.test(name)) driver++;
      if (name === 'bufferSubData' || name === 'bufferData') {
        const source = args[name === 'bufferData' ? 1 : 2];
        if (source && typeof source === 'object') {
          const size = source.BYTES_PER_ELEMENT ?? 1;
          bytes.buffer += args[4] ? args[4] * size : source.byteLength - (args[3] ?? 0) * size;
        }
      }
      if (/^tex(Sub)?Image2D$/.test(name)) {
        const source = args.find((v) => v && typeof v === 'object');
        if (source) {
          let size;
          if (ArrayBuffer.isView(source)) size = name === 'texSubImage2D' && args.length >= 9
            ? args[4] * args[5] * (channels[args[6]] ?? 4) * source.BYTES_PER_ELEMENT : source.byteLength;
          else size = (source.width ?? 0) * (source.height ?? 0) * 4;
          bytes.texture += size;
        }
      }
      return call.apply(this, args);
    } });
    undo.push(() => (own ? Object.defineProperty(gl, name, own) : delete gl[name]));
  }
  const multi = gl.getExtension('WEBGL_multi_draw');
  if (multi) for (const name of ['multiDrawElementsWEBGL', 'multiDrawArraysWEBGL', 'multiDrawElementsInstancedWEBGL', 'multiDrawArraysInstancedWEBGL']) {
    const own = Object.getOwnPropertyDescriptor(multi, name);
    const call = multi[name];
    if (typeof call !== 'function') continue;
    Object.defineProperty(multi, name, { configurable: true, writable: true, value: function (...args) {
      calls[name] = (calls[name] ?? 0) + 1;
      driver += args.at(-1);
      return call.apply(this, args);
    } });
    undo.push(() => (own ? Object.defineProperty(multi, name, own) : delete multi[name]));
  }
  const auto = info.autoReset;
  info.autoReset = false;
  const draws = [], triangles = [], passes = {};
  let last = 0;
  const drivers = [];
  try {
    for (let i = 0; i < frames; i++) {
      info.reset();
      last = driver;
      app.advance(1 / fps, fps - 0.00001);
      draws.push(info.render.calls);
      triangles.push(info.render.triangles);
      drivers.push(driver - last);
      for (const [name, pass] of Object.entries(view.lastFrame?.passes ?? {})) {
        passes[name] ??= { draws: 0, triangles: 0 };
        passes[name].draws += pass.draws / frames;
        passes[name].triangles += pass.triangles / frames;
      }
    }
  } finally {
    info.autoReset = auto;
    for (const reset of undo) reset();
  }
  return { frames, calls, bytes, draws, triangles, drivers, passes, memory: { ...info.memory, programs: info.programs.length } };
}"""

GROUPS = {
    "draws": lambda n: n.startswith(("draw", "multiDraw")) and n not in ("drawBuffers",),
    "uniforms": lambda n: n.startswith("uniform"),
    "programs": lambda n: n == "useProgram",
    "textures bound": lambda n: n in ("bindTexture", "activeTexture"),
    "vertex arrays and buffers bound": lambda n: n.startswith(("bindVertexArray", "bindBuffer")),
    "targets bound": lambda n: n in ("bindFramebuffer", "drawBuffers", "clear", "blitFramebuffer"),
    "uploads": lambda n: n.startswith(("bufferData", "bufferSubData", "texSubImage", "texImage", "pixelStorei")),
}


def group_calls(calls, frames):
    out = Counter()
    for name, count in calls.items():
        group = next((label for label, test in GROUPS.items() if test(name)), "other state")
        out[group] += count / frames
    return {name: round(value, 1) for name, value in out.items()}


def gc_and_layout(trace, frames):
    """Garbage collections and the browser's own work on the page thread, per frame, from a Chrome trace."""
    events = trace["traceEvents"]
    mains = {
        (e["pid"], e["tid"]) for e in events if e.get("name") == "thread_name" and e["args"]["name"] == "CrRendererMain"
    }
    wanted = {
        "MinorGC": "minor",
        "MajorGC": "major",
        "UpdateLayoutTree": "style",
        "Layout": "layout",
        "Paint": "paint",
        "PrePaint": "paint",
        "Layerize": "paint",
        "Commit": "commit",
    }
    total, count, longest = Counter(), Counter(), Counter()
    for e in events:
        kind = wanted.get(e.get("name"))
        if e.get("ph") != "X" or not kind or (e["pid"], e["tid"]) not in mains:
            continue
        ms = e.get("dur", 0) / 1000
        total[kind] += ms
        count[kind] += 1
        longest[kind] = max(longest[kind], ms)
    return {
        kind: {
            "ms_per_frame": round(total[kind] / frames, 4),
            "events": count[kind],
            "longest_ms": round(longest[kind], 2),
        }
        for kind in sorted(total)
    }


def cpu_sites(profile, frames, top=70):
    """Self and inclusive milliseconds a frame by function, and self time by module."""
    nodes = {node["id"]: node for node in profile["nodes"]}
    parent = {child: node["id"] for node in profile["nodes"] for child in node.get("children", [])}
    self_us = Counter()
    for node, delta in zip(profile["samples"], profile["timeDeltas"], strict=False):
        self_us[node] += delta

    def name(node):
        frame = node["callFrame"]
        module = frame["url"].rsplit("/js/", 1)[-1].split("?")[0] if frame["url"] else "(native)"
        if "/vendor/" in frame["url"]:
            module = "vendor/" + frame["url"].rsplit("/", 1)[-1]
        return f"{frame['functionName'] or '(anonymous)'} {module}:{frame['lineNumber'] + 1}", module

    by_self, by_total, by_module = Counter(), Counter(), Counter()
    for node_id, us in self_us.items():
        label, module = name(nodes[node_id])
        by_self[label] += us
        by_module[module] += us
        seen, at = set(), node_id
        while at is not None:
            label, _ = name(nodes[at])
            if label not in seen:
                seen.add(label)
                by_total[label] += us
            at = parent.get(at)
    scale = 1000 * frames

    def pack(counter):
        return {key: round(value / scale, 4) for key, value in counter.most_common(top)}

    return {"self": pack(by_self), "total": pack(by_total), "modules": pack(by_module)}


def allocation_sites(profile, frames, top=60):
    by_self, by_total, by_module = Counter(), Counter(), Counter()

    def walk(node, path):
        frame = node["callFrame"]
        url = frame.get("url", "")
        module = url.rsplit("/js/", 1)[-1].split("?")[0] if url else "(native)"
        if "/vendor/" in url:
            module = "vendor/" + url.rsplit("/", 1)[-1]
        label = f"{frame.get('functionName') or '(anonymous)'} {module}:{frame.get('lineNumber', -1) + 1}"
        size = node.get("selfSize", 0)
        owner = label if module != "(native)" else f"{label} <- {path[-1] if path else ''}"
        by_self[owner] += size
        by_module[module if module != "(native)" else (path[-1].split(" ")[-1].split(":")[0] if path else module)] += (
            size
        )
        for name in {*path, label}:
            by_total[name] += size
        for child in node.get("children", []):
            walk(child, [*path, label] if module != "(native)" else path)

    sys.setrecursionlimit(20_000)
    walk(profile["head"], [])

    def pack(counter):
        return {key: round(value / frames) for key, value in counter.most_common(top)}

    return {
        "total_bytes": round(sum(by_self.values()) / frames),
        "self": pack(by_self),
        "inclusive": pack(by_total),
        "modules": pack(by_module),
    }


class Side:
    """One server's page, driving."""

    def __init__(
        self, playwright, name, url, case, options, modules=False, skip=SKIP_DRAWS, multi_draw=True, extra=None
    ):
        self.name, self.options, self.turn, self.t = name, options, 0, 0.0
        self.browser = playwright.chromium.launch(headless=True, args=FLAGS)
        width, height = options.size
        self.page = self.browser.new_page(viewport={"width": width, "height": height}, bypass_csp=True)
        self.page.add_init_script(MANUAL_FRAMES)
        if not multi_draw:
            hide_multi_draw(self.page)
        self.errors = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        city, quality, weather, *rest = case.split(":")
        query = dict(map=city, seed=1, traffic=40, drive="rules", quality=quality, weather=weather)
        query["time"] = rest[0] if rest else "15:30"
        if modules:
            query["modules"] = 1
        query.update(extra or {})
        self.page.goto(f"{url}/?{urlencode(query)}", wait_until="domcontentloaded", timeout=TIMEOUT_MS)
        self.page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=TIMEOUT_MS)
        self.page.evaluate(SETUP)
        self.page.evaluate(skip)
        self.page.evaluate(RETARGET, 0)
        self.cdp = self.page.context.new_cdp_session(self.page)

    def step(self, frames):
        result = self.page.evaluate(STEP, [frames, self.options.fps, False])
        if self.errors or result["error"] or result["gl_error"] or result["paused"]:
            raise RuntimeError(f"{self.name} stopped at {result['t']:.2f} s: {self.errors or result}")
        self.end = {key: result[key] for key in ("t", "x", "y", "v")}
        if result["remaining"] is None or result["remaining"] < 250:
            self.turn += 1
            self.page.evaluate(RETARGET, self.turn)
        return result

    def drive(self, seconds):
        for _ in range(round(seconds * self.options.fps / self.options.slice)):
            self.step(self.options.slice)


def allocated(side, frames):
    """Bytes a frame allocates: the heap's growth between collections, frame by frame."""
    return side.page.evaluate(
        """async ([frames, fps]) => {
      const app = window.__jev;
      let grown = 0, counted = 0;
      for (let i = 0; i < frames; i++) {
        const before = performance.memory.usedJSHeapSize;
        app.advance(1 / fps, fps - 0.00001);
        const delta = performance.memory.usedJSHeapSize - before;
        if (delta >= 0) { grown += delta; counted++; }
      }
      return counted ? grown / counted : null;
    }""",
        [frames, side.options.fps],
    )


def summarise(name, spans, parts, frames):
    return {
        "server": name,
        "frames": frames,
        "median_ms": statistics.median(spans),
        "mean_ms": statistics.fmean(spans),
        "p95_ms": percentile(spans, 0.95),
        "p99_ms": percentile(spans, 0.99),
        "max_ms": max(spans),
        "parts_ms": {part: ms / frames for part, ms in parts.items()},
    }


def run_case(job):
    from playwright.sync_api import sync_playwright

    case, options = job
    servers = options.url
    record = {"case": case, "servers": {}}
    with sync_playwright() as p:
        sides = [Side(p, name, url, case, options) for name, url in servers]
        try:
            for side in sides:
                side.drive(options.warmup)
            # time: alternate slices, the order swapped each turn
            spans, parts = defaultdict(list), defaultdict(Counter)
            slices = defaultdict(list)
            turns = round(options.seconds * options.fps / options.slice)
            for turn in range(turns):
                for side in sides if turn % 2 else sides[::-1]:
                    result = side.step(options.slice)
                    spans[side.name] += result["spans"]
                    slices[side.name].append(sum(result["spans"]))
                    parts[side.name].update(result["parts"])
            for side in sides:
                record["servers"][side.name] = {
                    "time": summarise(side.name, spans[side.name], parts[side.name], len(spans[side.name])),
                    "end": side.end,
                }
            # (each turn's two slices drew the same streets one after the other: the median of their ratios)
            first = sides[0].name
            for side in sides[1:]:
                pairs = [b / a for a, b in zip(slices[first], slices[side.name], strict=True) if a > 0]
                record["servers"][side.name]["time"]["paired_ratio"] = statistics.median(pairs)
            for side in sides:
                out = record["servers"][side.name]
                # (V8 shrinks the young heap of a page left idle, and a small one is collected more often:
                # without this the page traced second seemed to collect three times as much)
                side.drive(options.warmup)
                side.browser.start_tracing(
                    page=side.page, categories=["devtools.timeline", "v8", "disabled-by-default-v8.gc"]
                )
                side.drive(options.trace)
                trace = json.loads(side.browser.stop_tracing())
                out["browser"] = gc_and_layout(trace, options.trace * options.fps)
                out["allocated_bytes_per_frame"] = allocated(side, 300)
                counts = side.page.evaluate(COUNT, [options.count, options.fps])
                frames = counts["frames"]
                out["webgl"] = {
                    "calls_per_frame": round(sum(counts["calls"].values()) / frames, 1),
                    "by_kind": group_calls(counts["calls"], frames),
                    "by_name": {k: round(v / frames, 2) for k, v in Counter(counts["calls"]).most_common(40)},
                    "draws": round(statistics.fmean(counts["draws"]), 1),
                    "draws_max": max(counts["draws"]),
                    "driver_draws": round(statistics.fmean(counts["drivers"]), 1),
                    "triangles": round(statistics.fmean(counts["triangles"])),
                    "triangles_max": max(counts["triangles"]),
                    "passes": {
                        name: {key: round(value, 1) for key, value in values.items()}
                        for name, values in counts["passes"].items()
                    },
                    "buffer_bytes_per_frame": round(counts["bytes"]["buffer"] / frames),
                    "texture_bytes_per_frame": round(counts["bytes"]["texture"] / frames),
                    "memory": counts["memory"],
                }
        finally:
            for side in sides:
                side.browser.close()
        if options.profile:
            for name, url in servers:
                side = Side(p, name, url, case, options, modules=True)
                try:
                    side.drive(options.warmup)
                    frames = round(options.trace * options.fps)
                    side.cdp.send("Profiler.enable")
                    side.cdp.send("Profiler.setSamplingInterval", {"interval": 200})
                    side.cdp.send("Profiler.start")
                    side.drive(options.trace)
                    profile = side.cdp.send("Profiler.stop")["profile"]
                    record["servers"][name]["cpu"] = cpu_sites(profile, frames)
                    side.cdp.send("HeapProfiler.enable")
                    side.cdp.send(
                        "HeapProfiler.startSampling",
                        {
                            "samplingInterval": 4096,
                            "includeObjectsCollectedByMajorGC": True,
                            "includeObjectsCollectedByMinorGC": True,
                        },
                    )
                    side.drive(options.trace)
                    heap = side.cdp.send("HeapProfiler.stopSampling")["profile"]
                    record["servers"][name]["allocations"] = allocation_sites(heap, frames)
                finally:
                    side.browser.close()
    return record


def table(records):
    lines = [
        "| Case | Server | Frame script, median ms | p95 | Render | Instruments | Allocated a frame | GC a frame |"
        " WebGL calls | Draws (driver) | Triangles | Uploads |",
        "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for record in records:
        for name, side in record["servers"].items():
            time, gl, browser = side["time"], side["webgl"], side["browser"]
            parts = time["parts_ms"]
            gc = sum(browser.get(kind, {}).get("ms_per_frame", 0) for kind in ("minor", "major"))
            ratio = f" ({time['paired_ratio']:.2f}×)" if "paired_ratio" in time else ""
            allocation = side["allocated_bytes_per_frame"] or math.nan
            lines.append(
                f"| {record['case']} | {name} | {time['median_ms']:.2f}{ratio} | {time['p95_ms']:.2f} "
                f"| {parts.get('render', 0):.2f} | {parts.get('hud', 0) + parts.get('minimap', 0):.2f} "
                f"| {allocation / 1024:.0f} KiB | {gc:.2f} ms | {gl['calls_per_frame']:.0f} "
                f"| {gl['draws']:.0f} ({gl['driver_draws']:.0f}) | {gl['triangles']:,} "
                f"| {(gl['buffer_bytes_per_frame'] + gl['texture_bytes_per_frame']) / 1024:.0f} KiB |"
            )
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base", help="also measure this commit, as `before`")
    parser.add_argument(
        "--url", type=parse_url, action="append", help="a running server instead: NAME=http://host:port"
    )
    parser.add_argument("--case", action="append", metavar="MAP:QUALITY:WEATHER[:TIME]", help="repeatable")
    parser.add_argument("--seconds", type=float, default=60, help="simulated seconds timed on each server")
    parser.add_argument("--warmup", type=float, default=10)
    parser.add_argument("--trace", type=float, default=20, help="simulated seconds traced (and profiled)")
    parser.add_argument("--count", type=int, default=240, help="frames whose WebGL calls are counted")
    parser.add_argument("--fps", type=int, default=60)
    parser.add_argument("--slice", type=int, default=30, help="frames a page draws before the other's turn")
    parser.add_argument("--size", type=parse_size, default=(1440, 900))
    parser.add_argument("--profile", action="store_true", help="also profile CPU and allocations by function")
    parser.add_argument("--jobs", type=int, default=1, help="cases at the same time (timings get noisier)")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    cases = args.case or ["kitsilano:high:dry"]
    args.out.mkdir(parents=True, exist_ok=True)
    servers = []
    with tempfile.TemporaryDirectory() as temporary:
        base = Path(temporary) / "base"
        try:
            if not args.url:
                args.url, trees = [], [("after", ROOT)]
                if args.base:
                    subprocess.run(["git", "worktree", "add", "--detach", "-f", base, args.base], cwd=ROOT, check=True)
                    trees.insert(0, ("before", base))
                for name, tree in trees:
                    process, url = serve(tree)
                    servers.append(process)
                    args.url.append((name, url))
            with ThreadPoolExecutor(max_workers=max(1, args.jobs)) as pool:
                records = list(pool.map(run_case, [(case, args) for case in cases]))
        finally:
            for process in servers:
                process.terminate()
            if base.exists():
                subprocess.run(["git", "worktree", "remove", "--force", base], cwd=ROOT, check=False)
    for record in records:
        path = args.out / f"{record['case'].replace(':', '-')}.json"
        path.write_text(json.dumps(record, indent=1) + "\n")
        ends = {json.dumps(side["end"]) for side in record["servers"].values()}
        if len(ends) > 1:
            print(f"{record['case']}: the servers drove differently: {ends}", file=sys.stderr)
    print(table(records))
    return 0


if __name__ == "__main__":
    sys.exit(main())
