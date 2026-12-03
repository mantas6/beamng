// @ts-check
import { mixPalette } from "../../palette.js";
import { DARK, GROUPS, LIT } from "./palette.js";
import { powerLevels, stepPower } from "./power.js";

/**
 * Strength of the baked glow (index.js bakes it, css/styles/avensis.css shows
 * it): `opacity` at full light, `blur` the merged Gaussian blurs as fractions
 * of the face radius. The print is crisp vector work above its glow; the glow
 * only lifts the black face around it, so faint you have to look for it, and
 * the same for numerals, ticks, legends and pictograms. The lit plastic needles
 * glow a little more. Warning lamps have their own glow (lamp-panel.js).
 */
export const GLOW = Object.freeze({
  marks: Object.freeze({ opacity: 0.16, blur: Object.freeze([0.03]) }),
  needles: Object.freeze({ opacity: 0.45, blur: Object.freeze([0.007, 0.021]) }),
  lcdHalo: Object.freeze({ opacity: 0.32 }),
});

/**
 * Drives the Avensis's lighting model (power.js) into the page: the palette
 * groups as CSS variables, and on the style's root `--needle-light` and
 * `--mark-light` (0..1, for the baked glow layers, whose strengths GLOW sets
 * as `--mark-glow`, `--needle-glow` and `--lcd-halo`) with the classes
 * `needles-lit` / `marks-lit` while they are above zero (css/styles/avensis.css).
 * Idle once settled.
 * @param {SVGElement} root  the style's root group
 * @param {(vars: Record<string, string>) => void} setVars
 */
export function createLighting(root, setVars) {
  /** @param {readonly string[]} keys @param {number} t */
  const group = (keys, t) => {
    const pick = (/** @type {Readonly<Record<string, string>>} */ p) => Object.fromEntries(keys.map((k) => [k, p[k]]));
    return t <= 0 ? pick(DARK) : t >= 1 ? pick(LIT) : mixPalette(pick(DARK), pick(LIT), t);
  };

  const state = {
    /** Power sequence progress, 0 dark .. 1 lit. */
    p: 0,
    on: false,
    /** @type {number|null} */
    last: null,
  };

  function apply() {
    const { needles, marks } = powerLevels(state.p);
    setVars({ ...group(GROUPS.needles, needles), ...group(GROUPS.marks, marks) });
    root.style.setProperty("--needle-light", String(Math.round(needles * 1000) / 1000));
    root.style.setProperty("--mark-light", String(Math.round(marks * 1000) / 1000));
    root.classList.toggle("needles-lit", needles > 0);
    root.classList.toggle("marks-lit", marks > 0);
  }

  root.style.setProperty("--mark-glow", String(GLOW.marks.opacity));
  root.style.setProperty("--needle-glow", String(GLOW.needles.opacity));
  root.style.setProperty("--lcd-halo", String(GLOW.lcdHalo.opacity));
  setVars(DARK);
  apply();

  return {
    state,
    /** Power on or off (ignition and signal). @param {boolean} on */
    setPower(on) {
      state.on = on;
    },
    /** @param {number} now ms */
    render(now) {
      const dt = state.last === null ? 0 : now - state.last;
      state.last = now;
      const p = stepPower(state.p, state.on, dt);
      if (p === state.p) return;
      state.p = p;
      apply();
    },
    /** Jump straight to a state (static mode). @param {boolean} on */
    snap(on) {
      Object.assign(state, { on, p: on ? 1 : 0 });
      apply();
    },
  };
}
