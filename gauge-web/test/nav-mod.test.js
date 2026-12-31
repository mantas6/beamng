// The map page's sender in the game mod (mods/gaugeweb/lua/ge/extensions/gaugewebNav.lua), run outside the game by
// test/lua/gaugeweb_nav_harness.lua. The datagrams are decoded here on their own, not with the server's parser.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHUNK = 1200;

/** One datagram, checked against the layout: { state } or { chunk: { id, index, count, bytes, data } }. */
function decode(b) {
  assert.equal(b.toString("latin1", 0, 4), "GWNV");
  assert.equal(b[4], 1, "protocol version");
  assert.equal(b.readUInt16LE(6), 0, "reserved");
  if (b[5] === 1) {
    assert.ok(b.length <= 1200, `state of ${b.length} bytes`);
    return { size: b.length, state: parseJson(b.subarray(8)) };
  }
  assert.equal(b[5], 2, "type");
  const chunk = {
    id: b.readUInt32LE(8), index: b.readUInt16LE(12), count: b.readUInt16LE(14), bytes: b.readUInt32LE(16), data: b.subarray(20),
  };
  assert.ok(chunk.id >= 1 && chunk.id <= 0x7fffffff);
  assert.equal(chunk.count, Math.ceil(chunk.bytes / CHUNK));
  assert.ok(chunk.index < chunk.count);
  assert.equal(chunk.data.length, chunk.index < chunk.count - 1 ? CHUNK : chunk.bytes - CHUNK * (chunk.count - 1));
  return { size: b.length, chunk };
}

/** Strict: throws for invalid UTF-8 as well as for invalid JSON. */
const parseJson = (bytes) => JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));

