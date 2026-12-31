#!/usr/bin/env node
// @ts-check
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError, USAGE, parseConfig } from "./config.js";
import { createHttpServer, listenUrls } from "./http.js";
import { createNavState } from "./nav.js";
import { createSettingsStore } from "./settings.js";
import { createDemoSource } from "./sources/demo.js";
import { createModSource } from "./sources/mod.js";
import { createOutGaugeSource } from "./sources/outgauge.js";
import { createHub } from "./telemetry.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

/** @type {import("./config.js").Config} */
let config;
try {
  config = parseConfig(process.argv.slice(2), process.env);
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  console.error(`${err.message}\n\n${USAGE}`);
  process.exit(1);
}

if (config.help) {
  console.log(`gauge-web ${version}\n\n${USAGE}`);
  process.exit(0);
}

const { host, port } = config;
const settings = createSettingsStore();

const hub = createHub();
hub.start();
const nav = createNavState();
nav.start();

const demo = createDemoSource({ hub, nav });
const applyDemo = () => (config.demo || settings.get().demo ? demo.start() : demo.stop());
applyDemo();
settings.onChange(applyDemo);

// UDP sources bind on start and follow their enabled setting live.
const listeners = {
  mod: createModSource({ hub, nav, settings, port: config.modPort }),
  outgauge: createOutGaugeSource({ hub, settings, port: config.outgaugePort }),
};

const server = createHttpServer({
  hub,
  nav,
  settings,
  publicDir: path.join(root, "public"),
  status: () => ({
    version,
    uptimeS: Math.round(process.uptime()),
    http: { host, port },
    urls: listenUrls(host, port),
    demo: { running: demo.running, forced: config.demo },
    listeners: Object.fromEntries(Object.entries(listeners).map(([name, l]) => [name, l.state()])),
  }),
});

server.on("error", (err) => {
  console.error(`HTTP server error: ${err.message}`);
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`gauge-web ${version} listening on ${host}:${port}${config.demo ? " (demo forced on)" : ""}`);
  console.log("Open the dashboard at:");
  for (const url of listenUrls(host, port)) console.log(`  ${url}`);
});

let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received, shutting down`);
  demo.stop();
  for (const listener of Object.values(listeners)) listener.close();
  hub.stop();
  nav.stop();
  server.closeClients();
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
