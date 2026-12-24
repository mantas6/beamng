import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import dgram from "node:dgram";
import { EventEmitter } from "node:events";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  MOD_AMBIENT_UNKNOWN, MOD_LAMP, MOD_SIZE, createModSource, encodeModPacket, parseModPacket,
} from "../server/sources/mod.js";
import { createHub, normalise } from "../server/telemetry.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Packet built straight from the layout table, independent of encodeModPacket.
 * Version 2 (160 bytes) by default; version 1 is the same without the tail.
 */
function handBuilt(version = 2) {
  const b = Buffer.alloc(version === 1 ? 152 : 160);
  b.write("GWEB", 0, "latin1");
  b.writeUInt32LE(version, 4);
  b.writeDoubleLE(123456.5, 8);
  b.writeFloatLE(25, 16);
  b.writeFloatLE(24.5, 20);
  b.writeFloatLE(3500, 24);
  b.writeFloatLE(6500, 28);
  b.writeFloatLE(800, 32);
  b.writeFloatLE(0.5, 36);
  b.writeFloatLE(88, 40);
  b.writeFloatLE(97, 44);
  b.writeFloatLE(0.75, 48);
  b.writeFloatLE(0.25, 52);
  b.writeFloatLE(0.125, 56);
  b.writeFloatLE(0.375, 60);
  b.writeUInt32LE(0b000_1111_1111_1111, 64); // all but tc, cruise and oilLevel
  b.writeUInt32LE((1 << 0) | (1 << 3) | (1 << 6), 68); // signalL, lowBeam, handbrake
  b.writeUInt32LE(3, 72);
  b.writeInt32LE(3, 76);
  b.writeInt8(2, 80);
  b.writeInt8(1, 81);
  b.write("3", 82, "latin1");
  b.write("gasoline", 88, "latin1");
  b.write("sedan/base_M", 104, "latin1");
  if (version >= 2) {
    b.writeFloatLE(14.5, 152);
    b.writeFloatLE(0, 156); // reserved
  }
  return b;
}

/** What a version 1 packet decodes to: no outside temperature at all. */
const expectedV1 = () => {
  const { ambientTemp, ...rest } = EXPECTED;
  return rest;
};

const EXPECTED = {
  speed: 90,
  rpm: 3500,
  maxRpm: 6500,
  idleRpm: 800,
  fuel: 0.5,
  waterTemp: 88,
  oilTemp: 97,
  boost: 0.75,
  throttle: 0.25,
  brake: 0.125,
  clutch: 0.375,
  gear: "3",
  odometer: 123.4565,
  ignition: 2,
  engineRunning: true,
  fuelType: "gasoline",
  vehicle: "sedan/base_M",
  ambientTemp: 14.5,
  lamps: {
    signalL: true,
    signalR: false,
    hazard: false,
    lowBeam: true,
    highBeam: false,
    fog: false,
    handbrake: true,
    oil: false,
    battery: false,
    checkEngine: false,
    lowFuel: false,
    abs: false,
    tc: null,
    cruise: null,
    oilLevel: null,
    doorAjar: null,
    brakeFault: null,
    engineFault: null,
    tyre: null,
    fourWd: null,
    lowRange: null,
    escOff: null,
  },
};

/** The lamps added after the low oil level lamp, bits 15 to 21. */
const NEW_LAMPS = ["doorAjar", "brakeFault", "engineFault", "tyre", "fourWd", "lowRange", "escOff"];

