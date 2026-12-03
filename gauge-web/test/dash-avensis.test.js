import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { endStopAngle, generateNumerals, generateTicks, needleAngle, polar, restAngle, valueToAngle } from "../public/js/dash/geometry.js";
import { SEGMENTS, fieldPath, layoutText, segmentPolygons } from "../public/js/dash/lcd.js";
import { CHECK_ONLY_IDS, LAMP_IDS, LOW_FUEL } from "../public/js/dash/lamps.js";
import { STAGE } from "../public/js/dash/stage.js";
import { LCD_BOXES, SMALL_GAUGES, SMALL_REST_BELOW, VARIANTS } from "../public/js/dash/styles/avensis/faces.js";
import { LAMP_DEFS, LAMP_RULES, PUMP_CELL } from "../public/js/dash/styles/avensis/lamps.js";
import { DIALS, GAUGES, LAYOUT, PROPORTIONS, RIM, SLOTS } from "../public/js/dash/styles/avensis/layout.js";
import { GLOW } from "../public/js/dash/styles/avensis/lighting.js";
import { DARK, GROUPS, LIT, LIT_NIGHT, NIGHT_HUE_SHIFT, NIGHT_TINTED } from "../public/js/dash/styles/avensis/palette.js";
import { POWER, TINT_MS, powerLevels, powered, stepPower, stepTint, tintLevel } from "../public/js/dash/styles/avensis/power.js";
import {
  clockTime, formatAmbient, formatClock, formatOdometer, formatTrip, msToNextMinute, nextReadout,
} from "../public/js/dash/styles/avensis/readouts.js";
import {
  FUEL_POINTS, FUEL_RESERVE, TEMP_MOVES_FROM, TEMP_POINTS, THERMAL, TUNING,
} from "../public/js/dash/styles/avensis/tuning.js";
import { fuelGaugePosition, gaugeInputs, tempGaugePosition } from "../public/js/dash/needle-physics.js";
import { createGaugeMotion } from "../public/js/dash/motion.js";
import avensis from "../public/js/dash/styles/avensis/index.js";

/** Polygons in a path. */
const polys = (d) => (d.match(/M/g) ?? []).length;

describe("seven-segment LCD", () => {
  it("maps digits to the usual segments", () => {
    assert.equal(SEGMENTS["8"].length, 7);
    assert.equal(SEGMENTS["1"], "bc");
    assert.equal(SEGMENTS["-"], "g");
    for (let d = 0; d <= 9; d++) assert.ok(SEGMENTS[String(d)].length >= 2, String(d));
  });

  it("draws slanted hexagonal segments inside the cell", () => {
    const seg = segmentPolygons({ w: 20, h: 40, t: 4, slant: 0.1 });
    assert.deepEqual(Object.keys(seg).sort(), ["a", "b", "c", "d", "e", "f", "g"]);
    for (const pts of Object.values(seg)) {
      assert.equal(pts.length, 6);
      for (const [x, y] of pts) assert.ok(x >= 0 && x <= 20 + 40 * 0.1 && y >= 0 && y <= 40, `${x},${y}`);
    }
    // Leaning right: the top segment sits further right than the bottom one.
    assert.ok(seg.a[0][0] > seg.d[0][0]);
  });

  it("right-aligns text and puts decimal points on the cell before", () => {
    assert.deepEqual(layoutText("30.7", 6).map((c) => c.ch + (c.point ? "." : "")).join(""), "   30.7");
    assert.deepEqual(layoutText("1234567", 6).map((c) => c.ch).join(""), "234567");
    assert.equal(layoutText("", 3).length, 3);
  });

  it("paths: every segment for the ghosts, only the lit ones otherwise", () => {
    const field = { x: 0, y: 0, cells: 4, pitch: 30, cell: { w: 20, h: 40, t: 4 }, points: [2], colonAfter: 1 };
    assert.equal(polys(fieldPath(field, null)), 4 * 7 + 1 + 2);
    assert.equal(polys(fieldPath(field, "8888")), 28 + 2);
    assert.equal(polys(fieldPath(field, "1.5")), 2 + 5 + 1 + 2);
    assert.equal(polys(fieldPath(field, "    ")), 0, "blank: no colon either");
  });
});

