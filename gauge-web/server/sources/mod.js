// @ts-check
import { createUdpListener } from "./udp.js";

/**
 * The gauge-web BeamNG mod packet (mod/lua/vehicle/protocols/gaugeweb.lua).
 * Little-endian, naturally aligned without padding, 152 bytes:
 *
 *   off type      field
 *     0 char[4]   magic "GWEB"
 *     4 uint32    version (1)
 *     8 double    odometer, m (negative = unknown)
 *    16 float     wheelSpeed, m/s (valid when flags & 1)
 *    20 float     airSpeed, m/s (valid when flags & 2)
 *    24 float     rpm
 *    28 float     maxRpm (0 = unknown)
 *    32 float     idleRpm (0 = unknown)
 *    36 float     fuel 0..1
 *    40 float     waterTemp, C
 *    44 float     oilTemp, C
 *    48 float     boost, bar
 *    52 float     throttle 0..1
 *    56 float     brake 0..1
 *    60 float     clutch 0..1
 *    64 uint32    lampsAvailable (MOD_LAMP bits)
 *    68 uint32    lampsOn
 *    72 uint32    flags (MOD_FLAG bits)
 *    76 int32     gearIndex (< 0 reverse, 0 neutral)
 *    80 int8      ignition 0 off, 1 accessory, 2 on, 3 starting, -1 unknown
 *    81 int8      engineRunning 0/1, -1 unknown
 *    82 char[6]   gear name, NUL-terminated
 *    88 char[16]  fuel type
 *   104 char[48]  vehicle "<model>" or "<model>/<config>"
 */

/** @typedef {import("../telemetry.js").PartialFrame} PartialFrame */

export const MOD_MAGIC = "GWEB";
export const MOD_VERSION = 1;
export const MOD_SIZE = 152;

export const MOD_FLAG = Object.freeze({ WHEELSPEED: 1, AIRSPEED: 2 });

/** Frame lamp -> bit, in bit order. */
export const MOD_LAMP = Object.freeze({
  signalL: 1 << 0,
  signalR: 1 << 1,
  hazard: 1 << 2,
  lowBeam: 1 << 3,
  highBeam: 1 << 4,
  fog: 1 << 5,
  handbrake: 1 << 6,
  oil: 1 << 7,
  battery: 1 << 8,
  checkEngine: 1 << 9,
  lowFuel: 1 << 10,
  abs: 1 << 11,
  tc: 1 << 12,
});

/** @param {Buffer} buf @param {number} start @param {number} size */
function readString(buf, start, size) {
  const end = buf.indexOf(0, start);
  return buf.toString("latin1", start, end === -1 || end > start + size ? start + size : end);
}

/** @param {number} gearIndex */
function gearFromIndex(gearIndex) {
  if (gearIndex < 0) return "R";
  return gearIndex === 0 ? "N" : String(gearIndex);
}

/**
 * Decode one mod datagram. Returns null for anything with the wrong size,
 * magic or version (including the zeroed packet sent while a vehicle is
 * initialising). Never throws.
 *
 * @param {unknown} buf
 * @returns {PartialFrame|null}
 */
export function parseModPacket(buf) {
  if (!Buffer.isBuffer(buf) || buf.length !== MOD_SIZE) return null;
  if (buf.toString("latin1", 0, 4) !== MOD_MAGIC || buf.readUInt32LE(4) !== MOD_VERSION) return null;

  const flags = buf.readUInt32LE(72);
  const wheel = flags & MOD_FLAG.WHEELSPEED ? buf.readFloatLE(16) : null;
  const air = flags & MOD_FLAG.AIRSPEED ? buf.readFloatLE(20) : null;
  const speedMs = wheel ?? air ?? 0;

  const available = buf.readUInt32LE(64);
  const on = buf.readUInt32LE(68);
  /** @type {Record<string, boolean|null>} */
  const lamps = {};
  for (const [key, bit] of Object.entries(MOD_LAMP)) lamps[key] = available & bit ? (on & bit) !== 0 : null;

  const odometer = buf.readDoubleLE(8);
  const maxRpm = buf.readFloatLE(28);
  const idleRpm = buf.readFloatLE(32);
  const ignition = buf.readInt8(80);
  const running = buf.readInt8(81);
  const gear = readString(buf, 82, 6);
  const fuelType = readString(buf, 88, 16);
  const vehicle = readString(buf, 104, 48);

  return {
    speed: Math.abs(speedMs) * 3.6,
    rpm: buf.readFloatLE(24),
    maxRpm: maxRpm > 0 ? maxRpm : null,
    idleRpm: idleRpm > 0 ? idleRpm : null,
    fuel: buf.readFloatLE(36),
    waterTemp: buf.readFloatLE(40),
    oilTemp: buf.readFloatLE(44),
    boost: buf.readFloatLE(48),
    throttle: buf.readFloatLE(52),
    brake: buf.readFloatLE(56),
    clutch: buf.readFloatLE(60),
    gear: gear || gearFromIndex(buf.readInt32LE(76)),
    odometer: odometer >= 0 && Number.isFinite(odometer) ? odometer / 1000 : null,
    ignition: ignition >= 0 && ignition <= 3 ? /** @type {0|1|2|3} */ (ignition) : null,
    engineRunning: running === 0 || running === 1 ? running === 1 : null,
    fuelType: fuelType || null,
    vehicle: vehicle || null,
    lamps,
  };
}

