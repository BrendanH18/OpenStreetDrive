// What a traffic light will do: every change of every approach and pedestrian signal over the next while,
// for timing a challenge's actors to a phase or finding out why a drive met a red. It reads the same phase
// functions the simulation does (sim/signals.js). Supply the World to include current power cuts.
//
//   const { signalTimetable } = await import(new URL("js/sim/signal-timetable.js", document.baseURI));
//   const w = window.__jev.world; const [id] = w.map.intersections.keys();
//   console.table(signalTimetable(w.map, id, { world: w }))

import { approachPhase, pedPhase } from "./signals.js";

// Rows { t, in_s, approach, street, shows } in time order: first what each light shows at `from`, then each
// change within `seconds`. `approach` is the edge a light faces, or "walk A" and "walk B" for the people
// crossing alongside that group's traffic. Outage status is held fixed over the interval.
export function signalTimetable(map, id, { world, from = world?.t ?? 0, seconds = 60 } = {}) {
  const junction = map?.intersections?.get?.(id);
  if (!junction) throw new RangeError(`There is no signalled junction ${id} on this map`);
  if (!Number.isFinite(from)) throw new RangeError("signalTimetable from must be a sim time in seconds");
  if (!(seconds > 0 && seconds <= 600)) throw new RangeError("signalTimetable seconds must be above 0, up to 600");
  const lights = (junction.approaches ?? []).map((a) => ({
    approach: a.edge,
    street: map.edges.get(a.edge)?.name || "",
    read: (t) => approachPhase(junction, a.edge, t),
  }));
  for (const group of ["A", "B"])
    if (junction.approaches?.some((a) => a.group === group))
      lights.push({ approach: `walk ${group}`, street: "", read: (t) => pedPhase(junction, group, t) });
  const rows = [];
  const shown = new Map();
  const dark = world?.outages?.isDark(id);
  // Plans change on tenths of the junction's clock, even when the drive starts between them.
  const offset = (junction.offset_s || 0) * 10;
  const start = from * 10 + offset;
  const base = Math.floor(start);
  for (let k = 0; k <= Math.ceil(seconds * 10); k++) {
    const t = k === 0 ? from : (base + k - offset) / 10;
    if (t > from + seconds) break;
    for (const light of lights) {
      const shows = dark ? "dark" : light.read(t);
      if (shown.get(light.approach) === shows) continue;
      shown.set(light.approach, shows);
      rows.push({
        t,
        in_s: k === 0 ? 0 : Math.min(seconds, (base + k - start) / 10),
        approach: light.approach,
        street: light.street,
        shows,
      });
    }
    if (dark) break;
  }
  return rows;
}