describe("Avensis readouts", () => {
  it("formats the odometer, trip, outside temperature and clock", () => {
    assert.equal(formatOdometer(297477.9), "297477");
    assert.equal(formatOdometer(1_234_567), "234567");
    assert.equal(formatOdometer(NaN), "0");
    assert.equal(formatTrip(30.79), "30.7");
    assert.equal(formatTrip(0), "0.0");
    assert.equal(formatTrip(0.3), "0.3");
    assert.equal(formatAmbient(null), "--");
    assert.equal(formatAmbient(undefined), "--");
    assert.equal(formatAmbient(9.6), "10");
    assert.equal(formatAmbient(-0.3), "0");
    assert.equal(formatAmbient(-12.4), "-12");
    assert.equal(formatAmbient(99), "70");
    assert.equal(formatClock(9, 5), "905");
    assert.equal(formatClock(23, 59), "2359");
    assert.equal(nextReadout("odo"), "trip");
    assert.equal(nextReadout("trip"), "odo");
  });

  it("takes a fixed time or the device's, and waits for the next whole minute", () => {
    const d = new Date(2024, 0, 1, 7, 41, 15, 500);
    assert.deepEqual(clockTime("11:28", d), { h: 11, m: 28 });
    assert.deepEqual(clockTime(null, d), { h: 7, m: 41 });
    assert.deepEqual(clockTime("bogus", d), { h: 7, m: 41 });
    assert.equal(msToNextMinute(d), 44_500);
    assert.equal(msToNextMinute(new Date(2024, 0, 1, 7, 41, 59, 999)), 1);
  });
});

describe("Avensis lighting", () => {
  it("is dark without power or signal and lit with the ignition on or unknown", () => {
    assert.equal(powered(null), false);
    assert.equal(powered({ source: null, ignition: 2 }), false);
    assert.equal(powered({ source: "mod", ignition: 0 }), false);
    assert.equal(powered({ source: "mod", ignition: 1 }), false);
    assert.equal(powered({ source: "mod", ignition: 2 }), true);
    assert.equal(powered({ source: "outgauge", ignition: null }), true);
  });

  it("lights the needles first, then the markings, in well under a second", () => {
    assert.ok(POWER.ms < 1000);
    let p = 0, t = 0;
    const seen = [];
    while (p < 1) {
      p = stepPower(p, true, 1000 / 60);
      t += 1000 / 60;
      seen.push(powerLevels(p));
    }
    assert.ok(t <= POWER.ms + 17);
    for (const l of seen) assert.ok(l.needles >= l.marks);
    assert.ok(seen.some((l) => l.needles === 1 && l.marks < 0.5), "needles fully lit before the markings are half way");
    assert.deepEqual(powerLevels(0), { needles: 0, marks: 0 });
    assert.deepEqual(powerLevels(1), { needles: 1, marks: 1 });
  });

  it("reverses the sequence on power-off: markings go first", () => {
    assert.equal(stepPower(1, false, POWER.ms / 2), 0.5);
    const mid = powerLevels(0.3);
    assert.ok(mid.marks === 0 && mid.needles > 0);
    assert.equal(stepPower(0.4, true, 0), 0.4);
  });

  it("keeps the print crisp: a faint, wide glow under it, a little more round the needles", () => {
    assert.ok(GLOW.marks.opacity > 0 && GLOW.marks.opacity <= 0.2, "barely visible");
    for (const b of GLOW.marks.blur) assert.ok(b >= 0.02, "no tight blur hugging the print");
    assert.ok(GLOW.needles.opacity > GLOW.marks.opacity && GLOW.needles.opacity <= 0.5);
    // The needle bitmap leaves R * 0.049 round the needle (needle.js).
    for (const b of GLOW.needles.blur) assert.ok(b > 0 && b <= 0.021);
  });

  it("has every palette group in both looks", () => {
    assert.deepEqual(Object.keys(DARK).sort(), Object.keys(LIT).sort());
    for (const keys of Object.values(GROUPS)) for (const k of keys) assert.ok(k in LIT, k);
    for (const k of ["panel", "mark", "font"]) assert.ok(k in LIT, k);
  });

  it("is fully lit with power whatever the illumination: lamps fixed, nothing dims", () => {
    for (const k of ["lampRed", "lampAmber", "lampGreen", "lampBlue"]) {
      assert.equal(DARK[k], LIT[k], k);
      assert.equal(LIT_NIGHT[k], LIT[k], k);
      for (const keys of Object.values(GROUPS)) assert.ok(!keys.includes(k), k);
    }
  });

  it("tints only the print and the LCD back-light with the headlamps, slightly more amber at the same lightness", () => {
    assert.deepEqual(Object.keys(LIT_NIGHT).sort(), Object.keys(LIT).sort());
    for (const k of Object.keys(LIT)) assert.equal(LIT_NIGHT[k] !== LIT[k], NIGHT_TINTED.includes(k), k);
    for (const k of NIGHT_TINTED) assert.ok(GROUPS.marks.includes(k), k);
    assert.ok(NIGHT_HUE_SHIFT >= 4 && NIGHT_HUE_SHIFT <= 10, "slight");
    for (const k of NIGHT_TINTED) {
      const a = oklch(LIT[k]), b = oklch(LIT_NIGHT[k]);
      assert.ok(Math.abs(b.L - a.L) < 0.003, `${k}: same lightness`);
      assert.ok(Math.abs(b.C - a.C) < 0.004, `${k}: same chroma`);
      assert.ok(Math.abs(b.h - a.h - NIGHT_HUE_SHIFT) < 0.6, `${k}: hue turned by NIGHT_HUE_SHIFT towards yellow`);
      assert.ok(b.h < 80, `${k}: still amber, not yellow`);
    }
  });

  it("fades the tint both ways in a few hundred ms, eased, reversible", () => {
    assert.ok(TINT_MS >= 200 && TINT_MS <= 600);
    assert.equal(stepTint(0, true, TINT_MS / 2), 0.5);
    assert.equal(stepTint(0.5, false, TINT_MS), 0);
    assert.equal(stepTint(0.3, true, 0), 0.3);
    assert.equal(tintLevel(0), 0);
    assert.equal(tintLevel(1), 1);
    assert.equal(tintLevel(0.5), 0.5);
    assert.ok(tintLevel(0.02) < 0.01, "eased start: no step");
  });
});

