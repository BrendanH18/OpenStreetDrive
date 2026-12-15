# Module loading over a slow link, 14 December 2026

[Page and modules](../../../render-performance.md#timing-on-the-device) ·
[Connections and pages](../../../reference/server-api.md)

The first [Safari timings](../../webkit-mac-2026-12-14/README.md) spent 39–40 s on **Page and
modules**, loading the app through a port forward to Boat. The app has no build step, so the browser
fetches about 430 modules before any of its code runs. The local server closed the connection after
every reply, so each module paid for a new connection. The page also named only its first module, so
the browser found the rest one level of imports at a time.

Two changes went in: the server keeps its connections open (HTTP/1.1), and each page lists the
modules it loads as it starts in `modulepreload` hints ([`jev/preload.py`](../../../../jev/preload.py)).
The packaged demo carries the same hints.

## Result

At a 100 ms round trip, **Page and modules** fell from 15.7 s to 8.0 s and the controls were ready
8.2 s sooner. Keeping connections open did nearly all of it. The hints cut the import levels from six
to two, but saved only 0.17 s here. A second visit took as long as the first, before and after.

| Local server, 100 ms round trip | Before | Keep-alive | Keep-alive and hints |
| --- | ---: | ---: | ---: |
| Page and modules, median ms | 15,745 | 8,203 | 8,038 |
| · each run | 15,745 · 15,969 · 15,739 | 8,203 · 8,346 · 8,169 | 8,038 · 8,005 · 8,073 |
| Controls ready, median ms | 24,014 | 16,400 | 15,828 |
| · each run | 29,581 · 24,014 · 23,854 | 16,400 · 15,877 · 16,505 | 15,828 · 15,449 · 15,845 |
| Requests before the app starts | 439 | 439 | 439 |
| · of them modules | 432 | 432 | 432 |
| Connections | 439 | 6 | 6 |
| Import levels | 6 | 6 | 2 |
| Modules the page's hints named | 0 | 0 | 400 |

| Packaged demo, keep-alive static server | Before | With hints |
| --- | ---: | ---: |
| Page and modules, median ms | 8,095 | 7,952 |
| · each run | 8,252 · 8,095 · 8,084 | 7,952 · 7,949 · 7,973 |
| Controls ready, median ms | 15,197 | 14,382 |
| · each run | 15,546 · 15,197 · 14,726 | 14,257 · 14,382 · 14,423 |
| Connections | 6 | 6 |
| Import levels | 6 | 2 |

| Local server, second visit | Before | Keep-alive and hints |
| --- | ---: | ---: |
| Page and modules, median ms | 15,338 | 8,045 |
| · each run | 15,418 · 15,338 · 15,335 | 8,036 · 8,045 · 8,057 |
| Controls ready, median ms | 22,156 | 14,130 |
| · each run | 21,967 · 22,425 · 22,156 | 13,901 · 14,130 · 14,381 |
| Connections | 439 | 6 |
| Files the server answered with 304, unchanged | 438 of 439 | 438 of 439 |
| Bytes received | 0.4 MB | 0.4 MB |

## Why the hints saved so little

Chromium opens at most six connections to one host over HTTP/1.1. With 439 requests and a 100 ms
round trip, six connections need at least 439 ÷ 6 × 100 ms ≈ 7.3 s, and the runs took 8.0–8.3 s. Once
the browser has more than six modules waiting, the order it finds them in barely matters. The hints
remove the six-level wait at the start, but the queue hides most of it. They would matter more on a
link with a longer round trip or over HTTP/2, which sends all the requests at once on one connection.

Going below this floor needs fewer requests or more at once: HTTP/2 (browsers use it only over TLS,
which the local server does not have), a bundle (the app has no build step), or letting the browser
reuse modules without asking.

A second visit saves the bytes (0.4 MB instead of 8.0 MB) but not the time. The server marks static
files `no-cache`, so the browser asks about every one again, and each answer costs a round trip. To
skip the questions, each file's URL would have to change when the file does, so an edited file is
never served from the cache. An import map can give each module a versioned URL without a build step.
That is not part of this change.

With hints, the second import level is 32 feature renderers. `static/js/render/feature-views.js`
loads them through the feature registry as soon as it runs, so every start fetches them. The hints
follow static imports and top-level `import()` calls only, so they leave these out. Naming them would
need a rule for the registry, and with the queue already full it would save little here.

## How it was measured

- Machine: a Boat sandbox (4 vCPUs, AMD EPYC, Ubuntu, Python 3.12.3), so software rendering.
- Browser: Chrome Headless Shell 159.0.8154.6 from Playwright 1.65.3, SwiftShader, 1440 × 900. Each
  run started a new browser with an empty cache and no open connections.
- Link: `netem` delayed the server's port on the loopback interface by 50 ms each way. Opening a
  connection took 100.4–100.6 ms. Nothing limited the bandwidth.
- Page: `/?drive=manual&stats=1` on Kitsilano, the default map. The demo's query named Kitsilano.
- Times come from the app's [startup record](../../../render-performance.md#timing-on-the-device).
  Requests, connections (`connectionId`) and import levels come from the browser's DevTools protocol.
  A module's import level is one more than the module whose import asked for it, and a hinted module
  counts as level one. Counts cover requests that started before the app did.
- Before: the server and pages from `45d0f80f`. Keep-alive: `98562af3` with its hints turned off.
  Keep-alive and hints: `98562af3`. The demo before and after were built from the same two commits and
  served by a small keep-alive static server, as a static host would serve them.
- Second visit: after the first load, the browser went to a blank page, waited until the CPUs had
  been idle for three seconds, then opened the page again. The wait took 28–38 s, because software
  rendering was still finishing the first page's frames. A first attempt without it made the second
  visit two to five times slower, so those runs were discarded. The server closes idle connections
  after five seconds, so the second visit started with none open.
- Three runs of each, in the order of the tables. The first run of all spent 5.6 s longer building the
  scenery and starting the simulation than the two after it; its **Page and modules** time matched
  theirs.

[`scripts/measure_module_loading.py`](../../../../scripts/measure_module_loading.py) does all of this.

### Why the server turns Nagle's algorithm off

The server sends a reply's headers and then its body. With Nagle's algorithm on, a body smaller than a
full packet waits until the headers are acknowledged, and the browser may hold that acknowledgement
for 40 ms. A reply that closes its connection avoids the wait, because closing sends what is left at
once. A kept connection does not close, so keep-alive alone can cost more per reply than it saves.

The demo's static server first ran that way. Both demos took 18.1–18.4 s on **Page and modules**
([before](demo-before-nagle.json), [with hints](demo-after-nagle.json)), slower than the old local
server that closed every connection. With Nagle's algorithm off, they took 7.9–8.3 s. The app's
server turns it off too.

## Limits

- `netem` adds delay only. A real port forward also has limited bandwidth, sets up a channel for each
  connection and can lose packets. Expect the same direction, not the same seconds.
- Only Chromium was measured. Safari needs a repeat on the Mac through the same port forward.
- Software rendering makes the phases after **Page and modules** slower than on a real GPU and noisier
  from run to run.
- Three runs give no confidence interval. The runs of each configuration fell within 0.25 s of
  each other for **Page and modules**.

## Files

| Configuration | Runs |
| --- | --- |
| Local server before | [before.json](before.json) |
| Keep-alive only | [keep-alive.json](keep-alive.json) |
| Keep-alive and hints | [keep-alive-preload.json](keep-alive-preload.json) |
| Demo before | [demo-before.json](demo-before.json) |
| Demo with hints | [demo-after.json](demo-after.json) |
| Demos with Nagle's algorithm on | [before](demo-before-nagle.json) · [with hints](demo-after-nagle.json) |
| Second visit before | [warm-before.json](warm-before.json) |
| Second visit, keep-alive and hints | [warm-keep-alive-preload.json](warm-keep-alive-preload.json) |
