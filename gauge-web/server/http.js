// @ts-check
import { readFile, stat } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { SettingsError } from "./settings.js";

const MAX_BODY_BYTES = 16 * 1024;
const HEARTBEAT_MS = 15_000;
// Skip frames and positions for an SSE client while this much output is still unsent.
const MAX_BUFFERED_BYTES = 64 * 1024;

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * Map a URL path to a file inside `publicDir`, or null if it would escape it.
 * @param {string} publicDir absolute path
 * @param {string} urlPath   raw (still percent-encoded) path, no query string
 * @returns {string|null}
 */
export function resolveStaticPath(publicDir, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  if (decoded.endsWith("/")) decoded += "index.html";
  const root = path.resolve(publicDir);
  const file = path.resolve(root, "." + path.posix.normalize("/" + decoded));
  return file.startsWith(root + path.sep) ? file : null;
}

/**
 * URLs a browser can use to open the dashboard: localhost plus every
 * non-internal IPv4 address (or just the bound address if not a wildcard).
 * @param {string} host
 * @param {number} port
 */
export function listenUrls(host, port) {
  if (host !== "0.0.0.0" && host !== "::") return [`http://${host.includes(":") ? `[${host}]` : host}:${port}/`];
  const urls = [`http://localhost:${port}/`];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const addr of list ?? []) {
      if (addr.family === "IPv4" && !addr.internal) urls.push(`http://${addr.address}:${port}/`);
    }
  }
  return urls;
}

/**
 * @param {object} opts
 * @param {import("./telemetry.js").Hub} opts.hub
 * @param {import("./nav.js").Nav} opts.nav
 * @param {import("./settings.js").SettingsStore} opts.settings
 * @param {string} opts.publicDir
 * @param {() => object} opts.status  extra fields for GET /api/status
 */
