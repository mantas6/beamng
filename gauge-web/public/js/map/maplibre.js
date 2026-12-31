// @ts-check
/**
 * Loads MapLibre GL JS (https://maplibre.org/, 3-clause BSD) from a CDN, at an
 * exact version and only if the files are the ones the hashes below were made
 * from. To update: change VERSION and set each hash to
 * `sha384-` + base64 of the SHA-384 of the file as downloaded.
 *
 * It is loaded from here rather than by tags in map.html, so that a device
 * without internet access gets the rest of the page at once and can try again.
 */

export const VERSION = "6.23.1";
const DIST = `https://cdn.jsdelivr.net/npm/maplibre-gl@${VERSION}/dist`;

const SCRIPT = {
  url: `${DIST}/maplibre-gl.mjs`,
  integrity: "sha384-5JKYOf952FMbke/L/yT2gDmThpALZY9TcxlRgcdksJ1g0GtVdCIq46Jn7EqDZqmY",
};
const WORKER = {
  url: `${DIST}/maplibre-gl-worker.mjs`,
  integrity: "sha384-MJFPzhRoR8RQY3I/RZGnXEirJ79TFbwW2imAqN2rAevm/S8dHKh4Qn8kVMsSpFIE",
};
const STYLESHEET = {
  url: `${DIST}/maplibre-gl.css`,
  integrity: "sha384-0VSxjfmKF/t6E4OLAwRKd90fl8AF2H9tSH2JdL/wZEGOZ02aH7SJvhJj29HLYGS8",
};

/** A dead connection can take minutes to fail by itself. */
const TIMEOUT_MS = 20_000;

/**
 * Add an element that loads something and wait for it.
 * @param {HTMLScriptElement|HTMLLinkElement} el
 */
function loaded(el) {
  return new Promise((resolve, reject) => {
    const fail = () => {
      el.remove();
      reject(new Error("could not load MapLibre"));
    };
    const timer = setTimeout(fail, TIMEOUT_MS);
    el.addEventListener("load", () => (clearTimeout(timer), resolve(undefined)));
    el.addEventListener("error", () => (clearTimeout(timer), fail()));
    document.head.append(el);
  });
}

/** @param {number} attempt */
async function loadScript(attempt) {
  // A browser may remember that a module failed to load; another query makes it try again.
  const url = attempt === 0 ? SCRIPT.url : `${SCRIPT.url}?retry=${attempt}`;
  // The tag checks the hash (import() cannot); the import then gives the module the tag has loaded.
  await loaded(Object.assign(document.createElement("script"), {
    type: "module", src: url, integrity: SCRIPT.integrity, crossOrigin: "anonymous",
  }));
  return import(url);
}

/** The worker's code as a URL of this page: browsers do not start workers from another origin. */
async function loadWorker() {
  const res = await fetch(WORKER.url, { integrity: WORKER.integrity, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error("could not load MapLibre's worker");
  return URL.createObjectURL(new Blob([await res.text()], { type: "text/javascript" }));
}

/** @type {Promise<unknown>|null} */
let stylesheet = null;
function loadStylesheet() {
  stylesheet ??= loaded(Object.assign(document.createElement("link"), {
    rel: "stylesheet", href: STYLESHEET.url, integrity: STYLESHEET.integrity, crossOrigin: "anonymous",
  })).catch((err) => {
    stylesheet = null;
    throw err;
  });
  return stylesheet;
}

/**
 * @param {number} [attempt]  counts up with every new try
 * @returns {Promise<any>} the maplibre-gl module; rejects when it cannot be loaded
 */
export async function loadMapLibre(attempt = 0) {
  const [lib, workerUrl] = await Promise.all([loadScript(attempt), loadWorker(), loadStylesheet()]);
  lib.setWorkerUrl(workerUrl);
  return lib;
}
