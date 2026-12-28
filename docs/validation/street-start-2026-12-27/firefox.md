# Opening two streets in Firefox

Firefox 159 on Boat opened both streets with the joined script. The windscreen
wipers swept across the rain in Kitsilano. In Montréal the school speed limit
and the first trees remained clear over the street. In both drives the car
sped up with the up arrow and slowed down with the down arrow.

| Low in Kitsilano, rain, hood view | High in Montréal, dry, chase view |
| --- | --- |
| ![Rain across the windshield with both blades part way through a sweep](firefox-kitsilano.jpg) | ![A blue car passing storefronts and trees in the afternoon light](firefox-montreal.jpg) |
| 0 → 6 → 3 km/h | 0 → 5 → 3 km/h |
| 98 programs linked | 102 programs linked |

The yard worker sent the parking entrances, front yards and back yards in order,
then stopped. It received 1,702 property outlines on the Kitsilano drive. The
compact map credit includes Vancouver there and only OpenStreetMap in Montréal.
There were no page, HTTP, simulation or WebGL errors or lost contexts. With the
WebGL warning limit raised for a repeat, Firefox reported 36 warnings about lazy
initialisation of cube maps and one about platform differences in depth filtering
in each drive. The pictures above use the default warning limit.

## Repeating the check

The server ran on loopback using [the screenshot helper](../../../scripts/screen_shots.py).
Playwright 1.65.3 started headless Firefox build 1572 with its normal preferences
and `LIBGL_ALWAYS_SOFTWARE=1`. On this host WebGL 2 reported “llvmpipe, or similar”
and neither multi-draw nor parallel shader compilation was available. Both the
viewport and the drawing buffer measured 960 × 600 at device pixel ratio 1.

Start a fresh page for each drive.

* `/?map=kitsilano&drive=manual&seed=1&traffic=0&quality=low&weather=rain&time=afternoon`
* `/?map=montreal&drive=manual&seed=1&traffic=0&quality=high&weather=dry&time=afternoon`

Wait for `window.__jev.advance` and for the HUD and view to accept input. Select
the camera with `__jev.view.setCamera("hood")` or `__jev.view.setCamera("chase")`,
set `__jev.view.snapCamera = true` and advance by zero seconds to draw the view.
Hold the up arrow for `__jev.advance(0.65, 1)`, release it and capture the frame.
Hold the down arrow for `__jev.advance(0.48, 1)` and release it. The normal animation
loop still runs, so the exact position and displayed speed can vary. This exercise
checks the controls and picture. It doesn't measure a frame rate or test Safari's
compositing of the wipers.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
Contains information licensed under the [Open Government Licence – Vancouver](https://opendata.vancouver.ca/pages/licence/).
