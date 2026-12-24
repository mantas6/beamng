import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LAMP_KEYS, createHub, emptyFrame, normalise } from "../server/telemetry.js";

/** Deterministic clock with manually advanced timers. */
function fakeClock() {
  let now = 1_000_000;
  let timers = [];
  let nextId = 1;
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.push({ id, at: now + ms, fn });
      return id;
    },
    clearTimeout(id) {
      timers = timers.filter((t) => t.id !== id);
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
      }
      now = end;
    },
  };
}

describe("normalise", () => {
  it("returns defaults for an empty partial", () => {
    assert.deepEqual(normalise({}), emptyFrame());
    assert.equal(Object.keys(emptyFrame().lamps).length, LAMP_KEYS.length);
  });

  it("merges onto the base, clamps ranges and ignores bad values", () => {
    const base = normalise({ rpm: 3000, gear: "3", lamps: { oil: true } });
    const out = normalise(
      { speed: -5, fuel: 1.7, throttle: -1, rpm: "fast", gear: 4, ignition: 7, junk: 1, source: "mod", lamps: { abs: false, oil: "x" } },
      base,
    );
    assert.equal(out.speed, 0);
    assert.equal(out.fuel, 1);
    assert.equal(out.throttle, 0);
    assert.equal(out.rpm, 3000);
    assert.equal(out.gear, "4");
    assert.equal(out.ignition, null);
    assert.equal(out.source, null);
    assert.equal(out.lamps.oil, true);
    assert.equal(out.lamps.abs, false);
    assert.ok(!("junk" in out));
    assert.equal(base.gear, "3", "base is not mutated");
  });

  it("accepts explicit nulls for nullable fields", () => {
    const out = normalise({ maxRpm: null, odometer: null, lamps: { tc: null } }, normalise({ maxRpm: 7000, odometer: 5, lamps: { tc: true } }));
    assert.equal(out.maxRpm, null);
    assert.equal(out.odometer, null);
    assert.equal(out.lamps.tc, null);
  });

  it("keeps the outside temperature unknown until a source reports it, clamped", () => {
    assert.equal(emptyFrame().ambientTemp, null);
    assert.equal(normalise({ ambientTemp: 14.5 }).ambientTemp, 14.5);
    assert.equal(normalise({ ambientTemp: -12 }).ambientTemp, -12);
    assert.equal(normalise({ ambientTemp: -500 }).ambientTemp, -60);
    assert.equal(normalise({ ambientTemp: 900 }).ambientTemp, 70);
    const known = normalise({ ambientTemp: 21 });
    assert.equal(normalise({ ambientTemp: "warm" }, known).ambientTemp, 21);
    assert.equal(normalise({ ambientTemp: Number.NaN }, known).ambientTemp, 21);
    assert.equal(normalise({ rpm: 900 }, known).ambientTemp, 21);
    assert.equal(normalise({ ambientTemp: null }, known).ambientTemp, null);
  });
});

