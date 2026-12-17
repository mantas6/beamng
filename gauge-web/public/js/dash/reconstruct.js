// @ts-check
/**
 * Rebuilds a continuous rpm and speed signal from a slow telemetry stream, no
 * DOM. Used by motion.js for the tachometer and speedometer targets.
 *
 * Why: BeamNG.drive fills its packets (OutGauge and the gauge-web mod alike)
 * once per graphics frame, from values that the game's electrics smooths
 * once per graphics frame with an exponential smoother (factor GAME_SMOOTHING
 * per frame). The smoother counts frames, not time, so it lags about four
 * frames behind the car: 67 ms at 60 frames/s, but 400 ms at 10 frames/s,
 * and a slow stream also arrives as a staircase.
 *
 * What: for sources known to carry that smoothing, each new sample y(n) is
 * turned back into the value the game smoothed, y(n) + LEAD * (y(n) -
 * y(n-1)) (the exact inverse of one smoother step; below the game's update
 * rate every frame sends a packet, so consecutive samples are consecutive
 * smoother steps), and the output glides
 * linearly from where it is to that value over one sample interval, so it is
 * continuous, never goes past the newest reconstructed value and holds still
 * when samples stop. The correction fades in as the stream slows from about
 * 48 to 34 samples/s, so a healthy 60/s stream passes through unchanged.
 *
 * Times are ms on the caller's clock (`now`); sample intervals come from the
 * server's frame timestamps (`frame.t`), which network jitter does not touch.
 */

/** Sources whose rpm and speed come through the game's per-frame smoothing. */
export const SMOOTHED_SOURCES = Object.freeze(["mod", "outgauge"]);

/**
 * The game's default smoothing factor per graphics frame for rpm and wheel
 * speed (an exponential smoother with a window of 10 frames; a vehicle can
 * set its own in its jbeam, and is then corrected less exactly).
 */
export const GAME_SMOOTHING = 0.2;
/** Inverse of one smoother step: x = y + LEAD * (y - previous y). */
const LEAD = (1 - GAME_SMOOTHING) / GAME_SMOOTHING;

/** Interval of a healthy stream, ms (the mod's update rate, and OutGauge's usual one, is 60/s). */
export const HEALTHY_INTERVAL = 1000 / 60;
/** The correction fades in between these sample intervals, ms. */
export const FADE_FROM = 1.25 * HEALTHY_INTERVAL;
export const FADE_TO = 1.75 * HEALTHY_INTERVAL;
/** Sample intervals kept, and needed before correcting. */
const WINDOW = 16;
const MIN_INTERVALS = 5;
/** Longer gaps between server timestamps restart the interval estimate, ms. */
const MAX_INTERVAL = 1000;
/** Largest correction applied to one sample (a safety bound, not a tuning knob). */
export const MAX_CORRECTION = Object.freeze({ rpm: 3000, speed: 30 });

/** @typedef {"rpm" | "speed"} Channel */

/**
 * The typical sample interval: the lower quartile of the recent ones, so the
 * odd frame the game skips at 60 Hz does not count as a slow stream.
 * @param {number[]} intervals
 */
function typicalInterval(intervals) {
  const sorted = [...intervals].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 4)];
}

/**
 * How much of the correction to apply for a sample interval: 0 for a healthy
 * stream, 1 from FADE_TO up.
 * @param {number} interval ms
 */
export function correctionWeight(interval) {
  return Math.min(1, Math.max(0, (interval - FADE_FROM) / (FADE_TO - FADE_FROM)));
}

/** @param {number} max largest correction */
function createChannel(max) {
  /** @type {number|null} last sample, null: no reading */
  let last = null;
  let from = 0, to = 0, start = 0, dur = 0;

  /** @param {number} now */
  function value(now) {
    if (last === null) return null;
    return dur > 0 && now < start + dur ? from + (to - from) * ((now - start) / dur) : to;
  }

  return {
    value,
    reset() {
      last = null;
    },
    /** When the output stops moving, ms. */
    until() {
      return last === null ? -Infinity : start + dur;
    },
    /** @param {number|null} y @param {number} now @param {number} weight @param {number} interval ms */
    sample(y, now, weight, interval) {
      if (y === null || !Number.isFinite(y)) {
        last = null;
        return;
      }
      if (last === null || weight === 0) {
        from = to = y;
        dur = 0;
      } else {
        const correction = Math.min(max, Math.max(-max, LEAD * (y - last)));
        from = /** @type {number} */ (value(now));
        to = Math.max(0, y + weight * correction);
        start = now;
        dur = weight * interval;
      }
      last = y;
    },
  };
}

/**
 * @typedef {object} Reconstructor
 * @property {(frame: { source: string|null, t?: number } | null, inputs: Record<Channel, number|null>, now: number) => void} push
 *   a new frame and what the needles should show for it (null: rest pin; resets the channel)
 * @property {(now: number) => Record<Channel, number|null>} values  the reconstructed inputs at `now`
 * @property {() => number} until  when the values stop changing until the next push, ms
 */

/** @returns {Reconstructor} */
export function createReconstructor() {
  const channels = { rpm: createChannel(MAX_CORRECTION.rpm), speed: createChannel(MAX_CORRECTION.speed) };
  /** @type {string|null} */
  let source = null;
  /** @type {number|null} */
  let lastT = null;
  /** @type {number[]} */
  let intervals = [];

  function restart() {
    channels.rpm.reset();
    channels.speed.reset();
    lastT = null;
    intervals = [];
  }

  return {
    push(frame, inputs, now) {
      const next = frame?.source ?? null;
      if (next !== source) restart();
      source = next;
      if (next === null) return;
      const t = frame?.t;
      if (typeof t === "number" && Number.isFinite(t)) {
        const dt = lastT === null ? NaN : t - lastT;
        if (dt > 0 && dt <= MAX_INTERVAL) {
          intervals.push(dt);
          if (intervals.length > WINDOW) intervals.shift();
        } else if (dt !== 0) {
          intervals = []; // first frame, server restarted or a long pause
        }
        lastT = t;
      }
      const smoothed = SMOOTHED_SOURCES.includes(next) && intervals.length >= MIN_INTERVALS;
      const interval = smoothed ? typicalInterval(intervals) : HEALTHY_INTERVAL;
      const weight = smoothed ? correctionWeight(interval) : 0;
      channels.rpm.sample(inputs.rpm, now, weight, interval);
      channels.speed.sample(inputs.speed, now, weight, interval);
    },
    values(now) {
      return { rpm: channels.rpm.value(now), speed: channels.speed.value(now) };
    },
    until() {
      return Math.max(channels.rpm.until(), channels.speed.until());
    },
  };
}