describe("Avensis faces", () => {
  it("speedometer 0-240 with 120 at the top, large and small numerals", () => {
    const s = VARIANTS["6k"].speedo;
    assert.equal(s, VARIANTS["6k"].speedo);
    assert.equal(valueToAngle(s.scale, 120), 0);
    assert.equal(valueToAngle(s.scale, 0), -120);
    assert.equal(valueToAngle(s.scale, 240), 120);
    const [large, small, zero] = s.numerals;
    assert.deepEqual(generateNumerals(s.scale, large).map((n) => n.text), ["40", "80", "120", "160", "200", "240"]);
    assert.deepEqual(generateNumerals(s.scale, small).map((n) => n.text), ["20", "60", "100", "140", "180", "220"]);
    assert.deepEqual(generateNumerals(s.scale, zero).map((n) => n.text), ["0"]);
    assert.ok(large.size > 1.4 * small.size);
    const red = s.zones.flatMap((z) => generateTicks(s.scale, s.ticks).filter((t) => t.value >= z.from && t.value <= z.to).map((t) => t.value));
    assert.deepEqual(red, [30, 50]);
    assert.equal(VARIANTS["8k"].speedo.scale.max, 240);
  });

  it("tachometers 0-6 and 0-8 with the middle at the top and red ticks from 5 and 6.5", () => {
    for (const [name, max, mid, redFrom] of [["6k", 6000, 3000, 5100], ["8k", 8000, 4000, 6500]]) {
      const t = VARIANTS[name].tach;
      assert.equal(t.scale.max, max);
      assert.equal(valueToAngle(t.scale, mid), 0);
      assert.equal(t.zones[0].from, redFrom);
      assert.equal(t.zones[0].band, false);
      assert.equal(t.numerals.italic, true);
    }
  });

  it("stepper needles: the big dials' rest exactly at zero, with no pin, hub or bounce", () => {
    for (const d of [VARIANTS["6k"].tach, VARIANTS["8k"].speedo, VARIANTS["6k"].speedo, VARIANTS["8k"].tach]) {
      assert.equal(restAngle(d.scale, d.needle), d.scale.startAngle, d.id);
      assert.equal(d.stopPin, null);
      assert.equal(d.hub, 0);
    }
    for (const t of [...Object.values(TUNING), ...Object.values(THERMAL)]) {
      assert.equal(t.preload, 0);
    }
    for (const t of Object.values(TUNING)) {
      assert.equal(t.restitution, 0);
      assert.ok(t.zeta >= 1);
    }
  });

  it("small gauges: the needles rest a little beyond the low end of the scale, R and the cold end", () => {
    const { fuel, temp } = SMALL_GAUGES;
    for (const kind of ["fuel", "temp"]) {
      assert.ok(SMALL_REST_BELOW[kind] >= 5 && SMALL_REST_BELOW[kind] <= 12, kind);
      assert.equal(SMALL_GAUGES[kind].needle.restBelow, SMALL_REST_BELOW[kind]);
      assert.equal(SMALL_GAUGES[kind].stopPin, null);
      assert.equal(SMALL_GAUGES[kind].hub, 0);
    }
    // Further in the direction of decreasing value: anticlockwise from R, clockwise from the cold end.
    assert.equal(restAngle(fuel.scale, fuel.needle), 180 - SMALL_REST_BELOW.fuel);
    assert.equal(restAngle(temp.scale, temp.needle), -180 + SMALL_REST_BELOW.temp);
  });

  it("temperature: at rest while the engine is cold, moving from about 60 C, middle across the normal range, red ticks only when overheating", () => {
    const t = SMALL_GAUGES.temp;
    const rest = restAngle(t.scale, t.needle);
    const angle = (c) => needleAngle(t.scale, t.needle, tempGaugePosition(c, TEMP_POINTS));
    assert.equal(TEMP_MOVES_FROM, 60);
    for (const c of [-30, 0, 20, 40, 59, TEMP_MOVES_FROM, NaN]) assert.ok(Math.abs(angle(c) - rest) < 1e-9, `${c} C at rest`);
    // Leaves the rest position without a jump ...
    assert.ok(Math.abs(angle(TEMP_MOVES_FROM + 0.1) - rest) < 1, "no jump at 60 C");
    assert.ok(angle(62) !== rest && tempGaugePosition(62, TEMP_POINTS) < 0, "62 C: off the rest position, still below the cold end");
    // ... climbs through the cold end, and is on the scale well before the normal running range.
    assert.ok(tempGaugePosition(65, TEMP_POINTS) > 0);
    assert.ok(tempGaugePosition(75, TEMP_POINTS) > 0.3 && tempGaugePosition(75, TEMP_POINTS) < 0.5);
    for (const c of [82, 85, 90, 100, 104]) assert.equal(tempGaugePosition(c, TEMP_POINTS), 0.5, `${c} C`);
    const red = t.zones[0].from;
    assert.ok(tempGaugePosition(110, TEMP_POINTS) < red && tempGaugePosition(128, TEMP_POINTS) >= red);
    assert.equal(tempGaugePosition(150, TEMP_POINTS), 1);
    // Monotonic and continuous, 0.1 C steps.
    let prev = tempGaugePosition(-40, TEMP_POINTS);
    for (let c = -40; c <= 160; c += 0.1) {
      const p = tempGaugePosition(c, TEMP_POINTS);
      assert.ok(p >= prev - 1e-12 && p - prev < 0.005, `${c.toFixed(1)} C`);
      prev = p;
    }
  });

  it("fuel: an empty tank at rest below R, the reserve on R, half on 1/2, full on 1/1", () => {
    const f = SMALL_GAUGES.fuel;
    const rest = restAngle(f.scale, f.needle);
    const angle = (x) => needleAngle(f.scale, f.needle, fuelGaugePosition(x, FUEL_POINTS));
    assert.equal(FUEL_RESERVE, LOW_FUEL.on, "on R where the low-fuel lamp comes on");
    assert.ok(Math.abs(angle(0) - rest) < 1e-9);
    assert.ok(Math.abs(angle(-1) - rest) < 1e-9);
    assert.equal(fuelGaugePosition(FUEL_RESERVE, FUEL_POINTS), 0);
    assert.ok(angle(0.05) > rest && angle(0.05) < valueToAngle(f.scale, 0), "between rest and R");
    assert.equal(fuelGaugePosition(0.5, FUEL_POINTS), 0.5);
    assert.equal(fuelGaugePosition(1, FUEL_POINTS), 1);
    assert.equal(fuelGaugePosition(2, FUEL_POINTS), 1);
    let prev = -Infinity;
    for (let x = 0; x <= 1.0001; x += 0.001) {
      const p = fuelGaugePosition(x, FUEL_POINTS);
      assert.ok(p > prev, x.toFixed(3));
      prev = p;
    }
    // Shared default: the level itself.
    assert.equal(fuelGaugePosition(0.37), 0.37);
    assert.equal(fuelGaugePosition(1.2), 1);
  });

  it("small gauges: rise from rest at ignition-on, the temperature needle only once the engine is warm, sink back at ignition-off", () => {
    const needle = (kind) => {
      const c = SMALL_GAUGES[kind];
      return { restAngle: restAngle(c.scale, c.needle), maxAngle: endStopAngle(c.scale, c.needle), angleFor: (v) => needleAngle(c.scale, c.needle, v), setAngle() {} };
    };
    const motion = createGaugeMotion({ fuel: { needle: needle("fuel") }, temp: { needle: needle("temp") } }, { thermal: THERMAL, tempPoints: TEMP_POINTS, fuelPoints: FUEL_POINTS });
    const [fuel, temp] = motion.items;
    const rest = { fuel: fuel.needle.restAngle, temp: temp.needle.restAngle };
    assert.equal(fuel.sim.x, rest.fuel);
    assert.equal(temp.sim.x, rest.temp);
    let now = 0;
    const run = (frame, ms) => {
      for (let end = now + ms; now < end; now += 1000 / 60) motion.setFrame(frame, now);
    };
    const frame = (over) => ({ source: "mod", ignition: 2, fuel: 0.5, waterTemp: 20, ...over });
    run(frame({ ignition: 0 }), 2000);
    assert.equal(fuel.sim.x, rest.fuel);
    run(frame({}), 1000);
    assert.ok(fuel.sim.x > rest.fuel && fuel.sim.x < 269, `fuel rising from rest: ${fuel.sim.x}`);
    assert.equal(temp.sim.x, rest.temp, "cold engine: the temperature needle stays put");
    run(frame({ waterTemp: 59 }), 30000);
    assert.ok(Math.abs(fuel.sim.x - 270) < 0.01, "fuel on 1/2");
    assert.equal(temp.sim.x, rest.temp);
    run(frame({ waterTemp: 90 }), 30000);
    assert.ok(Math.abs(temp.sim.x + 270) < 0.01, "temperature in the middle");
    run(frame({ ignition: 0, waterTemp: 90 }), 30000);
    assert.equal(fuel.sim.x, rest.fuel);
    assert.equal(temp.sim.x, rest.temp);
    // Fuel 0 and no signal: at rest too.
    assert.deepEqual(gaugeInputs({ source: "mod", ignition: 2, fuel: 0, waterTemp: 20 }, TEMP_POINTS, FUEL_POINTS), { fuel: FUEL_POINTS[0][1], temp: TEMP_POINTS[0][1] });
    assert.deepEqual(gaugeInputs(null, TEMP_POINTS, FUEL_POINTS), { fuel: null, temp: null });
  });
});

