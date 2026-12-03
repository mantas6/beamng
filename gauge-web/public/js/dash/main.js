// @ts-check
import { connectStream } from "../stream.js";
import { createCounter } from "./counters.js";
import { createDefs, renderVariant } from "./dial.js";
import { DIALS, SLOTS, STAGE } from "./layout.js";
import { createNeedleMotion } from "./motion.js";
import { createDistanceTracker, drumPositions } from "./odometer.js";
import { DAY, applyPalette } from "./palette.js";
import { parseParams } from "./params.js";
import { scriptFrame } from "./script.js";
import { svgEl } from "./svg.js";
import { VARIANTS, chooseVariant, createVariantSelector } from "./variants.js";

/** A variant that was just hidden keeps being painted while it fades out (CSS: 0.4 s). */
const FADE_MS = 450;
/** localStorage keys, km. */
const STORE_TOTAL = "gaugeWeb.odometer";
const STORE_TRIP = "gaugeWeb.trip";
const SAVE_EVERY_MS = 2000;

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
const counters = allViews.map((v) => ({
  name: v.name,
  total: createCounter(v.speedo.windows.odometer),
  trip: createCounter(v.speedo.windows.trip),
}));

/** @type {"6k"|"8k"|null} */
let shown = null;
/** @type {Record<string, number>} */
const hiddenAt = {};
/** Cross-fade to a variant (CSS transition on `.variant.active`). @param {"6k"|"8k"} name */
function show(name) {
  if (name === shown) return;
  if (shown) hiddenAt[shown] = performance.now();
  shown = name;
  for (const v of allViews) v.group.classList.toggle("active", v.name === name);
}
/** Whether a variant is visible (active or still fading out) at `now`. */
const painted = (/** @type {string} */ name, /** @type {number} */ now) => name === shown || now - (hiddenAt[name] ?? -Infinity) < FADE_MS;

if (params.slots) drawSlotOutlines();

// Handle for later steps and for poking at the page from the console.
/** @type {Record<string, unknown>} */
const handle = { views, show, slotLayer, svg, params };
Object.assign(window, { gaugeWeb: handle });

addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "d") location.href = "debug.html";
});

/** localStorage may be missing or throw (private mode, blocked); work without it. */
const store = {
  /** @param {string} key */
  get(key) {
    try {
      const n = Number(localStorage.getItem(key));
      return Number.isFinite(n) && n >= 0 ? n : 0;
    } catch {
      return 0;
    }
  },
  /** @param {string} key @param {number} value */
  set(key, value) {
    try {
      localStorage.setItem(key, String(value));
    } catch {
      // not persisted
    }
  },
};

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
  for (const c of counters) {
    c.total.set(drumPositions(params.odometer, 6, 1));
    c.trip.set(drumPositions(params.trip, 4, 0.1));
  }
}

function runLive() {
  const selector = createVariantSelector(params.variant);
  show(selector.current);
  const motion = createNeedleMotion(allViews);
  // The scripted sequence must not touch the stored distances.
  const persist = !params.script;
  const tracker = createDistanceTracker(persist ? { total: store.get(STORE_TOTAL), trip: store.get(STORE_TRIP) } : {});
  Object.assign(handle, { motion, tracker });

  const save = () => {
    if (!persist || !tracker.takeChanged()) return;
    store.set(STORE_TOTAL, tracker.total);
    store.set(STORE_TRIP, tracker.trip);
  };
  setInterval(save, SAVE_EVERY_MS);
  addEventListener("pagehide", save);
  addEventListener("visibilitychange", save);

  const resetTrip = () => {
    tracker.resetTrip(performance.now());
    save();
  };
  for (const v of allViews) v.speedo.windows.trip.element.addEventListener("click", resetTrip);
  addEventListener("keydown", (e) => {
    if ((e.key === "t" || e.key === "T") && !e.ctrlKey && !e.metaKey && !e.altKey) resetTrip();
  });

  /** @param {any} f */
  function onFrame(f) {
    const now = performance.now();
    motion.setFrame(f, now);
    tracker.update(f, now);
    if (f) show(selector.update(f));
  }

  if (params.script) {
    const t0 = performance.now();
    setInterval(() => onFrame(scriptFrame((performance.now() - t0) / 1000)), 1000 / 60);
  } else {
    connectStream({
      onFrame,
      onSettings(s) {
        const variant = /** @type {any} */ (s)?.display?.variant;
        if (variant) show(selector.setSetting(variant));
      },
      onState(state) {
        if (state !== "open") onFrame(null);
      },
    });
  }

  /** @param {number} now */
  function tick(now) {
    const isPainted = (/** @type {string} */ name) => painted(name, now);
    motion.render(now, isPainted);
    const pos = tracker.positions(now);
    for (const c of counters) {
      if (!isPainted(c.name)) continue;
      c.total.set(pos.total);
      c.trip.set(pos.trip);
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
