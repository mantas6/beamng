import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createHttpServer, resolveStaticPath } from "../server/http.js";
import { createSettingsStore } from "../server/settings.js";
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

describe("http server", () => {
  let server;
  let base;
  let hub;
  let dataDir;

  before(async () => {
    dataDir = mkdtempSync(path.join(tmpdir(), "gauge-web-test-"));
    hub = createHub();
    hub.start();
    const settings = createSettingsStore({ dataDir, log: { warn() {} } });
    server = createHttpServer({ hub, settings, publicDir, status: () => ({ version: "test" }) });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    hub.stop();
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
});
