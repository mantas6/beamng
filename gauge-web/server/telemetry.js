// @ts-check

/**
 * @typedef {"mod" | "outgauge" | "demo"} SourceName
 *
 * @typedef {object} Lamps
 * Each lamp is true/false, or null when the source cannot report it.
 * @property {boolean|null} signalL
 * @property {boolean|null} signalR
 * @property {boolean|null} hazard
 * @property {boolean|null} lowBeam
 * @property {boolean|null} highBeam
 * @property {boolean|null} fog
 * @property {boolean|null} handbrake
 * @property {boolean|null} oil
 * @property {boolean|null} battery
 * @property {boolean|null} checkEngine
 * @property {boolean|null} lowFuel
 * @property {boolean|null} abs
 * @property {boolean|null} tc
 * @property {boolean|null} cruise     cruise control engaged (holding a set speed)
 * @property {boolean|null} oilLevel   engine oil level below the engine's minimum safe amount
 * @property {boolean|null} doorAjar   a door is open (its latch is not closed)
 * @property {boolean|null} brakeFault a brake has failed or is fading from heat (the dashboard
 *                                     lights the brake lamp for it as for the parking brake)
 * @property {boolean|null} engineFault engine damage an engine control unit would detect (the
 *                                     dashboard lights check engine for it too)
 * @property {boolean|null} tyre       a tyre is flat or losing air
 * @property {boolean|null} fourWd     part-time four-wheel drive engaged
 * @property {boolean|null} lowRange   the transfer case is in low range
 * @property {boolean|null} escOff     stability control switched off or failed
 *
 * @typedef {object} Frame
 * The normalised frame sent to browsers. Contract version `v`.
 * @property {1} v
 * @property {number} t                 server timestamp, ms since epoch: when the frame was
 *                                      emitted, normally the moment its packet arrived (the
 *                                      dashboard reads sample intervals from it). Never steps
 *                                      back, so it can differ from the system clock once that
 *                                      has been adjusted
 * @property {SourceName|null} source   null = nothing is sending
 * @property {number} speed             km/h, >= 0
 * @property {number} rpm
 * @property {number|null} maxRpm       engine rev limit; null when unknown
 * @property {number|null} idleRpm
 * @property {number} fuel              0..1
 * @property {number} waterTemp         deg C
 * @property {number} oilTemp           deg C
 * @property {number|null} ambientTemp  outside air temperature, deg C (-60..70)
 * @property {number} boost             bar
 * @property {string} gear              "R", "N", "1".."9", "P", "D", ...
 * @property {number} throttle          0..1
 * @property {number} brake             0..1
 * @property {number} clutch            0..1
 * @property {number|null} odometer     km
 * @property {0|1|2|3|null} ignition    0 off, 1 accessory, 2 on, 3 starter
 * @property {boolean|null} engineRunning
 * @property {string|null} fuelType     "gasoline", "diesel", "electric", ...
 * @property {string|null} vehicle
 * @property {Lamps} lamps
 *
 * @typedef {Partial<Omit<Frame, "lamps">> & { lamps?: Partial<Lamps> }} PartialFrame
 * What sources push: any subset of frame fields.
 */

export const FRAME_VERSION = 1;

/** Sources in priority order, highest first. */
/** @type {readonly SourceName[]} */
export const SOURCES = Object.freeze(["mod", "outgauge", "demo"]);

export const LAMP_KEYS = Object.freeze([
  "signalL", "signalR", "hazard", "lowBeam", "highBeam", "fog", "handbrake",
  "oil", "battery", "checkEngine", "lowFuel", "abs", "tc", "cruise", "oilLevel",
  "doorAjar", "brakeFault", "engineFault", "tyre", "fourWd", "lowRange", "escOff",
]);

/** @returns {Frame} */
export function emptyFrame() {
  /** @type {Record<string, null>} */
  const lamps = {};
  for (const key of LAMP_KEYS) lamps[key] = null;
  return {
    v: FRAME_VERSION,
    t: 0,
    source: null,
    speed: 0,
    rpm: 0,
    maxRpm: null,
    idleRpm: null,
    fuel: 0,
    waterTemp: 0,
    oilTemp: 0,
    ambientTemp: null,
    boost: 0,
    gear: "N",
    throttle: 0,
    brake: 0,
    clutch: 0,
    odometer: null,
    ignition: null,
    engineRunning: null,
    fuelType: null,
    vehicle: null,
    lamps: /** @type {Lamps} */ (/** @type {unknown} */ (lamps)),
  };
}

const clamp01 = (/** @type {number} */ x) => Math.min(1, Math.max(0, x));
const isNum = (/** @type {unknown} */ x) => typeof x === "number" && Number.isFinite(x);

/** Range of `ambientTemp`, deg C: wider than any weather a road car meets. */
export const AMBIENT_RANGE = Object.freeze({ min: -60, max: 70 });

