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
longer. The estimated time in buffer calls is part of **Submit scene**.

## Chromium checks

These examples use the [packaged demo](../../../scripts/build_demo.py) from
`4c1b968f` with the updated [frame handling](../../../static/js/main.js)
and [timing panel](../../../static/js/ui/drive-timing.js).
Each ran in a fresh Chromium 159.0.8154.6 context with SwiftShader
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

In separate Chromium checks, an exception on the first draw and a lost WebGL
context both left startup timing unavailable. After the exception, a successful
retry still produced no startup record. With the browser clock held still,
the panel reported that it could not time the buffer calls and the export
kept the byte count.

We repeated the immediate export on the packaged demo with all three changes.
In Calgary on Low, the browser test hid multi-draw and prevented the page
from wrapping `bufferSubData`. The app restored `bufferData`, omitted the
upload line and exported `buffers: null`. In Toronto on High in rain,
1,113 buffer calls uploaded 131,792,668 bytes. Both reports had all 13 phases.
Neither page made a request outside the demo or sent a POST.

## Mac WebKit

On an Apple M5 running macOS 27.2.1, [WKWebView](../../../scripts/shot.swift)
build 22625.2.8.11.9 drew the combined changes in `0cfb93a1` using WebGL 2.
These runs used the simulator, 40 traffic cars and the same dry afternoon,
seed and camera as above. All three first frames ran on animation callbacks
with the page visible and the drive active. The Low run used a phone-sized
window on the Mac.

| Elapsed milliseconds | High 1440 × 900 | High repeat | Low touch 390 × 844 |
| --- | ---: | ---: | ---: |
| Page and modules | 31,829 | 44,570 | 33,736 |
| Simulator status | 614 | 612 | 596 |
| Load streets | 634 | 457 | 318 |
| Map and interface | 20 | 15 | 11 |
| Start graphics | 683 | 94 | 82 |
| Build scenery | 1,058 | 1,007 | 998 |
| Vehicles and simulation | 292 | 279 | 284 |
| Prepare shaders | 4,036 | 138 | 134 |
| Finish setup | 480 | 318 | 315 |
| **Controls ready** | **39,646** | **47,490** | **36,474** |
| Wait for first frame | 11 | 11 | 9 |
| Update drive | 14 | 17 | 17 |
| Submit scene | 25,103 | 558 | 2,701 |
| Draw instruments | 10 | 4 | 3 |
| **First frame submitted** | **64,784** | **48,080** | **39,204** |

| First draw | High | High repeat | Low touch |
| --- | ---: | ---: | ---: |
| Precompile completed | No | Yes | Yes |
| Programs before → after | 92 → 181 | 92 → 181 | 92 → 106 |
| Buffer calls | 988 | 988 | 779 |
| Uploaded bytes | 146,565,438 | 146,565,438 | 146,166,890 |
| Allocation without data, bytes | 0 | 0 | 0 |
| Time in buffer calls, ms | 43 | 10 | 13 |

The first High run reached the four-second precompile timeout. Its long
scene submission did not recur. The server ran in Boat with its loopback
port forwarded to the Mac. Module loading dominated the totals, some
captures overlapped, and cache state was uncontrolled. These runs verify
the breakdown and export. Measuring cold startup still needs isolated
runs with the intended delivery path.

The nine setup phases and all thirteen phases added up to their respective
totals. The expanded report fit both widths. We intercepted the download
before saving and verified that the JSON matched the live startup record
with no timed runs. A separate hidden view required a manual step and
labelled both conditions. The [render profiles](../driving-cost-2026-12-13/README.md)
used a separate run with the readout disabled.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
