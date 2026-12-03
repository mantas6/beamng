// @ts-check
import { createDefs, createVariantSwitch, renderDial, renderVariant } from "../../dial.js";
import { createIconDefs } from "../../icons.js";
import { createBulbs, createLampDefs, createLampPanel } from "../../lamp-panel.js";
import { createGaugeMotion, createNeedleMotion } from "../../motion.js";
import { gaugeInputs, needleInputs } from "../../needle-physics.js";
import { STAGE } from "../../stage.js";
import { svgEl } from "../../svg.js";
import { SMALL_GAUGES, VARIANTS } from "./faces.js";
import { LAMP_RULES, lampPlaces } from "./lamps.js";
import { DIALS, GAUGES, LAYOUT } from "./layout.js";
import { bakeHalos, createLcdDefs, createLcdReadouts, createSpeedoLcd, createTachLcd } from "./lcds.js";
import { GLOW, createLighting } from "./lighting.js";
import { LIT, LIT_NIGHT } from "./palette.js";
import { powered } from "./power.js";
import { READOUTS, clockTime, formatClock, msToNextMinute, nextReadout } from "./readouts.js";
import { FUEL_POINTS, SPEED_NEEDS_POWER, TEMP_POINTS, THERMAL, TUNING } from "./tuning.js";

/** localStorage key of the speedometer LCD's readout (odo / trip). */
const STORE_READOUT = "gaugeWeb.avensis.readout";

/** @returns {import("./readouts.js").Readout} */
function storedReadout() {
  try {
    const v = localStorage.getItem(STORE_READOUT);
    return READOUTS.includes(/** @type {any} */ (v)) ? /** @type {any} */ (v) : "odo";
  } catch {
    return "odo";
  }
}

/** @param {string} value */
function storeReadout(value) {
  try {
    localStorage.setItem(STORE_READOUT, value);
  } catch {
    // not persisted
  }
}

/**
 * The Toyota Avensis II (T25) cluster (2000s): speedometer left with the
 * outside temperature and odometer / trip LCD, tachometer right with a clock
 * LCD, the fuel and temperature gauges beside and below them, partly behind
 * them, warning lamps between the dials, above the small gauges and on the
 * tachometer face.
 * Self-lit: dark without power, lit with a short power-on sequence, always at
 * full brightness, the print and LCDs slightly more amber with the headlamps
 * on; a synthesised bulb check at ignition-on.
 * @type {import("../contract.js").DashStyle}
 */
