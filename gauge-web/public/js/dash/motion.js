// @ts-check
import {
  advance, advanceThermal, createSim, createThermalSim, driveAngle, gaugeInputs, needleInputs, setTarget, setThermalTarget, withStops,
} from "./needle-physics.js";

/** @typedef {import("./needle-physics.js").NeedleTuning} NeedleTuning */
/** @typedef {import("./needle-physics.js").ThermalTuning} ThermalTuning */

/**
 * Drives every needle of every variant from frames through the needle
 * physics. All variants are simulated (cheap, and a variant fading in is
 * already in the right place); only painted ones get DOM writes.
 *
 * Frames advance the simulation to their arrival time before changing the
 * targets, so the motion is the same whatever the display refresh rate.
 *
 * The needles turn clockwise (their scales run clockwise).
 *
 * @param {{ name: string, tach: { needle: import("./needle.js").Needle }, speedo: { needle: import("./needle.js").Needle } }[]} views
 * @param {{ tach: NeedleTuning, speedo: NeedleTuning }} tuning  the style's
 * @param {{ speedNeedsPower?: boolean }} [inputs]  which needles need the ignition (needleInputs)
 */
export function createNeedleMotion(views, tuning, inputs = {}) {
  const items = views.flatMap((view) =>
    /** @type {const} */ (["tach", "speedo"]).map((kind) => {
      const needle = view[kind].needle;
      return {
        view,
        kind,
        needle,
        tuning: tuning[kind],
        params: withStops(tuning[kind], needle.restAngle, needle.maxAngle),
        sim: createSim(needle.restAngle),
      };
    }));
  /** @type {number|null} */
  let last = null;

  /** @param {number} now ms */
  function advanceTo(now) {
    const dt = last === null ? 0 : (now - last) / 1000;
    last = now;
    for (const it of items) advance(it.sim, dt, it.params);
  }

  return {
    items,
    /**
     * @param {Parameters<typeof needleInputs>[0]} frame  null when there is no stream
     * @param {number} now ms, arrival time
     */
    setFrame(frame, now) {
      advanceTo(now);
      const input = needleInputs(frame, inputs);
      for (const it of items) {
        setTarget(it.sim, driveAngle(it.kind === "tach" ? input.rpm : input.speed, it.needle, it.tuning), it.params);
      }
    },
    /**
     * Advance to `now` and write the painted needles.
     * @param {number} now ms
     * @param {(viewName: string) => boolean} painted
     */
    render(now, painted) {
      advanceTo(now);
      for (const it of items) if (painted(it.view.name)) it.needle.setAngle(it.sim.x);
    },
  };
}

/**
 * Drives the thermal fuel and temperature gauges from frames. Same timing
 * rules as the needles: frames advance the simulation to their arrival time.
 * @param {{ fuel: { needle: import("./needle.js").Needle }, temp: { needle: import("./needle.js").Needle } }} gauges
 * @param {{ thermal: { fuel: ThermalTuning, temp: ThermalTuning }, tempPoints: readonly (readonly number[])[], fuelPoints?: readonly (readonly number[])[] | null }} style
 *   the style's tuning, temperature scale and fuel scale (default linear)
 */
export function createGaugeMotion(gauges, { thermal, tempPoints, fuelPoints = null }) {
  const items = /** @type {const} */ (["fuel", "temp"]).map((kind) => {
    const needle = gauges[kind].needle;
    // A scale may run either way round: the needle rests at one stop and the other is the end stop.
    const dir = needle.maxAngle < needle.restAngle ? -1 : 1;
    const lo = Math.min(needle.restAngle, needle.maxAngle), hi = Math.max(needle.restAngle, needle.maxAngle);
    const parked = needle.restAngle - dir * thermal[kind].preload;
    return { kind, needle, tuning: thermal[kind], parked, lo, hi, sim: createThermalSim(parked) };
  });
  /** @type {number|null} */
  let last = null;

  /** @param {number} now ms */
  function advanceTo(now) {
    const dt = last === null ? 0 : (now - last) / 1000;
    last = now;
    for (const it of items) advanceThermal(it.sim, dt, it.tuning);
  }

  /** Reading -> angle; no reading pulls the needle past the pin with the preload. */
  const angleFor = (/** @type {typeof items[number]} */ it, /** @type {number|null} */ value) =>
    value === null ? it.parked : it.needle.angleFor(value);

  return {
    items,
    /** @param {Parameters<typeof gaugeInputs>[0]} frame @param {number} now ms */
    setFrame(frame, now) {
      advanceTo(now);
      const input = gaugeInputs(frame, tempPoints, fuelPoints);
      for (const it of items) setThermalTarget(it.sim, angleFor(it, input[it.kind]));
    },
    /** @param {number} now ms */
    render(now) {
      advanceTo(now);
      for (const it of items) it.needle.setAngle(Math.min(it.hi, Math.max(it.lo, it.sim.x)));
    },
  };
}
