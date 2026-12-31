// @ts-check
import { createRouteAssembler } from "./sources/nav.js";

/**
 * @typedef {import("./sources/nav.js").NavMessage} NavMessage
 * @typedef {import("./sources/nav.js").NavState} NavState
 * @typedef {import("./sources/nav.js").Route} Route
 * @typedef {import("./telemetry.js").Clock} Clock
 *
 * @typedef {"mod" | "demo"} NavSourceName
 *
 * @typedef {object} NavEvent
 * What browsers get as `nav` events. Contract version `v`. While not `live`
 * the position, `gps` and `routeId` are null.
 * @property {1} v
 * @property {number} t                   server time, ms since epoch: when the state arrived (while not
 *                                        live: now). Never steps back
 * @property {boolean} live               a source is sending
 * @property {NavSourceName|null} source
 * @property {number|null} lat            degrees
 * @property {number|null} lon
 * @property {number|null} heading        degrees clockwise from true north, 0 <= h < 360
 * @property {number} speed               m/s
 * @property {boolean} camera             free camera or 3D map: no car position
 * @property {import("./sources/nav.js").NavGps|null} gps
 * @property {number|null} routeId        id of the route sent last as a `route` event
 * @property {boolean} routePending       the game names a route that has not completely arrived yet
 *
 * @typedef {{ id: number } & Route} RouteEvent
 *
 * @typedef {object} NavSubscriber
 * @property {(nav: NavEvent) => void} [onNav]
 * @property {(route: RouteEvent|null) => void} [onRoute]  always called before the nav event that names the route
 *
 * @typedef {object} NavStats
 * @property {boolean} live
 * @property {NavSourceName|null} source
 * @property {number} packets               valid datagrams of the source (while not live: of the one heard last)
 * @property {number|null} lastPacketAgeMs
 * @property {number|null} routeId
 * @property {number} routePoints
 * @property {boolean} routePending
 */

export const NAV_EVENT_VERSION = 1;

/** Sources in priority order, highest first. @type {readonly NavSourceName[]} */
export const NAV_SOURCES = Object.freeze(["mod", "demo"]);

/**
 * Smallest gap between two nav events, as a share of the average one: a
 * source at just the maximum rate passes through although it jitters.
 */
const MIN_SPACING = 0.75;

/** Epoch-like ms that only move forward, as for the telemetry hub. @type {Clock} */
const realClock = {
  now: () => Math.round(performance.timeOrigin + performance.now()),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h),
};

/**
 * Navigation state: position and planned route per source, of which the
 * highest-priority live one is shown. `push(name, message)` takes decoded
 * datagrams; subscribers get `onNav` at most `maxHz` times in any second and
 * at least every `idleMs`, and `onRoute` whenever the route changes.
 *
 * When everything falls silent the last route stays for `keepRouteMs`, so a
 * stall of the game does not take it off the map.
 *
 * @param {object} [opts]
 * @param {Clock} [opts.clock]
 * @param {number} [opts.staleMs]      a source is dead after this long without a state
 * @param {number} [opts.keepRouteMs]
 * @param {number} [opts.maxHz]
 * @param {number} [opts.idleMs]       a little under the promised second, for late timers
 */
