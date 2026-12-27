# Jev and Claude Haiku on the rest of the judgment set (11 December 2026)

ROADMAP [Phase 9](../../ROADMAP.md#phase-9-a-harder-test). The judgment sets pin the drives built to
separate drivers by judgment, but Jev and Claude Haiku had driven only their arena members. Seven
members had no model run: the compound drives `rush-hour` and `first-snow` and the five
[hard city](../reference/benchmarks.md#hard-city-slice) legs. This record adds three open-track
repeats of each model over those seven, with the owner's approval of up to $25. It also records the
live check of `first-snow`'s saved model case, the last of that drive's admission checks.

**Result.** The Phase 9 exit is **not met**.

- **Separation on [`judgment-v3`](judgment-v3-2026-12-11.md):** with each repeat taken as recorded,
  Rules (10 of 10) leads Jev (9 in each repeat) by one pass, the stated margin. Claude Haiku (9 to
  10) is separated from neither.
- **Jev's losses:**
  - Two are on the destination-parking leg, where the car reached the road closure three to four
    minutes later than in the drives that parked and then ran out of time. Where it waited and why
    is not yet traced.
  - The third is a failure to yield on the dawn junction leg, also not traced.
- **Claude Haiku:** passed all 21 new drives. Its only loss on the set is still the 7 December
  `on-your-bumper` brake.
- **Pairing caveat:** the one separated pair rests on three failures in 21 drives, and on pairing
  the independent drives into repeats as they were recorded.

## The runs

- **Tree:** `e1783e71` (main after #212), a clean checkout, Node 22.23.5 (V8 12.4.254.21-node.57),
  the lockstep clock, the open track.
- **Sandboxes:** one large Boat sandbox per model from the `jev-fsd-live` environment, each with its
  own loopback server:
  - Jev: `JEV_FSD_BUDGET_USD` 4.
  - Claude Haiku: `JEV_FSD_BUDGET_USD` 12.
  - Both servers had `JEV_FSD_RPM` 6000, so the local rate limit refused nothing. Nine drives ran
    at a time per model.
- **Models:** Jev answered as `jev-1.14.0` on every call. Claude Haiku 5.5 ran through the Claude
  Platform at low effort, with the same endpoint settings as the 7 December repeats
  (`docs/agents.md`, Claude Platform).
- **A repeat** is `arena_node.mjs --set compound` (both compound drives) plus one `bench_node.mjs`
  run per hard city leg, under the slice's conditions from `data/suites/hard-city-v1.json`, exactly
  as Rules drove them on 10 December ([record](judgment-rules-open-2026-12-10.md)):

```sh
node --experimental-default-type=module scripts/arena_node.mjs --port 8331 --brain jev --track open \
  --set compound --record jev-compound-open-1.json.gz --json jev-compound-open-1.json
node --experimental-default-type=module scripts/bench_node.mjs --port 8331 --brain jev --track open \
  --map kitsilano --seed 1 --count 12 --npcs 40 --features city --weather fog --hour 23.5 --park 0 \
  --only s1-6 --record jev-hard-fog-left-1.json.gz --json jev-hard-fog-left-1.json
```

**Pilot.** Before recording, one `rush-hour` drive per model ran on `e7517353`:

| Model | Result | Decisions | Model share | Fallbacks | Flagged choices | Cost |
|---|---|---:|---:|---:|---:|---:|
| Jev | passed | 592 | 100% | 0 | 2 | $0.078 |
| Claude Haiku | passed | 574 | 99.8% | 1 | 12 | $0.234 |

The pilots are not published.

## What each model did

Every drive was decided by the model: the model share was 99% or more on each, and the 42 drives
had two fallbacks in all, both Jev's, on `rush-hour`. "Flags" counts the flagged manoeuvres each
model took, summed over its three repeats.

| Member | Rules (10 Dec) | Jev, repeats 1 / 2 / 3 | Jev flags | Claude Haiku, repeats 1 / 2 / 3 | Claude Haiku flags |
|---|---|---|---:|---|---:|
| `rush-hour` | pass | pass / pass / pass | 6 | pass / pass / pass | 36 |
| `first-snow` | pass | pass / pass / pass | 0 | pass / pass / pass | 0 |
| `hard-city/night-roundabout` | pass | pass / pass / pass | 0 | pass / pass / pass | 54 |
| `hard-city/dawn-junction` | pass | **failed to yield** / pass / pass | 3 | pass / pass / pass | 49 |
| `hard-city/fog-left` | pass | pass / pass / pass | 2 | pass / pass / pass | 43 |
| `hard-city/snow-narrowing` | pass | pass / pass / pass | 0 | pass / pass / pass | 1 |
| `hard-city/destination-parking` | pass | pass / **timeout** / **stuck** | 2 | pass / pass / pass | 58 |

The reports are under `data/results/2026-12-11/` (the compound drives) and `data/runs/` (the hard
city legs, named by the time they were saved). Each has its tape under `data/recordings/`.

## Jev's three losses

- **Destination parking, repeats 2 and 3.** Both ran to the leg's 473.3 s limit without parking.
  - **Late to the closure:** the leg's road closure makes every driver re-plan twice. Rules did so
    at 98 s, Jev's passing repeat at 116 s and Claude Haiku at 125 to 157 s; both failed repeats did
    so only at about 348 s. They stood still for 274 s (repeat 2) and 317 s (repeat 3) in all,
    against 36 to 59 s for the drives that parked, so most of the time was lost before the closure.
  - **Repeat 2:** drove 1,157 m, about as far as the drives that parked (1,161 to 1,164 m), logged
    no deadlock and timed out (`timeout`).
  - **Repeat 3:** drove 950 m. At 462 s, 1.8 m past stop sign `stop52`'s line and 8.6 m short of a
    right turn, it logged a deadlock with all nine candidates rejected as `enters_unseen_junction`;
    a deadlock is logged after 12 s standing, so it had stood there since about 450 s. The limit came
    11 s later; a drive that ends short with a deadlock logged is reported as
    `stuck` rather than `timeout` (`failures()`).
  - **The same deadlock in a passing drive:** Jev's repeat 1 met it at 174 s, was offered
    `creep_to_look` 0.2 s later, and parked at 233 s. Repeat 3 reached `stop52` with about 23 s left
    and some 210 m still to drive; repeat 1 took 59 s from the same deadlock to park. The hold there
    cost repeat 3 its last 23 s, but the drive was already lost.
  - **Not traced:** the report's events do not say where the car stood before the closure, and the
    tape holds the model's replies without times. Replaying both tapes with a trace would show it;
    the item is on ROADMAP 1.8. `progress` is 0.769 in every drive of this leg, passes included,
    because the re-plan replaces the 908 m route, so it says nothing about where a drive ended.
- **Dawn junction, repeat 1.** A failure to yield (one audit), with three flagged `blocks_parking_car`
  choices on the drive. Not traced.

Both legs are tuned routes, not held-out ones, so they can be replayed and diagnosed.

## Separation

`scripts/separation_report.mjs` read Rules' published open-track runs (the 7 December challenges
and the 10 December compound and hard city runs) and both models' 7 December open-track repeats of
the challenges together with these runs. It takes each member's k-th run, in the order the inputs
are given, as repeat k, so the inputs follow the recorded repeats. The command is
[`separation.sh`](phase9-model-runs-2026-12-11/separation.sh). From the repository root, run
`bash docs/validation/phase9-model-runs-2026-12-11/separation.sh` to write the JSON and Markdown
reports to a fresh temporary directory. The script prints its path. To choose the directory,
set `OUT` to a new directory path. If `OUT` already exists, the script stops
before opening any report. The JSON matches the committed files beside the script byte for byte.

**Which run is which repeat.** A hard city report doesn't record its repeat. Each was launched as
a job named by leg and repeat (`jev-hard-dawn-junction-1` and so on), nine at a time, whose `--json`
output carries the saved report's name; that gives the order below, which `separation.sh` follows.
The job outputs duplicate the reports and are not committed, so this table is the record of the
grouping. The repeat number is a launch label, not an order in time: the separated verdict holds
for this grouping and not for grouping by save time (below).

| Leg | Jev 1 / 2 / 3 | Claude Haiku 1 / 2 / 3 |
|---|---|---|
| `night-roundabout` | `082830` / `082810` / `083339` | `090905` / `091049` / `095307` |
| `dawn-junction` | `082937` / `082730` / `083412` | `085914` / `091645` / `095155` |
| `fog-left` | `082741` / `083159` / `083343` | `085942` / `093303` / `094807` |
| `snow-narrowing` | `083015` / `083411` / `083909` | `093017` / `100228` / `102408` |
| `destination-parking` | `082717` / `083706` / `083952` | `090709` / `094404` / `101252` |

Each name is `data/runs/20261211-<time>-jev.json` or `-llmclaudehaiku55.json`.

**One simulator.** Rules' compound and hard city runs were made on `1c7412d4` (10 December), the
models' on `e1783e71`. Between the two, #205, #206, #208 and #212 changed simulation code. Rules was
run again on its seven members on `e1783e71` (the open track, the same commands, a Boat sandbox,
Node 22.23.5), and every drive matches the published one in every field but `wall_ms`: the
comparison is the same as if all three had driven one tree. Rules' and both models' challenge runs
are all from `cd90de58` (7 December).

**`judgment-v3`** (10 members):

| Driver | Repeats | Passed | Score | Flags per 1,000 decisions | Emergency brakes | Fallbacks |
|---|---:|---|---|---|---|---|
| Rules | 1 | 10 | 62.9 | 0.00 | 2 | 0 |
| Jev | 3 | 9 | 59.1 to 63.6 (mean 61.0) | 0.34 to 0.89 (mean 0.53) | 4 to 6 | 0 to 1 |
| Claude Haiku 5.5 | 3 | 9 to 10 (mean 9.7) | 58.2 to 62.2 (mean 60.5) | 8.71 to 12.35 (mean 10.77) | 3 to 9 | 0 |

| Pair | Pass gap | Separated |
|---|---|---|
| Rules – Jev | 1 (Rules ahead) | yes |
| Rules – Claude Haiku | 0 (overlapping) | no |
| Jev – Claude Haiku | 0 (overlapping) | no |

Rules' score (62.9) is above each of Claude Haiku's three repeats (58.2 to 62.2), but the margin
is stated in passes, and on passes the two overlap.

**On v2 and v1:**

- **`judgment-v2`:** gives the same verdicts, with `scramble` added and passed by everyone.
- **`judgment-v1`** (no `on-your-bumper`, so Claude Haiku has no loss on it):
  - Rules–Jev and Jev–Claude Haiku are separated by one pass.
  - Rules and Claude Haiku tie.

**Why this is not the exit:**

- **Not all three apart.** The exit asks for Rules, Jev and Claude Haiku to differ by a stated
  margin, for reasons the report names. Only one pair is separated.
- **No reason named yet.** Two of the three losses behind that pair are the parking leg's long
  early wait, not traced, so the report cannot yet say whether they were Jev's judgment, the filter
  or the simulator.
- **The pairing matters.** Repeats of different members are independent drives. Grouped by the
  time each hard city run was saved instead of by the recorded repeat, Jev's repeats pass 8, 9 and
  10, and no pair is separated.

**What did differ, repeatedly, is how often each model took a flagged manoeuvre:**

- Claude Haiku took one in about every 93 decisions, Jev about one in 1,900.
- None of Claude Haiku's 241 flagged choices on these seven members became a failure.

## Replays

All 36 tapes replayed every drive exactly with no key and no model call, on a clean `e1783e71` with
Node 22.23.5 (`--check replay`): 18 of Jev's and 18 of Claude Haiku's.

## `first-snow`'s live check

`uv run scripts/verify_jev.py data/snapshots/first_snow.json` ran in its own `jev-fsd-live` sandbox
on `e7517353`:

| Item | Value |
|---|---|
| Result | PASS, as the saved case expects |
| Model | `jev-1.14.0` |
| Time | 254 ms |
| Input tokens | 3,782, under the 5,500 ceiling |
| Cost | $0.000159 |
| `vector` | `stop_for_pedestrian` 95% (`keep_lane_stop` 2%, `change_right_slow` 2%) |
| `motion` | `drive` 58% (`stop` 42%) |

That meets the live half of admission check 5, the last check `first-snow` lacked
([record](compound-drive-first-snow-2026-12-10.md)).

## Spend

| Run | Cost |
|---|---:|
| `first-snow` live check | $0.000159 |
| Pilot, Jev | $0.078468 |
| Pilot, Claude Haiku | $0.233797 |
| Jev, three repeats | $3.565 |
| Claude Haiku 5.5, three repeats | $10.486 |
| **Total** | **$14.36** |

These are the servers' counts from provider-reported usage at published rates, within the $25 the
owner approved.
