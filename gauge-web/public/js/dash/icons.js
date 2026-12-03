// @ts-check
import { svgEl } from "./svg.js";

/**
 * Dashboard pictograms in the conventional ISO style, each drawn in a
 * 100 x 100 box centred on the origin and painted in `currentColor`, so one
 * symbol serves the dark unlit print, the lit lamp and its glow.
 */

/** @typedef {(g: Element) => void} IconDraw */

const solid = { fill: "currentColor" };
/** @param {number} w */
const line = (w) => ({ fill: "none", stroke: "currentColor", "stroke-width": w, "stroke-linejoin": "round" });

/** Headlamp body: rounded front on the right, light leaving the flat side on the left. */
/** @param {Element} g */
function headlamp(g) {
  svgEl("path", { d: "M2,-30C34,-30 46,-15 46,0C46,15 34,30 2,30C-2,15 -2,-15 2,-30Z", ...solid }, g);
}

/** @param {Element} g @param {string} text @param {number} size */
function ringed(g, text, size) {
  svgEl("circle", { r: 26, ...line(6.5) }, g);
  // The rim of the drum: short arcs either side of the ring
  svgEl("path", { d: "M-31.7,-23A39,39 0 0 0 -31.7,23M31.7,-23A39,39 0 0 1 31.7,23", ...line(6), "stroke-linecap": "round" }, g);
  const t = svgEl("text", { y: size * 0.36, "font-size": size, "font-weight": 700, "text-anchor": "middle", "letter-spacing": "-0.04em", ...solid }, g);
  t.textContent = text;
}

/** Glow-plug coil: three loops (a prolate cycloid, loops on top) between straight leads. */
function coilPath() {
  const turns = 3, a = 3.4, b = 9, c = 19, y0 = 20;
  const span = a * turns * 2 * Math.PI;
  const pts = [];
  for (let i = 0; i <= 180; i++) {
    const t = (i / 180) * turns * 2 * Math.PI;
    pts.push(`${(a * t + b * Math.sin(t) - span / 2).toFixed(2)},${(y0 - c * (1 - Math.cos(t))).toFixed(2)}`);
  }
  return `M-46,${y0}L${pts.join("L")}L46,${y0}`;
}

/** @type {Record<string, IconDraw>} */
export const ICONS = {
  // Turn signal, pointing left (mirror for right)
  arrow(g) {
    svgEl("path", { d: "M-46,0L-6,-38V-15H44V15H-6V38Z", ...solid }, g);
  },
  highBeam(g) {
    headlamp(g);
    svgEl("path", { d: [-24, -12, 0, 12, 24].map((y) => `M-44,${y}H-8`).join(""), ...line(6.5) }, g);
  },
  lowBeam(g) {
    headlamp(g);
    svgEl("path", { d: [-24, -12, 0, 12, 24].map((y) => `M-7,${y}L-42,${y + 12}`).join(""), ...line(6) }, g);
  },
  // Front fog lamp: dipped rays crossed by a wavy line
  fog(g) {
    headlamp(g);
    svgEl("path", { d: [-20, 0, 20].map((y) => `M-7,${y}L-44,${y + 12}`).join(""), ...line(5.5) }, g);
    svgEl("path", { d: "M-24,-38C-14,-26 -34,-13 -24,0C-14,13 -34,26 -24,38", ...line(5) }, g);
  },
  parkingBrake(g) {
    ringed(g, "P", 36);
  },
  abs(g) {
    ringed(g, "ABS", 20);
  },
  // Oil can with a drop falling from the spout
  oil(g) {
    svgEl("path", { d: "M-24,-6H10L38,-21L42,-16L14,6V18H-24Z", ...solid }, g);
    svgEl("path", { d: "M-14,-6V-13H-4V-6M-18,-15H0", ...line(5) }, g);
    svgEl("path", { d: "M-24,-1L-42,-12V4L-24,12", ...line(5.5) }, g);
    svgEl("path", { d: "M41,-4C41,-4 35,6 35,10A6,6 0 0 0 47,10C47,6 41,-4 41,-4Z", ...solid }, g);
  },
  battery(g) {
    svgEl("rect", { x: -40, y: -19, width: 80, height: 46, rx: 3, ...line(6.5) }, g);
    svgEl("path", { d: "M-31,-30H-15V-19H-31ZM15,-30H31V-19H15Z", ...solid }, g);
    svgEl("path", { d: "M-28,4H-12M12,4H28M20,-4V12", ...line(6) }, g);
  },
  // Engine block outline: check engine
  engine(g) {
    svgEl("path", {
      d: "M-24,-14H12L20,-6H28V-16H37V19H28V9H20L12,22H-16L-24,14Z" + // block and fan side
        "M-24,1H-35M-35,-9V11" + // front stub
        "M-6,-14V-22M-16,-23H4", // filler cap
      ...line(5.5),
    }, g);
  },
  // Fuel pump with hose
  fuel(g) {
    svgEl("path", { d: "M-32,-38H6V38H-32ZM-25,-30H-1V-10H-25Z", "fill-rule": "evenodd", ...solid }, g);
    svgEl("rect", { x: -38, y: 36, width: 50, height: 8, ...solid }, g);
    svgEl("path", { d: "M6,-12H13Q20,-12 20,-5V18Q20,25 27,25Q34,25 34,18V-16L24,-28", ...line(5.5) }, g);
  },
  // Vehicle with skid marks: traction / stability control
  skid(g) {
    // Car seen from behind, high in the box, so the two skid marks below it can be large enough to read
    svgEl("path", {
      d: "M-32,-14L-26,-31Q-24,-37 -17,-37H17Q24,-37 26,-31L32,-14H36V4H-36V-14Z M-18,-30H18L22,-17H-22Z",
      "fill-rule": "evenodd", ...solid,
    }, g);
    svgEl("path", { d: "M-32,4H-19V12H-32ZM19,4H32V12H19Z", ...solid }, g);
    svgEl("path", { d: "M-24,19C-36,27 -12,35 -24,46M24,19C12,27 36,35 24,46", ...line(6.5), "stroke-linecap": "round" }, g);
  },
  glow(g) {
    svgEl("path", { d: coilPath(), ...line(5.5), "stroke-linecap": "round" }, g);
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
