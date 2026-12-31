import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { distanceBetween, metresBetween, moveBy, turnBetween, wrapHeading, wrapLon } from "../public/js/map/geo.js";
import { createCarMotion, easeAngle, easeValue } from "../public/js/map/motion.js";

const START = { lat: 46, lon: 0.5 };
const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected} ± ${tolerance}`);
/** A sample some metres from the start. */
const sample = (east, north, t, over = {}) => ({ ...moveBy(START, east, north), heading: 90, speed: 0, t, ...over });
const east = (view) => metresBetween(START, view).east;

describe("map geometry", () => {
  it("turns the short way round", () => {
    assert.equal(turnBetween(350, 10), 20);
    assert.equal(turnBetween(10, 350), -20);
    assert.equal(turnBetween(90, 90), 0);
    assert.equal(Math.abs(turnBetween(0, 180)), 180);
    assert.equal(wrapHeading(-10), 350);
    assert.equal(wrapHeading(725), 5);
    assert.equal(wrapLon(181), -179);
  });

  it("measures distances, over the date line too", () => {
    near(distanceBetween({ lat: 0, lon: 179.999 }, { lat: 0, lon: -179.999 }), 222.4, 0.1);
    const p = moveBy(START, 30, -40);
    near(distanceBetween(START, p), 50, 0.001);
  });
});

describe("car motion", () => {
  it("knows nothing before the first position", () => {
    const m = createCarMotion();
    assert.equal(m.at(0), null);
    m.push({ lat: null, lon: null, heading: null, speed: 0, t: 1 }, 0);
    assert.equal(m.at(0), null);
  });

  it("drives on evenly between positions", () => {
    const m = createCarMotion();
    // 20 m/s east, ten positions a second.
    for (let i = 0; i <= 20; i++) {
      m.push(sample(i * 2, 0, i * 100, { speed: 20 }), i * 100);
      let last = east(m.at(i * 100));
      for (let ms = 16; ms < 100 && i > 5; ms += 16) {
        const x = east(m.at(i * 100 + ms));
        near(x - last, 0.32, 0.05);
        last = x;
      }
    }
  });

  it("does not step when a position comes late or is off a little", () => {
    const m = createCarMotion();
    m.push(sample(0, 0, 0, { speed: 20 }), 0);
    const before = east(m.at(160));
    m.push(sample(2, 0, 100, { speed: 20 }), 160);
    near(east(m.at(160)), before, 0.001);
    near(east(m.at(1500)), 2 + 8, 0.05);
  });

  it("turns through north the short way", () => {
    const m = createCarMotion();
    m.push(sample(0, 0, 0, { heading: 355 }), 0);
    m.push(sample(0, 1, 100, { heading: 5 }), 100);
    near(m.at(100).heading, 355, 0.001);
    const { heading } = m.at(200);
    assert.ok(heading > 355 || heading < 5, `${heading}`);
    near(m.at(1500).heading, 5, 0.01);
  });

  it("stops rolling when no more positions come", () => {
    const m = createCarMotion();
    m.push(sample(0, 0, 0, { speed: 20 }), 0);
    near(east(m.at(60_000)), 8, 0.01);
  });

  it("stands still while the game is paused, although the car keeps its speed", () => {
    const m = createCarMotion();
    for (let i = 0; i < 5; i++) m.push(sample(i * 2, 0, i * 100, { speed: 20 }), i * 100);
    for (let i = 5; i < 15; i++) m.push(sample(8, 0, i * 100, { speed: 20 }), i * 100);
    near(east(m.at(1450)), 8, 0.05);
    near(east(m.at(1499)), 8, 0.05);
  });

  it("goes backwards in reverse", () => {
    const m = createCarMotion();
    for (let i = 0; i < 10; i++) m.push(sample(-i * 0.3, 0, i * 100, { speed: 3 }), i * 100);
    assert.ok(east(m.at(1000)) < east(m.at(900)));
  });

  it("jumps on a teleport and drives on a shorter move", () => {
    const m = createCarMotion();
    m.push(sample(0, 0, 0), 0);
    assert.equal(m.jumps, 1);
    m.push(sample(60, 0, 100), 100);
    assert.equal(m.jumps, 1);
    near(east(m.at(100)), 0, 0.01);
    m.push(sample(900, 0, 200, { heading: 270 }), 200);
    assert.equal(m.jumps, 2);
    near(east(m.at(200)), 900, 0.01);
    assert.equal(m.at(200).heading, 270);
  });

  it("stays where it is without a position and keeps an unknown heading", () => {
    const m = createCarMotion();
    m.push(sample(0, 0, 0, { speed: 20 }), 0);
    m.push({ lat: null, lon: null, heading: null, speed: 0, t: 100 }, 100);
    near(east(m.at(5000)), 2, 0.01);
    assert.equal(m.at(5000).heading, 90);
    m.push(sample(2, 0, 5000, { heading: null }), 5000);
    assert.equal(m.at(5000).heading, 90);
  });

  it("shows no heading until one was known, and does not roll without one", () => {
    const m = createCarMotion();
    m.push(sample(0, 0, 0, { heading: null, speed: 20 }), 0);
    assert.equal(m.at(300).heading, null);
    near(east(m.at(300)), 0, 0.001);
  });

  it("ignores the server repeating itself", () => {
    const m = createCarMotion();
    m.push(sample(0, 0, 7, { speed: 20 }), 0);
    const later = east(m.at(300));
    m.push(sample(0, 0, 7, { speed: 20 }), 250);
    assert.equal(east(m.at(300)), later);
  });
});

describe("easing", () => {
  it("does not depend on the frame rate", () => {
    let [slow, fast] = [350, 350];
    for (let i = 0; i < 10; i++) slow = easeAngle(slow, 80, 32, 300);
    for (let i = 0; i < 20; i++) fast = easeAngle(fast, 80, 16, 300);
    near(slow, fast, 1e-6);
  });

  it("arrives", () => {
    assert.equal(easeValue(0.0005, 0, 16, 100), 0);
    near(easeValue(0, 100, 100, 100), 63.2, 0.1);
    near(easeAngle(350, 10, 1e6, 100), 10, 1e-9);
  });
});
