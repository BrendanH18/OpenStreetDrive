// Sound captions: a short on-screen line for each sound the drive makes that tells the driver something
// (the horn, an indicator, a siren and whether it is coming or going, a warning bell, a cyclist's bell, a
// car door opening ahead, the reversing beeper and parking sensor, chimes and impacts), for drivers who
// cannot hear them. Captions follow the drive's events,
// not the audio device, so they show with sound off too. A caption that keeps sounding (an
// indicator ticking) holds one line rather than stacking, and each line goes once its sound has
// stopped. Display only.

import { h } from "../common.js";
import { t } from "./strings.js";

export const CAPTION_HOLD_MS = 2200;
export const MAX_CAPTIONS = 3;

// The captions on screen, without a DOM: `show` adds or refreshes one by id, `expire` drops those
// past their time, `list` is newest last.
export class CaptionQueue {
  constructor({ max = MAX_CAPTIONS } = {}) {
    this.max = max;
    this.items = new Map();
  }
  show(id, text, now, holdMs = CAPTION_HOLD_MS) {
    const message = String(text ?? "").trim();
    if (!id || !message || !Number.isFinite(now)) return false;
    const existing = this.items.get(id);
    const changed = !existing || existing.text !== message;
    if (existing) this.items.delete(id); // (re-inserted: the latest sound is the last line)
    this.items.set(id, { id, text: message, until: now + Math.max(200, holdMs), since: existing?.since ?? now });
    while (this.items.size > this.max) this.items.delete(this.items.keys().next().value);
    return changed;
  }
  drop(id) {
    return this.items.delete(id);
  }
  expire(now) {
    let changed = false;
    for (const [id, item] of this.items)
      if (item.until <= now) {
        this.items.delete(id);
        changed = true;
      }
    return changed;
  }
  list() {
    return [...this.items.values()];
  }
  clear() {
    const had = this.items.size > 0;
    this.items.clear();
    return had;
  }
}

// The caption for a feature's sound `name` at `distance` m and its trend ("approaching", "leaving"
// or ""): its own words where the catalog has them.
export function soundCaption(name, distance, trend = "") {
  // (to 10 m, and to 5 m close by)
  const step = distance < 15 ? 5 : 10,
    metres = Math.max(step === 5 ? 5 : 0, Math.round(distance / step) * step);
  if (name === "siren") {
    const key = trend ? `caption.siren.${trend}` : "caption.siren";
    return t(key, { distance: metres });
  }
  const own = `caption.${name}`;
  return t(own, { distance: metres }) === own ? t("caption.sound", { distance: metres }) : t(own, { distance: metres });
}

export class Captions {
  constructor({ root = document.body, now = () => performance.now() } = {}) {
    this.now = now;
    this.enabled = false;
    this.queue = new CaptionQueue();
    // (a log a reader can move through, but not a live region: the sounds themselves are heard, and
    // incidents are already announced)
    this.el = h("div", {
      id: "sound-captions",
      class: "sound-captions",
      role: "log",
      "aria-live": "off",
      "aria-label": "Sound captions",
      hidden: true,
    });
    root.append(this.el);
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (!this.enabled) this.queue.clear();
    this.render();
  }

  show(id, text, holdMs) {
    if (!this.enabled) return false;
    if (this.queue.show(id, text, this.now(), holdMs)) this.render();
    return true;
  }

  drop(id) {
    if (this.queue.drop(id)) this.render();
  }

  clear() {
    if (this.queue.clear()) this.render();
  }

  // Compare the final order once per frame: ongoing sounds can each move to the back on every refresh.
  tick() {
    if (this.queue.expire(this.now())) return this.render();
    let i = 0;
    for (const id of this.queue.items.keys()) if (id !== this.shown[i++].id) return this.render();
  }

  render() {
    const items = this.enabled ? this.queue.list() : [];
    this.shown = items;
    this.el.hidden = !items.length;
    this.el.replaceChildren(
      ...items.map((item) => h("p", { class: "sound-caption", "data-caption": item.id }, `[${item.text}]`)),
    );
  }
}
