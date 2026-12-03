// @ts-check
import { endStopAngle, needleAngle, needlePath, restAngle } from "./geometry.js";
import { bakeGlow } from "./bake.js";
import { svgEl } from "./svg.js";

/**
 * @typedef {object} Needle
 * @property {(angle: number) => void} setAngle   degrees, clockwise from 12 o'clock
 * @property {(value: number) => void} setValue   scale value, clamped at the stops
 * @property {() => void} rest                    onto the stop pin
 * @property {(value: number) => number} angleFor value -> angle mapping used by setValue
 * @property {number} restAngle
 * @property {number} maxAngle                    the end stop (below restAngle on an anticlockwise scale)
 * @property {() => number} angle                 last angle set
 * @property {(colour: string, blur?: number[]) => Promise<void>} bakeGlow
 *   pre-compose the night glow around the needle (Gaussian blurs in user units, merged;
 *   default R * 0.007 and R * 0.021, the bitmap leaves R * 0.049 round the needle)
 */

/** Smallest angle change written to the DOM, deg (about 0.1 stage units at the tip). */
const MIN_STEP = 0.02;

/** Fixed light direction: the shadow falls down and slightly right. */
const SHADOWS = [
  { dx: 3, dy: 6, widen: 2, opacity: 0.45 },
  { dx: 7, dy: 13, widen: 6, opacity: 0.18 },
];

/**
 * Draw a needle (with a faked soft shadow) pivoting at the origin of `parent`.
 * Only the rotate transforms change afterwards, no filters are involved.
 * @param {Element} parent
 * @param {import("./geometry.js").Scale} scale
 * @param {import("./geometry.js").NeedleShape} shape
 * @param {number} R  dial face radius
 * @returns {Needle}
 */
export function createNeedle(parent, scale, shape, R) {
  const d = needlePath(shape, R);
  /** @type {Element[]} */
  const rotors = [];
  const k = Math.min(1, R / 300); // shorter shadows on the small gauges
  for (const s of shape.shadow === false ? [] : SHADOWS) {
    const offset = svgEl("g", { class: "needle-shadow", transform: `translate(${s.dx * k} ${s.dy * k})`, opacity: s.opacity }, parent);
    const rot = svgEl("g", {}, offset);
    svgEl("path", { d, "stroke-width": s.widen * k }, rot);
    rotors.push(rot);
  }
  const rot = svgEl("g", { class: "needle" }, parent);
  // Lit translucent plastic at night: a pre-composed glow that turns with the needle (a bitmap, no filter)
  const L = shape.length * R, b = (shape.baseWidth * R) / 2, t = (shape.tipWidth * R) / 2;
  const blur = R * 0.014, m = blur * 3.5;
  const half = (Math.max(shape.baseWidth, shape.tailWidth) * R) / 2 + m;
  const box = { x: -half, y: -L - t - m, w: 2 * half, h: L + t + shape.tail * R + 2 * m };
  const glow = svgEl("image", { class: "needle-glow", x: box.x, y: box.y, width: box.w, height: box.h, preserveAspectRatio: "none" }, rot);
  svgEl("path", { class: "needle-body", d, fill: "url(#gw-needle)" }, rot);
  // Stamped needles have a crease along the pointer: shade its right half.
  if (shape.facet !== false) svgEl("path", { class: "needle-facet", d: `M0,${-L - t * 0.6}L${t},${-L + t}L${b},0L0,0Z` }, rot);
  rotors.push(rot);

  const rest = restAngle(scale, shape);
  let current = NaN;
  /** @param {number} angle */
  function setAngle(angle) {
    if (Math.abs(angle - current) < MIN_STEP) return;
    current = angle;
    const t = `rotate(${angle.toFixed(3)})`;
    for (const el of rotors) el.setAttribute("transform", t);
  }
  setAngle(rest);
  return {
    setAngle,
    setValue: (value) => setAngle(needleAngle(scale, shape, value)),
    rest: () => setAngle(rest),
    angleFor: (value) => needleAngle(scale, shape, value),
    restAngle: rest,
    maxAngle: endStopAngle(scale, shape),
    angle: () => current,
    async bakeGlow(colour, blurs = [blur * 0.5, blur * 1.5]) {
      glow.setAttribute("href", await bakeGlow(box, `<path d="${d}" fill="${colour}"/>`, { scale: R > 200 ? 1 : 2, blur: blurs }));
    },
  };
}
