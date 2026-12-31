// @ts-check
import { connectStream } from "../stream.js";
import { autoHide, shortcutAllowed } from "./controls.js";
import { LAMP_IDS, bulbCheckRunning, illuminationWanted, initialLampMemory, lightBulbCheck, resolveLamps } from "./lamps.js";
import { createDistanceTracker } from "./odometer.js";
import { parseParams } from "./params.js";
import { fullscreen, keepScreenAwake } from "./screen.js";
import { scriptFrame } from "./script.js";
import { createSettingsDialog } from "./settings-dialog.js";
import { STAGE } from "./stage.js";
import { connectionMessage, createStatusDelay, createStripText } from "./status-line.js";
import { createStyleSwitcher, fadeStyle, mountStyle, unmountStyle } from "./style-host.js";
import { DEV_STYLE_ID, STYLES } from "./styles/list.js";
import { getStyle, registerStyle } from "./styles/registry.js";
import { svgEl } from "./svg.js";
import { chooseVariant, createVariantSelector } from "./variants.js";

/** @typedef {import("./style-host.js").MountedStyle} MountedStyle */

/** localStorage keys, km. */
const STORE_TOTAL = "gaugeWeb.odometer";
const STORE_TRIP = "gaugeWeb.trip";
const SAVE_EVERY_MS = 2000;

const params = parseParams(location.search);
if (params.devstyle) registerStyle((await import("./styles/dev/index.js")).default);

const svg = /** @type {SVGSVGElement} */ (/** @type {unknown} */ (document.getElementById("stage")));
svg.setAttribute("viewBox", `0 0 ${STAGE.width} ${STAGE.height}`);
/** The mounted style's root group lives in here, under the core's overlays. */
const styleHost = svgEl("g", { class: "style-host" }, svg);

/** @type {(() => void)|null} */
let resetTrip = null;
/** Live mode brings a newly mounted style up to date. @type {(m: MountedStyle) => void} */
let onMounted = () => {};

const switcher = createStyleSwitcher({
  build(id, fadeIn) {
    const m = mountStyle(getStyle(id), styleHost, { resetTrip, fadeIn, varsOn: document.documentElement });
    if (params.slots) drawSlotOutlines(m.root, m.style.layout.outlines);
    onMounted(m);
    if (fadeIn) fadeStyle(m, true);
    return m;
  },
  destroy: unmountStyle,
  fade: fadeStyle,
  later: (fn, ms) => setTimeout(fn, ms),
  cancel: (handle) => clearTimeout(/** @type {number} */ (handle)),
});
const style = () => /** @type {MountedStyle} */ (switcher.mounted).instance;
/** Switch to a style by id (unknown ids give the default). @param {string} id */
const setStyle = (id) => switcher.request(getStyle(id).id);

// Handle for poking at the page from the console and for page tests.
/** @type {Record<string, unknown>} */
const handle = {
  params,
  svg,
  setStyle,
  get style() {
    return switcher.mounted?.instance;
  },
  get styleId() {
    return switcher.id;
  },
  get glowReady() {
    return switcher.mounted?.instance.ready;
  },
};
Object.assign(window, { gaugeWeb: handle });

/** Single-letter shortcuts; more are added in live mode. @type {Record<string, () => void>} */
const shortcuts = { d: () => (location.href = "debug.html"), m: () => (location.href = "map.html") };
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
  switcher.start(getStyle(params.style).id);
  style().showVariant(chooseVariant(params.variant, params.maxRpm, params.fuelType));
  const frame = {
    source: params.rest ? null : "static",
    ignition: params.ignition,
    rpm: params.rpm,
    speed: params.speed,
    fuel: params.fuel ?? NaN,
    waterTemp: params.temp ?? NaN,
  };
  const lamps = Object.fromEntries(LAMP_IDS.map((id) => [id, params.lamps.includes(id)]));
  // Static mode never runs the bulb check by itself; `bulbCheck=1` shows it as it looks while it runs.
  if (params.bulbCheck) lightBulbCheck(lamps, switcher.mounted?.style.lampRules);
  style().snap(frame, { lamps, night: params.night }, createDistanceTracker({ total: params.odometer, trip: params.trip }));
}

