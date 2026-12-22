"""How much memory the page holds once a street is open and after a drive, on one or more commits side by side.

Run it on Boat, never on the Pi or the Mac. It starts one server per --version:

    sfw uv run --with playwright==1.65.3 python scripts/page_memory.py --version before=main --version after=. \\
        --case kitsilano:low:dry --drive 60 --runs 3 --out .shots/memory

A case is MAP:QUALITY[:WEATHER]. Every visit is a browser of its own. Its WebGL draws are skipped, since only software
draws them here, while every buffer, texture and shader is still made and sent. In MB:

  open     when the first frame has been sent, its shaders compiled
  driven   after --drive seconds with Rules, once the back yards, the home lights and the roofs' snow are done
  held     JavaScript objects and array buffers after a forced garbage collection: what the page keeps
  objects, buffers   the two parts of it
  canvases the pixels of the canvases still alive (outside the JavaScript heap)
  process  the resident memory of the page's whole process: its script, styles, workers and canvases too
  peak     the most it reached on the way there. For the JavaScript heap that is with garbage still uncollected,
           looked at every 10 ms, so a spike inside one long task is missed; the process's peak misses nothing

--snapshots saves a heap snapshot of each version's last visit at both moments, for scripts/heap_owners.mjs, which says
who holds what. --fail-above fails the run (exit 1) when the last version holds more than that after the drive.
"""

import argparse
import contextlib
import json
import statistics
import subprocess
import sys
import tempfile
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).parent))

from frame_costs import SETUP, STEP
from frame_spikes import RETARGET
from screen_shots import ROOT, serve
from startup_times import FLAGS, TIMEOUT_MS, WATCH, version

FPS = 20
MB = 1e6

# Skip the draws, look at the heap often, and remember every canvas for as long as something else does.
SPY = """(() => {
  const nothing = (target) => {
    for (const name in target)
      if (/^(draw(Arrays|Elements|Range)|multiDraw|clear$|clearBuffer|blitFramebuffer)/.test(name))
        Object.defineProperty(target, name, { configurable: true, value() {} });
  };
  nothing(WebGL2RenderingContext.prototype);
  const { getExtension } = WebGL2RenderingContext.prototype;
  WebGL2RenderingContext.prototype.getExtension = function (name) {
    const extension = getExtension.call(this, name);
    if (extension && /multi_draw/i.test(name)) nothing(extension);
    return extension;
  };
  const seen = (window.__memory = { peak: 0, canvases: [] });
  setInterval(() => { seen.peak = Math.max(seen.peak, performance.memory.usedJSHeapSize); }, 10);
  const { createElement } = Document.prototype;
  Document.prototype.createElement = function (...args) {
    const element = createElement.apply(this, args);
    if (element instanceof HTMLCanvasElement) seen.canvases.push(new WeakRef(element));
    return element;
  };
  window.OffscreenCanvas = class extends OffscreenCanvas {
    constructor(...args) { super(...args); seen.canvases.push(new WeakRef(this)); }
  };
})()"""

CANVASES = """() => window.__memory.canvases.map((ref) => ref.deref()).filter(Boolean)
  .reduce((bytes, { width, height }) => bytes + width * height * 4, 0)"""

# Until the roofs' snow is made, unless a version leaves it until it snows.
FINISHED = """() => {
  let making = false;
  window.__jev.view.scene.traverse((o) => { if (o.name === 'Snow on the roofs' && o.steps && o.loads) making = true; });
  window.__memory.waited ??= performance.now();
  return !making || performance.now() - window.__memory.waited > 10000;
}"""


def parse_case(text):
    city, quality, *weather = text.split(":")
    if len(weather) > 1:
        raise argparse.ArgumentTypeError("a case is MAP:QUALITY[:WEATHER]")
    query = dict(map=city, quality=quality, weather=(weather or ["dry"])[0], seed=1, traffic=40, drive="rules")
    return text, {**query, "time": "15:30"}


def status(pid, *names):
    """Numbers from the process's status file, in bytes."""
    lines = dict(line.split(":", 1) for line in Path(f"/proc/{pid}/status").read_text().splitlines())
    return [int(lines[name].split()[0]) * 1024 for name in names]


