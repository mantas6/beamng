import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GAME_SMOOTHING } from "../public/js/dash/reconstruct.js";
import {
  DRIVES, GEARS_LOOP_S, IGNITION_LOOP_S, IGNITION_STEPS, createFrameClock, createGameSmoother, createSendGate, fakeDrive, gearsDrive, ignitionDrive,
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

describe("ignition in the drives", () => {
  it("loop: accessory, then on with the engine still off (the bulb check runs into the start), then on", () => {
    assert.equal(fakeDrive(0).ignition, 1);
    assert.equal(fakeDrive(1.6).ignition, 2);
    assert.equal(fakeDrive(1.6).running, false);
    assert.equal(fakeDrive(3.5).running, true);
    assert.equal(fakeDrive(41).ignition, 1, "and again on the next loop");
    for (let t = 0; t < GEARS_LOOP_S; t += 0.5) assert.equal(gearsDrive(t).ignition, 2);
  });

  it("ignition: a parked key cycle from off, with a long stop at on before the start", () => {
    assert.equal(DRIVES.ignition, ignitionDrive);
    const changes = [];
    for (let i = 0; i < IGNITION_LOOP_S * 2 * 100; i++) {
      const t = i / 100;
      const d = ignitionDrive(t);
      if (d.ignition !== changes.at(-1)?.ignition) changes.push({ t: Math.round(d.cycle * 100) / 100, ignition: d.ignition });
      assert.equal(d.kmh, 0);
      assert.equal(d.handbrake, true);
      assert.equal(d.running, d.rpm === 800, `idling exactly while running, ${t} s`);
      if (d.ignition < 2) assert.equal(d.running, false);
    }
    assert.deepEqual(changes.slice(0, IGNITION_STEPS.length).map((c) => c.ignition), [0, 1, 2, 3, 2, 0]);
    assert.deepEqual(changes.slice(0, IGNITION_STEPS.length).map((c) => c.t), IGNITION_STEPS.map(([from]) => from));
    assert.equal(changes.length, 2 * IGNITION_STEPS.length - 1, "loops (off at the end runs into off at the start)");
    const on = IGNITION_STEPS.find(([, level]) => level === 2)[0];
    const start = IGNITION_STEPS.find(([, level]) => level === 3)[0];
    assert.ok(start - on >= 6, "engine stopped well past the end of the bulb check");
    assert.equal(ignitionDrive(on + 5).running, false);
    assert.equal(ignitionDrive(start + 0.5).rpm, 250, "cranking");
    assert.equal(ignitionDrive(start + 2).running, true);
  });
});
