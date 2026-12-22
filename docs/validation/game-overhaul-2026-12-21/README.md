# The game-wide overhaul, 21 December 2026

Every screen, street and sound was rebuilt in one branch, in twenty pieces of work that started from `ab83993d`. This page
says what was measured, how, and what was not. Unless a line says otherwise, pictures and times come from headless Chromium
with software rendering on Boat, so compare the ratios and not the milliseconds.

**Summary.** Drives, scores, recordings and published results are the same. A frame takes the page 5 to 17% less
work, frames over 100 ms are about half as common, and the longest freeze while a street's shaders compile is about an eighth of
what it was. People at an unlit curb stand out about twice as much at night in clear air, and the ground at dusk is no longer black.

**Not measured:** a real graphics card, a phone, Safari and Firefox. Nobody has listened to the new sound on speakers or
headphones yet.

| Before | After |
|---|---|
| ![The title screen, before](menu-home.before.jpg) | ![The title screen, after](menu-home.after.jpg) |
| ![Toronto at 19:30, before](drive-dusk.before.jpg) | ![Toronto at 19:30, after](drive-dusk.after.jpg) |
| ![Ottawa in snow, before](drive-snow.before.jpg) | ![Ottawa in snow, after](drive-snow.after.jpg) |
| ![The garage, before](settings-garage.before.jpg) | ![The garage, after](settings-garage.after.jpg) |
| ![Explore, before](menu-explore.before.jpg) | ![Explore, after](menu-explore.after.jpg) |
| ![The report after a failed drive, before](progress-report-failed.before.jpg) | ![The report after a failed drive, after](progress-report-failed.after.jpg) |

From top to bottom: the title screen, Toronto at 19:30, Ottawa in snow, the garage, Explore and the report after a failed
drive. `scripts/screen_shots.py --base ab83993d` takes them, from the same start on both sides.

## Menus and progress

- The Drive Lab title screen opens as fast as the old menu (0.30 to 0.46 s).
- After a drive that failed, the report is 1,028 px tall instead of 2,516, and the button to drive again is 563 px from its
  top instead of 2,465, which was off the screen. It takes 5.4 ms to build instead of 2.5.
- Progress saved before the overhaul counts towards the licence and the stars.

## Maps, photos and replays

Explore opens in 164 ms the first time (194 before) and in 41 to 48 ms after that. The catalogue of the 12 maps grew from
350 to 370 KB, for the parks and water. The speed of photo mode's lens on a real graphics card was not measured.

## The driving display

| On 1440 × 900 | Before | After |
|---|---|---|
| Road left clear, free drive | 84.0% | 85.2% |
| Road left clear, on a route | 82.4% | 84.3% |
| Road left clear, Insights open | 76.0% | 75.5% |

Insights covers slightly more than it did. The limit is 75%.

## Phones and tablets

`scripts/phone_layout.py` opens every screen at 390 × 844, 844 × 390, 360 × 640 and 820 × 1180 and looks for small buttons,
sideways scrolling, overlaps and cut text. It found 504 problems over 108 layouts before, and none over 176 now, nor with text
at 150% and 200%.

| Road left clear | 390 × 844 | 844 × 390 | 360 × 640 | 820 × 1180 |
|---|---|---|---|---|
| Driving | 69.3 → 76.7% | 69.2 → 70.2% | 54.2 → 65.8% | 88.4 → 89.3% |
| On a road test | 59.8 → 67.1% | 63.7 → 64.6% | 43.8 → 56.7% | 86.1 → 85.6% |
| Menu open | 32.0 → 36.8% | 38.3 → 32.2% | 19.1 → 13.6% | 75.1 → 66.8% |
| Map open | 21.4 → 28.8% | 44.3 → 21.7% | 17.7 → 9.1% | 58.6 → 54.5% |

The open menu and map cover more of the road than they did at three of the four sizes, so a drive by hand waits while they
are open. The layouts and gestures were checked in Chromium's touch emulation, not on a phone.

## Cameras

