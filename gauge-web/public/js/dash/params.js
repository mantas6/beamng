// @ts-check
import { LAMP_IDS } from "./lamps.js";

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
 * @property {number|null} fuel       0..1; null leaves the fuel gauge on its pin
 * @property {number|null} temp       coolant deg C; null leaves the gauge on its pin
 * @property {0|1|2|3|null} ignition  null: as a source that cannot report it (on)
 * @property {string[]} lamps         lamp ids to light (`lamps=all` gives every one)
 * @property {boolean} night          dash illumination on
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

/** @param {string|null} x @param {readonly string[]} known */
function lampList(x, known) {
  if (!x) return [];
  if (x.trim() === "all") return [...known];
  return x.split(",").map((s) => s.trim()).filter((s) => known.includes(s));
}

/**
 * @param {string} search  e.g. `location.search`
 * @returns {PageParams}
 */
export function parseParams(search) {
  const q = new URLSearchParams(search);
  const variant = q.get("variant");
  const ign = num(q.get("ignition"), null);
  const fuel = num(q.get("fuel"), null);
  const lamps = lampList(q.get("lamps"), LAMP_IDS);
  if (flag(q.get("economy")) && !lamps.includes("economy")) lamps.push("economy");
  return {
    static: flag(q.get("static")),
    variant: variant === "6k" || variant === "8k" ? variant : "auto",
    rpm: num(q.get("rpm"), 0) ?? 0,
    speed: num(q.get("speed"), 0) ?? 0,
    maxRpm: num(q.get("maxRpm"), null),
    fuelType: q.get("fuelType") || null,
    economy: lamps.includes("economy"),
    fuel: fuel === null ? null : Math.min(1, Math.max(0, fuel)),
    temp: num(q.get("temp"), null),
    ignition: ign === 0 || ign === 1 || ign === 2 || ign === 3 ? ign : null,
    lamps,
    night: flag(q.get("night")),
    rest: flag(q.get("rest")),
    slots: flag(q.get("slots")),
    odometer: Math.max(0, num(q.get("odometer"), 0) ?? 0),
    trip: Math.max(0, num(q.get("trip"), 0) ?? 0),
    script: flag(q.get("script")),
  };
}
