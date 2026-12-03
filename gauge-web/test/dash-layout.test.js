import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CHECK_ONLY_IDS, LAMP_IDS } from "../public/js/dash/lamps.js";
import { STAGE } from "../public/js/dash/stage.js";
import { LAMP_DEFS, lampPlaces, lampSlot } from "../public/js/dash/styles/carina/lamps.js";
import { DIALS, LAYOUT, SLOTS } from "../public/js/dash/styles/carina/layout.js";
import { parseParams } from "../public/js/dash/params.js";
import { DEFAULT_STYLE } from "../public/js/dash/styles/list.js";

const circles = [
  SLOTS.temp, SLOTS.fuel, ...Object.values(SLOTS.signals), ...Object.values(SLOTS.lamps).flat(),
];
const rects = Object.values(SLOTS.strips);

/** Shortest distance from a circle centre to a rect. */
function distToRect(c, r) {
  const dx = Math.max(r.x - c.cx, 0, c.cx - (r.x + r.w));
  const dy = Math.max(r.y - c.cy, 0, c.cy - (r.y + r.h));
  return Math.hypot(dx, dy);
}

describe("Carina layout", () => {
  it("is 16:10 and fits the dials", () => {
    assert.equal(STAGE.width / STAGE.height, 1.6);
    for (const d of Object.values(DIALS)) {
      assert.ok(d.cx - d.r >= 0 && d.cx + d.r <= STAGE.width && d.cy - d.r >= 0 && d.cy + d.r <= STAGE.height);
    }
    assert.ok(Math.hypot(DIALS.tach.cx - DIALS.speedo.cx, 0) >= DIALS.tach.r + DIALS.speedo.r);
  });

  it("keeps every slot on the stage and clear of the dials and each other", () => {
    for (const c of circles) {
      assert.ok(c.cx - c.r >= 0 && c.cx + c.r <= STAGE.width && c.cy - c.r >= 0 && c.cy + c.r <= STAGE.height);
      for (const d of Object.values(DIALS)) assert.ok(Math.hypot(c.cx - d.cx, c.cy - d.cy) > c.r + d.r + 5);
      for (const o of circles) if (o !== c) assert.ok(Math.hypot(c.cx - o.cx, c.cy - o.cy) > c.r + o.r, JSON.stringify([c, o]));
      for (const r of rects) assert.ok(distToRect(c, r) > c.r, JSON.stringify([c, r]));
    }
    for (const r of rects) {
      assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= STAGE.width && r.y + r.h <= STAGE.height);
      for (const d of Object.values(DIALS)) assert.ok(distToRect(d, r) > d.r + 5, JSON.stringify(r));
      for (const o of rects) {
        if (o === r) continue;
        const apart = r.x + r.w <= o.x || o.x + o.w <= r.x || r.y + r.h <= o.y || o.y + o.h <= r.y;
        assert.ok(apart, `${JSON.stringify(r)} overlaps ${JSON.stringify(o)}`);
      }
    }
  });

  it("is mirror-symmetric about the vertical centre line", () => {
    const mirrored = (c) => circles.some((o) => o.r === c.r && Math.abs(o.cx - (STAGE.width - c.cx)) < 1e-9 && o.cy === c.cy);
    for (const c of circles) assert.ok(mirrored(c), JSON.stringify(c));
  });

  it("gives every lamp signal exactly one pictogram, each in its own slot", () => {
    // The lamps that light only in another style's bulb check are not on this cluster.
    assert.deepEqual(LAMP_DEFS.map((l) => l.id).sort(), LAMP_IDS.filter((id) => !CHECK_ONLY_IDS.includes(id)).sort());
    const used = new Set();
    for (const l of LAMP_DEFS) {
      const place = lampSlot(l);
      assert.ok(place && Number.isFinite(place.cx), l.id);
      assert.ok(!used.has(place), `${l.id} shares a slot`);
      used.add(place);
    }
  });

  it("balances the corner lamps and keeps them symmetric", () => {
    for (const variant of ["6k", "8k"]) {
      const lamps = LAMP_DEFS.filter((l) => (!l.only || l.only === variant) && l.slot[0] in SLOTS.lamps);
      const count = (corner) => lamps.filter((l) => l.slot[0] === corner).length;
      const counts = Object.fromEntries(Object.keys(SLOTS.lamps).map((c) => [c, count(c)]));
      for (const [corner, n] of Object.entries(counts)) assert.ok(n >= 2 && n <= 3, `${variant} ${corner}: ${n}`);
      assert.ok(Math.abs(counts.topLeft - counts.topRight) <= (variant === "8k" ? 0 : 1), `${variant} top ${JSON.stringify(counts)}`);
      assert.ok(Math.abs(counts.bottomLeft - counts.bottomRight) <= (variant === "8k" ? 0 : 1), `${variant} bottom ${JSON.stringify(counts)}`);
      // A corner with two lamps uses its outer cells, so mirrored corners line up.
      for (const [corner, n] of Object.entries(counts)) {
        if (n === 2) assert.deepEqual(lamps.filter((l) => l.slot[0] === corner).map((l) => l.slot[1]).sort(), [0, 2], `${variant} ${corner}`);
      }
    }
  });

  it("keeps the red warnings in the bottom corners, apart from the green and blue indicators", () => {
    for (const l of LAMP_DEFS.filter((d) => d.color === "red")) assert.match(l.slot[0], /^bottom/, l.id);
    for (const l of LAMP_DEFS.filter((d) => d.color === "green" || d.color === "blue")) assert.doesNotMatch(l.slot[0], /^bottom/, l.id);
  });
});

