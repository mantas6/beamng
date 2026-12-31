// @ts-check
import { connectStream } from "../stream.js";
import { autoHide, shortcutAllowed } from "../dash/controls.js";
import { fullscreen, keepScreenAwake } from "../dash/screen.js";
import { createStatusDelay } from "../dash/status-line.js";
import { distanceBetween } from "./geo.js";
import { createMapView } from "./map-view.js";
import { loadMapLibre } from "./maplibre.js";
import { createCarMotion } from "./motion.js";
import { createPanels } from "./panels.js";
import { markedPlaces } from "./places.js";
import { createPrefs } from "./prefs.js";
import { createProgress, doneByGame, measureLine } from "./route-line.js";
import { navMessage } from "./status.js";

/**
 * The map page: a street map that follows the car, with the route, the next
 * turn and the trip. Display only, nothing is sent to the game.
 *
 * @typedef {import("./map-view.js").MapView} MapView
 * @typedef {"loading"|"offline"|"unsupported"} NoMap
 */

/** The part of the route ahead is drawn anew when the car has moved this far, m. */
const REDRAW_M = 2;
const LOAD_RETRY_MS = 10_000;

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));

const prefs = createPrefs();
const motion = createCarMotion();
const panels = createPanels();
const status = createStatusDelay();

/** @type {MapView|null} */
let view = null;
/** Why there is no map at all. @type {NoMap|null} */
let noMap = "loading";

/** @type {import("../stream.js").StreamState|null} */
let streamState = null;
/** The last event, and the last one while the game was sending. @type {any} */
let nav = null;
/** @type {any} */
let lastLive = null;
/** @type {any} */
let route = null;
/** @type {import("./route-line.js").RouteLine|null} */
let line = null;
/** @type {ReturnType<typeof createProgress>|null} */
let progress = null;
/** Where the car was when the part ahead was drawn. @type {import("./geo.js").LatLon|null} */
let drawnAt = null;
let placesShown = "";

// Handle for poking at the page from the console and for page tests.
Object.assign(window, {
  gaugeWebMap: {
    get view() {
      return view;
    },
    get nav() {
      return nav;
    },
    get route() {
      return route;
    },
    get place() {
      return progress?.last ?? null;
    },
  },
});

// Data -------------------------------------------------------------------------

/** What the panels and markers show: when the game falls silent the last trip stays, dimmed, for as long as the server keeps the route. */
function shownNav() {
  if (nav?.live) return nav;
  return route ? lastLive : null;
}

const isLive = () => streamState === "open" && nav?.live === true;

function showTrip() {
  const shown = shownNav();
  const gps = shown?.gps ?? null;
  const dimmed = !isLive();
  // Before a new route has arrived its position in the old one means nothing.
  const current = route && shown?.routeId === route.id ? route : null;
  panels.show({ gps, route: current, speed: shown?.speed ?? 0, dimmed });
  if (!view) return;
  view.setDimmed(dimmed);
  const places = markedPlaces(current, gps, current && gps ? doneByGame(current, gps) : null);
  const key = JSON.stringify(places);
  if (key !== placesShown) view.setPlaces(places);
  placesShown = key;
}

connectStream({
  url: "/events/nav",
  onNav(/** @type {any} */ event) {
    nav = event;
    if (nav.live) lastLive = nav;
    motion.push(nav, performance.now());
    showTrip();
  },
  onRoute(/** @type {any} */ next) {
    // Sent again after every reconnect: keep the place on a route already known.
    if (next && route && next.id === route.id && next.points.length === route.points.length) return;
    route = next;
    line = route ? measureLine(route.points) : null;
    progress = line && createProgress(line);
    drawnAt = null;
    view?.setRoute(line);
    showTrip();
  },
  onState(state) {
    streamState = state;
    if (state !== "open") motion.push({ lat: null, lon: null, heading: null, speed: 0, t: 0 }, performance.now());
    showTrip();
  },
});

/** Move the start of the part ahead along with the car. @param {import("./geo.js").LatLon} car */
function followRoute(car) {
  if (!view || !line || !progress || (drawnAt && distanceBetween(drawnAt, car) < REDRAW_M)) return;
  drawnAt = car;
  const gps = shownNav()?.gps;
  const done = gps && doneByGame(route, gps);
  // The game measures the route a little differently than the straight pieces between its points add up to.
  const hint = typeof done === "number" && route.dist > 0 ? (done / route.dist) * line.length : null;
  const place = progress.update(car, hint);
  if (place) view.setPlace(place);
}

// Map --------------------------------------------------------------------------

const deviceDark = matchMedia("(prefers-color-scheme: dark)");
const deviceTheme = () => /** @type {import("./prefs.js").Theme} */ (deviceDark.matches ? "dark" : "light");
let theme = prefs.theme ?? deviceTheme();
let orientation = prefs.orientation;

