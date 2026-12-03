#!/usr/bin/env node
// @ts-check
// Dev tool: sends synthetic OutGauge packets, as BeamNG would, so the
// outgauge source can be tested without the game.
import dgram from "node:dgram";
import { parseArgs } from "node:util";
import { DL, encodeOutGauge } from "../server/sources/outgauge.js";

const { values: args } = parseArgs({
  options: {
    host: { type: "string", default: "127.0.0.1" },
    port: { type: "string", default: "4444" },
    hz: { type: "string", default: "60" },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (args.help) {
  console.log(`Usage: node scripts/send-outgauge.js [--host <addr>] [--port <n>] [--hz <n>]

Sends synthetic OutGauge packets (default 127.0.0.1:4444 at 60 Hz) until stopped.`);
  process.exit(0);
}

const port = Number(args.port);
const hz = Number(args.hz);
if (!Number.isInteger(port) || port < 1 || port > 65535 || !(hz > 0 && hz <= 1000)) {
  console.error("Invalid --port or --hz");
  process.exit(1);
}

// Lamps a typical BeamNG car reports (no shift light).
const FITTED = DL.FULLBEAM | DL.HANDBRAKE | DL.SIGNAL_L | DL.SIGNAL_R | DL.OILWARN | DL.BATTERY | DL.ABS | DL.TC;
const RATIOS = [0, 7.2, 12.8, 19, 25.5, 32]; // km/h per 1000 rpm, per gear

const socket = dgram.createSocket("udp4");
const started = performance.now();
let sent = 0;

function packet() {
  const t = (performance.now() - started) / 1000;
  const cycle = t % 40;
  // 0-3 s engine off, then a slow speed wave between 0 and ~120 km/h.
  const running = cycle >= 3;
  const kmh = running ? Math.max(0, 60 - 60 * Math.cos(((cycle - 3) / 37) * 2 * Math.PI)) : 0;
  let gear = 1;
  while (gear < RATIOS.length - 1 && kmh / RATIOS[gear] > 4.5) gear++;
  const rpm = running ? Math.max(800, (kmh / RATIOS[gear]) * 1000) : 0;
  const accelerating = running && cycle < 21.5;
  const blink = t % 0.7 < 0.35;
  let show = 0;
  if (!running) show |= DL.BATTERY | DL.OILWARN;
  if (kmh < 1) show |= DL.HANDBRAKE;
  if (cycle > 25 && cycle < 30 && blink) show |= DL.SIGNAL_L;
  if (cycle > 10 && cycle < 18) show |= DL.FULLBEAM;
  return encodeOutGauge({
    gear: running && kmh > 0.5 ? gear + 1 : 1,
    speed: kmh / 3.6 + (Math.random() - 0.5) * 0.02,
    rpm,
    turbo: accelerating ? 0.4 * Math.min(1, rpm / 4000) : 0,
    engTemp: Math.min(90, 40 + t * 2),
    fuel: 0.6 - (t / 3600) * 0.1,
    oilTemp: Math.min(95, 35 + t * 1.8),
    dashLights: FITTED,
    showLights: show,
    throttle: accelerating ? 0.6 : running ? 0.15 : 0,
    brake: running && !accelerating && cycle > 32 ? 0.4 : 0,
    clutch: 0,
  });
}

console.log(`Sending OutGauge packets to ${args.host}:${port} at ${hz} Hz (Ctrl+C to stop)`);
const timer = setInterval(() => {
  socket.send(packet(), port, args.host, (err) => {
    if (err) console.error(`send failed: ${err.message}`);
  });
  sent++;
}, 1000 / hz);

function stop() {
  clearInterval(timer);
  socket.close();
  console.log(`\nsent ${sent} packets`);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