function runLive() {
  const selector = createVariantSelector(params.variant);
  let lampMemory = initialLampMemory();
  /** @type {Record<string, boolean>} */
  let lamps = {};
  /** @type {string} */
  let illuminationSetting = "auto";
  let night = false;
  /** @type {string|null} */
  let styleSetting = null;
  /** @type {any} */
  let lastFrame = null;
  let haveFrame = false;
  /** @type {string|null} */
  let demoText = null;
  // The scripted sequence must not touch the stored distances.
  const persist = !params.script;
  const tracker = createDistanceTracker(persist ? { total: store.get(STORE_TOTAL), trip: store.get(STORE_TRIP) } : {});
  Object.assign(handle, { tracker });

  const save = () => {
    if (!persist || !tracker.takeChanged()) return;
    store.set(STORE_TOTAL, tracker.total);
    store.set(STORE_TRIP, tracker.trip);
  };
  setInterval(save, SAVE_EVERY_MS);
  addEventListener("pagehide", save);
  addEventListener("visibilitychange", save);

  resetTrip = () => {
    tracker.resetTrip(performance.now());
    save();
  };
  shortcuts.t = resetTrip;
  if (params.devstyle) {
    // Toggle the test style and the configured one.
    shortcuts.y = () => setStyle(switcher.target === DEV_STYLE_ID ? styleSetting ?? params.style : DEV_STYLE_ID);
  }

  /** @type {import("../stream.js").StreamState|null} */
  let streamState = null;
  const dialog = setupControls(resetTrip, () => streamState);

  // Dim status texts in edge strips the style leaves free; live data only.
  const statusLayer = svgEl("g", { class: "status" }, svg);
  /** @type {ReturnType<typeof createStripText>|null} */
  let statusLine = null;
  /** @type {ReturnType<typeof createStripText>|null} */
  let demoTag = null;
  const statusDelay = createStatusDelay();

  onMounted = ({ style: def, instance }) => {
    if (!params.script) {
      statusLayer.replaceChildren();
      statusLine = createStripText(statusLayer, def.layout.statusStrip, "middle", "status-line");
      demoTag = createStripText(statusLayer, def.layout.demoStrip, "middle", "demo-tag");
      demoTag.set(demoText);
    }
    instance.showVariant(selector.current);
    if (haveFrame) instance.setFrame(lastFrame, performance.now());
    instance.setLamps(lamps);
    instance.setNight(night);
  };
  switcher.start(getStyle(params.style).id);

  /** @param {any} f @param {number} now */
  function updateLamps(f, now) {
    const resolved = resolveLamps(f, now, lampMemory, switcher.mounted?.style.lampRules);
    lampMemory = resolved.memory;
    lamps = resolved.lamps;
    style().setLamps(lamps);
  }

  /** @param {any} f */
  function onFrame(f) {
    const now = performance.now();
    const view = style();
    view.setFrame(f, now);
    tracker.update(f, now);
    if (f) view.showVariant(selector.update(f));
    updateLamps(f, now);
    lastFrame = f;
    haveFrame = true;
    night = illuminationWanted(illuminationSetting, f);
    view.setNight(night);
    demoText = f?.source === "demo" ? "DEMO" : null;
    demoTag?.set(demoText);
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
        // Only a change of the setting switches, so the ?devstyle=1 toggle survives unrelated changes.
        if (display?.style && display.style !== styleSetting) {
          styleSetting = display.style;
          setStyle(display.style);
        }
        if (display?.variant) style().showVariant(selector.setSetting(display.variant));
        if (display?.illumination) {
          illuminationSetting = display.illumination;
          night = illuminationWanted(illuminationSetting, lastFrame);
          style().setNight(night);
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
    // A running bulb check ends on time even when frames come slowly or stall; the same frame again changes nothing else.
    if (haveFrame && bulbCheckRunning(lampMemory)) updateLamps(lastFrame, now);
    style().render(now, tracker);
    statusLine?.set(statusDelay.update(connectionMessage(streamState, lastFrame), now));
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
    styles: STYLES,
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
    // Parts with a click of their own (the trip counter) keep it; a double-click there would reset the trip twice, harmlessly.
    svg.addEventListener("dblclick", (e) => {
      if (/** @type {Element} */ (e.target).closest?.("[data-own-click]")) return;
      fullscreen.toggle();
    });
  } else {
    fsButton.hidden = true;
  }
  return dialog;
}

/**
 * Debug overlay (`?slots=1`): outlines of the style's reserved layout slots.
 * @param {Element} parent
 * @param {import("./styles/contract.js").StyleLayout["outlines"]} outlines
 */
function drawSlotOutlines(parent, { circles, rects }) {
  const g = svgEl("g", { class: "slot-outlines" }, parent);
  for (const c of circles) svgEl("circle", { cx: c.cx, cy: c.cy, r: c.r }, g);
  for (const r of rects) svgEl("rect", { x: r.x, y: r.y, width: r.w, height: r.h }, g);
}
