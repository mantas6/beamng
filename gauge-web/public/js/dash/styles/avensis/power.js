// @ts-check
/**
 * The Avensis's lighting model, no DOM. The cluster is self-lit: with the
 * ignition off (or no signal) it is dark; switched on, the needles light
 * first and the markings and LCDs fade up a moment later; switched off, the
 * same in reverse. The illumination wish (headlamps on, or the setting) only
 * dims the lit cluster, as the real one dims with the lights on.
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

/** Brightness of the lit cluster when dimmed (illumination wanted), 0..1. */
export const DIMMED = 0.55;
/** Warning lamps dim less. */
export const LAMPS_DIMMED = 0.75;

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
 * Brightness factor for a dimming level (0 full, 1 dimmed).
 * @param {number} dim @param {number} [dimmed]
 */
export const brightness = (dim, dimmed = DIMMED) => 1 - (1 - dimmed) * dim;
