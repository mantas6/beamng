// @ts-check
import { isNavDatagram, parseNavDatagram } from "./nav.js";
import { createUdpListener } from "./udp.js";

/**
 * The gauge-web BeamNG mod packet (mods/gaugeweb/lua/vehicle/protocols/gaugeweb.lua).
 * Little-endian, naturally aligned without padding. Version 2 is 160 bytes;
 * version 1 (mods installed before the outside temperature was added) is the
 * same up to offset 152 and ends there. Both are accepted; the version field
 * and the size must agree.
 *
 *   off type      field
 *     0 char[4]   magic "GWEB"
 *     4 uint32    version (1 or 2)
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
 *    64 uint32    lampsAvailable (MOD_LAMP bits; unknown bits are ignored)
 *    68 uint32    lampsOn
 *    72 uint32    flags (MOD_FLAG bits)
 *    76 int32     gearIndex (< 0 reverse, 0 neutral)
 *    80 int8      ignition 0 off, 1 accessory, 2 on, 3 starting, -1 unknown
 *    81 int8      engineRunning 0/1, -1 unknown
 *    82 char[6]   gear name, NUL-terminated
 *    88 char[16]  fuel type
 *   104 char[48]  vehicle "<model>" or "<model>/<config>"
 *                 -- version 1 ends here (152 bytes) --
 *   152 float     ambientTemp, outside air, C (below -200 = unknown;
 *                 the mod sends MOD_AMBIENT_UNKNOWN)
 *   156 float     reserved (0), keeps the size a multiple of 8
 */

/** @typedef {import("../telemetry.js").PartialFrame} PartialFrame */

export const MOD_MAGIC = "GWEB";
/** Current protocol version, sent by the mod in this repository. */
export const MOD_VERSION = 2;
export const MOD_SIZE = 160;
/** Packet size per accepted protocol version. */
export const MOD_SIZES = Object.freeze({ 1: 152, 2: 160 });
/** ambientTemp sentinel for "unknown"; the parser treats anything below -200 C as unknown. */
export const MOD_AMBIENT_UNKNOWN = -1000;

export const MOD_FLAG = Object.freeze({ WHEELSPEED: 1, AIRSPEED: 2 });

/**
 * Frame lamp -> bit, in bit order. A lamp added later takes the next free
 * bit within the same packet version: an older mod leaves its available bit
 * clear (the lamp is unknown, so dark), and an older server ignores it.
 * `cruise`, then `oilLevel`, then `doorAjar` to `escOff` came after
 * `ambientTemp`, still in version 2 and its size, so a newer mod also works
 * with an older server (which ignores the bits it does not know).
 */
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
  cruise: 1 << 13,
  oilLevel: 1 << 14,
  doorAjar: 1 << 15,
  brakeFault: 1 << 16,
  engineFault: 1 << 17,
  tyre: 1 << 18,
  fourWd: 1 << 19,
  lowRange: 1 << 20,
  escOff: 1 << 21,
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
 * Decode one mod datagram, version 1 or 2. Returns null for anything with the
 * wrong magic, an unknown version or a size that does not match its version
 * (including the zeroed packet sent while a vehicle is initialising). Version 1
 * packets carry no outside temperature, so `ambientTemp` is left out (and the
 * frame keeps it null). Never throws.
 *
 * @param {unknown} buf
 * @returns {PartialFrame|null}
 */
export function parseModPacket(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return null;
  if (buf.toString("latin1", 0, 4) !== MOD_MAGIC) return null;
  const version = buf.readUInt32LE(4);
  if (buf.length !== /** @type {Record<number, number>} */ (MOD_SIZES)[version]) return null;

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

  /** @type {PartialFrame} */
  const extra = {};
  if (version >= 2) {
    const ambient = buf.readFloatLE(152);
    extra.ambientTemp = Number.isFinite(ambient) && ambient >= -200 ? ambient : null;
  }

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
    ...extra,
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
 * @property {number} [ambientTemp]  C; omitted = unknown (sentinel)
 * @property {1|2} [version]         protocol version to encode (default 2)
 */

/**
 * Build a mod packet (used by the dev sender script and tests).
 * @param {ModFields} f
 * @returns {Buffer}
 */
export function encodeModPacket(f = {}) {
  const version = f.version ?? MOD_VERSION;
  const buf = Buffer.alloc(MOD_SIZES[version]);
  buf.write(MOD_MAGIC, 0, 4, "latin1");
  buf.writeUInt32LE(version, 4);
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
  if (version >= 2) buf.writeFloatLE(f.ambientTemp ?? MOD_AMBIENT_UNKNOWN, 152);
  return buf;
}

/**
 * Listens for mod packets on `port` while `settings.mod.enabled` and pushes
 * them to the hub as the "mod" source. The mod's navigation datagrams
 * (nav.js) come to the same port and go to the nav state.
 *
 * @param {object} opts
 * @param {import("../telemetry.js").Hub} opts.hub
 * @param {import("../nav.js").Nav} [opts.nav]
 * @param {number} opts.port  UDP port
 * @param {import("../settings.js").SettingsStore | { get: () => any, onChange: (fn: () => void) => () => void }} opts.settings
 * @param {{ log: (...args: any[]) => void, error: (...args: any[]) => void }} [opts.log]
 */
export function createModSource({ hub, nav, settings, port, log = console }) {
  return createUdpListener({
    name: "mod",
    port,
    settings,
    log,
    onMessage(msg) {
      if (isNavDatagram(msg)) {
        const message = parseNavDatagram(msg);
        if (message) nav?.push("mod", message);
        return;
      }
      const partial = parseModPacket(msg);
      if (partial) hub.push("mod", partial);
    },
    onStop() {
      hub.reset("mod");
      nav?.reset("mod");
    },
  });
}
