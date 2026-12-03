// @ts-check
import { ILLUMINATION_FADE, bulbStep } from "../../lamps.js";
import { mixPalette } from "../../palette.js";
import { DARK, GROUPS, LIT } from "./palette.js";
import { LAMPS_DIMMED, brightness, powerLevels, stepPower } from "./power.js";

/**
 * Drives the Avensis's lighting model (power.js) into the page: the palette
 * groups as CSS variables, and on the style's root `--needle-light` and
 * `--mark-light` (0..1, for the baked glow layers) with the classes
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
    /** Dimming, 0 full brightness .. 1 dimmed. */
    dim: 0,
    on: false,
    night: false,
    /** @type {number|null} */
    last: null,
  };

  function apply() {
    const lv = powerLevels(state.p);
    const b = brightness(state.dim);
    const needles = lv.needles * b, marks = lv.marks * b;
    setVars({
      ...group(GROUPS.needles, needles),
      ...group(GROUPS.marks, marks),
      ...group(GROUPS.lamps, brightness(state.dim, LAMPS_DIMMED)),
    });
    root.style.setProperty("--needle-light", String(Math.round(needles * 1000) / 1000));
    root.style.setProperty("--mark-light", String(Math.round(marks * 1000) / 1000));
    root.classList.toggle("needles-lit", needles > 0);
    root.classList.toggle("marks-lit", marks > 0);
  }

  setVars(DARK);
  apply();

  return {
    state,
    /** Power on or off (ignition and signal). @param {boolean} on */
    setPower(on) {
      state.on = on;
    },
    /** Illumination wanted: dims the lit cluster. @param {boolean} night */
    setNight(night) {
      state.night = night;
    },
    /** @param {number} now ms */
    render(now) {
      const dt = state.last === null ? 0 : now - state.last;
      state.last = now;
      const p = stepPower(state.p, state.on, dt);
      const dim = state.dim === (state.night ? 1 : 0) ? state.dim : bulbStep(state.dim, state.night, dt, ILLUMINATION_FADE);
      if (p === state.p && dim === state.dim) return;
      state.p = p;
      state.dim = dim;
      apply();
    },
    /** Jump straight to a state (static mode). @param {boolean} on @param {boolean} night */
    snap(on, night) {
      Object.assign(state, { on, night, p: on ? 1 : 0, dim: night ? 1 : 0 });
      apply();
    },
  };
}
