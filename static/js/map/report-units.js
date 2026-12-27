export const round = (value, places = 2) => {
  const scale = 10 ** places;
  return Number.isFinite(value) ? Math.round(value * scale) / scale : null;
};
export const kmh = (mps) => (Number.isFinite(mps) ? Math.round(mps * 3.6) : null);
