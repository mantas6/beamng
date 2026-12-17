// @ts-check
import { ILLUMINATION_FADE, bulbStep } from "../../lamps.js";
import { mixPalette } from "../../palette.js";
import { DAY, NIGHT } from "./palette.js";

/**
 * Strength of the baked night glow (index.js bakes it, css/styles/carina.css
 * shows it): `opacity` at full illumination, `blur` the merged Gaussian blurs
 * as fractions of the face radius. The back-lit print stays crisp above it:
 * one wide, faint blur only lifts the black face round the numerals, ticks,
 * legends and pictograms, and the green tint is in the print's own colour
 * (palette.js NIGHT). The lit orange needles glow a little more. Warning
 * lamps have their own glow, LAMP_GLOW.
 */
export const GLOW = Object.freeze({
  marks: Object.freeze({ opacity: 0.13, blur: Object.freeze([0.03]) }),
  needles: Object.freeze({ opacity: 0.4, blur: Object.freeze([0.007, 0.021]) }),
});

/**
 * Halo of a lit warning or indicator lamp, day and night alike (lamp-panel.js
 * draws it): `blur` the Gaussian blur in stage units, `opacity` at full
 * brightness. Faint and tight, as on a real lit telltale: the crisp lit
 * pictogram is painted over it, and the halo only tints the black around it.
 */
export const LAMP_GLOW = Object.freeze({ blur: 4.5, opacity: 0.16 });

/**
 * The Carina's lighting model. Unlit (day) it shows the DAY palette and the
 * daylight on the faces; illuminated (night) it blends to the NIGHT palette
 * and shows the baked night glow, over a short incandescent fade. The
 * classes `lit` / `dark` and `--illum` (0..1) on the style's root drive the
 * baked layers (css/styles/carina.css), whose strengths GLOW sets as
 * `--mark-glow` and `--needle-glow`. Idle once settled.
 * @param {SVGElement} root  the style's root group
 * @param {(vars: Record<string, string>) => void} setVars
 */
export function createLighting(root, setVars) {
  /** Brightness of the back-lighting for the baked glow layers; they are not painted at all while dark. @param {number} level */
  function setIllum(level) {
    root.style.setProperty("--illum", String(Math.round(level * 1000) / 1000));
    root.classList.toggle("lit", level > 0);
    root.classList.toggle("dark", level < 1);
  }

  root.style.setProperty("--mark-glow", String(GLOW.marks.opacity));
  root.style.setProperty("--needle-glow", String(GLOW.needles.opacity));
  setVars(DAY);
  setIllum(0);

  return {
    level: 0,
    on: false,
    /** @type {number|null} */
    last: null,
    /** @param {number} now ms */
    render(now) {
      const dt = this.last === null ? 0 : now - this.last;
      this.last = now;
      const target = this.on ? 1 : 0;
      if (this.level === target) return;
      this.level = bulbStep(this.level, this.on, dt, ILLUMINATION_FADE);
      setVars(mixPalette(DAY, NIGHT, this.level));
      setIllum(this.level);
    },
    /** Jump straight to on or off (static mode). @param {boolean} on */
    snap(on) {
      this.on = on;
      this.level = on ? 1 : 0;
      setVars(on ? NIGHT : DAY);
      setIllum(this.level);
    },
  };
}
