// Held-out seeds (ROADMAP 4.4): suite seeds no fix was tuned against, reported apart from the tuned
// suites. Kitsilano holds out twelve routes from three seeds, as many as its tuned suite; every other map
// holds out two routes from one seed, as many as its tuned smoke suite. The policy is in
// docs/rules-baseline.md: never debug against a held-out result; when a held-out route fails, record it
// and reproduce the failure on a fresh tuned seed instead.
//
// The routes come from the same seeded `buildSuite` as every other suite (ids `s101-1` and so on, so
// they never collide with the tuned seeds' `s1-*`). Changing these seeds or counts starts a new
// held-out set; do it only when the old one has been looked at too closely to count as held out.

const planFor = (seeds, count) => Object.freeze({ seeds: Object.freeze(seeds), count });
export const HELDOUT = Object.freeze({ kitsilano: planFor([101, 102, 103], 4) });
export const HELDOUT_DEFAULT = planFor([101], 2);

// The held-out seeds and routes per seed for a map preset id (a box or an unknown name gets the default).
export const heldoutPlan = (mapId) => (Object.hasOwn(HELDOUT, mapId) ? HELDOUT[mapId] : HELDOUT_DEFAULT);

// Seeds that must never be used to tune: every held-out seed of every map.
export const HELDOUT_SEEDS = Object.freeze(
  [...new Set([...Object.values(HELDOUT), HELDOUT_DEFAULT].flatMap((p) => p.seeds))].sort((a, b) => a - b),
);

// Whether a route ID (`s101-2`) is one of a held-out seed's routes.
export const isHeldoutRoute = (id) => typeof id === "string" && isHeldoutSeed(/^s(\d+)-/.exec(id)?.[1]);

// Older reports and recording headers can store suite seeds as decimal strings.
const isHeldoutSeed = (seed) =>
  HELDOUT_SEEDS.includes(typeof seed === "string" && /^\d+$/.test(seed) ? Number(seed) : seed);

// Saved reports use arrays. A recording can identify a reserved route by its key alone.
export function isHeldoutRun(run) {
  const header = run?.header;
  const suites = [run?.manifest?.suite, header?.manifest?.suite];
  // Soak legs also carry the task's own seeds alongside the saved benchmark config.
  for (const config of [run, run?.config, run?.summary, header, header?.bench, ...suites.map((s) => s?.config)]) {
    if (
      config?.heldout ||
      isHeldoutSeed(config?.seed) ||
      (Array.isArray(config?.seeds) && config.seeds.some(isHeldoutSeed))
    )
      return true;
  }
  for (const suite of suites)
    for (const ids of [suite?.ids, suite?.generated_ids])
      if (Array.isArray(ids) && ids.some(isHeldoutRoute)) return true;
  const reserved = (row) => row?.heldout === true || isHeldoutRoute(row?.id) || isHeldoutRoute(row?.challenge);
  for (const table of [run?.results, run?.scenarios]) {
    if (!table) continue;
    if (!Array.isArray(table) && Object.keys(table).some(isHeldoutRoute)) return true;
    if ((Array.isArray(table) ? table : Object.values(table)).some(reserved)) return true;
  }
  return Object.keys(run?.drives ?? {}).some(isHeldoutRoute);
}

// Whether a report holds exactly its map's whole held-out set: the only way held-out results are read.
export function isWholeHeldoutSet(results, mapId) {
  const plan = heldoutPlan(mapId);
  const ids = new Set(results.map((result) => result.id));
  return (
    results.length === plan.seeds.length * plan.count &&
    plan.seeds.every((seed) =>
      Array.from({ length: plan.count }, (_, i) => `s${seed}-${i + 1}`).every((id) => ids.has(id)),
    )
  );
}

// The held-out suite for a map: each held-out seed's routes, in seed order.
export async function buildHeldoutSuite(map, mapId, options = {}) {
  // (loaded here, so that telling a held-out run apart needs neither the page nor a server)
  const { buildSuite } = await import("./scenarios.js");
  const plan = heldoutPlan(mapId),
    suite = [];
  for (const seed of plan.seeds) {
    if (options.signal?.aborted) break;
    suite.push(...(await buildSuite(map, { ...options, count: plan.count, seed })));
  }
  return suite;
}
