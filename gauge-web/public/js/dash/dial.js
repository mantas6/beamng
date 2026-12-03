// @ts-check
import {
  bandPath, generateNumerals, generateTicks, numeralCentre, numeralHalfSize, polar, scaleDirection, tickPath, valueToAngle, windowGeometry,
} from "./geometry.js";
import { bakeGlow, grain } from "./bake.js";
import { useIcon } from "./icons.js";
import { createNeedle } from "./needle.js";
import { r3, svgEl } from "./svg.js";

/**
 * The generic dial renderer: one face with its print, counter windows, stop
 * pin, needle and hub, drawn from a DialConfig. Styles describe their faces
 * as DialConfigs (lengths are fractions of the face radius, angles degrees
 * clockwise from 12 o'clock) and colour them through CSS variables.
 */

/** @typedef {import("./geometry.js").Scale} Scale */
/** @typedef {import("./geometry.js").NeedleShape} NeedleShape */
/** @typedef {import("./geometry.js").WindowDef} WindowDef */
/** @typedef {import("./geometry.js").WindowGeometry} WindowGeometry */
/** @typedef {import("./styles/contract.js").Circle} Circle */

/**
 * @typedef {import("./geometry.js").TickDef & { cls?: string }} TickClass
 *
 * @typedef {object} NumeralDef
 * @property {number} every
 * @property {number} [divisor]
 * @property {number} [from]       first value (default: the scale's min)
 * @property {number} [to]         last value (default: the scale's max)
 * @property {number} size         font size
 * @property {number} rOuter       radius the outer corner of each numeral touches
 * @property {number} [letterSpacing]  em
 * @property {boolean} [italic]
 * @property {number} [weight]     font weight (default: the stylesheet's)
 *
 * @typedef {object} LegendDef
 * @property {string} text
 * @property {number} x            centre
 * @property {number} y            baseline
 * @property {number} size
 * @property {number} [letterSpacing]  em
 * @property {boolean} [italic]
 * @property {number} [weight]     font weight (default: the stylesheet's)
 *
 * @typedef {object} ZoneDef
 * Coloured band along the outer edge of a value range.
 * @property {number} from
 * @property {number} to
 * @property {string} cls          CSS class giving the colour
 * @property {number} rOuter
 * @property {number} width
 * @property {number} [hook]       length of the inward hooks at both ends
 * @property {boolean} [tintTicks] draw the ticks inside the zone in the zone colour
 * @property {boolean} [band]      draw the band (default true; false: only tint the ticks)
 *
 * @typedef {object} FaceIconDef
 * A pictogram printed on the face (see icons.js).
 * @property {string} icon
 * @property {number} x            centre
 * @property {number} y            centre
 * @property {number} size         width of the 100-unit icon box
 *
 * @typedef {object} DialConfig
 * @property {string} id
 * @property {"tach"|"speedo"|"fuel"|"temp"} kind
 * @property {Scale} scale
 * @property {TickClass[]} ticks   longest first
 * @property {NumeralDef|NumeralDef[]|null} numerals  one set, or several (e.g. large and small numerals)
 * @property {FaceIconDef[]} [icons]
 * @property {LegendDef[]} legends
 * @property {ZoneDef[]} zones
 * @property {WindowDef[]} windows
 * @property {NeedleShape} needle
 * @property {number} hub          hub cap radius (0: no hub cap)
 * @property {"black"|"grey"} [hubFinish]  hub cap finish: matte black (default) or textured matte grey
 * @property {number|null} stopPin radius of the stop pin's position (null: no stop pin)
 * @property {{ x: number, y: number }} [pivot]
 *   needle pivot relative to the face centre (default the centre). The scale, its zones and ticks,
 *   the stop pin, needle and hub are drawn around the pivot; legends, icons and windows stay
 *   relative to the face centre.
 *
 * @typedef {{ name: import("./variants.js").VariantName, label: string, tach: DialConfig, speedo: DialConfig }} Variant
 */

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
 * @property {(glow: GlowColours, spread?: GlowSpread) => Promise<void>} bakeGlow
 *   pre-compose the night glow of the print and the needle (colours of the lit look)
 *
 * Colours of the baked glow. With `night`, the print's glow is baked a second
 * time in those colours into its own layer (`.mark-glow.mark-glow-night`
 * above the plain `.mark-glow`), for a style that tints the print with the
 * headlamps and cross-fades the two.
 * @typedef {{ mark: string, red: string, needle: string, font: string, night?: { mark: string, red: string } }} GlowColours
 *
 * Gaussian blurs of the baked glow, merged together, as fractions of the face
 * radius. A tight blur hugs the print (a soft, heavy halo), a wide one only
 * lifts the face around it.
 * @typedef {{ marks?: readonly number[], needle?: readonly number[] }} GlowSpread
 */

