// What a route asks of its driver, before setting off: how long it takes, how hard it is and why. Read
// from the route as it is driven (map/route.js: its turns, signs and lights), by Explore's planner.

const LEVELS = Object.freeze([
  { level: "easy", label: "Easy", below: 4 },
  { level: "medium", label: "Medium", below: 9 },
  { level: "hard", label: "Hard", below: Infinity },
]);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Counts along a route: `leftsAcross` are left turns with no light to hold the traffic back, `giveWay`
// the unsigned junctions where whoever is on the right goes first.
export function routeFacts(route) {
  const facts = {
    metres: route.length,
    turns: route.turns.length,
    lights: 0,
    stops: 0,
    allWay: 0,
    yields: 0,
    giveWay: 0,
    leftsAcross: 0,
    zones: 0,
    railway: 0,
  };
  for (const { control, turn } of route.controls) {
    const lit = control.type === "signal";
    if (lit) facts.lights++;
    else if (control.type === "stop") {
      facts.stops++;
      if (control.all_way) facts.allWay++;
    } else if (control.type === "yield") facts.yields++;
    else if (control.rule === "equal") facts.giveWay++;
    if (turn === "left" && !lit && !control.all_way) facts.leftsAcross++;
  }
  const edges = new Set(route.edges);
  const zones = route.map.zoneSpans;
  for (const edge of edges) if (zones?.get?.(edge)?.length) facts.zones++;
  const tracks = route.map.rail?.crossings ?? [];
  facts.railway = tracks.filter((crossing) => edges.has(crossing.edge)).length;
  return facts;
}

// How hard a drive is, in one word, with up to two reasons: what weighs most in it.
export function routeDifficulty(facts) {
  const parts = [
    [1.5 * facts.leftsAcross, `${count(facts.leftsAcross, "left turn")} across traffic without a light`],
    [
      0.7 * (facts.stops - facts.allWay) + 0.5 * facts.yields,
      `${count(facts.stops - facts.allWay + facts.yields, "junction")} where you give way to the cross street`,
    ],
    [0.45 * facts.allWay, count(facts.allWay, "all-way stop")],
    [0.45 * facts.giveWay, `${count(facts.giveWay, "junction")} with no signs, where the right goes first`],
    [0.35 * facts.lights, count(facts.lights, "set of lights", "sets of lights")],
    [facts.railway, count(facts.railway, "railway crossing")],
    [facts.zones ? 0.6 : 0, "A school or playground zone"],
    [0.2 * facts.turns, count(facts.turns, "turn")],
  ];
  const score = parts.reduce((sum, [weight]) => sum + weight, 0) + facts.metres / 900;
  const { level, label } = LEVELS.find(({ below }) => score < below);
  const reasons = parts
    .filter(([weight]) => weight >= 0.35)
    .sort((a, b) => b[0] - a[0])
    .slice(0, 2)
    .map(([, reason]) => reason);
  return { level, label, score, reasons: reasons.length ? reasons : ["Straight along quiet streets"] };
}

// Minutes at a careful pace: the limits on the way, and a wait at each light and stop.
export function routeMinutes(route, facts = routeFacts(route)) {
  const cruise = route.edges.reduce((sum, id, i) => {
    const edge = route.map.edges.get(id);
    const metres = i === 0 ? edge.length - route.startS : edge.length;
    return sum + metres / Math.max(3, (edge.limit || 11) * 0.8);
  }, 0);
  const share = route.edges.length ? Math.min(1, route.length / Math.max(1, route.edgeStarts.at(-1))) : 1;
  return Math.max(1, Math.round((cruise * share + facts.lights * 14 + facts.stops * 5 + facts.turns * 3) / 60));
}

export const distanceText = (metres) =>
  metres < 995 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`;
