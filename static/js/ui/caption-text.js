// One limit for photo stamps, clips and their input fields. Native maxlength counts
// UTF-16 units and would split some letters and emoji before the input event.
export const CAPTION_MAX = 60;
let segmenter;
export function captionLetters(text) {
  if (Intl.Segmenter) segmenter ??= new Intl.Segmenter();
  const letters = [];
  for (const part of segmenter?.segment(text) ?? text) {
    letters.push(part.segment ?? part);
    if (letters.length > CAPTION_MAX) break;
  }
  return letters;
}

export function limitCaption(text, room = CAPTION_MAX) {
  const value = text.toWellFormed();
  return value.length <= room ? value : captionLetters(value).slice(0, room).join("");
}

// Preserve the suffix after a long paste and leave the caret before it.
export function fitCaptionInput(target, previous) {
  const { value, selectionEnd } = target;
  const limited = limitCaption(value);
  if (limited === value) return;
  const suffix = value.slice(selectionEnd);
  if (suffix && previous.endsWith(suffix)) {
    const head = limitCaption(value.slice(0, selectionEnd), CAPTION_MAX - captionLetters(suffix).length);
    target.setRangeText(head, 0, selectionEnd, "end");
  } else target.value = limited;
}
