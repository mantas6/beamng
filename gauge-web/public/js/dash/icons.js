// @ts-check
import { svgEl } from "./svg.js";

/**
 * Dashboard pictograms in the conventional ISO style, each drawn in a
 * 100 x 100 box centred on the origin and painted in `currentColor`, so one
 * symbol serves the dark unlit print, the lit lamp and its glow. The lamp
 * pictograms share one heavy stroke weight (LAMP_STROKE); the pictograms
 * printed on the gauge faces (fuel, temp) keep their finer lines.
 */

/** @typedef {(g: Element) => void} IconDraw */

const solid = { fill: "currentColor" };
/** @param {number} w */
const line = (w) => ({ fill: "none", stroke: "currentColor", "stroke-width": w, "stroke-linejoin": "round" });

/**
 * Stroke weight of the lamp pictograms, in box units: heavy and the same in
 * every lamp, as on lit telltales, where the light comes through a few broad,
 * even cut-outs. Joins and ends are square unless the shape is round.
 */
const LAMP_STROKE = 8.5;
/** Lamp line work, scaled by `k` when drawn inside a group scaled by `k`, so it keeps the common weight. */
const bold = (k = 1) => ({ fill: "none", stroke: "currentColor", "stroke-width": LAMP_STROKE / k, "stroke-linejoin": "miter" });
const boldRound = (k = 1) => ({ ...bold(k), "stroke-linejoin": "round", "stroke-linecap": "round" });

/** Headlamp body: rounded front on the right, light leaving the flat side on the left. */
/** @param {Element} g */
function headlamp(g) {
  svgEl("path", { d: "M2,-31C35,-31 46,-16 46,0C46,16 35,31 2,31C-2,16 -2,-16 2,-31Z", ...solid }, g);
}

/**
 * Oil can seen from the side, the angular ISO pictogram in outline: a low box with a flat bottom
 * and an upright back, its front slanting up and out into a long straight spout whose tip turns
 * down, the top dipping in a shallow V into the spout, a T-shaped cap on top, a tilted loop handle
 * at the back and a drop falling clear of the tip. Straight strokes, mitred corners. Scaled by `k`
 * and moved down by `dy`; its strokes keep the common lamp weight at any scale.
 * @param {Element} g @param {number} [k] @param {number} [dy]
 */
function oilCan(g, k = 1, dy = 0) {
  const can = k === 1 && dy === 0 ? g : svgEl("g", { transform: `translate(0 ${dy}) scale(${k})` }, g);
  // Back, bottom, front and spout in one run, from the handle down and round to the turned-down tip
  svgEl("path", { d: "M-24,-14V19H16L34,-7.2L42,-11L44.5,-5", ...bold(k) }, can);
  // Top: level from the back, then the shallow V into the spout
  svgEl("path", { d: "M-24,-5H7L16,1.5L34,-7.2", ...bold(k) }, can);
  // Handle loop, tilted, off the top of the back
  svgEl("path", { d: "M-24,-14L-45,-19.5L-47.5,-4.5L-24,1", ...bold(k) }, can);
  // Cap: a T on top, left of centre
  svgEl("path", { d: "M-2,-5V-16M-7.5,-16H3.5", ...bold(k) }, can);
  svgEl("path", { d: "M46.5,5C46.5,5 41.5,12 41.5,15A5,5 0 0 0 51.5,15C51.5,12 46.5,5 46.5,5Z", ...solid }, can);
}

/** Ring and drum rim shared by the ABS and brake lamps: a circle with short arcs either side. @param {Element} g */
function drum(g) {
  svgEl("circle", { r: 26, ...bold() }, g);
  svgEl("path", { d: "M-32.8,-23.8A40.5,40.5 0 0 0 -32.8,23.8M32.8,-23.8A40.5,40.5 0 0 1 32.8,23.8", ...boldRound() }, g);
}

/**
 * Car seen from behind with two skid marks under it, the traction control pictogram: the car high
 * in the box, so the marks below it can be large enough to read. Scaled by `k` and moved down by
 * `dy`; its strokes keep the common lamp weight at any scale.
 * @param {Element} g @param {number} [k] @param {number} [dy]
 */
