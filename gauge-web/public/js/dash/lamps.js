// @ts-check
/**
 * Warning and indicator lamps, no DOM, shared by every style: which lamps
 * are lit for a frame (with the bulb check after the ignition comes on),
 * how bright an incandescent bulb is while it switches, and whether the
 * dash illumination is wanted.
 */

/**
 * Every lamp signal `resolveLamps` reports. Styles place pictograms for
 * these ids (e.g. styles/carina/lamps.js); a lamp with a new signal needs a
 * rule here first.
 */
export const LAMP_IDS = Object.freeze([
  "signalL", "signalR", "fog", "highBeam", "lowBeam", "tc", "abs", "checkEngine", "oil", "battery", "handbrake", "lowFuel",
  "cruise", "oilLevel", "doorAjar", "tyre", "fourWd", "lowRange", "escOff",
]);

/** Wired past the ignition switch on a real car: turn signals / hazards and the headlamp indicators. */
const UNSWITCHED = new Set(["signalL", "signalR", "lowBeam", "highBeam"]);
/** Lamps taken from the frame's lamp bits as they are. */
const FROM_FRAME = [
  "signalL", "signalR", "lowBeam", "highBeam", "fog", "handbrake", "oil", "battery", "checkEngine", "abs", "tc", "cruise", "oilLevel",
  "doorAjar", "tyre", "fourWd", "lowRange", "escOff",
];
/**
 * Lamps that also light for a second signal, as on a real cluster: the brake
 * warning for a brake failure as well as the parking brake, check engine for
 * engine damage the game tracks as well as its own check engine value.
 */
const ALSO_LIT_BY = Object.freeze({ handbrake: "brakeFault", checkEngine: "engineFault" });

/** Low-fuel lamp derived from the fuel level when the source has no lamp bit (fraction of the tank). */
export const LOW_FUEL = Object.freeze({ on: 0.1, off: 0.13 });

/**
 * Bulb check: how long, ms, the lamps a style lists in `LampRules.bulbCheck`
 * stay lit from the moment the ignition comes on, as a cluster tests its
 * bulbs. Lamps the frame has on stay on afterwards.
 */
export const BULB_CHECK_MS = 3000;

/**
 * @typedef {object} LampRules
 * Lamp behaviour a style opts into (DashStyle.lampRules).
 * @property {readonly string[]} [bulbCheck]  lamp ids the bulb check lights (none if absent)
 */

/**
 * @typedef {object} LampMemory
 * State carried between frames.
 * @property {boolean} lowFuel            the derived low-fuel lamp (its hysteresis)
 * @property {string|null} source         source of the previous frame; null: none since (re)starting
 * @property {boolean|null} ignitionOn    the previous frame's ignition at "on" or beyond; null: unknown
 * @property {number|null} checkFrom      ms, start of the running bulb check; null: none running
 */

/** @returns {LampMemory} */
export function initialLampMemory() {
  return { lowFuel: false, source: null, ignitionOn: null, checkFrom: null };
}

/**
 * Whether a bulb check is running, so the lamps need resolving again when it
 * runs out even if no frame arrives. @param {LampMemory} memory
 */
export const bulbCheckRunning = (memory) => memory.checkFrom !== null;

/**
 * Light the bulb-check lamps on top of resolved lamp states (in place).
 * @param {Record<string, boolean>} lamps @param {LampRules} [rules]
 */
export function lightBulbCheck(lamps, rules = {}) {
  for (const id of rules.bulbCheck ?? []) if (id in lamps) lamps[id] = true;
  return lamps;
}

/**
 * @typedef {object} LampFrame
 * @property {string|null} source
 * @property {number|null} [ignition]
 * @property {number} [fuel]
 * @property {Record<string, boolean|null>} [lamps]
 */

/**
 * The full set of lamp states for a frame. Pure: the memory goes in and
 * comes out, and `now` is the dashboard's clock.
 *
 * - Lamp bits are true / false / null; null (the source cannot report the
 *   lamp, or the car lacks it) stays dark. Exception: a null low-fuel bit is
 *   derived from the fuel level with hysteresis.
 * - The brake lamp (`handbrake`) also lights for `brakeFault`, and
 *   `checkEngine` also for `engineFault`.
 * - With the ignition off or at accessory only the turn signals / hazards and
 *   the headlamp indicators can light; with no signal nothing does. With the
 *   ignition unknown (null, OutGauge) the bits are trusted as they are.
 * - Bulb check: when the ignition reaches on (2) or starting (3) from off or
 *   accessory, the lamps in `rules.bulbCheck` light for BULB_CHECK_MS
 *   whatever their bits say (unknown ones too), the engine starting or not.
 *   It needs a known edge between two frames of the same source: not on the
 *   first frame after (re)connecting, a gap in the signal or a change of
 *   source, and never with an unknown ignition. The ignition leaving on, or
 *   becoming unknown, ends it at once; coming on again starts a full one.
 *
 * @param {LampFrame|null} frame
 * @param {number} now ms
 * @param {LampMemory} memory
 * @param {LampRules} [rules]  the mounted style's
 * @returns {{ lamps: Record<string, boolean>, memory: LampMemory }}
 */
export function resolveLamps(frame, now, memory, rules = {}) {
  /** @type {Record<string, boolean>} */
  const lamps = {};
  for (const id of LAMP_IDS) lamps[id] = false;
  if (!frame || frame.source == null) return { lamps, memory: initialLampMemory() };

  const bits = frame.lamps ?? {};
  const ign = frame.ignition ?? null;
  const powered = ign === null || ign >= 2;
  for (const id of FROM_FRAME) lamps[id] = bits[id] === true && (powered || UNSWITCHED.has(id));
  for (const [id, other] of Object.entries(ALSO_LIT_BY)) lamps[id] ||= bits[other] === true && powered;

  const fuel = frame.fuel ?? 1;
  const lowFuel = memory.lowFuel ? fuel < LOW_FUEL.off : fuel < LOW_FUEL.on;
  lamps.lowFuel = powered && (bits.lowFuel == null ? lowFuel : bits.lowFuel === true);

  const ignitionOn = ign === null ? null : ign >= 2;
  const sameSource = memory.source === frame.source;
  let checkFrom = ignitionOn && sameSource ? memory.checkFrom : null;
  if (ignitionOn && sameSource && memory.ignitionOn === false) checkFrom = now;
  if (checkFrom !== null && now - checkFrom >= BULB_CHECK_MS) checkFrom = null;
  if (checkFrom !== null) lightBulbCheck(lamps, rules);

  return { lamps, memory: { lowFuel, source: frame.source, ignitionOn, checkFrom } };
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
