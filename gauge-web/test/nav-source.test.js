import assert from "node:assert/strict";
import dgram from "node:dgram";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";
import { createFakeNav } from "../scripts/lib/fake-nav.js";
import { createNavState } from "../server/nav.js";
import { createDemoNavModel, demoRouteMessages, DEMO_LAP_M, DEMO_ROUTE_ID } from "../server/sources/demo-nav.js";
import { DEMO_DESTINATION, DEMO_ROUTE, DEMO_STOPS } from "../server/sources/demo-route.js";
import { createDemoSource } from "../server/sources/demo.js";
import { createModSource, encodeModPacket } from "../server/sources/mod.js";
import { encodeNavState, encodeRouteChunks, parseNavDatagram, validateRoute } from "../server/sources/nav.js";
import { createHub } from "../server/telemetry.js";

const SILENT = { log() {}, error() {} };

function fakeSettings() {
  const events = new EventEmitter();
  const mod = { enabled: true };
  return {
    get: () => ({ mod: { ...mod } }),
    onChange(fn) {
      events.on("change", fn);
      return () => events.off("change", fn);
    },
    enable(on) {
      mod.enabled = on;
      events.emit("change");
    },
  };
}

async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Metres between two [lat, lon]. */
function metres([lat1, lon1], [lat2, lon2]) {
  const k = 111195;
  return Math.hypot((lat2 - lat1) * k, (lon2 - lon1) * k * Math.cos((lat1 * Math.PI) / 180));
}

describe("nav datagrams on the mod's port", () => {
  it("reach the nav state next to the instrument packets, until the listener stops", async () => {
    const hub = createHub();
    const nav = createNavState();
    const routes = [];
    nav.subscribe({ onRoute: (r) => routes.push(r) });
    nav.start();
    const settings = fakeSettings();
    const source = createModSource({ hub, nav, settings, port: 0, log: SILENT });
    const socket = dgram.createSocket("udp4");
    const send = (buf) => new Promise((resolve, reject) => {
      socket.send(buf, source.state().port, "127.0.0.1", (err) => (err ? reject(err) : resolve()));
    });
    try {
      await source.settled();
      const { ref, datagrams } = encodeRouteChunks(77, DEMO_ROUTE);
      await send(Buffer.from("GWNV"));
      await send(Buffer.from("GWNV\u0001\u0001\0\0{", "latin1"));
      await send(encodeModPacket({ rpm: 2500 }));
      await send(encodeNavState({ seq: 1, lat: 43.7, lon: 7.4, heading: 10, speed: 5, camera: false, gps: null, route: ref }));
      for (const d of datagrams.toReversed()) await send(d);
      await until(() => routes.length === 1);
      assert.deepEqual(routes[0], { id: 77, ...DEMO_ROUTE });
      assert.deepEqual([nav.current().nav.source, nav.current().nav.lat, nav.current().nav.routeId], ["mod", 43.7, 77]);
      assert.equal(nav.stats().packets, 1 + ref.chunks, "malformed ones do not count");
      assert.equal(hub.stats().sources.mod.packets, 1, "and none of them is an instrument packet");

      settings.enable(false);
      assert.equal(nav.current().nav.live, false);
      assert.deepEqual(routes.at(-1), null);
    } finally {
      socket.close();
      source.close();
      nav.stop();
      hub.stop();
    }
  });

  it("are ignored by a listener without a nav state", async () => {
    const hub = createHub();
    const source = createModSource({ hub, settings: fakeSettings(), port: 0, log: SILENT });
    const socket = dgram.createSocket("udp4");
    try {
      await source.settled();
      for (const buf of [encodeNavState({ seq: 1 }), encodeModPacket({ rpm: 1 })]) socket.send(buf, source.state().port, "127.0.0.1");
      await until(() => hub.stats().sources.mod.packets === 1);
    } finally {
      socket.close();
      source.close();
      hub.stop();
    }
  });
});

