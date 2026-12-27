# Keeping the junction clear

Keeping the junction clear (Québec's Highway Safety Code; Québec.ca, "Savoir manœuvrer aux
intersections"): even on a green, a driver must not enter a junction without room past it to clear it
completely. At a signal the box runs from the stop line to the far side of the widest street across
it. A driver short of the line, or up to 1 m over it, waits there while a vehicle ahead on its way past
the junction, going its way, stopped or slower than 3 m/s, leaves less than its own length, the 2.5 m
it would stop behind that vehicle and 1 m clear of the box. A driver further over the line still waits
when moving slower than 2 m/s and short of the crossing street.

Before entering, the driven car also checks for a visible vehicle braking into the queue while still
moving at 3 m/s or faster. It waits if the vehicle's rear bumper would stop within the required space
at its measured rate of slowing, accounting for the change of heading through a turn. The reported
distance is the bumper's current distance past the junction. While the exit stays blocked, a creeping
car keeps braking even in the last half metre before the near edge of the crossing. Once in the
junction the car is committed.

Traffic, buses and streetcars wait 2 m back from the line. Cyclists keep right of the queue, and
vehicles with their sirens on have priority. The box rule applies only at signals outside roundabouts.
At the start of a drive, traffic places cars and bikes by their rear axles. If that puts the front
past a mapped control line or into the crossing on that approach, it moves the vehicle back to leave
its usual 2 m gap, then checks spacing there. It keeps the original draw for planning turns.

The car's sensing reports `junction_box`
(it aims to stop 1 m short of the line, and a slow stop runs on to about the line); Rules gets a
`wait_short_of_junction` candidate and rejects going on past it (`blocks_junction`). Decision models
and LLMs get `junction_box`, a situation line, a motion criterion and a prompt line. The audit counts a
failure to yield (`to: "cross traffic"`, `blocking: true`) once a visit if the car, following its route,
entered the junction while a queue already there left no room, and then stands in it slower than 1 m/s
while its light is red. Its front must reach the near side of the crossing street and the stop line.
On a curved route the projected near side can fall before the line. The coaching score counts standing
in a junction for a second with traffic past it leaving no room ("Stopped in the junction"), with a tip.
The HUD says "JUNCTION · NO ROOM PAST IT · WAIT AT THE LINE" while the light is not red, and AI eyes
outline the vehicle that leaves no room in amber. At an all-way stop, traffic also waits for a car
coming in on a street without a sign there (the short link between two junctions close together),
which does not stop, and that car gives way to one pulling away from an all-way stop's line. Both
reach the seeded benchmark (see [the Rules baseline](../rules-baseline.md)). See
`static/js/sim/junction-box.js`.
