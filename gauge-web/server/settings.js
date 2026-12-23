// @ts-check
import { EventEmitter } from "node:events";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
// Pure data shared with the browser: the dashboard style ids (no build step, so one file serves both).
import { DEFAULT_STYLE, STYLE_IDS } from "../public/js/dash/styles/list.js";

/**
 * Settings changed from the dashboard. Addresses and ports are startup
 * options instead (server/config.js).
 *
 * @typedef {object} Settings
 * @property {{ enabled: boolean }} outgauge
 * @property {{ enabled: boolean }} mod
 * @property {boolean} demo
 * @property {{ style: string, variant: "auto"|"6k"|"8k", illumination: "auto"|"on"|"off" }} display
 *   style: a dashboard style id from public/js/dash/styles/list.js
 */

/** @type {Readonly<Settings>} */
export const DEFAULT_SETTINGS = deepFreeze({
  outgauge: { enabled: true },
  mod: { enabled: true },
  demo: false,
  display: { style: DEFAULT_STYLE, variant: "auto", illumination: "auto" },
});

export class SettingsError extends Error {}

/** @returns {Settings} */
export function defaultSettings() {
  return structuredClone(/** @type {Settings} */ (DEFAULT_SETTINGS));
}

const isPlainObject = (/** @type {unknown} */ x) =>
  typeof x === "object" && x !== null && !Array.isArray(x);

/** @param {string} key @param {unknown} x */
function bool(key, x) {
  if (typeof x !== "boolean") throw new SettingsError(`${key} must be true or false`);
}

/** @param {string[]} values */
const oneOf = (values) => (/** @type {string} */ key, /** @type {unknown} */ x) => {
  if (typeof x !== "string" || !values.includes(x)) {
    throw new SettingsError(`${key} must be one of ${values.map((v) => `"${v}"`).join(", ")}`);
  }
};

/** Validator per leaf; nested objects mirror the settings shape. */
const SCHEMA = {
  outgauge: { enabled: bool },
  mod: { enabled: bool },
  demo: bool,
  display: { style: oneOf([...STYLE_IDS]), variant: oneOf(["auto", "6k", "8k"]), illumination: oneOf(["auto", "on", "off"]) },
};

/**
 * @param {any} schema
 * @param {unknown} value
 * @param {string} prefix
 */
function check(schema, value, prefix) {
  if (typeof schema === "function") return schema(prefix, value);
  if (!isPlainObject(value)) throw new SettingsError(`${prefix || "settings"} must be an object`);
  const obj = /** @type {Record<string, unknown>} */ (value);
  for (const key of Object.keys(obj)) {
    if (!Object.hasOwn(schema, key)) throw new SettingsError(`unknown setting "${prefix ? prefix + "." : ""}${key}"`);
  }
  for (const key of Object.keys(schema)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (!Object.hasOwn(obj, key)) throw new SettingsError(`missing setting "${name}"`);
    check(schema[key], obj[key], name);
  }
}

/**
 * Throw a SettingsError describing the first problem, or return the value
 * typed as Settings. Unknown keys are rejected.
 * @param {unknown} value
 * @returns {Settings}
 */
export function validateSettings(value) {
  check(SCHEMA, value, "");
  return /** @type {Settings} */ (value);
}

/** Settings of older versions that are startup options now (server/config.js). */
const MOVED = Object.freeze(["http.host", "http.port", "outgauge.port", "mod.port", "mod.targetHost"]);

/**
 * Remove settings that became startup options from a parsed settings file.
 * Returns the paths removed.
 * @param {any} obj
 * @returns {string[]}
 */
export function dropMovedSettings(obj) {
  if (!isPlainObject(obj)) return [];
  const removed = [];
  for (const key of MOVED) {
    const [group, leaf] = key.split(".");
    if (isPlainObject(obj[group]) && Object.hasOwn(obj[group], leaf)) {
      delete obj[group][leaf];
      removed.push(key);
    }
  }
  if (isPlainObject(obj.http) && Object.keys(obj.http).length === 0) delete obj.http;
  return removed;
}

