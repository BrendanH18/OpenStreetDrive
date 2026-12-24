// What a drive worker does with a page's messages (bench/drive-pool.js): one offline drive at a time on
// the lockstep clock, with the runner the page itself would use, so a drive's result is the same here as
// there. The worker's own script (bench/drive-worker.js) only passes messages in and out, which lets a
// Node check drive this without a worker.
//
//   in   { type: "drive", id, kind: "scenario", map, sha, scenario, options }   a /bench route
//        { type: "drive", id, kind: "challenge", map, challenge, options }      an /arena attempt, by challenge id
//        { type: "pack", path, pack }                                           the map the next drives are on
//        { type: "stop" }                                                       stop the drive under way
//   out  { type: "result", id, result }
//        { type: "error", id, message }                                         the page then drives it itself
//
// `map` is the API path that serves the pack (/api/map?...). A page hands the pack over before the first
// drive on it, so each map is asked for once however many workers there are; a host given none asks for
// it itself, once. `sha` is the fingerprint of the map the page planned the route on (brain/recording.js): a route is
// driven only on the same map data.

import { api } from "../common.js";
import { MapData } from "../map/mapdata.js";
import { mapFingerprint } from "../brain/recording.js";
import { challengeById } from "../lab/challenges.js";
import { evaluateChallenge } from "../lab/evaluation.js";
import { runScenario } from "./runner.js";

export class DriveHost {
  constructor(post, { load = api } = {}) {
    this.post = post;
    this.load = load;
    this.packs = new Map(); // a promise of each pack, by its path
    this.maps = new Map(); // the map /bench routes share, as they share the page's, and its fingerprint
    this.stopped = false;
    this.last = Promise.resolve();
  }

  receive(message) {
    if (message?.type === "stop") this.stopped = true;
    else if (message?.type === "pack") this.packs.set(message.path, Promise.resolve(message.pack));
    else if (message?.type === "drive") this.last = this.last.then(() => this.drive(message));
    return this.last;
  }

  pack(path) {
    if (!this.packs.has(path)) this.packs.set(path, this.load(path));
    return this.packs.get(path);
  }

  async drive({ id, kind, map: path, sha, scenario, challenge, options = {} }) {
    try {
      const pack = await this.pack(path);
      const shouldStop = () => this.stopped;
      if (kind === "scenario") {
        if (!this.maps.has(path)) {
          const map = new MapData(pack);
          this.maps.set(path, { map, sha: mapFingerprint(map) });
        }
        const loaded = this.maps.get(path);
        if (sha !== loaded.sha) throw new Error("A drive worker loaded other map data than the page planned on.");
        const result = await runScenario(loaded.map, scenario, { ...options, shouldStop });
        this.post({ type: "result", id, result });
        return;
      }
      const definition = kind === "challenge" ? challengeById(challenge) : null;
      if (!definition) throw new Error(`A drive worker cannot drive ${kind === "challenge" ? challenge : kind}.`);
      // (`scoreInputs` asks for what its scores are computed from as part of the result: evaluateChallenge
      // gives them to a callback, which a page cannot send)
      const { scoreInputs, ...evaluation } = options;
      let inputs = null;
      if (scoreInputs)
        evaluation.onScoreInputs = (measured) => {
          inputs = measured;
        };
      // (a map of its own for each attempt: a challenge edits the one it is given)
      const result = await evaluateChallenge(new MapData(pack), definition, { ...evaluation, shouldStop });
      if (inputs) result.comparison_score_inputs = inputs;
      this.post({ type: "result", id, result });
    } catch (error) {
      this.post({ type: "error", id, message: String(error?.message || error || "The drive failed.") });
    }
  }
}
