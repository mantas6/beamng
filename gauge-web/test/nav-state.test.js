import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createNavState } from "../server/nav.js";
import { encodeRouteChunks, parseNavDatagram } from "../server/sources/nav.js";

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
    pending: () => timers.length,
  };
}

const ROUTE = { version: 1, dist: 100, dur: 10, points: Array.from({ length: 200 }, (_, i) => [43.7 + i / 1e4, 7.4]), steps: [] };
const GPS = { name: "X", lat: 1, lon: 2, remaining: 9, eta: 3, off: 0, planning: false, queue: false, stops: 0, nextStop: null };
const state = (route = null, extra = {}) => ({
  type: "state", state: { seq: 0, lat: 43.7, lon: 7.4, heading: 90, speed: 10, camera: false, gps: GPS, route, ...extra },
});
function route(id, value = ROUTE) {
  const { ref, datagrams } = encodeRouteChunks(id, value);
  return { ref, chunks: datagrams.map((d) => parseNavDatagram(d)) };
}

/** A started nav state on a fake clock with a log of its events. */
function setup() {
  const clock = fakeClock();
  const nav = createNavState({ clock });
  const log = [];
  nav.subscribe({
    onNav: (data) => log.push({ at: clock.now(), event: "nav", data }),
    onRoute: (data) => log.push({ at: clock.now(), event: "route", data }),
  });
  nav.start();
  return {
    clock, nav, log,
    navs: () => log.filter((e) => e.event === "nav"),
    routes: () => log.filter((e) => e.event === "route").map((e) => e.data?.id ?? null),
    /** States every `every` ms for `ms`. */
    feed(name, message, ms, every = 100) {
      for (let t = 0; t < ms; t += every) {
        nav.push(name, message);
        clock.advance(every);
      }
    },
  };
}

/** Most events in any window of one second. */
const busiest = (events) => Math.max(...events.map((e) => events.filter((o) => o.at >= e.at && o.at < e.at + 1000).length));
const longestGap = (events) => Math.max(...events.slice(1).map((e, i) => e.at - events[i].at));

describe("nav events", () => {
  it("says at least once a second that nothing is sending", () => {
    const { clock, navs } = setup();
    clock.advance(10_000);
    assert.ok(navs().length >= 10 && navs().length <= 13);
    assert.ok(longestGap(navs()) <= 1000);
    assert.deepEqual(navs().at(-1).data, {
      v: 1, t: navs().at(-1).at, live: false, source: null, lat: null, lon: null, heading: null, speed: 0, camera: false, gps: null, routeId: null, routePending: false,
    });
  });

  it("passes a 10 Hz source through and limits a faster one, newest state last", () => {
    const slow = setup();
    slow.feed("mod", state(), 5000);
    assert.equal(slow.navs().length, 50 + 1);
    assert.ok(busiest(slow.navs()) <= 10);

    const fast = setup();
    for (let i = 0; i < 500; i++) {
      fast.nav.push("mod", state(null, { speed: i }));
      fast.clock.advance(7);
    }
    fast.clock.advance(200);
    assert.ok(busiest(fast.navs()) <= 10, `${busiest(fast.navs())}`);
    assert.ok(fast.navs().length >= 34, `${fast.navs().length}`);
    assert.equal(fast.navs().at(-1).data.speed, 499);
  });

  it("repeats the last state of a slow source with its time of arrival", () => {
    const { clock, nav, navs } = setup();
    clock.advance(100);
    nav.push("mod", state());
    const t = clock.now();
    clock.advance(2900);
    const live = navs().slice(1);
    assert.ok(live.length >= 3);
    for (const e of live) assert.deepEqual([e.data.live, e.data.t, e.data.lat], [true, t, 43.7]);
  });

  it("goes stale 3 s after the last state, at once and not at the next repeat", () => {
    const { clock, nav, log, navs } = setup();
    const start = clock.now();
    nav.push("mod", state());
    clock.advance(3000);
    assert.equal(nav.current().nav.live, true);
    clock.advance(1);
    assert.equal(nav.current().nav.live, false);
    clock.advance(100);
    const first = navs().find((e, i) => i > 1 && !e.data.live);
    assert.ok(first.at - start <= 3080, `${first.at - start}`);
    assert.deepEqual([first.data.lat, first.data.lon, first.data.heading, first.data.gps, first.data.routeId, first.data.source], [null, null, null, null, null, null]);
    nav.push("mod", state());
    clock.advance(100);
    assert.equal(log.at(-1).data.live, true);
  });

  it("never steps back in time, also when a source with an older state takes over", () => {
    const { clock, nav, feed, navs } = setup();
    nav.push("mod", state());
    clock.advance(500);
    feed("demo", state(), 4000);
    nav.reset("demo");
    clock.advance(2000);
    feed("mod", state(), 300);
    const times = navs().map((e) => e.data.t);
    for (let i = 1; i < times.length; i++) assert.ok(times[i] >= times[i - 1]);
  });

  it("passes the free camera on", () => {
    const { nav } = setup();
    nav.push("mod", state(null, { lat: null, lon: null, heading: null, speed: 0, camera: true }));
    const e = nav.current().nav;
    assert.deepEqual([e.live, e.camera, e.lat, e.gps.name], [true, true, null, "X"]);
  });

  it("stops its timers and survives a failing subscriber", (t) => {
    t.mock.method(console, "error", () => {});
    const { clock, nav, log } = setup();
    nav.subscribe({
      onNav() {
        throw new Error("boom");
      },
    });
    nav.push("mod", state());
    clock.advance(1000);
    const n = log.length;
    assert.ok(n > 1);
    nav.stop();
    assert.equal(clock.pending(), 0);
    nav.push("mod", state());
    clock.advance(5000);
    assert.equal(log.length, n);
    assert.throws(() => nav.push("outgauge", state()), /unknown nav source/);
  });
});