/**
 * Deep-merge `patch` onto `base` (objects merge, everything else replaces).
 * Returns a new object; does not validate.
 * @param {any} base
 * @param {any} patch
 * @returns {any}
 */
export function mergeSettings(base, patch) {
  if (!isPlainObject(patch) || !isPlainObject(base)) return structuredClone(patch);
  /** @type {Record<string, unknown>} */
  const out = structuredClone(base);
  for (const [key, value] of Object.entries(patch)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      throw new SettingsError(`unknown setting "${key}"`);
    }
    out[key] = mergeSettings(out[key], value);
  }
  return out;
}

/**
 * Persistent settings in `<dataDir>/settings.json`.
 * Missing keys in the file are filled from defaults; addresses and ports from
 * older versions are dropped with a warning (they are startup options now)
 * and left out on the next save; a dashboard style that
 * is not offered (any more) becomes the default style with a warning; an
 * unreadable or otherwise invalid file falls back to defaults with a warning.
 *
 * @param {object} [opts]
 * @param {string} [opts.dataDir]
 * @param {{ warn: (...args: any[]) => void }} [opts.log]
 */
export function createSettingsStore({
  dataDir = process.env.GAUGE_WEB_DATA_DIR || path.resolve("data"),
  log = console,
} = {}) {
  const file = path.join(dataDir, "settings.json");
  const events = new EventEmitter();
  let current = load();

  /** @returns {Settings} */
  function load() {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code !== "ENOENT") {
        log.warn(`settings: cannot read ${file} (${/** @type {Error} */ (err).message}); using defaults`);
      }
      return defaultSettings();
    }
    try {
      const parsed = JSON.parse(text);
      const moved = dropMovedSettings(parsed);
      if (moved.length > 0) {
        log.warn(`settings: ignoring ${moved.join(", ")} in ${file}: addresses and ports are startup options now (see --help)`);
      }
      const loaded = mergeSettings(defaultSettings(), parsed);
      const style = loaded?.display?.style;
      if (typeof style === "string" && !STYLE_IDS.includes(style)) {
        // Keep the rest of the file: only the style choice is reset.
        log.warn(`settings: dashboard style "${style}" in ${file} is not available; using "${DEFAULT_STYLE}"`);
        loaded.display.style = DEFAULT_STYLE;
      }
      return validateSettings(loaded);
    } catch (err) {
      log.warn(`settings: ignoring invalid ${file} (${/** @type {Error} */ (err).message}); using defaults`);
      return defaultSettings();
    }
  }

  /** @param {Settings} settings */
  function save(settings) {
    mkdirSync(dataDir, { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(settings, null, 2) + "\n");
    renameSync(tmp, file);
  }

  return {
    file,

    /** @returns {Settings} a copy of the current settings */
    get() {
      return structuredClone(current);
    },

    /**
     * Deep-merge a partial object, validate, persist and notify listeners.
     * Throws SettingsError when the result is invalid (nothing is changed).
     * @param {unknown} patch
     * @returns {{ settings: Settings }}
     */
    update(patch) {
      if (!isPlainObject(patch)) throw new SettingsError("settings must be an object");
      const next = validateSettings(mergeSettings(current, patch));
      const prev = current;
      save(next);
      current = next;
      events.emit("change", structuredClone(next), structuredClone(prev));
      return { settings: structuredClone(next) };
    },

    /**
     * @param {(next: Settings, prev: Settings) => void} fn
     * @returns {() => void} unsubscribe
     */
    onChange(fn) {
      events.on("change", fn);
      return () => events.off("change", fn);
    },
  };
}

/** @typedef {ReturnType<typeof createSettingsStore>} SettingsStore */

/** @template T @param {T} obj @returns {T} */
function deepFreeze(obj) {
  for (const value of Object.values(/** @type {object} */ (obj))) {
    if (typeof value === "object" && value !== null) deepFreeze(value);
  }
  return Object.freeze(obj);
}
