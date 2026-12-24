import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FADE_FROM, FADE_TO, GAME_SMOOTHING, HEALTHY_INTERVAL, MAX_CORRECTION, correctionWeight, createReconstructor,
} from "../public/js/dash/reconstruct.js";

/**
 * Feed a stream like the game's: `signal(t)` (rpm, ms) sampled every
 * `interval` ms (or the given sample times), smoothed once per sample as the
 * game's electrics do, arriving `latency` ms after the server stamps it.
 * Returns the reconstructor and the samples.
 */
function stream({ signal, interval = 100, until = 3000, source = "mod", smooth = true, times = null, latency = 3 }) {
  const rec = createReconstructor();
  const at = times ?? Array.from({ length: Math.floor(until / interval) + 1 }, (_, i) => i * interval);
  const samples = [];
  let y = null;
  for (const t of at) {
    const x = signal(t);
    y = y === null || !smooth ? x : y + GAME_SMOOTHING * (x - y);
    samples.push({ t, x, y });
  }
  return {
    rec,
    samples,
    /** Push every sample up to `now` and return the rpm output at each ms in [from, to). */
    play(from = 0, to = at.at(-1) + 500, step = 1) {
      const out = [];
      let k = 0;
      for (let now = from; now < to; now += step) {
        while (k < samples.length && samples[k].t + latency <= now) {
          const s = samples[k++];
          rec.push({ source, t: 1_000_000 + s.t }, { rpm: s.y, speed: s.y / 50 }, s.t + latency);
        }
        out.push({ now, rpm: rec.values(now).rpm });
      }
      return out;
    },
  };
}

const ramp = (t) => 1000 + 2 * t; // 2000 rpm/s

describe("correction weight", () => {
  it("is zero for a healthy stream and full from FADE_TO", () => {
    assert.equal(correctionWeight(HEALTHY_INTERVAL), 0);
    assert.equal(correctionWeight(FADE_FROM), 0);
    assert.ok(Math.abs(correctionWeight((FADE_FROM + FADE_TO) / 2) - 0.5) < 1e-12);
    assert.equal(correctionWeight(FADE_TO), 1);
    assert.equal(correctionWeight(100), 1);
  });
});

