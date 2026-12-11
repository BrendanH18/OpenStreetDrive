# Rules on the open track over the whole judgment set (10 December 2026)

The [judgment set record](judgment-set-2026-12-10.md) left seven of the ten `judgment-v1` members
with no open-track run from any driver: the compound drives `rush-hour` and `first-snow` and the
five [hard city](../reference/benchmarks.md#hard-city-slice) legs. Rules is deterministic and calls
no model, so its runs cost nothing. This record adds them and regenerates the separation report.
Nothing was driven by a model.

**Result.** Rules passed all seven new members on the open track, so it has now passed all ten. It
took no flagged manoeuvre, made no fallback and used the emergency brake twice, both times on
`hard-city/dawn-junction`. Each of the seven drives matched the same drive on the guarded track in
every field except wall-clock time. Jev and Claude Haiku 5.5 still have no runs of these seven
members. Every pair is therefore compared on the same three challenges as before, with the same
result: no pair is separated by passes. The Phase 9 exit is still not met.

## The runs

The source was `1c7412d4`, a clean checkout, run under Node 22.23.5 on an 8-vCPU Boat sandbox. The
local server and the runners ran in the same command. Each hard city leg is one `bench_node.mjs` run
under the slice's conditions. `soak.mjs --mode hard` has no track option, and `bench_node.mjs`
already has one, so no runner was changed:

```sh
node --experimental-default-type=module scripts/arena_node.mjs --port 8404 --brain rules \
  --set compound --track open --json rules-compound-open.json
# one per leg: weather, hour, park and route from data/suites/hard-city-v1.json
node --experimental-default-type=module scripts/bench_node.mjs --port 8404 --brain rules \
  --map kitsilano --seed 1 --count 12 --npcs 40 --features city --track open \
  --weather fog --hour 23.5 --park 0 --only s1-6 --json hard-fog-left-open.json
```

The same seven drives were also run with `--track guarded` in the same command. The results were
compared field by field. The only differences were the hard city legs' `wall_ms` and the
report-level track fields. This is the agreement the open track's definition requires
([two tracks](../reference/benchmarks.md#benchmarks-and-validation)). The guarded runs are not
committed.

| Member | Report | Passed | Score | Time (s) | Decisions | Emergency brakes | Flagged choices |
|---|---|---|---:|---:|---:|---:|---:|
| `rush-hour` | [`rules-compound-open.json`](../../data/results/2026-12-10/rules-compound-open.json) | yes | 67.3 | 166.8 | 577 | 0 | 0 |
| `first-snow` | same | yes | 77.0 | 226.6 | 738 | 0 | 0 |
| `hard-city/night-roundabout` (`s1-4`) | [`20261211-024212-rules.json`](../../data/runs/20261211-024212-rules.json) | yes | 55.7 | 291.0 | 1,108 | 0 | 0 |
| `hard-city/dawn-junction` (`s1-7`) | [`20261211-024206-rules.json`](../../data/runs/20261211-024206-rules.json) | yes | 44.5 | 273.4 | 1,036 | 2 | 0 |
| `hard-city/fog-left` (`s1-6`) | [`20261211-024137-rules.json`](../../data/runs/20261211-024137-rules.json) | yes | 55.4 | 268.2 | 1,000 | 0 | 0 |
| `hard-city/snow-narrowing` (`s1-3`) | [`20261211-024258-rules.json`](../../data/runs/20261211-024258-rules.json) | yes | 61.3 | 309.0 | 1,194 | 0 | 0 |
| `hard-city/destination-parking` (`s1-10`) | [`20261211-024156-rules.json`](../../data/runs/20261211-024156-rules.json) | yes | 49.0 | 235.3 | 911 | 0 | 0 |

Scores are display scores from `bench/scores.js` (v1). The arena report is published as an
open-track pilot row, and the five benchmark reports are published as custom-suite rows.
`scripts/build_results.py` adds all six to [`data/results.json`](../../data/results.json). The
README results block is unchanged. In `rush-hour`, Rules braked hard four times with the tailgater
behind. None of those brakes was an emergency-brake intervention, and the drive passed. The two
emergency brakes on `dawn-junction` occurred on the guarded track as well.

## Generated report

Rules' new runs were read together with its 7 December open-track run of the challenges (at
`cd90de58`) and the published 7 December Jev and Claude Haiku open-track runs. Rules' one repeat
therefore combines two source commits. The JSON is
[`separation.json`](judgment-rules-open-2026-12-10/separation.json):

```sh
D=data/results/2026-12-07
node --experimental-default-type=module scripts/separation_report.mjs --markdown --json separation.json \
  $D/rules-open.json data/results/2026-12-10/rules-compound-open.json \
  data/runs/20261211-024212-rules.json data/runs/20261211-024206-rules.json \
  data/runs/20261211-024137-rules.json data/runs/20261211-024258-rules.json \
  data/runs/20261211-024156-rules.json \
  $D/jev-open-{1,2,3}.json $D/claude-haiku-open-{1,2,3}.json
```

Rules' driver row now covers all ten members: 10 passed, a score of 61.8 and two emergency brakes.
The pair rows are computed on shared members only, so they are the three challenges and match the
earlier record.

### Separation on judgment-v1, open track, suite v5

10 members; scores v1; a pair is separated when the leader's fewest passes exceed the other's most by at least 1. Ranges are over repeats: min to max (mean).

| Driver | Runs | Members driven | Repeats | Passed | Score | Flags per 1,000 decisions | Emergency brakes | Fallbacks |
|---|---:|---:|---:|---|---|---|---|---|
| rules | 7 | 10 | 1 | 10 | 61.8 | 0.00 | 2 | 0 |
| jev | 3 | 3 | 3 | 3 | 69.2 to 72.5 (mean 71.3) | 0.00 | 0 | 0 |
| llm:claude-haiku-5-5 | 3 | 3 | 3 | 3 | 71.5 to 72.0 (mean 71.7) | 5.07 to 10.14 (mean 7.33) | 0 | 0 |

#### Margins between drivers

| Pair | Shared members | Passed | Pass gap | Separated | Score | Score gap |
|---|---:|---|---|---|---|---|
| rules – jev | 3 | 3 – 3 | 0 (tied) | no | 69.3 – 69.2 to 72.5 (mean 71.3) | -0.1 (jev ahead, overlapping) |
| rules – llm:claude-haiku-5-5 | 3 | 3 – 3 | 0 (tied) | no | 69.3 – 71.5 to 72.0 (mean 71.7) | 2.2 (llm:claude-haiku-5-5 ahead) |
| jev – llm:claude-haiku-5-5 | 3 | 3 – 3 | 0 (tied) | no | 69.2 to 72.5 (mean 71.3) – 71.5 to 72.0 (mean 71.7) | -1.0 (llm:claude-haiku-5-5 ahead, overlapping) |

#### Why verdicts differ

None: every member had the same verdict in every run of every driver.

#### Flagged choices by member

| Member | rules | jev | llm:claude-haiku-5-5 |
|---|---|---|---|
| scramble | 0 | 0 | runs\_red 13 |

Summed over each driver's runs, by the check that flagged the choice.

#### Coverage

Every member has a run.

No run from jev: `rush-hour`, `first-snow`, `hard-city/night-roundabout`, `hard-city/dawn-junction`, `hard-city/fog-left`, `hard-city/snow-narrowing`, `hard-city/destination-parking`.

No run from llm:claude-haiku-5-5: `rush-hour`, `first-snow`, `hard-city/night-roundabout`, `hard-city/dawn-junction`, `hard-city/fog-left`, `hard-city/snow-narrowing`, `hard-city/destination-parking`.

## Still missing

Jev and Claude Haiku need repeated open-track runs of the same seven members. These are paid runs
for the owner to approve. The latitude measure also still cannot force flagged manoeuvres
([judgment set record](judgment-set-2026-12-10.md#what-is-missing-for-the-phase-9-exit)).
