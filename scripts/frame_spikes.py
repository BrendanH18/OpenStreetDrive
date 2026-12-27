"""Rank the causes of frame spikes from per-frame work counters (static/js/render/frame-work.js).

`drive` steps a Kitsilano free drive by hand in Playwright Chromium with every default free-drive
feature on (Rules, seed 1, 40 traffic cars), keeps a work record for every frame and ranks the
bursts: shader programs linked after startup, large uploads, scene builds, heap jumps and slow
frames. The simulation advances 1/12 s (five 60 Hz ticks) a frame, so a leg covers the same
streets and actors on every run and revision. `--fps 60` steps one tick a frame as a 60 Hz display
does, for limits counted in frames. Software WebGL makes wall time slow and noisy, so it
only ranks frames relative to their neighbours.

`rank` reads Drive timing exports (openstreetdrive-timing/1) from a device and tallies the
likely cause of each kept spike record. `compare` puts two `drive` summaries side by side.

    uv run --locked server.py &
    uv run --locked --with playwright==1.65.3 python scripts/frame_spikes.py drive --leg dry --out OUT
    uv run --locked python scripts/frame_spikes.py rank docs/validation/.../high-10min.json
    uv run --locked python scripts/frame_spikes.py compare BEFORE/dry.json AFTER/dry.json

The procedure and the measured ranking: docs/validation/steady-frames-2026-12-14/frame-spikes/README.md.
"""

import argparse
import gzip
import json
import math
import statistics
import subprocess
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlencode

FPS = 12  # the default: five 60 Hz physics ticks a frame, as in graphics_drive.py
LEGS = {
    "dry": {"weather": "dry", "time": "15:30"},
    "rain": {"weather": "rain", "time": "15:30"},
    "night": {"weather": "dry", "time": "night"},
    # (a minute of clock a second: the headlamps come on as the drive crosses dusk)
    "dusk": {"weather": "dry", "time": "15:30", "clock": "60"},
}
# The in-app thresholds (frame-work.js), so a hardware export and a drive are read the same way.
UPLOAD_BURST_BYTES = 1 << 20
BUILD_BURST_OBJECTS = 20
CATCH_UP_STEPS = 3
GC_DROP_BYTES = 1 << 20
HEAP_JUMP_BYTES = 4 << 20
SLOW_FACTOR = 2.0  # a frame this many times its neighbours' median wall time is slow
NEIGHBOURS = 61
END_STATE = ("t", "x", "y", "v", "collisions")  # what two revisions that drive alike agree on

SETUP = """() => {
  const app = window.__jev;
  if (app.lab?.dialog?.open) app.lab.dialog.close();
  app.advance(0);
  const stats = app.view.frameStats;
  stats.setVisible(false);
  const gl = app.view.renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    quality: app.view.qualityReport(),
    programs: app.view.renderer.info.programs.length,
    startup: stats.startup?.timing ?? null,
  };
}"""

# Software WebGL takes over a second to rasterize one High frame of Kitsilano. The counters do not
# depend on what is drawn: uploads, links and scene work happen before the draws. `--draws skip`
# turns the draws, clears and blits (multi-draw included) into no-ops, so wall time is then the
# frame's script, upload and compile time. Nothing in the app reads pixels back.
SKIP_DRAWS = """() => {
  const gl = window.__jev.view.renderer.getContext();
  const skip = (target) => {
    const names = new Set([...Object.getOwnPropertyNames(Object.getPrototypeOf(target)), ...Object.keys(target)]);
    for (const name of names)
      if (/^(draw|multiDraw|clear$|clearBuffer|blitFramebuffer)/.test(name) && typeof target[name] === 'function')
        Object.defineProperty(target, name, { configurable: true, value: () => {} });
  };
  skip(gl);
  for (const name of gl.getSupportedExtensions() ?? [])
    if (/multi_draw/i.test(name)) skip(gl.getExtension(name));
}"""

