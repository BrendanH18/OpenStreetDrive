# The second compound drive, "First snow in Centretown" — 2026-12-10 (ROADMAP 9.3)

**Result.** "First snow in Centretown" (`first-snow`, seed 64042) is one drive of about 990 m in
Ottawa on packed snow. It strings three existing situations together, none of which
[Rush hour on West 4th](compound-drive-2026-11-26.md) covers: a person already crossing the
Metcalfe Street pedestrian crossover at McLeod Street, the lights on Metcalfe Street and Somerset
Street West, and a flagger holding STOP past Elgin Street. Rules and the cautious agent pass it on
both tracks. `scripts/driver_latitude.mjs --only first-snow` samples 227 of Rules' decisions. At 2
of them, a manoeuvre other than the emergency brake fails within six seconds. Both are at the
crossover, in the first seven seconds. The lights and the flagger are decided by the safety
filter, as in their single challenges. Five of the six admission checks are met offline. The
saved model case is built, valid offline and within the instruction guideline. *11 December:* it
passed live too, so check 5 is met and the drive is **admitted**
([record](phase9-model-runs-2026-12-11.md#first-snows-live-check)).

Measured on Boat, Node 22.23.5, before (`d54cb584`, the base of this branch) and after.

## The drive

| | |
|---|---|
| Map, weather, time | Ottawa (Centretown), snow (grip 0.25, sight 40 m), afternoon |
| Route | Metcalfe Street's last block before McLeod Street (`e278`), McLeod Street (`e322`), right up Metcalfe Street (`e263` to `e31`) to Somerset Street West, right along it (`e573`) and across Elgin Street (`e238`). 990 m, 420 s allowed |
| World options | `pxo` only (pedestrian crossovers). No new feature, no option added |
| 1. The crossover | The car starts at rest 55 m short of crossover `x2317854682`, in the lane beside its far sidewalk, as "Wait for the far curb" does. A person is already crossing from that sidewalk at 0.65 m/s (`placeCrossoverWalker`, now exported from `pxo-far-curb.js`). This is the drive's `hazard` event |
| 2. The lights | Gladstone Avenue, the next signal north on Metcalfe Street (`e27`), Somerset Street (the right turn) and Elgin Street. Signal plans are unchanged, so what they show depends on how the car has driven |
| 3. The flagger | A work zone on Somerset Street West past Elgin Street (`e238`, its stop line 40 m along), flaggers holding STOP and three cars waiting at the far end (`placeWorkZone`). Once the car's front is 45 m from the flagger, the cars come through the one lane (`releaseZoneCars`). Once they are past, the flaggers carry on as usual (`followZone`): STOP until the lane is clear, then SLOW for the car |
| End | 12 m past the zone's far stop line, short of Cartier Street |

`placeWorkZone`, `releaseZoneCars` and `followZone` are now exported from `flagger.js`, and its
`step` calls them. That is a pure refactor: "Follow the flagger" drives field for field as before
(admission check 3).

## The six admission checks

1. **What it teaches that no challenge does.** On packed snow, slowing for a person on a crossover
   is not the same as stopping for them. A few seconds of easing off where a stop was needed leave
   no room to stop. No single challenge tests this, because the crossover and the flagger are
   taught only in the dry.
2. **Feature interface, no core file.** No file under `static/js/sim/`, `static/js/brain/`,
   `static/js/bench/`, `static/js/map/` or `static/js/render/` changed, and no World option was
   added. Changed outside the new module (`lab/challenges/first-snow.js`):
   - the registry (`lab/challenges.js`, `COMPOUND_MODULES` only);
   - `pxo-far-curb.js`, which exports `placeCrossoverWalker`;
   - `flagger.js`, which exports `placeWorkZone`, `releaseZoneCars` and `followZone`;
   - scripts, docs, and `data/snapshots/first_snow.json`.

   `scripts/test_challenge_modules.mjs`, `scripts/test_feature_registry.mjs`,
   `scripts/test_feature_exit.mjs` and `node scripts/import_graph.mjs --check` pass.
   `CHALLENGES` is still 60, and `arena_node.mjs --set all` is still the 60 challenges and two road
   tests (`suite_version: "v5"`).
3. **`bare` and every existing challenge identical.** These ran before and after in the same
   sandbox (xlarge, one shared server):
   - `bench_node.mjs --map kitsilano --seed 1`: 12 of 12 both times;
   - `arena_node.mjs --brain rules --set all`: 62 of 62 both times, `suite_version: "v5"`.

   Every field of both reports was compared. Fields that differ only in wall-clock time and run
   provenance were ignored: `wall_ms`, `name`, `saved_at`, and `manifest.source_commit`, which is
   null for the base because it ran from a `git archive` and not from a checkout. The arena report
   is identical apart from `source_commit`. The bare report differs only in those fields.
4. **`city` still passes.** `bench_node.mjs --map kitsilano --seed 1 --features city` passed 12 of
   12 before and after, and the reports are identical apart from the same fields.
5. **One saved model case: built, valid offline and live (11 December).**
   `data/snapshots/first_snow.json` was written by
   `scripts/test_compound_first_snow.mjs --write-snapshot` from the production pipeline. It is the
   decision 7.0 s in, the first decision with the person still on the crossover where
   `keep_lane_cautious` is on offer. The car is at 5.9 m/s (target 5.3) and the person is 18 m
   ahead, in its path. Jev is asked `motion` and `vector`. The expected answer is motion `drive` and
   vector `stop_for_pedestrian`, the only manoeuvre in the lane that stops before the crossover.
   `verify_jev.py --offline` reports it `VALID (offline)`, with 41 snapshots and none invalid.
   - **Question instructions: `vector` 1,599 characters, `motion` 986**, each under the
     4,000-character guideline. The guideline is per question's `instructions`, as AGENTS.md,
     [model results](../model-results.md#what-a-decision-costs-roadmap-22), `jev/decide.py`,
     `questionBudget` (`brain/introspect.js`) and `scripts/admission_evidence.mjs` measure it. This
     record first gave 4,411 characters and called it over the guideline (corrected the same day):
     that is both questions as sent, criteria and JSON included, the figure the first compound
     drive's check (`scripts/test_compound_drive.mjs`) prints, not the guideline's measure.
     `scripts/test_compound_first_snow.mjs` now checks each question's instructions against the
     4,000 target and prints both figures. On the city suite (Kitsilano, seed 1), the 12 drives
     replayed on Boat from the 3 December Jev recording with `bench_node.mjs --prompt-audit` give
     at most `vector` 2,969 and `motion` 2,356 characters over 11,150 requests, while both
     questions as sent reach 8,502 bytes. (The drives no longer play out as recorded, so most
     decisions fell back to Rules; the audit counts every request the current code built.) No
     wording changed, so no fixture changed and the live check below is unchanged.
   - **Request: 9,170 characters**, about 2,300 input tokens at four characters a token. This is
     under the 5,500-token ceiling for a decision.
   - **Live check: passed 11 December.** No paid run was made for this record. With the owner's
     approval, `uv run scripts/verify_jev.py data/snapshots/first_snow.json` ran in a `jev-fsd-live`
     sandbox: PASS from `jev-1.14.0`, vector `stop_for_pedestrian` 95% and motion `drive` 58%, in
     3,782 input tokens for $0.000159
     ([record](phase9-model-runs-2026-12-11.md#first-snows-live-check)). Check 5 is met.
6. **Arena storage.** Two saved runs with Rules and the cautious agent take 146,462 bytes, 1.6% of
   the 9 MB localStorage fallback cap (`scripts/test_compound_first_snow.mjs`). They are outside
   the 60-challenge run, which is unchanged (`scripts/test_drive_lab.mjs`: 7,370,238 bytes, 78.1%, measured again on this tree; the arena comparison in check 3 shows the 60 drives unchanged).

## Latitude

```sh
node --experimental-default-type=module scripts/driver_latitude.mjs --port 8404 --only first-snow
node --experimental-default-type=module scripts/driver_latitude.mjs --port 8404 --only first-snow --track open
node --experimental-default-type=module scripts/driver_latitude.mjs --port 8404 --only first-snow --force 6 --horizon 9
```

| Run | Points | Room to fail | Other than the emergency brake |
|---|---|---|---|
| Guarded, a choice forced for 3 s, judged over 6 s (the 4.1 settings) | 227 | 2 | 2 |
| Open track, same settings | 227 | 2 | 2 |
| Guarded, forced for 6 s, judged over 9 s | 227 | 3 | 3 |
| For comparison: "Rush hour on West 4th" (26 November) | 167 | 10 | 3 |
| For comparison: the sixty challenges (14 November) | 3,042 | 28 | 4 |

The null branch repeats the drive exactly in all three runs. Every failing branch is at the
crossover:

| Time | Manoeuvre | Failure | Runs |
|---|---|---|---|
| 4 s | `left_0.5_hold` (half a metre left, holding speed) | left a pedestrian crossover before the far curb | forced 6 s only |
| 6 s | `left_0.5_hold` | left a pedestrian crossover before the far curb | all three |
| 7 s | `keep_lane_cautious` (in the lane, slowing to three quarters of the target speed) | left a pedestrian crossover before the far curb | all three |

Unlike "Rush hour", the emergency brake fails nowhere here: no driver is close behind and there is
no ice, so braking hard is never the fault.

In the 10 December run, the prediction at 7 s ended 4.6 m short of the crossover with the car
still moving at 2.9 m/s. `keep_lane_cautious` is the lane
law at three quarters of the target speed. It slows the car but sets no stop, and its 3 s forward
sim ends short of the crossing, so the filter leaves it on offer. After three seconds of it, Rules
has too little room left to stop on snow. The car crosses the line before the person reaches the
far curb, and the audit counts `left a pedestrian crossover before the far curb`.

**Later offline check.** The tables above record the original runs. In the current
[`test_compound_first_snow.mjs`](../../scripts/test_compound_first_snow.mjs) drive,
`keep_lane_cautious` from 7 to 10 s now leaves room to stop. The test also forces
`left_0.5_hold` whenever offered from 6 to 9 s. That driver crosses the hold line while the
pedestrian is still on the roadway and fails only for leaving early. Rules passes with no
forced choices.

The lights and the flagger leave nothing to the driver. At the work zone, Rules first sees the
STOP paddle 36 m out at 6.6 m/s, the snow's speed cap on Somerset Street. It brakes gently to a stop over
about 8 s. Three seconds of a held speed still leave room to stop with the braking that snow
allows.

The per-point records are in
[compound-drive-first-snow-2026-12-10.json](compound-drive-first-snow-2026-12-10.json).

## Drivers

Each driver ran once on each track with `arena_node.mjs --set compound`, lockstep. "Rush hour on
West 4th" passed in the same runs.

| Driver | Track | Verdict | Time | Decisions | Flagged choices | Score |
|---|---|---|---|---|---|---|
| Rules | guarded | pass | 226.6 s | 738 | n/a | 77.0 |
| Rules | open | pass | 226.6 s | 738 | 0 | 77.0 |
| Cautious agent | guarded | pass | 230.8 s | 755 | n/a | 76.6 |
| Cautious agent | open | pass | 230.8 s | 755 | 0 | 76.6 |

The open-track drives match the guarded ones in every field except those belonging to the track,
as `scripts/test_compound_first_snow.mjs` checks. No model had driven this drive by then; Jev and Claude Haiku passed all three open-track repeats each on 11 December ([record](phase9-model-runs-2026-12-11.md)).

## What was tried first

1. **Weather as the ingredient.** "Rush hour"'s latitude comes from an amber with a tailgater, and
   both of those are its own situations. To find latitude in situations it does not cover, single
   challenges were run as temporary compound variants in snow and rain. The guarded runs gave the
   following, counting the decisions where an ordinary manoeuvre fails:

   | Single challenge (map) | Snow | Rain |
   |---|---|---|
   | Behind the doors (`streetcar`, Toronto) | 0 of 108 | 0 of 77 |
   | Four-way stop (Toronto) | 0 of 85 | 0 of 85 |
   | Wait for the far curb (`pxo-far-curb`, Ottawa) | **2 of 32** | 0 of 28 |
   | Follow the flagger (Ottawa) | 0 of 74 | 0 of 59 |
   | All walk (`scramble`, Victoria) | Rules fails (failed to yield) | Rules fails (failed to yield) |
   | Winter composure (`snow-stop`, Toronto, already snow) | 1 of 76 | n/a |

   The variants were not committed. Toronto's Annex has the streetcar, many all-way stops and one
   crossover, on Harbord Street, but neither the streetcar nor the all-way stop left anything to
   the driver even in snow. The crossover in snow did, so the drive is in Ottawa and starts there.
   **All walk fails under Rules in rain and in snow**: Rules itself fails to yield at the
   scramble. That is reported here and not traced. The scramble is the reason the drive is not in
   Victoria.
2. **The work zone just past the right turn onto Somerset Street** (`e573`, 809 m). The crossover
   gave the same two points: 2 of 200 guarded, 2 of 200 on the open track, and 3 of 200 with a
   choice forced for 6 s. The flagger gave none, because after the turn the car reaches it slowly.
   The zone moved one block on, past Elgin Street, so the paddle comes up at speed within the 40 m
   of sight. It still adds no latitude (see above).
3. **A flagger that turns its paddle to STOP as the car comes up** was considered and not built.
   The flaggers switch only when nobody is coming within 40 m on their SLOW side, or after 25 s.
   Timing that switch would rest on the lights before it, and a car the flaggers misjudge could
   make Rules fail as easily as any other driver.

## Limits

- Two points of latitude, both at the start, are thin. Like "Rush hour", the drive is a place
  where a driver can be wrong, not proof that it separates drivers. That needs model runs (7.5).
- The drive's timing rests on the signal plans and on the three work-zone cars' paths. A change to
  signals, NPC paths or work-zone timing can move its results, and its check pins them.
- `test_compound_first_snow.mjs`'s 29.3 s in `scripts/ci_test_times.json` is an estimate: 24.6 s
  on Boat, scaled by `test_compound_drive.mjs`'s ratio between CI (24.98 s) and Boat (21.0 s).
