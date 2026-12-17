// @ts-check
import { FONT_STACK } from "../../palette.js";

/**
 * The Carina's colours, applied as CSS custom properties (see ../../palette.js):
 * the day look and the illuminated night look its lighting blends between.
 */

/** @typedef {import("../../palette.js").Palette} Palette */

/** Unlit daytime look: matte black faces, warm off-white print, orange needles. */
/** @type {Readonly<Palette>} */
export const DAY = Object.freeze({
  panel: "#050505",
  faceCentre: "#141414",
  faceEdge: "#0a0a0a",
  faceShade: "rgba(0, 0, 0, 0.75)",
  rimDark: "#000000",
  rimLight: "#2a2a2a",
  mark: "#eee6d2",
  red: "#e5321f",
  needle: "#ff7a1c",
  needleRoot: "#ff7a1c",
  needleDark: "#c9520e",
  needleShadow: "#000000", // opaque; the shadow groups carry the opacity
  hubLight: "#3a3a3a",
  hubMid: "#191919",
  hubDark: "#0b0b0b",
  // Grey hub caps of the fuel and temperature gauges
  hubGreyLight: "#5a5a58",
  hubGreyMid: "#353534",
  hubGreyDark: "#222221",
  pin: "#2c2c2c",
  window: "#020202",
  windowLip: "#262626",
  drumDigit: "#e8e1cf",
  drumDivider: "#151515",
  tenthsBg: "#e8e1cf",
  tenthsDigit: "#121212",
  // Warning lamps: lit colours (clean, saturated lamp filters), and the nearly invisible unlit pictograms behind the smoked lens
  lampRed: "#ff1d0e",
  lampAmber: "#ffae00",
  lampGreen: "#2cf055",
  lampBlue: "#2a6bff",
  lampRedUnlit: "#130a08",
  lampAmberUnlit: "#13100a",
  lampGreenUnlit: "#09120c",
  lampBlueUnlit: "#090c15",
  // Light from the bulbs behind the face, only at night
  faceGlow: "rgba(120, 255, 170, 0)",
  font: FONT_STACK,
});

/**
 * Illuminated night look: the room is dark, the print is back-lit in a
 * green-tinted white (crisp, with only a faint glow, see lighting.js GLOW),
 * the needles glow orange-red, the red zone stays red and unlit areas of the
 * faces are nearly black.
 */
/** @type {Readonly<Palette>} */
export const NIGHT = Object.freeze({
  ...DAY,
  panel: "#000000",
  faceCentre: "#060706",
  faceEdge: "#020302",
  faceShade: "rgba(0, 0, 0, 0.8)",
  rimLight: "#0c0c0c",
  mark: "#ccfada",
  red: "#ff3a24",
  needle: "#ff6a1e",
  needleRoot: "#ffa868",
  needleDark: "#f2561a",
  hubLight: "#1c1c1c",
  hubMid: "#0c0c0c",
  hubDark: "#040404",
  hubGreyLight: "#202020",
  hubGreyMid: "#131313",
  hubGreyDark: "#0a0a0a",
  pin: "#111111",
  windowLip: "#101010",
  drumDigit: "#c7f6d5",
  tenthsBg: "#bbe7c8",
  tenthsDigit: "#050505",
  lampRedUnlit: "#090403",
  lampAmberUnlit: "#090703",
  lampGreenUnlit: "#030805",
  lampBlueUnlit: "#030509",
  faceGlow: "rgba(120, 255, 170, 0.05)",
});
