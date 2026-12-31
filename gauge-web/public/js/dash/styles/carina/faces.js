// @ts-check
/**
 * The Carina's dial faces: the tachometer and speedometer of both variants
 * and the two small gauges. Pure data, no DOM. Lengths are fractions of the
 * dial face radius, angles are degrees clockwise from 12 o'clock.
 */

import { CAP_HEIGHT, polar } from "../../geometry.js";

/** @typedef {import("../../geometry.js").NeedleShape} NeedleShape */
/** @typedef {import("../../dial.js").DialConfig} DialConfig */
/** @typedef {import("../../dial.js").ZoneDef} ZoneDef */
/** @typedef {import("../../dial.js").TickClass} TickClass */
/** @typedef {import("../../dial.js").Variant} Variant */
/** @typedef {import("../../variants.js").VariantName} VariantName */

const SWEEP = { startAngle: -135, endAngle: 135 };

/** @type {NeedleShape} */
const TACH_NEEDLE = {
  length: 0.875, tail: 0.16, baseWidth: 0.046, tipWidth: 0.012, tailWidth: 0.085,
  restBelow: 5, overshoot: 6,
};
/** @type {NeedleShape} */
const SPEEDO_NEEDLE = { ...TACH_NEEDLE, length: 0.885, tail: 0.125, baseWidth: 0.04, tipWidth: 0.011, tailWidth: 0.075 };

/** @param {number} max @param {ZoneDef[]} zones */
function tach(max, zones) {
  return /** @type {DialConfig} */ ({
    id: `tach-${max / 1000}k`,
    kind: "tach",
    scale: { min: 0, max, ...SWEEP },
    ticks: [
      { every: 1000, rOuter: 0.935, length: 0.15, width: 0.034, cls: "major" },
      { every: 500, rOuter: 0.935, length: 0.085, width: 0.026, cls: "minor" },
    ],
    numerals: { every: 1000, divisor: 1000, size: 0.2, rOuter: 0.745 },
    legends: [{ text: "x1000r/min", x: 0, y: -0.33, size: 0.068, letterSpacing: -0.01 }],
    zones,
    windows: [],
    needle: TACH_NEEDLE,
    hub: 0.17,
    stopPin: 0.6,
  });
}

/** @param {number} max */
function speedo(max) {
  return /** @type {DialConfig} */ ({
    id: `speedo-${max}`,
    kind: "speedo",
    scale: { min: 0, max, ...SWEEP },
    ticks: [
      { every: 20, rOuter: 0.945, length: 0.135, width: 0.032, cls: "major" },
      { every: 10, rOuter: 0.945, length: 0.07, width: 0.019, cls: "minor" },
    ],
    numerals: { every: 20, size: 0.14, rOuter: 0.78, letterSpacing: -0.03 },
    legends: [{ text: "km/h", x: 0, y: 0.6, size: 0.095 }],
    zones: [],
    windows: [
      // Same digits in both, equally far above and below the hub. Larger than the real ones, to read
      // from a distance; the numerals beside and above the odometer leave little more room.
      { id: "odometer", x: -0.378, y: -0.365, w: 0.756, h: 0.14, cells: 6 },
      { id: "trip", x: -0.252, y: 0.225, w: 0.504, h: 0.14, cells: 4, tenths: 1 },
    ],
    needle: SPEEDO_NEEDLE,
    hub: 0.135,
    stopPin: 0.6,
  });
}

/** @type {Readonly<Record<VariantName, Variant>>} */
export const VARIANTS = Object.freeze({
  "6k": {
    name: "6k",
    label: "diesel / low range",
    tach: tach(6000, [{ from: 5000, to: 6000, cls: "zone-red", rOuter: 0.95, width: 0.04, hook: 0.1 }]),
    speedo: speedo(220),
  },
  "8k": {
    name: "8k",
    label: "petrol",
    tach: tach(8000, [{ from: 6500, to: 8000, cls: "zone-red", rOuter: 0.95, width: 0.022, tintTicks: true }]),
    speedo: speedo(240),
  },
});

/**
 * The small gauges. On the real car fuel and temperature share one round dial
 * as two sector gauges side by side; each of ours is one half of it in its own
 * round face. A gauge pivots off to one side under a large grey hub cap and
 * reads on a short scale on the far side: a thin arc between a broad mark at
 * each end, letters beside the end marks and a pictogram at mid height. The
 * proportions are the real dial's, scaled so the half fills the face.
 */
