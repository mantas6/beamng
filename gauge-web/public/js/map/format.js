// @ts-check
/** Distances, times and speeds as the map page writes them. */

/** Closer than this a turn is "now" rather than a distance away, as in the describe mod. */
export const HERE_M = 15;

/**
 * Rounded like the describe mod does (to 10 m, 50 m, then 100 m), so a spoken
 * and a shown distance match; whole kilometres from 100 km.
 * @param {number} m
 */
export function formatDistance(m) {
  const d = Math.max(0, m);
  if (d < 95) return `${Math.round(d / 10) * 10} m`;
  if (d < 975) return `${Math.round(d / 50) * 50} m`;
  const km = d < 99_950 ? Math.round(d / 100) / 10 : Math.round(d / 1000);
  return `${km} km`;
}

/** Distance to a turn: "Now" when it is right here. @param {number} m */
export const formatTurnDistance = (m) => (m < HERE_M ? "Now" : formatDistance(m));

/** At least a minute, e.g. "7 min", "1 h 5 min", "2 h". @param {number} s */
export function formatDuration(s) {
  const minutes = Math.max(1, Math.round(s / 60));
  const h = Math.floor(minutes / 60);
  const min = minutes % 60;
  if (h === 0) return `${min} min`;
  return min === 0 ? `${h} h` : `${h} h ${min} min`;
}

/** Whole km/h. @param {number} metresPerSecond */
export const formatSpeed = (metresPerSecond) => String(Math.round(Math.max(0, metresPerSecond) * 3.6));

/** 1st, 2nd, 3rd, 4th, 11th … @param {number} n */
export function ordinal(n) {
  const last2 = n % 100;
  if (last2 >= 11 && last2 <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}
