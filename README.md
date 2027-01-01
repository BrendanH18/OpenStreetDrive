# OpenStreetDrive

Drive Canadian streets in 3D and compare your decisions with an AI driver’s. OpenStreetDrive is an open-source simulator and benchmark for decision models, LLMs and custom agents, built on OpenStreetMap.

**[Drive now](https://brendanh18.github.io/OpenStreetDrive/)** · [Results](#results) · [Run locally](#run-locally)

[![A blue sedan approaches a pedestrian at a marked crossing on West 8th Avenue.](docs/readme/west-8th-afternoon.jpg)](https://brendanh18.github.io/OpenStreetDrive/?showcase=crossing&weather=dry&time=afternoon)

*West 8th Avenue, Vancouver.* Watch for the pedestrian in the yellow coat crossing from the left. Try the crossing [in the afternoon](https://brendanh18.github.io/OpenStreetDrive/?showcase=crossing&weather=dry&time=afternoon) or [in rain at night](https://brendanh18.github.io/OpenStreetDrive/?showcase=crossing&weather=rain&time=night).

> For simulation only. Never connect OpenStreetDrive to a real vehicle.

## What you can drive

The title screen has three ways in: **Drive** puts you at the wheel, **Take a challenge** opens the drive library, and **Watch an AI drive** lets the free Rules driver take you round. Choose any of the cities along the bottom to go there. Press **L** to come back to it (**Menu → Drive Lab** on a phone). The [browser demo](docs/browser-demo.md) works without an account or API key.

- **Free drive** · Explore [12 neighbourhoods in 11 Canadian cities](docs/maps.md). Change the time of day, add traffic, or drive through fog, rain and snow.
- **[60 challenges](docs/challenges.md)** · Meet a [school bus in Vancouver](https://brendanh18.github.io/OpenStreetDrive/?challenge=school-bus&drive=manual), pass a [delivery van in Toronto](https://brendanh18.github.io/OpenStreetDrive/?challenge=double-parked&drive=manual), or wait for the [last goose in Ottawa](https://brendanh18.github.io/OpenStreetDrive/?challenge=goose-crossing&drive=manual). Each driver gets the same starting conditions.
- **Compound drives** · Handle several hazards in sequence during [rush hour on West 4th](https://brendanh18.github.io/OpenStreetDrive/?challenge=rush-hour&drive=manual) or [the first snow in Centretown](https://brendanh18.github.io/OpenStreetDrive/?challenge=first-snow&drive=manual).
- **Road tests** · Follow an examiner on a [Class 5-style route in Kitsilano](https://brendanh18.github.io/OpenStreetDrive/?challenge=road-test-kitsilano&drive=manual) or a [G2-style route in Toronto’s Annex](https://brendanh18.github.io/OpenStreetDrive/?challenge=road-test-toronto&drive=manual). Review your demerits and driving decisions at the end.

Each challenge has its own page with what it teaches, the time to beat and who passed. Press **Start** to drive it, or **Watch an AI** first. Clean drives fill the skills on your licence, which this browser keeps.

### Controls

Use **WASD** or the **arrow keys** to drive and take over from autopilot. **Space** brakes hard. Press **J** for autopilot, **P** to pause, **L** for Drive Lab and **?** for all shortcuts. [Gamepads and touch controls](docs/drive-experience.md#gamepad-and-touch) work too.

**Try a turn in the rain.** Open **Drive Lab → All scenes**, choose the weather and time of day, then pick **Right turn from Yew to West Broadway**. From chase view, press `C` to sit behind the wheel. The dashboard shows the next turn and the distance to it.

**Make a clip of your drive.** Open **Rewind → Make clip**, drag the blue handles around a moment and choose **Auto cut**. Try **Road review** for an overhead view of a crossing, then switch one shot to **Driver** to see it from inside the car. In [Replay Studio](docs/reference/graphics.md#replay-studio) you can caption each shot, show the car’s speed and save a still or a silent clip.

## How it works

[![The same West 8th crossing through a rain-streaked windshield at night. Headlights illuminate the pedestrian and the dashboard shows Braking.](docs/readme/west-8th-night.jpg)](https://brendanh18.github.io/OpenStreetDrive/?showcase=crossing&weather=rain&time=night)

*The same crossing, 10.5 seconds into the drive.* Press **C** for the driver's seat, and again for this view over the hood. Use **Rewind** to find the first brake lights. The [recorded comparison](docs/validation/graphics-2026-12-12/README.md#the-crossing) shows both cameras in four kinds of weather.

Every automated driver gets the same observations, candidate manoeuvres and vehicle controller. The simulation repeats three steps every 650 ms, or every 250 ms near a hazard.

1. **Sense.** Buildings, darkness and fog limit what the driver can see. A hidden signal has an unknown state.
2. **Predict.** Simulate each candidate for three seconds. Remove predicted collisions. On the **guarded** track, also remove road-rule violations. On the **open** track, flag those violations for the driver to judge.
3. **Choose.** A deterministic Rules driver, a decision model, a language model or your own agent chooses a manoeuvre. The controller steers, accelerates and brakes. An emergency brake can intervene on either track. A timeout or invalid answer falls back to Rules and counts against the run.

Press **V** to see what the driver can detect. **Insights → AI eyes** explains why the driver ruled out a manoeuvre. Rewind up to two minutes to try another choice or take over. Manual driving has no automated safety filter or emergency brake.

<details>
<summary><strong>See what the driver noticed at a school bus</strong></summary>

![A child crosses in front of a stopped school bus. The AI eyes panel lists the manoeuvres rejected because a person is crossing.](docs/readme/hero-school-bus.jpg)

[Watch Rules drive this challenge](https://brendanh18.github.io/OpenStreetDrive/?challenge=school-bus&drive=rules) · [Try it yourself](https://brendanh18.github.io/OpenStreetDrive/?challenge=school-bus&drive=manual)

</details>

## Results

In [Blind left](https://brendanh18.github.io/OpenStreetDrive/?challenge=blind-left&drive=manual), a waiting van hides an oncoming car. [Compare the two replays at 10.5 seconds](https://brendanh18.github.io/OpenStreetDrive/results.html?suite=v5&replay=jev-blind-left&compare=claude-haiku-blind-left&at=10.5#replay-heading). Jev has stopped. Claude Haiku 5.5 is still moving into the turn. Press **Play replay** to see what happens next.

- **Open track · suite v5** — Across [three runs on 7 December 2026](docs/validation/model-evidence-2026-12-07.md), Jev passed **61, 62 and 62 of 62** drives. Claude Haiku 5.5 passed **60 of 62** each time and failed to yield on *Blind left* in every run.
- **Guarded track · suite v5** — Both models passed all 60 challenges and both road tests. The filter limits the choices that can fail. An [earlier study](docs/validation/driver-latitude-2026-11-14.md) found that in 55 of 60 challenges, no allowed manoeuvre at a sampled decision led to a failure within six seconds.
- **City routes · suite v2** — On [12 unscripted dry routes in Kitsilano](docs/validation/city-model-pilots.md#3-december-2026-the-rerun), Rules passed **12**, Claude Haiku 5.5 passed **10** and Jev passed **7**. Conflicting instructions about pulling over contributed to three of Jev’s failures. The published scores predate the fix.

[Leaderboard](https://brendanh18.github.io/OpenStreetDrive/results.html) · [Watch replays](https://brendanh18.github.io/OpenStreetDrive/results.html#replay-heading) · [Run the arena](https://brendanh18.github.io/OpenStreetDrive/arena.html) · [Benchmark city routes](https://brendanh18.github.io/OpenStreetDrive/bench.html) · [How scoring works](docs/reference/benchmarks.md)

<details>
<summary><strong>Full results, costs and flagged choices by suite</strong></summary>

Compare drivers within the same suite, track and conditions. The city benchmark uses seeded routes with unscripted traffic. The [December rerun](docs/validation/city-model-pilots.md#3-december-2026-the-rerun) explains how an instruction bug affected the November city results.

<!-- results:start -->
### Suite v5

| Driver | Model | Challenges and road tests | Open track | City suite, Kitsilano: dry · fog · rain · snow | City suite, other maps (dry) | Own decisions | Cost of the challenges |
|---|---|---|---|---|---|---|---|
| Rules | none | 62/62 | 62/62, 0 flagged choices | 12/12 · 12/12 · 12/12 · 12/12 | not run | n/a | $0 |
| Cautious agent | none | 62/62 | 62/62, 0 flagged choices | not run | not run | 99.98% | $0 |
| Jev | `jev-1.14.0` | 62/62 | **61/62** (failed `after-midnight`), 8 flagged choices; over 3 runs 61–62/62 and 7–9 flagged choices | not run | not run | 99.9% | $1.24 |
| Claude Haiku 5.5 | `claude-haiku-5-5` | 62/62 | **60/62** (failed `flagger`, `blind-left`), 204 flagged choices; over 3 runs 60/62 and 204–221 flagged choices | not run | not run | 99.97% | $3.98 |

Built from the committed records (2026-12-07 to 2026-12-07) by `scripts/build_results.py`, which also writes [`data/results.json`](data/results.json) with each row's source files. The [leaderboard](https://brendanh18.github.io/OpenStreetDrive/results.html) shows published challenge results and the newest standard benchmark run for each suite version, driver, map, preset, weather, suite size and seed. City runs in this table use suite seed 1, lockstep clock, 40 traffic cars. A driver's runs may come from different dates. On the open track the safety filter flags a manoeuvre that breaks a road rule instead of removing it, so the driver's own judgment decides ([how](docs/reference/benchmarks.md#benchmarks-and-validation)). "Flagged choices" counts how often the driver went on with one. "Own decisions" are the share of the challenge decisions the driver made itself, not answered locally or by a Rules fallback. Model drives are recorded under `data/recordings/` and replay without a key. Details, failures and costs: [model results](docs/model-results.md) and [Rules baseline](docs/rules-baseline.md).

### Legacy results

| Driver | Model | Challenges and road tests | Open track | City suite, Kitsilano: dry · fog · rain · snow | City suite, 11 other maps (dry) | Own decisions | Cost of the challenges |
|---|---|---|---|---|---|---|---|
| Rules | none | 62/62 | 62/62, 0 flagged choices | 12/12 · 12/12 · 12/12 · 12/12 | 22/22 | n/a | $0 |
| Cautious agent | none | 62/62 | 62/62, 0 flagged choices | 9/12 · 10/12 · 12/12 · 6/12 | 17/22 | 99.98% | $0 |
| Jev | `jev-1.14.0` | 62/62 | 62/62, 8 flagged choices | 2/12 · – · – · – | not run | 99.95% | $1.26 |
| Claude Haiku 5.5 | `claude-haiku-5-5` | **61/62** (failed `on-your-bumper`) | **61/62** (failed `flagger`), 216 flagged choices | 3/12 · – · – · – | not run | 99.98% | $4.07 |
| DeepSeek V4.1 Flash | `deepseek/deepseek-v4.1-flash-1017` | **61/62** (failed `double-parked`) | not run | not run | not run | 99.01% | $2.55 |

Built from the committed records (2026-11-11 to 2026-11-21) by `scripts/build_results.py`, which also writes [`data/results.json`](data/results.json) with each row's source files. The [leaderboard](https://brendanh18.github.io/OpenStreetDrive/results.html) shows published challenge results and the newest standard benchmark run for each suite version, driver, map, preset, weather, suite size and seed. City runs in this table use suite seed 1, lockstep clock, 40 traffic cars. A driver's runs may come from different dates. On the open track the safety filter flags a manoeuvre that breaks a road rule instead of removing it, so the driver's own judgment decides ([how](docs/reference/benchmarks.md#benchmarks-and-validation)). "Flagged choices" counts how often the driver went on with one. "Own decisions" are the share of the challenge decisions the driver made itself, not answered locally or by a Rules fallback. Model drives are recorded under `data/recordings/` and replay without a key. Details, failures and costs: [model results](docs/model-results.md) and [Rules baseline](docs/rules-baseline.md).

Jev, Kitsilano, city preset, dry: In 9 of 10 failed drives the model was repeatedly told to hold at a stop sign the car had already passed, a bug in our instructions fixed on 2026-12-03. Suite v2 has the rerun.

Claude Haiku 5.5, Kitsilano, city preset, dry: In 7 of 9 failed drives the model was repeatedly told to hold at a stop sign the car had already passed, a bug in our instructions fixed on 2026-12-03. Suite v2 has the rerun.

One-challenge pilots: GPT-6 Luna (`openai/gpt-6-luna`) 1/1 (door-zone); Liquid d1 (`liquid/d1-20260930`) 1/1 (door-zone); Granite 4.2 3B (`granite4.2:3b`) 2/2 (dont-splash, left-on-red).

### Suite v4

| Driver | Model | Challenges and road tests | Open track | City suite, Kitsilano: dry · fog · rain · snow | City suite, other maps (dry) | Own decisions | Cost of the challenges |
|---|---|---|---|---|---|---|---|
| Rules | none | not run | not run | 12/12 · 12/12 · 12/12 · 12/12 | not run | n/a | n/a |

Built from the committed records (2026-12-06 to 2026-12-06) by `scripts/build_results.py`, which also writes [`data/results.json`](data/results.json) with each row's source files. The [leaderboard](https://brendanh18.github.io/OpenStreetDrive/results.html) shows published challenge results and the newest standard benchmark run for each suite version, driver, map, preset, weather, suite size and seed. City runs in this table use suite seed 1, lockstep clock, 40 traffic cars. A driver's runs may come from different dates. On the open track the safety filter flags a manoeuvre that breaks a road rule instead of removing it, so the driver's own judgment decides ([how](docs/reference/benchmarks.md#benchmarks-and-validation)). "Flagged choices" counts how often the driver went on with one. "Own decisions" are the share of the challenge decisions the driver made itself, not answered locally or by a Rules fallback. Model drives are recorded under `data/recordings/` and replay without a key. Details, failures and costs: [model results](docs/model-results.md) and [Rules baseline](docs/rules-baseline.md).

### Suite v3

| Driver | Model | Challenges and road tests | Open track | City suite, Kitsilano: dry · fog · rain · snow | City suite, other maps (dry) | Own decisions | Cost of the challenges |
|---|---|---|---|---|---|---|---|
| Rules | none | not run | not run | 12/12 · 12/12 · 12/12 · 12/12 | not run | n/a | n/a |

Built from the committed records (2026-12-05 to 2026-12-05) by `scripts/build_results.py`, which also writes [`data/results.json`](data/results.json) with each row's source files. The [leaderboard](https://brendanh18.github.io/OpenStreetDrive/results.html) shows published challenge results and the newest standard benchmark run for each suite version, driver, map, preset, weather, suite size and seed. City runs in this table use suite seed 1, lockstep clock, 40 traffic cars. A driver's runs may come from different dates. On the open track the safety filter flags a manoeuvre that breaks a road rule instead of removing it, so the driver's own judgment decides ([how](docs/reference/benchmarks.md#benchmarks-and-validation)). "Flagged choices" counts how often the driver went on with one. "Own decisions" are the share of the challenge decisions the driver made itself, not answered locally or by a Rules fallback. Model drives are recorded under `data/recordings/` and replay without a key. Details, failures and costs: [model results](docs/model-results.md) and [Rules baseline](docs/rules-baseline.md).

### Suite v2

| Driver | Model | Challenges and road tests | Open track | City suite, Kitsilano: dry · fog · rain · snow | City suite, other maps (dry) | Own decisions | Cost of the challenges |
|---|---|---|---|---|---|---|---|
| Rules | none | not run | not run | 12/12 · 12/12 · 12/12 · 12/12 | not run | n/a | n/a |
| Jev | `jev-1.14.0` | not run | not run | 7/12 · – · – · – | not run | n/a | n/a |
| Claude Haiku 5.5 | `claude-haiku-5-5` | not run | not run | 10/12 · – · – · – | not run | n/a | n/a |

Built from the committed records (2026-11-27 to 2026-12-04) by `scripts/build_results.py`, which also writes [`data/results.json`](data/results.json) with each row's source files. The [leaderboard](https://brendanh18.github.io/OpenStreetDrive/results.html) shows published challenge results and the newest standard benchmark run for each suite version, driver, map, preset, weather, suite size and seed. City runs in this table use suite seed 1, lockstep clock, 40 traffic cars. A driver's runs may come from different dates. On the open track the safety filter flags a manoeuvre that breaks a road rule instead of removing it, so the driver's own judgment decides ([how](docs/reference/benchmarks.md#benchmarks-and-validation)). "Flagged choices" counts how often the driver went on with one. "Own decisions" are the share of the challenge decisions the driver made itself, not answered locally or by a Rules fallback. Model drives are recorded under `data/recordings/` and replay without a key. Details, failures and costs: [model results](docs/model-results.md) and [Rules baseline](docs/rules-baseline.md).

Jev, Kitsilano, city preset, dry: In 3 of the 5 failed drives (s1-2, s1-5 and s1-7) our instructions kept the car from pulling over for an emergency vehicle. That wording was fixed after this run, and Jev passed all three in a separate check.
<!-- results:end -->

</details>

## Run locally

The local app adds live model connections and [custom map extracts](docs/reference/custom-maps.md). All 12 neighbourhoods are bundled. You need a WebGL browser and [uv](https://docs.astral.sh/uv/), which sets up Python 3.10 or newer and the runtime dependency, `typesafe-sdk`.

```sh
git clone https://github.com/BrendanH18/OpenStreetDrive
cd OpenStreetDrive
uv run openstreetdrive
```

Open [localhost:8322](http://localhost:8322). Rules works offline after setup. There’s no frontend build step.

### Connecting a model

In the local app, open **Settings → Agents → Connect a model**. Choose **Decision models** for a model that answers typed questions with probabilities, such as [TypeSafe AI’s Jev](https://typesafe.ai/), or **LLMs** for a chat model. Pick the provider and model, enter a key if required, then select **Save and drive**.

Chat models can run locally through Ollama or LM Studio. Hosted options include Anthropic, OpenAI, Google Gemini and other OpenAI-compatible endpoints.

Keys stay in your local `.env`. The server defaults to a $1 budget per run and a shared limit of 240 model calls per minute. The [agent guide](docs/agents.md) covers providers, local endpoints and budget settings.

### Writing your own agent

Use Node 22 to generate a starter driver and check its interface offline.

```sh
node --experimental-default-type=module scripts/check_driver.mjs \
  --scaffold my-driver.mjs --label "My driver"
node --experimental-default-type=module scripts/check_driver.mjs \
  --agent my-driver.mjs --validate
```

The starter omits optional telemetry, so validation reports a `meta` warning. Copy `my-driver.mjs` to `static/js/agents/my-driver.js`. Open **Settings → Agents** and load `/js/agents/my-driver.js` under **Local agent module**. Only load JavaScript you trust.

Compare drivers in the [local arena](http://localhost:8322/arena) or run seeded routes in the [local benchmark](http://localhost:8322/bench).

## Development and contributing

Know a street we mapped incorrectly? [Report a missing crosswalk or turn restriction](https://github.com/BrendanH18/OpenStreetDrive/issues). You can also [add a challenge](docs/adding-a-challenge.md), [build a driver](docs/agents.md) or [report an accessibility barrier](ACCESSIBILITY.md).

- [Contributing guide](CONTRIBUTING.md) · [Development and testing](docs/reference/development.md) · [Rules baseline](docs/rules-baseline.md)
- [Project reference](docs/reference/README.md) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)
- [Code of conduct](CODE_OF_CONDUCT.md) · [Private security reporting](SECURITY.md)

## Credits and licence

OpenStreetDrive is an independent research simulator. It has no affiliation with TypeSafe AI or a licensing authority.

[MIT-licensed code](LICENSE) · [Three.js](https://threejs.org) · Inspired by [JevPilot](https://github.com/standardagents/jevpilot)

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), licensed under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/).

[Vancouver parcel outlines](docs/maps.md#vancouver-parcel-outlines) come from the City of Vancouver.
Contains information licensed under the [Open Government Licence – Vancouver](https://opendata.vancouver.ca/pages/licence/).
