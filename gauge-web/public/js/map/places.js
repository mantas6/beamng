// @ts-check
import { distanceBetween } from "./geo.js";
import { lastLegOf, reachesStop } from "./guidance.js";

/**
 * Where to put the destination and stop markers.
 *
 * @typedef {import("./geo.js").LatLon} LatLon
 * @typedef {LatLon & { kind: "destination"|"stop" }} Place
 */

/** Two markers this close are one place, m. */
const SAME_PLACE_M = 30;

/**
 * @param {{ points: [number, number][], steps: (import("./guidance.js").Step & { lat?: number|null, lon?: number|null })[] }|null} route
 * @param {{ lat: number|null, lon: number|null, queue: boolean, stops: number }|null} gps
 * @param {number|null} done  metres along the route: stops behind the car are left out
 * @returns {Place[]}
 */
export function markedPlaces(route, gps, done) {
  if (!gps) return [];
  /** @type {Place[]} */
  const places = [];
  /** @param {Place["kind"]} kind @param {number|null|undefined} lat @param {number|null|undefined} lon */
  const add = (kind, lat, lon) => {
    if (typeof lat !== "number" || typeof lon !== "number") return;
    const place = { kind, lat, lon };
    if (!places.some((p) => distanceBetween(p, place) < SAME_PLACE_M)) places.push(place);
  };
  const end = route?.points.at(-1);
  // With the maps' queue the route only goes to the next stop, the destination lies beyond.
  const endsAtStop = gps.queue && gps.stops > 1;
  add("destination", gps.lat ?? (endsAtStop ? null : end?.[0]), gps.lon ?? (endsAtStop ? null : end?.[1]));
  if (endsAtStop) add("stop", end?.[0], end?.[1]);
  if (route) {
    const lastLeg = lastLegOf(route);
    for (const step of route.steps) {
      if (reachesStop(step, lastLeg) && (step.offset ?? Infinity) > (done ?? 0)) add("stop", step.lat, step.lon);
    }
  }
  return places;
}
