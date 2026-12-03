// @ts-check
/**
 * Palettes: a style's colours as CSS custom properties. The SVG only
 * references the variables, so a lighting model can blend or swap whole
 * palettes without touching geometry. The palettes themselves belong to the
 * styles (e.g. styles/carina/palette.js).
 */

/** @typedef {Record<string, string>} Palette */

/**
 * Helvetica Neue on the Mac; metric-compatible clones elsewhere. Dial
 * numerals are laid out for these metrics (geometry.js DIGIT_WIDTH).
 */
export const FONT_STACK = '"Helvetica Neue", Helvetica, Arial, "Nimbus Sans", "Nimbus Sans L", "Liberation Sans", Arimo, "TeX Gyre Heros", sans-serif';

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

/** CSS custom property name for a palette key: `faceCentre` -> `--face-centre`. @param {string} key */
export const cssName = (key) => "--" + key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