async function startMap(attempt = 0) {
  if (!document.createElement("canvas").getContext("webgl2")) {
    noMap = "unsupported";
    return;
  }
  try {
    const lib = await loadMapLibre(attempt);
    view = createMapView({
      lib,
      container: $("map"),
      theme,
      orientation,
      zoom: prefs.zoom,
      onZoom: (zoom) => (prefs.zoom = zoom),
      onFollowing: () => controls.wake(),
    });
  } catch (err) {
    console.warn(err);
    noMap = "offline";
    setTimeout(() => startMap(attempt + 1), LOAD_RETRY_MS);
    return;
  }
  noMap = null;
  view.setRoute(line);
  drawnAt = null;
  measureInsets();
  showTrip();
}

/** Tell the map (and the CSS) which edges the panels cover. */
function measureInsets() {
  const portrait = matchMedia("(orientation: portrait)").matches;
  const boxes = [$("turn"), $("trip")].map((el) => (el.hidden ? null : el.getBoundingClientRect()));
  const [turn, trip] = boxes;
  const insets = portrait
    ? { left: 0, top: turn ? turn.bottom : 0, bottom: trip ? innerHeight - trip.top : 0 }
    : { left: Math.max(0, ...boxes.map((b) => (b ? b.right : 0))), top: 0, bottom: 0 };
  for (const [side, px] of Object.entries(insets)) document.documentElement.style.setProperty(`--covered-${side}`, `${Math.round(px)}px`);
  view?.setInsets(insets);
}
const resized = new ResizeObserver(measureInsets);
for (const id of ["turn", "trip"]) resized.observe($(id));
addEventListener("resize", measureInsets);

/** @type {Record<NoMap, string>} */
const NO_MAP_TEXT = {
  loading: "",
  offline: "The map needs internet access",
  unsupported: "This browser cannot draw the map (it needs WebGL 2)",
};

let lastFrame = performance.now();
/** @param {number} now */
function render(now) {
  const dt = Math.min(250, Math.max(0, now - lastFrame));
  lastFrame = now;
  const car = motion.at(performance.now());
  if (car) followRoute(car);
  view?.render(car, motion.jumps, dt);

  const problem = noMap ? NO_MAP_TEXT[noMap] : view?.offline ? NO_MAP_TEXT.offline : "";
  setText($("no-map"), problem);
  const message = status.update(navMessage(streamState, nav), now);
  setText($("status"), message ?? (nav?.source === "demo" ? "Demo" : ""));
  $("status").classList.toggle("quiet", message === null);
  $("recenter").hidden = !view || view.following || !car;
  $("compass").style.transform = `rotate(${-(view?.bearing ?? 0)}deg)`;
  requestAnimationFrame(render);
}

/** @param {HTMLElement} el @param {string} text  empty hides it */
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
  if (el.hidden !== (text === "")) el.hidden = text === "";
}

// Controls ---------------------------------------------------------------------

function applyTheme() {
  document.documentElement.dataset.theme = theme;
  $("theme-color").content = theme === "dark" ? "#15191e" : "#f8f4f0";
  const label = theme === "dark" ? "Switch to light" : "Switch to dark";
  $("theme-button").setAttribute("aria-label", label);
  $("theme-button").title = `${label} (L)`;
  view?.setTheme(theme);
}

function toggleTheme() {
  theme = theme === "dark" ? "light" : "dark";
  // Back at the device's own choice the page follows it again.
  prefs.theme = theme === deviceTheme() ? null : theme;
  applyTheme();
}
deviceDark.addEventListener("change", () => {
  theme = prefs.theme ?? deviceTheme();
  applyTheme();
});

function applyOrientation() {
  const label = orientation === "heading" ? "Switch to north up" : "Switch to heading up";
  $("orientation-button").classList.toggle("north-up", orientation === "north");
  $("orientation-button").setAttribute("aria-label", label);
  $("orientation-button").title = `${label} (N)`;
  view?.setOrientation(orientation);
}

function toggleOrientation() {
  orientation = orientation === "heading" ? "north" : "heading";
  prefs.orientation = orientation;
  applyOrientation();
}

const controls = autoHide($("controls"));
/** @type {Record<string, () => void>} */
const shortcuts = {
  g: () => (location.href = "./"),
  n: toggleOrientation,
  l: toggleTheme,
  c: () => view?.recenter(),
  "+": () => view?.zoomBy(1),
  "=": () => view?.zoomBy(1),
  "-": () => view?.zoomBy(-1),
};
addEventListener("keydown", (e) => {
  const action = shortcuts[e.key.toLowerCase()];
  if (!action || !shortcutAllowed(e)) return;
  e.preventDefault();
  action();
});

$("recenter").addEventListener("click", shortcuts.c);
$("orientation-button").addEventListener("click", toggleOrientation);
$("zoom-in").addEventListener("click", shortcuts["+"]);
$("zoom-out").addEventListener("click", shortcuts["-"]);
$("theme-button").addEventListener("click", toggleTheme);
if (fullscreen.supported) {
  const button = $("fullscreen-button");
  shortcuts.f = () => fullscreen.toggle();
  button.addEventListener("click", shortcuts.f);
  fullscreen.onChange(() => {
    const on = fullscreen.active();
    button.classList.toggle("on", on);
    button.setAttribute("aria-label", on ? "Leave fullscreen" : "Enter fullscreen");
  });
} else {
  $("fullscreen-button").hidden = true;
}

keepScreenAwake();
applyTheme();
applyOrientation();
measureInsets();
startMap();
requestAnimationFrame(render);
