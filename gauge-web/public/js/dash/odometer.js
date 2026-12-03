// @ts-check
/**
 * Distance bookkeeping shared by every style (the total and trip from
 * frames) and mechanical counter maths, no DOM. A drum position is in
 * digits: 0 shows "0", 3.5 is half way between "3" and "4", 9.5 half way
 * between "9" and "0"; positions are kept in [0, 10). A readout without
 * drums uses the tracker's `total` and `trip` instead of `positions()`.
 */

/**
 * Share of the lower drum's 9 -> 0 transition during which the next drum is
 * carried along (the carry pinion engages for its final part).
 */
export const CARRY = 0.5;

export const ODOMETER = Object.freeze({
  /** A distance step faster than this (km/h) over the elapsed time is not driving. */
  maxKmh: 400,
  /** Absorbs rounding and timestamp jitter, km. */
  slackKm: 0.02,
  /** Integrating speed stops over longer gaps between frames, s. */
  maxGapS: 2,
  /** Fast roll to a new car's total, ms. */
  jumpRollMs: 900,
  /** Trip reset: the drums snap back to zero, ms. */
  resetRollMs: 300,
  /** The trip counter shows 999.9 at most, then starts again from 0. */
  tripWrap: 1000,
});

/** @param {number} x @param {number} m */
const mod = (x, m) => ((x % m) + m) % m;

/**
 * Drum positions for a counter value, most significant drum first.
 * The lowest drum turns continuously; every other drum shows its digit and
 * rolls on during the final `CARRY` of the drum below's 9 -> 0 transition.
 * @param {number} value
 * @param {number} drums  drum count
 * @param {number} [unit] value of one step of the lowest drum (0.1 for a tenths drum)
 * @returns {number[]}
 */
export function drumPositions(value, drums, unit = 1) {
  const v = Number.isFinite(value) ? value : 0;
  // Rounded so e.g. 323166.4 / 0.1 does not land just below a whole step.
  const steps = mod(Math.round((v / unit) * 1e6) / 1e6, 10 ** drums);
  const out = new Array(drums);
  let lower = mod(steps, 10);
  out[drums - 1] = lower;
  for (let i = drums - 2; i >= 0; i--) {
    const digit = Math.floor(steps / 10 ** (drums - 1 - i)) % 10;
    const carry = Math.min(1, Math.max(0, (lower - (10 - CARRY)) / CARRY));
    lower = digit + carry;
    out[i] = lower;
  }
  return out;
}

/** @param {number} t 0..1 */
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * Positions part way through a fast roll from `from` to `to`: each drum takes
 * the shorter way round, eased, at progress `t` (0..1).
 * @param {number[]} from @param {number[]} to @param {number} t
 */
export function rollPositions(from, to, t) {
  const k = easeInOut(Math.min(1, Math.max(0, t)));
  return to.map((target, i) => {
    const d = mod(target - from[i] + 5, 10) - 5;
    return mod(from[i] + d * k, 10);
  });
}

/**
 * @typedef {object} DistanceFrame
 * @property {string|null} source
 * @property {number} t                server timestamp, ms
 * @property {number} speed            km/h
 * @property {number|null} odometer    km; null when the source has none
 * @property {string|null} [vehicle]
 *
 * @typedef {{ from: number[], start: number, ms: number }} Roll
 */

/**
 * Keeps the total and trip distance from frames.
 *
 * - With `frame.odometer` the total follows it; without it (OutGauge) the
 *   speed is integrated onto the last total.
 * - The trip adds the same distance steps and wraps at 999.9.
 * - A step backwards, one too large for the elapsed time, or a different
 *   vehicle name is a new car: the total jumps (shown as a fast roll) and
 *   the trip is left alone.
 *
 * @param {{ total?: number, trip?: number, totalDrums?: number, tripDrums?: number }} [init]
 */
