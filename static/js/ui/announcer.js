// Screen-reader announcements: two visually hidden live regions, polite for status the driver asks
// for and assertive for incidents that need attention now. Repeating the same text re-announces it
// (the region is cleared first), but not within `repeatMs`, so a burst of events reads once.

import { h } from "../common.js";
import { compassPoint as displayCompassPoint, speedingLevel } from "./guidance.js";
import { t } from "./strings.js";
import { limitIn, spokenUnit, steadySpeed } from "./units.js";

export class Announcer {
  constructor({ root = document.body, repeatMs = 1500, now = () => Date.now() } = {}) {
    this.repeatMs = repeatMs;
    this.now = now;
    this.last = new Map();
    this.polite = h("div", { class: "sr-only", role: "status", "aria-live": "polite", "aria-atomic": "true" });
    this.assertive = h("div", { class: "sr-only", role: "alert", "aria-live": "assertive", "aria-atomic": "true" });
    root.append(this.polite, this.assertive);
  }

  // Read `text` out. Returns whether it was queued (false for an immediate repeat or empty text).
  // `force` reads it even so (an answer to a key the driver pressed).
  say(text, { assertive = false, force = false } = {}) {
    const message = String(text ?? "").trim();
    if (!message) return false;
    const t = this.now();
    if (!force && t - (this.last.get(message) ?? -Infinity) < this.repeatMs) return false;
    this.last.set(message, t);
    if (this.last.size > 32) this.last.delete(this.last.keys().next().value);
    const region = assertive ? this.assertive : this.polite;
    region.textContent = "";
    // (a separate task, so assistive technology sees the region change even for the same text)
    setTimeout(() => {
      region.textContent = message;
    }, 30);
    return true;
  }
}

const clean = (text) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();

// The eight compass points for a sim heading (radians counter-clockwise from east).
export function compassPoint(heading) {
  const point = displayCompassPoint(heading);
  return point ? t(`compass.${point.toLowerCase()}`) : "";
}

export const spokenSpeed = (speed, units) => t("status.speed", { speed, unit: spokenUnit(units) });

// The spoken driving status for the status key (K): speed against the limit, who is driving, the
// street and heading, the route guidance and the conditions, in that order, leaving out what is
// unknown.
export function statusReadout({
  speedMps,
  limitMps,
  units = "kmh",
  driver = "",
  paused = false,
  street = "",
  heading = null,
  navDistance = "",
  navText = "",
  conditions = "",
} = {}) {
  const parts = [];
  const speed = steadySpeed(speedMps, null, units);
  const limit = limitIn(limitMps, units);
  if (speed != null) {
    let line = spokenSpeed(speed, units);
    if (speedMps < -0.3) line += t("status.reverse");
    if (limit != null) {
      line += t("status.limit", { limit });
      if (speed > limit && speedingLevel(speedMps, limitMps)) line += t("status.over");
    }
    parts.push(line);
  }
  if (paused) parts.push(t("status.paused"));
  if (clean(driver)) parts.push(clean(driver).toLowerCase() === "manual" ? t("status.manual") : clean(driver));
  if (clean(street)) parts.push(t("status.street", { street: clean(street) }));
  if (Number.isFinite(heading)) parts.push(t("status.heading", { direction: compassPoint(heading) }));
  const nav = [clean(navDistance), clean(navText)].filter(Boolean).join(", ");
  if (nav) parts.push(nav);
  if (clean(conditions)) parts.push(clean(conditions).replace(/ · /g, ", "));
  return parts.length ? `${parts.join(". ")}.` : t("status.none");
}

// The drive's incidents so far, for a second press of the status key: counts of each kind that
// happened, in plain words ("This drive: 1 collision, 2 kerb strikes."). `kerbStrikes` comes from the
// drive's events (the world keeps no counter for them).
const INCIDENT_COUNTS = [
  ["collisions", "count.collisions"],
  ["red_lights_run", "count.redLights"],
  ["stop_signs_run", "count.stops"],
  ["failed_to_yield", "count.yields"],
];
export function incidentsReadout(violations = {}, kerbStrikes = 0) {
  const list = [];
  for (const [field, key] of INCIDENT_COUNTS) {
    const count = Number(violations?.[field]);
    if (Number.isFinite(count) && count > 0) list.push(t(key, { count: Math.round(count) }));
    if (field === "collisions" && Number.isFinite(kerbStrikes) && kerbStrikes > 0)
      list.push(t("count.kerbs", { count: Math.round(kerbStrikes) }));
  }
  const offRoad = Number(violations?.off_road_s);
  if (Number.isFinite(offRoad) && offRoad >= 1) list.push(t("count.offRoad", { count: Math.round(offRoad) }));
  return list.length ? t("status.incidents", { list: list.join(", ") }) : t("status.incidents.none");
}