function skidCar(g, k = 1, dy = 0) {
  const car = k === 1 && dy === 0 ? g : svgEl("g", { transform: `translate(0 ${dy}) scale(${k})` }, g);
  svgEl("path", {
    d: "M-32,-18L-26,-35Q-24,-41 -17,-41H17Q24,-41 26,-35L32,-18H36V0H-36V-18Z M-18,-34H18L22,-21H-22Z",
    "fill-rule": "evenodd", ...solid,
  }, car);
  svgEl("path", { d: "M-32,0H-19V8H-32ZM19,0H32V8H19Z", ...solid }, car);
  svgEl("path", { d: "M-25,17C-37,25 -13,33 -25,43M25,17C13,25 37,33 25,43", ...boldRound(k) }, car);
}

/** Tread of the tyre pressure lamp: a solid band with notches cut into its lower edge, x from -w to w. */
function treadBand(w = 33, top = 21, bottom = 38, notch = 5, notches = 4) {
  const tooth = (2 * w - notches * notch) / (notches + 1);
  let d = `M${-w},${top}H${w}V${bottom}`;
  for (let i = notches; i >= 1; i--) {
    const right = -w + i * tooth + (i - 1) * notch + notch;
    d += `H${right}V${bottom - notch}H${right - notch}V${bottom}`;
  }
  return `${d}H${-w}Z`;
}

/**
 * Bold lettering for the lettered lamps, thickened by a thin outline in its own colour so the
 * letters carry the weight of the pictograms' strokes.
 * @param {Element} g @param {string} text @param {number} size @param {string} spacing
 */
function legend(g, text, size, spacing) {
  const t = svgEl("text", {
    y: size * 0.36, "font-size": size, "font-weight": 700, "text-anchor": "middle", "letter-spacing": spacing,
    ...solid, stroke: "currentColor", "stroke-width": size / 20, "stroke-linejoin": "round",
  }, g);
  t.textContent = text;
}