describe("signal reconstruction", () => {
  it("passes a 60 Hz stream through unchanged, also with the odd skipped frame", () => {
    const times = [];
    for (let t = 0, i = 0; t < 3000; i++) {
      times.push(t);
      t += i % 7 === 3 ? 2 * HEALTHY_INTERVAL : HEALTHY_INTERVAL;
    }
    const s = stream({ signal: (t) => 3000 + 1500 * Math.sin(t / 300), times });
    const out = s.play(0, 3100, 0.5);
    let k = 0;
    for (const o of out) {
      while (k + 1 < s.samples.length && s.samples[k + 1].t + 3 <= o.now) k++;
      if (o.now < 3) continue;
      assert.equal(o.rpm, s.samples[k].y, `at ${o.now} ms`);
    }
  });

  it("on a 10 Hz stream undoes the game's smoothing lag, trailing by about one interval", () => {
    const s = stream({ signal: ramp });
    const out = s.play();
    for (const o of out.filter((o) => o.now >= 1000 && o.now <= 3000)) {
      // the smoothed samples trail by ~4 intervals (800 rpm); the output by one at most
      assert.ok(o.rpm <= ramp(o.now) + 1e-6, `ahead at ${o.now}: ${o.rpm}`);
      assert.ok(o.rpm >= ramp(o.now - 103) - 1e-6, `behind at ${o.now}: ${o.rpm} < ${ramp(o.now - 103)}`);
    }
    const lastY = s.samples.at(-1).y;
    assert.ok(ramp(3000) - lastY > 700, "the game's samples themselves lag ~4 intervals");
  });

  it("moves continuously between samples", () => {
    const s = stream({ signal: ramp });
    const out = s.play(1000, 3000);
    for (let i = 1; i < out.length; i++) {
      assert.ok(Math.abs(out[i].rpm - out[i - 1].rpm) < 10, `jump at ${out[i].now}: ${out[i - 1].rpm} -> ${out[i].rpm}`);
    }
  });

  it("does not overshoot a step and settles on it within two intervals", () => {
    const s = stream({ signal: (t) => (t < 1000 ? 1000 : 4000) });
    const out = s.play();
    let prev = -Infinity;
    for (const o of out.filter((o) => o.now >= 900)) {
      assert.ok(o.rpm <= 4000 + 1e-6, `overshoot at ${o.now}: ${o.rpm}`);
      assert.ok(o.rpm >= prev - 1e-6, `not monotonic at ${o.now}`);
      prev = o.rpm;
    }
    const settled = out.find((o) => o.now === 1203);
    assert.ok(Math.abs(settled.rpm - 4000) < 1, `at 1203 ms: ${settled.rpm}`);
  });

  it("holds still when samples stop, however long", () => {
    const s = stream({ signal: ramp, until: 2000 });
    s.play(0, 2100);
    const held = s.rec.values(2200).rpm;
    assert.equal(s.rec.values(5000).rpm, held);
    assert.equal(s.rec.values(60_000).rpm, held);
    assert.ok(s.rec.until() <= 2200);
  });

  it("leaves other sources alone, however slow", () => {
    const s = stream({ signal: ramp, source: "demo" });
    const out = s.play(500, 3000);
    let k = 0;
    for (const o of out) {
      while (k + 1 < s.samples.length && s.samples[k + 1].t + 3 <= o.now) k++;
      assert.equal(o.rpm, s.samples[k].y);
    }
  });

  it("drops to null with the reading and restarts plainly after it", () => {
    const rec = createReconstructor();
    let y = 2000;
    for (let i = 0; i < 20; i++) {
      y += GAME_SMOOTHING * (3000 - y);
      rec.push({ source: "mod", t: i * 100 }, { rpm: y, speed: 50 }, i * 100);
    }
    rec.push({ source: "mod", t: 2000 }, { rpm: null, speed: 50 }, 2000);
    assert.equal(rec.values(2000).rpm, null);
    assert.equal(rec.values(2000).speed, 50);
    // the first reading after the gap is taken as it is
    rec.push({ source: "mod", t: 2100 }, { rpm: 800, speed: 50 }, 2100);
    assert.equal(rec.values(2100).rpm, 800);
    assert.equal(rec.values(2500).rpm, 800);
  });

  it("starts afresh on a source change, a lost stream and a server clock jump", () => {
    const cases = [
      { name: "source change", source: "outgauge", t: 2000 },
      { name: "lost stream", source: "mod", t: 2000, before: (rec) => rec.push(null, { rpm: null, speed: null }, 1950) },
      { name: "clock jump", source: "mod", t: -50_000 },
    ];
    for (const c of cases) {
      const rec = createReconstructor();
      for (let i = 0; i < 10; i++) rec.push({ source: "mod", t: i * 100 }, { rpm: 1000 + i * 100, speed: 10 }, i * 100);
      c.before?.(rec);
      // without history samples are taken as they are, until the interval is known again
      rec.push({ source: c.source, t: c.t }, { rpm: 5000, speed: 10 }, 2000);
      assert.equal(rec.values(2000).rpm, 5000, c.name);
      rec.push({ source: c.source, t: c.t + 100 }, { rpm: 5100, speed: 10 }, 2100);
      assert.equal(rec.values(2100).rpm, 5100, c.name);
      assert.equal(rec.values(2150).rpm, 5100, c.name);
    }
  });

  it("bounds the correction and never goes below zero", () => {
    const rec = createReconstructor();
    for (let i = 0; i < 10; i++) rec.push({ source: "mod", t: i * 100 }, { rpm: 1000, speed: 40 }, i * 100);
    rec.push({ source: "mod", t: 1000 }, { rpm: 9000, speed: 0 }, 1000);
    assert.equal(rec.values(2000).rpm, 9000 + MAX_CORRECTION.rpm);
    assert.equal(rec.values(2000).speed, 0);
  });

  it("does not depend on when it is read", () => {
    const a = stream({ signal: (t) => 3000 + 1500 * Math.sin(t / 300) });
    const b = stream({ signal: (t) => 3000 + 1500 * Math.sin(t / 300) });
    const fine = a.play(0, 3000, 1);
    const coarse = b.play(0, 3000, 50);
    for (const o of coarse) assert.equal(o.rpm, fine[o.now].rpm);
  });
});
