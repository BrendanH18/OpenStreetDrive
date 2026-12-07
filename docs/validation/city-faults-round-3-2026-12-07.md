# Third round of city fixes, merged (7 December 2026)

ROADMAP 1.8. Three branches, each compared with `main` at `00467252` on its own, were merged and
compared again as one tree:

- [Feature marks on the route's polyline](route-edge-drift-2026-12-07.md): double-parked vans, work
  zones, lane closures and cyclist passing place their marks on the route's polyline instead of
  summed edge lengths, as do the emergency pull-over and the snowbank corner.
- [Mount Pleasant covering rows](mount-pleasant-covering-2026-12-07.md): a contraflow rider's crossing
  angle, a garbage truck held by a car queued behind it, and a bus lane's right-turn approach past a
  split street.
- [Long vehicles at corners](corner-sweep-2026-12-07.md): one corner-sweep check for transit buses,
  school buses, plows, garbage trucks and stood-down emergency trucks, and `AllWayStops.defer`.

The merge also brings the weekly soak's `other-maps` job (`.github/workflows/soak.yml`).

## Before and after

Rules, lockstep, 40 traffic cars, Node 22.23.5 on Boat (xlarge). Before is `git archive 00467252`;
after is `git archive 7e271403` (the merged branch). Reports were paired with
`scripts/compare_runs.mjs`, and the soak reports (covering rows, hard slice) drive by drive;
"changed" counts drives that differ in any field but timings. The before tree reproduces all 17
committed references of [6 December](../rules-baseline.md) field for field.

| Leg | Before | After | Changed |
|---|---|---|---|
| Kitsilano bare, dry | 12/12 | 12/12 | 0 |
| Kitsilano city, dry | 12/12 | 12/12 | 1 |
| Kitsilano city, fog | 12/12 | 12/12 | 0 |
| Kitsilano city, rain | 12/12 | 12/12 | 2 |
| Kitsilano city, snow | 12/12 | 12/12 | 4 |
| Kitsilano city, dry, parking | 12/12 | 12/12 | 1 |
| 11 other maps, city dry, seed 1, two routes each | 22/22 | 22/22 | 2 |
| 11 other maps, city dry, seed 2, two routes each | 22/22 | 22/22 | 4 |
| Hard city slice | 5/5 | 5/5 | 0 |
| Arena, Rules, guarded and open | 62/62 each | 62/62 each | 0 |
| Arena, cautious, guarded and open | 62/62 each | 62/62 each | 0 |
| Covering rows, Kitsilano, seed 1 | 26/26 | 26/26 | 0 |
| Covering rows, Mount Pleasant, seed 1 | 19/26 | 24/26 | 6 |

No drive went from pass to fail, so no fix was needed for the merge. The changed drives, with the
branch each comes from. Each was checked against that branch's own record, and the two
interactions were rerun on single-branch trees (the merged tree with the other branches' `static/`
changes reverted):

| Drive | Before → after | From |
|---|---|---|
| Kitsilano city dry `s1-7` | 361.9 s, a missed turn and a replan, 1,753 m → 254.6 s, 1,424 m | Polyline (cyclist passing) |
| Kitsilano city dry with parking `s1-7` | 376.8 s, a replan, 1,754 m → 263.3 s, 1,383 m | Polyline (cyclist passing) |
| Kitsilano city snow `s1-7` | 693.0 s → 722.1 s, a following safety brake at 635.1 s | Polyline (cyclist passing) |
| Kitsilano city rain `s1-4` | 460.2 s → 469.3 s, four safety brakes | Corner sweep |
| Kitsilano city rain `s1-7` | 369.5 s → 364.2 s | Corner sweep |
| Kitsilano city snow `s1-6` | 425.5 s → 433.2 s, one safety brake fewer | Corner sweep |
| Kitsilano city snow `s1-11` | 318.2 s → 318.1 s | Corner sweep |
| Kitsilano city snow `s1-4` | 747.5 s → 748.1 s | The branches together: each alone leaves it at 747.5 s |
| Québec City seed 1 `s1-1` | 255.8 s → 278.4 s, one more re-route | Mount Pleasant fixes (contraflow angle) |
| Toronto seed 1 `s1-1` | 326.2 s → 326.8 s | Corner sweep; see below |
| Mount Pleasant seed 2 `s2-2` | 381.6 s, three deadlock overrides → 353.6 s, none | Corner sweep; see below |
| Québec City seed 2 `s2-2` | 130.2 s → 129.5 s | Corner sweep |
| Toronto seed 2 `s2-1` | same time; `crew_close_passes` no longer reported | Corner sweep |
| Toronto seed 2 `s2-2` | 176.4 s → 188.9 s | Corner sweep |
| Mount Pleasant covering rows 2, 5, 7 and 9 `s1-2`, row 6 `s1-1` | fail → pass | Mount Pleasant fixes |
| Mount Pleasant covering row 1 `s1-1` | 220.0 s → 220.2 s, passes | Not in the Mount Pleasant record; the corner-sweep branch ran no covering rows |

Two drives each branch improved on its own come out as the corner sweep alone has them, not as the
Mount Pleasant fixes alone do:

- **Toronto seed 1 `s1-1`:** 278.5 s with the Mount Pleasant fixes alone (the van and truck fix took
  its stop from 100 s to 58.7 s), 326.8 s with the corner sweep alone and merged. The traces part at
  29.8 s, when the corner check changes a traffic vehicle's speed (`scripts/bench_trace.mjs`), and
  from there the traffic the car meets differs; the car stands for 99.2 s, as it did before either
  fix. Not traced further: it still passes, and the merged drive is the corner sweep's.
- **Mount Pleasant seed 2 `s2-2`:** 305.4 s with the Mount Pleasant fixes alone (the bus lane fix),
  353.6 s with the corner sweep alone and merged. Each removes the three deadlock overrides on its
  own; merged, the drive is the corner sweep's to the tenth of a second, so the bus lane change no
  longer alters it.

The committed stub model tape (`scripts/test_model_recording.mjs`) still replays, and no Jev fixture
is stale (`scripts/build_jev_fixtures.mjs --check`).

## Suite v5

Kitsilano city results changed under suite `v4`'s canonical conditions (dry `s1-7`, rain `s1-4` and
`s1-7`, snow `s1-4`, `s1-6`, `s1-7` and `s1-11`), so this adds [v5](../../data/suites/v5.json),
defined from `00467252`, with the same drives, routes and maps, and makes it the active suite. `v1`
to `v4` stay loadable. The [open-track repeat plan](arena-repeat-plan.md) was reissued for `v5`
before any repeat was recorded. Rules was rebaselined from a clean clone of `c49e0717` (the suite
change; [references](../rules-baseline.md#references-on-suite-v5-after-the-third-round-of-city-fixes--2026-12-07));
each of the 17 runs is identical to the same leg of the after tree, and the four Kitsilano city
weather runs are labelled `v5`.

## Still open

- Mount Pleasant covering row 3 `s1-1` (a signal stop line clamped to the start of a short link, a
  pack change) and row 12 `s1-1` (Rules' approach to a roundabout yield), as the
  [covering-row record](mount-pleasant-covering-2026-12-07.md#left-open) left them.
- The corner sweep's open items: only school buses avoid a corner a parked car blocks, two long
  vehicles could each wait for the other, and a vehicle standing off a long vehicle's way for good
  keeps it waiting ([record](corner-sweep-2026-12-07.md#still-open)).
- Toronto seed 1 `s1-1` still stands for about 100 s; with the corner sweep the van and truck fix no
  longer shortens it.
