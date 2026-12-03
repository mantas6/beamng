// @ts-check
import { connectStream } from "../stream.js";
import { faceLight } from "./bake.js";
import { autoHide, shortcutAllowed } from "./controls.js";
import { createCounter } from "./counters.js";
import { createDefs, renderDial, renderVariant } from "./dial.js";
import { createIconDefs } from "./icons.js";
import { createBulbs, createLampDefs, createLampPanel } from "./lamp-panel.js";
import { ILLUMINATION_FADE, LAMP_IDS, bulbStep, illuminationWanted, initialLampMemory, resolveLamps } from "./lamps.js";
import { DIALS, SLOTS, STAGE } from "./layout.js";
import { createGaugeMotion, createNeedleMotion } from "./motion.js";
import { gaugeInputs, needleInputs } from "./needle-physics.js";
import { createDistanceTracker, drumPositions } from "./odometer.js";
import { DAY, NIGHT, applyPalette, mixPalette } from "./palette.js";
import { parseParams } from "./params.js";
import { fullscreen, keepScreenAwake } from "./screen.js";
import { scriptFrame } from "./script.js";
import { createSettingsDialog } from "./settings-dialog.js";
import { connectionMessage, createStatusDelay, createStripText } from "./status-line.js";
import { svgEl } from "./svg.js";
import { SMALL_GAUGES, VARIANTS, chooseVariant, createVariantSelector } from "./variants.js";

/** A variant that was just hidden keeps being painted while it fades out (CSS: 0.4 s). */
const FADE_MS = 450;
/** localStorage keys, km. */
const STORE_TOTAL = "gaugeWeb.odometer";
const STORE_TRIP = "gaugeWeb.trip";
const SAVE_EVERY_MS = 2000;

const params = parseParams(location.search);
const svg = /** @type {SVGSVGElement} */ (/** @type {unknown} */ (document.getElementById("stage")));
svg.setAttribute("viewBox", `0 0 ${STAGE.width} ${STAGE.height}`);
applyPalette(document.documentElement, DAY);

const defs = svgEl("defs", {}, svg);
createDefs(defs);
const light = faceLight();
createIconDefs(defs);
createLampDefs(defs);
svgEl("rect", { class: "panel", width: STAGE.width, height: STAGE.height }, svg);
const dialLayer = svgEl("g", { class: "dials" }, svg);
/** Layer for the small gauges and lamps in the reserved slots. */
const slotLayer = svgEl("g", { class: "slots" }, svg);

const views = {
  "6k": renderVariant(dialLayer, defs, VARIANTS["6k"], DIALS, light),
  "8k": renderVariant(dialLayer, defs, VARIANTS["8k"], DIALS, light),
};
const allViews = Object.values(views);
const counters = allViews.map((v) => ({
  name: v.name,
  total: createCounter(v.speedo.windows.odometer),
  trip: createCounter(v.speedo.windows.trip),
}));

/** Small gauges: the slot is the outer edge of the rim, which sits 6 units outside the face. */
const faceIn = (/** @type {{ cx: number, cy: number, r: number }} */ slot) => ({ cx: slot.cx, cy: slot.cy, r: slot.r - 7 });
const gauges = {
  fuel: renderDial(slotLayer, defs, SMALL_GAUGES.fuel, faceIn(SLOTS.fuel), "fuel", light),
  temp: renderDial(slotLayer, defs, SMALL_GAUGES.temp, faceIn(SLOTS.temp), "temp", light),
};
const panel = createLampPanel(slotLayer, SLOTS);
/** Every lamp, ECONOMY (on the 8k tachometer face) included, fades like a bulb. */
const bulbs = createBulbs(Object.fromEntries(LAMP_IDS.map((id) => [
  id,
  id === "economy" ? (/** @type {number} */ level) => allViews.forEach((v) => v.tach.setLamp("economy", level)) : (/** @type {number} */ level) => panel.set(id, level),
])));

/** Brightness of the back-lighting for the baked glow layers; they are not painted at all while dark. @param {number} level */
function setIllum(level) {
  svg.style.setProperty("--illum", String(Math.round(level * 1000) / 1000));
  svg.classList.toggle("lit", level > 0);
  svg.classList.toggle("dark", level < 1);
}

