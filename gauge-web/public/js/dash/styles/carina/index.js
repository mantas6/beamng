// @ts-check
import { faceLight } from "../../bake.js";
import { createCounter } from "../../counters.js";
import { createDefs, createVariantSwitch, renderDial, renderVariant } from "../../dial.js";
import { createIconDefs } from "../../icons.js";
import { createBulbs, createLampDefs, createLampPanel } from "../../lamp-panel.js";
import { createGaugeMotion, createNeedleMotion } from "../../motion.js";
import { gaugeInputs, needleInputs } from "../../needle-physics.js";
import { STAGE } from "../../stage.js";
import { svgEl } from "../../svg.js";
import { SMALL_GAUGES, VARIANTS } from "./faces.js";
import { LAMP_RULES, lampPlaces } from "./lamps.js";
import { DIALS, LAYOUT, SLOTS } from "./layout.js";
import { GLOW, LAMP_GLOW, createLighting } from "./lighting.js";
import { NIGHT } from "./palette.js";
import { TEMP_POINTS, THERMAL, TUNING } from "./tuning.js";

/**
 * The Toyota Carina E cluster (1990s): tachometer left, speedometer right
 * with odometer and trip drums, thermal fuel and temperature gauges between
 * them, lamps in the corners; day and night palettes with a baked night glow.
 * @type {import("../contract.js").DashStyle}
 */
export default {
  id: "carina",
  layout: LAYOUT,
  lampRules: LAMP_RULES,
  mount({ root, setVars, resetTrip }) {
    const lighting = createLighting(root, setVars);
    const defs = svgEl("defs", {}, root);
    createDefs(defs);
    const light = faceLight();
    createIconDefs(defs);
    createLampDefs(defs, LAMP_GLOW);
    svgEl("rect", { class: "panel", width: STAGE.width, height: STAGE.height }, root);
    const dialLayer = svgEl("g", { class: "dials" }, root);
    /** Layer for the small gauges and lamps in the reserved slots. */
    const slotLayer = svgEl("g", { class: "slots" }, root);

    const views = {
      "6k": renderVariant(dialLayer, defs, VARIANTS["6k"], DIALS, light),
      "8k": renderVariant(dialLayer, defs, VARIANTS["8k"], DIALS, light),
    };
    const allViews = Object.values(views);
    const counters = allViews.map((v) => ({
      name: v.name,
      total: createCounter(v.speedo.windows.odometer),
      trip: createCounter(v.speedo.windows.trip),
    }));
    for (const v of allViews) {
      const trip = v.speedo.windows.trip.element;
      trip.setAttribute("data-own-click", "");
      if (resetTrip) trip.addEventListener("click", resetTrip);
    }

    /** Small gauges: the slot is the outer edge of the rim, which sits 6 units outside the face. */
    const faceIn = (/** @type {{ cx: number, cy: number, r: number }} */ slot) => ({ cx: slot.cx, cy: slot.cy, r: slot.r - 7 });
    const gauges = {
      fuel: renderDial(slotLayer, defs, SMALL_GAUGES.fuel, faceIn(SLOTS.fuel), "fuel", light),
      temp: renderDial(slotLayer, defs, SMALL_GAUGES.temp, faceIn(SLOTS.temp), "temp", light),
    };
    const panel = createLampPanel(slotLayer, lampPlaces(), LAMP_GLOW);
    /** Every lamp fades like a bulb. */
    const bulbs = createBulbs(Object.fromEntries(Object.keys(panel.lamps).map((id) => [id, (/** @type {number} */ level) => panel.set(id, level)])));
    const variants = createVariantSwitch(allViews);
    const motion = createNeedleMotion(allViews, TUNING);
    const gaugeMotion = createGaugeMotion(gauges, { thermal: THERMAL, tempPoints: TEMP_POINTS });

    /** Night glow of every face and needle, baked once in the lit colours; until it is ready the dash is lit without it. */
    const glowColours = { mark: NIGHT.mark, red: NIGHT.red, needle: NIGHT.needle, font: NIGHT.font };
    const bakeStart = performance.now();
    const spread = { marks: GLOW.marks.blur, needle: GLOW.needles.blur };
    const ready = Promise.allSettled([...allViews.flatMap((v) => [v.tach, v.speedo]), gauges.fuel, gauges.temp].map((d) => d.bakeGlow(glowColours, spread)))
      .then((results) => {
        const failed = results.find((r) => r.status === "rejected");
        if (failed) console.warn("night glow unavailable:", /** @type {PromiseRejectedResult} */ (failed).reason);
        return performance.now() - bakeStart;
      });

    return {
      showVariant(name) {
        variants.show(name);
      },
      setFrame(frame, now) {
        motion.setFrame(/** @type {any} */ (frame), now);
        gaugeMotion.setFrame(/** @type {any} */ (frame), now);
      },
      setLamps(lamps) {
        bulbs.setStates(lamps);
      },
      setNight(on) {
        lighting.on = on;
      },
      render(now, distance) {
        const isPainted = (/** @type {string} */ name) => variants.painted(name, now);
        motion.render(now, isPainted);
        gaugeMotion.render(now);
        bulbs.render(now);
        lighting.render(now);
        const pos = distance.positions(now);
        for (const c of counters) {
          if (!isPainted(c.name)) continue;
          c.total.set(pos.total);
          c.trip.set(pos.trip);
        }
      },
      snap(frame, { lamps, night }, distance) {
        const needles = needleInputs(/** @type {any} */ (frame));
        for (const v of allViews) {
          if (needles.rpm === null) v.tach.needle.rest();
          else v.tach.needle.setValue(needles.rpm);
          if (needles.speed === null) v.speedo.needle.rest();
          else v.speedo.needle.setValue(needles.speed);
        }
        const small = gaugeInputs(frame, TEMP_POINTS);
        for (const kind of /** @type {const} */ (["fuel", "temp"])) {
          const value = small[kind];
          if (value === null) gauges[kind].needle.rest();
          else gauges[kind].needle.setValue(value);
        }
        bulbs.snap(lamps);
        lighting.snap(night);
        const pos = distance.positions(performance.now());
        for (const c of counters) {
          c.total.set(pos.total);
          c.trip.set(pos.trip);
        }
      },
      ready,
      destroy() {
        // Nothing of its own to stop: no timers, and listeners only on its own elements.
      },
      debug: { views, gauges, panel, bulbs, lighting, motion, gaugeMotion, glowReady: ready },
    };
  },
};
