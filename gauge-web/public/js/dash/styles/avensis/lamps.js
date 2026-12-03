// @ts-check
import { FACE_SLOTS, GAUGES, SLOTS, faceCell } from "./layout.js";
import { SMALL_GAUGES } from "./faces.js";

/**
 * Where the Avensis shows each lamp signal (ids from ../../lamps.js), and
 * which lamps its synthesised bulb check lights. Pure data, no DOM.
 */

/** @typedef {import("../../variants.js").VariantName} VariantName */
/** @typedef {import("../../lamp-panel.js").LampPlace} LampPlace */
/** @typedef {import("../contract.js").Circle} Circle */

/**
 * @typedef {object} LampDef
 * @property {string} id
 * @property {string} icon       pictogram name (icons.js)
 * @property {"red"|"amber"|"green"|"blue"} color
 * @property {Circle} place      the lamp cell, stage units
 * @property {"stage"|"tach"|"fuel"} on  drawn on the stage, or printed on a face (under its needle)
 * @property {boolean} [mirror]
 * @property {VariantName} [only]
 */

/** The low-fuel lamp lights the pump pictogram printed on the fuel gauge. */
const pumpIcon = /** @type {NonNullable<import("../../dial.js").DialConfig["icons"]>} */ (SMALL_GAUGES.fuel.icons)[0];
const fuel = GAUGES.fuel;
/** @type {Circle} */
export const PUMP_CELL = Object.freeze({
  cx: fuel.cx + pumpIcon.x * fuel.r,
  cy: fuel.cy + pumpIcon.y * fuel.r,
  r: (pumpIcon.size * fuel.r) / (2 * 0.84), // lamp-panel.js fills 84 % of the cell
});

/** @type {readonly LampDef[]} */
export const LAMP_DEFS = Object.freeze([
  // Indicators above the dials
  { id: "signalL", icon: "arrow", color: "green", place: SLOTS.top.signalL, on: "stage" },
  { id: "highBeam", icon: "highBeam", color: "blue", place: SLOTS.top.highBeam, on: "stage" },
  { id: "signalR", icon: "arrow", color: "green", place: SLOTS.top.signalR, on: "stage", mirror: true },
  { id: "lowBeam", icon: "lowBeam", color: "green", place: SLOTS.top.lowBeam, on: "stage" },
  { id: "fog", icon: "fog", color: "green", place: SLOTS.top.fog, on: "stage" },
  // The warning column between the dials, top to bottom
  { id: "handbrake", icon: "brake", color: "red", place: SLOTS.column.brake, on: "stage" },
  { id: "abs", icon: "abs", color: "amber", place: SLOTS.column.abs, on: "stage" },
  { id: "oil", icon: "oil", color: "red", place: SLOTS.column.oil, on: "stage" },
  { id: "battery", icon: "battery", color: "red", place: SLOTS.column.battery, on: "stage" },
  { id: "tc", icon: "skid", color: "amber", place: SLOTS.column.slip, on: "stage" },
  { id: "vsc", icon: "vsc", color: "amber", place: SLOTS.column.vsc, on: "stage" },
  { id: "trcOff", icon: "trcOff", color: "amber", place: SLOTS.column.trcOff, on: "stage" },
  // Beside the big dials, above the small gauges
  { id: "seatbelt", icon: "seatbelt", color: "red", place: SLOTS.beside.left, on: "stage" },
  { id: "door", icon: "door", color: "red", place: SLOTS.beside.right, on: "stage" },
  // On the tachometer face
  { id: "checkEngine", icon: "engine", color: "amber", place: faceCell(FACE_SLOTS.checkEngine), on: "tach" },
  { id: "airbag", icon: "airbag", color: "red", place: faceCell(FACE_SLOTS.airbag), on: "tach" },
  { id: "glow", icon: "glow", color: "amber", place: faceCell(FACE_SLOTS.glow), on: "tach", only: "6k" },
  { id: "fuelFilter", icon: "fuelFilter", color: "amber", place: faceCell(FACE_SLOTS.fuelFilter), on: "tach", only: "6k" },
  { id: "oilLevel", icon: "oilLevel", color: "amber", place: faceCell(FACE_SLOTS.oilLevel), on: "tach", only: "6k" },
  // On the fuel gauge
  { id: "lowFuel", icon: pumpIcon.icon, color: "amber", place: PUMP_CELL, on: "fuel" },
]);

/**
 * Lamp rules for the core (lamps.js): the bulb check lights the lamps the
 * game has no signal for, and ABS and traction control when the car
 * reports them, for a few seconds after the ignition is switched on.
 * @type {import("../../lamps.js").LampRules}
 */
export const LAMP_RULES = Object.freeze({
  bulbCheck: Object.freeze(["abs", "tc", "vsc", "trcOff", "airbag", "seatbelt", "door", "fuelFilter", "oilLevel"]),
});

/** The lamps drawn on one layer, as places for the lamp panel. @param {LampDef["on"]} on @returns {LampPlace[]} */
export const lampPlaces = (on) => LAMP_DEFS.filter((d) => d.on === on).map(({ on: _on, ...place }) => place);