/**
 * @typedef {object} ModFields
 * Raw packet fields in packet units (m, m/s, bar). Omitted speeds are sent
 * as missing (flag bit clear).
 * @property {number} [odometer]
 * @property {number} [wheelSpeed]
 * @property {number} [airSpeed]
 * @property {number} [rpm]
 * @property {number} [maxRpm]
 * @property {number} [idleRpm]
 * @property {number} [fuel]
 * @property {number} [waterTemp]
 * @property {number} [oilTemp]
 * @property {number} [boost]
 * @property {number} [throttle]
 * @property {number} [brake]
 * @property {number} [clutch]
 * @property {number} [lampsAvailable]
 * @property {number} [lampsOn]
 * @property {number} [gearIndex]
 * @property {number} [ignition]
 * @property {number} [engineRunning]
 * @property {string} [gear]
 * @property {string} [fuelType]
 * @property {string} [vehicle]
 */

/**
 * Build a mod packet (used by the dev sender script and tests).
 * @param {ModFields} f
 * @returns {Buffer}
 */
export function encodeModPacket(f = {}) {
  const buf = Buffer.alloc(MOD_SIZE);
  buf.write(MOD_MAGIC, 0, 4, "latin1");
  buf.writeUInt32LE(MOD_VERSION, 4);
  buf.writeDoubleLE(f.odometer ?? -1, 8);
  let flags = 0;
  if (f.wheelSpeed !== undefined) {
    buf.writeFloatLE(f.wheelSpeed, 16);
    flags |= MOD_FLAG.WHEELSPEED;
  }
  if (f.airSpeed !== undefined) {
    buf.writeFloatLE(f.airSpeed, 20);
    flags |= MOD_FLAG.AIRSPEED;
  }
  buf.writeFloatLE(f.rpm ?? 0, 24);
  buf.writeFloatLE(f.maxRpm ?? 0, 28);
  buf.writeFloatLE(f.idleRpm ?? 0, 32);
  buf.writeFloatLE(f.fuel ?? 0, 36);
  buf.writeFloatLE(f.waterTemp ?? 0, 40);
  buf.writeFloatLE(f.oilTemp ?? 0, 44);
  buf.writeFloatLE(f.boost ?? 0, 48);
  buf.writeFloatLE(f.throttle ?? 0, 52);
  buf.writeFloatLE(f.brake ?? 0, 56);
  buf.writeFloatLE(f.clutch ?? 0, 60);
  buf.writeUInt32LE((f.lampsAvailable ?? 0) >>> 0, 64);
  buf.writeUInt32LE((f.lampsOn ?? 0) >>> 0, 68);
  buf.writeUInt32LE(flags, 72);
  buf.writeInt32LE(f.gearIndex ?? 0, 76);
  buf.writeInt8(f.ignition ?? -1, 80);
  buf.writeInt8(f.engineRunning ?? -1, 81);
  buf.write(f.gear ?? "", 82, 5, "latin1");
  buf.write(f.fuelType ?? "", 88, 15, "latin1");
  buf.write(f.vehicle ?? "", 104, 47, "latin1");
  return buf;
}

/**
 * Listens for mod packets on `settings.mod.port` and pushes them to the hub
 * as the "mod" source.
 *
 * @param {object} opts
 * @param {import("../telemetry.js").Hub} opts.hub
 * @param {import("../settings.js").SettingsStore | { get: () => any, onChange: (fn: () => void) => () => void }} opts.settings
 * @param {{ log: (...args: any[]) => void, error: (...args: any[]) => void }} [opts.log]
 */
export function createModSource({ hub, settings, log = console }) {
  return createUdpListener({
    name: "mod",
    settings,
    log,
    onMessage(msg) {
      const partial = parseModPacket(msg);
      if (partial) hub.push("mod", partial);
    },
    onStop: () => hub.reset("mod"),
  });
}
