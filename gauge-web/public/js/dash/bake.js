// @ts-check
/**
 * Static effects pre-composed into bitmaps once, so moving needles never make
 * the browser re-run a blur, a noise or a stack of gradients: the daylight on
 * the matte faces, and the night glow of the printed markings and needles.
 */

/**
 * Daylight on a dial face, as one circular bitmap shared by every dial: the
 * fine grain of the matte print, the shadow of the cluster hood at the top
 * and soft uneven light falling in low from the side window. Deterministic,
 * so screenshots are repeatable.
 * @param {number} [size] px
 * @returns {string|null} PNG data URL, or null without canvas support
 */
export function faceLight(size = 512) {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    let seed = 0x2f6b1d;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const n = size * size;
    const raw = Float32Array.from({ length: n }, () => rand() * 2 - 1);
    // Grain: noise softened by a small blur, white and black specks of low alpha.
    const img = ctx.createImageData(size, size);
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const i = y * size + x;
        const v = (raw[i] * 2 + raw[i - 1] + raw[i + 1] + raw[i - size] + raw[i + size]) / 6;
        const c = v > 0 ? 255 : 0;
        img.data.set([c, c, c, Math.round(Math.min(1, Math.abs(v)) * 72)], i * 4);
      }
    }
    ctx.putImageData(img, 0, 0);
    const ambient = ctx.createRadialGradient(size * 0.3, size * 0.78, 0, size * 0.3, size * 0.78, size * 0.75);
    ambient.addColorStop(0, "rgba(255, 255, 255, 0.03)");
    ambient.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = ambient;
    ctx.fillRect(0, 0, size, size);
    const hood = ctx.createLinearGradient(0, 0, 0, size * 0.3);
    hood.addColorStop(0, "rgba(0, 0, 0, 0.3)");
    hood.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = hood;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = "destination-in";
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, 2 * Math.PI);
    ctx.fill();
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

/**
 * Fine grain of a matte moulded part (the grey hub caps), as a round bitmap:
 * slightly blurred noise of white and black specks at low alpha, laid over
 * the part's own colours. Deterministic.
 * @param {number} [size] px
 * @returns {string|null} PNG data URL, or null without canvas support
 */
export function grain(size = 96) {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    let seed = 0x51c3a7;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const raw = Float32Array.from({ length: size * size }, () => rand() * 2 - 1);
    const img = ctx.createImageData(size, size);
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const i = y * size + x;
        const v = (raw[i] * 2 + raw[i - 1] + raw[i + 1] + raw[i - size] + raw[i + size]) / 6;
        const c = v > 0 ? 255 : 0;
        img.data.set([c, c, c, Math.round(Math.min(1, Math.abs(v)) * 110)], i * 4);
      }
    }
    ctx.putImageData(img, 0, 0);
    ctx.globalCompositeOperation = "destination-in";
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, 2 * Math.PI);
    ctx.fill();
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

/**
 * Rasterise SVG markup through a blur into a bitmap.
 * @param {{ x: number, y: number, w: number, h: number }} box  user units of `inner`
 * @param {string} inner  SVG markup (may contain its own <defs>)
 * @param {{ scale: number, blur: number[], clipR?: number }} opts
 *   px per unit; Gaussian blurs (user units) merged together; optional clip circle at the origin
 * @returns {Promise<string>} blob URL of a PNG (falls back to the SVG data URL if the canvas cannot be read)
 */
export async function bakeGlow(box, inner, { scale, blur, clipR }) {
  const w = Math.ceil(box.w * scale), h = Math.ceil(box.h * scale);
  const nodes = blur.map((s, i) => `<feGaussianBlur in="SourceGraphic" stdDeviation="${s}" result="b${i}"/>`).join("");
  const merge = blur.map((_, i) => `<feMergeNode in="b${i}"/>`).join("");
  const clip = clipR ? `<clipPath id="c"><circle r="${clipR}"/></clipPath>` : "";
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="${box.x} ${box.y} ${box.w} ${box.h}">` +
    `<defs>${clip}<filter id="f" filterUnits="userSpaceOnUse" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}">${nodes}<feMerge>${merge}</feMerge></filter></defs>` +
    `<g${clipR ? ' clip-path="url(#c)"' : ""}><g filter="url(#f)">${inner}</g></g></svg>`;
  const svgUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(markup);
  const img = new Image();
  img.src = svgUrl;
  await img.decode();
  try {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob ? URL.createObjectURL(blob) : svgUrl;
  } catch {
    return svgUrl;
  }
}
