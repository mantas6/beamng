// @ts-check
/**
 * Mounting, tearing down and switching dashboard styles (see
 * styles/contract.js). The switching logic is DOM-free and takes its
 * operations as arguments, so it can be tested on its own.
 */

import { cssName } from "./palette.js";

/** @typedef {import("./styles/contract.js").DashStyle} DashStyle */
/** @typedef {import("./styles/contract.js").StyleInstance} StyleInstance */

/** CSS fade of a style's root group (`.style.faded` in dash.css), ms. */
export const STYLE_FADE_MS = 250;

/**
 * @template T
 * @typedef {object} SwitchOps
 * @property {(id: string, fadeIn: boolean) => T} build  mount a style (hidden first when `fadeIn`, then faded in)
 * @property {(mounted: T) => void} destroy
 * @property {(mounted: T, visible: boolean) => void} fade  start fading a mounted style out or back in
 * @property {(fn: () => void, ms: number) => unknown} later
 * @property {(handle: unknown) => void} cancel
 * @property {number} [fadeMs]
 */

/**
 * Keeps exactly one style mounted. Switching fades the current one out,
 * tears it down, then builds the requested one and fades it in, so two
 * styles never exist at once. Requests during a fade only change the
 * target; asking for the current style while it fades out fades it back in.
 * @template T
 * @param {SwitchOps<T>} ops
 */
export function createStyleSwitcher(ops) {
  const fadeMs = ops.fadeMs ?? STYLE_FADE_MS + 20;
  /** @type {T|null} */
  let mounted = null;
  /** @type {string|null} */
  let mountedId = null;
  /** @type {string|null} */
  let target = null;
  /** @type {unknown} */
  let timer = null;

  function swap() {
    timer = null;
    ops.destroy(/** @type {T} */ (mounted));
    mounted = ops.build(/** @type {string} */ (target), true);
    mountedId = target;
  }

  return {
    /** The mounted style (null before `start`). */
    get mounted() {
      return mounted;
    },
    get id() {
      return mountedId;
    },
    /** The style being switched to, or the mounted one. */
    get target() {
      return target;
    },
    /** First mount, without a fade. @param {string} id */
    start(id) {
      if (mounted !== null) throw new Error("style switcher already started");
      mounted = ops.build(id, false);
      mountedId = target = id;
    },
    /** @param {string} id */
    request(id) {
      if (mounted === null) throw new Error("style switcher not started");
      const fadingOut = timer !== null;
      target = id;
      if (fadingOut) {
        if (id === mountedId) {
          ops.cancel(timer);
          timer = null;
          ops.fade(mounted, true);
        }
        return;
      }
      if (id === mountedId) return;
      ops.fade(mounted, false);
      timer = ops.later(swap, fadeMs);
    },
    /** Tear everything down (tests, page teardown). */
    stop() {
      if (timer !== null) ops.cancel(timer);
      timer = null;
      if (mounted !== null) ops.destroy(mounted);
      mounted = mountedId = target = null;
    },
  };
}

/**
 * CSS custom properties set on one element on behalf of one style, so they
 * can all be removed again at teardown.
 * @param {{ style: { setProperty(name: string, value: string): void, removeProperty(name: string): unknown } }} el
 */
export function createVarScope(el) {
  /** @type {Set<string>} */
  const names = new Set();
  return {
    names,
    /** @param {Record<string, string>} vars */
    set(vars) {
      for (const [key, value] of Object.entries(vars)) {
        const name = cssName(key);
        names.add(name);
        el.style.setProperty(name, value);
      }
    },
    clear() {
      for (const name of names) el.style.removeProperty(name);
      names.clear();
    },
  };
}

/**
 * @typedef {object} MountedStyle
 * @property {DashStyle} style
 * @property {SVGGElement} root
 * @property {StyleInstance} instance
 * @property {AbortController} abort
 * @property {ReturnType<typeof createVarScope>} vars
 */

/**
 * Build a style into a new root group appended to `host`.
 * @param {DashStyle} style
 * @param {Element} host
 * @param {{ resetTrip: (() => void)|null, fadeIn: boolean, varsOn: HTMLElement }} opts
 * @returns {MountedStyle}
 */
export function mountStyle(style, host, { resetTrip, fadeIn, varsOn }) {
  const root = /** @type {SVGGElement} */ (document.createElementNS("http://www.w3.org/2000/svg", "g"));
  root.setAttribute("class", `style style-${style.id}${fadeIn ? " faded" : ""}`);
  host.appendChild(root);
  const abort = new AbortController();
  const vars = createVarScope(varsOn);
  const instance = style.mount({ root, setVars: vars.set, signal: abort.signal, resetTrip });
  return { style, root, instance, abort, vars };
}

/**
 * Fade a mounted style's root group in or out (CSS transition).
 * @param {MountedStyle} m @param {boolean} visible
 */
export function fadeStyle(m, visible) {
  if (visible) m.root.getBoundingClientRect(); // commit the hidden state first, so the change transitions
  m.root.classList.toggle("faded", !visible);
}

/**
 * Tear a mounted style down completely: listeners on its signal, its own
 * timers, its DOM, its CSS variables, and its baked bitmaps once any bake
 * still running has finished.
 * @param {MountedStyle} m
 */
export function unmountStyle(m) {
  m.abort.abort();
  m.instance.destroy();
  m.root.remove();
  m.vars.clear();
  const revoke = () => {
    for (const img of m.root.querySelectorAll("image")) {
      const href = img.getAttribute("href") ?? "";
      if (href.startsWith("blob:")) {
        URL.revokeObjectURL(href);
        img.removeAttribute("href");
      }
    }
  };
  m.instance.ready.then(revoke, revoke);
}
