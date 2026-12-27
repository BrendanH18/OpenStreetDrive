import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { challengeById } from "../static/js/lab/challenges.js";
import assert, { assertFields } from "./safe_assert.mjs";
import { captureReadiness, compareReadiness } from "./scenario_readiness.mjs";

const index = JSON.parse(readFileSync(new URL("../data/results.json", import.meta.url), "utf8"));
const script = fileURLToPath(new URL("./scenario_readiness.mjs", import.meta.url));
const full = await captureReadiness(index);
const byId = new Map(full.scenarios.map((row) => [row.id, row]));
const selected = (...ids) => ({ ...full, scope: "selected", scenarios: ids.map((id) => byId.get(id)) });

test("captures every authored recipe and reconciles the frozen suites across the pack change", (context) => {
  assertFields(full, { format: "jev-scenario-readiness/1", scope: "roster", active_suite: "v6" });
  assert.deepEqual(full.missing_from_registry, []);
  assertFields(full.coverage, { scenarios: 64, canonical_members: 62, deterministic_recipes: 64 });
  context.diagnostic(
    `${full.coverage.scenarios} drive recipes, ${full.coverage.maps} maps, ${full.coverage.archived_rows} archived setup rows`,
  );
  for (const row of full.scenarios) {
    assert.deepEqual(row.issues, [], row.id);
    assert.equal(row.recipe.deterministic, true, row.id);
    assert.ok(row.recipe.projection.route.length_m > 100, row.id);
    assert.ok(row.recipe.projection.route.goal_offset_m <= 5, row.id);
    assert.match(row.module.file_fingerprint, /^[a-f0-9]{16}$/, row.id);
    assert.equal(row.recipe.projection.traffic_seed, row.config.seed, row.id);
    assert.equal(row.map.pack, "7", row.id);
    assert.deepEqual(
      row.suites.map((suite) => suite.version),
      ["v1", "v2", "v3", "v4", "v5", "v6"],
      row.id,
    );
    for (const suite of row.suites) {
      if (row.kind === "compound") {
        assert.equal(suite.status, "outside-roster", row.id);
        continue;
      }
      const active = suite.version === full.active_suite;
      assert.equal(suite.status, active ? "matching-setup" : "different-setup", row.id);
      const drift = row.id === "bridges-freeze-first" ? ["version", "map_fingerprint"] : ["map_fingerprint"];
      assert.deepEqual(
        suite.fields.filter(({ status }) => status !== "match").map(({ field }) => field),
        active ? [] : drift,
        row.id,
      );
    }
  }
  assert.equal(byId.get("rush-hour").kind, "compound");
  // (Rules' open-track run of the compound drives, 10 December, and Jev's and Claude Haiku's three
  // open-track repeats each, 11 December)
  assert.deepEqual(
    byId.get("rush-hour").publications.map(({ driver, track }) => [driver, track]),
    [["rules", "open"], ...Array(3).fill(["jev", "open"]), ...Array(3).fill(["llm:claude-haiku-5-5", "open"])],
  );
  assert.equal(byId.get("first-snow").kind, "compound");
  assert.equal(byId.get("road-test-toronto").kind, "road-test");
  assert.ok(byId.get("road-test-toronto").recipe.projection.placement.roadTest.space.b > 0);
  assert.ok(Object.values(full.admission).every((status) => status.startsWith("requires-")));
});

