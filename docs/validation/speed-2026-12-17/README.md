# A faster simulation step, and benchmark runs on every core, 17 December 2026

[Drive workers](../../reference/benchmarks.md#drive-workers) ·
[Joined modules](../../reference/development.md#joined-modules) ·
[Quicker start](../quicker-start-2026-12-17/README.md) ·
[Faster starts and steadier frames](../steady-frames-2026-12-14/README.md)

The request was to make the app 50 times faster. A drive already holds 56 to 60 frames a second
in Safari on an M5 against a display that shows 60, so its frame rate has no such room. The
waiting is elsewhere: loading the page, building the scene, stepping the simulation, and driving
a benchmark's routes one after another. [Quicker start](../quicker-start-2026-12-17/README.md)
took the first two the same day. This record takes the other two. Nothing here reaches 50 times.
The largest gain is 11 times, for a benchmark suite on 16 cores.

| What | Before | After | Times faster |
| --- | ---: | ---: | ---: |
| One simulation step, Rules among 40 cars | 6.2 ms | 3.7 ms | 1.7 |
| `/bench`, 12 city routes, 16 cores | 425.5 s | 39.2 s | 10.9 |
| `/arena`, every challenge with both offline drivers, 16 cores | 94.5 s | 13.3 s | 7.1 |

No drive or benchmark result that was compared differs from the commit before (`718a5a01`).
Every time comes from Playwright 1.65.3's headless browsers or Node 22.23.2 in a Boat sandbox with
AMD EPYC cores. A sandbox's speed moves with its host: the same 3,000 steps took 8 to 22 s in ten
runs back to back, and the step above took 2.9 ms and 1.6 ms on a quieter host. Each comparison
below was therefore made within one session, with the two trees taking turns where a run is short
enough. The table has the first round of each against `718a5a01`; the other rounds are below.

Much of the measuring was done against `385ed4f7`, the commit before `718a5a01`. The two have the
same simulation, benchmark and arena code: `718a5a01` changed how a page loads and what it draws,
and no file under `static/js/sim`, `map`, `brain`, `bench` or `lab`. The tables say which commit
each run was against.

## Simulation step

Stepping the world is what a benchmark, an arena run and a replay spend their time on, and it is
part of every frame of a drive. One drive of each of five Kitsilano routes (two bare, three city;
suite seed 1, Rules, 40 traffic cars, dry; 42,901 steps) under Node on 4 vCPUs, the two trees
taking turns:

| Against | Round | Before | After | A step before | A step after | Times faster |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `718a5a01` | 1 | 265.9 s | 157.7 s | 6.20 ms | 3.68 ms | 1.7 |
| `718a5a01` | 2 | 282.4 s | 173.5 s | 6.58 ms | 4.05 ms | 1.6 |
| `718a5a01` | 3 | 294.3 s | 160.6 s | 6.86 ms | 3.74 ms | 1.8 |
| `385ed4f7` | 1 | 124.9 s | 69.6 s | 2.91 ms | 1.62 ms | 1.8 |

The session against `718a5a01` met a host about twice as slow as the earlier one. The ratio is what
carries from one host to another.

- **Where a point is along a path.** Traffic, cyclists, sensing and the audit all ask this many
  times a step, and each answer walked the path's every segment. A path now keeps an index of its
  segments ([`map/polyline-index.js`](../../../static/js/map/polyline-index.js)) and looks only at
  those that can hold the answer. The answer is the plain search's own, to the last bit:
  `scripts/test_polyline_index.mjs` compares 36,000 projections onto 6,000 seeded lines.
- **What is parked beside a path.** Each driver measured the parked cars along its path every
  step. They are now measured once for a path and again only when a parked car comes, goes or
  moves ([`sim/parked-beside.js`](../../../static/js/sim/parked-beside.js)).
- **One look at the scene a step.** What every driver needs to know about the others is gathered
  once a step instead of once a driver.
- **Less garbage.** A step of the city drive made 5.5 MB of short-lived objects before and makes
  2.6 MB now (a sampled allocation profile of `s1-1` and `s1-3`, 14,845 steps, against
  `385ed4f7`). Collections during the step were most of the longest stalls [left on 14
  December](../steady-frames-2026-12-14/README.md#still-open). V8 boxes many of the step's
  numbers, which JavaScriptCore does not, so this part helps Chrome and Node more than Safari.

The simulation's results did not move. A digest of every vehicle's state at every step is the
same before and after on 49 drives: the five above, and 44 across the twelve maps in dry weather,
rain, fog and snow, by day and night, with Rules and the cautious starter, on the bare and city
presets (663,000 steps in all). That comparison was made against `385ed4f7` and again against
`718a5a01`. The six Kitsilano reference legs compared with the newest committed runs
(`bench_node.mjs --jobs 8 --baseline newest --check baseline`):

| Leg | Committed run | Routes identical |
| --- | --- | ---: |
| bare, dry | `20261207-104613-rules` | 12 of 12 |
| city, dry | `20261207-105434-rules` | 12 of 12 |
| city, fog | `20261207-105514-rules` | 12 of 12 |
| city, rain | `20261207-105712-rules` | 12 of 12 |
| city, snow | `20261207-111033-rules` | 11 of 12 |
| city with parking, dry | `20261207-105516-rules` | 12 of 12 |

The snow leg's `s1-4` takes 745.2 s where the committed run has 748.1 s. `718a5a01` gives the same
745.2 s, and differs from the committed run in the same route: it moved on `main` after the
7 December reference was saved, not here.

The committed model recording replays to the same drive (`scripts/test_model_recording.mjs`), and
the Jev request fixtures are unchanged (`scripts/build_jev_fixtures.mjs --check`).

A process does not slow down as it drives. One thread drove the twelve city routes in order while
a new thread drove each route beside it at the same moment: the first thread took 730 s for
routes 2 to 12 and the new threads 755 s. A one-at-a-time run that showed its last routes twice as
slow as its first had met a slower host.

## Benchmark and arena runs

`/bench` and `/arena` drove one route at a time on the page's own thread. They now hand offline
drives to [drive workers](../../reference/benchmarks.md#drive-workers): one for each core, at most
twelve, each with a simulation of its own. The page reads the results in the suite's order, and
they are the results it would have computed: in every run below, each route's result is the same
as in the one-at-a-time run but for its wall-clock time. A model driver's drives stay on the
page, because its calls are paced and paid for.

`/bench` in headless Chromium, twelve Kitsilano city routes, Rules, 40 traffic cars, dry, suite
seed 1, on a 16-vCPU sandbox. The commit before's page drives one route at a time and this
tree's uses twelve workers, the two pages taking turns:

| Against | Round | Commit before | This tree | Times faster |
| --- | ---: | ---: | ---: | ---: |
| `718a5a01` | 1 | 425.5 s | 39.2 s | 10.9 |
| `718a5a01` | 2 | 429.7 s | 40.9 s | 10.5 |
| `718a5a01` | 3 | 418.0 s | 38.9 s | 10.7 |
| `385ed4f7` | 1 | 457.8 s | 81.9 s | 5.6 |
| `385ed4f7` | 2 | 535.9 s | 228.2 s | 2.3 |
| `385ed4f7` | 3 | 757.4 s | 105.4 s | 7.2 |
| `385ed4f7` | 4 | 815.1 s | 84.2 s | 9.7 |

The two sessions ran on different sandboxes, and the earlier one's host was the busier: its rounds
moved by a factor of 2.8 on this tree's side, where the later session's three agree within 6%.
Its third round is the tree as handed over, an hour after the first two. In that session the
twelve workers' drives took 306 s, 320 s and 304 s between them against 425 s, 429 s and 417 s one
at a time: a drive is slower beside eleven others, and the faster step covers that and more.

How the time falls with the number of workers, on this tree alone (measured before `718a5a01`):

| Sandbox | Drives at once | Wall time | Times faster |
| --- | ---: | ---: | ---: |
| 4 vCPUs | 1 | 238.8 s | |
| 4 vCPUs | 2 | 131.3 s | 1.8 |
| 4 vCPUs | 3 | 100.5 s, 104.6 s | 2.3 |
| 4 vCPUs | 4 | 96.7 s, 100.5 s | 2.4 |
| 16 vCPUs | 1 | 316.0 s, 298.0 s, 305.7 s | |
| 16 vCPUs | 12 | 90.4 s, 112.1 s, 69.4 s | 3.5, 2.7, 4.4 |

`/arena`'s default evaluation drives every challenge with Rules and with the cautious starter: 120
attempts on 11 maps. The same sandbox and turns:

| Against | Round | Commit before | This tree | Times faster |
| --- | ---: | ---: | ---: | ---: |
| `718a5a01` | 1 | 94.5 s | 13.3 s | 7.1 |
| `718a5a01` | 2 | 95.2 s | 13.8 s | 6.9 |
| `718a5a01` | 3 | 92.7 s | 13.6 s | 6.8 |
| `385ed4f7` | 1 | 163.8 s | 37.3 s | 4.4 |

Each page asked the server for each of the 11 maps once, and all 120 results are the same on both.

The other engines, with four city routes and the arena's evaluation on this tree alone. WebKit
reports 8 cores on the 16-vCPU sandbox, so its arena run has 8 workers:

| Browser | Four routes, one at a time | On four workers | Arena |
| --- | ---: | ---: | ---: |
| Chromium | 64.3 s | 33.1 s | 13.4 s on 12 workers |
| WebKit 27.2 | 113.5 s | 53.2 s | 26.1 s on 8 workers |
| Firefox 159 | 91.4 s | 47.2 s | 19.0 s on 12 workers |

In the built demo, served under `/OpenStreetDrive/` as GitHub Pages serves it, Chromium drives
the four routes in 55.2 s one at a time and 20.8 s on four workers, and the arena's evaluation in
13.4 s on twelve.

### Where a worker's code comes from

A worker has no import map, so it cannot follow the page's to the
[joined script](../../reference/development.md#joined-modules). The page starts each worker from
the address its own map gives the worker's module (`import.meta.resolve`): two lines that run the
copy in the joined script. `jev/bundle.py` now reads `import.meta.resolve("./x.js")` and puts the
module it names in the script.

The browser should then take the script from its cache, where the page's load left it. At first
it did not. The server's reply for the joined script said `Vary: Accept-Encoding, Sec-Fetch-Dest`,
a browser asks for a worker's imports as a `worker` and for a page's as a `script`, and it keeps
one copy for an address: the first worker downloaded the script again, and its copy replaced the
page's. The reply now varies by `Accept-Encoding` alone. What the server is asked for, counted in
its own log, while `/bench`, `/arena` and `/bench` again each load and start workers (fifteen
workers in all):

| Browser | The joined script | The worker's two lines |
| --- | --- | --- |
| Chromium | once, for the first page | once |
| Firefox 159 | once, for the first page | once |
| WebKit 27.2 | once for the pages, and again for every worker | once |

How long workers take to be ready after the page starts them, the first after a page load and
then twelve at once, with no delay and with a 260 ms round trip to the server:

| Browser | Round trip | First worker | Twelve at once |
| --- | ---: | ---: | ---: |
| Chromium | 0 ms | 133 ms | 250 to 384 ms |
| Chromium | 260 ms | 394 ms | 360 to 430 ms |
| Chromium, the reply varying by `Sec-Fetch-Dest` as before | 260 ms | 5,077 ms | 253 to 405 ms |
| Firefox 159 | 0 ms | 261 ms | 1,182 to 1,486 ms |
| Firefox 159 | 260 ms | 518 ms | 762 to 1,137 ms |
| WebKit 27.2 | 0 ms | 167 ms | 475 to 577 ms |

With `?modules=1` a worker loads 237 separate files. In Chromium one worker is then ready after
116 ms and twelve after 347 to 1,112 ms with no delay, and one after 11.0 s over the 260 ms link.

### Under Node

`scripts/bench_node.mjs --jobs N` uses the same pool on worker threads, where it started a
process for each route before. Twelve city routes on 16 vCPUs, one session (against `385ed4f7`),
every run's results the same as the one-at-a-time run's:

| Run | Wall time | Processor time | Peak memory |
| --- | ---: | ---: | ---: |
| One at a time | 803 s | 852 s | 0.47 GB |
| 4 threads | 175 s | 789 s | 1.3 GB |
| 8 threads | 113 s | 937 s | 2.0 GB |
| 12 threads | 123 s | 1,280 s | 2.4 GB |
| 16 threads | 134 s | 1,405 s | 2.3 GB |
| 4 processes, as before | 177 s | 878 s | 0.46 GB each |
| 8 processes, as before | 135 s | 1,090 s | 0.46 GB each |
| 12 processes, as before | 122 s | 1,058 s | 0.44 GB each |

Threads are no faster than the processes were. They start one Node and share its code, where
each process loaded the simulation and the map for a single route, and they use less memory
between them: 2.0 GB for eight threads against 3.7 GB for eight processes. The gain over one at a
time is the cores', either way.

Two things hold a suite back from the number of cores. Its wall time cannot fall below its
longest route (99 to 132 s in these runs). And the drives share the machine's memory: on this
sandbox a loop that only computes takes the same time alone and sixteen at once (5.4 s against
5.5 s), one that only allocates takes 1.2 times as long (1.75 s against 2.15 s), and a drive takes
about 1.5 times as long eight at once and 3 times as long sixteen at once. Eight threads were the
fastest here. A machine with faster memory should gain more from its cores; that is not measured.

## Checks

Targeted checks in Boat sandboxes, on the tree as handed over. CI runs the full suite.

- **Lint and repository rules.** Biome, Ruff (check and format), `scripts/check_repo.mjs` (58
  rules), `scripts/import_graph.mjs --check` (1,020 modules, and the workers' modules keep to the
  headless layer) and `scripts/script_index.mjs --check`.
- **Node.** The 380 `scripts/test_*.mjs` checks that the changed files reach
  (`scripts/node_checks.mjs --affected`), among them the new `test_drive_pool.mjs` and
  `test_polyline_index.mjs`, and `build_jev_fixtures.mjs --check`.
- **Python.** `test_bundle.py`, `test_build_demo.py`, `test_demo_artifact.py`,
  `test_k3_leaderboard_demo_build.py`, `test_module_preload.py`, `test_server.py`,
  `test_k2_python_http.py`, `test_keep_alive.py` and `test_doc_links.py`.
- **Chromium.** `scripts/test_arena_browser.py`, which now also checks that workers started from
  the joined script drove the attempts, `test_k2_bench_results_browser.py`,
  `test_500_lab_arena_browser.py` and `test_browser_pages.py --group demo`.
- **Baseline comparison.** The six reference legs above.

Not run: WebKit `/bench` baselines and `scripts/shot.swift` screenshots, which need the Mac, and
the live Jev verification, which no change here calls for.

## Left out

This work first packed each page's modules into four scripts and built the scene's textures and
geometry faster. `718a5a01` landed the same day with the joined script and its own faster
textures and geometry, so those parts were dropped for it, and the drive workers were moved onto
the joined script. Their measurements are not in this record.

## Still open

- **Safari.** Every figure above is from Playwright's browsers or Node, on Boat. A `/bench` run
  with workers has not been timed in Safari on the Mac.
- **WebKit asks for the joined script again for every worker.** Playwright's WebKit does, on the
  local server: its pages take the script from the cache and its workers do not. If Safari does
  the same, a worker on a slow link waits for a download the page has already made. Count the
  requests in Safari before changing how a worker gets its code.
- **Frame rate.** No change here was aimed at the frame rate of a drive. The step's share of a
  frame is smaller and it leaves half the garbage, which the next ten-minute Safari run can show
  or rule out.
- **Memory decides how many drives fit.** The pool starts at most twelve workers, and fewer on a
  phone or a device that reports little memory. Those limits are estimates, not measurements on a
  phone.
- **Every worker parses the joined script.** It runs only the modules a drive needs, but each
  worker reads all 6.3 MB of it (1.6 MB as sent). Twelve workers are ready in 0.4 s in Chromium
  and 1.5 s in Firefox on the sandbox; a phone has not been measured.
- **The city snow reference is stale.** `s1-4` of the committed snow run no longer matches `main`
  (above). Saving a new reference run is a change of its own.
