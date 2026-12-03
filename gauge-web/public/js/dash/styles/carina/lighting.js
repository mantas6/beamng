// @ts-check
import { ILLUMINATION_FADE, bulbStep } from "../../lamps.js";
import { mixPalette } from "../../palette.js";
import { DAY, NIGHT } from "./palette.js";

/**
 * The Carina's lighting model. Unlit (day) it shows the DAY palette and the
 * daylight on the faces; illuminated (night) it blends to the NIGHT palette
 * and shows the baked night glow, over a short incandescent fade. The
 * classes `lit` / `dark` and `--illum` (0..1) on the style's root drive the
 * baked layers (css/styles/carina.css). Idle once settled.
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
