// @ts-check
/**
 * On-screen controls that stay out of sight while driving: shown on pointer
 * movement, touch or keyboard focus, faded out (and the mouse cursor hidden)
 * after a few seconds without activity.
 */

export const IDLE_MS = 3000;

/**
 * Whether a key press may trigger a dashboard shortcut: not with modifiers,
 * not while typing in a field and not while a dialog is open.
 * @param {KeyboardEvent} e
 */
export function shortcutAllowed(e) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.defaultPrevented) return false;
  if (document.querySelector("dialog[open]")) return false;
  const t = /** @type {HTMLElement|null} */ (e.target);
  return !(t && (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)));
}

/**
 * @param {HTMLElement} controls  the container that fades
 * @param {object} [opts]
 * @param {number} [opts.idleMs]
 * @param {() => boolean} [opts.paused]  keep everything shown (e.g. while a dialog is open)
 */
export function autoHide(controls, { idleMs = IDLE_MS, paused = () => false } = {}) {
  let timer = 0;
  let hovered = false;

  function hide() {
    if (paused() || hovered) return wake();
    controls.classList.remove("shown");
    document.body.classList.add("idle");
  }

  function wake() {
    controls.classList.add("shown");
    document.body.classList.remove("idle");
    clearTimeout(timer);
    timer = setTimeout(hide, idleMs);
  }

  addEventListener("pointermove", wake, { passive: true });
  addEventListener("pointerdown", wake, { passive: true });
  addEventListener("touchstart", wake, { passive: true });
  addEventListener("keydown", (e) => {
    if (e.key === "Tab") wake();
  });
  controls.addEventListener("focusin", wake);
  controls.addEventListener("pointerenter", () => (hovered = true));
  controls.addEventListener("pointerleave", () => (hovered = false));
  // Start hidden: the page may be opened straight into driving.
  document.body.classList.add("idle");
  return { wake };
}
