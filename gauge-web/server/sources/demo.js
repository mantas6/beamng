// @ts-check
import { createDemoNavModel, demoRouteMessages } from "./demo-nav.js";

/**
 * Built-in simulator: a scripted, looping drive that exercises every frame
 * field. Fully deterministic: the model only advances by the dt it is given.
 */

/** @typedef {import("../telemetry.js").PartialFrame} PartialFrame */

/**
 * @typedef {object} Car
 * @property {string} vehicle
 * @property {string} fuelType
 * @property {number} maxRpm
 * @property {number} idleRpm
 * @property {number} shiftRpm
 * @property {number[]} kmhPer1000  per gear, index 0 unused
 * @property {number} accel         km/h per second in 1st gear at full throttle
 * @property {number} cruise        km/h
 * @property {number} maxBoost      bar
 * @property {number} startFuel
 * @property {number} startOdometer
 */

/** @type {Car[]} */
export const CARS = [
  {
    vehicle: "Demo saloon (petrol)",
    fuelType: "gasoline",
    maxRpm: 6800,
    idleRpm: 800,
    shiftRpm: 6000,
    kmhPer1000: [0, 7.2, 12.8, 19, 25.5, 32],
    accel: 14,
    cruise: 105,
    maxBoost: 0,
    startFuel: 0.7,
    startOdometer: 187432.6,
  },
  {
    vehicle: "Demo saloon (diesel)",
    fuelType: "diesel",
    maxRpm: 4800,
    idleRpm: 750,
    shiftRpm: 3900,
    kmhPer1000: [0, 8.4, 15.2, 23.5, 32, 40.5],
    accel: 11,
    cruise: 95,
    maxBoost: 0.9,
    startFuel: 0.13,
    startOdometer: 243117.0,
  },
];

/**
 * Outside air temperature, deg C, `seconds` after the demo started: a slow
 * swing between 12 and 18 C over half an hour. Cold engines start from it.
 * @param {number} seconds
 */
export function ambientAt(seconds) {
  return 15 + 3 * Math.sin((2 * Math.PI * seconds) / 1800);
}
export const LOOP_S = 80;
const LOW_FUEL = 0.12;
const SHIFT_S = 0.35;

/**
 * Script for one loop: what the "driver" does at loop time `lt` (seconds).
 * @param {number} lt
 */
function script(lt) {
  return {
    ignition: lt < 2 ? 0 : lt < 3 ? 1 : lt < 5.5 ? 2 : lt < 6.5 ? 3 : lt < 71 ? 2 : lt < 73 ? 1 : 0,
    engineWanted: lt >= 5.5 && lt < 70,
    handbrake: lt < 11 || lt >= 64,
    inGear: lt >= 10 && lt < 63,
    phase: lt < 12 ? "idle" : lt < 30 ? "accelerate" : lt < 54 ? "cruise" : lt < 63 ? "brake" : "idle",
    signalL: lt >= 32 && lt < 37,
    signalR: lt >= 39 && lt < 43,
    hazard: lt >= 46 && lt < 51,
    lowBeam: lt >= 35 && lt < 68,
    highBeam: lt >= 42 && lt < 52,
    fog: lt >= 47 && lt < 58,
    // Cruise control set once the speed has settled, cancelled by the brake pedal
    cruise: lt >= 33 && lt < 54,
  };
}

