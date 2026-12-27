// Your own note on a challenge or road test ("cover the brake past the vans"), written in the drive
// report and shown again on the drive's library card. Kept in this browser, apart from practice progress:
// resetting or restoring progress leaves the notes alone.
export const NOTES_KEY = "jev-fsd-practice-notes-v1";
export const NOTE_LIMIT = 280;

const tidy = (text) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NOTE_LIMIT)
    .trim();

function loadNotes(store) {
  const data = JSON.parse(store.getItem(NOTES_KEY) ?? "{}");
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new TypeError("Invalid practice notes");
  return data;
}

export function readNotes(storage) {
  try {
    const data = loadNotes(storage ?? globalThis.localStorage);
    return Object.fromEntries(
      Object.entries(data)
        .map(([id, text]) => [id, typeof text === "string" && tidy(text)])
        .filter(([, text]) => text),
    );
  } catch {
    return {};
  }
}

// Saves a drive's note, or removes it when the text is empty. False when the browser refuses.
export function saveNote(id, text, storage) {
  try {
    const store = storage ?? globalThis.localStorage;
    const { [id]: _, ...others } = loadNotes(store);
    const note = tidy(text);
    store.setItem(NOTES_KEY, JSON.stringify(note ? { ...others, [id]: note } : others));
    return true;
  } catch {
    return false;
  }
}