# A destination 700-1100 m away, chosen by intersection id so every run makes the same choices.
RETARGET = """async (turn) => {
  const app = window.__jev, ego = app.world.ego;
  const points = [...app.map.intersections.values()]
    .filter((p) => { const d = Math.hypot(p.x - ego.x, p.y - ego.y); return d > 700 && d < 1100; })
    .sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
  const before = app.world.route;
  for (let i = 0; i < Math.min(points.length, 8); i++) {
    const p = points[(turn * 7 + i) % points.length];
    await app.setDestination([p.x, p.y]);
    if (app.world.route && app.world.route !== before) break;
  }
  if (app.world.route && !app.autopilot.enabled) document.querySelector('#autopilot').click();
  return { routed: !!app.world.route && app.world.route !== before, autopilot: app.autopilot.enabled };
}"""

# Frames by hand. `sync` reads one pixel after each frame so its wall time includes its own drawing
# on software WebGL rather than an earlier frame's queued draws. The autopilot asks the server for a
# way round a closure while the car drives on, and the answer would land more frames later on a slower
# machine: wait for it between frames, so every run drives the same streets. That wait is closed off as
# a record of its own without a render, which is not counted as a frame.
STEP = """async ([frames, sync, fps]) => {
  const app = window.__jev, { world, view, autopilot } = app;
  const asking = () => autopilot.inFlight || autopilot.rerouting || autopilot.detourRouting;
  const gl = view.renderer.getContext(), pixel = new Uint8Array(4);
  const t0 = performance.now();
  let waited = 0;
  for (let i = 0; i < frames; i++) {
    app.advance(1 / fps, fps - 0.00001);
    if (sync || i === frames - 1) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    if (app.simulationError || world.paused) break;
    if (asking()) {
      view.frameStats.startFrame();
      const since = performance.now();
      while (asking() && performance.now() - since < 20000) await new Promise((resolve) => setTimeout(resolve, 1));
      waited += performance.now() - since;
      if (asking()) throw new Error('the autopilot is still waiting for an answer after 20 s');
    }
  }
  // (close the last frame's record here, so the next one spans the pause until the next call)
  view.frameStats.startFrame();
  const route = world.route, ego = world.ego;
  const remaining = route ? route.remaining(route.project(ego.x, ego.y).s) : null;
  return {
    t: world.t, wall_ms: performance.now() - t0 - waited, paused: world.paused, error: app.simulationError ?? null,
    records: view.frameStats.work.drain(), remaining, x: ego.x, y: ego.y, v: ego.v,
    gl_error: gl.getError(), programs: view.renderer.info.programs.length,
    collisions: world.violations.collisions,
  };
}"""


def commit(given=None):
    if given:
        return given
    try:
        return subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return None


