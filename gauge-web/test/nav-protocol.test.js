import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_ROUTE_BYTES, createRouteAssembler, encodeNavState, encodeRouteChunks, isNavDatagram, parseNavDatagram, validateRoute,
} from "../server/sources/nav.js";

/** Datagrams built straight from the layout table, independent of the encoders. */
function handBuilt(type, body, { magic = "GWNV", version = 1, reserved = 0 } = {}) {
  const head = Buffer.alloc(8);
  head.write(magic, 0, "latin1");
  head.writeUInt8(version, 4);
  head.writeUInt8(type, 5);
  head.writeUInt16LE(reserved, 6);
  return Buffer.concat([head, body]);
}
const stateDatagram = (json, opts) => handBuilt(1, Buffer.from(typeof json === "string" ? json : JSON.stringify(json)), opts);
function chunkDatagram({ id = 7, index = 0, count = 1, bytes, data }) {
  const b = Buffer.alloc(12);
  b.writeUInt32LE(id, 0);
  b.writeUInt16LE(index, 4);
  b.writeUInt16LE(count, 6);
  b.writeUInt32LE(bytes ?? data.length, 8);
  return handBuilt(2, Buffer.concat([b, data]));
}
/** A blob cut up by hand. */
function handChunks(id, blob) {
  const count = Math.ceil(blob.length / 1200);
  return Array.from({ length: count }, (_, index) =>
    chunkDatagram({ id, index, count, bytes: blob.length, data: blob.subarray(index * 1200, (index + 1) * 1200) }));
}

const GPS = {
  name: "Some place", lat: 12.4, lon: -1.3, remaining: 5321, eta: 412, off: 3.2, planning: false, queue: true, stops: 2, nextStop: "Café \"X\"",
};
const STATE = {
  seq: 1234, lat: 12.345678, lon: -1.234567, heading: 271.5, speed: 13.9, camera: false, gps: GPS, route: { id: 3141592, bytes: 20480, chunks: 18 },
};
const STEP = {
  type: "turn", modifier: "left", name: "Main Street", ref: "A1", exit: null, lat: 12.3457, lon: -1.2345, offset: 420.5, distance: 310, leg: 1,
};

/** A route of `n` points with a step every 40, about as large as they get. */
function bigRoute(n) {
  return {
    version: 7,
    dist: 15234.5,
    dur: 912,
    points: Array.from({ length: n }, (_, i) => [Math.round((12.345678 + i * 1e-5) * 1e6) / 1e6, Math.round((-1.234567 - i * 1.3e-5) * 1e6) / 1e6]),
    steps: Array.from({ length: Math.floor(n / 40) }, (_, i) => ({ ...STEP, name: `Straße ${i}`, offset: i * 100 })),
  };
}

const parseState = (json) => parseNavDatagram(stateDatagram(json))?.state;
const chunksOf = (id, route) => encodeRouteChunks(id, route).datagrams.map((d) => parseNavDatagram(d).chunk);

