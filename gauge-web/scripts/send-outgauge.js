#!/usr/bin/env node
// @ts-check
// Dev tool: sends synthetic OutGauge packets, as BeamNG would, so the
// outgauge source can be tested without the game.
import { DL, encodeOutGauge } from "../server/sources/outgauge.js";
import { runSender } from "./lib/fake-sender.js";

// Lamps a typical BeamNG car reports (no shift light).
const FITTED = DL.FULLBEAM | DL.HANDBRAKE | DL.SIGNAL_L | DL.SIGNAL_R | DL.OILWARN | DL.BATTERY | DL.ABS | DL.TC;

runSender({
  script: "scripts/send-outgauge.js",
  what: "OutGauge packets",
  defaultPort: 4444,
  packet(d) {
    let show = 0;
    if (!d.running) show |= DL.BATTERY | DL.OILWARN;
    if (d.handbrake) show |= DL.HANDBRAKE;
    if (d.signalL && d.blink) show |= DL.SIGNAL_L;
    if (d.highBeam) show |= DL.FULLBEAM;
    return encodeOutGauge({
      gear: d.gear + 1,
      speed: d.kmh / 3.6 + (Math.random() - 0.5) * 0.02,
      rpm: d.rpm,
      turbo: d.boost,
      engTemp: d.waterTemp,
      fuel: d.fuel,
      oilTemp: d.oilTemp,
      dashLights: FITTED,
      showLights: show,
      throttle: d.throttle,
      brake: d.brake,
      clutch: 0,
    });
  },
});