def drive(args):
    from playwright.sync_api import sync_playwright

    leg = LEGS[args.leg]
    query = dict(map="kitsilano", seed=1, traffic=40, drive="rules", quality=args.quality, stats=1, **leg)
    if args.heap_profile:
        query["modules"] = 1
    url = f"{args.url.rstrip('/')}/?{urlencode(query)}"
    sys.path.insert(0, str(Path(__file__).parent))
    from browser_driving_view import MANUAL_FRAMES

    frames, chunks, notes = [], [], []
    flags = ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--enable-precise-memory-info"]
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=flags)
        try:
            width, height = args.size
            page = browser.new_page(viewport={"width": width, "height": height}, bypass_csp=True)
            page.add_init_script(MANUAL_FRAMES)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(url, wait_until="domcontentloaded", timeout=300_000)
            page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=300_000)
            setup = page.evaluate(SETUP)
            if args.draws == "skip":
                page.evaluate(SKIP_DRAWS)
            heap = None
            if args.heap_profile:
                heap = page.context.new_cdp_session(page)
                heap.send("HeapProfiler.enable")
                heap.send(
                    "HeapProfiler.startSampling",
                    {
                        "samplingInterval": 16384,
                        "includeObjectsCollectedByMajorGC": True,
                        "includeObjectsCollectedByMinorGC": True,
                    },
                )
            page.evaluate("() => { window.__jev.view.frameStats.traceWork({ keep: true, owners: true }); }")
            turn = 0
            routed = page.evaluate(RETARGET, turn)
            notes.append({"t": 0, "retarget": routed})
            until = args.minutes * 60
            started = time.monotonic()
            t = 0.0
            while t < until - 1e-6:
                count = max(1, min(args.chunk or args.fps, round((until - t) * args.fps)))
                result = page.evaluate(STEP, [count, not args.no_sync, args.fps])
                for record in result.pop("records"):
                    frames.append(record)
                t = result["t"]
                chunks.append({key: result[key] for key in ("t", "wall_ms", "x", "y", "v", "programs", "collisions")})
                if errors or result["error"] or result["gl_error"]:
                    raise RuntimeError(f"drive stopped at {t:.2f} s: {errors or result['error'] or result['gl_error']}")
                if result["paused"]:
                    raise RuntimeError(f"the drive paused at {t:.2f} s")
                if result["remaining"] is None or result["remaining"] < args.retarget_m:
                    turn += 1
                    routed = page.evaluate(RETARGET, turn)
                    notes.append({"t": round(t, 3), "retarget": routed})
                if len(chunks) % 60 == 0:
                    print(f"{args.leg} {t:.0f} s, {time.monotonic() - started:.0f} s wall", flush=True)
            frames.extend(page.evaluate("() => window.__jev.view.frameStats.stopWork()"))
            allocations = allocation_sites(heap.send("HeapProfiler.stopSampling")["profile"]) if heap else None
            info = {
                "format": "openstreetdrive-frame-spikes/1",
                "leg": args.leg,
                "url": url,
                "commit": commit(args.commit),
                "browser": browser.version,
                "size": [width, height],
                "fps": args.fps,
                "minutes": args.minutes,
                "sync_each_frame": not args.no_sync,
                "draws": args.draws,
                "wall_s": round(time.monotonic() - started, 1),
                **setup,
                "retargets": notes,
                "end": chunks[-1] if chunks else None,
            }
        finally:
            browser.close()
    args.out.mkdir(parents=True, exist_ok=True)
    if args.raw:
        with gzip.open(args.out / f"{args.leg}-frames.json.gz", "wt") as raw:
            json.dump({"info": info, "frames": frames, "chunks": chunks}, raw)
    summary = {"info": info, **analyse(frames, args.fps)}
    if allocations:
        summary["allocations"] = allocations
    (args.out / f"{args.leg}.json").write_text(json.dumps(summary, indent=1) + "\n")
    print_summary(summary)


def allocation_sites(profile, top=40):
    """Sampled bytes allocated per function and per module over the drive, the largest first. A
    native function's bytes (Array.from, an iterator's next) are charged to it and its nearest
    script caller, so they point at the code that called it."""
    by_site, by_module = Counter(), Counter()
    stack = [(profile["head"], None)]
    while stack:
        node, caller = stack.pop()
        frame = node["callFrame"]
        url = frame.get("url", "").rsplit("/js/", 1)[-1] or "(native)"
        site = f"{frame.get('functionName') or '(anonymous)'} {url}:{frame.get('lineNumber', -1) + 1}"
        if url == "(native)" and caller:
            by_site[f"{site} <- {caller}"] += node.get("selfSize", 0)
        else:
            by_site[site] += node.get("selfSize", 0)
        by_module[url] += node.get("selfSize", 0)
        own = caller if url == "(native)" else site
        stack.extend((child, own) for child in node.get("children", []))
    return {
        "total_bytes": sum(by_site.values()),
        "sites": dict(by_site.most_common(top)),
        "modules": dict(by_module.most_common(top)),
    }


def rolling_median(values, width=NEIGHBOURS):
    half = width // 2
    out = []
    for i in range(len(values)):
        window = [v for v in values[max(0, i - half) : i + half + 1] if v is not None]
        out.append(statistics.median(window) if window else None)
    return out


