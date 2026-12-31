import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createHttpServer, resolveStaticPath } from "../server/http.js";
import { createNavState } from "../server/nav.js";
import { createSettingsStore } from "../server/settings.js";
import { encodeRouteChunks, parseNavDatagram } from "../server/sources/nav.js";
import { createHub } from "../server/telemetry.js";

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public");

describe("resolveStaticPath", () => {
  it("maps normal paths inside public/", () => {
    assert.equal(resolveStaticPath(publicDir, "/"), path.join(publicDir, "index.html"));
    assert.equal(resolveStaticPath(publicDir, "/js/stream.js"), path.join(publicDir, "js/stream.js"));
  });

  for (const evil of ["/../package.json", "/..%2fpackage.json", "/%2e%2e/%2e%2e/etc/passwd", "/js/../../server/index.js", "/a%00b", "/%E0%A4%A"]) {
    it(`never escapes public/ for ${evil}`, () => {
      const file = resolveStaticPath(publicDir, evil);
      assert.ok(file === null || file.startsWith(publicDir + path.sep), String(file));
    });
  }
});

/** Open an event stream and collect its events until `close()`. */
async function openEvents(url) {
  const controller = new AbortController();
  const res = await fetch(url, { signal: controller.signal });
  const events = [];
  let text = "";
  const reading = (async () => {
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for await (const chunk of res.body) {
        const part = decoder.decode(chunk, { stream: true });
        text += part;
        buffer += part;
        let idx;
        while ((idx = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          const event = block.match(/^event: (.+)$/m)?.[1];
          if (event) events.push({ event, data: JSON.parse(block.match(/^data: (.+)$/m)[1]) });
        }
      }
    } catch (err) {
      if (err.name !== "AbortError") throw err;
    }
  })();
  return {
    res,
    events,
    text: () => text,
    close() {
      controller.abort();
      return reading;
    },
  };
}