/** @type {Record<string, (value: unknown, prev: any) => any>} */
const FIELDS = {
  speed: (x, p) => (isNum(x) ? Math.max(0, /** @type {number} */ (x)) : p),
  rpm: (x, p) => (isNum(x) ? Math.max(0, /** @type {number} */ (x)) : p),
  maxRpm: (x, p) => (x === null || (isNum(x) && /** @type {number} */ (x) > 0) ? x : p),
  idleRpm: (x, p) => (x === null || (isNum(x) && /** @type {number} */ (x) >= 0) ? x : p),
  fuel: (x, p) => (isNum(x) ? clamp01(/** @type {number} */ (x)) : p),
  waterTemp: (x, p) => (isNum(x) ? x : p),
  oilTemp: (x, p) => (isNum(x) ? x : p),
  ambientTemp: (x, p) =>
    x === null ? x : isNum(x) ? Math.min(AMBIENT_RANGE.max, Math.max(AMBIENT_RANGE.min, /** @type {number} */ (x))) : p,
  boost: (x, p) => (isNum(x) ? x : p),
  gear: (x, p) => (typeof x === "string" || isNum(x) ? String(x) : p),
  throttle: (x, p) => (isNum(x) ? clamp01(/** @type {number} */ (x)) : p),
  brake: (x, p) => (isNum(x) ? clamp01(/** @type {number} */ (x)) : p),
  clutch: (x, p) => (isNum(x) ? clamp01(/** @type {number} */ (x)) : p),
  odometer: (x, p) => (x === null || (isNum(x) && /** @type {number} */ (x) >= 0) ? x : p),
  ignition: (x, p) => (x === null || x === 0 || x === 1 || x === 2 || x === 3 ? x : p),
  engineRunning: (x, p) => (x === null || typeof x === "boolean" ? x : p),
  fuelType: (x, p) => (x === null || typeof x === "string" ? x : p),
  vehicle: (x, p) => (x === null || typeof x === "string" ? x : p),
};

/**
 * Merge a partial frame from a source onto a previous frame. Unknown keys and
 * values of the wrong type are ignored (the previous value is kept); numbers
 * are clamped to their documented ranges. Returns a new object.
 * `v`, `t` and `source` are owned by the hub and never taken from `partial`.
 *
 * @param {PartialFrame | Record<string, unknown>} partial
 * @param {Frame} [base]
 * @returns {Frame}
 */
export function normalise(partial, base = emptyFrame()) {
  const out = { ...base, lamps: { ...base.lamps } };
  if (!partial || typeof partial !== "object") return out;
  const src = /** @type {Record<string, unknown>} */ (partial);
  for (const [key, coerce] of Object.entries(FIELDS)) {
    if (key in src) /** @type {any} */ (out)[key] = coerce(src[key], /** @type {any} */ (out)[key]);
  }
  const lamps = src.lamps;
  if (lamps && typeof lamps === "object") {
    for (const key of LAMP_KEYS) {
      const value = /** @type {Record<string, unknown>} */ (lamps)[key];
      if (value === null || typeof value === "boolean") /** @type {any} */ (out.lamps)[key] = value;
    }
  }
  return out;
}

/**
 * @typedef {object} Clock
 * @property {() => number} now
 * @property {(fn: () => void, ms: number) => any} setTimeout
 * @property {(handle: any) => void} clearTimeout
 *
 * @typedef {object} SourceStats
 * @property {boolean} alive    pushed within the stale window
 * @property {number|null} lastSeen  ms timestamp of the last push
 * @property {number|null} ageMs
 * @property {number} rate      pushes in the last second
 * @property {number} packets   total pushes since start
 *
 * @typedef {object} HubStats
 * @property {SourceName|null} active
 * @property {number} emitRate  frames emitted in the last second
 * @property {Record<SourceName, SourceStats>} sources
 */

/** Emit-rate limit: frames the token bucket can hold, and the minimum spacing in frame intervals. */
const BURST = 2;
const MIN_SPACING = 0.75;

/**
 * Epoch-like ms that only ever move forward. `Date.now()` follows the system
 * clock, and when time sync sets that back the emit limiter would wait for it
 * to catch up, sending nothing for as long as the clock was ahead.
 * @type {Clock}
 */
const realClock = {
  now: () => Math.round(performance.timeOrigin + performance.now()),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h),
};

/**
 * Telemetry hub. Sources push partial frames with `push(name, partial)`; the
 * hub keeps one merged frame per source, picks the highest-priority source
 * that is alive, and emits the latest state to subscribers at most `maxFps`
 * times per second on average (bursts are coalesced, never queued). With no
 * live source it emits `source: null` frames at `idleHz`.
 *
 * A push is emitted at once when the rate allows it. The limit is a token
 * bucket (`maxFps` tokens per second, room for BURST) plus a minimum spacing
 * of MIN_SPACING frame intervals, so a source sending at about `maxFps`
 * with some jitter is passed through without waiting, while a faster one is
 * cut down to `maxFps` and the newest state always goes out.
 *
 * @param {object} [opts]
 * @param {Clock} [opts.clock]
 * @param {number} [opts.staleMs]  a source is dead after this long without a push
 * @param {number} [opts.maxFps]
 * @param {number} [opts.idleHz]
 */
