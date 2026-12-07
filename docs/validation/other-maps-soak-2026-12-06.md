# Other-maps city soak (6 December 2026)

ROADMAP 1.8. The weekly soak (`soak.yml`) drives Kitsilano, Toronto, Calgary and Victoria. This
round drove the eight maps it leaves out (Mount Pleasant, Montréal, Ottawa, Québec City, Halifax,
Winnipeg, Edmonton and Saskatoon) with the same settings: Rules, lockstep, `--features city`, dry,
40 traffic cars, suite seeds 1 and 2, two routes each (`scripts/soak.mjs --maps
mount_pleasant,montreal,ottawa,quebec_city,halifax,winnipeg,edmonton,saskatoon --seeds 1,2 --count 2`;
the default `--mode all` also runs the covering rows on the first map, Mount Pleasant), on
`main` at `ac4d6b5f`. **27 of 32 routes passed.** Edmonton, Halifax and Québec City passed every
route. Each of the five failures had its own cause, fixed below. Run together, the fixes exposed two
more faults, fixed in turn, and changed results under suite `v3`'s conditions, so this record also
makes suite `v4` the active suite.

## The faults

| # | Drive | Fault | Cause | Fix |
|---|---|---|---|---|
| 1 | Ottawa `s2-2` | Stuck behind a driveway reverser, an ambulance behind it; failed to yield | Parked cars hid the reverser until the car was 5 m away; the car stopped in the room the reverser needed, and each waited for the other | A reverser held 3 s (`GIVE_WAY_S`) while backing into the lane drives forward to where it looked from and looks again; its claim and prediction follow (`sim/driveway-reversers.js`) |
| 2 | Ottawa `s2-2` | Hit pothole `ph464` at 24.7 km/h (safe 17.8) | A contraflow rider came into sight while the car eased round the pothole; the rider's move-over replaced the pothole line, and `hard_brake` kept the rider's line | Braking hard within 12 m (`BRAKE_KEEP_M`) of a pothole keeps the line round it (`brakeDetour`, `sim/features/potholes.js`) |
| 3 | Saskatoon `s2-1` | Stuck at signal `sig16` for three minutes | Short legs put the end of a crosswalk inside the lane the car turned into; the car stopped short of a pedestrian there, within the 0.4 m margin `occupiedCrossing` keeps round a stopped vehicle, so the pedestrian stayed at the curb through the walk signal | A pedestrian at the curb held 3 s (`ROUND_S`) only by a stopped vehicle near, not across, their crosswalk steps off (`sim/pedestrians.js`) |
| 4 | Winnipeg `s2-1` | "Drove in a reserved bus lane" on Disraeli Freeway | The car was on its route, an unnamed link sharing a node with the freeway; 0.9 m right of the link's centre the nearest lane was the freeway's reserved lane, and the audit took that lane as the car's | Within half a lane width of its route street's lane, the audit takes the route's lane (`laneUnderCar`, `sim/bus-lanes.js`) |
| 5 | Montréal `s2-1` | Car, contraflow cyclist and ambulance stood still until the timeout | The car placed its wait for the rider from summed edge lengths, 4 m out from the polyline after eight rounded corners, so it waited inside the junction the rider needed to leave | Contraflow streets ahead are found on the route's polyline (`laneEdgeStarts`, `laneEdgeAt`, `sim/features/contraflow.js`) |
| 6 | Mount Pleasant `s2-2` | Gridlock behind a school bus on East 11th Avenue; timeout | The bus was placed already committed to a 90° bend whose outside corner a parked car blocks; `avoidCorner` checked only the next corner and had no other way to take | The corner check covers every bend the next turn commits the bus to (`committedEnd`), and placement rejects a trapped spot (`cornerTrapped`, `sim/features/school-buses.js`) |
| 7 | Mount Pleasant `s2-2` | Failed to yield to an ambulance on Prince Edward Street | The car stood still in its own lane while the ambulance passed down the middle; `auditOncoming` did not check the car was moving | A car standing still (under 0.3 m/s) with both front corners on its own side, short of the street's end, is not failing to yield (`sim/world.js`) |
| 8 | Edmonton `s1-2`, with fix 5 | Failed to yield to a fire truck | Fix 5 moved where the car met the truck: crawling at 2 m/s, 4.72 m short of a give-way line, it was 0.2 m outside the audit's line-stop bound, so the audit asked for a full 8 m pull-over | A crawl with less than a pull-over's run (`AUDIT_EV_RUN_M`) before its look point counts as heading for the line stop (`approachingLook`, `sim/emergency-audit.js`) |
| 9 | Kitsilano parking `s1-12`, with fixes 3 and 6 | Arrived without parking | A parked car pulling out beside the car's stop point counted as blocking the way back (`blockerBehind`), and it would not go while the car was within 12 m; both waited until `WAIT_MAX_S` | A car pulling out whose front is not behind the car's rear bumper does not block the reverse (`sim/parallel-park.js`) |
| 10 | Mount Pleasant covering row 7 `s1-1`, with fix 6 | At-fault collision with `school_bus_2` | `cornerTrapped` rejected the first bus at t=0, shifting the school buses' stream; `school_bus_2` then turned right with the right of way across a car waiting at a stop sign 17 m short of Main Street, saw it only within braking distance and stopped nose across the car's way, and the car's deadlock creep drove into it. School buses had checked a turn only against cars at a signal (`waitAtCorner`) and parked cars (`avoidCorner`) | With no sign or signal on its approach, a bus whose next turn would sweep over a vehicle standing off its way waits where a stop line would be, while it can still stop comfortably, and turns once it has gone (`waitBeforeTurn`, `sim/features/school-buses.js`) |

