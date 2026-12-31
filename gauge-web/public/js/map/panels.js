// @ts-check
import { formatDistance, formatDuration, formatSpeed, formatTurnDistance } from "./format.js";
import { maneuver, nextManeuvers, placesOf, tripTexts } from "./guidance.js";
import { turnIcon, turnIconSvg } from "./icons.js";

/**
 * The turn and trip panels.
 *
 * @typedef {import("./guidance.js").Gps} Gps
 * @typedef {import("./guidance.js").StepRoute} StepRoute
 */

const OFF_ROUTE_ICON = `<svg class="turn-svg" viewBox="0 0 48 48" aria-hidden="true">
  <path d="M24 7 44 41H4Z"/><path d="M24 20v9"/><circle class="solid" cx="24" cy="35" r="1.4"/></svg>`;

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** Text of an element, written only when it changes; empty text hides it. @param {string} id */
function textOf(id) {
  const el = $(id);
  let current = "";
  el.hidden = true;
  return (/** @type {string|null} */ next) => {
    const text = next ?? "";
    if (text === current) return;
    current = text;
    el.textContent = text;
    el.hidden = text === "";
  };
}

/** An element's SVG, replaced only when it changes. @param {string} id */
function iconOf(id) {
  const el = $(id);
  let current = "";
  return (/** @type {string} */ svg) => {
    if (svg === current) return;
    current = svg;
    el.innerHTML = svg;
  };
}

export function createPanels() {
  const turn = $("turn");
  const after = $("turn-after");
  const trip = $("trip");
  const set = {
    icon: iconOf("turn-icon"),
    distance: textOf("turn-distance"),
    title: textOf("turn-title"),
    road: textOf("turn-road"),
    afterIcon: iconOf("turn-after-icon"),
    afterText: textOf("turn-after-text"),
    duration: textOf("trip-duration"),
    left: textOf("trip-distance"),
    planning: textOf("trip-planning"),
    target: textOf("trip-target"),
    note: textOf("trip-note"),
    speed: textOf("trip-speed"),
  };

  /** @param {Gps} gps @param {StepRoute|null} route */
  function showTurn(gps, route) {
    const guidance = nextManeuvers(route, gps);
    turn.hidden = guidance.kind === "none";
    turn.classList.toggle("off-route", guidance.kind === "off");
    after.hidden = guidance.kind !== "turn" || !guidance.after;
    if (guidance.kind === "off") {
      set.icon(OFF_ROUTE_ICON);
      set.distance("Off route");
      set.title(`${formatDistance(guidance.off)} from the route`);
      set.road(gps.planning ? "Rerouting…" : null);
    } else if (guidance.kind === "turn") {
      const { next, lastLeg } = guidance;
      const places = placesOf(gps, lastLeg);
      const words = maneuver(next.step, places);
      set.icon(turnIconSvg(turnIcon(next.step, lastLeg)));
      set.distance(formatTurnDistance(next.distance));
      set.title(words.title);
      set.road(words.road);
      if (guidance.after) {
        const { step, distance } = guidance.after;
        set.afterIcon(turnIconSvg(turnIcon(step, lastLeg)));
        const then = maneuver(step, places);
        set.afterText(`Then ${distance < 95 ? "at once" : `after ${formatDistance(distance)}`}: ${then.title}${then.road ? `, ${then.road}` : ""}`);
      }
    }
  }

  return {
    /**
     * @param {object} state
     * @param {Gps|null} state.gps          null without a destination: no panels
     * @param {StepRoute|null} state.route
     * @param {number} state.speed          m/s
     * @param {boolean} state.dimmed        the data is old
     */
    show({ gps, route, speed, dimmed }) {
      trip.hidden = !gps;
      for (const panel of [turn, trip]) panel.classList.toggle("dimmed", dimmed);
      if (!gps) {
        turn.hidden = true;
        return;
      }
      showTurn(gps, route);
      const { target, note } = tripTexts(gps);
      set.duration(gps.remaining !== null && gps.eta !== null ? formatDuration(gps.eta) : null);
      set.left(gps.remaining === null ? null : formatDistance(gps.remaining));
      set.planning(gps.planning && gps.remaining === null ? "Planning route…" : null);
      set.target(target);
      set.note(note);
      set.speed(formatSpeed(speed));
    },
  };
}