describe("demo route", () => {
  it("is a valid closed loop in the shape of a real one", () => {
    assert.deepEqual(validateRoute(DEMO_ROUTE), DEMO_ROUTE);
    assert.ok(DEMO_ROUTE.dist >= 3000 && DEMO_ROUTE.dist <= 6000);
    assert.ok(metres(DEMO_ROUTE.points[0], DEMO_ROUTE.points.at(-1)) < 5);
    assert.ok(Math.abs(DEMO_LAP_M - DEMO_ROUTE.dist) < DEMO_ROUTE.dist * 0.01);
    assert.equal(DEMO_ROUTE.steps[0].type, "depart");
    assert.equal(DEMO_ROUTE.steps.at(-1).type, "arrive");
    for (const [i, s] of DEMO_ROUTE.steps.entries()) {
      if (i > 0) assert.ok(Math.abs(s.offset - DEMO_ROUTE.steps[i - 1].offset - DEMO_ROUTE.steps[i - 1].distance) < 0.6, `offset of step ${i}`);
      assert.ok(DEMO_ROUTE.points.some((p) => metres(p, [s.lat, s.lon]) < 2), `step ${i} is on the line`);
    }
  });

  it("the car follows it, counting down to the destination and starting over", () => {
    const model = createDemoNavModel();
    const speed = 15;
    const seconds = Math.ceil(DEMO_LAP_M / speed);
    let prev = model.step(0, 0);
    const stops = [prev.gps.nextStop];
    let laps = 0;
    for (let i = 1; i <= seconds * 10; i++) {
      const now = model.step(0.1, speed);
      assert.deepEqual(parseNavDatagram(encodeNavState(now)).state, now);
      assert.equal(now.seq, prev.seq + 1);
      // 1.5 m a step, plus rounding and the third of a metre by which the loop does not close.
      assert.ok(metres([prev.lat, prev.lon], [now.lat, now.lon]) < 2, "no jumps");
      if (now.gps.remaining > prev.gps.remaining) laps++;
      else assert.ok(now.gps.eta <= prev.gps.eta);
      if (now.gps.nextStop !== stops.at(-1)) stops.push(now.gps.nextStop);
      assert.equal(now.gps.stops, DEMO_STOPS.filter((s) => s.offset > DEMO_ROUTE.dist - now.gps.remaining).length);
      const turn = Math.abs(((now.heading - prev.heading + 540) % 360) - 180);
      assert.ok(turn < 60, `turns ${turn} degrees in 0.1 s`);
      const north = (now.lat - prev.lat) * 111195;
      const east = (now.lon - prev.lon) * 111195 * Math.cos((now.lat * Math.PI) / 180);
      const moved = (Math.atan2(east, north) * 180) / Math.PI;
      assert.ok(Math.abs(((now.heading - moved + 540 + 360) % 360) - 180) < 75, "faces where it goes");
      prev = now;
    }
    assert.equal(laps, 1);
    assert.deepEqual(stops, [...DEMO_STOPS.map((s) => s.name), null, DEMO_STOPS[0].name]);
    assert.equal(prev.gps.name, DEMO_DESTINATION.name);
  });
});

describe("demo source", () => {
  it("drives the route at the demo's speed while it runs", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    let now = 0;
    const pushed = [];
    const hub = { push: (_, frame) => pushed.push(["frame", frame]), reset: (name) => pushed.push(["hub reset", name]) };
    const nav = { push: (name, m) => pushed.push([name, m]), reset: (name) => pushed.push(["nav reset", name]) };
    const demo = createDemoSource({ hub, nav, now: () => now, intervalMs: 20 });
    demo.start();
    assert.deepEqual(pushed.map(([, m]) => m), [pushed[0][1], ...demoRouteMessages()], "a state, then the whole route it names");
    assert.equal(pushed[0][1].state.route.id, DEMO_ROUTE_ID);
    for (let i = 0; i < 25 * 50; i++) {
      now += 20;
      t.mock.timers.tick(20);
    }
    const states = pushed.filter(([name, m]) => name === "demo" && m.type === "state").map(([, m]) => m.state);
    assert.ok(Math.abs(states.length - 251) <= 1, `${states.length} states in 25 s`);
    const frame = pushed.findLast(([kind]) => kind === "frame")[1];
    assert.ok(frame.speed > 50);
    assert.ok(Math.abs(states.at(-1).speed * 3.6 - frame.speed) < 2);
    assert.ok(states.at(-1).gps.remaining < DEMO_ROUTE.dist - 100);
    demo.stop();
    assert.deepEqual(pushed.slice(-2), [["hub reset", "demo"], ["nav reset", "demo"]]);
  });
});

describe("dev sender", () => {
  const decode = (datagrams) => datagrams.map((d) => parseNavDatagram(d));

  it("sends a new route's chunks 8 at a time, then keeps repeating them one by one", () => {
    const fake = createFakeNav({ routeId: 9 });
    const { ref } = encodeRouteChunks(9, DEMO_ROUTE);
    const indexes = [];
    let t = 0;
    while (indexes.length < ref.chunks) {
      const [first, ...chunks] = decode(fake.tick((t += 0.1), 36));
      assert.deepEqual(first.state.route, ref);
      assert.equal(chunks.length, Math.min(8, ref.chunks - indexes.length));
      indexes.push(...chunks.map((m) => m.chunk.index));
    }
    assert.deepEqual(indexes, Array.from({ length: ref.chunks }, (_, i) => i));
    for (let i = 0; i < ref.chunks + 3; i++) {
      const messages = decode(fake.tick((t += 0.1), 36));
      assert.equal(messages.length, 2);
      assert.equal(messages[1].chunk.index, i % ref.chunks);
    }
  });

  it("can leave out the route or the position, and picks ids as the mod does", () => {
    const [none, ...rest] = decode(createFakeNav({ route: false }).tick(0, 50));
    assert.deepEqual([none.state.gps, none.state.route, rest.length], [null, null, 0]);
    assert.notEqual(none.state.lat, null);
    const camera = decode(createFakeNav({ camera: true }).tick(0, 50))[0].state;
    assert.deepEqual([camera.camera, camera.lat, camera.lon, camera.heading, camera.speed], [true, null, null, null, 0]);
    assert.ok(camera.route.id >= 1 && camera.route.id <= 0x7fffffff);
  });

  it("stays within the size of a state datagram", () => {
    for (const d of createFakeNav().tick(0, 50)) assert.ok(d.length <= 1220);
  });
});