async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe("http server", () => {
  let server;
  let base;
  let hub;
  let nav;
  let dataDir;

  before(async () => {
    dataDir = mkdtempSync(path.join(tmpdir(), "gauge-web-test-"));
    hub = createHub();
    hub.start();
    nav = createNavState();
    nav.start();
    const settings = createSettingsStore({ dataDir, log: { warn() {} } });
    server = createHttpServer({ hub, nav, settings, publicDir, status: () => ({ version: "test" }) });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    hub.stop();
    nav.stop();
    server.closeClients();
    await new Promise((resolve) => server.close(resolve));
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("serves static files with content type and no-cache", async () => {
    const res = await fetch(`${base}/debug.html`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/html/);
    assert.equal(res.headers.get("cache-control"), "no-cache");
    const js = await fetch(`${base}/js/stream.js`);
    assert.match(js.headers.get("content-type"), /text\/javascript/);
  });

  it("does not serve files outside public/", async () => {
    // fetch() normalises "..", so send the raw path.
    const status = await new Promise((resolve, reject) => {
      http.get(`${base}/..%2fpackage.json`, (res) => resolve(res.statusCode)).on("error", reject);
    });
    assert.equal(status, 404);
    const raw = await new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port: server.address().port, path: "/../package.json" }, (res) => resolve(res.statusCode));
      req.on("error", reject);
      req.end();
    });
    assert.equal(raw, 404);
  });

  it("round-trips settings through the API", async () => {
    const initial = await (await fetch(`${base}/api/settings`)).json();
    assert.equal(initial.display.variant, "auto");

    const put = await fetch(`${base}/api/settings`, { method: "PUT", body: JSON.stringify({ display: { variant: "8k" } }) });
    assert.equal(put.status, 200);
    const body = await put.json();
    assert.deepEqual(Object.keys(body), ["settings"]);
    assert.equal(body.settings.display.variant, "8k");

    const after = await (await fetch(`${base}/api/settings`)).json();
    assert.equal(after.display.variant, "8k");
    assert.equal(after.display.illumination, "auto");
  });

  it("rejects invalid settings with 400", async () => {
    for (const body of ['{"display":{"variant":"9k"}}', '{"nope":1}', '{"mod":{"port":5000}}', "not json", "[]"]) {
      const res = await fetch(`${base}/api/settings`, { method: "PUT", body });
      assert.equal(res.status, 400, body);
      assert.ok((await res.json()).error);
    }
  });

  it("rejects oversized bodies with 413", async () => {
    const res = await fetch(`${base}/api/settings`, { method: "PUT", body: JSON.stringify({ pad: "x".repeat(20000) }) });
    assert.equal(res.status, 413);
  });

  it("reports status", async () => {
    const status = await (await fetch(`${base}/api/status`)).json();
    assert.equal(status.version, "test");
    assert.ok("active" in status);
    assert.deepEqual(Object.keys(status.sources), ["mod", "outgauge", "demo"]);
  });

  it("streams settings then frames over SSE", async () => {
    const controller = new AbortController();
    const res = await fetch(`${base}/events`, { signal: controller.signal });
    assert.match(res.headers.get("content-type"), /text\/event-stream/);
    const timer = setInterval(() => hub.push("demo", { rpm: 4321 }), 10);
    const events = [];
    let buffer = "";
    const decoder = new TextDecoder();
    try {
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let idx;
        while ((idx = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          const event = block.match(/^event: (.+)$/m)?.[1];
          const data = block.match(/^data: (.+)$/m)?.[1];
          if (event) events.push({ event, data: JSON.parse(data) });
        }
        if (events.some((e) => e.event === "frame" && e.data.source === "demo")) break;
      }
    } finally {
      clearInterval(timer);
      controller.abort();
    }
    assert.equal(events[0].event, "settings");
    assert.ok(events[0].data.display);
    const frame = events.find((e) => e.event === "frame" && e.data.source === "demo");
    assert.equal(frame.data.rpm, 4321);
    assert.equal(frame.data.v, 1);
  });

  describe("navigation", () => {
    const ROUTE = {
      version: 1, dist: 100, dur: 10, points: [[43.7, 7.4], [43.701, 7.401]],
      steps: [{ type: "depart", modifier: null, name: "", ref: null, exit: null, lat: 43.7, lon: 7.4, offset: 0, distance: 100, leg: 1 }],
    };
    const state = (route, extra = {}) => ({
      type: "state",
      state: { seq: 1, lat: 43.7, lon: 7.4, heading: 90, speed: 10, camera: false, gps: null, route, ...extra },
    });
    /** Drive the route `id` as the mod: a state naming it, then its chunks. */
    function sendRoute(id) {
      const { ref, datagrams } = encodeRouteChunks(id, ROUTE);
      nav.push("mod", state(ref));
      for (const d of datagrams) nav.push("mod", parseNavDatagram(d));
      return ref;
    }

    it("streams the route and the position on connect, then their changes, apart from /events", async () => {
      nav.reset("mod");
      const main = await openEvents(`${base}/events`);
      const stream = await openEvents(`${base}/events/nav`);
      try {
        assert.equal(stream.res.status, 200);
        assert.match(stream.res.headers.get("content-type"), /text\/event-stream/);
        assert.equal(stream.res.headers.get("cache-control"), "no-cache");
        assert.equal(stream.res.headers.get("x-accel-buffering"), "no");
        await until(() => stream.events.length >= 2);
        assert.match(stream.text(), /^retry: 2000\n\n/);
        assert.deepEqual(stream.events[0], { event: "route", data: null });
        assert.equal(stream.events[1].event, "nav");
        assert.equal(stream.events[1].data.live, false);
        assert.equal(stream.events[1].data.source, null);

        sendRoute(5);
        await until(() => stream.events.some((e) => e.event === "nav" && e.data.routeId === 5));
        const at = stream.events.findIndex((e) => e.event === "route" && e.data);
        assert.deepEqual(stream.events[at].data, { id: 5, ...ROUTE });
        assert.ok(stream.events.slice(0, at).every((e) => e.event !== "nav" || e.data.routeId === null), "no position names a route before it is sent");

        // A page opened now starts with the route.
        const late = await openEvents(`${base}/events/nav`);
        await until(() => late.events.length >= 2);
        await late.close();
        assert.deepEqual(late.events[0], { event: "route", data: { id: 5, ...ROUTE } });
        assert.equal(late.events[1].data.routeId, 5);
        assert.equal(late.events[1].data.source, "mod");

        nav.push("mod", state(null));
        await until(() => stream.events.at(-1).event === "nav" && stream.events.at(-1).data.routeId === null);
        assert.deepEqual(stream.events.filter((e) => e.event === "route").map((e) => e.data?.id ?? null), [null, 5, null]);

        hub.push("demo", { rpm: 1234 });
        await until(() => main.events.some((e) => e.event === "frame" && e.data.rpm === 1234));
        assert.deepEqual(new Set(main.events.map((e) => e.event)), new Set(["settings", "frame"]));
        assert.deepEqual(new Set(stream.events.map((e) => e.event)), new Set(["route", "nav"]));
      } finally {
        await stream.close();
        await main.close();
      }
      await until(() => server.sseClientCount() === 0);
    });

    it("answers GET /api/nav and reports nav in the status", async () => {
      nav.reset("mod");
      const empty = await (await fetch(`${base}/api/nav`)).json();
      assert.equal(empty.route, null);
      assert.equal(empty.nav.live, false);
      const idle = (await (await fetch(`${base}/api/status`)).json()).nav;
      assert.deepEqual(idle, { live: false, source: null, packets: 0, lastPacketAgeMs: null, routeId: null, routePoints: 0, routePending: false });

      const ref = sendRoute(6);
      const body = await (await fetch(`${base}/api/nav`)).json();
      assert.deepEqual(Object.keys(body), ["nav", "route"]);
      assert.deepEqual(body.route, { id: 6, ...ROUTE });
      const { t, ...rest } = body.nav;
      assert.ok(Math.abs(t - Date.now()) < 5000);
      assert.deepEqual(rest, {
        v: 1, live: true, source: "mod", lat: 43.7, lon: 7.4, heading: 90, speed: 10, camera: false, gps: null, routeId: 6, routePending: false,
      });
      const { lastPacketAgeMs, ...status } = (await (await fetch(`${base}/api/status`)).json()).nav;
      assert.ok(lastPacketAgeMs >= 0 && lastPacketAgeMs < 3000);
      assert.deepEqual(status, { live: true, source: "mod", packets: 1 + ref.chunks, routeId: 6, routePoints: 2, routePending: false });

      assert.equal((await fetch(`${base}/api/nav`, { method: "POST" })).status, 405);
    });
  });
});