/** Dash illumination: blends the DAY and NIGHT palettes over a short incandescent fade; idle once settled. */
const illumination = {
  level: 0,
  on: false,
  /** @type {number|null} */
  last: null,
  /** @param {number} now ms */
  render(now) {
    const dt = this.last === null ? 0 : now - this.last;
    this.last = now;
    const target = this.on ? 1 : 0;
    if (this.level === target) return;
    this.level = bulbStep(this.level, this.on, dt, ILLUMINATION_FADE);
    applyPalette(document.documentElement, mixPalette(DAY, NIGHT, this.level));
    setIllum(this.level);
  },
  /** @param {boolean} on */
  snap(on) {
    this.on = on;
    this.level = on ? 1 : 0;
    applyPalette(document.documentElement, on ? NIGHT : DAY);
    setIllum(this.level);
  },
};

setIllum(0);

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
  panel.setVariant(name);
}
/** Whether a variant is visible (active or still fading out) at `now`. */
const painted = (/** @type {string} */ name, /** @type {number} */ now) => name === shown || now - (hiddenAt[name] ?? -Infinity) < FADE_MS;

if (params.slots) drawSlotOutlines();

/** Night glow of every face and needle, baked once in the lit colours; until it is ready the dash is lit without it. */
const glowColours = { mark: NIGHT.mark, red: NIGHT.red, needle: NIGHT.needle, font: NIGHT.font };
const bakeStart = performance.now();
const glowReady = Promise.all([...allViews.flatMap((v) => [v.tach, v.speedo]), gauges.fuel, gauges.temp].map((d) => d.bakeGlow(glowColours)))
  .then(() => performance.now() - bakeStart, (e) => console.warn("night glow unavailable:", e));

// Handle for later steps and for poking at the page from the console.
/** @type {Record<string, unknown>} */
const handle = { views, gauges, panel, bulbs, illumination, show, slotLayer, svg, params, glowReady };
Object.assign(window, { gaugeWeb: handle });

