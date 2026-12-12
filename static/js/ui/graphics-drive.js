// Bookmarks for the art reference. These are ordinary Watch drives on mapped lanes. Build the
// route from the current pack and let the same Rules driver and seeded crowd play the scene.
import { routeFromLanes } from "../demo/routing.js";
import { headingAt, pointAt, projectPoint } from "../map/mapdata.js";
import { WEATHER } from "../sim/weather.js";
import { parseHour } from "../sim/world-clock.js";

const drives = {
  crossing: { title: "West 8th Avenue", lanes: [["e149", 0]], start: 111, crossing: "x8523090445", seed: 116 },
  stop: { title: "West 6th Avenue", lanes: [["e601", 0]], start: 60, crossing: "x356812258", seed: 98 },
  turn: {
    title: "Yew to West Broadway",
    lanes: [
      ["e297", 0],
      ["e392", 1],
      ["e252", 1],
    ],
    start: 80,
    goal: 52,
    seed: 18,
  },
};

export function graphicsDrive(params) {
  const name = params.get("showcase");
  if (!Object.hasOwn(drives, name)) return null;
  const drive = drives[name];
  const weather = params.get("weather");
  return (map) => {
    const lanes = drive.lanes.map(([id, index]) => {
      const lane = map.lane(id, index);
      if (!lane) throw new Error(`The reference lane ${id}:${index} is missing from Kitsilano.`);
      return lane;
    });
    const first = lanes[0],
      last = lanes.at(-1);
    const s = drive.start;
    const [x, y] = pointAt(first.pts, first.cum, s);
    let end = drive.goal;
    if (drive.crossing) {
      const mark = map.crosswalks.find((c) => c.id === drive.crossing);
      if (!mark) throw new Error("The reference crossing is missing from Kitsilano.");
      const cross = projectPoint(last.pts, last.cum, [mark.x, mark.y]);
      end = Math.min(cross.s + 58, last.length - 4);
    }
    const route = routeFromLanes(map, lanes, s, end);
    return {
      brain: "rules",
      npcs: 0,
      features: "bare",
      hour: parseHour(params.get("time")),
      weather: Object.hasOwn(WEATHER, weather) ? weather : "dry",
      scenario: {
        id: drive.title,
        start: { edge: first.edge, lane: first.idx, s, x, y, psi: headingAt(first.pts, first.cum, s) },
        route,
        goal: route.polyline.at(-1),
        traffic_seed: drive.seed,
      },
    };
  };
}
