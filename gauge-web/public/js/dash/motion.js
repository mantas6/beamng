// @ts-check
import { TUNING, advance, createSim, driveAngle, needleInputs, setTarget, withStops } from "./needle-physics.js";

/**
 * Drives every needle of every variant from frames through the needle
 * physics. All variants are simulated (cheap, and a variant fading in is
 * already in the right place); only painted ones get DOM writes.
 *
 * Frames advance the simulation to their arrival time before changing the
 * targets, so the motion is the same whatever the display refresh rate.
 *
 * @param {{ name: string, tach: { needle: import("./needle.js").Needle }, speedo: { needle: import("./needle.js").Needle } }[]} views
 */
export function createNeedleMotion(views) {
  const items = views.flatMap((view) =>
    /** @type {const} */ (["tach", "speedo"]).map((kind) => {
      const needle = view[kind].needle;
      return {
        view,
        kind,
        needle,
        tuning: TUNING[kind],
        params: withStops(TUNING[kind], needle.restAngle, needle.maxAngle),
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
      const input = needleInputs(frame);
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
