// @ts-check
/**
 * Scripted step inputs for reviewing the needle physics (`?script=1`): sharp
 * steps the real data never has, on a loop, without a server. No DOM.
 */

export const SCRIPT_LOOP_S = 24;

/**
 * [start s, ignition, rpm, speed km/h]; `null` ignition with source "script"
 * behaves like OutGauge. Before the first row and after the last: no signal.
 * @type {readonly [number, 0|1|2|3|null, number, number][]}
 */
const STEPS = [
  [1, 0, 0, 0], // signal, ignition off
  [2, 2, 0, 0], // ignition on, engine stopped: tach stays on the pin
  [3, 3, 250, 0], // cranking
  [3.6, 2, 1400, 0], // started, fast idle
  [4.6, 2, 800, 0], // idle
  [6, 2, 4000, 0], // blip
  [7, 2, 800, 0],
  [8.5, 2, 3000, 100], // driving
  [11, 2, 2000, 100], // upshift
  [13, 2, 2050, 103],
  [13.5, 2, 1980, 98], // small changes
  [14, 2, 2000, 100],
  [15, 0, 2000, 100], // ignition off while rolling: tach drops, speedo keeps reading
  [17, 0, 0, 0], // stopped: speedo onto the pin
  [18, 2, 800, 0],
  [19, null, 2500, 60], // ignition unknown (OutGauge): treated as on
  [21, 0, 0, 0],
];
const END_S = 23;

/**
 * Frame for loop time `t` seconds (the loop repeats every SCRIPT_LOOP_S).
 * @param {number} t
 */
export function scriptFrame(t) {
  const lt = ((t % SCRIPT_LOOP_S) + SCRIPT_LOOP_S) % SCRIPT_LOOP_S;
  let row = null;
  for (const s of STEPS) if (s[0] <= lt) row = s;
  if (!row || lt >= END_S) return { source: null, t: t * 1000, rpm: 0, speed: 0, ignition: null, odometer: null, vehicle: null };
  return { source: "script", t: t * 1000, ignition: row[1], rpm: row[2], speed: row[3], odometer: null, vehicle: null };
}
