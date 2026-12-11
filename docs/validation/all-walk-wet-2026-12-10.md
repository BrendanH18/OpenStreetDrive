# Crossing behind a slow walker at the all-walk on a wet road (10 December 2026)

ROADMAP 1.8, the item the [first-snow record](compound-drive-first-snow-2026-12-10.md#what-was-tried-first)
reported and did not trace: Rules fails to yield at the Victoria all-walk (the `scramble` challenge)
when that challenge is driven in rain or snow. It passes in its authored dry weather.

## What happened

The challenge (`static/js/lab/challenges/scramble.js`) turns right from Wharf Street onto Government
Street at the scramble by the Empress. The car waits at the line through the all-walk, and two
people cross the diagonal towards the corner it turns round: one at an even pace, one
(`challenge_walker_2`) at 0.45 m/s, 0.52 m/s once on the crossing, who is still on the diagonal when
the car's light turns green. The diagonal is 19.9 m long and crosses the car's route 7.0 m past the
stop line.

Driven by Rules with only the weather changed (`evaluateChallenge(map, { ...challenge, weather })`),
the drive is the same in every weather up to the green at 66.0 s. The slow walker crosses the car's
path at 68.4 s. The car moves off, stops in the junction for the walker, and sets off again once
sensing no longer reports them:

| Weather | Stops short of the diagonal | First decision without the walker | Front crosses the diagonal | Speed | Walker from where it crosses | Audit |
|---|---:|---:|---:|---:|---:|---|
| dry (authored) | 3.27 m | 72.15 s | 74.00 s | 4.01 m/s | 3.12 m | passes |
| rain | 2.57 m | 71.97 s | 73.62 s | 3.33 m/s | 2.83 m | failed to yield |
| fog | — | — | 73.77 s | 3.87 m/s | 2.97 m | failed to yield |
| snow | 1.58 m | 72.07 s | 73.43 s | 2.51 m/s | 2.91 m | failed to yield |

The dry drive passes by 0.12 m, a quarter of a second of the walker's pace. On a wet road the car
takes longer to stop, stands closer to the diagonal, and so reaches it sooner after it sets off. The
fault does not need weather: on a dry road a walker at 0.42 m/s is passed at 2.96 m, and one at
0.38 m/s at 2.81 m.

## The cause

The car was wrong and the audit was right. The walker stepped off on the walk, the challenge's
lesson is to check for someone still finishing the diagonal, and the car's front crossed the
diagonal less than a lane's width behind them.

Two tests decided the same thing differently:

- **Sensing** (`crosswalkConflict`, `static/js/sim/pedestrians.js`) reports a pedestrian as in the
  car's way until they are 1.8 m past the route's line (`laneHalf`). After that `snap.pedestrian` is
  empty, the target speed is no longer held to zero, and no forward sim is checked against them
  (`pedCross` in `simulateAll` reads `snap.pedestrian`).
- **The audit** (`auditCrosswalks`, `static/js/sim/world.js`) counts the front bumper crossing the
  crossing at 0.3 m/s or more while the pedestrian is within 3.0 m of where it crosses, measured
  along the crossing.

Between 1.8 m and 3.0 m nothing held the car except the time it takes to set off and reach the
crossing. An ordinary walker (1.1 to 1.6 m/s, and 0.75 to 1.0 m/s for the unhurried, times 1.15 on a
crossing) covers that 1.2 m in about a second, well inside the time the car needs. The challenge's
walker needs 2.3 s. Rules made it worse with its first free choice: once the walker was dropped it
took `keep_lane_limit` and then `right_0.5_target`, half a metre towards the kerb the walker was
heading for, which crosses the diagonal about 0.2 m nearer to them.

Nothing in `isScramble`, the signal plan or the stopping distance was at fault: the car held the red
through the all-walk and stopped for the walker in every weather (in snow 0.42 m past its 2.0 m stop
point, still 1.58 m short of the diagonal).

## The fix

Each candidate's forward sim now makes the audit's own test, with the audit's numbers
(`simulateAll`, `static/js/brain/candidates.js`). For everyone the car has seen on a crossing (not
someone crossing mid-block, who must yield to traffic), a predicted front bumper that crosses their
crossing at 0.3 m/s or more, with them within 3.0 m of where it crosses when it does, sets the
existing `pedCross`. The pedestrian is taken to walk on at their present velocity and to be off the
crossing at its far end. The rejection is the existing `fails_to_yield_to_pedestrian`: no new
reason, no new wording, and the open track flags it as before.

The test itself moved into three exports of `static/js/sim/world.js` that the audit and the forward
sims share: `crossingSweep` (where a front bumper crosses a crossing in one step), `alongCrossing`
and the constants `CROSSWALK_YIELD_M` (3.0) and `CROSSWALK_YIELD_MPS` (0.3). `auditCrosswalks` calls
them with the arithmetic it had, so the audit counts exactly what it counted.

With the fix the wet drives keep `keep_lane_limit` in the lane's centre for the second in which
`right_0.5_target` would cross within 3.0 m (rain: the decisions from 71.97 s to 73.03 s; the move
right is offered again at 73.30 s). The car crosses at the same time as before, further from the
walker:

| Weather | Walker from where it crosses, before → after | Drive time before → after |
|---|---|---|
| dry (authored) | 3.12 m → 3.12 m | 97.0 s → 97.0 s, the same 323 decisions |
| rain | 2.83 m → 3.05 m | 100.5 s → 100.5 s |
| fog | 2.97 m → 3.16 m | 102.0 s → 102.0 s |
| snow | 2.91 m → 3.12 m | 109.8 s → 109.8 s |

Other fixes were considered and not taken. Widening sensing's 1.8 m to 3.0 m would change every
crosswalk stop in every drive. A release that looks ahead in sensing would need a margin for the
car's path and lateral position that the forward sim already has. Changing the audit would change
what the benchmark asks of every driver.

## Regression

[`scripts/test_all_walk_wet.mjs`](../../scripts/test_all_walk_wet.mjs) drives the challenge and
measures the audit's own distance as the front crosses the slow walker's crossing:

- Rules yields in dry, rain, fog and snow: arrives, no failure to yield, the walker at least 3.0 m
  from where the front crosses. Before the fix it fails at the first wet drive (`rules, rain:
  failed to yield 1 !== 0`).
- The cautious agent does too. It passed before as well (3.45, 3.25, 3.40 and 3.40 m).
- On a dry road a walker at 0.35 m/s is yielded to (3.11 m; before, 2.73 m and a failure).
- A walker who stops for 3 s on the crossing just past the car's lane is waited for: the car stays
  below 0.3 m/s while they stand and crosses at 3.12 m once they have walked on (before, 2.41 m and a
  failure).

A scan of the walker's pace from 0.30 to 0.80 m/s in steps of 0.025 m/s in the four weathers, 84
drives, was run once on both trees and is not part of the check: before, 30 failed to yield (dry up
to 0.375 m/s, fog up to 0.475, rain and snow up to 0.50; 2.61 to 2.99 m); after, none did (3.00 to
3.39 m).

## Comparison

Rules and the cautious agent, lockstep, 40 traffic cars, Node 22.23.5 on Boat (xlarge). Before is
`e7517353` (`main`); after is the same tree with this change. The before tree was checked with
`diff -r` against the after tree (only `static/js/brain/candidates.js`, `static/js/sim/world.js`,
`scripts/ci_test_times.json` and the new check differ). Bench and arena reports were paired with
`scripts/compare_runs.mjs`, the hard slice drive by drive; "identical" means every field but timings.

| Leg | Drives | Passed before → after | Identical |
|---|---:|---|---:|
| Kitsilano bare, dry | 12 | 12 → 12 | 12 |
| Kitsilano city, dry | 12 | 12 → 12 | 12 |
| Kitsilano city, rain | 12 | 12 → 12 | 12 |
| Kitsilano city, fog | 12 | 12 → 12 | 12 |
| Kitsilano city, snow | 12 | 12 → 12 | 12 |
| Kitsilano city, dry, parking (`--park 1`) | 12 | 12 → 12 | 12 |
| Kitsilano city, dry, 23:30 | 12 | 12 → 12 | 12 |
| Kitsilano city, dry, 06:30 | 12 | 12 → 12 | 12 |
| Kitsilano city, fog, 23:30 | 12 | 11 → 11 | 12 |
| 11 other maps, city dry, seed 1, two routes each | 22 | 22 → 22 | 22 |
| 11 other maps, city dry, seed 2, two routes each | 22 | 22 → 22 | 22 |
| Hard city slice | 5 | 5 → 5 | 5 |
| Arena, Rules, guarded | 62 | 62 → 62 | 62 |
| Arena, Rules, open | 62 | 62 → 62 | 62 |
| Arena, cautious, guarded | 62 | 62 → 62 | 62 |
| Arena, cautious, open | 62 | 62 → 62 | 62 |

All 405 drives are identical, the authored dry "All walk" among them on both tracks with both
drivers. The after tree's Kitsilano bare, city dry, rain, fog, snow and parking runs and the eleven
other maps' seed 1 runs are also identical, route for route, to the 17 committed references of
[7 December](../rules-baseline.md) (`scripts/bench_baseline.mjs`). The fog 23:30 leg fails one route
(`s1-2`, failed to yield) on both trees, as on `main`. The committed stub model tape still replays
(`scripts/test_model_recording.mjs`), and no Jev fixture changed
(`scripts/build_jev_fixtures.mjs --check`).

So the new test decides nothing in these drives: where a walker was still within a lane's width of
the car's line, the car's own pace already kept it from crossing behind them.

The two compound drives (`rush-hour`, `first-snow`) are identical too, with Rules and the cautious
agent on both tracks (8 drives).

**No margin.** The forward sims use the audit's 3.0 m exactly, so the rain drive crosses at 3.05 m.
A margin was tried and not kept: with 0.15 m, 0.25 m or 0.5 m added, Rules still passes in all four
weathers and its authored dry drive keeps its 97.0 s and 323 decisions, but the cautious agent's
authored dry drive changes (99.9 s to 100.1 s), which is a canonical arena result.

## The judgment sets

Both pinned judgment sets have "All walk" as a member only because of this fault. Measured with
`scripts/driver_latitude.mjs --only scramble` on both trees (Boat, Node 22.23.5):

| Measure (set) | Before | After |
|---|---|---|
| guarded (v1, for reference) | 2 points, ordinary: at 68 s `right_0.5_hold`, at 69 s `keep_lane_hold` and `right_0.5_hold` fail to yield | 0 |
| open (v1's membership) | the same 2 points | 0 |
| open, `--flagged --force-decisions 1` (v2's membership) | 2 points: at 70 s `keep_lane_stop`; at 71 s `stop_for_pedestrian` and six manoeuvres flagged `fails_to_yield_to_pedestrian` | 0 |

These were points where a single other choice handed back to Rules, and Rules then crossed behind
the slow walker: Rules' own fault, not the driver's. Every other authored drive's counts are
unchanged: the after tree's v2 measure of all 64 authored drives matches the cached counts for 63,
and its v1 measures of v1's other four members match. The committed sets still check
(`scripts/build_judgment_set.mjs --check`, which reruns nothing), and this change does not rewrite
them. Re-measured, "All walk" would leave both: v1 with four members, v2 with five.

## Still open

- The judgment sets above: whether to re-measure them and drop "All walk" is left to the owner.
- In snow the car stops for the walker 0.42 m past its 2.0 m stop point. It stays short of the
  diagonal here, and the forward sims now also catch the crossing it would make behind them.
- A walker who stands on a crossing just past the car's lane for a long time (more than about 12 s)
  would meet the car's standstill handling; that was not examined. The 3 s pause in the regression is
  well inside it.
