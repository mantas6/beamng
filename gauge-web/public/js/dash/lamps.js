// @ts-check
/**
 * Warning and indicator lamps, no DOM: which lamps are lit for a frame, how
 * bright an incandescent bulb is while it switches, and whether the dash
 * illumination is on.
 */

/** @typedef {import("./variants.js").VariantName} VariantName */

/**
 * @typedef {object} LampDef
 * @property {string} id
 * @property {string} icon       pictogram name (icons.js)
 * @property {"red"|"amber"|"green"|"blue"} color
 * @property {[string, string|number]} slot  SLOTS group and key/index in it (layout.js)
 * @property {boolean} [mirror]  draw the pictogram mirrored
 * @property {VariantName} [only] the lamp exists on this variant only
 * @property {boolean} [synthesised] the game has no such signal; derived here
 */

/**
 * Every lamp in a slot. ECONOMY is the lamp printed on the 8k tachometer face
 * and is not listed here (no slot), but `resolveLamps` drives it too.
 * @type {readonly LampDef[]}
 */
export const LAMP_DEFS = Object.freeze([
  { id: "signalL", icon: "arrow", color: "green", slot: ["signals", "left"] },
  { id: "signalR", icon: "arrow", color: "green", slot: ["signals", "right"], mirror: true },
  // Headlamps, top left
  { id: "fog", icon: "fog", color: "green", slot: ["topLeft", 0] },
  { id: "highBeam", icon: "highBeam", color: "blue", slot: ["topLeft", 1] },
  { id: "lowBeam", icon: "lowBeam", color: "green", slot: ["topLeft", 2] },
  // Amber system faults, top right
  { id: "tc", icon: "skid", color: "amber", slot: ["topRight", 0] },
  { id: "abs", icon: "abs", color: "amber", slot: ["topRight", 1] },
  { id: "checkEngine", icon: "engine", color: "amber", slot: ["topRight", 2] },
  // Engine start lamps, bottom left: lit with the ignition on until the engine runs
  { id: "oil", icon: "oil", color: "red", slot: ["bottomLeft", 0] },
  { id: "glow", icon: "glow", color: "amber", slot: ["bottomLeft", 1], only: "6k", synthesised: true },
  { id: "battery", icon: "battery", color: "red", slot: ["bottomLeft", 2] },
  // Parking brake and low fuel, bottom right
  { id: "handbrake", icon: "parkingBrake", color: "red", slot: ["bottomRight", 0] },
  { id: "lowFuel", icon: "fuel", color: "amber", slot: ["bottomRight", 2] },
]);

/** Every lamp `resolveLamps` reports, ECONOMY included. */
export const LAMP_IDS = Object.freeze([...LAMP_DEFS.map((l) => l.id), "economy"]);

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

/**
 * Synthesised ECONOMY lamp (8k). The real one is a manifold-vacuum switch: lit
 * at light load while driving. It lights after the "on" conditions have held
 * for `onDelayS` and goes out at once when an "off" threshold is crossed; the
 * gaps between the thresholds stop it flickering.
 */
export const ECONOMY = Object.freeze({
  onKmh: 20, offKmh: 12, onThrottle: 0.3, offThrottle: 0.42, onDelayS: 0.6,
});

/** Engine counts as running above this when the source cannot say. */
const RUNNING_RPM = 300;

/**
 * @typedef {object} LampMemory
 * State the synthesised lamps carry between frames.
 * @property {boolean|null} ignitionOn  null: unknown (no frame yet, or no signal)
 * @property {number} glowUntil         ms
 * @property {boolean} lowFuel
 * @property {boolean} economy
 * @property {number|null} economySince ms the "on" conditions have held since
 */

/** @returns {LampMemory} */
export function initialLampMemory() {
  return { ignitionOn: null, glowUntil: -Infinity, lowFuel: false, economy: false, economySince: null };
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
 * @property {number} [speed]
 * @property {number} [throttle]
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

  // ECONOMY: light load while moving, with threshold and time hysteresis.
  const speed = frame.speed ?? 0, throttle = frame.throttle ?? 0;
  if (!powered || !running || speed < ECONOMY.offKmh || throttle > ECONOMY.offThrottle) {
    next.economy = false;
    next.economySince = null;
  } else if (!memory.economy) {
    const onCond = speed >= ECONOMY.onKmh && throttle <= ECONOMY.onThrottle;
    next.economySince = onCond ? memory.economySince ?? now : null;
    next.economy = onCond && now - /** @type {number} */ (next.economySince) >= ECONOMY.onDelayS * 1000;
  }
  lamps.economy = variant === "8k" && next.economy;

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
