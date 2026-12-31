// @ts-check
/**
 * Needle movement as a damped spring-mass system, no DOM. State is the angle
 * (degrees) and angular velocity (degrees/s); the spring pulls towards the
 * target angle. Integration uses semi-implicit Euler at a fixed substep, so
 * the motion does not depend on the display refresh rate or on when frames
 * arrive, only on the elapsed time. Shared by every style; the tuning
 * constants come from the style (e.g. styles/carina/tuning.js).
 */

/**
 * @typedef {object} NeedleTuning
 * @property {number} freq         undamped natural frequency, Hz
 * @property {number} zeta         damping ratio (1 = critical)
 * @property {number} restitution  share of the speed kept when bouncing off a stop
 * @property {number} stickSpeed   deg/s below which a needle stays on a stop instead of bouncing
 * @property {number} preload      deg the return spring pulls past the rest pin when there is no reading
 * @property {number} liftDeg      the needle lifts off the pin over the first `liftDeg` of the scale
 * @property {number} deadband     deg of target change ignored (input noise)
 *
 * @typedef {NeedleTuning & { min: number, max: number }} NeedleParams
 * `min` is the rest pin, `max` the end stop past full scale.
 *
 * @typedef {object} NeedleSim
 * @property {number} x        angle
 * @property {number} v        angular velocity
 * @property {number} acc      simulated time not yet stepped, s
 * @property {number} target   held target angle
 * @property {boolean} settled at rest on the target; skipped until the target moves
 */

/** Integration step, s (480 Hz). */
export const SUBSTEP = 1 / 480;
/** Longer gaps (hidden tab, sleep) are not simulated: the needle settles on its target. */
export const MAX_GAP = 0.5;
/** Within this distance (deg) and below this speed (deg/s) a needle counts as settled. */
const SETTLE_X = 0.002;
const SETTLE_V = 0.02;

/** @param {number} x @param {number} lo @param {number} hi */
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/**
 * @param {NeedleTuning} tuning @param {number} min rest pin angle @param {number} max end stop angle
 * @returns {NeedleParams}
 */
export const withStops = (tuning, min, max) => ({ ...tuning, min, max });

/** @param {number} angle @returns {NeedleSim} */
export function createSim(angle) {
  return { x: angle, v: 0, acc: 0, target: angle, settled: true };
}

/**
 * One integration step with the end stops. Returns a new state.
 * @param {{ x: number, v: number }} state
 * @param {number} target
 * @param {number} dt seconds
 * @param {NeedleParams} p
 */
export function step({ x, v }, target, dt, p) {
  const w = 2 * Math.PI * p.freq;
  v += (w * w * (target - x) - 2 * p.zeta * w * v) * dt;
  x += v * dt;
  if (x < p.min) {
    x = p.min;
    v = v < -p.stickSpeed ? -v * p.restitution : 0;
  } else if (x > p.max) {
    x = p.max;
    v = v > p.stickSpeed ? -v * p.restitution : 0;
  }
  return { x, v };
}

/**
 * Angle the needle is driven towards for a reading. `null` (no power, no
 * signal) and readings at or below zero pull it onto the rest pin with the
 * return spring's preload; just above zero it lifts off the pin over
 * `liftDeg`, above that it follows the scale.
 * @param {number|null} value
 * @param {{ angleFor: (v: number) => number, restAngle: number }} needle
 * @param {NeedleTuning} tuning
 */
export function driveAngle(value, needle, tuning) {
  const parked = needle.restAngle - tuning.preload;
  if (value === null || !Number.isFinite(value) || value <= 0) return parked;
  const zero = needle.angleFor(0);
  const a = needle.angleFor(value);
  const lifted = zero + tuning.liftDeg;
  if (a >= lifted) return a;
  return parked + ((a - zero) / tuning.liftDeg) * (lifted - parked);
}

/**
 * Point the needle at a new target. Changes within the deadband are ignored,
 * so input noise smaller than it never moves a settled needle; larger ones
 * are taken exactly.
 * @param {NeedleSim} sim @param {number} angle @param {NeedleParams} p
 */
export function setTarget(sim, angle, p) {
  if (Math.abs(angle - sim.target) <= p.deadband) return;
  sim.target = angle;
  sim.settled = false;
}

/**
 * Advance a needle by `elapsed` seconds of real time, mutating `sim`. Leftover
 * time below one substep is carried to the next call.
 * @param {NeedleSim} sim @param {number} elapsed seconds @param {NeedleParams} p
 * @returns {boolean} whether the angle changed
 */
export function advance(sim, elapsed, p) {
  if (sim.settled || !(elapsed > 0)) return false;
  const rest = clamp(sim.target, p.min, p.max);
  if (elapsed > MAX_GAP) {
    sim.acc = 0;
    return settle(sim, rest);
  }
  sim.acc += elapsed;
  const x0 = sim.x;
  let s = { x: sim.x, v: sim.v };
  while (sim.acc >= SUBSTEP * (1 - 1e-6)) {
    s = step(s, sim.target, SUBSTEP, p);
    sim.acc -= SUBSTEP;
  }
  sim.x = s.x;
  sim.v = s.v;
  if (Math.abs(sim.x - rest) < SETTLE_X && Math.abs(sim.v) < SETTLE_V) settle(sim, rest);
  return sim.x !== x0;
}

/** @param {NeedleSim} sim @param {number} angle */
function settle(sim, angle) {
  const moved = sim.x !== angle;
  sim.x = angle;
  sim.v = 0;
  sim.settled = true;
  return moved;
}

