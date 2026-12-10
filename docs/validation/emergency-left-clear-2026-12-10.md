# A left turn committed to clearing ahead of an emergency vehicle (10 December 2026)

ROADMAP 1.8, the item the [5 December record](city-traffic-faults-2026-12-05.md#still-open) left
open: a car waiting to turn left that has decided to clear the junction ahead of an oncoming
emergency vehicle kept that decision while it moved, even when it was held to a crawl as the vehicle
closed.

## What was wrong

`emergencyYield` (`static/js/sim/emergency-yield.js`) decides, for a car in a junction short of an
oncoming emergency vehicle's path, whether it can get across first (`across`: at up to 2 m/s, with
2 s to spare) or stops where it is and waits (`waits`, the Kitsilano city snow `s1-12` fix). Once
`across` was set, the decision was checked again only while the car stood still: rechecking it on
the move had made the car switch between clearing and waiting in city snow `s1-7`. So nothing on the
car's way across could take the decision back. In the regression's junction, a pedestrian stepping on
to the crosswalk of the street the car turns into, 9 m north of the junction, as the car moved off from
its wait point held it short of getting its body past the truck's lane: the pull-over's stop moved
short of the pedestrian (`held`) but stayed a clearing stop, so the car drove on and stopped 2 m short
of them with its rear across the westbound lane (its body 6.3 m into it). The fire truck, 87 m out at
the decision, stopped 16 m short of the car and stood there until it was stood down 20 s later. The
audit counted nothing: the car was in the junction, and the truck was not stuck behind it.

## The fix

On its way across, the car checks the decision again only when it is held, and only to take it back:

- **Held short by a pedestrian** in its path short of where its rear would be past the vehicle's path
  (`hold < past`): no time is enough, since it would stop in the vehicle's way.
- **Held to a crawl**: below 1 m/s (`EV_CRAWL_MPS`, half the 2 m/s the decision counts on) and not
  speeding up, with less than half the 2 s margin left at the speed it is held to.

Either way it must still be short of the vehicle's path and able to stop within the 1.5 m a short
stop overshoots, as for the standing decision; it then stops where it is on its own side of the street
(`waits`) and turns once the vehicle has gone by. A car speeding up from its wait point, or going
at the turning speed, keeps its decision, so the check cannot catch the ordinary start from rest. A
decision taken back stays taken back for that call (`withdrawn`, carried into a new plan for the
same vehicle), so the car cannot go back and forth between clearing and waiting. The check follows
the call it was made for: once the car is on its way, it no longer depends on the car's own bearing
on the vehicle, which swings round to its side as it turns. The standing decision is unchanged,
except that a pedestrian holding the car short of getting past the path now makes it wait there too.

The decision lives in `emergencyYield` alone: the pull-over candidate, Rules and the wording read
`snap.emergency` (`waits`, `clearing`), and the audit's junction rules are unchanged (it already
treats a car standing in a junction, out of the vehicle's way, as yielding).

## Regression

[`scripts/test_emergency_left_clear.mjs`](../../scripts/test_emergency_left_clear.mjs), on the
uncontrolled four-way junction of `scripts/test_emergency_left_wait.mjs`, with Rules driving:

- Held short by the pedestrian once on its way: the car keeps out of the truck's lane until the truck
  has gone by, the truck never stands still for it and is gone by within 15 s, the decision changes
  once (clearing to waiting) and never back, no collision, no failure to yield. Before the fix it
  fails at the first check (the car's body 6.31 m north, the lane from 0.38 m).
- Nothing in its way: the car clears the junction ahead of the truck as decided, never switching to
  waiting.
- In the snapshot: speeding up at 0.6 m/s, or at 2 m/s, it keeps the decision; held to a crawl
  (0.6 m/s, not speeding up) it takes it back and stops where it is; planned again at rest with time
  enough, it keeps waiting.

## Comparison

Rules and the cautious agent, lockstep, 40 traffic cars, Node 22.23.5 on Boat (xlarge). Before is
`d54cb584` (`main`); after is the same tree with this change. The before tree was checked with
`diff -r` against the after tree (only `static/js/sim/emergency-yield.js` differs). Bench and
arena reports were paired with `scripts/compare_runs.mjs`, the hard slice drive by drive; "identical"
means every field but timings.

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

All 405 drives are identical. The after tree's Kitsilano bare, city dry, rain, fog, snow and parking
runs and the eleven other maps' seed 1 runs are also identical, route for route, to the 17 committed
references of [7 December](../rules-baseline.md) (`scripts/bench_baseline.mjs`). The fog 23:30 leg
fails one route on both trees, as on `main`. The committed stub model tape still replays
(`scripts/test_model_recording.mjs`).

**City snow `s1-7`.** Logging the decision on both trees: an ambulance calls at 112.6 s while the
car moves at 1.44 m/s in a junction, and the car decides to clear it (9.99 s away). The car then
slows for its turn. Before, it took the decision back once it stood still (114.57 s, 0.29 m/s);
after, it takes it back as a crawl (113.93 s, 0.99 m/s, 8.46 s away). Each tree changes its mind
once and never back, and the drive is the same, field for field. The only other decision in the snow
leg (a fire truck on another route, at rest at 78.4 s) is kept on both trees.

## Still open

Nothing from this item. A car held short of getting across after it has already entered the
vehicle's path cannot back out of it; it then clears as before.
