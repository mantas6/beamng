import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createGaugeMotion } from "../public/js/dash/motion.js";
import {
  advanceThermal, createThermalSim, gaugeInputs as gaugeInputsFor, setThermalTarget, tempGaugePosition as tempPositionFor,
} from "../public/js/dash/needle-physics.js";
import { mixPalette, parseColor } from "../public/js/dash/palette.js";
import { SMALL_GAUGES } from "../public/js/dash/styles/carina/faces.js";
import { DAY, NIGHT } from "../public/js/dash/styles/carina/palette.js";
import { TEMP_POINTS, THERMAL } from "../public/js/dash/styles/carina/tuning.js";

/** The shared mappings with the Carina's temperature scale. */
const tempGaugePosition = (c) => tempPositionFor(c, TEMP_POINTS);
const gaugeInputs = (frame) => gaugeInputsFor(frame, TEMP_POINTS);

/** Step response 0 -> 100, sampled every 10 ms for `seconds`. */
function response(kind, seconds = 60) {
  const sim = createThermalSim(0);
  setThermalTarget(sim, 100);
  const xs = [];
  for (let i = 0; i < seconds * 100; i++) {
    advanceThermal(sim, 0.01, THERMAL[kind]);
    xs.push(sim.x);
  }
  return { sim, xs };
}
const timeTo = (xs, level) => (xs.findIndex((x) => x >= level) + 1) / 100;

describe("thermal gauges", () => {
  it("creep without overshoot and settle exactly", () => {
    for (const kind of ["temp", "fuel"]) {
      const { sim, xs } = response(kind);
      for (let i = 1; i < xs.length; i++) assert.ok(xs[i] >= xs[i - 1] && xs[i] <= 100, `${kind} at ${i}`);
      assert.equal(sim.settled, true);
      assert.equal(sim.x, 100);
    }
  });

  it("start gently and take seconds to cross the scale, fuel slower than temperature", () => {
    const temp = response("temp").xs, fuel = response("fuel").xs;
    assert.ok(temp[19] < 5, `temp after 0.2 s: ${temp[19]}`); // heater first: almost no initial jump
    const t95 = timeTo(temp, 95), f95 = timeTo(fuel, 95);
    assert.ok(t95 > 4 && t95 < 10, `temp 95 % in ${t95} s`);
    assert.ok(f95 > 1.6 * t95 && f95 < 20, `fuel 95 % in ${f95} s`);
  });

  it("does not depend on the frame rate", () => {
    const run = (hz) => {
      const sim = createThermalSim(-10);
      setThermalTarget(sim, 50);
      for (let i = 0; i < 3 * hz; i++) advanceThermal(sim, 1 / hz, THERMAL.temp);
      return sim.x;
    };
    const a = run(60), b = run(120), c = run(144);
    assert.ok(Math.abs(a - b) < 1e-9 && Math.abs(a - c) < 1e-9, `${a} ${b} ${c}`);
  });

  it("settles after a long gap instead of simulating it", () => {
    const sim = createThermalSim(0);
    setThermalTarget(sim, 40);
    advanceThermal(sim, 60, THERMAL.fuel);
    assert.equal(sim.x, 40);
    assert.equal(advanceThermal(sim, 1, THERMAL.fuel), false);
  });
});

describe("temperature mapping", () => {
  it("starts at the cold stop, plateaus below mid-scale and reaches H", () => {
    assert.equal(tempGaugePosition(-20), 0);
    assert.equal(tempGaugePosition(50), 0);
    assert.ok(tempGaugePosition(65) > 0.1);
    const normal = [80, 85, 90, 95, 100].map(tempGaugePosition);
    assert.ok(Math.max(...normal) - Math.min(...normal) < 0.08, "plateau");
    for (const p of normal) assert.ok(p > 0.35 && p < 0.5, `normal ${p}`);
    assert.ok(tempGaugePosition(115) > 0.6);
    assert.equal(tempGaugePosition(TEMP_POINTS.at(-1)[0]), 1);
    assert.equal(tempGaugePosition(150), 1);
    assert.equal(tempGaugePosition(NaN), 0);
  });

  it("is monotonic and puts the hot end in the red band", () => {
    let prev = -1;
    for (let c = 0; c <= 140; c += 0.5) {
      const p = tempGaugePosition(c);
      assert.ok(p >= prev);
      prev = p;
    }
    const red = SMALL_GAUGES.temp.zones[0];
    assert.ok(tempGaugePosition(124) >= red.from && tempGaugePosition(105) < red.from);
  });
});

