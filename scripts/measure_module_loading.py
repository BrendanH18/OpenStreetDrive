"""Measure how the app page and its modules load over a slow link, in headless Chromium.

    uv run --locked --with playwright==1.65.3 python scripts/measure_module_loading.py \\
        --url http://127.0.0.1:8322/ --rtt-ms 100 --runs 3 --label after --out after.json
    uv run --locked --with playwright==1.65.3 python scripts/measure_module_loading.py \\
        --demo .demo-site --rtt-ms 100 --runs 3 --label demo --out demo.json

Each run opens `?drive=manual&stats=1` in a fresh browser: an empty cache and no open connections.
--warm measures a second load in that browser instead, once the first page's queued rendering is
done. A run records every request through the DevTools protocol and reads the startup record
(`window.__jev.view.frameStats.startup`, docs/render-performance.md#timing-on-the-device). It reports
the requests, the distinct connections (`connectionId`), how many import levels the browser walked
before the page phase ended (each module counts one more than the module whose import requested it;
a hinted or parser-found one counts 1) and the startup times.

--rtt-ms delays the URL's port on the loopback interface with netem, half the round trip each way,
so a new connection costs a round trip before its request, as through a port forward. It needs
`sudo tc` (a Boat sandbox has it) and removes the delay when it ends. --demo serves a built demo
(scripts/build_demo.py) from a keep-alive static server, as a static host would, instead of --url.
Run it in Boat, never on the Pi or the Mac (AGENTS.md).
"""

from __future__ import annotations

import argparse
import json
import platform
import socket
import statistics
import subprocess
import sys
import threading
import time
import urllib.request
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

QUERY = "drive=manual&stats=1"
STARTUP = "() => window.__jev?.view?.frameStats?.startup ?? null"


@contextmanager
def delayed_port(port: int, rtt_ms: float):
    """Delay loopback packets to and from `port` by half of `rtt_ms` each (tc netem), then undo it."""
    if rtt_ms <= 0:
        yield
        return
    tc = ["sudo", "-n", "tc"]
    commands = [
        [*tc, "qdisc", "add", "dev", "lo", "parent", "1:4", "handle", "40:", "netem", "delay", f"{rtt_ms / 2:g}ms"]
        + ["limit", "100000"],
    ]
    for direction in ("dport", "sport"):
        commands.append(
            [*tc, "filter", "add", "dev", "lo", "parent", "1:0", "protocol", "ip", "prio", "1", "u32"]
            + ["match", "ip", direction, str(port), "0xffff", "flowid", "1:4"]
        )
    subprocess.run([*tc, "qdisc", "add", "dev", "lo", "root", "handle", "1:", "prio", "bands", "4"], check=True)
    try:
        for command in commands:
            subprocess.run(command, check=True)
        yield
    finally:
        subprocess.run([*tc, "qdisc", "del", "dev", "lo", "root", "handle", "1:"], check=False)


