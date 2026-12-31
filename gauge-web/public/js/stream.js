/**
 * Client for the server's event streams (Server-Sent Events): /events with the
 * instrument frames and settings, /events/nav with the position and route.
 *
 * EventSource reconnects by itself after a dropped connection, but gives up
 * on HTTP errors and cannot notice a silently dead connection (e.g. after the
 * device sleeps). The server sends a frame at least every 500 ms and a nav
 * event at least every second, so if nothing arrives for `staleMs` we reconnect from scratch.
 *
 * @typedef {"connecting" | "open" | "closed"} StreamState
 *
 * @param {object} [opts]
 * @param {string} [opts.url]
 * @param {(frame: object) => void} [opts.onFrame]
 * @param {(settings: object) => void} [opts.onSettings]
 * @param {(nav: object) => void} [opts.onNav]            /events/nav only
 * @param {(route: object|null) => void} [opts.onRoute]   /events/nav only
 * @param {(state: StreamState) => void} [opts.onState]
 * @param {number} [opts.staleMs]
 * @returns {{ close: () => void }}
 */
export function connectStream({
  url = "/events",
  onFrame = () => {},
  onSettings = () => {},
  onNav = () => {},
  onRoute = () => {},
  onState = () => {},
  staleMs = 5000,
} = {}) {
  /** @type {EventSource | null} */
  let source = null;
  let lastMessage = 0;
  let retryDelay = 1000;
  let retryTimer = 0;
  let closed = false;
  /** @type {StreamState | null} */
  let state = null;

  /** What each kind of event is passed to; a stream only sends its own kinds. */
  const handlers = Object.entries({ frame: onFrame, settings: onSettings, nav: onNav, route: onRoute });

  /** @param {StreamState} next */
  function setState(next) {
    if (next === state) return;
    state = next;
    onState(next);
  }

  function open() {
    if (closed) return;
    setState("connecting");
    source = new EventSource(url);
    lastMessage = Date.now();
    source.onopen = () => {
      retryDelay = 1000;
      setState("open");
    };
    for (const [name, handle] of handlers) {
      source.addEventListener(name, (e) => {
        lastMessage = Date.now();
        handle(JSON.parse(e.data));
      });
    }
    source.onerror = () => {
      if (source && source.readyState === EventSource.CLOSED) reconnect();
      else setState("connecting");
    };
  }

  function reconnect() {
    if (source) source.close();
    source = null;
    setState("closed");
    clearTimeout(retryTimer);
    retryTimer = setTimeout(open, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 10000);
  }

  const watchdog = setInterval(() => {
    if (source && Date.now() - lastMessage > staleMs) reconnect();
  }, 1000);

  open();

  return {
    close() {
      closed = true;
      clearInterval(watchdog);
      clearTimeout(retryTimer);
      if (source) source.close();
      source = null;
      setState("closed");
    },
  };
}
