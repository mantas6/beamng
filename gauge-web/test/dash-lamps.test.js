import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BULB, BULB_CHECK_MS, LAMP_IDS, LOW_FUEL, bulbCheckRunning, bulbStep, illuminationWanted, initialLampMemory, lightBulbCheck, resolveLamps,
} from "../public/js/dash/lamps.js";
import { BULB_CHECK_LAMPS, LAMP_DEFS, LAMP_RULES } from "../public/js/dash/styles/carina/lamps.js";
import carina from "../public/js/dash/styles/carina/index.js";

const RAW = [
  "signalL", "signalR", "hazard", "lowBeam", "highBeam", "fog", "handbrake", "oil", "battery", "checkEngine", "lowFuel", "abs", "tc", "cruise",
  "oilLevel", "doorAjar", "brakeFault", "engineFault", "tyre", "fourWd", "lowRange", "escOff",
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

const lit = (f) => resolveLamps(f, 0, initialLampMemory()).lamps;
const litIds = (lamps) => Object.keys(lamps).filter((k) => lamps[k]);

/**
 * Feed frames through resolveLamps in order: plain frames 1 ms apart, or
 * [ms, frame] pairs.
 */
function run(steps, rules = undefined) {
  let memory = initialLampMemory();
  const out = [];
  for (const [i, step] of steps.entries()) {
    const [t, f] = Array.isArray(step) ? step : [i, step];
    const r = resolveLamps(f, t, memory, rules);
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

  it("lights the door, tyre, 4WD, LOW and ESC OFF lamps from their own bits, on the ignition circuit", () => {
    for (const id of ["doorAjar", "tyre", "fourWd", "lowRange", "escOff"]) {
      assert.deepEqual(litIds(lit(frame({ lamps: { [id]: true } }))), [id]);
      assert.deepEqual(litIds(lit(frame({ lamps: { [id]: null } }))), [], `${id}: older mod or OutGauge: dark`);
      const noBit = frame();
      delete noBit.lamps[id];
      assert.deepEqual(litIds(lit(noBit)), [], `${id}: frame without the key: dark`);
      for (const ignition of [0, 1]) assert.equal(lit(frame({ ignition, engineRunning: false, lamps: { [id]: true } }))[id], false, id);
      for (const ignition of [2, 3, null]) assert.equal(lit(frame({ ignition, lamps: { [id]: true } }))[id], true, id);
    }
  });

  it("lights the brake lamp for a brake fault and check engine for an engine fault too", () => {
    assert.deepEqual(litIds(lit(frame({ lamps: { brakeFault: true } }))), ["handbrake"]);
    assert.deepEqual(litIds(lit(frame({ lamps: { engineFault: true } }))), ["checkEngine"]);
    assert.deepEqual(litIds(lit(frame({ lamps: { handbrake: true, brakeFault: false } }))), ["handbrake"]);
    assert.deepEqual(litIds(lit(frame({ lamps: { checkEngine: true, engineFault: null } }))), ["checkEngine"]);
    assert.deepEqual(litIds(lit(frame({ lamps: { handbrake: true, brakeFault: true, checkEngine: true, engineFault: true } }))).sort(), ["checkEngine", "handbrake"]);
    assert.deepEqual(litIds(lit(frame({ lamps: { brakeFault: null, engineFault: null } }))), []);
    assert.equal("brakeFault" in lit(frame()), false, "raw fields, not lamps of their own");
    for (const ignition of [0, 1]) {
      assert.deepEqual(litIds(lit(frame({ ignition, engineRunning: false, lamps: { brakeFault: true, engineFault: true } }))), [], `ignition ${ignition}`);
    }
    assert.deepEqual(litIds(lit(frame({ ignition: null, lamps: { brakeFault: true } }))), ["handbrake"]);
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

describe("bulb check", () => {
  const rules = { bulbCheck: LAMP_IDS };
  const off = frame({ ignition: 0, engineRunning: false, rpm: 0 });
  const acc = frame({ ignition: 1, engineRunning: false, rpm: 0 });
  /** Ignition on, engine stopped: the mod reports oil pressure and charge lit, and the parking brake is on. */
  const on = (over = {}) => frame({ ignition: 2, engineRunning: false, rpm: 0, ...over, lamps: { oil: true, battery: true, handbrake: true, ...over.lamps } });
  const real = ["battery", "handbrake", "oil"];
  const all = [...LAMP_IDS].sort();
  const ids = (lamps) => litIds(lamps).sort();

  it("lights every listed lamp for BULB_CHECK_MS after the ignition comes on, then the lamps the frame has on", () => {
    assert.equal(BULB_CHECK_MS, 3000);
    const out = run([[0, off], [100, on()], [1600, on()], [100 + BULB_CHECK_MS - 1, on()], [100 + BULB_CHECK_MS, on()], [5000, on()]], rules);
    assert.deepEqual(ids(out[0]), []);
    for (const i of [1, 2, 3]) assert.deepEqual(ids(out[i]), all, `frame ${i}`);
    assert.deepEqual(ids(out[4]), real, "ends after exactly BULB_CHECK_MS");
    assert.deepEqual(ids(out[5]), real);
  });

  it("starts when the ignition reaches on or starting from off or accessory", () => {
    for (const [from, to] of [[0, 2], [1, 2], [0, 3], [1, 3]]) {
      const out = run([[0, frame({ ignition: from, engineRunning: false })], [10, on({ ignition: to })]], rules);
      assert.deepEqual(ids(out[1]), all, `${from} -> ${to}`);
    }
    for (const [from, to] of [[2, 3], [3, 2], [0, 1], [1, 0], [2, 2]]) {
      const out = run([[0, frame({ ignition: from, engineRunning: false })], [10, frame({ ignition: to, engineRunning: false })]], rules);
      assert.deepEqual(ids(out[1]), [], `${from} -> ${to}`);
    }
  });

  it("lights lamps the source cannot report (null) or does not send at all", () => {
    const unknown = on({ lamps: { ...allBits(null), oil: true } });
    delete unknown.lamps.cruise;
    const out = run([[0, off], [10, unknown], [10 + BULB_CHECK_MS, unknown]], rules);
    assert.deepEqual(ids(out[1]), all);
    assert.deepEqual(ids(out[2]), ["oil"]);
  });

  it("is not cut short by the engine starting; lamps the running engine puts out go out with the rest", () => {
    const running = on({ ignition: 2, engineRunning: true, rpm: 800, lamps: { oil: false, battery: false } });
    const out = run([[0, off], [10, on()], [800, on({ ignition: 3, rpm: 250 })], [1500, running], [2000, running], [10 + BULB_CHECK_MS, running]], rules);
    for (const i of [1, 2, 3, 4]) assert.deepEqual(ids(out[i]), all, `frame ${i}`);
    assert.deepEqual(ids(out[5]), ["handbrake"]);
  });

  it("never starts without a known edge: first frame, unknown ignition, no signal in between, another source", () => {
    assert.deepEqual(ids(run([[0, on()]], rules)[0]), real, "page opened (or reconnected) with the ignition on");
    assert.deepEqual(ids(run([[0, frame({ ignition: 3, engineRunning: false })]], rules)[0]), [], "first frame while starting");
    const og = (f) => ({ ...f, ignition: null });
    assert.deepEqual(ids(run([[0, og(off)], [10, og(on())]], rules)[1]), real, "OutGauge: ignition unknown");
    assert.deepEqual(ids(run([[0, off], [10, og(on())], [20, on()]], rules)[2]), real, "off -> unknown -> on");
    assert.deepEqual(ids(run([[0, og(on())], [10, on()]], rules)[1]), real, "unknown -> on");
    assert.deepEqual(ids(run([[0, off], [10, null], [20, on()]], rules)[2]), real, "stream lost (null frame) in between");
    assert.deepEqual(ids(run([[0, off], [10, { ...off, source: null }], [20, on()]], rules)[2]), real, "no source in between");
    assert.deepEqual(ids(run([[0, { ...off, source: "demo" }], [10, on()]], rules)[1]), real, "demo with the ignition off, then the mod with it on");
    assert.deepEqual(ids(run([[0, on({ source: "demo" })], [10, on()]], rules)[1]), real, "source switch with the ignition on");
  });

  it("ends at once when the ignition leaves on, the source changes or the signal goes; on again restarts it in full", () => {
    const out = run([[0, off], [100, on()], [1000, acc], [1100, on()], [1100 + BULB_CHECK_MS - 1, on()], [1100 + BULB_CHECK_MS, on()]], rules);
    assert.deepEqual(ids(out[1]), all);
    assert.deepEqual(ids(out[2]), [], "accessory: the check ends (and these lamps have no power)");
    assert.deepEqual(ids(out[3]), all, "restarted");
    assert.deepEqual(ids(out[4]), all, "a full BULB_CHECK_MS from the second edge");
    assert.deepEqual(ids(out[5]), real);
    const og = (f) => ({ ...f, ignition: null });
    assert.deepEqual(ids(run([[0, off], [100, on()], [200, og(on())]], rules)[2]), real, "ignition becomes unknown");
    assert.deepEqual(ids(run([[0, off], [100, on()], [200, on({ source: "outgauge" })]], rules)[2]), real, "another source takes over");
    assert.deepEqual(ids(run([[0, off], [100, on()], [200, null], [300, on()]], rules)[3]), real, "stream lost and back");
  });

  it("runs out on the clock alone: resolving the same frame again later ends it and changes nothing else", () => {
    let memory = initialLampMemory();
    const rules1 = { bulbCheck: ["abs"] };
    memory = resolveLamps(off, 0, memory, rules1).memory;
    assert.equal(bulbCheckRunning(memory), false);
    const f = on({ fuel: LOW_FUEL.on - 0.01, lamps: { lowFuel: null } });
    let r = resolveLamps(f, 10, memory, rules1);
    assert.equal(bulbCheckRunning(r.memory), true);
    assert.equal(r.lamps.abs, true);
    r = resolveLamps(f, 1000, r.memory, rules1);
    assert.equal(r.lamps.abs, true);
    r = resolveLamps(f, 10 + BULB_CHECK_MS, r.memory, rules1);
    assert.equal(bulbCheckRunning(r.memory), false);
    assert.deepEqual(ids(r.lamps), [...real, "lowFuel"].sort());
    assert.deepEqual(resolveLamps(f, 10 + BULB_CHECK_MS + 5000, r.memory, rules1), r, "idle afterwards");
  });

  it("lights only the lamps the style lists, and nothing for a style without rules", () => {
    const out = run([[0, off], [10, on({ lamps: { oil: false, battery: false, handbrake: false } })]], { bulbCheck: ["abs", "cruise", "nope"] });
    assert.deepEqual(ids(out[1]), ["abs", "cruise"]);
    assert.deepEqual(ids(run([[0, off], [10, on()]])[1]), real);
    assert.deepEqual(lightBulbCheck({ abs: false, tc: true }, { bulbCheck: ["abs", "oil"] }), { abs: true, tc: true });
    assert.deepEqual(lightBulbCheck({ abs: false }), { abs: false });
  });

  it("Carina: tests every lamp on the cluster, from one list in its lamp module", () => {
    assert.equal(carina.lampRules, LAMP_RULES);
    assert.equal(LAMP_RULES.bulbCheck, BULB_CHECK_LAMPS);
    assert.deepEqual([...BULB_CHECK_LAMPS].sort(), LAMP_DEFS.map((d) => d.id).sort());
    assert.deepEqual([...BULB_CHECK_LAMPS].sort(), all);
    const out = run([[0, off], [10, on()]], carina.lampRules);
    assert.deepEqual(ids(out[1]), all);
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
