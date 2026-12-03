// @ts-check
import { polar } from "../../geometry.js";

/**
 * The Avensis's dial faces: a 0-240 km/h speedometer (both variants), a 0-6
 * (diesel) or 0-8 (petrol) tachometer, and the fuel and temperature gauges.
 * Self-lit black faces with bold italic numerals; some ticks are red. Pure
 * data, no DOM. Lengths are fractions of the face radius, angles degrees
 * clockwise from 12 o'clock.
 */

/** @typedef {import("../../geometry.js").NeedleShape} NeedleShape */
/** @typedef {import("../../dial.js").DialConfig} DialConfig */
/** @typedef {import("../../dial.js").LegendDef} LegendDef */
/** @typedef {import("../../dial.js").ZoneDef} ZoneDef */
/** @typedef {import("../../dial.js").Variant} Variant */
/** @typedef {import("../../variants.js").VariantName} VariantName */

/** Both big dials sweep 240 degrees, zero at the lower left, full scale at the lower right. */
const SWEEP = { startAngle: -120, endAngle: 120 };
/** Numerals: bold italic. */
const PRINT = { italic: true, weight: 700 };

/**
 * Thin, straight, lit needles on stepper motors: they rest exactly at zero
 * (no stop pin), have no hub cap, shadow or crease.
 * @type {NeedleShape}
 */
const NEEDLE = {
  length: 0.87, tail: 0.1, baseWidth: 0.017, tipWidth: 0.009, tailWidth: 0.022,
  restBelow: 0, overshoot: 1.5, shadow: false, facet: false,
};

/** Ticks drawn red, without a band: the ranges of values (inclusive). @param {[number, number][]} ranges @returns {ZoneDef[]} */
const redTicks = (ranges) => ranges.map(([from, to]) => ({ from, to, cls: "zone-red", rOuter: 0, width: 0, tintTicks: true, band: false }));

/**
 * The LCD panels, relative to the dial centre in face radii (top left corner, size).
 * @typedef {{ x: number, y: number, w: number, h: number }} LcdBox
 */
/** @type {Readonly<{ speedo: LcdBox, tach: LcdBox }>} */
export const LCD_BOXES = Object.freeze({
  speedo: Object.freeze({ x: -0.25, y: 0.39, w: 0.6, h: 0.34 }),
  tach: Object.freeze({ x: -0.23, y: 0.55, w: 0.55, h: 0.155 }),
});

/** @returns {DialConfig} */
function speedo() {
  const ring = { rOuter: 0.8, ...PRINT };
  return {
    id: "speedo-240",
    kind: "speedo",
    scale: { min: 0, max: 240, ...SWEEP },
    ticks: [
      { every: 20, rOuter: 0.95, length: 0.105, width: 0.024, cls: "major" },
      { every: 10, rOuter: 0.95, length: 0.058, width: 0.013, cls: "minor" },
    ],
    numerals: [
      { every: 40, from: 40, size: 0.168, letterSpacing: -0.02, ...ring },
      { every: 40, from: 20, to: 220, size: 0.104, ...ring },
      { every: 20, to: 0, size: 0.104, ...ring },
    ],
    legends: [{ text: "km/h", x: -0.43, y: 0.6, size: 0.075, ...PRINT, weight: 600 }],
    zones: redTicks([[30, 30], [50, 50]]),
    windows: [],
    needle: NEEDLE,
    hub: 0,
    stopPin: null,
  };
}

/** @param {number} max r/min @param {number} redFrom @returns {DialConfig} */
function tach(max, redFrom) {
  return {
    id: `tach-${max / 1000}k`,
    kind: "tach",
    scale: { min: 0, max, ...SWEEP },
    ticks: [
      { every: 1000, rOuter: 0.95, length: 0.11, width: 0.026, cls: "major" },
      { every: 200, rOuter: 0.95, length: 0.062, width: max > 6000 ? 0.0155 : 0.0145, cls: "minor" },
    ],
    numerals: { every: 1000, divisor: 1000, size: 0.172, rOuter: 0.8, ...PRINT },
    legends: [
      { text: "x1000", x: -0.42, y: 0.6, size: 0.074, letterSpacing: -0.02, ...PRINT, weight: 600 },
      { text: "r/min", x: -0.4, y: 0.675, size: 0.06, ...PRINT, weight: 600 },
    ],
    zones: redTicks([[redFrom, max]]),
    windows: [],
    needle: NEEDLE,
    hub: 0,
    stopPin: null,
  };
}

