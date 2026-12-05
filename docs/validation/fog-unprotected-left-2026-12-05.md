# Unprotected left turns with short sight (5 December 2026)

ROADMAP 1.8, "Unprotected lefts in fog". In fog the car sees 28 m. Turning left across oncoming traffic
at 11 m/s it needs about 3.5 s from the wait point, in which that traffic covers about 40 m. Rules
came up to an unsigned left at 9-10 m/s and turned at 6-7 m/s, so an oncoming car that came out of the
fog found it already in its path ([night record](night-2026-11-12.md), fog `s1-6` at 23:30).

## The fix

`oncomingSight` (`static/js/brain/sensors.js`) applies the roundabout's sight check to a left turn:

- On each oncoming lane, the look point is where a vehicle at that street's speed (its limit, slowed
  for the weather) would be now to reach the junction before the car, setting off from its wait point
  at walking pace, has cleared the turn: the time `oncomingYield` holds a vehicle it sees to. It is
  never further than 80 m (clear daylight) from where the stop zone before the wait point starts, so
  in clear daylight with nothing in the way nothing changes.
- Within stopping distance of the wait point (an easy rate and one second to react) and short of its
  stop zone, a look point the car cannot see now, nor from where that zone starts, holds it at the
  wait point as a vehicle would (`intersection.oncoming` with `id` null and `view.hidden_by` null).
- Still hidden where the stop zone starts, `intersection.blind_approach` brings it up to the wait
  point at walking pace (1.5 m/s), latched across physics steps and applied to the law being executed
  while a decision is pending. This is the roundabout's ceiling, now one field and one latch for both
  (`blindApproachSpeed`, `World.sightCrawl`; it was `roundabout.approach_speed_mps` and
  `World.roundaboutCrawl`).
- At the wait point it has seen what it can and turns once nothing it can see is coming.

Fog, rain, snow, darkness and buildings all count, through `visibility.canSee`.

## What 28 m cannot fix

From the wait point no left turn in front of 11 m/s traffic can be checked in 28 m of fog. Waiting
until the car can see far enough would mean never turning, so the car takes the risk a driver who
could see would take: it turns slowly from the wait point once nothing it can see is coming. On the
synthetic junction in `scripts/test_fog_unprotected_left.mjs`, 221 starts of an oncoming car at
11.1 m/s, 0.5 m apart:

| Oncoming car | Before: failures (collisions) | After: failures (collisions) |
| --- | --- | --- |
| never brakes | 40 (24) | 23 (7) |
| brakes hard once it sees the car in its lane within 28 m | 13 (6) | 1 (0) |

Every failure after the fix is a car just beyond 28 m at the moment the car leaves the wait point.
Without the fix the car came up at speed; with it the car is never caught partway through a fast turn.

## Seeded benchmark

Kitsilano, seed 1, Rules, Node 22 on Boat, 12 routes. Run files not committed; no rebaseline.

| Run | Before | After |
| --- | --- | --- |
| bare, dry | 12/12 | 12/12. `s1-2` 142.7 to 147.5 s: a building hides one oncoming approach at an unsigned junction (`n249634282`), so the car creeps up to its wait point. Every other route same duration |
| city, dry | 12/12 | 12/12, every route same duration and summary |
| city, fog | 12/12 | 12/12, 2,234 to 2,320 s of time lost; failed to yield 0 to 0, safety brakes 10 to 8 |

City fog route times (s), before to after: `s1-1` 126.5 to 126.5, `s1-2` 220.8 to 227.2, `s1-3` 105.9 to
106.7, `s1-4` 358.1 to 370.7, `s1-5` 216.9 to 221.4, `s1-6` 270.5 to 271.8, `s1-7` 283.7 to 311.9,
`s1-8` 219.1 to 247.4, `s1-9` 348.8 to 342.9, `s1-10` 260.0 to 265.7, `s1-11` 244.5 to 241.0,
`s1-12` 339.3 to 346.4.

Not run: city in rain and snow (weekly), and night (23:30). In those conditions the look point is also
out of sight, so every unprotected left gets the same walking-pace approach.
