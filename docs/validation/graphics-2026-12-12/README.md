# West 8th Avenue · 12 December 2026

[Drive the crossing](http://localhost:8322/?showcase=crossing&quality=high) · [Rain at night](http://localhost:8322/?showcase=crossing&quality=high&weather=rain&time=night) · [Snow](http://localhost:8322/?showcase=crossing&quality=high&weather=snow&time=afternoon) · [Turn onto West Broadway](http://localhost:8322/?showcase=turn&quality=high)

Start the [local app](../../../README.md). On the Drive Lab welcome screen, choose
**Afternoon** or **Rain at night** under **The crossing on West 8th**. Press `L`
to return there. Press `C` or tap the camera button twice to go from chase through
the driver's seat to the hood. Watch for the pedestrian crossing from the left
and the sign on the right.

The [crossing notes](#the-crossing) include a 26 December update after parking bays
on the stripes were removed. The original 12 December review below shows the earlier
parking layout and welcome screen ([desktop](lab-desktop.jpg), [phone](lab-phone.jpg),
[320 px](lab-dark-320.jpg) and [light theme](lab-light-390.jpg)).

| West 8th at 10.5 seconds before the changes | Same drive and lens with the new artwork |
| --- | --- |
| ![The original blue sedan approaching the crossing](before-chase.jpg) | ![The updated sedan with a person crossing between the parked cars](after-chase.jpg) |

[Watch all four moments side by side](recognition/compare.mp4) · 14 seconds · original on the left

**Find a comparison**

- [Crossing and turn videos](#the-crossing) · [Phone and desktop controls](#the-driving-view) · [Replay](#reviewing-the-same-moment) · [Viewer check](recognition/README.md)
- [People and bikes](#people-at-eight-metres) · [Cars and signals](#the-six-garage-models) · [Opening doors](#pulling-away-and-opening-a-door)
- [Night lighting](#the-view-through-the-windshield) · [Snow](#snow-at-crossings) · [Sun and shade](#sun-and-shade) · [All 12 neighbourhoods](cities/README.md)
- [Frame costs](#frame-costs) · [Building memory](#building-buffers) · [Loading](#loading-and-changing-conditions) · [Test results](#browser-and-device-checks) · [Reproduction](#reproduction)

**Scope of this review.** I checked the crossing, sign and braking cues in the captures
and compared them with the recorded drive. An [independent viewer check](#checking-what-a-viewer-can-see) is still open.
The daylight
and wet-night drives use a touring sedan, a known crossing and the Rules driver.
The camera and street work applies to ordinary drives too. The [measurements](#frame-costs)
come from software WebGL. Physical phone, Mac WebKit and sustained GPU timing results
remain open. The [condition changes](#changing-light-and-weather) hold the crossing
at a single pose. The [videos](#the-crossing) show the uninterrupted approach
in each weather.

The [12 December source record](source.json) identifies the JavaScript, styles, page, tests,
vendor code and capture tools by Git object ID. The original profiles, driving videos,
browser matrices and replay checks use those application sources. The welcome
photograph was refreshed from the new daylight drive. Earlier art studies and
experiments below record the intermediate changes they tested. These captures precede
the live brake lamp correction for fast displays. The [motion check](../../../scripts/test_5k_render-actors_motion.mjs)
checks the lamp against the **Braking** cue's activation threshold at 60, 144, 180 and 240 Hz.

The [captured pose](still.json) matched exactly on the two revisions, including the lens,
the pedestrian's position and stride phase and the driver's choice. These two stills use
the same paused Watch drive, reset camera, fixed exposure settling time and hidden overlays.
Compare the [earlier hood](before-hood.jpg) and [updated hood](after-hood.jpg) as well.
The videos below use the moving camera and show the windshield in hood view.
These drives use the bundled Kitsilano map. The [street review](cities/README.md)
covers all 12 neighbourhoods. The [original audit](../../graphics-audit.md)
and the [implementation guide](../../../graphicsoverhaul.md) give the starting point and criteria.

## The crossing

The [bookmarks](../../../static/js/ui/graphics-drive.js) build ordinary Watch scenarios. The
West 8th drive uses seed 116 on lane `e149:0`, 111 m along the lane at
(−728.4422, 1.4359) m, heading 3.11226 radians. The marked crossing `x8523090445` is
at 189.3244 m. The goal is 58 m beyond it. Station is measured in the direction of travel.
There are parked vehicles, a seeded crowd and no moving traffic. Rules makes its own choices.

The [60 Hz check](../../../scripts/test_graphics_drives.mjs) follows `ped_7` from the
sidewalk through the crossing. The person starts on tick 398 (6.63 s). The brake column
marks the first tick with longitudinal acceleration below −0.6 m/s². It is a repeatable
point for examining the approach. Weather can also be limiting the car's speed.

**26 December update.** Parking bays now leave the full 3 m width of the crossing
clear. In daylight, compare the [approach at 9.5 s](crossing-2026-12-26/crossing-dry-9.5-chase-hud.jpg)
with the [view through the windshield at 10.5 s](crossing-2026-12-26/crossing-dry-10.5-hood-hud.jpg).
The pedestrian is visible from both cameras. The dry, rain and fog clips below
show the 12 December parking layout. Their entry, brake and clearance ticks still
match the current drive, though the car's path can differ between those ticks.

| Weather and local time | Brake tick | First brake | First frame showing Braking | Person clear | Motion, chase on the left |
| --- | ---: | ---: | ---: | ---: | --- |
| Dry, 15:30 | 512 | 8.53 s | 8.58 s | 17.93 s | [Daylight](crossing-dry.mp4) |
| Rain, 22:30 | 407 | 6.78 s | 6.83 s | 17.45 s | [Wet night](crossing-rain.mp4) |
| Fog, 15:30 | 621 | 10.35 s | 10.42 s | 17.93 s | [Fog](crossing-fog.mp4) |
| Snow, 15:30 | 773 | 12.88 s | 12.92 s | 19.08 s | [Snow, 26 December](crossing-2026-12-26/crossing-snow.mp4) |

The recordings sample the instruments at 12 Hz. In every weather the first
**Braking** cue fell within one recorded frame of the first brake tick.
The videos hide the interface for the camera comparison. The stills below
include the cue and both cameras' traces are compared before saving.

The driver completed all four routes without collisions. **Pedestrian ahead** follows a
conflict in the driver's current perception. **Braking** follows the car's actual
deceleration and the brake lamps. Watch the two cues independently. In daylight the driver
briefly coasts while the pedestrian is still in view. Neither cue reads a script or timer.

| At 10.5 s | Chase | Hood | With decisions drawn |
| --- | --- | --- | --- |
| Dry | [Chase](crossing-dry-10.5-chase.jpg) | [Hood](crossing-dry-10.5-hood.jpg) | [Chase](crossing-dry-10.5-chase-decisions.jpg) · [Hood](crossing-dry-10.5-hood-decisions.jpg) |
| Wet night | [Chase](crossing-rain-10.5-chase.jpg) | [Hood](crossing-rain-10.5-hood.jpg) | [Chase](crossing-rain-10.5-chase-decisions.jpg) · [Hood](crossing-rain-10.5-hood-decisions.jpg) |
| Fog | [Chase](crossing-fog-10.5-chase.jpg) | [Hood](crossing-fog-10.5-hood.jpg) | [Chase](crossing-fog-10.5-chase-decisions.jpg) · [Hood](crossing-fog-10.5-hood-decisions.jpg) |
| Snow, 12 December | [Chase](crossing-snow-10.5-chase.jpg) | [Hood](crossing-snow-10.5-hood.jpg) | [Chase](crossing-snow-10.5-chase-decisions.jpg) · [Hood](crossing-snow-10.5-hood-decisions.jpg) |
| Snow, 26 December | [Chase](crossing-2026-12-26/crossing-snow-10.5-chase.jpg) | [Hood](crossing-2026-12-26/crossing-snow-10.5-hood.jpg) | [Chase](crossing-2026-12-26/crossing-snow-10.5-chase-decisions.jpg) · [Hood](crossing-2026-12-26/crossing-snow-10.5-hood-decisions.jpg) |

In the 26 December snow clip **Pedestrian ahead** appears at 8.58 s. At 12.5 s
it is still the only warning
([chase](crossing-2026-12-26/crossing-snow-12.5-chase-hud.jpg) · [hood](crossing-2026-12-26/crossing-snow-12.5-hood-hud.jpg)).
The centre lamp and **Braking** first appear together at 12.92 s
([chase](crossing-2026-12-26/crossing-snow-12.9167-chase-hud.jpg) · [hood](crossing-2026-12-26/crossing-snow-12.9167-hood-hud.jpg)).
All 90 [frame pairs](crossing-2026-12-26/motion.json) matched the separate 60 Hz
drive on the car's pose, speed, acceleration, choice and pedestrian position.

In the [12 December snow drive](crossing-snow.mp4), the door of `parked_956`
opened on tick 716. Rules braked on tick 727 and slowed to
[16 km/h at 12.5 seconds](crossing-snow-12.5-chase-hud.jpg). The pedestrian cleared
on tick 1076. Replaying the old parking layout with only that door kept shut
reproduced the new car and pedestrian trajectories through arrival on tick 1984.

The [12 December daylight view at 9.5 seconds](crossing-dry-9.5-chase-hud.jpg)
shows the pedestrian emerging from behind a dark parked vehicle on the left.
By 10.5 seconds Rules is down to 2.69 m/s. The [11.5-second view](crossing-dry-11.5-hood-hud.jpg)
shows the crossing through the windshield. At [10.5 seconds in rain](crossing-rain-10.5-chase-hud.jpg)
and [11.5 seconds in fog](crossing-fog-11.5-chase-hud.jpg) the lamp and both cues are on.

Watch the change through the windshield at night. At [7 seconds](crossing-rain-7-hood-hud.jpg)
the driver has selected `stop_for_pedestrian` and is braking at 29 km/h. A wiper is
crossing the glass. By [11.5 seconds](crossing-rain-11.5-hood-hud.jpg) the car is
travelling at 6 km/h with almost zero acceleration. The brake lights have gone out
and **Pedestrian ahead** is still on. The yellow umbrella has moved from the far
pavement onto the stripes.

[Watch the right turn](turn-dry.mp4) from Yew onto West Broadway. This drive uses
seed 18, starting 80 m along `e297:0` and continuing along `e392:1` and `e252:1`
to station 52 m. Compare [the approach](turn-dry-8-chase.jpg) with
[the corner](turn-dry-11-chase.jpg) and [the hood view](turn-dry-11-hood.jpg).
The chase rig tests its path against buildings, solid roadside objects and the
height of the canopy. The hood rig stays attached to the vehicle. Reduced motion
removes camera easing. A discrete replay seek drops a shortened camera arm and
uses the restored speed and direction.

### Repeating the drive without multi-draw

The [wet crossing](fallback-rain.mp4) and [turn](fallback-turn.mp4) use the same
routes with the browser's `WEBGL_multi_draw` extension hidden before startup.
The [12 December motion record](motion.json) includes a sample every half-second for the
crossings, the shortest camera arm, its largest change in one frame, frame counts and file hashes. The times in the
record are measured from the start of the drive. The crossing clips begin at
6.5 seconds on the standard path and 8 seconds on the fallback. The turn starts
at 7 and 8 seconds respectively.

The seven original videos decoded into 540 pairs. Each side had a brightness range
of at least 163 on a 0–255 scale in every 80 × 50 greyscale sample. No two
consecutive samples on either side were identical. The fallback clips
matched the driving state, lens and arm extension at all 108 shared times.
In four rainy frames the chase positions differed by up to 3.11 × 10⁻¹⁵ m.
All the other camera coordinates matched exactly.

The chase arm stayed fully extended on both routes, including as the car
passed the signal pole. The [camera tests](../../../scripts/test_k3_render_cameras.mjs)
force an obstruction into the path, check the camera's approach and return,
then seek the replay and check the hood view independently.

## The driving view

| Six seconds into the school-bus challenge at 390 × 844 | Same time and size in the new layout |
| --- | --- |
| ![The lesson and map cover the school bus](../graphics-2026-12-11/bus-touch.jpg) | ![The bus is visible beyond the car, with the action above it and controls below it](school-bus-390-100.jpg) |

[Open the test drive](http://localhost:8322/?challenge=school-bus&drive=rules&seed=1&quality=high&touch=1).
At six seconds the bus projects to (178, 372) and its body occupies x 169–185 and y 363–381.
The [browser regression](../../../scripts/browser_driving_view.py) projects the body from
the current camera and checks for covered controls, overlapping panels and hit targets.
Expanding the lesson, closing the map without choosing a destination, opening the menu and
returning from replay all work with the drive held at that same instant.

- Portrait and landscape passed at [100%](school-bus-844-100.jpg) and with left-handed
  controls at [150% portrait](school-bus-390-150.jpg) and [150% landscape](school-bus-844-150.jpg).
  The same test covers large controls at 600 × 960, compact controls at 640 × 400 and
  740 × 360 and closing the landscape map by touch in focus mode.
- A notice above the instruments used to cover the bus at x 147, y 247 on a
  320 × 568 phone. The test holds **SCHOOL BUS · RED LIGHTS FLASHING · STOP**
  with a repeat count of two. It fits below the lesson in [portrait](notice-320.jpg)
  and at [150% text size](notice-large.jpg). After rotation it sits below the
  instruments in [landscape](notice-568.jpg).
- At 960 × 700, 1024 × 768, 1060 × 850 and the touch sizes, switching **Braking**, **Pedestrian ahead** and a
  one- or two-digit speed leaves the horizontal position of the speed readout unchanged.
  Showing and dismissing a notice or the pause card leaves **Rewind** and the speed in place.
- At 1440 × 900, [free driving](desktop.jpg) left **83.8%** clear and the
  [expanded challenge](challenge.jpg) **78.8%**. The [measurement](coverage.json)
  takes the union of the visible panels on the project's four-pixel grid.

Compare the live instruments at 10.5 seconds in rain. These stills use
`--quick --hud`. Physics advances from the start. The recorder skips early GPU
draws and renders four lead-in frames before the picture. The decision overlay
is enabled so a line across the walker or the sign would be visible.

| Layout | Chase | Hood |
| --- | --- | --- |
| 1440 × 900 | [Desktop](wide-chase.jpg) | [Desktop](wide-hood.jpg) |
| 844 × 390 with touch | [Landscape](landscape-chase.jpg) | [Landscape](landscape-hood.jpg) |
| 390 × 844 with touch | [Portrait](phone-chase.jpg) | [Portrait](phone-hood.jpg) |

West 8th extends past the western edge of the Kitsilano extract. At
[x = −793.49 m](map.json) the car is 67 m west of the original limit. Both
[the following map](follow.png) and [the overview](overview.png) keep its arrow
on the road. The darker margin cannot be picked. The keyboard cursor stays on
the same street if a route changes while the map is open.

The [photo test](../../../scripts/browser_photos.py) saved eight PNGs per quality
from a 480 × 300 live view. All [24 saved images](photos.json) were opaque.
The check decodes the gallery images and checks the scene inside the frame, the
stamp, the white border and restoration of the live view. It also decodes
the PNG sent to Copy and the file sent to Share. The operating system clipboard and
share sheet are substituted at the browser boundary.

| Output | 1× pixels | 2× pixels |
| --- | ---: | ---: |
| Plain and stamped | 480 × 300 | 960 × 600 |
| Framed | 502 × 322 | 1002 × 642 |
| Square crop | 300 × 300 | 600 × 600 |

The browser triggered `WEBGL_lose_context` during photography and replay. During a three-second
photo countdown it returned focus to **Reload graphics**, closed the viewfinder and
cancelled the timer. No stray download arrived past the deadline. Reloading produced
a fresh drive at the same quality. During playback it paused the recording, disabled
the replay slider and blocked Space. Holding Enter while focus moved to the reload
button left the page in place. Choosing **Reload graphics** starts the drive over.

## Reviewing the same moment

| Wet night, 10.5 seconds | Chase | Hood |
| --- | --- | --- |
| 390 × 844 | [Portrait chase](replay-390-chase.jpg) | [Portrait hood](replay-390-hood.jpg) |
| 960 × 600 | [Compact chase](replay-960-chase.jpg) | [Compact hood](replay-960-hood.jpg) |
| 1024 × 768 | [Tablet chase](replay-1024-chase.jpg) | [Tablet hood](replay-1024-hood.jpg) |
| 1280 × 600 | [Laptop chase](replay-1280-chase.jpg) | [Laptop hood](replay-1280-hood.jpg) |

In **Rain at night**, drive past 11 seconds and select **Rewind**. Pause at 10.5 seconds.
**Replay** shows the recorded state even though physics is paused. Use **Return to drive**
to resume from the latest checkpoint. Moving the slider leaves the simulation recording intact.

At 960 × 600 the trip panel used to cover the pedestrian's head and upper body in hood
view. On the phone the head was just outside the viewport. The compact controls and
wider portrait hood lens put the person at x 77 and the sign at x 334 on the phone.
The [regression check](../../../scripts/browser_driving_view.py) projects the person's
feet, torso and head and the centre of the sign. It checks the camera depth range,
the opaque parts of the driven car, panel hit targets and the windshield pillars.
A tablet at 1024 × 768 and a short laptop viewport at 1280 × 600 get the same test.

The test compares speed, acceleration, brake lamp, both instrument cues and the time
after seeking back, playing at half speed and stepping one checkpoint in either direction.
At 10.5 seconds the saved speed is 3.573 m/s and acceleration is −2.560 m/s².
Over 160 ms at half speed the wheels advance by 0.286 m. The moving car's stop lamp is
on. In the 9-second frame it is off and **Pedestrian ahead** remains visible.

I also [checked the displayed tail lamps](lamps.json) at both instants. With
multi-draw, the probe matched the rear-lamp geometry and world transform to the
car’s instance in the batch. On the other path it read the mesh material. Both
sent an outer-lamp intensity of 0.325 at 9 s and 1.155 at 10.5 s, with the
centre lamp at 0 and 1.14 respectively. The probe projected the left and right
lenses onto the image and read the pixels. On each side the mean of the four
strongest red values rose from about 157 to 174, live and after seeking.
Red here is the red channel minus the larger of green and blue.

During half-speed playback the check opens Photo mode, switches the view to snow
and advances the replay clock two seconds. The slider and the fraction of the step
stay fixed. Closing Photo mode restores the weather and resumes from the same point.
The live drive starts with only the route. Review starts with the other paths on.
The check changes each preference and goes back and forth to confirm they stay independent.

Vehicle lights in review use the signed acceleration saved at each half-second checkpoint.
This avoids a flash each time the saved speed changes. It cannot reproduce the exact
lamp fade between two physics steps. The suspension starts a seek at its loaded position
and resumes moving from there. No spring history was added to the recording.

### Checking what a viewer can see

The [eight short clips](recognition/README.md) show four moments in shuffled order.
Send viewers the [viewer check](../../reference/graphics.md#viewer-check) page, or the clip list,
so they can watch without the answers on this page.
Each moment has one recording from the original version and one from the new version,
with no HUD, route or driver explanations. The [key](recognition/key.json) includes
speeds, brake lamp levels, road user positions and hashes for the videos.
The [side-by-side edit](recognition/compare.mp4) shows the crossing, a cyclist
approaching an opening door, a car signalling as it waits at the kerb and the same
car pulling out once the blue car has passed.

The 168 pairs of frames matched on the sampled simulation fields, including the driver's
choice, road users, door poses and collision count. The moving chase camera now avoids
obstacles and low branches. The maximum shifts in camera position were 6.6 cm at
the crossing, 1.0 cm at the door and 31 cm on the approach to the waiting car.
The fixed view of the pull-out matched in position, rotation and lens. These checks establish
that both versions show the same events. The independent viewer assessment remains open.

To repeat the comparison, use fresh pages with the [two revisions](source.json),
High, 800 × 500 at device scale 1, multi-draw and a dry afternoon. For the crossing,
create one Watch setup with the [West 8th preset](../../../static/js/ui/graphics-drive.js)
and load it in both versions. For **The door zone** and **Joining the flow**, start the
challenges with the Rules driver. Hold the animation loop with the
[browser test helper](../../../scripts/browser_driving_view.py), turn off the route with
`overlays.setVisible(false)` and call `advance(1 / 12, 11.99999)` from the first
frame. Save 42 consecutive canvas frames per clip at 12 frames per simulated second.

| Drive | Start tick | Camera |
| --- | ---: | --- |
| West 8th crossing | 460 | Chase |
| The door zone | 255 | Chase |
| Joining the flow, waiting | 300 | Chase |
| Joining the flow, pulling out | 590 | Fixed behind the parking bay |

In **Joining the flow** switch at 8.5 s to a fixed 31° vertical lens 1.85 m above
the road, 7 m behind and 4.5 m left of the parked car’s rear axle. Aim 2.3 m ahead
and 0.65 m left of that axle at a height of 0.93 m. This puts the merge in view
after the blue car passes. I checked all 42 frames of the pull-out against a separate
run that stayed in chase view. The sampled driving state matched on both revisions.

#### Checking the recorded frames

The [frame data](recognition/states.json) keeps each run separately. For the pull-out,
`original` and `current` use the fixed camera. The two `chase_*` runs kept following
the blue car. Each row holds the sampled driving `state` and the renderer’s `info`.
Only the driving state enters the digest. The brake light brightness, lens, camera
position and orientation are useful for the visual comparison and can differ by version.

Positions are in metres, angles in radians and speeds in metres per second.
The driven car array holds x, y, heading, speed, longitudinal acceleration, steering
angle and indicator. Each fleet row starts with an ID, then x, y, heading, speed,
longitudinal acceleration, indicator and steering angle. Pedestrian rows contain ID,
x, y, heading and gait phase. Door rows contain the owner ID, x, y, heading and opening
angle. The state also records the simulation tick, chosen manoeuvre and collision count.

Run this Python check from the [clip directory](recognition/README.md). It compares
all ten runs, recomputes each SHA-256 digest in capture order and verifies the videos.
The JSON encoding sorts object keys and retains the original order of the arrays.

```python
import hashlib
import json
from pathlib import Path

key = json.loads(Path("key.json").read_text())
runs = json.loads(Path("states.json").read_text())
assert set(runs) == set(key["comparisons"]) == {"crossing", "door-zone", "signal", "departure"}
for name, record in key["comparisons"].items():
    cameras = {"original", "current"}
    if name == "departure":
        cameras |= {"chase_original", "chase_current"}
    assert set(runs[name]) == cameras
    reference = [row["state"] for row in runs[name]["original"]]
    for frames in runs[name].values():
        states = [row["state"] for row in frames]
        assert states == reference and len(states) == 42
        assert all(s["tick"] == record["first_tick"] + 5 * i for i, s in enumerate(states))
        encoded = json.dumps(states, sort_keys=True, separators=(",", ":")).encode()
        assert hashlib.sha256(encoded).hexdigest() == record["state_sha256"]
videos = dict(key["clips"])
assert set(videos) == {f"{letter}.mp4" for letter in "ABCDEFGH"}
comparison = key["side_by_side"]
videos[comparison["file"]] = comparison
for filename, details in videos.items():
    assert hashlib.sha256(Path(filename).read_bytes()).hexdigest() == details["sha256"]
```

## People at eight metres

Each camera was eight metres back at 1.4 m above the street, with a 22° vertical
lens and a 640 × 480 High viewport. These close views isolate the poses. They use
the actual road users in the drive with the player's car and overlays hidden.
The camera was moved for each still and the shadows were redrawn. The earlier
pictures below are from the graphics work just before the pose changes.

| Person | Compare the same action from the road | Positions and times |
| --- | --- | --- |
| Child following the Rue Berri guard | [11.58 s](people/child.jpg) · [11.83 s](people/child-stride.jpg) | [Child poses](people/child.json) |
| Adult crossing West 8th | [10.50 s](people/adult.jpg) · [10.75 s](people/adult-stride.jpg) | [Adult poses](people/adult.json) |
| Cyclist on West 10th | [Behind](people/from-car.jpg) · [To the side](people/side.jpg) · [Opposite pedal down](people/other-foot.jpg) | [Earlier](people/before-cyclist.json) · [Now](people/cyclist.json) |
| Crossing guard | [Waiting](people/idle.jpg) · [Walking out](people/out.jpg) · [Holding](people/cross.jpg) · [Returning](people/back.jpg) | [Earlier](people/before-crossing-guard.json) · [Now](people/crossing-guard.json) |
| Worker directing traffic | [Earlier](people/before-job.jpg) · [Holding the paddle](people/job.jpg) | [Flagger](people/flagger.json) |

| Before | After |
| --- | --- |
| ![The guard turns the narrow edge of the sign toward the driver](people/before-out.jpg) | ![Both the word STOP and the guard's hand on the shaft are visible](people/out.jpg) |
| ![The cyclist's shoe passes through the road and the hand misses the grip](people/before-rider.jpg) | ![The shoe rests on its pedal and the hand on the bar](people/side.jpg) |

In `?challenge=crossing-guard&drive=rules`, the guard used to show most of the
STOP face [while waiting](people/before-idle.jpg) and turn it away while walking
[out](people/before-out.jpg) and [back](people/before-back.jpg). At the
[hold](people/before-cross.jpg) the orientation was already right. The sign now
faces traffic on the tick the crossing opens and rises over 0.3 seconds. Follow
the hand at [7.33](people/lift-0.jpg), [7.42](people/lift-1.jpg) and
[7.50 seconds](people/lift-2.jpg). The palm used to miss its grip by 23–36 cm.
It stays within a millimetre in all seven samples. The worker comes from
`?challenge=flagger&drive=rules`.

At 0.50 and 0.92 seconds in `?challenge=cyclist-pass&drive=rules`, the rider
travels at 4.2 m/s. The side camera is 33.3° off the direction of travel. Both
soles meet the pedal platforms and both palms reach the bars to within a millimetre.
[The pose check](../../../scripts/test_k2_render-actors_cars.mjs) also covers
three heights, 24 crank angles, steering, signals, pushing off and stopping.
The animation restarts the crank on a seek. The recording preserves acceleration
and signals but carries no crank angle. A brief change between coasting and pedalling
can differ from the live animation between checkpoints.

## The six garage models

The city hatch and wagon have upswept outer lights. The coupe has two narrow
horizontal bars. The SUV has a wider return below its top strip and the pickup keeps
its lamps at the edges of its tailgate. On every model a dark pocket separates the
two strips. A small light illuminates the plate.

| Finish | Dry afternoon, coasting | Rain at night, braking |
| --- | --- | --- |
| Pearl white | [All six cars](dry-white.jpg) | [All six cars](rain-white.jpg) |
| Graphite | [All six cars](dry-graphite.jpg) | [All six cars](rain-graphite.jpg) |

Compare [the four states by day](dry-signals.jpg) and [the same four in rain](rain-signals.jpg).
Look at the centre stop lamp, one amber indicator below the red lens, and the
pair of white reversing lamps low in the bumper. The [crossing](#the-crossing)
and [replay](#reviewing-the-same-moment) show actual transitions in a drive.

These are controlled stills on the Kitsilano manual start, seed 1, High at 640 × 400.
They use the Garage buttons to change the car and paint. Each frame holds the pose
fixed and applies the specified motion to the renderer. The fixtures use 4.5 m/s
and zero acceleration for coasting, −3 m/s² for braking, a left signal with the
wheels steered 0.28 radians and −1.6 m/s in reverse. The camera has a 27° lens.
The [record](cars.json) includes each camera position, steering angle, centre lamp
intensity, indicator and reverse states and WebGL status. Each pose is set before
collecting the car parts for the draw. In all 32 views, the outer lamp intensity
in the batch matched that of the car material within 0.00001. Applying a pose after
the batch was collected left the outer lamps a step behind in an early contact
sheet. The [live drive check](lamps.json) exercises the actual braking and replay.

The [body checks](../../../scripts/test_500_render-actors_bodies.mjs) trace the lamp
and mirror mounts against the curved panels. They check the gap to both wheel arches
and compare the rear faces as the parked body changes detail. In the first side view
the SUV step ran through the rear tire. The new step fits between the two arches.
In the first coupe the driver's head passed through the roof. Lowering and reclining
the seat gave the crown about 43 mm of clearance with the driver looking ahead.
The test turns the head each way, checks the posed vertices against the roof and
glass, and checks the palms against the wheel and the heels against the floor.

### Pulling away and opening a door

Try [Joining the flow](http://localhost:8322/?challenge=curb-merge&drive=rules&quality=high)
and [The door zone](http://localhost:8322/?challenge=door-zone&drive=rules&quality=high).
Both start with a car in a parking bay. In the first drive the car signals while
the driver waits for a gap. In the second, watch the cyclist as a door opens on
the traffic side.

The first car used to change from a sedan to a hatchback while it was still
stationary. Assigning a new traffic ID had changed its generated body. The
renderer now matches the car at the rear axle, carries the original body through
another parking stop and takes the glass height of the open door from that body.
The [actor test](../../../scripts/test_5k_render-actors_adapter.mjs) covers two
successive departures, a return to the original bay on rewind and a jump past the
merge. It also checks that an explicit body style takes precedence.

| Stopped at the kerb | Signalling for a gap | Pulling out |
| --- | --- | --- |
| ![The beige sedan parked with the front wheels turned](curb-merge-0-detail.jpg) | ![The same car with its brake lamps and left indicator on](curb-merge-1-detail.jpg) | ![The sedan steers into traffic](curb-merge-12-detail.jpg) |

The [comparison](transitions.json) covers eight independent 18-second drives.
Each challenge ran once per camera and rendering path. Each run sampled 38
live states and jumped to 21 checkpoints out of order. The positions, wheel
angles, indicators, paint, body and door pose matched on each jump. The front
wheels start at −0.32 radians.

At 6.5 s the beige sedan is waiting at the right kerb with its brake lamps lit.
Compare [chase](curb-merge-6.5-chase.jpg) and [hood](curb-merge-6.5-hood.jpg).
The blue car passes before the sedan pulls out. At 11.5 s both
[chase](curb-merge-11.5-chase.jpg) and [hood](curb-merge-11.5-hood.jpg)
show clear road ahead. The merge is happening behind the camera. The
[side view](curb-merge-12-detail.jpg) shows the sedan turning into the lane.
It finished pulling out by the 13.5 s sample.

The close camera in the table follows the other vehicle to show its details.
The [street view](door-zone-6-chase.jpg) and [driver's view](door-zone-6-hood.jpg)
show the door's size at the same instant on the road. It opens on the traffic
side between the 5 and 5.5 s samples and reaches 60° by 6 s. The handle and
reflector travel with the door while the seat stays in the opening.

| Original panel | As the door opens at 5.5 s | Fully open at 6 s |
| --- | --- | --- |
| ![A rectangular panel with a flat pane of glass](before-door.jpg) | ![The interior trim and window emerge from the parked car](door-zone-5.5-detail.jpg) | ![A sloped window, reflector and recessed seat](door-zone-6-detail.jpg) |

The [fit check](../../../scripts/test_500_render-actors_bodies.mjs) covers both sides
of the street. The opening follows each body’s windshield and roof. The moving
window leans only as far as the simulated 12 cm door thickness allows. The
mirror stays on the body.

For the checks the simulation and actor poses advance five fixed ticks at a time.
The script skips drawing between stills. These are pose and replay comparisons.
The crossing and turn clips above draw every frame.

### Changing parked detail

| High, 1080 × 675 | Multi-draw | Instanced fallback |
| --- | --- | --- |
| Dry afternoon | [Three switches](dry-afternoon-multi.jpg) | [Same three switches](dry-afternoon-fallback.jpg) |
| Rain at night | [Three switches](rain-night-multi.jpg) | [Same three switches](rain-night-fallback.jpg) |

Each sheet shows the more detailed model on the left and its replacement on
the right. The camera stays still. Top to bottom, the pickup sits at 9, 19.5
and 82.5 m, the approach boundaries with a 58° lens and a projected scale of
0.75. The lower two rows are enlarged. In the [first trial](before-distance.jpg)
the plate, dark bumper and window edges dropped out together.

The [pixel check](detail.json) draws each pair, hides the pickup and returns
to the first model. It counts pixels changing by more than 12 in any colour
channel before JPEG compression. In the dry middle row the pickup covers
4,773 and 4,785 pixels against the empty view with multi-draw. In rain the
same footprints cover 4,397 and 4,298 pixels. The roof, bed, tailgate and
tyres stay in place. You can still see the change in rim highlights and
the loss of handles in the enlarged middle row. The sheet also includes
the wet road below the tyres so changes in the reflection can be checked
separately from the vehicle.

## The view through the windshield

| Before the individual fix | After the fix |
| --- | --- |
| ![A bright reflection veils the crossing in the night drive](before-bloom.png) | ![The same reflection stays on the hood and the person is visible](after-bloom.png) |
| ![The grass depth breaks through the road in front of the hood](before-ground.png) | ![The asphalt remains continuous under the low camera](after-ground.png) |

These are isolated checks from the working tree. At night the blurred light from a
very small highlight on the hood could cover a pedestrian. The bright pass now limits
the spread while the unblurred image keeps the highlight. The [shader check](../../../static/tests/render-pipeline-tests.js)
also covers an overflowed half float. Compare the audit's
[wet night](../graphics-2026-12-11/rain-hood.jpg) with the same start in
[rain](rain-hood.jpg) and [dry weather](night-hood.jpg). Look for the white vehicle's
rear bumper, the wheels against the curb and the reflected light along the street.

On West 8th a long asphalt triangle and the grass under it could round to conflicting
depths. On SwiftShader at 800 × 500 and 798 × 500, 29 of 34 sampled rows had a gap with
a slope factor of −1 and none did with −3. The [WebGL fixture](../../../static/tests/render-light-tests.js)
uses the actual street coordinates and hood pose. The raised tire tracks, contact
patches and speed-hump paint needed no extra offset in the six-size check.

In portrait a wider lens exposed the near plane [under the hood](before-portrait.jpg).
The [revised dash](after-portrait.jpg) tracks the hood's angle below the horizon.
The wiper pivots move with it. A [browser test](../../../static/tests/ui-tests.js)
checks the blade strokes against the stationary rain beads at 21 angles, then
turns the phone back to landscape.

## Snow at crossings

| Without the worn strip | With the worn strip |
| --- | --- |
| ![The white bars almost disappear in snow at West Broadway](e359-high-before.jpg) | ![A continuous band of exposed asphalt separates the same white bars](e359-high.jpg) |

On West Broadway the surface that fills the intersection extended under the
crossing. Painting a track on each street left a hard edge where the fill
covered it. One extra draw in snow now puts the wear above the junction fills
and coloured lanes, below the white bars. At an overlap the darker patch wins in
either order. This keeps the paint and the stop line in place. Compare
[West 8th through the windshield before](before-snow.jpg) and
[after](crossing-snow-12.5-hood-hud.jpg) at 12.5 seconds.

The [five overhead views](snow.json) isolate the worn strip with the camera
15 m above the street. They compare 5 × 5 pixel samples on the bars and in
the gaps at three positions along each bar with a following gap. At High the
mean brightness difference on a scale of 0 to 255 rose from 38.7 to 120.4
on West Broadway, from 28.6 to 116.9 on West 11th and from 60.9 to 116.6
on West 8th. The West Broadway check also ran on Low without multi-draw and
on Ultra. The quality report shows ambient occlusion active on Ultra. Its
flat road surface gave almost the same measurements as High. Reversing
triangle order and repeating the draw each left every sampled pixel unchanged.

The [geometry check](snow-coverage.json) sampled the centre and two points
three quarters of the way to each kerb at 1,226 marked and signal-controlled
crossing locations, counting both approaches when mapped. All 3,678 points
across 12 maps hit a strip within 25 cm of its centre line. At 37 points a
second strip could have covered it. The [regression test](../../../scripts/test_k2_render-world_surfaces.mjs)
checks the surface order, blending, shoulders, ramps and tactile paving.

### Following the tyres around the corner

| Without the driven car's tracks | With its four tyre paths |
| --- | --- |
| ![Unmarked turning path in the snow](snow-turn-before.jpg) | ![Separate front and rear tracks curve across two sets of stripes](snow-turn.jpg) |

[Turn from Yew onto West Broadway in snow](http://localhost:8322/?showcase=turn&weather=snow&quality=high).
At 32.67 seconds, look down from 17 m. The lane wear follows the road.
The narrower strips follow the car, separating where the front tyres travel
farther around the bend. The [record](snow-turn.json) compares 1,024 × 640
images with and without the trail. With the original winding the two images
were identical. With the corrected faces, 4,355 pixels darken by more than
12 levels in the mean of the three 8-bit colour channels.

Switching to dry weather in Photo mode hides the 106 strips and the exhaust.
Leaving the viewfinder restores both. Switching to dry weather in the drive
clears the trails on the first moving frame. [Pixel checks](../../../static/tests/render-light-tests.js)
look down on a skid and a snow track laid in opposite directions. The
[wheel tests](../../../scripts/test_k2_render-actors_cars.mjs) cover straight
roads, a six-metre turn, sideways slip and writes that wrap around the buffer.

## Sun and shade

These [ten frames](materials.json) hold the pedestrian, car and camera at the
10.5-second mark. The crossing is in shade in the morning. By afternoon
the stripes are in direct sun, while the sedan is under a tree. Look for the
edges of the concrete slabs beside the hedge, the glint on the boot lid and
the dark rear glass against the blue roof. On the right, the foot of the
hedge and the base of the wall have a darker finish in both views.

| Quality | 09:00 | 15:30 |
| --- | --- | --- |
| Low | [Morning](low-chase-morning.jpg) | [Afternoon](low-chase-afternoon.jpg) |
| High | [Morning](high-chase-morning.jpg) | [Afternoon](after-chase.jpg) · [Hood](after-hood.jpg) |
| Ultra | [Morning](ultra-chase-morning.jpg) | [Afternoon](ultra-chase-afternoon.jpg) |

Each tyre has a concentrated shadow that tapers into a broader one beneath
the car. The [opacity trial](contact-strength.json) compares four strengths
with the same frames drawn without the extra shadows. At full strength these
patches turned 131 pixels almost black under the sedan on High in the
afternoon and 816 on Ultra. At 83% those counts fell to 13 and 672. This
kept the contact visible on Low, which has no screen-space ambient occlusion.
Ultra still has the deepest shade under the sill. The counts include only
pixels that grew darker by more than four levels and finished below four
on a 0–255 brightness scale. The trial preceded the last changes to leaf
edges and shoes.

At this distance a sole covers very little road. [Move within 2.8 m](high-sole-afternoon.jpg)
and the shadow follows the planted shoe. On High it darkens 372 pixels by more
than four levels and leaves none below four. Compare the raised foot and bent
knee with [the earlier version](early-sole.jpg). The toe slopes down from
the cuff and the rounded knee closes the gap between the two trouser sections.

### Across the canopy

[Pan across the overhead wires](pan.mp4) on High. The camera turned 10° in
four seconds. Time, eye position, exposure and the grain pattern stayed fixed.
Each of the 48 frames was rendered at 1080 × 675. The encoded clip drops the
last row to keep both dimensions even.

The [measurements](pan.json) use the uncompressed colour buffer. A pure turn
lets us map each pixel to the previous frame with the camera matrices. At the
midpoint, mean absolute brightness differences on a 0–255 scale were 0.31 in the
sky, 2.95 around the wires and 5.76 in the nearby crown. In the crown, 402 of
28,536 pixels differed by more than 20 from even the closest of the four
neighbouring values. Fine needles of light still appear between leaves as a
branch crosses a pixel. The wires stay connected in the sampled view.

The first trial exposed an export problem. The cutout on a leaf had already
mixed sky and foliage at the edge, yet the pixel could still be translucent.
On High, 25,378 pixels at the left end of the pan picked up colour from the
background when the image was drawn onto another canvas. The renderer now
preserves the background's opacity. In the repeat, all pixels were opaque
and returning to the first angle reproduced the initial brightness at every
pixel. The [photo check](../../../scripts/browser_photos.py) also reads the
alpha channel of the decoded PNG.

## Frame costs

All four [geometry targets](../../../graphicsoverhaul.md#step-3-reduce-the-geometry-drawn-per-frame)
passed. The higher call counts are the main cost of tighter culling. The
[per-frame records](profiles.json) include both revisions, a measurement after the first
art pass, frame and cascade IDs, calls and triangles per pass, the parked-car contribution,
memory estimates, error counts and the camera pose.

| Scene | Mean calls, before → after | Mean triangles, before → after | Reduction | Traced CPU median in ms, before → after |
| --- | ---: | ---: | ---: | ---: |
| High, dry | 206.25 → 231.75 | 3,686,227 → 1,508,891 | 59.1% | 19.6 → 13.6 |
| High, rain | 331.75 → 382.50 | 6,125,606 → 2,316,202 | 62.2% | 21.8 → 26.0 |
| High, snow | 245.75 → 272.25 | 7,003,057 → 1,776,142 | 74.6% | 8.8 → 17.1 |
| High, dry start without multi-draw | 1,623 → 1,582.25 | 23,353,848 → 4,944,048 | 78.8% | 21.5 → 30.0 |
| High, wet night start | 404 → 452 | 12,104,152 → 3,060,679 | 74.7% | 15.2 → 37.7 |
| Ultra, rain | 412.50 → 466.50 | 8,463,507 → 3,075,115 | 63.7% | 14.2 → 30.5 |

- The busiest High dry frame used **249 calls**. High rain averaged **50.75 more calls**,
  comprising 27 in the main view, 20 in the mirror and 3.75 in shadows. High snow added
  26.5 calls. The backdrop uses more, smaller cells. The mirror also keeps off-screen
  shadow casters available to the lights.
- At the dry start without multi-draw, the parked fleet alone fell from **19,609,532 to
  2,107,110 triangles per frame**, down 89.3% across all passes. The original eighth frame
  submitted 24,975,203 triangles for the whole scene, matching the expensive frame in
  the audit. The original peak was 25,078,171 in frames one and five.
- The total memory estimate on High dry went from 449.6 to 465.1 MiB. This includes
  textures, render targets and shadows as well as street and vehicle detail. The
  [Ottawa building reduction](#building-buffers) is specific to those geometry buffers.
- The traced CPU median increased in five of the six cases. In the dry pedestrian view
  the original and the first art pass both submitted about 3.69 million triangles
  in roughly 210 calls, yet their medians were 19.6 and 10.1 ms. The per-draw hook
  adds work on every call and software rendering changes when a submission blocks.
  These times cannot establish a speedup or predict the frame rate on a device.

### Repeating both versions

I [repeated the comparisons](repeat.json) on one sandbox, using a fresh page
for each run. Each series ran the original, the new version twice, then the
original again. In High dry the four CPU medians were 12.1, 6.3, 12.0 and
8.2 ms. At the dry start without multi-draw they were 29.6, 23.7, 78.5 and
13.2 ms. The two runs of each version agreed on all eight frame counts, including
the parked cars. The geometry saving is repeatable. The CPU cost of submitting
those draws on the target hardware is still an open question.

The [initial dry driving view](render-matrix.json) on Low used 340 calls and
2,699,781 triangles in one sample. High used 356 and 2,699,637. Both exceed
the [live readout's 300-call budget](../../../static/js/render/frame-stats.js).
The separate target for the historical High dry pedestrian view still passes.

For comparison I ran an eight-frame series at that same driving start with
multi-draw enabled. These are the means of two full shadow cycles. The peak
can differ from the initial browser check, which samples the live page.

| Dry start, 1440 × 900 | Mean calls, before → after | Peak calls, before → after | Mean triangles, before → after |
| --- | ---: | ---: | ---: |
| Low | 289 → 311 | 318 → 339 | 7,243,120 → 2,463,435 |
| High | 305 → 327 | 334 → 355 | 7,243,306 → 2,463,411 |

On this street, switching from High to Low saves 16 calls and roughly 178 MiB
of estimated memory. It leaves the number of submitted triangles almost
unchanged. Check distant geometry and shadow work on a phone before changing
the defaults. The [repeat record](repeat.json) contains all 32 captures across
the eight scenes and settings.

### How the costs were measured

Before is `720bc6d42f407ced61ef894bddba878de9eea2b2`. After uses the [recorded source](source.json)
with JavaScript tree `976526360d1706a114c5fe0ecbeda278453a459d`. Both used headless
Chromium 159.0.8154.6, ANGLE SwiftShader on Boat, 1440 × 900 at device scale 1, the same driver and the same profiling module. The Kitsilano cases
use seed 1 and a stationary manual drive at 15:30, except for the night start at 22:30.
The three High afternoon rows and Ultra use the historical *pedestrian* stress pose
(336.8137, −115.1353), facing east with a 58° lens. The other two use *spawn*.
Foreground camera avoidance was disabled for these fixed measurements only.

Every mean includes eight consecutive frames after a warm-up draw. The sun updates the
near, middle and far cascades on one-, two- and four-frame schedules. Each bit records one
cascade, starting at the low bit. Both four-frame cycles match on each side. The old
renderer uses local sample numbers and the draw trace for cascade updates. The new one
uses renderer frame IDs and completed updates. Compare the masks in sequence. Individual
frame IDs are local to each server.

Calls and triangles from main, reflection, shadows, depth prepass and post-processing
sum to each frame's totals. The [pass counter](../../../static/js/render/frame-passes.js)
removes nested shadow work from the surrounding camera pass. Both revisions were traced
for the timing, excluding the final draw that resolves object names. Neither revision
reported WebGL errors, scene inspection errors or page exceptions. The records retain
the inspector warnings, including batches at capacity and geometry without culling.

### Trials behind the choices

The [26 intermediate profiles](sweeps.json) keep the isolated experiments separate from
the final before-and-after comparison. Compare trials within a family, at the same pose
and with the same renderer.

- Reducing 360 m parked groups to 90, 120, 180 and 240 m helped culling but pushed the
  fallback to 1,958–3,260 calls. The final instanced renderer chooses detail per car
  and packs the active instances at the start of each buffer. With these lists, 720 m
  cells saved 219 calls against 360 m at a cost of about 771,000 triangles. Increasing
  to 1,100 m still saved some calls but sent over two million parked triangles.
- The continuous snowbank alone used about 3.04 million triangles. Sections of 50, 100
  and 200 m submitted about 131,000, 177,000 and 314,000. A separate 100 m coarse shadow
  experiment still cost more than the complete 50 m geometry with multi-draw. The
  fallback uses 100 m to avoid about 73 additional calls for the finer split.
- Tighter backdrop bounds and simpler distant trees reduced the dry backdrop from
  1.13 million to 386,000 triangles at 1,200 m. Moving to 800 m saved a further 117,000
  but cost another 19.5 calls. Distant buildings keep their own lighter haze, including
  in wet reflections.

### Low sun and camera cuts

For the [reflection check](mirror.json), the sun was 7.71° above the horizon at 18:18.
I compared the first frame after each of five changes of viewpoint at 960 × 600 on High.
The series starts on West 8th, jumps to the western edge of the map at 14 m along
`e295:0`, reverses the view and returns to West 8th looking 0.425 radians either side
of the lane. Both the hood and chase cameras are included. These are stationary tests
with foreground camera avoidance off. Rain and fog each ran with and without multi-draw.

For each image I forced all three cascades to refresh and set the final dither seed
to zero before drawing. I repeated the draw with `GroundReflection.cullBeyond` disabled
and the batch fog camera cleared, then with both restored. The shadow draw and triangle
counts matched on all 20 pairs. Of 11.52 million compared pixels, 21 differed by
more than five levels in any 8-bit colour channel. All 21 were in rain and the
largest difference was 20. Repeating the draw with both optimizations enabled
reproduced every pixel.

The mirror alone averaged 456,214 triangles with multi-draw, down from 1,289,722
when those two culling steps were disabled. The instanced path averaged 1,072,838,
down from 1,810,322. These are paired draws of the new scene, separate from the
revision comparisons above.

## Doors, windows and planting

| Street and camera | Plain wall treatment | With neighbourhood details |
| --- | --- | --- |
| [Avenue Henri-Julien, Montréal](montreal-1.json) | [Before](montreal-1-before.jpg) | [Two entrances sharing a walk](montreal-1.jpg) |
| [Market Avenue, Winnipeg](winnipeg-0.json) | [Before](winnipeg-0-before.jpg) | [Window reveals above balconies](winnipeg-0.jpg) |
| [Main Street, Winnipeg](winnipeg-3.json) | [Before](winnipeg-3-before.jpg) | [Trim between balconies](winnipeg-3.jpg) |

These are design choices for the neighbourhoods. Only the building footprints
come from the map. Each pair uses the same camera at High, 864 × 540, and
the same afternoon light. Turning off the [frontage details](../../../static/js/render/frontage.js)
leaves the building and its original window texture in place.

Montréal has 1,356 pairs of doors. Each needs a full bay clear of the eaves
and a 2.24 m wide path to the sidewalk. When the middle bay is obstructed,
the next clear one can take its place. Winnipeg has 1,880 windows with
projecting stone surrounds. The original glass stays in the wall and picks
up the sky and interior lighting. A tapered reveal sets it behind the trim.
Cornices, balconies and shop signs keep their space.

In Kitsilano 903 garden walks connect porch steps to the public sidewalk.
The paths avoid hedges, neighbouring footprints, driveways and solid street
scenery. The new hedge slopes inward at the top. Its foot stays on the
original rectangle. Dark mulch and a slight lean break up the repeated tree
bases without moving the roots.

## Building buffers

The [neighbourhood review](cities/README.md) covers 24 views. It includes the
park edge in Mount Pleasant, Winnipeg's reserved lanes and the bridges in Victoria
and Saskatoon. On Johnson Street, a mapped building extends into a lane. The
[location and clearance](cities/README.md#what-to-look-for-next) are recorded
for a separate map correction.

In Ottawa the [updated buildings](street-art.json) take **163.1 MiB** after
batching, down **23.8%** from 213.9 MiB on the original revision. This includes
315 additional houses along streets beyond the mapped footprints. Without
multi-draw the reduction is 26.2%. The final comparison applies the colours and
frontage settings of each city and includes the cost of walks, planting and trim.

An [earlier 12-map comparison](buildings.json) isolated the change in storage
before the last round of street details. In that comparison Ottawa took 161.5 MiB
after batching against 221.5 MiB for the same artwork with separate triangle corners.
For each pack, load the map with [the offline fixture](../../../scripts/k2_render_world_env.mjs)
and call `buildBuildings(map)`. Sum the byte lengths of the index and attribute arrays
before and after `setMultiDraw(true)` and `batchStaticMeshes(group)`. For the unindexed
comparison, use `GeoBuilder` in place of `IndexedGeoBuilder` and leave UVs enabled. For
each path, expand the indices in draw order and compare the SHA-256 digest of the
triangles, attributes and render state. Only unused texture coordinates on untextured
materials are excluded from the digest. The equivalent artwork matched on every map.
The batched savings for that artwork ranged from 26.3% to 27.8%.

These are geometry buffers. They exclude textures, driver allocation, JavaScript
objects and peak working memory during construction. The [two-city regression](../../../scripts/test_k2_render-world_surfaces.mjs)
also checks that no building material spends more bytes on the index than it saves
on the vertex attributes.

## Changing light and weather

[At the change](high-chase-1-rain-start.jpg) · [One second later](high-chase-1-rain-1s.jpg) · [Settled with the alternatives on](high-chase-1-rain.jpg) · [Low in fog](low-hood-2-fog.jpg) · [Ultra in snow](ultra-hood-3-snow.jpg)

At the dry crossing's 10.5-second pose, switch to rain at night, morning fog,
afternoon snow and back to dry afternoon. Repeat from chase and hood on Low,
High and Ultra. Each sequence keeps the same car and walker positions. The
first and last projected positions match. The exposure starts at 1, settles
at 1.3 for wet night, then 0.95 in fog, 0.955 in snow and 1 in dry weather.

The [30 observations](conditions.json) come from Chromium on Boat at 800 × 500.
For each settled view, hide the walker and compare with the complete scene.
Count pixels around the walker that differ by more than 12 in any 8-bit
colour channel. Between 188 and 694 pixels met that threshold per view.
Now switch the route and alternatives off and on. The overlay changed the
image in every case. **No sampled walker pixel or pixel in the central
patch of the sign changed by more than 12 levels.**

This check reads WebGL before the dashboard and instruments are composited.
The [phone and laptop checks](#reviewing-the-same-moment) cover the surrounding
controls. Each weather's moving approach starts a fresh drive, so it can
reach the same crossing at a different speed.

## Loading and changing conditions

The [startup comparison](startup.json) used both revisions on the same Boat sandbox,
with two fresh browser contexts per revision and map. Each series ran the original,
the updated version twice and the original again. Chromium used software WebGL at
640 × 400, seed 1, the manual driver, `traffic=0`, High, dry afternoon and the
chase camera. The [earlier samples](changes.json) predate the last detail changes.

| Map and revision | Controls ready, ms | First pixel returned, ms | Programs linked by ready + during first draw | First draw buffer bytes |
| --- | ---: | ---: | ---: | ---: |
| Kitsilano before | 3,353 / 3,047 | 21,738 / 16,454 | 86 + 91 | 188,363,880 |
| Kitsilano after | 3,431 / 3,932 | 15,912 / 16,497 | 89 + 94 | 195,798,394 |
| Ottawa before | 4,376 / 4,575 | 19,680 / 20,009 | 84 + 87 | 319,513,940 |
| Ottawa after | 4,043 / 4,671 | 18,428 / 16,738 | 87 + 90 | 268,664,860 |

Times are cumulative from navigation. The browser held the animation loop until the
app exposed its stepping control. The probe checked for the five controls, stepped
one physics tick and read a pixel to wait for the draw to finish. Buffer totals count
allocations and writes. The updated Kitsilano page took longer to reach controls in
both pairs. Ottawa sent about 51 MB less buffer data on the first draw. Both maps
linked three additional programs during that draw. The initial warm-up covers only
part of the work. The variation between runs and the cost of software rasterisation
leave the question of new startup stalls on real hardware open.

Each round switched to High rain at night in hood view, Low morning fog in orbit,
Ultra afternoon snow in hood view and back to the original settings. Memory estimates
and texture and program counts matched at each stop in rounds two and three. The geometry count also matched except in Ottawa rain,
where it went from 293 to 301. Switching back to Ultra linked 22 programs in
Kitsilano and 21 in Ottawa. Both restarts returned to their initial counts.
An [eight-round follow-up in Ottawa](ottawa-repeat.json) traced those eight
geometries. A snowplow's body, frame, blade, wing and four wheels were already in
the scene during the second rain view. They reached WebGL by the next visit.
Replacing rain and splash particles added two geometries and released two.
All four views held their counts and memory estimates from round three through
round eight. Restart restored the starting counts. This short sample covers
neither long-session memory growth nor steady driving speed.

For the device runs, the [visible-drive readout](../../render-performance.md#timing-a-visible-drive)
can measure all frame intervals over 60 or 600 seconds, including long visible
stalls. It takes one memory estimate before the run and another at the end.
The GPU timings include a count of valid samples and their share of the run.
Keep the hardware, browser, power mode and route with those measurements.

## Browser and device checks

Each [renderer](render-matrix.json), [driving interface](ui-matrix.json) and
[input and accessibility](accessibility-matrix.json) run used Chromium with
SwiftShader on Boat. Each covers Low, High and Ultra in dry weather, rain, fog
and snow. The browser loaded fresh pages for each condition. The checks require
the selected quality and weather to take effect, with no WebGL errors, graphics
loss or page exceptions.

| Check | Cases passed | What ran in each case |
| --- | ---: | --- |
| Renderer | 12/12 | 291 assertions in a 1440 × 900 view |
| Driving interface | 12/12 | The live HUD at 1440 × 900, then the controls at 860 × 900 with reduced motion |
| Input and accessibility | 12/12 | 106 assertions across three pages, including forced colours, a simulated gamepad and expanded labels |

The renderer records a short sample of the initial driving view with multi-draw.
Use the [eight-frame comparison](#frame-costs) for the matched geometry targets.
The interface and accessibility checks let the first WebGL frame finish, then
exercise the live controls without drawing more 3D frames. The [crossing
clips](#the-crossing) and [photo tests](#the-driving-view) exercise repeated
draws, and the [replay checks](#reviewing-the-same-moment) test the controls
at a recorded instant.

The [targeted checks](checks.json) include 70 Node files, the browser page and UI
groups, and the locally packaged static demo. The demo served its own map files
under the project path. The manual driver completed **Keep going safely** in
15.1 seconds. All seven recordings in the gallery played for at least one second
and drew frames, including drives with a failing verdict. The West 8th night link
started the Rules driver with a route in rain. The saved setup retained the bookmark,
seed 116 and the 22:30 start. The browser reported no errors, failed requests or
requests outside the demo. CI runs the full suite on a pushed commit.

To repeat with the project server running, use a Python environment with the
project's Playwright Chromium setup.

```sh
python scripts/test_browser_pages.py --group demo
python scripts/test_browser_pages.py --group render-matrix --record render-matrix.json
python scripts/test_browser_pages.py --group ui-matrix --record ui-matrix.json
python scripts/test_500_input-a11y_browser.py --matrix --record accessibility-matrix.json
```

The [timed readout](../../render-performance.md#timing-a-visible-drive) completed
a short live Chromium run and stopped on pause, manual frame advancement and
graphics loss. With the [phone timing setup](../../render-performance.md#timing-a-visible-drive)
on the packaged demo, a 390 × 844 emulated touch viewport on Low completed consecutive
two-second and one-second samples while the manual driver moved forward. The WebGL
context reported no error. The [synthetic ten-minute test](../../../scripts/test_k3_render_stats.mjs)
kept the two-second stall even after the early frames left the rolling readout.
These checks exercise measurement and recovery. The Mac WebKit run, a physical
phone and controller, the native clipboard and share sheet, and sustained GPU
timing are still open. The quality presets keep their existing defaults.

## Scene and driving checks

Both paths ran [the scene comparison](../../feature-interface.md#running-the-render-comparison)
on the old and current renderers. All 66 scene graphs changed, starting with the
driven car. The [root comparison](parity.json) groups the differences by object name.
A second capture sampled world time, vehicle and pedestrian poses, violations and the
chosen candidate alongside the graph. All **4,158 sampled states on each path** matched
their originals, including 132 restored and interpolated replay frames per path. Both
paths also produced the same sequence of state hashes. The comparison covers the
sampled fields and drives. It does not establish bitwise equality of every simulation
field.

- The sedan carries its own bodywork, centre lamp and plate. Its wheels, trim, lamp glows
  and contact shadows change the car and traffic groups. In the fallback a unique driven
  body can no longer share a batch with one nearby sedan. Those parts keep their own
  draws. The formerly anonymous parking group now has a name. The car that leaves
  the kerb keeps its parked body style. That accounts for 62 samples with a sedan
  in place of a hatchback.
- Pedestrians and bicycle riders use updated geometry. Nearby walking feet have a
  shared contact mesh. A planted foot stays fixed during a straight, steady stride.
  Easing into motion and rounding sharp corners can still introduce a little sliding.
- Driveway aprons now mount with map scenery even on a drive with no reversing cars.
  Snowbanks use the new sections. Rail and streetcar surfaces, painted lanes,
  crossovers, scrambles, lane closures, work zones and slippery patches inherit the
  new ground offset. Work-zone people and contraflow riders also use the revised poses.

The 12 December graphics work left physics, sensing, routing, collision records and
replay data unchanged. The additional outer houses are procedural scenery and
participate in chase camera clearance. They are absent from the driver's visibility
and collision models, so they should not be used to judge simulated occlusion.
Walks and landings avoid existing solid objects
where possible. A mapped or generated post in the crossing area keeps its original
position and collision radius.

## Reproduction

From the repository root with a local server on port 8322, use a Python environment
with the project's Playwright Chromium setup. Start with a fresh output directory.
Omit `--clip` for stills and traces alone. For the 26 December update, use the
current checkout. The last snow still is frame 155 at 12 Hz, the first with
**Braking** visible. The recorder skips the controls' fade-in when taking a HUD
image so the labels are legible on the same simulation tick.

```sh
python scripts/graphics_drive.py --drive crossing --weather snow --size 640x400 --at 10.5 --at 12.5 --at 12.9166666667 --clip 6.5 14 --hud --out refreshed
python scripts/graphics_drive.py --drive crossing --weather dry --size 640x400 --at 9.5 --at 10.5 --hud --out refreshed
```

The original 12 December runs used the [recorded revisions](source.json) and these settings.

```sh
python scripts/graphics_drive.py --drive crossing --weather dry --size 640x400 --at 9.5 --at 10.5 --at 11.5 --clip 6.5 14 --hud --out shots
python scripts/graphics_drive.py --drive crossing --weather rain --size 640x400 --at 7 --at 10.5 --at 11.5 --clip 6.5 14 --hud --out shots
python scripts/graphics_drive.py --drive crossing --weather fog --size 640x400 --at 10.5 --at 11.5 --clip 6.5 14 --hud --out shots
python scripts/graphics_drive.py --drive crossing --weather snow --size 640x400 --at 10.5 --at 12.5 --clip 6.5 14 --hud --out shots
python scripts/graphics_drive.py --drive turn --size 640x400 --at 8 --at 11 --clip 7 13 --hud --out shots
python scripts/graphics_drive.py --no-multi-draw --drive crossing --weather rain --size 640x400 --at 10.5 --clip 8 13 --hud --out fallback
python scripts/graphics_drive.py --no-multi-draw --drive turn --size 640x400 --at 8 --at 11 --clip 8 12 --hud --out fallback
```

The recorder advances five 60 Hz simulation ticks per image. It checks the time at each capture
and compares the two independent camera runs, including the vehicle, pedestrian, choice,
target reasons, HUD cues and collision count. Clips run at 12 images per simulated second.
The recorder renders the lead-in from the start. `--quick` skips early GPU work for a draft
and can produce slightly different pixels even with identical recorded state. Use separate
output directories for different sizes, quality levels, times or extension settings.

The recorder writes matching JPEG sequences in a `-frames` directory. For the review
videos, the existing FFmpeg on Boat joined each pair horizontally and encoded H.264.
For example, to reproduce the dry clip with that encoder installed, run

```sh
ffmpeg -framerate 12 -i shots/crossing-dry-frames/chase-%04d.jpg \
  -framerate 12 -i shots/crossing-dry-frames/hood-%04d.jpg \
  -filter_complex hstack=inputs=2 -c:v libx264 -crf 21 -pix_fmt yuv420p \
  -movflags +faststart shots/crossing-dry.mp4
```

Use the current profiler for both revisions. These commands illustrate the measured
cases with the two servers on ports 8323 and 8322. Each can also run independently
on the same port with the other URL omitted.

```sh
profile_drive() {
  python scripts/render_profile.py --url before=http://127.0.0.1:8323 \
    --url after=http://127.0.0.1:8322 --frames 8 --inspect --subtree "Parked cars" "$@"
}
profile_drive --pose pedestrian --case high:dry --case high:rain --case high:snow --case ultra:rain --out day.json
profile_drive --pose spawn --case high:dry --no-multi-draw --out fallback.json
profile_drive --pose spawn --case high:rain --time night --out night.json
```

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
