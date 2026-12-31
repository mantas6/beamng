// @ts-check
/**
 * How the Carina's needles move: tuning for the shared needle and thermal
 * gauge physics (../../needle-physics.js), and the small gauges' scales. The
 * rest behaviour follows from these and the needle shapes in faces.js: with
 * no reading a needle is pulled `preload` degrees past its stop pin, which
 * sits `restBelow` degrees below zero, and bounces off it with
 * `restitution`. Pure data.
 */

/** @typedef {import("../../needle-physics.js").NeedleTuning} NeedleTuning */
/** @typedef {import("../../needle-physics.js").ThermalTuning} ThermalTuning */

/** @type {Readonly<{ tach: NeedleTuning, speedo: NeedleTuning }>} */
export const TUNING = Object.freeze({
  /** Electric (air-core) movement: quick, about 4% overshoot on a sharp step, within 2% in about 0.3 s. */
  tach: Object.freeze({ freq: 3.4, zeta: 0.7, restitution: 0.4, stickSpeed: 4, preload: 6, liftDeg: 1.5, deadband: 0.06 }),
  /** Eddy-current movement with a heavier needle: smooth, no overshoot, within 2% in about 0.7 s. */
  speedo: Object.freeze({ freq: 1.5, zeta: 1.05, restitution: 0.25, stickSpeed: 4, preload: 4, liftDeg: 2, deadband: 0.06 }),
});

/**
 * Thermal (bimetal) fuel and temperature gauges: temperature reaches about
 * 95 % of a step in ~7 s, fuel (slower, damped against slosh) in ~14 s.
 * @type {Readonly<{ fuel: ThermalTuning, temp: ThermalTuning }>}
 */
export const THERMAL = Object.freeze({
  temp: Object.freeze({ heatS: 1.0, needleS: 1.8, preload: 3 }),
  fuel: Object.freeze({ heatS: 2.0, needleS: 3.6, preload: 3 }),
});

/**
 * Coolant temperature (deg C) to gauge position (0 = the C mark, 1 = the H
 * mark). Like a real gauge it is deliberately not linear: a cold engine
 * leaves the needle on its cold stop 18 degrees below C (the temperature
 * needle's restBelow in faces.js, 18/80 of the scale) up to 30, it climbs
 * gently to C at 55, sits nearly still a little below the middle across the
 * normal running range and only then rises past the red mark (from about 125)
 * to H.
 */
export const TEMP_POINTS = Object.freeze([
  Object.freeze([30, -0.225]), // leaves the cold stop
  Object.freeze([55, 0]), // C
  Object.freeze([80, 0.42]), // warm
  Object.freeze([100, 0.48]), // end of the normal plateau, still below mid-scale
  Object.freeze([115, 0.7]),
  Object.freeze([128, 1]), // H
]);

/**
 * Fraction of the tank to gauge position (0 = the E mark, 1 = the F mark).
 * The tank spreads evenly over more than the printed scale: brim-full lies
 * 18 degrees past F, just over the letter, and empty as far below E, on the
 * stop where the needle also rests unpowered (the fuel needle's restBelow in
 * faces.js, 18/80 of the scale). Half a tank is mid-scale; the needle passes
 * F at 84 % and E at 16 %.
 */
export const FUEL_POINTS = Object.freeze([
  Object.freeze([0, -0.225]),
  Object.freeze([1, 1.225]),
]);

/** @type {Readonly<import("../../needle-physics.js").GaugeScales>} */
export const SCALES = Object.freeze({ fuel: FUEL_POINTS, temp: TEMP_POINTS });
