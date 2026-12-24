// @ts-check
import { r3, svgEl } from "./svg.js";

/** Smallest drum movement written to the DOM, in digits (~0.1 stage units). */
const MIN_STEP = 0.0025;

/**
 * Fill a counter window with digit drums: one strip of 0-9 plus a second 0
 * per cell, moved by a vertical translate inside the window's clip.
 * @param {import("./dial.js").DialWindow} win
 * @returns {{ set: (positions: number[]) => void }}
 */
export function createCounter(win) {
  const { rect, layer } = win;
  const pitch = rect.h; // one digit per window height: neighbours just out of sight at rest
  const size = rect.h * 0.8;
  const baseline = rect.y + rect.h / 2 + size * 0.36;
  const drums = rect.cells.map((cell) => {
    const g = svgEl("g", { class: cell.tenths ? "drum tenths" : "drum" }, layer);
    for (let k = 0; k <= 10; k++) {
      const t = svgEl("text", { class: cell.tenths ? "drum-digit tenths" : "drum-digit", x: r3(cell.x + cell.w / 2), y: r3(baseline + k * pitch), "font-size": r3(size) }, g);
      t.textContent = String(k % 10);
    }
    return { g, pos: NaN };
  });
  return {
    set(positions) {
      drums.forEach((d, i) => {
        const p = positions[i];
        if (Math.abs(p - d.pos) < MIN_STEP) return;
        d.pos = p;
        d.g.setAttribute("transform", `translate(0 ${r3(-p * pitch)})`);
      });
    },
  };
}
