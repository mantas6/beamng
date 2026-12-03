// @ts-check
/**
 * Dial face configurations for the two cluster variants and the rule that
 * picks one. Pure data and functions, no DOM. Lengths are fractions of the
 * dial face radius, angles are degrees clockwise from 12 o'clock.
 */

/** @typedef {import("./geometry.js").Scale} Scale */
/** @typedef {import("./geometry.js").NeedleShape} NeedleShape */
/** @typedef {import("./geometry.js").WindowDef} WindowDef */

/**
 * @typedef {import("./geometry.js").TickDef & { cls?: string }} TickClass
 *
 * @typedef {object} NumeralDef
 * @property {number} every
 * @property {number} [divisor]
 * @property {number} size         font size
 * @property {number} rOuter       radius the outer corner of each numeral touches
 * @property {number} [letterSpacing]  em
 *
 * @typedef {object} LegendDef
 * @property {string} text
 * @property {number} x            centre
 * @property {number} y            baseline
 * @property {number} size
 * @property {number} [letterSpacing]  em
 *
 * @typedef {object} ZoneDef
 * Coloured band along the outer edge of a value range.
 * @property {number} from
 * @property {number} to
 * @property {string} cls          CSS class giving the colour
 * @property {number} rOuter
 * @property {number} width
 * @property {number} [hook]       length of the inward hooks at both ends
 * @property {boolean} [tintTicks] draw the ticks inside the zone in the zone colour
 *
 * @typedef {object} LampDef
 * @property {string} id
 * @property {number} x            centre
 * @property {number} y            centre
 * @property {number} w
 * @property {number} h
 * @property {string} cls          CSS class giving the lit colour
 *
 * @typedef {object} FaceIconDef
 * A pictogram printed on the face (see icons.js).
 * @property {string} icon
 * @property {number} x            centre
 * @property {number} y            centre
 * @property {number} size         width of the 100-unit icon box
 *
 * @typedef {object} DialConfig
 * @property {string} id
 * @property {"tach"|"speedo"|"fuel"|"temp"} kind
 * @property {Scale} scale
 * @property {TickClass[]} ticks   longest first
 * @property {NumeralDef|null} numerals
 * @property {FaceIconDef[]} [icons]
 * @property {LegendDef[]} legends
 * @property {ZoneDef[]} zones
 * @property {WindowDef[]} windows
 * @property {LampDef[]} lamps
 * @property {NeedleShape} needle
 * @property {number} hub          hub cap radius
 * @property {number} stopPin      radius of the stop pin's position
 *
 * @typedef {"6k"|"8k"} VariantName
 * @typedef {{ name: VariantName, label: string, tach: DialConfig, speedo: DialConfig }} Variant
 */

/** In `auto`, a known rev limit up to this picks the 6k cluster. */
export const AUTO_6K_MAX_RPM = 5500;

const SWEEP = { startAngle: -135, endAngle: 135 };

/** @type {NeedleShape} */
const TACH_NEEDLE = {
  length: 0.875, tail: 0.16, baseWidth: 0.046, tipWidth: 0.012, tailWidth: 0.085,
  restBelow: 5, overshoot: 6,
};
/** @type {NeedleShape} */
const SPEEDO_NEEDLE = { ...TACH_NEEDLE, length: 0.885, tail: 0.125, baseWidth: 0.04, tipWidth: 0.011, tailWidth: 0.075 };

/** @param {number} max @param {ZoneDef[]} zones @param {LampDef[]} lamps @param {LegendDef[]} extraLegends */
function tach(max, zones, lamps = [], extraLegends = []) {
  return /** @type {DialConfig} */ ({
    id: `tach-${max / 1000}k`,
    kind: "tach",
    scale: { min: 0, max, ...SWEEP },
    ticks: [
      { every: 1000, rOuter: 0.935, length: 0.15, width: 0.034, cls: "major" },
      { every: 500, rOuter: 0.935, length: 0.085, width: 0.026, cls: "minor" },
    ],
    numerals: { every: 1000, divisor: 1000, size: 0.2, rOuter: 0.745 },
    legends: [{ text: "x1000r/min", x: 0, y: -0.33, size: 0.068, letterSpacing: -0.01 }, ...extraLegends],
    zones,
    windows: [],
    lamps,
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
      { id: "odometer", x: -0.27, y: -0.33, w: 0.54, h: 0.1, cells: 6 },
      { id: "trip", x: -0.18, y: 0.22, w: 0.36, h: 0.1, cells: 4, tenths: 1 },
    ],
    lamps: [],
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
    tach: tach(
      8000,
      [{ from: 6500, to: 8000, cls: "zone-red", rOuter: 0.95, width: 0.022, tintTicks: true }],
      [{ id: "economy", x: 0, y: 0.6, w: 0.11, h: 0.05, cls: "lamp-green" }],
      [{ text: "ECONOMY", x: 0, y: 0.5, size: 0.055, letterSpacing: 0.06 }],
    ),
    speedo: speedo(240),
  },
});

