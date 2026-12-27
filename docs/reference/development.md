# Development

Run these through [Boat checks](#boat-checks) (`scripts/boat-check.sh -- CMD`), not on the owner's
computers. CI runs the whole suite on every pushed commit and is the full check, so a change needs
only the checks that cover it.

| What changed | Targeted check |
|---|---|
| Any JavaScript | `npm run lint`, and the Node checks it reaches: `node scripts/node_checks.mjs --since main` |
| One area of the simulation or brain | its `scripts/test_*.mjs` files, a few at a time: `node scripts/node_checks.mjs --jobs 4 FILE...` |
| Any Python | `uv run --locked ruff check && uv run --locked ruff format --check`, and its `tests/test_*.py` file |
| Sensing, candidates or Jev wording | `node --experimental-default-type=module scripts/build_jev_fixtures.mjs --check` and `uv run scripts/verify_jev.py --offline` |
| Docs | `uv run --locked python -m unittest discover -s tests -p "test_doc_links.py"` and `node scripts/check_repo.mjs` |
| Imports, a moved or renamed module | `node scripts/import_graph.mjs --check` |
| How pages load their modules (`jev/bundle.py`, `jev/preload.py`) | `tests/test_bundle.py`, `tests/test_module_preload.py` and `tests/test_demo_artifact.py` |
| Physics, traffic, planner or router | the seeded benchmark against the committed baseline ([before-and-after runs](benchmarks.md#before-and-after-runs)) |

```sh
uv run python -m unittest discover -s tests                   # every offline Python test
uv run python -m unittest discover -s tests -p "test_routing.py"   # one file
node scripts/node_checks.mjs                                  # every scripts/test_*.mjs in parallel
node scripts/node_checks.mjs --list --since main              # the Node checks this branch's changes reach
node --experimental-default-type=module scripts/test_replay.mjs    # one Node check on its own
node scripts/import_graph.mjs --check                         # imports resolve; the headless layer is clean
node scripts/check_repo.mjs                                   # the repository rules below
node --experimental-default-type=module scripts/build_jev_fixtures.mjs --check
uv run scripts/verify_jev.py --offline
uv run scripts/verify_jev.py --budget-check   # saved requests over the instruction, token or state limits
uv run scripts/verify_jev.py --summary        # how many requests, of what kinds and sizes
```

`tests/test_*.py` files must be named with lowercase letters, digits and underscores only: `unittest
discover` silently skips a name it cannot import (a hyphen, say), so a misnamed file never runs.
Use `discover -s tests`, which makes the tests' top-level `helpers` import work; `tests/helpers.py`
puts the repository root on `sys.path` and exports it as `ROOT`. Node checks are
`scripts/test_*.mjs`, run with Node 22 (Node 24 rejects `--experimental-default-type`); one that
builds an `Autopilot` or loads `bench/runner.js` ends with `process.exit(0)` after its checks.

## Browser checks

Start the local server before running `sfw uv run --locked --with playwright==1.65.3 python scripts/test_browser_pages.py`.
CI runs each default group in its own job. Use `--group` and the name in the first column to
reproduce one job. Without an option the script runs all seven groups in the same order.

| Group | What it checks | Original selection |
|---|---|---|
| `simulation` | `/tests`, explorer routes, [viewer check](graphics.md#viewer-check) on desktop and phone, published replays | `pages` |
| `renderer` | Live renderer, graphics transitions, garage and its turntable, HUD layout, Low's triangle budget on two recorded streets | `pages` |
| `driving` | The title screen before the street, the loading page, a page that never starts, Drive Lab, timing and checking a device | `ui` |
| `controls` | School bus visibility, crossing replay, the HUD's views and panels, keyboard and pointer controls, startup recovery | `ui` |
| `photos` | Downloaded images, sharing, clipboard and gallery | `ui` |
| `finishes` | Pothole season and Squeeze in finishes, resuming a failed drive, library progress, incident comparisons and road test reports | `practice` and the finishes from `parking` |
| `recovery` | Debrief replay, simulation errors and restart | `parking` |

The finish and Drive Lab fixtures advance the simulation by hand. They install `MANUAL_FRAMES`
before navigation so a reload cannot queue software WebGL draws before the test takes control.
The renderer, photos and error recovery still exercise real draws. The arena cancellation check
holds the Kitsilano and Toronto map requests until the user stops the evaluation. It releases both
requests and checks that the exported run keeps its plan with no attempts recorded.

Install the browser once with
`sfw uv run --locked --with playwright==1.65.3 python -m playwright install chromium`, or pass `--chromium /path/to/chromium`
to use an existing browser. Use `--url http://localhost:PORT` for a different application port.
The Arena check (`scripts/test_arena_browser.py`) takes the full page URL including `/arena`.
`scripts/test_k2_bench_results_browser.py` drives two rainy routes on `/bench` on the page, in
workers with joined and separate modules, and with worker startup denied. It checks that the
results agree apart from clock readings, that fallback is reported and that the map loads once.
`scripts/test_drive_change_browser.py` opens drives on a street already open and compares them with pages of
their own; `--only same_drive nothing_kept` runs the parts named.

The main browser check's `--group demo` needs no server. It builds the
static demo with `scripts/build_demo.py`, serves it under `/OpenStreetDrive/` as GitHub Pages does and
checks [Phase 8's exit](../../ROADMAP.md#phase-8-you-against-the-models) there. It drives a challenge
by hand from Drive Lab, checks that an older map pack cannot supply a comparison, uses a matching
historical report to check the Rules, Jev and Claude Haiku rows, and plays every gallery replay.
Any page error, failed request or request outside the demo fails the check. CI runs it in the
browser job ([record](../validation/phase-8-exit-2026-12-10.md)). The matrix commands below check Low, High and Ultra
in dry weather, rain, fog and snow on Boat.

- `scripts/test_browser_pages.py --group render-matrix` runs renderer assertions.
- `scripts/test_browser_pages.py --group ui-matrix` runs the live HUD and driving controls.
- `scripts/test_500_input-a11y_browser.py --matrix` runs the input and accessibility suite.

The matrix checks verify the effective quality and weather and fail on WebGL errors. The UI and
accessibility matrices draw one real frame per page and keep the input and HUD loops running.
The renderer matrix checks repeated draws and quality transitions.
Use `--case high:rain` to rerun one case and `--record FILE` to save per-case results.
Render cost is measured with `scripts/render_compare.sh` and
`scripts/render_profile.py` ([rendering performance](../render-performance.md#measuring)); run both
on Boat. `scripts/test_shader_precompile_browser.py`, which CI runs, fails when the first two frames
of a drive link a shader program the startup precompile left out
([what it covers](../validation/steady-frames-2026-12-14/shader-precompile/README.md)) or cause a WebGL
error or console message, when the driver's seat wasn't made ready ahead of time, or when a mirror goes
over [its triangle budget](../render-performance.md#the-drivers-mirrors-2026-12-22). `--cases high:rain`
lists the programs for any case, `--changes` adds what a later camera, weather, time or quality
change links, and `--timing 3` times startup three times per case.
`scripts/startup_times.py` times a whole opening, from the click, on two or more commits in turns
([what it says](../render-performance.md#from-the-click-to-the-first-picture-2026-12-21)).
`scripts/page_memory.py` measures the memory the page holds then and after a drive
([what it keeps](../render-performance.md#what-the-page-keeps)).
On every pull request CI runs the default browser suites and the shader check, split across
`--check-group dry` and `--check-group wet`. Between them its eight cases draw every quality and every
weather. The live HUD and control assertions give the same answers in any weather, so CI runs them once
and leaves `ui-matrix` to Boat. Those checks run with 3D drawing stopped. The live garage check draws one
real frame of the newly chosen car, and the turntable check draws the street before and after a visit.
Use [Boat checks](#boat-checks) for targeted checks and the full matrices.

### Node checks without memory blow-ups

A failing `assert` on a World, Route, MapData or vehicle makes Node print the whole object graph,
which has used 70 to 200 GB. Assert on ids, counts and booleans, or import
`scripts/safe_assert.mjs` in place of `node:assert/strict`:

```js
import assert, { same } from "./safe_assert.mjs";
assert.equal(world.t, 3); // as node:assert/strict
assert.equal(world, other); // TypeError before comparing: a World
same(world.laneClosures.world, world); // identity, reported by class name and id alone
```

Its comparisons (`equal`, `deepEqual`, `notEqual` and the rest) refuse a value whose class is a
simulation class, or that reaches more than 2,000 objects, before Node can print it; everything
else is `node:assert/strict`. `node scripts/check_repo.mjs --rule sim-asserts` finds comparisons
on a bare World, route or context World in the checks that still use `node:assert`.

### Writing a Node check

A Node check is a plain script, `scripts/test_<topic>.mjs`, that exits 0 when every assertion
holds; CI's shards find it by that name, so it needs no registration.

- Start with a comment that says what it checks and how to run it
  (`// node --experimental-default-type=module scripts/test_<topic>.mjs`).
- Load the simulation with `await import("../static/js/...")` after setting
  `globalThis.document = { querySelector: () => null }` when a module reads the DOM's CSRF token,
  and load map packs from `data/maps/` with the current `PACK_VERSION` in the name
  (`node scripts/check_repo.mjs --rule pack-filenames` finds a stale one).
- Listen on no port, read no wall-clock time and write only under `os.tmpdir()`: checks run in
  parallel with each other, in CI and in `node scripts/node_checks.mjs`, and `--repeat N` finds
  one that does not.
- End with `process.exit(0)` after the assertions when it builds an `Autopilot` or reaches
  `bench/runner.js`, whose `MessageChannel` keeps Node alive (`--rule node-check-exit`).
- Keep it under a minute and add its CPU seconds to `scripts/ci_test_times.json` (`cpu_s` in a
  `--json` report; the run summary lists a passing check missing from the table); split a slower one rather than raise CI's limit.

## Boat checks

Agents run these checks in a [Boat](https://boat.dev) sandbox, not on the owner's computers.
`scripts/boat-check.sh` needs the signed-in `boat` CLI, `jq`, git, tar and perl.

```sh
scripts/boat-check.sh            # lint, Python tests, offline Jev requests, fixture check
scripts/boat-check.sh --full     # also every scripts/test_*.mjs, in parallel, 360 s each as in CI
scripts/boat-check.sh -- uv run --locked python -m unittest discover -s tests -k test_route_never_backs_up
scripts/boat-check.sh --save     # rebuild the warm snapshot jev-fsd-warm from origin's default branch
scripts/boat-check.sh --status   # this worktree's sandbox
scripts/boat-check.sh --done     # delete it when the work ends (--stop keeps it)
```

Owner decision (2026-11-22): CI is the gate and runs the full suite once, on the pushed commit.
Agents don't run the full suite (the plain check or `--full`) before handing work back. While
working they run targeted checks with `-- CMD`: the tests that cover the code they changed, such
as one `scripts/test_*.mjs` file, a few through `node scripts/node_checks.mjs --jobs 4 FILE...` or
one Python file (`uv run --locked python -m unittest discover -s tests -p "test_routing.py"`), and
lint for the languages they touched (`ruff check` and `ruff format --check`, or `npm run lint`).
CI runs the full suite on every pushed commit; a failed CI job is reproduced on Boat with the
script and fixed. The plain check and `--full` are for reproducing a CI failure, for heavy
checks that must not run on the Pi or the Mac, and for checks CI doesn't run. Everything the
script's plain and `--full` runs do is in CI (`lint.yml`, and `demo.yml`'s Python and Node jobs).
CI reports differences from the committed baseline. A local baseline comparison, WebKit checks
and live Jev verification stay required before hand-off when a change calls
for them ([Checking work](../../AGENTS.md#checking-work)). The hand-off report names the targeted
checks that ran and says that CI runs the full check.

The account's daily sandbox starts (840 on the $100 plan) are shared by every project, and each
create or resume uses one, so the script keeps one long-lived sandbox per worktree. The first
check creates it from the saved snapshot `jev-fsd-warm` (`JEV_BOAT_SNAPSHOT`), or bare when
there is none, with `--no-env`, so no GitHub token, agent logins or model keys go in and no check
can spend credits. Creates and resumes pass `--fail-fast`: when Boat has
no machine ready, nothing starts and no start is counted, and the script tries again every 10
seconds for about a minute. The sandbox id is kept in the worktree's git directory, and later checks
reuse that sandbox. Agents sharing a worktree each set their own `JEV_BOAT_SLOT`; one sandbox
is never shared between agents.

Each check makes the clone at `/home/user/jev_fsd` match the working tree exactly: tracked and
untracked, non-ignored files, as `boat push` takes them, so deleted files go and ignored ones
such as `.env` never leave the computer. Git's index there lists exactly those files, so
`git ls-files` (which `tests/test_results.py` relies on) matches the computer the script ran on.
Only what differs from the sandbox checkout is sent. The script indexes the working tree in a private
index in the worktree's git directory, a fresh copy of its own index each time (its stat data keeps this to a
few milliseconds, and the real index is untouched), and its git tree names the exact contents. When this
sandbox got tree T last time (`pushed-<slot>` beside the sandbox id), the files that differ
from T go as a gzipped tarball with the list of changed and deleted paths: inside `boat exec`'s
arguments up to 72 KB, or pushed when bigger. In the sandbox, the clone's index is the tree last
synced. Files earlier checks left (`git clean -x`, which keeps the top-level `node_modules` and `.venv`) and
their edits to tracked files are undone first, then `git write-tree` must give T before the
change is applied and the new tree after. On the first check, the script reads the warm clone's
index tree and uses it as the base when the same tree is available locally. A checkout without a
known base gets every file, as `git archive` of the tree itself (everything but `.git`, `node_modules`
and `.venv` is replaced and the index rebuilt); a mismatch found in the sandbox exits 75 and leaves a marker, and the script then
sends every file and runs again. A full send that still does not give the tree (an
`export-ignore` attribute, or `core.autocrlf` on the sending computer) stops before any check.
Index entries marked assume-unchanged or skip-worktree are cleared on both sides first. Measured 2026-11-21 on `default` from a Raspberry Pi 5:

| Push | Before (`boat push` of the tree) | After |
|---|---|---|
| First check in a sandbox | 22 s | 8 s (25 MB tarball; 2 s of it to pack) |
| One-line edit | 8 s | none: the whole `-- true` run took 2 s |
| 300 KB of changes | 8 s | 3 s |

Inside Boat, the script selects the bundled Node 22 from the current path
or nvm. If neither has Node 22, it stops before downloading anything.
The script bootstraps Socket Firewall with `npm install -g sfw` if needed.
If uv is missing, it installs the wheel with `sfw python3 -m pip` under
`~/.local`. It runs `sfw npm ci` when Biome is missing or the lock file
changed, then `sfw uv sync --locked`. A failed install stops the check.
The built-in checks use that environment without syncing it again.
Prefix any package downloads in a custom command with `sfw` as well.
The command runs with `boat exec --timeout 0`. Copy results such as
`data/runs/` back before the next check replaces them.

Owner decision (2026-11-22, replacing the 15 idle minutes of 2026-11-21): every size stops as
soon as its check ends, whatever happened to the check. A stopped sandbox bills nothing, and
Boat keeps its machine for 10 minutes after it reads `stopped`, unbilled. A plain resume in
that time, or while the sandbox is still `stopping`, usually takes that machine back with no
restore, and Boat [doesn't count it as a start](https://docs.boat.dev/limits.md), so idling to
save a start only spends plan hours. Boat can release the machine early; a resume after that
restores the snapshot on a new machine and counts as a start. The script resumes a `stopping` sandbox straight away; when Boat
can't take the machine back mid-stop (`sandbox_stopping`), it waits up to two minutes for
`stopped` and resumes then. A resume at a new size always starts a new machine, so it waits for
`stopped` first and uses a start. `JEV_BOAT_IDLE` (seconds) leaves the auto-stop that far ahead
instead of stopping.

Boat's auto-stop is a deadline, not an idle timer. While a check runs, the script keeps it 30
minutes ahead, renewed every 10 minutes from the moment the sandbox is running (through the push,
the run and any resync) so a long check is never cut off. The renewal loop
checks that the script is still alive before each renewal, so a run killed outright (no exit
trap) leaves a sandbox that stops itself within 30 minutes. The exit trap is armed before the
create or resume, so an interrupted run still stops the sandbox; a sandbox this run was creating
and hadn't recorded yet is deleted instead, its id taken from the create's output. Starts only
happen on a create or on a resume that can't take the kept machine back; a check against a
running sandbox uses none. A resume that finds no machine ready can leave Boat finishing it for
a while, so the script also retries "resume already in progress". When no starts are left, the
script stops with exit code 3 and the message from Boat.

Measured 2026-11-22 from a Raspberry Pi 5 (`default`): the first plain check created the sandbox
(69 s in all) and left it `stopping`, then `stopped` 9 s later. Checks sent 7 and 30 seconds
after it read `stopped`, and one sent while it was still `stopping`, each resumed it (2 s where
timed), and the account's daily start count (`boat limits --json`, `.starts.day.used`) didn't
change. A run
killed with `SIGKILL` (with the renewal shortened to 5 s for the test) lost its renewal loop
within 8 s, and its sandbox stopped at the auto-stop deadline. A `SIGTERM` during a create
deleted the new sandbox, and one during `--save` deleted the build sandbox.

### Environment variables

| Variable | Default | Effect |
|---|---|---|
| `JEV_BOAT_SLOT` | `main` | The sandbox slot: agents sharing a worktree each set their own |
| `JEV_BOAT_TYPE` | `xlarge` for `--full`, `default` otherwise | The machine size for every mode (`small`, `default`, `large`, `xlarge`) |
| `JEV_BOAT_JOBS` | one per vCPU | `--full`'s parallel Node checks (1 to 99) |
| `JEV_BOAT_IDLE` | `0` | Seconds of auto-stop left when a check ends; 0 stops the sandbox at once |
| `JEV_BOAT_SNAPSHOT` | `jev-fsd-warm` | The snapshot a new sandbox starts from, and the one `--save` writes |
| `JEV_BOAT_CLONE_URL` | the GitHub repository | Where a bare sandbox and `--save` clone the repository from |

When a check stops early: exit 2 is a usage or lock problem (the message names the lock to
remove when a run that ended left it behind), exit 3 means the account has no sandbox starts
left today (tell the owner rather than retrying), and any other code is the command's own.

### Sizes and parallel checks

Owner decision (2026-11-21): `--full` runs on `xlarge` (16 vCPUs, 32 GB) with one Node check per
vCPU, and the plain check and `-- CMD` run on `default` (4 vCPUs, 8 GB). The size is chosen per
run (`JEV_BOAT_TYPE` overrides it for every mode): a sandbox of the other size is stopped and
resumed at this run's size, which uses one start. Every size stops as soon as its check ends
(above).

`--full` runs the lint, offline Jev requests and fixture check first, then the Python tests
alongside `scripts/node_checks.mjs`: a pool of `JEV_BOAT_JOBS` workers (default `nproc`) that
takes the `scripts/test_*.mjs` files longest first by `scripts/ci_test_times.json`, runs each in
its own Node process with CI's 360 s limit (killing its process group on a timeout), prints a
line per file and the output of each failing one, and ends with a summary and the failed files.
It exits 1 when any file fails. `scripts/test_node_checks.mjs` checks it.

The runner lets the current checks finish before it starts either `test_back_yard_slices.mjs` or
`test_lawn.mjs`. Each measures the time spent on individual rendering steps and runs alone in
the Node pool. The queue then resumes in the selected order.

In the original sizing experiments all files passed together in all twelve parallel runs (those
below and three to six runs at each size), as they did in the sequential run.
Running together slowed each file by a factor of 1.3 to 2.2. A pure CPU loop scaled to 16 jobs,
pointing to memory and cache contention. Boat places a size on different hardware from run to
run; on an AMD EPYC 8224P host an `xlarge` core ran the checks at half the speed of the others,
and on an EPYC 4585PX host sixteen checks at once ran each four to five times slower than alone.

`scripts/test_drive_lab.mjs` was the critical path (96 s alone, up to 235 s in a full pool), so
its arena drives (every challenge with Rules and the cautious agent) now run on four worker
threads (`scripts/drive_lab_arena.mjs`): 102 s down to 32 s alone, with the same drives (every
result field but the wall-clock `wall_ms` and `report.started_at`). The Python tests went from
72 s to 25 s once `scripts/build_results.py` cached what it reads from the model recordings
(`tests/test_results.py` builds the results many times).

Measured 2026-11-21 with no other load; cost from `boat usage` for the run's window:

| Run | Size (CPU) | Whole run | Node checks | Cost |
|---|---|---|---|---|
| Plain, before | `default` (Ryzen 9 9950X) | 105 s (25 s push, 72 s Python) | — | — |
| Plain, after | `default` (Ryzen 7 9700X) | 54 s reusing, 93 s with a resume (25 s Python) | — | — |
| `--full`, one at a time | `default` (Ryzen 9 9950X) | 743 s | about 650 s | — |
| `--full`, before the drive lab split | `default` (Ryzen 9 9950X), 4 jobs | 297 s, 278 s | 280 s, 266 s | — |
| | `large` (EPYC 9455), 8 jobs | 193 s | 158 s | — |
| | `xlarge` (EPYC 8224P), 16 jobs | 264 s | 236 s (210 s with 8 jobs) | — |
| `--full`, after | `default` (Ryzen 7 9700X), 4 jobs | 356 s | 301 s | $0.003 |
| | `large` (EPYC 9455), 8 jobs | 155 s, 153 s | 144 s, 143 s | $0.004 |
| | `xlarge` (EPYC 9455), 16 jobs | 101 s, 117 s | 72 s, 92 s | $0.005–0.006 |
| | `xlarge` (EPYC 4585PX), 16 jobs | 202 s | 169 s | $0.011 |

`xlarge` gives the shortest wait (from 72 to 169 s of Node checks, depending on the host) at
about a cent per `--full` and stops straight afterwards. The plain check is single-threaded Python and
gains nothing from cores, so it stays on `default`. The `--full` runs above include about 10 to 25
s of pushing the working tree, and a size change adds the resume (12 to 56 s, longer when Boat has
no machine ready).

`--save` builds `jev-fsd-warm` in a fresh bare sandbox that runs no worktree code. It uses
the same toolchain setup, checks out `origin`'s default branch, installs its dependencies, saves the
sandbox, waits until Boat reports that save ready and deletes the sandbox. An interrupted save
deletes the build sandbox too, or stops it once the save has begun (the save needs its source)
and prints the delete to run when the save reads ready. Nothing a check or a
custom command changed on a check sandbox reaches the snapshot. It uses one start. Refresh it
after a change to the Node version, `uv.lock` or `package-lock.json` reaches the default branch.
The script refuses a live `scripts/verify_jev.py` run; `--offline` is fine.

Live, paid runs (recordings, and arena, benchmark or `verify_jev.py` runs that call a model)
never use the check sandbox. When the owner asks for one, it gets its own sandbox from the Boat
environment `jev-fsd-live`, which injects only `TYPESAFE_API_KEY` and `ANTHROPIC_API_KEY`
(no GitHub, agent or Boat credentials), and the sandbox is deleted afterwards:

```sh
id=$(boat new --environment jev-fsd-live --name jev-fsd-live-city-pilot --json | jq -r 'select(.event=="ready") | .id')
# ... the run, then copy results back ...
boat delete "$id" --yes
```

Keys are never read from `.env` or passed on the command line.

Open [/tests](http://localhost:8322/tests) for simulation and HUD checks. From the simulator's browser
console, run the WebGL renderer checks:

```js
const { runRenderTests } = await import('/tests/render-tests.js');
runRenderTests(); // Every result should have ok: true.
```

CI discovers the current Python test count with `uv run --locked python -m unittest discover -s tests`.
Its endpoint checks use local mocks. The browser checks print current simulation, HUD, explorer and
renderer results, so use their output for counts. The offline Jev command validates saved request
shape and expected choices against the asked options. It does not query a provider.
Renderer checks include actual front/rear sign rasterization and wet frames across quality
transitions. HUD checks cover fallback and stop labels, the three pillar buttons and an unavailable
Decision button, keyboard driver selection, probability rows, telemetry reset and the 10 Hz update bound. See
[HUD validation and viewport-review limits](../drive-experience.md#validation) and
[rendering performance](../render-performance.md) for DOM measurements and GPU profiling.

Run a seeded Rules benchmark after changing physics, traffic, planning or routing. Rebuild
committed Jev cases with `scripts/build_jev_fixtures.mjs` after changing sensing or question
wording. Live verification (`uv run scripts/verify_jev.py`) requires an API key and spends
credits. It checks every snapshot offline first and calls no model while any is invalid: a request
the server would refuse, a repeated field, or an `expect` field other than `motion`,
`motion_min_p`, `motion_absent`, `vector_in` and `vector_not_in` (the app's snapshot save refuses
the same). A directory argument stands for the JSON files in it. The fixtures are generated by the
real production pipeline.

| Path | Contents |
|---|---|
| `server.py`, `jev/` | Local server, TypeSafe client, decision-model and LLM endpoint proxies, spend guard, OSM processing and routing |
| `static/js/sim/` | Physics, traffic, collisions, signals, parking and pedestrians |
| `static/js/brain/` | Sensing, candidates, Jev questions, drivers (Rules, decision models, LLMs) and safety brake |
| `static/js/ui/` | City explorer, drive reports, cockpit and driving audio |
| `static/js/render/` | Three.js scene, scenery, lighting, signs, reflections and post-processing |
| `static/js/paint/` | Pictures worked out from numbers alone (noise, road and roof surfaces, wall finish, lawn blades, grass, the yards' atlas), which the textures and the paint worker share |
| `static/js/bench/` | Seeded suites, headless runs and metrics |
| `static/js/demo/` | Static demo API adapter and its browser router |
| `scripts/` | Map fetching, fixture generation, verification and headless tools |
| `data/`, `docs/` | Map packs, decisions, runs, screenshots and validation reports |

To add a driver, follow the [agent adapter guide](../agents.md): implement
`decide(snap, eligible, request, signal)`, returning `{ motion, candidateId, meta }`, and
register its factory with `registerAgent` in `static/js/brain/registry.js` or load its module
through the simulator and arena. Before contributing, run the tests that cover the change (CI
runs the full suite) and include a baseline comparison when a change affects driving.

## Joined modules

The app's 470-odd modules stay separate files with no build step. When the server sends a page, it
joins them in memory into one script, `/b/<hash>/app.js`
([`jev/bundle.py`](../../jev/bundle.py)). The hash comes from their content, so a browser keeps the
script until a module changes, and an edited file is in the next page load. Nothing is written to
the checkout. `scripts/build_demo.py` writes the same script into the packaged demo, and stops if the
modules cannot be joined.

- **Debugging.** The script has a source map, so stack traces, breakpoints and the console name the
  original files and lines. Add `?modules=1` to a page's address to load the separate modules. Do that
  when a page reports a syntax error: one in any module stops the whole script, and only the separate
  modules say which file it is in.
- **Importing a module by its address** (a custom agent, or `await import("/js/...")` in the console)
  gives the copy the page is already running. The page's import map does this. A module that isn't in
  the script, such as an agent saved since the page loaded, or a new version of one asked for with
  `?v=2`, comes from its own file. So does a module of the app asked for with a query, as a copy of its
  own.
- **Starting a worker.** A worker has no import map, so name its module with
  `new Worker(import.meta.resolve("./x.js"), { type: "module" })`. The joiner puts a module named
  that way in the script, and the address is the one the page's import map gives it: the script's
  copy. The worker then takes the joined script from the browser's cache, and everything it imports
  comes from there. `new URL("./x.js", import.meta.url)` names the separate file, whose imports are
  requested one by one. The [drive workers](benchmarks.md#drive-workers),
  [photo mode's](graphics.md#photo-mode), the lawn worker
  ([lawns](graphics.md#lawns-and-sidewalks)), the paint worker
  ([pictures painted ahead](../render-performance.md#pictures-painted-ahead-2026-12-21)), the shape worker
  that takes its place and the
  [yard worker](../render-performance.md#from-the-click-to-the-first-picture-2026-12-21) start this way.
- **One kept copy for pages and workers.** A browser asks for a worker's imports as a `worker` and
  for a page's as a `script` (`Sec-Fetch-Dest`), and it keeps one copy for an address. The server's
  reply for the joined script therefore says `Vary: Accept-Encoding` alone. When it also varied by
  `Sec-Fetch-Dest`, the first worker downloaded the script again, and that copy replaced the page's.
  Chromium and Firefox now ask the server for the script once, however many workers start and pages
  load. Playwright's WebKit asks again for each worker; Safari itself has not been measured.
- **Syntax.** The joiner reads the import and export forms this code uses, with exports that are
  constants, functions or classes. It raises `BundleError` for an export that can change, a name that
  isn't exported, import attributes, a property of `import.meta` other than `url` and `resolve`, and
  other forms it can't carry, and the page falls back to its separate modules. `tests/test_bundle.py`
  joins the real modules, so CI catches it.
- **Import cycles.** A module that reads another's constant too early gets `undefined` from the joined
  script, where separate modules throw. The Node checks load the separate modules, so they catch it.
- **Running Node checks against the joined script.** Use `scripts/bundled_modules.mjs` after a change
  to the joiner:

  ```sh
  python3 -c "import sys; sys.path.insert(0, '.'); from jev.bundle import write_site; write_site('/tmp/site')"
  BUNDLED_SITE=/tmp/site node --experimental-default-type=module --import ./scripts/bundled_modules.mjs scripts/test_replay.mjs
  ```

## Routing parity check

The sharp-turn rule and the lane-join geometry exist in Python (`jev/routing.py`) and in JavaScript
(`static/js/map/mapdata.js`, `static/js/sim/npc.js`, `static/js/demo/routing.js`).
`tests/test_parity.py` runs both on `tests/fixtures/parity_cases.json`
(`scripts/parity_js.mjs` is the JavaScript side) and requires the same turn angle, turn kind and
sharp-turn decision, the same answer at exactly 130°, and route polylines within 0.05 m of each
other. Both sides agree on every case since 26 November 2026
([record](../validation/lane-join-parity-2026-11-26.md)): a join is rounded or blended however short
its pieces are, and the turn angle between the two edges decides the 20° rounding rule. A case
marked `known_difference` (none is) must still disagree, so the mark comes off with the fix.

```sh
scripts/boat-check.sh -- uv run --locked python -m unittest discover -s tests -p "test_parity.py"
node --experimental-default-type=module scripts/parity_js.mjs --kind joins --match "short outgoing" --pretty
```

## Plan Node checks

Preview the dispatch order with `node scripts/node_checks.mjs --list`.
`--affected FILE,FILE` runs only the checks that a list of changed files can affect, and
`--since REF` does the same for the files changed since the merge base with REF, uncommitted and
untracked ones included (`node scripts/node_checks.mjs --since main`; add `--list` to see them
first). Through Boat, list the changed files on this computer, where the branch is:
`scripts/boat-check.sh -- node scripts/node_checks.mjs --affected "$(git diff --name-only main | paste -sd, -)"`
(`--affected -` reads the list from standard input instead). A check is affected when it changed, when its imports reach a changed module, or when its
source names a changed data file or a script by a literal filename or path. The selection from
`scripts/import_graph.mjs` can miss computed paths, so CI still runs every check. `--rerun report.json` runs the failures of a
saved `--json` report again (`--include-skipped` adds the checks it never started), and
`--order measured|name|input` dispatches longest first (the default), by name or as given.
Use `--selection FILE` to run exactly the paths exported by the
[check history tool](../validation/evidence-workflows/check-history.md), including selected passes.
`--timeout S` and `--kill-grace S` bound each check and the wait between SIGTERM and SIGKILL,
`--output-kib N` caps the output kept per check, `--node-arg FLAG` passes a Node flag to every
check, `--quiet` drops the success lines and `--github` annotates failures for GitHub Actions.
`--repeat N` runs the selection N times and names the checks whose verdict changed between
rounds: lockstep checks must not depend on timing, order or load, so a check that passes in one
round and fails in another is a bug (`node scripts/node_checks.mjs --repeat 3 --jobs 8 FILE...`).
`--match TEXT` and `--exclude TEXT` filter test basenames. `--show-output`
prints passing checks' output. `--fail-fast` lets running checks finish and
skips the rest. `--json report.json.gz` exports per-file outcomes and the
retained failure logs. `--summary FILE` appends a Markdown summary (CI passes
`$GITHUB_STEP_SUMMARY`): the counts, the failures, the `--slowest` checks and any passing check
missing from `scripts/ci_test_times.json`, with the measured time to add there (the shard planner
counts an unlisted check at the median). The summary also names the passing checks that took over
twice their time in that table, since a stale time skews the shards.
`--shard I --shards N` runs the files CI's shard I of N runs, in CI's plan
(`node scripts/node_checks.mjs --shard 2 --shards 3 --jobs 3`), which is how to reproduce a failed shard on
Boat. With `--max-seconds S`, a passing check that exceeds S seconds makes the command exit 1.
The JSON report lists it under `over_budget` with its test result still marked as a pass.
`--rerun` and `check_report.mjs --check` use the test result. To recheck the time limit, pass the
listed paths to `node_checks.mjs` with the same `--max-seconds` value.
`--budget S` keeps the shortest checks whose
measured times add up to S seconds at most, for a quick pass over a wide selection
(`--since main --budget 60`), and says how many it left out.

Use `node scripts/ci_shard.mjs --shards 3 --file test_bench_options.mjs` to
find a check's shard. Add `--json` to a lookup, shard listing or full plan to
read it from another tool. Use `--times PATH` to experiment with an alternate
timing table and `--require-measured` to identify tests missing timings.
`--from-run a.json,b.json` overlays the CPU times of the passing checks in several shard reports at
once (the three `node-checks-N` artifacts of one run), each scaled by how fast its runner ran the
checks already in the table, and `--suggest S` prints the fewest shards whose slowest shard is
estimated at S seconds or less. Those estimates sum per-file CPU seconds.
Compare actual [CI elapsed times](ci.md#how-to-measure-the-wait) to account for parallel workers.

Use [saved Node check reports](../validation/hundred-more/checks.md) to combine
shard or retry artifacts, find flaky checks, compare durations, and build a
targeted rerun report.

## Find broken imports and what a change reaches

`scripts/import_graph.mjs` reads every module under `static/js/`, `static/tests/` and `scripts/`
without running it: comments, strings, template literals and regular expressions are masked, so
an example in a comment is never an import, and a dynamic import counts when its specifier is a
literal, or a constant the same file sets to one.

```sh
node scripts/import_graph.mjs --check                 # broken imports and the headless layer; exit 1 on a finding
node scripts/import_graph.mjs --importers static/js/sim/vehicle.js
node scripts/import_graph.mjs --why scripts/test_replay.mjs --to static/js/sim/vehicle.js
node scripts/import_graph.mjs --affected static/js/sim/vehicle.js,data/maps/623b012bc8b5.v7.pack.json
node scripts/import_graph.mjs --cycles                # report only
node scripts/import_graph.mjs --unused                # exports no module imports, report only
node scripts/import_graph.mjs --orphans               # modules nothing reaches
```

`--check` fails on an import of a file that is not there, of a name the target does not export
(through `export *` chains too, and for the names destructured from `await import(...)`), a
default import from a module without one, a bare package name other than the import map's
`three` and `three/addons/`, a path that matches a file only when case is ignored (macOS) and so
fails on Linux, a browser module importing anything outside `static/` (which neither the server nor
the demo serves), a `new URL("...", import.meta.url)` in a script naming a file that is not there,
and a break of the headless layer: the simulation, brain, map,
agents, benchmark runner, arena evaluation and challenge modules run in Node without a browser,
so nothing they import statically may reach `three`, `static/js/render/` or `static/js/ui/`. A
feature record's `view: () => import(...)` is dynamic, so it never counts. `--json PATH` writes
any mode's result, and `--github` annotates `--check` findings. `scripts/test_k2_tooling-docs_imports.mjs`
holds the repository to a clean `--check` and to no orphaned module.

## Repository rules

`scripts/check_repo.mjs` checks what `AGENTS.md` and these docs state about the repository and
nothing else enforces. `--list` prints the rules with their groups, `--rule NAME,NAME` runs some,
`--github` annotates the findings and `--json PATH` saves them.

```sh
node scripts/check_repo.mjs --group ci                 # one group: ci, docs, tests or repo
node scripts/check_repo.mjs --since main               # only findings in the files a branch changed
node scripts/check_repo.mjs --timings                  # each rule's time, slowest first
node scripts/check_repo.mjs --save-baseline rules.json # record today's findings ...
node scripts/check_repo.mjs --baseline rules.json      # ... and fail only on new ones
```

`--changed FILE,FILE` filters to a list of files instead of a git revision (`-` reads the list
from standard input). A baseline matches a finding by rule, file and message, not by line, so an
edit above a known finding does not make it new. `--summary PATH` appends a table of the rules
that found something; the Lint job passes `$GITHUB_STEP_SUMMARY`.

| Rule | Guards |
|---|---|
| `claude-md`, `instructions-tracked` | every `CLAUDE.md` is only `@AGENTS.md`; instruction files and shared settings are tracked, machine-local ones ignored |
| `python-test-names` | `unittest discover` can import every `tests/test_*.py` |
| `browser-tests-in-ci` | a workflow runs every `scripts/test_*.py` browser check |
| `node-check-exit` | Node checks that build an `Autopilot` or reach `bench/runner.js` call `process.exit` |
| `sim-asserts` | `assert` comparisons never take a bare World, route or context World |
| `workflow-paths`, `workflow-timeouts` | workflows name only files that exist, and every job has `timeout-minutes` |
| `tool-config`, `node-version`, `python-version` | Biome is the only npm package and lints neither `static/vendor/` nor `data/`; Node 22 and the pinned Python everywhere |
| `doc-identifiers` | a name the docs place in a file (`` `name` in `file` `` or `` `name` (`file`) ``) is in that file |
| `doc-paths` | repository paths in the docs exist, and runs and snapshots they cite are committed |
| `doc-options` | an option a documented command passes is one its script reads |
| `pack-filenames` | hard-coded map pack names are the current `PACK_VERSION`'s and committed |
| `fixtures-used` | every committed test fixture is read by something |
| `feature-table`, `challenge-docs`, `reference-index` | The [opt-in feature table](opt-in-features.md) matches the registry, `docs/challenges.md` lists every challenge, and the reference index links every page |
| `boat-check-docs`, `node-checks-docs`, `issue-templates` | this page documents every option of both runners, and issue templates carry their front matter |
| `env-example`, `gitignore-secrets` | `.env.example` lists every `TYPESAFE_` and `JEV_FSD_` variable the server reads; `.gitignore` keeps `.env` and key files out and the template in |
| `doc-constants`, `doc-url-flags`, `challenge-count` | a constant's value, a URL parameter and the number of challenges the docs give are the code's |
| `doc-titles`, `browser-groups` | every Markdown page opens with one level-1 heading; every group a workflow or doc passes to `scripts/test_browser_pages.py` is one it has |
| `dependabot` | Dependabot updates the workflow actions, the uv lock and the npm lock, each with a cooldown |
| `executable-scripts`, `line-endings`, `large-files`, `no-secrets` | shell scripts start with a shebang and are executable; text files use LF; no file over 5 MiB outside the data, vendored and media trees; no secrets file or anything shaped like a key |
| `workflow-yaml`, `json-syntax`, `shell-syntax` | workflows and `.github` YAML parse with no key given twice; tracked JSON outside the data and vendored trees parses; shell scripts pass `bash -n` |
| `run-expressions`, `run-pipefail` | no workflow `run:` script holds a `${{ }}` expression (pass it through `env:`), and a script that pipes sets `pipefail` |
| `gate-needs`, `required-checks`, `report-only-jobs` | a gate job waits for every other job of its workflow; every job has a name and the required checks are job names; a `continue-on-error` job is read by a later job |
| `workflow-permissions`, `action-versions`, `artifact-names` | read-only permissions at the top of each workflow; one commit and one version per action; a matrix job names its artifacts for the leg |
| `schedule-spread` | scheduled workflows start off the hour, and the benchmark workflows run on different weekdays |
| `ci-doc`, `script-index` | the generated tables in [continuous integration](ci.md) and the [script index](scripts.md) are up to date |
| `changelog` | `CHANGELOG.md` keeps the structure `scripts/changelog.mjs --check` checks |
| `doc-tables`, `doc-fences`, `doc-http-links` | every table row has its header's cell count, every code fence closes, and links use https except to this machine |
| `console-imports` | an import the docs or a module give for the browser console names a served module and works on the demo's address too (`import(new URL("js/…", document.baseURI))`) |
| `portable-paths` | no symbolic link, no two paths that differ only by case, no name Windows refuses |
| `editorconfig`, `generated-attributes` | `.editorconfig` agrees with Biome and Ruff, and `.gitattributes` marks the generated and vendored trees |
| `empty-checks`, `tool-usage` | every Python test file defines a test and every Node check asserts something; a script's usage text lists every option it parses |

The doc rules read `AGENTS.md`, `ROADMAP.md`, the root Markdown, `docs/` and `.github/`, but not
the dated records (`docs/validation/`, `CHANGELOG.md`, `docs/rules-baseline.md`), which describe
the tree as it was. `scripts/test_k2_tooling-docs_repo.mjs` runs every rule on the checkout.

### Writing a repository rule

A rule is one `rule(name, about, fn)` call in `scripts/check_repo.mjs` or
`scripts/check_repo_more.mjs`. `fn` takes a view of the checkout (`tracked()`, `read(file)`,
`lines(file)`, `has(file)`, `isTracked(file)`, `root`) and returns findings as
`{ file, line, message }`. Then:

1. Put the rule's name in one group of `GROUPS` (`scripts/check_repo_more.mjs`); a rule in no group
   or in two fails the rules check.
2. Add a test that builds a small tree which breaks the rule and one which keeps it, with
   `tempTree` from `scripts/check_support.mjs`, as the tests in
   `scripts/test_k3_tooling-docs_rules.mjs` do. A rule that reads git (`tracked()`) needs
   `tempTree(files, { git: true })`.
3. Add the rule to the table above, and run `node scripts/check_repo.mjs --rule NAME` on the
   checkout. A rule that finds something in the tree as it is gets its findings fixed in the same
   change, or starts behind a baseline.

A rule states what a doc or `AGENTS.md` already says. Something no doc states belongs in the doc
first.

### Shared parts of tooling checks

`scripts/check_support.mjs` holds what the tooling checks share: `test(name, fn)` runs a named test
and refuses a name used twice, `finish()` prints the count and fails a file in which no test ran,
`tempTree(files, { git, untracked, modes })` writes a throwaway tree that is removed when the
process exits, and `cli(script, args, { cwd, input, env })` runs a repository tool and returns its
`status`, `stdout` and `stderr` without throwing. `near(actual, expected, tolerance)` in
`scripts/safe_assert.mjs` compares two numbers within a tolerance and reports the difference.

## Changelog and releases

`CHANGELOG.md` has an `Unreleased` section, then one section per release, newest first, each with
its version and date (`## 0.4.0 (26 November 2026)`). A change someone using the app, the benchmark
or the tools would notice adds one line under `Unreleased`; tests, workflow files and validation
records need none. `scripts/changelog.mjs` reads and checks the file:

```sh
node scripts/changelog.mjs --check                    # structure: order, dates, versions, duplicates, empty sections
node scripts/changelog.mjs --pr-line --base main      # does this branch need a line, and did it add one?
node scripts/changelog.mjs --unreleased               # what the next release holds
node scripts/changelog.mjs --notes 0.4.0              # one release's notes, for the GitHub release
node scripts/changelog.mjs --find "soak"              # the release an entry shipped in
node scripts/changelog.mjs --due                      # is the monthly release due?
node scripts/changelog.mjs --next minor               # the version after the newest release
node scripts/changelog.mjs --cut 0.5.0 --write        # cut Unreleased into a dated release
```

`--check` fails when `Unreleased` is missing or not first, a release is out of order or repeats a
version, a date is not written as `26 November 2026` or lies in the future, a section is empty, an
entry appears twice, or the newest release is not the version in `pyproject.toml`. The `changelog`
repository rule runs it in the Lint job. The Lint job also runs `--pr-line` on a pull request and
writes a notice or a warning; it never fails the check. `--list`, `--since VERSION` and `--stats`
print the sections, the entries after a release and the days between releases; `--base-url URL`
makes the relative links of printed notes absolute, `--today DATE` and `--date DATE` set the dates
a check or a cut uses, `--days N` sets how long a release may wait (31), `--changed LIST` names the
changed files instead of a git revision, and `--strict` turns a due release or a missing line into
exit status 1. `--file PATH` reads another changelog, `--github` prints findings and notices as
GitHub Actions annotations and `--json PATH` saves any mode's result.

To release: run `--due`, pick the version with `--next`, set it in `pyproject.toml`, run
`--cut VERSION --write`, commit, and publish `--notes VERSION --base-url URL` as the release notes.
The Thursday soak run prints whether a release is due.

## Weekly triage

The roadmap asks for the week's failures to be triaged every week. The Thursday soak
([continuous integration](ci.md#the-week)) is report-only, so nothing fails when a drive does;
`scripts/triage.mjs` turns its summary into a list to work through. The `Soak summary` job runs it
and puts the table in the run summary and `triage.json` and `triage-issue.md` in the
`soak-summary` artifact.

```sh
node scripts/triage.mjs --soak soak-summary.json                                   # this week's items
node scripts/triage.mjs --soak soak-summary.json --previous last-week/triage.json  # new, recurring, flaky and fixed
node scripts/triage.mjs --soak soak-summary.json --format issue --run RUN_URL      # the body of the week's issue
node scripts/triage.mjs --bench benchmark.json,fog.json --format roadmap           # lines for ROADMAP.md
node scripts/triage.mjs --hard hard-city.json --check any                          # exit 1 when the hard slice failed
```

Each item is one failed route, one harness failure or one leg without a result. It has an id that
stays the same from week to week, a first step for its kind of failure, and the command that
reruns it on Boat, built from the workflow's own command. Routes that fail for the same reason are
grouped, since one cause is likely. With `--previous`, an item is new, recurring (with its week
count), flaky (it failed, passed and fails again) or, after `--overdue N` weeks in a row (3),
overdue and listed first; last week's items that no longer fail are listed as fixed. `--week DATE`
sets the date recorded for next week, `--only drive|harness|coverage` keeps one kind,
`--format text|markdown|issue|roadmap|json` chooses the output, `--check any|new|overdue` sets the
exit status, `--root DIR` reads another checkout's workflows and `--json PATH` saves the triage for
next week.

Work through the week's list in an issue opened from the
[weekly triage template](../../.github/ISSUE_TEMPLATE/weekly-triage.md). An item is closed by a fix
with a check that would have caught it, or by a line in `ROADMAP.md` for a failure that is known
and not fixed. Never debug a held-out route; reproduce it on a fresh tuned seed.

## Questions about the docs and the scripts

```sh
node scripts/doc_tools.mjs --links-to docs/agents.md#decision-models   # who links to a heading, before renaming it
node scripts/doc_tools.mjs --orphans                                   # pages under docs/ no page links to
node scripts/doc_tools.mjs --outline docs/reference/ci.md              # a page's headings and their anchors
node scripts/doc_tools.mjs --stats                                     # pages, words, links and the longest pages
node scripts/doc_tools.mjs --retarget docs/a.md#old --to docs/a.md#new # what each link to a renamed heading becomes
node scripts/script_index.mjs --find "flaky checks"                    # which tool does that, with the options to use
node scripts/script_index.mjs --write                                  # refresh the script index
node scripts/workflow_tools.mjs --doc --write                          # refresh the workflow table
node scripts/inventory_check.mjs --batch docs/validation/third-thousand --count 100 --areas 10
```

`doc_tools.mjs --retarget` also follows a page that moved (`--retarget docs/old.md --to docs/new.md`),
refuses a new place that does not exist, and rewrites the links with `--write`.
`doc_tools.mjs --links-to` refuses an anchor the page does not have and names the nearest ones;
`--orphans --check` exits 1 when a page is unlinked. `script_index.mjs` builds the
[script index](scripts.md) from the comment at the top of each tool (`--missing` lists the tools
that open with none, `--check` exits 1 when the page is stale). `inventory_check.mjs` checks a
batch inventory against its brief: numbering without a gap, a `Validated by:` naming checks that
exist, the entry count, the `Check times` section listing each new Node check under the time
limit, and with `--batch` the total across areas.

## Check a packaged demo

The static build checks its navigation, bundled map data and published replays
before CI uploads it. To verify a previously generated copy without writing
to it, run `python3 scripts/build_demo.py --check --output .demo-site`. Use
`--report` to capture the checked artifact's size and contents as JSON. The
[static preview guide](../browser-demo.md#build-and-serve-a-local-copy) includes a subpath rehearsal.

The Arena catalog is available offline with
`node --experimental-default-type=module scripts/arena_node.mjs --list --set all`.
Use `--map`, `--region`, `--weather`, `--hazard`, `--difficulty` or
`--parking-only` to select drives, then remove `--list` to run the selection
against the local server.

## Check documentation links before a review

Run the offline checker across root Markdown, the docs tree and Markdown under `.github/`.

```sh
python3 scripts/build_demo.py --check-docs
python3 scripts/build_demo.py --check-docs docs/browser-demo.md docs/reference/
python3 scripts/build_demo.py --format json --check-docs docs/
```

In a Boat worktree, pass the same command through `scripts/boat-check.sh --`. A targeted check
only scans sources you list, but it resolves their links against the whole checkout. After moving
a heading used by other guides, run the whole link check to find incoming references. Add
`--format github` when you need GitHub Actions annotations with a filename and line.

For a spaced filename, put the destination in angle brackets or encode its spaces as `%20`.
Copy a heading's fragment from the rendered GitHub page. If the title must change but other
pages still link to it, keep an explicit anchor with `<a id="old-title"></a>`. GitHub source links
can use `#L25-L36`; the checker verifies both endpoints against the file. For a directory link
with a fragment, the fragment resolves against the directory's `README.md`.

`python3 scripts/demo_doc_links.py [PATH...] [--format text|json|github]` runs the same check on
its own. A link to a file that exists on your computer but that `.gitignore` keeps out of commits
(a local run under `data/runs/`, a saved snapshot) is reported too: no clone and no CI run has it.

The checker works offline and skips external URLs and application paths such as `/bench`.
It checks the destinations of inline links, images, reference definitions and supported HTML
links outside code samples. See [the link tests](../../tests/test_doc_links.py) for the Markdown
forms it understands.
