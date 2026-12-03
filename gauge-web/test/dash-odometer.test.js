import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ODOMETER, createDistanceTracker, drumPositions, rollPositions } from "../public/js/dash/odometer.js";
import { parseParams } from "../public/js/dash/params.js";

const near = (actual, expected, eps = 1e-6) =>
  assert.ok(actual.length === expected.length && actual.every((a, i) => Math.abs(a - expected[i]) < eps),
    `${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);

describe("drum positions", () => {
  it("shows whole digits with a continuously turning lowest drum", () => {
    near(drumPositions(323166, 6), [3, 2, 3, 1, 6, 6]);
    near(drumPositions(323166.4, 6), [3, 2, 3, 1, 6, 6.4]);
    near(drumPositions(30.7, 4, 0.1), [0, 3, 0, 7]);
    near(drumPositions(30.75, 4, 0.1), [0, 3, 0, 7.5]);
  });

  it("carries into the higher drums only during the end of a 9 -> 0", () => {
    near(drumPositions(12999.4, 6), [0, 1, 2, 9, 9, 9.4]);
    near(drumPositions(12999.5, 6), [0, 1, 2, 9, 9, 9.5]);
    // At ...9.95 the 9s and the 2 are mid-roll together, the 1 not yet.
    near(drumPositions(12999.95, 6), [0, 1, 2.6, 9.8, 9.9, 9.95]);
    near(drumPositions(13000, 6), [0, 1, 3, 0, 0, 0]);
    near(drumPositions(199999.96, 6), [1, 9.36, 9.68, 9.84, 9.92, 9.96]);
    near(drumPositions(199999.99, 6), [1.68, 9.84, 9.92, 9.96, 9.98, 9.99]);
  });

  it("rolls over at the top", () => {
    near(drumPositions(999.9, 4, 0.1), [9, 9, 9, 9]);
    near(drumPositions(999.97, 4, 0.1), [9, 9, 9.4, 9.7]);
    near(drumPositions(999.99, 4, 0.1), [9.2, 9.6, 9.8, 9.9]);
    near(drumPositions(1000, 4, 0.1), [0, 0, 0, 0]);
    near(drumPositions(1000.05, 4, 0.1), [0, 0, 0, 0.5]);
    near(drumPositions(1000000.2, 6), [0, 0, 0, 0, 0, 0.2]);
  });

  it("treats junk as zero", () => {
    near(drumPositions(NaN, 6), [0, 0, 0, 0, 0, 0]);
  });
});

describe("fast roll", () => {
  it("takes the shorter way round and ends on the target", () => {
    near(rollPositions([9, 2], [1, 7], 0), [9, 2]);
    near(rollPositions([9, 2], [1, 7], 1), [1, 7]);
    const mid = rollPositions([9, 2], [1, 7], 0.5);
    near(mid, [0, 9.5]); // 9 -> 0 -> 1 forwards, 2 -> 9.5 backwards
  });
});

describe("distance tracker", () => {
  const frame = (t, odometer, speed = 0, vehicle = "car") => ({ source: "mod", t, odometer, speed, vehicle });

  it("follows the odometer and accumulates the trip", () => {
    const d = createDistanceTracker({ total: 5, trip: 12.3 });
    assert.equal(d.update(frame(0, 1000), 0), "none");
    assert.equal(d.total, 1000);
    assert.equal(d.trip, 12.3);
    // 120 km/h for 30 s at 60 Hz = 1 km
    let odo = 1000;
    for (let i = 1; i <= 1800; i++) {
      odo += 120 / 3600 / 60;
      d.update(frame(i * (1000 / 60), odo, 120), 0);
    }
    assert.ok(Math.abs(d.total - 1001) < 1e-6);
    assert.ok(Math.abs(d.trip - 13.3) < 1e-6);
    near(d.positions(0).total, drumPositions(d.total, 6));
  });

  it("detects a new car by a backwards or implausible step and does not add it to the trip", () => {
    const d = createDistanceTracker();
    d.update(frame(0, 187432.6), 0);
    d.update(frame(16, 187432.61), 16);
    const trip = d.trip;
    assert.equal(d.update(frame(33, 1200.5), 33), "jump"); // backwards
    assert.equal(d.total, 1200.5);
    assert.equal(d.trip, trip);
    assert.equal(d.update(frame(50, 243117), 50), "jump"); // forwards, far too fast
    assert.equal(d.trip, trip);
    // Plausible after the jump again
    assert.equal(d.update(frame(66, 243117.0005), 66), "drive");
    // Different vehicle with a plausible reading is a new car too
    assert.equal(d.update(frame(83, 243117.001, 0, "other"), 83), "jump");
  });

  it("allows long gaps at plausible speed", () => {
    const d = createDistanceTracker();
    d.update(frame(0, 100), 0);
    assert.equal(d.update(frame(60000, 102), 0), "drive"); // 2 km in a minute: 120 km/h
    assert.equal(d.trip, 2);
  });

  it("shows a jump as a brief roll, not a pop", () => {
    const d = createDistanceTracker();
    d.update(frame(0, 187432), 0);
    d.update(frame(16, 243117), 1000);
    const start = d.positions(1000).total;
    near(start, drumPositions(187432, 6));
    const mid = d.positions(1000 + ODOMETER.jumpRollMs / 2).total;
    assert.ok(mid.some((p, i) => Math.abs(p - start[i]) > 0.1));
    near(d.positions(1000 + ODOMETER.jumpRollMs).total, drumPositions(243117, 6));
  });

  it("integrates speed when the source has no odometer", () => {
    const d = createDistanceTracker({ total: 50000, trip: 1 });
    const og = (t, speed) => ({ source: "outgauge", t, odometer: null, speed, vehicle: null });
    for (let i = 0; i <= 3600; i++) d.update(og(i * 10, 100), 0); // 36 s at 100 km/h = 1 km
    assert.ok(Math.abs(d.total - 50001) < 1e-6, String(d.total));
    assert.ok(Math.abs(d.trip - 2) < 1e-6);
    // A gap longer than maxGapS is not integrated, neither is a no-signal pause.
    d.update(og(36000 + 5000, 100), 0);
    d.update({ source: null, t: 41100, odometer: null, speed: 0 }, 0);
    d.update(og(41200, 100), 0);
    assert.ok(Math.abs(d.total - 50001) < 1e-6);
  });

  it("rolls to the odometer when a source with one takes over", () => {
    const d = createDistanceTracker({ total: 50000 });
    d.update({ source: "outgauge", t: 0, odometer: null, speed: 0 }, 0);
    assert.equal(d.update(frame(16, 80000), 16), "jump");
    assert.equal(d.total, 80000);
  });

  it("resets the trip and wraps it after 999.9", () => {
    const d = createDistanceTracker({ trip: 999.95 });
    d.update(frame(0, 10), 0);
    d.update(frame(1000, 10.1), 0);
    assert.ok(Math.abs(d.trip - 0.05) < 1e-6);
    d.takeChanged();
    d.resetTrip(500);
    assert.equal(d.trip, 0);
    assert.equal(d.takeChanged(), true);
    assert.equal(d.takeChanged(), false);
    near(d.positions(500 + ODOMETER.resetRollMs).trip, [0, 0, 0, 0]);
  });
});

describe("counter page params", () => {
  it("parses odometer, trip and script", () => {
    const p = parseParams("?static=1&odometer=323166.4&trip=30.7&script=1");
    assert.equal(p.odometer, 323166.4);
    assert.equal(p.trip, 30.7);
    assert.equal(p.script, true);
    assert.equal(parseParams("?odometer=-5").odometer, 0);
    assert.equal(parseParams("").trip, 0);
  });
});
