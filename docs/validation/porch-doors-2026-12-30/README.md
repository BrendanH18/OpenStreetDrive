# Porch doors and short walls, 30 December 2026

A front door on a porch now has the casing, panels, threshold and paint of a door on the wall, and no house
window is cut in two at a corner, a jog or a bend. These were the faults left open under
[Limits](../house-detail-2026-12-21/README.md#limits) of the house detail work.
[How it works](../../reference/graphics.md#surfaces-and-buildings)

Each picture has the version before this change (`76206f4e`) on the left and the same camera after it on the
right.

## Porch doors

A door that stands in front of its wall was a plain box. It now stands in an entry in the
house's own wall material, built out from the wall to the door. The facade shader draws the door in the front
of the entry, as it does one on the wall, in the style and paint the house already had. The entry is as wide as the
casing and the porch lamp, and stops at the porch ceiling.

![Porch doors in Kitsilano, Toronto and Montréal from the hood camera, before and after](doors.jpg)

Ground-floor windows keep clear of it, on every wall that
runs into it. In Montréal and Saskatoon the wall behind the door turns, and its windows would have run into the
side of the entry:

![Doors in Montréal and Saskatoon before a wall that turns, before and after](beside.jpg)

At night the porch lamp lights the front of the entry with the door in it.

![Porch doors in Toronto and Ottawa at night, before and after](night.jpg)

From the street, in the chase camera, the casing and the paint still show.

![Two houses from the chase camera, before and after](street.jpg)

Low draws the door as its casing, leaf and glass, without the traced panels, as it does on a wall.

![The Kitsilano door on Low, before and after](low.jpg)

## Windows at jogs and bends

A wall's window bays used to be laid only between corners of more than 25° with 2 m of wall on both sides. At any
other turn the tile ran on, and a window could be cut. Now a run of walls ends at every turn of 3° or more,
and its bays are centred between its two ends. A window that would come within 30 cm of an end is left out.

![A jog in Montréal and one in Toronto, and a bend in Toronto, before and after](windows.jpg)

This makes more runs that are one bay long, and some bays of the window tile are blank. A run of one bay now
takes a bay with a window on each of the three lowest storeys. The green house in the chase picture has such a
front: a jog splits it in two.

A gable over one straight run lays its windows as that run does. Over walls that bend or jog there is no
single run to follow, so the gable sets one bay under its ridge, where a window has the most room. Its windows
need not line up with the ones below. Some bays of the tile are blank, so a gable left with no window starts the tile a bay
or more earlier, until a bay with a window comes under the slope. The Toronto house in the chase picture is one.

## Counts

All houses on the 12 maps. Window pieces are counted on each wall and storey.

| | Before | After |
| --- | ---: | ---: |
| Doors drawn by the shader on their wall | 12,372 | 12,412 |
| Doors drawn by the shader in an entry | 0 | 1,151 |
| Doors drawn as a plain box | 1,189 | 0 |
| Window pieces cut at a corner or a jog | 59,600 | 0 |
| Window pieces cut at a bend of 3° to 25° | 2,575 | 0 |
| Whole windows | 471,481 | about 477,000 |
| Ground windows that would run into an entry | | 418, all left out |
| Walls of 3 m or more with no window (of 99,756) | 1,911 | 1,154 |
| Gables over 3 m high with no window (of about 11,700) | 4,498 | about 2,200 |

Of the 1,189 boxes, 648 stood 10 cm or more in front of their wall, 486 stood closer but with the casing past the
wall's end, and 55 had no wall behind them. Montréal had 188 of them, all now drawn by the shader. Its paired
entrances were already on their walls. The new bays move a few things that follow them: Montréal has 1,520
paired entrances (1,514 before) and 803 outside stairs (815 before).

## Cost

No new material, shader program or draw call. The first table sums the buildings' meshes as they are built. Both were
measured before the last changes to gables and the walls beside entries, which draw the same walls with other windows.

| Map | Building buffers | Building triangles |
| --- | ---: | ---: |
| Kitsilano | 81.56 → 81.60 MB (+0.05%) | 957,897 → 957,680 |
| Montréal | 59.93 → 60.14 MB (+0.34%) | 786,174 → 786,146 |
| Ottawa | 112.12 → 112.90 MB (+0.69%) | 1,437,281 → 1,439,557 (+0.16%) |
| All 12 | 733.22 → 735.18 MB (+0.27%) | 9,393,929 → 9,397,997 (+0.04%) |

The second is [`render_profile.py`](../../../scripts/render_profile.py) at the Kitsilano start, seed 1, eight frames.

| Kitsilano start, dry | Draws (mean / peak) | Triangles (mean) |
| --- | ---: | ---: |
| High | 218.5 / 236 → 218.5 / 236 | 2,169,973 → 2,169,925 |
| Low | 199 / 215 → 199 / 215 | 943,297 → 943,367 |

The number of draws is the same before and after in every picture on this page.

## Checks

- [`test_k2_render-world_doors.mjs`](../../../scripts/test_k2_render-world_doors.mjs) runs on all 12 maps. Every
  house door is drawn once by the shader, on its wall or in an entry, and none is a box. No ground window runs into an
  entry, and no gable is bare that another bay of the tile would give a window. An entry holds the casing
  and the lamp, in the house's own style and paint. No window is cut at a corner, jog or bend on any storey, and every wall
  that runs 3 m or more from end to end has a window on each of its three lowest storeys, unless its door takes the place.
- [`test_k2_render-world_facades.mjs`](../../../scripts/test_k2_render-world_facades.mjs) checks a jog, a bend and
  gables over both on small outlines.
- [`test_home_lights.mjs`](../../../scripts/test_home_lights.mjs) runs the wall's and the window spill's own GLSL
  side by side at 15,876 points. They agree on every window.
- Each old fault was put back in a copy of the code: the box, runs that go on past a jog, runs that go on past
  a bend, and a gable laid from the world's origin. At least one of these tests failed for each.

## Repeat the pictures

Serve this version on port 8322 and `76206f4e` on port 8323, then run
[`street_views.py`](../../../scripts/street_views.py). Add `--time night`, `--quality low` or `--camera chase` for
the other pictures.

```sh
sfw uv run --with playwright==1.65.3 python scripts/street_views.py --only-at --camera hood --size 960x600 \
  --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --out shots \
  --at kitsilano:-510.53,-291.92,1.77 --at toronto:48.51,-139.54,0.492 --at montreal:73.59,-562.26,-1.908 \
  --at montreal:-469.18,-237.72,1.049 --at toronto:466.31,-609.72,2.112 --at toronto:237.31,307.16,0.126 \
  --at montreal:-7.41,-615.88,-2.159 --at saskatoon:263.98,-343.07,-0.815
```

## Limits

- A wall of facets too short for a window has none. A curved brick wall in Ottawa lost its windows this way: its facets
  are about 1.2 m wide, and the windows on it had been cut.

  ![The curved wall in Ottawa, before and after](curve.jpg)

- An entry is inferred from where the door stands. It has no side windows, and its depth is whatever separates
  the door from the wall, up to 3 m. Where nothing stands behind the door it is 1.2 m deep.
- About 2,200 gables over 3 m high still have no window, because the slope leaves none of the tile's windows room. In a
  comparison of the 12 maps, 22 of them had one before.
- Other short fronts are bare for the same reason as the curved wall, such as the recess in Montréal and the stepped
  front in Toronto [above](#windows-at-jogs-and-bends).
- Low draws no panels, bevels or recess.
