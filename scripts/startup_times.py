"""Time how the app opens, from the click to the street, on one or more commits side by side.

Run it on Boat, never on the Pi or the Mac. It starts one server per --version and lets them take turns:

    sfw uv run --with playwright==1.65.3 python scripts/startup_times.py --version before=main --version after=. \\
        --case kitsilano:high:menu:cold --case ottawa:low:drive:warm --runs 5 --out .shots/startup

A case is CITY:QUALITY:ENTRY:CACHE[:WEATHER]. ENTRY is `menu` (a plain visit, which opens on the title screen) or
`drive` (`?drive=manual`, the loading page). CACHE is `cold` (a first visit) or `warm` (a browser started again after
two earlier visits). Every visit starts a browser, one at a time, and the versions swap order each turn. For each:

  menu, ready    the title screen opens; the street is built and the controls work
  shown          the loading page goes, or the title's streets in the dark
  linked         every shader made so far has been compiled, stopping before the first draw (--until linked)
  submitted      the street's first frame has been sent to be drawn, its shaders compiled
  picture        that frame has been drawn: a fence put after it has passed (--until picture; software drawing
                 takes some 20 s over it)
  settled        nothing is being built any more: the back yards and the home lights are in (--settle)
  frozen         the longest the page's thread did not answer, before the first frame was sent and after it
  yard replies   milliseconds from sending the building shapes until each plan reaches the page (--yards)
  steps          how long each loading message stayed
  line off       how far the progress line was from the share of the time that had passed, at worst (0 to 1)

--cpu slows the page's thread, --latency and --mbps the network. --profile adds a CPU profile of one visit per
version by function and by step, and --trace what the browser itself did (compiling scripts, style, layout, GPU).
Chromium draws with software WebGL here, so shader compiling and drawing take far longer than on a graphics card.
"""

import argparse
import json
import math
import statistics
import sys
import tempfile
import time
from collections import Counter, defaultdict
from contextlib import contextmanager
from itertools import pairwise
from pathlib import Path
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).parent))

from screen_shots import ROOT, serve_revisions, shot_size

TIMEOUT_MS = 240_000
FLAGS = ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--enable-precise-memory-info"]

TRACED = ["devtools.timeline", "v8", "disabled-by-default-v8.compile", "toplevel", "gpu", "blink"]
# Chrome keeps the compiled script on the second visit and uses it from the third.
EARLIER = 2

# Watches the page from its first byte. It reads only what every version has: the menu's dialog, the loading
# page, window.__jev and the scene's render call.
WATCH = """(() => {
  const seen = (window.__startup = { marks: {}, steps: [], long: [], frames: [], shift: 0, paints: {},
    line: [] });
  const mark = (name, at = performance.now()) => { seen.marks[name] ??= at; };
  const observe = (type, use) => {
    try { new PerformanceObserver((list) => list.getEntries().forEach(use)).observe({ type, buffered: true }); } catch {}
  };
  observe('longtask', (e) => seen.long.push([e.startTime, e.duration]));
  observe('paint', (e) => (seen.paints[e.name] = e.startTime));
  observe('largest-contentful-paint', (e) => (seen.paints.largest = e.startTime));
  observe('layout-shift', (e) => { if (!e.hadRecentInput) seen.shift += e.value; });
  const look = () => {
    const menu = document.querySelector('dialog.lab-dialog');
    if (menu?.open) mark('menu');
    if (menu?.open && menu.dataset.street === 'ready') mark('shown');
    if (document.querySelector('#hud')?.hidden === false) mark('ready');
    const loading = document.querySelector('#loading');
    if (loading && (loading.hidden || 'leaving' in loading.dataset) && !menu?.open) mark('shown');
    const done = Number((menu?.open ? menu : loading)?.style.getPropertyValue('--done') || 0);
    if (done && seen.line.at(-1)?.[1] !== done) seen.line.push([performance.now(), done]);
    const text = document.querySelector('#loading-text')?.textContent.trim();
    if (text && seen.steps.at(-1)?.[1] !== text) seen.steps.push([performance.now(), text]);
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ['open', 'hidden', 'data-street', 'data-leaving', 'style'] });
  let last = 0;
  const tick = (now) => { if (last) seen.frames.push([last, now - last]); last = now; if (!seen.done) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  let app;
  Object.defineProperty(window, '__jev', { configurable: true, get: () => app, set(value) {
    app = value;
    const { view } = app, { render } = view, gl = view.renderer.getContext();
    const own = Object.hasOwn(view, 'render');
    mark('app');
    view.render = function (...args) {
      if (own) view.render = render;
      else delete view.render;
      mark('render');
      seen.programs = [view.renderer.info.programs.length];
      if (window.__untilLinked) {
        for (const { program } of view.renderer.info.programs) gl.getProgramParameter(program, gl.LINK_STATUS);
        view.render = () => {}; // (nothing is drawn, so the next visit need not wait for this one's pictures)
        return void mark('linked');
      }
      const result = render.apply(view, args);
      mark('submitted');
      seen.programs.push(view.renderer.info.programs.length);
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const wait = () => {
        if (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) return void setTimeout(wait, 4);
        mark('picture');
        gl.deleteSync(fence);
      };
      setTimeout(wait, 0);
      return result;
    };
  } });
})()"""

