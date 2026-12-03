// @ts-check
/**
 * How the Avensis's needles move: tuning for the shared needle and gauge
 * physics (../../needle-physics.js). Every needle is driven by a stepper
 * motor: no overshoot, no bounce, no rest pin; a needle without a reading
 * goes back to exactly zero (restBelow 0 in faces.js, preload 0 here).
 * The speedometer is electronic too, so it also needs the ignition
 * (SPEED_NEEDS_POWER). Pure data.
 */

/** @typedef {import("../../needle-physics.js").NeedleTuning} NeedleTuning */
/** @typedef {import("../../needle-physics.js").ThermalTuning} ThermalTuning */

/** The speedometer rests with the ignition off, like the tachometer. */
export const SPEED_NEEDS_POWER = true;

/** @type {Readonly<{ tach: NeedleTuning, speedo: NeedleTuning }>} */
export const TUNING = Object.freeze({
  /** Quick but filtered: critically damped, within 2 % of a step in about 0.25 s. */
  tach: Object.freeze({ freq: 3.8, zeta: 1, restitution: 0, stickSpeed: 0, preload: 0, liftDeg: 1, deadband: 0.05 }),
  /** Calmer: overdamped, within 2 % in about 0.55 s. */
  speedo: Object.freeze({ freq: 2, zeta: 1.15, restitution: 0, stickSpeed: 0, preload: 0, liftDeg: 1, deadband: 0.05 }),
});

/**
 * Fuel and temperature gauges: slow, smooth, no overshoot (two lags in
 * series); about 4 s (temperature) and 6 s (fuel) for most of a change.
 * @type {Readonly<{ fuel: ThermalTuning, temp: ThermalTuning }>}
 */
export const THERMAL = Object.freeze({
  temp: Object.freeze({ heatS: 0.5, needleS: 1.1, preload: 0 }),
  fuel: Object.freeze({ heatS: 0.8, needleS: 1.6, preload: 0 }),
});

/**
 * Coolant temperature (deg C) to gauge position (0 = cold end, 1 = H). The
 * needle settles in the middle across the normal running range and climbs
 * into the red ticks (from 0.86) only when the engine overheats.
 */
export const TEMP_POINTS = Object.freeze([
  Object.freeze([40, 0]),
  Object.freeze([70, 0.36]),
  Object.freeze([82, 0.5]),
  Object.freeze([104, 0.5]),
  Object.freeze([116, 0.72]),
  Object.freeze([128, 1]),
]);
