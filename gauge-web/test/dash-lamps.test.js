import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BULB, LAMP_IDS, LOW_FUEL, bulbStep, illuminationWanted, initialLampMemory, resolveLamps } from "../public/js/dash/lamps.js";

const RAW = [
  "signalL", "signalR", "hazard", "lowBeam", "highBeam", "fog", "handbrake", "oil", "battery", "checkEngine", "lowFuel", "abs", "tc", "cruise",
  "oilLevel",
];
const allBits = (value) => Object.fromEntries(RAW.map((k) => [k, value]));

/** A mod-like frame: everything known, engine running, parked. */
function frame(over = {}) {
  return {
    source: "mod", ignition: 2, engineRunning: true, rpm: 800, fuel: 0.5, waterTemp: 85,
    ...over,
    lamps: { ...allBits(false), ...over.lamps },
  };
}

const lit = (f) => resolveLamps(f, initialLampMemory()).lamps;
const litIds = (lamps) => Object.keys(lamps).filter((k) => lamps[k]);

/** Feed frames through resolveLamps in order. */
function run(frames) {
  let memory = initialLampMemory();
  const out = [];
  for (const f of frames) {
    const r = resolveLamps(f, memory);
    memory = r.memory;
    out.push(r.lamps);
  }
  return out;
}

describe("lamp states", () => {
  it("reports every lamp, all dark without a signal", () => {
    for (const f of [null, { ...frame({ lamps: allBits(true) }), source: null }]) {
      const lamps = lit(f);
      assert.deepEqual(Object.keys(lamps).sort(), [...LAMP_IDS].sort());
      assert.deepEqual(litIds(lamps), []);
    }
  });

  it("follows the lamp bits with the ignition on", () => {
    const lamps = lit(frame({ lamps: { oil: true, handbrake: true, highBeam: true, signalL: true } }));
    assert.deepEqual(litIds(lamps).sort(), ["handbrake", "highBeam", "oil", "signalL"]);
  });

  it("keeps null (unknown) lamps dark", () => {
    assert.deepEqual(litIds(lit(frame({ lamps: { ...allBits(null), lowFuel: false } }))), []);
  });

  it("with the ignition off or at accessory lights only signals, hazards and headlamp indicators", () => {
    for (const ignition of [0, 1]) {
      const lamps = lit(frame({ ignition, engineRunning: false, rpm: 0, fuel: 0.02, lamps: allBits(true) }));
      assert.deepEqual(litIds(lamps).sort(), ["highBeam", "lowBeam", "signalL", "signalR"]);
    }
  });

  it("trusts the bits as given when the ignition is unknown (OutGauge)", () => {
    const lamps = lit(frame({ ignition: null, engineRunning: null, lamps: { ...allBits(null), oil: true, battery: true, abs: false } }));
    assert.deepEqual(litIds(lamps).sort(), ["battery", "oil"]);
  });

  it("lights CRUISE while cruise control holds a speed, on the ignition circuit", () => {
    assert.deepEqual(litIds(lit(frame({ lamps: { cruise: true } }))), ["cruise"]);
    assert.deepEqual(litIds(lit(frame({ lamps: { cruise: false } }))), []);
    assert.deepEqual(litIds(lit(frame({ lamps: { cruise: null } }))), [], "older mod or OutGauge: dark");
    const noBit = frame();
    delete noBit.lamps.cruise;
    assert.deepEqual(litIds(lit(noBit)), [], "frame without the key: dark");
    for (const ignition of [0, 1]) assert.equal(lit(frame({ ignition, lamps: { cruise: true } })).cruise, false);
    assert.equal(lit(frame({ ignition: 3, lamps: { cruise: true } })).cruise, true);
    assert.equal(lit(frame({ ignition: null, lamps: { cruise: true } })).cruise, true);
  });

  it("lights the oil level lamp from its own bit, apart from oil pressure, on the ignition circuit", () => {
    assert.deepEqual(litIds(lit(frame({ lamps: { oilLevel: true } }))), ["oilLevel"]);
    assert.deepEqual(litIds(lit(frame({ lamps: { oil: true } }))), ["oil"]);
    assert.deepEqual(litIds(lit(frame({ lamps: { oilLevel: null } }))), [], "older mod, OutGauge or no combustion engine: dark");
    const noBit = frame();
    delete noBit.lamps.oilLevel;
    assert.deepEqual(litIds(lit(noBit)), [], "frame without the key: dark");
    for (const ignition of [0, 1]) assert.equal(lit(frame({ ignition, engineRunning: false, lamps: { oilLevel: true } })).oilLevel, false);
    for (const ignition of [2, 3, null]) assert.equal(lit(frame({ ignition, lamps: { oilLevel: true } })).oilLevel, true);
    assert.equal(lit(frame({ engineRunning: false, rpm: 0, lamps: { oilLevel: true } })).oilLevel, true, "engine stopped, ignition on");
  });

  it("follows blinking signal bits (hazards blink both)", () => {
    const on = lit(frame({ lamps: { hazard: true, signalL: true, signalR: true } }));
    const off = lit(frame({ lamps: { hazard: true, signalL: false, signalR: false } }));
    assert.deepEqual(litIds(on).sort(), ["signalL", "signalR"]);
    assert.deepEqual(litIds(off), []);
  });
});

