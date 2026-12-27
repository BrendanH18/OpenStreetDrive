// A single kind of incident with a counter, a report gated on first sight, and a tip.
// Features with several counters or frame-by-frame scoring provide their own coach.
export function incidentCoach({
  seen,
  counter,
  event,
  incident = event,
  message,
  details,
  report,
  reportOrder,
  deductions,
  tip,
  ...other
}) {
  return {
    init: () => ({ [seen]: false, [counter]: 0 }),
    seen,
    events: {
      [event](score, ev) {
        score[counter]++;
        score.incident(incident, message(ev), details?.(ev));
      },
    },
    reports: [{ at: "end", order: reportOrder, read: (score) => (score[seen] ? { [report]: score[counter] } : {}) }],
    deductions: deductions.map((entry) => ({ ...entry, counter })),
    tips: [{ ...tip, when: (score) => score[counter] }],
    ...other,
  };
}
