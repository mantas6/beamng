// @ts-check
/**
 * Fullscreen (with the webkit-prefixed API of older Safari) and the screen
 * wake lock. Both fail silently where the browser does not offer them.
 */

const doc = /** @type {any} */ (document);
const root = /** @type {any} */ (document.documentElement);

export const fullscreen = {
  supported: Boolean(root.requestFullscreen || root.webkitRequestFullscreen),
  active() {
    return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
  },
  async toggle() {
    try {
      if (this.active()) await (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc);
      else await (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
    } catch {
      // refused (e.g. not triggered by a user action)
    }
  },
  /** @param {() => void} fn */
  onChange(fn) {
    document.addEventListener("fullscreenchange", fn);
    document.addEventListener("webkitfullscreenchange", fn);
  },
};

/**
 * Keep the screen on while the page is visible. The Wake Lock API only exists
 * in secure contexts (https or localhost), so over plain http on the LAN it is
 * usually unavailable; the lock is also dropped whenever the page is hidden
 * and taken again when it is shown.
 */
export function keepScreenAwake() {
  const nav = /** @type {any} */ (navigator);
  /** @type {"active"|"unavailable"|"refused"|"released"} */
  let state = nav.wakeLock ? "released" : "unavailable";
  let lock = null;
  let pending = false;

  async function request() {
    if (!nav.wakeLock || lock || pending || document.visibilityState !== "visible") return;
    pending = true;
    try {
      lock = await nav.wakeLock.request("screen");
      state = "active";
      lock.addEventListener("release", () => {
        lock = null;
        state = "released";
      });
    } catch {
      state = "refused";
    } finally {
      pending = false;
    }
  }

  document.addEventListener("visibilitychange", request);
  // Some browsers refuse until the user has interacted with the page.
  addEventListener("pointerdown", request);
  addEventListener("keydown", request);
  request();
  return {
    state: () => state,
  };
}
