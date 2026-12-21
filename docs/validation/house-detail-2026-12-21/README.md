# Houses up close, 21 December 2026

Houses and low-rise blocks now hold up in the first 40 metres: windows stand back in their openings with sills
and heads that cast shadows, each house wall lays its windows out from its corners so that no corner cuts one
in two, wood houses have corner boards and each course of siding shades the one below, every building stands
on a concrete foundation, and each house has its own trim colour and wear. The eaves carry a gutter and a
downspout, and gable roofs a rake board and a ridge cap.
[How it works](../../reference/graphics.md#surfaces-and-buildings)

All the relief round a window, the corner boards and the window layout are drawn by the facade shader, which
traces the relief near the camera. They add no geometry, so the draw calls stay the same. The gutters,
downspouts, rake boards and ridge caps are geometry, about as many triangles as the eave boxes and ridge boxes
they replace, and Low leaves them out of the far chunks.

## Before and after

Each picture has the version before this change on the left.

**A window 6 m away (hood camera).** On stucco the glass now stands 16 cm back behind its reveal. On lap
siding the casing, head board and sill take the house's trim colour (dark green here), and the head board
and sill stand out of the wall.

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

**Light and weather.** Kitsilano's street view and the corner house in low sun, at night, in rain, fog and
snow.

![Golden hour and night, before and after](light.jpg)

![Rain, fog and snow, before and after](weather.jpg)

**The West 8th crossing** (`scripts/graphics_drive.py --drive crossing --at 10.5`): the same seeded drive at
10.5 s from the chase and hood cameras. The person on the crossing, its sign and the parked cars are as
before; only the houses behind them changed.

![The crossing on West 8th from the chase and hood cameras, before and after](crossing.jpg)

**Low.** The same views on Low, and a 390 × 844 phone window.

![Low quality, before and after](low.jpg)

![A phone window on Low, before and after](phone-low.jpg)

## Cost

Measured in Chrome with software WebGL on a Boat sandbox. The street views are the 24 recorded views
(`scripts/street_views.py`); the profile is eight frames at the Kitsilano start (`scripts/render_profile.py`,
spawn pose, seed 1).

| Measure | Before | After |
| --- | ---: | ---: |
| Kitsilano start, High dry, draws (mean / peak) | 230.25 / 250 | 230.25 / 250 |
| Kitsilano start, High dry, triangles (mean) | 2,104,311 | 2,105,718 (+0.1%) |
| Kitsilano start, Low dry, draws (mean / peak) | 214.25 / 234 | 214.25 / 234 |
| Kitsilano start, Low dry, triangles (mean) | 1,029,012 | 1,023,748 (−0.5%) |
| Kitsilano start, High rain / Low rain, draws (mean) | 350.25 / 238.25 | 350.25 / 238.25 |
| Kitsilano start, estimated GPU memory, High / Low | 419.6 / 240.3 MB | 420.6 / 241.1 MB |
| 24 street views, High, draws | | +0 in every view |
| 24 street views, High, triangles | | −0.1% to +0.4% (mean +0.1%) |
| 24 street views, Low, draws | | +0 in every view |
| 24 street views, Low, triangles | | −1.6% to +0.8% (mean −0.6%) |
| 24 street views, estimated GPU memory, High / Low | | +0.3 to +1.5 / +0.3 to +1.3 MiB |
| Ottawa building buffers, batched | 111.93 MiB | 113.42 MiB (+1.3%) |
| Kitsilano building buffers, batched | 67.94 MiB | 68.92 MiB (+1.4%) |
| Montréal building buffers, batched | 55.26 MiB | 56.71 MiB (+2.6%) |
| Kitsilano startup, scenery (median of 5) | 2.23 s | 2.39 s |
| Kitsilano startup, first frame (median of 5) | 17.95 s | 17.58 s |

The building buffers grow mostly by one number a facade vertex: each wall's distances to its corners
(`aWall`, which replaces the gable's plain flag). Low has fewer triangles than before at most views because
the gutters' back and the ridge caps are now near detail. The startup runs overlap (scenery 2.18 to 2.67 s
before, 2.28 to 2.64 s after); they were timed before the window layout from the corners, which adds only a
look through each house's walls for the one under each gable. The window counts under Corners come from
laying each style's second-storey windows along every house wall of the 12 maps as the shader lays them.

## How to repeat

```sh
uv run --with playwright python scripts/street_views.py --url before=http://127.0.0.1:8323 \
    --url after=http://127.0.0.1:8322 --out shots                    # add --quality low for Low
uv run --with playwright python scripts/street_views.py --url before=http://127.0.0.1:8323 \
    --url after=http://127.0.0.1:8322 --only-at --camera hood --size 1280x800 \
    --at kitsilano:-517.92,-512.09,-1.59 --at kitsilano:-516.3,-492.35,1.55 --out close
uv run --with playwright python scripts/render_profile.py --url before=http://127.0.0.1:8323 \
    --url after=http://127.0.0.1:8322 --case high:dry --case low:dry --case high:rain --case low:rain
```

## Limits

- The relief is traced, not modelled. It fades out from about 15 m at 864 × 540 (35 m at 1080p) as a pixel
  covers more wall, and the silhouette of a wall stays flat: a sill does not stick out past the corner.
- Corner boards and the bay layout follow the outline: on a jagged outline a window can still run round a
  jog narrower than 2 m, and a wall that is not straight under its gable (or a gable over no single wall of
  the outline) keeps the world-space tile. A door can stand in front of part of a window, as before.
- The trim colours are stylised regional cues, four a city, not surveyed colours.
