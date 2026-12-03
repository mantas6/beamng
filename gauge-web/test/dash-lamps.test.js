import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BULB, BULB_CHECK, CHECK_ONLY_IDS, GLOW, LAMP_IDS, LOW_FUEL, bulbStep, glowSeconds, illuminationWanted, initialLampMemory, resolveLamps,
} from "../public/js/dash/lamps.js";

const RAW = ["signalL", "signalR", "hazard", "lowBeam", "highBeam", "fog", "handbrake", "oil", "battery", "checkEngine", "lowFuel", "abs", "tc"];
const allBits = (value) => Object.fromEntries(RAW.map((k) => [k, value]));

/** A mod-like frame: everything known, engine running, parked. */
function frame(over = {}) {
  return {
    source: "mod", ignition: 2, engineRunning: true, rpm: 800, fuel: 0.5, waterTemp: 85,
    ...over,
    lamps: { ...allBits(false), ...over.lamps },
  };
}

const lit = (f, variant = "8k", now = 0, memory = initialLampMemory()) => resolveLamps(f, variant, now, memory).lamps;
const litIds = (lamps) => Object.keys(lamps).filter((k) => lamps[k]);

/** Feed frames through resolveLamps in order: [ms, frame] pairs. */
function run(steps, variant = "6k", rules = undefined) {
  let memory = initialLampMemory();
  const out = [];
  for (const [t, f] of steps) {
    const r = resolveLamps(f, variant, t, memory, rules);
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
      [0, f(0.2)], [1, f(LOW_FUEL.on + 0.005)], [2, f(LOW_FUEL.on - 0.005)], [3, f(LOW_FUEL.on + 0.01)],
      [4, f(LOW_FUEL.off - 0.005)], [5, f(LOW_FUEL.off + 0.005)], [6, f(0.05, 0)],
    ]).map((l) => l.lowFuel);
    assert.deepEqual(out, [false, false, true, true, true, false, false]);
  });
});

describe("glow plug (synthesised, 6k)", () => {
  const off = frame({ ignition: 0, engineRunning: false, rpm: 0, waterTemp: 20 });
  const on = (over = {}) => frame({ ignition: 2, engineRunning: false, rpm: 0, waterTemp: 20, ...over });

  it("lights on ignition on with the engine stopped, for a temperature-dependent time", () => {
    const s = glowSeconds(20) * 1000;
    const out = run([[0, off], [100, on()], [100 + s - 50, on()], [100 + s + 50, on()]]).map((l) => l.glow);
    assert.deepEqual(out, [false, true, true, false]);
    assert.ok(glowSeconds(-20) === GLOW.coldS && glowSeconds(90) === GLOW.hotS);
    assert.ok(glowSeconds(0) > glowSeconds(40));
  });

  it("goes out once the engine runs or the ignition goes off", () => {
    assert.deepEqual(run([[0, off], [100, on()], [600, on({ engineRunning: true, rpm: 900 })]]).map((l) => l.glow), [false, true, false]);
    assert.deepEqual(run([[0, off], [100, on()], [600, off], [700, on({ ignition: 1 })]]).map((l) => l.glow), [false, true, false, false]);
  });

  it("needs a known off -> on edge and the 6k variant", () => {
    assert.equal(run([[0, on()]])[0].glow, false); // page opened with the ignition already on
    assert.equal(run([[0, off], [100, on()]], "8k")[1].glow, false);
    const og = { ...on(), ignition: null };
    assert.equal(run([[0, { ...off, ignition: null }], [100, og]])[1].glow, false);
  });

  it("does not light with the engine already running", () => {
    assert.equal(run([[0, off], [100, on({ engineRunning: true })]])[1].glow, false);
  });
});

describe("bulb check (synthesised, opt-in)", () => {
  const rules = { bulbCheck: ["airbag", "vsc", "abs", "tc"] };
  const off = frame({ ignition: 0, engineRunning: false, rpm: 0 });
  const on = (over = {}) => frame({ ignition: 2, engineRunning: false, rpm: 0, ...over });
  const checked = (lamps) => litIds(lamps).filter((id) => rules.bulbCheck.includes(id)).sort();

  it("lights the listed lamps after a known off -> on edge, the airbag longest", () => {
    const out = run([[0, off], [100, on()], [100 + BULB_CHECK.ms - 1, on()], [100 + BULB_CHECK.ms, on({ engineRunning: true, rpm: 800 })],
      [100 + BULB_CHECK.longMs, on()]], "8k", rules);
    assert.deepEqual(checked(out[0]), []);
    assert.deepEqual(checked(out[1]), ["abs", "airbag", "tc", "vsc"]);
    assert.deepEqual(checked(out[2]), ["abs", "airbag", "tc", "vsc"]);
    assert.deepEqual(checked(out[3]), ["airbag"], "the engine starting does not cut the check short");
    assert.deepEqual(checked(out[4]), []);
  });

  it("skips lamps the source does not report and ends when the ignition goes off", () => {
    const noTc = (over) => on({ ...over, lamps: { tc: null } });
    assert.deepEqual(checked(run([[0, off], [100, noTc()]], "8k", rules)[1]), ["abs", "airbag", "vsc"]);
    const out = run([[0, off], [100, on()], [500, off], [600, off]], "8k", rules);
    assert.deepEqual(checked(out[2]), []);
  });

  it("never runs without a known edge, nor for styles that do not ask for it", () => {
    assert.deepEqual(checked(run([[0, on()]], "8k", rules)[0]), [], "page opened with the ignition on");
    const og = (f) => ({ ...f, ignition: null });
    assert.deepEqual(checked(run([[0, og(off)], [100, og(on())]], "8k", rules)[1]), []);
    assert.deepEqual(checked(run([[0, off], [100, on()]], "8k")[1]), []);
    for (const id of CHECK_ONLY_IDS) assert.equal(run([[0, off], [100, on()]], "8k")[1][id], false, id);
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
