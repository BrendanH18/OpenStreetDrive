// Scores viewer-check answers (viewer-check-data.js) against the recorded key
// (docs/validation/graphics-2026-12-12/recognition/key.json). The page imports this module only after
// the answers are submitted, to show the recorded events; scripts/viewer_check_tally.mjs uses it to
// tabulate many exported files.
//
// Pairing is scored exactly. The free-text answers are read for keywords only (`CUES`): a hint for the
// person reviewing the answers, never a verdict, so the tally always keeps the answers beside it.

import { CLIPS, FIELDS, validateExport } from "./viewer-check-data.js";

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
const SECONDS = /(\d+(?:[.,]\d+)?|[.,]\d+)\s*(?:s\b|sec|second)/;

export const REVISION_LABELS = { original: "original", current: "revised" };

// The clip letters of each moment, from the key: { crossing: { original: "C", current: "H" }, ... }.
export function momentClips(key) {
  const moments = {};
  for (const [clip, entry] of Object.entries(key?.clips || {})) {
    const letter = clip.replace(/\.mp4$/, "");
    if (!CLIPS.includes(letter) || !entry?.drive) continue;
    moments[entry.drive] = { ...moments[entry.drive], [entry.revision]: letter };
  }
  return moments;
}

function clipEntry(key, letter) {
  return key?.clips?.[`${letter}.mp4`] || null;
}

// When the driven car's brake lamps first light in a clip, in seconds (null when they stay dark).
export function brakeOnset(key, drive, revision) {
  const comparison = key?.comparisons?.[drive];
  const ranges = comparison?.frame_ranges?.[`brake_lit_${revision}`];
  const fps = key?.clips && Object.values(key.clips).find((entry) => entry.drive === drive)?.fps;
  if (!Array.isArray(ranges) || !ranges.length || !(fps > 0)) return null;
  return ranges[0][0] / fps;
}

// A time the viewer gave ("at 1 s", "0.9 seconds"), in seconds, or null.
export function statedSeconds(textValue) {
  const match = SECONDS.exec(String(textValue || "").toLowerCase());
  return match ? Number(match[1].replace(",", ".")) : null;
}

// One response against the key: which pairs match, which version the viewer preferred, and per clip the
// cues the answers mention, the fields marked unclear and how far a stated brake-light time is off.
export function scoreExport(data, key) {
  const problems = validateExport(data);
  const result = { response_id: data?.response_id || "", problems, pairs: [], clips: [], pairs_correct: 0 };
  if (problems.length && !Array.isArray(data?.clips)) return result;
  for (const pair of Array.isArray(data?.pairs) ? data.pairs : []) {
    const entries = (Array.isArray(pair?.clips) ? pair.clips : []).map((letter) => clipEntry(key, letter));
    const correct = entries.length === 2 && entries.every(Boolean) && entries[0].drive === entries[1].drive;
    const chosen = clipEntry(key, pair?.easier);
    const preferred = chosen ? REVISION_LABELS[chosen.revision] || chosen.revision : pair?.easier || "";
    if (correct) result.pairs_correct++;
    result.pairs.push({
      clips: Array.isArray(pair?.clips) ? pair.clips : [],
      drive: correct ? entries[0].drive : null,
      correct,
      preferred,
      detail: pair?.detail || "",
    });
  }
  for (const answer of data.clips) {
    const entry = clipEntry(key, answer?.clip);
    if (!entry) continue;
    const all = FIELDS.map((field) => String(answer[field] || ""))
      .join(" \n ")
      .toLowerCase();
    const cues = Object.fromEntries(Object.entries(CUES[entry.drive] || {}).map(([name, re]) => [name, re.test(all)]));
    const onset = brakeOnset(key, entry.drive, entry.revision);
    const stated = statedSeconds(answer.lights);
    result.clips.push({
      clip: answer.clip,
      drive: entry.drive,
      revision: REVISION_LABELS[entry.revision] || entry.revision,
      played: answer.playback !== "error",
      cues,
      unclear: Array.isArray(answer.unclear) ? answer.unclear.length : 0,
      blank: FIELDS.every((field) => !String(answer[field] || "").trim()),
      red: RED.test(String(answer.lights || "").toLowerCase()),
      brake_onset_s: onset,
      stated_s: stated,
      time_error_s: onset !== null && stated !== null ? Math.round(Math.abs(stated - onset) * 100) / 100 : null,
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
  let unplayed = 0;
  for (const score of valid) {
    for (const event of EVENTS) {
      const moment = moments[event.drive];
      moment.pairs.total++;
      const pair = score.pairs.find((item) => item.drive === event.drive);
      if (!pair) continue;
      moment.pairs.hits++;
      if (pair.preferred in moment.preferred) moment.preferred[pair.preferred]++;
    }
    for (const clip of score.clips) {
      // (a clip that could not play is left out of the cue, unclear and time counts)
      if (clip.played === false) {
        unplayed++;
        continue;
      }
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
      if (clip.time_error_s !== null) timeErrors.push(clip.time_error_s);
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
    unclear,
    brake_time: {
      answers: timeErrors.length,
      median_error_s: timeErrors.length ? timeErrors[Math.floor((timeErrors.length - 1) / 2)] : null,
      within_half_second: timeErrors.filter((error) => error <= 0.5).length,
    },
  };
}

const share = ({ hits, total }) => (total ? `${hits}/${total}` : "–");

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
  lines.push("", "| Moment | Cue | Original clip | Revised clip |", "| --- | --- | ---: | ---: |");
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
      ? `Brake-light timing at the crossing was within 0.5 s in ${time.within_half_second}/${time.answers} answers. The lower median error was ${time.median_error_s} s.`
      : "No brake-light time was given at the crossing.",
    "Cues are keyword matches in the free-text answers. Read the answers before drawing conclusions.",
  );
  if (tally.unplayed_clips)
    lines.push(`Left out ${tally.unplayed_clips} clip answers whose clip could not play in the viewer's browser.`);
  for (const rejected of tally.rejected)
    lines.push(`Left out ${rejected.response_id || "a response"}: ${rejected.problems.join(" ")}`);
  return `${lines.join("\n")}\n`;
}