/** Default spread of the print's glow (the needle's default is in needle.js). */
const MARK_GLOW_SPREAD = Object.freeze([0.011, 0.035]);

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
  // Night: light from the bulbs behind the face spills around the printed ring, stronger low down where the bulbs sit
  gradient(defs, "gw-face-glow", "radialGradient", { cx: 0.5, cy: 0.56, r: 0.52 }, [
    [0.45, "transparent"], [0.8, "var(--face-glow)"], [0.95, "transparent"],
  ]);
  // Rim lip lit from above: dark on top, catching light at the bottom.
  gradient(defs, "gw-rim", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
    [0, "var(--rim-dark)"], [0.55, "var(--rim-dark)"], [1, "var(--rim-light)"],
  ]);
  // Hub cap: a short matte cylinder; its rounded edge catches a little light at the top.
  gradient(defs, "gw-hub-side", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
    [0, "var(--hub-light)"], [0.45, "var(--hub-dark)"], [1, "var(--hub-dark)"],
  ]);
  gradient(defs, "gw-hub-top", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
    [0, "var(--hub-mid)"], [1, "var(--hub-dark)"],
  ]);
  // Needles are lit from the hub at night, so they are brightest at the root (one colour by day).
  gradient(defs, "gw-needle", "linearGradient", { x1: 0, y1: 1, x2: 0, y2: 0 }, [
    [0.1, "var(--needle-root)"], [0.6, "var(--needle)"],
  ]);
  gradient(defs, "gw-window-lip", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
    [0, "var(--rim-dark)"], [1, "var(--window-lip)"],
  ]);
  // Drum cylinders turning away from the viewer at the top and bottom of the window.
  gradient(defs, "gw-window-shade", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
    [0, "rgba(0,0,0,0.92)"], [0.14, "rgba(0,0,0,0.55)"], [0.32, "rgba(0,0,0,0.14)"], [0.5, "rgba(0,0,0,0)"],
    [0.68, "rgba(0,0,0,0.1)"], [0.86, "rgba(0,0,0,0.45)"], [1, "rgba(0,0,0,0.85)"],
  ]);
}

/**
 * Gradients of the grey hub cap, added on first use (palette keys hubGreyLight, hubGreyMid, hubGreyDark).
 * @param {Element} defs
 */
function createGreyHubDefs(defs) {
  if (defs.querySelector("#gw-hub-grey-side")) return;
  gradient(defs, "gw-hub-grey-side", "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
    [0, "var(--hub-grey-light)"], [0.5, "var(--hub-grey-dark)"], [1, "var(--hub-grey-dark)"],
  ]);
  gradient(defs, "gw-hub-grey-top", "linearGradient", { x1: 0, y1: 0, x2: 0.35, y2: 1 }, [
    [0, "var(--hub-grey-mid)"], [1, "var(--hub-grey-dark)"],
  ]);
}

/** @type {string|null|undefined} */
let hubGrainUrl;
/** The grain of the grey hub caps, baked once. */
const hubGrain = () => (hubGrainUrl === undefined ? (hubGrainUrl = grain()) : hubGrainUrl);

/**
 * Draw one dial face with its needle, centred at `place`. Used for the main
 * dials and the small gauges alike.
 * @param {Element} parent
 * @param {Element} defs
 * @param {DialConfig} config
 * @param {Circle} place
 * @param {string} idPrefix  unique per drawn dial (for clip paths)
 * @param {string|null} light  daylight bitmap for the face (bake.js faceLight), if any
 * @returns {Dial}
 */
