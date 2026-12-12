# The next graphics overhaul for OpenStreetDrive

**Audit of `1c762cd0` · 11 December 2026 · Proposals for review**

**Start with the street the driver can act on.** Give the player a convincing car, a legible crossing
and a recognisable block in the same frame. Use the first 40 metres as the starting
point. The test for a great shot is whether a viewer can tell which way the car is going, who
might step out, and what made the driver brake. The next test is whether that remains true in
motion, on a phone and in bad weather.

**Keep Three.js and the current simulation.** The [November rewrite](../ROADMAP.md#top-priority-3d-scene-rendering--ui-rewrite)
already delivered batching, cascaded shadows, wet reflections and post-processing. In this audit the standard High dry
frame still clears the 300-draw target at 215 calls. It also submits 3.64 million triangles.
Drawing less of the city outside the shot makes room for more foreground detail. The strongest opportunities are spatial culling, a more deliberate
street-level art direction and a camera and HUD designed around the driver's next decision.

**Three findings change the order of work.** In portrait the school-bus instructions
cover the bus. At the normal Kitsilano start, parked paint and glass alone account for
53% of submitted triangles. With multi-draw disabled, the same dry shot reaches nearly
25 million triangles. Protect the view and cut distant vehicle detail before investing
in more expensive effects.

The [project plan](../ROADMAP.md#what-this-project-is-for)
still puts the driving test first and excludes photorealism as a goal. No rendering, simulation,
route, benchmark, replay, asset dependency or release settings changed.

[Visual review](#visual-review) · [Measurements](#measurements) · [Pipeline audit](#pipeline-audit) ·
[Delivery plan](#delivery-plan) · [Verification](#verification) · [Reproduction](#reproduction)

## Visual review

### West 8th Avenue, Kitsilano

![Blue car on West 8th with parked cars, overhead wires, trees and detached houses](validation/graphics-2026-12-11/day.jpg)

**Keep the rhythm of the street.** The wires lead the eye down the block. Tree shadows break up
the road and the car colours separate the two parking lanes. The weakest part is where things
meet the ground. The white pickup on the right looks light on its tires. Steps lead out onto
continuous green strips. The repeated rounded crowns and evenly cut lawns make unrelated
properties read as one development. Start with contact, paths to doors and gaps in the canopy.

**The player sees the back of this car for most of a chase drive.** The flat white plate,
thin horizontal light bar and large uninterrupted boot lid are right in the centre of the
picture. Put the first vehicle art pass here. Check whether a viewer can tell running lights
from brake lights in a still, then in a two-second clip.

![Same starting position in night rain with light reflected on the wet road](validation/graphics-2026-12-11/rain.jpg)

**Night rain has the clearest visual identity.** The reflections, pools of light and falling
streaks give the block depth. The intense rear glow merges the two lamps into a red band.
In the [hood view](validation/graphics-2026-12-11/rain-hood.jpg) the same white pickup loses
detail in the headlight beam. Check local exposure, paint response and bloom together.
Keep the wet sheen and restore the edge of the tire, bumper and kerb. The dark pavement
between the pools of light should still read as a continuous surface.

### Montréal, a test of repetition

![The car is framed by an avenue of tightly spaced trees, narrow grass strips and houses](validation/graphics-2026-12-11/city.jpg)

This start gives a strong sense of depth. It also makes the procedural spacing easy to spot.
The trunks, circular soil patches and strips of turf repeat all the way to the vanishing
point. In the [lower view](validation/graphics-2026-12-11/city-hood.jpg) the siding and window
trim hold up, while much of the street edge lacks doors or paths. Make the next detail pass
about individual properties. Vary entrances, hard paving, tree wells and interruptions in
the row according to frontage and land use. Review other blocks before changing a city-wide rule.

### A bus that disappears behind its own instructions

![A school bus is visible beyond the blue car while the challenge panel describes the flashing reds](validation/graphics-2026-12-11/bus-hud.jpg)

At six simulated seconds in the school-bus challenge the bus is visible straight ahead at
1080 × 675. The prompt to stop is useful. In the [390 × 844 resized view](validation/graphics-2026-12-11/bus-portrait.jpg)
the instruction panel runs almost to the roof of the car and the bus is hidden.
A second run started directly at 390 × 844 with touch emulation and the game's touch
controls enabled. The map overlaps the instruction text and the right side of the car.
The controls also take up the lower part of the screen. There is very little road left
between the instructions and instruments.

| With the default touch HUD | Same frame with only the HUD hidden for diagnosis |
|---|---|
| ![The challenge text overlaps the bus and the minimap overlaps the text](validation/graphics-2026-12-11/bus-touch.jpg) | ![The yellow school bus appears just left of centre beyond the blue car](validation/graphics-2026-12-11/bus-clear.jpg) |

This is verifiable in screen coordinates. A point 1.5 m above the bus's rear axle projects
to **(178, 372)** CSS pixels. The [challenge banner](../static/js/main.js#L1582-L1586)
occupies x 29–361 and y 311–399. The browser hit test at that point returned the banner.
The minimap covers a further 135 × 51 pixels of the banner. The [narrow layout](../static/css/app.css#L597-L605)
gives the left column almost the full width and anchors the map above the replay strip.
[Touch controls](../static/css/app.css#L653-L686) push that dock up again.

**Fix this before the next art pass.** Reserve a clear view from the roof to the
vanishing point. Collapse the challenge to a line such as “Stop for the school bus”
with a way to expand the explanation. Dock the map away from that corridor, collapse it
to a turn cue when space runs out and tuck away the replay deck until paused. Test the
projected rectangle of the visible bus against the HUD, including after rotation. A
[desktop area check](../scripts/test_browser_pages.py#L49-L62) cannot tell whether the important object is covered.

Reuse the [existing Focus mode](../static/css/hud-extras.css#L95-L100) and
[layout state](../static/js/ui/hud-layout.js#L45-L56) for a compact presentation.
Even in [ordinary desktop free drive](validation/graphics-2026-12-11/day-hud.jpg), the
destination hint and Insights text are truncated. The panels keep setup, provider status,
map statistics, instructions and driving controls at similar prominence. Keep one short
action, speed and limit, route cue, driver state and a way to pause visible. Expand the
explanation on demand or while stopped. Move provider setup to the driver settings and
retain map attribution. Give replay controls more space when reviewing a drive. Test at
larger text sizes and with touch controls on both sides.

### A camera stress case hiding in the benchmark

![The instrumented pedestrian pose puts a pole, a yellow signal housing and the back of a large sign in the right foreground](validation/graphics-2026-12-11/fixture.jpg)

The regular performance pose places the car 12 m behind `ped_1` along the person's heading.
It lands across the crosswalk. A signal pole and the back of the signal dominate the right
side of the frame. This is a useful worst-case composition, and a poor proxy for the driving
experience. It does **not** establish how often an obstruction happens in normal play.
The scene also shows multiple Resume controls competing with the car.

Keep this pose for historical comparisons. Add an on-lane approach with the person at the
kerb and a turning shot past the same pole. Test the segment from the car roof to the camera
against nearby building volumes, poles and tree trunks. First shorten or lift the camera
smoothly. Use hysteresis on the way back. Only fade a decorative foreground occluder as a last
resort, with an explicit list of eligible objects. Never remove the hazard, the control
the driver must obey, or the obstruction masking it from the driver's actual sightline.
Keep the hood view independent. Reset the solution on seek and respect reduced motion.

### Proposed art direction

Aim for a clean, illustrated Canadian city with physically plausible light. At a glance the
pavement should be quieter than a crossing, the crossing quieter than the person using it, and a
braking vehicle easier to read than a glowing shop. At a stop, the viewer should find texture,
joinery and small signs of use that hold up in a close shot.

| Distance in a typical chase view | Spend the detail on | Simplify first |
|---|---|---|
| Car to 12 m | Tire contact, rear lamp housings, glass thickness, door and wheel gaps, curb lips, tactile pads, shoe contact | Seams too small to survive the final display pass |
| 12–40 m | Faces of signals, crossing silhouettes, wheel tracks, shop entrances, driveway cuts, pavement changes | Repeating high-contrast windows, perfect lawn borders, uniformly sharp trim |
| 40–150 m | Road alignment, canopy breaks, street rhythm, brake lights, crossings and transit | Individual leaves, spokes, roof fixtures, reflections of tiny props |
| Beyond | Skyline, geography, weather depth and a few stable landmarks | Full house and tree meshes outside the playable area, distant shadow casters with no visible receiver |

These are art review distances. Runtime transitions should use projected size, camera type,
visibility and hysteresis. A photo lens or overhead camera changes what matters at the same distance.

## Measurements

### What a frame costs

Boat ran the repository's [profiler](../scripts/render_profile.py) in headless Chromium with
software WebGL, `WEBGL_multi_draw`, a 1440 × 900 viewport at device pixel ratio 1 and a fresh
manual page per case. Kitsilano, seed 1, afternoon, chase view, pedestrian pose, simulation
time zero. One warm-up and two measured renders match the existing profile. The table uses
the **last** measured render for triangles and both measured renders for the draw range.
A two-frame sample can miss part of the four-frame shadow cycle.

| Quality | Weather | Calls in two samples | Last frame, M triangles | Estimated MiB |
|---|---|---:|---:|---:|
| Low | Dry | 199–207 | 3.64 | 271 |
| Low | Rain | 234–242 | 3.94 | 279 |
| Low | Fog | 232–240 | 3.91 | 279 |
| Low | Snow | 239–247 | 7.16 | 305 |
| High | Dry | 215–223 | 3.64 | 450 |
| High | Rain | 340–348 | 6.05 | 458 |
| High | Fog | 332–339 | 5.99 | 458 |
| High | Snow | 255–263 | 7.16 | 484 |
| Ultra | Dry | 294–302 | 5.97 | 476 |
| Ultra | Rain | 421–429 | 8.39 | 484 |
| Ultra | Fog | 414–421 | 8.32 | 484 |
| Ultra | Snow | 335–343 | 10.30 | 510 |

All twelve profiles completed without WebGL, page or scene-inspection errors. Warnings
remain, described below. These are profile cases, separate from the renderer assertion suite.
MiB uses 1,048,576 bytes. The estimate covers the scene graph and listed targets, subject to
[the accounting limits below](#geometry-culling-and-memory).

**The four biggest signals in the data**

* In [rain](validation/graphics-2026-12-11/fixture-rain.jpg), High submits 66% more triangles
  than dry. In the separate pass breakdown the mirror draws 2.36 million compared with
  2.50 million for the main camera. The mirror gets one sixteenth of the main pixel count.
  Only the pixel work scales down automatically. Parked paint and glass alone contribute
  1.80 million and 0.49 million triangles across that breakdown's passes.
* In [fog](validation/graphics-2026-12-11/fixture-fog.jpg), High still submits 5.99 million.
  The mirror draws 2.33 million. Fog sets wetness to 0.4, which still triggers a second
  scene pass. The 90 m nominal [mirror cutoff](../static/js/render/reflection.js#L33-L40)
  cannot reject items individually within a single giant bounding volume.
* In [snow](validation/graphics-2026-12-11/fixture-snow.jpg), High stays below 300 calls
  but submits **97% more triangles** than dry. In the separate breakdown snowbanks alone
  submit 809,928 triangles in the main pass and 1,619,856 in two shadow draws.
  Also inspect the light patch around the pedestrian's legs. The beam, pale bank and
  crossing paint blend together. The winter work needs a contrast check as well as culling.
* In [Ultra dry](validation/graphics-2026-12-11/fixture-ultra.jpg), look under the white
  cross-traffic car and along the utility cabinet. Contact is stronger than in
  [High](validation/graphics-2026-12-11/fixture.jpg). The depth prepass alone submits 2.33
  million triangles in the Ultra dry breakdown. Try local contact shading on High before
  considering ambient occlusion there. Moving to Low barely changes dry or snow geometry.

### What the map builders hold

All twelve bundled packs built on Boat using Node 22.23.5. The
[static inspector](../scripts/render_inspect.mjs) builds ten scenery groups against a canvas
stub. It omits the live fleet, parked vehicles, most feature objects, post targets and the
browser's final batching. The census counts triangles in visible mesh copies before
camera culling and excludes the geometry inside `BatchedMesh`. These figures compare map
complexity and storage. They must never be added to the browser totals.

| Neighbourhood | Meshes | Triangles, millions | Static estimate, MiB | Of which buildings, MiB |
|---|---:|---:|---:|---:|
| Ottawa | 3,053 | 6.55 | 299 | 236 |
| Calgary | 2,458 | 5.47 | 202 | 152 |
| Halifax | 2,373 | 5.82 | 194 | 143 |
| Winnipeg | 1,990 | 4.79 | 189 | 141 |
| Toronto | 2,145 | 4.69 | 162 | 121 |
| Mount Pleasant | 1,967 | 4.48 | 159 | 109 |
| Québec City | 1,916 | 4.92 | 159 | 102 |
| Saskatoon | 2,851 | 5.58 | 157 | 95 |
| Kitsilano | 2,515 | 4.90 | 153 | 95 |
| Victoria | 2,141 | 4.57 | 149 | 103 |
| Montréal | 1,794 | 4.59 | 137 | 90 |
| Edmonton | 2,332 | 5.05 | 126 | 80 |

**Triangles and memory point to different work.** In Kitsilano, street trees account for
2.50 million triangles and surroundings for 1.23 million, together about 76% of the static count.
The instanced trees use about 3 MiB. Buildings use 95 MiB. In Ottawa the buildings alone
use about 79% of the static estimate, including 214 MiB of geometry. Ottawa and Montréal
both hit the [3,000-footprint cap](maps.md) yet their building estimates differ by more
than a factor of two. Include Ottawa when testing load and memory.

There were no builder failures or inspection errors. The sole static warning was the
Saskatoon bird mesh reaching 0.98 m below ground. [Bird placement](../static/js/render/birds.js#L163-L193)
centres the ducks at 0.02 m and expands their conservative box by 1 m. The
[inspector](../static/js/render/scene-inspection.js#L166-L178) measures that box.
This is evidence of a loose bound, insufficient to diagnose a visible bird under the road.

### What the everyday view reveals

A second probe recorded the same frame for the total, its individual passes and its largest
geometry sources. These are individual High frames at 1080 × 675 with the default chase
camera. The two multi-draw Kitsilano starts have the same car coordinates and heading. Time of day and
weather change together, so use the matrix above for the fixed-time weather comparison.

| Start | Calls | Triangles | Main | Mirror | Shadows | Parked paint and glass across passes |
|---|---:|---:|---:|---:|---:|---:|
| Kitsilano afternoon | 315 | 7.14 M | 5.82 M | — | 1.32 M | 3.78 M (53%) |
| Kitsilano rainy night | 406 | 12.10 M | 5.86 M | 5.68 M | 0.57 M | 7.00 M (58%) |
| Same dry start, multi-draw disabled | 1,647 | 24.98 M | 12.97 M | — | 12.01 M | Grouped differently |
| Montréal afternoon | 380 | 3.99 M | 2.89 M | — | 1.10 M | 0.27 M (7%) |
| School bus at 6 seconds | 253 | 2.86 M | 1.92 M | — | 0.94 M | Outside the leading labels |

**Optimise the parked fleet before adding detail to every car.** The rainy-night frame spends
just 18 calls on parked paint and glass, yet they account for more than half its submitted
triangles. The dry start exceeds 300 calls while the historical pedestrian pose
meets the project's draw target. Keep both in the measurement set.

**The outskirts send geometry to cameras that miss it.** I checked each instance's world
bounding sphere against the camera frustum at submission time. At the dry start, 73,214
outskirts instance submissions went through shadow passes. Zero of their individual bounds
intersected the corresponding shadow frustum. That accounts for 739,160 triangles. Another
402,284 triangles in the main view and 402,056 in the rainy-night reflection were outside
their respective frusta. The renderer can reject work later during clipping. These counts show
avoidable submissions at this location. Measure the effect on a GPU and repeat at a map boundary.

**Treat the fallback as its own performance target.** Hiding `WEBGL_multi_draw` at the
same dry start produced **5.2× the calls and 3.5× the triangles**. The three largest
labels in the [instanced parked group](../static/js/render/cars.js#L1149-L1223) account
for 21.04 million triangles, including 10.31 million in shadows. I verified the unnamed
root by checking its instance lookup against the actual parked list. It held 3,181 of
3,183 cars. Only a subset of those cars is visible. The
[fallback](../static/js/render/cars.js#L1115-L1148) groups cars by 360 m cell and style.
Test smaller spatial cells, a shared low-detail shadow proxy, then packing only visible
instances by style and material into reusable buffers. Use separate lists for shadow
and mirror visibility. Compare CPU work, calls and triangles because a finer grid can
make one of them worse. Exercise the path on real devices before making automatic preset
decisions. This probe emulates a missing extension on the same Chromium backend.

**The best memory experiment is independent of the best draw experiment.** A small
offline experiment on [building geometry](../static/js/render/buildings.js) modelled indexing
vertices with bit-identical attributes within each six-vertex group. It would save
**30.1 MiB in Ottawa** (14.1% of building geometry), 10.2 MiB in Kitsilano and 7.8 MiB in
Edmonton. Emit the indices directly when constructing compatible quads. Keep seams at
hard normals, UV changes and material boundaries. Confirm savings after batching, where a
copy or format conversion may erase the gain. This estimates raw buffer storage only.
It changes neither the number of triangles nor the number of shaded pixels.

## Pipeline audit

### How a frame gets to the screen

1. [Startup](../static/js/main.js#L154-L211) chooses the preset, builds roads and signs, buildings,
   trees, parks, furniture, surroundings and city identity, then mounts the feature and actor views.
   [Procedural textures](../static/js/render/textures.js) avoid an external asset library. Geometry
   generation and canvas drawing still occupy the main thread.
2. [The frame loop](../static/js/main.js#L1796-L1913) interpolates poses, updates controls,
   lamps, actors, camera, overlays and weather. The 2D minimap and much of the HUD run outside
   the timed WebGL section. Simulation and drawing already have separate responsibilities.
3. [SceneView](../static/js/render/scene.js#L1124-L1157) picks detail once and schedules the three
   sun cascades. In wet weather the mirror draws first and updates shadows. The main pass
   reuses them. In dry weather the main pass updates shadows. Ultra adds an opaque depth pass.
4. [PostFX](../static/js/render/post.js#L316-L337) takes the high dynamic range scene through
   optional ambient occlusion, bloom, display transform and SMAA edge smoothing. Low draws
   straight to the canvas. The DOM and 2D canvases then share the screen with the road.

| Effective preset | Device pixel ratio cap | Shadow maps | Wet mirror, per axis | Display path |
|---|---:|---:|---:|---|
| Low | 1 | 3 × 1024² | Off | Antialiased canvas |
| High | 1 | 3 × 2048² | ¼ | Up to 4× MSAA, bloom, grade, SMAA |
| Ultra | 2 | 3 × 2048² | ½ | High plus half-resolution depth and GTAO |

Keep the ground's [ordered depth policy](../static/js/render/scene.js#L181-L228), alpha-to-coverage
on multisampled foliage, shadow snapping, shared detail choice, procedural seeds, the
[feature view registry](feature-interface.md) and the instanced fallback. These solve real
problems for the driving test and the static demo. A change of engine would have to reproduce
all of them. The measurements above suggest more direct ways to improve the picture.

### Fix what the counters say first

**1. Make frame totals and pass totals comparable.** In [the Python runner](../scripts/render_profile.py#L40-L62),
`profileRendering` renders the measured frames, then `profileDrawCalls` renders a **new** frame.
The [cascade schedule](../static/js/render/scene.js#L809-L824) refreshes at intervals of 1, 2 and
4 frames. High dry reports 215 total calls, while the next breakdown contains 114 main, 42 shadow
and 16 post, or 172. High rain reports 340 and then 299. The cascade schedule makes these totals hard to compare. Attach the breakdown to the same frame as the total, retain a frame ID and cascade mask,
and report the mean, range and worst frame over a multiple of four. Add a test that every
pass sum equals the instrumented renderer count.

**2. Count each shadow once.** [SceneView](../static/js/render/scene.js#L1142-L1156) measures
the span of the mirror render. It includes the shadow updates nested inside. The
[live readout](../static/js/render/frame-stats.js#L211-L230) also counts the shadow calls, then
[subtracts both](../static/js/render/frame-stats.js#L296-L306) to label the rest of the view.
A second probe at the Kitsilano start confirmed it. In one rainy night frame the readout
attributed 173 calls to the mirror and 30 to shadow. Counting by camera on that exact frame
gave **143 mirror + 30 shadow + 217 main + 16 post = 406**. Subtracting 173 and 30
leaves 203 for main plus post, short by 30.
Give shadow, mirror, prepass, main and post mutually exclusive counters. A test should compare
each to its actual render target in dry, wet and Ultra frames. Raw total calls remain useful.

**3. Fix the detail control on the fast path.** [Detail scaling and reporting](../static/js/render/scene.js#L1071-L1095)
read `lod.levels`. [BatchLOD](../static/js/render/batching.js#L179-L249) stores `limits` and
per-object `level` instead. The scale setter skips these groups and the report puts them in
the far column regardless of the instances they contain. This affects the multi-draw tree and
parked-car paths. Normal distance switching still works. In a Node probe with
objects at 10 and 250 m, doubling detail changed an ordinary 200 m transition to 400 m.
The batch kept its 180/200 m thresholds and levels 0 and 1 even after the camera moved
a metre. The summary counted the entire batch as one far chunk.
Give both implementations a scale and histogram interface. Scale both hysteresis thresholds
from immutable originals, invalidate the camera movement cache when scale changes and
report instances at each level separately from chunk counts. Extend the
[current tests](../scripts/test_k3_render_view.mjs#L162-L208) with a stationary camera,
a hidden parked car, a jump and a photo-mode switch on both layouts.

**4. Make diagnostics actionable.** High dry has zero inspection errors but 131 warnings,
including 92 full batches, 33 bounds below ground and six empty draws. [Static batches](../static/js/render/batching.js#L97-L134)
are deliberately sized to fit. Distinguish sealed batches from growable ones, inactive draw
ranges from submitted empty work, and conservative animation bounds from penetration.
Give each road and building batch a stable owner, layer and cell name. Today many objects
share the label `Static batch`. Keep the warnings until they have been classified.
At the ordinary Kitsilano start, the six empty mesh warnings were one bus-stop mesh, four
goose groups and a puddle object. The below-ground list included beam volumes and skinned
riders. Recheck deformed vertices and active ranges before treating these as visible defects.

### Geometry, culling and memory

**Cut snow into spatial sections.** [Snowbanks](../static/js/render/snowbanks.js#L38-L95)
are a single map-wide, double-sided, shadow-casting mesh. Each metre of a run gets seven
cross-section samples. One draw can submit geometry on the other side of town. Start with
cells around 100 m and test 50 and 200 m. Split long runs at boundaries, sharing endpoint
positions, tangents and normals. Retain the simulation run IDs and coordinates. Compare
full banks with a coarser shadow silhouette, keeping the inner road edge, taper and
nearby height. Check narrowing entrances and plow encounters in both directions.
Track extra calls as well as triangles.

**Spend less on parked cars at distance.** [The current batches](../static/js/render/parked-batch.js#L1-L16)
swap the wheels around 12–16 m and retain full body detail to 180–200 m. The
[distant shell](../static/js/render/cars.js#L1079-L1112) still uses a loft. Add an intermediate shell
with no interior, underside, fine arches or shut lines. Use a very low polygon body,
glass area and tire silhouette for the last level. Select by screen height, with a conservative
floor near a door, reversing car, crossing or parking manoeuvre. Preserve style and paint
through a pull-out. Keep a single source for placement and hidden state across passes.
Start by changing the main-camera selection once for the whole frame. A later cheaper
mirror or shadow representation needs its own tested selection, so it cannot change the
main camera's geometry or show an already departed car.

**Recover culling inside large groups.** [Surroundings](../static/js/render/surroundings.js#L151-L190)
uses ordinary instancing in 3 km cells. Its buildings and roofs also cast shadows.
[Static multi-draw](../static/js/render/batching.js#L137-L145) uses large cells too, but can
frustum-cull individual instances. [Extra pass culling](../static/js/render/pass-culling.js)
sees the enclosing bound. A distant object in a nearby batch can survive the fog cutoff.
Try tighter cells for the outskirts, rough skyline strips at the horizon, and shadow
bounds formed from visible receivers swept toward the light. Check a map boundary and a
low sun before dropping a single caster. A building behind the camera may shade the road.

**Control the cost per pixel.** At 1440 × 900, High dry's estimate includes about 108 MiB of
render targets and 96 MiB of shadows. At 2× device pixel ratio, an Ultra scene buffer
alone has 5,184,000 pixels. With four samples, RGBA16F colour, a resolve texture and 4 bytes
of depth per sample, [the estimator](../static/js/render/gpu-memory.js#L39-L55) predicts
about **277 MiB for that one target**. Actual device allocation needs a hardware measurement.
A hard maximum for total render pixels would protect large displays and 2× photo exports
better than a ratio cap alone. Restore the previous size even on an export failure.

The [target list](../static/js/render/gpu-memory.js) counts the mirror target even when
the pass is idle. It omits the two half-float working targets in the
[vendored GTAO pass](../static/vendor/three/examples/jsm/postprocessing/GTAOPass.js#L143-L144).
Report configured size, estimated active bytes and resource counts separately. Include
those targets, shared textures and any additional shader-only samplers exactly once.
Check the live trend across weather switches and restarts before calling growth a leak.

### Light, reflection and weather

* **Daylight.** Start with a neutral asphalt, concrete, foliage, skin and paint reference
  strip viewed in sun and shade. Balance hemisphere fill, sky reflection and direct light
  together. Test restrained contact shading along building bases, hedge bottoms and tire
  contact patches on High. The existing [car contact decal](../static/js/render/cars.js#L715-L727)
  and Ultra ambient occlusion need a shared strength budget to avoid two black halos.
* **Night.** Tune actual headlight energy, analytic beams, emissive fixtures, glow sprites
  and bloom in that order. Save the same corner with each contributor disabled for diagnosis.
  Use a compact emitter core and softer, less saturated halo. Keep red, amber and white
  distinct after the display transform. Verify braking, coasting, reversing and indicating
  side by side. Check the [night-light selection](../static/js/render/night-lights.js)
  moving between blocks and during a power cut. Avoid adding a shadow-casting light per car.
* **Rain and fog.** Keep reflected motion near the driver and preserve the road's texture.
  Use the road wear and gutter attributes to pool water locally. Cap reflection range by
  the contribution to visible wet surfaces. Try a low-detail reflection for distant objects
  and a sky fallback beyond it. The [wet shader](../static/js/render/reflection.js#L258-L284)
  already has Fresnel, smear, ripple rings and eight reflection samples. First reduce what the
  mirror draws. Measure the sampling cost separately on a GPU. Check curbs, reflected stop
  lamps, screen-edge fades and camera cuts for missing or stale objects.
* **Snow.** Let compacted tire paths, churned shoulders, kerb dirt and partially buried
  paint share one wear direction. Break up the long parallel stripes with turning and stopping
  wear at junctions. Protect enough value difference between road, markings and sky for a
  pedestrian to stand out. Keep all effects visual. [The simulation's grip and visibility](../static/js/sim/weather.js)
  and the [atmosphere's optical density](../static/js/render/atmosphere.js#L90-L118) serve
  different purposes. A person may perceive a shape beyond a model's sensing range. Label
  that distinction in review mode.
* **Image stability.** Measure the same slow pan across foliage, wires and white paint with
  and without SMAA on a multisampled target. Test glare and sky gradients at native resolution.
  Keep coverage for leaf edges. Defer temporal accumulation until motion vectors, depth
  rejection, disocclusion and history resets can be tested against small moving people,
  thin signals, replay scrubbing and transparent overlays.

### Street, buildings and landscape

* **Rebuild the joins first.** In [the road builder](../static/js/render/roads.js#L124-L290),
  the sidewalk and curb ribbons sit on the flat ground while a separate 15 cm face and cap
  give the curb relief between junctions. Resolve the visible ends of those strips at corners.
  Connect tactile pads, ramps, gutters, driveway aprons and footpaths with consistent visual
  slopes. Use the existing street cross-section, junction hulls and stop coordinates.
  Never change the drivable footprint to improve a screenshot.
* **Give each block a coherent frontage.** The [building generator](../static/js/render/buildings.js)
  already makes rooms, porches, awnings and roof detail. [City identity](../static/js/render/city-identity.js)
  supplies palettes, stop text and skyline cues. Extend it with a short set of street-level
  rules for frontage width, entrance rhythm, trim, setback treatment and material combinations.
  Prototype porch-to-sidewalk paths and planted edges in Kitsilano, stoops and tightly spaced
  doors in Montréal, and deep masonry window reveals in Winnipeg. Use the footprint and street
  side to choose a suitable facade. Keep invented shop graphics generic and visually distinct
  from regulatory signs. Present these as stylisation where the map has no surveyed detail.
* **Make vegetation describe the place.** [Trees](../static/js/render/trees.js) already have
  variants, moving leaf cards, crown cores and autumn colours. Vary trunk taper, growth angle,
  canopy height and gaps by block. Use shrubs and irregular grass edges where a sidewalk meets
  a parcel. Keep sight triangles, doors and curb ramps clear. Use fewer larger clusters at
  distance, with matched crown coverage. Compare moving shadow silhouettes as well as screenshots.
* **Connect the horizon.** Maintain coherent shorelines, bridge approaches, roof heights and
  atmospheric depth from street view through overhead view. The [packs lack terrain elevation](maps.md).
  Spend the first iteration on off-road relief and distant geography. A true graded street
  needs a separate map, collision, visibility and benchmark design.

### Cars, people and the explanation of a drive

* **Build one excellent rear three-quarter car.** Preserve the [loft](../static/js/render/car-loft.js)
  and wheelbase. Use a sculpted tailgate and bumper break, a real recess around an unbranded
  plate, segmented light lenses, shaped reflectors and believable rubber at the sill.
  Let roughness distinguish paint, rubber, glass and trim under the same environment. Show
  interior depth through the rear glass without compromising hood view. Review matte and dark
  paints before propagating the result to the six body styles. Reserve fine geometry for
  close or photo views. Keep collision, actuator and prediction data unchanged.
* **Make intention readable.** [Pedestrians](../static/js/render/people.js#L287-L365) already
  stride, lean, carry objects and change pose in weather. Anchor the planted foot, soften
  elbow and knee transitions and shape the shoulder, hand and shoe silhouettes. Test a child,
  adult, cyclist, crossing guard and road worker at the same distance. Tie gaze, turns and
  gestures to observable motion or recorded state. An invented signal of intent would give
  a human information the driver never had.
* **Keep three levels of explanation.** During a drive show the next manoeuvre, immediate
  intervention and core instruments. In review, emphasise one choice and one reason, anchored
  to its moment in the replay. Keep candidate fans, visibility boundaries and the detailed
  decision state available in Insights. Retain [dashes, dots and chevrons](../static/js/render/overlays.js#L40-L59)
  as well as colour. Reduce the opacity of explanations over crossings and defer to real
  road users. Verify hidden objects and heard sirens against [the perception view](../static/js/render/perception.js#L258-L336).
  Do not use a render-only raycast to change what the driver saw.

### Frame pacing, startup and resilience

**Profile the whole drive.** [FrameStats](../static/js/render/frame-stats.js) already tracks
slow frames, hitches, memory and GPU queries where supported. Its render CPU interval starts
after signals, vehicle updates, weather and notices, and ends before the minimap and most HUD
work. Add separate timings for simulation, view synchronisation, render submission,
minimap and UI, plus request-to-first-controllable-frame. Sample a moving 60-second route
after warm-up and a cold start separately. The [loop](../static/js/main.js#L1660-L1679) caps
catch-up at five 60 Hz steps. Record simulated seconds per wall second too. At sustained low
frame rates the driver can experience slow motion even with correct fixed steps.

**Build only what the first view needs.** Measure map decoding, procedural canvases, geometry,
batching, shader preparation and first uploads. [Precompilation](../static/js/main.js#L285-L307)
precedes weather setup, and [its timeout](../static/js/render/scene.js#L1160-L1185) allows
late work. Log what was ready and how many programs appear in the first ten frames. Stage
work by visible cell, beginning with the usable roadway, controls, occluding buildings and
actors. Queue decorative detail and far districts later, with a fallback skyline during
loading. Prototype worker generation only for a measured bottleneck. Transfer typed arrays
and keep ordering deterministic. Never delay a collision surface or a signal needed for driving.

**Give Low an actual geometry budget.** Low and High currently share the 1× cap and most
scene geometry. Lower the distant body and canopy cost, shrink secondary shadow work and
protect sign, pedestrian and road-marking visibility. Preserve an explicit quality choice.
[Adaptive resolution](../static/js/render/adaptive-resolution.js) is opt-in and changes only
pixel ratio. Use it for sustained pixel pressure. Use CPU measurements to target work on the main thread.
The controller ignores gaps of at least a second, yet
[the caller](../static/js/main.js#L1666-L1674) passes an interval already capped at 250 ms.
Feed it an uncapped visible-frame interval and reset on tab return, seek and photo capture.

**Make repeatable shots possible.** The car uses interpolated simulation or replay poses.
[Clouds and wind](../static/js/render/scene.js#L1124-L1131) and [precipitation](../static/js/render/weather.js)
advance with render time even while the drive is paused. Keep ambient motion in normal play
if desired. Add a capture clock for paired comparisons that controls wind, particle phase,
exposure settling, camera history and the cascade cycle. Test the same replay instant reached
by continuous play and by a seek. Do not change replay or decision state to get pixel stability.

**Protect the browser paths.** [Context loss](../static/js/main.js#L1324-L1330) pauses and
offers a reload. Test it during a drive and during a save. Preserve the last review position
and an explicit recovery action if resources must be recreated. Exercise repeated
weather, quality, paint, camera and photo changes, looking for growth after the caches warm.
The [shader patches](../static/js/render/scene.js#L30-L99) depend on the text and structure of
vendored Three.js r187. Retain the fallbacks, expose which patches applied, and compile a
representative lit, wet, cutout and skinned material in tests. Check the actual pixels too.
A successful compile can still silently lose a visual effect.

**Fix plain high-resolution photo export.** I decoded PNGs from the actual [photo
composer](../static/js/ui/photo-mode.js#L818-L866) in Chromium on Low at 480 × 300. No crop
or frame. The 1× export had image content. At 2× the composer reported 960 × 600, yet
the returned source encoded a **480 × 300 blank image**. With the stamp enabled the 2×
PNG was 960 × 600 and contained scene detail. The plain path returns the live canvas and
the `finally` block immediately restores its size, clearing the pixels before encoding.
When scaling, copy to a detached canvas before restoration, or start encoding while the
source is valid. Preserve the pixel cap, error recovery and exact previous ratio.
Test decoded size and non-uniform scene pixels for Save, Copy and the gallery, with plain,
stamped, framed and cropped images. Keep the cheap direct path for unscaled captures.

## Delivery plan

This is the order I would use for the overhaul. Effort is relative, pending a prototype.
Each row can be accepted or rolled back independently. The numerical goals are **proposed**
unless already identified as project checks.

| Order | Change | Effort | Evidence required to move on |
|---|---|---|---|
| 1 | Clear the portrait view. Correct the counters, detail control and photo export. Freeze the capture conditions. | Small to medium | Bus stays visible. Same-frame pass sums reconcile, both detail paths respond, decoded photos match requested dimensions and contain the scene. |
| 2 | Prove the look on one Kitsilano block, one car and one crossing. Include camera protection and a compact in-drive HUD. | Large | Same-seed stills and clips in dry, wet night, fog and snow. Testers can pick out the control and hazard without opening a panel. |
| 3 | Split snowbanks, simplify parked shells on both render paths and cull outskirts. Check each change separately. | Large | Target 30% fewer High snow triangles and 20% fewer High wet triangles over a full cascade cycle. Halve fallback parked triangles at the dry start. Keep the existing High dry draw budget on multi-draw. |
| 4 | Tune light and contact, road edges, vehicle materials, people and foliage together on the pilot block. | Large | One coherent near, middle and far appearance in chase and hood views, with a stable slow pan and readable brake states. |
| 5 | Carry the design to dense, historic and waterfront districts. Reduce geometry and startup memory. | Large | Repeat the Ottawa memory test, target 15% fewer building geometry bytes there, and see no new first-drive stalls. Review every bundled map. |
| 6 | Set device budgets and validate the public demo, fallback renderer, photo and replay. | Medium to large | Device results, labelled visual comparisons, targeted regressions, feature parity and accessibility checks attached to the change. |

**The first playable milestone** is a short approach past parked cars to a crossing with someone
about to enter the lane. Show the same moment from chase and hood, with and without decision
overlays. Change from flat afternoon light to rainy night, then repeat with a phone-sized HUD.
If a viewer cannot locate the crossing or tell whether the car braked, correct the framing,
lighting or actor before extending the style across the city.

**Defer** a WebGPU migration, a new asset pipeline, citywide elevation, full-scene dynamic
reflections and temporal reconstruction. Reconsider an engine change only after hardware traces
show the remaining limit, a small prototype beats the tuned WebGL path and the public demo has
a supported fallback.

## Verification

| Exercise | Current evidence or proposed check |
|---|---|
| Visual quality | Keep the matched fixture. Add a moving on-lane crossing, parked-car pull-out, turn beside a wall, wet night, foggy approach, low sun, snow narrowing, map boundary, bridge and tall downtown block. Include a stop, restart, camera change and replay seek. |
| Human readability | On shuffled before and after clips ask which signal governs the lane, who could cross and when braking begins. Record correct answers and time to first answer. Check greyscale and reduced motion. Reject a style that makes hazards harder to identify. |
| HUD | Retain the project's 75% minimum unobstructed desktop area at 1440 × 900. At 390 × 844, landscape phone and tablet sizes, also measure overlap with visible crossings and signals. Check touch, keyboard, zoom, high contrast, captions, translated text and attribution. |
| Performance | Repeat identical routes on the same device, browser, resolution and power mode. Report CPU sections, GPU time where valid, p50/p95/p99 frame intervals, hitches over 50 ms, maximum memory estimate and elapsed simulation time. Include cold start and a warm route. |
| Initial hardware goals | On agreed reference hardware, aim for a 60 fps desktop High experience with p95 frame interval ≤20 ms and a 30 fps mobile Low experience with p95 ≤35 ms. Record thermal drift after ten minutes. Calibrate on hardware before making these blocking thresholds. |
| Correctness | Cover Low, High and Ultra in all four weathers, multi-draw present and absent, actual WebKit and mobile hardware. Require zero shader, WebGL and page errors. Review door state, signal phases, lane boundaries and overlays against the same replay frame. |
| Release | Use [the project's targeted checks](../AGENTS.md#checking-work), [render parity](feature-interface.md#running-the-render-comparison), before and after profiles, renderer, driving UI and accessibility matrices. Account for intentional graph changes. CI runs the full standard suite. The extended matrices are separate. |

**Limits.** SwiftShader gives reproducible submission counts, screenshots and structural
checks. It cannot establish GPU milliseconds, sustained FPS, battery impact or thermal behaviour
on the intended hardware. No Mac WebKit, phone GPU, hardware timer, user study, extended soak
or pixel-parity claim is made here. The repository's [older hardware timings](render-performance.md)
predate this tree. The targets above are decisions for a future implementation.

## Reproduction

[Measurements and case metadata](validation/graphics-2026-12-11/measurements.json)
retain exact counts, separate pass samples, inspection findings and estimated bytes.
The [map key table](maps.md) resolves the bundled pack IDs. The default audit captures use
the repository's own graphics, map packs and offline drivers.

Run the following **inside the targeted Boat check** described in
[development](reference/development.md#boat-checks). The browser command uses Socket
Firewall (`sfw`) because `uv run --with` can download Playwright. The first step installs
the wrapper in the Boat sandbox if it is missing. Use the repository's loopback server
and the same Playwright Chromium setup as [the comparison script](../scripts/render_compare.sh).
The profile screenshots are rendered after measurement at 1080 × 675 and include the UI.

```sh
set -e
if ! command -v sfw >/dev/null; then
  npm install -g sfw
fi

for pack in data/maps/*.v6.pack.json; do
  key=$(basename "$pack" .v6.pack.json)
  node --experimental-default-type=module scripts/render_inspect.mjs \
    --map "$key" --memory --census --json > "$HOME/$key.json"
done

sfw uv run --with playwright==1.65.3 python scripts/render_profile.py \
  --url head=http://127.0.0.1:8322 --matrix --pose pedestrian --inspect \
  --out "$HOME/profiles.json" --shots "$HOME/shots" \
  --shot-size 1080x675 --shot-format jpeg --shot-quality 89
```

### Additional probes

The extra cases use Chromium 159.0.8154.6 on the same software backend. The measurements
file records the exact URLs under `supplementary`, including the map, time, weather and
driver. Open a fresh page for each at 1080 × 675, device pixel ratio 1. Hold animation
frames at page load, wait for `window.__jev.advance` and use the application's manual
clock. The original single-frame probe below used the pre-overhaul readout. With the
updated counters, omit the shadow counter reset and compare `frame.passes` with
`v.lastFrame.passes`. The [profiling guide](render-performance.md#reproduce-and-test)
covers full-cycle comparisons.

```js
const a = window.__jev;
const v = a.view;
const m = await import("/tests/render-profile.js");
v.frameStats.setVisible(false);
v.adaptExposure(10);
a.advance(0.1, 10);
v.renderer.info.reset();
v.frameStats.shadowDraws = 0;
const frame = m.profileDrawCalls(a, { top: 9999 });
console.log(frame.passes, v.renderer.info.render, v.passDraws.mirror, v.frameStats.shadowDraws);
console.log(frame.top.sort((x, y) => y.triangles - x.triangles).slice(0, 12));
```

* The five-step cap gives 0.0833 s of simulation at the manual starts. For the bus, call
  `a.advance(7, 10)` first with only `v.render` temporarily stubbed. Restore it and set
  `v.snapCamera = true` before the measurement. The logged simulation time is 6 s.
  The non-touch portrait shot follows a resize and one more step. The second portrait run
  starts at 390 × 844 with mobile and touch emulation, `touch=1` and only the main frame
  loop held. Project the first school bus at (x, 1.5, −y) through the chase camera and
  compare the screen point with the banner and map rectangles. Hide only the UI for the
  second still without stepping the frame. These screenshots test layout. They do not
  measure phone performance.
* The unobstructed stills hide the surrounding UI after measurement. For a hood still,
  call `v.setCamera("hood")` and advance one more frame. For the fallback case, before
  navigation make WebGL2's `getExtension` return null only for `WEBGL_multi_draw`.
  Check `v.qualityReport().multi_draw` and verify root membership via
  `v.scene.children[42].userData.instances.has(car)` on this revision.
* To check the outskirts, wrap `renderBufferDirect` before the profile. For each
  submitted instanced child of Surroundings, transform its geometry sphere by each
  instance matrix then the mesh world matrix. Test against the frustum from the actual
  pass camera's projection and inverse world matrices. Multiply the outside fraction by
  the submitted triangles of that draw. This counts submissions across passes, including
  repeat instances. It does not test occlusion.
* For the building estimate, walk the meshes returned by `buildBuildings(loadMap(key))`
  using [the Node loader](../scripts/k2_render_world_env.mjs). For each consecutive set
  of six vertices match the 32-bit patterns of every attribute component. Leave trailing
  vertices alone. Per mesh take the smaller of the original bytes and the unique vertex
  bytes plus four bytes per original vertex for an index. Sum over the map.
* For the detail probe use `BatchLOD([[180, 200]])`, two empty-part objects on the x
  axis and one ordinary two-level LOD in `sceneryLODs`. Update at the origin, call
  `setDetailScale(2)`, update, move 1 m along z and update again. For the export test
  enter photo mode on Low, set scale and stamp, call `compose()`, encode the returned
  source with `toBlob` as PNG and decode with `createImageBitmap`. Compare decoded
  dimensions and sample the RGB range after drawing at 16 × 10.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
The [map documentation](maps.md) describes the bundled data and its licence.