describe("Carina layout for the core", () => {
  it("places every lamp pictogram on its slot circle", () => {
    const places = lampPlaces();
    assert.deepEqual(places.map((p) => p.id), LAMP_DEFS.map((l) => l.id));
    for (const p of places) {
      assert.equal(p.place, lampSlot(LAMP_DEFS.find((l) => l.id === p.id)));
      assert.equal("slot" in p, false);
    }
  });

  it("puts the status line and DEMO tag in the bottom strips and outlines every slot", () => {
    assert.equal(LAYOUT.statusStrip, SLOTS.strips.bottomLeft);
    assert.equal(LAYOUT.demoStrip, SLOTS.strips.bottomRight);
    assert.deepEqual(LAYOUT.outlines.circles, [DIALS.tach, DIALS.speedo, ...circles]);
    assert.deepEqual(LAYOUT.outlines.rects, rects);
  });
});

describe("page params", () => {
  it("parses the static mode", () => {
    const p = parseParams("?static=1&variant=6k&rpm=3200&speed=87.5");
    assert.equal(p.static, true);
    assert.equal(p.variant, "6k");
    assert.equal(p.rpm, 3200);
    assert.equal(p.speed, 87.5);
    assert.equal(p.rest, false);
  });

  it("has safe defaults", () => {
    const p = parseParams("?variant=10k&rpm=abc&maxRpm=&static=0");
    assert.equal(p.static, false);
    assert.equal(p.variant, "auto");
    assert.equal(p.rpm, 0);
    assert.equal(p.maxRpm, null);
    assert.equal(p.fuelType, null);
    assert.equal(parseParams("?maxRpm=4800&fuelType=diesel").maxRpm, 4800);
    const d = parseParams("?static=1");
    assert.equal(d.fuel, null);
    assert.equal(d.temp, null);
    assert.equal(d.ignition, null);
    assert.deepEqual(d.lamps, []);
    assert.equal(d.night, false);
  });

  it("parses the style, falling back to the default", () => {
    assert.equal(parseParams("").style, DEFAULT_STYLE);
    assert.equal(parseParams("?style=carina").style, "carina");
    assert.equal(parseParams("?style=bogus").style, DEFAULT_STYLE);
    assert.equal(parseParams("?style=dev").style, DEFAULT_STYLE, "the test style needs devstyle=1");
    assert.equal(parseParams("?devstyle=1&style=dev").style, "dev");
    assert.equal(parseParams("?devstyle=1").devstyle, true);
    assert.equal(parseParams("").devstyle, false);
  });

  it("parses the outside temperature, a fixed clock and the readout", () => {
    const p = parseParams("?ambient=-3.6&clock=7:05&lcd=trip");
    assert.equal(p.ambient, -3.6);
    assert.equal(p.clock, "07:05");
    assert.equal(p.readout, "trip");
    const d = parseParams("?clock=24:00&lcd=x");
    assert.equal(d.ambient, null);
    assert.equal(d.clock, null);
    assert.equal(d.readout, null);
    assert.equal(parseParams("?clock=23:59").clock, "23:59");
    assert.equal(parseParams("?clock=1230").clock, null);
  });

  it("parses gauges, ignition, lamps and night", () => {
    const p = parseParams("?fuel=0.25&temp=92&ignition=0&lamps=oil,%20handbrake,bogus&night=1");
    assert.equal(p.fuel, 0.25);
    assert.equal(p.temp, 92);
    assert.equal(p.ignition, 0);
    assert.deepEqual(p.lamps, ["oil", "handbrake"]);
    assert.equal(p.night, true);
    assert.equal(parseParams("?fuel=7").fuel, 1);
    assert.equal(parseParams("?ignition=5").ignition, null);
    assert.deepEqual(parseParams("?lamps=all").lamps, [...LAMP_IDS]);
  });
});