export function createHttpServer({ hub, nav, settings, publicDir, status }) {
  /** @type {Set<http.ServerResponse>} */
  const clients = new Set();
  /** Clients of /events/nav. @type {Set<http.ServerResponse>} */
  const navClients = new Set();

  /** @param {http.ServerResponse} res @param {string} chunk */
  function send(res, chunk) {
    if (res.writableLength > MAX_BUFFERED_BYTES) return;
    res.write(chunk);
  }

  const unsubscribeHub = hub.subscribe((frame) => {
    if (clients.size === 0) return;
    const chunk = `event: frame\ndata: ${JSON.stringify(frame)}\n\n`;
    for (const res of clients) send(res, chunk);
  });

  const settingsEvent = () => `event: settings\ndata: ${JSON.stringify(settings.get())}\n\n`;
  const unsubscribeSettings = settings.onChange(() => {
    const chunk = settingsEvent();
    for (const res of clients) res.write(chunk);
  });

  const navEvent = (/** @type {object} */ data) => `event: nav\ndata: ${JSON.stringify(data)}\n\n`;
  const routeEvent = (/** @type {object|null} */ data) => `event: route\ndata: ${JSON.stringify(data)}\n\n`;
  const unsubscribeNav = nav.subscribe({
    onNav(data) {
      if (navClients.size === 0) return;
      const chunk = navEvent(data);
      for (const res of navClients) send(res, chunk);
    },
    onRoute(data) {
      if (navClients.size === 0) return;
      const chunk = routeEvent(data);
      // Not repeated, so never skipped for a slow client.
      for (const res of navClients) res.write(chunk);
    },
  });

  const heartbeat = setInterval(() => {
    for (const set of [clients, navClients]) for (const res of set) send(res, ": ping\n\n");
  }, HEARTBEAT_MS);
  heartbeat.unref();

  /**
   * Start an event stream; its client is in `set` until it ends.
   * @param {http.IncomingMessage} req @param {http.ServerResponse} res @param {Set<http.ServerResponse>} set
   */
  function openStream(req, res, set) {
    req.socket.setNoDelay(true);
    req.socket.setTimeout(0);
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write("retry: 2000\n\n");
    set.add(res);
    const cleanup = () => set.delete(res);
    req.on("close", cleanup);
    res.on("error", cleanup);
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  function handleEvents(req, res) {
    openStream(req, res, clients);
    res.write(settingsEvent());
    const latest = hub.latest();
    if (latest) res.write(`event: frame\ndata: ${JSON.stringify(latest)}\n\n`);
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  function handleNavEvents(req, res) {
    // Before the client is added: this may itself announce a change of route.
    const current = nav.current();
    openStream(req, res, navClients);
    // The route first, so the position never names one the page has not got.
    res.write(routeEvent(current.route));
    res.write(navEvent(current.nav));
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  async function handleApi(req, res, pathname) {
    if (pathname === "/api/settings" && req.method === "GET") {
      return json(res, 200, settings.get());
    }
    if (pathname === "/api/settings" && req.method === "PUT") {
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch (err) {
        if (err instanceof BodyTooLarge) return json(res, 413, { error: "request body too large" });
        return json(res, 400, { error: "request body must be valid JSON" });
      }
      try {
        return json(res, 200, settings.update(body));
      } catch (err) {
        if (err instanceof SettingsError) return json(res, 400, { error: err.message });
        throw err;
      }
    }
    if (pathname === "/api/status" && req.method === "GET") {
      return json(res, 200, { ...hub.stats(), nav: nav.stats(), ...status() });
    }
    if (pathname === "/api/nav" && req.method === "GET") {
      return json(res, 200, nav.current());
    }
    if (pathname === "/api/settings" || pathname === "/api/status" || pathname === "/api/nav") {
      return json(res, 405, { error: "method not allowed" });
    }
    return json(res, 404, { error: "not found" });
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  async function handleStatic(req, res, pathname) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    const file = resolveStaticPath(publicDir, pathname);
    if (!file) return text(res, 404, "Not found");
    let data;
    try {
      if (!(await stat(file)).isFile()) return text(res, 404, "Not found");
      data = await readFile(file);
    } catch {
      return text(res, 404, "Not found");
    }
    const type = CONTENT_TYPES[/** @type {keyof CONTENT_TYPES} */ (path.extname(file).toLowerCase())];
    res.writeHead(200, {
      "Content-Type": type ?? "application/octet-stream",
      "Content-Length": data.length,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(req.method === "HEAD" ? undefined : data);
  }

  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    try {
      if (pathname === "/events" && req.method === "GET") return handleEvents(req, res);
      if (pathname === "/events/nav" && req.method === "GET") return handleNavEvents(req, res);
      if (pathname.startsWith("/api/")) return await handleApi(req, res, pathname);
      return await handleStatic(req, res, pathname);
    } catch (err) {
      console.error("http: request failed:", err);
      if (!res.headersSent) json(res, 500, { error: "internal error" });
      else res.destroy();
    }
  });

  server.on("close", () => {
    clearInterval(heartbeat);
    unsubscribeHub();
    unsubscribeSettings();
    unsubscribeNav();
  });

  /** End SSE streams so `server.close()` can finish. */
  function closeClients() {
    for (const set of [clients, navClients]) {
      for (const res of set) res.end();
      set.clear();
    }
  }

  return Object.assign(server, { closeClients, sseClientCount: () => clients.size + navClients.size });
}

class BodyTooLarge extends Error {}

/** @param {http.IncomingMessage} req @returns {Promise<string>} */
function readBody(req) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new BodyTooLarge());
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** @param {http.ServerResponse} res @param {number} code @param {unknown} body */
function json(res, code, body) {
  const data = JSON.stringify(body);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(data),
    "Cache-Control": "no-cache",
  });
  res.end(data);
}

/** @param {http.ServerResponse} res @param {number} code @param {string} body */
function text(res, code, body) {
  res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache" });
  res.end(body);
}
