<img src="assets/icon.svg" width="64" height="64" alt="">

# gauge-web

A web dashboard that shows the current car's instrument cluster from
BeamNG.drive, styled after a 1990s Toyota Carina E cluster. A small Node.js
server receives telemetry from the game over UDP and streams it to any browser
on the local network, so the cluster can run full-screen on a second device
such as a laptop or tablet.

> Status: early development. The server, demo simulator and debug page work;
> the cluster itself and the game connections are being built.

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
```