/** Deterministic demo model. Call `step(dtSeconds)` to advance; it returns a full partial frame. */
export function createDemoModel() {
  let loop = 0;
  let lt = 0;
  let elapsed = 0;
  /** @type {number[]} */
  const odometers = CARS.map((c) => c.startOdometer);
  /** @type {ReturnType<typeof freshState>} */
  let st = freshState(CARS[0], ambientAt(0));

  /** @param {Car} car @param {number} ambient */
  function freshState(car, ambient) {
    return {
      speed: 0,
      rpm: 0,
      gear: 0,
      shiftLeft: 0,
      throttle: 0,
      brake: 0,
      clutch: 0,
      water: ambient,
      oil: ambient,
      fuel: car.startFuel,
      boost: 0,
      running: false,
      runningFor: 0,
    };
  }

  /**
   * @param {number} dt seconds
   * @returns {PartialFrame}
   */
  function step(dt) {
    lt += dt;
    elapsed += dt;
    const ambient = ambientAt(elapsed);
    if (lt >= LOOP_S) {
      lt -= LOOP_S;
      loop++;
      st = freshState(CARS[loop % CARS.length], ambient);
    }
    const carIndex = loop % CARS.length;
    const car = CARS[carIndex];
    const s = script(lt);

    if (s.ignition === 3 && !st.running) st.rpm = Math.min(250, st.rpm + 900 * dt);
    if (s.ignition === 3 && lt > 6.2) st.running = true;
    if (!s.engineWanted) st.running = false;
    st.runningFor = st.running ? st.runningFor + dt : 0;

    // Driver inputs
    let throttle = 0;
    let brake = 0;
    if (st.running && s.inGear) {
      if (s.phase === "accelerate") throttle = st.speed < car.cruise ? 0.85 : cruiseThrottle(car, st.speed);
      else if (s.phase === "cruise") throttle = cruiseThrottle(car, st.speed);
      else if (s.phase === "brake") brake = st.speed > 0.5 ? 0.55 : 0.2;
    }
    if (s.handbrake && st.speed < 0.5) brake = Math.max(brake, s.inGear ? 0.3 : 0);

    // Gear selection
    if (!s.inGear || !st.running) st.gear = 0;
    else if (st.gear === 0) st.gear = 1;
    const ratio = car.kmhPer1000;
    if (st.shiftLeft > 0) st.shiftLeft = Math.max(0, st.shiftLeft - dt);
    if (st.gear > 0 && st.shiftLeft === 0) {
      const gearRpm = (st.speed / ratio[st.gear]) * 1000;
      const top = st.gear === ratio.length - 1;
      const nextRpm = top ? 0 : (st.speed / ratio[st.gear + 1]) * 1000;
      // Hard throttle revs out to shiftRpm; light throttle short-shifts.
      const upAt = throttle > 0.8 ? car.shiftRpm : car.maxRpm * 0.42;
      if (!top && throttle > 0 && gearRpm >= upAt && nextRpm > car.idleRpm * 1.6) {
        st.gear++;
        st.shiftLeft = SHIFT_S;
      } else if (st.gear > 1 && gearRpm < car.idleRpm * 1.4 && throttle < 0.5) {
        st.gear--;
      }
    }
    const shifting = st.shiftLeft > 0;
    if (shifting) throttle = 0;

    // Longitudinal dynamics, km/h per second
    const drive = st.gear > 0 && !shifting ? throttle * car.accel * (ratio[1] / ratio[st.gear]) ** 0.6 : 0;
    const drag = st.speed > 0 ? 0.25 + 0.00035 * st.speed * st.speed : 0;
    const braking = brake * 22;
    st.speed = Math.max(0, st.speed + (drive - drag - braking) * dt);
    if (st.gear === 1 && st.speed < 3 && s.phase === "brake") st.speed = Math.max(0, st.speed - 2 * dt);

    // Engine speed: follows the wheels when the clutch is engaged, else idle/throttle
    let clutch = 0;
    let targetRpm = 0;
    if (st.running) {
      const freeRpm = car.idleRpm + throttle * (car.maxRpm - car.idleRpm) * 0.5;
      const wheelRpm = st.gear > 0 ? (st.speed / ratio[st.gear]) * 1000 : 0;
      if (st.gear === 0 || shifting) {
        clutch = st.gear === 0 ? 0 : 1;
        targetRpm = shifting ? Math.max(car.idleRpm, wheelRpm) : freeRpm;
      } else if (wheelRpm < car.idleRpm * 1.25) {
        clutch = Math.min(1, Math.max(0, 1 - wheelRpm / (car.idleRpm * 1.25)));
        targetRpm = Math.max(wheelRpm, st.gear === 1 && throttle > 0 ? car.idleRpm + 900 * throttle : car.idleRpm);
      } else {
        targetRpm = wheelRpm;
      }
      if (st.runningFor < 1.2) targetRpm = car.idleRpm * (1.5 - 0.4 * st.runningFor);
      targetRpm = Math.min(targetRpm, car.maxRpm);
      st.rpm += (targetRpm - st.rpm) * Math.min(1, dt / 0.12);
    } else if (s.ignition !== 3) {
      st.rpm = Math.max(0, st.rpm - 1500 * dt);
    }
    if (s.handbrake && st.speed < 0.5 && !s.inGear) clutch = 0;

    // Temperatures, fuel, boost, odometer
    const load = st.running ? st.rpm / car.maxRpm : 0;
    const waterTarget = st.running ? 90 : ambient;
    st.water += (waterTarget - st.water) * Math.min(1, dt * (st.running ? 0.045 + 0.04 * load : 0.003));
    st.oil += (st.water - 2 + 8 * load - st.oil) * Math.min(1, dt * 0.03);
    if (st.running) st.fuel = Math.max(0, st.fuel - (0.00015 + 0.0015 * throttle * load) * dt);
    const boostTarget = st.running ? car.maxBoost * throttle * Math.min(1, Math.max(0, (st.rpm - 1500) / 1500)) : 0;
    st.boost += (boostTarget - st.boost) * Math.min(1, dt / 0.4);
    odometers[carIndex] += (st.speed * dt) / 3600;

    st.throttle = throttle;
    st.brake = brake;
    st.clutch = clutch;

    // Lamps
    const ignOn = s.ignition >= 2;
    const anyPower = s.ignition >= 1;
    const blink = lt % 0.7 < 0.35;
    const signalL = (anyPower && s.signalL) || s.hazard;
    const signalR = (anyPower && s.signalR) || s.hazard;

    return {
      speed: round(st.speed, 2),
      rpm: Math.round(st.rpm),
      maxRpm: car.maxRpm,
      idleRpm: car.idleRpm,
      fuel: round(st.fuel, 4),
      waterTemp: round(st.water, 1),
      oilTemp: round(st.oil, 1),
      ambientTemp: round(ambient, 1),
      boost: round(Math.max(0, st.boost), 3),
      gear: st.gear === 0 ? "N" : String(st.gear),
      throttle: round(throttle, 3),
      brake: round(brake, 3),
      clutch: round(clutch, 3),
      odometer: round(odometers[carIndex], 3),
      ignition: /** @type {0|1|2|3} */ (s.ignition),
      engineRunning: st.running,
      fuelType: car.fuelType,
      vehicle: car.vehicle,
      lamps: {
        signalL: signalL && blink,
        signalR: signalR && blink,
        hazard: s.hazard,
        lowBeam: anyPower && s.lowBeam,
        highBeam: anyPower && s.lowBeam && s.highBeam,
        fog: anyPower && s.lowBeam && s.fog,
        handbrake: ignOn && s.handbrake,
        oil: ignOn && !st.running,
        battery: ignOn && !st.running,
        checkEngine: ignOn && !st.running,
        lowFuel: ignOn && st.fuel < LOW_FUEL,
        // Fitted but never needed on this drive (the dashboard's bulb check lights them when the ignition comes on)
        abs: false,
        tc: false,
        cruise: st.running && s.cruise,
        oilLevel: false,
        doorAjar: false,
        brakeFault: false,
        engineFault: false,
        tyre: false,
        escOff: false,
        // Two-wheel drive cars: no 4WD or low range lamps
        fourWd: null,
        lowRange: null,
      },
    };
  }

  return {
    step,
    /** Seconds into the current loop and the loop count, for tests/diagnostics. */
    position: () => ({ loop, loopTime: lt, car: CARS[loop % CARS.length].vehicle }),
  };
}

