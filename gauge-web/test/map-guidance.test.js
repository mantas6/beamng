import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isPassive, maneuver, nextManeuvers, placesOf, tripTexts } from "../public/js/map/guidance.js";
import { formatDistance } from "../public/js/map/format.js";
import { DEMO_ROUTE } from "../server/sources/demo-route.js";

const gps = (over = {}) => ({
  name: "Avia", lat: null, lon: null, remaining: null, eta: null, off: 0, planning: false, queue: false, stops: 0, nextStop: null, ...over,
});
const PLACES = { lastLeg: 1, destName: "Avia", nextStop: null };
const say = (step, places = PLACES) => maneuver(step, places).text;

/** Both maneuvers as the describe mod would phrase them. */
function spoken(route, g) {
  const guidance = nextManeuvers(route, g);
  if (guidance.kind !== "turn") return guidance.kind;
  const places = placesOf(g, guidance.lastLeg);
  return [guidance.next, guidance.after].filter(Boolean).map((u) => `${formatDistance(u.distance)}: ${say(u.step, places)}`);
}

// The routes of tests/describe/test.lua, whose directions these must match.
describe("next maneuvers, as the describe mod tells them", () => {
  const lidl = { dist: 4000, steps: [
    { type: "depart", offset: 0, leg: 1, name: "Rue Victor Hugo" },
    { type: "turn", modifier: "right", offset: 650, leg: 1, name: "Avenue de Paris" },
    { type: "roundabout", exit: 2, offset: 1800, leg: 1, name: "D611" },
    { type: "arrive", offset: 4000, leg: 1, name: "" },
  ] };
  const confolens = { dist: 6100, steps: [
    { type: "depart", offset: 0, leg: 1, name: "Route d'Hiesse" },
    { type: "turn", modifier: "right", offset: 888, leg: 1, name: "Route de Confolens" },
    { type: "new name", modifier: "straight", offset: 4667, leg: 1, name: "Avenue Gambetta" },
    { type: "continue", modifier: "straight", offset: 5000, leg: 1, name: "Avenue Gambetta" },
    { type: "turn", modifier: "left", offset: 5196, leg: 1, name: "Rue Saint-Barthelemy" },
    { type: "continue", modifier: "slight left", offset: 5500, leg: 1, name: "Rue Saint-Barthelemy" },
    { type: "arrive", offset: 6100, leg: 1, name: "" },
  ] };
  const avia = { dist: 7734, steps: [
    { type: "depart", offset: 0, leg: 1, name: "Route d'Hiesse" },
    { type: "new name", modifier: "straight", offset: 6285, leg: 1, name: "Allée de Blossac" },
    { type: "roundabout", modifier: "right", exit: 2, offset: 6528, leg: 1, name: "Rue Saint-Barthélémy" },
    { type: "exit roundabout", modifier: "right", exit: 2, offset: 6554, leg: 1, name: "Rue Saint-Barthélémy" },
    { type: "turn", modifier: "left", offset: 7686, leg: 1, name: "" },
    { type: "arrive", offset: 7734, leg: 1, name: "" },
  ] };

  it("counts what is left from the end of the route", () => {
    assert.deepEqual(spoken(lidl, gps({ name: "Lidl Chauray", remaining: 3600, off: 5 })), [
      "250 m: turn right onto Avenue de Paris",
      "1.2 km: at the roundabout, take the 2nd exit onto D611",
    ]);
  });

  it("gives no turn when the car is off the route", () => {
    assert.deepEqual(nextManeuvers(lidl, gps({ remaining: 1000, off: 120 })), { kind: "off", off: 120 });
    assert.equal(nextManeuvers(avia, gps({ remaining: 7734 - 6400 + 80, off: 80 })).kind, "off");
    assert.equal(nextManeuvers(avia, gps({ remaining: 7734 - 6400 + 40, off: 40 })).kind, "turn");
  });

  it("skips steps that need no action", () => {
    assert.deepEqual(spoken(confolens, gps({ name: "Confolens", remaining: 5200, off: 3 })), [
      "4.3 km: turn left onto Rue Saint-Barthelemy",
      "300 m: bear left onto Rue Saint-Barthelemy",
    ]);
  });

  it("does not tell to leave a roundabout whose exit it already gave, nor counts the way back to the route as progress", () => {
    assert.deepEqual(spoken(avia, gps({ remaining: 7734 - 6400 + 20, off: 20 })), [
      "150 m: at the roundabout, take the 2nd exit onto Rue Saint-Barthélémy",
      "1.2 km: turn left",
    ]);
  });

  it("tells to leave the roundabout once in it", () => {
    assert.deepEqual(spoken(avia, gps({ remaining: 7734 - 6540 })), ["10 m: leave the roundabout onto Rue Saint-Barthélémy", "1.1 km: turn left"]);
  });

  it("knows nothing without a destination, a route or a remaining distance", () => {
    assert.equal(nextManeuvers(lidl, null).kind, "none");
    assert.equal(nextManeuvers(null, gps({ planning: true })).kind, "none");
    assert.equal(nextManeuvers(lidl, gps()).kind, "none");
    assert.equal(nextManeuvers({ ...lidl, dist: null }, gps({ remaining: 100 })).kind, "none");
    assert.equal(nextManeuvers({ dist: 4000, steps: [] }, gps({ remaining: 100 })).kind, "none");
    assert.equal(nextManeuvers(lidl, gps({ remaining: 0 })).kind, "none");
  });

  it("survives steps with missing figures", () => {
    const route = { dist: 1000, steps: [
      { type: "", modifier: null, name: "", ref: null, exit: null, lat: null, lon: null, offset: null, distance: null, leg: null },
      { type: "", modifier: "left", name: "", ref: null, exit: null, lat: null, lon: null, offset: 500, distance: null, leg: null },
      { type: "arrive", modifier: null, name: "", ref: null, exit: null, lat: null, lon: null, offset: 1000, distance: null, leg: null },
    ] };
    assert.deepEqual(spoken(route, gps({ remaining: 900 })), ["400 m: turn left", "500 m: you arrive at Avia"]);
  });

  it("goes through the whole demo route in order", () => {
    const seen = [];
    for (let left = DEMO_ROUTE.dist; left >= 0; left -= 5) {
      const g = nextManeuvers(DEMO_ROUTE, gps({ name: "Home", nextStop: "Port", stops: 1, remaining: left }));
      if (g.kind !== "turn") continue;
      const { title } = maneuver(g.next.step, placesOf(gps({ name: "Home", nextStop: "Port", stops: 1 }), g.lastLeg));
      // The way out of a roundabout is short: told for a moment, if at all.
      if (seen.at(-1) !== title && title !== "Leave the roundabout") seen.push(title);
    }
    assert.deepEqual(seen, [
      "Take the 2nd exit", "Turn right", "Next stop", "Turn left", "Take the 1st exit", "Take the 3rd exit", "Next stop", "Arrive",
    ]);
  });
});

