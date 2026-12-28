// Scores viewer-check answers (viewer-check-data.js) against the recorded key
// (docs/validation/graphics-2026-12-12/recognition/key.json). The page imports this module only after
// the answers are submitted, to show the recorded events; scripts/viewer_check_tally.mjs uses it to
// tabulate many exported files.
//
// Pairing is scored exactly. The keywords and brake-light times help a reviewer read the free text.

import { CLIPS, CLIP_SECONDS, FIELDS, validateExport } from "./viewer-check-data.js";

// The four moments in the worksheet's order, with the README's description of what happened.
export const EVENTS = [
  {
    drive: "crossing",
    title: "West 8th crossing",
    happened:
      "A person in yellow walks from the left across the stripes. The blue car’s red brake lights first brighten 0.92 seconds in. Its speed drops from 8.3 to 2.6 m/s.",
  },
  {
    drive: "door-zone",
    title: "The door zone",
    happened:
      "A cyclist approaches a parked car on the right. The traffic-side door starts opening 1 second in and reaches 60° at 1.75 seconds. The blue car eases from 5.9 to 5.1 m/s. Its brake lights stay off.",
  },
  {
    drive: "signal",
    title: "Waiting for a gap",
    happened: "The car on the right signals left in amber and stays in its bay. The blue car continues past it.",
  },
  {
    drive: "departure",
    title: "Joining the flow",
    happened:
      "The same car pulls out after the blue car has passed. By 0.75 seconds it is moving. It is still signalling left at the end.",
  },
];

const SIGNAL = /signal|indicat|blink|flash|amber|orange|yellow light|turn light/;
// What a viewer who recognised the moment is likely to mention, per drive, searched in all three answers.
export const CUES = {
  crossing: {
    person: /pedestrian|person|people|walker|walking|someone|woman|man\b|child|kid/,
    crossing: /crosswalk|crossing|stripes|zebra/,
    braking: /brak|slow|stop|brake light|red light/,
  },
  "door-zone": {
    cyclist: /cycl|bike|bicycl|rider/,
    door: /door/,
    "parked car": /parked|parking|kerb|curb/,
  },
  signal: {
    signal: SIGNAL,
    "waiting car": /wait|parked|stopped|stationary|kerb|curb|bay|parking/,
  },
  departure: {
    "pulls out": /pull|merg|join|enter|leav|depart|start(?:s|ed)? (?:to )?mov|mov(?:es|ed|ing) off|set off/,
    signal: SIGNAL,
  },
};
const RED = /\bred\b|brake light/;
const SECONDS = /(\d+(?:[.,]\d+)?|[.,]\d+)\s*(?:s|secs?|seconds?)\b/i;
const VEHICLE = /\b(?:(?:on|of) )?(?:(?:the|my|our) (?:blue )?|blue )(?:car|vehicle)(?:['’]s)?\b/;
const BRAKE_LIGHTS = /^(?:(?:the|our|my) )?(?:red )?(?:rear )?brake[ -]?(?:lights?|lamps?)$/;
const ONSET =
  / (?:first )?(?:onset|on|red|comes? on|came on|turn(?:s|ed)? (?:on|red)|lit(?: up)?|lights? up|brighten(?:s|ed)?)$/;

export const REVISION_LABELS = { original: "original", current: "revised" };

function clipEntry(key, letter) {
  return key?.clips?.[`${letter}.mp4`] || null;
}

// Inclusive, zero-based ranges. Only the crossing has lit brake lamps in this study.
function validBrakeRanges(ranges, frames, drive) {
  if (!Array.isArray(ranges) || Boolean(ranges.length) !== (drive === "crossing")) return false;
  let last = -1;
  for (const range of ranges) {
    if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isInteger)) return false;
    const [start, end] = range;
    if (start <= last || end < start || end >= frames) return false;
    last = end;
  }
  return true;
}

