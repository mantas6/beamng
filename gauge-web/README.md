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
> speedometer with the odometer and trip counter, the fuel and temperature
> gauges, the warning and indicator lamps and the night illumination.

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

### Fuel and temperature gauges

The two small gauges between the dials work like the real thermal (bimetal)
gauges: slow and heavily damped, without overshoot. They are modelled as two
lags in series (heater coil 1.0 s, then bimetal and needle 1.8 s for the
temperature; 2.0 s and 3.6 s for the slower fuel gauge), so the temperature
needle takes about 7 s and the fuel needle about 14 s to cover most of a
change. They are on the ignition circuit: with the ignition off or no signal
they sink slowly onto their pins, and climb slowly to the reading when it comes
on (an unknown ignition, as from OutGauge, counts as on).

The temperature scale is deliberately not linear, like the original: the
needle leaves the cold stop at 50 °C, sits nearly still a little below the
middle across the normal 80-100 °C range, and reaches H at about 128 °C; the
red band starts at about 121 °C (`TEMP_POINTS` in `needle-physics.js`).

### Warning and indicator lamps

| Lamp | Where | Colour | From | OutGauge |
| ---- | ----- | ------ | ---- | -------- |
| Turn signals / hazards | either side of the temperature gauge | green | `signalL`, `signalR` (hazards blink both) | yes |
| Low beam (lights on) | top-left corner | green | `lowBeam` | no |
| High beam | top-left corner | blue | `highBeam` | yes |
| Front fog | top-left corner | green | `fog` | no |
| ABS | top-right corner | amber | `abs` | yes |
| Traction / stability control | top-right corner | amber | `tc` | yes |
| Oil pressure | bottom-left corner | red | `oil` | yes |
| Parking brake | bottom-left corner | red | `handbrake` | yes |
| Charge (battery) | bottom-left corner | red | `battery` | yes |
| Check engine | left of the fuel gauge | amber | `checkEngine` | no |
| Low fuel | right of the fuel gauge | amber | `lowFuel`, else derived from the fuel level | derived |
| Glow plugs (6k only) | bottom-right corner | amber | **synthesised** | synthesised only with a known ignition, so not with OutGauge |
| ECONOMY (8k only) | on the tachometer | green | **synthesised** | yes |

The mod and the demo report every lamp bit; lamps a car does not have arrive
as unknown. Unknown lamps stay dark, except that an unknown low-fuel lamp is
derived from the fuel level (on below 10 %, off again above 13 %). The game has
no glow-plug or economy signal, so those two are synthesised in the browser:

- **Glow plugs** (diesel cluster): lit when the ignition is switched on with
  the engine stopped, for 8 s at -10 °C coolant down to 0.8 s at 70 °C and
  above, and out as soon as the engine runs or the ignition is switched off.
- **ECONOMY** (petrol cluster): the real lamp is a vacuum switch, lit at light
  load. Here it lights after 0.6 s of driving above 20 km/h at no more than 30 %
  throttle with the engine running, and goes out at once above 42 % throttle,
  below 12 km/h or when the engine stops; the gaps keep it from flickering.

With the ignition off or at accessory only the turn signals / hazards and the
headlamp indicators can light, as on the real car; with no signal nothing
does. When the ignition is unknown (OutGauge) the lamp bits are shown as
given. Unlit lamps are almost invisible, like the dead-front panel of the
original. Lamps fade like incandescent bulbs, up in about 22 ms and down in
about 65 ms (time constants), so blinking indicators have soft edges.

### Illumination

`display.illumination` is `auto` (default), `on` or `off`. In `auto` the
dash is lit when the low or high beam is on; sources that cannot report the
headlamps (OutGauge) leave it unlit. Like the real panel lights it needs power:
with the ignition off or no signal it goes dark unless the setting is `on`.
Lit, the room goes dark, the print is back-lit in a soft green-white, the
needles glow orange-red, the red zones stay red and the counters are lit. The
change fades over a few hundred milliseconds.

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
- the low beam, fog, check engine and low fuel lamps (shown as unknown; low
  fuel is then derived from the fuel level), so `auto` illumination stays off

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
| `fuel=<0..1>`, `temp=<deg C>` | small gauge readings (omitted: needle on its pin) |
| `ignition=0\|1\|2\|3` | ignition position; below 2 the tachometer and small gauges rest (default: unknown, counts as on) |
| `lamps=<id,id,...>`, `lamps=all` | light these lamps: `signalL`, `signalR`, `lowBeam`, `highBeam`, `fog`, `handbrake`, `oil`, `battery`, `checkEngine`, `lowFuel`, `abs`, `tc`, `glow` (6k), `economy` (8k) |
| `economy=1` | light the ECONOMY lamp (8k), same as adding it to `lamps` |
| `night=1` | illumination on (night look) |
| `slots=1` | outline the layout slots (works live too) |

`/?script=1` (not static) plays a looping scripted sequence of sharp steps
instead of live data, to review the needle physics: ignition on, cranking,
start, a blip, a speed step, an upshift, ignition off while rolling, the stop
and an ignition-unknown (OutGauge-like) stretch. Add `variant=6k` or `8k` to
pick the dial. It does not change the stored distances.

For example `/?static=1&variant=6k&rpm=2000&speed=60&fuel=0.6&temp=90&lamps=all`
shows every lamp lit, and adding `&night=1` the night look.

The dashboard code lives in `public/js/dash/`: `layout.js` (stage geometry and
reserved slots), `variants.js` (dial and small gauge configurations and variant
selection), `geometry.js` (pure dial maths), `needle-physics.js` (pure needle
and thermal gauge dynamics, the temperature scale, ignition rules and the
tuning constants), `lamps.js` (pure lamp rules: which lamps are lit, the
synthesised lamps, bulb fading and illumination), `odometer.js` (pure drum
maths and distance bookkeeping), `script.js` (the `?script=1` sequence),
`dial.js`, `needle.js`, `counters.js`, `icons.js` (the pictograms) and
`lamp-panel.js` (SVG rendering), `motion.js` (feeds frames through the needle
and gauge physics), `palette.js` (day and night colours as CSS custom
properties) and `main.js`.

`test/mod.test.js` also runs the mod's Lua code through
`test/lua/gaugeweb_harness.lua` and checks its packets with the Node parser.
That needs LuaJIT (`luajit` on `PATH`, or set `LUAJIT=/path/to/luajit`); the
check is skipped without it.