/** @type {Record<string, IconDraw>} */
export const ICONS = {
  // Turn signal, pointing left (mirror for right)
  arrow(g) {
    svgEl("path", { d: "M-46,0L-6,-39V-16H44V16H-6V39Z", ...solid }, g);
  },
  highBeam(g) {
    headlamp(g);
    svgEl("path", { d: [-22.5, -7.5, 7.5, 22.5].map((y) => `M-45,${y}H-9`).join(""), ...bold() }, g);
  },
  lowBeam(g) {
    headlamp(g);
    svgEl("path", { d: [-22.5, -7.5, 7.5, 22.5].map((y) => `M-8,${y - 4}L-44,${y + 8}`).join(""), ...bold() }, g);
  },
  // Front fog lamp: dipped rays crossed by a wavy line
  fog(g) {
    headlamp(g);
    svgEl("path", { d: [-19, 0, 19].map((y) => `M-8,${y - 4}L-45,${y + 8}`).join(""), ...bold() }, g);
    svgEl("path", { d: "M-25,-40C-15,-27 -35,-13 -25,0C-15,13 -35,27 -25,40", ...boldRound() }, g);
  },
  abs(g) {
    drum(g);
    legend(g, "ABS", 18, "-0.02em");
  },
  // Cruise control: the lettered legend of 1990s Toyota clusters, in the lettering of the ABS lamp
  cruise(g) {
    legend(g, "CRUISE", 29, "-0.01em");
  },
  // Oil pressure: the oil can on its own
  oil(g) {
    oilCan(g);
  },
  // Engine oil level: the same can, smaller and higher, above a wavy level line
  oilLevel(g) {
    oilCan(g, 0.8, -14);
    svgEl("path", { d: "M-40,25q10,-10 20,0t20,0t20,0t20,0", ...boldRound() }, g);
  },
  battery(g) {
    svgEl("rect", { x: -40, y: -18, width: 80, height: 44, ...bold() }, g);
    svgEl("path", { d: "M-33,-30H-15V-20H-33ZM15,-30H33V-20H15Z", ...solid }, g);
    svgEl("path", { d: "M-29,5H-11M11,5H29M20,-4V14", ...bold() }, g);
  },
  // Engine block outline: check engine
  engine(g) {
    svgEl("path", {
      d: "M-25,-10H10L17,-3H27V-13H40V21H27V11H19L10,23H-17L-25,15Z" + // block and fan side
        "M-25,3H-38M-38,-8V14" + // front stub
        "M-8,-10V-20M-19,-23H3", // filler cap
      ...bold(),
    }, g);
  },
  // Fuel pump with hose, as printed on the fuel gauge
  fuel(g) {
    svgEl("path", { d: "M-32,-38H6V38H-32ZM-25,-30H-1V-10H-25Z", "fill-rule": "evenodd", ...solid }, g);
    svgEl("rect", { x: -38, y: 36, width: 50, height: 8, ...solid }, g);
    svgEl("path", { d: "M6,-12H13Q20,-12 20,-5V18Q20,25 27,25Q34,25 34,18V-16L24,-28", ...line(5.5) }, g);
  },
  // The same pump in the lamp weight: the low fuel lamp
  fuelLamp(g) {
    svgEl("path", { d: "M-31,-40H7V33H-31ZM-23,-31H-1V-11H-23Z", "fill-rule": "evenodd", ...solid }, g);
    svgEl("rect", { x: -37, y: 31, width: 50, height: 9, ...solid }, g);
    svgEl("path", { d: "M7,-13H14Q21,-13 21,-6V14Q21,21 28,21Q35,21 35,14V-17L25,-28", ...bold() }, g);
  },
  // Brake system warning: an exclamation mark in the ringed drum
  brake(g) {
    drum(g);
    svgEl("path", { d: "M-5.5,-18.5H5.5L3.8,5H-3.8Z", ...solid }, g);
    svgEl("circle", { cy: 12.8, r: 5.3, ...solid }, g);
  },
  // Vehicle with skid marks: traction / stability control
  skid(g) {
    skidCar(g);
  },
  // Stability control switched off or failed: the same car and marks, smaller, over the word OFF
  skidOff(g) {
    skidCar(g, 0.72, -13);
    legend(svgEl("g", { transform: "translate(0 34)" }, g), "OFF", 24, "0.02em");
  },
  // Door open: the car seen from above, nose up, with both front doors swung open
  door(g) {
    svgEl("rect", { x: -17, y: -43, width: 34, height: 86, rx: 11, ...bold(), "stroke-linejoin": "round" }, g);
    svgEl("path", { d: "M-17,-15H17M-17,23H17", ...bold() }, g);
    svgEl("path", { d: "M-17,-11L-42,7M17,-11L42,7", ...bold() }, g);
  },
  // Low tyre pressure: a tyre in section, open at the rim, with its tread at the bottom and an exclamation mark inside
  tyre(g) {
    svgEl("path", { d: "M-24,-37C-27,-26 -40,-14 -40,3C-40,16 -33,23 -22,23H22C33,23 40,16 40,3C40,-14 27,-26 24,-37", ...boldRound() }, g);
    svgEl("path", { d: treadBand(), ...solid }, g);
    svgEl("path", { d: "M-5.5,-28H5.5L3.8,-2H-3.8Z", ...solid }, g);
    svgEl("circle", { cy: 8, r: 5.3, ...solid }, g);
  },
  // Four-wheel drive engaged and low range: lettered legends in the lettering of the CRUISE lamp
  fourWd(g) {
    legend(g, "4WD", 36, "-0.02em");
  },
  lowRange(g) {
    legend(g, "LOW", 36, "-0.02em");
  },
  // Coolant temperature: thermometer standing in waves
  temp(g) {
    svgEl("rect", { x: -4.5, y: -42, width: 9, height: 52, rx: 4.5, ...solid }, g);
    svgEl("circle", { cy: 14, r: 10, ...solid }, g);
    svgEl("path", { d: "M5,-34H18M5,-22H14M5,-10H18", ...line(5) }, g);
    svgEl("path", { d: "M-42,32q10.5,-8 21,0t21,0t21,0t21,0M-42,44q10.5,-8 21,0t21,0t21,0t21,0", ...line(4.5) }, g);
  },
};

/**
 * Add every pictogram to `defs` as `<symbol id="gw-icon-<name>">`.
 * @param {Element} defs
 */
export function createIconDefs(defs) {
  for (const [name, draw] of Object.entries(ICONS)) {
    draw(svgEl("symbol", { id: `gw-icon-${name}`, viewBox: "-50 -50 100 100", overflow: "visible" }, defs));
  }
}

/**
 * Place a pictogram centred at (x, y), `size` units wide.
 * @param {Element} parent @param {string} name @param {number} x @param {number} y @param {number} size
 * @param {Record<string, string|number>} [attrs]
 */
export function useIcon(parent, name, x, y, size, attrs = {}) {
  return svgEl("use", { href: `#gw-icon-${name}`, x: x - size / 2, y: y - size / 2, width: size, height: size, ...attrs }, parent);
}
