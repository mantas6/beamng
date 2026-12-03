// @ts-check
import {
  bandPath, generateNumerals, generateTicks, numeralCentre, numeralHalfSize, polar, tickPath, valueToAngle, windowGeometry,
} from "./geometry.js";
import { useIcon } from "./icons.js";
import { createNeedle } from "./needle.js";
import { r3, svgEl } from "./svg.js";

/** @typedef {import("./variants.js").DialConfig} DialConfig */
/** @typedef {import("./variants.js").Variant} Variant */
/** @typedef {import("./geometry.js").WindowGeometry} WindowGeometry */
/** @typedef {import("./layout.js").Circle} Circle */

/**
 * @typedef {object} DialWindow
 * @property {WindowGeometry} rect   stage units
 * @property {SVGElement} layer      group for the digit drums, in stage units, clipped to the opening
 * @property {SVGElement} element    the whole counter (target for clicks)
 *
 * @typedef {object} Dial
 * @property {DialConfig} config
 * @property {Circle} place
 * @property {SVGElement} element
 * @property {import("./needle.js").Needle} needle
 * @property {Record<string, DialWindow>} windows
 * @property {(id: string, level: number|boolean) => void} setLamp  brightness 0..1 (or on/off)
 */

/**
 * @param {Element} defs
 * @param {string} id
 * @param {"linearGradient"|"radialGradient"} kind
 * @param {Record<string, string|number>} attrs
 * @param {[number, string][]} stops  offset, CSS colour (may use var())
 */
function gradient(defs, id, kind, attrs, stops) {
  const g = svgEl(kind, { id, ...attrs }, defs);
  for (const [offset, color] of stops) svgEl("stop", { offset, style: `stop-color: ${color}` }, g);
}

/**
 * Shared gradients for all dials. Static, so they cost nothing per frame.
 * @param {Element} defs
 */
export function createDefs(defs) {
  gradient(defs, "gw-face", "radialGradient", { cx: 0.5, cy: 0.42, r: 0.62 }, [
    [0, "var(--face-centre)"], [1, "var(--face-edge)"],
  ]);
  // Recessed edge: the face darkens into the rim.
  gradient(defs, "gw-face-shade", "radialGradient", { cx: 0.5, cy: 0.5, r: 0.5 }, [
    [0.86, "transparent"], [0.97, "var(--face-shade)"], [1, "var(--face-shade)"],
  ]);
  // Night: light from the bulbs behind the face spills around the printed ring
  gradient(defs, "gw-face-glow", "radialGradient", { cx: 0.5, cy: 0.5, r: 0.5 }, [
    [0.45, "transparent"], [0.78, "var(--face-glow)"], [0.93, "transparent"],
  ]);
  gradient(defs, "gw-face-sheen", "linearGradient", { x1: 0.15, y1: 0, x2: 0.55, y2: 0.75 }, [
    [0, "var(--face-sheen)"], [0.6, "transparent"],
  ]);
  // Rim lip lit from above: dark on top, catching light at the bottom.
  gradient(defs, "gw-rim", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
    [0, "var(--rim-dark)"], [0.55, "var(--rim-dark)"], [1, "var(--rim-light)"],
  ]);
  gradient(defs, "gw-hub", "radialGradient", { cx: 0.45, cy: 0.42, r: 0.6, fx: 0.38, fy: 0.3 }, [
    [0, "var(--hub-light)"], [0.5, "var(--hub-mid)"], [1, "var(--hub-dark)"],
  ]);
  gradient(defs, "gw-hub-ring", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
    [0, "var(--hub-light)"], [0.5, "var(--hub-dark)"], [1, "var(--hub-dark)"],
  ]);
  gradient(defs, "gw-window-lip", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
    [0, "var(--rim-dark)"], [1, "var(--window-lip)"],
  ]);
  // Drum cylinders turning away from the viewer at the top and bottom of the window.
  gradient(defs, "gw-window-shade", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
    [0, "rgba(0,0,0,0.92)"], [0.14, "rgba(0,0,0,0.55)"], [0.32, "rgba(0,0,0,0.14)"], [0.5, "rgba(0,0,0,0)"],
    [0.68, "rgba(0,0,0,0.1)"], [0.86, "rgba(0,0,0,0.45)"], [1, "rgba(0,0,0,0.85)"],
  ]);
  gradient(defs, "gw-lamp-glow", "radialGradient", {}, [[0, "var(--lamp-glow)"], [1, "transparent"]]);
}

/**
 * Draw one dial face with its needle, centred at `place`. Used for the main
 * dials and the small gauges alike.
 * @param {Element} parent
 * @param {Element} defs
 * @param {DialConfig} config
 * @param {Circle} place
 * @param {string} idPrefix  unique per drawn dial (for clip paths)
 * @returns {Dial}
 */
