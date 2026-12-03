// @ts-check
/**
 * The dashboard styles a user can choose: ids, labels and what the settings
 * dialog needs to know about them, no DOM. The
 * server imports this file to validate `display.style` and the settings
 * dialog uses it for its choice, so there is one list and no build step.
 *
 * Adding a style: add an entry here, add its implementation to
 * `registry.js` (a test fails until both agree), link its CSS in
 * index.html. See "Adding a dashboard style" in the README.
 */

/**
 * `illumination: false`: the style ignores `display.illumination` (the
 * settings dialog says so next to the choice).
 * @typedef {{ id: string, label: string, illumination?: false }} StyleInfo
 */

/** @type {readonly StyleInfo[]} */
export const STYLES = Object.freeze([
  Object.freeze({ id: "carina", label: "Toyota Carina E" }),
  Object.freeze({ id: "avensis", label: "Toyota Avensis II (T25)", illumination: false }),
]);

export const STYLE_IDS = Object.freeze(STYLES.map((s) => s.id));

export const DEFAULT_STYLE = "carina";

/**
 * A minimal test style, only loaded with `?devstyle=1` to exercise style
 * switching. Deliberately not in STYLES: the server rejects it and the
 * settings dialog does not offer it.
 */
export const DEV_STYLE_ID = "dev";
