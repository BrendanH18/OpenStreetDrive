# Frame spikes in long drives, 14 December 2026

[Reading spike records](../../../render-performance.md#reading-spike-records) ·
[Work that interrupted a drive](../../../render-performance.md#work-that-interrupted-a-drive-2026-12-14) ·
[Shader precompile](../shader-precompile/README.md) ·
[Safari timings](../../webkit-mac-2026-12-14/README.md)

On Safari, High's p95 frame interval rose from 24 to 32 ms over ten minutes, with 57 stalls over 50
ms. This report ranks what interrupts the same kind of drive, using Chromium with software
rendering, where each frame's work can be counted and the drive repeated.

- **Fixed:** shaders that linked in mid-drive, traffic batches rebuilt as cars came and went, and
  several megabytes of garbage a frame from culling. The script time of a render fell by 37 to 49%
  in the three legs whose host held steady.
- **Not fixed:** the longest stalls, over 300 ms here. Most are full garbage collections during the
  simulation step, and the garbage now comes mostly from the simulation and the replay recorder.
- **Not tested:** Safari or any graphics card. The counts should carry over to a device. The
  milliseconds do not, so whether the Safari stalls shrink needs a repeat on the Mac.

## Before and after

Each figure is `45d0f80f` → `fb5a9bee` (the [shader precompile](../shader-precompile/README.md)) →
`ea741a70` (this work). The first step is the precompile's effect and the second is this work's. Dry,
rain and night are ten simulated minutes, 7,200 frames. Dusk is five, with the clock at a minute a
second from 15:30.

| | Dry | Rain | Night | Dusk |
| --- | ---: | ---: | ---: | ---: |
| Shader programs linked after the first frame | 16 → 8 → 0 | 26 → 8 → 0 | 24 → 9 → 0 | 100 → 92 → 4 |
| Frames that linked one | 11 → 5 → 0 | 13 → 5 → 0 | 11 → 5 → 0 | 21 → 15 → 1 |
| Geometries added to traffic batches | 576 → 576 → 61 | 227 → 227 → 59 | 630 → 630 → 76 | 259 → 259 → 67 |
| Scene objects added | 3,624 → 3,624 → 3,542 | 2,936 → 2,936 → 2,902 | 2,429 → 2,429 → 2,221 | 2,513 → 2,513 → 2,464 |
| GPU textures created | 338 → 338 → 174 | 190 → 190 → 122 | 615 → 615 → 199 | 277 → 277 → 179 |
| Frames sending 1 MiB or more | 3 → 3 → 2 | 22 → 22 → 17 | 4 → 4 → 4 | 2 → 2 → 2 |
| Render script, median ms | 31.8 → 32.2 → 14.1 | 22.2 → 24.7 → 11.4 | 15.5 → 16.6 → 9.0 | 12.7 → 15.9 → 8.0 |
| Simulation script, median ms | 61.0 → 56.3 → 48.1 | 20.6 → 21.7 → 21.1 | 20.1 → 20.0 → 22.1 | 19.6 → 22.2 → 21.4 |
| Frame, median ms | 97.0 → 92.1 → 64.7 | 44.2 → 47.9 → 33.7 | 37.2 → 38.1 → 32.6 | 34.1 → 39.8 → 31.0 |
| Frame, p95 ms | 149.6 → 142.4 → 104.3 | 64.7 → 68.7 → 52.7 | 58.6 → 57.4 → 52.8 | 55.2 → 61.3 → 50.3 |
| Frame, p99 ms | 183.7 → 179.0 → 131.5 | 77.4 → 82.2 → 64.1 | 73.5 → 70.3 → 65.0 | 76.2 → 75.5 → 65.1 |
| Frames over 60 ms | 7,142 → 7,146 → 4,534 | 690 → 1,138 → 108 | 311 → 261 → 120 | 93 → 208 → 51 |
| Frames over 100 ms | 3,230 → 2,723 → 493 | 22 → 22 → 14 | 18 → 23 → 17 | 11 → 11 → 8 |
| Frames over 300 ms | 17 → 20 → 13 | 7 → 8 → 6 | 3 → 4 → 8 | 2 → 2 → 1 |

All three revisions ended each leg at the same position, speed and time. The simulation is the same
code in all three, so its row shows how steady the host was. Dry's host was slow and sped up during
the leg, so dry's times overstate the gain: allow for it and the render fell by about 44%, not 56%.
Each leg's three drives ran back to back in one sandbox, and the legs ran on different hosts:
compare within a column only. The counts do not depend on the host. The saved JSON has twice the
batch geometries shown here: its counter saw each one twice, which is now fixed.

## Causes, ranked

Ranked by the time they cost a drive at `45d0f80f`.

1. **Full garbage collections (not fixed).** Most of the frames over 300 ms: 20 of 29 at
   `45d0f80f` and 23 of 28 with this work. Most of the others were long script with no cause the
   counters could name. The collections come about every 50 simulated seconds, stop the simulation
   step for 0.3 to 0.6 s and free hundreds of megabytes. Their number varies between runs of the same code: `45d0f80f` had 4, 8 and 9 frames
   over 200 ms in three night drives, and two of this work had 7 and 9. No change can be shown
   either way.
2. **Culling garbage (fixed).** Three's `BatchedMesh` culling left 5.5 MB a frame, the largest
   single allocator in the [heap profile](heap/dry-2a0b880f.json): 8.0 of 46.5 GB in two simulated
   minutes. The [profile after](heap/dry-d4227db9.json) has 38.7 GB, with culling down to 0.09 MB a
   frame. This is most of the fall in the render row.
3. **Replay checkpoints (not fixed).** Every half second the recorder copies the drive's state. That
   frame's simulation script takes about 35 ms against 20 ms for its neighbours.
4. **The headlamps at dusk (mostly fixed).** One frame linked 66 programs, because each lit
   material's program counts the scene's lights: 1,099 ms, then 799 ms with the precompile, now 254
   ms with four programs. It needs a running clock, which is off by default, so it does not explain
   the Safari stalls at a fixed 15:30.
5. **Traffic batches rebuilt (fixed).** A car with a body style a batch lacked rebuilt it. At night
   each car that raised its high beams also brought a batch of its own, in about 150 frames.
6. **Shaders linked in mid-drive (fixed).** In the dry drive at 15:30, the Safari runs' conditions,
   16 programs in 11 frames. They belonged to road works, road and lane closures, the wheel blur,
   skid marks, ships' lights and the buses' signs. The precompile covers what the scene already
   holds, and this work adds what arrives later.
7. **Actors built as they arrive (not fixed).** Cars, people and emergency vehicles, about the same
   number of objects as before. A few frames a leg are slow with no other cause.

Frames that sent 1 MiB or more were rarely slow. In rain at `45d0f80f` 4 of the 22 were, and 3 of
those also linked a shader.

## The changes

- [`precompile.js`](../../../../static/js/render/precompile.js) compiles a hidden group of samples
  with the scene, one for each material that can first appear in mid-drive. Features supply theirs
  through [`warm`](../../../feature-interface.md). The samples are never drawn. With a running clock
  it also compiles for the headlamps' other state.
- [`batching.js`](../../../../static/js/render/batching.js) culls instances from typed arrays. The
  draws and their order match Three's, which a unit test checks on random scenes.
- [`traffic-cars.js`](../../../../static/js/render/traffic-cars.js) adds a new shape to a batch in
  place, keeps an idle batch for 1,800 frames rather than 120, and high beams share one material.
- A bicycle lamp's pool of light on the road no longer casts a shadow.

Nothing in the simulation changed. The graphics drives, the model recording and the matching end
states above agree.

**The picture.** At 12 moments (0, 6, 18 and 40 s into the night, dry and rain drives, 960 × 540,
real draws) this work matched `fb5a9bee` in every pixel 8 times and differed in at most 27 of
518,400 pixels otherwise. Two runs of `fb5a9bee` differed from each other in up to 178. The only
draws missing are the shadows of the bicycle lamps' pools, which showed at none of these moments. The
count for each moment was not saved with this report.

## Limits

- Software WebGL with the draw calls skipped. A graphics card's own pauses, such as creating a
  pipeline the first time a program draws, cannot show up here.
- The harness draws 12 frames a simulated second, each with five simulation steps. A 60 Hz display
  draws five times as many, so there the render garbage matters more than this table suggests. It also
  releases an idle traffic batch after 30 s instead of 150 s, because that limit counts frames. Ten
  minutes at 60 frames a second gave the same result: no shader linked after the first frame, and 60
  geometries joined batches in the [dry drive](final-60hz/dry.json) and 80 in the
  [night drive](final-60hz/night.json), against 61 and 76. Both ran `8e08f94e` with `--fps 60`.
- A drive with the running clock compiles about twice the programs at startup (241 against 118 in
  the dusk leg). `KHR_parallel_shader_compile` is missing here, so its cost on a device is
  unmeasured.
- Changing the weather or time in photo mode, or loading a replay with other weather, can still link
  programs in the frame that shows it. These are not part of a sustained drive.
- The [earlier pairs](earlier-pairs/dry-2a0b880f.json) compare `45d0f80f`'s rendering with this work
  before the precompile was merged (`d4227db9`). They predate a fix to the harness: a reroute
  answered over the network could land some frames later on a slow host, after which the drive took
  other streets. Both halves of each pair did end in the same state.

## Reproduce

Chromium 159.0.8154.6 from Playwright 1.65.3 with SwiftShader on Boat, Kitsilano, seed 1, 40 cars,
the Rules driver, High, 480 × 270. `45d0f80f` and `fb5a9bee` have no frame counters, so both were
measured with the counters of `2a0b880f` added and no other change. With the server running:

```sh
uv run --locked --with playwright==1.65.3 python scripts/frame_spikes.py drive --leg dry --minutes 10 --out OUT
uv run --locked python scripts/frame_spikes.py compare BEFORE/dry.json OUT/dry.json
```

`--leg` also takes `rain`, `night` and `dusk`, and `--heap-profile` samples where a drive allocates.
To rank the stalls in a Drive timing export from a device, use `frame_spikes.py rank FILE`. The
summaries are in [`base`](base/dry.json), [`precompile`](precompile/dry.json) and
[`final`](final/dry.json).

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
