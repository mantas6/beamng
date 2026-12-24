// @ts-check
import { createUdpListener } from "./udp.js";

/**
 * OutGauge: the LiveForSpeed dashboard packet that BeamNG.drive can send
 * without any mod. Little-endian, 92 bytes, or 96 with a trailing int32 id.
 */

/** @typedef {import("../telemetry.js").PartialFrame} PartialFrame */

export const OUTGAUGE_SIZE = 92;
export const OUTGAUGE_SIZE_WITH_ID = 96;

/** Bits of the `flags` field. */
export const OG = Object.freeze({ TURBO: 8192, KM: 16384, BAR: 32768 });

/** Bits of the `dashLights` (lamp fitted) and `showLights` (lamp lit) masks. */
export const DL = Object.freeze({
  SHIFT: 1 << 0,
  FULLBEAM: 1 << 1,
  HANDBRAKE: 1 << 2,
  PITSPEED: 1 << 3,
  TC: 1 << 4,
  SIGNAL_L: 1 << 5,
  SIGNAL_R: 1 << 6,
  SIGNAL_ANY: 1 << 7,
  OILWARN: 1 << 8,
  BATTERY: 1 << 9,
  ABS: 1 << 10,
});

/** Frame lamp -> OutGauge bit. Lamps not listed cannot be reported. */
const LAMPS = /** @type {const} */ ([
  ["signalL", DL.SIGNAL_L],
  ["signalR", DL.SIGNAL_R],
  ["highBeam", DL.FULLBEAM],
  ["handbrake", DL.HANDBRAKE],
  ["oil", DL.OILWARN],
  ["battery", DL.BATTERY],
  ["abs", DL.ABS],
  ["tc", DL.TC],
]);

/** @param {number} gear OutGauge gear: 0 reverse, 1 neutral, 2 first, ... */
export function gearName(gear) {
  // Some BeamNG gearboxes have several reverse gears, which arrive as negatives.
  if (gear <= 0) return "R";
  return gear === 1 ? "N" : String(gear - 1);
}

/**
 * Decode one OutGauge datagram. Returns null for anything that is not a
 * 92/96-byte packet, and for the all-zero packet BeamNG sends while a vehicle
 * is still initialising. Never throws.
 *
 * Not available from OutGauge and therefore left out: maxRpm, idleRpm,
 * odometer, ignition, fuelType, vehicle and the lowBeam, fog, hazard,
 * checkEngine, lowFuel, cruise, oilLevel, doorAjar, brakeFault, engineFault,
 * tyre, fourWd, lowRange and escOff lamps (OutGauge has no bits for these).
 *
 * @param {unknown} buf
 * @returns {PartialFrame|null}
 */
export function parseOutGauge(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  if (buf.length !== OUTGAUGE_SIZE && buf.length !== OUTGAUGE_SIZE_WITH_ID) return null;
  if (buf.readUInt32LE(4) === 0) return null;

  const dashLights = buf.readUInt32LE(40);
  const showLights = buf.readUInt32LE(44);
  /** @type {Record<string, boolean|null>} */
  const lamps = {};
  for (const [key, bit] of LAMPS) lamps[key] = dashLights & bit ? (showLights & bit) !== 0 : null;

  return {
    gear: gearName(buf.readInt8(10)),
    // Wheel speed, may be slightly negative when rolling back or noisy at rest.
    speed: Math.abs(buf.readFloatLE(12)) * 3.6,
    rpm: buf.readFloatLE(16),
    boost: buf.readFloatLE(20),
    waterTemp: buf.readFloatLE(24),
    fuel: buf.readFloatLE(28),
    oilTemp: buf.readFloatLE(36),
    throttle: buf.readFloatLE(48),
    brake: buf.readFloatLE(52),
    clutch: buf.readFloatLE(56),
    // BeamNG lights the battery lamp exactly when the engine is not running.
    engineRunning: lamps.battery === null ? null : !lamps.battery,
    lamps,
  };
}

/**
 * @typedef {object} OutGaugeFields
 * Raw packet fields, in OutGauge units (speed m/s, gear 0=R 1=N 2=1st).
 * @property {number} [time]
 * @property {string} [car]
 * @property {number} [flags]
 * @property {number} [gear]
 * @property {number} [plid]
 * @property {number} [speed]
 * @property {number} [rpm]
 * @property {number} [turbo]
 * @property {number} [engTemp]
 * @property {number} [fuel]
 * @property {number} [oilPressure]
 * @property {number} [oilTemp]
 * @property {number} [dashLights]
 * @property {number} [showLights]
 * @property {number} [throttle]
 * @property {number} [brake]
 * @property {number} [clutch]
 * @property {string} [display1]
 * @property {string} [display2]
 * @property {number} [id]  when given, a 96-byte packet is produced
 */

/**
 * Build an OutGauge packet (used by the dev sender script and tests).
 * Defaults mimic BeamNG: car "beam", km/h and bar flags.
 * @param {OutGaugeFields} f
 * @returns {Buffer}
 */
export function encodeOutGauge(f = {}) {
  const buf = Buffer.alloc(f.id === undefined ? OUTGAUGE_SIZE : OUTGAUGE_SIZE_WITH_ID);
  buf.writeUInt32LE(f.time ?? 0, 0);
  buf.write(f.car ?? "beam", 4, 4, "latin1");
  buf.writeUInt16LE(f.flags ?? OG.KM | OG.BAR, 8);
  buf.writeInt8(f.gear ?? 1, 10);
  buf.writeInt8(f.plid ?? 0, 11);
  buf.writeFloatLE(f.speed ?? 0, 12);
  buf.writeFloatLE(f.rpm ?? 0, 16);
  buf.writeFloatLE(f.turbo ?? 0, 20);
  buf.writeFloatLE(f.engTemp ?? 0, 24);
  buf.writeFloatLE(f.fuel ?? 0, 28);
  buf.writeFloatLE(f.oilPressure ?? 0, 32);
  buf.writeFloatLE(f.oilTemp ?? 0, 36);
  buf.writeUInt32LE(f.dashLights ?? 0, 40);
  buf.writeUInt32LE(f.showLights ?? 0, 44);
  buf.writeFloatLE(f.throttle ?? 0, 48);
  buf.writeFloatLE(f.brake ?? 0, 52);
  buf.writeFloatLE(f.clutch ?? 0, 56);
  buf.write(f.display1 ?? "", 60, 16, "latin1");
  buf.write(f.display2 ?? "", 76, 16, "latin1");
  if (f.id !== undefined) buf.writeInt32LE(f.id, 92);
  return buf;
}

/**
 * Listens for OutGauge packets on `port` while `settings.outgauge.enabled`
 * and pushes them to the hub as the "outgauge" source.
 *
 * @param {object} opts
 * @param {import("../telemetry.js").Hub} opts.hub
 * @param {number} opts.port  UDP port
 * @param {import("../settings.js").SettingsStore | { get: () => any, onChange: (fn: () => void) => () => void }} opts.settings
 * @param {{ log: (...args: any[]) => void, error: (...args: any[]) => void }} [opts.log]
 */
export function createOutGaugeSource({ hub, settings, port, log = console }) {
  return createUdpListener({
    name: "outgauge",
    port,
    settings,
    log,
    onMessage(msg) {
      const partial = parseOutGauge(msg);
      if (partial) hub.push("outgauge", partial);
    },
    onStop: () => hub.reset("outgauge"),
  });
}
