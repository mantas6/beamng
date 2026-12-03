// @ts-check
/**
 * Stage geometry, in a fixed 1600 x 1000 (16:10) unit space that is scaled to
 * the viewport. The two main dials are as large as the stage height allows;
 * everything else lives in the reserved slots between and around them.
 *
 *   +--[lamps.topLeft]-[strip]--(sigL)--( temp )--(sigR)--[strip]-[lamps.topRight]--+
 *   |            ____                                      ____                      |
 *   |          /      \                                  /      \                    |
 *   |         |  tach  |                                |  speedo |                  |
 *   |          \______/                                  \______/                    |
 *   +--[lamps.bottomLeft]-[strip]-----( fuel )-----[strip]-[lamps.bottomRight]-------+
 */

/** @typedef {{ cx: number, cy: number, r: number }} Circle */
/** @typedef {{ x: number, y: number, w: number, h: number }} Rect */

export const STAGE = Object.freeze({ width: 1600, height: 1000 });

/** Face radius of both main dials; they leave a 16 unit gap where they meet. */
export const DIAL_RADIUS = 392;

/** @type {Readonly<{ tach: Circle, speedo: Circle }>} */
export const DIALS = Object.freeze({
  tach: Object.freeze({ cx: 400, cy: 500, r: DIAL_RADIUS }),
  speedo: Object.freeze({ cx: 1200, cy: 500, r: DIAL_RADIUS }),
});

/**
 * Areas reserved for later parts of the cluster. Nothing is drawn here by the
 * main dials. Circles are the outer edge of the item; rects are free areas.
 */
export const SLOTS = Object.freeze({
  /** Small gauges in the gaps above and below where the dials meet. */
  temp: Object.freeze({ cx: 800, cy: 145, r: 125 }),
  fuel: Object.freeze({ cx: 800, cy: 855, r: 125 }),
  /** Turn-signal arrows, flanking the temperature gauge. */
  signals: Object.freeze({
    left: Object.freeze({ cx: 640, cy: 60, r: 38 }),
    right: Object.freeze({ cx: 960, cy: 60, r: 38 }),
  }),
  /** Warning-lamp clusters in the four corners. */
  lamps: Object.freeze({
    topLeft: Object.freeze({ x: 12, y: 12, w: 150, h: 150 }),
    topRight: Object.freeze({ x: 1438, y: 12, w: 150, h: 150 }),
    bottomLeft: Object.freeze({ x: 12, y: 838, w: 150, h: 150 }),
    bottomRight: Object.freeze({ x: 1438, y: 838, w: 150, h: 150 }),
  }),
  /** Narrow strips along the top and bottom edges, next to the corner areas. */
  strips: Object.freeze({
    topLeft: Object.freeze({ x: 172, y: 10, w: 420, h: 58 }),
    topRight: Object.freeze({ x: 1008, y: 10, w: 420, h: 58 }),
    bottomLeft: Object.freeze({ x: 172, y: 932, w: 420, h: 58 }),
    bottomRight: Object.freeze({ x: 1008, y: 932, w: 420, h: 58 }),
  }),
});
