// @ts-check
/**
 * What the Avensis's LCD panels show, as strings for the seven-segment
 * fields (lcd.js), and the clock's timing. Pure, no DOM.
 */

/** @typedef {"odo"|"trip"} Readout */

/** Lower LCD line of the speedometer: the total (ODO) or trip A, switched by a click. */
export const READOUTS = Object.freeze(/** @type {Readout[]} */ (["odo", "trip"]));

/** The other readout. @param {Readout} r @returns {Readout} */
export const nextReadout = (r) => (r === "odo" ? "trip" : "odo");

/** Whole km, at most six digits (the display rolls over past 999999). @param {number} km */
export function formatOdometer(km) {
  const v = Number.isFinite(km) ? Math.max(0, Math.floor(km)) : 0;
  return String(v % 1_000_000);
}

/** Km and tenths, e.g. "30.7"; the tenths are cut, not rounded, like a counter. @param {number} km */
export function formatTrip(km) {
  const tenths = Number.isFinite(km) ? Math.max(0, Math.floor(km * 10 + 1e-6)) : 0;
  return `${Math.floor(tenths / 10) % 10_000}.${tenths % 10}`;
}

/** Outside air temperature in whole deg C; dashes when unknown. @param {number|null|undefined} c */
export function formatAmbient(c) {
  if (c == null || !Number.isFinite(c)) return "--";
  const v = Math.round(Math.min(70, Math.max(-60, c)));
  return String(v === 0 ? 0 : v); // never "-0"
}

/**
 * Clock digits for a four-cell field with a colon after the second cell:
 * 24-hour, hours without a leading zero, e.g. "928" shows " 9:28".
 * @param {number} h @param {number} m
 */
export const formatClock = (h, m) => `${h}${String(m).padStart(2, "0")}`;

/**
 * A fixed "HH:MM" time (static mode) or the device's local time.
 * @param {string|null|undefined} fixed @param {Date} now
 * @returns {{ h: number, m: number }}
 */
export function clockTime(fixed, now) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(fixed ?? "");
  if (m) return { h: Number(m[1]) % 24, m: Number(m[2]) % 60 };
  return { h: now.getHours(), m: now.getMinutes() };
}

/** Ms until the next whole minute of `date` (at least 1). @param {Date} date */
export function msToNextMinute(date) {
  return Math.max(1, 60_000 - (date.getSeconds() * 1000 + date.getMilliseconds()));
}
