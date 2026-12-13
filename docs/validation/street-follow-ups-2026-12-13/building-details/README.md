# Roof trim and tower balconies

Two follow-ups from the [neighbourhood review](../../graphics-2026-12-12/cities/README.md),
both in [`render/buildings.js`](../../../../static/js/render/buildings.js). They change only
the rendered buildings. The driving map, collision geometry and simulation are unchanged.

## Roof trim across windows (Québec City)

On Rue de la Tourelle the eave of the yellow house on the right crossed its upper windows.

| Before | After |
| --- | --- |
| ![The fascia and soffit run through the top row of windows](quebec-before.jpg) | ![The eave sits above the top row of windows](quebec-after.jpg) |

**Cause.** The facade texture paints a window row in every 3 m storey, repeating every
12 m. The walls stopped at a height taken from the mapped one: the mapped height less the
roof's rise for a pitched roof, or the mapped height for a flat roof. Nothing kept that
height clear of the window rows. The fascia and soffit of a pitched roof, the cornice of a
block or the cap of a flat house could therefore land on a window. The roof also cut off
the top of that window. In a sweep of every house and block style, roof form and height,
82% of heights put trim across a window row.

**Fix.** `wallTop` moves the top of the walls to the nearest height where the trim fits in
the plain wall between two rows. A tie goes up. The sweep's mean shift is 0.34 m, and no
wall moves by a whole storey. A house wall never drops below 2.8 m. The roof, chimney, porch
soffit, rooftop units, aircraft beacons and roof flags all follow the new height. The mapped
height still decides what stands on a roof. The [wet view](quebec-rain-after.jpg) shows the
same eave.

The gable ends of pitched roofs have no trim and are unchanged. Their roof edge can still
clip a window row in the gable triangle.

## Tower balconies (Ottawa)

Every block with balconies used one grid. It had the same balcony on every floor above the
shops, in every bay or every second bay. Each block now draws its own scheme from its key
(`balconyScheme`):

- **Stacks:** every bay, every second bay, pairs, every third bay or a central pair. On
  some blocks alternate floors step over by a bay.
- **Kind:** projecting (1.2 m), inset between side fins (0.5 m) or a glazing rail just
  off the window. On some blocks every other stack is another kind, or the kinds swap
  above a floor.
- **Front:** steel rails and posts, a solid metal panel or frosted glass. Curtain-wall
  towers keep glass.
- **Plain floors:** the lowest floor or two, a band every three to five floors and the top
  floor.

| Before | After |
| --- | --- |
| ![Glass balconies on every floor of four stacks](ottawa-tower1-before.jpg) | ![Two stacks with plain bands and a plain top floor](ottawa-tower1-after.jpg) |
| ![Steel balconies on every floor](ottawa-tower2-before.jpg) | ![Pairs of stacks with a plain floor every three storeys](ottawa-tower2-after.jpg) |

The 147 Ottawa towers with balconies use 145 different schemes. Of those with
eight floors or more, fewer than one in five still shows a single kind of balcony on every
floor of its stacks. The roof flat in front of the camera in the second pair is higher in
the after view, because its walls also stop between window rows.

**Distant detail.** Buildings have no distance LOD and are not switched at any range, so they
cannot pop. Each chunk is culled whole against the view. What far towers draw is the facade
texture and the balcony geometry. The steel front now has five posts instead of seven, and
the posts no longer have hidden lids. Panel, glass and glazing-rail fronts are single boxes.
That leaves fewer sub-pixel lines to shimmer at a distance. The drive down Slater
([review pose](ottawa-after.jpg), [120 m on](ottawa-120-after.jpg), [240 m on](ottawa-240-after.jpg))
draws the same calls as before, with 18–23% fewer triangles.

| Slater Street | Before | After |
| --- | --- | --- |
| Review pose | ![Before](ottawa-before.jpg) | ![After](ottawa-after.jpg) |
| 120 m on | ![Before](ottawa-120-before.jpg) | ![After](ottawa-120-after.jpg) |
| 240 m on | ![Before](ottawa-240-before.jpg) | ![After](ottawa-240-after.jpg) |

Some brick and render towers show shop glazing every fourth storey. The 12 m facade tile
repeats its ground floor, which is a separate texture issue.

## Building buffers

