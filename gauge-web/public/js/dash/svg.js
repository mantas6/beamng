// @ts-check

export const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Create an SVG element with attributes and append it to `parent`.
 * @param {string} tag
 * @param {Record<string, string|number>} [attrs]
 * @param {Element} [parent]
 * @returns {SVGElement}
 */
export function svgEl(tag, attrs = {}, parent) {
  const el = /** @type {SVGElement} */ (document.createElementNS(SVG_NS, tag));
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (parent) parent.appendChild(el);
  return el;
}

/** Round for compact attribute values. */
export const r3 = (/** @type {number} */ x) => Number(x.toFixed(3));