describe("nav state datagram", () => {
  it("maps every field of the documented layout", () => {
    assert.deepEqual(parseNavDatagram(stateDatagram(STATE)), { type: "state", state: STATE });
    assert.deepEqual(parseState({ ...STATE, gps: null, route: null }), { ...STATE, gps: null, route: null });
    const camera = { ...STATE, lat: null, lon: null, heading: null, speed: 0, camera: true };
    assert.deepEqual(parseState(camera), camera);
  });

  it("round-trips through the encoder", () => {
    assert.deepEqual(encodeNavState(STATE), stateDatagram(STATE));
    assert.deepEqual(parseNavDatagram(encodeNavState(STATE)).state, STATE);
  });

  it("replaces bad values, without dropping the rest", () => {
    const empty = { seq: null, lat: null, lon: null, heading: null, speed: 0, camera: false, gps: null, route: null };
    assert.deepEqual(parseState({}), empty);
    assert.deepEqual(parseState({ seq: "1", lat: "12", lon: 5, heading: "n", speed: -3, camera: 1, gps: [], route: 5 }), empty);
    assert.equal(parseState({ ...STATE, lat: 91 }).lon, null, "no half position");
    assert.equal(parseState({ ...STATE, heading: 360 }).heading, 0);
    assert.deepEqual(parseState({ gps: { name: 5, lat: 1, remaining: -1, planning: "yes", stops: 1.5, nextStop: {} } }).gps, {
      name: null, lat: null, lon: null, remaining: null, eta: null, off: null, planning: false, queue: false, stops: 0, nextStop: null,
    });
    for (const route of [{ id: -1, bytes: 10, chunks: 1 }, { id: 1, bytes: 1201, chunks: 1 }, { id: 1, bytes: 0, chunks: 0 }, { id: 1.5, bytes: 1, chunks: 1 }, {}]) {
      assert.equal(parseState({ ...STATE, route }).route, null, JSON.stringify(route));
    }
  });

  it("ignores anything else and never throws", () => {
    const good = stateDatagram(STATE);
    const bad = [
      null, undefined, "GWNV", new Uint8Array(20), Buffer.alloc(0), Buffer.from("GWNV"), good.subarray(0, 7), good.subarray(0, 8), good.subarray(0, 100),
      stateDatagram(STATE, { magic: "GWEB" }), stateDatagram(STATE, { version: 2 }), stateDatagram(STATE, { version: 0 }),
      handBuilt(0, Buffer.from("{}")), handBuilt(3, Buffer.from("{}")),
      stateDatagram("null"), stateDatagram("[]"), stateDatagram("5"), stateDatagram('"x"'), stateDatagram('{"lat":NaN}'), stateDatagram("[".repeat(60000)),
    ];
    for (const buf of bad) assert.equal(parseNavDatagram(buf), null);
    assert.ok(parseNavDatagram(stateDatagram(STATE, { reserved: 9 })), "the reserved field is not checked");

    let seed = 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const chunk = chunkDatagram({ data: Buffer.from("{}") });
    for (let i = 0; i < 5000; i++) {
      const b = Buffer.from(i % 2 ? good : chunk);
      for (let k = 0; k < 3; k++) b[4 + Math.floor(random() * (b.length - 4))] = Math.floor(random() * 256);
      parseNavDatagram(b.subarray(0, Math.floor(random() * (b.length + 1))));
    }
  });

  it("tells its magic from the instrument packets", () => {
    assert.equal(isNavDatagram(stateDatagram(STATE)), true);
    assert.equal(isNavDatagram(Buffer.from("GWEB....")), false);
    assert.equal(isNavDatagram(Buffer.from("GW")), false);
  });
});

describe("route chunks", () => {
  it("decodes the documented layout", () => {
    const data = Buffer.alloc(1200, "a");
    assert.deepEqual(parseNavDatagram(chunkDatagram({ id: 0x7fffffff, index: 1, count: 3, bytes: 2401, data })), {
      type: "chunk", chunk: { id: 0x7fffffff, index: 1, count: 3, bytes: 2401, data },
    });
    assert.equal(parseNavDatagram(chunkDatagram({ index: 2, count: 3, bytes: 2401, data: Buffer.from("z") })).chunk.data.toString(), "z");
  });

  it("refuses a chunk whose index, count and sizes do not agree", () => {
    const data = Buffer.alloc(1200);
    for (const bad of [
      { index: 3, count: 3, bytes: 3600, data }, { index: 0, count: 0, bytes: 0, data }, { index: 0, count: 2, bytes: 1200, data },
      { index: 0, count: 2, bytes: 3600, data }, { index: 0, count: 2, bytes: 2400, data: data.subarray(1) }, { index: 1, count: 2, bytes: 1300, data },
      { index: 0, count: 1, bytes: 100, data }, { index: 0, count: 65535, bytes: 0xffffffff, data }, { data: Buffer.alloc(0) },
      { index: 0, count: 2, bytes: 2400, data: Buffer.alloc(1201) },
    ]) assert.equal(parseNavDatagram(chunkDatagram(bad)), null, JSON.stringify({ ...bad, data: bad.data.length }));
  });

  it("encodes as documented", () => {
    const route = bigRoute(200);
    const { ref, datagrams } = encodeRouteChunks(99, route);
    const blob = Buffer.from(JSON.stringify(route));
    assert.deepEqual(ref, { id: 99, bytes: blob.length, chunks: Math.ceil(blob.length / 1200) });
    assert.deepEqual(datagrams, handChunks(99, blob));
    assert.ok(datagrams.every((d) => d.length <= 1220));
  });
});

