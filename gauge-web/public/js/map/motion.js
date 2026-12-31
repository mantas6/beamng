// @ts-check
import { distanceBetween, metresBetween, moveBy, turnBetween, wrapHeading } from "./geo.js";

/**
 * Smooth movement of the car between the positions that arrive ten times a
 * second: it rolls on along its heading at its speed, and what that got wrong
 * when the next position arrives fades out instead of being corrected at once.
 */

/** Further than this between two positions is a teleport: jump there. */
export const JUMP_M = 150;
/** Time constant of the fading error, ms. */
const SETTLE_MS = 150;
/** Roll on for at most this long without a new position, ms. */
const MAX_ROLL_MS = 400;
/** The car must have gone this far before its direction of travel is judged, m: positions are rounded to 0.1 m. */
const REVERSE_CHECK_M = 0.5;

/**
 * @typedef {import("./geo.js").LatLon} LatLon
 *
 * @typedef {object} CarSample
 * @property {number|null} lat
 * @property {number|null} lon
 * @property {number|null} heading  degrees clockwise from north
 * @property {number} speed         m/s, not negative
 * @property {number} t             the server's time of the position, ms
 *
 * @typedef {object} CarView
 * @property {number} lat
 * @property {number} lon
 * @property {number|null} heading  null until one was ever known
 */

export function createCarMotion() {
  /** The last position received; `speed` is negative in reverse. @type {{ lat: number, lon: number, heading: number|null, speed: number, t: number, at: number }|null} */
  let last = null;
  /** What was shown minus what was predicted when `last` arrived. */
  let error = { east: 0, north: 0, heading: 0 };
  /** Where the direction of travel was judged last. @type {LatLon|null} */
  let anchor = null;
  let reversing = false;
  let jumps = 0;

  /** @param {number} now @returns {CarView|null} */
  function at(now) {
    if (!last) return null;
    const age = Math.max(0, now - last.at);
    const rolled = (last.speed * Math.min(age, MAX_ROLL_MS)) / 1000;
    const direction = ((last.heading ?? 0) * Math.PI) / 180;
    const fade = Math.exp(-age / SETTLE_MS);
    const east = Math.sin(direction) * rolled + error.east * fade;
    const north = Math.cos(direction) * rolled + error.north * fade;
    return {
      ...moveBy(last, east, north),
      heading: last.heading === null ? null : wrapHeading(last.heading + error.heading * fade),
    };
  }

  return {
    at,

    /** Counts up whenever the car jumped rather than drove. */
    get jumps() {
      return jumps;
    },

    /**
     * Take a position. Without one (free camera, world loading, no signal)
     * the car stops where it is.
     * @param {CarSample} sample
     * @param {number} now  ms, the clock of `at`
     */
    push(sample, now) {
      const { lat, lon, t } = sample;
      const shown = at(now);
      if (lat === null || lon === null) {
        if (last && shown) {
          last = { ...last, ...shown, speed: 0, at: now };
          error = { east: 0, north: 0, heading: 0 };
        }
        return;
      }
      // The server repeats its state, e.g. when a route arrives: nothing new about the car.
      if (last && t === last.t) return;

      const heading = sample.heading ?? last?.heading ?? null;
      let speed = heading === null ? 0 : sample.speed;
      if (last) {
        // A paused or slowed down game still reports the car's speed: never roll on much faster than it really moves.
        const moved = distanceBetween(last, { lat, lon });
        speed = moved === 0 ? 0 : Math.min(speed, 0.5 + (1.3 * moved) / (Math.max(50, t - last.t) / 1000));
      }
      if (anchor && heading !== null) {
        const d = metresBetween(anchor, { lat, lon });
        if (Math.hypot(d.east, d.north) >= REVERSE_CHECK_M) {
          const direction = (heading * Math.PI) / 180;
          reversing = d.east * Math.sin(direction) + d.north * Math.cos(direction) < 0;
          anchor = { lat, lon };
        }
      } else {
        anchor = { lat, lon };
      }

      const jumped = !shown || distanceBetween(shown, { lat, lon }) > JUMP_M;
      if (jumped) {
        jumps++;
        reversing = false;
        anchor = { lat, lon };
      }
      last = { lat, lon, heading, speed: reversing ? -speed : speed, t, at: now };
      const d = jumped || !shown ? { east: 0, north: 0 } : metresBetween(last, shown);
      const turned = jumped || !shown || shown.heading === null || heading === null ? 0 : turnBetween(heading, shown.heading);
      error = { ...d, heading: turned };
    },
  };
}

/**
 * Follow `target` with a lag, the short way round; the same whatever the frame rate.
 * @param {number} current degrees @param {number} target degrees @param {number} dt ms @param {number} tau ms
 */
export function easeAngle(current, target, dt, tau) {
  return wrapHeading(current + turnBetween(current, target) * (1 - Math.exp(-dt / tau)));
}

/** @param {number} current @param {number} target @param {number} dt ms @param {number} tau ms */
export function easeValue(current, target, dt, tau) {
  const next = current + (target - current) * (1 - Math.exp(-dt / tau));
  return Math.abs(target - next) < 1e-3 ? target : next;
}
