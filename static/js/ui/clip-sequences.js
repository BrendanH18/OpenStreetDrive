import { autoEdit, canAutoEdit } from "./clip-edit.js";

export const SEQUENCES = Object.freeze({
  classic: "Classic",
  review: "Road review",
  cinematic: "Cinematic",
});

// Follow Classic's timing from the nose to the tail, skipping the profile on short clips.
const CINEMATIC = { crane: "dolly", wheel: "profile", sweep: "reveal" };

function sequenceShots(edit, style) {
  if (style === "review") {
    // A new clip centres on the selected moment. Hold north up across it, clear of either cut.
    const { from, to } = edit;
    const span = to - from;
    return [
      { at: from, camera: "hood" },
      { at: from + span * 0.25, camera: "aerial" },
      { at: from + span * 0.75, camera: "curb" },
    ];
  }
  // autoEdit can reuse the original shots. Keep only the cuts and cameras when recutting.
  return autoEdit(edit).shots.map(({ at, camera }) => ({
    at,
    camera: style === "cinematic" ? CINEMATIC[camera] : camera,
  }));
}

export function sequenceEdit(edit, style = "classic") {
  if (!canAutoEdit(edit) || !Object.hasOwn(SEQUENCES, style)) return edit;
  const shots = sequenceShots(edit, style);
  const same =
    shots.length === edit.shots.length &&
    edit.shots.every((shot, i) => {
      return shot.at === shots[i].at && shot.camera === shots[i].camera && Object.keys(shot).length === 2;
    });
  return same ? edit : { ...edit, shots };
}
