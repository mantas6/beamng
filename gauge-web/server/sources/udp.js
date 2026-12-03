// @ts-check
import dgram from "node:dgram";

/**
 * @typedef {object} ListenerState
 * @property {boolean} enabled    `settings.<name>.enabled`
 * @property {boolean} listening  socket is bound and receiving
 * @property {number|null} port   bound port when listening, else the configured one
 * @property {string|null} error  last bind/socket error, cleared on a successful bind
 */

/**
 * A UDP socket that follows `settings.<name>.{enabled,port}`: bound on
 * `host` while enabled, rebound when the port changes, closed when disabled.
 * Bind errors (e.g. EADDRINUSE) never throw; they are logged once and kept in
 * `state().error`, and the bind is retried on the next settings change.
 *
 * @param {object} opts
 * @param {string} opts.name  settings key, e.g. "outgauge"
 * @param {{ get: () => any, onChange: (fn: () => void) => () => void }} opts.settings
 * @param {(msg: Buffer, rinfo: dgram.RemoteInfo) => void} opts.onMessage
 * @param {() => void} [opts.onStop]  called when a bound socket is closed
 * @param {string} [opts.host]
 * @param {{ log: (...args: any[]) => void, error: (...args: any[]) => void }} [opts.log]
 */
export function createUdpListener({ name, settings, onMessage, onStop, host = "0.0.0.0", log = console }) {
  /** @type {dgram.Socket|null} */
  let socket = null;
  /** @type {ListenerState} */
  let state = { enabled: false, listening: false, port: null, error: null };
  /** Bumped on every (re)bind so events from an old socket are ignored. */
  let generation = 0;
  /** @type {Promise<void>} */
  let pending = Promise.resolve();
  /** @type {string|null} */
  let lastLogged = null;
  /** Port the current socket was asked to bind (may be 0 = ephemeral). */
  let socketPort = -1;
  let closed = false;

  function closeSocket() {
    generation++;
    if (!socket) return;
    const s = socket;
    const wasListening = state.listening;
    socket = null;
    state = { ...state, listening: false };
    try {
      s.close();
    } catch {
      // already closed
    }
    if (wasListening) onStop?.();
  }

  /** @param {number} port */
  function bind(port) {
    const gen = ++generation;
    const s = dgram.createSocket("udp4");
    socket = s;
    socketPort = port;
    state = { enabled: true, listening: false, port, error: null };
    pending = new Promise((resolve) => {
      s.once("listening", () => {
        if (gen !== generation) return resolve();
        state = { enabled: true, listening: true, port: s.address().port, error: null };
        lastLogged = null;
        log.log(`${name}: listening on udp ${host}:${state.port}`);
        resolve();
      });
      s.on("error", (err) => {
        resolve();
        if (gen !== generation) return;
        const code = /** @type {NodeJS.ErrnoException} */ (err).code;
        const error = code === "EADDRINUSE" ? `UDP port ${port} is already in use` : err.message;
        if (error !== lastLogged) log.error(`${name}: ${error}`);
        lastLogged = error;
        const wasListening = state.listening;
        state = { enabled: true, listening: false, port, error };
        socket = null;
        generation++;
        try {
          s.close();
        } catch {
          // never bound
        }
        if (wasListening) onStop?.();
      });
    });
    s.on("message", (msg, rinfo) => {
      if (gen === generation) onMessage(msg, rinfo);
    });
    s.bind(port, host);
  }

  function apply() {
    if (closed) return;
    const { enabled, port } = settings.get()[name];
    if (!enabled) {
      closeSocket();
      state = { enabled: false, listening: false, port, error: null };
      return;
    }
    // Same port and either bound or still binding: nothing to do.
    if (socket && socketPort === port) return;
    closeSocket();
    bind(port);
  }

  const unsubscribe = settings.onChange(apply);
  apply();

  return {
    /** @returns {ListenerState} */
    state() {
      return { ...state };
    },
    /** Resolves once the current bind attempt has succeeded or failed. */
    settled() {
      return pending;
    },
    close() {
      if (closed) return;
      closed = true;
      unsubscribe();
      closeSocket();
      state = { ...state, listening: false };
    },
  };
}

/** @typedef {ReturnType<typeof createUdpListener>} UdpListener */