export const SECTOR = Object.freeze({
  /** Pivot distance from the face centre, towards the hub's side. */
  pivotX: 0.48,
  hub: 0.215,
  /** Outer edge of the scale arc and the marks, from the pivot. */
  arc: 1.088,
  /** The ends of the scale lie this many degrees above and below the horizontal. */
  halfSpan: 40,
  /** Broad end marks, and the fuel gauge's thin quarter ticks. */
  mark: Object.freeze({ length: 0.155, width: 0.049 }),
  minor: Object.freeze({ length: 0.086, width: 0.018 }),
  line: 0.015,
  /** Letters: cap height, and offset from their end mark (towards the pivot, away from the horizontal). */
  letter: Object.freeze({ size: 0.225, inward: 0.16, outward: 0.105 }),
});

/** Centre of a scale end's broad mark, from the pivot. */
const markRadius = SECTOR.arc - SECTOR.mark.length / 2;

/**
 * Fuel and temperature needle: the real one is broad at the hub and tapers to
 * half that; it reaches the inner end of the marks. Unpowered, both needles
 * fall well past the bottom mark, onto a stop beside the E or C; there the
 * fuel needle also lies with an empty tank and the temperature needle until
 * the engine warms up.
 * @param {number} restBelow  degrees below the bottom mark
 * @param {number} overshoot  degrees past the top mark, clear of the highest reading (SCALES in tuning.js)
 * @returns {NeedleShape}
 */
const sectorNeedle = (restBelow, overshoot) => ({
  length: 0.95, tail: 0.12, baseWidth: 0.069, tipWidth: 0.034, tailWidth: 0.07, restBelow, overshoot,
});

/** Where the temperature gauge's red mark sits: just below H, 6 degrees in from the H mark. */
export const TEMP_RED = 1 - 6 / (2 * SECTOR.halfSpan);

/**
 * One sector gauge. `side` 1 puts the hub right of the centre and the scale
 * on the left, reading clockwise upwards (fuel); -1 is its mirror image
 * (temperature).
 * @param {"fuel"|"temp"} kind @param {1|-1} side @param {[string, string]} ends  letters at the low and high end
 * @param {TickClass[]} extraTicks @param {string} icon @param {{ size: number, y: number }} iconAt
 * @param {number} restBelow @param {number} overshoot
 * @returns {DialConfig}
 */
function sector(kind, side, ends, extraTicks, icon, iconAt, restBelow, overshoot) {
  const low = -side * (90 + SECTOR.halfSpan), high = -side * (90 - SECTOR.halfSpan);
  const pivot = { x: side * SECTOR.pivotX, y: 0 };
  const { size, inward, outward } = SECTOR.letter;
  const r4 = (/** @type {number} */ v) => Number(v.toFixed(4));
  /** Letter beside an end mark, in face coordinates (legends are centred, on their baseline). */
  const letterBy = (/** @type {string} */ text, /** @type {number} */ angle) => {
    const m = polar(markRadius, angle);
    const x = pivot.x + m.x + side * inward, y = m.y + Math.sign(m.y) * outward;
    return { text, x: r4(x), y: r4(y + (CAP_HEIGHT * size) / 2), size };
  };
  const letterX = pivot.x + polar(markRadius, high).x + side * inward;
  return {
    id: kind,
    kind,
    scale: { min: 0, max: 1, startAngle: low, endAngle: high },
    ticks: [
      { at: [0, 1], rOuter: SECTOR.arc, ...SECTOR.mark, cls: "major" },
      ...extraTicks,
    ],
    numerals: null,
    legends: [letterBy(ends[0], low), letterBy(ends[1], high)],
    icons: [{ icon, x: r4(letterX), ...iconAt }],
    zones: [{ from: 0, to: 1, cls: "zone-mark", rOuter: SECTOR.arc, width: SECTOR.line }],
    windows: [],
    needle: sectorNeedle(restBelow, overshoot),
    pivot,
    hub: SECTOR.hub,
    hubFinish: "grey",
    stopPin: null,
  };
}

/**
 * Fuel (E / F, thin ticks at the quarters, pump) and coolant temperature
 * (C / H, a short red mark below H, thermometer). Shared by both variants.
 */
export const SMALL_GAUGES = Object.freeze({
  fuel: sector("fuel", 1, ["E", "F"], [
    { at: [0.25, 0.5, 0.75], rOuter: SECTOR.arc, ...SECTOR.minor, cls: "minor" },
  ], "fuel", { size: 0.28, y: 0 }, 18, 22),
  temp: sector("temp", -1, ["C", "H"], [
    { at: [TEMP_RED], rOuter: SECTOR.arc - 0.093, length: 0.11, width: 0.046, cls: "zone-red" },
  ], "temp", { size: 0.28, y: -0.03 }, 18, 4),
});
