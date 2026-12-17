// @ts-check
import {
  MAX_GAP, advance, advanceThermal, createSim, createThermalSim, driveAngle, gaugeInputs, needleInputs, setTarget, setThermalTarget, withStops,
} from "./needle-physics.js";
import { createReconstructor } from "./reconstruct.js";

/** @typedef {import("./needle-physics.js").NeedleTuning} NeedleTuning */
/** @typedef {import("./needle-physics.js").ThermalTuning} ThermalTuning */

/** Step length while a needle target glides, ms. */
const GLIDE_CHUNK_MS = 4;

/**
 * Drives every needle of every variant from frames through the needle
 * physics. All variants are simulated (cheap, and a variant fading in is
 * already in the right place); only painted ones get DOM writes.
 *
 * Frames advance the simulation to their arrival time before changing the
 * targets, so the motion is the same whatever the display refresh rate. The
 * targets come through reconstruct.js: on a slow stream from the game they
 * glide between samples, and the simulation is then stepped in short chunks
 * with the target updated in between; otherwise each frame sets them at once.
 *
 * The needles turn clockwise (their scales run clockwise).
 *
 * @param {{ name: string, tach: { needle: import("./needle.js").Needle }, speedo: { needle: import("./needle.js").Needle } }[]} views
 * @param {{ tach: NeedleTuning, speedo: NeedleTuning }} tuning  the style's
 */
export function createNeedleMotion(views, tuning) {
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
  const signal = createReconstructor();
  /** @type {number|null} */
  let last = null;

  /** Point every needle at the reconstructed inputs for `now` (ms). */
  function retarget(now) {
    const input = signal.values(now);
    for (const it of items) {
      setTarget(it.sim, driveAngle(it.kind === "tach" ? input.rpm : input.speed, it.needle, it.tuning), it.params);
    }
  }

  /** @param {number} ms */
  function step(ms) {
    for (const it of items) advance(it.sim, ms / 1000, it.params);
  }

  /** @param {number} now ms */
  function advanceTo(now) {
    if (last === null) {
      last = now;
      return;
    }
    // While the targets glide, step in short chunks on a fixed time grid, each
    // towards the target at its middle, so the motion does not depend on when
    // the display renders.
    const end = signal.until();
    const stop = Math.min(now, end);
    if (stop > last && stop - last <= MAX_GAP * 1000) {
      let t = last;
      while (t < stop) {
        const cell = Math.floor(t / GLIDE_CHUNK_MS);
        const cellEnd = Math.min((cell + 1) * GLIDE_CHUNK_MS, stop);
        if (!(cellEnd > t)) break;
        retarget((cell + 0.5) * GLIDE_CHUNK_MS);
        step(cellEnd - t);
        t = cellEnd;
      }
      last = stop;
      if (stop === end) retarget(end);
    }
    step(now - last);
    last = now;
  }

  return {
    items,
    /**
     * @param {Parameters<typeof needleInputs>[0]} frame  null when there is no stream
     * @param {number} now ms, arrival time
     */
    setFrame(frame, now) {
      advanceTo(now);
      signal.push(frame, needleInputs(frame), now);
      retarget(now);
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
 * @param {{ thermal: { fuel: ThermalTuning, temp: ThermalTuning }, tempPoints: readonly (readonly number[])[] }} style
 *   the style's tuning and temperature scale
 */
export function createGaugeMotion(gauges, { thermal, tempPoints }) {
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
      const input = gaugeInputs(frame, tempPoints);
      for (const it of items) setThermalTarget(it.sim, angleFor(it, input[it.kind]));
    },
    /** @param {number} now ms */
    render(now) {
      advanceTo(now);
      for (const it of items) it.needle.setAngle(Math.min(it.hi, Math.max(it.lo, it.sim.x)));
    },
  };
}
