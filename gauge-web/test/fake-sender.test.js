import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GAME_SMOOTHING } from "../public/js/dash/reconstruct.js";
import {
  GEARS_LOOP_S, createFrameClock, createGameSmoother, createSendGate, gearsDrive,
} from "../scripts/lib/fake-sender.js";

/** Frame times (ms) for `seconds` of a frame clock. */
function frameTimes(clock, seconds) {
  const out = [];
  for (let t = clock.next(); t < seconds * 1000; t += clock.next()) out.push(t);
  return out;
}

/** Deterministic random numbers in [0, 1). */
function seeded(seed = 7) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

describe("game timing model", () => {
  it("sends on every frame below the cap and caps faster frame rates", () => {
    for (const [fps, expected] of [[10, 10], [30, 30], [100, 60], [144, 60]]) {
      const gate = createSendGate(60);
      const sent = frameTimes(createFrameClock({ fps, jitter: 0.1, random: seeded() }), 10).filter((t) => gate.due(t)).length;
      assert.ok(Math.abs(sent / 10 - expected) <= 1, `${fps} fps: ${sent / 10}/s`);
    }
  });

  it("never sends more than one packet per frame, also after a stall", () => {
    const gate = createSendGate(60);
    assert.equal(gate.due(5), true);
    assert.equal(gate.due(6), false);
    assert.equal(gate.due(405), true); // one packet, not a burst for the missed ticks
    assert.equal(gate.due(406), false);
    assert.equal(gate.due(420), true);
  });

  it("varies frame times by the jitter and inserts stalls", () => {
    const clock = createFrameClock({ fps: 30, jitter: 0.2, hitchEvery: 3, hitchMs: [250, 400], random: seeded() });
    const gaps = [];
    let t = 0;
    for (let i = 0; i < 400; i++) {
      const dt = clock.next();
      gaps.push({ t, dt });
      t += dt;
    }
    const stalls = gaps.filter((g) => g.dt >= 250);
    assert.ok(stalls.length >= 3, `${stalls.length} stalls`);
    for (const s of stalls) assert.ok(s.dt <= 400);
    for (let i = 1; i < stalls.length; i++) assert.ok(Math.abs(stalls[i].t - stalls[i - 1].t - 3000) < 450);
    for (const g of gaps.filter((g) => g.dt < 250)) assert.ok(g.dt >= (1000 / 30) * 0.8 - 1e-9 && g.dt <= (1000 / 30) * 1.2 + 1e-9);
  });

  it("smooths rpm and speed once per frame like the game", () => {
    const s = createGameSmoother();
    assert.deepEqual(s.step({ rpm: 1000, kmh: 10, gear: 1 }), { rpm: 1000, kmh: 10, gear: 1 });
    const next = s.step({ rpm: 2000, kmh: 20, gear: 2 });
    assert.equal(next.gear, 2);
    assert.ok(Math.abs(next.rpm - (1000 + GAME_SMOOTHING * 1000)) < 1e-9);
    assert.ok(Math.abs(next.kmh - (10 + GAME_SMOOTHING * 10)) < 1e-9);
  });
});

describe("gears drive", () => {
  it("runs through the gears, brakes to a stop and blips, on a loop", () => {
    const at = (t) => gearsDrive(t);
    const gears = new Set();
    let maxRpm = 0, maxKmh = 0;
    for (let t = 0; t < GEARS_LOOP_S; t += 0.01) {
      const d = at(t);
      gears.add(d.gear);
      maxRpm = Math.max(maxRpm, d.rpm);
      maxKmh = Math.max(maxKmh, d.kmh);
      assert.ok(d.rpm >= 790 && d.rpm <= 6100, `rpm ${d.rpm} at ${t}`);
      assert.ok(d.kmh >= 0 && d.kmh <= 135, `speed ${d.kmh} at ${t}`);
      assert.equal(d.running, true);
    }
    assert.deepEqual([...gears].sort(), [0, 1, 2, 3, 4]);
    assert.ok(maxRpm > 5900 && maxKmh > 125);
    assert.equal(at(1).kmh, 0);
    assert.ok(at(28).rpm > 4000 && at(28).kmh === 0 && at(28).gear === 0, "blip in neutral");
    assert.deepEqual(at(5.5), { ...at(5.5 + GEARS_LOOP_S), t: 5.5 });
  });
});
