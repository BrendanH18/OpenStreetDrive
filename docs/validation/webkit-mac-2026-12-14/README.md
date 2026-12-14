# Safari drive timing on Apple M5, 14 December 2026

[Graphics overhaul](../../../graphicsoverhaul.md#step-7-verify-the-complete-drive) ·
[Timing a visible drive](../../render-performance.md#timing-a-visible-drive)

The first hardware timings for the overhaul. An agent using computer use drove Safari on
the Mac, following [Timing on the device](../../render-performance.md#timing-on-the-device).
It also read the screen during the samples to keep the car driving, which adds a small,
unmeasured load to the same machine. A physical phone is still needed.

## What this says about the quality targets

The proposed desktop goal is 60 fps on High with a p95 frame interval at or below 20 ms.
This Mac on battery misses it on both settings.

- **Low is no faster than High over a minute** (p95 23 ms against 24 ms, about 56 fps on
  both). The renderer's CPU time was about 5 ms a frame on both. These runs show no clear
  frame-rate gain from Low's shadow and post settings. Both used the same geometry detail,
  and Safari returned no GPU timings, so distant geometry and shadow costs still need
  separate checks.
- **High degrades over ten minutes** (p95 24 → 32 ms, 56 → 46 fps, 57 stalls over 50 ms);
  Low degrades less (p95 27 ms, 52 fps, 45 stalls). Battery power, heat and the different
  sustained routes are not separated by these runs. Repeat the ten-minute High drive on
  mains power before changing any default.
- **The cold starts are dominated by the forwarded connection.** Page and module loading
  took 38.7 s on High and 40.2 s on Low. Without it the first frame followed in about 4.1 s
  and 6.9 s. Low's longer first draw (2.9 s against 0.6 s) needs a second cold sample
  before it is read as a regression.

Keep the quality defaults until the mains-power repeat and a phone run exist.

## Device

MacBook Pro Mac17,2, Apple M5, 16 GB, macOS 27.2.1, built-in Liquid Retina XDR display at 3024 × 1964. About Safari showed Version 27.2 (22625.2.8.11.9). The Mac was on battery with Low Power Mode off for all six measurements. Power settings were unchanged.

Both private windows used Window → Fill. All six exports show a 1512 × 830 CSS pixel viewport, device pixel ratio 2 and a 1512 × 830 drawing buffer at renderer pixel ratio 1. The simulator used Kitsilano, Vancouver, seed 1, 40 traffic cars, chase camera, dry weather, fixed 15:30 and adaptive resolution off. I enabled Keep the screen awake in each window before timing and kept Safari in front.

## Cold startup

The simulator ran at revision `4df9d92` on Boat through the existing localhost port forward. Cold means a new Safari Private window after closing the previous private session. The system shader cache and server cache were uncontrolled. Page and module loading includes the forwarded connection.

| Quality | Page and modules (ms) | Controls ready (ms) | Submit scene (ms) | First frame submitted (ms) |
| --- | ---: | ---: | ---: | ---: |
| High | 38716 | 42213 | 564 | 42855 |
| Low | 40216 | 44082 | 2935 | 47096 |

Both first frames used visible, unpaused animation callbacks. Precompilation completed on both. The desktop control connection dropped during the High load, delaying the export. Startup measures submission of one frame. Frame interval statistics, fps, simulation rate and memory estimates are available only for timed drives.

## Timed drives

| Quality and duration | Elapsed s | Median ms | p95 ms | p99 ms | Worst ms | fps | Stalls > 50 ms | Simulated s per wall s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| High · 1 min | 60 | 17 | 24 | 32 | 104 | 56.13333333333333 | 8 | 0.9991666666657579 |
| High · 10 min | 600.015 | 21 | 32 | 42 | 152 | 45.652192028532625 | 57 | 0.9981972672896323 |
| Low · 1 min | 60.009 | 17 | 23 | 34 | 78 | 55.67498208602043 | 4 | 0.9998500224974212 |
| Low · 10 min | 600.004 | 17 | 27 | 36 | 417 | 52.12631915787228 | 45 | 0.9982711226360522 |

| Quality and duration | Frame intervals | Estimated GPU bytes at start | Estimated GPU bytes at end |
| --- | ---: | ---: | ---: |
| High · 1 min | 3368 | 429730163 | 429294125 |
| High · 10 min | 27392 | 429467235 | 430202762 |
| Low · 1 min | 3341 | 245526141 | 246456797 |
| Low · 10 min | 31276 | 245690715 | 247174050 |

No completed sample had a gap of one second or more. GPU memory is the renderer's estimate and excludes the compositor. Safari returned zero GPU timer samples and no long-task count. The worst observed interval was 417 ms during Low's ten-minute drive.

The JSON exports are cumulative. Each one-minute file includes startup and one completed run. Each ten-minute file repeats that one-minute run and adds the sustained run. The startup notes reflect the contents of the notes field at export. The standalone startup files contain the cold-window notes.

## Autopilot and route

Both `drive=rules` links selected Rules but opened in manual mode at 0 km/h on West 8th Avenue. On High, using the Autopilot switch without a route prompted for a destination. On both settings, choosing **The long way home** (1.2 km) engaged Rules automatically. Low needed no separate switch action. All four timed runs recorded `driver: rules`.

Before timing, the distance to Balsam Street fell from 86 to 48 m on High and from 86 to 62 m on Low. The speed reached 30 km/h on High and 32 km/h on Low before the one-minute runs. Both samples began northbound on Balsam Street approaching West 6th Avenue and ended on Vine Street near the roundabout. High showed a road closure and a detour.

**High interruption.** The desktop control connection dropped again during the first sustained attempt. The car parked on Arbutus Street and the drive report paused the simulation. Drive timing showed “Drive measurement interrupted: simulation paused or not live”. The report showed 1.19 km and 4:27 for the whole drive, including time before timing. The exact arrival time within the interrupted attempt was not observed. I retried once on the same page. On Low, the car parked on Arbutus Street between samples after a reported 1.19 km and 4:18. No Low sample was interrupted.

**Sustained routes.** On both pages I chose the same southwest point on the minimap from Arbutus Street. The app offered a 2.2 km route. Before timing, Rules was moving at 4 km/h on High and 15 km/h on Low. The first checks after starting showed 620 m to the West Broadway turn at 8 km/h on High and 24 km/h on Low. I selected new destinations on the live minimap to keep the automatic arrival report from pausing the simulation. Rules controlled the car throughout. No completed sample ended with the car parked at its destination.

- On High, I selected the Arbutus Street return point on Macdonald Street with 400 m remaining. The new route showed 1,986 m via West 10th Avenue. Near the end, the car was stopped on West 5th Avenue with 1.2 km left. It was moving at 28 km/h when I opened the results.
- On Low, I selected the same return point on Macdonald Street. The new route showed 1.8 km via West Broadway. With 320 m left at the last check on West 2nd Avenue, I extended the destination farther south on Arbutus. The app offered 1.6 km via Yew Street. Near completion the car was moving at 32 km/h on Yew Street with 1.4 km left.

The sustained drives followed different streets and included one live destination change on High and two on Low. Traffic conditions and time spent stopped varied. These are individual live samples.
