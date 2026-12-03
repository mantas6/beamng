// @ts-check
/**
 * All dashboard colours, applied as CSS custom properties on the stage. The
 * SVG only references the variables, so illumination modes can swap a whole
 * palette without touching geometry.
 */

/** @typedef {Record<string, string>} Palette */

/** Unlit daytime look: matte black faces, warm off-white print, orange needles. */
/** @type {Readonly<Palette>} */
export const DAY = Object.freeze({
  panel: "#050505",
  faceCentre: "#141414",
  faceEdge: "#0a0a0a",
  faceShade: "rgba(0, 0, 0, 0.75)",
  faceSheen: "rgba(255, 255, 255, 0.05)",
  rimDark: "#000000",
  rimLight: "#2a2a2a",
  mark: "#eee6d2",
  red: "#e5321f",
  needle: "#ff7a1c",
  needleLight: "#ffb25a",
  needleDark: "#c9520e",
  needleShadow: "#000000", // opaque; the shadow groups carry the opacity
  hubLight: "#4b4b4b",
  hubMid: "#1b1b1b",
  hubDark: "#050505",
  pin: "#2c2c2c",
  window: "#020202",
  windowLip: "#262626",
  drumDigit: "#e8e1cf",
  drumDivider: "#151515",
  tenthsBg: "#e8e1cf",
  tenthsDigit: "#121212",
  lampGreenOff: "#14261a",
  lampGreenOn: "#47e57a",
  lampGlow: "rgba(71, 229, 122, 0.35)",
  font: '"Helvetica Neue", Helvetica, Arial, sans-serif',
});

/** @param {string} key */
const cssName = (key) => "--" + key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());

/**
 * @param {{ style: { setProperty(name: string, value: string): void } }} el
 * @param {Palette} palette
 */
export function applyPalette(el, palette) {
  for (const [key, value] of Object.entries(palette)) el.style.setProperty(cssName(key), value);
}
