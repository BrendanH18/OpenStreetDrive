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
| House front doors | 9,501 (8,312 drawn on their wall, 1,134 boxes, 55 with no wall) | **0** | 10,225 |
| Montréal paired entrances | 1,502 | **0** | 1,126 |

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
strip of Kitsilano's houses and blocks out against the facade's own vertices. Of 5,514 strips (2,990 walls
laid from two corners, 758 from one, 1,892 under a gable, 1,713 by a door and 1,299 shop rows) over 11,199
ground-floor windows, none lays its windows otherwise than its wall or seeds its rooms in another plane. On
the world-space tile, as before, 3,702 of these house walls would have spilled their light elsewhere than
under their windows.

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

## Cost

Measured in Chrome with software WebGL on a Boat sandbox. The street views are the 24 recorded views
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
| Kitsilano window spill, instance data (5,514 strips) | 132 KB | 176 KB |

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
node --experimental-default-type=module scripts/test_k2_render-world_doors.mjs   # the windows by doors
node --experimental-default-type=module scripts/test_home_lights.mjs              # the spill against the facade
```

## Limits

- The relief is traced, not modelled. It fades out from about 15 m at 864 × 540 (35 m at 1080p) as a pixel
  covers more wall, and the silhouette of a wall stays flat: a sill does not stick out past the corner.
- Corner boards and the bay layout follow the outline: on a jagged outline a window can still run round a
  jog narrower than 2 m, and a wall that is not straight under its gable (or a gable over no single wall of
  the outline) keeps the world-space tile.
- A door on a porch, in front of its wall, stays a box; its wall still keeps its windows clear of it.
- The trim colours are stylised regional cues, four a city, not surveyed colours.
