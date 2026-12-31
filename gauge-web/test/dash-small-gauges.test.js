import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createGaugeMotion } from "../public/js/dash/motion.js";
import {
  advanceThermal, createThermalSim, gaugeInputs as gaugeInputsFor, gaugePosition, setThermalTarget,
} from "../public/js/dash/needle-physics.js";
import { mixPalette, parseColor } from "../public/js/dash/palette.js";
import { endStopAngle, generateTicks, needleAngle, polar, restAngle, scaleDirection } from "../public/js/dash/geometry.js";
import { SECTOR, SMALL_GAUGES, TEMP_RED } from "../public/js/dash/styles/carina/faces.js";
import { GLOW } from "../public/js/dash/styles/carina/lighting.js";
import { DAY, NIGHT } from "../public/js/dash/styles/carina/palette.js";
import { FUEL_POINTS, SCALES, TEMP_POINTS, THERMAL } from "../public/js/dash/styles/carina/tuning.js";

/** The shared mappings with the Carina's scales. */
const tempGaugePosition = (c) => gaugePosition(c, TEMP_POINTS);
const fuelGaugePosition = (level) => gaugePosition(level, FUEL_POINTS);
const gaugeInputs = (frame) => gaugeInputsFor(frame, SCALES);
/** Needle angle of a small gauge at a scale position. */
const angleAt = (g, position) => needleAngle(g.scale, g.needle, position);
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);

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
  const coldStop = -SMALL_GAUGES.temp.needle.restBelow / Math.abs(SMALL_GAUGES.temp.scale.endAngle - SMALL_GAUGES.temp.scale.startAngle);

  it("lies on the cold stop below C, plateaus below mid-scale and reaches H", () => {
    assert.equal(TEMP_POINTS[0][1], coldStop, "the mapping starts at the needle's cold stop");
    for (const c of [-20, 20, 30, NaN]) assert.equal(tempGaugePosition(c), coldStop, String(c));
    assert.ok(tempGaugePosition(40) > coldStop && tempGaugePosition(40) < 0, "leaves the stop gently before C");
    assert.equal(tempGaugePosition(55), 0);
    assert.ok(tempGaugePosition(65) > 0.1);
    const normal = [80, 85, 90, 95, 100].map(tempGaugePosition);
    assert.ok(Math.max(...normal) - Math.min(...normal) < 0.08, "plateau");
    for (const p of normal) assert.ok(p > 0.35 && p < 0.5, `normal ${p}`);
    assert.ok(tempGaugePosition(115) > 0.6);
    assert.equal(tempGaugePosition(TEMP_POINTS.at(-1)[0]), 1);
    assert.equal(tempGaugePosition(150), 1);
  });

  it("is monotonic and passes the red mark only when overheating", () => {
    let prev = -1;
    for (let c = 0; c <= 140; c += 0.5) {
      const p = tempGaugePosition(c);
      assert.ok(p >= prev);
      prev = p;
    }
    assert.ok(tempGaugePosition(126) >= TEMP_RED && tempGaugePosition(110) < TEMP_RED);
  });
});

describe("fuel mapping", () => {
  const { fuel } = SMALL_GAUGES;
  const { startAngle: E, endAngle: F } = fuel.scale;

  it("spreads the tank from the rest stop below E to past F", () => {
    near(angleAt(fuel, fuelGaugePosition(0)), restAngle(fuel.scale, fuel.needle), "empty lies on the rest stop");
    near(angleAt(fuel, fuelGaugePosition(0.5)), (E + F) / 2, "half a tank is mid-scale");
    near(angleAt(fuel, fuelGaugePosition(1)), F + 18, "full is as far past F as empty is below E");
    assert.ok(endStopAngle(fuel.scale, fuel.needle) > F + 18 + 1, "full stays clear of the end stop");
    assert.equal(fuelGaugePosition(-0.1), fuelGaugePosition(0));
    assert.equal(fuelGaugePosition(1.1), fuelGaugePosition(1));
  });

  it("moves the needle evenly over the whole tank, no stop in the way", () => {
    const angles = Array.from({ length: 101 }, (_, i) => angleAt(fuel, fuelGaugePosition(i / 100)));
    for (let i = 1; i < angles.length; i++) near(angles[i] - angles[i - 1], (F - E + 36) / 100, `step to ${i} %`);
  });

  it("clears the letters at both ends", () => {
    for (const [i, level] of [0, 1].entries()) {
      const { x, y, size } = fuel.legends[i];
      const a = (angleAt(fuel, fuelGaugePosition(level)) * Math.PI) / 180;
      const half = size * 0.3, cap = size * 0.717;
      // Distance of the letter's corners from the needle's centre line, all on the scale's side of it
      for (const [cx, cy] of [[x - half, y], [x + half, y], [x - half, y - cap], [x + half, y - cap]]) {
        const across = (cx - fuel.pivot.x) * Math.cos(a) + (cy - fuel.pivot.y) * Math.sin(a);
        assert.ok((level ? -across : across) > fuel.needle.tipWidth / 2, `${fuel.legends[i].text}: ${across}`);
      }
    }
  });
});