describe("route assembler", () => {
  const route = bigRoute(300);
  const ref = encodeRouteChunks(1, route).ref;

  /** Add parsed datagrams; returns how often a route was completed. */
  const add = (assembler, chunks) => chunks.filter((c) => assembler.add(c)).length;

  it("puts back a 6000-point route, whatever the order and with repeats", () => {
    const big = bigRoute(6000);
    const all = handChunks(5, Buffer.from(JSON.stringify(big))).map((d) => parseNavDatagram(d).chunk);
    assert.ok(all.length > 100);
    for (const order of [all, [...all].reverse(), all.flatMap((c, i) => [c, all[(i * 7) % all.length]])]) {
      const a = createRouteAssembler();
      a.expect(encodeRouteChunks(5, big).ref);
      assert.equal(a.pending(), true);
      assert.equal(add(a, order.slice(0, all.length - 1)), 0);
      assert.equal(a.current(), null);
      assert.equal(add(a, order.slice(all.length - 1)), 1, "completed once");
      assert.deepEqual(a.current(), big);
      assert.equal(a.pending(), false);
      const kept = a.current();
      assert.equal(add(a, all), 0, "the repeats of a complete route change nothing");
      assert.equal(a.current(), kept);
    }
  });

  it("copies the data, so a reused receive buffer does no harm", () => {
    const a = createRouteAssembler();
    a.expect(ref);
    for (const d of encodeRouteChunks(1, route).datagrams) {
      a.add(parseNavDatagram(d).chunk);
      d.fill(0);
    }
    assert.deepEqual(a.current(), route);
  });

  it("completes a route before a state names it", () => {
    const a = createRouteAssembler();
    add(a, chunksOf(1, route));
    assert.equal(a.current(), null);
    a.expect(ref);
    assert.deepEqual(a.current(), route);
    a.expect(null);
    assert.equal(a.current(), null);
    assert.equal(a.pending(), false);
  });

  it("ignores chunks of another size under the same id, unless the state names that size", () => {
    const other = bigRoute(100);
    const a = createRouteAssembler();
    add(a, chunksOf(1, route).slice(0, 3));
    assert.equal(add(a, chunksOf(1, other)), 0);
    assert.equal(add(a, chunksOf(1, route).slice(3)), 1);
    a.expect(ref);
    assert.equal(add(a, chunksOf(1, other)), 0);
    assert.deepEqual(a.current(), route);
    a.expect(encodeRouteChunks(1, other).ref);
    assert.equal(a.current(), null);
    assert.equal(add(a, chunksOf(1, route)), 0);
    assert.equal(add(a, chunksOf(1, other)), 1);
    assert.deepEqual(a.current(), other);
  });

  it("holds two routes at most and never pushes out the named one", () => {
    const a = createRouteAssembler();
    a.expect(ref);
    add(a, chunksOf(1, route).slice(0, 5));
    for (let id = 2; id < 200; id++) {
      a.add(chunksOf(id, bigRoute(100))[0]);
      assert.ok(a.size <= 2);
    }
    assert.equal(add(a, chunksOf(1, route).slice(5)), 1);
    assert.deepEqual(a.current(), route);
  });

  it("refuses a huge declared size and does not wait for it", () => {
    const a = createRouteAssembler();
    const bytes = MAX_ROUTE_BYTES + 1;
    const huge = parseNavDatagram(chunkDatagram({ id: 4, index: 0, count: Math.ceil(bytes / 1200), bytes, data: Buffer.alloc(1200) }));
    a.expect({ id: 4, bytes, chunks: Math.ceil(bytes / 1200) });
    assert.equal(a.add(huge.chunk), false);
    assert.equal(a.size, 0);
    assert.equal(a.pending(), false);
  });

  it("ends up without a route when the text is none", () => {
    for (const text of ["{", "null", "[]", '{"points":[]}', '{"points":[[1,2]]}', '{"points":"x"}']) {
      const a = createRouteAssembler();
      const [d] = handChunks(3, Buffer.from(text));
      a.expect({ id: 3, bytes: text.length, chunks: 1 });
      assert.equal(a.add(parseNavDatagram(d).chunk), true);
      assert.equal(a.current(), null, text);
      assert.equal(a.pending(), false);
    }
  });
});

describe("validateRoute", () => {
  it("leaves out malformed points and steps", () => {
    const out = validateRoute({
      version: "7", dist: -1, dur: null, extra: 1,
      points: [[1, 2], [1], null, ["1", 2], [91, 0], [0, 181], { 0: 1, 1: 2 }, [3, 4, 5]],
      steps: [
        STEP, null, "x", [], { ...STEP, type: 1 }, { ...STEP, lat: null }, { ...STEP, offset: "0" },
        { type: "arrive", lat: 1, lon: 2, offset: 9, exit: "2", distance: null, leg: 0, lanes: [] },
      ],
    });
    assert.deepEqual(out, {
      version: null, dist: null, dur: null,
      points: [[1, 2], [3, 4]],
      steps: [STEP, { type: "arrive", modifier: null, name: "", ref: null, exit: null, lat: 1, lon: 2, offset: 9, distance: 0, leg: 1 }],
    });
  });

  it("takes a route without steps and refuses one with too many points", () => {
    assert.deepEqual(validateRoute({ points: [[1, 2], [3, 4]] }).steps, []);
    assert.equal(validateRoute(bigRoute(6000)).points.length, 6000);
    assert.equal(validateRoute(bigRoute(6001)), null);
  });
});
