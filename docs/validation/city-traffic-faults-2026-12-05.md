# City traffic faults (5 December 2026)

ROADMAP 1.8, "Still open". The model city runs of 3 December (Kitsilano dry, seed 1) showed traffic
faults that stopped drives no driver could finish, and fog showed unprotected left turns taken
faster than the car could see. Four fixes were made, one per fault. Run together, they moved the
car's arrival at other places and exposed four more faults, each fixed in turn. This record covers
all eight and the combined comparison that made suite `v3` the active suite.

## The eight faults

| # | Fault | Cause | Fix | Commit |
|---|---|---|---|---|
| 1 | Double-parked van, city dry `s1-9`: two traffic cars stood nose to nose beside the van, backed off together and came on again until the drive timed out | A car turned in at the junction ahead after another had started round the van, and nothing told it to wait | Traffic coming the other way waits short of the way round while someone goes round it, and one already past that stops and backs off (`goingRound`, `sim/double-parked.js`); a gap to a vehicle facing it is measured from that vehicle's front | `a18c3958` |
| 2 | Fire truck, city `s1-5`: the truck stood beside the car until it stood down | `threadGap` built the line just clear of the car, then rejected it when adding the margin back rounded a hair over the edge; the truck eased toward a line past the far side's parked cars and stopped alongside | The gap search allows the same 1e-9 m as at the road's edges (`sim/emergency.js`) | `d617aeaf` |
| 3 | No pull-over while held for a child, city `s1-3`: the car failed to yield to an ambulance | The pull-over ran on to a stop beyond the child at an offset the car could not steer to beside parked cars, so the forward simulation rejected it and no pull-over was left | A pedestrian in the car's path moves the stop back short of them and the move finishes as the car stops; beside parked cars the offset is capped at `parkedReach`, what the controller reaches in the run (`sim/emergency-yield.js`) | `6891fcc7` |
| 4 | Unprotected lefts in fog: 28 m of sight, yet the car came up at 9 to 10 m/s and turned at 6 to 7 m/s | Nothing checked whether the car could see the oncoming lane far enough | `oncomingSight` (`brain/sensors.js`) holds the car at the wait point while the oncoming lane is hidden and brings it up at walking pace ([record](fog-unprotected-left-2026-12-05.md)) | `69414da1` |
| 5 | Held pull-over reach, city dry `s1-3` (and with parking), with fixes 1 and 3: failed to yield, stopped 0.197 m over | The audit took the reach for the 8 m run the car had when the call came; the child then held the car short, and let go with 4.5 m left it could reach only 0.15 m | Once a pedestrian lets the car go, the audit asks for the `parkedReach` of the rest of the run and allows `AUDIT_EV_PULL_S`; a pull-over let go late finishes its move as it stops (`sim/emergency-audit.js`) | `17d133d6` |
| 6 | Ball child stand-off, city dry `s1-9` (and with parking), with fixes 1 and 2: timed out at 597.7 s | The ball came to rest against a stopped car; picking it up 0.04 m from the body, the child planned a way round along the car's side that the crowd's threat check would not let them take, so they stood still, and the car, traffic and the driven car waited for them | The child walks round only after a standing vehicle has held them up for 1 s, and a way round planned from beside a body first steps straight out from it (`sim/ball-chase.js`) | `364d4f04` |
| 7 | Left-turn wait with an emergency vehicle from ahead, city snow `s1-12`, with fix 4: collision and failed to yield | Stopped at its left-turn wait point inside the junction, the car counted itself as clearing it and pulled over by turning left across the fire truck's path | When clearing would carry the car's front across the vehicle's path and it cannot get across with time to spare, it holds on its own side at offset 0 until the vehicle has gone by (`crossesPath`, `hold_in_junction`, `sim/emergency-yield.js`) | `f41f002c` |
| 8 | School bus stalled in a signalled junction, city rain `s1-5`, with fixes 2 and 4: timed out at 317.6 s | On its green, a school bus turned right into the car's street, its nose swung over the car waiting at the red line and it stopped in the junction; it hid the oncoming lane, so the car held, and a fire truck pulled up beside the car nose to the bus | On a green, a school bus waits at its own line while its turn would sweep over a vehicle standing at, or coming up to, another approach's line at the same signal (`waitAtCorner`, `sim/features/school-buses.js`) | `983269e1` |

Faults 5 to 8 were found by a combined run of fixes 1 to 4 (`a2d367cc`), which left six drives
failing: city dry 10/12, rain 11/12, snow 11/12, dry with parking 10/12. Single-fix and leave-one-out
trees named the fixes each needed (5: 1 and 3; 6: 1 and 2; 7: 4 alone; 8: 2 and 4). Each later fix
was checked alone to bring its leg back to 12/12 with no other route changed. Each fix has its own
regression: `test_van_standoff`, `test_emergency_nose_to_nose`, `test_emergency_held_pullover` (3 and
5), `test_fog_unprotected_left`, `test_ball_child_standoff`, `test_emergency_left_wait` and
`test_school_bus_signal_corner` (all `scripts/*.mjs`).

Two review fixes followed in `723c54de`. A school bus waiting at its line now takes a vehicle standing
still more than 8 m short of another approach's line where it stands, not as if it stood at that line
(`waitAtCorner`). A child who steps in front of the car after the siren call now lowers the reach the
audit asks for to what the car can get in the run the child leaves, as the pull-over is planned to
(`sim/emergency-audit.js`). Every leg below was run again on `723c54de` and is identical to the
`e9ca496a` runs in every field but timings, so the references stand.

## Before and after