describe("sector gauge faces", () => {
  const { fuel, temp } = SMALL_GAUGES;
  const face = 1; // everything is in face radii
  const inFace = (p, margin, what) => assert.ok(Math.hypot(p.x, p.y) <= face - margin, `${what} at ${JSON.stringify(p)}`);
  const fromPivot = (g, r, angle) => {
    const p = polar(r, angle);
    return { x: g.pivot.x + p.x, y: g.pivot.y + p.y };
  };

  it("pivot off to the hub's side, mirror images of each other", () => {
    assert.ok(fuel.pivot.x > 0.3 && fuel.pivot.y === 0, "fuel hub right of centre");
    assert.deepEqual(temp.pivot, { x: -fuel.pivot.x, y: 0 });
    assert.equal(fuel.hub, temp.hub);
    assert.ok(fuel.hub > 0.18 && fuel.hub < 0.25);
    assert.equal(fuel.hubFinish, "grey");
    assert.equal(fuel.stopPin, null);
    // Fuel: E lower left, F upper left, read clockwise; temperature the other way round on the right
    assert.deepEqual([fuel.scale.startAngle, fuel.scale.endAngle], [-90 - SECTOR.halfSpan, -90 + SECTOR.halfSpan]);
    assert.deepEqual([temp.scale.startAngle, temp.scale.endAngle], [90 + SECTOR.halfSpan, 90 - SECTOR.halfSpan]);
    assert.equal(scaleDirection(fuel.scale), 1);
    assert.equal(scaleDirection(temp.scale), -1);
  });

  it("have broad end marks on a thin arc, quarter ticks on the fuel gauge and a red mark below H", () => {
    const ticks = (g) => generateTicks(g.scale, g.ticks).map((t) => [t.value, g.ticks[t.def].cls]);
    assert.deepEqual(ticks(fuel), [[0, "major"], [0.25, "minor"], [0.5, "minor"], [0.75, "minor"], [1, "major"]]);
    assert.deepEqual(ticks(temp), [[0, "major"], [TEMP_RED, "zone-red"], [1, "major"]]);
    assert.ok(TEMP_RED > 0.9 && TEMP_RED < 0.95);
    for (const g of [fuel, temp]) {
      assert.deepEqual(g.zones.map((z) => [z.from, z.to, z.cls]), [[0, 1, "zone-mark"]]);
      const [major] = g.ticks;
      assert.ok(major.width > 2 * g.zones[0].width && major.length > 0.1);
      assert.deepEqual(g.legends.map((l) => l.text), g === fuel ? ["E", "F"] : ["C", "H"]);
      assert.equal(g.numerals, null);
    }
  });

  it("keep scale, letters and pictogram inside the face, the letters beside their marks", () => {
    for (const g of [fuel, temp]) {
      for (const angle of [g.scale.startAngle, g.scale.endAngle, (g.scale.startAngle + g.scale.endAngle) / 2]) {
        inFace(fromPivot(g, SECTOR.arc, angle), 0.1, `${g.id} scale`);
      }
      const side = Math.sign(g.pivot.x);
      for (const [i, l] of g.legends.entries()) {
        const half = (l.size * 0.7) / 2, cap = l.size * 0.717;
        for (const [dx, dy] of [[-half, 0], [half, 0], [-half, -cap], [half, -cap]]) inFace({ x: l.x + dx, y: l.y + dy }, 0.08, `${g.id} ${l.text}`);
        // On the scale's side of the pivot, above the top mark or below the bottom one
        const mark = fromPivot(g, SECTOR.arc - SECTOR.mark.length / 2, i === 0 ? g.scale.startAngle : g.scale.endAngle);
        assert.ok(side * (l.x - g.pivot.x) < 0 && Math.abs(l.x - mark.x) < 0.2, `${g.id} ${l.text} x`);
        assert.ok(i === 0 ? l.y - cap > mark.y : l.y < mark.y, `${g.id} ${l.text} y`);
      }
      const [icon] = g.icons;
      assert.ok(Math.abs(icon.y) < 0.05 && Math.abs(icon.x - g.legends[0].x) < 1e-9, `${g.id} icon at mid height under the letters`);
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) inFace({ x: icon.x + (dx * icon.size) / 2, y: icon.y + (dy * icon.size) / 2 }, 0.1, `${g.id} icon`);
    }
  });

  it("sweep from the rest stop to the end stop without leaving the face", () => {
    for (const g of [fuel, temp]) {
      const n = g.needle;
      const rest = restAngle(g.scale, n), end = endStopAngle(g.scale, n);
      for (let i = 0; i <= 40; i++) {
        const a = rest + ((end - rest) * i) / 40;
        inFace(fromPivot(g, n.length + n.tipWidth / 2, a), 0.05, `${g.id} needle tip at ${a}`);
      }
      assert.ok(n.tail < g.hub, "the tail hides under the hub cap");
      // The tip reaches the inner end of the marks
      assert.ok(Math.abs(n.length - (SECTOR.arc - SECTOR.mark.length)) < 0.03);
    }
  });

  it("rest like the real gauges: well below E and C", () => {
    const fuelStop = restAngle(fuel.scale, fuel.needle);
    assert.equal(fuel.scale.startAngle - fuelStop, 18, "18 degrees below E, away from the scale");
    const coldStop = restAngle(temp.scale, temp.needle);
    assert.equal(coldStop - temp.scale.startAngle, 18, "18 degrees below C, away from the scale");
    assert.equal(needleAngle(temp.scale, temp.needle, tempGaugePosition(20)), coldStop);
    assert.equal(needleAngle(temp.scale, temp.needle, tempGaugePosition(55)), temp.scale.startAngle);
    assert.equal(needleAngle(temp.scale, temp.needle, tempGaugePosition(128)), temp.scale.endAngle);
  });
});

