import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createNeedleMotion } from "../public/js/dash/motion.js";
import {
  MAX_GAP, advance, createSim, driveAngle, needleInputs, setTarget, step, withStops,
} from "../public/js/dash/needle-physics.js";
import { TUNING } from "../public/js/dash/styles/carina/tuning.js";

const MIN = -140, MAX = 141;
const params = (kind) => withStops(TUNING[kind], MIN, MAX);

/** Run a step response from `from` to `to`, sampled every ms. */
function response(kind, from, to, seconds = 3) {
  const p = params(kind);
  const sim = createSim(from);
  setTarget(sim, to, p);
  const xs = [];
  for (let i = 0; i < seconds * 1000; i++) {
    advance(sim, 0.001, p);
    xs.push(sim.x);
  }
  return { sim, xs };
}

/** Time (s) after which the response stays within `band` of the step size. */
function settlingTime(xs, from, to, band = 0.02) {
  let last = 0;
  xs.forEach((x, i) => {
    if (Math.abs(x - to) > band * Math.abs(to - from)) last = i + 1;
  });
  return last / 1000;
}

describe("needle step response", () => {
  for (const kind of ["tach", "speedo"]) {
    it(`${kind} converges and settles exactly on the target`, () => {
      const { sim } = response(kind, -90, 30);
      assert.equal(sim.settled, true);
      assert.equal(sim.x, 30);
      assert.equal(sim.v, 0);
    });
  }

  it("tach overshoots a sharp step a little (2-7 %) and settles within 0.4 s", () => {
    const { xs } = response("tach", -100, 40);
    const overshoot = (Math.max(...xs) - 40) / 140;
    assert.ok(overshoot > 0.02 && overshoot < 0.07, `overshoot ${overshoot}`);
    assert.ok(settlingTime(xs, -100, 40) < 0.4);
    // The step down mirrors it.
    const down = response("tach", 40, -100).xs;
    assert.ok(Math.min(...down) < -100 - 0.02 * 140);
  });

  it("speedo does not overshoot and settles within 1 s", () => {
    const { xs } = response("speedo", -100, 40);
    assert.ok(Math.max(...xs) <= 40 + 1e-6, `peak ${Math.max(...xs)}`);
    assert.ok(settlingTime(xs, -100, 40) < 1);
    const down = response("speedo", 40, -100).xs;
    assert.ok(Math.min(...down) >= -100 - 1e-6);
  });

  it("is stable and decaying per substep (pure step)", () => {
    let s = { x: 0, v: 0 };
    for (let i = 0; i < 4800; i++) s = step(s, 50, 1 / 480, params("tach"));
    assert.ok(Math.abs(s.x - 50) < 1e-6 && Math.abs(s.v) < 1e-4);
  });
});

