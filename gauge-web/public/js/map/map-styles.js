// @ts-check
/**
 * The maps drawn: OpenFreeMap's styles (https://openfreemap.org/), adjusted
 * for reading at a glance while driving. The adjustments are made to the
 * downloaded style in the browser and skip layers a later version of a style
 * may no longer have.
 *
 * @typedef {import("./prefs.js").Theme} Theme
 * @typedef {{ id: string, type: string, "source-layer"?: string, minzoom?: number, maxzoom?: number, paint?: Record<string, unknown>, layout?: Record<string, unknown> }} Layer
 */

/** @type {Record<Theme, string>} */
export const STYLE_URLS = {
  light: "https://tiles.openfreemap.org/styles/bright",
  dark: "https://tiles.openfreemap.org/styles/dark",
};

/**
 * OpenFreeMap's dark style is made as a backdrop for data: its streets and
 * names are nearly as dark as the ground. These colours lift them.
 * @type {Record<string, Record<string, unknown>>}
 */
const DARK_PAINT = {
  background: { "background-color": "#15191e" },
  water: { "fill-color": "#0c2a3d" },
  waterway: { "line-color": "#0c2a3d" },
  landcover_wood: { "fill-color": "#18261f", "fill-opacity": 0.8 },
  landuse_park: { "fill-color": "#18281f" },
  landuse_residential: { "fill-color": "#181c21" },
  building: { "fill-color": "#1e2329", "fill-outline-color": "#2a3037" },
  road_area_pier: { "fill-color": "#15191e" },
  road_pier: { "line-color": "#15191e" },
  highway_path: { "line-color": "#2a3037" },
  highway_minor: { "line-color": "#3b434c" },
  highway_major_casing: { "line-color": "#20252b" },
  highway_major_inner: { "line-color": "#56606b" },
  highway_major_subtle: { "line-color": "#4a535d" },
  highway_motorway_casing: { "line-color": "#20252b" },
  highway_motorway_inner: { "line-color": "#75694f" },
  highway_motorway_subtle: { "line-color": "#5d5544" },
  railway: { "line-color": "#30363d" },
  railway_minor: { "line-color": "#30363d" },
  railway_transit: { "line-color": "#30363d" },
  railway_dashline: { "line-color": "#15191e" },
  railway_minor_dashline: { "line-color": "#15191e" },
  railway_transit_dashline: { "line-color": "#15191e" },
  boundary_state: { "line-color": "#4a525b" },
  "boundary_country_z0-4": { "line-color": "#5b646e" },
  "boundary_country_z5-": { "line-color": "#5b646e" },
};

const isStreetName = (/** @type {Layer} */ l) => /^highway[-_]name/.test(l.id);
const hasText = (/** @type {Layer} */ l) => l.type === "symbol" && Boolean(l.layout?.["text-field"]);

/** Street names in both themes: larger than the styles have them, and with an outline that keeps them readable on the route. */
const STREET_NAME_SIZE = ["interpolate", ["linear"], ["zoom"], 13, 11, 16, 14, 19, 17];

/** @param {Layer} layer @returns {Record<string, unknown>} */
function darkLabel(layer) {
  const color = layer.id.startsWith("water") ? "#6fa3c2" : isStreetName(layer) ? "#c6ced6" : "#dde2e7";
  return { "text-color": color, "text-halo-color": "#101317", "text-halo-width": 1.6, "text-halo-blur": 0 };
}

/** @param {Layer} layer @param {Theme} theme @returns {Layer} */
function adjustLayer(layer, theme) {
  const adjusted = { ...layer, paint: { ...layer.paint }, layout: { ...layer.layout } };
  if (theme === "dark") Object.assign(adjusted.paint, hasText(layer) ? darkLabel(layer) : DARK_PAINT[layer.id]);
  if (isStreetName(layer)) {
    Object.assign(adjusted.layout, { "text-size": STREET_NAME_SIZE, "text-transform": "none" });
    if (theme === "light") Object.assign(adjusted.paint, { "text-color": "#3c434b", "text-halo-color": "#ffffff", "text-halo-width": 1.8, "text-halo-blur": 0 });
  }
  return adjusted;
}

/**
 * @template {{ layers: Layer[] }} S
 * @param {S} style  as downloaded
 * @param {Theme} theme
 * @returns {S}
 */
export function adjustStyle(style, theme) {
  // Buildings in 3D would hide the streets behind them.
  const layers = style.layers.filter((l) => l.type !== "fill-extrusion").map((l) => adjustLayer(l, theme));
  return { ...style, layers };
}

/**
 * The layer to draw the route under: the first text above the streets, so that
 * their names stay readable on it. Undefined draws it on top.
 * @param {Layer[]} layers
 */
export function firstLabelId(layers) {
  const streets = layers.findLastIndex((l) => l["source-layer"] === "transportation" && l.type !== "symbol");
  return layers.slice(streets + 1).find(hasText)?.id;
}

/** @type {Record<Theme, { ahead: string, casing: string, behind: string }>} */
export const ROUTE_COLORS = {
  light: { ahead: "#2b7cff", casing: "#0b3f9e", behind: "#6b7a8d" },
  dark: { ahead: "#4b9dff", casing: "#0a2447", behind: "#8593a3" },
};
