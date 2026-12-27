// Number local calendar days independently of daylight saving changes.
export const dayNumber = (t) => {
  const d = new Date(t);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
};
