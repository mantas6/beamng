import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { turnIcon, turnIconSvg } from "../public/js/map/icons.js";
import { STYLE_URLS, adjustStyle, firstLabelId } from "../public/js/map/map-styles.js";
import { markedPlaces } from "../public/js/map/places.js";
import { ZOOM, createPrefs } from "../public/js/map/prefs.js";
import { navMessage } from "../public/js/map/status.js";
import { DEMO_DESTINATION, DEMO_ROUTE } from "../server/sources/demo-route.js";

describe("turn icons", () => {
  it("shows the kind and side of a maneuver", () => {
    const cases = [
      [{ type: "turn", modifier: "left" }, "turn", "left"],
      [{ type: "turn", modifier: "slight right" }, "slight", "right"],
      [{ type: "end of road", modifier: "sharp left" }, "sharp", "left"],
      [{ type: "continue", modifier: "uturn" }, "uturn", null],
      [{ type: "turn", modifier: "straight" }, "straight", null],
      [{ type: "fork", modifier: "slight left" }, "fork", "left"],
      [{ type: "merge", modifier: "slight right" }, "merge", "right"],
      [{ type: "off ramp", modifier: "right" }, "slight", "right"],
      [{ type: "arrive", leg: 1 }, "stop", null],
      [{ type: "arrive", leg: 2 }, "arrive", null],
      [{ type: "", modifier: null }, "straight", null],
      [{ type: "turn", modifier: "somewhere" }, "generic", null],
    ];
    for (const [step, shape, side] of cases) {
      const icon = turnIcon(step, 2);
      assert.deepEqual([icon.shape, icon.side], [shape, side], JSON.stringify(step));
      assert.match(turnIconSvg(icon), /^<svg .*<\/svg>$/s);
    }
  });

  it("shows a roundabout's exit number and direction", () => {
    const svg = turnIconSvg(turnIcon({ type: "roundabout", modifier: "slight right", exit: 2 }, 1));
    assert.match(svg, />2<\/text>/);
    assert.match(svg, /rotate\(45 24 24\)/);
    assert.doesNotMatch(turnIconSvg(turnIcon({ type: "rotary", exit: null }, 1)), /<text/);
  });

  it("puts no text from the game into the markup", () => {
    const evil = "<img src=x>";
    assert.doesNotMatch(turnIconSvg(turnIcon({ type: "roundabout", modifier: evil, exit: evil, name: evil }, 1)), /img/);
  });
});

describe("destination and stop markers", () => {
  const gps = { ...DEMO_DESTINATION, queue: false, stops: 2 };
  const kinds = (places) => places.map((p) => p.kind).join();

  it("marks the destination and the stops still ahead", () => {
    assert.equal(kinds(markedPlaces(DEMO_ROUTE, gps, 0)), "destination,stop,stop");
    assert.equal(kinds(markedPlaces(DEMO_ROUTE, gps, 1000)), "destination,stop");
    assert.equal(kinds(markedPlaces(DEMO_ROUTE, gps, 3000)), "destination");
  });

  it("marks what is known", () => {
    assert.deepEqual(markedPlaces(DEMO_ROUTE, null, 0), []);
    assert.equal(kinds(markedPlaces(null, gps, null)), "destination");
    const [dest] = markedPlaces(DEMO_ROUTE, { ...gps, lat: null, lon: null }, 3000);
    assert.deepEqual([dest.lat, dest.lon], DEMO_ROUTE.points.at(-1));
    const steps = DEMO_ROUTE.steps.map((s) => ({ ...s, lat: null, lon: null, offset: null }));
    assert.equal(kinds(markedPlaces({ ...DEMO_ROUTE, steps }, gps, 0)), "destination");
  });

  it("marks the end of the route as a stop with the maps' queue", () => {
    const places = markedPlaces({ points: [[46, 0], [46.1, 0]], steps: [] }, { lat: 47, lon: 0, queue: true, stops: 2 }, 0);
    assert.deepEqual(places, [{ kind: "destination", lat: 47, lon: 0 }, { kind: "stop", lat: 46.1, lon: 0 }]);
  });
});

