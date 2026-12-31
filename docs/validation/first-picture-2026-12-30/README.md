# From the controls to the first picture, 30 December 2026

On Low in rain, which is what a phone gets, the controls work after about 3 s and the first frame
is sent about 4 s later. Most of that wait is the shader compiler. Three writes out one copy of the
whole of the lighting for every street lamp and headlamp, in every program they light. The lamps and
the headlamps are now each [lit in a loop](../../../static/js/render/scene.js) (`LIGHT_LOOPS`), so
there is one copy for each kind. The pictures are the same.

Median milliseconds from navigation on Boat, in headless Chromium with software WebGL, against
`76206f4e`. The two versions took turns, with a new browser profile for each visit. The changes are
medians within pairs.

| Drive | Measure | Before | After | Paired change | Sooner |
| --- | --- | ---: | ---: | ---: | ---: |
| Kitsilano Low, rain | First frame sent | 7,230 | 6,187 | −1,003 | 10/10 |
| | Loading page begins to leave | 16,439 | 15,330 | −1,206 | 9/10 |
| | Controls | 3,231 | 3,136 | −58 | 13/20 |
| Victoria Low, dry | First frame sent | 5,978 | 5,296 | −582 | 10/10 |
| | Loading page begins to leave | 13,781 | 13,985 | −473 | 6/10 |
| | Controls | 2,996 | 2,867 | −47 | 14/20 |
| Kitsilano High, dry | First frame sent | 5,623 | 5,648 | −20 | 6/10 |
| | First frame sent, second run | 5,625 | 5,133 | −226 | 8/10 |
| | Loading page begins to leave | 17,209 | 17,396 | +28 | 5/10 |
| | Loading page, second run | 16,894 | 16,977 | −835 | 8/10 |
| | Controls | 2,976 | 3,018 | +28 | 9/20 |

The controls rows come from separate visits that stopped there, 20 pairs each. The gain is clear on
Low. High in dry weather is no worse, and its controls did not change. In rain there are two
headlamps to loop over as well as six street lamps.
The [individual visits](startup.json) keep each pair at the same place in both lists. One more
Victoria run was stopped after five pairs and left out, because its machine slowed from 6 s to
25 s a visit. Five pairs of Kitsilano Low in rain on another busy machine are left out too.
There the first frame came 2,050 ms sooner.

## Where the time went

One visit to Kitsilano on Low in rain at `76206f4e`, with probes on the page and the graphics
process. Its machine was slower than the ones in the table above.

| From | To | Time | What it is |
| --- | --- | ---: | --- |
| Controls | Every program linked | 5.6 s | The compiler. The page waits. |
| Programs linked | First frame begins | 0.9 s | Three asks each program for its log and its inputs, and waits for each answer |
| First frame begins | First frame sent | 0.4 s | The page's own work, half of it sending 67 MB of pictures and 172 MB of shapes |
| First frame sent | Loading page leaves | 13 s | The processor drawing the picture |

- **The first row is real work on any device**, though how long it takes is not. There are 104
  programs. Chromium compiled them on six or seven cores at once, for about 40 s of processor time.
  A quarter of that translates the shaders, which every device does in some form. The rest makes
  machine code for the processor, where a phone's driver makes it for its graphics chip.
- **The last row is the software renderer.** Drawing the same frame again, with everything sent and
  compiled, took even longer. The condition the loading page waits for is not what holds it.
- **What was in the programs.** 74 of the 104 are lit. 36 of those had six copies of the lighting for
  the street lamps' real lights, and all 74 had two for the headlamps in rain. By day the six
  lamps add nothing.
- **The page's thread was idle** for most of the wait, so work moved off it before the controls
  cannot shorten it.

## The step back on 27 December

The [street build](../street-start-2026-12-27/README.md) measured Kitsilano's first frame 58 ms later
than `0bcb3013` in seven pairs. In 20 more pairs `76206f4e` was 27 ms later (10 of 20 sooner). Single
pairs differed by a second or more either way, so neither figure shows a change. There was no cause
to fix.

## Nothing else changed

- **Pictures in Chromium.** `scripts/same_pixels.py` against `76206f4e`: 24 of 24 moments are the
  same to the pixel. Three each of Kitsilano Low in rain by day and at night, Kitsilano High in rain
  at night and dry by day, Victoria Low dry at night and Ottawa High in snow at night, and without
  multi-draw of Kitsilano Low in rain at night and Victoria High dry by day.