def cause_of(record, steps=True, gc_drop=GC_DROP_BYTES):
    """The same order as frame-work.js causeOf. A drive here runs five steps every frame, so its
    steps explain nothing, and its heap turns over several MiB a frame, so a collection is a drop
    well beyond that churn."""
    if not record:
        return None
    if record.get("programs", 0) > 0 or record.get("program_links", 0) > 0:
        return "shader programs"
    if record.get("buffer_bytes", 0) + record.get("texture_bytes", 0) >= UPLOAD_BURST_BYTES:
        return "uploads"
    if record.get("objects_added", 0) >= BUILD_BURST_OBJECTS or record.get("batch_geometries", 0) > 0:
        return "scene builds"
    heap = record.get("heap_delta_bytes")
    if heap is not None and heap <= -gc_drop:
        return "garbage collection"
    if steps and (record.get("steps") or 0) >= CATCH_UP_STEPS:
        return "catch-up steps"
    return None


def spike_cause(interval, frame, before, **options):
    found = cause_of(frame, **options) or cause_of(before, **options)
    if found:
        return found
    script = sum((frame or {}).get(key) or 0 for key in ("update_ms", "render_ms", "ui_ms"))
    return "main-thread work" if script >= interval / 2 else "unattributed"


def percentile(values, p):
    ranked = sorted(values)
    return ranked[min(len(ranked) - 1, math.floor(len(ranked) * p))]


def minute_rate(count, seconds):
    return round(count / (seconds / 60), 2) if seconds > 0 else None


