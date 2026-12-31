// @ts-check
import { distanceBetween, turnBetween, wrapLon } from "./geo.js";
import { ROUTE_COLORS, STYLE_URLS, adjustStyle, firstLabelId } from "./map-styles.js";
import { easeAngle, easeValue } from "./motion.js";
import { ZOOM, clampZoom } from "./prefs.js";
import { coordinates, splitAhead } from "./route-line.js";

/**
 * The map: the camera that follows the car, the route and the markers.
 *
 * @typedef {import("./geo.js").LatLon} LatLon
 * @typedef {import("./motion.js").CarView} CarView
 * @typedef {import("./prefs.js").Theme} Theme
 * @typedef {import("./prefs.js").Orientation} Orientation
 * @typedef {import("./route-line.js").RouteLine} RouteLine
 * @typedef {import("./route-line.js").OnLine} OnLine
 * @typedef {{ left: number, top: number, bottom: number }} Insets  px of the page's edges covered by panels
 * @typedef {{ lon: number, lat: number, zoom: number, bearing: number, left: number, top: number, bottom: number }} Camera
 */

/** Without a touch for this long the map goes back to the car. */
export const RECENTER_AFTER_MS = 10_000;
/** The car's height in the free part of the screen: low when driving upwards, to see more of the road ahead. */
const CAR_AT = { heading: 0.72, north: 0.5 };
const BEARING_TAU_MS = 250;
const ZOOM_TAU_MS = 120;
const INSET_TAU_MS = 250;
const RECENTER_MS = 800;
/** A finger or mouse button held this long without dragging has stopped the map: catch up gently. */
const HOLD_MS = 250;
/** Try again for missing tiles this often. */
const RETRY_MS = 10_000;
/** Tiles must have been failing for this long before the map counts as offline. */
const OFFLINE_AFTER_MS = 3000;
const ZOOM_STEP = 0.75;
/** Wheel movement of one zoom level, px. */
const WHEEL_ZOOM_PX = 400;

const EMPTY = { type: "FeatureCollection", features: [] };

/** @param {[number, number][]} line @returns {object} GeoJSON */
const lineData = (line) =>
  line.length < 2 ? EMPTY : { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line } };

/**
 * @param {string} cls
 * @param {string} svg
 */
function markerElement(cls, svg) {
  const el = document.createElement("div");
  el.className = `marker ${cls}`;
  el.innerHTML = svg;
  return el;
}

const CAR_SVG = `<svg viewBox="0 0 48 48" aria-hidden="true">
  <path class="arrow" d="M24 5 40 41 24 33 8 41Z"/><circle class="dot" cx="24" cy="24" r="11"/></svg>`;
const PIN_SVG = `<svg viewBox="0 0 32 44" aria-hidden="true"><path class="pin" d="M16 42S3 27 3 16a13 13 0 0 1 26 0c0 11-13 26-13 26Z"/>`;
const DESTINATION_SVG = `${PIN_SVG}<path class="glyph" d="M11.5 24V8.5h11l-2.6 4.300 2.6 4.300h-9"/></svg>`;
const STOP_SVG = `${PIN_SVG}<circle class="glyph-dot" cx="16" cy="16" r="5"/></svg>`;

/**
 * @param {object} opts
 * @param {any} opts.lib                    the maplibre-gl module
 * @param {HTMLElement} opts.container
 * @param {Theme} opts.theme
 * @param {Orientation} opts.orientation
 * @param {number} opts.zoom
 * @param {(zoom: number) => void} opts.onZoom            the user chose a zoom level
 * @param {(following: boolean) => void} opts.onFollowing
 */
