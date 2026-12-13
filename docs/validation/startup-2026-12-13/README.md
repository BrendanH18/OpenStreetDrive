# From navigation to the first frame

Open [Drive timing](../../render-performance.md#timing-on-the-device) with
`?drive=manual&stats=1`. **Startup** shows the time for this page load. Expand
it to see how much of that time each step took. Save or copy the result before
starting a timed drive, or keep it with the one-minute and ten-minute samples.

| [Phone layout on Low](phone.json) | [Desktop settings on High](desktop.json) |
| --- | --- |
| ![Startup, shader programs and uploaded bytes on a 390 × 844 touch viewport](phone.jpg) | ![Startup breakdown from Settings at 1440 × 900](desktop.jpg) |

Both exports have an empty `runs` array. The controls were ready
before the first render. Although scene precompilation returned successfully,
the first draw added more programs to the cache. The bars cover the elapsed
time through scene and instrument submission. Displaying that frame can take
longer. Buffer call times are part of **Submit scene**.

## Checks

These examples use the [packaged demo](../../../scripts/build_demo.py) with
the timing and Settings changes on `5cea8b9b`, isolating them from changes to
the scenery. Each ran in a fresh Chromium 159.0.8154.6 context with SwiftShader
on Boat at device scale 1. The drive used Kitsilano, seed 1, 16 traffic cars,
manual controls, chase view and a dry afternoon. Only the first animation
frame ran. These software measurements exercise the export and cannot predict
performance on a phone.

The clipboard and downloaded JSON matched at both sizes. Neither contained the
test query marker. At 150% text with wider spacing, every duration fit without
horizontal scrolling at 320 × 568, 390 × 844 and 568 × 320. The narrowest
[layout](phone-scaled-320.jpg) puts each bar below its label.

The [browser check](../../../scripts/browser_driving_view.py) identifies a
manually stepped first frame, saves it, then completes two timed drives with
controlled timestamps. Resizing, cancelling and interrupting another run leave
the startup sample intact. The [counter checks](../../../scripts/test_k3_render_stats.mjs)
cover partial buffer writes, allocations without data and cleanup after a
failed draw.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