export function renderDial(parent, defs, config, place, idPrefix) {
  const R = place.r;
  const g = svgEl("g", { class: `dial dial-${config.kind}`, transform: `translate(${place.cx} ${place.cy})` }, parent);

  // Face
  svgEl("circle", { class: "dial-rim", r: R + 3, fill: "none", stroke: "url(#gw-rim)", "stroke-width": 6 }, g);
  svgEl("circle", { r: R, fill: "url(#gw-face)" }, g);
  svgEl("circle", { r: R, fill: "url(#gw-face-shade)" }, g);
  svgEl("circle", { r: R, fill: "url(#gw-face-glow)" }, g);
  svgEl("circle", { r: R, fill: "url(#gw-face-sheen)" }, g);

  const { scale } = config;
  const angleOf = (/** @type {number} */ v) => valueToAngle(scale, v);

  // Coloured zones, under the ticks
  for (const z of config.zones) {
    const a0 = angleOf(z.from), a1 = angleOf(z.to);
    const rOut = z.rOuter * R, w = z.width * R;
    let d = bandPath(rOut, rOut - w, a0, a1);
    if (z.hook) {
      const hookDeg = (w / rOut) * (180 / Math.PI);
      d += bandPath(rOut, rOut - z.hook * R, a0, a0 + hookDeg) + bandPath(rOut, rOut - z.hook * R, a1 - hookDeg, a1);
    }
    svgEl("path", { class: `zone ${z.cls}`, d }, g);
  }

  // Ticks, one path per class and colour
  const ticks = generateTicks(scale, config.ticks);
  config.ticks.forEach((def, i) => {
    const mine = ticks.filter((t) => t.def === i);
    const tinted = (/** @type {{ value: number }} */ t) =>
      config.zones.find((z) => z.tintTicks && t.value >= z.from && t.value <= z.to);
    const plain = mine.filter((t) => !tinted(t));
    const rOut = def.rOuter * R, rIn = (def.rOuter - def.length) * R;
    const width = def.width * R;
    // Night back-lighting: a wider, faint copy under each tick (transparent by day)
    svgEl("path", { class: "tick-halo", d: tickPath(mine, rOut + 1, rIn - 1), "stroke-width": r3(width + 3) }, g);
    if (plain.length) svgEl("path", { class: `tick ${def.cls ?? ""}`, d: tickPath(plain, rOut, rIn), "stroke-width": r3(width) }, g);
    for (const z of config.zones.filter((zz) => zz.tintTicks)) {
      const inZone = mine.filter((t) => t.value >= z.from && t.value <= z.to);
      if (inZone.length) svgEl("path", { class: `tick ${z.cls}`, d: tickPath(inZone, rOut, rIn), "stroke-width": r3(width) }, g);
    }
  });

  // Upright numerals
  const n = config.numerals;
  const size = (n?.size ?? 0) * R, ls = n?.letterSpacing ?? 0;
  for (const num of n ? generateNumerals(scale, n) : []) {
    const { halfW, halfH } = numeralHalfSize(num.text, size, ls);
    const c = numeralCentre(num.angle, n.rOuter * R, halfW, halfH);
    const t = svgEl("text", {
      class: "numeral", x: r3(c.x - (ls * size) / 2), y: r3(c.y + halfH), "font-size": r3(size), "letter-spacing": `${ls}em`,
    }, g);
    t.textContent = num.text;
  }

  for (const l of config.legends) {
    const ls2 = l.letterSpacing ?? 0;
    const t = svgEl("text", {
      class: "legend", x: r3(l.x * R - (ls2 * l.size * R) / 2), y: r3(l.y * R), "font-size": r3(l.size * R), "letter-spacing": `${ls2}em`,
    }, g);
    t.textContent = l.text;
  }

  for (const icon of config.icons ?? []) useIcon(g, icon.icon, icon.x * R, icon.y * R, icon.size * R, { class: "face-icon" });

  // Counter windows: recess, drum layer (filled by counters.js), dividers, cylinder shading
  /** @type {Record<string, DialWindow>} */
  const windows = {};
  for (const win of config.windows) {
    const rect = windowGeometry(win, place);
    const x = rect.x - place.cx, y = rect.y - place.cy;
    const wg = svgEl("g", { class: `counter counter-${win.id}` }, g);
    svgEl("rect", { x: r3(x - 3), y: r3(y - 3), width: r3(rect.w + 6), height: r3(rect.h + 6), rx: 4, fill: "url(#gw-window-lip)" }, wg);
    svgEl("rect", { class: "counter-well", x: r3(x), y: r3(y), width: r3(rect.w), height: r3(rect.h), rx: 2 }, wg);
    for (const cell of rect.cells) {
      if (cell.tenths) svgEl("rect", { class: "counter-tenths", x: r3(cell.x - place.cx + 1.5), y: r3(y + 1.5), width: r3(cell.w - 3), height: r3(rect.h - 3) }, wg);
    }
    // The clip path is in stage units; the layer undoes the dial translation so it applies as is.
    const clipId = `${idPrefix}-${win.id}-clip`;
    const clip = svgEl("clipPath", { id: clipId }, defs);
    svgEl("rect", { x: r3(rect.x), y: r3(rect.y), width: r3(rect.w), height: r3(rect.h) }, clip);
    const layer = svgEl("g", { class: "counter-drums", transform: `translate(${-place.cx} ${-place.cy})`, "clip-path": `url(#${clipId})` }, wg);
    const dividers = rect.cells.slice(1).map((c) => `M${r3(c.x - place.cx)},${r3(y)}v${r3(rect.h)}`).join("");
    svgEl("path", { class: "counter-divider", d: dividers }, wg);
    svgEl("rect", { x: r3(x), y: r3(y), width: r3(rect.w), height: r3(rect.h), rx: 2, fill: "url(#gw-window-shade)" }, wg);
    windows[win.id] = { rect, layer, element: wg };
  }

  /** @type {Record<string, SVGElement>} */
  const lamps = {};
  for (const l of config.lamps) {
    const lg = svgEl("g", { class: `lamp ${l.cls}` }, g);
    const lens = {
      x: r3((l.x - l.w / 2) * R), y: r3((l.y - l.h / 2) * R), width: r3(l.w * R), height: r3(l.h * R), rx: r3(l.h * R * 0.18),
    };
    svgEl("rect", { class: "lamp-lens", ...lens }, lg);
    // Lit layer, faded by opacity only
    const lit = svgEl("g", { class: "lamp-lit", opacity: 0, display: "none" }, lg);
    svgEl("ellipse", { class: "lamp-glow", cx: l.x * R, cy: l.y * R, rx: l.w * R * 1.3, ry: l.h * R * 2.2, fill: "url(#gw-lamp-glow)" }, lit);
    svgEl("rect", { class: "lamp-lens-lit", ...lens }, lit);
    lamps[l.id] = lit;
  }

  // Stop pin, just below the needle's rest position
  const nd = config.needle;
  const pinR = 0.013 * R, rho = config.stopPin * R, L = nd.length * R;
  const halfW = ((nd.baseWidth + (nd.tipWidth - nd.baseWidth) * (rho / L)) * R) / 2;
  const pinAngle = scale.startAngle - nd.restBelow - ((halfW + pinR) / rho) * (180 / Math.PI);
  const pin = polar(rho, pinAngle);
  svgEl("circle", { class: "stop-pin", cx: r3(pin.x), cy: r3(pin.y), r: r3(pinR) }, g);

  const needle = createNeedle(svgEl("g", { class: "needle-layer" }, g), scale, nd, R);

  // Hub cap: bevelled ring, domed top, small highlight
  const hr = config.hub * R;
  const k = Math.min(1, R / 300); // shadow offsets shrink on small gauges
  svgEl("circle", { class: "hub-shadow", cx: 4 * k, cy: 8 * k, r: hr + 2 * k }, g);
  svgEl("circle", { r: hr, fill: "url(#gw-hub-ring)" }, g);
  svgEl("circle", { r: hr * 0.84, fill: "url(#gw-hub)" }, g);
  svgEl("ellipse", { class: "hub-glint", cx: -hr * 0.3, cy: -hr * 0.42, rx: hr * 0.32, ry: hr * 0.14, transform: "rotate(-25)" }, g);

  return {
    config,
    place,
    element: g,
    needle,
    windows,
    setLamp(id, level) {
      const lit = lamps[id];
      if (lit) setLevel(lit, Number(level));
    },
  };
}

/**
 * Draw a whole variant (tach + speedo) into its own group.
 * @param {Element} parent
 * @param {Element} defs
 * @param {Variant} variant
 * @param {{ tach: Circle, speedo: Circle }} dials
 */
export function renderVariant(parent, defs, variant, dials) {
  const group = svgEl("g", { class: "variant", "data-variant": variant.name }, parent);
  return {
    name: variant.name,
    group,
    tach: renderDial(group, defs, variant.tach, dials.tach, `v${variant.name}-tach`),
    speedo: renderDial(group, defs, variant.speedo, dials.speedo, `v${variant.name}-speedo`),
  };
}

/**
 * Show a lit layer at `level` (0..1); fully dark layers are not painted at all.
 * @param {Element} lit @param {number} level
 */
export function setLevel(lit, level) {
  const value = String(Math.round(level * 1000) / 1000);
  if (lit.getAttribute("opacity") === value) return;
  lit.setAttribute("opacity", value);
  lit.setAttribute("display", level > 0 ? "inline" : "none");
}
