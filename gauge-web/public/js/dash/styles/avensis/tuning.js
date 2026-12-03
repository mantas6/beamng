// @ts-check
import { LOW_FUEL } from "../../lamps.js";
import { SMALL_GAUGES } from "./faces.js";

/**
 * How the Avensis's needles move: tuning for the shared needle and gauge
 * physics (../../needle-physics.js), and the small gauges' scales. Every
 * needle is driven by a stepper motor: no overshoot, no bounce, no rest pin
 * (preload 0 here). A big dial's needle without a reading goes back to
 * exactly zero; the small gauges' needles to their rest position a little
 * beyond the low end of the scale (SMALL_REST_BELOW in faces.js), where
 * they also lie with an empty tank or a cold engine. The speedometer is
 * electronic too, so it also needs the ignition (SPEED_NEEDS_POWER). Pure
 * data.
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

/** @typedef {import("../../dial.js").DialConfig} DialConfig */

/** Gauge position of a small gauge's rest position (below 0, the low end of the scale). @param {DialConfig} cfg */
const restPosition = (cfg) =>
  (-cfg.needle.restBelow / Math.abs(cfg.scale.endAngle - cfg.scale.startAngle)) * (cfg.scale.max - cfg.scale.min);

/** Coolant temperature (deg C) at which the temperature needle leaves its rest position. */
export const TEMP_MOVES_FROM = 60;

/**
 * Coolant temperature (deg C) to gauge position (0 = cold end, 1 = H). A
 * cold engine leaves the needle at rest below the cold end of the scale;
 * only from TEMP_MOVES_FROM does it move, slowly at first, then quickly
 * through the cold end, easing into the middle where it stays across the
 * normal running range; it reaches the red ticks (from 0.86) only when the
 * engine overheats.
 */
export const TEMP_POINTS = Object.freeze([
  Object.freeze([TEMP_MOVES_FROM, restPosition(SMALL_GAUGES.temp)]), // leaves the rest position, gently at first
  Object.freeze([65, 0.05]), // just past the cold end
  Object.freeze([72, 0.33]),
  Object.freeze([82, 0.5]), // warm
  Object.freeze([104, 0.5]), // end of the normal plateau
  Object.freeze([116, 0.72]),
  Object.freeze([128, 1]), // H
]);

/**
 * Fuel left (fraction of the tank) at which the needle is on R, the reserve
 * mark: where the low-fuel lamp comes on (0.1, LOW_FUEL in ../../lamps.js).
 */
export const FUEL_RESERVE = LOW_FUEL.on;

/**
 * Fuel level (fraction of the tank) to gauge position (0 = R, 1 = 1/1): an
 * empty tank leaves the needle at rest below R, the reserve puts it on R,
 * half a tank on 1/2, a full one on 1/1.
 */
export const FUEL_POINTS = Object.freeze([
  Object.freeze([0, restPosition(SMALL_GAUGES.fuel)]), // empty: at rest
  Object.freeze([FUEL_RESERVE, 0]), // R
  Object.freeze([0.5, 0.5]), // 1/2
  Object.freeze([1, 1]), // 1/1
]);
