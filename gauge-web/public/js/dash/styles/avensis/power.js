// @ts-check
/**
 * The Avensis's lighting model, no DOM. The cluster is self-lit: with the
 * ignition off (or no signal) it is dark; switched on, the needles light
 * first and the markings and LCDs fade up a moment later; switched off, the
 * same in reverse. Lit, it is always at full brightness; the illumination
 * wish (headlamps on, or the setting) only tints the lit print and LCDs
 * slightly more amber (palette.js LIT_NIGHT), never dims them.
 *
 * One progress value `p` (0 dark .. 1 lit) runs at a constant rate towards
 * the power state; the needle and marking levels are eased windows of it,
 * so reversing half way is seamless.
 */

export const POWER = Object.freeze({
  /** Full power-on (or power-off) sequence, ms. */
  ms: 700,
  /** Share of the sequence in which the needles light, and the markings. */
  needles: Object.freeze([0, 0.4]),
  marks: Object.freeze([0.35, 1]),
});

/** The colour fade between the plain and the headlamps-on tint, ms (either way). */
export const TINT_MS = 350;

/**
 * Whether the cluster has power: a live source and the ignition on, or a
 * source that cannot report the ignition (OutGauge).
 * @param {{ source: string|null, ignition?: number|null } | null} frame
 */
export const powered = (frame) => !!frame && frame.source != null && (frame.ignition == null || frame.ignition >= 2);

/**
 * Progress after `dtMs` towards on (1) or off (0), at a constant rate.
 * @param {number} p @param {boolean} on @param {number} dtMs
 */
export function stepPower(p, on, dtMs) {
  if (!(dtMs > 0)) return p;
  const d = dtMs / POWER.ms;
  return on ? Math.min(1, p + d) : Math.max(0, p - d);
}

/**
 * Tint progress after `dtMs` towards the headlamps-on tint (1) or the plain
 * one (0), at a constant rate; tintLevel eases it.
 * @param {number} t @param {boolean} night @param {number} dtMs
 */
export function stepTint(t, night, dtMs) {
  if (!(dtMs > 0)) return t;
  const d = dtMs / TINT_MS;
  return night ? Math.min(1, t + d) : Math.max(0, t - d);
}

/** @param {number} t */
const smooth = (t) => t * t * (3 - 2 * t);

/** @param {number} p @param {readonly number[]} span */
const windowed = (p, [a, b]) => smooth(Math.min(1, Math.max(0, (p - a) / (b - a))));

/**
 * Light levels (0..1) of the needles and of the markings / LCDs at progress `p`.
 * @param {number} p
 */
export const powerLevels = (p) => ({ needles: windowed(p, POWER.needles), marks: windowed(p, POWER.marks) });

/**
 * How far the lit colours are towards LIT_NIGHT (0..1) at tint progress `t`:
 * eased at both ends, so the colour settles without a step.
 * @param {number} t
 */
export const tintLevel = (t) => windowed(t, [0, 1]);
