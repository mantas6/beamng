<img src="assets/icon.svg" width="64" height="64" alt="">

# gauge-web

A web dashboard that shows the current car's instrument cluster from
BeamNG.drive, styled after a 1990s Toyota Carina E cluster. A small Node.js
server receives telemetry from the game over UDP and streams it to any browser
on the local network, so the cluster can run full-screen on a second device
such as a laptop or tablet.

> Status: early development. The server, demo simulator, debug page and
> OutGauge input work; the cluster itself and the gauge-web mod are being built.

## Requirements

- Node.js 22 or newer. There are no npm dependencies and no build step.

## Running

```sh
npm start             # listen on 0.0.0.0:8500
npm run demo          # same, with the built-in demo drive forced on
node server/index.js --port 8600 --host 127.0.0.1
```

On start the server prints the URLs to open, e.g. `http://192.168.1.50:8500/`
from another device on the same network. If it cannot be reached from another
device, allow TCP port 8500 through the firewall of the machine running the
server.

- `/` - the dashboard
- `/debug.html` - live view of every telemetry field, source status and settings

## Ports

| Port | Protocol | Purpose |
| ---- | -------- | ------- |
| 8500 | TCP | HTTP: dashboard, API and event stream (`--port`, `PORT`) |
| 4444 | UDP | BeamNG OutGauge packets |
| 4445 | UDP | packets from the gauge-web BeamNG mod |

## Telemetry sources

In priority order; the highest one that has sent data in the last second wins:

1. `mod` - a BeamNG Lua mod with full data (rev limit, warning lamps, ignition)
2. `outgauge` - BeamNG's built-in OutGauge UDP output
3. `demo` - a built-in scripted drive, enabled by the `demo` setting or `--demo`

## Using OutGauge (no mod needed)

BeamNG.drive can send the standard OutGauge packet on its own:

1. In the game, open **Options** and find the **OutGauge** settings (in recent
   versions they are among the protocol / UDP output options; the exact menu
   location and labels may differ by game version).
2. Enable OutGauge.
3. Set the IP address to `127.0.0.1` when gauge-web runs on the same PC as the
   game, or to the server machine's address (e.g. `192.168.1.50`) if it runs
   elsewhere.
4. Set the port to gauge-web's `outgauge.port` setting (default `4444`).

Drive a car and the debug page should show `source: outgauge`. The `udp`
column of its Sources table shows whether the port is bound; if another
program already uses it, change `outgauge.port` (and the game's port to
match). The listener rebinds immediately, no restart needed.

OutGauge cannot provide:

- the rev limit, so choose the 6k or 8k dial variant manually
  (`display.variant`)
- the odometer
- the ignition state (only whether the engine runs)
- the low beam, fog, check engine and low fuel lamps (shown as unknown)

## Settings

Stored in `data/settings.json` (override the directory with
`GAUGE_WEB_DATA_DIR`). Read and change them with `GET /api/settings` and
`PUT /api/settings` (partial objects are merged). `--port`, `--host` and
`PORT` override the HTTP address for one run without changing the file.

## API

- `GET /events` - Server-Sent Events: `settings` on connect and on change,
  `frame` up to 60 times a second (the frame format is documented in
  `server/telemetry.js`)
- `GET /api/status` - active source, per-source packet rates, uptime, URLs
- `GET /api/settings`, `PUT /api/settings`

## Development

```sh
npm test
node scripts/send-outgauge.js                  # fake OutGauge to 127.0.0.1:4444
node scripts/send-outgauge.js --host <server-ip> --port 4444 --hz 60
```

`scripts/send-outgauge.js` sends synthetic OutGauge packets with slowly
varying values (a looping drive with the engine off for the first few
seconds), so the OutGauge path can be tested without the game.
