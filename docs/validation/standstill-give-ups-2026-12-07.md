# Two standstills that never resolved (7 December 2026)

Issues #185 and #186, both found while reviewing #183. In each, one road user waited for another
that would never move.

## Driveway reverser cycling (#186)

A car backing out of a driveway (`sim/driveway-reversers.js`) that `blocked()` holds on its way
out for `GIVE_WAY_S` (3 s) gives up, drives forward to where it looked from (`retreat`) and looks
again. From `look` it went `out` once `laneClear()` passed. The two tests check different things:
`blocked()` checks the car's own way, while `laneClear()` checks only bodies on or heading along the
lane, and skips one standing more than 3 m short of the spot. So a body that stood in its way but
failed the lane test (stopped across the driveway's mouth, say) never stopped `look`, yet always
blocked `out`. The car backed out, waited 3 s, retreated, looked and backed out again for as long
as that body stayed.

`blocked()` now returns the body that holds it. On a retreat the car remembers that body and where
it stood (`heldBy`), and goes from `look` to `out` only once that body has gone, or moved 0.5 m
(`stillHeld`). It looks for that body around where the body stood, since the car may have retreated
out of reach of it, and does not hold that body if it is a pedestrian (`holdPedestrians`), so the
two never wait for each other. What counts as being in its way, and the lane check, are unchanged.

[`scripts/test_reverser_blocked_retreat.mjs`](../../scripts/test_reverser_blocked_retreat.mjs)
adds the case: a car-sized body stands across the way out, 2.5 m clear of where the car looks from,
where the lane check passes over it. On `cd90de58` the car retreated 4 times in 40 s. Now it
retreats once, waits where it looked from, and backs out and drives off once the body has gone.

## School bus waiting at a corner (#185)

A long vehicle whose next turn would sweep its body over a vehicle waiting at the line where it
turns waits short of the corner until that vehicle has gone (`cornerWait`,
[record](corner-sweep-2026-12-07.md)). If that vehicle is itself waiting for the bus, neither
moves. That vehicle could be a model driver at a stop sign on the street the bus turns into, which
keeps yielding to the bus as cross traffic. Rules' sensing treats a bus stopped short of the
junction as no longer coming and goes first, and so does traffic: `crossComing`, `givesWay` and
`unsignedComing` in `sim/npc.js` skip vehicles slower than 1, 0.2 and 0.3 m/s.

A school bus that has stood `CORNER_GIVE_UP_S` (20 s) waiting for the same vehicle, which has not
moved 0.5 m in that time, now goes the gentlest other way from the street it turns from that it can
take from the lane it stands in and that sweeps over neither that vehicle nor a parked car
(`SchoolBuses.leaveCorner`, from the record's `trafficReplan` hook, after `avoidCorner`). Each way is
tried on a scratch path, and the bus takes the path that was checked, so a bus with no such way
keeps its own path, and none draws random numbers to choose. It does not give up at a signal, where
the vehicle it waits for is waiting for its own light, nor on a school stop: only in its `drive`
phase, not while it approaches a stop, stands at it with its reds on or leaves it.
`cornerWait` now records the turn (`from`, `to`) and the control on its approach in
`n.cornerSweep`. Other long vehicles are unchanged: transit buses keep to their routes, and plows,
garbage trucks and stood-down emergency vehicles do not change their way at corners
([still open](corner-sweep-2026-12-07.md#still-open)).

[`scripts/test_corner_sweep.mjs`](../../scripts/test_corner_sweep.mjs) adds the cases at Mount
Pleasant's Main Street into East 6th Avenue (no sign) and East Broadway into Guelph Street (the
`s2-2` corner). With the car standing at the stop sign for good, the bus waits more than 20 s, goes
another way, never touches the car and drives clear. A traffic car at that stop sign goes first,
and the bus turns after it. The school bus's existing all-way stop and uncontrolled-corner cases
now see it go another way after 20 s if the car never leaves. On `cd90de58` the standing-car cases
fail: the bus waits for good.
[`scripts/test_school_bus_signal_corner.mjs`](../../scripts/test_school_bus_signal_corner.mjs) now
holds the car at its red line for 45 s and checks that the bus still waits at its line and does not
give the turn up. Without the signal exception its front ends 48 m past the line.
[`scripts/test_school_bus_turn_wait.mjs`](../../scripts/test_school_bus_turn_wait.mjs) now counts a
turn only into East 6th, not any later way west.

## Before and after

Rules, lockstep, 40 traffic cars, Node 22.23.5 on Boat (xlarge, 16 vCPUs). Before is
`git archive cd90de58`; after is that tree with this change. Benchmark and arena reports were
paired with `scripts/compare_runs.mjs`, and the soak reports drive by drive; "changed" counts
drives that differ in any field but timings.

| Leg | Before | After | Changed |
|---|---|---|---|
| Kitsilano bare, dry | 12/12 | 12/12 | 0 |
| Kitsilano city, dry | 12/12 | 12/12 | 0 |
| Kitsilano city, fog | 12/12 | 12/12 | 0 |
| Kitsilano city, rain | 12/12 | 12/12 | 0 |
| Kitsilano city, snow | 12/12 | 12/12 | 0 |
| Kitsilano city, dry, parking | 12/12 | 12/12 | 0 |
| 12 maps, city dry, seeds 1 and 2, two routes each | 48/48 | 48/48 | 0 |
| Covering rows, Kitsilano, seed 1 | 26/26 | 26/26 | 0 |
| Covering rows, Mount Pleasant, seed 1 | 24/26 | 24/26 | 0 |
| Hard city slice | 5/5 | 5/5 | 0 |
| Arena, Rules, guarded and open | 62/62 each | 62/62 each | 0 |
| Arena, cautious, guarded and open | 62/62 each | 62/62 each | 0 |

No drive changed, so the committed references stand. In these drives no school bus waited 20 s at
a corner and no driveway reverser met a body that the lane check passes over. The soak flags
Ottawa seed 2 `s2-2` and Saskatoon seed 2 `s2-1` as stuck on both trees; both routes pass. Mount
Pleasant covering rows 3 and 12 `s1-1` fail on both, as the
[round 3 record](city-faults-round-3-2026-12-07.md#still-open) left them. Mount Pleasant row 7
`s1-1`, the corner where #185 was found, passes unchanged: Rules' car goes first.