describe("nav stream to a slow client", () => {
  it("skips positions but never a route", async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), "gauge-web-test-"));
    const hub = createHub();
    let subscriber;
    const nav = {
      subscribe(s) {
        subscriber = s;
        return () => {};
      },
      current: () => ({ nav: { n: "first" }, route: null }),
    };
    const server = createHttpServer({
      hub, nav, settings: createSettingsStore({ dataDir, log: { warn() {} } }), publicDir, status: () => ({}),
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const res = await new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${server.address().port}/events/nav`, resolve).on("error", reject);
      });
      // Not read yet: more than the sockets can hold, so the rest waits in the server.
      const pad = "x".repeat(8 * 1024 * 1024);
      for (let i = 0; i < 3; i++) subscriber.onRoute({ id: i, pad });
      for (let i = 0; i < 50; i++) subscriber.onNav({ n: i });
      subscriber.onRoute({ id: 3 });

      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        text += chunk.replaceAll("x", "");
      });
      await until(() => text.includes('{"id":3}'), 20_000);
      await until(() => {
        subscriber.onNav({ n: "caught up" });
        return text.includes("caught up");
      });
      const seen = [...text.matchAll(/^event: (\w+)\ndata: (.+)$/gm)].map((m) => [m[1], JSON.parse(m[2])]);
      assert.deepEqual(seen.filter(([event]) => event === "route").map(([, data]) => data?.id ?? null), [null, 0, 1, 2, 3]);
      assert.deepEqual([...new Set(seen.filter(([event]) => event === "nav").map(([, data]) => data.n))], ["first", "caught up"]);
      res.destroy();
    } finally {
      server.closeClients();
      await new Promise((resolve) => server.close(resolve));
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