describe("gauge inputs", () => {
  const f = (over) => ({ source: "mod", ignition: 2, fuel: 0.6, waterTemp: 90, ...over });

  it("read with the ignition on or unknown, rest with it off or without a signal", () => {
    assert.deepEqual(gaugeInputs(f({})), { fuel: 0.6, temp: tempGaugePosition(90) });
    assert.deepEqual(gaugeInputs(f({ ignition: null })), { fuel: 0.6, temp: tempGaugePosition(90) });
    assert.deepEqual(gaugeInputs(f({ ignition: 3 })).fuel, 0.6);
    for (const over of [{ ignition: 0 }, { ignition: 1 }, { source: null }]) assert.deepEqual(gaugeInputs(f(over)), { fuel: null, temp: null });
    assert.deepEqual(gaugeInputs(null), { fuel: null, temp: null });
    assert.deepEqual(gaugeInputs({ source: "script", ignition: 2 }), { fuel: null, temp: null });
  });

  it("drive the needles: climb with the ignition on, sink to the pin with it off", () => {
    const needle = () => ({ restAngle: -54, maxAngle: 54, angleFor: (v) => -50 + 100 * v, setAngle() {} });
    const motion = createGaugeMotion({ fuel: { needle: needle() }, temp: { needle: needle() } }, { thermal: THERMAL, tempPoints: TEMP_POINTS });
    const [fuel] = motion.items;
    let now = 0;
    const run = (frame, ms) => {
      for (let end = now + ms; now < end; now += 1000 / 60) motion.setFrame(frame, now);
    };
    run(f({ fuel: 0.5 }), 5000);
    assert.ok(fuel.sim.x > -50 && fuel.sim.x < 0, `still climbing: ${fuel.sim.x}`);
    run(f({ fuel: 0.5 }), 60000);
    assert.ok(Math.abs(fuel.sim.x) < 0.01);
    run(f({ ignition: 0 }), 60000);
    assert.equal(fuel.sim.x, -54 - THERMAL.fuel.preload);
  });
});

describe("gauges on anticlockwise scales", () => {
  it("rest at their start and clamp to the stops either way round", () => {
    const angles = [];
    // Scale from 150 deg (empty) anticlockwise to 30 deg (full).
    const needle = () => ({ restAngle: 150, maxAngle: 30, angleFor: (v) => 150 - 120 * v, setAngle: (a) => angles.push(a) });
    const thermal = { fuel: { ...THERMAL.fuel, preload: 2 }, temp: { ...THERMAL.temp, preload: 0 } };
    const motion = createGaugeMotion({ fuel: { needle: needle() }, temp: { needle: needle() } }, { thermal, tempPoints: TEMP_POINTS });
    const [fuel, temp] = motion.items;
    assert.equal(fuel.sim.x, 152, "preload pulls past the rest stop, away from the scale");
    assert.equal(temp.sim.x, 150);
    motion.render(0);
    assert.deepEqual(angles, [150, 150], "drawn clamped onto the rest stop");
    let now = 0;
    for (; now < 120000; now += 1000 / 60) motion.setFrame({ source: "mod", ignition: 2, fuel: 0.5, waterTemp: 200 }, now);
    angles.length = 0;
    motion.render(now);
    assert.ok(Math.abs(angles[0] - 90) < 0.01 && Math.abs(angles[1] - 30) < 0.01, JSON.stringify(angles));
  });
});

describe("palettes", () => {
  it("parse colours", () => {
    assert.deepEqual(parseColor("#ff8000"), [255, 128, 0, 1]);
    assert.deepEqual(parseColor("#fff"), [255, 255, 255, 1]);
    assert.deepEqual(parseColor("rgba(1, 2, 3, 0.5)"), [1, 2, 3, 0.5]);
    assert.deepEqual(parseColor("transparent"), [0, 0, 0, 0]);
    assert.equal(parseColor('"Helvetica Neue", sans-serif'), null);
  });

  it("night has every day key and blends between them", () => {
    assert.deepEqual(Object.keys(NIGHT).sort(), Object.keys(DAY).sort());
    for (const [k, v] of Object.entries(DAY)) if (k !== "font") assert.ok(parseColor(v) && parseColor(NIGHT[k]), k);
    const half = mixPalette(DAY, NIGHT, 0.5);
    assert.equal(half.font, DAY.font);
    const same = (a, b) => assert.deepEqual(parseColor(a), parseColor(b));
    same(mixPalette(DAY, NIGHT, 0).mark, DAY.mark);
    same(mixPalette(DAY, NIGHT, 1).mark, NIGHT.mark);
    const [r0] = parseColor(DAY.panel), [r1] = parseColor(NIGHT.panel), [rh] = parseColor(half.panel);
    assert.ok(Math.abs(rh - (r0 + r1) / 2) <= 0.5);
  });
});