- **Firefox and WebKit.** The canvas after one second of the drive on Low in rain, by day and at
  night, is the same to the pixel in both, with no WebGL error and no failed program. As a check on
  the test, `76206f4e` opened twice was the same as well.
- **The garage.** Its turntable shares the changed lighting. `scripts/screen_shots.py` saved the same file before and
  after.
- **Programs.** As many as before in each case (104, 106 and 111). The first two frames, and the first look
  from the driver's seat, link none of their own in either group of
  `scripts/test_shader_precompile_browser.py`.
- **Memory.** `scripts/page_memory.py`, five pairs. The renderer's median peak fell by 19 MB on
  Low in rain and 29 MB on High in dry weather, both inside the spread of single visits. What the page
  holds after the drive is the same to 1 MB ([figures](memory.json)).
- **Shapes and the scene.** Nothing that builds them was touched, so they were not hashed again.

## Tried and left out

All on Kitsilano Low in rain, in pairs against `76206f4e` unless it says otherwise, with the page's
draws going nowhere ([times](tried.json)).

| Tried | Controls | First frame sent | Why not |
| --- | ---: | ---: | --- |
| Building what asks for many programs before the houses | +5 (5/12 sooner) | −214 (7/12) | Measured on top of the loops. The first ten programs are asked for 941 ms sooner, but the houses then take longer beside the busy compiler |
| Starting WebGL while the page waits for the map's status | +148 (8/16) | +252 (7/16) | The scene's setup is 240 ms shorter and the status is read as much later |
| Lettering the street signs after the controls | +791 (4/16) | +2,358 (4/16) | 29 ms of work. These times are the machines' noise and show no gain |
| Not asking Three for shader errors | +198 (7/16) | +270 (6/16) | The wait moves to the next question, and a broken shader would say nothing |
| Leaving programs for what is out of view until after the first frame | +37 (9/20) | −441 (12/20) | See below |
| Sending the pictures while the shaders compile | | | Three's questions to the programs then wait for the pictures: 0.9 s longer from linked to sent |

- **Sign lettering in the paint worker.** With only 29 ms to win, a second way to draw the letters
  and a fallback for browsers without `OffscreenCanvas` fonts are not worth having.
- **Programs for what is out of view.** The first frame does not use 21 of the 104 programs. Four light
  the sky's reflections and are done by then, five are small shadow programs, and 12 draw things the
  camera does not face yet. The trial left nine out, and the first frame then linked two it needed after
  all. Looking back in the first second would stop the drive for the rest, which the
  [shader rules](../../render-performance.md#less-work-before-the-controls-answer-2026-12-23) are
  there to prevent.
- **Merging programs that differ by one setting.** No two have the same source. Merging them means
  changing materials, with a risk to the look.
- **Skipping objects in no layer** when compiling. The programs are needed by other objects, so the
  number stays at 104.
- **The night lights' own two loops** use different normals and fade in different ways, so they were
  left as they are.

## WebKit

WebKit on Boat has `KHR_parallel_shader_compile`, as phones do. There the page asks whether the
programs are ready before the controls, so their time counts towards the controls. In 28
pairs the loops changed neither: controls +46 ms (13 of 28 sooner), first frame +34 ms (12 of 28).
Its shaders go through Mesa, which writes short loops out again itself. The build order and the
programs out of view made no difference there either.

## Measuring on Boat

Sandboxes on a busy machine lose processor time to its other guests. On some, 15–70% was taken
while they worked, and pairs a few seconds apart differed by up to several seconds. The table at the top comes from two
sandboxes that lost under 6%. Check before timing anything: keep every core busy for five
seconds and read the eighth number on the `cpu` line of `/proc/stat` (steal) before and after. Several sandboxes
started at once can land on one machine and slow each other.

## What only a device can settle

- How long the wait is on a phone, and how much of it the loops take away. The saving depends on
  the driver's compiler. One that writes the loops out again saves only what comes before that.
- Whether a loop draws faster or slower at night. By day each pixel now passes over the lamps.
- Whether the new build order helps where the compiler has cores to itself.
