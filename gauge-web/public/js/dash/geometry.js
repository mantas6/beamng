// @ts-check
/**
 * Pure dial maths, no DOM. Angles are degrees clockwise from 12 o'clock, which
 * is SVG's `rotate()` convention for a needle drawn pointing straight up.
 * Lengths in dial configs are fractions of the dial face radius.
 */

/**
 * @typedef {object} Scale
 * @property {number} min
 * @property {number} max
 * @property {number} startAngle  angle of `min`
 * @property {number} endAngle    angle of `max`; below `startAngle` for a scale that runs anticlockwise
 *
 * @typedef {object} NeedleShape
 * @property {number} length      tip distance from the centre
 * @property {number} tail        counterweight length behind the centre
 * @property {number} baseWidth   width at the hub
 * @property {number} tipWidth
 * @property {number} tailWidth
 * @property {number} restBelow   degrees below the zero mark where the stop pin holds the needle
 * @property {number} overshoot   degrees past full scale where the needle hits its end stop
 * @property {boolean} [shadow]   draw the needle's soft shadow (default true)
 * @property {boolean} [facet]    shade the crease of a stamped needle (default true)
 *
 * @typedef {object} TickDef
 * @property {number} [every]     value step (one of `every` and `at`)
 * @property {readonly number[]} [at]  explicit values instead of a step
 * @property {number} rOuter
 * @property {number} length
 * @property {number} width
 *
 * @typedef {object} Tick
 * @property {number} value
 * @property {number} angle
 * @property {number} def         index into the tick definitions
 */

const RAD = Math.PI / 180;

/** Cap height and digit advance of Helvetica-like fonts, in em. */
export const CAP_HEIGHT = 0.717;
export const DIGIT_WIDTH = 0.556;

/**
 * Point at radius `r` and angle `deg` from the origin.
 * @param {number} r @param {number} deg
 */
export function polar(r, deg) {
  return { x: r * Math.sin(deg * RAD), y: -r * Math.cos(deg * RAD) };
}

/** @param {number} x @param {number} lo @param {number} hi */
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/**
 * Linear, unclamped value-to-angle mapping.
 * @param {Scale} scale @param {number} value
 */
export function valueToAngle(scale, value) {
  const t = (value - scale.min) / (scale.max - scale.min);
  return scale.startAngle + t * (scale.endAngle - scale.startAngle);
}

/** 1 for a scale that runs clockwise, -1 for one that runs anticlockwise. @param {Scale} scale */
export const scaleDirection = (scale) => (scale.endAngle < scale.startAngle ? -1 : 1);

/**
 * Where the needle lies on its stop pin, slightly below zero.
 * @param {Scale} scale @param {NeedleShape} needle
 */
export function restAngle(scale, needle) {
  return scale.startAngle - scaleDirection(scale) * needle.restBelow;
}

/**
 * The needle's end stop, slightly past full scale.
 * @param {Scale} scale @param {NeedleShape} needle
 */
export function endStopAngle(scale, needle) {
  return scale.endAngle + scaleDirection(scale) * needle.overshoot;
}

/**
 * Angle the needle shows for `value`, limited by the stop pin below zero and
 * the end stop slightly past full scale. Non-finite values give the rest angle.
 * @param {Scale} scale @param {NeedleShape} needle @param {number} value
 */
export function needleAngle(scale, needle, value) {
  const rest = restAngle(scale, needle);
  if (!Number.isFinite(value)) return rest;
  const end = endStopAngle(scale, needle);
  return clamp(valueToAngle(scale, value), Math.min(rest, end), Math.max(rest, end));
}

/**
 * Tick positions for several tick classes. Earlier definitions win: a value
 * already ticked by a longer class is skipped by the later ones. A class
 * either ticks every `every` across the scale or exactly the values in `at`.
 * @param {Scale} scale @param {TickDef[]} defs
 * @returns {Tick[]} sorted by value
 */
export function generateTicks(scale, defs) {
  /** @type {Map<string, Tick>} */
  const seen = new Map();
  /** @param {number} value @param {number} index */
  const add = (value, index) => {
    const key = value.toFixed(6);
    if (!seen.has(key)) seen.set(key, { value, angle: valueToAngle(scale, value), def: index });
  };
  defs.forEach((def, index) => {
    if (def.at) {
      for (const value of def.at) add(value, index);
      return;
    }
    const every = /** @type {number} */ (def.every);
    const count = Math.round((scale.max - scale.min) / every);
    for (let i = 0; i <= count; i++) {
      const value = scale.min + i * every;
      if (value > scale.max + 1e-9) break;
      add(value, index);
    }
  });
  return [...seen.values()].sort((a, b) => a.value - b.value);
}

/**
 * Numeral labels: one every `every` from `from` to `to` (default: the whole
 * scale), printed as value / divisor.
 * @param {Scale} scale @param {{ every: number, divisor?: number, from?: number, to?: number }} def
 */
