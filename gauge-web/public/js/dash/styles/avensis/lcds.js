// @ts-check
import { bakeGlow } from "../../bake.js";
import { createLcdField } from "../../lcd-panel.js";
import { r3, svgEl } from "../../svg.js";
import { LCD_BOXES } from "./faces.js";
import { LIT, LIT_NIGHT } from "./palette.js";
import { formatAmbient, formatOdometer, formatTrip } from "./readouts.js";

/**
 * The Avensis's LCD panels, drawn into a dial face under its needle: in the
 * speedometer the outside temperature and the odometer or trip A, in the
 * tachometer the clock. Back-lit amber with dark segments and faint unlit
 * segments; their colours follow the lighting (dark without power). Pure
 * formatting is in readouts.js.
 */

/** @typedef {import("../../dial.js").Dial} Dial */
/** @typedef {import("./readouts.js").Readout} Readout */

/**
 * Panel details in face radii: the halo's margin round the window, the
 * bezel, the window's corner radius, the inset of the printed labels.
 */
const PANEL = Object.freeze({ halo: 0.056, bezel: 0.0102, radius: 0.0077, inset: 0.03 });
/** Gaussian blurs of the lit panels' halo, in face radii. */
const HALO_BLUR = Object.freeze([0.0102, 0.028]);

/**
 * Shared gradient of the back-lit panels.
 * @param {Element} defs
 */