// Validate the evidence used for scoring before revealing any pairs. Eight distinct slots in these
// four moments give exactly one original and one current clip for every moment.
function readKey(key) {
  if (
    Object.keys(key?.clips || {}).length !== CLIPS.length ||
    Object.keys(key?.comparisons || {}).length !== EVENTS.length
  )
    return { error: "Expected the eight clips and four comparisons." };
  const moments = Object.fromEntries(EVENTS.map(({ drive }) => [drive, {}]));
  const onsets = {};
  for (const letter of CLIPS) {
    const { drive, revision, fps, frames } = clipEntry(key, letter) || {};
    if (!EVENTS.some((event) => event.drive === drive) || !Object.keys(REVISION_LABELS).includes(revision))
      return { error: `Clip ${letter} needs a recognised drive and revision.` };
    if (moments[drive][revision]) return { error: `Duplicate ${revision} clip for ${drive}.` };
    const comparison = key.comparisons[drive];
    if (
      !Number.isFinite(fps) ||
      fps <= 0 ||
      !Number.isSafeInteger(frames) ||
      frames / fps !== CLIP_SECONDS ||
      comparison?.matched_frames !== frames
    )
      return { error: `Clip ${letter} has invalid frame timing or duration.` };
    const ranges = comparison.frame_ranges?.[`brake_lit_${revision}`];
    if (!validBrakeRanges(ranges, frames, drive))
      return { error: `Clip ${letter} has invalid brake-light frame ranges.` };
    moments[drive][revision] = letter;
    onsets[letter] = ranges.length ? ranges[0][0] / fps : null;
  }
  return { moments, onsets };
}

// The clip letters of each moment, from the key: { crossing: { original: "C", current: "H" }, ... }.
export function momentClips(key) {
  const { moments, error } = readKey(key);
  if (error) throw new Error(`Invalid answer key. ${error}`);
  return moments;
}

// When the driven car's brake lamps first light in a clip, in seconds (null when they stay dark).
export function brakeOnset(key, drive, revision) {
  const { moments, onsets } = readKey(key);
  const letter = moments?.[drive]?.[revision];
  return letter ? onsets[letter] : null;
}

// A time the viewer gave ("at 1 s", "0.9 seconds"), in seconds, or null.
export function statedSeconds(textValue) {
  const text = String(textValue || "");
  const match = SECONDS.exec(text);
  if (!match || /\d/.test(text.replace(SECONDS, ""))) return null;
  const seconds = Number(match[1].replace(",", "."));
  return Number.isFinite(seconds) ? seconds : null;
}

