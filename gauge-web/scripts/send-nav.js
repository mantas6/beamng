#!/usr/bin/env node
// @ts-check
// Dev tool: sends synthetic navigation datagrams, as the BeamNG mod would in
// the BeamNG.Earth level, so the map page can be tested without the game.
// Independent of scripts/send-mod.js; run both for the dashboard and the map.
import { createFakeNav } from "./lib/fake-nav.js";
import { runSender } from "./lib/fake-sender.js";

/** @type {ReturnType<typeof createFakeNav> | null} */
let nav = null;

runSender({
  script: "scripts/send-nav.js",
  what: "navigation datagrams",
  defaultPort: 4445,
  defaultHz: 10,
  flags: {
    "no-route": "drive without a destination or planned route",
    camera: "report the free camera: no car position",
  },
  packet(d, flags) {
    nav ??= createFakeNav({ route: !flags["no-route"], camera: flags.camera });
    return nav.tick(d.t, d.kmh);
  },
});
