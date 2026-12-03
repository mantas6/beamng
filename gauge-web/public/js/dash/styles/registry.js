// @ts-check
import avensis from "./avensis/index.js";
import carina from "./carina/index.js";
import { DEFAULT_STYLE } from "./list.js";

/** @typedef {import("./contract.js").DashStyle} DashStyle */

/** Implementations of the styles in list.js (a test checks that the two agree). */
const BUILT_IN = [carina, avensis];

export const BUILT_IN_IDS = Object.freeze(BUILT_IN.map((s) => s.id));

/** @type {Map<string, DashStyle>} */
const registry = new Map(BUILT_IN.map((s) => [s.id, s]));

/**
 * Register an extra style (the `?devstyle=1` test double, tests).
 * @param {DashStyle} style
 */
export function registerStyle(style) {
  registry.set(style.id, style);
}

/** Ids of every registered style, built-in ones first. */
export const registeredIds = () => [...registry.keys()];

/**
 * The style for an id; unknown ids get the default style.
 * @param {string|null|undefined} id
 * @returns {DashStyle}
 */
export function getStyle(id) {
  return registry.get(id ?? "") ?? /** @type {DashStyle} */ (registry.get(DEFAULT_STYLE));
}