// Only simple, explicit descriptions of brake lamps coming on are safe to time automatically.
// Leave bare times, guesses, durations, negations and other events in the text for manual review.
function statedBrakeOnset(answer) {
  if (answer.unclear.includes("lights")) return null;
  const lights = answer.lights.toLowerCase();
  const seconds = statedSeconds(lights);
  if (seconds === null || seconds > CLIP_SECONDS) return null;
  const subject = lights
    .replace(SECONDS, " ")
    .replace(/[.,:()~]/g, " ")
    .replace(/\s+/g, " ")
    .replace(`in clip ${answer.clip.toLowerCase()}`, " ")
    .replace(VEHICLE, " ")
    .replace(/\b(?:at|around|about|roughly|approximately|after|in|into the clip|mark)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(ONSET, "");
  return BRAKE_LIGHTS.test(subject) ? seconds : null;
}

const hundredths = (seconds) => Math.round(seconds * 100) / 100;

// One response against the key: which pairs match, which version the viewer preferred, and per clip the
// cues the answers mention, the fields marked unclear and how far a stated brake-light time is off.
export function scoreExport(data, key) {
  const problems = validateExport(data);
  const result = {
    response_id: data?.response_id || "",
    problems,
    pairs: [],
    clips: [],
    pairs_correct: 0,
    pairs_total: 0,
    unplayed_clips: 0,
    excluded_moments: [],
  };
  const { moments, onsets, error: keyError } = readKey(key);
  if (keyError) problems.push(`Invalid answer key. ${keyError}`);
  if (problems.length) return result;

  // Eligibility is per recorded moment, independent of which clips the viewer put together.
  const failed = new Set(data.clips.filter((answer) => answer.playback === "error").map((answer) => answer.clip));
  result.unplayed_clips = failed.size;
  for (const [drive, { original, current }] of Object.entries(moments)) {
    if (failed.has(original) || failed.has(current)) result.excluded_moments.push(drive);
    else result.pairs_total++;
  }
  for (const pair of data.pairs) {
    const [first, second] = pair.clips.map((letter) => clipEntry(key, letter));
    const played = pair.clips.every((letter) => !failed.has(letter));
    const correct = played ? first.drive === second.drive : null;
    const chosen = clipEntry(key, pair.easier);
    const preferred = chosen ? REVISION_LABELS[chosen.revision] : pair.easier;
    if (correct) result.pairs_correct++;
    result.pairs.push({
      clips: pair.clips,
      drive: correct ? first.drive : null,
      correct,
      preferred: played ? preferred : null,
      detail: pair.detail || "",
    });
  }
  for (const answer of data.clips) {
    const entry = clipEntry(key, answer.clip);
    const played = !failed.has(answer.clip);
    const all = FIELDS.map((field) => answer[field])
      .join(" \n ")
      .toLowerCase();
    const cues = Object.fromEntries(Object.entries(CUES[entry.drive]).map(([name, re]) => [name, re.test(all)]));
    const onset = onsets[answer.clip];
    const stated = played && onset !== null ? statedBrakeOnset(answer) : null;
    const error = stated === null ? null : Math.abs(stated - onset);
    result.clips.push({
      clip: answer.clip,
      drive: entry.drive,
      revision: REVISION_LABELS[entry.revision],
      played,
      interrupted: answer.interrupted === true,
      cues: played ? cues : {},
      unclear: answer.unclear.length,
      blank: !all.trim(),
      lights: answer.lights,
      lights_unclear: answer.unclear.includes("lights"),
      red: played ? RED.test(answer.lights.toLowerCase()) : null,
      brake_onset_s: onset,
      stated_s: stated,
      time_error_s: error === null ? null : hundredths(error),
      within_half_second: error === null ? null : error <= 0.5,
    });
  }
  return result;
}

const count = () => ({ hits: 0, total: 0 });
function tallyOf(map, key, make) {
  if (!map[key]) map[key] = make();
  return map[key];
}

// Many scored responses together: pairing accuracy and preference per moment, how often each cue was
// mentioned per moment and version, unclear fields per version, and stated brake-light times.
export function tabulate(scores) {
  const valid = scores.filter((score) => !score.problems.length);
  const moments = {};
  for (const event of EVENTS)
    moments[event.drive] = {
      title: event.title,
      pairs: count(),
      preferred: { revised: 0, original: 0, neither: 0, unclear: 0 },
      cues: { original: {}, revised: {} },
    };
  const unclear = { original: count(), revised: count() };
  const timeErrors = [];
  let withinHalfSecond = 0;
  let toReview = 0;
  let unplayed = 0;
  let restarted = 0;
  let excludedPairs = 0;
  for (const score of valid) {
    unplayed += score.unplayed_clips;
    excludedPairs += score.excluded_moments.length;
    for (const event of EVENTS) {
      if (score.excluded_moments.includes(event.drive)) continue;
      const moment = moments[event.drive];
      moment.pairs.total++;
      const pair = score.pairs.find((item) => item.drive === event.drive);
      if (!pair) continue;
      moment.pairs.hits++;
      if (pair.preferred in moment.preferred) moment.preferred[pair.preferred]++;
    }
    for (const clip of score.clips) {
      // (a clip that could not play is left out of the cue, unclear and time counts)
      if (!clip.played) continue;
      if (clip.interrupted) restarted++;
      const moment = moments[clip.drive];
      if (!moment) continue;
      const cues = tallyOf(moment.cues, clip.revision, () => ({}));
      for (const [name, hit] of Object.entries(clip.cues)) {
        const cue = tallyOf(cues, name, count);
        cue.total++;
        if (hit) cue.hits++;
      }
      const fields = tallyOf(unclear, clip.revision, count);
      fields.total += FIELDS.length;
      fields.hits += clip.unclear;
      if (clip.time_error_s !== null) {
        timeErrors.push(clip.time_error_s);
        if (clip.within_half_second) withinHalfSecond++;
      } else if (clip.brake_onset_s !== null && clip.lights.trim()) toReview++;
    }
  }
  timeErrors.sort((a, b) => a - b);
  return {
    responses: scores.length,
    valid: valid.length,
    rejected: scores
      .filter((score) => score.problems.length)
      .map((score) => ({ response_id: score.response_id, problems: score.problems })),
    moments,
    unplayed_clips: unplayed,
    restarted_clips: restarted,
    excluded_pairs: excludedPairs,
    unclear,
    brake_time: {
      answers: timeErrors.length,
      median_error_s: timeErrors.length ? timeErrors[Math.floor((timeErrors.length - 1) / 2)] : null,
      within_half_second: withinHalfSecond,
      to_review: toReview,
    },
  };
}

const share = ({ hits, total }) => (total ? `${hits}/${total}` : "–");
const quantity = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

// The tally as Markdown tables, for a pull request or the validation notes.
export function tallyMarkdown(tally) {
  const lines = [
    `${tally.valid} of ${tally.responses} responses complete.`,
    "",
    "| Moment | Paired correctly | Revised easier | Original easier | Neither | Unclear |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const moment of Object.values(tally.moments)) {
    const p = moment.preferred;
    lines.push(
      `| ${moment.title} | ${share(moment.pairs)} | ${p.revised} | ${p.original} | ${p.neither} | ${p.unclear} |`,
    );
  }
  lines.push(
    "",
    "Preferences count only for correctly matched pairs.",
    "",
    "| Moment | Cue | Original clip | Revised clip |",
    "| --- | --- | ---: | ---: |",
  );
  for (const [drive, moment] of Object.entries(tally.moments))
    for (const name of Object.keys(CUES[drive]))
      lines.push(
        `| ${moment.title} | ${name} | ${share(moment.cues.original[name] || count())} | ${share(moment.cues.revised[name] || count())} |`,
      );
  const time = tally.brake_time;
  lines.push(
    "",
    `Fields marked unclear: ${share(tally.unclear.original)} for original clips, ${share(tally.unclear.revised)} for revised clips.`,
    time.answers
      ? `Brake-light timing at the crossing was within 0.5 s in ${time.within_half_second}/${time.answers} answers before rounding. The lower median error was ${time.median_error_s.toFixed(2)} s, rounded to hundredths.`
      : "No crossing answer could be timed automatically.",
    "Cues are keyword matches in the free-text answers. Read the answers before drawing conclusions.",
  );
  if (time.to_review)
    lines.push(
      `The timing totals exclude ${quantity(time.to_review, "crossing light answer")} left for manual review.`,
    );
  if (tally.restarted_clips)
    lines.push(`The tally includes ${quantity(tally.restarted_clips, "clip")} completed after an interruption.`);
  if (tally.unplayed_clips)
    lines.push(
      `Playback failed for ${quantity(tally.unplayed_clips, "clip")}. The tally omits the affected answers and excludes ${quantity(tally.excluded_pairs, "recorded pair")} from matching and preference counts.`,
    );
  for (const rejected of tally.rejected)
    lines.push(`Left out ${rejected.response_id || "a response"}: ${rejected.problems.join(" ")}`);
  return `${lines.join("\n")}\n`;
}
