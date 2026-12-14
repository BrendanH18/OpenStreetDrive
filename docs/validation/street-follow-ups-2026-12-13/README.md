# Street follow-ups · 13 December 2026

[Streets across the 12 neighbourhoods](../graphics-2026-12-12/cities/README.md#what-to-look-for-next) ·
[Graphics overhaul](../../../graphicsoverhaul.md)

The neighbourhood review left a list of things to look at next. This batch returns
to six of them. Each folder pairs the review's camera before and after the change and
records the draw calls and triangles in dry weather and rain on Low and High.

| Follow-up | What changed | Evidence |
| --- | --- | --- |
| Halifax, Lower Water Street | A coast layer from OpenStreetMap's coastline, piers and quays adds the harbour, granite copings, boardwalks, railings, bollards and wharves. Outside the survey, granite setts replace the lawn between a quay street and the shore. | [Harbour edge](halifax-waterfront/README.md) |
| Mount Pleasant, park edge | Conifers have drooping, tufted branch tiers instead of faceted cones. They use fewer triangles in the same batches. | [Softer conifers](conifers/README.md) |
| Edmonton and Saskatoon fixtures | Wire poles, park lanterns and manhole lids keep clear of street lamps, lane lines and other carriageways' curbs. Street lamps stay where the simulation puts them. | [Fixture spacing](fixture-spacing/README.md) |
| Québec City roof trim, Ottawa balconies | Walls stop between two window rows, so trim no longer crosses a window. Each tower has its own balcony layout. Ottawa's building buffers fall from 163.1 to 110.3 MiB. | [Roof trim and balconies](building-details/README.md) |
| Victoria, Johnson Street | Building footprints that reach past the back of the curb are cut back when a map loads, so collision, sight and the drawing agree. The 12 maps had 232 buildings on the asphalt and now have none. | [Buildings kept off the street](victoria-clearance/README.md) |
| The open viewer check | The recognition clips now have a page that plays each clip once, collects answers and exports them as JSON. | [Viewer check](../../reference/graphics.md#viewer-check) |

The Kitsilano start profile still averages 254.75 draws on dry High, with a peak
under 300 in each branch. Draw calls in the reviewed views held or fell, apart from
Victoria's Johnson Street, where the harbour water under the bridge adds 7 on dry High.
With all six merged, the Kitsilano start profile (8 frames, compared with `b3546c24`)
keeps the same average draws on Low and High in dry weather and rain, uses 4.0% fewer
triangles (3.7% fewer on High in rain) and 9.5 MB less GPU memory.

## Still open

- **Saskatoon's paired lamps and dark discs.** Both come from the simulation: the
  lamps are static obstacles that also drive the high-beam check, and the discs are
  potholes. Five lamp pairs across the maps stand under 5 m apart
  ([list](fixture-spacing/frames.json)). Moving them needs a benchmark comparison.
- **Roads with more lanes one way.** The pack puts the direction divider on the mapped
  centreline, so the wider side reaches further than OpenStreetMap's carriageway.
  Centring these roads changes lanes, stop lines and routes and needs a new pack version.
- **Shop windows on tall towers.** Brick and render towers repeat the facade texture's
  ground floor every fourth storey. Fixed on 14 December:
  [tower shop windows](../street-follow-ups-2026-12-14/tower-shopfronts/README.md).
- **Gable windows.** A pitched roof's gable edge can still cut the top window of a gable end.
  Fixed on 14 December: [gable windows](../street-follow-ups-2026-12-14/gable-windows/README.md).

The captures used Google Chrome 151 with SwiftShader on Boat, which differs from the
Chromium 159 of the 12 December review. Each folder compares before and after from the
same camera.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
