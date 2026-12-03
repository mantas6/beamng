// @ts-check
import { FONT_STACK } from "../../palette.js";

/**
 * The Avensis's colours, applied as CSS custom properties (see
 * ../../palette.js). The cluster is self-lit: DARK is the look without
 * power, LIT the look with it; the lighting (lighting.js) blends groups of
 * entries between them at their own levels.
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
  lampRed: "#1a0806",
  lampAmber: "#1a1206",
  lampGreen: "#071a0d",
  lampBlue: "#070d1a",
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
  lampRed: "#ff2e1f",
  lampAmber: "#ffa31a",
  lampGreen: "#3ee27c",
  lampBlue: "#3f86ff",
});

/** Which entries follow which light level (the rest stay fixed). */
export const GROUPS = Object.freeze({
  needles: Object.freeze(["needle", "needleRoot"]),
  marks: Object.freeze(["mark", "red", "lcdBg", "lcdBgEdge", "lcdSeg", "lcdGhost"]),
  lamps: Object.freeze(["lampRed", "lampAmber", "lampGreen", "lampBlue"]),
});