# The yard worker can start as soon as it gets the map. Time the remaining work from
# the second message, which sends the buildings. A fallback on the page has no replies.
WATCH_YARDS = """;(() => {
  if (typeof Worker === "undefined") return;
  const { marks } = window.__startup;
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (message, ...rest) {
    if (message?.inputs?.shapes && marks.sent_inputs === undefined) {
      marks.sent_inputs = performance.now();
      this.addEventListener("message", ({data}) => {
        if (["entrances", "front", "back"].includes(data?.part)) marks["got_" + data.part] ??= performance.now();
      });
    }
    return post.call(this, message, ...rest);
  };
})()"""

# The street can be seen, or the title screen is one that never says so (ab83993d's and older).
SHOWN = """() => window.__startup.marks.shown ||
  document.querySelector('dialog.lab-dialog[open]:not([data-street])') !== null"""

# Once the street has stopped growing: no scenery added and no geometry sent for a while.
SETTLED = """() => {
  const seen = window.__startup, view = window.__jev?.view;
  if (!seen?.marks.submitted || !view) return false;
  // (the traffic comes and goes in batches of its own, so only what stands in the street is counted)
  let size = view.scene.children.length;
  for (const lod of view.sceneryLODs ?? []) lod.traverse?.((o) => { size += o.isBatchedMesh ? o.instanceCount : 1; });
  if (size !== seen.size) { seen.size = size; seen.grew = performance.now(); }
  return performance.now() - seen.grew > 1500 || performance.now() - seen.marks.submitted > 20000;
}"""

READ = """() => {
  const seen = window.__startup, nav = performance.getEntriesByType('navigation')[0];
  seen.done = true;
  seen.marks.settled = seen.grew;
  return {
    marks: { ...seen.marks, painted: seen.paints['first-contentful-paint'], largest: seen.paints.largest },
    steps: seen.steps, line: seen.line, long: seen.long, frames: seen.frames, shift: seen.shift, programs: seen.programs,
    sent: nav.transferSize + performance.getEntriesByType('resource').reduce((sum, r) => sum + r.transferSize, 0),
    requests: 1 + performance.getEntriesByType('resource').length,
    heap: performance.memory?.usedJSHeapSize ?? null,
    startup: window.__jev.view.frameStats?.startup ?? null,
    calls: window.__jev.view.lastFrame ?? null,
  };
}"""


def parse_case(text):
    city, quality, entry, cache, *weather = text.split(":")
    if entry not in ("menu", "drive") or cache not in ("cold", "warm") or len(weather) > 1:
        raise argparse.ArgumentTypeError("a case is CITY:QUALITY:menu|drive:cold|warm[:WEATHER]")
    query = {"map": city, "seed": 1, "quality": quality, "time": "15:30"}
    if entry == "drive":
        query["drive"] = "manual"
    if weather:
        query["weather"] = weather[0]
    return text, query, cache


def slow_down(page, options):
    cdp = page.context.new_cdp_session(page)
    if options.cpu > 1:
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": options.cpu})
    if options.latency or options.mbps:
        cdp.send("Network.enable")
        rate = options.mbps * 125_000 if options.mbps else -1
        cdp.send(
            "Network.emulateNetworkConditions",
            {"offline": False, "latency": options.latency, "downloadThroughput": rate, "uploadThroughput": rate},
        )
    return cdp


