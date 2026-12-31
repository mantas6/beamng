import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CAP_HEIGHT, generateNumerals, numeralCentre, numeralHalfSize } from "../public/js/dash/geometry.js";
import { VARIANTS } from "../public/js/dash/styles/carina/faces.js";
import { AUTO_6K_MAX_RPM, chooseVariant, createVariantSelector } from "../public/js/dash/variants.js";

describe("chooseVariant", () => {
  it("honours an explicit setting", () => {
    assert.equal(chooseVariant("6k", 8000, "gasoline"), "6k");
    assert.equal(chooseVariant("8k", 4000, "diesel"), "8k");
  });

  it("uses the rev limit when known", () => {
    assert.equal(chooseVariant("auto", AUTO_6K_MAX_RPM, "gasoline"), "6k");
    assert.equal(chooseVariant("auto", AUTO_6K_MAX_RPM + 1, "diesel"), "8k");
    assert.equal(chooseVariant("auto", 4800, null), "6k");
  });

  it("falls back to the fuel type", () => {
    assert.equal(chooseVariant("auto", null, "diesel"), "6k");
    assert.equal(chooseVariant("auto", null, "gasoline"), "8k");
    assert.equal(chooseVariant("auto", null, null), "8k");
  });
});

describe("variant selector", () => {
  const frame = (maxRpm, fuelType, source = "demo") => ({ source, maxRpm, fuelType });

  it("follows the car and ignores no-signal frames", () => {
    const s = createVariantSelector("auto");
    assert.equal(s.update(frame(4800, "diesel")), "6k");
    assert.equal(s.update(frame(null, null, null)), "6k");
    assert.equal(s.update(frame(6800, "gasoline")), "8k");
    assert.equal(s.update(frame(6800, "gasoline")), "8k");
  });

  it("switches when the setting changes and back to auto", () => {
    const s = createVariantSelector("auto");
    s.update(frame(4800, "diesel"));
    assert.equal(s.setSetting("8k"), "8k");
    assert.equal(s.update(frame(4800, "diesel")), "8k");
    assert.equal(s.setSetting("auto"), "6k");
    assert.equal(s.setSetting(/** @type {any} */ ("bogus")), "6k");
  });
});

describe("variant configs", () => {
  it("have the expected ranges and red zones", () => {
    assert.equal(VARIANTS["6k"].tach.scale.max, 6000);
    assert.equal(VARIANTS["6k"].speedo.scale.max, 220);
    assert.equal(VARIANTS["8k"].tach.scale.max, 8000);
    assert.equal(VARIANTS["8k"].speedo.scale.max, 240);
    assert.equal(VARIANTS["6k"].tach.zones[0].from, 5000);
    assert.equal(VARIANTS["8k"].tach.zones[0].from, 6500);
    assert.deepEqual(VARIANTS["6k"].speedo.windows.map((w) => w.id), ["odometer", "trip"]);
  });

  it("have large counters with equal digits, clear of the hub and the print", () => {
    /** Gap between a window and a box (centre, half-size); negative when they overlap. */
    const gap = (w, b) => Math.max(
      Math.abs(w.x + w.w / 2 - b.x) - w.w / 2 - b.halfW,
      Math.abs(w.y + w.h / 2 - b.y) - w.h / 2 - b.halfH,
    );
    for (const { name, speedo } of Object.values(VARIANTS)) {
      const [odometer, trip] = speedo.windows;
      assert.equal(odometer.h, trip.h, "same digit height");
      assert.ok(Math.abs(odometer.w / odometer.cells - trip.w / trip.cells) < 1e-9, "same digit pitch");
      assert.ok(Math.abs(-speedo.hub - (odometer.y + odometer.h) - (trip.y - speedo.hub)) < 1e-9, "equally far from the hub");
      const n = speedo.numerals;
      const print = generateNumerals(speedo.scale, n).map(({ text, angle }) => {
        const half = numeralHalfSize(text, n.size, n.letterSpacing);
        return { text, ...numeralCentre(angle, n.rOuter, half.halfW, half.halfH), ...half };
      });
      for (const l of speedo.legends) {
        const half = numeralHalfSize(l.text, l.size);
        print.push({ text: l.text, x: l.x, y: l.y - (CAP_HEIGHT * l.size) / 2, ...half });
      }
      for (const w of speedo.windows) {
        assert.ok(w.h >= 0.13, `${w.id} is large`);
        assert.ok(Math.abs(w.x + w.w / 2) < 1e-9, `${w.id} is centred`);
        assert.ok(gap(w, { x: 0, y: 0, halfW: speedo.hub, halfH: speedo.hub }) > 0.06, `${name} ${w.id} is clear of the hub`);
        for (const p of print) assert.ok(gap(w, p) > 0.04, `${name} ${w.id} is clear of "${p.text}": ${gap(w, p)}`);
      }
    }
  });
});