describe("hub", () => {
  function setup(opts = {}) {
    const clock = fakeClock();
    const hub = createHub({ clock, ...opts });
    const frames = [];
    hub.subscribe((f) => frames.push(f));
    hub.start();
    return { clock, hub, frames };
  }

  it("emits the pushed state with source and timestamp", () => {
    const { clock, hub, frames } = setup();
    frames.length = 0;
    const pushedAt = clock.now();
    hub.push("demo", { rpm: 1234 });
    clock.advance(20);
    const f = frames.at(-1);
    assert.equal(f.source, "demo");
    assert.equal(f.rpm, 1234);
    assert.equal(f.v, 1);
    assert.ok(f.t >= pushedAt && f.t <= clock.now());
    assert.equal(hub.latest(), f);
  });

  it("prefers mod over outgauge over demo", () => {
    const { clock, hub, frames } = setup();
    hub.push("demo", { rpm: 1 });
    hub.push("outgauge", { rpm: 2 });
    clock.advance(20);
    assert.equal(frames.at(-1).source, "outgauge");
    hub.push("mod", { rpm: 3 });
    hub.push("demo", { rpm: 4 });
    clock.advance(20);
    assert.equal(frames.at(-1).source, "mod");
    assert.equal(frames.at(-1).rpm, 3);
    assert.equal(hub.activeSource(), "mod");
  });

  it("falls back to a lower source when a higher one goes stale", () => {
    const { clock, hub, frames } = setup();
    hub.push("mod", { rpm: 3000 });
    clock.advance(20);
    for (let i = 0; i < 100; i++) {
      hub.push("demo", { rpm: 900 });
      clock.advance(20);
    }
    assert.equal(frames.at(-1).source, "demo");
    assert.equal(frames.at(-1).rpm, 900);
  });

  it("emits source:null frames at about 2 Hz when nothing is alive", () => {
    const { clock, hub, frames } = setup();
    hub.push("demo", { rpm: 900 });
    clock.advance(1500);
    frames.length = 0;
    clock.advance(5000);
    assert.ok(frames.length >= 9 && frames.length <= 11, `got ${frames.length}`);
    assert.ok(frames.every((f) => f.source === null && f.rpm === 0));
    assert.equal(hub.stats().sources.demo.alive, false);
  });

  it("rate-limits to 60 frames/s and always sends the latest state", () => {
    const { clock, hub, frames } = setup();
    clock.advance(1000);
    frames.length = 0;
    // 500 pushes per second for two seconds
    for (let i = 0; i < 1000; i++) {
      hub.push("outgauge", { rpm: i });
      clock.advance(2);
    }
    clock.advance(50);
    assert.equal(frames.at(-1).rpm, 999);
    // At most 60 per second plus the two the bucket holds, in any window.
    for (let i = 0; i < frames.length; i++) {
      for (let j = i + 1; j < frames.length; j++) {
        assert.ok(j - i <= ((frames[j].t - frames[i].t) * 60) / 1000 + 2, `frames ${i}..${j}`);
      }
    }
    assert.ok(frames.length >= 118 && frames.length <= 125, `got ${frames.length}`);
    for (let i = 1; i < frames.length; i++) {
      assert.ok(frames[i].t - frames[i - 1].t >= 0.75 * (1000 / 60) - 1e-9);
    }
  });

  it("passes a jittery 60 Hz source through at once, without merging packets", () => {
    const { clock, hub, frames } = setup();
    clock.advance(1020); // well clear of the idle frame at 1000
    frames.length = 0;
    // Intervals of 14..19.3 ms averaging 1000/60, like a game sending at its 60 Hz cap.
    const gaps = [14, 19.33, 15, 18.33, 16, 17.33, 16.67, 16.67, 19.33, 14];
    let pushes = 0;
    for (let i = 0; i < 300; i++) {
      const pushedAt = clock.now();
      hub.push("mod", { rpm: i });
      pushes++;
      assert.equal(frames.at(-1).rpm, i, `push ${i} emitted`);
      assert.equal(frames.at(-1).t, pushedAt, `push ${i} not delayed`);
      clock.advance(gaps[i % gaps.length]);
    }
    assert.equal(frames.filter((f) => f.source === "mod").length, pushes);
  });

  it("coalesces pushes that arrive together", () => {
    const { clock, hub, frames } = setup();
    clock.advance(1020); // well clear of the idle frame at 1000
    frames.length = 0;
    hub.push("mod", { rpm: 1 });
    hub.push("mod", { rpm: 2 });
    hub.push("mod", { rpm: 3 });
    assert.deepEqual(frames.map((f) => f.rpm), [1]);
    clock.advance(20);
    assert.deepEqual(frames.map((f) => f.rpm), [1, 3]);
  });

  it("reports per-source packet rates", () => {
    const { clock, hub } = setup();
    for (let i = 0; i < 30; i++) {
      hub.push("outgauge", {});
      clock.advance(1000 / 30);
    }
    const s = hub.stats();
    assert.equal(s.active, "outgauge");
    assert.ok(s.sources.outgauge.rate >= 29 && s.sources.outgauge.rate <= 30);
    assert.equal(s.sources.outgauge.packets, 30);
    assert.equal(s.sources.mod.lastSeen, null);
  });

  it("keeps emitting when the system clock is set back", async (t) => {
    const systemNow = Date.now;
    let ahead = 3 * 3600 * 1000;
    t.mock.method(Date, "now", () => systemNow() + ahead);
    const hub = createHub(); // the real clock
    t.after(() => hub.stop());
    hub.start(); // emits an idle frame while the clock is ahead
    ahead = 0;

    const emitted = new Promise((resolve) => hub.subscribe(resolve));
    hub.push("mod", { rpm: 900 });
    const timeout = new Promise((resolve) => setTimeout(resolve, 500, null));
    const frame = await Promise.race([emitted, timeout]);
    assert.ok(frame, "a frame is emitted after the step");
    assert.equal(frame.source, "mod");
    assert.equal(frame.rpm, 900);
  });

  it("rejects unknown source names", () => {
    const { hub } = setup();
    assert.throws(() => hub.push("bogus", {}), /unknown telemetry source/);
  });
});