/** Point of a dial at radius fraction `r` and angle, in stage units. */
const at = (c, r, angle) => {
  const p = polar(r * c.r, angle);
  return { x: c.cx + p.x, y: c.cy + p.y };
};
const onStage = (p, m = 0) => p.x >= m && p.y >= m && p.x <= STAGE.width - m && p.y <= STAGE.height - m;
/** Outside both big dials and their rims. */
const clearOfDials = (p, extra = 0) => Object.values(DIALS).every((d) => Math.hypot(p.x - d.cx, p.y - d.cy) > d.r + RIM + extra);

describe("Avensis layout", () => {
  it("draws the small gauges in the real cluster's proportions", () => {
    const { gauge, out, down } = PROPORTIONS;
    for (const [kind, big, side] of [["fuel", DIALS.speedo, -1], ["temp", DIALS.tach, 1]]) {
      const g = GAUGES[kind];
      assert.ok(Math.abs(g.r / big.r - gauge) < 0.01, `${kind} about half the size of its big dial`);
      assert.ok(Math.abs((g.cx - big.cx) / big.r - side * out) < 0.01, `${kind} beside its big dial, on the outer side`);
      assert.ok(Math.abs((g.cy - big.cy) / big.r - down) < 0.01, `${kind} lower than its big dial`);
      // The big dial covers the inner part of the small face, about a quarter of the big radius deep ...
      const overlap = g.r + big.r - Math.hypot(g.cx - big.cx, g.cy - big.cy);
      assert.ok(overlap > 0.2 * big.r && overlap < 0.35 * big.r, `${kind} overlap ${overlap}`);
      // ... and both faces end at about the same height.
      assert.ok(Math.abs(g.cy + g.r - (big.cy + big.r)) < 0.03 * big.r, `${kind} bottom level with its big dial's`);
    }
  });

  it("makes the big dials as large as the group allows across the stage, speedometer left, tachometer right", () => {
    assert.equal(DIALS.speedo.r, DIALS.tach.r);
    assert.ok(DIALS.speedo.cx < DIALS.tach.cx);
    assert.equal(DIALS.speedo.cy, DIALS.tach.cy);
    // The small gauges' rims nearly touch the left and right edges ...
    assert.ok(GAUGES.fuel.cx - GAUGES.fuel.r - RIM >= 0 && GAUGES.fuel.cx - GAUGES.fuel.r - RIM <= 8);
    // ... with only a narrow gap between the big dials' rims, which the lamp column passes below.
    const gap = DIALS.tach.cx - DIALS.speedo.cx - 2 * (DIALS.speedo.r + RIM);
    assert.ok(gap >= 10 && gap <= 40, `gap ${gap}`);
    assert.ok(DIALS.speedo.r >= 280, "no smaller than needed");
    for (const c of [...Object.values(DIALS), ...Object.values(GAUGES)]) {
      assert.ok(onStage({ x: c.cx - c.r - RIM, y: c.cy - c.r - RIM }) && onStage({ x: c.cx + c.r + RIM, y: c.cy + c.r + RIM }), JSON.stringify(c));
    }
  });

  it("runs the small scales half way round the outer side, from 6 to 12 o'clock", () => {
    const { fuel, temp } = SMALL_GAUGES;
    assert.equal(valueToAngle(fuel.scale, 0), 180, "R at the bottom");
    assert.equal(valueToAngle(fuel.scale, 0.5), 270, "1/2 at 9 o'clock");
    assert.equal(Math.abs(valueToAngle(fuel.scale, 1) % 360), 0, "1/1 at the top");
    assert.equal(valueToAngle(temp.scale, 0), -180, "cold at the bottom");
    assert.equal(valueToAngle(temp.scale, 0.5), -270, "middle at 3 o'clock");
    assert.equal(Math.abs(valueToAngle(temp.scale, 1) % 360), 0, "H at the top");
    for (const cfg of [fuel, temp]) {
      const ticks = generateTicks(cfg.scale, cfg.ticks);
      assert.equal(ticks.length, 17, `${cfg.id} in sixteenths`);
    }
    assert.deepEqual(generateTicks(fuel.scale, fuel.ticks).filter((t) => t.def === 0).map((t) => t.value), [0, 0.25, 0.5, 0.75, 1]);
    assert.deepEqual(generateTicks(temp.scale, temp.ticks).filter((t) => t.def === 0).map((t) => t.value), [0, 1]);
    const red = generateTicks(temp.scale, temp.ticks).filter((t) => t.value >= temp.zones[0].from).length;
    assert.equal(red, 3, "three red ticks at H");
  });

  it("prints C over the temperature gauge's cold end in the same lettering as the H, clear of the pictogram, the ticks and the resting needle", () => {
    const t = SMALL_GAUGES.temp, g = GAUGES.temp;
    assert.deepEqual(t.legends.map((l) => l.text), ["H", "C"]);
    const [h, c] = t.legends;
    for (const k of ["size", "italic", "weight"]) assert.equal(c[k], h[k], `C and H: same ${k}`);
    // Centred on the cold end's tick, at the H's (and the fuel gauge's R's) distance from the centre.
    const capMid = (l) => ({ x: l.x, y: l.y - l.size * 0.36 });
    const r = (p) => Math.hypot(p.x, p.y);
    assert.ok(Math.abs(capMid(c).x) < 1e-9 && capMid(c).y > 0, "straight above the bottom tick");
    assert.ok(Math.abs(r(capMid(c)) - r(capMid(h))) < 1e-3, "as far in as the H");
    assert.ok(Math.abs(c.x - SMALL_GAUGES.fuel.legends.find((l) => l.text === "R").x) < 1e-9, "like the fuel gauge's R over its bottom tick");
    // Glyph box in stage units (cap height 0.72 of the size, about 0.62 wide).
    const w = 0.62 * c.size * g.r, hgt = 0.72 * c.size * g.r;
    const box = { x: g.cx + c.x * g.r, y: g.cy + c.y * g.r - hgt / 2 };
    const distToBox = (p) => Math.hypot(Math.max(0, Math.abs(p.x - box.x) - w / 2), Math.max(0, Math.abs(p.y - box.y) - hgt / 2));
    assert.ok(onStage(box, 4) && clearOfDials(box, Math.hypot(w, hgt) / 2), "in view");
    // Thermometer pictogram: drawn extent 0.62 of its box (icons.js).
    const icon = t.icons[0];
    assert.ok(distToBox({ x: g.cx + icon.x * g.r, y: g.cy + icon.y * g.r }) > 0.62 * icon.size * g.r + 4, "clear of the thermometer");
    // Ticks: their inner ends (and the rest of each tick) stay outside the letter.
    for (const tk of generateTicks(t.scale, t.ticks)) {
      const def = t.ticks[tk.def];
      for (const rr of [def.rOuter - def.length, def.rOuter]) {
        assert.ok(distToBox(at(g, rr, tk.angle)) > (def.width * g.r) / 2 + 2, `clear of the tick at ${tk.value}`);
      }
    }
    // The needle at rest passes beside it with a visible gap, the letter readable.
    const rest = restAngle(t.scale, t.needle);
    let gap = Infinity;
    for (let i = 0; i <= 200; i++) gap = Math.min(gap, distToBox(at(g, (t.needle.length * i) / 200, rest)));
    assert.ok(gap > (t.needle.baseWidth * g.r) / 2 + 3, `resting needle ${gap.toFixed(1)} units from the C`);
  });

  it("shows the small gauges' scale, labels, pictogram and whole needle sweep, clear of the big dials", () => {
    for (const kind of ["fuel", "temp"]) {
      const g = GAUGES[kind], cfg = SMALL_GAUGES[kind];
      for (const t of generateTicks(cfg.scale, cfg.ticks)) {
        const def = cfg.ticks[t.def];
        for (const r of [def.rOuter, def.rOuter - def.length]) {
          const p = at(g, r, t.angle);
          assert.ok(onStage(p, 4), `${kind} tick ${t.value} on stage`);
          assert.ok(clearOfDials(p, 2 + (def.width * g.r) / 2), `${kind} tick ${t.value} in view`);
        }
      }
      for (const l of cfg.legends) {
        const p = { x: g.cx + l.x * g.r, y: g.cy + l.y * g.r - l.size * g.r * 0.36 };
        assert.ok(clearOfDials(p, l.size * g.r * 0.8), `${kind} legend ${l.text} in view`);
        assert.ok(Math.hypot(p.x - g.cx, p.y - g.cy) + l.size * g.r * 0.5 < 0.8 * g.r, `${kind} legend ${l.text} inside the ticks`);
      }
      // Drawn extent of the pictograms (icons.js, in icon boxes): pump and arrow 0.5, thermometer in waves 0.62.
      const extent = { fuelSide: 0.5, temp: 0.62 };
      for (const icon of cfg.icons) {
        const c = { x: g.cx + icon.x * g.r, y: g.cy + icon.y * g.r };
        const r = extent[icon.icon] * icon.size * g.r;
        assert.ok(clearOfDials(c, r), `${kind} ${icon.icon} in view`);
        assert.ok(Math.hypot(c.x - g.cx, c.y - g.cy) + r < g.r, `${kind} ${icon.icon} on the face`);
      }
      // The needle pivots at the centre and sweeps its whole travel (from its rest position below the scale to the end stop) in view.
      const end = valueToAngle(cfg.scale, 1) + Math.sign(cfg.scale.endAngle - cfg.scale.startAngle) * cfg.needle.overshoot;
      assert.equal(end, endStopAngle(cfg.scale, cfg.needle));
      const from = restAngle(cfg.scale, cfg.needle);
      assert.ok(Math.abs(from - cfg.scale.startAngle) > 0, `${kind} rests below the scale`);
      for (let i = 0; i <= 40; i++) {
        const a = from + ((end - from) * i) / 40;
        for (const r of [0, cfg.needle.length / 2, cfg.needle.length]) {
          const p = at(g, r, a);
          assert.ok(clearOfDials(p, (cfg.needle.baseWidth * g.r) / 2), `${kind} needle at ${a} deg`);
          assert.ok(onStage(p, 4));
        }
      }
      // At rest the needle lies clear of the labels and the pictogram.
      const half = (cfg.needle.baseWidth * g.r) / 2;
      const tip = at(g, cfg.needle.length, from);
      /** Distance from point p to the needle at rest (pivot to tip), stage units. */
      const toNeedle = (p) => {
        const dx = tip.x - g.cx, dy = tip.y - g.cy;
        const t = Math.max(0, Math.min(1, ((p.x - g.cx) * dx + (p.y - g.cy) * dy) / (dx * dx + dy * dy)));
        return Math.hypot(p.x - (g.cx + t * dx), p.y - (g.cy + t * dy));
      };
      for (const l of cfg.legends) {
        // Glyph box: cap height 0.72 of the size, about 0.62 of the size wide per character.
        const w = 0.62 * l.size * l.text.length * g.r, h = 0.72 * l.size * g.r;
        const c = { x: g.cx + l.x * g.r, y: g.cy + l.y * g.r - h / 2 };
        // Nearest the needle (sampled along it) comes to the glyph box.
        let gap = Infinity;
        for (let i = 0; i <= 200; i++) {
          const p = { x: g.cx + ((tip.x - g.cx) * i) / 200, y: g.cy + ((tip.y - g.cy) * i) / 200 };
          gap = Math.min(gap, Math.hypot(Math.max(0, Math.abs(p.x - c.x) - w / 2), Math.max(0, Math.abs(p.y - c.y) - h / 2)));
        }
        assert.ok(gap > half, `${kind} needle at rest clear of ${l.text} (${gap.toFixed(1)})`);
      }
      for (const icon of cfg.icons) {
        const c = { x: g.cx + icon.x * g.r, y: g.cy + icon.y * g.r };
        assert.ok(toNeedle(c) > extent[icon.icon] * icon.size * g.r + half, `${kind} needle at rest clear of the ${icon.icon} pictogram`);
      }
      const inner = Math.max(...cfg.ticks.map((t) => t.rOuter - t.length));
      assert.ok(cfg.needle.length > inner && cfg.needle.length < inner + 0.05, "the needle tip just reaches the inner ends of the ticks");
    }
  });

  it("is mirror-symmetric where intended: dials, small gauges, top indicators, warning column, side lamps, strips", () => {
    const mirrored = (a, b) => Math.abs(a.cx - (STAGE.width - b.cx)) < 1e-9 && a.cy === b.cy && a.r === b.r;
    assert.ok(mirrored(DIALS.speedo, DIALS.tach));
    assert.ok(mirrored(GAUGES.fuel, GAUGES.temp));
    assert.ok(mirrored(SLOTS.top.signalL, SLOTS.top.signalR));
    assert.ok(mirrored(SLOTS.top.lowBeam, SLOTS.top.fog));
    assert.ok(mirrored(SLOTS.column.oil, SLOTS.column.battery));
    assert.ok(mirrored(SLOTS.column.slip, SLOTS.column.trcOff));
    assert.ok(mirrored(SLOTS.beside.left, SLOTS.beside.right));
    for (const c of [SLOTS.top.highBeam, SLOTS.column.brake, SLOTS.column.abs, SLOTS.column.vsc]) assert.equal(c.cx, STAGE.width / 2);
    const { left, right } = SLOTS.strips;
    assert.equal(left.x + left.w, STAGE.width - right.x);
    assert.equal(left.y, right.y);
    assert.deepEqual(SMALL_GAUGES.temp.scale.startAngle, -SMALL_GAUGES.fuel.scale.startAngle);
    assert.deepEqual(SMALL_GAUGES.temp.scale.endAngle, -SMALL_GAUGES.fuel.scale.endAngle);
  });

  it("puts the seat belt and door lamps just above the small gauges, beside the big dials", () => {
    for (const [lamp, g] of [[SLOTS.beside.left, GAUGES.fuel], [SLOTS.beside.right, GAUGES.temp]]) {
      assert.ok(Math.abs(lamp.cx - g.cx) < 0.1 * g.r, "over the small gauge");
      const above = g.cy - g.r - RIM - (lamp.cy + lamp.r);
      assert.ok(above > 0 && above < 0.15 * g.r, `just above it (${above})`);
    }
  });

  it("keeps stage lamps and strips on the stage, clear of the dials, the small gauges and each other", () => {
    const stage = LAMP_DEFS.filter((d) => d.on === "stage").map((d) => d.place);
    const small = Object.values(GAUGES);
    for (const c of stage) {
      assert.ok(onStage({ x: c.cx - c.r, y: c.cy - c.r }) && onStage({ x: c.cx + c.r, y: c.cy + c.r }), JSON.stringify(c));
      assert.ok(clearOfDials({ x: c.cx, y: c.cy }, c.r), JSON.stringify(c));
      for (const g of small) assert.ok(Math.hypot(c.cx - g.cx, c.cy - g.cy) > c.r + g.r + RIM, JSON.stringify(c));
      for (const o of stage) if (o !== c) assert.ok(Math.hypot(c.cx - o.cx, c.cy - o.cy) >= c.r + o.r, JSON.stringify([c, o]));
    }
    const near = (c, r) => Math.hypot(Math.max(r.x - c.cx, 0, c.cx - (r.x + r.w)), Math.max(r.y - c.cy, 0, c.cy - (r.y + r.h)));
    for (const r of Object.values(SLOTS.strips)) {
      assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= STAGE.width && r.y + r.h <= STAGE.height);
      for (const c of [...Object.values(DIALS), ...small]) assert.ok(near(c, r) > c.r + RIM, JSON.stringify(r));
      for (const c of stage) assert.ok(near(c, r) > c.r, JSON.stringify([r, c]));
    }
    // Strips under the big dials, either side of the column
    assert.ok(SLOTS.strips.left.y > DIALS.speedo.cy + DIALS.speedo.r + RIM);
    assert.ok(SLOTS.strips.left.x + SLOTS.strips.left.w < SLOTS.column.slip.cx - SLOTS.column.slip.r);
    assert.equal(LAYOUT.statusStrip, SLOTS.strips.right);
    assert.equal(LAYOUT.demoStrip, SLOTS.strips.left);
  });

  it("puts the face lamps on the tachometer, clear of the numerals ring and the LCD", () => {
    const t = DIALS.tach;
    const lcd = LCD_BOXES.tach;
    for (const d of LAMP_DEFS.filter((l) => l.on === "tach")) {
      const dist = Math.hypot(d.place.cx - t.cx, d.place.cy - t.cy);
      assert.ok(dist + d.place.r < 0.66 * t.r, d.id);
      const y = (d.place.cy - t.cy) / t.r;
      assert.ok(y + d.place.r / t.r < lcd.y, `${d.id} above the LCD`);
    }
    const g = GAUGES.fuel;
    assert.ok(Math.hypot(PUMP_CELL.cx - g.cx, PUMP_CELL.cy - g.cy) + PUMP_CELL.r < g.r);
  });

  it("shows every lamp signal exactly once; the bulb check lights only lamps it shows", () => {
    assert.deepEqual(LAMP_DEFS.map((l) => l.id).sort(), [...LAMP_IDS].sort());
    for (const id of LAMP_RULES.bulbCheck) assert.ok(LAMP_IDS.includes(id), id);
    for (const id of CHECK_ONLY_IDS) assert.ok(LAMP_RULES.bulbCheck.includes(id) || LAMP_DEFS.find((d) => d.id === id)?.only === undefined, id);
    assert.equal(avensis.lampRules, LAMP_RULES);
    for (const d of LAMP_DEFS.filter((l) => l.only)) assert.equal(d.only, "6k", d.id);
  });
});

/** OKLCH of a #rrggbb colour (L 0..1, C, h degrees). @param {string} hex */
function oklch(hex) {
  const lin = (/** @type {number} */ c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(A, B), h: (Math.atan2(B, A) * 180) / Math.PI };
}
