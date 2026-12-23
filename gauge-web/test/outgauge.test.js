import assert from "node:assert/strict";
import dgram from "node:dgram";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";
import { DL, OG, createOutGaugeSource, encodeOutGauge, gearName, parseOutGauge } from "../server/sources/outgauge.js";
import { createUdpListener } from "../server/sources/udp.js";
import { createHub, normalise } from "../server/telemetry.js";

/** Packet built straight from the protocol table, independent of encodeOutGauge. */
function handBuilt(size = 96) {
  const b = Buffer.alloc(size);
  b.writeUInt32LE(0, 0);
  b.write("beam", 4, "latin1");
  b.writeUInt16LE(16384 + 32768, 8);
  b.writeInt8(4, 10); // 3rd gear
  b.writeInt8(0, 11);
  b.writeFloatLE(25, 12); // m/s
  b.writeFloatLE(3500, 16);
  b.writeFloatLE(0.75, 20);
  b.writeFloatLE(88, 24);
  b.writeFloatLE(0.5, 28);
  b.writeFloatLE(0, 32);
  b.writeFloatLE(97, 36);
  b.writeUInt32LE((1 << 1) | (1 << 2) | (1 << 5) | (1 << 6) | (1 << 8) | (1 << 9), 40);
  b.writeUInt32LE((1 << 2) | (1 << 5), 44);
  b.writeFloatLE(0.25, 48);
  b.writeFloatLE(0.125, 52);
  b.writeFloatLE(0.375, 56);
  if (size === 96) b.writeInt32LE(7, 92);
  return b;
}

const EXPECTED = {
  gear: "3",
  speed: 90,
  rpm: 3500,
  boost: 0.75,
  waterTemp: 88,
  fuel: 0.5,
  oilTemp: 97,
  throttle: 0.25,
  brake: 0.125,
  clutch: 0.375,
  engineRunning: true,
  lamps: {
    signalL: true,
    signalR: false,
    highBeam: false,
    handbrake: true,
    oil: false,
    battery: false,
    abs: null,
    tc: null,
  },
};

describe("parseOutGauge", () => {
  it("maps every field from the documented byte offsets", () => {
    assert.deepEqual(parseOutGauge(handBuilt(96)), EXPECTED);
  });

  it("accepts the 92-byte packet without id", () => {
    assert.deepEqual(parseOutGauge(handBuilt(92)), EXPECTED);
  });

  it("agrees with encodeOutGauge", () => {
    const fields = {
      gear: 4, speed: 25, rpm: 3500, turbo: 0.75, engTemp: 88, fuel: 0.5, oilTemp: 97,
      dashLights: (1 << 1) | (1 << 2) | (1 << 5) | (1 << 6) | (1 << 8) | (1 << 9),
      showLights: (1 << 2) | (1 << 5), throttle: 0.25, brake: 0.125, clutch: 0.375,
    };
    assert.deepEqual(encodeOutGauge({ ...fields, id: 7 }), handBuilt(96));
    assert.deepEqual(encodeOutGauge(fields), handBuilt(92));
    assert.equal(encodeOutGauge().readUInt16LE(8), OG.KM | OG.BAR);
  });

  it("rejects wrong sizes and garbage without throwing", () => {
    for (const size of [0, 1, 60, 91, 93, 95, 97, 128]) assert.equal(parseOutGauge(Buffer.alloc(size, 0xff)), null);
    assert.equal(parseOutGauge(undefined), null);
    assert.equal(parseOutGauge("x".repeat(96)), null);
    const noise = Buffer.alloc(96);
    for (let i = 0; i < 96; i++) noise[i] = (i * 151 + 7) & 0xff;
    assert.doesNotThrow(() => parseOutGauge(noise));
  });

  it("drops the all-zero packet sent while a vehicle initialises", () => {
    assert.equal(parseOutGauge(Buffer.alloc(96)), null);
    assert.equal(parseOutGauge(Buffer.alloc(92)), null);
  });

  it("reports only lamps the car has", () => {
    const none = parseOutGauge(encodeOutGauge({ dashLights: 0, showLights: 0xffffffff }));
    for (const value of Object.values(none.lamps)) assert.equal(value, null);
    assert.equal(none.engineRunning, null);
    const abs = parseOutGauge(encodeOutGauge({ dashLights: DL.ABS | DL.TC, showLights: DL.ABS }));
    assert.equal(abs.lamps.abs, true);
    assert.equal(abs.lamps.tc, false);
    assert.equal(abs.lamps.signalL, null);
  });

  it("never reports fields OutGauge does not carry", () => {
    const p = parseOutGauge(handBuilt());
    for (const key of ["maxRpm", "idleRpm", "odometer", "ignition", "fuelType", "vehicle", "ambientTemp"]) assert.ok(!(key in p), key);
    for (const key of ["lowBeam", "fog", "hazard", "checkEngine", "lowFuel", "cruise", "oilLevel", "doorAjar", "brakeFault", "engineFault", "tyre", "fourWd", "lowRange", "escOff"]) {
      assert.ok(!(key in p.lamps), key);
    }
    // Every bit set, including the unused pit limiter and spare bits: still no cruise or oil level lamp
    const all = parseOutGauge(encodeOutGauge({ dashLights: 0xffffffff, showLights: 0xffffffff }));
    assert.equal(normalise(all).lamps.cruise, null);
    assert.equal(normalise(all).lamps.oilLevel, null);
    for (const key of ["doorAjar", "brakeFault", "engineFault", "tyre", "fourWd", "lowRange", "escOff"]) assert.equal(normalise(all).lamps[key], null, key);
    assert.equal(normalise(all).lamps.oil, true, "oil pressure, which OutGauge has");
  });

  it("derives engineRunning from the battery lamp", () => {
    const off = parseOutGauge(encodeOutGauge({ dashLights: DL.BATTERY, showLights: DL.BATTERY }));
    assert.equal(off.engineRunning, false);
    assert.equal(off.lamps.battery, true);
    const on = parseOutGauge(encodeOutGauge({ dashLights: DL.BATTERY, showLights: 0 }));
    assert.equal(on.engineRunning, true);
  });

  it("maps gears", () => {
    assert.equal(gearName(0), "R");
    assert.equal(gearName(-1), "R");
    assert.equal(gearName(1), "N");
    assert.equal(gearName(2), "1");
    assert.equal(gearName(7), "6");
    assert.equal(parseOutGauge(encodeOutGauge({ gear: 0 })).gear, "R");
    assert.equal(parseOutGauge(encodeOutGauge({ gear: 1 })).gear, "N");
  });

  it("uses absolute wheel speed in km/h", () => {
    assert.ok(Math.abs(parseOutGauge(encodeOutGauge({ speed: -0.5 })).speed - 1.8) < 1e-6);
  });
});

