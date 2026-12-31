// @ts-check

/**
 * Navigation datagrams of the gauge-web BeamNG mod
 * (mods/gaugeweb/lua/ge/extensions/gaugewebNav.lua), sent to the same UDP
 * port as the instrument packets (mod.js) while the BeamNG.Earth level is
 * loaded. All integers little-endian.
 *
 *   off type      field
 *     0 char[4]   magic "GWNV"
 *     4 uint8     version (1)
 *     5 uint8     type: 1 state, 2 route chunk
 *     6 uint16    reserved (0)
 *
 * A state datagram is the header and one UTF-8 JSON object (NavState). The
 * planned route is too large for a datagram: it is one UTF-8 JSON text (Route)
 * cut into chunks of NAV_CHUNK_BYTES, the last one shorter:
 *
 *     8 uint32    route id
 *    12 uint16    chunk index, 0-based
 *    14 uint16    chunk count = ceil(total / NAV_CHUNK_BYTES)
 *    16 uint32    total size, bytes
 *    20 bytes     this chunk's part of the text
 *
 * The state names the route being sent; its chunks are repeated for as long
 * as the route stays, so a server started later still gets all of it.
 */

/**
 * @typedef {object} RouteRef  the route a state datagram names
 * @property {number} id
 * @property {number} bytes
 * @property {number} chunks
 *
 * @typedef {object} NavGps
 * @property {string|null} name       destination
 * @property {number|null} lat
 * @property {number|null} lon
 * @property {number|null} remaining  m
 * @property {number|null} eta        s
 * @property {number|null} off        m from the route
 * @property {boolean} planning
 * @property {boolean} queue
 * @property {number} stops           waypoints still ahead
 * @property {string|null} nextStop   name of the first of them
 *
 * @typedef {object} NavState
 * @property {number|null} seq
 * @property {number|null} lat       degrees; null together with `lon` when unknown
 * @property {number|null} lon
 * @property {number|null} heading   degrees clockwise from true north, 0 <= h < 360
 * @property {number} speed          m/s, >= 0
 * @property {boolean} camera        free camera: no car position
 * @property {NavGps|null} gps       null without a destination
 * @property {RouteRef|null} route   null without a planned route
 *
 * @typedef {object} RouteStep
 * @property {string} type           OSRM maneuver type, e.g. "turn"
 * @property {string|null} modifier
 * @property {string} name
 * @property {string|null} ref
 * @property {number|null} exit
 * @property {number} lat
 * @property {number} lon
 * @property {number} offset         m from the start of the route
 * @property {number} distance       m to the next maneuver
 * @property {number} leg            1-based
 *
 * @typedef {object} Route
 * @property {number|null} version
 * @property {number|null} dist      m
 * @property {number|null} dur       s
 * @property {[number, number][]} points  [lat, lon], the whole route from its start
 * @property {RouteStep[]} steps
 *
 * @typedef {object} RouteChunk
 * @property {number} id
 * @property {number} index
 * @property {number} count
 * @property {number} bytes  size of the whole text
 * @property {Buffer} data   a view into the datagram
 *
 * @typedef {{ type: "state", state: NavState } | { type: "chunk", chunk: RouteChunk }} NavMessage
 */

export const NAV_MAGIC = "GWNV";
export const NAV_VERSION = 1;
export const NAV_TYPE = Object.freeze({ STATE: 1, ROUTE_CHUNK: 2 });
export const NAV_HEADER_SIZE = 8;
export const NAV_CHUNK_HEADER_SIZE = 20;
export const NAV_CHUNK_BYTES = 1200;
export const MAX_ROUTE_POINTS = 6000;
/**
 * Larger routes are refused, so a bad datagram cannot claim any amount of
 * memory. The largest real one (MAX_ROUTE_POINTS and its steps) is about 200 KB.
 */
export const MAX_ROUTE_BYTES = 1024 * 1024;
/** Routes kept at once, complete or not: the current one and the next. */
const MAX_ROUTES = 2;

const isObject = (/** @type {unknown} */ x) => typeof x === "object" && x !== null && !Array.isArray(x);
/** @param {unknown} x @returns {number|null} */
const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
/** @param {unknown} x @returns {number|null} */
const positive = (x) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : null);
/** @param {unknown} x @returns {string|null} */
const str = (x) => (typeof x === "string" ? x : null);
/** @param {unknown} x @param {number} min @param {number} max */
const isInt = (x, min, max) => Number.isInteger(x) && /** @type {number} */ (x) >= min && /** @type {number} */ (x) <= max;

/** @param {unknown} lat @param {unknown} lon @returns {[number, number]|null} */
function position(lat, lon) {
  const a = num(lat);
  const o = num(lon);
  return a !== null && o !== null && Math.abs(a) <= 90 && Math.abs(o) <= 180 ? [a, o] : null;
}