export function generateNumerals(scale, { every, divisor = 1, from = scale.min, to = scale.max }) {
  const out = [];
  const count = Math.round((to - from) / every);
  for (let i = 0; i <= count; i++) {
    const value = from + i * every;
    out.push({ value, text: String(Math.round((value / divisor) * 1000) / 1000), angle: valueToAngle(scale, value) });
  }
  return out;
}

/**
 * Centre of an upright text box of half-size (halfW, halfH) at `angle`, pushed
 * inwards so its outermost corner just touches radius `rOuter`.
 * @param {number} angle @param {number} rOuter @param {number} halfW @param {number} halfH
 */
export function numeralCentre(angle, rOuter, halfW, halfH) {
  const extent = Math.abs(Math.sin(angle * RAD)) * halfW + Math.abs(Math.cos(angle * RAD)) * halfH;
  return polar(rOuter - extent, angle);
}

/**
 * Approximate half-size of an upright numeral string at font size `size`.
 * @param {string} text @param {number} size @param {number} [letterSpacing] em
 */
export function numeralHalfSize(text, size, letterSpacing = 0) {
  const n = text.length;
  const width = n * DIGIT_WIDTH * size + (n - 1) * letterSpacing * size;
  return { halfW: width / 2, halfH: (CAP_HEIGHT * size) / 2 };
}

const f = (/** @type {number} */ x) => Number(x.toFixed(3));

/**
 * Closed path of an annulus segment between two angles (clockwise a0 -> a1).
 * @param {number} rOuter @param {number} rInner @param {number} a0 @param {number} a1
 */
export function bandPath(rOuter, rInner, a0, a1) {
  const large = a1 - a0 > 180 ? 1 : 0;
  const p0 = polar(rOuter, a0), p1 = polar(rOuter, a1);
  const q1 = polar(rInner, a1), q0 = polar(rInner, a0);
  return (
    `M${f(p0.x)},${f(p0.y)} A${f(rOuter)},${f(rOuter)} 0 ${large} 1 ${f(p1.x)},${f(p1.y)} ` +
    `L${f(q1.x)},${f(q1.y)} A${f(rInner)},${f(rInner)} 0 ${large} 0 ${f(q0.x)},${f(q0.y)} Z`
  );
}

/**
 * One path with a radial line segment per tick, for a stroked `<path>`.
 * @param {Tick[]} ticks @param {number} rOuter @param {number} rInner
 */
export function tickPath(ticks, rOuter, rInner) {
  return ticks
    .map((t) => {
      const a = polar(rOuter, t.angle), b = polar(rInner, t.angle);
      return `M${f(a.x)},${f(a.y)}L${f(b.x)},${f(b.y)}`;
    })
    .join("");
}

/**
 * Needle outline pointing up, origin at the pivot, already scaled by `R`:
 * a long taper to a rounded tip and a short broad counterweight tail.
 * @param {NeedleShape} n @param {number} R
 */
export function needlePath(n, R) {
  const L = n.length * R, T = n.tail * R;
  const b = (n.baseWidth * R) / 2, t = (n.tipWidth * R) / 2, w = (n.tailWidth * R) / 2;
  return (
    `M${f(-t)},${f(-L + t)} Q0,${f(-L - t)} ${f(t)},${f(-L + t)} ` +
    `L${f(b)},0 L${f(w)},${f(T - w)} Q${f(w)},${f(T)} 0,${f(T)} Q${f(-w)},${f(T)} ${f(-w)},${f(T - w)} L${f(-b)},0 Z`
  );
}

/**
 * @typedef {object} WindowDef
 * A cut-out in the dial face (odometer, trip counter), in face-radius units
 * relative to the dial centre.
 * @property {string} id
 * @property {number} x
 * @property {number} y
 * @property {number} w
 * @property {number} h
 * @property {number} cells       digit count, including tenths cells
 * @property {number} [tenths]    how many of the rightmost cells show tenths
 *
 * @typedef {object} Rect
 * @property {number} x
 * @property {number} y
 * @property {number} w
 * @property {number} h
 *
 * @typedef {Rect & { id: string, cells: (Rect & { tenths: boolean })[] }} WindowGeometry
 */

/**
 * A window's rectangle and digit cells in stage units.
 * @param {WindowDef} win @param {{ cx: number, cy: number, r: number }} dial
 * @returns {WindowGeometry}
 */
export function windowGeometry(win, dial) {
  const R = dial.r;
  const x = dial.cx + win.x * R, y = dial.cy + win.y * R, w = win.w * R, h = win.h * R;
  const cw = w / win.cells;
  const tenths = win.tenths ?? 0;
  const cells = [];
  for (let i = 0; i < win.cells; i++) {
    cells.push({ x: x + i * cw, y, w: cw, h, tenths: i >= win.cells - tenths });
  }
  return { id: win.id, x, y, w, h, cells };
}
