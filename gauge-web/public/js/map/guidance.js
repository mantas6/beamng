// @ts-check
import { ordinal } from "./format.js";
import { OFF_ROUTE_M, doneByGame } from "./route-line.js";

/**
 * What to do next on the route, in words. The rules are those of the describe
 * mod (mods/describe/lua/ge/extensions/gameDescribe.lua: maneuver, isPassive,
 * leavesRoundabout and M.gps), which speaks the same directions; keep the two
 * in step.
 *
 * @typedef {object} Step  a maneuver as the server sends it; any figure may be missing
 * @property {string} [type]            OSRM maneuver type
 * @property {string|null} [modifier]
 * @property {string|null} [name]
 * @property {string|null} [ref]
 * @property {number|null} [exit]
 * @property {number|null} [offset]     metres from the start of the route
 * @property {number|null} [leg]
 *
 * @typedef {object} Gps
 * @property {string|null} name
 * @property {number|null} remaining
 * @property {number|null} eta
 * @property {number|null} off
 * @property {boolean} planning
 * @property {boolean} queue
 * @property {number} stops
 * @property {string|null} nextStop
 *
 * @typedef {{ dist: number|null, steps: Step[] }} StepRoute
 *
 * @typedef {object} Places  how the ends of the route's legs are called
 * @property {number} lastLeg
 * @property {string} destName
 * @property {string|null} nextStop
 *
 * @typedef {object} Upcoming
 * @property {Step} step
 * @property {number} distance  m, from the car or, for the one after, from the maneuver before
 *
 * @typedef {{ kind: "off", off: number } | { kind: "none" }
 *   | { kind: "turn", next: Upcoming, after: Upcoming|null, lastLeg: number }} Guidance
 */

/** @param {unknown} x @returns {x is number} */
const isNumber = (x) => typeof x === "number" && Number.isFinite(x);

/** @param {string|null|undefined} modifier @returns {"left"|"right"|null} */
export function sideOf(modifier) {
  if (modifier?.includes("left")) return "left";
  if (modifier?.includes("right")) return "right";
  return null;
}

/** Steps that need no action from the driver: the start, the road changing name, and carrying straight on. @param {Step} step */
export function isPassive({ type, modifier }) {
  if (type === "depart" || type === "new name" || type === "notification") return true;
  return (type === "continue" || type === "use lane") && (!modifier || modifier === "straight");
}

/** @param {string|undefined} type */
export const entersRoundabout = (type) => type === "roundabout" || type === "rotary" || type === "roundabout turn";
/** @param {string|undefined} type */
export const exitsRoundabout = (type) => type === "exit roundabout" || type === "exit rotary";

/** Leaving the roundabout that `before` already said which exit of. @param {Step} step @param {Step} before */
export const leavesRoundabout = (step, before) => entersRoundabout(before.type) && exitsRoundabout(step.type);

/** @param {Step} step @param {number} lastLeg */
export const reachesStop = (step, lastLeg) => step.type === "arrive" && isNumber(step.leg) && step.leg < lastLeg;

/** @param {{ steps: Step[] }} route */
export const lastLegOf = ({ steps }) => steps.reduce((last, s) => (isNumber(s.leg) ? Math.max(last, s.leg) : last), 0);

/**
 * The next maneuver and the one after it.
 * @param {StepRoute|null} route
 * @param {Gps|null} gps
 * @returns {Guidance}
 */
export function nextManeuvers(route, gps) {
  if (!gps) return { kind: "none" };
  const off = gps.off ?? 0;
  // The GPS plans again only past its own, wider limit: until then its next turn may be one already missed.
  if (off > OFF_ROUTE_M) return { kind: "off", off };
  const done = route && doneByGame(route, gps);
  if (!route || done === null) return { kind: "none" };

  const lastLeg = lastLegOf(route);
  /** @type {Upcoming|null} */
  let next = null;
  let nextOffset = 0;
  for (const step of route.steps) {
    if (isPassive(step) || !isNumber(step.offset) || step.offset <= done + 5) continue;
    if (!next) {
      next = { step, distance: step.offset - done };
      nextOffset = step.offset;
    } else if (!leavesRoundabout(step, next.step)) {
      return { kind: "turn", next, after: { step, distance: step.offset - nextOffset }, lastLeg };
    }
  }
  return next ? { kind: "turn", next, after: null, lastLeg } : { kind: "none" };
}

