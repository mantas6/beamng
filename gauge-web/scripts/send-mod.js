#!/usr/bin/env node
// @ts-check
// Dev tool: sends synthetic gauge-web mod packets, as the BeamNG mod would,
// so the mod source can be tested without the game.
import { MOD_LAMP as L, encodeModPacket } from "../server/sources/mod.js";
import { runSender } from "./lib/fake-sender.js";

// Lamps of a petrol car with ABS and ESC.
const FITTED = Object.values(L).reduce((a, b) => a | b, 0);
const START_ODOMETER_M = 123_456_000;

runSender({
  script: "scripts/send-mod.js",
  what: "gauge-web mod packets",
  defaultPort: 4445,
  flags: { "oil-low": "report the engine oil level as low (the oil-level lamp)" },
  packet(d, flags) {
    // Accessory for the first 1.5 s, then ignition on (cranking is not simulated).
    const ignition = d.running || d.cycle >= 1.5 ? 2 : 1;
    let on = 0;
    if (!d.running && ignition >= 2) on |= L.oil | L.battery;
    if (d.handbrake) on |= L.handbrake;
    if (d.signalL && d.blink) on |= L.signalL;
    if (d.highBeam) on |= L.highBeam;
    else if (d.running) on |= L.lowBeam;
    if (d.fuel < 0.1) on |= L.lowFuel;
    if (d.cruise) on |= L.cruise;
    if (flags["oil-low"]) on |= L.oilLevel;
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
