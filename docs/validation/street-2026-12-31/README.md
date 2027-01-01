# From the driver's seat in Kitsilano, 31 December 2026

Open **Drive Lab → All scenes**. Choose **Dry**, **Afternoon** and **Right turn from Yew to West Broadway**.
Press `C` once from the chase camera. Four seconds into the drive the light is red. The arrow on
the dashboard and the card above the road both say to turn right in 17 m.

| Clock beside the wheel | Directions and clock |
|---|---|
| ![Yew Street from the cabin before the navigation display](turn-before.jpg) | ![A blue right arrow, 17 m and the clock beside the steering wheel](turn.jpg) |

[The same moment at 390 × 844](portrait.jpg) shows the display beside the cluster. A tall window
opens the lens far enough to see the roof lining. Bringing the near clipping plane in to 7 cm keeps
it in the picture. The standard wide view keeps its 20 cm plane for depth precision down the street.

## Replay the turn

Let the drive reach 11.5 seconds. Open **Rewind** at four seconds, choose **Make clip**, then
**Shots → Driver**. Step forward and back through a turn. The steering wheel, suspension and
driver's head follow the recorded movement even if the previous picture came from later in the drive.
On a cut or a seek, the mirrors show the road at the new time. During playback they resume
their usual turns. A saved clip draws both mirrors for each frame.

![Replay Studio looking over the wheel on Yew Street](studio.jpg)

[Watch the cut from chase to the driver's seat](yew-turn.webp). Set the in point at 8.5 s,
split at 9.5 s, choose **Driver** for the second shot and set the out point at 11.5 s.
This export exercised the animated WebP path with the video encoder disabled. Chrome decoded
all 36 frames at 720 × 450 in a three-second clip. Both mirrors drew on each of the 24 cabin
frames, including the first frame after the cut.

The [camera test](../../../scripts/test_clip_camera.mjs) checks the six body styles, backward
seeks and the mirror schedule. The [browser check](../../../scripts/browser_replay_studio.py)
steps between checkpoints, reads the speed painted on the cabin display in mph and compares
it with the timeline. Turning camera motion off keeps the wheel moving.

## West 8th in rain

Choose **Rain at night** on the title screen. At 10.5 seconds the car is braking at 13 km/h.
The pedestrian in yellow is crossing from the left. Both pictures show **Pedestrian ahead**
and **Braking**. Look at the edges of the glass, the reflection below the white
bars and the blue hood. [The driver's view](wet.jpg) also shows 71 m to the destination.

| Hood view before | Hood view after |
|---|---|
| ![Crossing in rain with the original windshield and road](hood-before.jpg) | ![Rain clings to the unswept glass and water darkens the tire tracks](wet-hood.jpg) |

At 14:00 the sky makes the beads easier to see. This close view of the rear window uses the same
car at 10.5 s. The drops stay fixed on the body while their highlights change with the view.
They fade out by 10 m. The effect is subtle from the chase camera.

![Rain beads catch the sun on the glass, roof and trunk](paint.png)

## Repeat the checks

The cabin and hood pictures use Chrome 151.0.7922.108 with SwiftShader on Boat. The comparison
starts from the working tree after the [earlier studio pass](../replay-studio-2026-12-31/README.md)
on `f10ef7ef`. Advance at 12 Hz, skipping draws during the lead-in. Snap to the camera,
let exposure settle and draw at the selected time. The wide captures are 1280 × 800.

- Yew uses `?showcase=turn&weather=dry&time=afternoon&quality=low`.
- West 8th uses `?showcase=crossing&weather=rain&time=night&quality=high`.
- Changing only [the road surface](../../../static/js/render/road-surface.js) kept the dry High
  and rainy Low frames pixel-identical. On High in rain at 10.5 s, the mean difference in
  brightness between a white stripe and the gap beside it went from 71.2 to 70.5 in the
  afternoon and from 94.2 to 95.2 at night. In snow at 12.5 s it stayed at 46.0. Each reading
  averages 24 pairs of 5 × 5 pixel patches on a 0–255 scale.
- For spray, isolate the change to [tire spray](../../../static/js/render/tire-spray.js) and compare
  the crossing at six seconds in rain on High. One moving car used 20 instances in both versions.
  The afternoon orbit took 259 draws and the night chase 270, unchanged in each pair.
- For the [windshield](../../../static/js/ui/cockpit.js), Chrome's layer measurements showed no
  repaints during 1,920 sampled wiper updates. The blades carried the water on their existing layers.
- [Render parity](../../../scripts/render_parity.mjs) matched all 66 scenes and 4,158 frames in each
  of the ordinary and multi-draw runs. That comparison covers scene data. The pictures above show
  the intended changes to the pixels.

Draw counts cannot establish the cost of the added shader arithmetic. Frame times on a phone and
Safari on a Mac, and the [independent viewer check](../../reference/graphics.md#viewer-check), remain open.

## Keep several views

Save at least two photos in **Photo mode** (`O`). Choose **Contact sheet**, clear the selection
and pick the frames in the order they should appear. **Download PNG** keeps the individual crops
and the credits. [The phone layout](sheet.png) shows five views of Kitsilano from dawn to night.