def connect_ms(port: int, samples: int = 5) -> float:
    """The median time to open a TCP connection to the port: one round trip when it is delayed."""
    times = []
    for _ in range(samples):
        started = time.perf_counter()
        with socket.create_connection(("127.0.0.1", port), timeout=10):
            times.append((time.perf_counter() - started) * 1000)
    return sorted(times)[len(times) // 2]


def keep_alive_demo_server(site: Path):
    """The demo preview server of scripts/build_demo.py, answering HTTP/1.1 with kept-alive connections."""
    import build_demo  # (scripts/ is on sys.path when this file runs)

    httpd = build_demo.demo_server(site, 0)
    handler = httpd.RequestHandlerClass
    handler.protocol_version = "HTTP/1.1"
    # (it writes the headers and then the body; with Nagle's algorithm on, the body waits a round trip for an ACK)
    handler.disable_nagle_algorithm = True
    handler.timeout = 15  # (an idle connection ends; its thread does not wait forever)
    httpd.block_on_close = False
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{httpd.server_port}{urlsplit(build_demo.DEMO_URL).path}"


def cpu_times() -> tuple[int, int]:
    """(idle, total) CPU time since boot, from /proc/stat (Linux)."""
    fields = [int(value) for value in Path("/proc/stat").read_text().splitlines()[0].split()[1:9]]
    return fields[3] + fields[4], sum(fields)


def wait_quiet(page, timeout_s: float = 300, quiet_s: int = 3) -> float:
    """Wait until the machine's CPUs have been mostly idle for `quiet_s` seconds in a row.

    Software rendering queues seconds of work, and a page left behind still finishes it.
    """
    started = time.monotonic()
    quiet = 0
    idle, total = cpu_times()
    while quiet < quiet_s:
        if time.monotonic() - started > timeout_s:
            raise TimeoutError(f"the CPUs were still busy after {timeout_s:g} s")
        page.wait_for_timeout(1000)
        now_idle, now_total = cpu_times()
        busy = 1 - (now_idle - idle) / max(1, now_total - total)
        quiet = quiet + 1 if busy < 0.1 else 0
        idle, total = now_idle, now_total
    return round(time.monotonic() - started, 1)


def one_run(playwright, url: str, chromium: str | None, timeout_s: float, warm: bool = False) -> dict:
    browser = playwright.chromium.launch(
        headless=True,
        executable_path=chromium,
        args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    )
    try:
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        page = context.new_page()
        problems = []
        page.on("pageerror", lambda error: problems.append(f"page error: {error}"))
        page.on("console", lambda message: message.type == "error" and problems.append(message.text))
        cdp = context.new_cdp_session(page)
        requests: dict[str, dict] = {}

        def sent(event):
            initiator = event.get("initiator") or {}
            frames = (initiator.get("stack") or {}).get("callFrames") or []
            requests.setdefault(event["requestId"], {}).update(
                url=event["request"]["url"],
                type=event.get("type"),
                start=event["timestamp"],
                initiator=initiator.get("type"),
                parent=initiator.get("url") or (frames[0]["url"] if frames else None),
            )

        def received(event):
            response = event["response"]
            requests.setdefault(event["requestId"], {}).update(
                status=response["status"],
                connection=response.get("connectionId"),
                reused=response.get("connectionReused"),
                protocol=response.get("protocol"),
            )

        def finished(event):
            requests.setdefault(event["requestId"], {}).update(end=event["timestamp"], bytes=event["encodedDataLength"])

        def failed(event):
            requests.setdefault(event["requestId"], {}).update(
                end=event["timestamp"],
                failure={"error": event["errorText"], "canceled": event.get("canceled", False)},
            )

        def received_raw(event):
            # (the status on the wire: a cached file checked with the server shows 200 in responseReceived)
            requests.setdefault(event["requestId"], {})["wire_status"] = event["statusCode"]

        cdp.on("Network.requestWillBeSent", sent)
        cdp.on("Network.responseReceived", received)
        cdp.on("Network.responseReceivedExtraInfo", received_raw)
        cdp.on("Network.loadingFinished", finished)
        cdp.on("Network.loadingFailed", failed)
        cdp.send("Network.enable")

        def load():
            page.goto(url, wait_until="commit", timeout=timeout_s * 1000)
            deadline = time.monotonic() + timeout_s
            record = None
            while record is None:
                if time.monotonic() > deadline:
                    raise TimeoutError(f"no startup record within {timeout_s:g} s")
                page.wait_for_timeout(250)
                record = page.evaluate(STARTUP)
            page.wait_for_timeout(500)  # (the last loadingFinished events)
            return record

        record = load()
        settled = None
        if warm:
            # (the same browser again, so its cache is filled; the first page's queued rendering finishes first)
            page.goto("about:blank")
            settled = wait_quiet(page)
            requests.clear()
            problems.clear()
            record = load()
        version = browser.version
    finally:
        browser.close()
    run = summarize(requests, record, url, version, problems)
    if warm:
        run["settled_s"] = settled
    return run


def summarize(requests: dict, record: dict, url: str, version: str, problems: list) -> dict:
    timing = record.get("timing") or record
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(url))
    ours = sorted((r for r in requests.values() if r.get("url", "").startswith(origin)), key=lambda r: r["start"])
    document = ours[0]
    t0 = document["start"]
    page_end = t0 + timing["phases_ms"]["page"] / 1000
    ready_end = t0 + timing["controls_ready_ms"] / 1000
    modules = [r for r in ours if r.get("type") == "Script" or r["url"].split("?")[0].endswith(".js")]
    depth: dict[str, int] = {}
    for request in modules:  # (in start order, so an importer is always counted first)
        parent = request.get("parent")
        depth.setdefault(request["url"], depth[parent] + 1 if parent in depth else 1)

    def phase(items, end):
        inside = [r for r in items if r["start"] <= end]
        return {
            "requests": len(inside),
            "connections": len({r["connection"] for r in inside if r.get("connection")}),
            "reused": sum(1 for r in inside if r.get("reused")),
            "bytes": sum(r.get("bytes", 0) for r in inside),
            "not_modified": sum(1 for r in inside if r.get("wire_status", r.get("status")) == 304),
        }

    page_modules = [r for r in modules if r["start"] <= page_end]
    failures = [r for r in ours if "failure" in r or r.get("status", r.get("wire_status", 0)) >= 400]
    network_failures = [{"url": r["url"], **r["failure"]} for r in failures if "failure" in r]
    return {
        "url": url,
        "browser": version,
        "protocols": sorted({r["protocol"] for r in ours if r.get("protocol")}),
        "page_and_modules_ms": timing["phases_ms"]["page"],
        "controls_ready_ms": timing["controls_ready_ms"],
        "first_frame_ms": timing.get("first_frame_ms"),
        "phases_ms": timing["phases_ms"],
        "frame_source": timing.get("frame_source"),
        "backgrounded": timing.get("backgrounded"),
        "page_phase": {
            **phase(ours, page_end),
            "module_requests": len(page_modules),
            "module_depth": max((depth[r["url"]] for r in page_modules), default=0),
            "preload_initiated": sum(1 for r in page_modules if r.get("initiator") == "parser"),
            "last_module_ms": round((max(r.get("end", r["start"]) for r in page_modules) - t0) * 1000),
            # (module requests a module's own import made, not the page: no hint named them)
            "unhinted_modules": sorted(urlsplit(r["url"]).path for r in page_modules if r.get("initiator") != "parser"),
        },
        "until_controls_ready": {
            **phase(ours, ready_end),
            "module_requests": sum(1 for r in modules if r["start"] <= ready_end),
            "module_depth": max((depth[r["url"]] for r in modules if r["start"] <= ready_end), default=0),
        },
        "failed_requests": sorted({r["url"] for r in failures}),
        **({"network_failures": network_failures} if network_failures else {}),
        "problems": problems[:20],
    }


