// @ts-check
import { STAGE } from "../../stage.js";

/**
 * The Avensis's layout on the 1600 x 1000 stage: speedometer left and
 * tachometer right, as large as the stage height allows; the fuel and
 * temperature gauges in the lower corners, partly behind the big dials with
 * their scales on the outer side; warning lamps in a column through the gaps
 * above and below where the dials meet, in the upper corners and on the
 * tachometer face.
 *
 *   +-(belt)----------(<-) (hi) (->)--------------(door)-+
 *   |        ______    (lo)  (fog)    ______             |
 *   |      /        \               /        \           |
 *   |     |  speedo  |             |   tach   |          |
 *   |      \________/     (brake)   \________/           |
 *   |  ( fuel )            (ABS)            ( temp )     |
 *   | (       )  [strip] (oil)(bat) [strip] (       )    |
 *   +-------------------(slip)(VSC)(TRC)------------------+
 */

/** @typedef {import("../contract.js").Circle} Circle */
/** @typedef {import("../contract.js").Rect} Rect */

/** Face radius of both main dials, as on the Carina. */
export const DIAL_RADIUS = 392;

/** @type {Readonly<{ speedo: Circle, tach: Circle }>} */
export const DIALS = Object.freeze({
  speedo: Object.freeze({ cx: 400, cy: 500, r: DIAL_RADIUS }),
  tach: Object.freeze({ cx: 1200, cy: 500, r: DIAL_RADIUS }),
});

/** The dial renderer draws a rim this far outside the face. */
export const RIM = 6;

/** Small gauges: face circles, centred low in the corners and tucked behind the big dials. */
export const GAUGE_RADIUS = 158;

/** @type {Readonly<{ fuel: Circle, temp: Circle }>} */
export const GAUGES = Object.freeze({
  fuel: Object.freeze({ cx: 156, cy: 844, r: GAUGE_RADIUS }),
  temp: Object.freeze({ cx: STAGE.width - 156, cy: 844, r: GAUGE_RADIUS }),
});

/** Radius of a warning-lamp cell (the pictogram fills most of it). */
export const LAMP_R = 34;

/** @param {number} cx @param {number} cy @param {number} [r] @returns {Circle} */
const cell = (cx, cy, r = LAMP_R) => Object.freeze({ cx, cy, r });
/** Mirror a cell about the vertical centre line. @param {Circle} c */
const mirror = (c) => cell(STAGE.width - c.cx, c.cy, c.r);

/**
 * Lamp cells on the stage (stage units). The cells on the tachometer face
 * are in `face`, relative to the tachometer centre in face radii.
 */
export const SLOTS = Object.freeze({
  /** Indicators in the gap above where the dials meet. */
  top: Object.freeze({
    signalL: cell(700, 62),
    highBeam: cell(800, 62),
    signalR: mirror(cell(700, 62)),
    lowBeam: cell(752, 150),
    fog: mirror(cell(752, 150)),
  }),
  /** Warnings in a column through the gap below where the dials meet. */
  column: Object.freeze({
    brake: cell(800, 690),
    abs: cell(800, 774),
    oil: cell(752, 858),
    battery: mirror(cell(752, 858)),
    slip: cell(706, 944),
    vsc: cell(800, 944),
    trcOff: mirror(cell(706, 944)),
  }),
  /** Upper corners, above the small gauges. */
  corners: Object.freeze({
    left: cell(70, 70),
    right: mirror(cell(70, 70)),
  }),
  /** Strips along the bottom edge between the small gauges and the lamp column. */
  strips: Object.freeze({
    left: Object.freeze({ x: 316, y: 940, w: 330, h: 52 }),
    right: Object.freeze({ x: STAGE.width - 316 - 330, y: 940, w: 330, h: 52 }),
  }),
});

/**
 * Cells on the tachometer face, relative to its centre, in face radii: the
 * engine and airbag warnings on the right, and on the diesel the glow plug,
 * fuel filter and oil level lamps in an arc at the upper left.
 */
export const FACE_SLOTS = Object.freeze({
  checkEngine: Object.freeze({ x: 0.47, y: -0.13 }),
  airbag: Object.freeze({ x: 0.47, y: 0.1 }),
  glow: Object.freeze({ x: -0.48, y: -0.19 }),
  fuelFilter: Object.freeze({ x: -0.36, y: -0.36 }),
  oilLevel: Object.freeze({ x: -0.19, y: -0.47 }),
});

/** A face cell in stage units. @param {{ x: number, y: number }} at */
export const faceCell = (at) => cell(DIALS.tach.cx + at.x * DIALS.tach.r, DIALS.tach.cy + at.y * DIALS.tach.r);

/**
 * What the core draws into: the status line and DEMO tag in the bottom strips,
 * and the `?slots=1` outlines.
 * @type {import("../contract.js").StyleLayout}
 */
export const LAYOUT = Object.freeze({
  statusStrip: SLOTS.strips.right,
  demoStrip: SLOTS.strips.left,
  outlines: Object.freeze({
    circles: [
      DIALS.speedo, DIALS.tach, GAUGES.fuel, GAUGES.temp,
      ...Object.values(SLOTS.top), ...Object.values(SLOTS.column), ...Object.values(SLOTS.corners),
      ...Object.values(FACE_SLOTS).map(faceCell),
    ],
    rects: Object.values(SLOTS.strips),
  }),
});
