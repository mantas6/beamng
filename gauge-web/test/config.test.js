import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { ConfigError, DEFAULT_CONFIG, parseConfig } from "../server/config.js";

describe("startup options", () => {
  it("uses the defaults without arguments", () => {
    assert.deepEqual(parseConfig([]), { ...DEFAULT_CONFIG, help: false });
    assert.deepEqual(DEFAULT_CONFIG, { host: "0.0.0.0", port: 8500, modPort: 4445, outgaugePort: 4444, demo: false });
  });

  it("reads every option", () => {
    const config = parseConfig(["--host", "127.0.0.1", "--port", "8600", "--mod-port", "5000", "--outgauge-port", "5001", "--demo"]);
    assert.deepEqual(config, { host: "127.0.0.1", port: 8600, modPort: 5000, outgaugePort: 5001, demo: true, help: false });
    assert.equal(parseConfig(["-h"]).help, true);
  });

  it("takes the HTTP port from PORT unless --port is given", () => {
    assert.equal(parseConfig([], { PORT: "9000" }).port, 9000);
    assert.equal(parseConfig(["--port", "9001"], { PORT: "9000" }).port, 9001);
  });

  const bad = [
    [["--port", "0"], /--port must be a port/],
    [["--port", "65536"], /--port must be a port/],
    [["--mod-port", "44a"], /--mod-port must be a port/],
    [["--outgauge-port", "-1"], /outgauge-port/],
    [["--host", ""], /--host must be/],
    [["--mod-port", "4444"], /must be different/],
    [["--bogus"], /bogus/],
  ];
  for (const [argv, message] of bad) {
    it(`rejects ${argv.join(" ")}`, () => {
      assert.throws(() => parseConfig(argv), (err) => err instanceof ConfigError && message.test(err.message));
    });
  }

  it("rejects an invalid PORT", () => {
    assert.throws(() => parseConfig([], { PORT: "http" }), /PORT must be a port/);
  });

  it("makes the server exit with the usage on a bad option", () => {
    const res = spawnSync(process.execPath, ["server/index.js", "--mod-port", "nope"], { encoding: "utf8" });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /--mod-port must be a port/);
    assert.match(res.stderr, /Usage:/);
  });
});