export function createHub({ clock = realClock, staleMs = 1000, maxFps = 60, idleHz = 2 } = {}) {
  const minInterval = 1000 / maxFps;
  const minSpacing = MIN_SPACING * minInterval;
  const idleInterval = 1000 / idleHz;

  /** @type {Map<SourceName, { frame: Frame, lastSeen: number, packets: number, recent: number[] }>} */
  const sources = new Map();
  /** @type {Set<(frame: Frame) => void>} */
  const subscribers = new Set();
  /** @type {number[]} */
  const recentEmits = [];
  /** @type {Frame|null} */
  let latest = null;
  let lastEmit = -Infinity;
  let tokens = BURST;
  let tokensAt = clock.now();
  let flushTimer = null;
  let idleTimer = null;
  let running = false;

  /** @param {number[]} times @param {number} now */
  function prune(times, now) {
    while (times.length && times[0] <= now - 1000) times.shift();
  }

  /** @param {number} now @returns {SourceName|null} */
  function activeAt(now) {
    for (const name of SOURCES) {
      const s = sources.get(name);
      if (s && now - s.lastSeen <= staleMs) return name;
    }
    return null;
  }

  /** @param {number} now */
  function refill(now) {
    tokens = Math.min(BURST, tokens + (now - tokensAt) / minInterval);
    tokensAt = now;
  }

  function flush() {
    flushTimer = null;
    const now = clock.now();
    refill(now);
    tokens = Math.max(0, tokens - 1);
    const active = activeAt(now);
    const base = active ? /** @type {any} */ (sources.get(active)).frame : emptyFrame();
    /** @type {Frame} */
    const frame = { ...base, lamps: { ...base.lamps }, v: FRAME_VERSION, t: now, source: active };
    latest = frame;
    lastEmit = now;
    recentEmits.push(now);
    prune(recentEmits, now);
    for (const fn of subscribers) {
      try {
        fn(frame);
      } catch (err) {
        console.error("telemetry subscriber failed:", err);
      }
    }
  }

  function schedule() {
    if (flushTimer || !running) return;
    const now = clock.now();
    refill(now);
    const wait = Math.max(lastEmit + minSpacing - now, (1 - tokens) * minInterval);
    if (wait <= 0) flush();
    // Timers have whole-ms resolution; round up so we never exceed the rate.
    else flushTimer = clock.setTimeout(flush, Math.ceil(wait));
  }

  function idleTick() {
    const now = clock.now();
    if (!flushTimer && activeAt(now) === null && now - lastEmit >= idleInterval - 1) flush();
    idleTimer = clock.setTimeout(idleTick, idleInterval);
  }

  return {
    /**
     * Merge a partial frame from `name` and schedule an emit.
     * @param {SourceName} name
     * @param {PartialFrame} partial
     */
    push(name, partial) {
      if (!SOURCES.includes(name)) throw new Error(`unknown telemetry source "${name}"`);
      const now = clock.now();
      let s = sources.get(name);
      if (!s) {
        s = { frame: emptyFrame(), lastSeen: now, packets: 0, recent: [] };
        sources.set(name, s);
      }
      s.frame = normalise(partial, s.frame);
      s.lastSeen = now;
      s.packets++;
      s.recent.push(now);
      prune(s.recent, now);
      if (activeAt(now) === name) schedule();
    },

    /**
     * Forget a source's merged state (e.g. when it is disabled or the vehicle changes).
     * @param {SourceName} name
     */
    reset(name) {
      sources.delete(name);
    },

    /**
     * @param {(frame: Frame) => void} fn
     * @returns {() => void} unsubscribe
     */
    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },

    /** Last emitted frame, or null before the first emit. */
    latest() {
      return latest;
    },

    /** @returns {SourceName|null} */
    activeSource() {
      return activeAt(clock.now());
    },

    /** @returns {HubStats} */
    stats() {
      const now = clock.now();
      prune(recentEmits, now);
      const out = /** @type {Record<SourceName, SourceStats>} */ ({});
      for (const name of SOURCES) {
        const s = sources.get(name);
        if (s) prune(s.recent, now);
        out[name] = {
          alive: !!s && now - s.lastSeen <= staleMs,
          lastSeen: s ? s.lastSeen : null,
          ageMs: s ? now - s.lastSeen : null,
          rate: s ? s.recent.length : 0,
          packets: s ? s.packets : 0,
        };
      }
      return { active: activeAt(now), emitRate: recentEmits.length, sources: out };
    },

    start() {
      if (running) return;
      running = true;
      idleTick();
    },

    stop() {
      running = false;
      if (flushTimer) clock.clearTimeout(flushTimer);
      if (idleTimer) clock.clearTimeout(idleTimer);
      flushTimer = idleTimer = null;
    },
  };
}

/** @typedef {ReturnType<typeof createHub>} Hub */