def median(values):
    values = [v for v in values if v is not None]
    return statistics.median(values) if values else None


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--url", help="the app page, for example http://127.0.0.1:8322/")
    target.add_argument("--demo", type=Path, help="a built demo to serve with keep-alive (scripts/build_demo.py)")
    parser.add_argument("--query", default=QUERY, help=f"the page query (default {QUERY})")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--rtt-ms", type=float, default=0, help="loopback round trip to add with netem (sudo tc)")
    parser.add_argument("--label", default="")
    parser.add_argument("--chromium", help="a Chromium executable instead of Playwright's")
    parser.add_argument("--timeout", type=float, default=600, help="seconds a load may take (default 600)")
    parser.add_argument("--warm", action="store_true", help="measure a second load in the same browser")
    parser.add_argument("--out", type=Path, help="write the runs as JSON")
    args = parser.parse_args(argv)
    if args.runs < 1:
        parser.error("--runs must be positive")
    from playwright.sync_api import sync_playwright

    server = None
    if args.demo:
        server, base = keep_alive_demo_server(args.demo.resolve())
    else:
        base = args.url
    url = base + ("&" if "?" in base else "?") + args.query if args.query else base
    port = urlsplit(url).port or 80
    runs = []
    try:
        with delayed_port(port, args.rtt_ms), sync_playwright() as playwright:
            measured = connect_ms(port)
            with urllib.request.urlopen(url, timeout=60) as reply:  # (the page as served: its modulepreload links)
                hints = reply.read().decode("utf-8").count('rel="modulepreload"')
            for index in range(args.runs):
                run = one_run(playwright, url, args.chromium, args.timeout, args.warm)
                runs.append(run)
                page = run["page_phase"]
                print(
                    f"{args.label or url} run {index + 1}: page and modules {run['page_and_modules_ms']} ms, "
                    f"controls ready {run['controls_ready_ms']} ms; {page['requests']} requests "
                    f"({page['module_requests']} modules, depth {page['module_depth']}) on "
                    f"{page['connections']} connections",
                    flush=True,
                )
    finally:
        if server is not None:
            server.shutdown()
    result = {
        "format": "jev-module-loading/1",
        "label": args.label,
        "url": url,
        "rtt_ms": args.rtt_ms,
        "warm": args.warm,
        "measured_connect_ms": round(measured, 1),
        "machine": {"system": platform.platform(), "python": platform.python_version()},
        "hints": hints,
        "median": {key: median(run[key] for run in runs) for key in ("page_and_modules_ms", "controls_ready_ms")},
        "runs": runs,
    }
    if args.out:
        args.out.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
