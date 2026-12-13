# Roadside fixture spacing · 13 December 2026

[Streets across the 12 neighbourhoods](../../graphics-2026-12-12/cities/README.md) ·
[First view of Kitsilano](../../driving-cost-2026-12-13/README.md)

The street review found a wire pole almost touching a street lamp on Tommy Banks
Way in Edmonton. On the Broadway Bridge in Saskatoon it asked about the utility
covers against the centre divider and a closely paired set of lamps. A single
spacing rule in [`fixture-spacing.js`](../../../../static/js/render/fixture-spacing.js)
now places roadside fixtures:

- Street lamps, wire poles and park lanterns each claim 2.5 m of curb on either
  side, so two of them stand at least 5 m apart. A wire pole or lantern that
  would overlap another claim shifts along the curb by up to 6 m. If no spot
  is clear, it is left out.
- A manhole lid stays clear of lane lines, gutters and the raised curbs of
  other carriageways. If its lane is not clear, the lid moves to the next lane.
  Otherwise it is left out.

## Only render-only fixtures move

The street lamps come from `map/scenery.js`. The simulation reads them, so they
never move. Each lamp post is a static obstacle (`sim/static-obstacles.js`), and
the lamps decide whether high beams are needed (`sim/high-beams.js`). Wire poles,
lids and park lanterns are drawn by `furniture.js`, `roads.js` and `parks.js`.
Nothing in the simulation, sensing, routing, collisions, benchmark or replays
reads them. They are placed by hash and draw no random numbers, as the new check
confirms. The map packs have no mapped lamp, pole or cover points, so no
fixture from OpenStreetMap moves. Mapped fixtures added later can be passed to
`curbSpacing` as anchors and will stay in place.

The dark discs beside the Saskatoon divider are spring potholes. The simulation
places them in the lanes from the `potholes` stream. In the view below, `ph46` is
1.9 m ahead in the right lane and `ph272` is beside the car in the oncoming median
lane. They stay as they are. Lamps placed close together also stay. The Saskatoon
pair is on opposite corners of Spadina Crescent, 9.2 m apart. Five pairs on all
maps are under 5 m apart: two each in Victoria and Winnipeg, and one in Saskatoon.
They are listed in [frames.json](frames.json). Moving them would change obstacles
and the high-beam check, so it belongs with a benchmark baseline comparison.

## Before and after

These are the same poses as the [street review](../../graphics-2026-12-12/cities/README.md#reproducing-a-view):
864 × 540, High, dry, afternoon, simulation time zero, with the interface hidden.

| View | Before (`b3546c24`) | After |
| --- | --- | --- |
| Tommy Banks Way NW, Edmonton | ![A wire pole beside the street lamp on the right](edmonton-before.jpg) | ![The street lamp on its own; the pole now stands 5.5 m behind the car](edmonton-after.jpg) |
| Broadway Bridge, Saskatoon | ![Two potholes beside the car near the divider](saskatoon-before.jpg) | ![Unchanged: the potholes belong to the simulation](saskatoon-after.jpg) |

On Tommy Banks Way the pole `e292:pole:0` stood 1.75 m from the lamp. It now
stands 5.7 m away, out of frame beside the camera, and its wires still reach the next pole.
That pole also moved 1 m to clear the next lamp.

On Broadway the median lane of each carriageway lies under the other
carriageway's raised curb. The lids at e12 station 266 and e304 station 89 have
moved to the outer lanes. At 30 m from the camera a lid is only a few pixels
wide on grey asphalt, so the change is checked in
[`test_fixture_spacing.mjs`](../../../../scripts/test_fixture_spacing.mjs), not in
a picture.

## Changes per map

These counts include all fixtures on each map. A shifted pole can also take a
spot from a small piece placed after it. Those knock-on changes are listed as well.

| Map | Poles moved | Poles left out | Lids moved | Lids left out | Lanterns moved | Knock-on |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Kitsilano | 106 | 2 | 0 | 0 | 0 | one library in a different block |
| Mount Pleasant | 119 | 3 | 0 | 0 | 0 | one more library |
| Victoria | 25 | 0 | 0 | 1 | 0 | |
| Toronto | 50 | 2 | 0 | 0 | 0 | |
| Montréal | 49 | 0 | 0 | 0 | 0 | |
| Calgary | 68 | 1 | 1 | 0 | 0 | |
| Ottawa | 75 | 1 | 1 | 0 | 0 | |
| Québec City | 120 | 3 | 0 | 0 | 0 | |
| Halifax | 35 | 1 | 1 | 0 | 0 | |
| Winnipeg | 40 | 0 | 0 | 0 | 0 | |
| Edmonton | 86 | 0 | 0 | 0 | 0 | one hydrant fewer |
| Saskatoon | 74 | 0 | 4 | 0 | 1 | |
| **All** | **847** | **13** | **7** | **1** | **1** | |

Before the change, between 33 and 188 poles on each map stood within 6 m of
a lamp. Afterwards the closest pole is 5.0 m from a lamp. The closest pair of
poles is 5.6 m apart, and the closest lantern is 9.3 m from a pole. Placement
takes 10 to 31 ms per map for the furniture and 4 to 16 ms for the lids in
Node on Boat.

## Frame costs

These are first frames after a camera cut, with all three shadow cascades
refreshed, in Google Chrome 151 with SwiftShader and multi-draw. Before and
after were identical in each case.

| View | Low dry | Low rain | High dry | High rain |
| --- | ---: | ---: | ---: | ---: |
| Tommy Banks Way, draws | 181 | 203 | 197 | 300 |
| Tommy Banks Way, triangles | 699,470 | 756,370 | 699,486 | 1,099,966 |
| Broadway Bridge, draws | 409 | 426 | 425 | 608 |
| Broadway Bridge, triangles | 1,969,246 | 2,058,905 | 1,969,262 | 2,705,810 |

The pieces are merged into the existing 260 m chunks, so a moved pole does not
add a draw. The matched Kitsilano start profile
([`render_profile.py`](../../../../scripts/render_profile.py), spawn pose,
1440 × 900, eight frames after one warm-up) gave the same draw calls before and
after. The means were 254.75 for High dry, ranging from 232 to 275, and 238.75
for Low dry. Rain gave 402.75 on High and 262.75 on Low. Two fewer poles took
215 triangles from every case.

## Checks

[`test_fixture_spacing.mjs`](../../../../scripts/test_fixture_spacing.mjs) runs on
Kitsilano, Edmonton and Saskatoon. It checks that no pole or lantern claim overlaps
a street lamp or another tall fixture and that lids stay off lane lines and gutters.
It also covers both review cases and confirms that the simulation's lamps and
obstacles are unchanged. A trap on `Math.random` confirms that no random numbers
are drawn. The graphics drive references (`test_graphics_drives.mjs`) and the
render checks for parks, surfaces, geometry, inspection and lamps pass unchanged.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
