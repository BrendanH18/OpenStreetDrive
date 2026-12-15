# Faster starts and steadier frames, 14 December 2026

[Graphics overhaul](../../../graphicsoverhaul.md#step-7-verify-the-complete-drive) ·
[Safari timings](../webkit-mac-2026-12-14/README.md)

The first Safari timings spent about 40 s loading the page and its modules. Their first draw linked
89 shader programs that the startup precompile had missed, and their ten-minute drives stalled for
more than 50 ms 45 to 57 times. Low was no faster than High. These three reports take one problem each.

| Problem | Change | Result in Chromium on Boat |
| --- | --- | --- |
| [Module loading](module-loading/README.md) | The local server keeps its connections open, and each page lists the modules it starts with. | At a 100 ms round trip, **Page and modules** fell from 15.7 s to 8.0 s. Nearly all of that is the open connections. |
| [First-frame shaders](shader-precompile/README.md) | The precompile covers every pass, in the weather and light the drive starts in. | The first frame links 4 programs, down from 14 to 105, or none where the browser lacks multi-draw. The completed first frame did not arrive measurably sooner. |
| [Frame spikes](frame-spikes/README.md) | Drive timing records what each slow frame did. Later shaders compile at the start, and traffic batches and culling do less work. | No shader links after the first frame in ten minutes of dry, rain or night driving. A render's script time fell by 37 to 49% where the host held steady. |

## Still open

- **Safari and a phone.** Every figure here comes from software rendering. Repeat the cold start and
  the ten-minute High drive on the Mac on mains power, then on a phone. The Drive timing export now
  names the work in each slow frame, and `scripts/frame_spikes.py rank FILE` ranks it.
- **Garbage collection.** Most of the longest stalls left are full collections during the simulation step.
  Most of that garbage comes from the simulation and the replay recorder.
- **Repeat visits.** The browser still asks the server about 438 of 439 files on every load. Module
  URLs that change with their content would avoid that.

The quality defaults have not changed.
