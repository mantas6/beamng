// @ts-check
import { DEMO_DESTINATION, DEMO_ROUTE, DEMO_STOPS } from "./demo-route.js";
import { encodeRouteChunks, parseNavDatagram } from "./nav.js";

/**
 * Drives a car round the demo route at a given speed, in the terms of the
 * mod's navigation datagrams. Used by the demo drive and the dev sender.
 */

/** Outside the range the mod picks its ids from (1..0x7fffffff). */
export const DEMO_ROUTE_ID = 0x80000001;

/** The heading is taken over this far behind and ahead of the car, m, so it turns through corners rather than jumping. */
const HEADING_SPAN_M = 5;

const RAD = Math.PI / 180;
const M_PER_DEG = 6371008.8 * RAD;

/**
 * Metres east and north from `a` to `b`; flat, which is exact enough within a route's segment.
 * @param {[number, number]} a @param {[number, number]} b
 */
function metres(a, b) {
  return { east: (b[1] - a[1]) * M_PER_DEG * Math.cos(((a[0] + b[0]) / 2) * RAD), north: (b[0] - a[0]) * M_PER_DEG };
}

/** @param {number} x @param {number} digits */
function round(x, digits) {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

/** Distance of each point from the start of the route along its line, m. */
const along = [0];
for (let i = 1; i < DEMO_ROUTE.points.length; i++) {
  const d = metres(DEMO_ROUTE.points[i - 1], DEMO_ROUTE.points[i]);
  along.push(along[i - 1] + Math.hypot(d.east, d.north));
}
/** Length of one lap, m. The route's own figure (`dist`) can differ slightly. */
export const DEMO_LAP_M = along[along.length - 1];

/** Position `s` metres into the lap; the loop is closed, so any `s` is on it. @param {number} s @returns {[number, number]} */
function pointAt(s) {
  const at = ((s % DEMO_LAP_M) + DEMO_LAP_M) % DEMO_LAP_M;
  let i = 1;
  while (i < along.length - 1 && along[i] < at) i++;
  const length = along[i] - along[i - 1];
  const f = length > 0 ? (at - along[i - 1]) / length : 0;
  const [a, b] = [DEMO_ROUTE.points[i - 1], DEMO_ROUTE.points[i]];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

const demoRoute = encodeRouteChunks(DEMO_ROUTE_ID, DEMO_ROUTE);

/** Deterministic: it only advances by the time and speed it is given. */
export function createDemoNavModel() {
  let s = 0;
  let seq = 0;

  return {
    /**
     * @param {number} dt     seconds
     * @param {number} speed  m/s
     * @returns {import("./nav.js").NavState}  its `route` names the chunks of `demoRouteMessages`
     */
    step(dt, speed) {
      s = (s + speed * dt) % DEMO_LAP_M;
      const left = 1 - s / DEMO_LAP_M;
      const dist = /** @type {number} */ (DEMO_ROUTE.dist);
      const stops = DEMO_STOPS.filter((stop) => stop.offset > dist * (1 - left));
      const [lat, lon] = pointAt(s);
      const ahead = metres(pointAt(s - HEADING_SPAN_M), pointAt(s + HEADING_SPAN_M));
      return {
        seq: seq++,
        lat: round(lat, 6),
        lon: round(lon, 6),
        heading: round((Math.atan2(ahead.east, ahead.north) / RAD + 360) % 360, 1) % 360,
        speed: round(speed, 2),
        camera: false,
        gps: {
          ...DEMO_DESTINATION,
          remaining: round(dist * left, 1),
          eta: round(/** @type {number} */ (DEMO_ROUTE.dur) * left, 1),
          off: 0,
          planning: false,
          queue: false,
          stops: stops.length,
          nextStop: stops[0]?.name ?? null,
        },
        route: demoRoute.ref,
      };
    },
  };
}

/** The demo route as decoded chunks. @returns {import("./nav.js").NavMessage[]} */
export function demoRouteMessages() {
  return demoRoute.datagrams.map((buf) => /** @type {import("./nav.js").NavMessage} */ (parseNavDatagram(buf)));
}
