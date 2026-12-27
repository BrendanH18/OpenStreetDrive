// Fixed 60 Hz steps and bounded drives for simulation checks.
import { stepWorld } from "../static/js/sim/step.js";

export const step = (ctx) => stepWorld(ctx, 1 / 60, ctx.world.t * 1000);
export const stepWithInput = (ctx, input = null) => step({ ...ctx, input });

export function runUntil(ctx, cond, seconds) {
  for (let k = 0; k < seconds * 60; k++) {
    step(ctx);
    if (cond()) return true;
  }
  return false;
}

export async function drive(ctx, seconds, each = () => {}, until = () => false) {
  for (let k = 0; k < seconds * 60; k++) {
    step(ctx);
    if (ctx.autopilot.firing) await ctx.autopilot.firing;
    each();
    if (until()) return true;
  }
  return false;
}

export async function advance(ctx, ticks = 1) {
  for (let k = 0; k < ticks; k++) {
    step(ctx);
    if (ctx.autopilot.firing) await ctx.autopilot.firing;
  }
}