/** Small gauges: a short sweep over the top, needle pivot at the centre. */
const SMALL_SWEEP = { startAngle: -50, endAngle: 50 };
/** @type {NeedleShape} */
const SMALL_NEEDLE = {
  length: 0.8, tail: 0.15, baseWidth: 0.1, tipWidth: 0.034, tailWidth: 0.15, restBelow: 4, overshoot: 4,
};

/**
 * @param {"fuel"|"temp"} kind @param {[string, string]} ends  letters at the low and high end
 * @param {ZoneDef[]} zones @param {TickClass[]} ticks @param {string} icon
 * @returns {DialConfig}
 */
function small(kind, ends, zones, ticks, icon) {
  const letter = { y: -0.15, size: 0.27 };
  return {
    id: kind,
    kind,
    scale: { min: 0, max: 1, ...SMALL_SWEEP },
    ticks,
    numerals: null,
    legends: [{ text: ends[0], x: -0.66, ...letter }, { text: ends[1], x: 0.66, ...letter }],
    icons: [{ icon, x: 0, y: 0.5, size: 0.5 }],
    zones,
    windows: [],
    lamps: [],
    needle: SMALL_NEEDLE,
    hub: 0.17,
    stopPin: 0.56,
  };
}

/** Fuel (E / half / F) and coolant temperature (C / H, red at the hot end). Shared by both variants. */
export const SMALL_GAUGES = Object.freeze({
  fuel: small("fuel", ["E", "F"], [], [
    { every: 0.5, rOuter: 0.93, length: 0.22, width: 0.065, cls: "major" },
    { every: 0.25, rOuter: 0.93, length: 0.14, width: 0.05, cls: "minor" },
    { every: 0.125, rOuter: 0.93, length: 0.08, width: 0.035, cls: "minor" },
  ], "fuel"),
  temp: small("temp", ["C", "H"], [{ from: 0.8, to: 1, cls: "zone-red", rOuter: 0.95, width: 0.1, tintTicks: true }], [
    { every: 1, rOuter: 0.93, length: 0.22, width: 0.065, cls: "major" },
    { every: 0.5, rOuter: 0.93, length: 0.14, width: 0.05, cls: "minor" },
    { every: 0.25, rOuter: 0.93, length: 0.08, width: 0.035, cls: "minor" },
  ], "temp"),
});

/**
 * The variant for a display setting and what is known about the car.
 * @param {"auto"|VariantName} setting
 * @param {number|null|undefined} maxRpm
 * @param {string|null|undefined} fuelType
 * @returns {VariantName}
 */
export function chooseVariant(setting, maxRpm, fuelType) {
  if (setting === "6k" || setting === "8k") return setting;
  if (typeof maxRpm === "number" && Number.isFinite(maxRpm) && maxRpm > 0) {
    return maxRpm <= AUTO_6K_MAX_RPM ? "6k" : "8k";
  }
  return fuelType === "diesel" ? "6k" : "8k";
}

/**
 * Keeps the current variant and only re-evaluates when the setting, the rev
 * limit or the fuel type actually change. Frames without a source (no signal)
 * carry no car information and are ignored, so a dropped signal never flips it.
 * @param {"auto"|VariantName} [setting]
 */
export function createVariantSelector(setting = "auto") {
  /** @type {number|null} */
  let maxRpm = null;
  /** @type {string|null} */
  let fuelType = null;
  let current = chooseVariant(setting, maxRpm, fuelType);
  return {
    get current() {
      return current;
    },
    /** @param {"auto"|VariantName} next @returns {VariantName} */
    setSetting(next) {
      if (next !== "auto" && next !== "6k" && next !== "8k") return current;
      setting = next;
      current = chooseVariant(setting, maxRpm, fuelType);
      return current;
    },
    /** @param {{ source: string|null, maxRpm: number|null, fuelType: string|null }} frame @returns {VariantName} */
    update(frame) {
      if (!frame || frame.source == null) return current;
      if (frame.maxRpm === maxRpm && frame.fuelType === fuelType) return current;
      maxRpm = frame.maxRpm ?? null;
      fuelType = frame.fuelType ?? null;
      current = chooseVariant(setting, maxRpm, fuelType);
      return current;
    },
  };
}
