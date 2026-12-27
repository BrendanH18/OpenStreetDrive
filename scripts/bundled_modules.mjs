// Runs a Node script against the joined modules the pages load (jev/bundle.py) instead of the files
// in static/, so a check of the simulation is also a check that joining changed nothing:
//
//   python3 -c "import sys; sys.path.insert(0, '.'); from jev.bundle import write_site; write_site('/tmp/site')"
//   BUNDLED_SITE=/tmp/site node --import ./scripts/bundled_modules.mjs scripts/test_replay.mjs
//
// Every import of a bundled file resolves to the module the page's import map gives it. Write to a new
// folder each time: one with two bundles in it is refused. Needs Node 22.15 or later.
import { existsSync, readdirSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

const site = process.env.BUNDLED_SITE;
if (!site) throw new Error("Set BUNDLED_SITE to the folder write_site wrote");
const [bundle, ...others] = readdirSync(`${site}/b`, { withFileTypes: true });
if (others.length) throw new Error(`${site}/b holds more than one bundle. Delete it and write it again.`);
if (!bundle?.isDirectory() || !/^[0-9a-f]{16}$/.test(bundle.name))
  throw new Error(`${site}/b must contain one bundle directory named by its hash.`);
const shims = pathToFileURL(`${site}/b/${bundle.name}/`).href;
const script = statSync(new URL("app.js", shims), { throwIfNoEntry: false });
if (!script?.isFile() || !script.size) throw new Error(`${site}/b/${bundle.name} lacks a nonempty app.js.`);
const files = new URL("../static/", import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const bare = { three: "vendor/three/build/three.module.js" }[specifier];
    const addon =
      specifier.startsWith("three/addons/") && specifier.replace("three/addons/", "vendor/three/examples/jsm/");
    const found = nextResolve(bare || addon ? new URL(bare || addon, files).href : specifier, context);
    if (!found.url.startsWith(files)) return found;
    const shim = new URL(found.url.slice(files.length), shims);
    return existsSync(shim) ? { ...found, url: shim.href, format: "module", shortCircuit: true } : found;
  },
});
