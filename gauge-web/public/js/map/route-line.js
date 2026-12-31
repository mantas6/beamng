// @ts-check
import { distanceBetween, metresBetween, moveBy, wrapLon } from "./geo.js";

/**
 * The planned route as a line, and how far along it the car is.
 *
 * @typedef {import("./geo.js").LatLon} LatLon
 *
 * @typedef {object} RouteLine
 * @property {LatLon[]} points
 * @property {Float64Array} along  metres from the start at each point
 * @property {number} length       m
 *
 * @typedef {object} OnLine        the point of the line nearest to a position
 * @property {number} along        metres from the start
 * @property {number} off          metres between the position and the line
 * @property {number} index        of the last point of the line at or before it
 * @property {number} lat
 * @property {number} lon
 */

/** Further from the line than this, the car is not on it (as the describe mod has it). */
export const OFF_ROUTE_M = 40;
/** The car is looked for this far behind and ahead of where it last was, m. */
const WINDOW_BACK_M = 60;
const WINDOW_AHEAD_M = 300;
/** A progress this far from what the game says is on the wrong pass of the line. */
const HINT_TOLERANCE_M = 250;
/**
 * Metres off the line that one metre along it, away from where the car should
 * be, counts as: decides between two passes along the same street.
 */
const DRIFT_COST = 0.05;
/** The same for going back along it, which tells the way back after a turn-around from the way out reversed. */
const BACKWARD_COST = 1;
/** The most the distance along the line can count, m: never enough to prefer another street to the one the car is on. */
const MAX_DRIFT_COST = 20;

/** @param {[number, number][]} points  [lat, lon] @returns {RouteLine} */
export function measureLine(points) {
  const line = points.map(([lat, lon]) => ({ lat, lon }));
  const along = new Float64Array(line.length);
  for (let i = 1; i < line.length; i++) along[i] = along[i - 1] + distanceBetween(line[i - 1], line[i]);
  return { points: line, along, length: line.length ? along[line.length - 1] : 0 };
}

/** The last index whose point is at or before `metres` along the line. @param {RouteLine} line @param {number} metres */
function indexAt({ along }, metres) {
  let low = 0;
  let high = along.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (along[mid] <= metres) low = mid;
    else high = mid - 1;
  }
  return low;
}

/**
 * The best place for a position on the part of the line between two
 * distances: the nearest one, unless one closer to `expected` is nearly as near.
 * @param {RouteLine} line
 * @param {LatLon} position
 * @param {{ from?: number, to?: number, expected?: number|null, backward?: number }} [opts]
 *   metres along the line; `backward`: what a metre before `expected` counts as
 * @returns {OnLine|null}  null for a line without length
 */
export function projectOnto(line, position, { from = 0, to = line.length, expected = null, backward = DRIFT_COST } = {}) {
  /** @param {number} along */
  const drift = (along) => {
    if (expected === null) return 0;
    return Math.min(MAX_DRIFT_COST, along < expected ? (expected - along) * backward : (along - expected) * DRIFT_COST);
  };
  /** @type {OnLine|null} */
  let best = null;
  let bestCost = Infinity;
  for (let i = indexAt(line, from); i < line.points.length - 1 && line.along[i] <= to; i++) {
    const a = metresBetween(position, line.points[i]);
    const b = metresBetween(position, line.points[i + 1]);
    const [east, north] = [b.east - a.east, b.north - a.north];
    const square = east * east + north * north;
    if (square === 0) continue;
    const f = Math.min(1, Math.max(0, -(a.east * east + a.north * north) / square));
    const off = Math.hypot(a.east + east * f, a.north + north * f);
    const along = line.along[i] + (line.along[i + 1] - line.along[i]) * f;
    const cost = off + drift(along);
    if (cost < bestCost) {
      bestCost = cost;
      best = { along, off, index: i, ...moveBy(position, a.east + east * f, a.north + north * f) };
    }
  }
  return best;
}

/**
 * Keeps track of how far along the line the car is. A route may cross itself
 * or use a street twice, so the car is looked for around where it was; the
 * game's own figure (`hint`) finds it at the start and after a jump.
 * @param {RouteLine} line
 */
export function createProgress(line) {
  /** @type {OnLine|null} */
  let last = null;

  /** @param {LatLon} position @param {number} centre @param {number} [backward] */
  const around = (position, centre, backward) =>
    projectOnto(line, position, { from: centre - WINDOW_BACK_M, to: centre + WINDOW_AHEAD_M, expected: centre, backward });
  /** @param {OnLine|null} place */
  const good = (place) => place !== null && place.off <= OFF_ROUTE_M;

  return {
    /** Where the car was last seen on the line, if it was. */
    get last() {
      return last;
    },

    /**
     * @param {LatLon} position
     * @param {number|null} [hint]  metres along the line, from the game
     * @returns {OnLine|null}  null while the car is not on the line
     */
    update(position, hint = null) {
      let place = last && around(position, last.along, BACKWARD_COST);
      if (hint !== null && (!place || !good(place) || Math.abs(place.along - hint) > HINT_TOLERANCE_M)) {
        const hinted = around(position, hint);
        if (good(hinted)) place = hinted;
      }
      if (!good(place)) place = projectOnto(line, position, { expected: hint ?? last?.along ?? 0 });
      if (!good(place)) return null;
      last = place;
      return place;
    },
  };
}

/**
 * How far along the route the car is by the game's own figures, m: the
 * describe mod's rule. `remaining` also counts the way back to the route.
 * @param {{ dist: number|null }} route
 * @param {{ remaining: number|null, off: number|null }} gps
 * @returns {number|null}
 */
export function doneByGame(route, gps) {
  if (route.dist === null || gps.remaining === null) return null;
  return Math.max(0, route.dist - (gps.remaining - (gps.off ?? 0)));
}

/** Points per piece of the line ahead. */
const PIECE_POINTS = 64;

/**
 * The line ahead of the car in two overlapping parts, so that following the
 * car only ever redraws a short one: `near` runs from the car to the end of
 * the next piece, `far` from the start of that piece to the end of the route
 * and stays the same for a whole piece. They overlap so that no gap shows when
 * one is redrawn before the other.
 * @param {RouteLine} line
 * @param {OnLine|null} place  null draws all of it
 */
export function splitAhead(line, place) {
  const piece = place ? Math.floor(place.index / PIECE_POINTS) + 1 : 0;
  const farFrom = piece * PIECE_POINTS;
  return {
    piece,
    near: () => (place ? coordinates([place, ...line.points.slice(place.index + 1, farFrom + PIECE_POINTS + 1)]) : []),
    far: () => coordinates(line.points.slice(farFrom)),
  };
}

/**
 * [lon, lat] pairs for the map. Continuous over the date line: longitudes go
 * past 180 there instead of the line running round the world.
 * @param {LatLon[]} points
 * @returns {[number, number][]}
 */
export function coordinates(points) {
  let lon = points.length ? points[0].lon : 0;
  return points.map((p) => {
    lon += wrapLon(p.lon - lon);
    return [lon, p.lat];
  });
}
