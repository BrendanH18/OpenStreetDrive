# Opt-in features table and shared-code touchpoints

The full registry table and shared-code touchpoints for the
[opt-in feature pattern](../../AGENTS.md#opt-in-features).

Modules are in `static/js/sim/`; every feature's record is in `static/js/sim/features/`, listed in `FEATURES`. The metric column names benchmark result fields. A dash means the feature has no separate entry for that column. Seen flags gate feature-specific fields only.

| Feature | Option | Flag | Module | Shared test | Benchmark metric | Seen |
|---|---|---|---|---|---|---|
| [Transit buses](simulation.md) | buses (World and fleet) | buses | bus.js, transit-runs.js | busRelation | failed_to_yield | — |
| [Emergency vehicles](simulation.md) | emergency (fleet) | emergency | emergency.js, emergency-traffic.js, emergency-yield.js, emergency-audit.js | emergencyLead | failed_to_yield | — |
| [School buses](simulation.md) | schoolBuses (fleet) | schoolbuses | school-bus.js | schoolBusHold, schoolBusRelation | failed_to_yield | — |
| [Streetcars](streetcars.md) | streetcars (fleet) | streetcars | streetcar.js, transit-runs.js | streetcarHold, streetcarRelation | failed_to_yield | — |
| [Trains at level crossings](level-crossings.md) | trains (fleet) | trains | rail.js | trainAt | failed_to_yield | — |
| [Roadside stops](slow-down-move-over.md) | roadside | roadside | roadside.js | roadsideRelation | — | — |
| [Work zones](work-zones.md) | workZones | workzones | work-zone.js | paddle | stop_signs | — |
| [Power cuts](power-outages.md) | outages | outages | outage.js | controlAt | stop_signs, failed_to_yield | — |
| [Double-parked vans](double-parked-vans.md) | vans | vans | double-parked.js | wayRound | failed_to_yield | vansSeen |
| [Destination parking](parallel-parking.md) | park | park | parallel-park.js | parkedPose | parked, no_space | — |
| [Hidden hazards](hidden-hazards.md) | hazards (+stepOuts) | hazards | hidden-hazards.js, hidden-traffic.js, blind-spot.js | World.sees (with the record's standingHides, vehicleHides, trafficSight) | — | — |
| [Snow plows](snow-plows.md) | plows (fleet) | plows | snow-plow.js | plowRelation | plow_right_passes | plowsSeen |
| [Lane closures](lane-closures.md) | closures | closures | lane-closure.js | LaneClosures.letInLine | merge_cut_ins | closuresSeen |
| [Passing cyclists](passing-cyclists.md) | passCyclists | cyclistpass | cyclist-pass.js | minPassM, planPass | close_passes, failed_to_yield | option on |
| [Bus lanes](bus-lanes.md) | busLanes | buslanes | bus-lanes.js | legalBusLane, routeBusLane | bus_lane_driving | busLanesSeen |
| [Traffic calming](traffic-calming.md) | calming | calming | traffic-calming.js | slowsFor | hump_hits | calmingSeen |
| [Scramble crossings](scrambles.md) | scrambles | scramble | signals.js | isScramble | red_lights | — |
| [Garbage trucks](collection-day.md) | collection (fleet) | collection | collection-truck.js | crewInRoad | crew_close_passes | collectionSeen |
| [Crossing guards](crossing-guards.md) | guards | guards | crossing-guard.js | CrossingGuards.owes | guard_violations | guardsSeen |
| [Pedestrian crossovers](pedestrian-crossovers.md) | pxo | pxo | pxo.js | pxoPedestrian | pxo_early_goes | pxoSeen |
| [High beams](high-beams.md) | highBeams | highbeams | high-beams.js | headlights | glare_seconds | highBeamsSeen |
| [Turn restrictions](turn-restrictions.md) | restrictions | restrictions | turn-restrictions.js | turnBanned | illegal_turns | restrictionsSeen |
| [Overnight flashing](night-flash.md) | nightFlash | nightflash | night-flash.js | flashState, flashControl | stop_signs, failed_to_yield | nightFlashSeen |
| [Contraflow cyclists](contraflow-cyclists.md) | contraflow | contraflow | contraflow.js | riderConflict | contraflow_conflicts, failed_to_yield | contraflowSeen |
| [Left on red](left-on-red.md) | leftOnRed | leftonred | left-on-red.js | leftOnRedAllowed | red_lights | leftOnRedSeen |
| [Red-turn signs](red-turn-signs.md) | redTurnSigns | redturnsigns | red-turn-signs.js | redTurnBanned, redTurnExits | red_lights | — |
| [Amber lights](amber-lights.md) | amberLights | amberlights | amber.js | observeAmber | amber_lights_run | amberLightsSeen |
| [Following distance](following-distance.md) | followingDistance | followingdistance | following.js | followingPolicy | — | — |
| [Red-light runners](red-light-runners.md) | redRunners | redrunners | red-light-runner.js | runnerThreat | fresh_green_conflicts | redRunnersSeen |
| [Sun glare](sun-glare.md) | sunGlare | sunglare | sun-glare.js | glareFor, glareCeiling | glare_speeding_seconds | sunGlareSeen |
| [Driveway reversers](driveway-reversers.md) | driveways | driveways | driveway-reversers.js | reverserConflict, needsReverserClearance | reversing_conflicts | drivewaysSeen |
| [Potholes](potholes.md) | potholes | potholes | potholes.js | safeSpeed, wheelRoom | pothole_hits | potholesSeen |
| [Ball, then a child](ball-chase.md) | balls | balls | ball-chase.js | warningStands, coverSpeed | ball_warnings_ignored | ballsSeen |
| [Geese](geese.md) | geese | geese | geese.js | geeseConflict | wildlife_conflicts | geeseSeen |
| [Tailgaters](tailgaters.md) | tailgaters | tailgaters | tailgaters.js | tailgaterThreat | brake_checks | tailgatersSeen |
| [Black ice](black-ice.md) | ice | ice | black-ice.js | safeSpeed, easeToward, iceLimit | ice_overspeed | iceSeen |
| [Snowbanks](snowbanks.md) | snowbanks | snowbanks | snowbanks.js | narrowingTurn | snowbank_conflicts | snowbanksSeen |
| [Puddles](puddles.md) | puddles | puddles | puddles.js | splashRisk | pedestrians_splashed | puddlesSeen |
| [Traffic parking](parkers.md) | parkers | parkers | parkers.js | parkerConflict | parking_conflicts | parkersSeen |
| [Road closures](road-closures.md) | roadClosures | roadclosures | road-closures.js | closureAhead | closure_entries | roadClosuresSeen |
| [Police officers](traffic-officers.md) | officers | officers | traffic-officer.js | officerDirection | officer_violations | officersSeen |

Where features reach into shared code:
- **Signals.** `sim/signals.js` owns `setScrambles`. Its `planOf` picks `scramblePlan` only while scrambles are on. `sim/night-flash.js` owns `setNightFlash`, called by each World and on replay restore. Flashing suppresses advance greens, scrambles and right-on-red; outages take precedence.
- **The clock.** Time-dependent features read `world.clock` (`hour`; `weekday`, Monday = 0 the default; `day`, `utc_offset` only when present; free drives' clock has no `day`). Without a clock no bus lane is in effect and no signal flashes.
- **Routing.** Red-turn bans never feed ordinary routing restrictions. An empty or missing `avoid` (road closures) must leave every route exactly as before; lockstep evaluation awaits `autopilot.detourRouting`. The server breaks equally near lane snaps by edge ID, then lane index, independently of Python's hash seed. Left-on-red city bounds fail closed; extend them only after checking provincial law.
- **Parking.** Every parking branch leaves the `parkAtGoal` false path exactly as it was; `planSpace`'s `anywhere` only skips the destination checks; traffic keeps back from a car parking ahead through `World.parkHold`, which the destination-parking record's `trafficKeepBack` hook reads.
- The driven car has no `id`; lane closures and officers call it `EGO_ID` ("ego"). Without `passCyclists`, candidates keep the 1 m `passes_cyclist_too_close` rejection. Compact trace folding must compare beam choices.

