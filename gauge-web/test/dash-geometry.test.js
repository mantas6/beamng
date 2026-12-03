import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  bandPath, endStopAngle, generateNumerals, generateTicks, needleAngle, needlePath, numeralCentre, polar, restAngle, scaleDirection,
  valueToAngle, windowGeometry,
} from "../public/js/dash/geometry.js";
import { VARIANTS } from "../public/js/dash/styles/carina/faces.js";

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const scale = { min: 0, max: 6000, startAngle: -135, endAngle: 135 };
const needle = { length: 0.9, tail: 0.2, baseWidth: 0.04, tipWidth: 0.01, tailWidth: 0.08, restBelow: 5, overshoot: 6 };

describe("polar", () => {
  it("measures clockwise from 12 o'clock", () => {
    near(polar(10, 0).x, 0);
    near(polar(10, 0).y, -10);
    near(polar(10, 90).x, 10);
    near(polar(10, 90).y, 0, 1e-9);
    near(polar(10, -135).x, -Math.SQRT1_2 * 10);
    near(polar(10, -135).y, Math.SQRT1_2 * 10);
  });
});

describe("value to angle", () => {
  it("maps the scale ends and the middle", () => {
    assert.equal(valueToAngle(scale, 0), -135);
    assert.equal(valueToAngle(scale, 3000), 0);
    assert.equal(valueToAngle(scale, 6000), 135);
    assert.equal(valueToAngle(scale, 1000), -90);
  });

  it("clamps at the stop pin and the end stop", () => {
    assert.equal(restAngle(scale, needle), -140);
    assert.equal(needleAngle(scale, needle, 0), -135);
    assert.equal(needleAngle(scale, needle, -500), -140);
    assert.equal(needleAngle(scale, needle, 6100), valueToAngle(scale, 6100));
    assert.equal(needleAngle(scale, needle, 9000), 141);
  });

  it("handles scales that run anticlockwise", () => {
    const ccw = { min: 0, max: 1, startAngle: 150, endAngle: 30 };
    assert.equal(scaleDirection(ccw), -1);
    assert.equal(scaleDirection(scale), 1);
    assert.equal(valueToAngle(ccw, 0.5), 90);
    assert.equal(restAngle(ccw, needle), 155);
    assert.equal(endStopAngle(ccw, needle), 24);
    assert.equal(needleAngle(ccw, needle, -1), 155);
    assert.equal(needleAngle(ccw, needle, 0.25), 120);
    assert.equal(needleAngle(ccw, needle, 5), 24);
    assert.equal(needleAngle(ccw, needle, NaN), 155);
  });

  it("rests on non-finite values", () => {
    assert.equal(needleAngle(scale, needle, NaN), -140);
    assert.equal(needleAngle(scale, needle, Infinity), -140);
  });

  it("puts every variant's numerals on the right angles", () => {
    const { tach } = VARIANTS["8k"];
    assert.equal(valueToAngle(tach.scale, 4000), 0);
    assert.equal(valueToAngle(VARIANTS["6k"].speedo.scale, 110), 0);
    assert.equal(valueToAngle(VARIANTS["8k"].speedo.scale, 120), 0);
  });
});

describe("ticks and numerals", () => {
  it("dedupes classes, earlier wins", () => {
    const ticks = generateTicks(scale, [
      { every: 1000, rOuter: 1, length: 0.1, width: 1 },
      { every: 500, rOuter: 1, length: 0.05, width: 1 },
    ]);
    assert.equal(ticks.length, 13);
    assert.equal(ticks.filter((t) => t.def === 0).length, 7);
    assert.deepEqual(ticks.slice(0, 3).map((t) => [t.value, t.def]), [[0, 0], [500, 1], [1000, 0]]);
    assert.equal(ticks.at(-1).angle, 135);
  });

  it("ticks explicit values, on a scale running either way", () => {
    const back = { min: 0, max: 1, startAngle: 130, endAngle: 50 };
    const ticks = generateTicks(back, [
      { at: [1, 0], rOuter: 1, length: 0.1, width: 1 },
      { at: [0.5, 1], rOuter: 1, length: 0.05, width: 1 },
    ]);
    assert.deepEqual(ticks.map((t) => [t.value, t.angle, t.def]), [[0, 130, 0], [0.5, 90, 1], [1, 50, 0]]);
  });

  it("generates the variant scales", () => {
    const count = (cfg) => generateTicks(cfg.scale, cfg.ticks).length;
    assert.equal(count(VARIANTS["6k"].tach), 13);
    assert.equal(count(VARIANTS["8k"].tach), 17);
    assert.equal(count(VARIANTS["6k"].speedo), 23);
    assert.equal(count(VARIANTS["8k"].speedo), 25);
    assert.deepEqual(generateNumerals(VARIANTS["6k"].tach.scale, VARIANTS["6k"].tach.numerals).map((n) => n.text),
      ["0", "1", "2", "3", "4", "5", "6"]);
    assert.deepEqual(generateNumerals(VARIANTS["8k"].speedo.scale, VARIANTS["8k"].speedo.numerals).map((n) => n.text).slice(-2),
      ["220", "240"]);
  });

  it("limits a numeral set to a value range", () => {
    const s240 = { min: 0, max: 240, startAngle: -120, endAngle: 120 };
    assert.deepEqual(generateNumerals(s240, { every: 40, from: 20, to: 220 }).map((n) => n.text), ["20", "60", "100", "140", "180", "220"]);
    assert.deepEqual(generateNumerals(s240, { every: 40, from: 40 }).map((n) => n.value), [40, 80, 120, 160, 200, 240]);
    assert.deepEqual(generateNumerals(s240, { every: 20, to: 0 }).map((n) => [n.text, n.angle]), [["0", -120]]);
  });

  it("pushes numeral boxes inside the given radius", () => {
    const top = numeralCentre(0, 100, 20, 10);
    near(top.x, 0);
    near(top.y, -90);
    const right = numeralCentre(90, 100, 20, 10);
    near(right.x, 80);
    const diag = numeralCentre(45, 100, 10, 10);
    near(Math.hypot(diag.x, diag.y), 100 - 20 * Math.SQRT1_2);
  });
});

describe("paths and windows", () => {
  it("uses the large-arc flag only past 180 degrees", () => {
    assert.match(bandPath(10, 8, 0, 90), /A10,10 0 0 1/);
    assert.match(bandPath(10, 8, -135, 135), /A10,10 0 1 1/);
  });

  it("draws the needle pointing up", () => {
    const d = needlePath(needle, 100);
    assert.match(d, /^M-0\.5,-89\.5 /);
    assert.ok(d.includes("0,20"), d);
  });

  it("splits windows into cells in stage units", () => {
    const w = windowGeometry({ id: "trip", x: -0.2, y: 0.2, w: 0.4, h: 0.1, cells: 4, tenths: 1 }, { cx: 1000, cy: 500, r: 100 });
    assert.equal(w.x, 980);
    assert.equal(w.y, 520);
    assert.equal(w.cells.length, 4);
    near(w.cells[1].x, 990);
    assert.deepEqual(w.cells.map((c) => c.tenths), [false, false, false, true]);
  });
});
