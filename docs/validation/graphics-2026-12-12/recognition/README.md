# What changed ahead?

Watch the eight clips in order, once at normal speed with the controls hidden.
Each lasts 3½ seconds. You will see four moments twice. The clips show no driving
prompts or driver decisions. Nothing is recorded automatically.

**Take it in the browser.** The [viewer check](http://localhost:8322/viewer-check) in the local
app, or [`viewer-check.html`](https://brendanh18.github.io/OpenStreetDrive/viewer-check.html) in the
public demo, plays the clips in this order with the controls hidden and keeps your answers in the
browser. When you submit, it gives you a file to send back. It shows the recorded events only after
that. The worksheet below is the same check on paper.
[Running the check and tabulating answers](../../../reference/graphics.md#viewer-check)

For each clip, write down which road users moved, which waited and where the next
conflict might be. If you notice a light change, give its colour, the vehicle it
belongs to and the time in the clip. Write “unclear” wherever you had to guess.

| Clip | Who moved or waited? | Where was the risk? | Lights and time |
| --- | --- | --- | --- |
| [A](A.mp4) | | | |
| [B](B.mp4) | | | |
| [C](C.mp4) | | | |
| [D](D.mp4) | | | |
| [E](E.mp4) | | | |
| [F](F.mp4) | | | |
| [G](G.mp4) | | | |
| [H](H.mp4) | | | |

After the first pass, match the two clips of each moment. Set those observations and matches
aside before opening the replays. Mark any clip that would not play. Play each pair again.
Which version, if either, made the event easier to recognise? Give the first visual
detail that helped. Record the device, browser and screen size alongside your answers.

<details>
<summary>Check the recorded events after watching</summary>

| Event | Original | Revised | What happened |
| --- | --- | --- | --- |
| West 8th crossing | C | H | A person in yellow walks from the left across the stripes. The blue car’s red brake lights first brighten 0.92 seconds in. Its speed drops from 8.3 to 2.6 m/s. |
| The door zone | A | G | A cyclist approaches a parked car on the right. The traffic-side door starts opening 1 second in and reaches 60° at 1.75 seconds. The blue car eases from 5.9 to 5.1 m/s. Its brake lights stay off. |
| Waiting for a gap | F | D | The car on the right signals left in amber and stays in its bay. The blue car continues past it. |
| Joining the flow | E | B | The same car pulls out after the blue car has passed. By 0.75 seconds it is moving. It is still signalling left at the end. |

The rider partly obscures the door in the chase view. Compare the
[opening door](../door-zone-5.5-detail.jpg) and the [fully open door](../door-zone-6-detail.jpg)
after the first viewing. The [lamp timing](key.json) uses the recorded brightness above
0.1 on a scale of 0 to 1. Each clip starts at frame zero.

The [recorded states and video hashes](key.json) give the original drive times, vehicle
speeds, signal and door state, and the revision behind each letter. The clips used the
Rules driver and High quality at 800 × 500. The first three pairs in the table use the
chase camera. For the last pair a fixed camera looks along the road from just behind
the parking bay. Each pair used the same route and seed. The simulation advanced five
ticks for each frame. The [side-by-side video](compare.mp4) shows these four moments
in order. The [hood and chase recordings](../README.md#the-crossing) cover a longer
approach in four kinds of weather.

</details>

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
