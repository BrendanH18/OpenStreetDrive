# Softer conifers

The [street review](../../graphics-2026-12-12/cities/README.md) found that the tall
conifers by the park on West 7th Avenue, Mount Pleasant, still had sharp, angular
outlines. Each was five smooth, dark cones stacked on a trunk.

Each conifer now has drooping branch tiers. A tier arches out from the trunk and
droops at the tips. Its rim splits into six sprays, each at its own angle, and each
tier is turned so its sprays don't line up with the tier below. An alpha-tested
needle fringe breaks the rim into rounded tufts. Vertex colours shade each tier from
deep shade by the trunk to lighter tips. The normals lean out and up, so the light
follows the layers instead of flat facets. Shadows keep the fringe. Slenderness
varies by up to 10% from tree to tree. Every variation comes from the tree's key or
its fixed variant seed, never from the simulation's random numbers.

| View | Before | After |
| --- | --- | --- |
| West 7th Avenue, chase | ![Two smooth dark cones behind the street trees](feature-before.jpg) | ![The same conifers as layered tiers with tufted rims](feature-after.jpg) |
| The same view in snow | ![Flat dark cones in the snow](feature-snow-before.jpg) | ![Tiers and tufted rims hold up against the snowy park](feature-snow-after.jpg) |
| Hood, 24 m before the nearest conifer | ![A flat-sided cone beyond the street tree](hood-before.jpg) | ![Drooping tiers beyond the street tree](hood-after.jpg) |
| From the road, 14 m before it | ![Straight cone edges against the sky](close-before.jpg) | ![Rounded needle tufts along each tier's rim](close-after.jpg) |

## Cost

The trees stay in their batches, with one conifer batch for both detail levels.
The close form has 216 triangles instead of 226, and the distant form 40 instead of 51.
The needle texture replaces the old one at the same size. The fringe uses the leaf
cards' alpha to coverage, so it adds no draws.

Single frames of the West 7th Avenue view after a camera cut, with all three shadow
cascades refreshed:

| Case | Draw calls before → after | Triangles before → after |
| --- | ---: | ---: |
| High, dry | 220 → 220 | 1,234,834 → 1,234,468 |
| Low, dry | 204 → 204 | 1,234,818 → 1,234,452 |
| High, rain | 360 → 360 | 1,899,181 → 1,898,647 |
| Low, rain | 227 → 227 | 1,310,175 → 1,309,779 |
| High, snow | 250 → 250 | 1,425,231 → 1,424,835 |
| High, dry, hood | 221 → 221 | 1,276,383 → 1,275,997 |
| High, dry, from the road | 232 → 232 | 1,511,613 → 1,511,106 |

The [Kitsilano start profile](../../driving-cost-2026-12-13/README.md) did not change.
We measured eight frames after a warm-up with the [profiling helper](../../../../scripts/render_profile.py)
at 1440 × 900. High dry averaged 254.75 calls (peak 275), Low dry 238.75 (peak 259),
High rain 402.75 and Low rain 262.75, the same before and after. Mean triangles fell by
about 960 to 1,080 in each case, and estimated GPU memory stayed within 0.1 MB.

## Reproducing the views

Follow the [street capture steps](../../graphics-2026-12-12/cities/README.md#reproducing-a-view)
with `?map=mount_pleasant&drive=manual&seed=1&traffic=0&time=afternoon` and the
West 7th Avenue pose in [mount_pleasant.json](../../graphics-2026-12-12/cities/mount_pleasant.json).
These captures used Chrome 151 with SwiftShader and multi-draw on Boat, at 864 × 540 and
device scale 1. Each case had a fresh page, the HUD hidden and the chase clearance off.
With the clearance off, the camera sits at 3.1 m, not the 2.26 m in the review's
record. The positions are otherwise identical. "Before" is `b3546c24`.

The hood view moves the car 24 m short of the first conifer ahead within 22 m of the
lane. The road view uses a point 14 m short of it, at 1.6 m, aimed 4.8 m up the
tree. [frames.json](frames.json) has every pose, camera and frame cost, plus the
Kitsilano profile summary. Neither revision logged a page or WebGL error.

The [conifer check](../../../../scripts/test_k2_render-world_conifers.mjs) covers the triangle
budget, the tiers, scalloped rims, the arch, face orientation, shading and the fringe.
It also checks that both render paths draw every conifer, and that rebuilding gives the
same placements and tints.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