def visit(playwright, url, case, options, profile_dir=None, profile=False, trace=False):
    """Open the app once in a browser of its own, and return what WATCH saw. A warm case starts the browser on
    `profile_dir`, where earlier visits have left the files and the compiled script."""
    _, query, cache = case
    width, height = options.size
    settings = {"viewport": {"width": width, "height": height}, "bypass_csp": True}
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as fresh:
        browser = None
        if trace:  # (only a browser started the ordinary way can be traced)
            browser = playwright.chromium.launch(args=FLAGS)
            context = browser.new_context(**settings)
        else:
            context = playwright.chromium.launch_persistent_context(str(profile_dir or fresh), args=FLAGS, **settings)
        try:
            context.add_init_script(WATCH + (WATCH_YARDS if options.yards else ""))
            if options.until == "linked":
                context.add_init_script("window.__untilLinked = true")
            address = f"{url}/?{urlencode(query)}"
            if trace and cache == "warm":
                for _ in range(EARLIER):
                    open_once(context, address, options)
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            cdp = slow_down(page, options)
            if profile:
                address += "&modules=1"
                cdp.send("Profiler.enable")
                cdp.send("Profiler.setSamplingInterval", {"interval": 250})
                cdp.send("Profiler.start")
            if trace:
                browser.start_tracing(page=page, categories=TRACED)
            page.goto(address, wait_until="commit", timeout=TIMEOUT_MS)
            page.wait_for_function(f"window.__startup?.marks.{options.until}", polling=50, timeout=TIMEOUT_MS)
            if options.until != "ready":
                page.wait_for_function(SHOWN, polling=20, timeout=TIMEOUT_MS)
            page.wait_for_timeout(options.watch * 1000)
            result = None
            if profile:
                profile_end = page.evaluate("performance.now()")
                result = cdp.send("Profiler.stop")["profile"]
            if trace:
                result = json.loads(browser.stop_tracing())
            if options.settle and not (profile or trace):
                page.wait_for_function(SETTLED, polling=100, timeout=TIMEOUT_MS)
            record = page.evaluate(READ)
            record["errors"] = errors
            if profile:
                record["profile"] = cpu_sites(result, record, profile_end)
            if trace:
                record["trace"] = browser_work(result)
            return record
        finally:
            context.close()
            if browser:
                browser.close()


def open_once(context, address, options):
    page = context.new_page()
    page.goto(address, wait_until="commit", timeout=TIMEOUT_MS)
    drawn = "linked" if options.until == "linked" else "submitted"
    page.wait_for_function(f"window.__startup?.marks.{drawn}", polling=100, timeout=TIMEOUT_MS)
    page.wait_for_timeout(options.dwell * 1000)
    page.close()


def numbers(record):
    """One visit's milliseconds, by name."""
    marks = record["marks"]
    out = {
        name: marks[name]
        for name in ("painted", "menu", "ready", "linked", "submitted", "picture", "shown", "settled")
        if marks.get(name)
    }
    sent = marks.get("linked") or marks.get("submitted") or marks["ready"]
    if "sent_inputs" in marks:
        for part in ("entrances", "front", "back"):
            if f"got_{part}" in marks:
                out[f"yard reply: {part}"] = marks[f"got_{part}"] - marks["sent_inputs"]
    before = [d for at, d in record["long"] if at < sent]
    out["frozen before controls"] = max((d for at, d in record["long"] if at < marks["ready"]), default=0)
    out["frozen before"] = max(before, default=0)
    out["frozen after"] = max((d for at, d in record["long"] if at >= sent), default=0)
    out["blocked"] = sum(d - 50 for d in before)
    if marks.get("menu"):
        # (the title screen while the street is built behind it, until the street is ready)
        waits = [gap for at, gap in record["frames"] if marks["menu"] <= at < marks["ready"]]
        out["title frames late"] = sum(gap > 50 for gap in waits)
        out["title longest frame"] = max(waits, default=0)
    for (at, text), (end, _) in pairwise([*record["steps"], (marks["ready"], None)]):
        name = " ".join(text.split()[:2]).rstrip("…")
        out[f"step: {name if name != 'Building the' else 'Building scenery'}"] = end - at
    if record["line"] and marks.get("shown"):
        previous = worst = 0
        for at, done in record["line"]:
            if at > marks["shown"]:
                break
            elapsed = at / marks["shown"]
            worst = max(worst, abs(previous - elapsed), abs(done - elapsed))
            previous = done
        out["line off"] = max(worst, abs(previous - 1))
    out["megabytes"] = record["sent"] / 1e6
    out["requests"] = record["requests"]
    if record["heap"]:
        out["heap MB"] = record["heap"] / 1e6
    for name, count in zip(("programs ready", "programs drawn"), record["programs"] or [], strict=False):
        out[name] = count
    return out


