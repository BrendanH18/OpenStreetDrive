import { tempTree } from "./check_support.mjs";
import assert, { assertFields } from "./safe_assert.mjs";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { costs, plan } from "./ci_shard.mjs";

const planner = fileURLToPath(new URL("./ci_shard.mjs", import.meta.url));
const root = tempTree();
const times = join(root, "times.json");
const write = (data) => fs.writeFileSync(times, JSON.stringify(data));
const run = (status, ...args) => {
  const r = spawnSync(process.execPath, [planner, "--directory", root, "--times", times, ...args], {
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(r.status, status, r.error?.message ?? r.stdout + r.stderr);
  return r;
};

for (const name of ["test_a.mjs", "test_b name.mjs", "test_z.mjs", "test_bad\nname.mjs"])
  fs.writeFileSync(join(root, name), "");
fs.mkdirSync(join(root, "test_directory.mjs"));
fs.symlinkSync(join(root, "test_directory.mjs"), join(root, "test_linkdir.mjs"));
fs.symlinkSync(join(root, "absent"), join(root, "test_dangling.mjs"));
fs.symlinkSync(join(root, "test_a.mjs"), join(root, "test_alias.mjs"));
write({ seconds: { "test_a.mjs": 2, "test_z.mjs": 6, "test_old.mjs": 4 } });
const fixture = ["--shards", "6"];
const audit = JSON.parse(run(0, ...fixture, "--audit", "--json").stdout);
assertFields(audit, { files: 4, measured: 2 });
assert.equal(audit.missing.join("|"), "test_alias.mjs|test_b name.mjs");
assert.equal(audit.stale.join("|"), "test_old.mjs");
assert.equal(audit.empty_shards.join("|"), "4|5");
assertFields(audit, { fallback_seconds: 6, total_seconds: 20 });
assert.equal(audit.mean_seconds, 20 / 6);
assertFields(audit, { slowest_shard: 0, slowest_seconds: 6 });
assert.match(run(0, ...fixture, "--audit").stdout, /Empty shards: 4, 5/);
assert.match(run(2, ...fixture, "--plan", "--require-current").stderr, /Stale measured times: test_old/);
assert.match(run(2, ...fixture, "--plan", "--require-nonempty").stderr, /Empty shards: 4, 5/);
assert.match(run(2, ...fixture, "--plan", "--max-seconds", "5").stderr, /exceeding 5 s/);
const suggest = (...args) => run(2, "--suggest", "10", ...args).stderr;
assert.match(suggest("--require-measured"), /Missing measured times: test_alias/);
assert.match(suggest("--require-current"), /Stale measured times: test_old/);
assert.match(suggest("--max-seconds", "-1"), /decimal whole number/);
for (const args of [["--max-seconds", "10"], ["--require-nonempty"], ["--dispatch-order"]])
  assert.ok(suggest(...args).includes(`${args[0]} cannot be combined with --suggest`));
assert.equal(JSON.parse(run(0, ...fixture, "--matrix").stdout).shard.join(","), "0,1,2,3,4,5");
assert.equal(JSON.parse(run(0, ...fixture, "--file", "scripts/test_z.mjs", "--json").stdout).file, "test_z.mjs");
assert.equal(run(0, ...fixture, "--shard", "0").stdout.trim(), join(root, "test_alias.mjs"));
assert.equal(
  JSON.parse(run(0, "--shards", "1", "--plan", "--dispatch-order", "--json").stdout)[0].files.at(-1),
  "test_a.mjs",
);
assert.equal(JSON.parse(run(0, ...fixture, "--audit", "--fallback", "0", "--json").stdout).total_seconds, 8);
assert.match(run(2, ...fixture, "--audit", "--fallback", "-1").stderr, /decimal whole number/);
write({ seconds: { "sub/test_a.mjs": 2 } });
assert.match(run(2, ...fixture, "--audit").stderr, /invalid check name/);
const observed = join(root, "report.json");
const timings = (status, ...files) => run(status, ...fixture, "--from-run", files.join(","), "--timings");
write({ seconds: { "test_a.mjs": 2, "test_z.mjs": 6 } });
const sample = { file: "scripts/test_a.mjs", ok: true, seconds: 4.25 };
const samples = (checks) => fs.writeFileSync(observed, JSON.stringify({ checks }));
samples([
  sample,
  { file: "scripts/test_z.mjs", ok: false, seconds: 17 },
  { file: "scripts/test_unrelated.mjs", ok: true, seconds: 9 },
  { file: "scripts/test_alias.mjs", ok: true, seconds: 0 },
]);
const refreshed = JSON.parse(timings(0, observed).stdout).seconds;
assert.equal(refreshed["test_a.mjs"], 4.25);
assert.equal(refreshed["test_alias.mjs"], 0);
assert.equal(refreshed["test_z.mjs"], 6);
assert.equal(Object.hasOwn(refreshed, "test_unrelated.mjs"), false);
samples([sample, sample]);
assert.match(timings(2, observed).stderr, /more than one passing result/);
const other = join(root, "other.json");
fs.writeFileSync(other, JSON.stringify({ checks: [{ ...sample, file: "test_a.mjs", cpu_s: 9 }] }));
samples([{ ...sample, cpu_s: 3 }]);
assert.match(timings(2, observed, other).stderr, /more than one passing result for test_a/);
assert.match(timings(2, other, observed).stderr, /more than one passing result for test_a/);
samples([{ ...sample, ok: false }]);
assert.equal(JSON.parse(timings(0, observed, other).stdout).seconds["test_a.mjs"], 9);
samples([{ ...sample, seconds: -1 }]);
assert.match(timings(2, observed).stderr, /invalid passed duration/);
samples([{ file: "broken" }]);
assert.match(timings(2, observed).stderr, /missing its file or pass status/);
write(null);
assert.match(run(2, ...fixture, "--audit").stderr, /expected a seconds object/);
assert.throws(() => plan(["a", "a"], {}, 1), /only once/);
assert.throws(() => plan([], {}, 0), /whole number/);
assert.throws(() => plan(["a", "b"], { a: 1e308, b: 1e308 }, 1), /overflowed on shard/);
assert.equal(costs(["a"], Object.create({ a: 3 }))("a"), 1);
assert.equal(costs(["a"], { a: -1 })("a"), 1);