export function createNavState({ clock = realClock, staleMs = 3000, keepRouteMs = 60_000, maxHz = 10, idleMs = 900 } = {}) {
  const minSpacing = (MIN_SPACING * 1000) / maxHz;

  /**
   * @typedef {object} Source
   * @property {NavState|null} state
   * @property {number} lastState   ms of the last state, which is what keeps a source live
   * @property {number} lastPacket  ms of the last datagram of any kind
   * @property {number} packets
   * @property {ReturnType<typeof createRouteAssembler>} routes
   */
  /** @type {Map<NavSourceName, Source>} */
  const sources = new Map();
  /** @type {Set<NavSubscriber>} */
  const subscribers = new Set();
  /** The route sent last. @type {{ source: Source, route: Route, event: RouteEvent } | null} */
  let shown = null;
  /** Times of the nav events in the last second. @type {number[]} */
  const recent = [];
  let lastEmit = -Infinity;
  let lastT = 0;
  let dirty = false;
  /** @type {any} */
  let timer = null;
  let running = false;

  /** @param {number} now @returns {NavSourceName|null} */
  function activeAt(now) {
    for (const name of NAV_SOURCES) {
      const s = sources.get(name);
      if (s && now - s.lastState <= staleMs) return name;
    }
    return null;
  }

  /** @param {"onNav"|"onRoute"} kind @param {any} event */
  function notify(kind, event) {
    for (const subscriber of subscribers) {
      try {
        subscriber[kind]?.(event);
      } catch (err) {
        console.error("nav subscriber failed:", err);
      }
    }
  }

  /** Work out the route to show and announce it if it changed. @param {number} now */
  function syncRoute(now) {
    for (const s of sources.values()) if (now - s.lastState > keepRouteMs && s.state) s.routes.clear();
    const active = activeAt(now);
    let source = active && /** @type {Source} */ (sources.get(active));
    // Nothing live: keep what is shown while its source still has it.
    if (!source && shown && [...sources.values()].includes(shown.source)) source = shown.source;
    const route = source ? source.routes.current() : null;
    if (route === (shown?.route ?? null)) return;
    const id = source?.state?.route?.id;
    shown = source && route && id !== undefined ? { source, route, event: { id, ...route } } : null;
    notify("onRoute", shown?.event ?? null);
  }

  /** @param {number} now @returns {NavEvent} */
  function eventAt(now) {
    const source = activeAt(now);
    const s = source && sources.get(source);
    const state = s ? s.state : null;
    lastT = Math.max(lastT, s ? s.lastState : now);
    return {
      v: NAV_EVENT_VERSION,
      t: lastT,
      live: source !== null,
      source,
      lat: state?.lat ?? null,
      lon: state?.lon ?? null,
      heading: state?.heading ?? null,
      speed: state?.speed ?? 0,
      camera: state?.camera ?? false,
      gps: state?.gps ?? null,
      routeId: source && shown ? shown.event.id : null,
      routePending: s ? s.routes.pending() : false,
    };
  }

  /** How long the rate limit holds the next nav event back, ms. @param {number} now */
  function limitedFor(now) {
    while (recent.length && recent[0] <= now - 1000) recent.shift();
    const full = recent.length >= maxHz ? recent[recent.length - maxHz] + 1000 : -Infinity;
    return Math.max(lastEmit + minSpacing, full) - now;
  }

  /** @param {number} now */
  function emit(now) {
    syncRoute(now);
    dirty = false;
    lastEmit = now;
    recent.push(now);
    notify("onNav", eventAt(now));
    arm();
  }

  function tick() {
    timer = null;
    const now = clock.now();
    if (limitedFor(now) > 0) arm();
    else emit(now);
  }

  /** Set the timer for the next nav event: a held-back one, the moment the source goes stale, or the idle repeat. */
  function arm() {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
    if (!running) return;
    const now = clock.now();
    let wait = limitedFor(now);
    if (!dirty) {
      const active = activeAt(now);
      const s = active && sources.get(active);
      const staleIn = s ? s.lastState + staleMs + 1 - now : Infinity;
      wait = Math.max(wait, Math.min(lastEmit + idleMs - now, staleIn));
    }
    // Timers have whole-ms resolution; round up so we never exceed the rate.
    timer = clock.setTimeout(tick, Math.max(0, Math.ceil(wait)));
  }

  /** Something in the nav event changed: send it as soon as the rate allows. */
  function changed() {
    if (!running) return;
    dirty = true;
    const now = clock.now();
    if (limitedFor(now) <= 0) emit(now);
    else arm();
  }

  /** The state now: what a new client starts from. @returns {{ nav: NavEvent, route: RouteEvent|null }} */
  function current() {
    const now = clock.now();
    syncRoute(now);
    return { nav: eventAt(now), route: shown?.event ?? null };
  }

  return {
    current,

    /**
     * Take a decoded datagram from `name`.
     * @param {NavSourceName} name
     * @param {NavMessage} message
     */
    push(name, message) {
      if (!NAV_SOURCES.includes(name)) throw new Error(`unknown nav source "${name}"`);
      const now = clock.now();
      let s = sources.get(name);
      if (!s) {
        s = { state: null, lastState: -Infinity, lastPacket: now, packets: 0, routes: createRouteAssembler() };
        sources.set(name, s);
      }
      s.lastPacket = now;
      s.packets++;
      let news = true;
      if (message.type === "state") {
        s.state = message.state;
        s.lastState = now;
        s.routes.expect(message.state.route);
      } else {
        news = s.routes.add(message.chunk);
      }
      if (!news || activeAt(now) !== name) return;
      // The route is not rate-limited: it changes rarely and nothing repeats it.
      syncRoute(now);
      changed();
    },

    /**
     * Forget a source (e.g. when its listener is closed).
     * @param {NavSourceName} name
     */
    reset(name) {
      if (!sources.delete(name)) return;
      syncRoute(clock.now());
      changed();
    },

    /**
     * @param {NavSubscriber} subscriber
     * @returns {() => void} unsubscribe
     */
    subscribe(subscriber) {
      subscribers.add(subscriber);
      return () => subscribers.delete(subscriber);
    },

    /** @returns {NavStats} */
    stats() {
      const { nav, route } = current();
      const heard = [...sources.values()].sort((a, b) => b.lastPacket - a.lastPacket)[0];
      const s = nav.source ? sources.get(nav.source) : heard;
      return {
        live: nav.live,
        source: nav.source,
        packets: s ? s.packets : 0,
        lastPacketAgeMs: s ? clock.now() - s.lastPacket : null,
        routeId: nav.routeId,
        routePoints: nav.live && route ? route.points.length : 0,
        routePending: nav.routePending,
      };
    },

    start() {
      if (running) return;
      running = true;
      emit(clock.now());
    },

    stop() {
      running = false;
      arm();
    },
  };
}

/** @typedef {ReturnType<typeof createNavState>} Nav */