def analyse(frames, fps=FPS):
    """Bursts in a drive's per-frame records, by cause, with their times and owners."""
    # (records without a render span the script's pauses between chunks: not frames)
    frames = [r for r in frames if r.get("t") is not None and r.get("render_ms") is not None]
    if not frames:
        raise RuntimeError("the drive captured no rendered frames")
    seconds = len(frames) / fps
    upload = [r["buffer_bytes"] + r["texture_bytes"] for r in frames]
    spans = [r["span_ms"] for r in frames]
    neighbours = rolling_median(spans)
    programs = [
        {"t": r["t"], "programs": r["programs"], "names": r["program_names"], "wait_ms": r["program_wait_ms"]}
        for r in frames
        if r["programs"] > 0 or r["program_links"] > 0
    ]
    uploads = [
        {"t": r["t"], "bytes": upload[i], "buffer_calls": r["buffer_calls"], "changed": r.get("changed")}
        for i, r in enumerate(frames)
        if upload[i] >= UPLOAD_BURST_BYTES
    ]
    built = Counter()
    build_frames = defaultdict(int)
    for r in frames:
        for name, count in (r.get("built") or {}).items():
            built[name] += count
            build_frames[name] += 1
    builds = [
        {"t": r["t"], "objects": r["objects_added"], "batch_geometries": r["batch_geometries"], "built": r["built"]}
        for r in frames
        if r["objects_added"] >= BUILD_BURST_OBJECTS or r["batch_geometries"] > 0
    ]
    heap = [r["heap_delta_bytes"] for r in frames if r.get("heap_delta_bytes") is not None]
    churn = statistics.median([abs(h) for h in heap]) if heap else 0
    # (a jump stands out from the heap's usual turnover between frames)
    jump = max(HEAP_JUMP_BYTES, 4 * churn)
    heap_jumps = [
        {"t": r["t"], "delta_bytes": r["heap_delta_bytes"]}
        for r in frames
        if r.get("heap_delta_bytes") is not None and abs(r["heap_delta_bytes"]) >= jump
    ]
    changed = Counter()
    for r in frames:
        for name, size in (r.get("changed") or {}).items():
            changed[name] += size
    gc_drop = max(GC_DROP_BYTES, 4 * churn)
    slow, causes = [], Counter()
    for i, r in enumerate(frames):
        if neighbours[i] and spans[i] >= SLOW_FACTOR * neighbours[i]:
            cause = spike_cause(spans[i], r, frames[i - 1] if i else None, steps=False, gc_drop=gc_drop)
            causes[cause] += 1
            slow.append({"t": r["t"], "span_ms": spans[i], "neighbours_ms": neighbours[i], "cause": cause})
    ranking = sorted(
        [
            {
                "cause": "shader programs linked after startup",
                "events": len(programs),
                "magnitude": sum(p["programs"] for p in programs),
                "unit": "programs",
            },
            {
                "cause": "uploads of 1 MiB or more",
                "events": len(uploads),
                "magnitude": sum(u["bytes"] for u in uploads),
                "unit": "bytes",
            },
            {
                "cause": "scene builds (20 or more objects, or batch geometry)",
                "events": len(builds),
                "magnitude": sum(b["objects"] for b in builds),
                "unit": "objects",
            },
            {
                "cause": "heap jumps over four times the usual turnover",
                "events": len(heap_jumps),
                "magnitude": sum(abs(h["delta_bytes"]) for h in heap_jumps),
                "unit": "bytes",
            },
        ],
        key=lambda row: (-row["events"], -row["magnitude"]),
    )
    return {
        "frames": len(frames),
        "simulated_s": seconds,
        "ranking": ranking,
        "per_minute": {
            "programs_linked": minute_rate(sum(r["programs"] for r in frames), seconds),
            "upload_bursts": minute_rate(len(uploads), seconds),
            "build_frames": minute_rate(sum(1 for r in frames if r["objects_added"] > 0), seconds),
            "objects_added": minute_rate(sum(r["objects_added"] for r in frames), seconds),
            "batch_geometries": minute_rate(sum(r["batch_geometries"] for r in frames), seconds),
            "buffers_created": minute_rate(sum(r["buffers_created"] for r in frames), seconds),
            "buffers_deleted": minute_rate(sum(r.get("buffers_deleted", 0) for r in frames), seconds),
            "textures_created": minute_rate(sum(r["textures_created"] for r in frames), seconds),
            "textures_deleted": minute_rate(sum(r.get("textures_deleted", 0) for r in frames), seconds),
            "heap_jumps": minute_rate(len(heap_jumps), seconds),
            "slow_frames": minute_rate(len(slow), seconds),
        },
        "upload_bytes": {
            "median": percentile(upload, 0.5),
            "p99": percentile(upload, 0.99),
            "max": max(upload),
            "total": sum(upload),
        },
        "wall_ms": {
            "median": statistics.median(spans),
            "p95": percentile(spans, 0.95),
            "p99": percentile(spans, 0.99),
            "max": max(spans),
            # (the script time before the render and in it, median frame)
            "update_median": statistics.median(r["update_ms"] for r in frames),
            "render_median": statistics.median(r["render_ms"] for r in frames),
        },
        "heap_available": bool(heap),
        "heap_turnover_bytes": churn,
        "upload_split": {
            "buffer_median": statistics.median(r["buffer_bytes"] for r in frames),
            "texture_median": statistics.median(r["texture_bytes"] for r in frames),
        },
        "programs": programs[:60],
        "uploads": sorted(uploads, key=lambda u: -u["bytes"])[:40],
        "builds": builds[:80],
        "built_by": dict(built.most_common(30)),
        "build_frames_by": dict(sorted(build_frames.items(), key=lambda kv: -kv[1])[:30]),
        "changed_by": dict(changed.most_common(30)),
        "heap_jumps": heap_jumps[:40],
        "slow_causes": dict(causes.most_common()),
        "slow": sorted(slow, key=lambda s: -s["span_ms"] / s["neighbours_ms"])[:40],
        "cascades_histogram": dict(Counter(r["cascades"] for r in frames)),
    }


def print_summary(summary):
    info = summary["info"]
    print(f"\n{info['leg']} · {summary['frames']} frames · {summary['simulated_s']:.0f} simulated s · {info['commit']}")
    for row in summary["ranking"]:
        print(f"  {row['events']:6d} {row['cause']} ({row['magnitude']} {row['unit']})")
    print("  per minute:", json.dumps(summary["per_minute"]))
    print("  built by:", json.dumps(dict(list(summary["built_by"].items())[:8])))
    print("  slow frames by cause:", json.dumps(summary["slow_causes"]))
    print("  wall ms:", json.dumps(summary["wall_ms"]))


