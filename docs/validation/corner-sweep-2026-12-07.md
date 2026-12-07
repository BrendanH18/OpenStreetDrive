# Long vehicles at corners (7 December 2026)

ROADMAP 1.8, the two corner items left open by the [city traffic faults](city-traffic-faults-2026-12-05.md#still-open)
record. A long vehicle's nose swings out far wider than its rear axle's path through a turn: a bus that
starts a turn over a car waiting at the line where it turns stops part way round, across that car's
way, and neither can move. School buses checked for this at signals (`waitAtCorner`, Kitsilano city
rain `s1-5`) and with no sign or signal on their approach (`waitBeforeTurn`, Mount Pleasant covering
row 7 `s1-1`, [record](other-maps-soak-2026-12-06.md)), but not at a stop sign or an all-way stop.
Transit buses, snow plows, garbage trucks and emergency trucks had no check at all.

## The fix

One check, `cornerWait` in [`sim/corner-sweep.js`](../../static/js/sim/corner-sweep.js), is called
from the traffic stop hook (`trafficStop`) of each record with a long vehicle: transit buses
(`features/buses.js`), school buses (`features/school-buses.js`), snow plows (`features/snow-plow.js`),
garbage trucks (`features/collection-truck.js`) and emergency vehicles (`features/emergency.js`). No
core file names a feature. The vehicle's next left or right turn is rolled on its own model, at the
speed traffic takes the corner, against the vehicles that could be waiting there:

| Its approach | Waits at | For |
|---|---|---|
| Signal | its own line, on its green | a vehicle at, or coming up to, the line of another of the signal's approaches (as `waitAtCorner`) |
| Stop sign or all-way stop | its own line, after its stop | those, and any vehicle standing still off its way; at an all-way stop it lets the one it would sweep over go first |
| No sign or signal | where a stop line would be, while it can still stop there braking at `comfort().decel` | a vehicle standing still off its way (as `waitBeforeTurn`), and one within 8 m of the line of a controlled approach to that junction, moving or not |

At an all-way stop the vehicle at the other line waits for its turn, and a bus that stopped first
holds the turn. Waiting for that vehicle would leave both waiting, so the bus gives up its place to
it (`AllWayStops.defer` in `sim/all-way.js`): the queue counts it as going after that vehicle until
the bus no longer waits for it. With nothing deferred, the queue is as before.

An emergency vehicle with its siren on is not held. Everyone near its way gives way to it and stays
where they are, so it would wait for them until it was stood down, and its own body checks already
stop it short of anything in its way (`sim/emergency-traffic.js`). Stood down, it drives as traffic,
and the check holds it like the others.

The check runs only for these vehicles, which exist only while their features are on. It draws no
random numbers, so with every feature off nothing changes, and the bare suite and the arena are
identical.

## A fault the first run found

The first comparison (the check without the last row's second part) failed Mount Pleasant city seed
2 `s2-2`, a timeout at 430.8 s. A car (`car_p6`) stood at the stop sign on Guelph Street (`e192`) to
turn left onto East Broadway, and `bus_4` came along East Broadway (`e131`, no sign) to turn right
into Guelph. The bus began to wait for the car. Then the car crept off its line at 0.7 m/s to go, so
it was no longer standing still and dropped out of the check. The bus was now too close to stop
short, so it drove on. The car stopped again as the bus came, and the bus pulled in over it and
stopped nose to nose with it. A garbage truck behind the bus, an ambulance that then stood down, and
the driven car queued behind them for the rest of the drive. On `00467252` the same route passed in
381.6 s with three deadlock overrides. With no sign or signal on the bus's approach, the check now
also counts a vehicle within 8 m of the line of a controlled approach to that junction, whatever its
speed, and the route passes in 353.6 s with none.

## Regression

[`scripts/test_corner_sweep.mjs`](../../scripts/test_corner_sweep.mjs) builds each situation and fails
on `00467252`:

- every vehicle (school bus, bus, snow plow, garbage truck, stood-down fire truck) at the Kitsilano
  all-way stop `n249634278` (`e167` right into `e519`, the car at `e518`'s line) and at Mount
  Pleasant's Main Street right into East 6th Avenue (no sign, the car at the stop sign on East 6th). It
  waits short of its line, never touches the car, turns once the car has gone, and turns without
  waiting when nobody is there. On `00467252` each ended 13 m past its line at the all-way stop, and
  every vehicle but the school bus ended 18 to 22 m past where it should wait on Main Street;
- a school bus at the two-way stop `n3458502750` (`e8` right into `e175`, the car at `e176`'s line;
  9 m past on `00467252`);
- the car in the all-way stop's queue, stopped more than a second after the bus. The car gets its turn
  first and the bus turns after it. Without the deferral both wait;
- a bus and a school bus on East Broadway turning into Guelph Street while the car stands, and while
  it creeps at 0.7 m/s, at Guelph's stop line (the `s2-2` fault). Without the creeping rule the bus
  turns over it.

## Before and after

Rules, lockstep, 40 traffic cars, Node 22.23.5 on Boat. Before is `git archive 00467252`; after is
this branch at `069d9189`. Reports were paired with `scripts/compare_runs.mjs`; "changed" counts drives
that differ in any field but timings. The before tree reproduces the totals and times of the
[6 December record](other-maps-soak-2026-12-06.md#before-and-after) (Mount Pleasant `s2-2` 381.6 s).

| Leg | Before | After | Changed | Time changes (s) |
|---|---|---|---|---|
| Kitsilano bare, dry | 12/12 | 12/12 | 0 | |
| Kitsilano city, dry | 12/12 | 12/12 | 0 | |
| Kitsilano city, fog | 12/12 | 12/12 | 0 | |
| Kitsilano city, rain | 12/12 | 12/12 | 2 | `s1-4` 460.2 to 469.3; `s1-7` 369.5 to 364.2 |
| Kitsilano city, snow | 12/12 | 12/12 | 2 | `s1-6` 425.5 to 433.2; `s1-11` 318.2 to 318.1 |
| Kitsilano city, dry, parking | 12/12 | 12/12 | 0 | |
| 11 other maps, city dry, two routes, seed 1 | 22/22 | 22/22 | 1 | Toronto `s1-1` 326.2 to 326.8 |
| 11 other maps, city dry, two routes, seed 2 | 22/22 | 22/22 | 4 | Mount Pleasant `s2-2` 381.6 to 353.6 (deadlock overrides 3 to 0); Toronto `s2-2` 176.4 to 188.9; Québec City `s2-2` 130.2 to 129.5; Toronto `s2-1` unchanged in time, `crew_close_passes` no longer reported (no truck stopped to collect in sight) |
| Hard city slice | 5/5 | 5/5 | 0 | |
| Arena, Rules, guarded and open | 62/62 each | 62/62 each | 0 | |
| Arena, cautious, guarded and open | 62/62 each | 62/62 each | 0 | |

No route went from pass to fail. The committed stub model tape (`scripts/test_model_recording.mjs`)
still replays, and no Jev fixture is stale (`scripts/build_jev_fixtures.mjs --check`). The Kitsilano
city rain and snow runs change, so the committed references in `data/runs/` need a rebaseline before
`--baseline newest` compares them again.

## Still open

- Only school buses avoid a corner where a parked car is in their sweep (`avoidCorner`,
  `cornerTrapped`). Transit buses keep to their route and cannot go another way. Plows, garbage
  trucks and stood-down emergency vehicles could, but do not.
- Two long vehicles whose turns would each sweep over the other, waiting at opposite lines of one
  junction, would each wait for the other. Neither of these runs met that.
- A vehicle standing off its way for good (a double-parked van, say) keeps a long vehicle waiting
  short of the corner. A long vehicle that pulled in would have stopped in the junction instead.