export default {
  id: "avensis",
  layout: LAYOUT,
  lampRules: LAMP_RULES,
  mount({ root, setVars }) {
    const lighting = createLighting(root, setVars);
    const defs = svgEl("defs", {}, root);
    createDefs(defs);
    createIconDefs(defs);
    createLampDefs(defs);
    createLcdDefs(defs);
    svgEl("rect", { class: "panel", width: STAGE.width, height: STAGE.height }, root);
    // The small gauges first: the big dials cover their inner upper part.
    const gaugeLayer = svgEl("g", { class: "small-gauges" }, root);
    const dialLayer = svgEl("g", { class: "dials" }, root);
    const lampLayer = svgEl("g", { class: "lamps" }, root);

    const gauges = {
      fuel: renderDial(gaugeLayer, defs, SMALL_GAUGES.fuel, GAUGES.fuel, "fuel", null),
      temp: renderDial(gaugeLayer, defs, SMALL_GAUGES.temp, GAUGES.temp, "temp", null),
    };
    const views = {
      "6k": renderVariant(dialLayer, defs, VARIANTS["6k"], DIALS, null),
      "8k": renderVariant(dialLayer, defs, VARIANTS["8k"], DIALS, null),
    };
    const allViews = Object.values(views);

    // Lamps: on the stage, and printed on the faces under the needles (tachometer of each variant, fuel gauge).
    /** @param {import("../../dial.js").Dial} dial */
    const faceLayer = (dial) => {
      const layer = svgEl("g", { class: "face-lamps", transform: `translate(${-dial.place.cx} ${-dial.place.cy})` }, dial.element);
      dial.element.insertBefore(layer, dial.element.querySelector(":scope > .needle-layer"));
      return layer;
    };
    const panels = [
      createLampPanel(lampLayer, lampPlaces("stage")),
      createLampPanel(faceLayer(gauges.fuel), lampPlaces("fuel")),
      ...allViews.map((v) => {
        const p = createLampPanel(faceLayer(v.tach), lampPlaces("tach"));
        p.setVariant(v.name);
        return p;
      }),
    ];
    /** @type {Record<string, (level: number) => void>} */
    const setters = {};
    for (const p of panels) {
      for (const id of Object.keys(p.lamps)) {
        const prev = setters[id];
        setters[id] = prev ? (level) => (prev(level), p.set(id, level)) : (level) => p.set(id, level);
      }
    }
    const bulbs = createBulbs(setters);

    // LCDs, one set per variant (both always show the same values)
    const speedoLcds = allViews.map((v) => createSpeedoLcd(v.speedo));
    const tachLcds = allViews.map((v) => createTachLcd(v.tach));
    const lcds = createLcdReadouts(speedoLcds, tachLcds);
    lcds.setReadout(storedReadout());
    lcds.setAmbient(null);
    for (const s of speedoLcds) {
      s.g.setAttribute("data-own-click", "");
      // Like the trip / odo knob: a click or tap switches the lower line.
      s.g.addEventListener("click", () => {
        lcds.setReadout(nextReadout(lcds.readout));
        storeReadout(lcds.readout);
      });
    }
    let nextClockAt = -Infinity;
    /** @param {number} now @param {string|null} [fixed] */
    const updateClock = (now, fixed = null) => {
      const date = new Date();
      const t = clockTime(fixed, date);
      lcds.setClock(formatClock(t.h, t.m));
      nextClockAt = now + msToNextMinute(date);
    };

    const variants = createVariantSwitch(allViews);
    const motion = createNeedleMotion(allViews, TUNING, { speedNeedsPower: SPEED_NEEDS_POWER });
    const gaugeMotion = createGaugeMotion(gauges, { thermal: THERMAL, tempPoints: TEMP_POINTS, fuelPoints: FUEL_POINTS });
    /** @type {number|null|undefined} */
    let ambient = null;

    /** Glow of the lit print and needles and the LCD halos, baked once in the lit colours (the print's and the halos' in both tints). */
    const glow = { mark: LIT.mark, red: LIT.red, needle: LIT.needle, font: LIT.font, night: { mark: LIT_NIGHT.mark, red: LIT_NIGHT.red } };
    const bakeStart = performance.now();
    const ready = Promise.allSettled([
      ...[...allViews.flatMap((v) => [v.tach, v.speedo]), gauges.fuel, gauges.temp]
        .map((d) => d.bakeGlow(glow, { marks: GLOW.marks.blur, needle: GLOW.needles.blur })),
      bakeHalos([...speedoLcds, ...tachLcds]),
    ]).then((results) => {
      const failed = results.find((r) => r.status === "rejected");
      if (failed) console.warn("glow unavailable:", /** @type {PromiseRejectedResult} */ (failed).reason);
      return performance.now() - bakeStart;
    });

    return {
      showVariant(name) {
        variants.show(name);
      },
      setFrame(frame, now) {
        motion.setFrame(/** @type {any} */ (frame), now);
        gaugeMotion.setFrame(/** @type {any} */ (frame), now);
        lighting.setPower(powered(frame));
        const a = frame?.source != null ? frame.ambientTemp : null;
        if (a !== ambient) {
          ambient = a;
          lcds.setAmbient(a);
        }
      },
      setLamps(lamps) {
        bulbs.setStates(lamps);
      },
      setNight(on) {
        lighting.setNight(on);
      },
      render(now, distance) {
        motion.render(now, (name) => variants.painted(name, now));
        gaugeMotion.render(now);
        bulbs.render(now);
        lighting.render(now);
        lcds.setDistance(distance.total, distance.trip);
        if (now >= nextClockAt) updateClock(now);
      },
      snap(frame, { lamps, night, clock, readout }, distance) {
        const needles = needleInputs(/** @type {any} */ (frame), { speedNeedsPower: SPEED_NEEDS_POWER });
        for (const v of allViews) {
          if (needles.rpm === null) v.tach.needle.rest();
          else v.tach.needle.setValue(needles.rpm);
          if (needles.speed === null) v.speedo.needle.rest();
          else v.speedo.needle.setValue(needles.speed);
        }
        const small = gaugeInputs(frame, TEMP_POINTS, FUEL_POINTS);
        for (const kind of /** @type {const} */ (["fuel", "temp"])) {
          const value = small[kind];
          if (value === null) gauges[kind].needle.rest();
          else gauges[kind].needle.setValue(value);
        }
        bulbs.snap(lamps);
        lighting.snap(powered(frame), night);
        lcds.setReadout(readout ?? "odo");
        lcds.setAmbient(frame?.ambientTemp);
        lcds.setDistance(distance.total, distance.trip);
        updateClock(performance.now(), clock);
      },
      ready,
      destroy() {
        // Nothing of its own to stop: no timers (the clock is checked in render), listeners only on its own elements.
      },
      debug: { views, gauges, panels, bulbs, lighting, motion, gaugeMotion, lcds, glowReady: ready },
    };
  },
};
