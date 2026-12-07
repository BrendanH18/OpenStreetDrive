# Feature marks placed from summed edge lengths (7 December 2026)

The [other-maps soak](other-maps-soak-2026-12-06.md) (fix 5) found the contraflow record placing the
car's wait for a cyclist from summed edge lengths (`Route.edgeStarts`), metres off the route's own
polyline, and moved it to the polyline (`laneEdgeStarts`, `laneEdgeAt`). Seven other feature records
still read `route.edgeStarts`. This round checked each one for the same fault.

## How far the sums drift

Summed edge lengths drift from the polyline at every rounded corner, and the drift grows along the
route. On 150 routes per map shaped like the suite's (350 to 1,400 m, the router's lane choices,
`browserRoute`), at the furthest edge of each route:

| | Median | 90th percentile | Largest |
|---|---|---|---|
| Sums ahead of the polyline, per map | 6 to 13 m | 14 to 27 m | 61 m |

So one route in ten is more than 14 to 27 m off by its end, depending on the map. A few routes have
the sums behind the polyline instead, by up to 67 m on one route.

## Per record

| Record | Use of the sums | Drifts? | Change |
|---|---|---|---|
| Double-parked vans (`sim/features/double-parked.js`) | Each mark (rear, wait, way round) was projected onto the polyline, but a projection more than 15 m from the summed estimate was refused and the estimate used. The car's place along the van's street (`sFront`, for the way round's time and the queue check) came from the sums with no projection. | Yes. On a route into Brunswick Avenue, Toronto, from 1 km away (36 m of drift), the car's wait was 36 m past the real wait point, and `way.need_s` was measured from 36 m back. | Marks and `sFront` from the polyline |
| Work zones (`sim/features/work-zones.js`) | The same projection with the 15 m refusal. | Yes. The flagger's stop line was 36 m past the real line on the same route. | Marks from the polyline |
| Lane closures (`sim/features/lane-closure.js`) | The same, with a 5 m projection distance, and whether the car is on the closure's street (`p.s >= edgeStarts[i]`). | Yes. On a route into 14 Avenue SW, Calgary (22 m of drift), the merge point was 24 m past the real one. | Marks and the street test from the polyline |
| Passing cyclists (`sim/features/cyclist-pass.js`) | The street the car is on came from the sums (`Route.edgeIndexAt`), and its marks used the same projection with the 15 m refusal. | Yes. Just after the car turned into West 10th Avenue, Kitsilano, at the end of a 1.3 km route (22 m of drift), the record still took the car to be on the street before, and the cyclist ahead was not seen. | `laneEdgeAt`, and marks from the polyline |
| Driveway reversers (`sim/driveway-reversers.js`) | `edgeStarts[i]` only ends the search for a driveway once an edge starts beyond the spawn window. Each candidate's place comes from projecting it onto the route (`route.project`). | No. Drift can end the search early, so a driveway in the first metres of the window's last street is not offered. Nothing is placed wrongly. | None |
| Geese (`sim/geese.js`) | The same loop bound, and the same projection of each crossing place. | No, for the same reason. | None |
| Black ice (`sim/black-ice.js`) | Bridges use `laneEdgeStarts` already. `edgeStarts[1] - length` on the first edge is minus the route's start along it, which is exact. `edgeStarts` is only a fallback for a route stub without `laneEdgeStarts`. Patches come from sampling the polyline. | No | None |

The fix adds three `Route` methods in `map/route.js`, shared by the four records:
- `edgeArc(i, x)`: the polyline distance `x` metres along route edge `i`, counted from where the
  polyline passes the edge's first node (`laneEdgeStarts`), or on the first edge from where the route
  starts.
- `edgePointArc(i, x, q, near)`: the projection of point `q` onto the polyline, checked against
  `edgeArc` instead of the sums.
- `edgeEndingAfter(s, match)`: the first matching route edge whose polyline end is beyond `s`.

Projections are found as before, so where the sums were within 15 m, marks are where they were.

A rounded corner into a street still leaves `edgeArc` up to about 3 m off a mark (2.6 m on the
Calgary route). Marks beside the route are projected, so this only affects the van record's `sFront`,
as it did before.

Regression check: `scripts/test_route_edge_drift.mjs`. It drives the three routes above, places the
van, a work zone, a lane closure and a cyclist on them, and checks each mark against its projection
onto the polyline. Each of the four record checks fails without the fix: the wait 36 m on, the stop
line 36 m on, the merge 24 m on, and the cyclist unseen.

## Before and after

Rules, lockstep, 40 traffic cars, Node 22.23.5 on Boat (xlarge). Before is `git archive 00467252`;
after is this branch. Reports were paired with `scripts/compare_runs.mjs`. "Changed" counts drives
that differ in any field but timings.

| Leg | Before | After | Changed |
|---|---|---|---|
| Kitsilano bare, dry, seed 1 | 12/12 | 12/12 | 0 |
| Kitsilano city, dry, seed 1 | 12/12 | 12/12 | 1 (`s1-7`) |
| Kitsilano city, fog, seed 1 | 12/12 | 12/12 | 0 |
| Kitsilano city, rain, seed 1 | 12/12 | 12/12 | 0 |
| Kitsilano city, snow, seed 1 | 12/12 | 12/12 | 1 (`s1-7`) |
| Kitsilano city, dry, parking, seed 1 | 12/12 | 12/12 | 1 (`s1-7`) |
| 11 other maps, city dry, seed 1, two routes each | 22/22 | 22/22 | 0 |
| 11 other maps, city dry, seed 2, two routes each | 22/22 | 22/22 | 0 |

No route went from pass to fail. Only the cyclist-pass change moved anything: in a leave-one-out
tree with that record reverted, `s1-7` was identical to before. On `s1-7` the car now sees the
cyclist on `e503`, its second street, from t = 18.8 s, when its rear axle passes the street's start
on the polyline. Before, it saw it from t = 19.7 s, 2.7 m later, when the summed lengths put it on
that street. From there the drives part:

| `s1-7` | Before | After |
|---|---|---|
| City dry | Missed a turn and replanned at 243.6 s; arrived at 361.9 s after 1,753 m | Arrived at 254.6 s after 1,424 m |
| City dry with parking | Replanned once; 1,754 m | No replan; 1,383 m, parked at `space:e110@66.8` |
| City snow | Arrived at 693.0 s | A following safety brake at 635.1 s (gap 2.0 m, TTC 5.0 s); arrived at 722.1 s |

The stub model tape (`scripts/test_model_recording.mjs`) and the Jev fixtures
(`scripts/build_jev_fixtures.mjs --check`, 0 stale) are unchanged. The Kitsilano city references in
`data/runs/` change in `s1-7` (dry, snow, dry with parking), so the next rebaseline picks them up.

## Left open

- Two core callers took the car's street from the sums with `Route.edgeIndexAt`:
  `sim/emergency-yield.js` and `sim/snowbanks.js`. Both use `Route.laneEdgeAt` since the merged round
  ([record](city-faults-round-3-2026-12-07.md)), and `scripts/test_route_edge_drift.mjs` checks no
  module outside `Route` calls `edgeIndexAt`.
- Turn positions other than U-turns still come from the server's summed `at_m`
  ([Victoria record](victoria-s2-2026-11-12.md)).