describe("timing", () => {
  const fakeNeedle = () => ({
    restAngle: MIN, maxAngle: MAX, angleFor: (v) => Math.min(MAX, -135 + v * 0.045), setAngle() {},
  });
  const views = () => [{ name: "6k", tach: { needle: fakeNeedle() }, speedo: { needle: fakeNeedle() } }];

  /** Frames with jittered arrival, rendered at `hz`; returns tach angle at every 1/60 s. */
  function run(hz) {
    const motion = createNeedleMotion(views(), TUNING);
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const arrivals = [];
    for (let t = 100; t < 3000; t += 1000 / 60) arrivals.push(t + rand() * 12);
    const rpmAt = (t) => (t < 800 ? 800 : t < 1300 ? 4200 : t < 2000 ? 2000 + t : 1500);
    const samples = new Map();
    let a = 0;
    const frames = Math.round(3 * hz);
    for (let i = 0; i <= frames; i++) {
      const now = (i * 1000) / hz;
      while (a < arrivals.length && arrivals[a] <= now) {
        const t = arrivals[a++];
        motion.setFrame({ source: "demo", ignition: 2, rpm: rpmAt(t), speed: 50 }, t);
      }
      motion.render(now, () => true);
      const k = (now * 60) / 1000;
      if (Math.abs(k - Math.round(k)) < 1e-6) samples.set(Math.round(k), motion.items[0].sim.x);
    }
    return samples;
  }

  it("gives the same motion at 60, 120 and 144 Hz frame pacing", () => {
    const a = run(60), b = run(120), c = run(144);
    let n = 0;
    for (const [k, x] of a) {
      assert.ok(Math.abs(x - b.get(k)) < 1e-9, `60 vs 120 at ${k}: ${x} ${b.get(k)}`);
      if (c.has(k)) {
        assert.ok(Math.abs(x - c.get(k)) < 1e-9, `60 vs 144 at ${k}`);
        n++;
      }
    }
    assert.ok(a.size > 150 && n > 30);
  });

  /**
   * A game stream (source `source`): `rpmAt` sampled every `interval` ms with
   * the game's per-frame smoothing, server time stamps, arrival 3 ms later;
   * rendered at `hz`. Returns the tach angle and the true reading's angle at
   * every render.
   */
  function game({ source, interval, hz = 60, rpmAt = (t) => 1000 + 2 * t, until = 3000 }) {
    const motion = createNeedleMotion(views(), TUNING);
    const needle = fakeNeedle();
    const out = [];
    let y = null, next = 0;
    for (let i = 0; i * (1000 / hz) <= until; i++) {
      const now = (i * 1000) / hz;
      for (; next + 3 <= now; next += interval) {
        y = y === null ? rpmAt(next) : y + 0.2 * (rpmAt(next) - y);
        motion.setFrame({ source, t: 1_000_000 + next, ignition: 2, rpm: y, speed: 50 }, next + 3);
      }
      motion.render(now, () => true);
      out.push({ now, x: motion.items[0].sim.x, truth: needle.angleFor(rpmAt(now)) });
    }
    return out;
  }

  it("leaves a 60 Hz game stream exactly as a plain one", () => {
    const rpmAt = (t) => 3000 + 1500 * Math.sin(t / 250);
    const mod = game({ source: "mod", interval: 1000 / 60, rpmAt });
    const plain = game({ source: "demo", interval: 1000 / 60, rpmAt });
    mod.forEach((m, i) => assert.equal(m.x, plain[i].x, `at ${m.now} ms`));
  });

  it("follows a 10 Hz game stream far closer than its smoothed samples", () => {
    const err = (out) => Math.max(...out.filter((o) => o.now > 1500).map((o) => Math.abs(o.x - o.truth)));
    const mod = err(game({ source: "mod", interval: 100 }));
    const plain = err(game({ source: "demo", interval: 100 }));
    // a 2000 rpm/s ramp: the plain needle trails by ~0.5 s, the reconstructed one by ~0.15 s
    assert.ok(plain > 40, `plain ${plain}`);
    assert.ok(mod < plain / 3, `mod ${mod} vs plain ${plain}`);
  });

  it("gives the same motion on a slow game stream whatever the frame pacing", () => {
    const rpmAt = (t) => 3000 + 1500 * Math.sin(t / 250);
    const a = game({ source: "mod", interval: 100, rpmAt, hz: 60 });
    const b = game({ source: "mod", interval: 100, rpmAt, hz: 20 });
    for (const o of b) {
      const k = a.find((p) => Math.abs(p.now - o.now) < 1e-6);
      if (k) assert.ok(Math.abs(k.x - o.x) < 0.1, `at ${o.now}: ${k.x} vs ${o.x}`);
    }
  });

  it("settles after a long gap instead of simulating it", () => {
    const p = params("tach");
    const sim = createSim(-90);
    setTarget(sim, 100, p);
    advance(sim, 0.05, p);
    assert.ok(sim.x > -90 && sim.x < 100);
    advance(sim, 10, p);
    assert.equal(sim.x, 100);
    assert.equal(sim.settled, true);
  });

  it("stays finite and inside the stops for a gap just under the limit", () => {
    for (const kind of ["tach", "speedo"]) {
      const p = params(kind);
      const sim = createSim(MIN);
      setTarget(sim, MAX + 50, p);
      advance(sim, MAX_GAP * 0.99, p);
      assert.ok(Number.isFinite(sim.x) && sim.x >= MIN && sim.x <= MAX);
      setTarget(sim, MIN - 20, p);
      advance(sim, MAX_GAP * 0.99, p);
      assert.ok(Number.isFinite(sim.x) && sim.x >= MIN && sim.x <= MAX);
    }
  });

  it("skips settled needles and ignores input noise inside the deadband", () => {
    const p = params("tach");
    const sim = createSim(10);
    for (let i = 0; i < 100; i++) {
      setTarget(sim, 10 + (i % 2 ? 0.05 : -0.05), p);
      advance(sim, 1 / 60, p);
    }
    assert.equal(sim.settled, true);
    assert.equal(sim.x, 10);
    assert.equal(advance(sim, 1 / 60, p), false);
  });
});