export function createDistanceTracker({ total = 0, trip = 0, totalDrums = 6, tripDrums = 4 } = {}) {
  /** @type {number|null} */
  let lastOdo = null;
  /** @type {number|null} */
  let lastT = null;
  /** @type {string|null} */
  let lastVehicle = null;
  let seenFrame = false;
  /** @type {Roll|null} */
  let totalRoll = null;
  /** @type {Roll|null} */
  let tripRoll = null;
  let changed = false;

  const totalAt = (/** @type {number} */ v) => drumPositions(v, totalDrums, 1);
  const tripAt = (/** @type {number} */ v) => drumPositions(v, tripDrums, 0.1);

  /** @param {Roll|null} roll @param {number[]} to @param {number} now */
  function rolled(roll, to, now) {
    if (!roll) return to;
    const t = (now - roll.start) / roll.ms;
    return t >= 1 ? to : rollPositions(roll.from, to, t);
  }

  /** @param {number} km */
  function addTrip(km) {
    if (km > 0) trip = mod(trip + km, ODOMETER.tripWrap);
  }

  /** @param {number} next @param {number} now */
  function jumpTo(next, now) {
    const from = rolled(totalRoll, totalAt(total), now);
    totalRoll = { from, start: now, ms: ODOMETER.jumpRollMs };
    total = next;
  }

  return {
    get total() {
      return total;
    },
    get trip() {
      return trip;
    },
    /** True once after any distance change; for throttled saving. */
    takeChanged() {
      const c = changed;
      changed = false;
      return c;
    },
    /**
     * @param {DistanceFrame|null} frame
     * @param {number} now  client clock, ms (for the roll animations)
     * @returns {"none"|"drive"|"jump"}
     */
    update(frame, now) {
      if (!frame || frame.source == null) {
        lastT = null;
        return "none";
      }
      const dt = lastT === null ? null : (frame.t - lastT) / 1000;
      lastT = frame.t;
      const vehicle = frame.vehicle ?? null;
      const newVehicle = vehicle !== null && lastVehicle !== null && vehicle !== lastVehicle;
      if (vehicle !== null) lastVehicle = vehicle;
      const first = !seenFrame;
      seenFrame = true;

      if (frame.odometer != null) {
        const odo = frame.odometer;
        const prev = lastOdo;
        lastOdo = odo;
        if (prev === null) {
          // First reading of a source with an odometer: on page load just show
          // it, later (e.g. switching from OutGauge to the mod) roll to it.
          changed ||= odo !== total;
          if (!first && Math.abs(odo - total) > ODOMETER.slackKm) {
            jumpTo(odo, now);
            return "jump";
          }
          total = odo;
          return "none";
        }
        const delta = odo - prev;
        const limit = (ODOMETER.maxKmh / 3600) * Math.max(0, dt ?? 0) + ODOMETER.slackKm;
        if (newVehicle || delta < -ODOMETER.slackKm || delta > limit) {
          jumpTo(odo, now);
          changed = true;
          return "jump";
        }
        total = odo;
        addTrip(delta);
        changed ||= delta !== 0;
        return delta > 0 ? "drive" : "none";
      }

      lastOdo = null;
      if (dt === null || dt <= 0 || dt > ODOMETER.maxGapS) return "none";
      const km = (Math.max(0, frame.speed) * dt) / 3600;
      if (km <= 0) return "none";
      total += km;
      addTrip(km);
      changed = true;
      return "drive";
    },
    /** Like pressing the trip reset knob. @param {number} now */
    resetTrip(now) {
      tripRoll = { from: rolled(tripRoll, tripAt(trip), now), start: now, ms: ODOMETER.resetRollMs };
      trip = 0;
      changed = true;
    },
    /** Drum positions to show at client time `now`. @param {number} now */
    positions(now) {
      if (totalRoll && now - totalRoll.start >= totalRoll.ms) totalRoll = null;
      if (tripRoll && now - tripRoll.start >= tripRoll.ms) tripRoll = null;
      return { total: rolled(totalRoll, totalAt(total), now), trip: rolled(tripRoll, tripAt(trip), now) };
    },
  };
}

/** @typedef {ReturnType<typeof createDistanceTracker>} DistanceTracker */