/** Minimal settings store stand-in. */
function fakeSettings(outgauge) {
  const events = new EventEmitter();
  let current = { outgauge };
  return {
    get: () => structuredClone(current),
    update(patch) {
      current = { outgauge: { ...current.outgauge, ...patch } };
      events.emit("change");
    },
    onChange(fn) {
      events.on("change", fn);
      return () => events.off("change", fn);
    },
  };
}

const quietLog = () => {
  const lines = [];
  return { lines, log: (m) => lines.push(m), error: (m) => lines.push(m) };
};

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

describe("outgauge source and UDP listener", () => {
  it("receives a real datagram and pushes it to the hub", async () => {
    const hub = createHub();
    const settings = fakeSettings({ enabled: true });
    const source = createOutGaugeSource({ hub, settings, port: 0, log: quietLog() });
    try {
      await source.settled();
      const st = source.state();
      assert.equal(st.listening, true);
      assert.ok(st.port > 0);
      await send(Buffer.alloc(96), st.port); // init packet: ignored
      await send(handBuilt(), st.port);
      await until(() => hub.stats().sources.outgauge.packets === 1);
      assert.equal(hub.activeSource(), "outgauge");
    } finally {
      source.close();
      hub.stop();
    }
  });

  it("closes and rebinds its port when the enabled flag changes", async () => {
    const got = [];
    const settings = fakeSettings({ enabled: true });
    // A known-free port.
    const probe = dgram.createSocket("udp4");
    await new Promise((r) => probe.bind(0, "127.0.0.1", r));
    const port = probe.address().port;
    await new Promise((r) => probe.close(r));
    let stops = 0;
    const l = createUdpListener({ name: "outgauge", port, settings, log: quietLog(), onMessage: (m) => got.push(m.length), onStop: () => stops++ });
    try {
      await l.settled();
      assert.deepEqual(l.state(), { enabled: true, listening: true, port, error: null });
      await send(Buffer.alloc(5), port);
      await until(() => got.length === 1);

      settings.update({}); // unrelated change: stays bound
      await l.settled();
      assert.equal(stops, 0);

      settings.update({ enabled: false });
      assert.deepEqual(l.state(), { enabled: false, listening: false, port, error: null });
      assert.equal(stops, 1);

      settings.update({ enabled: true });
      await l.settled();
      assert.deepEqual(l.state(), { enabled: true, listening: true, port, error: null });
      await send(Buffer.alloc(5), port);
      await until(() => got.length === 2);
    } finally {
      l.close();
    }
    assert.equal(l.state().listening, false);
  });

  it("survives EADDRINUSE, logs once and retries on the next change", async () => {
    const blocker = dgram.createSocket("udp4");
    await new Promise((r) => blocker.bind(0, "0.0.0.0", r));
    const busy = blocker.address().port;
    const out = quietLog();
    const settings = fakeSettings({ enabled: true });
    const l = createUdpListener({ name: "outgauge", port: busy, settings, log: out, onMessage() {} });
    try {
      await l.settled();
      assert.deepEqual(l.state(), { enabled: true, listening: false, port: busy, error: `UDP port ${busy} is already in use` });

      settings.update({}); // unrelated change: retried, same error, not logged again
      await l.settled();
      assert.equal(l.state().error, `UDP port ${busy} is already in use`);
      assert.equal(out.lines.filter((m) => m.includes("already in use")).length, 1);

      await new Promise((r) => blocker.close(r));
      settings.update({});
      await l.settled();
      assert.deepEqual(l.state(), { enabled: true, listening: true, port: busy, error: null });
    } finally {
      l.close();
      try {
        blocker.close();
      } catch {}
    }
  });
});
