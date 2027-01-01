// Match the single line drawn on the picture, keeping the full text even on narrow frames.
function cueText(caption) {
  return String(caption ?? "")
    .toWellFormed()
    .replaceAll("\0", "")
    .replace(/\s+/g, " ")
    .trim()
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

const timestamp = (ms) => new Date(ms).toISOString().slice(11, 23);

export function clipSubtitles(edit) {
  const cues = [];
  for (const [index, shot] of edit.shots.entries()) {
    const text = cueText(shot.caption ?? edit.caption);
    if (!text) continue;
    const to = edit.shots[index + 1]?.at ?? edit.to;
    const previous = cues.at(-1);
    if (previous?.text === text && previous.to === shot.at) previous.to = to;
    else cues.push({ at: shot.at, to, text });
  }
  if (!cues.length) return "";

  const ms = (t) => Math.round(((t - edit.from) * 1000) / edit.rate);
  let file = "WEBVTT\n\n";
  for (const { at, to, text } of cues) {
    const start = ms(at);
    // Even a lone checkpoint exports one picture. WebVTT requires a positive cue duration.
    const end = Math.max(start + 1, ms(to));
    file += `${timestamp(start)} --> ${timestamp(end)}\n${text}\n\n`;
  }
  return file;
}