describe("a maneuver in words", () => {
  it("covers every kind of step", () => {
    const cases = [
      [{ type: "turn", modifier: "sharp right" }, "turn sharp right"],
      [{ type: "turn", modifier: "slight left" }, "bear left"],
      [{ type: "turn", modifier: "straight", name: "A" }, "continue straight onto A"],
      [{ type: "continue", modifier: "uturn", name: "A" }, "make a U-turn onto A"],
      [{ type: "turn", modifier: "left", name: "", ref: "D611" }, "turn left onto D611"],
      [{ type: "roundabout", exit: null, name: "A" }, "go through the roundabout onto A"],
      [{ type: "rotary", exit: 3 }, "at the roundabout, take the 3rd exit"],
      [{ type: "merge", modifier: "slight left" }, "merge to the left"],
      [{ type: "on ramp", modifier: "right" }, "take the ramp on the right"],
      [{ type: "off ramp", modifier: "slight right", name: "A" }, "take the exit on the right onto A"],
      [{ type: "fork", modifier: "slight right" }, "keep right at the fork"],
      [{ type: "fork" }, "keep straight at the fork"],
      [{ type: "end of road", modifier: "left" }, "at the end of the road, turn left"],
      [{ type: "arrive" }, "you arrive at Avia"],
      [{}, "continue straight"],
    ];
    for (const [step, text] of cases) assert.equal(say(step), text);
  });

  it("tells a stop from the destination by the leg", () => {
    const places = { lastLeg: 2, destName: "Avia", nextStop: "Bakery" };
    assert.equal(say({ type: "arrive", leg: 1 }, places), "you reach your next stop, Bakery");
    assert.equal(say({ type: "arrive", leg: 1 }, { ...places, nextStop: null }), "you reach your next stop");
    assert.equal(say({ type: "arrive", leg: 2 }, places), "you arrive at Avia");
    assert.equal(say({ type: "arrive", leg: null }, places), "you arrive at Avia");
  });

  it("arrives at the next stop with the maps' queue, whose route goes no further", () => {
    const g = gps({ queue: true, stops: 3, nextStop: "Bakery" });
    assert.equal(say({ type: "arrive", leg: 1 }, placesOf(g, 1)), "you arrive at Bakery");
    assert.equal(maneuver({ type: "arrive", leg: 1 }, placesOf(gps({ name: "" }), 1)).road, "Your destination");
  });

  it("passes over the start, new names and going straight on, but not a bend", () => {
    for (const s of [{ type: "depart" }, { type: "new name", modifier: "left" }, { type: "continue" }, { type: "use lane", modifier: "straight" }]) {
      assert.equal(isPassive(s), true);
    }
    assert.equal(isPassive({ type: "continue", modifier: "slight left" }), false);
    assert.equal(isPassive({ type: "turn", modifier: "straight" }), false);
  });
});

describe("trip texts", () => {
  it("names the destination and the stops on the way", () => {
    assert.deepEqual(tripTexts(gps()), { target: "Avia", note: null });
    assert.deepEqual(tripTexts(gps({ name: null })), { target: "Destination", note: null });
    assert.equal(tripTexts(gps({ stops: 1, nextStop: "Bakery" })).note, "1 stop on the way: Bakery");
    assert.equal(tripTexts(gps({ stops: 2, nextStop: "Bakery" })).note, "2 stops on the way, next: Bakery");
    assert.equal(tripTexts(gps({ stops: 2 })).note, "2 stops on the way");
  });

  it("names the next stop with the maps' queue", () => {
    assert.deepEqual(tripTexts(gps({ queue: true, stops: 3, nextStop: "Bakery" })), { target: "Bakery", note: "Then 2 more stops, last: Avia" });
    assert.deepEqual(tripTexts(gps({ queue: true, stops: 2 })), { target: "Next stop", note: "Then 1 more stop, last: Avia" });
    assert.deepEqual(tripTexts(gps({ queue: true, stops: 1, nextStop: "Avia" })), { target: "Avia", note: null });
    assert.deepEqual(tripTexts(gps({ queue: true, stops: 0 })), { target: "Avia", note: null });
  });
});
