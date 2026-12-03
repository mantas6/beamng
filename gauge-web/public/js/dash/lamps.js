// @ts-check
/**
 * Warning and indicator lamps, no DOM, shared by every style: which lamps
 * are lit for a frame, how bright an incandescent bulb is while it
 * switches, and whether the dash illumination is wanted.
 */

/** @typedef {import("./variants.js").VariantName} VariantName */

/**
 * Every lamp signal `resolveLamps` reports. Styles place pictograms for
 * these ids (e.g. styles/carina/lamps.js); a lamp with a new signal needs a
 * rule here first. `glow` is synthesised (the game has no such signal).
 */
export const LAMP_IDS = Object.freeze([
  "signalL", "signalR", "fog", "highBeam", "lowBeam", "tc", "abs", "checkEngine", "oil", "glow", "battery", "handbrake", "lowFuel",
]);

/** Wired past the ignition switch on a real car: turn signals / hazards and the headlamp indicators. */
const UNSWITCHED = new Set(["signalL", "signalR", "lowBeam", "highBeam"]);
/** Lamps taken from the frame's lamp bits as they are. */
const FROM_FRAME = ["signalL", "signalR", "lowBeam", "highBeam", "fog", "handbrake", "oil", "battery", "checkEngine", "abs", "tc"];

/** Low-fuel lamp derived from the fuel level when the source has no lamp bit (fraction of the tank). */
export const LOW_FUEL = Object.freeze({ on: 0.1, off: 0.13 });

/**
 * Synthesised glow-plug lamp (6k only): after the ignition is switched on with
 * the engine stopped it stays lit for a time that depends on the coolant
 * temperature, interpolated between these points; it goes out as soon as the
 * engine runs or the ignition is switched off.
 */
export const GLOW = Object.freeze({ coldC: -10, coldS: 8, hotC: 70, hotS: 0.8 });

/** Engine counts as running above this when the source cannot say. */
const RUNNING_RPM = 300;

/**
 * @typedef {object} LampMemory
 * State the synthesised lamps carry between frames.
 * @property {boolean|null} ignitionOn  null: unknown (no frame yet, or no signal)
 * @property {number} glowUntil         ms
 * @property {boolean} lowFuel
 */

/** @returns {LampMemory} */
export function initialLampMemory() {
  return { ignitionOn: null, glowUntil: -Infinity, lowFuel: false };
}

/** @param {number} c deg C @returns {number} s */
export function glowSeconds(c) {
  const t = Math.min(1, Math.max(0, ((Number.isFinite(c) ? c : 20) - GLOW.coldC) / (GLOW.hotC - GLOW.coldC)));
  return GLOW.coldS * (1 - t) + GLOW.hotS * t;
}

/**
 * @typedef {object} LampFrame
 * @property {string|null} source
 * @property {number|null} [ignition]
 * @property {boolean|null} [engineRunning]
 * @property {number} [rpm]
 * @property {number} [fuel]
 * @property {number} [waterTemp]
 * @property {Record<string, boolean|null>} [lamps]
 */

/**
 * The full set of lamp states for a frame. Pure: the synthesised lamps'
 * memory goes in and comes out.
 *
 * - Lamp bits are true / false / null; null (the source cannot report the
 *   lamp, or the car lacks it) stays dark. Exception: a null low-fuel bit is
 *   derived from the fuel level with hysteresis.
 * - With the ignition off or at accessory only the turn signals / hazards and
 *   the headlamp indicators can light; with no signal nothing does. With the
 *   ignition unknown (null, OutGauge) the bits are trusted as they are.
 *
 * @param {LampFrame|null} frame
 * @param {VariantName} variant
 * @param {number} now ms
 * @param {LampMemory} memory
 * @returns {{ lamps: Record<string, boolean>, memory: LampMemory }}
 */
export function resolveLamps(frame, variant, now, memory) {
  /** @type {Record<string, boolean>} */
  const lamps = {};
  for (const id of LAMP_IDS) lamps[id] = false;
  if (!frame || frame.source == null) return { lamps, memory: initialLampMemory() };

  const bits = frame.lamps ?? {};
  const ign = frame.ignition ?? null;
  const powered = ign === null || ign >= 2;
  const running = frame.engineRunning ?? (frame.rpm ?? 0) > RUNNING_RPM;
  for (const id of FROM_FRAME) lamps[id] = bits[id] === true && (powered || UNSWITCHED.has(id));

  const next = { ...memory };

  const fuel = frame.fuel ?? 1;
  next.lowFuel = memory.lowFuel ? fuel < LOW_FUEL.off : fuel < LOW_FUEL.on;
  lamps.lowFuel = powered && (bits.lowFuel == null ? next.lowFuel : bits.lowFuel === true);

  // Glow plugs: start a pre-heat on the off -> on edge of a known ignition.
  const ignitionOn = ign === null ? null : ign >= 2;
  if (ignitionOn && memory.ignitionOn === false && !running) next.glowUntil = now + glowSeconds(frame.waterTemp ?? NaN) * 1000;
  if (!ignitionOn || running) next.glowUntil = -Infinity;
  next.ignitionOn = ignitionOn;
  lamps.glow = variant === "6k" && now < next.glowUntil;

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