describe("low fuel", () => {
  it("uses the lamp bit when the source has one", () => {
    assert.equal(lit(frame({ fuel: 0.01, lamps: { lowFuel: false } })).lowFuel, false);
    assert.equal(lit(frame({ fuel: 0.9, lamps: { lowFuel: true } })).lowFuel, true);
  });

  it("is derived from the fuel level with hysteresis when the bit is null", () => {
    const f = (fuel, ignition = 2) => frame({ fuel, ignition, lamps: { lowFuel: null } });
    const out = run([
      f(0.2), f(LOW_FUEL.on + 0.005), f(LOW_FUEL.on - 0.005), f(LOW_FUEL.on + 0.01),
      f(LOW_FUEL.off - 0.005), f(LOW_FUEL.off + 0.005), f(0.05, 0),
    ]).map((l) => l.lowFuel);
    assert.deepEqual(out, [false, false, true, true, true, false, false]);
  });
});

describe("bulb", () => {
  it("rises faster than it falls and settles exactly", () => {
    let up = 0, down = 1, t = 0;
    while (up < 1 || down > 0) {
      up = bulbStep(up, true, 1);
      down = bulbStep(down, false, 1);
      t++;
      if (t === 40) {
        assert.ok(up > 0.8, `up ${up}`);
        assert.ok(down > 0.4 && down < 0.8, `down ${down}`);
      }
      assert.ok(t < 1000);
    }
    assert.ok(t > 3 * BULB.fallMs && t < 8 * BULB.fallMs);
  });

  it("does not depend on the frame rate", () => {
    let a = 0, b = 0;
    for (let i = 0; i < 3; i++) a = bulbStep(a, true, 1000 / 60);
    for (let i = 0; i < 6; i++) b = bulbStep(b, true, 1000 / 120);
    assert.ok(Math.abs(a - b) < 1e-9);
    assert.equal(bulbStep(0.4, true, 0), 0.4);
  });

  it("gives a blinking indicator soft edges", () => {
    // 0.35 s on / 0.35 s off at 60 Hz: dark and full brightness are both reached, and in between there are steps.
    let level = 0;
    const seen = [];
    for (let i = 0; i < 84; i++) {
      level = bulbStep(level, Math.floor(i / 21) % 2 === 0, 1000 / 60);
      seen.push(level);
    }
    assert.ok(Math.max(...seen) === 1 && Math.min(...seen.slice(21)) < 0.01);
    assert.ok(seen.some((x) => x > 0.05 && x < 0.95));
  });
});

describe("illumination", () => {
  const f = (over = {}) => frame({ ...over, lamps: { ...allBits(false), ...over.lamps } });

  it("auto follows the headlamps and needs power", () => {
    assert.equal(illuminationWanted("auto", f()), false);
    assert.equal(illuminationWanted("auto", f({ lamps: { lowBeam: true } })), true);
    assert.equal(illuminationWanted("auto", f({ lamps: { highBeam: true } })), true);
    assert.equal(illuminationWanted("auto", f({ ignition: 0, lamps: { lowBeam: true } })), false);
    assert.equal(illuminationWanted("auto", { ...f({ lamps: { lowBeam: true } }), source: null }), false);
    assert.equal(illuminationWanted("auto", null), false);
  });

  it("auto stays off when the headlamp state is unknown (OutGauge)", () => {
    assert.equal(illuminationWanted("auto", f({ ignition: null, lamps: { lowBeam: null, highBeam: null } })), false);
  });

  it("on and off force it", () => {
    assert.equal(illuminationWanted("on", null), true);
    assert.equal(illuminationWanted("on", f({ ignition: 0 })), true);
    assert.equal(illuminationWanted("off", f({ lamps: { lowBeam: true } })), false);
  });
});
