# Streets across the 12 neighbourhoods

[Return to the West 8th review](../README.md) · [Map index](../../../maps.md) · [Building buffers](../README.md#building-buffers)

Each row links to two on-lane views and the record needed to find them again.
The first street has the residential classification in the map pack. The second
shows a difficult part of the neighbourhood, including the edge of the building
survey, a divided road, a bridge, a park or a dense group of facades.

The [residential sheet](street-grid.jpg) and [second views](feature-grid.jpg)
follow the same sequence from left to right. The rows show Calgary, Edmonton
and Halifax, then Kitsilano, Montréal and Mount Pleasant, then Ottawa, Québec
City and Saskatoon, then Toronto, Victoria and Winnipeg. Every camera position
and orientation matched the earlier samples. No WebGL or page errors appeared.

| Map and pose data | Residential | Second view | Larger of the two memory estimates |
| --- | --- | --- | ---: |
| [Kitsilano](kitsilano.json) | [West 13th Avenue](kitsilano-street.jpg) | [West Broadway at the map boundary](kitsilano-feature.jpg) | 389.8 MiB |
| [Mount Pleasant](mount_pleasant.json) | [West 14th Avenue](mount_pleasant-street.jpg) | [Park edge on West 7th Avenue](mount_pleasant-feature.jpg) | 386.2 MiB |
| [Victoria](victoria.json) | [Green Street](victoria-street.jpg) | [Johnson Street bridge](victoria-feature.jpg) | 358.4 MiB |
| [Toronto](toronto.json) | [Lippincott Street](toronto-street.jpg) | [Spadina Avenue](toronto-feature.jpg) | 369.1 MiB |
| [Montréal](montreal.json) | [Avenue Henri-Julien](montreal-street.jpg) | [Boulevard Saint-Laurent](montreal-feature.jpg) | 357.2 MiB |
| [Calgary](calgary.json) | [5A Street SW](calgary-street.jpg) | [11 Avenue SW](calgary-feature.jpg) | 404.0 MiB |
| [Ottawa](ottawa.json) | [Bay Street](ottawa-street.jpg) | [Slater Street](ottawa-feature.jpg) | 507.7 MiB |
| [Québec City](quebec_city.json) | [Rue de la Tourelle](quebec_city-street.jpg) | [Boulevard Charest Est](quebec_city-feature.jpg) | 378.3 MiB |
| [Halifax](halifax.json) | [Maynard Street](halifax-street.jpg) | [Lower Water Street](halifax-feature.jpg) | 390.9 MiB |
| [Winnipeg](winnipeg.json) | [Harriet Street](winnipeg-street.jpg) | [Main Street](winnipeg-feature.jpg) | 395.5 MiB |
| [Edmonton](edmonton.json) | [79 Avenue NW](edmonton-street.jpg) | [Tommy Banks Way NW](edmonton-feature.jpg) | 367.9 MiB |
| [Saskatoon](saskatoon.json) | [11th Street East](saskatoon-street.jpg) | [Broadway Bridge](saskatoon-feature.jpg) | 386.5 MiB |

## What to look for next

The [13 December follow-ups](../../street-follow-ups-2026-12-13/README.md) return to Halifax,
Mount Pleasant, Edmonton, Saskatoon, Québec City, Ottawa and Victoria. The notes below
describe the 12 December views.

**Victoria has a mapped obstruction.** On Johnson Street the tower on the right
occupies part of the outside lane. In the [unchanged street pack](https://github.com/BrendanH18/OpenStreetDrive/blob/418c8cca3399599bba7e595afae8d055dc5b5f56/data/maps/d7454a9751b7.v6.pack.json),
building index 680 reaches 5.33 m to the right of the centreline on `e430`.
The outside lane centre is at 5.25 m and the asphalt ends at 7.00 m. That leaves
about 1.67 m of overlap. The building is visible in the same place as its collision
footprint. The map and the simulation need to agree on clearance before the artwork
moves. The porch path from the steps on Green Street is easier to see.

- **Kitsilano** has overlapping pools of tree shade along West 13th. Compare the
  [earlier street](early-kitsilano.jpg) with the new porch paths and clipped hedges. There is a long
  strip of open lawn beside West Broadway where the survey gives way to repeating
  backdrop houses. Look at commercial frontage there next.
- **Mount Pleasant** has distinct porch colours on West 14th and a clear park edge
  on West 7th. The tall conifers by the park still have sharp, angular outlines.
- **Toronto** has tightly spaced front steps and parked vehicles. The divided road
  on Spadina is legible. Its shop awnings repeat for most of the block.
- **Montréal** has a narrow tree corridor and a mix of glass and brick on the
  boulevard. Compare the [earlier street](early-montreal.jpg) with the paired
  entrances on Avenue Henri-Julien. The [close views](../README.md#doors-windows-and-planting)
  show how each frame lines up with a window bay.
- **Calgary** has a mixture of shops, setbacks and lower porches. The left side of
  11 Avenue opens onto a large blank lawn before the signal.
- **Ottawa** has a marked change from the small houses and close trees on Bay to
  the towers and deep view down Slater. It has the largest memory estimate here.
  Check distant tower detail and balcony repetition on a longer drive.
- **Québec City** has the strongest low-angle glare in this set. The lane lines
  are still visible. Check the roof trim crossing an upper window on the right
  of Rue de la Tourelle.
- **Halifax** has blue siding and rooftop panels. On Lower Water Street the
  trees frame the bend, but the open green strip gives little sense of the waterfront.
- **Winnipeg** has a clear median and red reserved lanes on Main. In the
  [earlier view](early-winnipeg.jpg) the white diamond and words broke into dots.
  In the [same view with taller letters](winnipeg-feature.jpg) the paint keeps
  partial coverage even where the strokes narrow to a pixel. The white trim
  on upper windows is clearer in the [close view](../winnipeg-3.jpg).
  Hold [the same camera](lane-weather.json) at 22:30 to see the letters
  in the [shadow of the buildings](lane-night.jpg) and the windows
  reflected [in rain](lane-rain.jpg). In [snow](lane-snow.jpg) the wheel
  paths expose red asphalt while slush collects in the gutter. [Return to the afternoon](lane-restored.jpg)
  to check that the red surface and white lettering recover.
- **Edmonton** has narrow front yards and a short view into simpler scenery on
  Tommy Banks Way. The nearest wire pole and street lamp stand very close together.
- **Saskatoon** has a long view across open water to the tower blocks. Check
  the utility covers against the centre divider and the closely paired lamps.

## Reproducing a view

Open the map with `?map=<file stem>&drive=manual&seed=1&traffic=0&quality=high&weather=dry&time=afternoon`.
Use an 864 × 540 viewport at device scale 1. These captures used Chromium with
SwiftShader and multi-draw on Boat, one fresh page per map. Hold the animation loop
as in [the browser check](../../../../scripts/browser_driving_view.py), pause the
world, turn off the overlays and call `advance(0)` at the initial pose.

For either view, sample lane `idx` on `edge` at `station` metres in the direction of
travel. Each record gives the resulting x, y and heading in radians. Set the car
there at rest, reset the chase camera, settle exposure with `view.adaptExposure(10)`,
mark all shadow lights stale and draw once with `advance(0)`. Both views have
simulation time zero. They are location checks, independent of route planning.
Each record includes the final camera and the cost of this first frame with all
requested cascades. Use the [full cycles](../README.md#frame-costs) for performance comparisons.

The estimates include geometry, textures, shadows and render targets. They exclude
temporary build buffers, browser overhead and driver allocations. The initial load
records start at navigation. `start_ms` ends when the page has exposed the controls
for manual stepping, polled at 100 ms. `draw_and_read_ms` includes waiting for the
first frame by reading a pixel. This software rendering time is specific to Boat.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