export function createLcdDefs(defs) {
  const g = svgEl("linearGradient", { id: "av-lcd", x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  for (const [offset, color] of [[0, "var(--lcd-bg-edge)"], [0.35, "var(--lcd-bg)"], [0.7, "var(--lcd-bg)"], [1, "var(--lcd-bg-edge)"]]) {
    svgEl("stop", { offset, style: `stop-color: ${color}` }, g);
  }
}

/**
 * The panel's bezel and lit window, and its halo images, plain and
 * headlamps-on (baked later). Returns
 * the window's box in the dial's units and the group to draw into.
 * @param {Dial} dial @param {{ x: number, y: number, w: number, h: number }} frac  LCD_BOXES entry
 * @param {string} cls
 */
function panel(dial, frac, cls) {
  const R = dial.place.r;
  const box = { x: frac.x * R, y: frac.y * R, w: frac.w * R, h: frac.h * R };
  const layer = /** @type {Element} */ (dial.element.querySelector(":scope > .needle-layer"));
  const g = svgEl("g", { class: `lcd ${cls}` }, dial.element);
  dial.element.insertBefore(g, layer);
  const m = PANEL.halo * R, bezel = PANEL.bezel * R, rx = PANEL.radius * R;
  const at = { x: r3(box.x - m), y: r3(box.y - m), width: r3(box.w + 2 * m), height: r3(box.h + 2 * m), preserveAspectRatio: "none" };
  const halo = svgEl("image", { class: "lcd-halo", ...at }, g);
  const haloNight = svgEl("image", { class: "lcd-halo lcd-halo-night", ...at }, g);
  svgEl("rect", { class: "lcd-bezel", x: r3(box.x - bezel), y: r3(box.y - bezel), width: r3(box.w + 2 * bezel), height: r3(box.h + 2 * bezel), rx: r3(2 * rx) }, g);
  svgEl("rect", { x: r3(box.x), y: r3(box.y), width: r3(box.w), height: r3(box.h), rx: r3(rx), fill: "url(#av-lcd)" }, g);
  return { g, box, halo, haloNight, margin: m, R };
}

/** @param {Element} parent @param {string} text @param {number} x @param {number} y @param {number} size @param {string} [anchor] */
function label(parent, text, x, y, size, anchor = "start") {
  const t = svgEl("text", { class: "lcd-text", x: r3(x), y: r3(y), "font-size": r3(size), "text-anchor": anchor }, parent);
  t.textContent = text;
  return t;
}

/**
 * The speedometer LCD of one variant: OUTSIDE temperature on top, ODO or TRIP A below.
 * @param {Dial} speedo
 */
export function createSpeedoLcd(speedo) {
  const { g, box, halo, haloNight, margin, R } = panel(speedo, LCD_BOXES.speedo, "lcd-speedo");
  const { x, y, w, h } = box;
  const inset = PANEL.inset * R;
  // Top line: "OUT / SIDE" stacked at the left, the temperature and deg C at the right
  label(g, "OUT", x + inset, y + h * 0.15, h * 0.1);
  label(g, "SIDE", x + inset, y + h * 0.27, h * 0.1);
  const small = { w: h * 0.15, h: h * 0.26, t: h * 0.033, slant: 0.08 };
  const pitch1 = small.w + h * 0.06;
  const ambient = createLcdField(g, { x: x + w - h * 0.27 - 3 * pitch1, y: y + h * 0.06, cells: 3, pitch: pitch1, cell: small });
  svgEl("circle", { class: "lcd-degree", cx: r3(x + w - h * 0.215), cy: r3(y + h * 0.1), r: r3(h * 0.025), "stroke-width": r3(h * 0.016) }, g);
  label(g, "C", x + w - h * 0.19, y + h * 0.25, h * 0.17);
  // Bottom line: the readout label above six large digits
  const which = label(g, "ODO", x + inset, y + h * 0.47, h * 0.11);
  const big = { w: h * 0.2, h: h * 0.36, t: h * 0.04, slant: 0.08 };
  const pitch2 = big.w + h * 0.075;
  const left = x + (w - (5 * pitch2 + big.w)) / 2;
  const distance = createLcdField(g, { x: left, y: y + h * 0.54, cells: 6, pitch: pitch2, cell: big, points: [4] });
  return { g, box, halo, haloNight, margin, R, ambient, distance, which };
}

/**
 * The tachometer LCD of one variant: the clock.
 * @param {Dial} tach
 */
export function createTachLcd(tach) {
  const { g, box, halo, haloNight, margin, R } = panel(tach, LCD_BOXES.tach, "lcd-tach");
  const cell = { w: box.h * 0.36, h: box.h * 0.62, t: box.h * 0.075, slant: 0.08 };
  const pitch = cell.w + box.h * 0.17;
  const width = 3 * pitch + cell.w;
  const clock = createLcdField(g, { x: box.x + (box.w - width) / 2, y: box.y + box.h * 0.19, cells: 4, pitch, cell, colonAfter: 1 });
  return { g, box, halo, haloNight, margin, R, clock };
}

/**
 * Bake the halo of lit panels once (one bitmap per panel size and tint: the
 * plain back-light and the headlamps-on one) and show them on every copy.
 * @param {{ box: { w: number, h: number }, halo: Element, haloNight: Element, margin: number, R: number }[]} panels
 */
export async function bakeHalos(panels) {
  /** @type {Map<string, Promise<string>>} */
  const baked = new Map();
  for (const p of panels) {
    for (const [img, colour] of /** @type {const} */ ([[p.halo, LIT.lcdBg], [p.haloNight, LIT_NIGHT.lcdBg]])) {
      const key = `${p.box.w}x${p.box.h}${colour}`;
      if (!baked.has(key)) {
        const m = p.margin;
        const markup = `<rect x="0" y="0" width="${r3(p.box.w)}" height="${r3(p.box.h)}" rx="${r3(PANEL.radius * p.R)}" fill="${colour}"/>`;
        const blur = HALO_BLUR.map((b) => b * p.R);
        baked.set(key, bakeGlow({ x: -m, y: -m, w: p.box.w + 2 * m, h: p.box.h + 2 * m }, markup, { scale: 0.6, blur }));
      }
      img.setAttribute("href", await /** @type {Promise<string>} */ (baked.get(key)));
    }
  }
}

/**
 * Keeps the LCDs of every variant showing the current values; touches the
 * DOM only when a shown value changes.
 * @param {ReturnType<typeof createSpeedoLcd>[]} speedos
 * @param {ReturnType<typeof createTachLcd>[]} tachs
 */
export function createLcdReadouts(speedos, tachs) {
  /** @type {Readout} */
  let readout = "odo";
  /** @type {string|null} */
  let distanceText = null;
  let lastKey = NaN;
  return {
    get readout() {
      return readout;
    },
    /** @param {Readout} r */
    setReadout(r) {
      if (r === readout) return;
      readout = r;
      lastKey = NaN;
      for (const s of speedos) s.which.textContent = r === "odo" ? "ODO" : "TRIP A";
    },
    /** @param {number|null|undefined} celsius */
    setAmbient(celsius) {
      const text = formatAmbient(celsius);
      for (const s of speedos) s.ambient.set(text);
    },
    /** Total and trip in km; formats only when the shown whole km or tenth changes. @param {number} total @param {number} trip */
    setDistance(total, trip) {
      const key = readout === "odo" ? Math.floor(total) : Math.floor(trip * 10 + 1e-6);
      if (key === lastKey) return;
      lastKey = key;
      distanceText = readout === "odo" ? formatOdometer(total) : formatTrip(trip);
      for (const s of speedos) s.distance.set(distanceText);
    },
    /** @param {string} digits  formatClock() */
    setClock(digits) {
      for (const t of tachs) t.clock.set(digits);
    },
  };
}
