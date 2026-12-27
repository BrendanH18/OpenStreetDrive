const stripDiacritics = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");

export const fold = (value) => stripDiacritics(value).toLowerCase();
export const foldPunctuation = (value) =>
  stripDiacritics(value).replace(/[‘’ʼ]/g, "'").replace(/[–—‑]/g, "-").toLowerCase();
