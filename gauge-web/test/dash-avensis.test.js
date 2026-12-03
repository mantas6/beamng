import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateNumerals, generateTicks, polar, restAngle, valueToAngle } from "../public/js/dash/geometry.js";
import { SEGMENTS, fieldPath, layoutText, segmentPolygons } from "../public/js/dash/lcd.js";
import { CHECK_ONLY_IDS, LAMP_IDS } from "../public/js/dash/lamps.js";
import { STAGE } from "../public/js/dash/stage.js";
import { LCD_BOXES, SMALL_GAUGES, VARIANTS } from "../public/js/dash/styles/avensis/faces.js";
import { LAMP_DEFS, LAMP_RULES, PUMP_CELL } from "../public/js/dash/styles/avensis/lamps.js";
import { DIALS, GAUGES, LAYOUT, PROPORTIONS, RIM, SLOTS } from "../public/js/dash/styles/avensis/layout.js";
import { GLOW } from "../public/js/dash/styles/avensis/lighting.js";
import { DARK, GROUPS, LIT } from "../public/js/dash/styles/avensis/palette.js";
import { STYLES } from "../public/js/dash/styles/list.js";
import { POWER, powerLevels, powered, stepPower } from "../public/js/dash/styles/avensis/power.js";
import {
  clockTime, formatAmbient, formatClock, formatOdometer, formatTrip, msToNextMinute, nextReadout,
} from "../public/js/dash/styles/avensis/readouts.js";
import { TEMP_POINTS, TUNING } from "../public/js/dash/styles/avensis/tuning.js";
import { tempGaugePosition } from "../public/js/dash/needle-physics.js";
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

  it("is fully lit with power whatever the illumination: lamps fixed, the setting marked unused", () => {
    for (const k of ["lampRed", "lampAmber", "lampGreen", "lampBlue"]) {
      assert.equal(DARK[k], LIT[k], k);
      for (const keys of Object.values(GROUPS)) assert.ok(!keys.includes(k), k);
    }
    assert.equal(STYLES.find((s) => s.id === "avensis")?.illumination, false);
    assert.equal(STYLES.find((s) => s.id === "carina")?.illumination, undefined);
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

  it("stepper needles rest exactly at zero, with no pin, hub or bounce", () => {
    for (const d of [VARIANTS["6k"].tach, VARIANTS["8k"].speedo, SMALL_GAUGES.fuel, SMALL_GAUGES.temp]) {
      assert.equal(restAngle(d.scale, d.needle), d.scale.startAngle, d.id);
      assert.equal(d.stopPin, null);
      assert.equal(d.hub, 0);
    }
    for (const t of Object.values(TUNING)) {
      assert.equal(t.restitution, 0);
      assert.equal(t.preload, 0);
      assert.ok(t.zeta >= 1);
    }
  });

  it("temperature: middle of the gauge across the normal range, red ticks only when overheating", () => {
    for (const c of [85, 90, 100]) assert.equal(tempGaugePosition(c, TEMP_POINTS), 0.5);
    const red = SMALL_GAUGES.temp.zones[0].from;
    assert.ok(tempGaugePosition(110, TEMP_POINTS) < red && tempGaugePosition(128, TEMP_POINTS) >= red);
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
      // The needle pivots at the centre and sweeps its whole travel (to the end stop) in view.
      const end = valueToAngle(cfg.scale, 1) + Math.sign(cfg.scale.endAngle - cfg.scale.startAngle) * cfg.needle.overshoot;
      const from = cfg.scale.startAngle;
      for (let i = 0; i <= 40; i++) {
        const a = from + ((end - from) * i) / 40;
        for (const r of [0, cfg.needle.length / 2, cfg.needle.length]) {
          const p = at(g, r, a);
          assert.ok(clearOfDials(p, (cfg.needle.baseWidth * g.r) / 2), `${kind} needle at ${a} deg`);
          assert.ok(onStage(p, 4));
        }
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
    assert.ok(!LAMP_RULES.bulbCheck.includes("glow"), "the glow plug lamp has its own rule");
    for (const d of LAMP_DEFS.filter((l) => l.only)) assert.equal(d.only, "6k", d.id);
  });
});
