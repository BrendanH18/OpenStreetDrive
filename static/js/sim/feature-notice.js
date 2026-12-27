// A notice stays up for 2.5 seconds unless the feature specifies a different duration.
export const waitStyle = (line) => (line.wait ? "safety" : "");
export const slowStyle = (line) => (line.slow ? "safety" : "");
export const stopStyle = (line) => (line.stop ? "safety" : "");

export function drivingNotice(at, order, read, style = "safety", duration = 2500) {
  return { at, order, duration, read, style };
}
