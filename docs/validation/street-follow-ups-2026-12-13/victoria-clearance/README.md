# Buildings kept off the street

[Return to the neighbourhood review](../../graphics-2026-12-12/cities/README.md#what-to-look-for-next) · [Maps](../../../maps.md)

On Johnson Street in Victoria a mapped building stood in the outside lane, 1.67 m
past the asphalt edge. The car collided with it, sight lines stopped at it and the
renderer drew it there. The app now cuts every building back to the curb when it
reads a pack, so the map, the simulation and the view agree.

| Johnson Street, lane 0 of `e430` at 10 m | Before | After |
| --- | --- | --- |
| [Pose](../../graphics-2026-12-12/cities/victoria.json) | ![A tall box over the outside lane on the bridge](victoria-before.jpg) | ![The outside lane clear to the bridge rail](victoria-after.jpg) |

## The Johnson Street shelter

Building 680 in the [Victoria pack](https://github.com/BrendanH18/OpenStreetDrive/blob/418c8cca3399599bba7e595afae8d055dc5b5f56/data/maps/d7454a9751b7.v6.pack.json) matches
OpenStreetMap way 718208752 vertex for vertex. It is tagged `amenity=shelter`,
`building=yes` and `layer=2`, an open-sided shelter on the bridge deck. The street
(way 575705021) is on the same layer, so the shelter is not above or below it. The
projection is not the cause either: the pack and today's OSM geometry agree within
0.01 m. Two things put the shelter in the lane:

- **A shelter drawn as a building.** The pipeline extrudes every closed `building=*`
  way to the ground. The shelter has no height tag, so it got a random 10.1 m. In
  reality it stands beside the carriageway, on the bridge's separate path
  (`sidewalk:both=separate`).
- **Asphalt widened on one side.** Johnson Street has two lanes west and one east
  (`lanes:backward=2`, `lanes:forward=1`). The pack puts the direction divider on
  the mapped line, so the westbound asphalt reaches 7.00 m from it. OSM draws the
  line at the middle of the carriageway. A centred 10.5 m roadway would end at
  5.25 m, 0.08 m short of the shelter at 5.33 m.

Centring asymmetric streets would move lanes, stop lines and every route on such
streets. It needs a new pack version, and no raw download is cached for Victoria.
A rebuild from today's OSM would change much more than this street. That
correction is left for the next pack version.

## The clearance rule

`static/js/map/building-clearance.js` runs once in `MapData`. Along each centreline
segment, it finds every footprint with area between the two curbs. The curb band
is the asphalt plus the 0.3 m gutter and 0.22 m curb that `map/streets.js` draws.
Each such footprint is replaced by its parts beyond the curb lines:

- A facade over the asphalt moves back to the curb.
- A building over a street in a tunnel splits into two parts.
- A part under 15 m² (the pipeline's smallest footprint) or under 1.5 m thick is
  left out.
- Where the curb lines would also cut away building beyond the segment's ends
  that no other street covers, only the street's own band is removed. The
  cover counted is the most that any one other street covers, because bands
  overlap (a two-way street's two directions, the segments either side of a
  bend) and adding them up counts the shared area twice. A street
  that ends inside a building leaves a notch, and the building beyond its end
  stays whole. The first version cut along the curb lines without that limit; the
  [review](#review) found the extra cut, which removed 267 m² of Halifax
  building 976 for 0.8 m² on the street.

Building indices stay in place because renderers hash them. A building with no
part left keeps its index with an empty footprint. A second part goes after the
pack's buildings with `part_of` set. Collision (`sim/static-obstacles.js`), sight
(`sim/visibility.js`), black-ice shade, the 3D view and the minimap all read
`map.pack.buildings`. The pack files stay as they were. Recording fingerprints
hash the served pack (`map.servedPack`), so committed recordings still replay.
The rule is deterministic and idempotent. Footprints clear of every street keep
their original objects.

This fixes the symptom the map shares with the simulation: no building reaches
a street that the pack says is there. It does not decide which of the two is wrong.

## Audit of the twelve packs

[`scripts/audit_building_clearance.py`](../../../../scripts/audit_building_clearance.py)
clips every footprint to each segment's asphalt band from the pack's own lane
count, lane width, width and parking. It reports each building once, at its
deepest edge. It also notes whether the building reaches a travel lane and whether
the stretch is on a bridge. [As stored](as-stored.json) and [after the rule](cleared.json):

| Map | Buildings | On asphalt | Into a travel lane | Deepest (building, street) | Changed by the rule (cut, split, left out) | Area kept |
| --- | ---: | ---: | ---: | --- | --- | ---: |
| Kitsilano | 2,062 | 3 | 1 | 10.60 m, 186, Redbud Lane (tunnel under a 9-storey building) | 5 (4, 1, 0) | 92.4% |
| Mount Pleasant | 1,427 | 0 | 0 | none | 0 | — |
| Victoria | 836 | 7 | 3 | 2.76 m, 450, Fisgard Street | 12 (10, 1, 1) | 98.8% |
| Toronto | 1,892 | 4 | 3 | 3.00 m, 1626, an unnamed street | 4 (4, 0, 0) | 98.9% |
| Montréal | 3,000 | 1 | 0 | 0.57 m, 1689, Rue Lionais | 3 (3, 0, 0) | 95.2% |
| Calgary | 1,183 | 2 | 1 | 7.00 m, 1101, 1 Street SW (tunnel under the station) | 4 (3, 1, 0) | 98.2% |
| Ottawa | 3,000 | 50 | 13 | 4.22 m, 2956, Walsingham Private | 57 (56, 1, 0) | 91.7% |
| Québec City | 1,647 | 140 | 38 | 4.32 m, 267, Rue Lavigueur | 169 (167, 1, 1) | 93.6% |
| Halifax | 1,020 | 11 | 1 | 1.82 m, 911, Wright Avenue | 21 (20, 1, 0) | 97.5% |
| Winnipeg | 783 | 13 | 5 | 3.02 m, 444, Ellen Street | 17 (15, 0, 2) | 95.2% |
| Edmonton | 1,614 | 0 | 0 | none | 0 | — |
| Saskatoon | 1,552 | 1 | 0 | 0.83 m, 218, Saskatchewan Crescent East | 1 (1, 0, 0) | 83.3% |

In total, 232 buildings reached the asphalt and 65 reached a travel lane. The rule
changed 293 of them, including those that reached only the gutter or curb. It
left out four and split six, and removed 5,316 m² in all. Area kept is for the changed buildings only. After
the rule, every map has no building on the asphalt.

To find the cause, each intruding building was matched to the OpenStreetMap
building way with the nearest centroid. Of the 232 matches, 229 have identical
centroids, and the other three are within 0.52 m:

- **Estimated width too wide.** This is the most common cause. On residential,
  unclassified and living streets without lane or parking tags, the pack assumes
  parking on both sides. Examples include Québec City's old streets (Rue des
  Augustines, Rue Lavigueur), Ottawa's private lanes (Walsingham, Academy, Allendale),
  Winnipeg's Exchange District (Elgin Avenue warehouses) and Halifax's Wright Avenue.
- **More lanes one way.** The asphalt extends further on one side, as on Johnson
  Street. Other examples are Fisgard Street (3 + 1 lanes), Belleville Street (2 + 1)
  in Victoria and Bloor Street West at the Royal Ontario Museum (3 + 1) in Toronto.
- **Roads in tunnels.** Redbud Lane in Kitsilano and 1 Street SW in Calgary
  (`tunnel=yes`, `layer=-1`) run under buildings. The pipeline already drops
  `tunnel=building_passage` and `covered=yes` streets, but not plain `tunnel=yes`.
  The rule splits these buildings along the street.
- **Open shelters.** These are the Johnson Street shelter and a bus shelter on
  Portage Avenue in Winnipeg (`amenity=shelter`). Too little of either is left
  beyond the curb, so both are left out. The other two left out are a 17.7 m²
  footprint in Québec City and a 22.4 m² one in Winnipeg.

The tags come from an Overpass query on 2026-12-13, so they describe today's
data. The near-identical footprints suggest these buildings have not changed since
the packs were built.

## Blast radius

The seeded benchmark ran on Kitsilano with seed 1 and 12 routes, using Rules,
lockstep mode and dry weather. It ran under Node 22 on Boat on the base commit
(`b3546c24`) and on this branch. Each leg used `bench_node.mjs --baseline newest`
against the newest committed run ([summary](benchmark.json)):

| Suite | Base commit | This branch | Compared with |
| --- | --- | --- | --- |
| bare | 12 of 12 passed, 12 identical | 12 of 12 passed, 12 identical | `20261207-104613-rules` |
| city | 12 of 12 passed, 12 identical | 12 of 12 passed, 12 identical | `20261207-105434-rules` |

Kitsilano has five changed buildings, but none of the changes moved a result.
Every field except timings matches the committed runs. No committed fixture or recording changed.
`scripts/test_model_recording.mjs`, `scripts/test_graphics_drives.mjs` and
`scripts/test_replay.mjs` pass.

[Blast radius on the other maps](blast-radius.md) replays all 57 published tapes and runs the
Rules arena on the base commit and on `be7a36e7`: nothing moves. On five other
maps, the Rules city suite does change, mostly for the better. Victoria s1-12 no longer hits the
shelter, and Québec City s1-10 no longer starts inside a building. The fix from the review
(below) gives the same result as the first version in every replay, arena drive and city route.
The rule as shipped (`5dd65104`) also keeps a 134 m² part of Kitsilano building 186. The
benchmark above, every tape and the Rules arena give the same results on it
([Largest-band rule](blast-radius.md#largest-band-rule)).

## Review

The Opus review of the combined branch found that the first version's cut ran past
the ends of each street segment: 801 m² of the 5,887 m² it removed lay outside every
curb band. The rule now removes only the band where the curb lines would spill, the
Kitsilano benchmark was repeated on the fixed rule, and
`scripts/test_building_clearance.mjs` covers a dead end that pokes 1 m into a large
building and a street that passes one corner of a building. The two halves of a
split building now share the original's style (`map/building-scenery.js`).

## Reproducing

```sh
uv run scripts/audit_building_clearance.py --json as-stored.json
uv run scripts/audit_building_clearance.py --cleared --json cleared.json
node --experimental-default-type=module scripts/test_building_clearance.mjs
```

For the images, follow the [street capture steps](../../graphics-2026-12-12/cities/README.md#reproducing-a-view)
with the Victoria `feature` record. Both images used Chromium with SwiftShader
and multi-draw on Boat, on the base commit and on this branch. The page elements
over the canvas were hidden for the screenshot. The camera position and rotation
match the record exactly, and neither page reported an error ([records](captures.json)).
The base capture matches the [earlier view](../../graphics-2026-12-12/cities/victoria-feature.jpg).
Within 30 m of the car, the static obstacles were buildings 680 and 681 before
the change and only 681 after it. The street lamp on the right was there before,
hidden behind the shelter.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
