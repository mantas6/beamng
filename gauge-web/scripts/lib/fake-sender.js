// @ts-check
// Shared by the dev sender scripts: synthetic drives, a model of how the game
// sends (graphics frames, its per-frame smoothing, its update-rate cap) and
// the command-line / UDP send loop around them.
import dgram from "node:dgram";
import { parseArgs } from "node:util";
import { GAME_SMOOTHING } from "../../public/js/dash/reconstruct.js";

const RATIOS = [0, 7.2, 12.8, 19, 25.5, 32]; // km/h per 1000 rpm, per gear

/**
 * State of a 40 s looping drive at `t` seconds: ignition at accessory for the
 * first 1.5 s, then on with the engine off until 3 s (cranking is not
 * simulated), then a slow speed wave between 0 and ~120 km/h.
 * @param {number} t
 */
export function fakeDrive(t) {
  const cycle = t % 40;
  const running = cycle >= 3;
  // 0 off, 1 accessory, 2 on, 3 starting
  const ignition = /** @type {0|1|2|3} */ (running || cycle >= 1.5 ? 2 : 1);
  const kmh = running ? Math.max(0, 60 - 60 * Math.cos(((cycle - 3) / 37) * 2 * Math.PI)) : 0;
  let gear = 1;
  while (gear < RATIOS.length - 1 && kmh / RATIOS[gear] > 4.5) gear++;
  const rpm = running ? Math.max(800, (kmh / RATIOS[gear]) * 1000) : 0;
  const accelerating = running && cycle < 21.5;
  return {
    t,
    cycle,
    ignition,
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

/** Length of the `gears` drive's loop, s. */
export const GEARS_LOOP_S = 30;

/**
 * The `gears` drive as [rpm, km/h, gear] every GEARS_STEP_S: idle,
 * pulling away, full throttle through the gears with 0.35 s upshifts to
 * 120 km/h, speed waves of +-10 km/h, braking at 6 m/s^2 with rev-matched
 * downshifts, rolling to a stop in neutral and a sharp blip of the throttle.
 */
const GEARS_STEP_S = 0.001;
const GEAR_RATIOS = [7.5, 13, 19, 25, 31]; // km/h per 1000 rpm
const GEAR_ACCEL = [3.6, 3.0, 2.4, 1.9, 1.5]; // m/s^2 at full throttle
const gearsTable = (() => {
  const smooth = (/** @type {number} */ u) => {
    const c = Math.min(1, Math.max(0, u));
    return c * c * (3 - 2 * c);
  };
  const n = Math.round(GEARS_LOOP_S / GEARS_STEP_S);
  const rows = new Float64Array((n + 1) * 3);
  let v = 0, gear = 0, rpm = 800, phase = "idle";
  let since = 0, shiftFrom = 0, brakeAt = 0, blipAt = 0;
  for (let i = 0; i <= n; i++) {
    const t = i * GEARS_STEP_S;
    const kmh = () => v * 3.6;
    const geared = () => (kmh() / GEAR_RATIOS[gear]) * 1000;
    switch (phase) {
      case "idle":
        if (t >= 1.5) [phase, since] = ["launch", t];
        break;
      case "launch": // clutch slipping while the car pulls away
        v += GEAR_ACCEL[0] * 0.8 * GEARS_STEP_S;
        rpm = Math.max(geared(), 800 + 1800 * smooth((t - since) / 0.6));
        if (t - since >= 0.6 && geared() >= rpm - 1) phase = "pull";
        break;
      case "pull":
        v += GEAR_ACCEL[gear] * GEARS_STEP_S;
        rpm = geared();
        if (kmh() > 118) [phase, since] = ["cruise", t];
        else if (rpm >= 6000) [phase, since, shiftFrom, gear] = ["upshift", t, rpm, gear + 1];
        break;
      case "upshift": // throttle off, clutch in
        v -= 0.4 * GEARS_STEP_S;
        rpm = shiftFrom + (geared() - shiftFrom) * smooth((t - since) / 0.35);
        if (t - since >= 0.35) phase = "pull";
        break;
      case "cruise": {
        const k = 120 + 10 * Math.sin((2 * Math.PI * (t - since)) / 4) * smooth(t - since);
        v = k / 3.6;
        rpm = geared();
        if (t - since >= 6) [phase, brakeAt] = ["brake", t];
        break;
      }
      case "brake":
        v -= 6 * smooth((t - brakeAt) / 0.3) * GEARS_STEP_S;
        rpm = geared();
        if (kmh() <= 40) phase = "coast";
        else if (rpm < 2200 && gear > 1) [phase, since, shiftFrom, gear] = ["downshift", t, rpm, gear - 1];
        break;
      case "downshift": // a quick blip to match the lower gear
        v -= 6 * GEARS_STEP_S;
        rpm = shiftFrom + (geared() - shiftFrom) * smooth((t - since) / 0.15);
        if (t - since >= 0.15) phase = "brake";
        break;
      case "coast": // clutch in: rolling to a stop, idling, then a blip
        v = Math.max(0, v - 4 * GEARS_STEP_S);
        rpm += (800 - rpm) * Math.min(1, GEARS_STEP_S / 0.25);
        if (v === 0 && !blipAt) blipAt = t + 0.8;
        if (blipAt && t >= blipAt) {
          const u = t - blipAt;
          rpm = u < 0.2 ? 800 + 4000 * smooth(u / 0.2) : 800 + 4000 * Math.exp(-(u - 0.2) / 0.18);
        }
        break;
    }
    rows[i * 3] = rpm;
    rows[i * 3 + 1] = v * 3.6;
    rows[i * 3 + 2] = phase === "coast" || phase === "idle" ? 0 : gear + 1;
  }
  return rows;
})();

/**
 * State of the `gears` drive at `t` seconds (loops every GEARS_LOOP_S): a
 * known, quickly changing rpm and speed for reviewing the needles; the other
 * fields as in fakeDrive with the engine running.
 * @param {number} t
 * @returns {DriveState}
 */
export function gearsDrive(t) {
  const lt = ((t % GEARS_LOOP_S) + GEARS_LOOP_S) % GEARS_LOOP_S;
  const x = lt / GEARS_STEP_S;
  const i = Math.min(Math.floor(x), gearsTable.length / 3 - 2);
  const f = x - i;
  const at = (/** @type {number} */ k) => gearsTable[i * 3 + k] + (gearsTable[(i + 1) * 3 + k] - gearsTable[i * 3 + k]) * f;
  const base = fakeDrive(lt + 10); // engine running, lamps in their daytime states
  const kmh = at(1);
  return {
    ...base,
    t,
    cycle: lt,
    running: true,
    kmh,
    rpm: at(0),
    gear: gearsTable[i * 3 + 2],
    handbrake: kmh < 1,
  };
}

/** Length of the `ignition` drive's loop, s. */
export const IGNITION_LOOP_S = 24;

/**
 * The `ignition` drive's key positions, [from s, ignition]: off, accessory,
 * on with the engine stopped for long enough to see the lamps that stay on
 * after the bulb check, starting, idling, off again; parked throughout.
 * @type {readonly [number, 0|1|2|3][]}
 */
export const IGNITION_STEPS = Object.freeze([[0, 0], [2, 1], [3, 2], [12, 3], [13, 2], [19, 0]]);
/** When the engine fires in the `ignition` drive, s: 0.8 s on the starter. */
const IGNITION_FIRES_S = 12.8;

/**
 * State of the `ignition` drive at `t` seconds (loops every IGNITION_LOOP_S):
 * a parked car through a key cycle (IGNITION_STEPS), for the lamps; the
 * engine idles from when it fires until the ignition goes off.
 * @param {number} t
 * @returns {DriveState}
 */
export function ignitionDrive(t) {
  const lt = ((t % IGNITION_LOOP_S) + IGNITION_LOOP_S) % IGNITION_LOOP_S;
  /** @type {0|1|2|3} */
  let ignition = 0;
  for (const [from, level] of IGNITION_STEPS) if (lt >= from) ignition = level;
  const running = ignition >= 2 && lt >= IGNITION_FIRES_S;
  const base = fakeDrive(lt + 10);
  return {
    ...base,
    t,
    cycle: lt,
    ignition,
    running,
    kmh: 0,
    gear: 0,
    rpm: running ? 800 : ignition === 3 ? 250 : 0,
    accelerating: false,
    boost: 0,
    throttle: 0,
    brake: 0,
    signalL: false,
    highBeam: false,
    handbrake: true,
    cruise: false,
  };
}

/** Drives selectable with --drive. */
export const DRIVES = Object.freeze({ loop: fakeDrive, gears: gearsDrive, ignition: ignitionDrive });

/**
 * When the game produces graphics frames: `next()` returns the time to the
 * next frame, ms. `fps` with a random +-`jitter` share of the frame time; every
 * `hitchEvery` s one frame takes `hitchMs` instead (a stall, e.g. while the
 * game loads terrain), `hitchMs` a number or [min, max].
 * @param {{ fps: number, jitter?: number, hitchEvery?: number, hitchMs?: number | [number, number], random?: () => number }} opts
 */
export function createFrameClock({ fps, jitter = 0, hitchEvery = 0, hitchMs = 300, random = Math.random }) {
  const frame = 1000 / fps;
  const [lo, hi] = Array.isArray(hitchMs) ? hitchMs : [hitchMs, hitchMs];
  let t = 0;
  let nextHitch = hitchEvery > 0 ? hitchEvery * 1000 : Infinity;
  return {
    next() {
      let dt = frame * (1 + jitter * (2 * random() - 1));
      if (t >= nextHitch) {
        dt = lo + (hi - lo) * random();
        nextHitch += hitchEvery * 1000;
      }
      t += dt;
      return dt;
    },
  };
}

/**
 * The game's update-rate cap for a UDP protocol filled from the graphics
 * step: a packet goes out on a frame when at least one tick of a fixed
 * `maxRate` grid has passed since the last one. Below `maxRate` frames/s
 * that is every frame; above it, frames are skipped.
 * @param {number} maxRate per second
 */
export function createSendGate(maxRate) {
  const period = 1000 / maxRate;
  let next = 0;
  return {
    /** @param {number} now ms since start */
    due(now) {
      const pending = Math.ceil((now - next) / period);
      if (pending <= 0) return false;
      next += period * pending;
      return true;
    },
  };
}

/**
 * The game's electrics smoothing of rpm and wheel speed: an exponential
 * smoother applied once per graphics frame (so its lag in time grows as the
 * frame rate drops). Call `step` once per frame.
 */
export function createGameSmoother() {
  /** @type {{ rpm: number, kmh: number } | null} */
  let s = null;
  return {
    /** @template {{ rpm: number, kmh: number }} T @param {T} state @returns {T} */
    step(state) {
      s = s === null
        ? { rpm: state.rpm, kmh: state.kmh }
        : { rpm: s.rpm + GAME_SMOOTHING * (state.rpm - s.rpm), kmh: s.kmh + GAME_SMOOTHING * (state.kmh - s.kmh) };
      return { ...state, rpm: s.rpm, kmh: s.kmh };
    },
  };
}

/**
 * Parse the options and send `packet(state)` until SIGINT/SIGTERM, timed
 * like the game: one chance per graphics frame, capped at --hz.
 * @param {object} opts
 * @param {string} opts.script   for the usage line
 * @param {string} opts.what     e.g. "OutGauge packets"
 * @param {number} opts.defaultPort
 * @param {number} [opts.defaultHz]  the default of --hz
 * @param {Record<string, string>} [opts.flags]  extra on/off options of this sender, name -> help text
 * @param {(state: DriveState, flags: Record<string, boolean>) => Buffer | Buffer[]} opts.packet  gets the extra options' values; an
 *   array is sent as one datagram each
 */
export function runSender({ script, what, defaultPort, defaultHz = 60, flags = {}, packet }) {
  const { values: args } = parseArgs({
    options: {
      ...Object.fromEntries(Object.keys(flags).map((name) => [name, { type: "boolean", default: false }])),
      host: { type: "string", default: "127.0.0.1" },
      port: { type: "string", default: String(defaultPort) },
      hz: { type: "string", default: String(defaultHz) },
      fps: { type: "string", default: "60" },
      jitter: { type: "string", default: "0" },
      "hitch-every": { type: "string", default: "0" },
      "hitch-ms": { type: "string", default: "300" },
      drive: { type: "string", default: "loop" },
      raw: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (args.help) {
    console.log(`Usage: node ${script} [options]

Sends synthetic ${what} until stopped, timed like the game: at most one packet
per graphics frame, capped at --hz, with rpm and speed smoothed per frame as
the game does.

  --host <addr>        destination (default 127.0.0.1)
  --port <n>           destination port (default ${defaultPort})
  --hz <n>             the game's update-rate cap (default ${defaultHz})
  --fps <n>            graphics frame rate (default 60)
  --jitter <0..0.9>    random frame-time variation, share of a frame (default 0)
  --hitch-every <s>    a stall every this many seconds (default 0 = none)
  --hitch-ms <ms>      stall length, or a range such as 250-400 (default 300)
  --drive <name>       loop: slow 40 s drive with lamps; gears: a 30 s run
                       through the gears with shifts and blips; ignition: a
                       parked 24 s key cycle (off, accessory, on with the
                       engine stopped, start, idle, off) (default loop)
  --raw                send rpm and speed without the game's smoothing${Object.entries(flags).map(([name, help]) => `\n  --${name.padEnd(19)}${help}`).join("")}`);
    process.exit(0);
  }

  /** @type {Record<string, boolean>} */
  const flagValues = Object.fromEntries(Object.keys(flags).map((name) => [name, /** @type {Record<string, unknown>} */ (args)[name] === true]));
  const port = Number(args.port);
  const hz = Number(args.hz);
  const fps = Number(args.fps);
  const jitter = Number(args.jitter);
  const hitchEvery = Number(args["hitch-every"]);
  const hitchMs = args["hitch-ms"].split("-").map(Number);
  const drive = DRIVES[/** @type {keyof typeof DRIVES} */ (args.drive)];
  const bad = [
    !Number.isInteger(port) || port < 1 || port > 65535 ? "--port" : "",
    !(hz > 0 && hz <= 1000) ? "--hz" : "",
    !(fps > 0 && fps <= 1000) ? "--fps" : "",
    !(jitter >= 0 && jitter <= 0.9) ? "--jitter" : "",
    !(hitchEvery >= 0) ? "--hitch-every" : "",
    hitchMs.length > 2 || !hitchMs.every((ms) => ms >= 0 && ms <= 10_000) ? "--hitch-ms" : "",
    drive ? "" : "--drive",
  ].filter(Boolean);
  if (bad.length) {
    console.error(`Invalid ${bad.join(", ")} (see --help)`);
    process.exit(1);
  }

  const socket = dgram.createSocket("udp4");
  const frames = createFrameClock({ fps, jitter, hitchEvery, hitchMs: /** @type {[number, number]} */ ([hitchMs[0], hitchMs.at(-1)]) });
  const gate = createSendGate(hz);
  const smoother = createGameSmoother();
  const started = performance.now();
  let frameAt = 0;
  let sent = 0;
  /** @type {ReturnType<typeof setTimeout>} */
  let timer;

  const stalls = hitchEvery > 0 ? `, a ${args["hitch-ms"]} ms stall every ${hitchEvery} s` : "";
  console.log(`Sending ${what} to ${args.host}:${port}: ${fps} frames/s` +
    `${jitter ? ` +-${Math.round(jitter * 100)}%` : ""}${stalls}, at most ${hz}/s, drive "${args.drive}"` +
    `${args.raw ? ", unsmoothed" : ""}${Object.keys(flags).filter((name) => flagValues[name]).map((name) => `, --${name}`).join("")} (Ctrl+C to stop)`);

  function frame() {
    // The game's state at this frame, smoothed as the game's electrics do once per frame.
    const now = performance.now() - started;
    const state = drive(now / 1000);
    const smoothed = smoother.step(state);
    if (gate.due(now)) {
      for (const datagram of [packet(args.raw ? state : smoothed, flagValues)].flat()) {
        socket.send(datagram, port, args.host, (err) => {
          if (err) console.error(`send failed: ${err.message}`);
        });
        sent++;
      }
    }
    frameAt += frames.next();
    timer = setTimeout(frame, Math.max(0, frameAt - (performance.now() - started)));
  }
  frame();

  function stop() {
    clearTimeout(timer);
    socket.close();
    console.log(`\nsent ${sent} packets`);
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
