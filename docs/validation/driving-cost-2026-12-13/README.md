# The first view of Kitsilano · 13 December 2026

[Drive West 8th locally](http://localhost:8322/?drive=manual&seed=1&quality=high&weather=dry&time=afternoon&stats=1) ·
[Commercial streets](../storefronts-2026-12-13/README.md) ·
[Startup report](../startup-2026-12-13/README.md)

Low and High both stayed below 300 calls throughout the dry start with
multi-draw. The largest saving came from sharing draws across the map
centre. The parked cars, their wheels and the trees keep the same detail
at the same distances. The 1440 × 900 High dry screenshots matched byte
for byte, even with the new shops on West Broadway.

## First frame

The first frame fills all three shadow maps. A profile that warms up the
scene first misses that cost. In Chromium 159 with SwiftShader on Boat we
captured the first animation callback on each fresh page with `?stats=1`.
Both presets used the same 1440 × 900 chase view, 40 traffic cars, seed 1
and a dry afternoon at simulation time zero. All three shadow maps started
empty and all three were drawn in that frame.

| First frame | Before | With the new cells and shops | With shared hardware shadows | Triangles before → after |
| --- | ---: | ---: | ---: | ---: |
| Low dry | 391 | 301 | 283 | 2,941,386 → 2,564,084 |
| High dry | 407 | 317 | 299 | 2,941,242 → 2,563,940 |

The three columns use `5cea8b9b`, `a9957234` and `19143f93` in that order.
The main view took 194 calls, down from 233. Shadow calls fell from 158 to
107 and then to 89. High added 16 post-processing calls. These are drawing
counts from one first frame per case. A [manual repeat](first-frame.json)
at time zero gave the same dry counts. In rain the first High frame took
447 calls, down from 607, and 3,394,924 triangles, down from 3,931,156.
For loading times, see the separate [startup report](../startup-2026-12-13/README.md).

The [signals and signs](../../../static/js/render/roads.js)
and [street lights](../../../static/js/render/citylights.js) use one draw
per shadow map for seven kinds of opaque parts. Each shadow camera can skip
whole lamps, signs and signal masts outside its view. The printed sign faces
stay in a separate draw that respects their transparent corners. Sharing the
shadows saved 18 draws and 111,886 triangles in the first frame at a cost of
1.4 MiB of estimated GPU memory.

Two starts of the same build drew different clouds. The first animation
step took 3.0 ms on one load and 13.4 ms on the other. For the High image
comparison we fixed the time step, camera and dither seed. The captures
before and after sharing shadows (`a9957234` and `ca588d2c`), and a repeat,
matched in all 5,184,000 colour and alpha bytes. We also checked the final
grouping in the [camera cuts](#camera-cuts-and-replay) below.

### What one shadow draw costs

One multi-draw call can still ask the driver to draw thousands of shapes.
The first version (`ca588d2c`) tested 5,346 parts separately. Grouping each
fixture reduced that to 1,940 tests with the same 68,128 vertices. On the
first frame, the three shadow maps drew 2, 18 and 105 fixtures respectively.

In a [separate Node 22 check](hardware.json) on Boat, an overhead camera
covering a 160 m square at (−80, 15) saw 25 individual parts or 13 grouped
fixtures. Preparing its list took a median of 194.5 µs per call for parts and
82.3 µs for fixtures. We warmed up with 40 calls, then timed seven sets of
100 calls to `onBeforeShadow`. This measures JavaScript work only.

We also timed six road builds per version after two warm-ups, varying the
order and collecting garbage before the timer started. The medians were
269.4 ms with separate draws, 285.6 ms with one entry per part and 264.2 ms
with one per fixture. The ranges overlap.

## Whole frames

The [measurements](profiles.json) compare `5cea8b9b` with `19143f93`, including
the shops. Each pair uses the same camera, seed 1, 40 traffic cars, a fixed
afternoon and a paused drive at time zero. We measured eight consecutive frames after a warm-up,
covering two sun-shadow cycles. Each frame counts the main camera, the
updated shadows, any reflection and post-processing. Triangles are means,
rounded to whole triangles.

| View and preset | Mean calls before → after | Peak calls before → after | Triangles before → after |
| --- | ---: | ---: | ---: |
| Start · High dry | 327 → 254.75 | 355 → 275 | 2,463,411 → 2,224,089 |
| Start · Low dry | 311 → 238.75 | 339 → 259 | 2,463,435 → 2,224,113 |
| Start · High rain | 527 → 402.75 | 555 → 423 | 3,453,325 → 3,055,073 |
| Start · High dry without multi-draw | 1,582.25 → 1,565.25 | 1,681 → 1,662 | 4,944,048 → 4,770,571 |
| Pedestrian · High dry | 231.75 → 200 | 249 → 209 | 1,508,891 → 1,334,996 |
| Pedestrian · High rain | 382.5 → 331.75 | 400 → 341 | 2,316,202 → 2,062,750 |
| Pedestrian · High snow | 272.25 → 230.5 | 290 → 240 | 1,776,142 → 1,524,757 |

Rain still needs a second view of the street for the reflection. Without
multi-draw the distant scenery benefits from the same camera tests, while the
fallback draws the parked cars in their existing groups. Those cars cost
399.75 draws and 2,107,110 triangles per frame on both revisions.

At the dry High start, the main view dropped from 233 to 194 calls. The
shadows averaged 44.75 calls, down from 78. Estimated GPU memory including
the new shop details fell from 465.0 to 419.1 MiB. Without multi-draw the
estimate rose from 395.6 to 398.8 MiB.

These counts come from Chromium 159 on Boat with SwiftShader at 1440 × 900.
Median traced CPU time on High went from 13.8 to 9.0 ms at the dry start
and from 24.9 to 28.3 ms in rain. These are the seven frames before the
profiler labels individual draws. Submission times vary across repeated runs.
Use the [device measurements](../../render-performance.md#timing-on-the-device)
before drawing conclusions about sustained frame rates.

The separate [browser matrix](render-matrix.json) stepped the drive forward
by 20 ms and sampled a frame after the renderer tests. It recorded 260 calls
on Low dry and 276 on High dry. All 292 assertions passed in each of the
12 quality and weather combinations on `19143f93`. The browser reported
no page or WebGL errors.

## WebKit comparison

On the [Mac used for startup](../startup-2026-12-13/README.md#mac-webkit),
WKWebView supported multi-draw. We repeated the High start at 1440 × 900
with the final fixture grouping in `19143f93`. Both first frames ran on
animation callbacks with all three shadow maps updating at time zero.

| Weather | First draws | First triangles | Warm mean draws | Warm mean triangles |
| --- | ---: | ---: | ---: | ---: |
| Dry | 299 | 2,563,940 | 254.75 | 2,224,088.5 |
| Rain | 447 | 3,394,924 | 402.75 | 3,055,072.5 |

After one warm-up we stepped eight frames with `advance(0)`. They followed
the same shadow cycle as Chromium. A separate hidden dry start needed a
manual step and gave the same counts. WebKit reported no GL errors or
context loss. The wet road sample was clear on both the first and last frames.

The earlier comparison of `5cea8b9b` and `0cfb93a1` gave byte-identical
screenshots in each weather. That comparison revealed a defect shared by
both builds.

### Black patch on the wet road

In rain, a large black patch appeared just ahead of the car. Of the 12,075
pixels in the rectangle starting at (585, 425) from the top left and spanning
175 × 69 pixels, 7,463 were pure black. A frame drawn without the profiler
had the same patch. Hiding the headlight cones or turning off the mirror
removed it. Disabling bloom or rain rings had no effect.

At a multisampled edge, interpolation can take a value outside its range
at the vertices. On the edge of the beam, a fractional power of a negative
value produced 47 invalid mirror pixels. The filter that stretches highlights
on the wet road spread them to 12,856 pixels in the scene.

The [beam shader](../../../static/js/render/night-lights.js) now prevents
negative inputs to both fades. The [WebGL test](../../../static/tests/render-light-tests.js)
feeds the fragment shader values just outside the beam's side and tip. On
devices with `EXT_color_buffer_float`, it reads a floating-point target so
that conversion to eight-bit colour cannot hide an invalid value. The test
failed on the old shader and passed with the fix.

We repeated the same view in WebKit with `04a7e27e`, 4× multisampling and
reflections at full strength. Three consecutive draws had zero black pixels
in the road sample. All 81,000 mirror pixels and all 1,296,000 scene pixels
were finite. The 29 lighting checks passed, including the beam-edge test.
The eight measured frames still averaged 419.25 calls, with 124 for the
reflection in each frame.

## Why these sizes

The [isolated trials](trials.json) use the original street art. Each row changes
one thing from the previous row. The last four use the same 300 m patches to
test whether the camera sees anything in a 1.2 km scenery cell.

| High dry at the start | Mean calls | Peak calls | Mean triangles |
| --- | ---: | ---: | ---: |
| 2 km cells meeting at the origin | 327 | 355 | 2,463,411 |
| Centre the same grid on the origin | 290.25 | 314 | 2,463,411 |
| Test occupied patches in the backdrop | 273.25 | 295 | 2,290,853 |
| Widen the tree and parked car cells to 3 km | 265.25 | 287 | 2,290,853 |
| Widen them to 4 km | 265.25 | 287 | 2,290,853 |
| Share shadows by fixture | 254.75 | 275 | 2,225,008 |

A 3 km cell still left 92 trees and 71 parked cars in a second cell. Both cells
had to store the shapes they drew. The 4 km cell saved about 10 MiB over 3 km
at the same draw count. It fits the placements on 11 of the 12 bundled maps.
Edmonton still has a second cell. On larger maps, skipping a whole cell can
save CPU work. Widening all cells also increases the number of instances the
CPU may have to test in each visible cell.

To check the cost at the [western edge](edge.json), we isolated the centred
4 km grid and occupied patches on the original art. With `?stats=1`, we faced
out of the neighbourhood and then turned back along the same street. We used
the chase camera at 960 × 600, High, multi-draw, rain and a low sun at 18:18.
In each direction we timed eight calls to `view.render(0)` after warm-up,
reading a pixel between frames outside the timed interval.

| Direction | Mean draws before → after | Median submission time before → after |
| --- | ---: | ---: |
| West, out of the neighbourhood | 330.5 → 280.25 | 22.55 → 18.90 ms |
| East, back towards the centre | 684.5 → 601.25 | 23.30 → 22.65 ms |

The larger cells did not increase median submission time in these samples.
The slowest eastbound frame after the change took 48.2 ms. The software
renderer and short sample make it hard to distinguish small differences.

## Camera cuts and replay

The [16 framebuffer comparisons](pixels.json) isolate the grid, backdrop and
shadow changes on the original art. At 960 × 600 on High, every RGBA byte matched.
With each pair of fresh pages we started in chase view, jumped to the
[western edge](../graphics-2026-12-12/mirror.json), turned back in hood view
and returned to the start. The dry run used afternoon light. The rain runs
used 18:18, with the sun 7.7° above the horizon, once with multi-draw and once
without. We also checked rain at night with multi-draw and the headlamp
shadow active in all four views. Each cut reset the chase arm, marked every
shadow cascade stale and used the same dither seed. We read the canvas in
the same call as the render.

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

To repeat the [first-frame counts](first-frame.json) at exactly time zero,
use a fresh 1440 × 900 Playwright page. Hold animation callbacks until
setup completes, then draw once. Change `quality` and `weather` in the URL
for the other cases. The cascade mask should be 7. This manual step is for
counting draws only, since it changes the startup timing.

```python
page.add_init_script("window.requestAnimationFrame = () => 0")
page.goto("http://127.0.0.1:8322/?map=kitsilano&stats=1&drive=manual&seed=1&weather=dry&time=afternoon&quality=high")
page.wait_for_function("!!window.__jev?.advance", polling=250, timeout=240_000)
print(page.evaluate("() => { __jev.advance(0); return __jev.view.lastFrame; }"))
```

For the eight-frame samples, keep the car still and let the renderer choose
which shadow maps to update.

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
