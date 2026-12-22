// The library's pictures (ui/challenge-art.js): every registered drive has a scene of its own, drawn as sound
// SVG that a browser will show as an image.
// node --experimental-default-type=module scripts/test_challenge_art.mjs
import { test } from "node:test";
import assert from "./safe_assert.mjs";

const { CHALLENGES, COMPOUND_DRIVES } = await import("../static/js/lab/challenges.js");
const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const { challengeArt, challengeArtUrl, hasScene, isNight } = await import("../static/js/ui/challenge-art.js");
const drives = [...CHALLENGES, ...COMPOUND_DRIVES, ...ROAD_TESTS];

test("every drive has its own scene, and no two pictures are the same", () => {
  assert.deepEqual(
    drives.filter((d) => !hasScene(d)).map((d) => d.id),
    [],
    "add a scene for the new challenge's hazard to ui/challenge-art.js",
  );
  const seen = new Map();
  for (const drive of drives) {
    const art = challengeArt(drive);
    assert.equal(seen.get(art) ?? null, null, `${drive.id} looks the same as another drive`);
    seen.set(art, drive.id);
  }
});

test("each picture is sound SVG: every tag closed, no attribute twice, no missing numbers", () => {
  for (const drive of drives) {
    const art = challengeArt(drive);
    assert.ok(!/NaN|undefined|null|Infinity|\[object/.test(art), `${drive.id} has a missing value`);
    const open = [];
    for (const [tag, close, name, attributes, empty] of art.matchAll(/<(\/?)([a-zA-Z]+)([^<>]*?)(\/?)>/g)) {
      if (close) assert.equal(open.pop(), name, `${drive.id}: ${tag}`);
      else if (!empty) open.push(name);
      const names = [...attributes.matchAll(/([\w:-]+)="[^"]*"/g)].map((m) => m[1]);
      assert.equal(new Set(names).size, names.length, `${drive.id} repeats an attribute: ${tag}`);
    }
    assert.equal(open.length, 0, `${drive.id} leaves ${open.join()} open`);
  }
});

test("a drive without a scene still gets a street, and pictures are drawn once", () => {
  const plain = { id: "a-new-one", hazard: "not-drawn-yet", weather: "dry", time: "afternoon" };
  assert.equal(hasScene(plain), false);
  assert.match(challengeArt(plain), /^<svg /);
  assert.ok(challengeArtUrl(drives[0]).startsWith("data:image/svg+xml"));
  const [first, again] = [1, 2].map(() => challengeArtUrl(drives[0]));
  assert.equal(first, again);
});

test("the picture's light follows the drive's time of day", () => {
  assert.equal(isNight("night"), true);
  assert.equal(isNight("22:00"), true);
  assert.equal(isNight("afternoon"), false);
  assert.equal(isNight("08:00"), false);
});
