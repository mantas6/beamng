// @ts-check
/**
 * Warning and indicator lamps, no DOM, shared by every style: which lamps
 * are lit for a frame, how bright an incandescent bulb is while it
 * switches, and whether the dash illumination is wanted.
 */

/**
 * Every lamp signal `resolveLamps` reports. Styles place pictograms for
 * these ids (e.g. styles/carina/lamps.js); a lamp with a new signal needs a
 * rule here first.
 */
export const LAMP_IDS = Object.freeze([
  "signalL", "signalR", "fog", "highBeam", "lowBeam", "tc", "abs", "checkEngine", "oil", "battery", "handbrake", "lowFuel",
  "cruise", "oilLevel",
]);

/** Wired past the ignition switch on a real car: turn signals / hazards and the headlamp indicators. */
const UNSWITCHED = new Set(["signalL", "signalR", "lowBeam", "highBeam"]);
/** Lamps taken from the frame's lamp bits as they are. */
const FROM_FRAME = [
  "signalL", "signalR", "lowBeam", "highBeam", "fog", "handbrake", "oil", "battery", "checkEngine", "abs", "tc", "cruise", "oilLevel",
];

/** Low-fuel lamp derived from the fuel level when the source has no lamp bit (fraction of the tank). */
export const LOW_FUEL = Object.freeze({ on: 0.1, off: 0.13 });

/**
 * @typedef {object} LampMemory
 * State the derived low-fuel lamp carries between frames (its hysteresis).
 * @property {boolean} lowFuel
 */

/** @returns {LampMemory} */
export function initialLampMemory() {
  return { lowFuel: false };
}

/**
 * @typedef {object} LampFrame
 * @property {string|null} source
 * @property {number|null} [ignition]
 * @property {number} [fuel]
 * @property {Record<string, boolean|null>} [lamps]
 */

/**
 * The full set of lamp states for a frame. Pure: the derived low-fuel
 * lamp's memory goes in and comes out.
 *
 * - Lamp bits are true / false / null; null (the source cannot report the
 *   lamp, or the car lacks it) stays dark. Exception: a null low-fuel bit is
 *   derived from the fuel level with hysteresis.
 * - With the ignition off or at accessory only the turn signals / hazards and
 *   the headlamp indicators can light; with no signal nothing does. With the
 *   ignition unknown (null, OutGauge) the bits are trusted as they are.
 *
 * @param {LampFrame|null} frame
 * @param {LampMemory} memory
 * @returns {{ lamps: Record<string, boolean>, memory: LampMemory }}
 */
export function resolveLamps(frame, memory) {
  /** @type {Record<string, boolean>} */
  const lamps = {};
  for (const id of LAMP_IDS) lamps[id] = false;
  if (!frame || frame.source == null) return { lamps, memory: initialLampMemory() };

  const bits = frame.lamps ?? {};
  const ign = frame.ignition ?? null;
  const powered = ign === null || ign >= 2;
  for (const id of FROM_FRAME) lamps[id] = bits[id] === true && (powered || UNSWITCHED.has(id));

  const fuel = frame.fuel ?? 1;
  const next = { lowFuel: memory.lowFuel ? fuel < LOW_FUEL.off : fuel < LOW_FUEL.on };
  lamps.lowFuel = powered && (bits.lowFuel == null ? next.lowFuel : bits.lowFuel === true);

  return { lamps, memory: next };
}

/**
 * Incandescent bulb: brightness 0..1 approaches 1 (on) or 0 (off)
 * exponentially; the filament heats faster than it cools, so a blinking
 * lamp has a quick soft rise and a slightly slower tail.
 */
export const BULB = Object.freeze({ riseMs: 22, fallMs: 65 });
/** Dash illumination: a fade of a few hundred ms. */
export const ILLUMINATION_FADE = Object.freeze({ riseMs: 110, fallMs: 160 });
const SNAP = 0.003;

/**
 * Brightness after `dtMs` with the bulb switched `on`. Exact for any step
 * size, so it does not depend on the frame rate.
 * @param {number} level 0..1 @param {boolean} on @param {number} dtMs
 * @param {{ riseMs: number, fallMs: number }} [tuning]
 */
export function bulbStep(level, on, dtMs, tuning = BULB) {
  const target = on ? 1 : 0;
  if (!(dtMs > 0)) return level;
  const tau = level < target ? tuning.riseMs : tuning.fallMs;
  const next = target + (level - target) * Math.exp(-dtMs / tau);
  return Math.abs(next - target) < SNAP ? target : next;
}

/**
 * Whether the dash illumination is lit. `on` forces it; `auto` follows the
 * headlamps (unknown headlamp state counts as off) and, like the real
 * panel lights, needs power: off with the ignition off or without a signal.
 * @param {"auto"|"on"|"off"|string} setting
 * @param {LampFrame|null} frame
 */
export function illuminationWanted(setting, frame) {
  if (setting === "on") return true;
  if (setting === "off" || !frame || frame.source == null || frame.ignition === 0) return false;
  return frame.lamps?.lowBeam === true || frame.lamps?.highBeam === true;
}