describe("parseModPacket", () => {
  it("maps every field from the documented byte offsets", () => {
    assert.deepEqual(parseModPacket(handBuilt()), EXPECTED);
  });

  it("still accepts a version 1 packet from an older installed mod", () => {
    assert.deepEqual(parseModPacket(handBuilt(1)), expectedV1());
    const frame = normalise(parseModPacket(handBuilt(1)));
    assert.equal(frame.ambientTemp, null);
    assert.equal(frame.rpm, 3500);
  });

  it("reads the outside temperature at offset 152 and maps the sentinel to null", () => {
    const b = handBuilt();
    b.writeFloatLE(-7.25, 152);
    assert.equal(parseModPacket(b).ambientTemp, -7.25);
    b.writeFloatLE(-1000, 152);
    assert.equal(parseModPacket(b).ambientTemp, null);
    assert.equal(MOD_AMBIENT_UNKNOWN, -1000);
    b.writeFloatLE(Number.NaN, 152);
    assert.equal(parseModPacket(b).ambientTemp, null);
    b.writeFloatLE(31, 152);
    b.writeFloatLE(12345, 156); // reserved: ignored
    assert.deepEqual(parseModPacket(b), { ...EXPECTED, ambientTemp: 31 });
  });

  it("reads the cruise control lamp from bit 13 in the same version 2 packet", () => {
    assert.equal(MOD_LAMP.cruise, 1 << 13);
    const b = handBuilt();
    b.writeUInt32LE(b.readUInt32LE(64) | MOD_LAMP.cruise, 64);
    assert.equal(parseModPacket(b).lamps.cruise, false);
    b.writeUInt32LE(b.readUInt32LE(68) | MOD_LAMP.cruise, 68);
    assert.deepEqual(parseModPacket(b), { ...EXPECTED, lamps: { ...EXPECTED.lamps, cruise: true } });
    assert.equal(b.length, MOD_SIZE);
    assert.equal(b.readUInt32LE(4), 2);
  });

  it("leaves the cruise lamp unknown, so dark, for a mod sent before it existed", () => {
    // Older mods never set bit 13, whatever the version.
    for (const version of [1, 2]) {
      const frame = normalise(parseModPacket(handBuilt(version)));
      assert.equal(frame.lamps.cruise, null, `version ${version}`);
      assert.equal(frame.lamps.signalL, true);
    }
  });

  it("reads the low oil level lamp from bit 14 in the same version 2 packet", () => {
    assert.equal(MOD_LAMP.oilLevel, 1 << 14);
    const b = handBuilt();
    b.writeUInt32LE(b.readUInt32LE(64) | MOD_LAMP.oilLevel, 64);
    assert.equal(parseModPacket(b).lamps.oilLevel, false);
    b.writeUInt32LE(b.readUInt32LE(68) | MOD_LAMP.oilLevel, 68);
    assert.deepEqual(parseModPacket(b), { ...EXPECTED, lamps: { ...EXPECTED.lamps, oilLevel: true } });
    assert.equal(b.length, MOD_SIZE);
    assert.equal(b.readUInt32LE(4), 2);
  });

  it("leaves the oil level lamp unknown, so dark, for a mod sent before it existed", () => {
    // Older mods never set bit 14, whatever the version; one with the cruise bit is the previous one.
    const previous = handBuilt();
    previous.writeUInt32LE(previous.readUInt32LE(64) | MOD_LAMP.cruise, 64);
    previous.writeUInt32LE(previous.readUInt32LE(68) | MOD_LAMP.cruise, 68);
    for (const b of [handBuilt(1), handBuilt(), previous]) {
      const frame = normalise(parseModPacket(b));
      assert.equal(frame.lamps.oilLevel, null);
      assert.equal(frame.lamps.signalL, true);
    }
    assert.equal(normalise(parseModPacket(previous)).lamps.cruise, true);
  });

  it("reads the door, fault, tyre, drivetrain and stability lamps from bits 15 to 21 in the same version 2 packet", () => {
    assert.deepEqual(NEW_LAMPS.map((id) => Math.log2(MOD_LAMP[id])), [15, 16, 17, 18, 19, 20, 21]);
    for (const id of NEW_LAMPS) {
      const b = handBuilt();
      b.writeUInt32LE(b.readUInt32LE(64) | MOD_LAMP[id], 64);
      assert.deepEqual(parseModPacket(b), { ...EXPECTED, lamps: { ...EXPECTED.lamps, [id]: false } }, id);
      b.writeUInt32LE(b.readUInt32LE(68) | MOD_LAMP[id], 68);
      assert.deepEqual(parseModPacket(b), { ...EXPECTED, lamps: { ...EXPECTED.lamps, [id]: true } }, id);
      assert.equal(b.length, MOD_SIZE);
      assert.equal(b.readUInt32LE(4), 2);
    }
  });

  it("leaves the new lamps unknown, so dark, for a mod sent before they existed", () => {
    // The previous mod sets bits 0 to 14 and never 15 to 21.
    const previous = handBuilt();
    previous.writeUInt32LE(0x7fff, 64);
    previous.writeUInt32LE(previous.readUInt32LE(68) | MOD_LAMP.cruise | MOD_LAMP.oilLevel, 68);
    for (const b of [handBuilt(1), handBuilt(), previous]) {
      const frame = normalise(parseModPacket(b));
      for (const id of NEW_LAMPS) assert.equal(frame.lamps[id], null, id);
      assert.equal(frame.lamps.handbrake, true);
    }
    const frame = normalise(parseModPacket(previous));
    assert.equal(frame.lamps.oilLevel, true);
    assert.equal(frame.lamps.checkEngine, false);
  });

  it("ignores lamp bits it does not know", () => {
    const b = handBuilt();
    b.writeUInt32LE((0xffc00000 | b.readUInt32LE(64)) >>> 0, 64);
    b.writeUInt32LE((0xffc00000 | b.readUInt32LE(68)) >>> 0, 68);
    assert.deepEqual(Object.keys(parseModPacket(b).lamps), Object.keys(MOD_LAMP));
    assert.deepEqual(parseModPacket(b), EXPECTED);
  });

  const FIELDS = {
    odometer: 123456.5, wheelSpeed: 25, airSpeed: 24.5, rpm: 3500, maxRpm: 6500, idleRpm: 800,
    fuel: 0.5, waterTemp: 88, oilTemp: 97, boost: 0.75, throttle: 0.25, brake: 0.125, clutch: 0.375,
    lampsAvailable: 0xfff, lampsOn: MOD_LAMP.signalL | MOD_LAMP.lowBeam | MOD_LAMP.handbrake,
    gearIndex: 3, ignition: 2, engineRunning: 1, gear: "3", fuelType: "gasoline", vehicle: "sedan/base_M",
  };

  it("agrees with encodeModPacket", () => {
    const encoded = encodeModPacket({ ...FIELDS, ambientTemp: 14.5 });
    assert.equal(encoded.length, MOD_SIZE);
    assert.deepEqual(encoded, handBuilt());
    assert.deepEqual(encodeModPacket({ ...FIELDS, version: 1 }), handBuilt(1));
    assert.equal(parseModPacket(encodeModPacket(FIELDS)).ambientTemp, null, "omitted = unknown");
    const all = Object.values(MOD_LAMP).reduce((a, b) => a | b, 0);
    const cruising = parseModPacket(encodeModPacket({ ...FIELDS, lampsAvailable: all, lampsOn: MOD_LAMP.cruise }));
    assert.equal(cruising.lamps.cruise, true);
    assert.equal(cruising.lamps.tc, false);
    assert.equal(parseModPacket(encodeModPacket({ ...FIELDS, lampsAvailable: all, lampsOn: 0 })).lamps.cruise, false);
    const lowOil = parseModPacket(encodeModPacket({ ...FIELDS, lampsAvailable: all, lampsOn: MOD_LAMP.oilLevel }));
    assert.equal(lowOil.lamps.oilLevel, true);
    assert.equal(lowOil.lamps.oil, false, "the oil pressure lamp is a separate bit");
  });

  it("rejects wrong sizes, magic, version and garbage without throwing", () => {
    for (const size of [0, 4, 92, 96, 151, 153, 159, 161, 304]) {
      assert.equal(parseModPacket(Buffer.alloc(size, 0x41)), null);
    }
    assert.equal(parseModPacket(undefined), null);
    assert.equal(parseModPacket("GWEB".padEnd(152)), null);
    const badMagic = handBuilt();
    badMagic.write("GWEX", 0, "latin1");
    assert.equal(parseModPacket(badMagic), null);
    for (const version of [0, 3, 0xffffffff]) {
      const badVersion = handBuilt();
      badVersion.writeUInt32LE(version, 4);
      assert.equal(parseModPacket(badVersion), null, `version ${version}`);
    }
    // version and size must agree
    const v1Long = handBuilt();
    v1Long.writeUInt32LE(1, 4);
    assert.equal(parseModPacket(v1Long), null);
    const v2Short = handBuilt(1);
    v2Short.writeUInt32LE(2, 4);
    assert.equal(parseModPacket(v2Short), null);
    for (const [version, size] of [[1, 152], [2, 160]]) {
      const noise = Buffer.alloc(size);
      for (let i = 0; i < size; i++) noise[i] = (i * 151 + 7) & 0xff;
      noise.write("GWEB", 0, "latin1");
      noise.writeUInt32LE(version, 4);
      assert.doesNotThrow(() => normalise(parseModPacket(noise)));
    }
  });

  it("drops the zeroed packet sent while a vehicle initialises", () => {
    assert.equal(parseModPacket(Buffer.alloc(MOD_SIZE)), null);
    assert.equal(parseModPacket(Buffer.alloc(152)), null);
  });

  it("falls back to air speed and reports unknowns as null", () => {
    const p = parseModPacket(encodeModPacket({ airSpeed: -10 }));
    assert.equal(p.speed, 36);
    assert.equal(p.odometer, null);
    assert.equal(p.maxRpm, null);
    assert.equal(p.idleRpm, null);
    assert.equal(p.ignition, null);
    assert.equal(p.engineRunning, null);
    assert.equal(p.fuelType, null);
    assert.equal(p.vehicle, null);
    assert.equal(p.ambientTemp, null);
    assert.equal(p.gear, "N");
    for (const value of Object.values(p.lamps)) assert.equal(value, null);
    assert.equal(parseModPacket(encodeModPacket({})).speed, 0);
    assert.ok(Math.abs(parseModPacket(encodeModPacket({ wheelSpeed: -0.5, airSpeed: 9 })).speed - 1.8) < 1e-6);
  });

  it("derives the gear from the index when the name is empty", () => {
    assert.equal(parseModPacket(encodeModPacket({ gearIndex: -1 })).gear, "R");
    assert.equal(parseModPacket(encodeModPacket({ gearIndex: 4 })).gear, "4");
    assert.equal(parseModPacket(encodeModPacket({ gearIndex: 4, gear: "M4" })).gear, "M4");
  });

  it("produces a frame the hub accepts unchanged", () => {
    for (const version of [1, 2]) {
      const p = parseModPacket(handBuilt(version));
      const frame = normalise(p);
      for (const [key, value] of Object.entries(p)) assert.deepEqual(frame[key], value, key);
    }
  });
});