export function createMapView({ lib, container, theme, orientation, zoom, onZoom, onFollowing }) {
  const map = new lib.Map({
    container,
    center: [0, 25],
    zoom: 1.5,
    minZoom: 1,
    maxZoom: ZOOM.max + 0.99,
    maxPitch: 0,
    attributionControl: { compact: false },
    // Handled here: the page has keys of its own, and a map that follows the car zooms around the car.
    keyboard: false,
    doubleClickZoom: false,
    boxZoom: false,
    scrollZoom: false,
  });

  // Style, tiles and going without them ----------------------------------------

  let styleReady = false;
  /** The style is there, but the list of its tiles did not load. */
  let sourceFailed = false;
  /** When tiles (or the style) began to fail without anything arriving since. @type {number|null} */
  let failingSince = null;
  let nextRetry = 0;

  /** The style being fetched. @type {AbortController|null} */
  let loadingStyle = null;

  // Fetched here rather than by MapLibre, whose setStyle() with a transformation waits for ever for a style before it that failed to load.
  async function loadStyle() {
    styleReady = false;
    loadingStyle?.abort();
    const loading = new AbortController();
    loadingStyle = loading;
    const timeout = setTimeout(() => loading.abort(), RETRY_MS);
    try {
      const res = await fetch(STYLE_URLS[theme], { signal: loading.signal });
      if (!res.ok) throw new Error(`map style: HTTP ${res.status}`);
      const style = await res.json();
      if (loadingStyle === loading) map.setStyle(adjustStyle(style, theme), { diff: false });
    } catch {
      if (loadingStyle === loading) failed();
    } finally {
      clearTimeout(timeout);
    }
  }

  function failed() {
    if (failingSince !== null) return;
    failingSince = performance.now();
    nextRetry = failingSince + RETRY_MS;
  }

  function retry() {
    nextRetry = performance.now() + RETRY_MS;
    if (!styleReady || sourceFailed) return loadStyle();
    for (const [id, source] of Object.entries(map.getStyle().sources)) {
      if (/** @type {any} */ (source).type !== "geojson") map.refreshTiles(id);
    }
  }

  map.on("error", (/** @type {any} */ e) => {
    // Once there is a style, missing icons or glyphs still leave a map.
    if (styleReady && !e.tile && !e.sourceId) return;
    if (!e.tile) sourceFailed = true;
    failed();
  });
  map.on("sourcedata", (/** @type {any} */ e) => {
    if (e.tile?.state === "loaded" && e.source?.type !== "geojson") failingSince = null;
  });
  map.on("style.load", () => {
    styleReady = true;
    sourceFailed = false;
    addRouteLayers();
  });
  const onOnline = () => failingSince !== null && retry();
  addEventListener("online", onOnline);

  // Route ----------------------------------------------------------------------

  /** @type {RouteLine|null} */
  let line = null;
  /** @type {OnLine|null} */
  let place = null;
  /** The piece of the line `route-far` starts at. */
  let piece = -1;
  let routeDimmed = false;

  function addRouteLayers() {
    const colors = ROUTE_COLORS[theme];
    const before = firstLabelId(map.getStyle().layers);
    const width = (/** @type {number} */ extra) => [
      "interpolate", ["linear"], ["zoom"], 8, 3 + extra, 13, 5 + extra, 16, 10 + extra, 19, 22 + extra,
    ];
    const layout = { "line-cap": "round", "line-join": "round" };
    // Tolerance in px: the default leaves out bends that show when zoomed in further than the data goes.
    for (const id of ["route-all", "route-far", "route-near"]) map.addSource(id, { type: "geojson", data: EMPTY, tolerance: 0.1 });
    map.addLayer({
      id: "route-behind", type: "line", source: "route-all", layout,
      paint: { "line-color": colors.behind, "line-width": width(-1), "line-opacity": 0.45 },
    }, before);
    for (const [part, color, extra] of [["casing", colors.casing, 4], ["line", colors.ahead, 0]]) {
      for (const id of ["route-far", "route-near"]) {
        map.addLayer({
          id: `${id}-${part}`, type: "line", source: id, layout,
          paint: { "line-color": color, "line-width": width(Number(extra)) },
        }, before);
      }
    }
    drawRoute();
    applyRouteDimming();
  }

  function drawRoute() {
    if (!styleReady) return;
    map.getSource("route-all").setData(lineData(line ? coordinates(line.points) : []));
    piece = -1;
    drawAhead();
  }

  function drawAhead() {
    if (!styleReady) return;
    const ahead = line && splitAhead(line, place);
    map.getSource("route-near").setData(lineData(ahead ? ahead.near() : []));
    if (ahead && ahead.piece === piece) return;
    map.getSource("route-far").setData(lineData(ahead ? ahead.far() : []));
    piece = ahead ? ahead.piece : -1;
  }

  function applyRouteDimming() {
    if (!styleReady) return;
    for (const id of ["route-far-casing", "route-near-casing", "route-far-line", "route-near-line"]) {
      map.setPaintProperty(id, "line-opacity", routeDimmed ? 0.45 : 1);
    }
  }

  // Markers --------------------------------------------------------------------

  const carElement = markerElement("car", CAR_SVG);
  const carMarker = new lib.Marker({ element: carElement, rotationAlignment: "map", pitchAlignment: "map", subpixelPositioning: true });
  let carOnMap = false;
  /** @type {any[]} */
  let placeMarkers = [];

  /** @param {CarView} car */
  function showCar(car) {
    carMarker.setLngLat([car.lon, car.lat]);
    if (car.heading !== null) carMarker.setRotation(car.heading);
    carElement.classList.toggle("no-heading", car.heading === null);
    if (!carOnMap) carMarker.addTo(map);
    carOnMap = true;
  }

  // Camera ---------------------------------------------------------------------

  let following = true;
  let zoomWanted = clampZoom(zoom);
  /** @type {Insets} */
  let insets = { left: 0, top: 0, bottom: 0 };
  /** Where the camera is while following; null until the car was first seen. @type {Camera|null} */
  let camera = null;
  /** On the way back to the car. @type {{ from: Camera, since: number, ms: number }|null} */
  let returning = null;
  /** Fingers or buttons down on the map. @type {Set<number>} */
  const pointers = new Set();
  let heldSince = 0;
  let lastTouch = 0;
  let lastJumps = 0;
  /** The camera the map was last moved to, as text. */
  let drawn = "";

  const touched = () => (lastTouch = performance.now());

  /** @param {boolean} on */
  function setFollowing(on) {
    if (following === on) return;
    following = on;
    if (on) map.scrollZoom.disable();
    else map.scrollZoom.enable();
    onFollowing(on);
  }

  /** The camera as the map has it now. @returns {Camera} */
  function currentCamera() {
    const { lng, lat } = map.getCenter();
    const { left, top, bottom } = map.getPadding();
    return { lon: lng, lat, zoom: map.getZoom(), bearing: map.getBearing(), left, top, bottom };
  }

  /** @param {number} ms */
  function returnToCar(ms) {
    drawn = "";
    returning = { from: currentCamera(), since: performance.now(), ms };
  }

  function recenter() {
    pointers.clear();
    map.stop();
    setFollowing(true);
    if (camera) returnToCar(RECENTER_MS);
  }

  // Moving the map every frame would end a gesture before it gets going, so the
  // camera waits while the map is touched; the gesture then tells whether to stop following.
  const canvas = map.getCanvasContainer();
  canvas.addEventListener("pointerdown", (/** @type {PointerEvent} */ e) => {
    if (pointers.size === 0) heldSince = performance.now();
    pointers.add(e.pointerId);
    touched();
  });
  /** @param {PointerEvent} e */
  const release = (e) => {
    if (!pointers.delete(e.pointerId)) return;
    touched();
    if (pointers.size === 0 && following && camera && performance.now() - heldSince > HOLD_MS) returnToCar(RECENTER_MS / 2);
  };
  addEventListener("pointerup", release);
  addEventListener("pointercancel", release);
  // A mouse button let go outside the window is only noticed when the mouse comes back.
  addEventListener("pointermove", (e) => {
    if (e.buttons === 0) release(e);
  });
  for (const type of ["dragstart", "zoomstart", "rotatestart"]) {
    map.on(type, (/** @type {any} */ e) => {
      if (!e.originalEvent) return;
      touched();
      setFollowing(false);
    });
  }
  for (const type of ["move", "zoomend"]) {
    map.on(type, (/** @type {any} */ e) => {
      if (following || !e.originalEvent) return;
      touched();
      if (type === "zoomend") chooseZoom(map.getZoom());
    });
  }
  canvas.addEventListener("wheel", (/** @type {WheelEvent} */ e) => {
    e.preventDefault();
    if (!following) return;
    const px = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 800 : e.deltaY;
    chooseZoom(zoomWanted - px / WHEEL_ZOOM_PX);
  }, { passive: false });

  /** @param {number} next */
  function chooseZoom(next) {
    zoomWanted = clampZoom(next);
    onZoom(zoomWanted);
  }

  /** @param {CarView} car @param {number} dt @param {boolean} jumped */
  function follow(car, dt, jumped) {
    const height = map.getContainer().clientHeight;
    const free = Math.max(0, height - insets.top - insets.bottom);
    // The map centres the car in what the padding leaves free.
    const top = insets.top + Math.max(0, 2 * CAR_AT[orientation] - 1) * free;
    const wanted = { left: insets.left, top, bottom: insets.bottom };
    const bearing = orientation === "heading" ? car.heading ?? camera?.bearing ?? 0 : 0;
    if (!camera || jumped) {
      camera = { lat: car.lat, lon: car.lon, zoom: zoomWanted, bearing, ...wanted };
      returning = null;
    } else {
      camera = {
        lat: car.lat,
        lon: car.lon,
        zoom: easeValue(camera.zoom, zoomWanted, dt, ZOOM_TAU_MS),
        bearing: easeAngle(camera.bearing, bearing, dt, BEARING_TAU_MS),
        left: easeValue(camera.left, wanted.left, dt, INSET_TAU_MS),
        top: easeValue(camera.top, wanted.top, dt, INSET_TAU_MS),
        bottom: easeValue(camera.bottom, wanted.bottom, dt, INSET_TAU_MS),
      };
    }
    if (following && pointers.size === 0) moveTo(returning ? onTheWay(camera) : camera);
  }

  /** @param {Camera} to @returns {Camera} */
  function onTheWay(to) {
    const { from, since, ms } = /** @type {NonNullable<typeof returning>} */ (returning);
    const t = (performance.now() - since) / ms;
    const width = 40_000_000 / 2 ** from.zoom;
    // From far away the way back would only be a blur.
    if (t >= 1 || distanceBetween(from, to) > width * 4) {
      returning = null;
      return to;
    }
    const k = t * t * (3 - 2 * t);
    const mix = (/** @type {number} */ a, /** @type {number} */ b) => a + (b - a) * k;
    return {
      lat: mix(from.lat, to.lat),
      lon: from.lon + wrapLon(to.lon - from.lon) * k,
      zoom: mix(from.zoom, to.zoom),
      bearing: from.bearing + turnBetween(from.bearing, to.bearing) * k,
      left: mix(from.left, to.left),
      top: mix(from.top, to.top),
      bottom: mix(from.bottom, to.bottom),
    };
  }

  /** @param {Camera} c */
  function moveTo(c) {
    // A standing car needs no redrawing.
    const next = [c.lat.toFixed(7), c.lon.toFixed(7), c.zoom.toFixed(3), c.bearing.toFixed(2), c.left | 0, c.top | 0, c.bottom | 0].join();
    if (next === drawn) return;
    drawn = next;
    map.jumpTo({
      center: [c.lon, c.lat], zoom: c.zoom, bearing: c.bearing,
      padding: { left: c.left, top: c.top, bottom: c.bottom, right: 0 },
    });
  }
  map.on("move", (/** @type {any} */ e) => {
    if (e.originalEvent) drawn = "";
  });
  map.on("resize", () => (drawn = ""));

  loadStyle();

  return {
    /** For the console and page tests. */
    map,

    /**
     * Once per animation frame.
     * @param {CarView|null} car @param {number} jumps counts the car's jumps @param {number} dt ms
     */
    render(car, jumps, dt) {
      const now = performance.now();
      if (failingSince !== null && now >= nextRetry) retry();
      if (!car) return;
      if (!following && pointers.size === 0 && now - lastTouch > RECENTER_AFTER_MS) recenter();
      follow(car, dt, jumps !== lastJumps);
      lastJumps = jumps;
      showCar(car);
    },

    /** The map cannot be drawn for lack of its style or tiles. */
    get offline() {
      return failingSince !== null && performance.now() - failingSince > OFFLINE_AFTER_MS;
    },
    get following() {
      return following;
    },
    get bearing() {
      return map.getBearing();
    },
    recenter,

    /** @param {number} direction 1 closer, -1 further away */
    zoomBy(direction) {
      const from = following ? zoomWanted : map.getZoom();
      chooseZoom(from + direction * ZOOM_STEP);
      if (following) return;
      touched();
      map.easeTo({ zoom: zoomWanted, duration: 250 });
    },

    /** @param {Orientation} next */
    setOrientation(next) {
      orientation = next;
    },

    /** @param {Theme} next */
    setTheme(next) {
      if (next === theme) return;
      theme = next;
      loadStyle();
    },

    /** @param {Insets} next */
    setInsets(next) {
      insets = next;
    },

    /** @param {RouteLine|null} next */
    setRoute(next) {
      line = next;
      place = null;
      drawRoute();
    },

    /** Where on the line the part ahead begins. @param {OnLine|null} next */
    setPlace(next) {
      place = next;
      drawAhead();
    },

    /** @param {boolean} dimmed the data is old */
    setDimmed(dimmed) {
      carElement.classList.toggle("dimmed", dimmed);
      if (routeDimmed === dimmed) return;
      routeDimmed = dimmed;
      applyRouteDimming();
    },

    /** @param {(LatLon & { kind: "destination"|"stop" })[]} places */
    setPlaces(places) {
      for (const marker of placeMarkers) marker.remove();
      placeMarkers = places.map(({ lat, lon, kind }) =>
        new lib.Marker({ element: markerElement(kind, kind === "stop" ? STOP_SVG : DESTINATION_SVG), anchor: "bottom" })
          .setLngLat([lon, lat])
          .addTo(map));
    },
  };
}

/** @typedef {ReturnType<typeof createMapView>} MapView */
