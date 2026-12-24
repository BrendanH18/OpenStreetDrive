# Agent instructions

## Commands

The local app needs no build. Python runs through `uv` with one runtime dependency, `typesafe-sdk`. The browser code is ES modules, with Three.js mapped to `static/vendor/three/`; `server.py` joins them into one script as it serves a page, and `?modules=1` loads them separately ([joined modules](docs/reference/development.md#joined-modules)). CI packages the static demo with `scripts/build_demo.py`. Ruff (config in `pyproject.toml`) and Biome (`biome.jsonc`; `static/vendor/` and `data/` are left out) lint and format; CI runs both (`.github/workflows/lint.yml`). Biome is the only npm package: `package.json` and `package-lock.json` pin it (Dependabot updates it), so use `sfw npm ci` for the first install (no approval needed in Boat; ask first on this Mac). Biome warnings fail CI as errors do. Fix what they report rather than hand-formatting or silencing a rule; an unused parameter a callback signature needs gets a leading `_`. Node checks that read source with regexes must accept the formatter's line breaks and trailing commas.

Run package installs, updates, syncs and downloads through Socket Firewall (`sfw`) where they happen, including inside scripts and Boat. The Boat check script bootstraps a missing firewall with `npm install -g sfw` and syncs the environment. The `uv run` examples assume a synced environment. Use `sfw uv run` if it can fetch packages. Stop if the firewall fails or blocks a package. Report unsupported package managers and registries.

```sh
scripts/boat-check.sh [--full] [-- CMD]                     # the checks below in this worktree's Boat sandbox (see Boat)
sfw npm ci                                                  # install the pinned Biome (once)
uv run --locked ruff check && uv run --locked ruff format --check && npm run lint   # lint and format checks
uv run --locked ruff check --fix && uv run --locked ruff format && npm run format   # apply safe fixes and formatting
uv run openstreetdrive                                      # serves http://localhost:8322 (PORT to change); same as uv run server.py
uv run python -m unittest discover -s tests                 # offline Python tests
node scripts/node_checks.mjs --list --since main            # the Node checks a branch's changes reach
node scripts/import_graph.mjs --check                       # imports resolve; sim, brain and bench never reach three, render/ or ui/
node scripts/check_repo.mjs                                 # the repository rules this file and the docs state
uv run python -m unittest discover -s tests -p "test_routing.py"          # one file
uv run python -m unittest discover -s tests -k test_route_never_backs_up  # one test
uv run scripts/fetch_map.py [bbox|preset] [--force]         # build/rebuild a map pack
uv run scripts/verify_jev.py                                # live: committed Jev fixtures and data/snapshots/*.json (costs credits)
node --experimental-default-type=module scripts/bench_node.mjs --features city            # the city suite under Node (server running)
node --experimental-default-type=module scripts/arena_node.mjs --brain jev --set all --record out.json.gz   # challenges and road tests (server running)
node --experimental-default-type=module scripts/arena_node.mjs --replay out.json.gz --check 1     # fail on a failed drive or replay mismatch
```

The main ruleset requires three checks: `Lint and format`, `Demo checks passed` (`demo.yml`) and `Benchmark passed` (`bench.yml`). The last two pass only when every job they `need` passed, so include each new check job in the corresponding gate's `needs`. The benchmark gate includes the [fixed hard city slice](docs/reference/benchmarks.md#hard-city-slice) and the full [device check](docs/render-performance.md#device-check) drive. The demo deployment runs separately on main.

Workflows (`.github/workflows/`) run on GitHub-hosted standard runners (`ubuntu-24.04`) and pin every action to a full commit SHA with a `# vX.Y.Z` comment, which Dependabot keeps up to date. CodeQL is an advanced setup (`codeql.yml`), not GitHub's default setup. The weekly city soak (`soak.yml`) is report-only: a failing leg leaves the run green, and its `Soak summary` job lists the failed routes in the run summary and as warnings (`scripts/soak_summary.py`).

### Checking work

CI is the gate: it runs the full suite once, on the pushed commit, and `main` takes only a commit whose required checks passed. Everything `scripts/boat-check.sh` runs, plain or `--full`, is in CI (`lint.yml` and `demo.yml`'s Python and Node jobs), along with the browser suites, the demo build and the seeded benchmark. Don't run the full suite (`scripts/boat-check.sh` or `--full`) before handing work back.

- While working, run targeted checks on Boat with `scripts/boat-check.sh -- CMD`: the tests that cover the code you changed, and lint for the languages you touched. Each takes seconds on a resumed sandbox:
  ```sh
  scripts/boat-check.sh -- node --experimental-default-type=module scripts/test_parking_reservations.mjs   # one Node check
  scripts/boat-check.sh -- node scripts/node_checks.mjs --jobs 4 scripts/test_free_drive.mjs scripts/test_feature_registry.mjs   # a few, in parallel
  scripts/boat-check.sh -- uv run --locked python -m unittest discover -s tests -p "test_routing.py"     # one Python test file
  scripts/boat-check.sh -- "uv run --locked ruff check && uv run --locked ruff format --check"          # Python touched
  scripts/boat-check.sh -- npm run lint                                                                 # JavaScript touched
  scripts/boat-check.sh -- node --experimental-default-type=module scripts/build_jev_fixtures.mjs --check   # sensing, candidates or Jev wording touched
  scripts/boat-check.sh -- uv run --locked python -m unittest discover -s tests -p "test_doc_links.py"  # docs touched
  ```
- CI runs the full suite on every pushed commit. When a CI job fails, reproduce that job, or its failing test, on Boat with the script and fix it.
- A plain or `--full` run is for reproducing a CI failure, for heavy checks that must not run on the Pi or the Mac (see the Node `assert` gotcha below), or for checks CI doesn't run.
- These checks stay required before hand-off when the change calls for them:
  - **Baseline comparison.** After a change to physics, traffic, planner or router, the seeded benchmark compared with the newest committed run in `data/runs/` (`/bench` above). CI reports baseline differences and fails a failed route on Kitsilano, seed 1, `bare` and `city` in dry weather (`bench_node.mjs --check 1`). Its fog, rain and snow legs run weekly. Run it under Node on Boat with `-- CMD` (server and `scripts/bench_node.mjs` in one command) and copy the run back.
  - **Device check drive.** After changing Kitsilano's map, the routers or Rules, `DEVICE_CHECK_FULL=1 node --experimental-default-type=module scripts/test_device_check.mjs` on Boat (about 3 minutes): ten minutes round the [device check](docs/render-performance.md#device-check)'s loop without arriving or stalling. CI also drives this loop and a short case that forces an early route change.
  - **Feature registry moves.** The before-and-after comparison of the bare and city suites, every challenge and both road tests (Registered features, below).
  - **WebKit.** WebKit `/bench` runs and `scripts/shot.swift` screenshots, on the Mac.
  - **Live Jev verification.** `scripts/verify_jev.py` without `--offline` after wording changes, only when the owner asks (paid; see Boat).
- The hand-off report names the targeted checks that ran (and any of the checks above) and says that CI runs the full check.

Use `discover -s tests` for Python tests. It makes the tests' top-level `helpers` import work. `tests/helpers.py` then puts the project root on `sys.path`.

Browser-side checks need the server running:
- `/tests`: browser unit tests (car model, controller, collisions, candidates, state). Use `/tests`, not `/tests/run.html`: only routes in `server.py`'s `PAGES` get the session token. API POSTs without it return 403.
- `/bench`: closed-loop benchmark. Lockstep plus the Rules brain is deterministic, so rerun suite seed 1 and compare with the newest committed run in `data/runs/` from the same JavaScript engine with the same map, suite size, preset and weather (`docs/rules-baseline.md` lists them) after any change to physics, traffic, planner, or router.

Headless (macOS): `swift scripts/shot.swift URL OUT.png [wait] [post_js] [pre_js] [settle] [timeout]` screenshots a page in an offscreen WKWebView and runs JS. The page is usually `visibilityState: hidden`, so `requestAnimationFrame` never fires. Step the app with `window.__jev.advance(seconds)`, and run the benchmark with `await window.__bench.run({ brain, count, seed, save })`. The default timeout is `settle + wait + 30` s, so pass the 7th argument for long runs. `SHOT_SIZE=390x844` sets the viewport (default 1440×900); `?touch=1` shows the touch controls on a desktop. In a restricted agent sandbox (not Boat), `uv` (which writes to `~/.cache/uv`) and the server (which binds a port) fail, so run them in Boat.

Docs: [`docs/reference/`](docs/reference/README.md) has one page per topic and feature; [adding a challenge](docs/adding-a-challenge.md); [adding a driver](docs/agents.md).

Count independently delivered capabilities and behavior changes when reporting features or improvements. Report the number of generated entries as coverage.

## Cloud sandboxes (Boat)

Use Boat as the compute for your task (owner, 2026-11-25). Anything that runs a program to do work happens in a Boat sandbox, never on the machine the agent runs on: builds, tests, lint, benchmarks, fixture builds, large downloads, Docker, untrusted code and long jobs. That machine is the owner's Mac or a Raspberry Pi with 8 GB of RAM shared by every agent and the T3 server, where one heavy command stalls them all. Only light work stays local: reading and editing files, git, searches such as `git grep`, the `boat` CLI and the exceptions this file lists. If you're unsure, use Boat. If Boat can't start a sandbox, don't fall back to local compute: tell the owner what still needs a Boat run. Work this file keeps on the Mac (no GPU or macOS on Boat) can't run on the Pi either; an agent there leaves it to the owner and says so in its hand-off.
Docs: https://docs.boat.dev/llms.txt. Prices and limits: run `boat limits`; never quote prices from memory.

The account, shared by all the owner's projects, allows 840 sandbox starts a day; each create or resume uses one. Run `boat limits` before Boat work. With no starts left, finish the work, then tell the owner what still needs a Boat run; don't wait or retry.

- Checks: `scripts/boat-check.sh` runs lint, the Python tests, the offline Jev requests and the fixture check; `--full` adds every `scripts/test_*.mjs`, in parallel with CI's limit (`scripts/node_checks.mjs`); `-- CMD` runs any command in the checkout. Run the checks this way, not with `boat run` ([Boat checks](docs/reference/development.md#boat-checks)). While working, run targeted checks with `-- CMD` and leave the full suite to CI ([Checking work](#checking-work)).
- One sandbox per worktree: the first check creates it from the warm snapshot `jev-fsd-warm` (Node 22, uv, Python, Biome and a clone with its dependencies), later checks reuse it, and it stops as soon as each check ends. `--full` runs on `xlarge`, the plain check and `-- CMD` on `default`. `JEV_BOAT_TYPE`, `JEV_BOAT_JOBS` and `JEV_BOAT_IDLE` override the size, the parallel checks and the idle time (default 0). How the script syncs the tree, resumes and keeps auto-stop ahead: [Boat checks](docs/reference/development.md#boat-checks).
- Never share a sandbox between agents: agents in one worktree each set their own `JEV_BOAT_SLOT`. When the agent's work ends, run `scripts/boat-check.sh --done` (deletes it); `--stop` keeps it for later.
- After a toolchain or dependency change (Node, `uv.lock`, `package-lock.json`) reaches the default branch, refresh the snapshot with `scripts/boat-check.sh --save`. It builds the snapshot from that branch in a fresh sandbox that runs no worktree code (one start).
- Each check resets the checkout, removing untracked and ignored files (`data/runs/` included): copy results you want to keep back to this Mac first (`boat scp -r "$id":jev_fsd/data/runs ./data/`; `--status` shows the id). Saved snapshots and other gitignored files are never pushed, so copy in any a `verify_jev.py` run needs.
- Genuine one-offs only (not checks of this worktree): `boat run --push . -- CMD` (new sandbox, run, cost, delete; exits with the command's exit code). Other generic commands: `id=$(boat new --name jev-fsd-city-replay --ttl 1800 --json | jq -r 'select(.event=="ready") | .id')` (never use `--no-auto-stop`; extend with `boat extend "$id" --ttl <seconds>` if needed), `boat exec "$id" --cwd my-app "npm test"` (30 s timeout; `--timeout 0` = no limit), `boat exec "$id" --detach "npm run dev"` then `boat exec "$id" --status <pid>`, `boat push "$id" ./my-app`, and `boat stop "$id"` or `boat delete "$id" --yes` when done.
- Always pass the sandbox id. `current` does not work in a non-interactive shell.
- Name every sandbox you create by hand (`boat new`, `boat run --keep`) with `--name jev-fsd-<purpose>` (for example `--name jev-fsd-city-replay`); never leave Boat's default "Box <date>" name. The script names its own `jev-fsd-check-…` and `jev-fsd-warm-build`.
- Stay on this Mac: `scripts/shot.swift` (WKWebView), WebKit/Safari benchmark runs and the WebKit baselines in `docs/rules-baseline.md`. For WebKit runs against a server in Boat, `boat forward` it to the same port on this Mac, because the server checks the port in `Host` and `Origin`.
- `server.py` listens on localhost only, accepts only loopback Host names (`jev/security.py`) and holds paid API keys. Never expose it with `boat host` or the in-sandbox `host`. To see it, use the sandbox's desktop Chrome or `boat forward` the port to this Mac.
- Use Node 22 in Boat, as CI does. `boat push` leaves out `.git` and gitignored files (`data/runs/`, `data/snapshots/`); `tests/test_results.py` needs git, which is why checks run in the clone.
- Check sandboxes carry no credentials: the script creates them with `--no-env` (no GitHub token, agent logins or API keys), so an offline run can't spend credits, and with `--fail-fast`, so a start that finds no ready machine isn't counted and is retried briefly.
- Live, paid runs (recordings, arena or benchmark runs that call a model, `scripts/verify_jev.py` without `--offline`) happen only when the owner asks. Each gets its own sandbox from the Boat environment `jev-fsd-live`, which injects only `TYPESAFE_API_KEY` and `ANTHROPIC_API_KEY`: `id=$(boat new --environment jev-fsd-live --name jev-fsd-live-city-pilot --ttl 1800 --json | jq -r 'select(.event=="ready") | .id')`, and `boat delete "$id" --yes` afterwards. Never use the check sandbox for one. Don't read key values from `.env` or pass them on the command line, never copy `.env` into a sandbox, and keep to the budget rules below.

## Architecture

Python (`server.py`, `jev/`) builds map packs from OpenStreetMap, plans routes, and handles live calls to Jev and LLMs; the browser and Node benchmarks run the same physics, traffic, sensing, planning, and rendering under `static/js/`. Read [Architecture and simulation invariants](docs/reference/agent-architecture.md) before changing the map-pack pipeline, decision cycle, vehicle/grip/routing/emergency invariants, feature registry, Jev prompting, benchmark suite, challenges, or compound drives.

### Opt-in features

Read the linked reference before changing a feature, including its “Agent rules” section where present.

- **Opt-in.** Free drives enable the World and fleet options below unless `?<flag>=0`. Placement also depends on the map and conditions. Snowbanks form only when the drive starts in snow. School buses run from 07:00 to before 17:00. Challenges set options or place actors explicitly. `freeDriveOptions` (`sim/free-drive.js`) enables registered World and fleet options using the lowercase form of each key as the query flag. Define other free-drive options there. `scripts/test_free_drive.mjs` checks that the application and city benchmark use these options, including each registered feature's disable flag.
- **Off means untouched.** A disabled feature may initialise empty state. Skip its placement and simulation work. New features must draw no random numbers while off. Preserve seeded results and report shapes. An enabled feature uses its own random stream. The fleet initialises its first emergency dispatch time from its private siren stream even when dispatch is off.
- **One shared test** decides the situation for sensing, candidates (law and rejection), Rules, the cautious agent, the model wording, traffic and cyclists, the coach and the audit. Never re-derive it in one of them.
- **Gate feature-specific metrics.** Add a feature's metric to the report and apply its failure threshold only after its World seen flag is set. Passing cyclists uses the option itself. Shared counters such as `stop_signs` and `failed_to_yield` are always reported.
- **Render-only parts stay render-only** (lamps, flashes, spray, flinches, jolts).

For the full 41-feature table (`option`, `flag`, `module`, `shared test`, `metric`, `seen`) and shared-code touchpoints, read [Opt-in features table](docs/reference/opt-in-features.md).

## Gotchas

- The graphics references run real seeded drives. If a map or driving change moves the crossings, actor entry or braking ticks in `scripts/test_graphics_drives.mjs`, check the trajectory and refresh affected captures with `scripts/graphics_drive.py`. The [reference notes](docs/validation/graphics-2026-12-12/README.md) list the original moments.

- The yards, fences and parking lots beside the street (`render/yard-plan.js`) are render-only: the simulation never sees them, so they must not hide what it judges a driver on. After changing sidewalks, driveways, signs, street furniture, building outlines, bridges or water, run `scripts/test_yard_plan.mjs` and `scripts/test_yard_plan_east.mjs` (all 12 maps between them; [the rules](docs/reference/graphics.md#yards-and-parking-lots)).
- NPC colors and car body styles are render-only. Preserve them when moving a car between traffic and parking. Driving decisions must ignore them.
- In Node tests, never pass sim objects (World, Route, MapData, vehicles) to `assert`; assert on primitives such as ids, counts and booleans. A failing assert on one makes Node print the whole object graph, which has used 70–200 GB of memory on a 16 GB Mac, and `--max-old-space-size` does not stop it. `scripts/safe_assert.mjs` is `node:assert/strict` whose comparisons refuse such a value before Node prints it (`import assert, { same } from "./safe_assert.mjs"`). Run heavy checks in Boat, never on the Pi or the Mac: `scripts/boat-check.sh -- CMD` for one file, and when the whole set has to run outside CI, `scripts/boat-check.sh --full` runs them in parallel on a 32 GB `xlarge` sandbox (at least 23 GB stayed free) and fails a file the kernel kills for memory. The full Playwright suites run in CI.
- `scripts/build_demo.py` checks the target of every `import("…")` and `import.meta.resolve("…")` it finds in a JavaScript file, comments included: a made-up path in a comment (`import("../render/<feature>.js")`) fails the demo build.
- End Node tests that build an `Autopilot` with `process.exit(0)` after the assertions. Tests importing `bench/runner.js`, even through arena evaluation, keep Node alive through its module-level `MessageChannel`. Run `scripts/test_*.mjs` with Node 22, as CI does; Node 24 rejects `--experimental-default-type`.
- CI (`.github/workflows/demo.yml`) runs `scripts/test_*.mjs` in three shards with up to three checks at a time per runner. The Node pool runs the yard and lawn timing checks alone so other checks cannot skew their wall times. `scripts/ci_shard.mjs` plans them from `scripts/ci_test_times.json`. Each check has a `NODE_TEST_TIMEOUT` of 360 s. Add a new check's CPU seconds (`cpu_s` in the runner's `--json` report) to the times file (unlisted files count as the median), and change the shard count in both the matrix and the `--shards` argument. Split a check rather than raise the limit far. `scripts/test_ci_shard.mjs` checks the Node runner's selection and that every default browser group and additional browser case runs once. Keep slow browser groups independent and measure elapsed time across the three required checks ([CI](docs/reference/ci.md#required-checks)).
- `window.__bench.run` saves by default. The local server writes to gitignored `data/runs/` (baselines need `git add -f`). The static demo uses localStorage. Pass `save: false` for a comparison run. For before/after benchmarks, see [before-and-after runs](docs/reference/benchmarks.md#before-and-after-runs).
- Saved arena runs are kept in IndexedDB (`openEvaluationHistory` in `static/js/lab/history.js`): the newest `MAX_SAVED_RUNS` (20) within `MAX_SAVED_BYTES` (200 MiB), with the oldest evicted first and the selected baseline kept until last. A `QuotaExceededError` can force more evictions. The 9 MiB `MAX_HISTORY_BYTES` cap applies only to the localStorage fallback (no IndexedDB: some private windows, blocked storage, Node), which keeps 10 runs; the history store is async, checked by `scripts/test_arena_storage.mjs` with a fake IndexedDB. CI enforces the arena storage cap: `scripts/test_drive_lab.mjs` measures two full challenge runs with Rules and the cautious agent against the fallback cap and fails over it ([per-challenge figures](docs/adding-a-challenge.md#arena-storage)).
- The committed model recording `data/recordings/stub-llm-kitsilano-s1.json` (a stub model, not a real one) replays a whole drive, so a change to physics, traffic, sensing, candidates, the decision state, the LLM prompt or a drive result's fields makes `scripts/test_model_recording.mjs` fail. If the change is intended, rewrite it with that script's `--write`. Model recordings replay exactly only on the JavaScript engine they were made on (see "Record a model run" in `docs/agents.md`).
- Live model runs: parallel runs against one server share `JEV_FSD_RPM` unless an endpoint sets its own `rpm`. Calls over the applicable cap get a local 429 and fall back to Rules. Give each run its own server or adjust the applicable limit. Check the provider's own bill during a run, and ask before spending past the agreed budget.
- `tests/test_doc_links.py` checks every relative link and anchor in `README.md`, `AGENTS.md`, `ROADMAP.md` and `docs/`; run it after moving or renaming a heading.
- `/bench` and `/arena` hand offline drives to [drive workers](docs/reference/benchmarks.md#drive-workers), and `bench_node.mjs --jobs N` and `arena_node.mjs --jobs N` to worker threads; `?jobs=1` keeps every drive on the page. A worker has no import map and no document, so nothing it loads may reach Three.js, the renderer or the page's UI (`scripts/import_graph.mjs --check` holds `bench/drive-host.js` to the headless layer). Start a worker from `import.meta.resolve("./x.js")`, not `new URL("./x.js", import.meta.url)`: only the first puts its module in the [joined script](docs/reference/development.md#joined-modules) and names the copy there, so the worker takes the script the browser has kept instead of a few hundred files. A browser asks for the script as a `worker` then and as a `script` for the page, so the server's reply must not vary by `Sec-Fetch-Dest`, or each would download it again. A drive must give the same result in a worker as on the page: `scripts/test_drive_pool.mjs` compares them.

## Decisions

- Have Opus review graphics overhaul changes (owner, 2026-12-11).
- Phones and tablets (a coarse main pointer) start on Low graphics and computers on High; a saved choice or a link that names a setting wins (owner, 2026-12-19).
- Ask before adding any dependency, tool or service.
- Live model test runs (recordings, published results, the arena and benchmark runs that call a model) use Jev and Claude Haiku 5.5 (`claude-haiku-5-5`, through the Claude Platform, `ANTHROPIC_API_KEY`) only. Don't use Claude Sonnet.
- New maps are Canadian cities. LLM drivers use a generic OpenAI-compatible endpoint, or Anthropic's Messages API for Claude models (`"api": "anthropic"`, the Claude Platform preset in `jev/llm_setup.py`).
- Hosted provider presets in Connect a model are the major labs' own APIs (OpenAI, Anthropic, Google, xAI, Mistral), through an OpenAI-compatible endpoint where the lab offers one, plus OpenRouter, Groq and SubQ (Subquadratic's own API; owner, 2026-12-02). Decision-model presets are TypeSafe, OpenRouter and the providers' own System One endpoints: SubQ, Liquid AI, Baseten, DeepInfra, Fireworks and Morph (owner, 2026-12-02). Don't add presets for Chinese-hosted APIs.

## Context maintenance

- The plan is `ROADMAP.md`. Read it before proposing what to build next, and update it when an
  item lands or a priority changes.
- Keep project rules and durable project knowledge in tracked `AGENTS.md` and
  repository docs; do not store them in agent auto-memory or machine-local notes.
- `CLAUDE.md` contains only `@AGENTS.md`. Shared hooks, scripts and settings
  belong in tracked files. Do not ignore instruction files or shared settings;
  ignore only machine-local settings and agent worktrees.
