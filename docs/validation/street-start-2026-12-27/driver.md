# Seating the driver once

The [driven car](../../../static/js/render/car-geometry.js) now asks the paint worker for its
driver with its body and wheels. The driver wears the same clothes in every car, so the worker
can make the seated figure before the map arrives. The page binds the skeleton and poses it for
the seat, pedals and wheel of each model. If the shape hasn't arrived, the page makes it once.
Previously it made a standing figure too and threw that geometry away.

On Boat with Node 22.23.2, a one-off check compared the first call to
[`addEgoEffects`](../../../static/js/render/ego-effects.js) against `0bcb3013`, changing only the
three renderer files involved. Each version went first once for each of the six models, with a
fresh process each time. The table gives median milliseconds of CPU time on the main thread
and the median of the differences within pairs.

| Shapes available when the car opens | Before | After | Paired change |
| --- | ---: | ---: | ---: |
| Worker finished | 28.6 | 5.0 | −22.9 |
| No worker | 27.8 | 20.2 | −9.2 |

All 24 pairs were faster. The worker case ran the shape handler in a Node worker thread and
transferred the requested buffers before timing the call. This excludes worker time, browser
scheduling and the rest of opening the street.

The driver's six buffers (145,900 bytes), appearance, draw range, skeleton and all 2,923 vertex
positions in world space matched in every pair, checked straight ahead and through three changes
of steering and signal. [The worker test](../../../scripts/test_paint_ahead.mjs) checks that the
car builds one skinned geometry, uses the worker's arrays when available and produces identical
bytes on its own.