/**
 * How the ends of the legs are called. With the maps' queue the route only
 * goes to the next stop, so that is where it arrives.
 * @param {Gps} gps @param {number} lastLeg
 * @returns {Places}
 */
export function placesOf(gps, lastLeg) {
  const nextStop = gps.nextStop || null;
  const toStop = gps.queue && gps.stops > 0;
  return { lastLeg, nextStop, destName: toStop ? nextStop ?? "your next stop" : gps.name || "your destination" };
}

/**
 * One maneuver in words.
 * `text` is the describe mod's phrase, e.g. "turn right onto Rue Victor Hugo";
 * `title` and `road` say the same in the two lines of the turn panel.
 * @param {Step} step
 * @param {Places} places
 * @returns {{ text: string, title: string, road: string|null }}
 */
export function maneuver(step, { lastLeg, destName, nextStop }) {
  const { type } = step;
  const modifier = step.modifier || null;
  const road = step.name || step.ref || null;
  const side = sideOf(modifier);

  if (type === "arrive") {
    if (reachesStop(step, lastLeg)) {
      return { text: `you reach your next stop${nextStop ? `, ${nextStop}` : ""}`, title: "Next stop", road: nextStop };
    }
    return { text: `you arrive at ${destName}`, title: "Arrive", road: capitalized(destName) };
  }

  /** @param {string} action @param {string} [title] */
  const say = (action, title = capitalized(action)) => ({ text: road ? `${action} onto ${road}` : action, title, road });
  if (entersRoundabout(type)) {
    if (!isNumber(step.exit)) return say("go through the roundabout", "Through the roundabout");
    const exit = `ake the ${ordinal(step.exit)} exit`;
    return say(`at the roundabout, t${exit}`, `T${exit}`);
  }
  if (exitsRoundabout(type)) return say("leave the roundabout");
  if (type === "merge") return say(`merge${side ? ` to the ${side}` : ""}`);
  if (type === "on ramp") return say(`take the ramp${side ? ` on the ${side}` : ""}`);
  if (type === "off ramp") return say(`take the exit${side ? ` on the ${side}` : ""}`);
  if (type === "fork") return say(`keep ${side ?? "straight"} at the fork`, `Keep ${side ?? "straight"}`);
  if (type === "end of road") {
    return say(`at the end of the road, turn ${side ?? "as the road goes"}`, side ? `Turn ${side}` : "End of the road");
  }
  if (modifier === "uturn") return say("make a U-turn");
  if (modifier === null || modifier === "straight") return say("continue straight");
  if (side && modifier.includes("slight")) return say(`bear ${side}`);
  if (side && modifier.includes("sharp")) return say(`turn sharp ${side}`);
  return say(`turn ${side ?? modifier}`);
}

/**
 * The trip panel's texts: where to, how far, and what comes on the way.
 * @param {Gps} gps
 */
export function tripTexts(gps) {
  const { stops, nextStop } = gps;
  const dest = gps.name || "Destination";
  let note = null;
  if (gps.queue && stops > 1) {
    note = `Then ${stops - 1} more ${stops > 2 ? "stops" : "stop"}, last: ${dest}`;
  } else if (!gps.queue && stops > 0) {
    note = `${stops} ${stops > 1 ? "stops" : "stop"} on the way${nextStop ? `${stops > 1 ? ", next" : ""}: ${nextStop}` : ""}`;
  }
  return { target: gps.queue && stops > 0 ? nextStop || "Next stop" : dest, note };
}

/** @param {string} text */
function capitalized(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