def rank(args):
    """Tally the causes of the spike records kept in Drive timing exports."""
    total = Counter()
    for path in args.files:
        document = json.loads(Path(path).read_text())
        for run in document.get("runs", []):
            spikes = run["timing"].get("spikes")
            label = f"{path} · {run['requested_s'] // 60} min · {run['timing']['quality']['quality']}"
            if not spikes:
                print(f"{label}: no spike records (exported before frame-work.js)")
                continue
            causes = Counter()
            for record in spikes["records"]:
                if record["interval_ms"] > spikes["threshold_ms"]:
                    causes[spike_cause(record["interval_ms"], record["frame"], record["before"])] += 1
            total.update(causes)
            print(f"{label}: {spikes['over_threshold']} over {spikes['threshold_ms']} ms, {spikes['kept']} kept")
            for cause, count in causes.most_common():
                print(f"  {count:5d} {cause}")
            work = run["timing"].get("work")
            if work:
                print(f"  programs linked {work['programs']}, bursts {json.dumps(work['bursts'])}")
    if len(args.files) > 1:
        print("all:", json.dumps(dict(total.most_common())))


def compare(args):
    before, after = (json.loads(Path(p).read_text()) for p in (args.before, args.after))
    print(f"{'':34s} {'before':>12s} {'after':>12s}")
    for key in before["per_minute"]:
        print(f"{key:34s} {before['per_minute'][key]!s:>12s} {after['per_minute'].get(key)!s:>12s}")
    for row in before["ranking"]:
        match = next((r for r in after["ranking"] if r["cause"] == row["cause"]), {})
        print(f"{row['cause'][:34]:34s} {row['events']:>12d} {match.get('events', 0):>12d}")
    for cause in {**before["slow_causes"], **after["slow_causes"]}:
        counts = (summary["slow_causes"].get(cause, 0) for summary in (before, after))
        print(f"{'slow: ' + cause:34s} {next(counts):>12d} {next(counts):>12d}")
    for key in before["wall_ms"]:
        print(f"{'wall ms ' + key:34s} {before['wall_ms'][key]:>12.1f} {after['wall_ms'].get(key, math.nan):>12.1f}")
    # (the end record's wall time and program count differ between revisions by design)
    ends = [[(summary["info"].get("end") or {}).get(key) for key in END_STATE] for summary in (before, after)]
    print("same simulated end state:", None not in ends[0] and ends[0] == ends[1])


def parse_size(text):
    width, height = (int(part) for part in text.lower().split("x"))
    return width, height


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("drive", help="drive a leg and rank its bursts")
    run.add_argument("--url", default="http://127.0.0.1:8322")
    run.add_argument("--leg", choices=sorted(LEGS), default="dry")
    run.add_argument("--quality", choices=("low", "high", "ultra"), default="high")
    run.add_argument("--minutes", type=float, default=10)
    run.add_argument("--size", type=parse_size, default=(480, 270))
    run.add_argument("--fps", type=int, choices=(12, 60), default=FPS, help="frames a simulated second")
    run.add_argument("--chunk", type=int, help="frames per page call (default: one simulated second)")
    run.add_argument("--retarget-m", type=float, default=250)
    run.add_argument("--no-sync", action="store_true", help="read a pixel once a chunk, not every frame")
    run.add_argument("--draws", choices=("skip", "real"), default="skip", help="rasterize or skip the draws")
    run.add_argument("--raw", action="store_true", help="also write every frame record, gzipped")
    run.add_argument("--heap-profile", action="store_true", help="sample where the drive allocates (slower)")
    run.add_argument("--commit", help="the revision measured, when the checkout's HEAD is not it")
    run.add_argument("--out", type=Path, required=True)
    run.set_defaults(handler=drive)
    tally = commands.add_parser("rank", help="tally spike causes in Drive timing exports")
    tally.add_argument("files", nargs="+")
    tally.set_defaults(handler=rank)
    both = commands.add_parser("compare", help="compare two drive summaries")
    both.add_argument("before")
    both.add_argument("after")
    both.set_defaults(handler=compare)
    args = parser.parse_args()
    if args.command == "drive" and (not math.isfinite(args.minutes) or args.minutes <= 0):
        run.error("--minutes must be positive and finite")
    args.handler(args)


if __name__ == "__main__":
    main()