The method is the one in [building buffers](../../graphics-2026-12-12/README.md#building-buffers):
`buildBuildings` with the city's options, then `setMultiDraw(true)` and `batchStaticMeshes`.

| Map | Before | After | Balconies before → after |
| --- | ---: | ---: | ---: |
| Ottawa | 163.1 MiB | 110.3 MiB (−32%) | 13,578 → 10,270 |
| Québec City | 61.6 MiB | 44.0 MiB (−29%) | 3,366 → 2,412 |
| Kitsilano | 74.9 MiB | 65.2 MiB (−13%) | 1,412 → 976 |

The page's geometry estimate for Ottawa falls from 263.1 to 210.3 MiB. Its total estimate,
with textures, targets and shadows, falls from 456.4 to 403.7 MiB.

## Frame costs

The table gives the first frame after a camera cut with all three shadow cascades refreshed,
as in the [street captures](../../graphics-2026-12-12/cities/README.md#reproducing-a-view).
[`frames.json`](frames.json) adds the 8-frame cycle means, memory estimates, poses and cameras.
Each before and after pair used the same camera.

| View | Preset | Weather | Draws before → after | Triangles before → after |
| --- | --- | --- | ---: | ---: |
| Rue de la Tourelle | High | dry | 272 → 272 | 2,600,680 → 2,409,716 |
| Rue de la Tourelle | High | rain | 394 → 394 | 3,489,625 → 3,240,233 |
| Rue de la Tourelle | Low | dry | 256 → 256 | 2,600,528 → 2,409,592 |
| Rue de la Tourelle | Low | rain | 282 → 282 | 2,702,185 → 2,492,787 |
| Slater Street | High | dry | 383 → 383 | 3,545,533 → 2,855,807 |
| Slater Street | High | rain | 524 → 524 | 4,551,895 → 3,737,965 |
| Slater Street | Low | dry | 367 → 367 | 3,545,437 → 2,855,711 |
| Slater Street | Low | rain | 396 → 396 | 3,698,781 → 2,961,147 |
| Slater, 120 m on | High | dry | 364 → 364 | 3,696,372 → 2,848,872 |
| Slater, 120 m on | High | rain | 538 → 538 | 4,749,896 → 3,752,624 |
| Slater, 240 m on | High | dry | 284 → 284 | 3,394,566 → 2,601,257 |
| Slater, 240 m on | High | rain | 426 → 426 | 4,487,479 → 3,505,152 |
| Ottawa tower 1 | High | dry | 153 → 153 | 2,276,784 → 1,639,084 |
| Ottawa tower 2 | High | dry | 428 → 428 | 3,313,368 → 3,025,886 |

The Low cases at 120 m and 240 m are in `frames.json`. In the Kitsilano start profile
([`scripts/render_profile.py`](../../../../scripts/render_profile.py), spawn pose, 8 frames),
mean draws are unchanged: 254.75 on High in dry weather, 402.75 in rain, 238.75 on Low in
dry weather and 262.75 in rain. Triangles fall by about 4% and the memory estimate by
9.7 MB in each case. The change adds no material or mesh, so no view can gain a draw call.

## Method

Captures used Chrome with SwiftShader and multi-draw on Boat, at 864 × 540 and device
scale 1. Each revision had its own server: base `b3546c24`, after this change. One fresh
page was used per case with the animation loop held. Each view set the car at the saved
pose, reset the chase camera, settled exposure, marked the shadow lights stale and drew once
with `advance(0)`. The images were read from the canvas in the same task. The 120 m and
240 m frames move the car along the review pose's heading and snap it to the nearest lane.
For the tower views, the after revision picked the two nearest blocks with at least 40
balconies within 700 m of the Slater pose. The camera faces the wall with the most
balconies, and both revisions used the saved camera position and orientation. No case
reported a page error, a WebGL error or a simulation error. Simulation time stayed zero.

[`scripts/test_k2_render-world_facades.mjs`](../../../../scripts/test_k2_render-world_facades.mjs)
sweeps 107,724 combinations of style, roof form and height. It checks that no trim band
meets a window row worked out from the texture layout. It also checks that the drawn Québec
walls stop at those heights, that roof flags stand on the drawn roofs, and that Ottawa's
balcony schemes vary.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