Faults 8 and 9 were found by the first combined run, which failed Edmonton `s1-2` and Kitsilano city
dry with parking `s1-12`, and fault 10 by the Mount Pleasant covering rows after it, where row 7
`s1-1` passed on `main` and failed with every fix. Single-fix and leave-one-out trees named the fixes each needed (8: fix 5
alone; 9: fixes 3 and 6 together). Each fix has a regression check that fails without it:
`test_reverser_blocked_retreat`, `test_pothole_brake_line`, `test_pedestrian_curb_standoff`,
`test_bus_lane_link`, `test_contraflow_exit`, `test_school_bus_bend` (faults 6 and 7),
`test_emergency_give_way_look`, `test_parking_ego` and `test_school_bus_turn_wait` (all
`scripts/*.mjs`).

Left alone: Ottawa `s2-2` starts in lane 0 of three-lane Slater Street with 13 m to reach lane 2, and
the car waits at `hard_brake` until the stuck-creep override at 12 s. The route generator chose that
start; changing it would change the frozen suites.

## Before and after

Rules, lockstep, suite seed 1 unless named, 40 traffic cars, Node 22.23.5 on Boat. Before is
`git archive ac4d6b5f`; after is this branch with every fix. Reports were paired with
`scripts/compare_runs.mjs`; "changed" counts drives that differ in any field but timings.

| Leg | Before | After | Changed | Largest time changes (s) |
|---|---|---|---|---|
| Kitsilano bare, dry | 12/12 | 12/12 | 0 | |
| Kitsilano city, dry | 12/12 | 12/12 | 6 | `s1-9` 336.5 to 280.0 |
| Kitsilano city, fog | 12/12 | 12/12 | 6 | `s1-2` 233.4 to 262.8; `s1-4` 371.5 to 396.0 |
| Kitsilano city, rain | 12/12 | 12/12 | 5 | `s1-6` 298.4 to 357.0; `s1-4` 425.8 to 460.2 |
| Kitsilano city, snow | 12/12 | 12/12 | 7 | `s1-7` 611.1 to 693.0; `s1-9` 588.8 to 523.6; `s1-4` 764.2 to 747.5 |
| Kitsilano city, dry, parking | 12/12 | 12/12 | 6 | `s1-9` 336.5 to 280.0 |
| 11 other maps, city dry, seed 1 | 22/22 | 22/22 | 8 | Edmonton `s1-2` 319.6 to 238.0; Toronto `s1-1` 268.7 to 326.2 |
| 11 other maps, city dry, seed 2 | 17/22 | 22/22 | 8 | Mount Pleasant `s2-2` timeout to 381.6 |
| Hard city slice | 5/5 | 5/5 | | |
| Arena, Rules and cautious, guarded and open | 62/62 each | 62/62 each | 1 each (`contraflow`) | |
| Mount Pleasant covering rows, seed 1 | 19/26 | 19/26 | | the same seven drives fail |

The before tree reproduces every 5 December reference's totals. The five seed 2 failures before are
the soak's (Mount Pleasant `s2-2`, Montréal `s2-1`, Ottawa `s2-2`, Winnipeg `s2-1`, Saskatoon
`s2-1`). The after runs are the new references (`docs/rules-baseline.md`, 6 December). The four
Kitsilano city weather runs are labelled `v4`.

## Suite v4

These fixes change results under suite `v3`'s canonical conditions, so this branch adds
[v4](../../data/suites/v4.json), defined from `ac4d6b5f`, with the same drives, routes and maps, and
makes it the active suite. `v1` to `v3` stay loadable, so a report or tape that declares them is
still checked against its own definition. The [open-track repeat plan](arena-repeat-plan.md) was
reissued for `v4` before any repeat was recorded.

## Still open

- (7 December: five of these now pass and the `s2-2` stall below is gone; rows 3 and 12 stay open,
  [record](mount-pleasant-covering-2026-12-07.md).)
- Mount Pleasant covering rows (`soak.mjs --mode pairs --maps mount_pleasant --seeds 1`): seven drives fail on `main` and on this
  branch, the same seven (rows 2, 5, 7 and 9 `s1-2`; rows 3, 6 and 12 `s1-1`). Four involve contraflow
  cyclists. The weekly soak runs covering rows on Kitsilano only, so these were not seen before.
- Seven other feature records place things from summed edge lengths (`route.edgeStarts`): driveway
  reversers, geese, cyclist passing, double-parked vans, lane closures, work zones and black ice. Some
  correct for the drift; none was checked here for the fault fix 5 found in the contraflow record.
  *Checked 7 December:* four of them (vans, work zones, lane closures, cyclist passing) placed marks
  tens of metres off on long routes and now use the polyline; the other three were already right
  ([record](route-edge-drift-2026-12-07.md)).
- Montréal `s2-1` passes in 446.4 s, partly after a power-cut all-way stop at `sig16` where the car
  waited behind a bus queued past the junction and an ambulance behind it stood down after 20 s.
  The wait follows the rules as written.
- Mount Pleasant `s2-2` passes in 381.6 s, close to its limit, partly after a stall on East Broadway
  (`e349`) between about 290 and 355 s with three deadlock overrides, not investigated.
