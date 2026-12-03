// @ts-check
/**
 * Variant selection, shared by every style: each style has a `6k` (diesel /
 * low range) and an `8k` (petrol) variant, and this picks one from the
 * display setting and what is known about the car. Pure, no DOM.
 */

/** @typedef {"6k"|"8k"} VariantName */

/** In `auto`, a known rev limit up to this picks the 6k cluster. */
export const AUTO_6K_MAX_RPM = 5500;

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