describe("route", () => {
  it("is announced once complete, just before the position that names it", () => {
    const { clock, nav, log, routes, feed } = setup();
    const { ref, chunks } = route(5);
    nav.push("mod", state(ref));
    assert.deepEqual([nav.current().nav.routeId, nav.current().nav.routePending], [null, true]);
    for (const c of chunks.slice(0, -1)) nav.push("mod", c);
    clock.advance(200);
    assert.deepEqual(routes(), []);
    assert.equal(log.at(-1).data.routePending, true);
    nav.push("mod", chunks.at(-1));
    assert.deepEqual(routes(), [5], "at once");
    assert.deepEqual(log.find((e) => e.event === "route").data, { id: 5, ...ROUTE });
    clock.advance(100);
    assert.deepEqual([log.at(-1).data.routeId, log.at(-1).data.routePending], [5, false]);
    for (const [i, e] of log.entries()) {
      if (e.event === "nav") assert.equal(e.data.routeId, log.slice(0, i).findLast((o) => o.event === "route")?.data?.id ?? null);
    }
    feed("mod", chunks[0], 500);
    feed("mod", state(ref), 500);
    assert.deepEqual(routes(), [5], "not again");
  });

  it("is null while the next one arrives, and when there is none", () => {
    const { nav, routes } = setup();
    const [a, b] = [route(5), route(6, { ...ROUTE, version: 2 })];
    for (const m of [state(a.ref), ...a.chunks, state(b.ref)]) nav.push("mod", m);
    assert.deepEqual(routes(), [5, null]);
    assert.deepEqual([nav.current().route, nav.current().nav.routePending], [null, true]);
    for (const m of a.chunks) nav.push("mod", m); // stragglers of the old one
    for (const m of b.chunks) nav.push("mod", m);
    assert.deepEqual(routes(), [5, null, 6]);
    assert.equal(nav.current().route.version, 2);
    nav.push("mod", state(null));
    assert.deepEqual(routes(), [5, null, 6, null]);
    assert.equal(nav.current().nav.routePending, false);
  });

  it("stays through a silence of up to 60 s", () => {
    const { clock, nav, routes } = setup();
    const { ref, chunks } = route(5);
    for (const m of [state(ref), ...chunks]) nav.push("mod", m);
    clock.advance(59_000);
    assert.deepEqual(routes(), [5]);
    assert.equal(nav.current().nav.routeId, null);
    assert.equal(nav.current().route.id, 5);
    nav.push("mod", state(ref));
    assert.equal(nav.current().nav.routeId, 5);
    clock.advance(61_000);
    assert.deepEqual(routes(), [5, null]);
    assert.equal(nav.current().route, null);
    nav.push("mod", state(ref));
    assert.equal(nav.current().nav.routePending, true, "and is collected anew after that");
    for (const m of chunks) nav.push("mod", m);
    assert.deepEqual(routes(), [5, null, 5]);
  });

  it("is dropped with its source", () => {
    const { nav, routes } = setup();
    const { ref, chunks } = route(5);
    for (const m of [state(ref), ...chunks]) nav.push("mod", m);
    nav.reset("mod");
    assert.deepEqual(routes(), [5, null]);
    assert.equal(nav.current().nav.live, false);
    assert.deepEqual(nav.stats(), { live: false, source: null, packets: 0, lastPacketAgeMs: null, routeId: null, routePoints: 0, routePending: false });
    nav.reset("mod");
  });

  it("is not waited for when it turned out invalid", () => {
    const { nav, routes } = setup();
    const { ref, chunks } = route(5, { points: [] });
    for (const m of [state(ref), ...chunks]) nav.push("mod", m);
    assert.deepEqual(routes(), []);
    assert.deepEqual([nav.current().nav.routeId, nav.current().nav.routePending], [null, false]);
  });
});

describe("nav source priority", () => {
  it("the mod outranks the demo and gives way when it falls silent", () => {
    const { clock, nav, routes, feed } = setup();
    const [demo, mod] = [route(1), route(2)];
    for (const m of [state(demo.ref), ...demo.chunks]) nav.push("demo", m);
    assert.equal(nav.current().nav.source, "demo");
    nav.push("mod", state(null));
    assert.deepEqual([nav.current().nav.source, nav.current().route], ["mod", null], "also without a route of its own");
    for (const m of [state(mod.ref), ...mod.chunks]) nav.push("mod", m);
    nav.push("demo", state(demo.ref, { lat: 1 }));
    assert.deepEqual([nav.current().nav.source, nav.current().nav.lat, nav.current().route.id], ["mod", 43.7, 2]);
    feed("demo", state(demo.ref), 3200);
    assert.deepEqual([nav.current().nav.source, nav.current().route.id], ["demo", 1]);
    nav.push("mod", state(mod.ref));
    assert.deepEqual(routes(), [1, null, 2, 1, 2]);
    clock.advance(100);
    assert.equal(nav.stats().source, "mod");
  });
});

describe("nav stats", () => {
  it("counts the datagrams of the source and keeps telling their age when it is silent", () => {
    const { clock, nav } = setup();
    const { ref, chunks } = route(5);
    for (const m of [state(ref), ...chunks]) nav.push("mod", m);
    clock.advance(40);
    const packets = 1 + chunks.length;
    assert.deepEqual(nav.stats(), { live: true, source: "mod", packets, lastPacketAgeMs: 40, routeId: 5, routePoints: 200, routePending: false });
    clock.advance(4960);
    assert.deepEqual(nav.stats(), { live: false, source: null, packets, lastPacketAgeMs: 5000, routeId: null, routePoints: 0, routePending: false });
  });
});
