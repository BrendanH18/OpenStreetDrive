# Mount Pleasant covering rows (7 December 2026)

ROADMAP 1.8, following the [other-maps soak](other-maps-soak-2026-12-06.md#still-open). Seven Mount
Pleasant covering-row drives failed on `main` at `00467252` (`scripts/soak.mjs --mode pairs --maps
mount_pleasant --seeds 1`): rows 2, 5, 7 and 9 `s1-2`, and rows 3, 6 and 12 `s1-1`. The soak record
also left a stall on East Broadway in Mount Pleasant city `s2-2` uninvestigated. Each was reproduced
on Boat (Rules, lockstep, Node 22.23.5). Three were simulation faults, fixed below with a regression
check each; the fixes turn five of the seven failures into passes and remove the stall. The other two
are written down, not fixed.

## The faults

| Drive | Fault | Cause | Fix |
|---|---|---|---|
| Rows 2, 5, 7 and 9 `s1-2` | Failed to yield to a contraflow cyclist; on rows 5 and 7 also a collision, and a timeout on row 5 | At East 10th Avenue and Kingsway a rider coming out of the contraflow lane turns left onto Kingsway across the car's right turn, at about 50°. `riderConflict` took any part of the rider's way within 60° of the car's as going the same way, so only a sliver of the turn, narrower than its 1 m samples, counted as crossing: the car saw the rider one step and not the next, braked, sped up and cut it off. The audit (World's `frontOnPath`) takes only 30° as going the same way | 30°, as the audit (`sim/contraflow.js`; [regression](../../scripts/test_contraflow_merge.mjs)) |
| Row 6 `s1-1` | Timeout | A traffic car pulling in to park (`NpcFleet.maybePark`) drove up behind a garbage truck as it stopped to collect and halted 0.6 m behind it. That close, it is too close to pull out round the truck and waits for it to leave; the truck's check before leaving (`DoubleParked.busy`) took anyone within 1 m of its rear as beside it, so each waited for the other, and the driven car behind both until the drive timed out | One standing behind the van or truck in its lane, its front short of the rear and not moved over to go round, no longer keeps it there (`sim/double-parked.js`; [regression](../../scripts/test_van_queue.mjs)) |
| City `s2-2` | 70 s stall on East Broadway (`e349`), three deadlock overrides; passed in 381.6 s | East Broadway's westbound curb lane is a bus lane on weekday afternoons. Its way ends at a node 33 m short of Scotia Street, where the street is only split in two. Cars may enter a bus lane in the last 50 m before a right turn, but `routeBusLane` measured that to the end of the edge the car was on and took the turn there (straight on), so the car was kept out of the curb lane until 33 m short of the turn. Pulling over for an ambulance on the way across, it stopped in the middle lane 3 m short of the signal's line; within 8 m of a junction line no lane change is offered (`CHANGE_JUNCTION_M`), and every lane manoeuvre leaves no room to reach the route's lane, so only the deadlock override moved it | The 50 m run to the turn itself, past a node nothing else meets (`turn_ahead`, `to_turn_m`; `sim/bus-lanes.js`; [regression](../../scripts/test_bus_lane_split.mjs)). The drive passes in 305.4 s with no deadlock |

## Left open

- **Row 3 `s1-1` (collision): a signal stop line clamped to the start of a short link.** The pack
  pipeline sets a signal's stop line back from the junction by `max(4, crossing half width + 4)`,
  never less than 1 m along the edge (`_stop_line_s`, `jev/osm/controls.py`). Signal `sig7`'s
  westbound approach is the 12 m link `e681`, which follows a stop sign (`stop45`, on `e466`), so its
  line sits 1 m into the link. Traffic car `car_p4` stopped 0.2 m past that line, in the corner of the
  car's right turn from `e706` into `e682`; the car waited for it and it for the car, and the deadlock
  creep drove the car into it at 157.7 s (at fault). About 30 signal approaches on the 12 bundled maps
  have a line clamped this way. The fix belongs in the pack (put the line on the edge before the
  link, which already holds a control, or keep it where the link starts), so it needs a
  `PACK_VERSION` bump, new packs for every map, and a decision on the schema for a line on another
  edge; not done here.
- **Row 12 `s1-1` (failed to yield at a roundabout): the driver.** The car came up to `yield44` at
  10 to 11 m/s, above what sensing asked for (8.8 m/s at 14.8 m from the line): every lane candidate
  ends near 5 m/s after its 3 s, so Rules' progress term preferred the fastest. `car_24`, in the ring
  and leaving it eastward, sped up; `ringBusy` turned true only 0.8 m short of the line, at 8 m/s,
  too late to stop. Sensing, `ringBusy` and the audit agree throughout, so the simulation is not at
  fault. This is Rules' approach speed, left as a result, not tuned to the route.

## Before and after

Rules, lockstep, suite seed 1 unless named, 40 traffic cars, Node 22.23.5 on Boat. Before is
`git archive 00467252`; after is `git archive afd808c3` (the three fixes). Reports were paired with
`scripts/compare_runs.mjs`; "changed" counts drives that differ in any field but timings.

| Leg | Before | After | Changed |
|---|---|---|---|
| Kitsilano bare, dry | 12/12 | 12/12 | 0 |
| Kitsilano city, dry, fog, rain and snow | 12/12 each | 12/12 each | 0 |
| Kitsilano city, dry, parking | 12/12 | 12/12 | 0 |
| 11 other maps, city dry, seed 1 | 22/22 | 22/22 | 2 |
| 11 other maps, city dry, seed 2 | 22/22 | 22/22 | 1 |
| Hard city slice | 5/5 | 5/5 | 0 |
| Arena, Rules and cautious, guarded and open | 62/62 each | 62/62 each | 0 |
| Mount Pleasant covering rows, seed 1 | 19/26 | 24/26 | 5 (the fixed drives) |

No drive went from pass to fail. The changed drives:

- Mount Pleasant city `s2-2`: 381.6 s with three deadlock overrides to 305.4 s with none (bus lanes).
- Toronto city `s1-1`: 326.2 s to 278.5 s, 100 s to 58.7 s stopped (the van and truck fix).
- Québec City city `s1-1`: 255.8 s to 278.4 s, with one more re-route at 237.4 s (the contraflow fix:
  the car now keeps a rider crossing its way at 30° to 60° in sight and waits for it).
- Covering rows 2, 5, 7 and 9 `s1-2` and row 6 `s1-1` now pass.

The Kitsilano legs are unchanged, so results under suite `v4`'s canonical conditions do not move;
the suite stays `v4` and no reference is rebaselined. The committed stub model recording
(`scripts/test_model_recording.mjs`) and the Jev fixtures (`build_jev_fixtures.mjs --check`) are
unchanged.
