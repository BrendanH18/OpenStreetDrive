# Houses up close, 21 December 2026

Houses and low-rise blocks now hold up in the first 40 metres: windows stand back in their openings with sills
and heads that cast shadows, each house wall lays its windows out from its corners so that no corner cuts one
in two, wood houses have corner boards and each course of siding shades the one below, every building stands
on a concrete foundation, and each house has its own trim colour and wear. A front door on its wall is drawn
with a casing, a threshold and panels or a glass lite in one of its city's door paints, and no window comes
near it. The eaves carry a gutter and a downspout, and gable roofs a rake board and a ridge cap. At night
the light a lit room spills on the ground falls under that room's own window.
[How it works](../../reference/graphics.md#surfaces-and-buildings)

All the relief round a window, the corner boards, the window layout and the doors are drawn by the facade
shader, which traces the relief near the camera. They add no geometry, so the draw calls stay the same. The gutters,
downspouts, rake boards and ridge caps are geometry, about as many triangles as the eave boxes and ridge boxes
they replace, and Low leaves them out of the far chunks.

## Before and after

Each picture has the version before this change on the left.

**A window 6 m away (hood camera).** On stucco the glass now stands 16 cm back behind its reveal. On lap
siding the casing, head board and sill take the house's trim colour (dark green here), and the head board
and sill stand out of the wall; the door beside it is the first of the doors below.

![A stucco window and a siding window from the hood camera, before and after](close.jpg)

**Siding in the noon sun.** The butt of every board shades the top of the board below it, and the sill and
head board cast their shadows.

![A south wall in lap siding at noon, before and after](noon.jpg)

**Corners.** Before, the window tile ran on in world space, so a window could run round a corner of the
house and be cut in two. Now each house wall lays its 3 m window bays from the corners of its outline: as
many whole bays as fit are centred between two corners, a part bay at either end keeps no window, and a
gable end lays its bays as the wall under it. A corner board in the trim colour takes the corner. A jog in
the outline or a bay narrower than 2 m is no corner and keeps the world-space tile. Across the 12 maps'
houses, 69,437 of the 336,806 second-storey windows were cut in two by a corner; now none is, and 271,454
whole windows are drawn (267,369 whole windows before). Walls of 3 m or more between two corners with no
window at all number 1,857, against 203 before, mostly the one-bay walls whose bay the tile leaves blank.

![A house on West 13th Avenue from the chase camera, before and after](corners.jpg)

**The recorded street views.** High, dry, afternoon. Gutters, downspouts and corner boards show on the
nearer houses. The second row is each map's second view.

![West 13th Avenue and West Broadway, before and after](kitsilano.jpg)

![Rue de la Tourelle and Boulevard Charest Est, before and after](quebec_city.jpg)

![Bay Street and Slater Street, before and after](ottawa.jpg)

![Avenue Henri-Julien and Boulevard Saint-Laurent, before and after](montreal.jpg)

## Doors

**A front door up close (hood camera).** Before, a house's front door was a flat box in one of five
paints, as often as not dark enough to read as a black slab, and it could stand over part of a window. Now
a door that stands on its wall is drawn by the facade shader: a casing in the house's trim colour with a
head cap and a stone threshold that stand out of the wall, the leaf set 6 cm back in its opening, and one
of three doors (four raised panels, a glass lite over two panels, or three small lites over two tall
panels) in one of the city's four door paints (`doors` in `city-identity.js`), with a brass knob. The
panels' bevels, the jambs and the cap's shadow are traced near the camera like a window's. A door on a
porch, in front of its wall, stays a box in the same paint. The first row is the view from the first
close-up above: the window that stood behind the door is gone. The other rows are a glass lite, four panels
and (in Montréal) three lites.

![Four front doors from the hood camera, before and after](doors.jpg)

**Windows clear of doors.** No window of a house's ground storey may come within reach of a door, its
casing or its porch lamp: a wall leaves out the bay of each window whose frame would (the facade shader
reads the door's place along the wall from `aDoor`). The same holds for a wall beside the door in the same
plane, a door on a porch in front of the wall, and Montréal's paired entrances, which now take the bays the
house's wall lays from its corners instead of the world's 3 m grid (before this change, after the
corner-laid bays, they half-covered windows). `scripts/test_k2_render-world_doors.mjs` lays every house
wall's ground-storey windows on the 12 maps as the shader does and measures them against every door box,
lamp and entrance:

| | Doors | Windows over a door, its casing or lamp | Without the rule |
| --- | ---: | ---: | ---: |
| House front doors | 9,501 (8,312 drawn on their wall, 1,134 boxes, 55 with no wall) | **0** | 10,226 |
| Montréal paired entrances | 1,504 | **0** | 1,130 |

![A Montréal paired entrance, before and after](pairs.jpg)

## Light, weather and Low

**Light and weather.** Kitsilano's street view and the corner house in low sun, at night (before the night
workstream's lights were merged), in rain, fog and snow.

![Golden hour and night, before and after](light.jpg)

![Rain, fog and snow, before and after](weather.jpg)

**The West 8th crossing** (`scripts/graphics_drive.py --drive crossing --at 10.5`): the same seeded drive at
10.5 s from the chase and hood cameras. The person on the crossing, its sign and the parked cars are as
before; only the houses behind them changed.

![The crossing on West 8th from the chase and hood cameras, before and after](crossing.jpg)

**Low.** The same views on Low, and a 390 × 844 phone window.

![Low quality, before and after](low.jpg)

![A phone window on Low, before and after](phone-low.jpg)

## At night

These pictures were taken after merging the night workstream (`t3/massive-graphics-improvements`), whose
`home-lights.js` adds the porch light and the window spill. On the left is that merge with the night
workstream's own spill, which laid its windows on the world-space tile and seeded its rooms itself; on the
right is this branch, whose spill takes the facade's own layout and lit rooms.

**Doors.** The door never glows. A lit porch lamp (about two houses in three) lights the door and the wall
round it, and the glass lite stays dark. The lamp's pool now lies on the face of the wall: before, beside a
door drawn on its wall, it could stand up to 18 cm in front of the wall, or 3 cm behind it and hidden.
`scripts/test_home_lights.mjs` finds the pool of each of the 1,113 lit lamps beside a door drawn on its wall
in Kitsilano 5 mm in front of that wall. The car's headlights light the foot of the wall.

![Three front doors at night from the hood camera, before and after](doors-night.jpg)

**Window spill.** A lit ground-floor room throws a faint patch of its light on the ground below its window
(one instanced strip a street-facing wall, in `home-lights.js`). The strips now lay out and light their
windows with the facade shader's own code. Both shaders include `FACADE_ROOMS` from `buildings.js`: the hash,
the wear that sets a house's first bay, the bays laid from the corners, the rule that keeps windows clear of
corners and doors, each window's room and the hour its light goes out. Each strip carries its wall's corners,
door and facade style from the same `facadeWalls()` that builds the facade's vertices. So a patch falls only
under a window the wall draws, glows while that window does and goes out at the same bedtime.
`scripts/test_home_lights.mjs` checks that both shaders take this code rather than a copy, and lays every
strip of Kitsilano's houses and blocks out against the facade's own vertices. Of 5,292 strips (2,993 walls
laid from two corners, 611 from one, 196 part of a longer run, 1,891 under a gable, 1,632 by a door and 1,253
shop rows) over 10,695 ground-floor windows, none lays its windows otherwise than its wall or seeds its rooms
in another plane. On the world-space tile, as before, 3,558 of these house walls would have spilled their light elsewhere than
under their windows. (The counts are from after the review fixes, which also check the shaders' own
statements: [7](#fixed-after-review).)

The picture is the chase camera beside a Kitsilano house with the exposure raised 2.5 times, and on the right
the difference, ten times (warm where the after picture is brighter, blue where the before one is). Before,
the brick house's spill lay below its dark right-hand window; now it lies below the lit window on its left.
The warm square on the left of the difference is the porch lamp's pool, now on the wall.

![Window spill under a Kitsilano house from the chase camera: before, after and their difference](spill.jpg)

**Streets.** Toronto's porches on High and on Low, the exposure raised twice and the difference ten times:
the porch lamps' pools now light the walls behind them. Then the night street views of Kitsilano on High
and Low, Toronto on High and Halifax on Low. At street distance the spill is faint by design; what changed
is where it falls. Low leaves the spill out, as the night workstream does.

![Toronto's porches at night on High and on Low: before, after and their difference](porch-night.jpg)

![Night street views of Kitsilano (High and Low), Toronto (High) and Halifax (Low), before and after](night-streets.jpg)

## Fixed after review

The integration review found nine problems. They are fixed in `8dda562e` (the first eight) and `a581fc81` (the
ninth), and `d1cfbcf3` lets a paired entrance stand across a straight point (under 1). The pictures compare this
branch before the fixes (`2aa097fd`) with after them. The startup times compare `main` (`ab6baade`), the
integration tree before the fixes (`10930cd3`) and after them. The startup visits, the profiles and the night
and shimmer pictures ran on `929023e7`, before `d1cfbcf3`, which changes only Montréal's paired entrances.

**1. Walls split at a straight point.** Many outlines have a point in the middle of a straight wall, often
where a neighbour's footprint added one. Each piece was its own wall: one could lay its bays from a corner while
the next kept the world-space tile, so a window could be cut where they met. Now the walls between two points
where the outline turns by less than 3° are one run. The run lays its bays from its own corners and seeds its
rooms by its own plane, as one wall would. Each piece's `aWall` carries its distances along the run and, on a
house, the run's plane. The window spill takes the same numbers. `scripts/test_k2_render-world_doors.mjs`
finds 5,478 such points on the 12 maps, with 3,454 window pieces across them. Each piece must run on, glass and
room, on the wall past the point, to within 3 mm. Before the fix, 3,243 were cut (989 in Montréal, 450 in
Québec City, 430 in Toronto) and 4 changed room; now none is. Montréal's paired entrances take their bays from
the runs too, and a bay may stand across a straight point (`on` in `frontage.js`): 1,504 houses find one with a
path to the sidewalk (2 of them across a straight point), against 1,502 before. Without that, one house whose
street wall is split lost its entrance.

Both rows are Montréal houses from the hood camera, with the difference four times on the right. In the first,
a window was cut to a sliver at the split; in the second, a narrow one beside the paired entrance was. After,
the windows are whole and the entrance stands in a bay of the run.

![Two Montréal house walls split at a straight point, from the hood camera: before, after and their difference](split.jpg)

**2. The porch light past its wall.** The porch lamp's light on the wall behind the door was a quad 4.2 m wide,
which could hang past the house's corner or float off a jog in the wall. Now the lit wall runs only as far as
an outline wall facing the same way lies within 3 cm of the door's face. That reach is at most 2.1 m either
side of the door, no higher than the wall. A door standing as a box in front of its wall lights the box's own
face. The deck, steps and walk keep their light. The doors check measures every lit porch of the 12 maps:
before, the lit wall of 1,364 of the 6,442 lit porches lay past or off its wall; now none of the 7,185 upright
lit quads does (786 of them on a door's box), and no porch has a floor unlit.

The picture is a porch in Kitsilano and one in Toronto at night from the hood camera, the exposure raised twice,
and the difference ten times (blue where the before picture is brighter). Before, the lamp lit the wall set back
past the house's corner on the right. The blue band low in each difference is the porch deck in the low beams,
now lit by them once (3).

![Two porch lamps by a house corner at night: before, after and their difference](porch.jpg)

**3. Trunks, hedges and fences lit twice by the low beams.** The driven car's headlamps light things through
two real spot lights. The facade lamps' shader also has an analytic beam for every car, which skips the driven
car's only where `EGO_SPOTLIGHTS` is defined. Only the wall shader defined it, so trunks, hedges, fences and
porches took the driven car's beams twice. Now `facadeLit` defines it for every material it lights.
`scripts/test_500_render-light_lamps.mjs` checks that and that `withoutPointLights` turns off only the point
lights and leaves the spot lights on. In the picture, two Kitsilano streets at night from the hood camera, the
exposure raised twice and the difference ten times, the trunks, hedges and fences in the beams are darker after.

![Trunks, hedges and fences in the low beams at night: before, after and their difference](trunks.jpg)

**4. Fine parts shimmering at a distance.** The door's casing, cap, sill, lite and panels and the corner
boards were hard-edged in the shader, so further off they could flicker from frame to frame as the car moved. Further off,
the door is now drawn by how much of each pixel each part covers (`facadeCover`, a box filter over the
pixel's footprint on the wall), and it blends into the traced door as the trace comes in. The corner board
is drawn as its share of the pixel. The picture is a distant Kitsilano street from the hood camera in two
frames 3 cm apart and their difference four times, on High before and after, then on Low before and after.
Across those houses the mean difference of brightness between the frames falls from 3.91 to 3.79 levels on
High and from 3.69 to 3.56 on Low, and the pixels that differ by more than 16 levels from 4.1% to 3.9% and from
3.8% to 3.4%. Most of the difference is the view itself moving, so the change is small in a still; in a
second street it is 5.05 → 5.02 and 4.68 → 4.69.

![A distant Kitsilano street in two frames 3 cm apart and their difference: High before, High after, Low before, Low after](shimmer.jpg)

**5. The glass jumping back.** Where the trace began, the glass went straight to its full depth, 11 to 20 cm
back, so it jumped as the car came near. Its depth now grows with the trace.

**6. Low running the High program.** Low compiled the whole traced program and traced the windows near the
camera. Low now compiles the facade without the trace, as on `main`: the scene's quality sets a define (`FACADE_TRACE`, as
`LAWN_DETAIL` is set) that High and Ultra keep. Without it the trace's weight is a constant zero and the
compiler drops the trace. Low keeps the filtered door. The foundation's fine map is fetched only on the
foundation, with gradients taken from the whole quad. Setting the define needed one line in `scene.js`
(`setFacadeRelief(this.quality)` beside `setLawnDetail`). The define was first named `FACADE_RELIEF`, which is
also the name of a table in the shader: the macro blanked the table, and every house failed to compile in
Chrome. `scripts/test_500_render-surface_world.mjs` now fails a define that names anything in the shader.

**7. Whitespace in the spill's checks.** `scripts/test_home_lights.mjs` compared the shaders' statements
as text, so a reformatted line passed unchecked and a flipped sign could pass too. It now runs the spill's
and the facade's own GLSL statements as JavaScript at three points along every strip of Kitsilano. Each must
give the same distances to the run's corners, planar u, row of the window table and plane. Of 5,292 strips
(2,993 laid from two corners, 611 from one, 196 part of a longer run, 1,891 under a gable, 1,632 by a door
and 1,253 shop rows) over 10,695 windows, none differs at any of the 15,876 points. Six faults planted in a
copy of the spill's shader are each caught, at many of the 1,200 points sampled: the distance from the run's
start counted backward (at 621), the distance to its end counted from its start (414), the sign of the planar
u (579), the table's bays reversed (1,124), the next style's row (924) and the plane left unrounded (621).

**8. The spill working out the walls again.** The spill takes the walls the buildings were drawn from
(`userData.facadeWalls`, let go once it is laid) and makes one road lookup from each building's middle to
skip those out of reach of a street. It lays the same 5,292 strips on Kitsilano as when it works the walls out
again.

**9. The home lights at startup.** The porch lamps and the window spill are now built after the first frame,
in 4 ms slices after the back yards, rather than in the scenery phase. `window.__jev.advance` finishes them
first, as it does the back yards, so a headless picture at night still has them. A porch quad and a wall strip
in the two lights' own materials are among the samples the start compiles for later (`homeLightSamples`), so
the first night frame links nothing new. The edit to `main.js` is the import, the samples, and the generator
beside the back yards'. The browser precompile check passes its five cases, night among them, and on
Kitsilano at night on High and Low, in dry weather and in rain, the first two frames link only the traffic's
multi-draw batches, which the check excuses.

**A second review.** A second review of the fixes, on the integration head `250306df`, asked for five more
changes. `e9c4ef94` makes the first four; the fifth is left (14). Its pictures compare `250306df` with it.

**10. Hedges and trunks dark past the spots' cone.** After 3, a trunk, hedge, fence or porch took the driven
car's beams from its two real spot lights only. Those reach about 24° off the heading (a cone of 0.42 rad with
a penumbra of 0.55), but the analytic low beam on the ground fades out between 14° and 37°. Past the spots'
edge the pavement and lawn were lit and the hedge standing on them was dark. Now a surface that takes the spots
(`EGO_SPOTLIGHTS`: walls, trim, porches, hedges, trunks, fences and car paint) also takes that car's analytic
beam, scaled by one minus the spots' own falloff over their cone (Three's spot attenuation, for the cone and aim
`EGO_SPOT` in `night-lights.js` gives). So it is lit once inside the cone, and past it takes the beam the ground
takes. Nothing changes inside the spots' full cone (about 11°). A low beam stops at its own height (0.72 m),
so the change shows on the foot of a hedge, a trunk or a low wall and on the side of a parked car.
`scripts/test_500_render-light_lamps.mjs` runs the shader's share as JavaScript at 384 points and compares it
with Three's attenuation. It also checks that `EGO_SPOT` is the cone and aim `cars.js` gives the spots.

The picture shows three Kitsilano lane points with a hedge, a trunk or a parked car 25 to 35° off the heading,
from the hood camera at night. Exposure is raised 1.6 times and the difference ten times. The hedge's foot, the
trunk and the front of the parked car now take the low beam, as the pavement beside them does. Across eight
such views (`sideposes`, below) the mean difference over the whole frame is 0.18 to 0.47 levels, all of it
brighter and none of it inside the spots' cone. In the crops at the views' own exposure nothing is brighter
than the pavement beside it.

Night draws are the same as on `250306df`. At the Kitsilano start the mean is 250.75 draws on High and
233.75 on Low, with the same triangles. That is +3 and +2 over `main`: +1 from the other workstreams, which
also shows by day, and +2 and +1 from the home lights.

![A hedge, a trunk and a parked car beside the low beams at night: before, after and their difference](low-beam-edge.jpg)

**11. The porch light on a low wall.** With no porch roof, `porchQuads` stops the door wall's light at the
top of the wall. No porch on the 12 maps has such a wall lower than 30 cm over its door, so nothing checked
this. `scripts/test_home_lights.mjs` now builds that porch. A wall 2.8 or 2.92 m high is lit to its top. A
taller wall, or one with no height given, is lit to 30 cm over the door.

**12. Checks for the fine parts.** `scripts/test_500_render-surface_world.mjs` now runs the house facade's own
GLSL for 4 to 6 as JavaScript:
- `facadeCover`, against a box filter at about 29,000 points;
- the door's box, which must reach every point where a door part covers some of the pixel, at 16 pixel sizes;
- the corner board's coverage (`halfPx`) at about 3,000 points;
- `uPerPx` in metres;
- the leaf's and the glass's recesses (`leafBack`, `recess * near`), which must reach nothing as the trace fades.

It also checks that the far door's parts are its coverage, and that the foundation's grain is fetched once and
only on the foundation (`footFine`). With each fix taken out again, the checks fail:

| Fault planted | Caught by | First failure |
| --- | --- | --- |
| The beam skipped again (share 0) | `test_500_render-light_lamps` | the share at 0°, 3 m, 1.2 m high |
| The beam not scaled by the share | `test_500_render-light_lamps` | the beam is scaled by it |
| `EGO_SPOT`'s cone not the car's (0.5 rad) | `test_500_render-light_lamps` | `EGO_SPOT` names the spots' cone |
| The spots' axis from the ground, not the lamp | `test_500_render-light_lamps` | the share at 0°, 3 m, on the ground |
| The porch wall not clipped to the wall's top | `test_home_lights` | a wall 2.8 m high is lit to 2.8 m |
| `facadeCover` a hard edge | `test_500_render-surface_world` | `facadeCover` at the door's edge |
| The far door by `facadeInside` | `test_500_render-surface_world` | the casing is its coverage |
| The corner board a hard step | `test_500_render-surface_world` | the board's coverage statement |
| The corner board with no pixel breadth | `test_500_render-surface_world` | a 9 cm board 1 cm from the corner, 3 cm pixels |
| `uPerPx` in tiles, not metres | `test_500_render-surface_world` | `uPerPx` is in metres |
| `leafBack` the whole recess | `test_500_render-surface_world` | the leaf at near 0 |
| The glass's recess not times `near` | `test_500_render-surface_world` | the glass at near 0 |
| The foundation's grain fetched everywhere | `test_500_render-surface_world` | fetched only on the foundation |
| The door's box not widened (13) | `test_500_render-surface_world` | the door drawn where it covers part of a 0.5 × 60 cm pixel |

**13. The far door's edge.** The facade shader drew a door only within 0.9 m of its centre and between fixed
heights. Its filtered parts reach half a pixel further. When a pixel spans more than 20 cm up the wall or 53 cm
along it, the box cut off the edge of the door. The box now reaches out by the pixel's half-footprint
(`doorPx`), and 12 sweeps it.

**14. The blocks' room seeds (left).** A block wall's room seed comes from its plane. The facade shader works
the plane out at each pixel from the wall's normal, and the spill (`home-lights.js`) works it out from the
wall's corner. The two disagree only where the plane lies within float error of a rounding step. On the 12 maps
97 of 49,783 block walls (0.2%) lie within half a millimetre of one. Passing the plane in `aWall`, as house
walls do, would add a number to every vertex of every block wall. That is the buffer the Ottawa budget measures,
and the change would still need another way for the block gables. So it is left.

**Opening a street.** High, dry, the default traffic, on Boat with 16 vCPUs and software WebGL. Each visit used
a fresh Chrome, and the three versions took turns, forward then backward, 14 turns each. A visit held the frame
loop, waited for the street to be ready, drew the first frame by hand and read the `?stats=1` startup record.
"Paired" is the median of the differences within each turn.

| High, dry | Build scenery: main, integration, after | Street ready: main, integration, after | Paired, integration − main | Paired, after − main | Paired, after − integration |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 2.61, 2.89, 2.85 s | 5.24, 5.33, 5.34 s | +0.02 s (slower in 9 of 14) | +0.09 s (8 of 14) | **+0.00 s** (7 of 14) |
| Ottawa | 3.00, 3.33, 3.34 s | 5.39, 5.79, 5.68 s | +0.36 s (12 of 14) | +0.48 s (10 of 14) | **−0.01 s** (7 of 14) |

Building the home lights now waits for the first frame. On these visits `__jev.advance` finished them before
drawing it, and the wait from the street being ready to that frame grew by 48 ms on Kitsilano and 91 ms on
Ottawa (paired), which is about the work that left the scenery phase. In a visitor's browser that work runs
in 4 ms slices after the first frame. The scenery phase of one version varies by up to 0.6 s between visits,
so 14 turns cannot resolve a change that size: paired, it is 0.04 s shorter on Kitsilano and 0.01 s longer on
Ottawa than the integration's. The street still opens later than on `main`, by about as much as the
integration does. The rest of the integration's longer scenery phase (0.26 s on Kitsilano, 0.30 s on Ottawa,
paired) is not the home lights. The longest task before the street is ready is the graphics setup in every
version (1.0 to 1.3 s).

**Draws, triangles and memory.** Eight frames at the Kitsilano start (`scripts/render_profile.py`, spawn pose,
seed 1):

| Kitsilano start | `main` | Integration | After |
| --- | ---: | ---: | ---: |
| High, dry, draws (mean / peak) | 230.25 / 250 | 231.25 / 251 | 231.25 / 251 |
| High, dry, triangles (mean) | 2,104,311 | 2,105,661 | 2,105,664 (+0.06% over `main`) |
| Low, dry, draws (mean / peak) | 214.25 / 234 | 215.25 / 235 | 215.25 / 235 |
| Low, dry, triangles (mean) | 1,029,012 | 1,023,557 | 1,023,560 (−0.5%) |
| High, night, draws (mean / peak) | 247.75 / 258 | 250.75 / 261 | 250.75 / 261 |
| High, night, triangles (mean) | 2,125,897 | 2,153,819 | 2,153,476 |
| Low, night, draws / triangles (mean) | | 233.75 / 1,075,183 | 233.75 / 1,075,285 |
| Estimated GPU memory, High / Low / High at night | 420 / 240 / 419 MB | 423 / 243 / 422 MB | 423 / 244 / 423 MB |

The fixes add no draw and no triangle to speak of. The draw that the integration adds by day, and the three
at night, come from the other workstreams and the night lights. The batched building buffers, after the fixes:
Kitsilano 68.34 MiB (67.94 on `main`, +0.6%), Ottawa 113.95 MiB (111.93, +1.8%) and Montréal 57.80 MiB (55.26,
+4.6%); the plane of each house wall's run is a third number in `aWall`. The 12 pictures of the split, porch,
trunk and shimmer views draw the same number of draws as before the fixes, with triangles within 0.03% and
estimated memory 0.1 to 0.2% higher.

## Cost

These rows were measured before the review fixes; the numbers after them are under
[Fixed after review](#fixed-after-review). Measured in Chrome with software WebGL on a Boat sandbox. The street views are the 24 recorded views
(`scripts/street_views.py`); the profile is eight frames at the Kitsilano start (`scripts/render_profile.py`,
spawn pose, seed 1).

| Measure | Before | After |
| --- | ---: | ---: |
| Kitsilano start, High dry, draws (mean / peak) | 230.25 / 250 | 230.25 / 250 |
| Kitsilano start, High dry, triangles (mean) | 2,104,311 | 2,099,803 (−0.2%) |
| Kitsilano start, Low dry, draws (mean / peak) | 214.25 / 234 | 214.25 / 234 |
| Kitsilano start, Low dry, triangles (mean) | 1,029,012 | 1,020,017 (−0.9%) |
| Kitsilano start, High rain / Low rain, draws (mean) | 350.25 / 238.25 | 350.25 / 238.25 |
| Kitsilano start, High rain / Low rain, triangles (mean) | 2,836,077 / 1,113,896 | 2,829,789 / 1,104,113 |
| Kitsilano start, estimated GPU memory, High / Low | 420 / 240.3 MB | 420 / 240.0 MB |
| 24 street views, High, draws | | +0 in every view |
| 24 street views, High, triangles | | −0.6% to +0.4% (mean −0.1%) |
| 24 street views, Low, draws | | +0 in every view |
| 24 street views, Low, triangles | | −1.8% to +0.8% (mean −0.8%) |
| 24 street views, estimated GPU memory, High / Low | | −0.0 to +2.0 / −0.3 to +1.8 MiB |
| Ottawa building buffers, batched | 111.93 MiB | 113.30 MiB (+1.2%) |
| Kitsilano building buffers, batched | 67.94 MiB | 67.90 MiB (−0.1%) |
| Montréal building buffers, batched | 55.26 MiB | 57.26 MiB (+3.6%) |
| Kitsilano startup, scenery (median of 5) | 2.23 s | 2.39 s |
| Kitsilano startup, first frame (median of 5) | 17.95 s | 17.58 s |
| Night, 6 close-ups (hood and chase) and 3 street views, High, draws / triangles | | +0 / +0 in every view |
| Night, 3 street views, Low, draws / triangles | | +0 / +0 in every view |
| Night, estimated GPU memory | | +0.0 to +0.1 MiB |
| Kitsilano window spill, instance data (5,514 strips; 5,292 after the review, 36 bytes each) | 132 KB | 176 KB (191 KB after the review) |

The building buffers grow mostly by two numbers a facade vertex: each wall's distances to its corners
(`aWall`, which replaces the gable's plain flag) and, on a house, its door (`aDoor`). A door drawn on its
wall drops its box, so Kitsilano, where most doors stand on their wall, has fewer triangles than before;
Montréal's houses, most of them with a paired entrance and no door box, keep their geometry and gain the
number. Low has fewer triangles than before at most views because the gutters' back and the ridge caps are
now near detail. The startup runs overlap (scenery 2.18 to 2.67 s before, 2.28 to 2.64 s after); they were
timed before the window layout from the corners and the doors, which add only a look through each house's
walls for the one under each gable and the one behind each door. The night rows compare with the merge of
the night workstream before its spill took the facade's layout: a strip now carries 32 bytes, its wall's
corners, door and style among them, instead of 24. The window counts under Corners come from
laying each style's second-storey windows along every house wall of the 12 maps as the shader lays them.

## How to repeat

```sh
uv run --with playwright python scripts/street_views.py --url before=http://127.0.0.1:8323 \
    --url after=http://127.0.0.1:8322 --out shots                    # add --quality low for Low
uv run --with playwright python scripts/street_views.py --url before=http://127.0.0.1:8323 \
    --url after=http://127.0.0.1:8322 --only-at --camera hood --size 1280x800 \
    --at kitsilano:-517.92,-512.09,-1.59 --at kitsilano:-516.3,-492.35,1.55 --out close
uv run --with playwright python scripts/street_views.py --url before=http://127.0.0.1:8323 \
    --url after=http://127.0.0.1:8322 --only-at --camera hood --size 1280x800 \
    --at kitsilano:-506.16,-490.52,1.86 --at kitsilano:-498.12,-514.76,-1.29 \
    --at montreal:63.92,-28.39,1.33 --out doors                       # add --time night for the night look
uv run --with playwright python scripts/render_profile.py --url before=http://127.0.0.1:8323 \
    --url after=http://127.0.0.1:8322 --case high:dry --case low:dry --case high:rain --case low:rain
uv run --with playwright python scripts/street_views.py --url before=http://127.0.0.1:8323 \
    --url after=http://127.0.0.1:8322 --only-at --time night --camera chase --size 1280x800 \
    --at kitsilano:-504.82,-495.03,1.86 --at kitsilano:-517.92,-512.09,-1.59 \
    --at kitsilano:-521.5,-509.0,-1.29 --out night                    # and --camera hood for the doors
uv run --with playwright python scripts/street_views.py --url before=http://127.0.0.1:8323 \
    --url after=http://127.0.0.1:8322 --time night --map kitsilano --map toronto --map halifax \
    --view street --out night-streets                                  # add --quality low for Low
node --experimental-default-type=module scripts/test_k2_render-world_doors.mjs   # the windows by doors, the
                                                  # straight points and the porch light on its wall
node --experimental-default-type=module scripts/test_home_lights.mjs              # the spill against the facade
```

After review: `before` is this branch at `2aa097fd`, `after` the fixes. The startup visits were a one-off
script, described under [Fixed after review](#fixed-after-review), and are not kept.

```sh
H="uv run --with playwright python scripts/street_views.py --url before=http://127.0.0.1:8323 \
    --url after=http://127.0.0.1:8322 --only-at --camera hood --size 1280x800"
$H --at montreal:-299.62,-141.43,2.55 --at montreal:-477.78,201.94,0.97 --out split
$H --time night --at kitsilano:-462.72,-45.36,0.22 --at toronto:109.01,-443.8,-2.69 --out porch
$H --time night --at kitsilano:-651.95,-193.65,3.1 --at kitsilano:-609.07,109.57,1.55 --out trunks
$H --at kitsilano:-121.19,-427.69,-0.03 --at kitsilano:-121.16,-427.69,-0.03 --out shimmer   # add --quality low
$H --time night --at kitsilano:-603.21,516.37,-1.6 --at kitsilano:-604.79,452.96,-1.6 \
    --at kitsilano:-610.63,37.53,1.55 --at kitsilano:-698.93,-196.09,2.99 --at kitsilano:158.59,-462.7,-1.61 \
    --at kitsilano:-705.7,-299.52,-0.02 --at kitsilano:-454.39,83.62,-0.03 \
    --at kitsilano:-389.92,-419.2,-0.16 --out sideposes   # the second review (10): before is 250306df
uv run --with playwright python scripts/render_profile.py --url main=http://127.0.0.1:8323 \
    --url after=http://127.0.0.1:8322 --case high:dry --case low:dry                # and --time night
uv run --with playwright python scripts/test_shader_precompile_browser.py --url http://127.0.0.1:8322
uv run --with playwright python scripts/test_shader_precompile_browser.py --url http://127.0.0.1:8322 \
    --cases high:dry:night low:dry:night high:rain:night low:rain:night
```

## Limits

- The relief is traced, not modelled. It fades out from about 15 m at 864 × 540 (35 m at 1080p) as a pixel
  covers more wall, and the silhouette of a wall stays flat: a sill does not stick out past the corner.
- Corner boards and the bay layout follow the outline: on a jagged outline a window can still run round a
  jog narrower than 2 m. Walls that meet at a bend of 3° to 25° are neither one run nor split at a corner:
  a run that ends at such a bend lays its bays from its other end, or from the world-space tile if it has no
  corner, so a window can still be cut there. A gable over walls that bend by 3° or more, or over no wall of
  the outline, keeps the world-space tile.
- Low draws no traced relief up close, as on `main`; the filtered door and corner boards stay.
- A door on a porch, in front of its wall, stays a box; its wall still keeps its windows clear of it.
- The trim colours are stylised regional cues, four a city, not surveyed colours.
