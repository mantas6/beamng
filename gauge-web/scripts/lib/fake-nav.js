// @ts-check
// The BeamNG mod's navigation sending, without the game: a car on the demo
// route and the schedule on which the mod repeats the route's chunks.
import { DEMO_ROUTE } from "../../server/sources/demo-route.js";
import { createDemoNavModel } from "../../server/sources/demo-nav.js";
import { encodeNavState, encodeRouteChunks } from "../../server/sources/nav.js";

/** Chunks per state while a route is new, then one per state for as long as it stays. */
export const NEW_ROUTE_CHUNKS = 8;

/**
 * @param {object} [opts]
 * @param {boolean} [opts.route]   false: driving without a destination or route
 * @param {boolean} [opts.camera]  the free camera is on: no car position
 * @param {number} [opts.routeId]  default: random, as the mod starts from
 */
export function createFakeNav({ route = true, camera = false, routeId = 1 + Math.floor(Math.random() * 0x7fffffff) } = {}) {
  const model = createDemoNavModel();
  const { ref, datagrams } = encodeRouteChunks(routeId, DEMO_ROUTE);
  let next = 0;
  /** @type {number|null} */
  let last = null;

  return {
    /**
     * The datagrams of one tick, in order: the state, then route chunks.
     * @param {number} t    seconds
     * @param {number} kmh  current speed
     * @returns {Buffer[]}
     */
    tick(t, kmh) {
      const state = model.step(last === null ? 0 : t - last, kmh / 3.6);
      last = t;
      const out = [encodeNavState({
        ...state,
        ...(camera ? { lat: null, lon: null, heading: null, speed: 0 } : {}),
        camera,
        gps: route ? state.gps : null,
        route: route ? ref : null,
      })];
      if (!route) return out;
      const count = next < datagrams.length ? Math.min(NEW_ROUTE_CHUNKS, datagrams.length - next) : 1;
      for (let i = 0; i < count; i++) out.push(datagrams[next++ % datagrams.length]);
      return out;
    },
  };
}
