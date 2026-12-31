// @ts-check
import { entersRoundabout, exitsRoundabout, reachesStop, sideOf } from "./guidance.js";

/**
 * Turn arrows as inline SVG, drawn on a 48 x 48 field in the current colour:
 * the car comes from the bottom.
 *
 * @typedef {"straight"|"slight"|"turn"|"sharp"|"uturn"|"fork"|"merge"|"roundabout"|"stop"|"arrive"|"generic"} IconShape
 * @typedef {{ shape: IconShape, side: "left"|"right"|null, exit: number|null, angle: number }} TurnIcon
 *   `angle`: where a roundabout is left, degrees clockwise from straight on
 */

/** @type {Record<string, number>} */
const ANGLES = {
  straight: 0, "slight right": 45, right: 90, "sharp right": 135, uturn: 180, "sharp left": -135, left: -90, "slight left": -45,
};

/**
 * @param {import("./guidance.js").Step} step
 * @param {number} lastLeg
 * @returns {TurnIcon}
 */
export function turnIcon(step, lastLeg) {
  const { type } = step;
  const modifier = step.modifier || null;
  const side = sideOf(modifier);
  /** @param {IconShape} shape @returns {TurnIcon} */
  const icon = (shape) => ({ shape, side, exit: null, angle: 0 });

  if (type === "arrive") return icon(reachesStop(step, lastLeg) ? "stop" : "arrive");
  if (entersRoundabout(type)) {
    const exit = typeof step.exit === "number" && Number.isInteger(step.exit) ? step.exit : null;
    return { shape: "roundabout", side, exit, angle: ANGLES[modifier ?? "straight"] ?? 0 };
  }
  if (modifier === "uturn") return icon("uturn");
  if (type === "fork" && side) return icon("fork");
  if (type === "merge" && side) return icon("merge");
  if ((type === "on ramp" || type === "off ramp") && side) return icon("slight");
  if (exitsRoundabout(type) && !side) return icon("generic");
  if (side) return icon(modifier?.includes("slight") ? "slight" : modifier?.includes("sharp") ? "sharp" : "turn");
  return icon(!modifier || modifier === "straight" ? "straight" : "generic");
}

/** Drawn for a turn to the right; the left ones are mirrored. A U-turn has no side: across the road, for traffic on the right. @type {Record<Exclude<IconShape, "roundabout">, string>} */
const SHAPES = {
  straight: `<path d="M24 43V9"/><path class="head" d="M12 19 24 6l12 13"/>`,
  slight: `<path d="M17 43V29q0-4 3-7L33 9"/><path class="head" d="M19 7h16v16"/>`,
  turn: `<path d="M13 43V26q0-8 8-8h18"/><path class="head" d="M29 6l12 12-12 12"/>`,
  sharp: `<path d="M12 43V14q0-6 5-2l19 21"/><path class="head" d="M38 17v18H20"/>`,
  uturn: `<path d="M35 43V19a10.5 10.5 0 0 0-21 0v16"/><path class="head" d="M4 26l10 11 10-11"/>`,
  fork: `<path class="faint" d="M22 28 9 13"/><path d="M22 43V30q0-3 2-5L36 11"/><path class="head" d="M22 8h16v16"/>`,
  merge: `<path class="faint" d="M34 43V27"/><path d="M10 43v-3q0-6 5-9l13-8q6-4 6-10V8"/><path class="head" d="M24 17 34 7l10 10"/>`,
  stop: `<path d="M24 44S9 30 9 19a15 15 0 0 1 30 0c0 11-15 25-15 25Z"/><circle class="solid" cx="24" cy="19" r="5"/>`,
  arrive: `<path d="M12 44V6"/><path class="flag" d="M12 8h26l-6 9 6 9H12Z"/>`,
  generic: `<path d="M24 43V21"/><circle cx="24" cy="13" r="7"/>`,
};

/** @param {TurnIcon} icon @returns {string} the SVG's markup; holds nothing from the game but whole numbers */
export function turnIconSvg({ shape, side, exit, angle }) {
  let viewBox = "0 0 48 48";
  let body;
  if (shape === "roundabout") {
    viewBox = "-7 -7 62 62";
    const number = exit === null ? "" : `<text x="24" y="29.7" text-anchor="middle">${exit}</text>`;
    // The way in from below, the way out by the arrow.
    body = `<circle cx="24" cy="24" r="12"/><path d="M24 52V36"/>
      <g transform="rotate(${angle} 24 24)"><path d="M24 12V-3"/><path class="head" d="M16 4l8-8 8 8"/></g>${number}`;
  } else {
    const mirrored = side === "left" && shape !== "stop" && shape !== "arrive";
    body = mirrored ? `<g transform="matrix(-1 0 0 1 48 0)">${SHAPES[shape]}</g>` : SHAPES[shape];
  }
  return `<svg class="turn-svg" viewBox="${viewBox}" aria-hidden="true">${body}</svg>`;
}
