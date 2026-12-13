# The first view of Kitsilano · 13 December 2026

[Drive West 8th locally](http://localhost:8322/?drive=manual&seed=1&quality=high&weather=dry&time=afternoon&stats=1) ·
[Commercial streets](../storefronts-2026-12-13/README.md) ·
[Startup report](../startup-2026-12-13/README.md)

Low and High both stayed below 300 calls throughout the dry start with
multi-draw. The largest saving came from sharing draws across the map
centre. The parked cars, their wheels and the trees keep the same detail
at the same distances. The 1440 × 900 High dry screenshots matched byte
for byte, even with the new shops on West Broadway.

## Whole frames

The [measurements](profiles.json) compare `5cea8b9b` with `0cfb93a1`, including
the shops. Each pair uses the same camera, seed 1, 40 traffic cars, a fixed
afternoon and a paused drive at time zero. We measured eight consecutive frames after a warm-up,
covering two sun-shadow cycles. Each frame counts the main camera, the
updated shadows, any reflection and post-processing. Triangles are means,
rounded to whole triangles.

| View and preset | Mean calls before → after | Peak calls before → after | Triangles before → after |
| --- | ---: | ---: | ---: |
| Start · High dry | 327 → 265.25 | 355 → 287 | 2,463,411 → 2,289,934 |
| Start · Low dry | 311 → 249.25 | 339 → 271 | 2,463,435 → 2,289,958 |
| Start · High rain | 527 → 419.25 | 555 → 441 | 3,453,325 → 3,158,864 |
| Start · High dry without multi-draw | 1,582.25 → 1,565.25 | 1,681 → 1,662 | 4,944,048 → 4,770,571 |
| Pedestrian · High dry | 231.75 → 210.5 | 249 → 221 | 1,508,891 → 1,398,607 |
| Pedestrian · High rain | 382.5 → 348.25 | 400 → 359 | 2,316,202 → 2,164,084 |
| Pedestrian · High snow | 272.25 → 247 | 290 → 258 | 1,776,142 → 1,626,090 |

Rain still needs a second view of the street for the reflection. Without
multi-draw the distant scenery benefits from the same camera tests, while the
fallback draws the parked cars in their existing groups. Those cars cost
399.75 draws and 2,107,110 triangles per frame on both revisions.

At the dry High start, the main view dropped from 233 to 194 calls. The
shadows averaged 55.25 calls, down from 78. Estimated GPU memory including
the new shop details fell from 465.0 to 417.7 MiB. Without multi-draw the
estimate rose from 395.6 to 398.8 MiB.

These counts come from Chromium 159 on Boat with SwiftShader at 1440 × 900.
Median traced CPU time on High went from 13.8 to 10.3 ms at the dry start
and from 24.9 to 26.2 ms in rain. These are the seven frames before the
profiler labels individual draws. Submission times vary across repeated runs.
Use the [device measurements](../../render-performance.md#timing-on-the-device)
before drawing conclusions about sustained frame rates.

The separate [browser matrix](render-matrix.json) stepped the drive forward
by 20 ms and sampled a frame after the renderer tests. It recorded 272 calls
on Low dry and 288 on High dry. It ran before the final kerb clearance
adjustment. All 291 assertions passed in each of the 12 quality and weather
combinations. The browser reported no page or WebGL errors.

## WebKit comparison

On the [Mac used for startup](../startup-2026-12-13/README.md#mac-webkit),
WKWebView supported multi-draw. We repeated the High start at 1440 × 900 with
the live readout off. The camera and shadow cycles matched. The dry range
fell from 283–355 to 238–287 calls. In rain it fell from 483–555 to 392–441.
Mean draws matched Chromium in both cases. In each weather the before and
after screenshots were byte-identical.

## Why these sizes

The [isolated trials](trials.json) use the original street art. Each row changes
one thing from the previous row. The last three use the same 300 m patches to
test whether the camera sees anything in a 1.2 km scenery cell.

| High dry at the start | Mean calls | Peak calls | Mean triangles |
| --- | ---: | ---: | ---: |
| 2 km cells meeting at the origin | 327 | 355 | 2,463,411 |
| Centre the same grid on the origin | 290.25 | 314 | 2,463,411 |
| Test occupied patches in the backdrop | 273.25 | 295 | 2,290,853 |
| Widen the tree and parked car cells to 3 km | 265.25 | 287 | 2,290,853 |
| Widen them to 4 km | 265.25 | 287 | 2,290,853 |

A 3 km cell still left 92 trees and 71 parked cars in a second cell. Both cells
had to store the shapes they drew. The 4 km cell saved about 10 MiB over 3 km
at the same draw count. It fits the placements on 11 of the 12 bundled maps.
Edmonton still has a second cell. On larger maps, skipping a whole cell can
save CPU work. Widening all cells also increases the number of instances the
CPU may have to test in each visible cell.

## Camera cuts and replay

The [12 framebuffer comparisons](pixels.json) isolate the grid and backdrop
changes on the original art. At 960 × 600 on High, every RGBA byte matched.
With each pair of fresh pages we started in chase view, jumped to the
[western edge](../graphics-2026-12-12/mirror.json), turned back in hood view
and returned to the start. The dry run used afternoon light. The rain runs
used 18:18, with the sun 7.7° above the horizon, once with multi-draw and once
without. Each cut reset the chase arm, marked every shadow cascade stale and
used the same dither seed. We read the canvas in the same call as the render.

The [actor comparison](../../../scripts/render_parity.mjs) covers 66 scenes,
including two replay frames per scene. All 4,158 frames matched on the fallback
path. With multi-draw, 61 scenes matched directly. The remaining five had
different parked car batches. A second comparison visited the parked cars in
placement order, checked the active shape against each part's detail level and
compared its source geometry, transform, material, colour, shadow flags and
visibility. All 315 frames matched, including the rest of those scenes.

The [West 8th replay check](../../../scripts/browser_driving_view.py) returned
to the same brake lights and speed at 10.5 seconds. The crossing and sign
stayed in view in chase and hood cameras at 1280 × 600, 1024 × 768,
960 × 600 and 390 × 844.

## Repeat the profiles

Start the [local simulator](../../../README.md) on each revision. Use the
same [profiler](../../../scripts/render_profile.py) for both. These commands
assume Chromium and Playwright are available in the test environment.

```sh
profile_drive() {
  python scripts/render_profile.py --url before=http://127.0.0.1:8323 \
    --url after=http://127.0.0.1:8322 --frames 8 --warmup 1 --inspect "$@"
}
profile_drive --pose spawn --case high:dry --case low:dry --fail-above 299 --out dry.json
profile_drive --pose spawn --case high:rain --out rain.json
profile_drive --pose spawn --case high:dry --no-multi-draw --subtree "Parked cars" --out fallback.json
profile_drive --pose pedestrian --case high:dry --case high:rain --case high:snow --out pedestrian.json
```

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