The chase view shows the car larger (0.25 to 0.28 of the picture's height in a turn, 0.18 to 0.24 before) and keeps it steadier
up and down the picture. The first frame, the chase view and the hood view draw as much as they did. The driver's seat draws
263 times a frame on High (324 at most) and 231 on Low (305 at most), of which about 45 on High are its mirrors: one mirror is
drawn at a time, every second frame on High and every third on Low.

A mirror pass draws at most 0.31 million triangles by day and 0.35 million at night or in snow on High (0.23 and 0.25 on Low).
Mirrors reach 240 m, with haze over the cut, and leave out leaves, puddles and other clutter. A browser without
`WEBGL_multi_draw` still draws up to 1.5 million at night.

## Settings and the garage

The garage draws with the street's renderer, so it opens no second WebGL context, and it does nothing while it is closed.
A drive's draws are the same with it. How long it takes to open on a real graphics card was not measured.

## Results, arena and benchmark

The results page is ready in 725 ms instead of 1,026, and its layout shifts by 0.04 instead of 0.475 while it loads.
The arena's largest paint comes at 396 ms (372 before), and its layout shifts by 0.02 instead of 0.21.

## Sound

Every sound is made in the browser: there are no recordings to download. A mixed drive measured -24.7 LUFS by day
(-20.9 before) and -16.6 in a hard drive with sirens (-19.0 before), and none of 16 drives clipped. The audio thread takes
27 ms of each second, up from 13, which is 2.5% of one core.

## The street

- **Dusk and night.** On Toronto's dry 19:30 start, 54.8% of the ground was nearly black. Now none is. At 23:00 in rain it
  fell from 75.2% to 2.8%.
- **People at night.** The table gives the median difference in lightness (CIE L\*) between a person at an unlit spot and what
  is behind them, from the hood camera on High.

  | | Right curb | Left curb | In the lane |
  |---|---|---|---|
  | Clear, 45 m | 9.3 → 23.5 | 10.1 → 18.5 | 6.3 → 22.9 |
  | Rain, 45 m | 11.5 → 17.8 | 9.6 → 17.4 | 5.9 → 18.0 |
  | Fog, 28 m | 10.6 → 15.3 | 11.5 → 14.6 | 13.4 → 17.4 |

- **People in snow by day.** On Low at 40 m, the difference is 22.1 at the right curb (22.4 before).
- **People by day.** In rain and fog at 35 to 55 m, people stand out from what is behind them as well as they did or better at
  31 of 36 spots measured. Four on High in fog are 0.1 to 0.2 lower, and one on Low in rain, in front of a dark hedge, 0.8.
- **Lamps.** Signals and brake lamps keep their colour in fog. On Low by day, a red signal at 70 m scores 422 for contrast to
  someone with protanopia (196 before) and 469 with deuteranopia (199 before), and a car's brake lamps can be seen at 70 m, where
  they could not. Oncoming headlamps at 25 m at night score 1,171 on Low (408 before) and 1,342 on High (2,353 before), so on
  High they are plain to see but weaker than they were. Judged by lightness alone, amber and green on Low are about 15% weaker
  in fog at 45 m than they were.
- **Large vehicles.** Eight of them together (buses, trucks, plows, emergency vehicles) draw about 29,750 triangles, up from
  18,796, in 197 draws, down from 384. Beyond close range each is drawn plainer.
- **What Low draws.** Over 24 views, the median is 813,278 triangles (874,572 before) and the most 1,255,146 (1,426,197 before).
  No view draws over 3.2% more than it did. Low uses 7 MB more graphics memory.

## Speed

### Drawing a frame

`scripts/frame_costs.py` drove `ab83993d` and the finished branch from the same seed for a minute each, two drives at a time.
Each cell is before → after.

| Street | Script a frame, median | Draw calls | Triangles |
|---|---|---|---|
| Kitsilano, High, dry | 9.5 → 9.1 ms (0.95×) | 364 → 298 | 1.71 → 1.75 million |
| Kitsilano, Low, dry | 9.5 → 8.4 ms (0.92×) | 348 → 279 | 0.91 → 0.81 million |
| Kitsilano, High, rain | 12.8 → 11.7 ms (0.91×) | 492 → 436 | 2.46 → 2.51 million |
| Toronto, High, 23:00 | 10.9 → 8.9 ms (0.83×) | 202 → 179 | 0.67 → 0.67 million |
| Ottawa, High, snow | 11.3 → 9.8 ms (0.87×) | 373 → 326 | 2.14 → 2.17 million |
| Montréal, Low, dry | 9.0 → 8.2 ms (0.92×) | 236 → 196 | 0.58 → 0.51 million |

A frame also makes 30 to 36% less garbage and 22 to 33% fewer WebGL calls. [The work on drawing a frame](../../render-performance.md)
cut its script by about a fifth when it was measured alone. The new cars, people, trees and houses use some of that.

`scripts/frame_spikes.py` drove Kitsilano on High for ten minutes, six drives at a time, without its first 24 frames:

| | Dry | Rain | Into dusk |
|---|---|---|---|
| Whole frame, median | 41 → 36 ms | 48 → 44 ms | 44 → 39 ms |
| Whole frame, slowest 1% | 92 → 79 ms | 99 → 89 ms | 97 → 84 ms |
| Frames over 100 ms | 46 → 29 | 73 → 32 | 60 → 22 |
| Frames over 200 ms | 6 → 9 | 2 → 4 | 7 → 5 |
| Longest call to the renderer | 93 → 223 ms | 94 → 130 ms | 551 → 182 ms |

Frames over 100 ms are about half as common. The few over 200 ms are not rarer. Most of them fall in the same two stretches of
the clock in several drives at once, which points to the shared sandbox and not to the page. Five or six frames a drive are
slow because 28 to 30 shaders are compiled in the background during its first half minute.

### Simulating a drive

A city step takes 0.78 ms instead of 1.41 on Kitsilano and 0.84 instead of 1.53 in Toronto. A step in which the driver decides
takes 2.40 ms instead of 3.64. [Measurements](../sim-speed-2026-12-21/README.md).

### Opening a street

`scripts/startup_times.py --until linked` on the finished branch, Kitsilano, dry, medians of five alternating visits a side, on
16-core sandboxes that compile shaders on the processor. Each cell is `ab83993d` → now.

| From the click | Controls work | Every shader ready | Longest freeze until then |
|---|---|---|---|
| High, first visit | 2.9 → 3.0 s | 5.7 → 4.8 s | 2.8 → 0.4 s |
| High, return visit | 4.7 → 4.3 s | 9.3 → 7.2 s | 4.5 → 0.5 s |
| Low, first visit | 4.7 → 5.0 s | 10.2 → 8.2 s | 5.5 → 0.6 s |
| High, title screen | 2.9 → 3.1 s | 5.5 → 4.4 s | 2.5 → 0.3 s |

Compare the columns and not the rows: Low and the return visit ran on a different, slower machine. The controls do not work
sooner on a first visit. On Low and behind the title screen they work 0.2 to 0.5 s later in paired visits, because the shader
compiler shares the processor with the page.

The first picture comes much later here, because the processor draws it too. `--until picture --watch 20` follows the page to
that picture and 20 s past it. Medians of three visits a side, first visits, on machines with 4 cores (as CI has) and 16:

| From the click | Controls work | First picture | Longest freeze before its drawing is sent | Longest freeze after |
|---|---|---|---|---|
| High, 16 cores | 4.4 → 4.5 s | 27.3 → 19.0 s | 17.5 → 0.6 s | 0.1 → 0.1 s |
| High, 4 cores | 3.8 → 5.7 s | 19.8 → 21.4 s | 6.8 → 0.5 s | 0.1 → 0.2 s |
| Low, 4 cores | 4.9 → 6.4 s | 21.0 → 21.6 s | 7.2 → 0.6 s | 0.1 → 0.2 s |

With 4 cores and no graphics card, the controls work about 1.6 s later in paired visits and the first picture comes 0.6 to
1.6 s later. The visits to `ab83993d` on 16 cores vary a lot: three earlier ones had a median of 17.4 s to the picture and 4.5 s
for the freeze. A graphics card draws that picture far faster. How much of this a slow phone would show was not measured.

A first visit downloads 0.3 MB more. The first change from dry to snow takes 151 ms instead of 266.

Memory on the same street, medians of two visits:

| | Low | High |
|---|---|---|
| JavaScript memory held after a one-minute drive | 395 → 306 MB | 395 → 393 MB |
| Most JavaScript memory while the street opens | 632 → 647 MB | 805 → 757 MB |
| Most memory the page's process used | 913 → 1,011 MB | 913 → 1,039 MB |

The two peaks vary by up to 250 MB from one visit to the next. The process's peak is about 100 MB higher, because more is
made ahead of time.

## The same drives

One hundred drives were run on `ab83993d` and on the merged branch and compared in every field: the arena's 62 challenges and
road tests, twelve Kitsilano benchmark routes with a bare street and twelve with the full city, six in snow, four in Edmonton
in rain and four in Winnipeg in fog. All were identical. So were the 24 routes of the committed baselines, the recorded
West 8th drive and the committed model recording. The hundred were run again with everything but the last merge, which changes
only how large vehicles are drawn, and were identical again.

## What was checked

On the finished branch, on Boat:

- the browser suites: pages, interface, practice goals, parking, static demo, shader
  precompile, accessibility, driver tiles, arena and benchmark results;
- 73 Node checks picked for what changed last, and the full ten-minute device check;
- the import graph, repository rules, documentation links, Ruff and Biome.

Each piece of work ran the Node and Python checks its files reach before it was merged. CI runs the full suite.