/** @param {unknown} value @returns {RouteRef|null} */
function routeRef(value) {
  if (!isObject(value)) return null;
  const { id, bytes, chunks } = /** @type {any} */ (value);
  if (!isInt(id, 0, 0xffffffff) || !isInt(bytes, 1, 0xffffffff)) return null;
  return chunks === Math.ceil(bytes / NAV_CHUNK_BYTES) ? { id, bytes, chunks } : null;
}

/** @param {unknown} value @returns {NavGps|null} */
function gps(value) {
  if (!isObject(value)) return null;
  const g = /** @type {any} */ (value);
  const at = position(g.lat, g.lon);
  return {
    name: str(g.name),
    lat: at ? at[0] : null,
    lon: at ? at[1] : null,
    remaining: positive(g.remaining),
    eta: positive(g.eta),
    off: positive(g.off),
    planning: g.planning === true,
    queue: g.queue === true,
    stops: isInt(g.stops, 0, 0xffff) ? g.stops : 0,
    nextStop: str(g.nextStop),
  };
}

/**
 * A state from its parsed JSON: values of the wrong type or range become
 * null (or 0 / false where the field has no null). Null if it is no object.
 * @param {unknown} value
 * @returns {NavState|null}
 */
function navState(value) {
  if (!isObject(value)) return null;
  const s = /** @type {any} */ (value);
  const at = position(s.lat, s.lon);
  const heading = num(s.heading);
  return {
    seq: positive(s.seq),
    lat: at ? at[0] : null,
    lon: at ? at[1] : null,
    // The sender rounds, so 359.96 arrives as 360.
    heading: heading === null || (heading >= 0 && heading < 360) ? heading : ((heading % 360) + 360) % 360,
    speed: positive(s.speed) ?? 0,
    camera: s.camera === true,
    gps: gps(s.gps),
    route: routeRef(s.route),
  };
}

/**
 * A route from its parsed JSON. Malformed points and steps are left out; null
 * if too little is left to draw a line, or there are more points than the
 * protocol allows.
 * @param {unknown} value
 * @returns {Route|null}
 */
export function validateRoute(value) {
  if (!isObject(value)) return null;
  const r = /** @type {any} */ (value);
  if (!Array.isArray(r.points) || r.points.length > MAX_ROUTE_POINTS) return null;
  /** @type {[number, number][]} */
  const points = [];
  for (const p of r.points) {
    const at = Array.isArray(p) ? position(p[0], p[1]) : null;
    if (at) points.push(at);
  }
  if (points.length < 2) return null;
  /** @type {RouteStep[]} */
  const steps = [];
  for (const s of Array.isArray(r.steps) ? r.steps : []) {
    if (!isObject(s) || typeof s.type !== "string") continue;
    const at = position(s.lat, s.lon);
    const offset = positive(s.offset);
    if (!at || offset === null) continue;
    steps.push({
      type: s.type,
      modifier: str(s.modifier),
      name: str(s.name) ?? "",
      ref: str(s.ref),
      exit: positive(s.exit),
      lat: at[0],
      lon: at[1],
      offset,
      distance: positive(s.distance) ?? 0,
      leg: isInt(s.leg, 1, 0xffff) ? s.leg : 1,
    });
  }
  return { version: num(r.version), dist: positive(r.dist), dur: positive(r.dur), points, steps };
}

/** @param {Buffer} buf @returns {unknown} undefined when it is no JSON */
function parseJson(buf) {
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch {
    return undefined;
  }
}

/** Whether a datagram is one of these rather than an instrument packet. @param {unknown} buf */
export function isNavDatagram(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 4 && buf.toString("latin1", 0, 4) === NAV_MAGIC;
}

/**
 * Decode one datagram. Null for anything malformed: another magic, version
 * or type, a state that is no JSON object, a chunk whose index, count and
 * sizes do not agree. Never throws.
 * @param {unknown} buf
 * @returns {NavMessage|null}
 */
export function parseNavDatagram(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < NAV_HEADER_SIZE || !isNavDatagram(buf)) return null;
  if (buf[4] !== NAV_VERSION) return null;
  if (buf[5] === NAV_TYPE.STATE) {
    const state = navState(parseJson(buf.subarray(NAV_HEADER_SIZE)));
    return state && { type: "state", state };
  }
  if (buf[5] !== NAV_TYPE.ROUTE_CHUNK || buf.length <= NAV_CHUNK_HEADER_SIZE) return null;
  const chunk = {
    id: buf.readUInt32LE(8),
    index: buf.readUInt16LE(12),
    count: buf.readUInt16LE(14),
    bytes: buf.readUInt32LE(16),
    data: buf.subarray(NAV_CHUNK_HEADER_SIZE),
  };
  if (chunk.index >= chunk.count || chunk.count !== Math.ceil(chunk.bytes / NAV_CHUNK_BYTES)) return null;
  const size = Math.min(NAV_CHUNK_BYTES, chunk.bytes - chunk.index * NAV_CHUNK_BYTES);
  return chunk.data.length === size ? { type: "chunk", chunk } : null;
}

