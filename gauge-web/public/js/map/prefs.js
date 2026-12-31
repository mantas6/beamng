// @ts-check
/** Choices remembered on this device, under the same localStorage prefix as the dashboard's. */

const KEYS = { zoom: "gaugeWeb.mapZoom", orientation: "gaugeWeb.mapOrientation", theme: "gaugeWeb.mapTheme" };

export const ZOOM = Object.freeze({ min: 3, max: 19, initial: 16.5 });

/** @typedef {"heading"|"north"} Orientation  @typedef {"light"|"dark"} Theme */

/**
 * localStorage may be missing or throw (private mode, blocked); work without it.
 * @param {() => Pick<Storage, "getItem"|"setItem"|"removeItem">} [storage]
 */
export function createPrefs(storage = () => localStorage) {
  /** @param {string} key */
  function read(key) {
    try {
      return storage().getItem(key);
    } catch {
      return null;
    }
  }
  /** @param {string} key @param {string|null} value */
  function write(key, value) {
    try {
      if (value === null) storage().removeItem(key);
      else storage().setItem(key, value);
    } catch {
      // not remembered
    }
  }

  return {
    get zoom() {
      const zoom = Number.parseFloat(read(KEYS.zoom) ?? "");
      return Number.isFinite(zoom) ? clampZoom(zoom) : ZOOM.initial;
    },
    set zoom(zoom) {
      write(KEYS.zoom, String(Math.round(zoom * 100) / 100));
    },
    /** @returns {Orientation} */
    get orientation() {
      return read(KEYS.orientation) === "north" ? "north" : "heading";
    },
    set orientation(orientation) {
      write(KEYS.orientation, orientation);
    },
    /** null follows the device. @returns {Theme|null} */
    get theme() {
      const theme = read(KEYS.theme);
      return theme === "light" || theme === "dark" ? theme : null;
    },
    set theme(theme) {
      write(KEYS.theme, theme);
    },
  };
}

/** @param {number} zoom */
export const clampZoom = (zoom) => Math.min(ZOOM.max, Math.max(ZOOM.min, zoom));
