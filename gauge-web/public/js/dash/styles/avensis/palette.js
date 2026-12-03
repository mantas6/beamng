// @ts-check
import { FONT_STACK } from "../../palette.js";

/**
 * The Avensis's colours, applied as CSS custom properties (see
 * ../../palette.js). The cluster is self-lit: DARK is the look without
 * power, LIT the look with it; the lighting (lighting.js) blends groups of
 * entries between them at their own levels. With the headlamps on (the
 * illumination wish) the lit print and LCDs take on LIT_NIGHT's slightly
 * more amber tint instead, at the same brightness.
 */

/** @typedef {import("../../palette.js").Palette} Palette */

/** Fixed entries: black faces and the thin bright rings round them. */
const BASE = Object.freeze({
  panel: "#030303",
  faceCentre: "#070707",
  faceEdge: "#040404",
  faceShade: "rgba(0, 0, 0, 0.55)",
  faceGlow: "rgba(0, 0, 0, 0)",
  rimDark: "#101010",
  rimLight: "#383838",
  needleDark: "#000000",
  needleShadow: "#000000",
  // Unlit warning lamps: dead front, the pictograms disappear into the black
  lampRedUnlit: "#050404",
  lampAmberUnlit: "#050404",
  lampGreenUnlit: "#040504",
  lampBlueUnlit: "#040405",
  // Lit warning lamps: always at full strength (lamp-panel.js fades each bulb)
  lampRed: "#ff2e1f",
  lampAmber: "#ffa31a",
  lampGreen: "#3ee27c",
  lampBlue: "#3f86ff",
  font: FONT_STACK,
});

/** Without power: markings, needles and LCDs practically invisible. */
/** @type {Readonly<Palette>} */
export const DARK = Object.freeze({
  ...BASE,
  mark: "#0b0907",
  red: "#0b0706",
  needle: "#0c0605",
  needleRoot: "#0c0605",
  lcdBg: "#0a0907",
  lcdBgEdge: "#070605",
  lcdSeg: "#0a0907",
  lcdGhost: "rgba(10, 9, 7, 0)",
});

/** With power: amber-orange markings, red ticks, orange-red needles, amber back-lit LCDs with dark segments. */
/** @type {Readonly<Palette>} */
export const LIT = Object.freeze({
  ...BASE,
  mark: "#ff9a1f",
  red: "#ff3d1f",
  needle: "#ff4a12",
  needleRoot: "#ff6a2a",
  lcdBg: "#ffa431",
  lcdBgEdge: "#e98a1c",
  lcdSeg: "#241205",
  lcdGhost: "rgba(36, 18, 5, 0.045)",
});

/**
 * Lit, with the headlamps on: the print (numerals, ticks, legends, printed
 * pictograms) and the LCD back-light shift slightly from orange towards
 * yellow-amber, as the real cluster does. Same OKLCH lightness and chroma as
 * LIT, hue turned by NIGHT_HUE_SHIFT; the red ticks, needles and warning
 * lamps keep their colours. To tune, change NIGHT_HUE_SHIFT and recompute
 * the colours at the same OKLCH lightness and chroma (test/dash-avensis.test.js
 * checks them against it).
 */
export const NIGHT_HUE_SHIFT = 7; // degrees of OKLCH hue
/** @type {Readonly<Palette>} */
export const LIT_NIGHT = Object.freeze({
  ...LIT,
  mark: "#f89f00", // LIT.mark #ff9a1f
  lcdBg: "#f8a922", // LIT.lcdBg #ffa431
  lcdBgEdge: "#e38f00", // LIT.lcdBgEdge #e98a1c
});

/** Which entries follow which light level (the rest stay fixed). */
export const GROUPS = Object.freeze({
  needles: Object.freeze(["needle", "needleRoot"]),
  marks: Object.freeze(["mark", "red", "lcdBg", "lcdBgEdge", "lcdSeg", "lcdGhost"]),
});

/** The entries LIT_NIGHT changes (all of them in the marks group). */
export const NIGHT_TINTED = Object.freeze(["mark", "lcdBg", "lcdBgEdge"]);
