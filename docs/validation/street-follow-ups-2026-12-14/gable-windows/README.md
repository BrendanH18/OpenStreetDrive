# Gable windows

A follow-up to [roof trim across windows](../../street-follow-ups-2026-12-13/building-details/README.md#roof-trim-across-windows-québec-city),
which left one case open: "A pitched roof's gable edge can still cut the top window of a gable
end." The change is in [`render/buildings.js`](../../../../static/js/render/buildings.js) and
changes only the rendered buildings. The driving map, collision geometry and simulation are
unchanged. The walls and roofs keep their heights, and no material or draw is added.

| | Before | After |
| --- | --- | --- |
| Kitsilano | ![The roof's slope cuts two gable windows](kitsilano-before.jpg) | ![The gable is plain siding](kitsilano-after.jpg) |
| Mount Pleasant | ![Two whole gable windows and two cut at the slope](mount-pleasant-before.jpg) | ![The two whole windows stay, the cut ones are shakes](mount-pleasant-after.jpg) |
| Québec City | ![A whole window under the apex and a cut one at the right](quebec-before.jpg) | ![The window under the apex stays, the cut one is siding](quebec-after.jpg) |
| Kitsilano, rain | ![Before](kitsilano-rain-before.jpg) | ![After](kitsilano-rain-after.jpg) |
| Kitsilano, night | ![A lit window cut to a triangle by the slope](kitsilano-night-before.jpg) | ![No light in the gable](kitsilano-night-after.jpg) |

**Cause.** The gable end was one triangle in the wall material. Its texture coordinates came
from its position, like the walls below, so the facade texture's window rows (one per 3 m
storey) carried on up into the triangle wherever they fell. The sloping edge then cut through
any window it met. At night the cut window could light up as a bright corner under the roof.
On the Kitsilano map, 2,962 of 3,090 gable ends had a window, its frame or sill, or the dirt
streak under it reaching the slope.

**Fix.** `gablePieces` splits a gable end into a few flat pieces at each window row that the
slope meets. A window whose frame and sill fit 5 cm inside the roof's edge keeps its bay as it
was. The rest of that row, from 0.9 m under the glass (the reach of the shader's sill dirt) to
the top of the frame, is marked plain (a per-vertex `aPlain` flag on the facade geometry). For
those pieces the facade shader reads the window texture (colour, glass, relief and the dirt
under sills) from the pier between the second and third bays, 6 m into the tile, which has no
window in any storey. It does so with no sideways gradient, so no window texel bleeds in at a
distance. Everything else keeps the wall's own texture coordinates: the siding, shakes and
stucco finish, the tangent frame and the rain streaks run on across the blanked area without
a seam. The pieces keep the wall's material, vertex colour and tint. The pier has no glass, so
nothing there lights up after dark. In the Kitsilano view the middle gable window also goes:
its top left corner touched the roof edge before.

## Frame costs

The table gives the first frame after a camera cut with all three shadow cascades refreshed,
as in the [13 December captures](../../street-follow-ups-2026-12-13/building-details/README.md#frame-costs).
[`frames.json`](frames.json) adds the 8-frame cycle means, the cars, cameras and both night views.
Each before and after pair used the same camera.

| View | Preset | Weather | Draws before → after | Triangles before → after |
| --- | --- | --- | ---: | ---: |
| Kitsilano | High | dry | 344 → 344 | 2,346,834 → 2,358,140 |
| Kitsilano | High | rain | 453 → 453 | 3,123,032 → 3,136,278 |
| Kitsilano | Low | dry | 328 → 328 | 2,346,818 → 2,358,124 |
| Kitsilano | Low | rain | 345 → 345 | 2,403,476 → 2,415,076 |
| Mount Pleasant | High | dry | 219 → 219 | 1,343,119 → 1,345,873 |
| Mount Pleasant | High | rain | 335 → 335 | 2,014,244 → 2,017,718 |
| Mount Pleasant | Low | dry | 203 → 203 | 1,342,923 → 1,345,677 |
| Mount Pleasant | Low | rain | 224 → 224 | 1,392,376 → 1,395,368 |
| Québec City | High | dry | 183 → 183 | 1,115,617 → 1,122,461 |
| Québec City | High | rain | 278 → 278 | 1,656,487 → 1,666,315 |
| Québec City | Low | dry | 167 → 167 | 1,115,601 → 1,122,445 |
| Québec City | Low | rain | 184 → 184 | 1,187,091 → 1,195,295 |

Draw calls are unchanged in every case. Triangles rise by 0.2–0.7%. A cut gable end draws
about five more triangles than the one it replaces: 16,406 more on the whole Kitsilano map,
7,924 on Mount Pleasant and 10,486 on Québec City. The `aPlain` flag adds 4 bytes to each
house and block wall vertex.

## Method

Captures used Google Chrome 151 with SwiftShader and multi-draw on Boat, at 864 × 540 and
device scale 1, with `drive=manual&seed=1&traffic=0&time=afternoon` (`time=night` for the
night pair). The before captures ran on base `56d00116` (the tower shop windows, without this
change), the after captures on this change,
each from a fresh page per case with the animation loop held. The views were picked from
gable ends that face a street within 22 m and had a cut window. Each view set the car at
rest on the nearest lane 18 m along the street, out of the frame, and drew once with
`advance(0)`. It then put the camera across the street, 1.7 m up and facing the gable, moved
the shadow cascades to it, settled exposure, marked the shadow lights stale and drew once
more. The image was read from the canvas in the same task. No case reported a page error, a
WebGL error or a simulation error. Simulation time stayed zero.

[`scripts/test_k2_render-world_facades.mjs`](../../../../scripts/test_k2_render-world_facades.mjs)
now also sweeps 26,100 gable ends of every house style, width and height at four positions
along the texture. It checks that the pieces cover the gable, that every window still drawn
there sits whole under the slope with no part left plain, and that no dirt streak shows under
a window that was left out. In the sweep 19,501 window openings stay in a gable and 68,165
are left out. On the built Québec City buildings it checks that every plain gable triangle is
flagged as a whole and keeps the wall's own, varying texture coordinate along the wall.

**Still open.** A blanked window whose glass starts less than 0.85 m above the top of the
walls can leave a faint sill-dirt streak on the end wall just under the gable, as the cut
window did before. The end wall is drawn from the footprint, not from the gable, so it cannot
be marked plain without splitting the walls.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
