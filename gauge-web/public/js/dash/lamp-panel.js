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
 * @property {import("./variants.js").VariantName} [only]  the lamp exists on this variant only
 */

/** Pictogram width as a share of the lamp cell's diameter. */
const ICON_FILL = 0.84;

/**
 * Shared filter for the lit lamps' glow: a tight bloom and a wider, fainter
 * spill of light. Static; lamps only fade it by opacity.
 * @param {Element} defs
 */
export function createLampDefs(defs) {
  // Fixed region in lamp units (the cell is centred on the origin), so flat pictograms are not clipped
  const f = svgEl("filter", { id: "gw-lamp-bloom", filterUnits: "userSpaceOnUse", x: -70, y: -70, width: 140, height: 140 }, defs);
  svgEl("feGaussianBlur", { in: "SourceGraphic", stdDeviation: 3.5, result: "near" }, f);
  svgEl("feGaussianBlur", { in: "SourceGraphic", stdDeviation: 11, result: "far" }, f);
  const merge = svgEl("feMerge", {}, f);
  svgEl("feMergeNode", { in: "far" }, merge);
  svgEl("feMergeNode", { in: "near" }, merge);
}

/**
 * Draw lamps into their cells: a nearly invisible unlit pictogram
 * (dead-front panel) and a lit layer with glow, faded by opacity.
 * @param {Element} parent
 * @param {readonly LampPlace[]} places
 */
export function createLampPanel(parent, places) {
  /** @type {Record<string, { group: Element, lit: Element, only?: string }>} */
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
    useIcon(svgEl("g", { filter: "url(#gw-lamp-bloom)" }, lit), def.icon, 0, 0, size, { class: "lamp-bloom" });
    useIcon(lit, def.icon, 0, 0, size, { class: "lamp-core" });
    lamps[def.id] = { group: g, lit, only: def.only };
  }
  return {
    lamps,
    /** @param {string} id @param {number} level 0..1 */
    set(id, level) {
      const l = lamps[id];
      if (l) setLevel(l.lit, level);
    },
    /** Lamps that exist on one variant only are left out entirely on the other. @param {string} variant */
    setVariant(variant) {
      for (const l of Object.values(lamps)) if (l.only) l.group.setAttribute("display", l.only === variant ? "inline" : "none");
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