def profile_label(node):
    frame = node["callFrame"]
    url = frame.get("url", "")
    module = url.rsplit("/js/", 1)[-1].split("?")[0] if url else "(native)"
    if "/vendor/" in url:
        module = "vendor/" + url.rsplit("/", 1)[-1]
    return f"{frame.get('functionName') or '(anonymous)'} {module}:{frame.get('lineNumber', -1) + 1}", module


def cpu_sites(profile, record, end, top=90):
    """Where the page's thread spent the visit: milliseconds by function, module and loading step."""
    nodes = {node["id"]: node for node in profile["nodes"]}
    parent = {child: node["id"] for node in profile["nodes"] for child in node.get("children", [])}

    # CDP deltas start at startTime. Anchor the profile's end to the page clock just before Profiler.stop.
    span = (profile["endTime"] - profile["startTime"]) / 1000
    at, steps = end - span, [(when, text) for when, text in record["steps"]]
    steps.append((record["marks"]["ready"], "Controls ready"))
    by_self, by_total, by_module, by_step = Counter(), Counter(), Counter(), defaultdict(Counter)
    for node_id, delta in zip(profile["samples"], profile["timeDeltas"], strict=False):
        ms = delta / 1000
        at += ms
        step = next((text for when, text in reversed(steps) if when <= at), "Page and modules")
        label, module = profile_label(nodes[node_id])
        by_self[label] += ms
        by_module[module] += ms
        labels, node = set(), node_id
        while node is not None:
            labels.add(profile_label(nodes[node])[0])
            node = parent.get(node)
        for label in labels:
            by_total[label] += ms
            by_step[step][label] += ms

    def pack(counter, count=top):
        return {key: round(value, 1) for key, value in counter.most_common(count)}

    return {
        "self": pack(by_self),
        "total": pack(by_total, 3 * top),
        "modules": pack(by_module),
        "steps": {step: pack(found, 45) for step, found in by_step.items()},
    }


def browser_work(trace):
    """The browser's own work until the end of the visit: self milliseconds by thread and kind of task."""
    events = trace["traceEvents"]
    names = {
        (e["pid"], e["tid"]): e["args"]["name"] for e in events if e.get("name") == "thread_name" and e.get("args")
    }
    out = defaultdict(Counter)
    lanes = defaultdict(list)
    for e in events:
        if e.get("ph") == "X" and e.get("dur"):
            lanes[(e["pid"], e["tid"])].append((e["ts"], -e["dur"], e["name"]))
    for lane, found in lanes.items():
        found.sort()
        thread = names.get(lane, "?")
        stack = []  # (end, name) of the events still open, so an event's own time leaves out what is inside it
        for ts, minus, event in found:
            while stack and stack[-1][0] <= ts:
                stack.pop()
            if stack:
                out[thread][stack[-1][1]] += minus / 1000
            out[thread][event] -= minus / 1000
            stack.append((ts - minus, event))
    return {
        thread: {name: round(ms, 1) for name, ms in found.most_common(14) if ms >= 1}
        for thread, found in out.items()
        if sum(found.values()) > 20
    }


def median(values):
    return round(statistics.median(values), 1 if max(map(abs, values)) >= 10 else 2)


def table(case, results, versions):
    """Medians and spreads for one case, a column to a version, and the median of each turn's difference."""
    names = list(dict.fromkeys(name for label in versions for run in results[label] for name in run))
    lines = [case, f"  {'':26}" + "".join(f"{label:>24}" for label in versions) + f"{'paired difference':>22}"]
    first = versions[0]
    for name in names:
        cells = []
        for label in versions:
            values = [run[name] for run in results[label] if name in run]
            spread = f"({min(values):.0f}–{max(values):.0f})" if values else ""
            cells.append(f"{f'{median(values):g} {spread}' if values else '-':>24}")
        pairs = [
            b[name] - a[name]
            for a, b in zip(results[first], results[versions[-1]], strict=False)
            if name in a and name in b
        ]
        lines.append(f"  {name:26}" + "".join(cells) + (f"{median(pairs):+22g}" if len(versions) > 1 and pairs else ""))
    return "\n".join(lines)


def version(text):
    label, _, ref = text.partition("=")
    if not label.strip() or Path(label).name != label or label == ".." or not ref:
        raise argparse.ArgumentTypeError("a version is LABEL=COMMIT, or LABEL=. for this tree")
    return label, ref


