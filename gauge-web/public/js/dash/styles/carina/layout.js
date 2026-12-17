// @ts-check
import { STAGE } from "../../stage.js";

/**
 * The Carina's layout on the 1600 x 1000 stage. The two main dials are as
 * large as the stage height allows; everything else lives in the reserved
 * slots between and around them.
 *
 *   +-topLeft-(row)(in)[st](leg)(sigL)(temp)(sigR)(leg)[st](in)(row)-topRight-+
 *   |            ____                                    ____                 |
 *   |          /      \                                /      \               |
 *   |         |  tach  |                              |  speedo |             |
 *   |          \______/                                \______/               |
 *   +-lamps.bottomLeft-[strip]-------( fuel )-------[strip]-lamps.bottomRight-+
 */

/** @typedef {import("../contract.js").Circle} Circle */
/** @typedef {import("../contract.js").Rect} Rect */

/** Face radius of both main dials; they leave a 16 unit gap where they meet. */
export const DIAL_RADIUS = 392;

/** @type {Readonly<{ tach: Circle, speedo: Circle }>} */
export const DIALS = Object.freeze({
  tach: Object.freeze({ cx: 400, cy: 500, r: DIAL_RADIUS }),
  speedo: Object.freeze({ cx: 1200, cy: 500, r: DIAL_RADIUS }),
});

/** Radius of a warning-lamp cell (the pictogram fills most of it). */
export const LAMP_R = 40;

/**
 * Three lamp cells on a diagonal across a stage corner, following the dial's
 * curve. A corner with two lamps uses the outer two cells.
 */
const corner = (/** @type {number} */ sx, /** @type {number} */ sy) =>
  Object.freeze([[48, 170], [109, 109], [170, 48]].map(([x, y]) =>
    Object.freeze({ cx: sx < 0 ? STAGE.width - x : x, cy: sy < 0 ? STAGE.height - y : y, r: LAMP_R })));

/**
 * Areas reserved for the small gauges, lamps and later parts of the cluster.
 * Nothing is drawn here by the main dials. Circles are the outer edge of the
 * item; rects are free areas.
 */
export const SLOTS = Object.freeze({
  /** Small gauges in the gaps above and below where the dials meet. */
  temp: Object.freeze({ cx: 800, cy: 145, r: 134 }),
  fuel: Object.freeze({ cx: 800, cy: 855, r: 134 }),
  /** Turn-signal arrows, flanking the temperature gauge. */
  signals: Object.freeze({
    left: Object.freeze({ cx: 640, cy: 60, r: 38 }),
    right: Object.freeze({ cx: 960, cy: 60, r: 38 }),
  }),
  /** Lettered indicator lamps, in line with and just outside the turn-signal arrows. */
  legends: Object.freeze({
    left: Object.freeze({ cx: 530, cy: 60, r: LAMP_R }),
    right: Object.freeze({ cx: 1070, cy: 60, r: LAMP_R }),
  }),
  /**
   * One more warning-lamp cell beside each top corner, along the top edge: in line with the
   * corner's top cell and one cell spacing further in.
   */
  topRow: Object.freeze({
    left: Object.freeze({ cx: 256, cy: 48, r: LAMP_R }),
    right: Object.freeze({ cx: STAGE.width - 256, cy: 48, r: LAMP_R }),
  }),
  /** And one more on each side, another cell spacing further in along the top edge. */
  topRowInner: Object.freeze({
    left: Object.freeze({ cx: 342, cy: 48, r: LAMP_R }),
    right: Object.freeze({ cx: STAGE.width - 342, cy: 48, r: LAMP_R }),
  }),
  /** Warning-lamp cells in the four corners, listed from the side edge to the top/bottom edge. */
  lamps: Object.freeze({
    topLeft: corner(1, 1),
    topRight: corner(-1, 1),
    bottomLeft: corner(1, -1),
    bottomRight: corner(-1, -1),
  }),
  /**
   * Narrow strips along the top and bottom edges, between the corner lamps and the centre (the
   * top ones lie between the inner top-row lamp cells and the legend cells).
   */
  strips: Object.freeze({
    topLeft: Object.freeze({ x: 386, y: 10, w: 102, h: 58 }),
    topRight: Object.freeze({ x: 1112, y: 10, w: 102, h: 58 }),
    bottomLeft: Object.freeze({ x: 216, y: 932, w: 376, h: 58 }),
    bottomRight: Object.freeze({ x: 1008, y: 932, w: 376, h: 58 }),
  }),
});

/**
 * What the core draws into: the status line under the tachometer hub, the
 * DEMO tag under the speedometer hub, and the `?slots=1` outlines.
 * @type {import("../contract.js").StyleLayout}
 */
export const LAYOUT = Object.freeze({
  statusStrip: SLOTS.strips.bottomLeft,
  demoStrip: SLOTS.strips.bottomRight,
  outlines: Object.freeze({
    circles: [
      DIALS.tach, DIALS.speedo, SLOTS.temp, SLOTS.fuel, ...Object.values(SLOTS.signals), ...Object.values(SLOTS.legends),
      ...Object.values(SLOTS.topRow), ...Object.values(SLOTS.topRowInner), ...Object.values(SLOTS.lamps).flat(),
    ],
    rects: Object.values(SLOTS.strips),
  }),
});