/** LuaJIT for the cross-check: $LUAJIT or `luajit` on PATH; the test skips without it. */
function runHarness() {
  const luajit = process.env.LUAJIT || "luajit";
  const res = spawnSync(luajit, ["test/lua/gaugeweb_harness.lua", "../mods/gaugeweb/lua/vehicle/protocols/gaugeweb.lua"], {
    cwd: root,
    encoding: "utf8",
  });
  if (res.error) return null;
  assert.equal(res.status, 0, res.stderr);
  /** @type {Record<string, string>} */
  const out = {};
  const logs = [];
  for (const line of res.stdout.trim().split("\n")) {
    const [key, ...rest] = line.split(" ");
    if (key === "log") logs.push(rest.join(" "));
    else out[key] = rest.join(" ");
  }
  return { out, logs };
}

describe("Lua protocol module (LuaJIT cross-check)", () => {
  const harness = runHarness();
  const skip = harness ? false : "LuaJIT not found (set LUAJIT or put luajit on PATH)";
  const packet = (name) => Buffer.from(harness.out[name], "hex");

  it("defines a struct of the size the parser expects", { skip }, () => {
    assert.equal(Number(harness.out.size), MOD_SIZE);
  });

  it("defines version 2 with the outside temperature after the version 1 fields", { skip }, () => {
    assert.equal(packet("petrol").readUInt32LE(4), 2);
    assert.equal(packet("petrol").readFloatLE(156), 0, "reserved");
  });

  it("petrol car", { skip }, () => {
    const p = parseModPacket(packet("petrol"));
    assert.deepEqual(p, { ...EXPECTED, boost: p.boost, lamps: { ...EXPECTED.lamps, handbrake: false, cruise: true, oilLevel: false, engineFault: false } });
    assert.equal(p.ambientTemp, 14.5, "from the powertrain, in C");
    assert.ok(Math.abs(p.boost - 1) < 1e-6, "14.5038 psi is 1 bar");
  });

  it("diesel car with booleans and engine stopped", { skip }, () => {
    const p = parseModPacket(packet("diesel"));
    assert.equal(p.fuelType, "diesel");
    assert.equal(p.vehicle, "truck");
    assert.equal(p.gear, "R");
    assert.ok(Math.abs(p.speed - 1.8) < 1e-5);
    assert.equal(p.odometer, 0);
    assert.equal(p.ignition, 2);
    assert.equal(p.engineRunning, false);
    assert.ok(Math.abs(p.ambientTemp + 10) < 1e-4, "from the vehicle object, Kelvin converted to C");
    assert.deepEqual(p.lamps, {
      signalL: false, signalR: false, hazard: true, lowBeam: false, highBeam: true, fog: true,
      handbrake: true, oil: true, battery: true, checkEngine: true, lowFuel: true,
      abs: null, tc: true, cruise: false, oilLevel: true,
      doorAjar: null, brakeFault: null, engineFault: false, tyre: null, fourWd: null, lowRange: null, escOff: false,
    });
  });

  it("electric car", { skip }, () => {
    const p = parseModPacket(packet("electric"));
    assert.equal(p.fuelType, "electric");
    assert.equal(p.vehicle, "ev/a_very_long_configuration_name_that_will_not", "truncated to 47 bytes + NUL");
    assert.equal(p.gear, "D");
    assert.equal(p.maxRpm, null);
    assert.equal(p.engineRunning, true);
    assert.equal(p.lamps.battery, false);
    assert.equal(p.lamps.oil, null);
    assert.equal(p.lamps.signalL, null);
    assert.equal(p.lamps.cruise, false, "cruise control never used: off");
    assert.equal(p.lamps.oilLevel, null, "no combustion engine: no oil level");
    assert.equal(p.ambientTemp, null, "no temperature anywhere: the sentinel");
    assert.equal(packet("electric").readFloatLE(152), MOD_AMBIENT_UNKNOWN);
  });

  it("vehicle with almost nothing set", { skip }, () => {
    const p = parseModPacket(packet("missing"));
    assert.ok(p);
    assert.equal(p.speed, 0);
    assert.equal(p.odometer, null);
    assert.equal(p.ignition, null);
    assert.equal(p.engineRunning, null);
    assert.equal(p.fuelType, null);
    assert.equal(p.vehicle, null);
    assert.equal(p.ambientTemp, null);
    assert.equal(p.gear, "N");
    const { cruise, ...lamps } = p.lamps;
    for (const value of Object.values(lamps)) assert.equal(value, null);
    assert.equal(cruise, false, "the game's cruise control exists on every car");
  });

  it("an engine without a working damage tracker leaves the oil level unknown or off, nothing else", { skip }, () => {
    const missing = parseModPacket(packet("noDamageTracker"));
    assert.equal(missing.lamps.oilLevel, null);
    assert.equal(missing.lamps.brakeFault, null);
    assert.equal(missing.lamps.engineFault, null);
    const failing = parseModPacket(packet("damageTrackerError"));
    assert.equal(failing.lamps.oilLevel, false);
    assert.equal(failing.lamps.brakeFault, false);
    assert.equal(failing.lamps.engineFault, false);
    for (const p of [missing, failing]) {
      assert.equal(p.fuelType, "gasoline");
      assert.equal(p.lamps.cruise, false);
      assert.equal(p.lamps.tyre, false, "the tyres do not need the damage tracker");
    }
  });

  /** The lamps added after the low oil level lamp, from a harness packet. */
  const newLamps = (name) => Object.fromEntries(NEW_LAMPS.map((id) => [id, parseModPacket(packet(name)).lamps[id]]));
  const none = Object.fromEntries(NEW_LAMPS.map((id) => [id, null]));

  it("a car without doors, air in its tyres, four-wheel drive or stability control leaves those lamps unknown", { skip }, () => {
    for (const name of ["petrol", "electric", "missing"]) {
      const { engineFault, ...rest } = newLamps(name);
      const { engineFault: _, ...unknown } = none;
      assert.deepEqual(rest, unknown, name);
    }
    // Only fatal or mechanical engine damage, the hood and boot latches, plain two-wheel drive.
    assert.deepEqual(newLamps("plain"), { ...none, brakeFault: false, engineFault: false });
    assert.equal(parseModPacket(packet("plain")).lamps.checkEngine, null);
  });

  it("brake fade, a damaged head gasket and a flat tyre light their lamps", { skip }, () => {
    assert.deepEqual(newLamps("faults"), { ...none, brakeFault: true, engineFault: true, tyre: true });
    assert.deepEqual(newLamps("healthy"), { ...none, brakeFault: false, engineFault: false, tyre: false });
    assert.deepEqual(newLamps("leaking"), newLamps("healthy"), "a leak and a brake at full strength are no faults");
    assert.deepEqual(newLamps("brakeMolten"), { ...none, brakeFault: true, engineFault: true, tyre: false });
    assert.deepEqual(newLamps("punctured"), { ...none, brakeFault: false, engineFault: false, tyre: true });
  });

  it("door latches: only cabin doors, and only once latched since the spawn or reset", { skip }, () => {
    const door = (name) => parseModPacket(packet(name)).lamps.doorAjar;
    assert.equal(door("doorsSpawn"), null, "every latch still closing after the spawn");
    assert.equal(door("doorsOneLatched"), false, "doors still closing do not count");
    assert.equal(door("doorsClosed"), false, "hood, boot, tailgate, cargo doors and lock bolts left open");
    assert.equal(door("doorsSlidingOpen"), true);
    assert.equal(door("doorsArmouredOpen"), true);
    assert.equal(door("doorsTwoDoorOpen"), true);
    assert.equal(door("doorsReset"), null);
    assert.equal(door("doorsResetClosed"), false);
    assert.equal(door("busClosed"), false, "the city bus reports its doors itself");
    assert.equal(door("busOpen"), true);
  });

  it("part-time four-wheel drive and low range from the transfer case", { skip }, () => {
    const drive = (name) => {
      const { fourWd, lowRange } = parseModPacket(packet(name)).lamps;
      return { fourWd, lowRange };
    };
    assert.deepEqual(drive("pickup2H"), { fourWd: false, lowRange: false });
    assert.deepEqual(drive("pickup4H"), { fourWd: true, lowRange: false });
    assert.deepEqual(drive("pickup4L"), { fourWd: true, lowRange: true });
    assert.deepEqual(drive("pickupShaftBroken"), { fourWd: false, lowRange: true });
    assert.deepEqual(drive("truckRange"), { fourWd: null, lowRange: null }, "a gearbox range group is no low range");
    assert.deepEqual(drive("allWheelDrive"), { fourWd: null, lowRange: null }, "full-time all-wheel drive");
  });

  it("stability control off: the warning values held steady, not flashing", { skip }, () => {
    const lamps = (name) => {
      const { tc, escOff } = parseModPacket(packet(name)).lamps;
      return { tc, escOff };
    };
    assert.deepEqual(lamps("escFlashing"), { tc: false, escOff: false });
    assert.deepEqual(lamps("escTakingTurns"), { tc: true, escOff: false }, "esc and tcs flashing in turn");
    assert.deepEqual(lamps("escOnBriefly"), { tc: true, escOff: false });
    assert.deepEqual(lamps("escOff"), { tc: true, escOff: true });
    assert.deepEqual(lamps("escBackOn"), { tc: false, escOff: false });
    assert.deepEqual(lamps("tcsOffSlowPackets"), { tc: true, escOff: true });
    assert.deepEqual(lamps("escTwoSlowPackets"), { tc: true, escOff: false }, "needs three packets");
    assert.deepEqual(lamps("escAfterReset"), { tc: true, escOff: false }, "a reset starts over");
    assert.deepEqual(lamps("dseActing"), { tc: false, escOff: false });
    assert.deepEqual(lamps("dseDegraded"), { tc: false, escOff: true }, "the newer system degraded");
  });

  it("uninitialised vehicle and errors give a zeroed packet the server drops", { skip }, () => {
    for (const name of ["uninitialised", "broken"]) {
      assert.deepEqual(packet(name), Buffer.alloc(MOD_SIZE), name);
      assert.equal(parseModPacket(packet(name)), null);
    }
    assert.equal(harness.logs.length, 1);
    assert.match(harness.logs[0], /^E gaugeweb /);
  });
});