/** Single-letter shortcuts; more are added in live mode. @type {Record<string, () => void>} */
const shortcuts = { d: () => (location.href = "debug.html") };
addEventListener("keydown", (e) => {
  const action = shortcuts[e.key.toLowerCase()];
  if (!action || !shortcutAllowed(e)) return;
  e.preventDefault();
  action();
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
  const frame = {
    source: params.rest ? null : "static",
    ignition: params.ignition,
    rpm: params.rpm,
    speed: params.speed,
    fuel: params.fuel ?? NaN,
    waterTemp: params.temp ?? NaN,
  };
  const needles = needleInputs(frame);
  for (const v of allViews) {
    if (needles.rpm === null) v.tach.needle.rest();
    else v.tach.needle.setValue(needles.rpm);
    if (needles.speed === null) v.speedo.needle.rest();
    else v.speedo.needle.setValue(needles.speed);
  }
  const small = gaugeInputs(frame);
  for (const kind of /** @type {const} */ (["fuel", "temp"])) {
    const value = small[kind];
    if (value === null) gauges[kind].needle.rest();
    else gauges[kind].needle.setValue(value);
  }
  bulbs.snap(Object.fromEntries(params.lamps.map((id) => [id, true])));
  illumination.snap(params.night);
  for (const c of counters) {
    c.total.set(drumPositions(params.odometer, 6, 1));
    c.trip.set(drumPositions(params.trip, 4, 0.1));
  }
}

function runLive() {
  const selector = createVariantSelector(params.variant);
  show(selector.current);
  const motion = createNeedleMotion(allViews);
  const gaugeMotion = createGaugeMotion(gauges);
  let lampMemory = initialLampMemory();
  /** @type {string} */
  let illuminationSetting = "auto";
  /** @type {any} */
  let lastFrame = null;
  // The scripted sequence must not touch the stored distances.
  const persist = !params.script;
  const tracker = createDistanceTracker(persist ? { total: store.get(STORE_TOTAL), trip: store.get(STORE_TRIP) } : {});
  Object.assign(handle, { motion, gaugeMotion, tracker });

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
  shortcuts.t = resetTrip;

  /** @type {import("../stream.js").StreamState|null} */
  let streamState = null;
  const dialog = setupControls(resetTrip, () => streamState);

  // Dim status texts in the bottom edge strips, under the dial hubs; live data only.
  const statusLayer = svgEl("g", { class: "status" }, svg);
  const statusLine = params.script ? null : createStripText(statusLayer, SLOTS.strips.bottomLeft, "middle", "status-line");
  const demoTag = params.script ? null : createStripText(statusLayer, SLOTS.strips.bottomRight, "middle", "demo-tag");
  const statusDelay = createStatusDelay();

  /** @param {any} f */
  function onFrame(f) {
    const now = performance.now();
    motion.setFrame(f, now);
    gaugeMotion.setFrame(f, now);
    tracker.update(f, now);
    if (f) show(selector.update(f));
    const resolved = resolveLamps(f, shown ?? "8k", now, lampMemory);
    lampMemory = resolved.memory;
    bulbs.setStates(resolved.lamps);
    lastFrame = f;
    illumination.on = illuminationWanted(illuminationSetting, f);
    demoTag?.set(f?.source === "demo" ? "DEMO" : null);
  }

  if (params.script) {
    const t0 = performance.now();
    setInterval(() => onFrame(scriptFrame((performance.now() - t0) / 1000)), 1000 / 60);
  } else {
    connectStream({
      onFrame,
      onSettings(s) {
        dialog.applySettings(s);
        const display = /** @type {any} */ (s)?.display;
        if (display?.variant) show(selector.setSetting(display.variant));
        if (display?.illumination) {
          illuminationSetting = display.illumination;
          illumination.on = illuminationWanted(illuminationSetting, lastFrame);
        }
      },
      onState(state) {
        streamState = state;
        if (state !== "open") onFrame(null);
        dialog.renderStatus();
      },
    });
  }

  /** @param {number} now */
  function tick(now) {
    const isPainted = (/** @type {string} */ name) => painted(name, now);
    motion.render(now, isPainted);
    gaugeMotion.render(now);
    bulbs.render(now);
    illumination.render(now);
    statusLine?.set(statusDelay.update(connectionMessage(streamState, lastFrame), now));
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

/**
 * Gear and fullscreen buttons (auto-hiding), the settings dialog, their keys,
 * double-click for fullscreen and the screen wake lock.
 * @param {() => void} resetTrip
 * @param {() => string|null} streamState
 */
function setupControls(resetTrip, streamState) {
  const controls = /** @type {HTMLElement} */ (document.getElementById("controls"));
  const gear = /** @type {HTMLButtonElement} */ (document.getElementById("settings-button"));
  const fsButton = /** @type {HTMLButtonElement} */ (document.getElementById("fullscreen-button"));
  const dialog = createSettingsDialog({
    dialog: /** @type {HTMLDialogElement} */ (document.getElementById("settings")),
    opener: gear,
    streamState,
    resetTrip,
    fullscreen,
    wakeLock: keepScreenAwake(),
  });
  controls.hidden = false;
  autoHide(controls, { paused: () => dialog.isOpen });
  gear.addEventListener("click", () => dialog.open());
  shortcuts.s = () => dialog.open();
  if (fullscreen.supported) {
    shortcuts.f = () => fullscreen.toggle();
    fsButton.addEventListener("click", () => fullscreen.toggle());
    fullscreen.onChange(() => {
      const on = fullscreen.active();
      fsButton.classList.toggle("on", on);
      fsButton.setAttribute("aria-label", on ? "Leave fullscreen" : "Enter fullscreen");
    });
    // The trip counter keeps its own click (a double-click there resets the trip twice, harmlessly).
    svg.addEventListener("dblclick", (e) => {
      if (allViews.some((v) => v.speedo.windows.trip.element.contains(/** @type {Node} */ (e.target)))) return;
      fullscreen.toggle();
    });
  } else {
    fsButton.hidden = true;
  }
  return dialog;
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
  Object.values(SLOTS.lamps).flat().forEach(circle);
  Object.values(SLOTS.strips).forEach(rect);
}
