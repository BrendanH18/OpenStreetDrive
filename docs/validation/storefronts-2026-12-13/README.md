# Three commercial streets

These are the same lanes and camera positions as the [neighbourhood review](../graphics-2026-12-12/cities/README.md).
The businesses and displays are fictional. The driving map, including collision geometry, stays unchanged.

| Street | Before | After |
| --- | --- | --- |
| West Broadway, Kitsilano | ![Open ground at the survey boundary](kitsilano-before.jpg) | ![Low shops with breaks between buildings on both sides](kitsilano-after.jpg) |
| Spadina Avenue, Toronto | ![A separate striped awning over each pane](toronto-before.jpg) | ![Grouped windows, coloured canopies and projecting signs](toronto-after.jpg) |
| 11 Avenue SW, Calgary | ![Open lawn on the left before the lights](calgary-before.jpg) | ![Three open stalls set back from the sidewalk](calgary-after.jpg) |

The [record shop](record-shop.jpg) fits two displays and a door in a single bay.
At [night in rain](record-shop-night.jpg) the records and door handle remain distinct.
Look down [Spadina](spadina.jpg) and [back from the other end](spadina-night.jpg)
to see both faces of the hanging signs. The [wet chase view](toronto-rain-night.jpg)
shows the reflections and the view through the next junction.
In Calgary the [café](market-cafe.jpg) and [bakery](market-bakery.jpg) face the sidewalk
with the produce counter between them. The houses beyond are visible through the stalls.

## Frame costs

Each dry comparison starts from `5cea8b9b`. The second capture adds only the
four renderer files changed in `0cfb93a1`, isolating the street detail from
the other rendering changes. These are single frames after a camera cut with
all three shadow cascades refreshed. Memory estimates include geometry, textures,
render targets and shadows.

| Street | Multi-draw calls before → after | Fallback calls before → after | Multi-draw triangles before → after | Extra memory with multi-draw |
| --- | ---: | ---: | ---: | ---: |
| West Broadway | 181 → 189 | 505 → 536 | 814,426 → 845,246 | 3.3 MiB |
| Spadina Avenue | 236 → 236 | 636 → 636 | 1,411,957 → 1,410,827 | 1.4 MiB |
| 11 Avenue SW | 268 → 268 | 877 → 877 | 2,198,582 → 2,213,006 | 2.1 MiB |

The labels and window displays share the porch light material and a single
512 × 512 texture. With multi-draw, West Broadway adds two calls in the main
view and six in the shadow passes where the new buildings come into view.

For the [fallback measurements](fallback.json), the [profiling helper](../../../scripts/render_profile.py)
hid `WEBGL_multi_draw` before loading each page. Every camera matched. The car's
rear trim differs between rendering paths on both revisions. West Broadway adds
17 main and 14 shadow calls on the fallback. A separate run of the combined
changes at `a9957234` saved four of those shadow calls and 29,400 triangles,
leaving 532 calls and 2,382,618 triangles. Its JPEG matched the fallback image
with just the storefront changes byte for byte.

To repeat a view, follow the [street capture steps](../graphics-2026-12-12/cities/README.md#reproducing-a-view)
with the [saved poses and frame counts](frames.json). The rain views use
`weather=rain&time=night`. For the close views, set the camera position and
quaternion to the saved values, refresh the shadows and call `view.render(0)`.
Chromium 159 with SwiftShader on Boat reported no page or WebGL errors on either path.
The [placement checks](../../../scripts/test_k2_render-world_surfaces.mjs)
also cover adjacent properties, kerb clearance and the original window spacing.
Across the full maps, the renderer decorated 476 shopfronts in Kitsilano,
279 in Toronto and 604 in Calgary. The new low buildings in Kitsilano are
outside the mapped building survey. Calgary's 17 markets use open sites.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
