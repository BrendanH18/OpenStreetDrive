# Device check, 19 December 2026

[How to use it](../../render-performance.md#device-check) ·
[Graphics overhaul, step 7](../../../graphicsoverhaul.md#step-7-verify-the-complete-drive)

Open one link on a phone or a computer, tap **Start** and leave it for 13 minutes. The page says whether
the device met its frame-rate goal and gives you a result to share.

**No device has been timed with it yet.** Everything below ran in browsers on a cloud machine without a
graphics chip. It shows that the check works, not how fast any device is.

| On a phone | On a computer |
| --- | --- |
| ![The phone screen while the check drives: a card with the drive, the time left and Stop above the street](phone.jpg) | ![The same card at the top of a desktop window](desktop.jpg) |

![The result of a shortened test drive, headed Not valid evidence, with each drive's numbers](result.jpg)

## What was checked

**The whole check at its real length**, once at phone size and once at desktop size, in Chromium:

| | Phone | Computer |
| --- | ---: | ---: |
| Ten-minute drive: distance | 3,454 m | 3,080 m |
| Simulated time in those ten minutes | 592 s | 524 s |
| Longest stop | 20 s | 20 s |
| Arrival reports, pauses, parking | 0 | 0 |
| Every drive's timing began at | 10.02 s | 10.02 to 10.05 s |

These two runs used the real page, controls and simulation, but skipped drawing the 3D picture except for
a few stills. Chromium's software rendering draws less than one frame a second there, too slow for the car
to go anywhere.
The page still marked both results as not valid evidence.

**The same drive in Node:** ten minutes cover 3,596 m, nearly two laps, with no arrival, parking, collision
or rule broken, and a longest stop of 20 s. After a rewind the drive repeats itself exactly, compared at
10, 30 and 45 s. `DEVICE_CHECK_FULL=1` on `scripts/test_device_check.mjs` repeats this. CI runs a shorter one.

**Shortened checks with every frame drawn**, each with a turned screen during the second drive and a retry
that kept the first:

| Browser | Size | Screen kept on |
| --- | --- | --- |
| Chromium | 390 × 844, 320 × 568 and 1440 × 900 | Refused, so the warning showed first |
| Chromium, the packaged demo | 390 × 844 | Refused, so the warning showed first |
| WebKit | 390 × 844 and 1440 × 900 | Granted |

**In CI**, a browser check covers a refused screen lock, a locked screen, a reload halfway, the saved file
and sharing. Another opens the link on the packaged demo. An ordinary drive loads none of this code.

## What only a device can show

- Real frame rates, heat and battery use.
- An iPhone or iPad keeping its screen on for 13 minutes, and Safari's share sheet taking the file.
- How the page behaves when a phone runs short of graphics memory on High.

## Limits

- The two one-minute drives cover the same ground only while the device keeps up with real time. On a
  slower one, High gets less far. The result says so.
- A change to the map, the routers or the Rules driver can change the drive. Compare results from the same
  version. The file records it on the demo.
- The check loads with the drive paused, so its startup time leaves out the first simulation step.
- Safari does not name the graphics chip, so software rendering there cannot be spotted.
