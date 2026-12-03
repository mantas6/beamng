// @ts-check
/**
 * URL parameters of the dashboard page. With `static=1` the page renders the
 * given fixed state and never opens the event stream (screenshots, tests).
 *
 * @typedef {object} PageParams
 * @property {boolean} static
 * @property {"auto"|"6k"|"8k"} variant
 * @property {number} rpm
 * @property {number} speed           km/h
 * @property {number|null} maxRpm     feeds `auto` variant selection
 * @property {string|null} fuelType   feeds `auto` variant selection
 * @property {boolean} economy        light the ECONOMY lamp (8k)
 * @property {boolean} rest           needles on their stop pins (no signal)
 * @property {boolean} slots          outline the reserved layout slots
 * @property {number} odometer        km, total counter
 * @property {number} trip            km, trip counter
 * @property {boolean} script         play the scripted needle test sequence instead of live data
 */

/** @param {string|null} x */
const flag = (x) => x !== null && x !== "0" && x !== "false";

/** @param {string|null} x @param {number|null} fallback */
function num(x, fallback) {
  if (x === null || x.trim() === "") return fallback;
  const n = Number(x);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * @param {string} search  e.g. `location.search`
 * @returns {PageParams}
 */
export function parseParams(search) {
  const q = new URLSearchParams(search);
  const variant = q.get("variant");
  return {
    static: flag(q.get("static")),
    variant: variant === "6k" || variant === "8k" ? variant : "auto",
    rpm: num(q.get("rpm"), 0) ?? 0,
    speed: num(q.get("speed"), 0) ?? 0,
    maxRpm: num(q.get("maxRpm"), null),
    fuelType: q.get("fuelType") || null,
    economy: flag(q.get("economy")),
    rest: flag(q.get("rest")),
    slots: flag(q.get("slots")),
    odometer: Math.max(0, num(q.get("odometer"), 0) ?? 0),
    trip: Math.max(0, num(q.get("trip"), 0) ?? 0),
    script: flag(q.get("script")),
  };
}