test("exposes evidence at the scenario that uses it", () => {
  const goose = byId.get("goose-crossing");
  assertFields(goose.module, { path: "static/js/lab/challenges/goose-crossing.js", implements_install: true });
  assert.match(goose.recipe.projection.route.geometry_fingerprint, /^[a-f0-9]{16}$/);
  assert.ok(Number.isFinite(goose.recipe.projection.placement.geese.s));
  assert.deepEqual(
    goose.recipe.layers_read.find(({ layer }) => layer === "parks"),
    { layer: "parks", version: "1" },
  );
  assert.deepEqual(
    goose.features.find(({ option }) => option === "geese"),
    {
      option: "geese",
      value: true,
      accepts_world_option: true,
      creates_fleet_state: false,
      audit_metric: "wildlife_conflicts",
      failure_reason: "drove into or too close to geese crossing the road",
    },
  );
  const compound = byId.get("rush-hour");
  assert.equal(compound.local_start_hour, 17);
  assert.ok(compound.recipe.layers_read.some(({ layer }) => layer === "transit"));
  assert.ok(compound.features.some(({ option }) => option === "amberLights"));
  assert.equal(byId.get("road-test-kitsilano").module.path, "static/js/lab/road-tests.js");
  assert.equal(byId.get("road-test-kitsilano").module.implements_install, true);
});

test("separates known archive drift from missing legacy measurements and tracks", async () => {
  const door = byId.get("door-zone");
  const archived = door.publications.find(({ suite_version, track }) => suite_version === "v5" && track === "guarded");
  assert.equal(archived.status, "different-setup");
  assert.deepEqual(
    archived.fields.filter(({ status }) => status !== "match").map(({ field }) => field),
    ["pack", "map_fingerprint"],
  );
  assert.ok(door.publications.some(({ track }) => track === "open"));
  const pilot = door.publications.find(({ driver, suite }) => driver === "llm:deepseek" && suite === "pilot");
  assert.equal(pilot?.track, "guarded");
  assert.equal(pilot.status, "different-setup");
  assert.equal(pilot.fields.find(({ field }) => field === "seed").status, "unavailable");
  assert.ok(
    door.publications.some(
      ({ fields, status }) =>
        status === "incomplete" && fields.some(({ field, status }) => field === "seed" && status === "unavailable"),
    ),
  );
  const drive = { ...challengeById("door-zone"), seed: door.config.seed + 1 };
  const changed = await captureReadiness(index, { roster: [{ drive, kind: "challenge" }], ids: [drive.id] });
  const [row] = changed.scenarios;
  assert.ok(row.issues.includes("canonical-setup"));
  assert.ok(row.suites.every(({ status }) => status === "different-setup"));
  assert.ok(
    row.publications.some(
      ({ fields, status }) =>
        status === "different-setup" && fields.some(({ field, status }) => field === "seed" && status === "changed"),
    ),
  );
});

test("reports a broken map without substituting a route or claiming full coverage", async () => {
  const ids = ["goose-crossing", "door-zone"];
  const { scenarios, coverage } = await captureReadiness(index, {
    ids,
    loadMap: () => {
      throw new Error("map file missing");
    },
  });
  assert.equal(coverage.scenarios, 2);
  assert.deepEqual(
    scenarios.map((row) => row.id),
    ids,
  );
  assertFields(coverage, { deterministic_recipes: 0, maps: 0 });
  for (const row of scenarios) {
    assert.equal(row.map, null);
    assert.equal(row.recipe.error, "map file missing");
    assert.deepEqual(row.issues, ["recipe-build-failed", "canonical-setup"]);
  }
});

test("surfaces an exact lesson reuse alongside related hazards", async () => {
  const drive = challengeById("door-zone");
  const peer = { ...challengeById("fog-junction"), hazard: drive.hazard, lesson: drive.lesson };
  const {
    scenarios: [row],
  } = await captureReadiness(index, {
    ids: [drive.id],
    roster: [
      { drive, kind: "challenge" },
      { drive: peer, kind: "challenge" },
    ],
  });
  assert.deepEqual(row.repeated_lesson, [peer.id]);
  assert.deepEqual(row.related_scenarios, [{ id: peer.id, map: peer.map, lesson: peer.lesson }]);
});

