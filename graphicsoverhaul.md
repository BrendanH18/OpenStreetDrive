# Graphics overhaul

**Active project · 12 December 2026 · [Roadmap](ROADMAP.md#graphics-overhaul)**

The [graphics audit](docs/graphics-audit.md) led to a [playable Kitsilano crossing](docs/validation/graphics-2026-12-12/README.md).
Open Drive Lab with `L` and choose **Afternoon** or **Rain at night**. The boxes below
track implementation. Tick each one when its result can be verified and link the evidence
from the relevant step. The [completion checklist](#completion-checklist) separates
the implementation checks from viewer and hardware testing.

## Proposal

Build a recognisable, illustrated Canadian streetscape around the first 40 metres of a drive.
A player should be able to glance at the screen and tell which signal applies, who might
step out and why the car slowed down. When the car stops, the details should hold up from
the hood camera, from tire contact and road wear to the path between a porch and the sidewalk.

Keep Three.js, the procedural city builders and the existing driving simulation. Spend more
of each frame on nearby people, vehicles, street edges and light. Recover that time by
simplifying distant vehicles and skipping scenery that cannot contribute to the picture.
Keep the dry afternoon readable and preserve the reflections and pools of light that make
rainy nights distinctive.

**First playable result.** Drive one Kitsilano block past
parked cars to a crossing with a person about to enter the lane. Watch the car brake. Switch
from chase to hood view and replay the approach at night in rain. Repeat on a narrow screen.
The crossing, pedestrian and reason for braking should stay legible throughout.

## Sequence and estimate

Allow **30–50 working days (6–10 weeks)** for one full-time developer with AI assistance.
Use eight weeks for planning. Review the estimate after the playable block and the first
hardware measurements. The ranges are estimates, and the visual and performance targets
below are proposed acceptance criteria.

| Order | Deliverable | Working days |
|---|---|---:|
| 1 | [Usable portrait view, trustworthy measurements and working photos](#step-1-restore-the-driving-view-and-fix-measurements) | 2–4 |
| 2 | [Playable Kitsilano block and visual standard](#step-2-build-the-playable-block) | 4–6 |
| 3 | [Less geometry in the main view, reflections and shadows](#step-3-reduce-the-geometry-drawn-per-frame) | 5–8 |
| 4 | [Lighting, weather, road surfaces and vegetation](#step-4-rework-lighting-weather-and-the-street) | 7–12 |
| 5 | [Vehicles and people](#step-5-make-vehicles-and-people-readable-in-motion) | 4–7 |
| 6 | [Local character and memory improvements across all 12 neighbourhoods](#step-6-roll-out-to-all-12-neighbourhoods) | 5–8 |
| 7 | [Device testing, replay, accessibility and final polish](#step-7-verify-the-complete-drive) | 3–5 |

## Step 1. Restore the driving view and fix measurements

The [school bus and photo checks](docs/validation/graphics-2026-12-12/README.md#the-driving-view) cover
the touch layouts, desktop coverage and decoded images. The [profiles](docs/validation/graphics-2026-12-12/README.md#frame-costs)
record two complete shadow cycles. In the [original six-second frame](docs/graphics-audit.md#a-bus-that-disappears-behind-its-own-instructions)
the bus was visible in the world and covered by its own instructions on a touch screen.

| Original touch layout | Same frame with the interface hidden for diagnosis |
|---|---|
| ![Instructions and map obscure the road](docs/validation/graphics-2026-12-11/bus-touch.jpg) | ![The bus appears just left of centre](docs/validation/graphics-2026-12-11/bus-clear.jpg) |

- [x] **Reproduce the obstruction first.** Load `?challenge=school-bus&drive=rules&seed=1&quality=high&touch=1`
  at 390 × 844. At six simulated seconds, project the bus into the viewport. The original
  point at (178, 372) falls inside the challenge banner. Add a test against the projected
  bus and the rectangles of visible panels so it remains useful when the camera changes.
- [x] **Clear the road.** Use [HUD layout state](static/js/ui/hud-layout.js) and the
  [narrow layout](static/css/hud.css). Reduce the lesson to one action with an
  expandable explanation. Collapse the map to a turn cue when space is tight and show the
  replay deck on demand. Keep speed, limit, driver state, pause, touch inputs and map
  attribution accessible. Check rotation, larger text and left-handed controls.
- [x] **Measure a complete frame.** In [the profiler](static/tests/render-profile.js),
  [SceneView](static/js/render/scene.js) and [frame statistics](static/js/render/frame-stats.js),
  give each frame an ID and record which shadow cascades ran. Count nested shadow work once.
  Check that main, mirror, shadows, depth prepass and post-processing sum to the same
  frame's calls and triangles. Record at least two complete four-frame cycles after warm-up.
- [x] **Repair detail scaling.** Give [BatchLOD](static/js/render/batching.js) and ordinary
  levels of detail a shared scale and reporting interface. Rescale both transition distances,
  invalidate cached camera positions and count visible instances by level. Cover a stationary
  camera, a jump, photo mode and a parked vehicle joining traffic.
- [x] **Repair [photo export](static/js/ui/photo-mode.js).** Preserve the rendered
  pixels before restoring the live canvas size. Decode plain, stamped, framed and cropped
  output at 1× and 2×. Confirm a plain 480 × 300 capture at 2× contains the scene at
  960 × 600. Check Save, Copy, Share where supported, and the gallery.

**Pass when** the bus, instructions and controls are visible together, the desktop HUD still
leaves at least 75% of 1440 × 900 clear, pass totals reconcile, both detail paths respond
and the decoded photos have the requested dimensions and scene content.

## Step 2. Build the playable block

See the [West 8th timing, stills and motion clips](docs/validation/graphics-2026-12-12/README.md#the-crossing)
and the [night and hood comparisons](docs/validation/graphics-2026-12-12/README.md#the-view-through-the-windshield).
The recorded timing and visual inspection establish what is on screen. A viewer
who has not seen the drive still needs to identify the crossing and first brake.

- [x] **Choose a repeatable approach.** Save the map, seed, start pose, route, crossing,
  actor timing and replay timestamp. Use an on-lane drive for art review. Keep the
  [pedestrian pose](docs/graphics-audit.md#a-camera-stress-case-hiding-in-the-benchmark)
  for comparisons with the November profiles. Capture a slow turn past a pole as well.
- [x] **Establish the look.** Give one car a convincing rear silhouette, tire contact and
  legible lamps. Join the driveway, curb ramp, gutter and sidewalk. Connect a front door
  to the street. Vary the canopy so the crossing stands out against a quieter background.
  Use reusable generator rules that work beyond this block.
- [x] **Protect the chase view.** In the [chase camera](static/js/render/chase-camera.js),
  test the path from car roof to camera. Shorten or lift smoothly around foreground
  obstructions, ease back after clearance and reset on replay seeks. Preserve genuine
  occlusion from the driver's viewpoint. Check reduced motion and the independent hood camera.
- [x] **Review the drive.** Record the same approach in dry afternoon, wet night, fog
  and snow, in both cameras. Compare the views with decision overlays on and off. Check
  a phone layout alongside the desktop view.

**Pass when** a viewer can point to the governing control, identify the person and say when
braking starts without opening Insights. Keep paired stills and motion clips as the visual
reference for the remaining work. Correct framing or contrast here before expanding the style.

## Step 3. Reduce the geometry drawn per frame

Use the [recorded measurements](docs/validation/graphics-2026-12-11/measurements.json) to
find the expensive scenes. Capture fresh, matched baselines with the corrected counters
before changing geometry. Compare one change at a time under identical conditions.

The [matched frames](docs/validation/graphics-2026-12-12/README.md#frame-costs) meet all four numeric targets.
The [trials](docs/validation/graphics-2026-12-12/README.md#trials-behind-the-choices) cover parked groups,
per-car detail, snowbank sections and backdrop cells. Rain uses more calls, including
the cost of keeping shadow casters in the scene during reflections. The
[Kitsilano start](docs/validation/driving-cost-2026-12-13/README.md) now shares tree and
car batches across the map centre and skips empty areas around the neighbourhood.
The first dry High frame took 299 calls with multi-draw, including all three shadow maps. Batching the
distant city brought it to 275 on 19 December, with the [yards](docs/validation/livelier-streets-2026-12-19/README.md) included.
With the [21 December work](docs/validation/graphics-overhaul-2026-12-21/README.md#the-first-frame) it takes 277: by
day the back yards' ground is the only new draw, and a night frame adds two more on High and one on Low.
The traced CPU times vary between runs with identical geometry. Check those costs in Step 7.
The [parked pickup](docs/validation/graphics-2026-12-12/README.md#changing-parked-detail)
shows all three distance changes on a dry afternoon and in wet night reflections.
The [door and pull-out drives](docs/validation/graphics-2026-12-12/README.md#pulling-away-and-opening-a-door)
check the transition to a moving vehicle and back through replay.

- [x] **Parked vehicles first.** At the Kitsilano start, paint and glass accounted for
  53% of submitted triangles by day and 58% on the rainy night. In [parked batches](static/js/render/parked-batch.js)
  and [car geometry](static/js/render/cars.js), use projected size to switch from a full
  body to a simple shell and then a silhouette. Preserve wheels, doors, colour and position
  through a pull-out. Check for popping on approach and in mirrors.
- [x] **Test the fallback independently.** With `WEBGL_multi_draw` disabled, the dry start
  reached 24.98 million triangles. Try smaller cells than the current 360 m groups and
  simple shadow shapes. Measure CPU time and draw calls alongside triangle counts.
- [x] **Split [snowbanks](static/js/render/snowbanks.js).** Compare 50, 100 and 200 m cells.
  Share boundary positions and normals, keep the narrowing edge exact and check both
  directions of travel. Test a coarser shadow shape separately.
- [x] **Cull [outskirts](static/js/render/surroundings.js) and [reflections](static/js/render/reflection.js).**
  Use tighter bounds and simpler distant shapes in wet and foggy views. Test each camera
  separately. A building behind the camera can still cast a visible shadow. Include a low
  sun, a map edge, a mirror edge and a camera cut.

**Pass when** matched full-cycle means meet the targets below without new gaps, flicker,
missing shadows or disappearing vehicles. Record the cost of any extra draws.

| Matched case | Target relative to the fresh baseline |
|---|---|
| High snow, historical pedestrian pose | At least 30% fewer submitted triangles |
| High rain, same pose | At least 20% fewer submitted triangles |
| Dry Kitsilano start without multi-draw | At least 50% fewer parked-vehicle triangles across passes |
| High dry, historical pose with multi-draw | Retain the existing target of fewer than 300 calls |

## Step 4. Rework lighting, weather and the street

The first [wet and dry night checks](docs/validation/graphics-2026-12-12/README.md#the-view-through-the-windshield)
cover the white vehicle in the beam, bloom and the road under the hood. The
[reflection comparisons](docs/validation/graphics-2026-12-12/README.md#trials-behind-the-choices)
cover low sun, the edge of the map and camera cuts. The
[snow checks](docs/validation/graphics-2026-12-12/README.md#snow-at-crossings)
measure the visibility of road paint over junction fills. Compare the
[weather changes](docs/validation/graphics-2026-12-12/README.md#changing-light-and-weather)
in both views and the [four tyre paths in the snow](docs/validation/graphics-2026-12-12/README.md#following-the-tyres-around-the-corner).

See the [morning and afternoon views](docs/validation/graphics-2026-12-12/README.md#sun-and-shade)
on all three settings, with close views of the walker and measurements of the
extra shade under the cars. A [slow turn across the wires](docs/validation/graphics-2026-12-12/README.md#across-the-canopy)
checks how the leaf edges look in motion and when exported.

On 21 December street lamps began to [light the house fronts](docs/validation/night-streets-2026-12-21/README.md),
yards and trunks along residential streets. Porch lamps light their porches, lit rooms spill light under their windows,
and low cloud glows over the city on wet, foggy and snowy nights. [Lawns](docs/validation/natural-lawns-2026-12-21/README.md)
vary from lot to lot without repeating, greener by curbs and hedges and worn by the walks, and
[side and back yards](docs/validation/back-yards-2026-12-21/README.md) fill the lots behind the houses just after the
first frame. The hood view looks out past [A-pillars, a dashboard and the cowl](docs/validation/driver-seat-2026-12-21/README.md).
On 27 December [property outlines](docs/validation/lot-lines-2026-12-27/README.md) began to guide garden edges,
shared fences and lawn colour in Kitsilano and Mount Pleasant. Where the street and property outlines
disagree, the gardens keep the estimate between neighbours. On 30 December
[parking lot entrances](docs/validation/lot-entrances-2026-12-30/README.md) joined the sidewalk on bends, with a dip in the
walk where it meets the curb, and lawns began to wear along the lots' paving.

- [x] **Set a material reference.** Compare asphalt, concrete, foliage, skin, glass and
  paint in direct sun and shade. Tune sky, fill and direct light together. Add restrained
  contact under tires, feet, hedges and buildings. Check for double-darkening on Ultra.
- [x] **Join the street surfaces.** In [roads](static/js/render/roads.js) and
  [textures](static/js/render/textures.js), connect markings, tactile paving, curb cuts,
  drains and driveway aprons. Follow the existing street dimensions and ground draw order.
  Keep stop lines and the drivable footprint fixed.
- [x] **Tune the night drive.** Adjust headlights, beams, lamp emitters, halos and bloom in
  that order. Recheck the [white pickup in the rain](docs/validation/graphics-2026-12-11/rain-hood.jpg).
  Preserve bumper and curb edges in the beam and separate red, amber and white signals.
- [x] **Give each weather condition a distinct surface.** Pool rain near gutters, soften
  the distance in fog and break up snow with turn wear and dirty shoulders. Keep feet and
  painted crossings distinguishable. Check moving wipers, wet reflections and shadow changes.
- [x] **Vary [vegetation](static/js/render/trees.js) by block.** Vary trunk angles, crown
  height, spacing and planted edges. Keep ramps, doorways and sightlines clear. Match leaf
  coverage across detail changes and inspect a slow pan for shimmering wires and foliage.
  The ground between the sidewalk and the buildings is [planted per city](docs/reference/graphics.md#yards-and-parking-lots)
  and stays under 1 m and out of drivers' sight lines.

**Pass when** the pilot drive stays readable through light and weather transitions on all
three quality settings. Compare a stopped frame and a moving clip. Recheck Step 3's budgets.

## Step 5. Make vehicles and people readable in motion

See the [six models in white and graphite](docs/validation/graphics-2026-12-12/README.md#the-six-garage-models)
and the four lamp states in daylight and rain. The
[recorded crossing](docs/validation/graphics-2026-12-12/README.md#the-crossing) pairs
the driver's reason for slowing with the car's actual braking. The
[replay check](scripts/browser_driving_view.py) compares the lamps, wheel travel
and both driving cues at the same instant after a seek. The
[eight-metre comparisons](docs/validation/graphics-2026-12-12/README.md#people-at-eight-metres)
show the adult, child, guard, flagger and cyclist, with the same camera height and lens.
For an independent viewing, use the [eight shuffled clips and response sheet](docs/validation/graphics-2026-12-12/recognition/README.md).
The matching drive data and answer key follow the questions.

- [x] **Finish the six vehicle styles.** Extend the [body shapes](static/js/render/car-loft.js)
  with stronger bumper breaks, plate recesses, glass depth and distinct rubber, paint and
  trim. Keep small details close to the camera. Review light and dark paints from behind.
- [x] **Show the actual vehicle state.** Compare coasting, braking, indicating and reversing
  side by side, including wet night. Verify wheel steering, door openings and parked-to-moving
  transitions across cameras and during replay.
- [x] **Improve [people](static/js/render/people.js).** Anchor the planted foot, refine
  shoulders and hands, and smooth stride transitions. Compare a child, adult, cyclist,
  crossing guard and worker at the same distance. Use recorded actions for gestures.
- [x] **Keep explanations readable.** Let people and signals remain visible through route
  guidance. Put the immediate reason for braking in the driving view and detailed
  [candidate overlays](static/js/render/overlays.js) in review. Preserve shape cues alongside colour.

**Pass when** viewers can distinguish vehicle states and identify the moving road user
in shuffled before-and-after clips. Check the same instant after a replay seek. No visual
change should imply an action the driver or actor never took.

## Step 6. Roll out to all 12 neighbourhoods

[Building buffers](docs/validation/graphics-2026-12-12/README.md#building-buffers) fell by 23.8% in Ottawa
including the new street detail. All 12 neighbourhoods have measurements on both paths.
The [street review](docs/validation/graphics-2026-12-12/cities/README.md) pairs a residential street
and a local feature on each map, with camera locations, memory estimates and follow-ups.
Compare the [entrances in Montréal and Winnipeg window trim](docs/validation/graphics-2026-12-12/README.md#doors-windows-and-planting)
and the [commercial streets in Kitsilano, Toronto and Calgary](docs/validation/storefronts-2026-12-13/README.md)
with the same views before the details were applied.
The [13 December follow-ups](docs/validation/street-follow-ups-2026-12-13/README.md) add the
Halifax harbour edge, softer conifers, spaced roadside fixtures, roof trim that clears the
windows and varied tower balconies. Buildings no longer reach onto the street on any map.
[Cold starts and restarts](docs/validation/graphics-2026-12-12/README.md#loading-and-changing-conditions)
include the first draw and three rounds of changes in Kitsilano and Ottawa.
The [startup report](docs/validation/startup-2026-12-13/README.md) now records both
controls ready and the first frame submitted, with the shader and buffer costs.
The [startup shaders](docs/validation/steady-frames-2026-12-14/shader-precompile/README.md) now
compile before the first frame, and [module loading](docs/validation/steady-frames-2026-12-14/module-loading/README.md)
takes about half the time over a slow link.
[Houses up close](docs/validation/house-detail-2026-12-21/README.md) have set-back windows, corner boards,
foundations, gutters and painted front doors, for 1.8% more building buffers in Ottawa.
[Porch doors](docs/validation/porch-doors-2026-12-30/README.md) match them since 30 December, and no window is cut at a
corner, jog or bend.
[Measured together](docs/validation/graphics-overhaul-2026-12-21/README.md#opening-a-street) with the rest of the
21 December work, a street opens no later than before it: pictures that need no map are painted in a worker while the
map downloads, and the lawn field is worked out in another.
On 27 December [Montréal's stairs](docs/validation/montreal-stairs-2026-12-27/README.md) began to turn up
to a balcony door. The [startup measurements](docs/validation/street-start-2026-12-27/README.md) cover the
earlier yard planning, waterfront search, seated driver and shader preparation in the same street build.
Since 30 December [less lighting code to compile](docs/validation/first-picture-2026-12-30/README.md) brings the first picture
on Low in rain about a second sooner in Chromium's software WebGL.
Keep the hardware check open until the target devices have comparable runs.

- [x] **Extend the generators.** Use [building](static/js/render/buildings.js) and
  [city identity](static/js/render/city-identity.js) rules for frontage, entrances, windows,
  trim and planting. Try porch paths in Kitsilano, closely spaced doors in Montréal and
  projecting masonry surrounds that recess the glass in Winnipeg. Keep unsurveyed
  detail visibly stylised.
- [x] **Reduce building memory.** Start with Ottawa. Index identical vertices across
  compatible faces, preserving seams, normals and materials. The audit's offline experiment
  estimated a 30.1 MiB saving there. Measure the actual buffers again after batching.
- [x] **Check loading and restarts in software WebGL.** Record when controls are ready,
  time the first draw, count linked programs and uploaded buffer bytes, and track memory
  through repeated weather and camera changes.
- [ ] **Check startup on the target hardware.** Time the first controllable frame, shader
  preparation and uploads. Prioritise the street, controls and actors. Stage distant
  decoration only where profiling shows a stall. The
  [device check](docs/render-performance.md#device-check) (`?check=1`) records the startup of the page it
  runs on, which opens paused. Keep this open until a result from a phone and one from a Mac are linked.
- [x] **Review every [bundled map](docs/maps.md).** Record a residential street and a
  demanding local view per map. Include downtown, waterfront, bridge, park and boundary
  cases where present. Save the location, screenshots, peak estimate and any follow-up.

**Pass when** all 12 maps have review records, local streets are distinguishable and there
are no new startup stalls or missing controls. Target 15% less Ottawa building geometry
storage, measured with the same builder and accounting method on both revisions.

## Step 7. Verify the complete drive

The [three browser matrices](docs/validation/street-start-2026-12-27/README.md#browser-matrices)
passed all 12 conditions each in Chromium. The [driving and recovery checks](docs/validation/graphics-2026-12-12/README.md#the-driving-view)
cover touch, text size, replay, photo export and graphics loss. The [two drives without multi-draw](docs/validation/graphics-2026-12-12/README.md#repeating-the-drive-without-multi-draw)
match the standard path at every shared time in the recorded driving state. The
[static demo check](docs/validation/graphics-2026-12-12/checks.json) loaded the wet night
drive and played all seven recordings without requesting any external assets.

The [Replay Studio review](docs/validation/replay-studio-2026-12-24/README.md) follows an eight-second cut
of West 8th from Rewind to the decoded video. It also records the wheel camera's view of the road,
the profile shot over the parked lane and the check for returning to the same instant of replay.
The [31 December follow-up](docs/validation/replay-studio-2026-12-31/README.md) checks overhead,
roadside and moving cameras, matching the captions and speed to a cut, restoring drafts and
saving stills without the guides. It also covers Photo mode's new wide and vertical crops.
The [driving view comparison](docs/validation/street-2026-12-31/README.md) follows the turn at Yew
from the driver's seat, then returns to West 8th at night to check the rain on the car and road.
Use **All scenes** in Drive Lab to repeat the drives under different conditions.
The [Firefox check](docs/validation/street-start-2026-12-27/firefox.md) covers manual driving in rain
and dry weather with the yard worker and the hood and chase cameras.

The [driving interface review](docs/validation/driving-ui-2026-12-12/README.md)
covers Drive Lab, turn cues, the library and Settings at phone and desktop sizes.
Use [Drive timing](docs/render-performance.md#timing-on-the-device) on a phone
to collect the warm and sustained samples without a remote console.
The [viewer check](docs/reference/graphics.md#viewer-check) plays the recognition clips
in the browser and exports each viewer's answers for tabulation.

- [x] **Exercise the browser matrix.** Run Low, High and Ultra in dry weather, rain, fog
  and snow. Use the [renderer and UI matrices](scripts/test_browser_pages.py) and
  [accessibility matrix](scripts/test_500_input-a11y_browser.py). Repeat representative
  drives with multi-draw available and unavailable. Check the static demo and gallery offline.
- [ ] **Measure real devices.** Use the [whole-drive readout](docs/render-performance.md#timing-a-visible-drive).
  Identify the hardware, browser, resolution and power mode.
  Measure a cold start, a warm 60-second route and ten minutes of sustained driving.
  Record median, p95 and p99 frame intervals, stalls over 50 ms, GPU time where available,
  memory and simulated seconds per wall second. Include WebKit on Mac and a physical phone.
  The [Safari runs on an M5 MacBook Pro](docs/validation/webkit-mac-2026-12-14/README.md)
  cover the Mac on battery. A mains-power repeat and a physical phone remain. Use the
  [device check](docs/render-performance.md#device-check) for both. One tap drives the same streets on Low and
  High, then ten minutes on the judged setting. Compare the two exports with
  [the offline report](scripts/device_check_report.mjs) and keep this open until a result from each is linked.
  Since those runs, the [loading, shader and frame-spike fixes](docs/validation/steady-frames-2026-12-14/README.md)
  have landed, so repeat the cold start as well. Exports now record the work in each slow frame.
  [Garbage collections are shorter](docs/validation/less-garbage-2026-12-19/README.md) too, which only the
  ten-minute drive can show.
- [ ] **Calibrate quality.** Start with 60 fps desktop High and 30 fps mobile Low as goals,
  with p95 frame intervals at or below 20 ms and 35 ms respectively. Protect road-user visibility and
  explicit quality choices. Low's [distant geometry and shadows](docs/validation/low-detail-2026-12-19/README.md)
  now cost about half as many triangles, with the first 40 m unchanged. No device has timed the difference yet.
  Phones and tablets with no saved choice start on Low (owner, 19 December 2026).
  Document any revised targets with measurements from the reference devices.
- [x] **Exercise recovery and accessibility.** Rotate the phone, enlarge text, use touch,
  keyboard and gamepad, enable reduced motion and high contrast, pause, seek, change
  quality, export a photo and trigger WebGL context loss. Verify a usable recovery path.

**Pass when** the evidence below is complete. Boat's software WebGL measurements establish
render submissions and correctness. Hardware timings require the device runs above.

## How to verify changes

Follow the project's [targeted checks](AGENTS.md#checking-work). Capture the baseline
before editing a renderer. For changes to shared renderers, the adapter or a feature view,
run the [scene graph comparison](docs/feature-interface.md#running-the-render-comparison)
before and after. Review each intentional difference and investigate every unexplained one.
Keep feature-specific work in its registered view.

Use the [audit reproduction procedure](docs/graphics-audit.md#reproduction) for the original
profiles and the [additional probes](docs/graphics-audit.md#additional-probes) for the driving
start, fallback and touch cases. For new cost comparisons keep the viewport, pose, time,
seed, weather, browser and device fixed. Record the revision and effective quality for both
runs. Save the evidence in a dated folder under `docs/validation/` and link it here.

Preserve simulation, perception, collision shapes, street geometry used for driving, routing,
benchmark results and replay state. Changes to a visual effect must leave the driver's
inputs and decisions intact. CI runs the full standard suite. Run the extended graphics
matrices and hardware checks separately.

## Completion checklist

- [x] Review the crossing and braking cues against the recorded drive in both cameras and all four weathers.
- [ ] Verify that new viewers can identify the crossing, braking and road users in the motion clips.
- [x] The school bus stays visible with touch controls. Desktop, portrait and landscape layouts pass.
- [x] Frame counters, detail scaling and photo export have regression tests.
- [x] Matched profiles show the geometry and memory results on both render paths.
- [x] All six vehicle styles, representative people and all 12 neighbourhoods have been reviewed.
- [x] Renderer, UI and accessibility checks pass all 12 combinations with no WebGL or page errors.
- [x] Record the replay comparisons and static demo checks, including the gallery.
- [ ] Check startup stalls on the target devices and record hardware results and remaining limitations.
- [ ] Link the final evidence in the [roadmap](ROADMAP.md#graphics-overhaul), mark the overhaul
  complete and reassess the paused work.