describe("map styles", () => {
  const style = () => ({
    version: 8,
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#000" } },
      { id: "water_name", type: "symbol", layout: { "text-field": "x" } },
      { id: "highway_minor", type: "line", "source-layer": "transportation", paint: { "line-color": "#111", "line-width": 3 } },
      { id: "road_oneway", type: "symbol", "source-layer": "transportation", layout: { "icon-image": "arrow" } },
      { id: "highway_name_other", type: "symbol", layout: { "text-field": "x", "text-transform": "uppercase" }, paint: {} },
      { id: "boundary_state", type: "line", "source-layer": "boundary" },
      { id: "building-3d", type: "fill-extrusion" },
    ],
  });

  it("draws no buildings in 3D and leaves the downloaded style alone", () => {
    for (const theme of ["light", "dark"]) {
      const original = style();
      const adjusted = adjustStyle(original, theme);
      assert.ok(!adjusted.layers.some((l) => l.type === "fill-extrusion"));
      assert.deepEqual(original, style());
      assert.equal(adjusted.version, 8);
      assert.match(STYLE_URLS[theme], /^https:\/\/tiles\.openfreemap\.org\/styles\//);
    }
  });

  it("lifts the streets of the dark style, keeping the rest of a layer", () => {
    const minor = (theme) => adjustStyle(style(), theme).layers.find((l) => l.id === "highway_minor").paint;
    assert.deepEqual(minor("light"), { "line-color": "#111", "line-width": 3 });
    assert.notEqual(minor("dark")["line-color"], "#111");
    assert.equal(minor("dark")["line-width"], 3);
  });

  it("puts the route over the streets and under their names", () => {
    assert.equal(firstLabelId(style().layers), "highway_name_other");
    assert.equal(firstLabelId([{ id: "a", type: "line" }]), undefined);
  });
});

describe("remembered choices", () => {
  it("keeps them and falls back on nonsense", () => {
    const store = new Map();
    const prefs = createPrefs(() => ({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }));
    assert.deepEqual([prefs.zoom, prefs.orientation, prefs.theme], [ZOOM.initial, "heading", null]);
    prefs.zoom = 14.25;
    prefs.orientation = "north";
    prefs.theme = "dark";
    assert.deepEqual([prefs.zoom, prefs.orientation, prefs.theme], [14.25, "north", "dark"]);
    assert.ok([...store.keys()].every((k) => k.startsWith("gaugeWeb.")));
    prefs.theme = null;
    assert.equal(prefs.theme, null);
    store.set("gaugeWeb.mapZoom", "999").set("gaugeWeb.mapOrientation", "?").set("gaugeWeb.mapTheme", "?");
    assert.deepEqual([prefs.zoom, prefs.orientation, prefs.theme], [ZOOM.max, "heading", null]);
  });

  it("works without storage", () => {
    const prefs = createPrefs(() => {
      throw new Error("blocked");
    });
    prefs.zoom = 12;
    assert.equal(prefs.zoom, ZOOM.initial);
  });
});

describe("status pill", () => {
  const nav = (over) => ({ source: "mod", camera: false, lat: 46, ...over });
  it("says what is missing", () => {
    assert.equal(navMessage("connecting", nav()), "No connection to server");
    assert.equal(navMessage("open", null), "Waiting for data from BeamNG.Earth");
    assert.equal(navMessage("open", nav({ source: null, lat: null })), "Waiting for data from BeamNG.Earth");
    assert.equal(navMessage("open", nav({ camera: true, lat: null })), "Free camera");
    assert.equal(navMessage("open", nav({ lat: null })), "Waiting for the car's position");
    assert.equal(navMessage("open", nav()), null);
  });
});

describe("MapLibre from the CDN", () => {
  it("is an exact version with a hash for every file", async () => {
    const source = await readFile(new URL("../public/js/map/maplibre.js", import.meta.url), "utf8");
    assert.match(source, /VERSION = "\d+\.\d+\.\d+"/);
    assert.equal(source.match(/url: `\$\{DIST\}/g).length, 3);
    assert.equal(source.match(/integrity: "sha384-[A-Za-z0-9+/]{64}"/g).length, 3);
  });
});