test("compares authored, map and teaching changes without conflating them", () => {
  const initial = selected("door-zone");
  const [original] = initial.scenarios;
  const compare = (edited) => compareReadiness(initial, { ...initial, scenarios: [edited] })[0];
  assert.deepEqual(compare(original), {
    id: "door-zone",
    status: "unchanged",
    differences: [],
    version_review: null,
  });
  const teaching = compare({ ...original, teaching: { ...original.teaching, lesson: "Edit the briefing" } });
  assert.equal(teaching.status, "changed");
  assert.match(teaching.differences[0], /^teaching.lesson:/);
  assert.equal(teaching.version_review, null);
  assert.equal(
    compare({ ...original, map: { ...original.map, map_fingerprint: "ffffffffffffffff" } }).version_review,
    "check-map-impact",
  );
  assert.equal(
    compare({ ...original, definition: { ...original.definition, street: "Another street" } }).version_review,
    "authored-change-with-same-version",
  );
  assert.equal(
    compare({ ...original, config: { ...original.config, car: "wagon" } }).version_review,
    "authored-change-with-same-version",
  );
  const { projection } = original.recipe;
  const next = { ...original.config, version: original.config.version + 1 };
  for (const edit of [{ goal: [10, 10] }, { tags: { ...projection.tags, length_m: 0 } }]) {
    const recipe = { ...original.recipe, projection: { ...projection, ...edit } };
    assert.equal(compare({ ...original, recipe }).version_review, "authored-change-with-same-version");
    assert.equal(compare({ ...original, config: next, recipe }).version_review, null);
  }
  assert.equal(
    compare({ ...original, config: { ...original.config, version: original.config.version - 1 } }).version_review,
    "version-regressed",
  );
});

test("only complete rosters identify removals and partial captures preserve unknown drives", () => {
  const first = selected("door-zone");
  const second = selected("fog-junction");
  assert.deepEqual(compareReadiness(first, second), [{ id: "fog-junction", status: "not-captured" }]);
  assert.deepEqual(compareReadiness({ ...first, scope: "roster" }, { ...second, scope: "roster" }), [
    { id: "fog-junction", status: "added" },
    { id: "door-zone", status: "removed" },
  ]);
  assert.throws(
    () => compareReadiness({ ...first, scenarios: [...first.scenarios, ...first.scenarios] }, second),
    /duplicate.*door-zone/,
  );
});

test("CLI saves and checks reusable reports, reporting version failures without replacing inputs", (context) => {
  const directory = mkdtempSync(join(tmpdir(), "jev-scenario-readiness-"));
  context.after(() => rmSync(directory, { force: true, recursive: true }));
  const baselineFile = join(directory, "baseline.json.gz");
  const alteredFile = join(directory, "changed.json");
  const run = (...args) =>
    spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], {
      cwd: directory,
      encoding: "utf8",
    });
  const args = ["--drive", "goose-crossing,road-test-toronto"];
  const written = run(...args, "--check", "--output", baselineFile);
  assert.equal(written.status, 0, written.stderr);
  assert.equal(written.stdout, "");
  const baseline = JSON.parse(gunzipSync(readFileSync(baselineFile)));
  assert.equal(baseline.scenarios.length, 2);
  const same = run(...args, "--check", "--against", baselineFile);
  assert.equal(same.status, 0, same.stderr);
  const rows = (result) =>
    JSON.parse(result.stdout).comparison.map(({ id, status, version_review }) => [id, status, version_review]);
  const toronto = ["road-test-toronto", "unchanged", null];
  assert.deepEqual(rows(same), [["goose-crossing", "unchanged", null], toronto]);
  baseline.scenarios[0].definition.seed++;
  writeFileSync(alteredFile, JSON.stringify(baseline));
  const changed = run(...args, "--check", "--against", alteredFile);
  assert.equal(changed.status, 1);
  assert.deepEqual(rows(changed), [["goose-crossing", "changed", "authored-change-with-same-version"], toronto]);
  assert.match(run(...args, "--against", alteredFile, "--output", alteredFile).stderr, /different files/);
  assert.match(run("--drive", "unknown-drive").stderr, /Unknown authored drive/);
});
