# One wait for the first frame's shader programs

Before drawing the street, Three reads each shader program's log and looks up its uniforms.
[ProgramPrimer.all](../../../static/js/render/precompile.js) does that work in 8 ms slices.
On a browser without `KHR_parallel_shader_compile`, a WebGL fence tells the page when
the GPU has finished linking the programs. Previously each slice put in another fence,
even when the page had sent no new programs or draws.

The first passed fence now covers the next slice if the frame number is unchanged and
every current program was there when the fence was sent. Three can replace a program
without changing the length of the list or its last entry, so this check uses the
programs themselves. A slice that read a program [yields to the page](../../../static/js/slices.js)
without a timer. When nothing was ready, the page waits 4 ms before polling again.
Browsers with the extension still check each program's own link status.

The [batch-list check](../../../scripts/test_batch_lists.mjs) advances a clock by one slice
per program, replaces a middle program, sends a frame and interrupts startup with a manual
draw. It checks which fence has passed at each lookup and that the next frame waits for
its own fence. It also checks a program that reports its link later than its neighbours.

## Measuring the wait

A one-off comparison on a four-core Boat sandbox used headless Chrome 151.0.7922.108
with SwiftShader at 1440 × 900. This browser lacked the parallel compile extension.
Each visit started a fresh browser profile and opened a manual drive with `modules=1`,
seed 1, traffic 40 and time 15:30. Both versions ran against one snapshot of the working tree.
Through the Chrome DevTools Protocol the probe supplied just `precompile.js` from
`0bcb3013` or the edited file, alternating which went first on each map.

The probe counted `fenceSync` calls during the first `all()`. It timed the interval
from the first successful `clientWaitSync` to the end of that call to `all()`.
Subtracting the time inside the programs' `getUniforms()` calls leaves the gaps
between lookups, including timer waits, later fences and the loop itself.

Each row shows medians over three pairs of visits. Times are in milliseconds.
The last column takes the saving within each pair before finding the median.

| Drive | Programs | Fences | After the first signal | Outside lookups | Paired saving outside lookups |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano, High, dry | 111 | 51 → 1 | 984 → 444 | 441 → 13 | 424 |
| Ottawa, Ultra, rain | 127 | 54 → 1 | 1,046 → 518 | 466 → 16 | 450 |
| Victoria, Low, dry | 106 | 47 → 1 | 994 → 483 | 477 → 14 | 460 |

Within each of the nine pairs, the sorted shader program cache keys matched before drawing.
The primer finished every program and the first draw made no `linkProgram` calls
on any visit.

The change comes after the controls are built. Waiting for the first signal alone took
3.9 to 5.5 seconds on this software renderer. Across the whole visit the first frame was
submitted a median 1.17 seconds earlier in Kitsilano and 1.95 seconds earlier in Victoria,
but 0.31 seconds later in Ottawa, measured within pairs. These few visits isolate the
repeated waits better than they predict total startup time. The probe stopped at submission.
It did not measure when the picture appeared, a hardware GPU or a browser with the extension.

## Checking the first draws

The [shader checks](../../../scripts/test_shader_precompile_browser.py) then ran against the
combined changes in Chromium 159 with SwiftShader on Boat. All three dry and five wet cases
passed. Neither of the first two frames in each case, nor any of the seven driver's-seat
views, linked another program. No WebGL error or context loss occurred.

Each of seven mirror sequences drew at most one mirror per frame. All 36 passes with a
triangle limit stayed within it. The largest were 205,901 of 275,000 on Low in rain,
301,432 of 350,000 on Ultra in dry weather and 338,814 of 500,000 on High or Ultra in
wet weather. High at night without multi-draw has no mirror limit in this check. Its six
passes drew between 574,458 and 1,466,468 triangles. This Chromium build also lacked
parallel shader compilation. Repeating both groups after changing the
[building buffers](README.md#building-buffers) gave the same program counts and
the same draws and triangles for all 42 mirror passes.
