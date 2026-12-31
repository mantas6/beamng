// @ts-check
/**
 * Small-distance geometry on the globe: flat offsets in metres around a point,
 * which is exact enough within the few hundred metres they are used over.
 *
 * @typedef {{ lat: number, lon: number }} LatLon  degrees
 */

const RAD = Math.PI / 180;
const M_PER_DEG = 6371008.8 * RAD;

/** The same meridian within [-180, 180). @param {number} lon */
export const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** The same direction within [0, 360). @param {number} deg */
export const wrapHeading = (deg) => ((deg % 360) + 360) % 360;

/** The shortest turn from `a` to `b`, degrees within [-180, 180). @param {number} a @param {number} b */
export const turnBetween = (a, b) => wrapLon(b - a);

/**
 * Metres east and north from `a` to `b`.
 * @param {LatLon} a @param {LatLon} b
 */
export function metresBetween(a, b) {
  return {
    east: wrapLon(b.lon - a.lon) * M_PER_DEG * Math.cos(((a.lat + b.lat) / 2) * RAD),
    north: (b.lat - a.lat) * M_PER_DEG,
  };
}

/** @param {LatLon} a @param {LatLon} b */
export function distanceBetween(a, b) {
  const d = metresBetween(a, b);
  return Math.hypot(d.east, d.north);
}

/**
 * The point this many metres away from `from`.
 * @param {LatLon} from @param {number} east @param {number} north
 * @returns {LatLon}
 */
export function moveBy(from, east, north) {
  const lat = from.lat + north / M_PER_DEG;
  return { lat, lon: wrapLon(from.lon + east / (M_PER_DEG * Math.max(0.01, Math.cos(((from.lat + lat) / 2) * RAD)))) };
}