export function renderDial(parent, defs, config, place, idPrefix, light) {
  const R = place.r;
  const g = svgEl("g", { class: `dial dial-${config.kind}`, transform: `translate(${place.cx} ${place.cy})` }, parent);

  // Face
  svgEl("circle", { class: "dial-rim", r: R + 3, fill: "none", stroke: "url(#gw-rim)", "stroke-width": 6 }, g);
  svgEl("circle", { r: R, fill: "url(#gw-face)" }, g);
  if (light) svgEl("image", { class: "face-light", href: light, x: -R, y: -R, width: 2 * R, height: 2 * R, preserveAspectRatio: "none" }, g);
  svgEl("circle", { r: R, fill: "url(#gw-face-shade)" }, g);
  svgEl("circle", { class: "face-glow", r: R, fill: "url(#gw-face-glow)" }, g);
  // Night glow of the print, pre-composed by bakeGlow()
  const markGlow = svgEl("image", { class: "mark-glow", x: -R, y: -R, width: 2 * R, height: 2 * R, preserveAspectRatio: "none" }, g);

  const { scale } = config;
  const angleOf = (/** @type {number} */ v) => valueToAngle(scale, v);
  // An off-centre pivot moves everything drawn around it (no attribute at all for a centred one)
  const px = (config.pivot?.x ?? 0) * R, py = (config.pivot?.y ?? 0) * R;
  const offset = px || py ? { transform: `translate(${r3(px)} ${r3(py)})` } : {};

  // Coloured zones, under the ticks
  for (const z of config.zones) {
    if (z.band === false) continue;
    // bandPath runs clockwise, whichever way round the scale runs
    const a0 = Math.min(angleOf(z.from), angleOf(z.to)), a1 = Math.max(angleOf(z.from), angleOf(z.to));
    const rOut = z.rOuter * R, w = z.width * R;
    let d = bandPath(rOut, rOut - w, a0, a1);
    if (z.hook) {
      const hookDeg = (w / rOut) * (180 / Math.PI);
      d += bandPath(rOut, rOut - z.hook * R, a0, a0 + hookDeg) + bandPath(rOut, rOut - z.hook * R, a1 - hookDeg, a1);
    }
    svgEl("path", { class: `zone ${z.cls}`, d, ...offset }, g);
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
    if (plain.length) svgEl("path", { class: `tick ${def.cls ?? ""}`, d: tickPath(plain, rOut, rIn), "stroke-width": r3(width), ...offset }, g);
    for (const z of config.zones.filter((zz) => zz.tintTicks)) {
      const inZone = mine.filter((t) => t.value >= z.from && t.value <= z.to);
      if (inZone.length) svgEl("path", { class: `tick ${z.cls}`, d: tickPath(inZone, rOut, rIn), "stroke-width": r3(width), ...offset }, g);
    }
  });

  // Upright numerals
  const numeralSets = config.numerals === null ? [] : Array.isArray(config.numerals) ? config.numerals : [config.numerals];
  for (const n of numeralSets) {
    const size = n.size * R, ls = n.letterSpacing ?? 0;
    for (const num of generateNumerals(scale, n)) {
      const { halfW, halfH } = numeralHalfSize(num.text, size, ls);
      const c = numeralCentre(num.angle, n.rOuter * R, halfW, halfH);
      // textLength pins the width to the Helvetica metrics the layout assumes, so a wider fallback font
      // is narrowed a little instead of running into the ticks
      const t = svgEl("text", {
        class: "numeral", x: r3(c.x - (ls * size) / 2), y: r3(c.y + halfH), "font-size": r3(size), "letter-spacing": `${ls}em`,
        textLength: r3(2 * halfW + ls * size), lengthAdjust: "spacingAndGlyphs", ...fontAttrs(n),
      }, g);
      t.textContent = num.text;
    }
  }

  for (const l of config.legends) {
    const ls2 = l.letterSpacing ?? 0;
    const t = svgEl("text", {
      class: "legend", x: r3(l.x * R - (ls2 * l.size * R) / 2), y: r3(l.y * R), "font-size": r3(l.size * R), "letter-spacing": `${ls2}em`,
      ...fontAttrs(l),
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
    // The lower edge of the cut-out in the face catches the light.
    svgEl("path", { class: "counter-ledge", d: `M${r3(x - 1)},${r3(y + rect.h + 3.8)}h${r3(rect.w + 2)}` }, wg);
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

  // Stop pin, just below the needle's rest position
  const nd = config.needle;
  if (config.stopPin !== null) {
    const pinR = 0.013 * R, rho = config.stopPin * R, L = nd.length * R;
    const halfW = ((nd.baseWidth + (nd.tipWidth - nd.baseWidth) * (rho / L)) * R) / 2;
    const dir = scaleDirection(scale);
    const pinAngle = scale.startAngle - dir * nd.restBelow - dir * ((halfW + pinR) / rho) * (180 / Math.PI);
    const pin = polar(rho, pinAngle);
    svgEl("circle", { class: "stop-pin", cx: r3(px + pin.x), cy: r3(py + pin.y), r: r3(pinR) }, g);
  }

  const needle = createNeedle(svgEl("g", { class: "needle-layer", ...offset }, g), scale, nd, R);

  // Hub cap: matte (black, or grey with a fine grain), flat-topped, with a narrow rounded edge
  if (config.hub > 0) {
    const hr = config.hub * R;
    const k = Math.min(1, R / 300); // shadow offsets shrink on small gauges
    const grey = config.hubFinish === "grey";
    if (grey) createGreyHubDefs(defs);
    const at = px || py ? { cx: r3(px), cy: r3(py) } : {};
    svgEl("circle", { class: "hub-shadow", cx: r3(px + 3 * k), cy: r3(py + 7 * k), r: hr + 2.5 * k }, g);
    svgEl("circle", { ...at, r: hr, fill: grey ? "url(#gw-hub-grey-side)" : "url(#gw-hub-side)" }, g);
    const top = hr - Math.max(2, hr * 0.07);
    svgEl("circle", { ...at, r: top, fill: grey ? "url(#gw-hub-grey-top)" : "url(#gw-hub-top)" }, g);
    const grain = grey ? hubGrain() : null;
    if (grain) svgEl("image", { class: "hub-grain", href: grain, x: r3(px - top), y: r3(py - top), width: r3(2 * top), height: r3(2 * top), preserveAspectRatio: "none" }, g);
    svgEl("circle", { ...at, class: "hub-edge", r: top, "stroke-width": Math.max(1, hr * 0.012) }, g);
  }

  /** The printed parts of the face, for the night glow. */
  const printed = g.querySelectorAll(":scope > .zone, :scope > .tick, :scope > .numeral, :scope > .legend, :scope > .face-icon");

  return {
    config,
    place,
    element: g,
    needle,
    windows,
    async bakeGlow(glow, spread = {}) {
      const marks = spread.marks ?? MARK_GLOW_SPREAD;
      /** @param {{ mark: string, red: string, font: string }} colours */
      const bake = (colours) => bakeGlow({ x: -R, y: -R, w: 2 * R, h: 2 * R }, glowMarkup(printed, defs, colours), { scale: R > 200 ? 0.7 : 1.2, blur: marks.map((b) => R * b), clipR: R });
      markGlow.setAttribute("href", await bake(glow));
      if (glow.night) {
        const night = /** @type {Element} */ (markGlow.cloneNode(false));
        night.classList.add("mark-glow-night");
        night.setAttribute("href", await bake({ ...glow, ...glow.night }));
        markGlow.after(night);
      }
      await needle.bakeGlow(glow.needle, spread.needle?.map((b) => R * b));
    },
  };
}

/**
 * Font attributes of a numeral or legend definition; none unless asked for, so the stylesheet decides.
 * @param {{ italic?: boolean, weight?: number }} def
 * @returns {Record<string, string|number>}
 */
function fontAttrs({ italic, weight }) {
  /** @type {Record<string, string|number>} */
  const out = {};
  if (weight !== undefined) out["font-weight"] = weight;
  if (italic) out["font-style"] = "italic";
  return out;
}

/** @param {string} s */
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/**
 * Standalone SVG markup of the printed parts in the lit colours (page CSS does
 * not apply inside the baked image, so colours and fonts are spelled out).
 * @param {Iterable<Element>} printed @param {Element} defs
 * @param {{ mark: string, red: string, font: string }} glow
 */
function glowMarkup(printed, defs, glow) {
  const ser = new XMLSerializer();
  const symbols = new Set();
  let out = "";
  for (const el of printed) {
    const red = el.classList.contains("zone-red");
    const colour = red ? glow.red : glow.mark;
    const a = (/** @type {string} */ name) => el.getAttribute(name);
    const tf = a("transform") ? ` transform="${a("transform")}"` : "";
    if (el.classList.contains("zone")) out += `<path d="${a("d")}"${tf} fill="${colour}"/>`;
    else if (el.classList.contains("tick")) out += `<path d="${a("d")}"${tf} fill="none" stroke="${colour}" stroke-width="${a("stroke-width")}"/>`;
    else if (el.tagName === "text") {
      const weight = a("font-weight") ?? (el.classList.contains("numeral") ? 500 : 400);
      const fit = a("textLength") ? ` textLength="${a("textLength")}" lengthAdjust="spacingAndGlyphs"` : "";
      const italic = a("font-style") ? ` font-style="${a("font-style")}"` : "";
      out += `<text x="${a("x")}" y="${a("y")}"${fit} font-size="${a("font-size")}" letter-spacing="${a("letter-spacing") ?? 0}" text-anchor="middle" ` +
        `font-weight="${weight}"${italic} font-family='${glow.font}' fill="${colour}">${esc(el.textContent ?? "")}</text>`;
    } else if (el.tagName === "use") {
      const href = a("href") ?? "";
      symbols.add(href.slice(1));
      out += `<use href="${href}" x="${a("x")}" y="${a("y")}" width="${a("width")}" height="${a("height")}" color="${colour}"/>`;
    }
  }
  const defsMarkup = [...symbols].map((id) => {
    const sym = defs.querySelector(`#${id}`);
    return sym ? ser.serializeToString(sym) : "";
  }).join("");
  return `<defs>${defsMarkup}</defs>${out}`;
}

/**
 * Draw a whole variant (tach + speedo) into its own group.
 * @param {Element} parent
 * @param {Element} defs
 * @param {Variant} variant
 * @param {{ tach: Circle, speedo: Circle }} dials
 * @param {string|null} light
 */
export function renderVariant(parent, defs, variant, dials, light) {
  const group = svgEl("g", { class: "variant", "data-variant": variant.name }, parent);
  return {
    name: variant.name,
    group,
    tach: renderDial(group, defs, variant.tach, dials.tach, `v${variant.name}-tach`, light),
    speedo: renderDial(group, defs, variant.speedo, dials.speedo, `v${variant.name}-speedo`, light),
  };
}

/** A variant that was just hidden keeps being painted while it fades out (CSS `.variant`: 0.4 s). */
const VARIANT_FADE_MS = 450;

/**
 * Cross-fades between the variant groups drawn by renderVariant (CSS
 * transition on `.variant.active`) and tells which are still visible.
 * @param {{ name: string, group: Element }[]} views
 */
export function createVariantSwitch(views) {
  /** @type {string|null} */
  let shown = null;
  /** @type {Record<string, number>} */
  const hiddenAt = {};
  return {
    get shown() {
      return shown;
    },
    /** @param {string} name @returns {boolean} whether it changed */
    show(name) {
      if (name === shown) return false;
      if (shown) hiddenAt[shown] = performance.now();
      shown = name;
      for (const v of views) v.group.classList.toggle("active", v.name === name);
      return true;
    },
    /** Whether a variant is visible (active or still fading out) at `now`. @param {string} name @param {number} now */
    painted: (name, now) => name === shown || now - (hiddenAt[name] ?? -Infinity) < VARIANT_FADE_MS,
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