class Visit:
    def __init__(self, playwright, url, query):
        self.browser = playwright.chromium.launch(args=FLAGS)
        self.page = self.browser.new_page(viewport={"width": 1440, "height": 900}, bypass_csp=True)
        self.page.add_init_script(SPY)
        self.page.add_init_script(WATCH)
        self.errors = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.cdp = self.page.context.new_cdp_session(self.page)
        self.cdp.send("HeapProfiler.enable")
        self.page.goto(f"{url}/?{urlencode(query)}", wait_until="commit", timeout=TIMEOUT_MS)
        self.system = self.browser.new_browser_cdp_session()

    @property
    def pid(self):
        """The page's process: the largest, as the browser keeps a spare one and may have left the first."""
        processes = self.system.send("SystemInfo.getProcessInfo")["processInfo"]
        sizes = {}
        for process in processes:
            if process["type"] == "renderer":
                with contextlib.suppress(FileNotFoundError):
                    [sizes[process["id"]]] = status(process["id"], "VmRSS")
        return max(sizes, key=sizes.get)

    def wait(self, test):
        self.page.wait_for_function(test, polling=50, timeout=TIMEOUT_MS)
        if self.errors:
            raise RuntimeError(self.errors)

    def drive(self, seconds):
        self.page.evaluate(SETUP)
        turn = 0
        self.page.evaluate(RETARGET, turn)
        for _ in range(seconds):
            result = self.page.evaluate(STEP, [FPS, FPS, False])
            if self.errors or result["error"] or result["paused"]:
                raise RuntimeError(f"stopped at {result['t']:.2f} s: {self.errors or result}")
            if result["remaining"] is None or result["remaining"] < 250:
                turn += 1
                self.page.evaluate(RETARGET, turn)

    def measure(self, moment):
        heap = self.page.evaluate("window.__memory.peak")
        pid = self.pid
        [highest] = status(pid, "VmHWM")
        for _ in range(3):  # (what the first collection frees can hold more)
            self.cdp.send("HeapProfiler.collectGarbage")
            self.page.wait_for_timeout(100)
        usage = self.cdp.send("Runtime.getHeapUsage")
        numbers = {
            "held": usage["usedSize"] + usage["backingStorageSize"],
            "objects": usage["usedSize"],
            "buffers": usage["backingStorageSize"],
            "canvases": self.page.evaluate(CANVASES),
            "process": status(pid, "VmRSS")[0],
            "peak heap": heap,
            "peak process": highest,
        }
        return {f"{moment}: {name}": value / MB for name, value in numbers.items()}

    def snapshot(self, path):
        with path.open("w", encoding="utf-8") as out:

            def add(event):
                out.write(event["chunk"])

            self.cdp.on("HeapProfiler.addHeapSnapshotChunk", add)
            self.cdp.send("HeapProfiler.takeHeapSnapshot", {"reportProgress": False})
            self.cdp.remove_listener("HeapProfiler.addHeapSnapshotChunk", add)


def visit(job):
    from playwright.sync_api import sync_playwright

    url, query, seconds, snapshots = job
    with sync_playwright() as playwright:
        seen = Visit(playwright, url, query)
        try:
            seen.wait("window.__startup?.marks.submitted")
            numbers = seen.measure("open")
            if snapshots:
                seen.snapshot(Path(f"{snapshots}-open.heapsnapshot"))
            seen.drive(seconds)
            seen.wait(FINISHED)
            numbers |= seen.measure("driven")
            if snapshots:
                seen.snapshot(Path(f"{snapshots}-driven.heapsnapshot"))
            return numbers
        finally:
            seen.browser.close()


def table(case, results, labels):
    lines = [f"{case:24}" + "".join(f"{label:>20}" for label in labels) + f"{'last − first':>16}"]
    for name in results[labels[0]][0]:
        middle = [statistics.median(run[name] for run in results[label]) for label in labels]
        spreads = [[run[name] for run in results[label]] for label in labels]
        cells = [f"{m:.1f} ({min(s):.0f}–{max(s):.0f})" for m, s in zip(middle, spreads, strict=True)]
        lines.append(f"  {name:22}" + "".join(f"{cell:>20}" for cell in cells) + f"{middle[-1] - middle[0]:+16.1f}")
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--version", type=version, action="append", help="LABEL=COMMIT, or LABEL=. for this tree")
    parser.add_argument("--case", type=parse_case, action="append", required=True)
    parser.add_argument("--drive", type=int, default=60, help="seconds driven")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--jobs", type=int, default=2, help="browsers at the same time (this measures no times)")
    parser.add_argument("--snapshots", action="store_true", help="save heap snapshots")
    parser.add_argument("--fail-above", type=float, metavar="MB", help="the most the last version may hold, driven")
    parser.add_argument("--out", type=Path, default=Path(".shots/memory"))
    options = parser.parse_args()
    versions = options.version or [("now", ".")]
    options.out.mkdir(parents=True, exist_ok=True)
    servers, urls, over = [], {}, []
    with tempfile.TemporaryDirectory() as temporary:
        try:
            for label, ref in versions:
                tree = ROOT
                if ref != ".":
                    tree = Path(temporary) / label
                    subprocess.run(["git", "worktree", "add", "--detach", "-f", str(tree), ref], cwd=ROOT, check=True)
                process, urls[label] = serve(tree)
                servers.append(process)
            time.sleep(4)  # (each server joins its modules as it starts)
            jobs = []
            for name, query in options.case:
                for run in range(options.runs):
                    for label in urls:
                        last = options.snapshots and run == options.runs - 1
                        stem = options.out / f"{name.replace(':', '-')}-{label}"
                        jobs.append((name, label, (urls[label], query, options.drive, stem if last else None)))
            results = defaultdict(lambda: defaultdict(list))
            with ThreadPoolExecutor(options.jobs) as pool:
                for (name, label, _), numbers in zip(jobs, pool.map(visit, [job[2] for job in jobs]), strict=True):
                    results[name][label].append(numbers)
            for name, seen in results.items():
                print(table(name, seen, list(urls)), flush=True)
                held = statistics.median(run["driven: held"] for run in seen[list(urls)[-1]])
                if options.fail_above and held > options.fail_above:
                    over.append(f"{name}: {held:.1f} MB held after the drive, over {options.fail_above:g}")
            (options.out / "memory.json").write_text(json.dumps(results, indent=1) + "\n", encoding="utf-8")
        finally:
            for process in servers:
                process.terminate()
            for label, ref in versions:
                if ref != ".":
                    subprocess.run(
                        ["git", "worktree", "remove", "--force", str(Path(temporary) / label)], cwd=ROOT, check=False
                    )
    print("\n".join(over), end="\n" if over else "")
    return 1 if over else 0


if __name__ == "__main__":
    sys.exit(main())