describe("end stops", () => {
  it("hold at the pin, bounce and the bounce decays", () => {
    const p = params("tach");
    const sim = createSim(-60); // ignition off from ~1700 rpm
    setTarget(sim, MIN - TUNING.tach.preload, p);
    const peaks = [];
    let prev = sim.x, rising = false;
    for (let i = 0; i < 1500 && !sim.settled; i++) {
      advance(sim, 0.001, p);
      assert.ok(sim.x >= MIN);
      if (sim.x === prev) continue; // substeps are longer than the 1 ms sampling
      if (sim.x < prev && rising) peaks.push(prev - MIN);
      rising = sim.x > prev;
      prev = sim.x;
    }
    assert.equal(sim.settled, true);
    assert.equal(sim.x, MIN);
    assert.ok(peaks.length >= 1, "bounces");
    assert.ok(peaks[0] > 0.3 && peaks[0] < 8, `first bounce ${peaks[0]}`);
    for (let i = 1; i < peaks.length; i++) assert.ok(peaks[i] < peaks[i - 1]);
  });

  it("hold at the end stop", () => {
    const p = params("tach");
    const sim = createSim(0);
    setTarget(sim, MAX, p);
    for (let i = 0; i < 1000; i++) {
      advance(sim, 0.001, p);
      assert.ok(sim.x <= MAX);
    }
    assert.equal(sim.x, MAX);
  });
});

describe("power and readings", () => {
  const needle = { restAngle: -140, angleFor: (v) => -135 + v * 0.045 };

  it("drops the tach with the ignition off but keeps the speedo reading", () => {
    const f = (ignition, source = "mod") => ({ source, ignition, rpm: 3000, speed: 80 });
    assert.deepEqual(needleInputs(f(0)), { rpm: null, speed: 80 });
    assert.deepEqual(needleInputs(f(1)), { rpm: null, speed: 80 });
    assert.deepEqual(needleInputs(f(2)), { rpm: 3000, speed: 80 });
    assert.deepEqual(needleInputs(f(3)), { rpm: 3000, speed: 80 });
    assert.deepEqual(needleInputs(f(null, "outgauge")), { rpm: 3000, speed: 80 });
  });

  it("rests everything without a signal", () => {
    assert.deepEqual(needleInputs(null), { rpm: null, speed: null });
    assert.deepEqual(needleInputs({ source: null, ignition: 2, rpm: 3000, speed: 80 }), { rpm: null, speed: null });
  });

  it("parks on the pin with preload and lifts off just above zero", () => {
    const t = TUNING.tach;
    const parked = -140 - t.preload;
    assert.equal(driveAngle(null, needle, t), parked);
    assert.equal(driveAngle(0, needle, t), parked);
    assert.equal(driveAngle(NaN, needle, t), parked);
    assert.equal(driveAngle(3000, needle, t), needle.angleFor(3000));
    const tiny = driveAngle(10, needle, t);
    assert.ok(tiny > parked && tiny < needle.angleFor(10));
    // Monotonic through the lift-off range
    let prev = -Infinity;
    for (let v = 0; v <= 100; v += 1) {
      const a = driveAngle(v, needle, t);
      assert.ok(a >= prev);
      prev = a;
    }
  });

  it("moves the tach onto the pin when the ignition goes off and back up when it comes on", () => {
    const fake = () => ({ restAngle: MIN, maxAngle: MAX, angleFor: (v) => -135 + v * 0.045, setAngle() {} });
    const motion = createNeedleMotion([{ name: "6k", tach: { needle: fake() }, speedo: { needle: fake() } }], TUNING);
    const [tach, speedo] = motion.items;
    let now = 0;
    const run = (frame, ms) => {
      for (let end = now + ms; now < end; now += 1000 / 60) motion.setFrame(frame, now);
    };
    run({ source: "mod", ignition: 2, rpm: 3000, speed: 100 }, 2000);
    assert.ok(Math.abs(tach.sim.x - 0) < 0.1 && Math.abs(speedo.sim.x - -130.5) < 0.1);
    run({ source: "mod", ignition: 0, rpm: 3000, speed: 100 }, 2000);
    assert.equal(tach.sim.x, MIN);
    assert.ok(Math.abs(speedo.sim.x - -130.5) < 0.1);
    run({ source: null, ignition: null, rpm: 0, speed: 0 }, 3000);
    assert.equal(speedo.sim.x, MIN);
  });
});
