#!/usr/bin/env node
// @ts-check
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createHttpServer, listenUrls } from "./http.js";
import { createSettingsStore } from "./settings.js";
import { createDemoSource } from "./sources/demo.js";
import { createModSource } from "./sources/mod.js";
import { createOutGaugeSource } from "./sources/outgauge.js";
import { createHub } from "./telemetry.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

const { values: args } = parseArgs({
  options: {
    port: { type: "string" },
    host: { type: "string" },
    demo: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (args.help) {
  console.log(`gauge-web ${version}

Usage: node server/index.js [--port <n>] [--host <addr>] [--demo]

  --port <n>     HTTP port for this run (also: PORT env var)
  --host <addr>  HTTP listen address for this run (default from settings: 0.0.0.0)
  --demo         run the built-in demo drive regardless of settings

Settings are stored in $GAUGE_WEB_DATA_DIR/settings.json (default ./data).`);
  process.exit(0);
}

const settings = createSettingsStore();
const portArg = args.port ?? process.env.PORT;
const port = portArg !== undefined ? Number(portArg) : settings.get().http.port;
const host = args.host ?? settings.get().http.host;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`Invalid port "${portArg}"`);
  process.exit(1);
}

const hub = createHub();
hub.start();

const demo = createDemoSource({ hub });
const applyDemo = () => (args.demo || settings.get().demo ? demo.start() : demo.stop());
applyDemo();
settings.onChange(applyDemo);

// UDP sources bind on start and follow their settings live.
const listeners = {
  mod: createModSource({ hub, settings }),
  outgauge: createOutGaugeSource({ hub, settings }),
};

const startedAt = Date.now();
const server = createHttpServer({
  hub,
  settings,
  publicDir: path.join(root, "public"),
  status: () => ({
    version,
    uptimeS: Math.round((Date.now() - startedAt) / 1000),
    http: { host, port },
    urls: listenUrls(host, port),
    demo: { running: demo.running, forced: args.demo },
    listeners: Object.fromEntries(Object.entries(listeners).map(([name, l]) => [name, l.state()])),
  }),
});

server.on("error", (err) => {
  console.error(`HTTP server error: ${err.message}`);
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`gauge-web ${version} listening on ${host}:${port}${args.demo ? " (demo forced on)" : ""}`);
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
  server.closeClients();
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