/**
 * What each instrument should show for a frame: a reading, or null for the
 * rest pin. The tachometer is electric and needs the ignition on (or a source
 * that cannot report it, ignition null); the speedometer shows wheel speed
 * regardless of the ignition. Without a frame or source both fall to rest.
 * @param {{ source: string|null, rpm: number, speed: number, ignition: number|null } | null} frame
 * @returns {{ rpm: number|null, speed: number|null }}
 */
export function needleInputs(frame) {
  if (!frame || frame.source == null) return { rpm: null, speed: null };
  const powered = frame.ignition == null || frame.ignition >= 2;
  return { rpm: powered ? frame.rpm : null, speed: frame.speed };
}

/*
 * Thermal (bimetal) gauges for fuel and coolant temperature. The sender
 * current heats a coil round a bimetal strip that bends and moves the needle:
 * two first-order lags in series (coil, then strip and needle), so the needle
 * starts gently, never overshoots and takes seconds to cross the scale.
 * Integrated at a fixed step with exact exponential factors.
 */

/**
 * @typedef {object} ThermalTuning
 * @property {number} heatS     time constant of the heater coil, s
 * @property {number} needleS   time constant of the bimetal strip and needle, s
 * @property {number} preload   deg the needle is pulled past the rest pin without power
 *
 * @typedef {object} ThermalSim
 * @property {number} h        heater state, deg
 * @property {number} x        needle angle, deg (unclamped; clamp to the stops for display)
 * @property {number} acc      simulated time not yet stepped, s
 * @property {number} target
 * @property {boolean} settled
 */

export const THERMAL_STEP = 1 / 60;
/** Longer gaps (hidden tab) are not simulated: the gauge settles on its target. */
export const THERMAL_MAX_GAP = 5;
const THERMAL_SETTLE = 0.005;

/** @param {number} angle @returns {ThermalSim} */
export function createThermalSim(angle) {
  return { h: angle, x: angle, acc: 0, target: angle, settled: true };
}

/** @param {ThermalSim} sim @param {number} angle */
export function setThermalTarget(sim, angle) {
  if (angle === sim.target) return;
  sim.target = angle;
  sim.settled = false;
}

/**
 * Advance a thermal gauge by `elapsed` seconds, mutating `sim`.
 * @param {ThermalSim} sim @param {number} elapsed @param {ThermalTuning} t
 * @returns {boolean} whether the angle changed
 */
export function advanceThermal(sim, elapsed, t) {
  if (sim.settled || !(elapsed > 0)) return false;
  const x0 = sim.x;
  if (elapsed > THERMAL_MAX_GAP) {
    sim.acc = 0;
    sim.h = sim.x = sim.target;
    sim.settled = true;
    return sim.x !== x0;
  }
  const kh = 1 - Math.exp(-THERMAL_STEP / t.heatS);
  const kx = 1 - Math.exp(-THERMAL_STEP / t.needleS);
  sim.acc += elapsed;
  while (sim.acc >= THERMAL_STEP * (1 - 1e-6)) {
    sim.h += (sim.target - sim.h) * kh;
    sim.x += (sim.h - sim.x) * kx;
    sim.acc -= THERMAL_STEP;
  }
  if (Math.abs(sim.x - sim.target) < THERMAL_SETTLE && Math.abs(sim.h - sim.target) < THERMAL_SETTLE) {
    sim.h = sim.x = sim.target;
    sim.settled = true;
  }
  return sim.x !== x0;
}

/**
 * A gauge's scale: [reading, position] points, by rising reading. Position 0
 * is the bottom mark (E or C), 1 the top mark (F or H).
 * @typedef {readonly (readonly number[])[]} GaugePoints
 *
 * A style's scales: the fuel gauge's by fraction of the tank, the temperature
 * gauge's by coolant temperature in deg C (e.g. SCALES in styles/carina/tuning.js).
 * @typedef {{ fuel: GaugePoints, temp: GaugePoints }} GaugeScales
 */

/**
 * Reading to gauge position, piecewise linear through a scale's points;
 * below the first point the first position, above the last the last one. A
 * scale may start below 0 (a stop under the bottom mark) or end above 1.
 * @param {number} reading @param {GaugePoints} points
 * @returns {number} usually 0..1; not finite: the first position
 */
export function gaugePosition(reading, points) {
  if (!Number.isFinite(reading) || reading <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [r1, p1] = points[i];
    if (reading <= r1) {
      const [r0, p0] = points[i - 1];
      return p0 + ((reading - r0) / (r1 - r0)) * (p1 - p0);
    }
  }
  return points[points.length - 1][1];
}

/**
 * What the fuel and temperature gauges should show (a position on the style's
 * scale, usually 0..1), or null for the rest pin: also for an unknown reading.
 * Both are on the ignition circuit (null ignition counts as on while a source
 * is alive).
 * @param {{ source: string|null, ignition?: number|null, fuel?: number, waterTemp?: number } | null} frame
 * @param {GaugeScales} scales  the style's
 * @returns {{ fuel: number|null, temp: number|null }}
 */
export function gaugeInputs(frame, scales) {
  if (!frame || frame.source == null) return { fuel: null, temp: null };
  if (frame.ignition != null && frame.ignition < 2) return { fuel: null, temp: null };
  const position = (/** @type {number|undefined} */ reading, /** @type {GaugePoints} */ points) =>
    Number.isFinite(reading) ? gaugePosition(/** @type {number} */ (reading), points) : null;
  return { fuel: position(frame.fuel, scales.fuel), temp: position(frame.waterTemp, scales.temp) };
}
