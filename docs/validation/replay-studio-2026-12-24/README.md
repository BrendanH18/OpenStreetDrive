# Replay Studio on West 8th, 24 December 2026

[Replay Studio](../../reference/graphics.md#replay-studio) edits a drive that is already in Rewind.
These checks used the Kitsilano crossing in Chromium with software WebGL on Boat. The desktop
editor below ran from the packaged demo under `/OpenStreetDrive/`. All of its requests stayed within
the demo or used local data and blob URLs.

## One drive, three shots

To reproduce the daytime cut on Low, open `/?showcase=crossing&time=afternoon&quality=low`. Let the car reach
11.5 seconds, open **Rewind** and seek to 10.5 seconds. Choose **Make clip → Auto cut**, set the frame
to **16∶9** and enter “West 8th · Kitsilano”. Select the third shot to see the start of the sweep.

![The 1280 × 800 editor at 8.5 seconds with the three shots and the crossing speed trace](editor.jpg)

| Drive time | Video frames, starting at zero | Camera |
|---|---:|---|
| 3.5 to 6.5 s | 0–71 | Crane descends over the street |
| 6.5 to 8.5 s | 72–119 | Wheel looks forward along the driver's side |
| 8.5 to 11.5 s | 120–191 | Sweep swings behind the car as it slows |

The local app exported a silent 4,864,986-byte VP8 WebM. FFprobe reported 8.000 seconds at
1280 × 720 and 24 frames per second. FFmpeg decoded 192 frames with no repeated frame checksums.
The contact sheet samples the decoded file twice a second, left to right across each row.

![Sixteen frames from the video, from the overhead view to the pedestrian crossing](west-8th.jpg)

## What the close views exposed

In the wheel view, grass showed through the asphalt for eight frames. The two ground surfaces
could round to different depths at a low viewing angle. Increasing the slope bias on just the
asphalt kept it in front of the grass. A check across all 48 wheel frames cropped the bottom
left 832 × 144 pixels and sampled them at 208 × 36. Frames 83–90 previously had more than five
green samples each. After the fix no frame reached that threshold.

The [browser check](../../../scripts/browser_replay_studio.py) also samples that area at full
resolution at drive time 7.125 s. All 119,808 pixels passed its pavement test and none passed its
grass test. The [renderer comparison](../../feature-interface.md#running-the-render-comparison)
before and after the depth change matched in all 66 scenes, both with and without multi-draw.
Each comparison covered 4,158 frames of scene state. The browser check covers the pixels. Separately,
the check for notices on the driving display matched over 16,500 frames.

A parked car also obscured the front wheel during **Profile**. Raising the camera brought both
wheels into view. Both captures below use drive time 7.5 s in a 960 × 600 window during development.

| Original eye height | Raised eye height |
|---|---|
| ![A parked car intrudes over the front wheel](profile-before.jpg) | ![Both wheels are clear of the parked lane](profile-after.jpg) |

## Rain at night

Open `/?showcase=crossing&time=night&weather=rain&quality=high` and record the same 11.5 seconds.
Set the in point to 5.5 s and choose **Auto cut**. Set the three shots to **Hero**, **Profile** and
**Hood** in order, with a **9∶16** frame. Both pictures below show the third shot at 9.25 s.

The driving view draws the dashboard over the bottom of the windshield. Removing the instruments
for the film exposed a gap where the nearest part of the hood was too close for the camera to draw.
The studio now raises its hood camera 20 cm and limits the vertical field of view to 80°. The driving
view keeps its original camera.

| Original hood shot | Raised camera with a narrower lens |
|---|---|
| ![A gap exposes the road below the hood](hood-before.jpg) | ![The hood fills the lower edge and the crossing is clear](hood-after.jpg) |

The [camera test](../../../scripts/test_clip_camera.mjs) casts five rays along the bottom of four frame
shapes for each of six garage car bodies and five combinations of acceleration and cornering.
All 600 rays hit the bodywork beyond the near plane. Closing the studio restored the original camera.

The result was a six-second, 3,700,043-byte VP8 WebM at 720 × 1280. Chromium reported the same dimensions
and duration in the studio player. FFmpeg decoded 144 distinct frames. The blue hood covered the entire
sample strip below the former gap in all 54 frames of the last shot. The strip measured 512 × 80 pixels
starting at (104, 1140), sampled at quarter resolution. The export took about ten minutes using software
rendering on High. The progress view shows the encoder's canvas and estimates the time left.

![Twelve frames from the portrait film, from the approaching headlights to the pedestrian in the rain](rain.jpg)

## Editing and recovery

![Portrait clip, touch controls and the three shots in a 390 × 844 emulated viewport](phone.jpg)

Touch checks covered 15 viewport sizes from 320 × 568 to 1280 × 720. They checked the replay buttons
and the editor at the normal text size, then repeated the editor checks at 150%. A separate test used
the middle eight seconds of a two-minute recording. **Zoom to clip** spread the selection across the
ruler with a second to spare at each end. The [keyboard and touch reference](../../reference/drive-coach-and-hud.md)
describes fine adjustments and undo.

- In six emulated phone sizes, the same finger movement shifted a cut 0.8 seconds on the trace and
  0.08 seconds after sliding up. One tap on **Undo** restored the cut after a drag to its limit.
- The browser test opens a playing replay between two checkpoints, selects another manoeuvre, edits
  the clip and cancels an export. A second export forces the animated WebP path. It decodes at
  406 × 720 with six frames for half a second. A deliberately slow encoder holds each requested
  replay time until it has the frame.
- The download and a simulated device share receive the same filename and byte count. Closing the
  editor restores the selected manoeuvre, replay time and fraction, playback, camera, overlays,
  viewport and focus. The recording keeps the same identity and checkpoint count.
- The [encoder check](../../../scripts/browser_clip_export.py) exports one second at half speed to
  both formats. The WebM has 48 frames and the animated WebP has 24. Both play for two seconds.
  It checks the first and last colours, cancellation and the case with neither encoder available.
- Undo can remove a cut while a pointer still holds it. The test checks that focus stays inside the editor
  so Redo still works. It also loops half a second of replay at half speed and checks the repeat after a second.
- Disconnecting WebGL while the encoder waits for a frame closes the editor, keeps the world paused
  and focuses **Reload graphics**. The existing rainy-night crossing check also passed for chase and hood,
  including a graphics context loss during Rewind.

The two studio browser checks run in the `photos` group of [the browser suite](../../../scripts/test_browser_pages.py).
These runs leave physical phone and GPU performance, Safari, Firefox and the native share sheet unverified.