/** @type {Readonly<Record<VariantName, Variant>>} */
export const VARIANTS = Object.freeze({
  "6k": { name: "6k", label: "diesel", speedo: speedo(), tach: tach(6000, 5100) },
  "8k": { name: "8k", label: "petrol", speedo: speedo(), tach: tach(8000, 6500) },
});

/*
 * Small gauges, as on the real cluster: the scale runs half way round the
 * outer side of the face in sixteenths, the needle pivots at the centre.
 * The fuel gauge clockwise from R (empty) at 6 o'clock, past 1/2 at 9
 * o'clock, to 1/1 at 12 o'clock; the temperature gauge as its mirror image,
 * anticlockwise from C at 6 o'clock to H at 12 o'clock.
 */
const SMALL_START = 180;
const SMALL_END = 360;

/**
 * Unlike the big dials' needles, the small ones rest a little beyond the low
 * end of their scale, degrees: the fuel needle anticlockwise past R (with
 * an empty tank), the temperature needle clockwise past the last cold tick
 * (with a cold engine), and both there with the ignition off or without a
 * signal. Estimated from photos of real clusters with a cold engine (the
 * temperature needle about 5 degrees past the tick on one, 12-17 on
 * others); the fuel needle the same, which also keeps it off the R.
 */
export const SMALL_REST_BELOW = Object.freeze({ fuel: 12, temp: 12 });

/**
 * Thin, like the big dials' needles, reaching the inner ends of the ticks; no tail, as on the real ones.
 * @param {number} restBelow @returns {NeedleShape}
 */
const smallNeedle = (restBelow) => ({
  length: 0.79, tail: 0, baseWidth: 0.032, tipWidth: 0.018, tailWidth: 0.032,
  restBelow, overshoot: 1.5, shadow: false, facet: false,
});

/**
 * A legend centred at `angle` on radius `r` (face radii): baseline below the centre by half the cap height.
 * @param {string} text @param {number} angle @param {number} r @param {number} size
 * @returns {LegendDef}
 */
function legendAt(text, angle, r, size) {
  const p = polar(r, angle);
  return { text, x: Number(p.x.toFixed(4)), y: Number((p.y + size * 0.36).toFixed(4)), size, ...PRINT };
}

/** @param {1|-1} dir  1 for the fuel gauge (clockwise), -1 for the temperature gauge */
const smallScale = (dir) => ({ min: 0, max: 1, startAngle: dir * SMALL_START, endAngle: dir * SMALL_END });

/** Sixteenths; the fuel gauge also has broad ticks at the quarters, the temperature gauge only at its ends. @param {number} every */
const smallTicks = (every) => [
  { every, rOuter: 0.95, length: 0.18, width: 0.062, cls: "major" },
  { every: 0.0625, rOuter: 0.95, length: 0.165, width: 0.03, cls: "minor" },
];

/** Fuel (R / 1/2 / 1/1, pump pictogram) and coolant temperature (red towards H, thermometer). Shared by both variants. */
export const SMALL_GAUGES = Object.freeze({
  /** @type {DialConfig} */
  fuel: {
    id: "fuel",
    kind: "fuel",
    scale: smallScale(1),
    ticks: smallTicks(0.25),
    numerals: null,
    legends: [
      legendAt("1/1", SMALL_END + 4, 0.63, 0.2),
      legendAt("1/2", (SMALL_START + SMALL_END) / 2, 0.57, 0.21),
      legendAt("R", SMALL_START, 0.63, 0.24),
    ],
    icons: [{ icon: "fuelSide", x: 0.49, y: 0.42, size: 0.4 }],
    zones: [],
    windows: [],
    needle: smallNeedle(SMALL_REST_BELOW.fuel),
    hub: 0,
    stopPin: null,
  },
  /** @type {DialConfig} */
  temp: {
    id: "temp",
    kind: "temp",
    scale: smallScale(-1),
    ticks: smallTicks(1),
    numerals: null,
    // H just past the hot end; C, in the same print, over the cold end's tick like the fuel gauge's R
    // (on the real cluster the resting needle partly covers it).
    legends: [legendAt("H", -(SMALL_END + 4), 0.63, 0.21), legendAt("C", -SMALL_START, 0.63, 0.21)],
    icons: [{ icon: "temp", x: -0.42, y: 0.5, size: 0.34 }],
    zones: redTicks([[0.86, 1]]),
    windows: [],
    needle: smallNeedle(SMALL_REST_BELOW.temp),
    hub: 0,
    stopPin: null,
  },
});
