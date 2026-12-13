# Halifax waterfront: a harbour edge from the coast layer

The [city review](../../graphics-2026-12-12/cities/README.md) found that on Lower Water Street the
trees frame the bend, but the open green strip gives little sense of the waterfront. The street runs
along the east edge of the Halifax map. The harbour lies 80 to 140 m east of it, beyond the surveyed
box. Before this change the renderer knew nothing about the sea there: OSM's harbour is a
`natural=coastline`, not water in the parks layer, so the filler city laid lawn and houses up to where
the water should be.

## What changed

- **A coast layer.** `jev/osm/coast.py` builds `<key>.coast.v1.json` from its own Overpass download
  of the map box grown by 1.8 km (`scripts/fetch_map.py <preset> --coast`). It holds the sea, as the
  water to the right of the coastline with islands as holes, and the shoreline. It also holds `quays`,
  coastline within 120 m of a pack street and 150 m of a pier, quay or breakwater, and the mapped
  `piers`. All twelve presets have the layer. Halifax has 22 quays and 38 piers, Victoria 11 and 68.
  Kitsilano and Mount Pleasant have sea but no quays. The other eight maps have no coastline.
- **Harbour dressing** (`static/js/render/harbour.js`). The mapped sea outside Vancouver gets a granite
  coping at each quay, with a timber boardwalk behind it (up to 6 m, clear of footways and buildings),
  and an iron railing that opens every 30 m at a berth with a bollard. Lamp standards that glow after
  dark stand every 24 m. Piers become timber decks with bollards. Boats lie alongside where the water
  beside a berth is open.
- **A waterfront apron.** Outside the surveyed map, the land between a street a quay lines and the
  shore is paved with granite setts, with a stone edge to the water and lamps along its kerb. It covers
  land within 150 m of a quay or wharf, where the distances to that street and to the shore add up to
  160 m or less, and it stays 5 m clear of any street's asphalt. Inside the map, the parks, buildings
  and ground stay as mapped. The filler city keeps off the sea, the quays, the apron and the wharves.
- **Stylised and general.** The layout comes from map data and position hashes. It draws no simulation
  random numbers, and nothing in it names Halifax.
- **Render-only.** `RENDER_ONLY_LAYERS` (`static/js/brain/recording.js`) keeps the coast out of the
  map fingerprint and the run manifest, so recordings, benchmarks and replays are unchanged.

The harbour costs at most four draws (water, decks and apron, iron and boats, lanterns), with the
iron as the only shadow caster.

## Lower Water Street (the review's view)

The same pose as `halifax.json`'s feature view: lane 0 of `e235` at 112 m, x 790.617,
y −159.303, heading 1.944 rad. The paved apron now runs from the sidewalk out to the harbour wall,
with lamps along its kerb and the water beyond.

| Before | After |
| --- | --- |
| ![Lower Water Street before, dry](halifax-lower-water-dry-before.jpg) | ![Lower Water Street after, dry](halifax-lower-water-dry-after.jpg) |
| ![Lower Water Street before, rain](halifax-lower-water-rain-before.jpg) | ![Lower Water Street after, rain](halifax-lower-water-rain-after.jpg) |

| Quality, weather | Draws before | Draws after | Triangles before | Triangles after |
| --- | ---: | ---: | ---: | ---: |
| Low, dry | 315 | 311 | 2,549,095 | 2,575,539 |
| Low, rain | 345 | 342 | 2,678,439 | 2,770,544 |
| High, dry | 331 | 327 | 2,548,811 | 2,575,255 |
| High, rain | 466 | 463 | 3,597,154 | 3,596,623 |

Draws fall by three or four because the filler houses and streets that stood where the harbour is
are gone. Triangles rise by at most 3.4% (Low, rain).

## Salter Street, looking down to the harbour

A second Halifax view: lane 0 of `e497` at 60 m (x 805.080, y −62.301, heading 0.359 rad). Salter
Street now ends at a wharf and open water, with Dartmouth's shore across the harbour, instead of at a
lawn and filler houses.

| Before | After |
| --- | --- |
| ![Salter Street before](halifax-salter-dry-before.jpg) | ![Salter Street after](halifax-salter-dry-after.jpg) |

| Quality, weather | Draws before | Draws after | Triangles before | Triangles after |
| --- | ---: | ---: | ---: | ---: |
| Low, dry | 167 | 159 | 1,000,630 | 992,276 |
| Low, rain | 190 | 181 | 1,071,484 | 1,109,719 |
| High, dry | 183 | 175 | 1,000,646 | 992,292 |
| High, rain | 285 | 271 | 1,468,920 | 1,396,171 |

## Other maps

- **Victoria**, at Johnson Street (`victoria.json`'s feature pose: lane 0 of `e430` at 10 m). The
  Inner Harbour now lies under the Johnson Street Bridge where there was lawn. Its quays and wharves
  are inside the map, its streets stay dry (`scripts/test_harbour.mjs` allows at most 5% of junctions in the water), and its
  apron is a few narrow strips outside the map. Draws go from 171 to 178 on High, dry, from 155 to 162
  on Low, dry, and from 269 to 280 on High, rain.

  | Before | After |
  | --- | --- |
  | ![Johnson Street before](victoria-johnson-dry-before.jpg) | ![Johnson Street after](victoria-johnson-dry-after.jpg) |

- **Saskatoon**, Broadway feature pose. It has no coastline: its river stays parks-layer water. The
  frame is pixel-identical: 422 draws and 1,968,836 triangles on High, dry, before and after.
- **Kitsilano start** (the spawn pose). Vancouver keeps its hand-drawn English Bay and has no quays,
  so nothing is drawn. The frame is unchanged: 292 draws on High, dry, 276 on Low, dry and 436 on
  High, rain, before and after.

## Reproducing

Follow [reproducing a view](../../graphics-2026-12-12/cities/README.md#reproducing-a-view):
Chromium 151 with SwiftShader and multi-draw on Boat, 864 × 540 at device scale 1, one fresh page per
case, with overlays hidden. "Before" is commit `b3546c24` served on another port. Both builds use
identical poses, and the camera positions in the JSON match. The chase camera at this base commit sits
at 3.1 m, so the eye differs from the 12 December record. [`halifax-waterfront.json`](halifax-waterfront.json)
has each pose, camera, first-frame cost by pass and harbour counts, before and after.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
