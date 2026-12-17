import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CARS, LOOP_S, ambientAt, createDemoModel } from "../server/sources/demo.js";
import { normalise } from "../server/telemetry.js";
import { BULB_CHECK_MS, initialLampMemory, resolveLamps } from "../public/js/dash/lamps.js";
import carina from "../public/js/dash/styles/carina/index.js";

const DT = 1 / 60;
/** Lamps the demo cars have but never light: no faults, doors shut, no skids. */
const FAULTLESS = ["abs", "tc", "oilLevel", "doorAjar", "brakeFault", "engineFault", "tyre", "escOff"];

/** Run the model for `seconds` and return every frame. */
function run(seconds) {
  const model = createDemoModel();
  const frames = [];
  for (let i = 0; i < Math.round(seconds / DT); i++) frames.push({ ...model.step(DT), pos: model.position() });
  return frames;
}

describe("demo model", () => {
  const frames = run(LOOP_S * 2);
  const loop0 = frames.filter((f) => f.pos.loop === 0);
  const loop1 = frames.filter((f) => f.pos.loop === 1);

  it("is deterministic", () => {
    const again = run(LOOP_S * 2);
    assert.deepEqual(again, frames);
  });

  it("produces values within the frame contract", () => {
    for (const f of frames) {
      const { pos, ...partial } = f;
      assert.deepEqual(normalise(partial), { ...normalise({}), ...partial, lamps: { ...normalise({}).lamps, ...partial.lamps } });
      assert.ok(f.speed >= 0 && f.speed < 200);
      assert.ok(f.rpm >= 0 && f.rpm <= f.maxRpm);
      assert.ok(f.fuel > 0 && f.fuel <= 1);
      assert.ok(f.waterTemp >= f.ambientTemp - 0.1 && f.waterTemp <= 95);
      assert.ok(f.ambientTemp >= 12 && f.ambientTemp <= 18);
      assert.ok(f.throttle >= 0 && f.throttle <= 1 && f.brake >= 0 && f.brake <= 1);
      // The demo saloons have no four-wheel drive: unknown, like a real two-wheel-drive car from the mod.
      for (const [key, value] of Object.entries(f.lamps)) assert.equal(typeof value, ["fourWd", "lowRange"].includes(key) ? "object" : "boolean", key);
      assert.equal(f.lamps.fourWd, null);
      assert.equal(f.lamps.lowRange, null);
    }
  });

  it("alternates between a petrol and a diesel car", () => {
    assert.ok(loop0.every((f) => f.fuelType === "gasoline" && f.maxRpm === CARS[0].maxRpm));
    assert.ok(loop1.every((f) => f.fuelType === "diesel" && f.maxRpm === CARS[1].maxRpm));
    assert.ok(Math.max(...loop0.map((f) => f.rpm)) > 5500);
    assert.ok(Math.max(...loop1.map((f) => f.rpm)) < 4800);
  });

  it("runs through the ignition sequence and drives", () => {
    const ignitions = loop0.map((f) => f.ignition).filter((v, i, all) => v !== all[i - 1]);
    assert.deepEqual(ignitions, [0, 1, 2, 3, 2, 1, 0]);
    assert.ok(Math.max(...loop0.map((f) => f.speed)) > 90);
    assert.deepEqual(new Set(loop0.map((f) => f.gear)), new Set(["N", "1", "2", "3", "4", "5"]));
    assert.equal(loop0.at(-1).speed, 0);
    assert.equal(loop0.at(-1).engineRunning, false);
  });

  it("drops rpm on upshifts", () => {
    const shift = loop0.findIndex((f, i) => i > 0 && f.gear === "2" && loop0[i - 1].gear === "1");
    assert.ok(shift > 0);
    assert.ok(loop0[shift + 20].rpm < loop0[shift - 1].rpm - 1000);
  });

  it("drifts the outside temperature slowly and starts cold engines from it", () => {
    for (let i = 1; i < frames.length; i++) assert.ok(Math.abs(frames[i].ambientTemp - frames[i - 1].ambientTemp) < 0.1 + 1e-9);
    assert.notEqual(frames[0].ambientTemp, frames.at(-1).ambientTemp);
    assert.equal(loop1[0].waterTemp, loop1[0].ambientTemp);
    for (let s = 0; s < 7200; s += 7) assert.ok(ambientAt(s) >= 12 && ambientAt(s) <= 18);
  });

  it("warms the coolant, uses fuel and advances the odometer", () => {
    assert.ok(loop0[0].waterTemp < 25);
    assert.ok(Math.max(...loop0.map((f) => f.waterTemp)) > 85);
    assert.ok(loop0.at(-1).fuel < loop0[0].fuel);
    assert.ok(loop0.at(-1).odometer - loop0[0].odometer > 0.5);
  });

  it("lights warning lamps like a real car", () => {
    for (const f of frames) {
      const ignOnEngineOff = f.ignition >= 2 && !f.engineRunning;
      assert.equal(f.lamps.oil, ignOnEngineOff);
      assert.equal(f.lamps.battery, ignOnEngineOff);
      assert.equal(f.lamps.checkEngine, ignOnEngineOff);
      // Fitted, and nothing on the drive calls for them: no faked start-up lighting (the dashboard has the bulb check)
      for (const key of FAULTLESS) assert.equal(f.lamps[key], false, key);
      if (f.ignition < 2) assert.equal(f.lamps.handbrake, false);
      if (f.lamps.highBeam) assert.ok(f.lamps.lowBeam);
    }
    const seen = (key) => frames.some((f) => f.lamps[key]);
    for (const key of Object.keys(frames[0].lamps)) if (![...FAULTLESS, "fourWd", "lowRange"].includes(key)) assert.ok(seen(key), `${key} never lit`);
    assert.ok(loop1.some((f) => f.lamps.lowFuel), "diesel shows low fuel");
  });

  it("turns the ignition on from off at its start and on every loop, so the dashboard runs its bulb check", () => {
    // The dashboard's lamp logic fed the demo frames as they would arrive (from the first one, and joining mid-loop).
    const check = (list) => {
      let memory = initialLampMemory();
      const runs = [];
      for (const [i, f] of list.entries()) {
        const t = i * DT * 1000;
        const r = resolveLamps({ ...f, source: "demo" }, t, memory, carina.lampRules);
        if (r.memory.checkFrom !== null && r.memory.checkFrom !== memory.checkFrom) runs.push({ t, loopTime: f.pos.loopTime });
        memory = r.memory;
      }
      return runs;
    };
    assert.equal(frames[0].ignition, 0, "starts with the ignition off");
    const runs = check(frames);
    assert.equal(runs.length, 2, "one check per loop");
    for (const r of runs) assert.ok(Math.abs(r.loopTime - 3) < 2 * DT, `at the ignition-on step, ${r.loopTime} s into the loop`);
    for (const loop of [loop0, loop1]) {
      const on = loop.findIndex((f) => f.ignition >= 2);
      assert.equal(loop[on - 1].ignition, 1, "from accessory");
      const lit = loop.slice(on, on + Math.round(BULB_CHECK_MS / 1000 / DT));
      assert.ok(lit.every((f) => f.ignition >= 2), "the ignition stays on through the check");
    }
    assert.deepEqual(check(frames.filter((f) => f.pos.loop === 0 && f.pos.loopTime > 20).concat(loop1)).length, 1, "opened mid-loop: only the next loop's");
  });

  it("sets cruise control on the steady stretch and cancels it with the brake", () => {
    for (const [i, loop] of [loop0, loop1].entries()) {
      const on = loop.map((f) => f.lamps.cruise);
      const first = on.indexOf(true);
      const last = on.lastIndexOf(true);
      assert.ok(first > 0, `loop ${i}: cruise set`);
      assert.ok(on.slice(first, last + 1).every(Boolean), `loop ${i}: one stretch`);
      const stretch = loop.slice(first, last + 1);
      const speeds = stretch.map((f) => f.speed);
      assert.ok(Math.min(...speeds) > 60 && Math.max(...speeds) - Math.min(...speeds) < 4, `loop ${i}: steady speed`);
      for (const f of stretch) {
        assert.equal(f.brake, 0);
        assert.equal(f.engineRunning, true);
      }
      assert.ok(loop[last + 1].brake > 0, `loop ${i}: cancelled by the brake`);
    }
  });
});
