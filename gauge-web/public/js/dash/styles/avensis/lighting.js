// @ts-check
import { mixPalette } from "../../palette.js";
import { DARK, GROUPS, LIT, LIT_NIGHT, NIGHT_TINTED } from "./palette.js";
import { powerLevels, stepPower, stepTint, tintLevel } from "./power.js";

/**
 * Strength of the baked glow (index.js bakes it, css/styles/avensis.css shows
 * it): `opacity` at full light, `blur` the merged Gaussian blurs as fractions
 * of the face radius. The print is crisp vector work above its glow; the glow
 * only lifts the black face around it, so faint you have to look for it, and
 * the same for numerals, ticks, legends and pictograms. The lit plastic needles
 * glow a little more. Warning lamps have their own glow (lamp-panel.js).
 * The print's glow and the LCD halos are baked in both tints (LIT and
 * LIT_NIGHT) and cross-faded, so they follow the print's colour.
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
 * `needles-lit` / `marks-lit` while they are above zero, and the headlamps-on
 * tint `--night-tint` (0..1) with `tint-plain` / `tint-night` while each
 * tint's glow layers show (css/styles/avensis.css). Idle once settled.
 * @param {SVGElement} root  the style's root group
 * @param {(vars: Record<string, string>) => void} setVars
 */
export function createLighting(root, setVars) {
  /** @param {Readonly<Record<string, string>>} p @param {readonly string[]} keys */
  const pick = (p, keys) => Object.fromEntries(keys.map((k) => [k, p[k]]));
  /** The lit colours at headlamps-on tint level `k`. @param {number} k */
  const lit = (k) => k <= 0 ? LIT : k >= 1 ? LIT_NIGHT : { ...LIT, ...mixPalette(pick(LIT, NIGHT_TINTED), pick(LIT_NIGHT, NIGHT_TINTED), k) };
  /** @param {readonly string[]} keys @param {number} t @param {Readonly<Record<string, string>>} on */
  const group = (keys, t, on) => t <= 0 ? pick(DARK, keys) : t >= 1 ? pick(on, keys) : mixPalette(pick(DARK, keys), pick(on, keys), t);

  const state = {
    /** Power sequence progress, 0 dark .. 1 lit. */
    p: 0,
    on: false,
    /** Headlamps-on tint progress, 0 plain .. 1 tinted. */
    t: 0,
    night: false,
    /** @type {number|null} */
    last: null,
  };

  function apply() {
    const { needles, marks } = powerLevels(state.p);
    const k = tintLevel(state.t);
    setVars({ ...group(GROUPS.needles, needles, LIT), ...group(GROUPS.marks, marks, lit(k)) });
    root.style.setProperty("--needle-light", String(Math.round(needles * 1000) / 1000));
    root.style.setProperty("--mark-light", String(Math.round(marks * 1000) / 1000));
    root.style.setProperty("--night-tint", String(Math.round(k * 1000) / 1000));
    root.classList.toggle("needles-lit", needles > 0);
    root.classList.toggle("marks-lit", marks > 0);
    root.classList.toggle("tint-plain", k < 1);
    root.classList.toggle("tint-night", k > 0);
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
    /** Illumination wanted (headlamps on): tints the lit print, never dims it. @param {boolean} night */
    setNight(night) {
      state.night = night;
    },
    /** @param {number} now ms */
    render(now) {
      const dt = state.last === null ? 0 : now - state.last;
      state.last = now;
      const p = stepPower(state.p, state.on, dt);
      // While the print is dark the tint changes at once: switched on at night, it lights in the night colour.
      const t = powerLevels(p).marks > 0 ? stepTint(state.t, state.night, dt) : state.night ? 1 : 0;
      if (p === state.p && t === state.t) return;
      state.p = p;
      state.t = t;
      apply();
    },
    /** Jump straight to a state (static mode). @param {boolean} on @param {boolean} night */
    snap(on, night) {
      Object.assign(state, { on, night, p: on ? 1 : 0, t: night ? 1 : 0 });
      apply();
    },
  };
}
