// @ts-check
import { connectStream } from "../stream.js";
import { createDefs, renderVariant } from "./dial.js";
import { DIALS, SLOTS, STAGE } from "./layout.js";
import { DAY, applyPalette } from "./palette.js";
import { parseParams } from "./params.js";
import { svgEl } from "./svg.js";
import { VARIANTS, chooseVariant, createVariantSelector } from "./variants.js";

/** Time constant of the temporary needle smoothing (replaced by a spring model later). */
const SMOOTH_MS = 60;

const params = parseParams(location.search);
const svg = /** @type {SVGSVGElement} */ (/** @type {unknown} */ (document.getElementById("stage")));
svg.setAttribute("viewBox", `0 0 ${STAGE.width} ${STAGE.height}`);
applyPalette(svg, DAY);

const defs = svgEl("defs", {}, svg);
createDefs(defs);
svgEl("rect", { class: "panel", width: STAGE.width, height: STAGE.height }, svg);
const dialLayer = svgEl("g", { class: "dials" }, svg);
/** Layer for the small gauges and lamps in the reserved slots. */
const slotLayer = svgEl("g", { class: "slots" }, svg);

const views = {
  "6k": renderVariant(dialLayer, defs, VARIANTS["6k"], DIALS),
  "8k": renderVariant(dialLayer, defs, VARIANTS["8k"], DIALS),
};
const allViews = Object.values(views);

/** @type {"6k"|"8k"|null} */
let shown = null;
/** Cross-fade to a variant (CSS transition on `.variant.active`). @param {"6k"|"8k"} name */
function show(name) {
  if (name === shown) return;
  shown = name;
  for (const v of allViews) v.group.classList.toggle("active", v.name === name);
}

if (params.slots) drawSlotOutlines();

// Handle for later steps and for poking at the page from the console.
Object.assign(window, { gaugeWeb: { views, show, slotLayer, svg, params } });

addEventListener("keydown", (e) => {
  if (e.key === "d" && !e.ctrlKey && !e.metaKey && !e.altKey) location.href = "debug.html";
});

if (params.static) runStatic();
else runLive();

function runStatic() {
  svg.classList.add("instant");
  show(chooseVariant(params.variant, params.maxRpm, params.fuelType));
  for (const v of allViews) {
    if (params.rest) {
      v.tach.needle.rest();
      v.speedo.needle.rest();
    } else {
      v.tach.needle.setValue(params.rpm);
      v.speedo.needle.setValue(params.speed);
    }
    v.tach.setLamp("economy", params.economy);
  }
}

function runLive() {
  const selector = createVariantSelector("auto");
  show(selector.current);

  /** @type {{ source: string|null, rpm: number, speed: number, maxRpm: number|null, fuelType: string|null } | null} */
  let frame = null;
  const drives = allViews.flatMap((v) => [
    { needle: v.tach.needle, value: () => frame?.rpm ?? NaN, angle: v.tach.needle.restAngle },
    { needle: v.speedo.needle, value: () => frame?.speed ?? NaN, angle: v.speedo.needle.restAngle },
  ]);

  connectStream({
    onFrame(f) {
      frame = /** @type {any} */ (f);
      show(selector.update(/** @type {any} */ (f)));
    },
    onSettings(s) {
      const variant = /** @type {any} */ (s)?.display?.variant;
      if (variant) show(selector.setSetting(variant));
    },
    onState(state) {
      if (state !== "open") frame = null;
    },
  });

  let last = performance.now();
  /** @param {number} now */
  function tick(now) {
    const k = 1 - Math.exp(-Math.min(100, now - last) / SMOOTH_MS);
    last = now;
    const live = frame !== null && frame.source !== null;
    for (const d of drives) {
      const target = live ? d.needle.angleFor(d.value()) : d.needle.restAngle;
      d.angle += (target - d.angle) * k;
      d.needle.setAngle(d.angle);
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

/** Debug overlay (`?slots=1`): outlines of the reserved layout slots. */
function drawSlotOutlines() {
  const g = svgEl("g", { class: "slot-outlines" }, svg);
  const circle = (/** @type {{ cx: number, cy: number, r: number }} */ c) => svgEl("circle", { cx: c.cx, cy: c.cy, r: c.r }, g);
  const rect = (/** @type {{ x: number, y: number, w: number, h: number }} */ r) =>
    svgEl("rect", { x: r.x, y: r.y, width: r.w, height: r.h }, g);
  circle(DIALS.tach);
  circle(DIALS.speedo);
  circle(SLOTS.temp);
  circle(SLOTS.fuel);
  Object.values(SLOTS.signals).forEach(circle);
  Object.values(SLOTS.lamps).forEach(rect);
  Object.values(SLOTS.strips).forEach(rect);
}
