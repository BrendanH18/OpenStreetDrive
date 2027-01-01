# Replay Studio on West 8th, 31 December 2026

At 7.5 seconds the blue car is passing a parked SUV at 30 km/h. The overhead shot shows
the gap between the cars. Switch to **Reveal** at the same instant and the crossing ahead
comes into view. The dot on the speed graph stays in place.

![Road review at 7.5 seconds with Aerial selected and the blue car passing a red SUV](aerial.jpg)

## Repeat the edit

1. Open `/?showcase=crossing&time=afternoon&quality=low` and let the drive reach 11.5 seconds.
   Open **Rewind**, pause at 7.5 seconds and choose **Make clip**. The selection runs from 3.5 to 11.5 seconds.
2. Under **Frame**, select **16∶9** and **Speed + graph**. Enter “West 8th · Kitsilano” as the caption.
3. Under **Shots**, choose **Road review** and press **Auto cut**. Hood covers the first two seconds,
   Aerial the middle four and Curb the last two. Select shot 2, focus **Recording time** and press
   Shift + Right twice to get back to 7.5 seconds. The camera buttons now change just the middle shot.
4. Save the overhead view in **Drafts** before trying other cameras. Restore it to return to the
   saved cuts and time. These edits stay in memory while Rewind has the footage on this page.

| Dolly looks back at the driver | Reveal looks down the street |
|---|---|
| ![The blue car seen head on as the camera pulls away](dolly.jpg) | ![The camera rising behind the blue car to show the crossing](reveal.jpg) |

## Looking over the parking lane

Select **Curb** for shot 2 at 7.5 seconds. In the first picture the camera cleared the trunk,
but leaves hid most of the car. The camera now checks the width and lower edge of nearby
tree crowns along its path. It pulls in toward the car as it approaches the branches.

| Checking the trunk alone | Including the crown |
|---|---|
| ![Green leaves cover most of the blue car](curb-before.jpg) | ![Curb moves closer to the road to keep the car in view](curb.jpg) |

The [camera checks](../../../scripts/test_clip_camera.mjs) also put a wall two metres from
the car and check the nearest corners of a pickup in wide and narrow frames. When space runs
out, the camera rises and the lens widens. A separate test passes a low sign at 18 m/s between
two camera samples. With camera motion off, the overhead view must hold its height and bearing.
These tests cover particular obstacles. Traffic and branches can still cross the picture.

## A vertical still and timed captions

With **Reveal** on shot 2, choose **Frame → 9∶16** and **Rule of thirds**. Check **Change caption
for shot 2** and type “Approaching the crossing”. At normal speed, the downloaded WebVTT track
uses the original caption for 0–2 seconds, the new line for 2–6 and the original again for 6–8.
At half speed the cues last twice as long. The speed reading still refers to the original drive.

![The vertical frame with thirds, a shot caption and the PNG and WebVTT buttons](frame.jpg)

[The same edit at 390 × 844](phone.jpg) puts the controls below the preview. The
[editor check](../../../scripts/browser_clip_tools.py) also tries 320 × 568 at 200% text size
and 568 × 320 at 150%. It checks the three tabs, keyboard navigation, undo, draft recovery and
the fit of the guides to the picture.

## What the files contain

- The [studio check](../../../scripts/browser_replay_studio.py) downloads a PNG while the thirds
  guide is on, decodes it and compares every pixel to the preview canvas. The guide stays out of
  the picture. It checks the downloaded captions separately and decodes a six-frame, 406 × 720
  WebP from the crossing before returning to the same point in Rewind.
- The [encoder check](../../../scripts/browser_clip_export.py) uses a synthetic cut with known
  colours, crops, captions and speeds. One second of footage at half speed produced two seconds of
  video in each format. It checked the frames immediately before and at the cut in a 48-frame
  1280 × 720 WebM and a 24-frame 720 × 720 animated WebP.
- The [Photo mode check](../../../scripts/browser_photos.py) saved the new wide and vertical crops
  at 480 × 270 and 169 × 300 pixels. At twice the resolution these became 960 × 540 and 338 × 600.

The captures use the local app on Boat, based on `f10ef7ef`, with Chrome and software WebGL.
The desktop viewport was 1280 × 840. The narrow capture resizes the same page, keeping its
rendering buffer. Real phone performance, WebKit and independent viewer responses remain open.
