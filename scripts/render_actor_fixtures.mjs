// Fresh maps and worlds for actor rendering tests that supply their own canvas.
function actorMap(calming = []) {
  return { edges: new Map(), intersections: new Map(), calming, rail: [], buslanes: [], transit: [] };
}

export function actorRoad({ lane_offsets = [1.75], asphalt = [-3.5, 3.5], calming } = {}) {
  const map = actorMap(calming);
  const length = 110;
  map.edges.set("road", {
    id: "road",
    pts: [
      [0, 0],
      [length, 0],
    ],
    cum: [0, length],
    length,
    lane_width: 3.5,
    lane_offsets,
    asphalt,
  });
  map.extent = [0, -10, length, 10];
  return map;
}

export function actorWorld({ map = actorMap(), ...overrides } = {}) {
  return {
    map,
    t: 0,
    weather: "dry",
    ego: { x: 0, y: 0, psi: 0, v: 0 },
    parked: { list: [], activeDoors: [] },
    crowd: { list: [] },
    contraflow: { riders: [] },
    driveways: { cars: [] },
    roadside: { vehicles: [] },
    doubleParked: { vans: [] },
    laneClosures: { zones: [] },
    workZones: { zones: [] },
    officers: { list: [] },
    ...overrides,
  };
}