/** @param {Car} car @param {number} speed */
function cruiseThrottle(car, speed) {
  return Math.min(1, Math.max(0, 0.22 + (car.cruise - speed) * 0.08));
}

/** @param {number} x @param {number} digits */
function round(x, digits) {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

/** How often the mod sends its navigation state, and so the demo. */
const NAV_INTERVAL_MS = 100;

/**
 * Runs the demo model in real time and pushes frames to the hub (~60 Hz),
 * and the same car's drive along the demo route to the nav state (10 Hz).
 *
 * @param {object} opts
 * @param {import("../telemetry.js").Hub} opts.hub
 * @param {import("../nav.js").Nav} [opts.nav]
 * @param {() => number} [opts.now]
 * @param {number} [opts.intervalMs]
 */
export function createDemoSource({ hub, nav, now = () => performance.now(), intervalMs = 1000 / 60 }) {
  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;
  let model = createDemoModel();
  let navModel = createDemoNavModel();
  let last = 0;
  let navDue = 0;

  /** @param {number} t @param {number} dt seconds @param {number} kmh */
  function stepNav(t, dt, kmh) {
    const state = navModel.step(dt, kmh / 3.6);
    if (!nav || t < navDue) return;
    navDue = Math.max(navDue + NAV_INTERVAL_MS, t);
    nav.push("demo", { type: "state", state });
  }

  return {
    get running() {
      return timer !== null;
    },
    start() {
      if (timer) return;
      model = createDemoModel();
      navModel = createDemoNavModel();
      last = now();
      navDue = last;
      stepNav(last, 0, 0);
      if (nav) for (const message of demoRouteMessages()) nav.push("demo", message);
      timer = setInterval(() => {
        const t = now();
        const dt = Math.min(0.1, Math.max(0, (t - last) / 1000));
        last = t;
        const frame = model.step(dt);
        hub.push("demo", frame);
        stepNav(t, dt, frame.speed ?? 0);
      }, intervalMs);
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
      hub.reset("demo");
      nav?.reset("demo");
    },
  };
}
