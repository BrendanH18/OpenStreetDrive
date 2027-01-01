// A clip uses the recorder's absolute seconds, even when the oldest checkpoint has rolled off or
// the film plays at half speed. Edits leave earlier versions intact and return them on a no-op.
export const MAX_CLIP_SECONDS = 20;
export const MIN_SHOT_SECONDS = 0.5;
export const MAX_SHOTS = 8;
export const WEBM_FPS = 24;
const DEFAULT_SECONDS = 8;
const EPS = 1e-9; // the same tolerance as checkpointAt for a replay time landing exactly on a cut
const clamp = (t, low, high) => Math.max(low, Math.min(high, t));

// Centre the clip on the playhead. Near either end, slide the whole window before shortening it.
export function createEdit(first, last, t = last) {
  const from = clamp(t - DEFAULT_SECONDS / 2, first, last - DEFAULT_SECONDS);
  return { from, to: Math.min(last, from + DEFAULT_SECONDS), rate: 1, shots: [{ at: from, camera: "chase" }] };
}

// A cut belongs to the incoming shot. Before and after the clip, hold its first and last poses.
export function shotAt(edit, t) {
  const index = Math.max(
    0,
    edit.shots.findLastIndex((shot) => shot.at <= t + EPS),
  );
  const { at, camera } = edit.shots[index];
  const to = edit.shots[index + 1]?.at ?? edit.to;
  const progress = to > at ? clamp((t - at) / (to - at), 0, 1) : 0;
  return { index, at, to, camera, progress };
}

// An edge is "from", "to" or the index of the incoming shot at an interior cut.
export const edgeTime = (edit, edge) => (edge === "from" || edge === "to" ? edit[edge] : edit.shots[edge].at);

// Move one edge and hold the others still. An exceptionally short recording keeps its whole span.
// Extending a clip stretches the outer shot. Trimming drops any fragment shorter than half a
// second, so the neighbouring camera takes over that fragment and all interior cuts stay put.
export function trimEdit(edit, edge, t, first, last) {
  if (!Number.isFinite(t) || last - first <= MIN_SHOT_SECONDS) return edit;
  const index = Number(edge);
  if (Number.isInteger(index) && index > 0 && index < edit.shots.length) {
    const shot = edit.shots[index];
    const low = edit.shots[index - 1].at + MIN_SHOT_SECONDS;
    const high = (edit.shots[index + 1]?.at ?? edit.to) - MIN_SHOT_SECONDS;
    const at = clamp(t, low, high);
    if (Math.abs(at - shot.at) <= EPS) return edit;
    return { ...edit, shots: edit.shots.with(index, { ...shot, at }) };
  }
  let { from, to } = edit;
  if (edge === "from") from = clamp(t, Math.max(first, to - MAX_CLIP_SECONDS), to - MIN_SHOT_SECONDS);
  if (edge === "to") to = clamp(t, from + MIN_SHOT_SECONDS, Math.min(last, from + MAX_CLIP_SECONDS));
  if (Math.abs(from - edit.from) <= EPS && Math.abs(to - edit.to) <= EPS) return edit;

  const [opening, ...cuts] = edit.shots;
  const shots = [{ ...opening, at: from }];
  for (const cut of cuts) {
    if (cut.at - from < MIN_SHOT_SECONDS - EPS) shots[0] = { ...cut, at: from };
    else if (to - cut.at >= MIN_SHOT_SECONDS - EPS) shots.push(cut);
  }
  return { ...edit, from, to, shots };
}

export function setCameraAt(edit, t, camera) {
  const shot = shotAt(edit, t);
  if (shot.camera === camera) return edit;
  return { ...edit, shots: edit.shots.with(shot.index, { ...edit.shots[shot.index], camera }) };
}

// A shot without an override inherits the clip caption. An empty override hides it for that shot.
export function captionAt(edit, t) {
  return edit.shots[shotAt(edit, t).index].caption ?? edit.caption;
}

export function setShotCaption(edit, t, caption) {
  const { index } = shotAt(edit, t);
  const shot = edit.shots[index];
  if (shot.caption === caption) return edit;
  const updated = { ...shot, caption };
  if (caption === undefined) delete updated.caption;
  return { ...edit, shots: edit.shots.with(index, updated) };
}

export function canSplit(edit, t) {
  const { at, to } = shotAt(edit, t);
  return edit.shots.length < MAX_SHOTS && t - at >= MIN_SHOT_SECONDS - EPS && to - t >= MIN_SHOT_SECONDS - EPS;
}

export function splitShot(edit, t) {
  if (!canSplit(edit, t)) return edit;
  const { index } = shotAt(edit, t);
  return { ...edit, shots: edit.shots.toSpliced(index + 1, 0, { ...edit.shots[index], at: t }) };
}

// Removing a cut carries the preceding camera through the selected shot.
export function joinShot(edit, t) {
  const { index } = shotAt(edit, t);
  return index ? { ...edit, shots: edit.shots.toSpliced(index, 1) } : edit;
}

export const canAutoEdit = (edit) => edit.to - edit.from >= 3 - EPS;

// Establish the street, cut in briefly to the wheel, then pull back for the finish. Leave out
// the close-up on a short clip and keep a single steady view on the shortest ones.
export function autoEdit(edit) {
  const { from, to } = edit;
  const span = to - from;
  const moving = canAutoEdit(edit);
  const closeUp = span >= 5 - EPS;
  const shots = [{ at: from, camera: moving ? "crane" : "chase" }];
  if (closeUp) shots.push({ at: from + span * 0.375, camera: "wheel" });
  if (moving) shots.push({ at: from + span * (closeUp ? 0.625 : 0.5), camera: "sweep" });
  const same =
    shots.length === edit.shots.length &&
    shots.every(({ at, camera }, i) => at === edit.shots[i].at && camera === edit.shots[i].camera);
  return same ? edit : { ...edit, shots };
}