function fakeSettings(mod) {
  const events = new EventEmitter();
  return {
    get: () => ({ mod: { ...mod } }),
    onChange(fn) {
      events.on("change", fn);
      return () => events.off("change", fn);
    },
  };
}

function send(buf, port) {
  return new Promise((resolve, reject) => {
    const s = dgram.createSocket("udp4");
    s.send(buf, port, "127.0.0.1", (err) => {
      s.close();
      if (err) reject(err);
      else resolve();
    });
  });
}

async function until(fn, ms = 1000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe("mod source", () => {
  it("receives a real datagram and outranks outgauge", async () => {
    const hub = createHub();
    const source = createModSource({ hub, settings: fakeSettings({ enabled: true }), port: 0, log: { log() {}, error() {} } });
    try {
      await source.settled();
      const { port, listening } = source.state();
      assert.equal(listening, true);
      hub.push("outgauge", { rpm: 1000 });
      assert.equal(hub.activeSource(), "outgauge");
      await send(Buffer.alloc(MOD_SIZE), port); // initialising vehicle: ignored
      await send(handBuilt(), port);
      await until(() => hub.stats().sources.mod.packets === 1);
      assert.equal(hub.activeSource(), "mod");
    } finally {
      source.close();
      hub.stop();
    }
  });
});
