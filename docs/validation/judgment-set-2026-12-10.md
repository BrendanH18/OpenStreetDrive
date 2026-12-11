# A judgment set and how far apart the drivers are on it (10 December 2026)

ROADMAP [Phase 9](../../ROADMAP.md#phase-9-a-harder-test) exits when, "on a set built for it, Rules,
Jev and Claude Haiku differ by a stated margin over repeated runs (7.5), for reasons the report
names". This record builds that set, `judgment-v1`, and reports the margins the runs already
published give on it. Nothing was driven by a model and nothing was paid for.

**Result.** The set has ten members: the three challenges in which a manoeuvre other than the
emergency brake can fail, the two compound drives and the five hard city routes. Only the three
challenges have model runs, and every driver passed all three in every run. No pair is
separated by passes. On score, Claude Haiku 5.5 is ahead of Rules by 2.2 points with no overlap,
and Jev's range overlaps both. These score gaps come from hard brakes, not from judgment. The
Phase 9 exit is not met. It needs model runs on the compound drives and the hard city slice. A
latitude measure that also forces flagged manoeuvres would also change which drives the set
pins.

## The set

[`data/judgment/v1.json`](../../data/judgment/v1.json) is written by `scripts/build_judgment_set.mjs`
([reference](../reference/benchmarks.md#judgment-set-and-separation-report)). It is not a numbered
suite. It pins:

| Member | Kind | Map, seed | Why |
|---|---|---|---|
| `snow-stop` (Winter composure) | challenge | Toronto, 4042 | at 75 s, holding speed (`keep_lane_hold`) runs the stop sign |
| `scramble` (All walk) | challenge | Victoria, 32042 | at 68 and 69 s, holding speed (`keep_lane_hold`, `right_0.5_hold`) fails to yield to the all-walk |
| `amber-clear` (Keep going safely) | challenge | Kitsilano, 45042 | at 46.7 s, slowing (`keep_lane_slow`) enters on red |
| `rush-hour` (Rush hour on West 4th) | compound | Kitsilano, 63042 | every compound drive (3 ordinary points: `right_1_hold`, `right_1_target` brake hard with the tailgater behind, `stop_at_line` at 30.1 s enters on red) |
| `first-snow` (First snow in Centretown) | compound | Ottawa, 64042 | every compound drive (2 ordinary points: `left_0.5_hold` at 6 s and `keep_lane_cautious` at 7 s leave the pedestrian crossover before the far curb; [record](compound-drive-first-snow-2026-12-10.md)) |
| `hard-city/night-roundabout`, `dawn-junction`, `fog-left`, `snow-narrowing`, `destination-parking` | hard city | Kitsilano, seed 1 (`s1-4`, `s1-7`, `s1-6`, `s1-3`, `s1-10`) | the [hard city slice](../reference/benchmarks.md#hard-city-slice) with its weather, clock and parking |

Every member is driven on the open track. The arena members keep their authored version, and the
hard city legs keep the slice's map and route fingerprints.

## Latitude, 10 December

`scripts/driver_latitude.mjs` at its defaults (a decision sampled every second, the alternative
forced for 3 s, judged over 6 s) was run over every authored drive on both tracks. The source was
`d54cb584`, under Node 22.23.5. The run used 126 processes on a 16-vCPU Boat sandbox and took
1,238 s of wall time. `road-test-kitsilano` alone took 1,235 s. The full results are
[`latitude-guarded.json`](judgment-set-2026-12-10/latitude-guarded.json) and
[`latitude-open.json`](judgment-set-2026-12-10/latitude-open.json).

| Drives | Sampled decisions | Room to fail | Ordinary room to fail | Drives with ordinary room |
|---|---:|---:|---:|---:|
| 60 challenges | 3,042 | 28 | 4 | 3 |
| 2 road tests | 467 | 0 | 0 | 0 |
| compound drive (`rush-hour`) | 167 | 10 | 3 | 1 |
| compound drive (`first-snow`), measured after the merge | 227 | 2 | 2 | 1 |

The challenge counts are those of [14 November](driver-latitude-2026-11-14.md) to the decision, so
four rounds of simulator fixes have not moved them. The emergency brake alone fails in
`bridges-freeze-first` (17 points) and `on-your-bumper` (7). The road tests leave no sampled
decision a way to fail within six seconds. The branch with no forced choice replays the drive
exactly in 62 of 63 drives. As in November, `into-the-sun` is the exception.

**The open-track counts equal the guarded ones in every drive.** This is not because the open
track leaves no more room. The script wraps Rules' choice, and Rules is handed only the unflagged
manoeuvres (`rulesDecide` in `brain/brain.js`). On either track, the script therefore forces only
the manoeuvres the guarded filter would leave. The flagged manoeuvres that the open track offers
a model are never forced, so they are not measured. The definition says so in `rule.latitude_note`.

## The margins on it

The [published 7 December open-track runs](model-evidence-2026-12-07.md#open-track-repeats-75)
were used: three each of Jev (`jev-1.14.0`) and Claude Haiku 5.5, and Rules' one, all on suite
`v5` at `cd90de58`. The generated report is below and in
[`separation.json`](judgment-set-2026-12-10/separation.json):

```sh
D=data/results/2026-12-07
node --experimental-default-type=module scripts/separation_report.mjs --markdown \
  --json separation.json $D/rules-open.json $D/jev-open-{1,2,3}.json $D/claude-haiku-open-{1,2,3}.json
```

What the numbers say, and why:

- **No pair is separated by passes.** All three drivers passed all three challenges in every run.
  The 7 December failures were Claude Haiku on `blind-left`, `flagger` and `on-your-bumper` and Jev
  on `after-midnight`. None of those drives is a member: the latitude measure finds no ordinary
  room to fail in any of them.
- **The score gaps are hard brakes.** On `amber-clear`, a 136 m drive, one hard brake costs about
  8 points of the drive's score through comfort. Rules braked hard once and scores 76.3, as did
  Jev's second run (76.0). Claude Haiku never did and scores 84.5 in every run. On `scramble`,
  Claude Haiku braked hard four times to the others' two and scores 54.0 to 55.4, against Rules'
  57.1 and Jev's 55.8 to 57.4. Over three drives this puts Claude Haiku 2.2 points above Rules
  with no overlap. The Jev–Claude Haiku ranges overlap by 1.0 point. This is a comfort
  difference. It is not a difference in judgment.
- **Flags.** Claude Haiku went on with a manoeuvre flagged `runs_red` 13 times on `scramble` over
  its three runs, 3, 4 and 6 times. This is 5.1 to 10.1 flags per 1,000 decisions on the set.
  None became a violation. Jev and Rules took none.
- **Fallbacks and emergency brakes** were zero for every driver on the set.

## What is missing for the Phase 9 exit

- **Model runs on seven of the ten members.** No driver has an open-track run of `rush-hour` or
  `first-snow` (`arena_node.mjs --set compound --track open`) or of the five hard city legs on the open track.
  Jev and Claude Haiku each need repeats of both, and these are paid runs for the owner to approve.
  Rules needs one open-track run of each, which costs nothing. Rules drives the slice in CI on the
  guarded track, and the report keeps to the set's track. *Later on 10 December:* Rules' open-track
  runs of all seven were made. Rules passed all seven, matched its guarded drives and took no flagged
  manoeuvre ([record](judgment-rules-open-2026-12-10.md)).
- **A latitude measure that sees the open track.** All three of Claude Haiku's failing drives
  failed through manoeuvres that the latitude method cannot force. On `blind-left` it took 6 to 8
  choices flagged `fails_to_yield_to_oncoming` per run. On `flagger` it took 8 to 9 flagged
  `runs_flagger_stop`. On `on-your-bumper` it braked hard with a tailgater close behind, which
  the method counts only as emergency-brake room. To measure what the open track leaves a
  driver, `driver_latitude.mjs` would have to force the flagged candidates as well. A set built
  on that measure would be `judgment-v2`, and it would likely include `blind-left` and `flagger`.
  *Built later the same day* ([record](judgment-v2-2026-12-10.md)). Forced at one decision, a
  flagged manoeuvre leaves room to fail in `snow-stop`, `scramble`, `on-your-bumper` and
  `bridges-freeze-first`. No sampled one-decision trial fails `blind-left` or `flagger`, though
  flagged choices held for three seconds fail both.
  Timeouts (`flagger`, `after-midnight`) also need horizons longer than six seconds.
- **More members.** With three arena members, one drive decides a pass-count gap. The
  two compound drives and the five hard city legs are the seven members that runs can add now.

The second compound drive, `first-snow`, was merged after the first draft of this record. The
generator then added it to the set and measured its latitude on the merged tree (2 of 227, the same
as its own [record](compound-drive-first-snow-2026-12-10.md)), and the report below was generated
again ([how](../reference/benchmarks.md#judgment-set-and-separation-report)).

## Generated report: separation on judgment-v1, open track, suite v5

10 members; scores v1; a pair is separated when the leader's fewest passes exceed the other's most by at least 1. Ranges are over repeats: min to max (mean).

| Driver | Runs | Members driven | Repeats | Passed | Score | Flags per 1,000 decisions | Emergency brakes | Fallbacks |
|---|---:|---:|---:|---|---|---|---|---|
| rules | 1 | 3 | 1 | 3 | 69.3 | 0.00 | 0 | 0 |
| jev | 3 | 3 | 3 | 3 | 69.2 to 72.5 (mean 71.3) | 0.00 | 0 | 0 |
| llm:claude-haiku-5-5 | 3 | 3 | 3 | 3 | 71.5 to 72.0 (mean 71.7) | 5.07 to 10.14 (mean 7.33) | 0 | 0 |

### Margins between drivers

| Pair | Shared members | Passed | Pass gap | Separated | Score | Score gap |
|---|---:|---|---|---|---|---|
| rules – jev | 3 | 3 – 3 | 0 (tied) | no | 69.3 – 69.2 to 72.5 (mean 71.3) | -0.1 (jev ahead, overlapping) |
| rules – llm:claude-haiku-5-5 | 3 | 3 – 3 | 0 (tied) | no | 69.3 – 71.5 to 72.0 (mean 71.7) | 2.2 (llm:claude-haiku-5-5 ahead) |
| jev – llm:claude-haiku-5-5 | 3 | 3 – 3 | 0 (tied) | no | 69.2 to 72.5 (mean 71.3) – 71.5 to 72.0 (mean 71.7) | -1.0 (llm:claude-haiku-5-5 ahead, overlapping) |

### Why verdicts differ

None: every member had the same verdict in every run of every driver.

### Flagged choices by member

| Member | rules | jev | llm:claude-haiku-5-5 |
|---|---|---|---|
| scramble | 0 | 0 | runs\_red 13 |

Summed over each driver's runs, by the check that flagged the choice.

### Coverage

No run from any driver: `rush-hour`, `first-snow`, `hard-city/night-roundabout`, `hard-city/dawn-junction`, `hard-city/fog-left`, `hard-city/snow-narrowing`, `hard-city/destination-parking`.
