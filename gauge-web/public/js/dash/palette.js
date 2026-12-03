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
  // Warning lamps: lit colours, and the nearly invisible unlit pictograms behind the smoked lens
  lampRed: "#ff2e1f",
  lampAmber: "#ffa31a",
  lampGreen: "#3ee27c",
  lampBlue: "#3f86ff",
  lampRedUnlit: "#130a08",
  lampAmberUnlit: "#13100a",
  lampGreenUnlit: "#09120c",
  lampBlueUnlit: "#090c15",
  // Back-lighting halos, only visible at night
  markHalo: "rgba(170, 255, 200, 0)",
  needleHalo: "rgba(255, 90, 30, 0)",
  faceGlow: "rgba(120, 255, 170, 0)",
  font: '"Helvetica Neue", Helvetica, Arial, sans-serif',
});

/**
 * Illuminated night look: the room is dark, the print is back-lit with a soft
 * green-white glow, the needles glow orange-red, the red zone stays red and
 * unlit areas of the faces are nearly black.
 */
/** @type {Readonly<Palette>} */
export const NIGHT = Object.freeze({
  ...DAY,
  panel: "#000000",
  faceCentre: "#060706",
  faceEdge: "#020302",
  faceShade: "rgba(0, 0, 0, 0.8)",
  faceSheen: "rgba(255, 255, 255, 0)",
  rimLight: "#0c0c0c",
  mark: "#dcfbe6",
  red: "#ff3a24",
  needle: "#ff6a1e",
  needleLight: "#ffa060",
  needleDark: "#e0480e",
  hubLight: "#262626",
  hubMid: "#0e0e0e",
  hubDark: "#020202",
  pin: "#111111",
  windowLip: "#101010",
  drumDigit: "#d6f7e1",
  tenthsBg: "#c9e8d3",
  tenthsDigit: "#050505",
  lampGreenOff: "#0a150d",
  lampRedUnlit: "#090403",
  lampAmberUnlit: "#090703",
  lampGreenUnlit: "#030805",
  lampBlueUnlit: "#030509",
  markHalo: "rgba(150, 255, 190, 0.1)",
  needleHalo: "rgba(255, 80, 25, 0.3)",
  faceGlow: "rgba(120, 255, 170, 0.045)",
});

/** @param {string} c @returns {[number, number, number, number]|null} r, g, b, alpha */
export function parseColor(c) {
  const s = c.trim().toLowerCase();
  if (s === "transparent") return [0, 0, 0, 0];
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (m) {
    const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join("") : m[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1);
  }
  m = /^rgba?\(([^)]*)\)$/.exec(s);
  if (m) {
    const p = m[1].split(",").map(Number);
    if (p.length >= 3 && p.every(Number.isFinite)) return [p[0], p[1], p[2], p[3] ?? 1];
  }
  return null;
}

/**
 * Blend two palettes, `t` = 0 gives `a`, 1 gives `b`. Colours are mixed per
 * channel; anything that is not a colour (the font) switches at the halfway point.
 * @param {Palette} a @param {Palette} b @param {number} t
 * @returns {Palette}
 */
export function mixPalette(a, b, t) {
  /** @type {Palette} */
  const out = {};
  for (const key of Object.keys(a)) {
    const ca = parseColor(a[key]), cb = parseColor(b[key] ?? a[key]);
    if (!ca || !cb) {
      out[key] = t < 0.5 ? a[key] : b[key] ?? a[key];
      continue;
    }
    const [r, g, bl, al] = ca.map((x, i) => x + (cb[i] - x) * t);
    out[key] = `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(bl)}, ${Number(al.toFixed(3))})`;
  }
  return out;
}

/** @param {string} key */
const cssName = (key) => "--" + key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());

/**
 * @param {{ style: { setProperty(name: string, value: string): void } }} el
 * @param {Palette} palette
 */
export function applyPalette(el, palette) {
  for (const [key, value] of Object.entries(palette)) el.style.setProperty(cssName(key), value);
}
