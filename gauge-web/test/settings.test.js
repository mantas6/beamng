import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { DEFAULT_SETTINGS, SettingsError, createSettingsStore, defaultSettings, dropMovedSettings, mergeSettings, validateSettings } from "../server/settings.js";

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
    assert.deepEqual(DEFAULT_SETTINGS.mod, { enabled: true });
  });

  const bad = [
    [{ outgauge: { enabled: "yes" } }, /outgauge.enabled/],
    [{ mod: { port: 4445 } }, /unknown setting "mod.port"/],
    [{ http: { port: 8500 } }, /unknown setting "http"/],
    [{ demo: 1 }, /demo/],
    [{ display: { variant: "9k" } }, /display.variant/],
    [{ display: { style: "avensis" } }, /display.style/],
    [{ display: { illumination: "dim" } }, /display.illumination/],
    [{ display: null }, /display must be an object/],
    [{ extra: true }, /unknown setting "extra"/],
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
    delete s.mod.enabled;
    assert.throws(() => validateSettings(s), /missing setting "mod.enabled"/);
  });
});

describe("dropMovedSettings", () => {
  it("removes the addresses and ports of older versions", () => {
    const old = {
      http: { host: "0.0.0.0", port: 8500 },
      outgauge: { enabled: false, port: 4444 },
      mod: { enabled: true, port: 4445, targetHost: "127.0.0.1" },
      demo: true,
    };
    assert.deepEqual(dropMovedSettings(old), ["http.host", "http.port", "outgauge.port", "mod.port", "mod.targetHost"]);
    assert.deepEqual(old, { outgauge: { enabled: false }, mod: { enabled: true }, demo: true });
    assert.deepEqual(dropMovedSettings(old), []);
    assert.deepEqual(dropMovedSettings(null), []);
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
    assert.deepEqual(result, { settings: { ...defaultSettings(), demo: true } });
    assert.deepEqual(seen, [[true, false]]);
    assert.equal(JSON.parse(readFileSync(path.join(dataDir, "settings.json"), "utf8")).demo, true);
    assert.equal(createSettingsStore({ dataDir, log: silent }).get().demo, true);
  });

  it("rejects invalid updates and keeps the old state", () => {
    const store = createSettingsStore({ dataDir: tempDir(), log: silent });
    assert.throws(() => store.update({ outgauge: { enabled: "no" } }), SettingsError);
    assert.throws(() => store.update({ mod: { port: 5000 } }), SettingsError);
    assert.throws(() => store.update([]), SettingsError);
    assert.equal(store.get().outgauge.enabled, true);
  });

  it("fills keys missing from an older file", () => {
    const dataDir = tempDir();
    writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({ demo: true }));
    const store = createSettingsStore({ dataDir, log: silent });
    assert.equal(store.get().demo, true);
    assert.equal(store.get().display.variant, "auto");
  });

  it("loads a file with the addresses and ports of an older version, warning once and saving without them", () => {
    const dataDir = tempDir();
    const file = path.join(dataDir, "settings.json");
    writeFileSync(file, JSON.stringify({
      http: { host: "0.0.0.0", port: 8600 },
      outgauge: { enabled: false, port: 4444 },
      mod: { enabled: true, port: 5000, targetHost: "127.0.0.1" },
      demo: true,
      display: { style: "carina", variant: "8k", illumination: "auto" },
    }));
    const log = { warnings: [], warn: silent.warn };
    const store = createSettingsStore({ dataDir, log });
    assert.deepEqual(store.get(), mergeSettings(defaultSettings(), { outgauge: { enabled: false }, demo: true, display: { variant: "8k" } }));
    assert.equal(log.warnings.length, 1);
    assert.match(log.warnings[0], /ignoring http.host, http.port, outgauge.port, mod.port, mod.targetHost .* startup options/);
    store.update({ demo: false });
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, "utf8"))), ["outgauge", "mod", "demo", "display"]);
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
    const old = mergeSettings(defaultSettings(), { demo: true, outgauge: { enabled: false }, display: { style: "avensis", variant: "6k", illumination: "off" } });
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
    ["invalid values", JSON.stringify({ demo: "yes" })],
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
    store.get().display.variant = "8k";
    assert.equal(store.get().display.variant, "auto");
  });
});
