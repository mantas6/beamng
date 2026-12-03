// @ts-check
/**
 * Seven-segment LCD maths, no DOM: which segments a character lights, the
 * segment outlines of a slanted digit cell, and laying a string out over a
 * row of cells (a "." lights the decimal point of the cell before it).
 * Coordinates are in the units of the cell size given; y grows downwards.
 */

/**
 * Segments lit per character: a top, b upper right, c lower right, d bottom,
 * e lower left, f upper left, g middle.
 * @type {Readonly<Record<string, string>>}
 */
export const SEGMENTS = Object.freeze({
  "0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg", "5": "acdfg", "6": "acdefg", "7": "abc", "8": "abcdefg",
  "9": "abcdfg", "-": "g", " ": "", A: "abcefg", C: "adef", E: "adefg", F: "aefg", H: "bcefg", L: "def", P: "abefg", r: "eg",
});

export const SEGMENT_NAMES = Object.freeze(["a", "b", "c", "d", "e", "f", "g"]);

/** Lit segment names of a character; unknown characters light none. @param {string} ch */
export const segmentsOf = (ch) => SEGMENTS[ch] ?? "";

/**
 * @typedef {object} CellShape
 * @property {number} w        cell width
 * @property {number} h        cell height
 * @property {number} t        segment thickness
 * @property {number} [gap]    gap between neighbouring segments (default t / 8)
 * @property {number} [slant]  x shift per unit of height, leaning right towards the top (default 0)
 */

/** @param {number} x */
const f = (x) => Number(x.toFixed(2));

/**
 * Outline of every segment of a cell at the origin (top left), as closed
 * polygons: hexagonal bars with pointed ends, slanted.
 * @param {CellShape} shape
 * @returns {Record<string, [number, number][]>}
 */
export function segmentPolygons({ w, h, t, gap = t / 8, slant = 0 }) {
  const k = t / 2;
  /** Horizontal bar from x0 to x1 at height y. @param {number} x0 @param {number} x1 @param {number} y @returns {[number, number][]} */
  const hBar = (x0, x1, y) => [[x0, y], [x0 + k, y - k], [x1 - k, y - k], [x1, y], [x1 - k, y + k], [x0 + k, y + k]];
  /** Vertical bar from y0 to y1 at x. @param {number} x @param {number} y0 @param {number} y1 @returns {[number, number][]} */
  const vBar = (x, y0, y1) => [[x, y0], [x + k, y0 + k], [x + k, y1 - k], [x, y1], [x - k, y1 - k], [x - k, y0 + k]];
  const l = k, r = w - k, top = k, mid = h / 2, bot = h - k;
  /** @type {Record<string, [number, number][]>} */
  const raw = {
    a: hBar(l + gap, r - gap, top),
    b: vBar(r, top + gap, mid - gap),
    c: vBar(r, mid + gap, bot - gap),
    d: hBar(l + gap, r - gap, bot),
    e: vBar(l, mid + gap, bot - gap),
    f: vBar(l, top + gap, mid - gap),
    g: hBar(l + gap, r - gap, mid),
  };
  /** @type {Record<string, [number, number][]>} */
  const out = {};
  for (const [name, pts] of Object.entries(raw)) out[name] = pts.map(([x, y]) => [x + (h - y) * slant, y]);
  return out;
}

/** SVG path data of polygons shifted by (dx, dy). @param {[number, number][][]} polys @param {number} dx @param {number} dy */
export function polygonsPath(polys, dx, dy) {
  return polys.map((p) => "M" + p.map(([x, y]) => `${f(x + dx)},${f(y + dy)}`).join("L") + "Z").join("");
}

/** A small square dot (decimal point, colon) with its top left corner at (x, y). @param {number} x @param {number} y @param {number} s @returns {[number, number][]} */
export const dot = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];

/**
 * @typedef {object} CellText
 * @property {string} ch      character shown in the cell (" " blank)
 * @property {boolean} point  decimal point after the cell lit
 */

/**
 * Lay a string out right-aligned over `cells` cells; a "." lights the
 * decimal point of the cell before it. Too long a string keeps its rightmost
 * characters, like a counter that has run over.
 * @param {string} text @param {number} cells
 * @returns {CellText[]}
 */
export function layoutText(text, cells) {
  /** @type {CellText[]} */
  const out = [];
  for (const ch of text) {
    if (ch === "." && out.length) out[out.length - 1].point = true;
    else if (ch !== ".") out.push({ ch, point: false });
  }
  const shown = out.slice(-cells);
  while (shown.length < cells) shown.unshift({ ch: " ", point: false });
  return shown;
}

/**
 * @typedef {object} FieldShape
 * A row of digit cells.
 * @property {number} x        left edge of the first cell
 * @property {number} y        top edge
 * @property {number} cells
 * @property {number} pitch    distance between cell left edges
 * @property {CellShape} cell
 * @property {number[]} [points]  cells (index) with a decimal point after them
 * @property {number} [colonAfter] cell (index) followed by a colon
 */

/**
 * Path data of a field: every segment (for the faint unlit "ghost"
 * segments) or only the lit ones for `text`. A colon, if the field has one,
 * is lit whenever `text` is not blank.
 * @param {FieldShape} field @param {string|null} text  null: every segment
 */
export function fieldPath(field, text) {
  const polys = segmentPolygons(field.cell);
  const { t, h, slant = 0 } = field.cell;
  const cells = text === null ? null : layoutText(text, field.cells);
  const lit = text !== null && text.trim() !== "";
  /** @type {[number, number][][]} */
  const out = [];
  for (let i = 0; i < field.cells; i++) {
    const x0 = field.x + i * field.pitch;
    const names = cells === null ? SEGMENT_NAMES.join("") : segmentsOf(cells[i].ch);
    for (const n of names) out.push(polys[n].map(([x, y]) => [x + x0, y + field.y]));
    // Decimal point just right of the cell's bottom right corner (the slant makes it lean a little less there)
    if (field.points?.includes(i) && (cells === null || cells[i].point)) {
      out.push(dot(x0 + field.cell.w + (field.pitch - field.cell.w - t) / 2 + t * slant, field.y + h - t, t));
    }
    if (field.colonAfter === i && (cells === null || lit)) {
      const cx = x0 + field.cell.w + (field.pitch - field.cell.w) / 2 - t / 2;
      out.push(dot(cx + h * 0.68 * slant, field.y + h * 0.3 - t / 2, t), dot(cx + h * 0.3 * slant, field.y + h * 0.7 - t / 2, t));
    }
  }
  return polygonsPath(out, 0, 0);
}
