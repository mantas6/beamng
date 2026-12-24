// @ts-check
import { SLOTS } from "./layout.js";

/**
 * Where the Carina shows each lamp signal (ids from ../../lamps.js), as a
 * pictogram in a layout slot. Pure data, no DOM.
 */

/** @typedef {import("../../lamp-panel.js").LampPlace} LampPlace */

/**
 * @typedef {object} LampDef
 * @property {string} id
 * @property {string} icon       pictogram name (icons.js)
 * @property {"red"|"amber"|"green"|"blue"} color
 * @property {[string, string|number]} slot  SLOTS group and key/index in it (layout.js)
 * @property {boolean} [mirror]  draw the pictogram mirrored
 */

/**
 * Every lamp, each in a slot.
 * @type {readonly LampDef[]}
 */
export const LAMP_DEFS = Object.freeze([
  { id: "signalL", icon: "arrow", color: "green", slot: ["signals", "left"] },
  { id: "signalR", icon: "arrow", color: "green", slot: ["signals", "right"], mirror: true },
  // Headlamps, top left
  { id: "fog", icon: "fog", color: "green", slot: ["topLeft", 0] },
  { id: "highBeam", icon: "highBeam", color: "blue", slot: ["topLeft", 1] },
  { id: "lowBeam", icon: "lowBeam", color: "green", slot: ["topLeft", 2] },
  // Lettered drive indicators along the top edge beside them: four-wheel drive engaged, then low range
  { id: "fourWd", icon: "fourWd", color: "green", slot: ["topRow", "left"] },
  { id: "lowRange", icon: "lowRange", color: "green", slot: ["topRowInner", "left"] },
  // Amber system faults, top right
  { id: "tc", icon: "skid", color: "amber", slot: ["topRight", 0] },
  { id: "abs", icon: "abs", color: "amber", slot: ["topRight", 1] },
  { id: "checkEngine", icon: "engine", color: "amber", slot: ["topRight", 2] },
  // Low oil level beside check engine, as on the real cluster, then stability control off
  { id: "oilLevel", icon: "oilLevel", color: "amber", slot: ["topRow", "right"] },
  { id: "escOff", icon: "skidOff", color: "amber", slot: ["topRowInner", "right"] },
  // Engine start lamps, bottom left: lit with the ignition on until the engine runs; the door lamp between them
  { id: "oil", icon: "oil", color: "red", slot: ["bottomLeft", 0] },
  { id: "doorAjar", icon: "door", color: "red", slot: ["bottomLeft", 1] },
  { id: "battery", icon: "battery", color: "red", slot: ["bottomLeft", 2] },
  // Brake warning (parking brake, brake failure) and low fuel, bottom right; the tyre pressure lamp between them
  { id: "handbrake", icon: "brake", color: "red", slot: ["bottomRight", 0] },
  { id: "tyre", icon: "tyre", color: "amber", slot: ["bottomRight", 1] },
  { id: "lowFuel", icon: "fuelLamp", color: "amber", slot: ["bottomRight", 2] },
  // Lettered indicator beside the right arrow, over the speedometer; the left legend cell stays free
  { id: "cruise", icon: "cruise", color: "green", slot: ["legends", "right"] },
]);

/**
 * Lamps the bulb check lights when the ignition comes on (for how long:
 * BULB_CHECK_MS in ../../lamps.js): every lamp of the cluster, the turn
 * signals, headlamp indicators and CRUISE included. A real cluster tests only
 * its warning lamps; to do that, list their ids here instead, e.g.
 * ["tc", "abs", "checkEngine", "oilLevel", "escOff", "oil", "doorAjar", "battery", "handbrake", "tyre", "lowFuel"].
 * @type {readonly string[]}
 */
export const BULB_CHECK_LAMPS = Object.freeze(LAMP_DEFS.map((def) => def.id));

/** The lamp rules the core applies for this style (DashStyle.lampRules). */
export const LAMP_RULES = Object.freeze({ bulbCheck: BULB_CHECK_LAMPS });

/**
 * The slot circle of a lamp.
 * @param {LampDef} def
 */
export function lampSlot(def) {
  const [group, key] = def.slot;
  const slots = /** @type {Record<string, any>} */ (SLOTS);
  return (slots[group] ?? slots.lamps[group])?.[key];
}

/** @returns {LampPlace[]} */
export const lampPlaces = () =>
  LAMP_DEFS.map((def) => {
    const { slot, ...rest } = def;
    return { ...rest, place: lampSlot(def) };
  });
