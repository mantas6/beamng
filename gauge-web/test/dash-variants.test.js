import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AUTO_6K_MAX_RPM, VARIANTS, chooseVariant, createVariantSelector } from "../public/js/dash/variants.js";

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
    assert.deepEqual(VARIANTS["8k"].tach.lamps.map((l) => l.id), ["economy"]);
    assert.deepEqual(VARIANTS["6k"].speedo.windows.map((w) => w.id), ["odometer", "trip"]);
  });
});
