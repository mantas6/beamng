// @ts-check
import { STAGE } from "../../stage.js";

/**
 * The Avensis's layout on the 1600 x 1000 stage, in the real cluster's
 * proportions: speedometer left and tachometer right, each with its small
 * gauge (fuel, temperature) beside and below it on the outer side, the big
 * dial's rim covering the inner part of the small face and both faces ending
 * at about the same height. That group is as wide as the stage allows, which
 * sets the size of the big dials. Warning lamps in a column between the
 * dials, indicators in the gap above them, the seat belt and door lamps
 * above the small gauges, more lamps on the tachometer face.
 *
 *              (<-) (hi) (->)
 *       (belt)   (lo)  (fog)   (door)
 *          ______         ______
 *        /        \     /        \
 *    __ |  speedo  |   |   tach   | __
 *   /   \\________/ (brake)\_______//   \
 *  | fuel |          (ABS)        | temp |
 *   \____/  [strip] (oil)(bat) [strip] \____/
 *                (slip)(VSC)(TRC)
 */

/** @typedef {import("../contract.js").Circle} Circle */
/** @typedef {import("../contract.js").Rect} Rect */

/** The dial renderer draws a rim this far outside the face. */
export const RIM = 6;

/**
 * Proportions measured on the real cluster, in big-dial radii: the small
 * faces' radius, and their centres' offset from their big dial's centre
 * (outwards and down; the bottoms of both faces then end at about the
 * same height).
 */
export const PROPORTIONS = Object.freeze({ gauge: 0.55, out: 1.19, down: 0.44 });

/** Face radius of both main dials: the largest that fits the group across the stage. */
export const DIAL_RADIUS = 282;

/** Small gauges' face radius. */
export const GAUGE_RADIUS = Math.round(PROPORTIONS.gauge * DIAL_RADIUS);

/** Small gauges' centre offset from their big dial's centre. */
const OUT = Math.round(PROPORTIONS.out * DIAL_RADIUS), DOWN = Math.round(PROPORTIONS.down * DIAL_RADIUS);

/** Free space between the small gauges' rims and the stage's left and right edges. */
const EDGE = 4;

/** Height of the big dials' centres: the whole group, lamps included, a touch above the middle. */
const CY = 470;

/** Speedometer centre: its small gauge's rim at EDGE from the left edge. */
const SPEEDO_CX = EDGE + RIM + GAUGE_RADIUS + OUT;

/** @type {Readonly<{ speedo: Circle, tach: Circle }>} */
export const DIALS = Object.freeze({
  speedo: Object.freeze({ cx: SPEEDO_CX, cy: CY, r: DIAL_RADIUS }),
  tach: Object.freeze({ cx: STAGE.width - SPEEDO_CX, cy: CY, r: DIAL_RADIUS }),
});

/** @type {Readonly<{ fuel: Circle, temp: Circle }>} */
export const GAUGES = Object.freeze({
  fuel: Object.freeze({ cx: SPEEDO_CX - OUT, cy: CY + DOWN, r: GAUGE_RADIUS }),
  temp: Object.freeze({ cx: STAGE.width - SPEEDO_CX + OUT, cy: CY + DOWN, r: GAUGE_RADIUS }),
});

/** Radius of a warning-lamp cell (the pictogram fills most of it). */
export const LAMP_R = 30;

/** @param {number} cx @param {number} cy @param {number} [r] @returns {Circle} */
const cell = (cx, cy, r = LAMP_R) => Object.freeze({ cx, cy, r });
/** Mirror a cell about the vertical centre line. @param {Circle} c */
const mirror = (c) => cell(STAGE.width - c.cx, c.cy, c.r);

const MID = STAGE.width / 2;

/**
 * Lamp cells on the stage (stage units). The cells on the tachometer face
 * are in `face`, relative to the tachometer centre in face radii.
 */
export const SLOTS = Object.freeze({
  /** Indicators in the gap above the dials. */
  top: Object.freeze({
    signalL: cell(MID - 80, CY - 290),
    highBeam: cell(MID, CY - 290),
    signalR: mirror(cell(MID - 80, CY - 290)),
    lowBeam: cell(MID - 40, CY - 215),
    fog: mirror(cell(MID - 40, CY - 215)),
  }),
  /** Warnings in a column through the gap below where the dials are closest, and on below them. */
  column: Object.freeze({
    brake: cell(MID, CY + 135),
    abs: cell(MID, CY + 207),
    oil: cell(MID - 36, CY + 278),
    battery: mirror(cell(MID - 36, CY + 278)),
    slip: cell(MID - 72, CY + 350),
    vsc: cell(MID, CY + 350),
    trcOff: mirror(cell(MID - 72, CY + 350)),
  }),
  /** Beside the big dials, just above the small gauges (seat belt left, door right). */
  beside: Object.freeze({
    left: cell(SPEEDO_CX - Math.round(1.14 * DIAL_RADIUS), CY - 74),
    right: mirror(cell(SPEEDO_CX - Math.round(1.14 * DIAL_RADIUS), CY - 74)),
  }),
  /** Strips under the big dials, either side of the lamp column. */
  strips: Object.freeze({
    left: Object.freeze({ x: SPEEDO_CX - 165, y: CY + 300, w: 330, h: 52 }),
    right: Object.freeze({ x: STAGE.width - SPEEDO_CX - 165, y: CY + 300, w: 330, h: 52 }),
  }),
});

/**
 * Cells on the tachometer face, relative to its centre, in face radii: the
 * engine and airbag warnings on the right, and on the diesel the glow plug,
 * fuel filter and oil level lamps in an arc at the upper left.
 */
export const FACE_SLOTS = Object.freeze({
  checkEngine: Object.freeze({ x: 0.47, y: -0.14 }),
  airbag: Object.freeze({ x: 0.47, y: 0.1 }),
  glow: Object.freeze({ x: -0.48, y: -0.19 }),
  fuelFilter: Object.freeze({ x: -0.37, y: -0.35 }),
  oilLevel: Object.freeze({ x: -0.17, y: -0.47 }),
});

/** A face cell in stage units. @param {{ x: number, y: number }} at */
export const faceCell = (at) => cell(DIALS.tach.cx + at.x * DIALS.tach.r, DIALS.tach.cy + at.y * DIALS.tach.r);

/**
 * What the core draws into: the status line and DEMO tag in the strips under
 * the dials, and the `?slots=1` outlines.
 * @type {import("../contract.js").StyleLayout}
 */
export const LAYOUT = Object.freeze({
  statusStrip: SLOTS.strips.right,
  demoStrip: SLOTS.strips.left,
  outlines: Object.freeze({
    circles: [
      DIALS.speedo, DIALS.tach, GAUGES.fuel, GAUGES.temp,
      ...Object.values(SLOTS.top), ...Object.values(SLOTS.column), ...Object.values(SLOTS.beside),
      ...Object.values(FACE_SLOTS).map(faceCell),
    ],
    rects: Object.values(SLOTS.strips),
  }),
});