describe("gauge inputs", () => {
  const f = (over) => ({ source: "mod", ignition: 2, fuel: 0.6, waterTemp: 90, ...over });

  it("read with the ignition on or unknown, rest with it off or without a signal", () => {
    assert.deepEqual(gaugeInputs(f({})), { fuel: fuelGaugePosition(0.6), temp: tempGaugePosition(90) });
    assert.deepEqual(gaugeInputs(f({ ignition: null })), { fuel: fuelGaugePosition(0.6), temp: tempGaugePosition(90) });
    assert.deepEqual(gaugeInputs(f({ ignition: 3 })).fuel, fuelGaugePosition(0.6));
    for (const over of [{ ignition: 0 }, { ignition: 1 }, { source: null }]) assert.deepEqual(gaugeInputs(f(over)), { fuel: null, temp: null });
    assert.deepEqual(gaugeInputs(null), { fuel: null, temp: null });
    assert.deepEqual(gaugeInputs({ source: "script", ignition: 2 }), { fuel: null, temp: null });
  });

  it("drive the needles: climb with the ignition on, sink to the pin with it off", () => {
    const needle = () => ({ restAngle: -54, maxAngle: 54, angleFor: (v) => -50 + 100 * v, setAngle() {} });
    const motion = createGaugeMotion({ fuel: { needle: needle() }, temp: { needle: needle() } }, { thermal: THERMAL, scales: SCALES });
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

  /** Both gauges driven by `frame` from rest for 40 s: the angles drawn. */
  const drive = (frame) => {
    const drawn = { fuel: [], temp: [] };
    const gauge = (/** @type {"fuel"|"temp"} */ kind) => {
      const { scale, needle: shape } = SMALL_GAUGES[kind];
      return { needle: {
        restAngle: restAngle(scale, shape), maxAngle: endStopAngle(scale, shape),
        angleFor: (v) => needleAngle(scale, shape, v), setAngle: (a) => drawn[kind].push(a),
      } };
    };
    const motion = createGaugeMotion({ fuel: gauge("fuel"), temp: gauge("temp") }, { thermal: THERMAL, scales: SCALES });
    for (let now = 0; now < 40000; now += 1000 / 60) {
      motion.setFrame(frame, now);
      motion.render(now);
    }
    return drawn;
  };

  it("lie on the stops below E and C alike with an empty tank and cold engine or the ignition off", () => {
    for (const frame of [f({ fuel: 0, waterTemp: 20 }), f({ ignition: 0 }), null]) {
      const drawn = drive(frame);
      for (const kind of /** @type {const} */ (["fuel", "temp"])) {
        const stop = restAngle(SMALL_GAUGES[kind].scale, SMALL_GAUGES[kind].needle);
        for (const a of drawn[kind]) near(a, stop, kind);
      }
    }
  });

  it("rise smoothly from the stops below E and C: coolant at 55 degC onto C, a full tank past F", () => {
    const drawn = drive(f({ fuel: 1, waterTemp: 55 }));
    const marks = { fuel: SMALL_GAUGES.fuel.scale.endAngle + 18, temp: SMALL_GAUGES.temp.scale.startAngle };
    for (const kind of /** @type {const} */ (["fuel", "temp"])) {
      const a = drawn[kind], dir = scaleDirection(SMALL_GAUGES[kind].scale);
      assert.equal(a[0], restAngle(SMALL_GAUGES[kind].scale, SMALL_GAUGES[kind].needle), `${kind} starts on its stop`);
      for (let i = 1; i < a.length; i++) {
        const step = (a[i] - a[i - 1]) * dir;
        assert.ok(step >= 0 && step < 0.5, `${kind} moves steadily towards its reading: ${a[i - 1]} -> ${a[i]}`);
      }
      assert.ok(Math.abs(a.at(-1) - marks[kind]) < 0.01, `${kind} ends on its reading: ${a.at(-1)}`);
    }
  });
});

describe("gauges on anticlockwise scales", () => {
  it("rest at their start and clamp to the stops either way round", () => {
    const angles = [];
    // Scale from 150 deg (empty) anticlockwise to 30 deg (full).
    const needle = () => ({ restAngle: 150, maxAngle: 30, angleFor: (v) => 150 - 120 * v, setAngle: (a) => angles.push(a) });
    const thermal = { fuel: { ...THERMAL.fuel, preload: 2 }, temp: { ...THERMAL.temp, preload: 0 } };
    const motion = createGaugeMotion({ fuel: { needle: needle() }, temp: { needle: needle() } }, { thermal, scales: SCALES });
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

  it("back-lights the night print in a green-tinted white, crisp with only a faint glow", () => {
    for (const k of ["mark", "drumDigit", "tenthsBg"]) {
      const [r, g, b] = parseColor(NIGHT[k]);
      assert.ok(g > b && b > r, `${k}: green leads, a cool tint`);
      assert.ok(r >= 0.75 * g && g - r <= 60, `${k}: still a white, not a green display`);
    }
    assert.ok(GLOW.marks.opacity > 0 && GLOW.marks.opacity <= 0.2, "barely visible");
    for (const b of GLOW.marks.blur) assert.ok(b >= 0.02, "no tight blur hugging the print");
    assert.ok(GLOW.needles.opacity > GLOW.marks.opacity && GLOW.needles.opacity <= 0.5);
    // The needle bitmap leaves R * 0.049 round the needle (needle.js).
    for (const b of GLOW.needles.blur) assert.ok(b > 0 && b <= 0.021);
  });
});