def selected_versions(parser, options):
    cases = [case[0].replace(":", "-") for case in options.case]
    if any(Path(name).name != name for name in cases) or len(set(cases)) != len(cases):
        parser.error("--case values must give distinct file names")
    versions = options.version
    if versions and len(dict(versions)) != len(versions):
        parser.error("--version labels must be distinct")
    return versions or [("now", ".")]


@contextmanager
def version_servers(versions):
    """Serve each revision in order and keep its temporary directory available for browser profiles."""
    trees = [(label, ROOT if ref == "." else ref) for label, ref in versions]
    with serve_revisions(trees) as (urls, temporary):
        time.sleep(4)  # each server joins its modules as it starts
        yield dict(urls), temporary


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--version", type=version, action="append", help="LABEL=COMMIT, or LABEL=. for this tree")
    parser.add_argument("--case", type=parse_case, action="append", required=True)
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--out", type=Path, default=Path(".shots/startup"))
    parser.add_argument("--size", type=shot_size, default=(1440, 900), metavar="WIDTHxHEIGHT")
    parser.add_argument("--cpu", type=float, default=1, help="slow the page's thread this many times")
    parser.add_argument("--latency", type=float, default=0, help="milliseconds added to each request")
    parser.add_argument("--mbps", type=float, default=0, help="download speed limit")
    parser.add_argument(
        "--dwell", type=float, default=2, help="seconds each of a warm case's earlier visits stays open"
    )
    parser.add_argument("--until", choices=("ready", "linked", "submitted", "picture"), default="submitted")
    parser.add_argument(
        "--watch", type=float, default=0, help="seconds to go on watching, for 'frozen after' over the same time each"
    )
    parser.add_argument("--settle", action="store_true", help="also wait until nothing more is built (much slower)")
    parser.add_argument("--yards", action="store_true", help="time each yard worker reply from sending the buildings")
    parser.add_argument("--profile", action="store_true", help="a CPU profile of one visit, from separate modules")
    parser.add_argument("--trace", action="store_true", help="a browser trace of one visit")
    options = parser.parse_args()
    if options.until == "linked" and options.settle:
        parser.error("--settle requires a submitted frame and cannot be used with --until linked")
    if options.runs < 0 or (options.runs == 0 and not (options.profile or options.trace)):
        parser.error("--runs must be positive or zero with --profile or --trace")
    for flag in ("cpu", "latency", "mbps", "dwell", "watch"):
        value = getattr(options, flag)
        minimum = 1 if flag == "cpu" else 0
        if not math.isfinite(value) or value < minimum:
            parser.error(f"--{flag} must be finite and at least {minimum}")
    versions = selected_versions(parser, options)
    from playwright.sync_api import sync_playwright

    options.out.mkdir(parents=True, exist_ok=True)
    with version_servers(versions) as (urls, temporary):
        labels = list(urls)
        record = {"options": {k: str(v) for k, v in vars(options).items()}, "cases": {}}
        with sync_playwright() as playwright:
            for case in options.case:

                def capture(label, profile_dir, **flags):
                    seen = visit(playwright, urls[label], case, options, profile_dir, **flags)
                    if seen["errors"]:
                        raise RuntimeError(f"{label} {case[0]}: {seen['errors']}")
                    return seen

                results, raw = defaultdict(list), defaultdict(list)
                profiles = {label: temporary / f"{label}-{case[0].replace(':', '-')}" for label in labels}
                for label in labels:  # (each server reads the map and compresses it on its first visit)
                    for _ in range(EARLIER if case[2] == "warm" else 1):
                        capture(label, profiles[label])
                places = profiles if case[2] == "warm" else {}
                for turn in range(options.runs):
                    for label in labels if turn % 2 == 0 else labels[::-1]:
                        seen = capture(label, places.get(label))
                        raw[label].append(seen)
                        results[label].append(numbers(seen))
                        print(
                            f"  {label} {turn + 1}: {seen['marks'][options.until]:.0f} ms", file=sys.stderr, flush=True
                        )
                entry = record["cases"][case[0]] = {"runs": dict(results)}
                entry["line"] = {label: seen[-1]["line"] for label, seen in raw.items() if seen}
                if options.runs:
                    print(table(case[0], results, labels), flush=True)
                for kind in ("profile", "trace"):
                    if not getattr(options, kind):
                        continue
                    for label in labels:
                        entry.setdefault(kind, {})[label] = capture(label, places.get(label), **{kind: True})[kind]
                (options.out / "startup.json").write_text(json.dumps(record, indent=1) + "\n", encoding="utf-8")
                (options.out / f"visits-{case[0].replace(':', '-')}.json").write_text(json.dumps(raw), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