Rules, lockstep, suite seed 1, 40 traffic cars, Node 22.23.5 on Boat. Before is `git archive
0d86d951` (the main commit the branch was built on); after is a clean clone of `e9ca496a`, all eight
fixes. Reports were paired with `scripts/compare_runs.mjs`; "changed" counts drives that differ in
any field but timings.

| Leg | Before | After | Changed | Largest time changes (s) |
|---|---|---|---|---|
| Kitsilano bare, dry | 12/12 | 12/12 | 5 | `s1-2` 142.7 to 147.5; `s1-4` 139.4 to 137.2 |
| Kitsilano city, dry | 12/12 | 12/12 | 10 | `s1-7` 246.6 to 361.7; `s1-9` 275.1 to 336.5; `s1-12` 301.5 to 272.1 |
| Kitsilano city, fog | 12/12 | 12/12 | 11 | `s1-10` 260.0 to 309.2; `s1-8` 219.1 to 247.5 |
| Kitsilano city, rain | 12/12 | 12/12 | 11 | `s1-7` 296.3 to 369.5; `s1-4` 364.0 to 425.8; `s1-6` 336.1 to 298.4 |
| Kitsilano city, snow | 12/12 | 12/12 | 11 | `s1-8` 373.4 to 436.1; `s1-5` 329.6 to 270.5; `s1-12` 501.8 to 542.2 |
| Kitsilano city, dry, parking | 12/12 | 12/12 | 10 | `s1-7` 255.2 to 376.8; `s1-9` 275.1 to 336.5 |
| 11 other maps, city dry, 2 routes each | 22/22 | 22/22 | 18 | Toronto `s1-2` 335.4 to 381.3; Québec City `s1-1` 300.5 to 257.3 |
| Hard city slice | 5/5 | 5/5 | | |
| Arena, Rules, guarded | 62/62 | 62/62 | 3 | `road-test-kitsilano` 259.3 to 261.7; `one-car-at-a-time` 75.4 to 77.0 |
| Arena, Rules, open | 62/62 | 62/62 | 3 | as guarded |
| Arena, cautious, guarded | 62/62 | 62/62 | 3 | `one-car-at-a-time` 97.9 to 88.2; `road-test-kitsilano` 344.0 to 341.5 |
| Arena, cautious, open | 62/62 | 62/62 | 3 | as guarded |

The three arena drives that changed are `level-crossing` (same time), `one-car-at-a-time` and
`road-test-kitsilano`, for both drivers on both tracks. The six drives that failed in the first combined run
now pass: city dry `s1-3` and `s1-9`, rain `s1-5`, snow `s1-12`, and parking `s1-3` and `s1-9`.

The before tree reproduces every committed reference field for field, except Saskatoon `s1-1`, which
already differed on main. Three drives take a different way after a road closure re-plan: city dry,
rain and parking `s1-7` re-plan a second time at about 244 s and drive 1,753 m (1,383 to 1,425 m
before), and snow `s1-9` no longer re-plans a second time (1,491 m, 1,834 m before). Snow `s1-9` also
records 4 deadlock events: the car held 12 s at signal `sig0` with every moving candidate predicted to
collide, then went on. It passes; the same events were in the first combined run.

The after runs are the new references (`docs/rules-baseline.md`, 5 December). The four Kitsilano
city weather runs are labelled `v3`.

## Suite v3

These fixes change results under suite `v2`'s canonical conditions, so `a2d367cc` added
[v3](../../data/suites/v3.json), defined from `0d86d951`, with the same drives, routes and maps, and
made it the active suite. `v1` and `v2` stay loadable, so a report or tape that declares them is still
checked against its own definition. The [open-track repeat plan](arena-repeat-plan.md) was reissued
for `v3` before any repeat was recorded.

## Still open

- A school bus can still stop in a junction where its turn would sweep a waiting car at a stop sign
  or an all-way stop: `waitAtCorner` applies only at signals, where the vehicle at the line waits for
  its own green, not for the bus. *Fixed 7 December* ([record](corner-sweep-2026-12-07.md)).
- Transit buses, plows, garbage trucks and emergency trucks have no corner check. They can still
  start a turn they cannot finish over a car waiting at the line, as the school bus did. *Fixed 7
  December* ([record](corner-sweep-2026-12-07.md)).
- School bus `school_bus_2` in city snow `s1-7`: it does not stall on this tree, and the stall seen
  before the school bus fix did not reproduce on the earlier trees either. Traced on `a2d367cc`
  (fixes 1 to 4), `19ccd317` (fixes 1 to 7, before the school bus fix) and `e9ca496a`, it never stands still longer than 29.4 s: two stops with its reds on (14.5 to
  16.1 s) and, on the last two trees, one 29.4 s wait with its lights off 61 m short of stop sign
  `stop95` on `e196`, mid-block, after which it drives on. The drive passes on all three (579.6 s,
  611.1 s, 611.1 s). The school bus fix changes nothing on this route.
- A pull-over across lanes (the car in an inside lane) is not limited to the run a pedestrian leaves
  it. *Fixed 9 December* (ROADMAP 1.8, [regression](../../scripts/test_emergency_held_across.mjs)).
- Once a car waiting to turn left has decided to clear the junction ahead of an oncoming emergency
  vehicle, it keeps that decision while it moves, even if it is held to a crawl as the vehicle closes.
  Rechecking it made the car flip between clearing and waiting in city snow `s1-7`. *Fixed 10
  December* ([record](emergency-left-clear-2026-12-10.md)).
- In 28 m of fog the car still cannot rule out an oncoming car just beyond sight when it sets off from
  the wait point ([record](fog-unprotected-left-2026-12-05.md#what-28-m-cannot-fix)).
