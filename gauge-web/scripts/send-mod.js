#!/usr/bin/env node
// @ts-check
// Dev tool: sends synthetic gauge-web mod packets, as the BeamNG mod would,
// so the mod source can be tested without the game.
import { MOD_LAMP as L, encodeModPacket } from "../server/sources/mod.js";
import { runSender } from "./lib/fake-sender.js";

// Lamps of a petrol car with ABS, ESC and part-time four-wheel drive.
const FITTED = Object.values(L).reduce((a, b) => a | b, 0);

/** Extra options, each reporting one lamp bit as on for the whole run. */
const FAULTS = {
  "oil-low": { bit: L.oilLevel, help: "report the engine oil level as low (the oil-level lamp)" },
  "door-ajar": { bit: L.doorAjar, help: "report a door as open (the door lamp)" },
  "brake-fault": { bit: L.brakeFault, help: "report a failed or overheated brake (lights the brake lamp)" },
  "engine-fault": { bit: L.engineFault, help: "report engine damage (lights the check engine lamp)" },
  tyre: { bit: L.tyre, help: "report a flat tyre (the tyre pressure lamp)" },
  "4wd": { bit: L.fourWd, help: "report four-wheel drive as engaged (the 4WD lamp)" },
  "low-range": { bit: L.lowRange, help: "report the transfer case in low range (the LOW lamp)" },
  "esc-off": { bit: L.escOff, help: "report stability control as switched off (the ESC OFF lamp)" },
};
const START_ODOMETER_M = 123_456_000;

runSender({
  script: "scripts/send-mod.js",
  what: "gauge-web mod packets",
  defaultPort: 4445,
  flags: Object.fromEntries(Object.entries(FAULTS).map(([name, { help }]) => [name, help])),
  packet(d, flags) {
    const { ignition } = d;
    let on = 0;
    if (!d.running && ignition >= 2) on |= L.oil | L.battery;
    if (d.handbrake) on |= L.handbrake;
    if (d.signalL && d.blink) on |= L.signalL;
    if (d.highBeam) on |= L.highBeam;
    else if (d.running) on |= L.lowBeam;
    if (d.fuel < 0.1) on |= L.lowFuel;
    if (d.cruise) on |= L.cruise;
    for (const [name, { bit }] of Object.entries(FAULTS)) if (flags[name]) on |= bit;
    const speed = d.kmh / 3.6 + (Math.random() - 0.5) * 0.02;
    return encodeModPacket({
      odometer: START_ODOMETER_M + d.t * 15,
      wheelSpeed: speed,
      airSpeed: d.kmh / 3.6,
      rpm: d.rpm,
      maxRpm: 6500,
      idleRpm: 800,
      fuel: d.fuel,
      waterTemp: d.waterTemp,
      oilTemp: d.oilTemp,
      ambientTemp: d.ambientTemp,
      boost: d.boost,
      throttle: d.throttle,
      brake: d.brake,
      clutch: 0,
      lampsAvailable: FITTED,
      lampsOn: on,
      gearIndex: d.gear,
      gear: d.gear === 0 ? "N" : String(d.gear),
      ignition,
      engineRunning: d.running ? 1 : 0,
      fuelType: "gasoline",
      vehicle: "sedan/base_M",
    });
  },
});
