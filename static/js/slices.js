// Long work in short slices, so the page stays responsive while a street is built. A builder written as a
// generator yields between its steps (a street, a house); everything it makes is the same either way.

// How long a slice runs before it lets the page handle input and draw: half a frame at 60 Hz.
const SLICE_MS = 8;

// Every step at once, for callers that want the finished result now.
export function atOnce(steps) {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

// The same steps with a pause for the page after each slice. `pause` is given what the last step yielded: a long
// builder says there how far it has got.
export async function inSlices(steps, { sliceMs = SLICE_MS, now = () => performance.now(), pause = breathe } = {}) {
  let until = now() + sliceMs;
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (now() < until) continue;
    await pause(step.value);
    until = now() + sliceMs;
  }
}

// Lets the page handle waiting input and draw, then carries on. A message, not requestAnimationFrame or a
// timer: a hidden page never draws and slows its timers down, and the street should still be ready on return.
export function breathe() {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

// Until what was just shown is on screen, or a moment has passed on a page that is not drawing.
export function shown(limitMs = 120) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, limitMs);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      }),
    );
  });
}
