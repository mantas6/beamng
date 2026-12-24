// @ts-check
import { setLevel } from "./dial.js";
import { useIcon } from "./icons.js";
import { BULB, bulbStep } from "./lamps.js";
import { svgEl } from "./svg.js";

/**
 * A lamp pictogram placed on the stage.
 * @typedef {object} LampPlace
 * @property {string} id         lamp signal (LAMP_IDS in lamps.js)
 * @property {string} icon       pictogram name (icons.js)
 * @property {"red"|"amber"|"green"|"blue"} color  CSS class `lamp-<color>`
 * @property {import("./styles/contract.js").Circle} place  the lamp cell, stage units
 * @property {boolean} [mirror]  draw the pictogram mirrored
 */

/** Pictogram width as a share of the lamp cell's diameter. */
const ICON_FILL = 0.84;

/**
 * Strength of a lit lamp's halo (the style sets it, e.g. LAMP_GLOW in
 * styles/carina/lighting.js).
 * @typedef {object} LampGlow
 * @property {number} blur     Gaussian blur of the halo, stage units
 * @property {number} opacity  of the halo at full brightness, 0..1
 */

/**
 * Shared filter for the lit lamps' halo: one Gaussian blur of the pictogram,
 * painted behind the crisp lit pictogram. Static; lamps only fade it by opacity.
 * @param {Element} defs @param {LampGlow} glow
 */
export function createLampDefs(defs, glow) {
  // Fixed region in lamp units round the cell (radius at most 40, centred on the origin), wide enough that the halo is never cut off
  const half = Math.ceil(40 + 5 * glow.blur);
  const f = svgEl("filter", { id: "gw-lamp-bloom", filterUnits: "userSpaceOnUse", x: -half, y: -half, width: 2 * half, height: 2 * half }, defs);
  svgEl("feGaussianBlur", { in: "SourceGraphic", stdDeviation: glow.blur }, f);
}

/**
 * Draw lamps into their cells: a nearly invisible unlit pictogram
 * (dead-front panel) and a lit layer, faded by opacity: the crisp lit
 * pictogram over its faint halo (the filter from createLampDefs).
 * @param {Element} parent
 * @param {readonly LampPlace[]} places
 * @param {LampGlow} glow  the one given to createLampDefs
 */
export function createLampPanel(parent, places, glow) {
  /** @type {Record<string, { group: Element, lit: Element }>} */
  const lamps = {};
  for (const def of places) {
    const { place } = def;
    const size = place.r * 2 * ICON_FILL;
    const g = svgEl("g", {
      class: `warn-lamp lamp-${def.color}`,
      "data-lamp": def.id,
      transform: `translate(${place.cx} ${place.cy})${def.mirror ? " scale(-1 1)" : ""}`,
    }, parent);
    useIcon(g, def.icon, 0, 0, size, { class: "lamp-unlit" });
    const lit = svgEl("g", { class: "lamp-lit", opacity: 0, display: "none" }, g);
    // The filter sits on a group: a <use> shifts its own user space by x/y, which would move the filter region
    useIcon(svgEl("g", { filter: "url(#gw-lamp-bloom)", opacity: glow.opacity }, lit), def.icon, 0, 0, size, { class: "lamp-bloom" });
    useIcon(lit, def.icon, 0, 0, size, { class: "lamp-core" });
    lamps[def.id] = { group: g, lit };
  }
  return {
    lamps,
    /** @param {string} id @param {number} level 0..1 */
    set(id, level) {
      const l = lamps[id];
      if (l) setLevel(l.lit, level);
    },
  };
}

/**
 * Fades lamps like incandescent bulbs towards their on/off states. Writes
 * only when a brightness changes; nothing once every bulb has settled.
 * @param {Record<string, (level: number) => void>} setters  per lamp id
 */
export function createBulbs(setters) {
  const items = Object.entries(setters).map(([id, set]) => ({ id, set, level: 0, on: false }));
  /** @type {number|null} */
  let last = null;
  return {
    items,
    /** @param {Record<string, boolean>} states */
    setStates(states) {
      for (const it of items) it.on = states[it.id] === true;
    },
    /** @param {number} now ms */
    render(now) {
      const dt = last === null ? 0 : now - last;
      last = now;
      for (const it of items) {
        const target = it.on ? 1 : 0;
        if (it.level === target) continue;
        it.level = bulbStep(it.level, it.on, dt, BULB);
        it.set(it.level);
      }
    },
    /** Jump straight to the given states (static mode). @param {Record<string, boolean>} states */
    snap(states) {
      for (const it of items) {
        it.on = states[it.id] === true;
        it.level = it.on ? 1 : 0;
        it.set(it.level);
      }
    },
  };
}
