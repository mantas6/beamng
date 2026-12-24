// @ts-check
import { svgEl } from "./svg.js";

/** A problem must last this long before it is shown, so page loads and brief hiccups stay quiet. */
export const STATUS_DELAY_MS = 1500;

/**
 * What the dim status line should say, or null when data flows.
 * @param {"connecting"|"open"|"closed"|null} streamState
 * @param {{ source: string|null }|null} frame  latest frame (null before the first)
 */
export function connectionMessage(streamState, frame) {
  if (streamState !== "open") return "No connection to server";
  if (!frame || frame.source === null) return "Waiting for game data";
  return null;
}

/**
 * Show a message only once it has been wanted for `delayMs`; once something
 * is shown, a different message replaces it at once. Clearing is immediate.
 * @param {number} [delayMs]
 */
export function createStatusDelay(delayMs = STATUS_DELAY_MS) {
  /** @type {string|null} */
  let wanted = null;
  let since = 0;
  /** @type {string|null} */
  let shown = null;
  return {
    /** @param {string|null} message @param {number} now ms @returns {string|null} */
    update(message, now) {
      if (message === null) {
        wanted = shown = null;
        return null;
      }
      if (message !== wanted) {
        wanted = message;
        since = now;
      }
      if (shown !== null || now - since >= delayMs) shown = message;
      return shown;
    },
  };
}

/**
 * Dim text in a free edge strip; fades in and out (CSS).
 * @param {Element} parent
 * @param {{ x: number, y: number, w: number, h: number }} strip
 * @param {"start"|"middle"|"end"} anchor
 * @param {string} cls
 */
export function createStripText(parent, strip, anchor, cls) {
  const x = anchor === "start" ? strip.x : anchor === "end" ? strip.x + strip.w : strip.x + strip.w / 2;
  const el = svgEl("text", { class: `strip-text ${cls}`, x, y: strip.y + strip.h / 2, "text-anchor": anchor, "dominant-baseline": "central" }, parent);
  /** @type {string|null} */
  let current = null;
  return {
    /** @param {string|null} text null hides it (the old text stays while it fades out) */
    set(text) {
      if (text === current) return;
      current = text;
      if (text !== null) el.textContent = text;
      el.classList.toggle("shown", text !== null);
    },
  };
}
