# Tower shop windows

A follow-up left open on [13 December](../../street-follow-ups-2026-12-13/README.md#still-open),
in [`render/textures.js`](../../../../static/js/render/textures.js) and
[`render/buildings.js`](../../../../static/js/render/buildings.js). It changes only the rendered
buildings. The driving map, collision geometry and simulation are unchanged.

| View | Before | After |
| --- | --- | --- |
| Spadina Avenue, Toronto | ![A band of shop glazing every fourth storey](toronto-before.jpg) | ![Shop glazing on the ground storey only](toronto-after.jpg) |
| Spadina Avenue, rain | ![The same bands in rain](toronto-rain-before.jpg) | ![Plain upper storeys in rain](toronto-rain-after.jpg) |
| Ottawa brick tower | ![Shop glazing at 12, 24 and 36 m](ottawa-tower-before.jpg) | ![Punched windows on every upper storey](ottawa-tower-after.jpg) |
| Slater Street | ![Pale bands across the brick towers](slater-before.jpg) | ![The same towers without the bands](slater-after.jpg) |

**Cause.** A block's facade texture is one 12 m tile of four 3 m storeys, and its ground floor
is the shop row: glazing the width of each bay, lit after dark. The walls repeated the whole
tile, so the shop row came back at 12 m, 24 m, 36 m and so on, every fourth storey. Brick,
render and curtain-wall blocks were all affected. On the 12 maps, 1,200 of the 3,379 blocks
showed 2,283 shop rows above their ground storey: 480 render, 366 brick and 354 curtain-wall
blocks. Those windows also stayed lit at night like shops. The shop fronts drawn as geometry
(awnings, signs and window displays) stand at the foot of the wall and were not involved.

**Fix.** `facadeRepeat` in `textures.js` says how a kind's tile is laid up a wall. The facade
shader follows it. A block's ground storey, 0 to 3 m, shows the tile's ground floor. From 3 m
up the shader repeats the tile's three upper floors every 9 m. The mip level still comes from
the unwrapped coordinates, so it does not jump at the new seam. The block atlas no longer wraps
vertically, so filtering at the top of the tile cannot reach the foundation band at its foot.
The tile also paints the floor line at its top, so the line at 12 m matches the others. The
detail map, the interior rooms and the night lighting are unchanged. Upper rooms keep their own
storey and seed, and only the ground storey stays lit as shops.

Houses have no shop row and repeat the whole tile as before. Their shader samples the same
coordinates, and none of their wall heights changes.

**Wall tops.** `wallTop` keeps a block's cornice in the plain wall between two window rows
([roof trim](../../street-follow-ups-2026-12-13/building-details/README.md#roof-trim-across-windows-québec-city)).
It now reads the rows the shader draws (`drawnRows`). An upper storey has a wider plain band
than the old shop row, so walls stay nearer their mapped heights. On the 1,273 flat blocks over
12 m the mean offset from the mapped height falls from 1.19 m to 0.57 m, and the largest from
2.66 m to 1.34 m. Wall tops move on 743 blocks. The low red block on the left of the Slater view
loses the shop-glazed top storey it had above 12 m. Balconies, roof units and flags follow the
walls.

## Frame costs

The table gives the first frame after a camera cut with all three shadow cascades refreshed.
[`frames.json`](frames.json) adds the 8-frame cycle means, the passes, memory estimates, poses
and cameras. Each before and after pair used the same camera.

| View | Preset | Weather | Draws before → after | Triangles before → after |
| --- | --- | --- | ---: | ---: |
| Spadina Avenue | High | dry | 272 → 272 | 1,515,635 → 1,516,869 |
| Spadina Avenue | High | rain | 381 → 381 | 2,194,496 → 2,195,402 |
| Spadina Avenue | Low | dry | 256 → 256 | 1,515,591 → 1,516,825 |
| Spadina Avenue | Low | rain | 281 → 281 | 1,588,857 → 1,589,293 |
| Ottawa brick tower | High | dry | 426 → 426 | 3,034,371 → 3,026,741 |
| Ottawa brick tower | High | rain | 546 → 546 | 3,798,693 → 3,789,565 |
| Ottawa brick tower | Low | dry | 410 → 410 | 3,034,355 → 3,026,725 |
| Ottawa brick tower | Low | rain | 435 → 435 | 3,126,983 → 3,119,353 |
| Slater Street | High | dry | 383 → 383 | 2,852,703 → 2,842,773 |
| Slater Street | High | rain | 524 → 524 | 3,734,559 → 3,724,379 |
| Slater Street | Low | dry | 367 → 367 | 2,852,607 → 2,842,677 |
| Slater Street | Low | rain | 396 → 396 | 2,958,033 → 2,948,103 |

The change adds no material, mesh or texture, so no view can gain a draw call. Triangles change
by under 0.4% because some walls stop at another height and carry a different number of balcony
floors. Ottawa's memory estimate falls by 1.2 MB and Toronto's rises by 0.03 MB.

## Method

Captures used Chrome 151 with SwiftShader and multi-draw on Boat, at 864 × 540 and device scale
1. Both revisions ran on one server in turn: base `4df9d927`, then this change. One fresh page
was used per case with the animation loop held. Each view set the car at rest at its pose,
reset the chase camera, settled exposure, marked the shadow lights stale and drew once with
`advance(0)`. The images were read from the canvas in the same task. Slater Street uses the
13 December review pose and its chase camera. The Ottawa tower uses the saved camera of
[tower 2](../../street-follow-ups-2026-12-13/building-details/README.md#tower-balconies-ottawa),
with the car under it. The Spadina view picks the brick or render block of 28 m or more nearest
Spadina Avenue: building 93, brick, 81.3 m. The camera stands 10 m up and 55 m out from the
middle of its longest wall facing the street. No case reported a page error, a WebGL error or a
simulation error. Simulation time stayed zero.

[`scripts/test_k2_render-world_facades.mjs`](../../../../scripts/test_k2_render-world_facades.mjs)
now lays the tile up the wall as the shader does. Its sweep checks that no trim band meets a
window row at any height up to 70 m. It also checks that each block style's shop row lies in the
ground storey and that the block shader repeats only the upper floors.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
