<img src="assets/icon.svg" width="64" height="64" alt="">

# gauge-web

A web dashboard that shows the current car's instrument cluster from
BeamNG.drive, styled after a 1990s Toyota Carina E cluster. A small Node.js
server receives telemetry from the game over UDP and streams it to any browser
on the local network, so the cluster can run full-screen on a second device
such as a laptop or tablet.

> Status: early development. The server, demo simulator, debug page, OutGauge
> input and the receiving side of the gauge-web mod work; the mod itself has not
> yet been run inside the game. The dashboard shows the tachometer and
> speedometer with the odometer and trip counter; the small gauges and warning
> lamps are being built.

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

- `/` - the dashboard (press `D`, or use the hidden link in the bottom-right
  corner, to reach the debug page)
- `/debug.html` - live view of every telemetry field, source status and settings

The dashboard is drawn on a fixed 16:10 stage that fills a 16:10 screen and is
letterboxed on other screens. It has two variants: `6k` (diesel / low range:
0-6000 r/min, 0-220 km/h) and `8k` (petrol: 0-8000 r/min, 0-240 km/h). With
`display.variant` set to `auto` it picks `6k` for cars with a rev limit up to
5500 r/min (or, when the rev limit is unknown, for diesels) and `8k` otherwise.

### Needles and counters

The needles move like real ones rather than jumping to each reading: each is a
damped spring-mass system with hard end stops, pulled towards the current
reading. The tachometer is quick with a slight overshoot on a sharp change; the
speedometer is heavier and does not overshoot. Like on the real car the
tachometer is electric: it drops onto its pin when the ignition is off and
rises when it comes on (sources that cannot report the ignition, such as
OutGauge, count as on). The speedometer shows wheel speed regardless of the
ignition. With no signal both fall to rest.

The odometer (whole km) and trip counter (km and tenths) are rolling drums
with mechanical carry. The total follows the car's odometer when the source
has one (the mod); otherwise (OutGauge) the browser adds up the distance from
the speed, starting from the last value it showed. The trip counts the
distance driven and wraps after 999.9. **Click or tap the trip counter, or
press `T`, to reset it.** Both values are kept in the browser's local storage
(`gaugeWeb.odometer`, `gaugeWeb.trip`), so each device has its own trip. When a
different car is spawned the total rolls quickly to that car's reading and the
trip is not affected.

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

## BeamNG mod (recommended)

The gauge-web mod (in `mod/`) adds a small UDP protocol to the game that sends
everything OutGauge lacks: the rev limit and idle rpm, the odometer, the
ignition position, the fuel type, the vehicle name and the low beam, fog,
hazard, check engine and low fuel lamps. Lamps a car does not have (e.g. ABS,
traction control) are reported as unknown instead of off. The charge and oil
lamps light, as on a real dash, when the ignition is on and the engine is not
running.

Install it with the script (Linux; needs bash):

```sh
scripts/install-mod.sh                          # find the user folder, install
scripts/install-mod.sh --user-dir <path>        # or name it explicitly
scripts/install-mod.sh --host 192.168.1.50 --port 4445   # gauge-web elsewhere
scripts/install-mod.sh --dry-run                # show what would happen
scripts/install-mod.sh --uninstall
```

It copies `mod/` to `<user folder>/mods/unpacked/gaugeweb/` and touches nothing
else. Without `--user-dir` it looks for the native Linux build and for the
Windows build under Steam/Proton; if it finds none or several, it asks for
`--user-dir` (the game launcher's **Manage User Folder** shows the folder). By
hand: copy the contents of `mod/` to that `gaugeweb` folder and edit the two
constants at the top of `lua/vehicle/protocols/gaugeweb.lua`.

- **Address and port**: the mod sends to the host and port written into
  that file (default `127.0.0.1:4445`). The port must equal gauge-web's
  `mod.port` setting; the host is the machine running gauge-web. Re-run the
  script with `--host`/`--port` after changing them.
- **Game setting**: the game only loads such protocols when the option for
  third-party UDP protocols is on (setting `protocols_others_enabled`; the
  menu label may differ by version). The mod switches it on when it is
  activated and logs a line saying so; if no data arrives, check the option
  and that the mod is active in the mod manager.
- Restart the game (or press Ctrl+L) after installing. Drive a car and the
  debug page should show `source: mod`. The mod outranks OutGauge, so both
  can stay enabled.
- **Uninstall**: `scripts/install-mod.sh --uninstall` or delete the
  `mods/unpacked/gaugeweb` folder. The third-party protocols option is left
  as it is.

The mod has not yet been run inside the game. It was written against the
game's Lua code and tested outside it with LuaJIT and stubbed game values.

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
node scripts/send-mod.js                       # fake mod packets to 127.0.0.1:4445
```

The sender scripts send synthetic packets with slowly varying values (a
looping drive with the engine off for the first few seconds), so both UDP
paths can be tested without the game.

### Dashboard static mode

URL parameters render a fixed state without opening the event stream, for
screenshots and layout work, e.g. `/?static=1&variant=6k&rpm=3200&speed=87`:

| Parameter | Meaning |
| --------- | ------- |
| `static=1` | render once from the parameters, no live data |
| `variant=6k\|8k\|auto` | dial variant (default `auto`) |
| `maxRpm=<n>`, `fuelType=<s>` | inputs for `auto` variant selection |
| `rpm=<n>`, `speed=<km/h>` | needle values (clamped at the end stops) |
| `rest=1` | needles on their stop pins, as with no signal |
| `odometer=<km>`, `trip=<km>` | counter readings, e.g. `odometer=323166.4&trip=30.7` (fractions show drums mid-roll) |
| `economy=1` | light the ECONOMY lamp (8k) |
| `slots=1` | outline the layout slots reserved for later gauges and lamps (works live too) |

`/?script=1` (not static) plays a looping scripted sequence of sharp steps
instead of live data, to review the needle physics: ignition on, cranking,
start, a blip, a speed step, an upshift, ignition off while rolling, the stop
and an ignition-unknown (OutGauge-like) stretch. Add `variant=6k` or `8k` to
pick the dial. It does not change the stored distances.

The dashboard code lives in `public/js/dash/`: `layout.js` (stage geometry and
reserved slots), `variants.js` (dial configurations and variant selection),
`geometry.js` (pure dial maths), `needle-physics.js` (pure needle dynamics,
ignition rules and the tuning constants), `odometer.js` (pure drum maths and
distance bookkeeping), `script.js` (the `?script=1` sequence), `dial.js`,
`needle.js` and `counters.js` (SVG rendering), `motion.js` (feeds frames
through the needle physics), `palette.js` (colours as CSS custom properties)
and `main.js`.

`test/mod.test.js` also runs the mod's Lua code through
`test/lua/gaugeweb_harness.lua` and checks its packets with the Node parser.
That needs LuaJIT (`luajit` on `PATH`, or set `LUAJIT=/path/to/luajit`); the
check is skipped without it.
