// @ts-check
import { fieldPath } from "./lcd.js";
import { svgEl } from "./svg.js";

/**
 * A seven-segment LCD field drawn as SVG shapes (no font): the faint unlit
 * segments once, and one path of lit segments whose outline changes only
 * when the shown text does. Colours come from CSS (`.lcd-ghost`, `.lcd-seg`).
 * @param {Element} parent
 * @param {import("./lcd.js").FieldShape} field
 * @returns {{ set: (text: string) => void, text: () => string|null }}
 */
export function createLcdField(parent, field) {
  const g = svgEl("g", { class: "lcd-field" }, parent);
  svgEl("path", { class: "lcd-ghost", d: fieldPath(field, null) }, g);
  const lit = svgEl("path", { class: "lcd-seg", d: "" }, g);
  /** @type {string|null} */
  let shown = null;
  return {
    set(text) {
      if (text === shown) return;
      shown = text;
      lit.setAttribute("d", fieldPath(field, text));
    },
    text: () => shown,
  };
}