/** LuaJIT: $LUAJIT or `luajit` on PATH; the tests skip without it. */
function runHarness() {
  const mod = "../mods/gaugeweb";
  const res = spawnSync(
    process.env.LUAJIT || "luajit",
    ["test/lua/gaugeweb_nav_harness.lua", `${mod}/lua/ge/extensions/gaugewebNav.lua`, `${mod}/scripts/gaugeweb/modScript.lua`],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (res.error?.code === "ENOENT") return null;
  assert.ifError(res.error);
  assert.equal(res.status, 0, res.stderr);
  /** @type {Record<string, { sent: any[], marks: Record<string, number>, counts: Record<string, number>, logs: string[] }>} */
  const scenarios = {};
  let s;
  for (const line of res.stdout.trim().split("\n")) {
    const [kind, ...rest] = line.split(" ");
    if (kind === "scenario") s = scenarios[rest[0]] = { sent: [], marks: {}, counts: {}, logs: [] };
    else if (kind === "sent") s.sent.push({ ms: Number(rest[0]), to: `${rest[1]}:${rest[2]}`, raw: Buffer.from(rest[3], "hex") });
    else if (kind === "mark") s.marks[rest.join(" ")] = s.sent.length;
    else if (kind === "count") s.counts[rest[0]] = Number(rest[1]);
    else if (kind === "log") s.logs.push(rest.join(" "));
    else assert.fail(`unexpected output: ${line}`);
  }
  return scenarios;
}

/** The datagrams grouped by tick: [{ ms, state, size, chunks }], each starting with its state. */
function ticksOf(sent) {
  const ticks = [];
  for (const { ms, raw } of sent) {
    const d = decode(raw);
    if (d.state) ticks.push({ ms, state: d.state, size: d.size, chunks: [] });
    else {
      assert.equal(ticks.at(-1)?.ms, ms, "chunks follow the state of their tick");
      ticks.at(-1).chunks.push(d.chunk);
    }
  }
  return ticks;
}

/** The route text put together from the chunks, whatever their order; every chunk must have arrived. */
function assemble(chunks) {
  const { id, count, bytes } = chunks[0];
  const parts = new Array(count).fill(null);
  for (const c of chunks) {
    assert.deepEqual([c.id, c.count, c.bytes], [id, count, bytes]);
    if (parts[c.index]) assert.ok(parts[c.index].equals(c.data), "a chunk sent again is the same");
    parts[c.index] = c.data;
  }
  assert.ok(parts.every(Boolean), "all chunks arrived");
  const text = Buffer.concat(parts);
  assert.equal(text.length, bytes);
  return text;
}

/** The harness's pointsOf(), as the sender rounds them. */
const pointsOf = (n, lat0 = 12) =>
  Array.from({ length: n }, (_, i) => `[${(lat0 + i * 0.000125).toFixed(6)},${(-1 - i * 0.00025).toFixed(6)}]`);

const range = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
const indexes = (tick) => tick.chunks.map((c) => c.index);

const harness = runHarness();
const skip = harness ? false : "LuaJIT not found (set LUAJIT or put luajit on PATH)";
const scenario = (name) => {
  const s = harness[name];
  assert.ok(s, `no scenario ${name}`);
  return { ...s, ticks: ticksOf(s.sent) };
};
const states = (name) => scenario(name).ticks.map((t) => t.state);

describe("map page sender (LuaJIT)", { skip }, () => {
  describe("when it sends", () => {
    it("sends nothing without BeamNG.Earth, on another level or with another API version", () => {
      for (const name of ["noApi", "otherLevel", "otherVersion"]) assert.equal(scenario(name).sent.length, 0, name);
      assert.equal(scenario("noApi").counts.udp, 0, "no socket either");
      assert.equal(scenario("otherLevel").counts.pose, 0);
      assert.ok(scenario("otherLevel").counts.inWorld <= 21, "looks 10 times a second, not every frame");
    });

    it("sends to the mod's default destination", () => {
      assert.deepEqual([...new Set(scenario("largeRoute").sent.map((d) => d.to))], ["127.0.0.1:4445"]);
    });

    it("keeps 10 states a second of real time, with the simulation standing still", () => {
      const { ticks } = scenario("pace60fps");
      assert.equal(ticks.length, 31, "3 s, both ends included");
      assert.deepEqual(ticks.map((t) => t.state.seq), range(1, 32));
      for (let i = 1; i < ticks.length; i++) assert.ok(ticks[i].ms - ticks[i - 1].ms >= 83 && ticks[i].ms - ticks[i - 1].ms <= 117);
    });

    it("sends once a frame, without catching up, when frames take longer", () => {
      assert.deepEqual(scenario("pace5fps").ticks.map((t) => t.ms), range(1, 11).map((i) => i * 200));
    });

    it("survives frame times that are no number", () => {
      assert.deepEqual(scenario("oddTimes").ticks.map((t) => t.ms), [0, 100, 200]);
    });

    it("holds back while the origin moves and sends in the frame after", () => {
      const { ticks, marks } = scenario("rebase");
      assert.equal(marks.rebased, 1);
      assert.deepEqual(ticks.map((t) => [t.ms, t.state.seq]), [[100, 1], [320, 2]]);
    });
  });

  it("sends the position", () => {
    const got = states("poses").map(({ lat, lon, heading, speed, camera }) => [lat, lon, heading, speed, camera]);
    assert.deepEqual(got, [
      [12.345678, -1.234568, 271.5, 13.9, false],
      [null, null, null, 0, false], // no pose: the world is loading
      [null, null, null, 0, true], // the camera's position is not the car's
      [-90, 180, null, 0, false],
      [1, 2, 0, 0, false], // 359.97 rounds to north
      [1, 2, 270, 0, false],
      [null, null, null, null, false],
      [null, null, null, null, false],
    ]);
    const first = states("poses")[0];
    assert.deepEqual(first, { seq: 1, lat: 12.345678, lon: -1.234568, heading: 271.5, speed: 13.9, camera: false, gps: null, route: null });
  });

  it("sends the destination", () => {
    const got = states("gps");
    const none = { remaining: null, eta: null, off: null, queue: false, stops: 0, nextStop: null };
    assert.deepEqual(got[0].gps, { name: "Some place", lat: 12.4, lon: -1.3, ...none, planning: true });
    assert.equal(got[0].route, null, "still being planned");
    assert.deepEqual(got[1].gps, {
      name: "Some place", lat: 12.4, lon: -1.3, remaining: 5321, eta: 412, off: 3.2, planning: false, queue: true,
      stops: 2, nextStop: "First stop",
    });
    assert.equal(got[1].route.chunks, 1);
    assert.deepEqual([got[2].gps.name, got[2].gps.stops, got[2].gps.nextStop], [null, 1, null]);
    assert.deepEqual(got[3].gps, { name: null, lat: null, lon: null, ...none, planning: false });
    assert.equal(got[3].route, null);
    assert.deepEqual([got[4].gps.remaining, got[4].gps.eta], [null, null], "beyond any real distance or time");
    assert.equal(got[5].gps, null);
  });

  it("sends odd and long names as valid JSON in at most 1200 bytes", () => {
    const { ticks } = scenario("names");
    const names = ticks.map((t) => [t.state.gps.name, t.state.gps.nextStop]);
    assert.deepEqual(names[0], ['a "quoted" \\ name/', "tab\tline\nreturn\rbell\x07nul\0del\x7f"]);
    assert.deepEqual(names[1], ["Žvėryno g. 東京 😀", "abcd"], "invalid UTF-8 is dropped");
    assert.deepEqual(names[2], ["x".repeat(119), `${"x".repeat(118)}é`], "cut between characters");
    assert.deepEqual(names[3], ["😀".repeat(30), "\x01".repeat(60)]);
    assert.deepEqual(names[4], ['"'.repeat(120), "\\".repeat(120)]);
    const largest = Math.max(...ticks.map((t) => t.size));
    assert.ok(largest > 1000 && largest <= 1200, `the largest is ${largest} bytes`); // decode() checks each
    assert.ok(ticks.at(-1).state.route.chunks > 100);
  });

  describe("route", () => {
    it("carries 6000 points through its chunks byte for byte", () => {
      const { ticks, counts } = scenario("largeRoute");
      const { id, bytes, chunks } = ticks[0].state.route;
      const expected = `{"version":7,"dist":15234.5,"dur":912.0,"points":[${pointsOf(6000).join(",")}],"steps":[]}`;
      const text = assemble(ticks.flatMap((t) => t.chunks));
      assert.equal(text.toString("utf8"), expected);
      assert.equal(bytes, expected.length);
      assert.equal(JSON.parse(text).points.length, 6000);
      for (const t of ticks) {
        assert.deepEqual(t.state.route, { id, bytes, chunks });
        for (const c of t.chunks) assert.deepEqual([c.id, c.count, c.bytes], [id, chunks, bytes]);
      }
      assert.equal(counts.gpsRoute, 1, "read once, not every tick");
      assert.equal(counts.gps, 301);
    });

    it("sends 8 chunks a tick until each was sent once, then one a tick, over and over", () => {
      const { ticks } = scenario("largeRoute");
      const count = ticks[0].state.route.chunks;
      const burst = Math.ceil(count / 8);
      assert.ok(count % 8 !== 0 && ticks.length > burst + count, "the scenario covers a full cycle");
      ticks.forEach((t, i) => {
        const want = i < burst ? range(i * 8, Math.min(i * 8 + 8, count)) : [(i - burst) % count];
        assert.deepEqual(indexes(t), want, `tick ${i}`);
      });
    });

    it("starts over with the next id for a new route", () => {
      const { sent, marks, ticks } = scenario("routeChange");
      const at = (from, to) => ticksOf(sent.slice(marks[from] ?? 0, marks[to]));
      const first = at("start", "replanned");
      const second = at("replanned", "removed");
      const { id } = first[0].state.route;
      const next = (n) => ((id - 1 + n) % 0x7fffffff) + 1;
      assert.deepEqual(first.map(indexes), [range(0, 8), range(8, 16)]);
      assert.equal(second[0].state.route.id, next(1));
      assert.deepEqual(second.map(indexes).flat().slice(0, second[0].state.route.chunks), range(0, second[0].state.route.chunks));
      const route = JSON.parse(assemble(second.flatMap((t) => t.chunks)));
      assert.equal(route.version, 2);
      assert.deepEqual(route.points[0], [40, -1]);

      const removed = at("removed", "again");
      assert.equal(removed.length, 2);
      for (const t of removed) assert.deepEqual([t.state.gps, t.state.route, t.chunks], [null, null, []]);
      assert.equal(at("again", "newDestination")[0].state.route.id, next(2), "a route that appears is a new one");
      const planning = at("newDestination", "left")[0];
      assert.deepEqual([planning.state.gps.planning, planning.state.route, planning.chunks], [true, null, []]);
      assert.equal(marks.left, marks.back, "nothing on another level");
      assert.equal(at("back")[0].state.route.id, next(3));
      assert.deepEqual(ticks.map((t) => t.state.seq), range(1, ticks.length + 1));
    });

    it("keeps the old route while a new one is planned", () => {
      const [before, during] = scenario("replanning").ticks;
      assert.equal(during.state.gps.planning, true);
      assert.deepEqual(during.state.route, before.state.route);
      assert.equal(during.chunks.length, 1);
    });

    it("sends the maneuvers", () => {
      const route = JSON.parse(assemble(scenario("steps").ticks[0].chunks));
      assert.equal(route.dist, null);
      assert.equal(route.dur, 912);
      assert.deepEqual(route.steps, [
        { type: "depart", modifier: null, name: "", ref: null, exit: null, lat: 12, lon: -1, offset: 0, distance: 100, leg: 1 },
        { type: "roundabout", modifier: "slight left", name: 'Main "Street"\\\n', ref: "A1", exit: 2, lat: 12.3457, lon: -1.2345, offset: 420.5, distance: 310, leg: 1 },
        { type: "", modifier: null, name: "", ref: null, exit: null, lat: null, lon: null, offset: null, distance: null, leg: null },
        { type: "arrive", modifier: null, name: "Ž😀", ref: null, exit: null, lat: null, lon: null, offset: 15234.5, distance: 0, leg: 2 },
      ]);
    });

    it("leaves out points that are none", () => {
      const route = JSON.parse(assemble(scenario("badPoints").ticks[0].chunks));
      assert.deepEqual(route.points, [[1, 2], [-3, -4]]);
      assert.deepEqual([route.dur, route.steps], [null, []]);
    });

    it("thins a route of more than 6000 points, keeping both ends", () => {
      const { points } = JSON.parse(assemble(scenario("tooManyPoints").ticks.flatMap((t) => t.chunks)));
      const all = pointsOf(9001).map((p) => JSON.parse(p));
      assert.equal(points.length, 6000);
      assert.deepEqual([points[0], points.at(-1)], [all[0], all.at(-1)]);
      for (let i = 1; i < points.length; i++) assert.ok(points[i][0] > points[i - 1][0]);
    });

    it("has no route without points, and asks again once a second", () => {
      const { ticks, counts } = scenario("noPoints");
      assert.equal(counts.gpsRoute, 3, "in 3 s");
      for (const t of ticks.slice(0, 30)) assert.deepEqual([t.state.route, t.chunks], [null, []]);
      assert.equal(ticks.at(-1).state.route.chunks, 1);
    });

    it("does not send one of more than 60000 chunks", () => {
      const { ticks, counts, logs } = scenario("hugeRoute");
      assert.equal(ticks.length, 30);
      for (const t of ticks) assert.deepEqual([t.state.route, t.chunks], [null, []]);
      assert.equal(counts.gpsRoute, 1);
      assert.equal(logs.length, 1);
    });
  });

  describe("failures", () => {
    it("carries on when a function of the API throws", () => {
      const summary = (name) => states(`failing.${name}`).map((s) => [s.lat !== null, s.gps !== null, s.route !== null]);
      assert.deepEqual(summary("inWorld"), []);
      assert.deepEqual(summary("rebasing"), Array(3).fill([true, true, true]));
      assert.deepEqual(summary("pose"), Array(3).fill([false, true, true]));
      assert.deepEqual(summary("gps"), Array(3).fill([true, false, false]));
      assert.deepEqual(summary("gpsRoute"), Array(3).fill([true, true, false]));
    });

    it("copes with an API that lacks functions or is something else", () => {
      const got = states("missingFunctions");
      assert.equal(got.length, 2);
      assert.deepEqual(got[0], { seq: 1, lat: null, lon: null, heading: null, speed: 0, camera: false, gps: null, route: null });
    });

    it("logs once, not every tick, when it cannot send", () => {
      for (const name of ["noLuaSocket", "noUdp", "sendError", "unknownHost"]) {
        const { logs } = scenario(name);
        assert.equal(logs.length, 1, name);
        assert.match(logs[0], /^E cannot /);
      }
      assert.equal(scenario("noLuaSocket").sent.length, 0);
      assert.equal(scenario("noUdp").ticks.length, 1, "sends once it can");
      assert.equal(scenario("sendError").ticks.length, 1);
    });

    it("finds LuaSocket through require as well", () => {
      assert.equal(scenario("requiredSocket").ticks.length, 1);
    });

    it("looks a host name up once, and again ever less often while that fails", () => {
      const found = scenario("hostName");
      assert.deepEqual([found.counts.toip, found.counts.udp], [1, 1]);
      assert.deepEqual([...new Set(found.sent.map((d) => d.to))], ["192.0.2.7:4445"]);
      const late = scenario("unknownHost");
      assert.equal(late.counts.toip, 5, "in two minutes");
      assert.ok(late.sent[0].ms >= 135000 && late.sent[0].ms <= 136000, "found a minute after the last try");
    });

    it("closes its socket when unloaded", () => {
      assert.equal(scenario("unload").counts.close, 1);
    });
  });

  it("is kept loaded across level changes by the mod's start script", () => {
    assert.deepEqual(Object.keys(scenario("modScript").marks), ["gaugewebNav manual"]);
  });
});
