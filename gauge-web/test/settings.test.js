import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { DEFAULT_SETTINGS, SettingsError, createSettingsStore, defaultSettings, mergeSettings, validateSettings } from "../server/settings.js";

const silent = { warnings: [], warn(...args) { this.warnings.push(args.join(" ")); } };
const dirs = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "gauge-web-test-"));
  dirs.push(dir);
  return dir;
};
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe("validateSettings", () => {
  it("accepts the defaults", () => {
    assert.doesNotThrow(() => validateSettings(defaultSettings()));
    assert.equal(DEFAULT_SETTINGS.http.host, "0.0.0.0");
    assert.equal(DEFAULT_SETTINGS.http.port, 8500);
  });

  const bad = [
    [{ http: { port: 0 } }, /http.port/],
    [{ http: { port: 8500.5 } }, /http.port/],
    [{ http: { port: "8500" } }, /http.port/],
    [{ http: { host: "" } }, /http.host/],
    [{ outgauge: { enabled: "yes" } }, /outgauge.enabled/],
    [{ mod: { targetHost: "a b" } }, /mod.targetHost/],
    [{ demo: 1 }, /demo/],
    [{ display: { variant: "9k" } }, /display.variant/],
    [{ display: { style: "avensis" } }, /display.style/],
    [{ display: { illumination: "dim" } }, /display.illumination/],
    [{ display: null }, /display must be an object/],
    [{ extra: true }, /unknown setting "extra"/],
    [{ http: { tls: true } }, /unknown setting "http.tls"/],
    [{ outgauge: { port: 4445 } }, /must be different/],
  ];
  for (const [patch, message] of bad) {
    it(`rejects ${JSON.stringify(patch)}`, () => {
      assert.throws(() => validateSettings(mergeSettings(defaultSettings(), patch)), (err) => {
        assert.ok(err instanceof SettingsError);
        assert.match(err.message, message);
        return true;
      });
    });
  }

  it("reports missing keys", () => {
    const s = defaultSettings();
    delete s.mod.port;
    assert.throws(() => validateSettings(s), /missing setting "mod.port"/);
  });
});

describe("mergeSettings", () => {
  it("deep-merges without mutating inputs", () => {
    const base = defaultSettings();
    const out = mergeSettings(base, { display: { variant: "8k" } });
    assert.equal(out.display.variant, "8k");
    assert.equal(out.display.illumination, "auto");
    assert.equal(base.display.variant, "auto");
  });

  it("refuses prototype keys", () => {
    assert.throws(() => mergeSettings(defaultSettings(), JSON.parse('{"__proto__": {"x": 1}}')), SettingsError);
    assert.equal({}.x, undefined);
  });
});

describe("settings store", () => {
  it("uses defaults when there is no file", () => {
    const store = createSettingsStore({ dataDir: tempDir(), log: silent });
    assert.deepEqual(store.get(), defaultSettings());
  });

  it("persists updates and notifies listeners", () => {
    const dataDir = tempDir();
    const store = createSettingsStore({ dataDir, log: silent });
    const seen = [];
    store.onChange((next, prev) => seen.push([next.demo, prev.demo]));
    const result = store.update({ demo: true });
    assert.equal(result.settings.demo, true);
    assert.equal(result.restartRequired, false);
    assert.deepEqual(seen, [[true, false]]);
    assert.equal(JSON.parse(readFileSync(path.join(dataDir, "settings.json"), "utf8")).demo, true);
    assert.equal(createSettingsStore({ dataDir, log: silent }).get().demo, true);
  });

  it("flags http changes as needing a restart", () => {
    const store = createSettingsStore({ dataDir: tempDir(), log: silent });
    assert.equal(store.update({ http: { port: 8600 } }).restartRequired, true);
  });

  it("rejects invalid updates and keeps the old state", () => {
    const store = createSettingsStore({ dataDir: tempDir(), log: silent });
    assert.throws(() => store.update({ outgauge: { port: 70000 } }), SettingsError);
    assert.throws(() => store.update([]), SettingsError);
    assert.equal(store.get().outgauge.port, 4444);
  });

  it("fills keys missing from an older file", () => {
    const dataDir = tempDir();
    writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({ demo: true }));
    const store = createSettingsStore({ dataDir, log: silent });
    assert.equal(store.get().demo, true);
    assert.equal(store.get().http.port, 8500);
  });

  it("loads a file saved before display.style existed, with the default style", () => {
    const dataDir = tempDir();
    const old = { ...defaultSettings(), display: { variant: "8k", illumination: "on" } };
    writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify(old));
    const log = { warnings: [], warn: silent.warn };
    const store = createSettingsStore({ dataDir, log });
    assert.deepEqual(store.get().display, { style: "carina", variant: "8k", illumination: "on" });
    assert.deepEqual(log.warnings, []);
    assert.equal(store.update({ display: { style: "carina" } }).settings.display.variant, "8k");
  });

  it("loads a file naming a style that is not offered any more with the default style, keeping the rest", () => {
    const dataDir = tempDir();
    const old = mergeSettings(defaultSettings(), { demo: true, outgauge: { port: 4500 }, display: { style: "avensis", variant: "6k", illumination: "off" } });
    writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify(old));
    const log = { warnings: [], warn: silent.warn };
    const store = createSettingsStore({ dataDir, log });
    assert.deepEqual(store.get(), mergeSettings(old, { display: { style: "carina" } }));
    assert.equal(log.warnings.length, 1);
    assert.match(log.warnings[0], /dashboard style "avensis" .* using "carina"/);
    assert.equal(store.update({ demo: false }).settings.display.style, "carina", "saved with the default style");
    assert.equal(JSON.parse(readFileSync(path.join(dataDir, "settings.json"), "utf8")).display.style, "carina");
    assert.throws(() => store.update({ display: { style: "avensis" } }), /display.style/, "and not accepted as an update");
  });

  for (const [name, content] of [
    ["corrupt JSON", "{ not json"],
    ["invalid values", JSON.stringify({ http: { port: -1 } })],
    ["unknown keys", JSON.stringify({ bogus: 1 })],
  ]) {
    it(`falls back to defaults with a warning on ${name}`, () => {
      const dataDir = tempDir();
      writeFileSync(path.join(dataDir, "settings.json"), content);
      const log = { warnings: [], warn: silent.warn };
      const store = createSettingsStore({ dataDir, log });
      assert.deepEqual(store.get(), defaultSettings());
      assert.equal(log.warnings.length, 1);
      assert.match(log.warnings[0], /using defaults/);
    });
  }

  it("returns copies, not live state", () => {
    const store = createSettingsStore({ dataDir: tempDir(), log: silent });
    store.get().http.port = 1;
    assert.equal(store.get().http.port, 8500);
  });
});
