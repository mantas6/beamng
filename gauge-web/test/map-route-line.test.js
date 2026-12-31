import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { distanceBetween, moveBy } from "../public/js/map/geo.js";
import { coordinates, createProgress, doneByGame, measureLine, projectOnto, splitAhead } from "../public/js/map/route-line.js";
import { DEMO_ROUTE } from "../server/sources/demo-route.js";

const START = { lat: 46, lon: 0.5 };
/** A point some metres east and north of the start. */
const at = (east, north) => moveBy(START, east, north);
const lineOf = (...metres) => measureLine(metres.map(([e, n]) => [at(e, n).lat, at(e, n).lon]));
const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected} ± ${tolerance}`);

/** Position `s` metres along a line. */
function pointAlong(line, s) {
  let i = 0;
  while (i < line.points.length - 2 && line.along[i + 1] < s) i++;
  const f = (s - line.along[i]) / (line.along[i + 1] - line.along[i]);
  const [a, b] = [line.points[i], line.points[i + 1]];
  return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
}

describe("route line", () => {
  it("adds up distances along the line", () => {
    const line = lineOf([0, 0], [300, 0], [300, 400]);
    near(line.along[1], 300, 0.1);
    near(line.length, 700, 0.1);
    near(measureLine(DEMO_ROUTE.points).length, DEMO_ROUTE.dist, 10);
  });

  it("projects a position onto the nearest part", () => {
    const line = lineOf([0, 0], [300, 0], [300, 400]);
    const p = projectOnto(line, at(120, 9));
    near(p.along, 120, 0.1);
    near(p.off, 9, 0.1);
    assert.equal(p.index, 0);
    near(distanceBetween(p, at(120, 0)), 0, 0.1);
    assert.equal(projectOnto(line, at(320, 390)).index, 1);
  });

  it("stays within the ends", () => {
    const line = lineOf([0, 0], [100, 0]);
    assert.equal(projectOnto(line, at(-30, 0)).along, 0);
    near(projectOnto(line, at(130, 0)).along, 100, 0.01);
  });

  it("copes with doubled points and lines too short to be on", () => {
    near(projectOnto(lineOf([0, 0], [0, 0], [100, 0], [100, 0]), at(40, 0)).along, 40, 0.1);
    assert.equal(projectOnto(lineOf([0, 0]), START), null);
    assert.equal(projectOnto(measureLine([]), START), null);
    assert.equal(createProgress(measureLine([])).update(START, 10), null);
  });
});

describe("route progress", () => {
  it("follows the demo loop round, although it ends where it starts and uses a street twice", () => {
    const line = measureLine(DEMO_ROUTE.points);
    const progress = createProgress(line);
    for (let s = 0; s < line.length - 1; s += 3) near(progress.update(pointAlong(line, s), s).along, s, 1);
  });

  it("needs the game's figure only to start", () => {
    const line = measureLine(DEMO_ROUTE.points);
    const progress = createProgress(line);
    progress.update(pointAlong(line, 20), 20);
    for (let s = 20; s < line.length - 1; s += 10) near(progress.update(pointAlong(line, s)).along, s, 1);
  });

  // Out and back along one street, the way back 4 m beside the way out.
  const outAndBack = () => lineOf([0, 0], [1000, 0], [1000, 4], [0, 4]);

  it("keeps to its pass of a street driven both ways", () => {
    const progress = createProgress(outAndBack());
    for (let e = 0; e <= 1000; e += 2) near(progress.update(at(e, 3)).along, e, e > 960 ? 80 : 1); // close to the turn either will do
    for (let e = 998; e >= 0; e -= 2) near(progress.update(at(e, 1.5)).along, 2004 - e, 1);
  });

  it("goes back with a reversing car", () => {
    const progress = createProgress(lineOf([0, 0], [1000, 0]));
    for (let e = 500; e >= 400; e -= 2) near(progress.update(at(e, 2)).along, e, 1);
  });

  it("starts on the pass the game says", () => {
    near(createProgress(outAndBack()).update(at(400, 2), 390).along, 400, 1);
    near(createProgress(outAndBack()).update(at(400, 2), 1610).along, 1604, 1);
  });

  it("goes over to the pass the game says when that is far from its own", () => {
    const progress = createProgress(outAndBack());
    progress.update(at(400, 2), 400);
    near(progress.update(at(400, 2), 1600).along, 1604, 1);
  });

  it("finds the car again after a jump along the route", () => {
    const line = lineOf([0, 0], [1000, 0], [1000, 1000], [2000, 1000]);
    const progress = createProgress(line);
    near(progress.update(at(50, 0)).along, 50, 1);
    near(progress.update(at(1500, 1000)).along, 2500, 1);
  });

  it("keeps its place while the car is off the route", () => {
    const progress = createProgress(lineOf([0, 0], [1000, 0]));
    progress.update(at(200, 0));
    assert.equal(progress.update(at(260, 90)), null);
    near(progress.last.along, 200, 1);
    near(progress.update(at(300, 5)).along, 300, 1);
  });

  it("takes the progress from the remaining distance, less the way back to the route", () => {
    assert.equal(doneByGame({ dist: 4000 }, { remaining: 3600, off: 5 }), 405);
    assert.equal(doneByGame({ dist: 4000 }, { remaining: 4100, off: null }), 0);
    assert.equal(doneByGame({ dist: null }, { remaining: 100, off: 0 }), null);
    assert.equal(doneByGame({ dist: 4000 }, { remaining: null, off: 0 }), null);
  });
});

describe("the line ahead", () => {
  const line = lineOf(...Array.from({ length: 300 }, (_, i) => [i * 10, 0]));
  const lonAt = (east) => at(east, 0).lon;

  it("starts at the car and leaves no gap between its parts", () => {
    for (const s of [0, 5, 634, 640, 645, 1500, 2985, 2990]) {
      const place = projectOnto(line, at(s, 3));
      const ahead = splitAhead(line, place);
      const [first, far] = [ahead.near(), ahead.far()];
      near(first[0][0], lonAt(s), 1e-6);
      assert.ok(first.length <= 130, "the part redrawn often is short");
      if (far.length) assert.ok(first.at(-1)[0] >= far[0][0]);
      near((far.length ? far : first).at(-1)[0], lonAt(2990), 1e-9);
    }
  });

  it("keeps the far part for as long as the car is in the same piece", () => {
    const pieces = new Set();
    for (let s = 0; s < 640; s += 2) pieces.add(splitAhead(line, projectOnto(line, at(s, 0))).piece);
    assert.equal(pieces.size, 1);
  });

  it("covers the next far part before the car gets there", () => {
    const before = splitAhead(line, projectOnto(line, at(635, 0)));
    const after = splitAhead(line, projectOnto(line, at(645, 0)));
    assert.ok(before.near().at(-1)[0] >= after.far()[0][0]);
  });

  it("is the whole line while the car's place is unknown", () => {
    const ahead = splitAhead(line, null);
    assert.equal(ahead.near().length, 0);
    assert.equal(ahead.far().length, 300);
  });

  it("goes over the date line rather than round the world", () => {
    assert.deepEqual(coordinates([{ lat: 0, lon: 179 }, { lat: 0, lon: -179 }, { lat: 0, lon: 178 }]), [[179, 0], [181, 0], [178, 0]]);
    assert.deepEqual(coordinates([]), []);
  });
});
