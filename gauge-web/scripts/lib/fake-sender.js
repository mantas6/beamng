// @ts-check
// Shared by the dev sender scripts: a looping synthetic drive and the
// command-line / UDP send loop around it.
import dgram from "node:dgram";
import { parseArgs } from "node:util";

const RATIOS = [0, 7.2, 12.8, 19, 25.5, 32]; // km/h per 1000 rpm, per gear

/**
 * State of a 40 s looping drive at `t` seconds: engine off for the first
 * 3 s, then a slow speed wave between 0 and ~120 km/h.
 * @param {number} t
 */
export function fakeDrive(t) {
  const cycle = t % 40;
  const running = cycle >= 3;
  const kmh = running ? Math.max(0, 60 - 60 * Math.cos(((cycle - 3) / 37) * 2 * Math.PI)) : 0;
  let gear = 1;
  while (gear < RATIOS.length - 1 && kmh / RATIOS[gear] > 4.5) gear++;
  const rpm = running ? Math.max(800, (kmh / RATIOS[gear]) * 1000) : 0;
  const accelerating = running && cycle < 21.5;
  return {
    t,
    cycle,
    running,
    kmh,
    /** 0 = neutral (stopped), else 1..5 */
    gear: running && kmh > 0.5 ? gear : 0,
    rpm,
    accelerating,
    blink: t % 0.7 < 0.35,
    boost: accelerating ? 0.4 * Math.min(1, rpm / 4000) : 0,
    waterTemp: Math.min(90, 40 + t * 2),
    oilTemp: Math.min(95, 35 + t * 1.8),
    /** outside air, C: 13..17 over a 10 minute swing */
    ambientTemp: 15 + 2 * Math.sin((2 * Math.PI * t) / 600),
    fuel: 0.6 - (t / 3600) * 0.1,
    throttle: accelerating ? 0.6 : running ? 0.15 : 0,
    brake: running && !accelerating && cycle > 32 ? 0.4 : 0,
    signalL: cycle > 25 && cycle < 30,
    highBeam: cycle > 10 && cycle < 18,
    handbrake: kmh < 1,
    /** cruise control set near the top speed, cancelled when the brake comes on */
    cruise: running && cycle >= 19 && cycle <= 32,
  };
}

/** @typedef {ReturnType<typeof fakeDrive>} DriveState */

/**
 * Parse --host/--port/--hz and send `packet(state)` until SIGINT/SIGTERM.
 * @param {object} opts
 * @param {string} opts.script   for the usage line
 * @param {string} opts.what     e.g. "OutGauge packets"
 * @param {number} opts.defaultPort
 * @param {(state: DriveState) => Buffer} opts.packet
 */
export function runSender({ script, what, defaultPort, packet }) {
  const { values: args } = parseArgs({
    options: {
      host: { type: "string", default: "127.0.0.1" },
      port: { type: "string", default: String(defaultPort) },
      hz: { type: "string", default: "60" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (args.help) {
    console.log(`Usage: node ${script} [--host <addr>] [--port <n>] [--hz <n>]

Sends synthetic ${what} (default 127.0.0.1:${defaultPort} at 60 Hz) until stopped.`);
    process.exit(0);
  }

  const port = Number(args.port);
  const hz = Number(args.hz);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !(hz > 0 && hz <= 1000)) {
    console.error("Invalid --port or --hz");
    process.exit(1);
  }

  const socket = dgram.createSocket("udp4");
  const started = performance.now();
  let sent = 0;

  console.log(`Sending ${what} to ${args.host}:${port} at ${hz} Hz (Ctrl+C to stop)`);
  const timer = setInterval(() => {
    const buf = packet(fakeDrive((performance.now() - started) / 1000));
    socket.send(buf, port, args.host, (err) => {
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
}