/** @param {number} type @param {number} size whole datagram */
function datagram(type, size) {
  const buf = Buffer.alloc(size);
  buf.write(NAV_MAGIC, 0, 4, "latin1");
  buf[4] = NAV_VERSION;
  buf[5] = type;
  return buf;
}

/**
 * Build a state datagram (used by the dev sender script and tests).
 * @param {Partial<NavState>} state
 * @returns {Buffer}
 */
export function encodeNavState(state) {
  const json = Buffer.from(JSON.stringify(state), "utf8");
  const buf = datagram(NAV_TYPE.STATE, NAV_HEADER_SIZE + json.length);
  json.copy(buf, NAV_HEADER_SIZE);
  return buf;
}

/**
 * Build a route's chunk datagrams, in order, and the reference to it for the
 * state datagram (used by the demo, the dev sender script and tests).
 * @param {number} id
 * @param {Route | Record<string, unknown>} route
 * @returns {{ ref: RouteRef, datagrams: Buffer[] }}
 */
export function encodeRouteChunks(id, route) {
  const json = Buffer.from(JSON.stringify(route), "utf8");
  const ref = { id, bytes: json.length, chunks: Math.ceil(json.length / NAV_CHUNK_BYTES) };
  const datagrams = [];
  for (let index = 0; index < ref.chunks; index++) {
    const part = json.subarray(index * NAV_CHUNK_BYTES, (index + 1) * NAV_CHUNK_BYTES);
    const buf = datagram(NAV_TYPE.ROUTE_CHUNK, NAV_CHUNK_HEADER_SIZE + part.length);
    buf.writeUInt32LE(id, 8);
    buf.writeUInt16LE(index, 12);
    buf.writeUInt16LE(ref.chunks, 14);
    buf.writeUInt32LE(ref.bytes, 16);
    part.copy(buf, NAV_CHUNK_HEADER_SIZE);
    datagrams.push(buf);
  }
  return { ref, datagrams };
}

/**
 * Puts routes back together from their chunks, in any order and with
 * repeats. Holds at most MAX_ROUTES routes of at most MAX_ROUTE_BYTES; the
 * one the state names is never pushed out by others.
 */
export function createRouteAssembler() {
  /**
   * In order of use, the least recently used first. `data` is null once all
   * chunks arrived; `route` stays null if they made no valid route.
   * @type {Map<number, { bytes: number, count: number, have: Uint8Array, missing: number, data: Buffer|null, route: Route|null }>}
   */
  const entries = new Map();
  /** @type {RouteRef|null} */
  let named = null;

  return {
    /**
     * The route the latest state names. What was collected under its id with
     * another size is something else and is dropped.
     * @param {RouteRef|null} ref
     */
    expect(ref) {
      named = ref;
      const entry = ref && entries.get(ref.id);
      if (entry && entry.bytes !== ref.bytes) entries.delete(ref.id);
    },

    /**
     * @param {RouteChunk} chunk  as decoded by parseNavDatagram
     * @returns {boolean} whether this was the last missing chunk of a route
     */
    add({ id, index, count, bytes, data }) {
      if (bytes > MAX_ROUTE_BYTES) return false;
      if (named?.id === id && named.bytes !== bytes) return false;
      let entry = entries.get(id);
      // A changed size under the same id: keep what the first chunk said.
      if (entry && entry.bytes !== bytes) return false;
      if (entry) {
        entries.delete(id);
      } else {
        if (entries.size >= MAX_ROUTES) {
          for (const old of entries.keys()) {
            if (old === named?.id) continue;
            entries.delete(old);
            break;
          }
        }
        entry = { bytes, count, have: new Uint8Array(count), missing: count, data: Buffer.alloc(bytes), route: null };
      }
      entries.set(id, entry);
      if (!entry.data || entry.have[index]) return false;
      data.copy(entry.data, index * NAV_CHUNK_BYTES);
      entry.have[index] = 1;
      if (--entry.missing > 0) return false;
      entry.route = validateRoute(parseJson(entry.data));
      entry.data = null;
      return true;
    },

    /** The named route once it is complete and valid. @returns {Route|null} */
    current() {
      return (named && entries.get(named.id)?.route) ?? null;
    },

    /** Whether the named route is still arriving; false for one that turned out invalid or is refused as too large. */
    pending() {
      if (!named || named.bytes > MAX_ROUTE_BYTES) return false;
      const entry = entries.get(named.id);
      return !entry || entry.data !== null;
    },

    clear() {
      entries.clear();
    },

    /** Routes held, complete or not. */
    get size() {
      return entries.size;
    },
  };
}
