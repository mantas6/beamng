import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DIALS, SLOTS, STAGE } from "../public/js/dash/layout.js";
import { parseParams } from "../public/js/dash/params.js";

const circles = [SLOTS.temp, SLOTS.fuel, ...Object.values(SLOTS.signals)];
const rects = [...Object.values(SLOTS.lamps), ...Object.values(SLOTS.strips)];

/** Shortest distance from a circle centre to a rect. */
function distToRect(c, r) {
  const dx = Math.max(r.x - c.cx, 0, c.cx - (r.x + r.w));
  const dy = Math.max(r.y - c.cy, 0, c.cy - (r.y + r.h));
  return Math.hypot(dx, dy);
}

describe("layout", () => {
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
      for (const o of circles) if (o !== c) assert.ok(Math.hypot(c.cx - o.cx, c.cy - o.cy) > c.r + o.r);
      for (const r of rects) assert.ok(distToRect(c, r) > c.r);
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
});

describe("page params", () => {
  it("parses the static mode", () => {
    const p = parseParams("?static=1&variant=6k&rpm=3200&speed=87.5&economy=1");
    assert.equal(p.static, true);
    assert.equal(p.variant, "6k");
    assert.equal(p.rpm, 3200);
    assert.equal(p.speed, 87.5);
    assert.equal(p.economy, true);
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
  });
});
