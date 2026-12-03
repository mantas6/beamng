<img src="assets/icon.svg" width="64" height="64" alt="">

# gauge-web

A web dashboard that shows the current car's instrument cluster from
BeamNG.drive, styled after a 1990s Toyota Carina E cluster or a 2000s Toyota
Avensis II (T25) cluster (the dashboard style is selectable in the settings,
so further cluster designs can be added). A small Node.js
server receives telemetry from the game over UDP and streams it to any browser
on the local network, so the cluster can run full-screen on a second device
such as a laptop or tablet.

![The Carina petrol (8k) cluster at night, with the low beam and a turn signal lit](docs/dashboard.png)

![The Avensis petrol (8k) cluster while driving, with the low beam and a turn signal lit](docs/dashboard-avensis.png)

> Status: the server, demo drive, debug page, settings dialog, OutGauge input
> and the receiving side of the gauge-web mod work and are tested. **The mod
> itself and the in-game steps below have not yet been verified inside the
> game.** The mod was written against the game's Lua code and tested outside
> it with LuaJIT and stubbed game values.

## Quick start

Requirements: Node.js 22 or newer. There are no npm dependencies and no
install or build step.

```sh
npm start             # node server/index.js, listens on 0.0.0.0:8500
npm run demo          # same, with the built-in demo drive forced on
```

On NixOS without Node.js installed, `nix run nixpkgs#nodejs -- server/index.js`
(add `--demo` for the demo drive) does the same with flakes enabled;
`nix-shell -p nodejs --run "node server/index.js"` works without them.

On start the server prints the addresses to open, e.g.
`http://192.168.1.50:8500/`. Open `http://<server-ip>:8500` in a browser on
any device on the same network (or `http://localhost:8500` on the server
itself) and make it full-screen.

The machine running the server must accept TCP port 8500 from the LAN, e.g.
`sudo ufw allow 8500/tcp` (Ubuntu), `sudo firewall-cmd --permanent
--add-port=8500/tcp && sudo firewall-cmd --reload` (Fedora),
`networking.firewall.allowedTCPPorts = [ 8500 ];` (NixOS), or allow Node.js
on private networks when Windows asks. The UDP ports from the game need no
firewall change while the game runs on the same machine.

Without the game, `npm run demo` drives a simulated car so the dashboard can
be tried at once.

## Connecting the game

The server takes telemetry from up to three sources. In priority order, the
highest one that has sent data in the last second wins:

1. `mod` - the gauge-web BeamNG mod (recommended): everything the dashboard
   can show
2. `outgauge` - BeamNG's built-in OutGauge UDP output: no install, fewer data
3. `demo` - a built-in scripted drive, enabled by the `demo` setting or
   `--demo`

The mod outranks OutGauge, so both can stay enabled. The **Status** section of
the settings dialog (or the debug page) shows which source is active and
whether each UDP port is open.

| Port | Protocol | Purpose |
| ---- | -------- | ------- |
| 8500 | TCP | dashboard, API and event stream (`http.port`) |
| 4445 | UDP | packets from the gauge-web mod (`mod.port`) |
| 4444 | UDP | BeamNG OutGauge packets (`outgauge.port`) |

### The gauge-web mod (recommended)

The mod (in `mod/`) adds a small UDP protocol to the game that sends
everything OutGauge lacks: the rev limit and idle rpm, the odometer, the
ignition position, the fuel type, the vehicle name, the outside air
temperature and the low beam, fog, hazard, check engine and low fuel lamps.
Lamps a car does not have (e.g. ABS,
traction control) are reported as unknown instead of off. The charge and oil
lamps light, as on a real dash, when the ignition is on and the engine is not
running.

Install it with the script (Linux; needs bash), run from this folder on the
machine with the game:

```sh
scripts/install-mod.sh                          # find the user folder, install
scripts/install-mod.sh --user-dir <path>        # or name it explicitly
scripts/install-mod.sh --host 192.168.1.50 --port 4445   # gauge-web elsewhere
scripts/install-mod.sh --dry-run                # show what would happen
scripts/install-mod.sh --uninstall
```

The settings dialog shows the exact command for the current settings.

It copies `mod/` to `<user folder>/mods/unpacked/gaugeweb/` and touches nothing
else. Without `--user-dir` it looks for the native Linux build and for the
Windows build under Steam/Proton; if it finds none or several, it asks for
`--user-dir` (the game launcher's **Manage User Folder** shows the folder). By
hand: copy the contents of `mod/` to that `gaugeweb` folder and edit the two
constants at the top of `lua/vehicle/protocols/gaugeweb.lua`.

- **Address and port**: the mod sends to the host and port written into that
  file (default `127.0.0.1:4445`). The port must equal gauge-web's `mod.port`
  setting; the host is the machine running gauge-web (`mod.targetHost`; leave
  `127.0.0.1` when the game and the server share a machine). Re-run the script
  with `--host`/`--port` after changing either.
- **Game setting**: the game only loads such protocols when the option for
  third-party UDP protocols is on (setting `protocols_others_enabled`; the
  menu label may differ by version). The mod switches it on when it is
  activated and logs a line saying so; if no data arrives, check the option
  and that the mod is active in the mod manager.
- Restart the game (or press Ctrl+L) after installing. Drive a car and the
  status should show the mod as the active source.
- **Uninstall**: `scripts/install-mod.sh --uninstall` or delete the
  `mods/unpacked/gaugeweb` folder. The third-party protocols option is left
  as it is.
- **After updating gauge-web**, re-run `scripts/install-mod.sh` (and restart
  the game or press Ctrl+L) so the game sends what the new version expects.
  An older installed mod keeps working, only without the newer values: a mod
  installed before the outside temperature was added (packet version 1)
  leaves `ambientTemp` unknown.

### OutGauge (no mod needed)

BeamNG.drive can send the standard OutGauge packet on its own:

1. In the game, open **Options** and find the **OutGauge** settings (in recent
   versions they are among the protocol / UDP output options; the exact menu
   location and labels may differ by game version).
2. Enable OutGauge.
3. Set the IP address to `127.0.0.1` when gauge-web runs on the same PC as the
   game, or to the server machine's address (e.g. `192.168.1.50`) if it runs
   elsewhere.
4. Set the port to gauge-web's `outgauge.port` setting (default `4444`).

OutGauge cannot provide:

- the rev limit, so choose the 6k or 8k dials by hand (`display.variant`)
- the odometer (the browser adds up the distance instead)
- the ignition state (only whether the engine runs)
- the outside air temperature (`ambientTemp` stays unknown)
- the low beam, fog, check engine and low fuel lamps (shown as unknown; low
  fuel is then derived from the fuel level), so `auto` illumination follows
  the high beam only

## Using the dashboard

The dashboard is drawn on a fixed 16:10 stage that fills a 16:10 screen (such
as most MacBooks) and is letterboxed on other screens.

### Keys and controls

| Key | Action |
| --- | ------ |
| `S` | open the settings dialog (also the gear button) |
| `F` | toggle fullscreen (also the button next to the gear, or double-click the dashboard) |
| `T` | reset the trip counter (also click or tap the trip counter on the Carina) |
| `D` | open the debug page |
| `Esc` | close the settings dialog |

Keys do nothing while the settings dialog is open. The gear and fullscreen
buttons appear in the top-right corner when the mouse moves or the screen is
touched, and fade out (with the mouse cursor) after 3 s without activity.
Browsers without the Fullscreen API (e.g. Safari on iPhone) do not show the
fullscreen button; adding the page to the home screen opens it full-screen
there instead.

The sections from Dials to Illumination describe the Carina style (the
default); the Avensis is described in its own section below.

### Dials

There are two variants: `6k` (diesel / low range: 0-6000 r/min, 0-220 km/h)
and `8k` (petrol: 0-8000 r/min, 0-240 km/h). With `display.variant` set to
`auto` it picks `6k` for cars with a rev limit up to 5500 r/min (or, when the
rev limit is unknown, for diesels) and `8k` otherwise. OutGauge reports no rev
limit, so with it choose the variant by hand.

The needles move like real ones rather than jumping to each reading: each is a
damped spring-mass system with hard end stops, pulled towards the current
reading. The tachometer is quick with a slight overshoot on a sharp change; the
speedometer is heavier and does not overshoot. Like on the real car the
tachometer is electric: it drops onto its pin when the ignition is off and
rises when it comes on (sources that cannot report the ignition, such as
OutGauge, count as on). The speedometer shows wheel speed regardless of the
ignition. With no signal both fall to rest.

### Odometer and trip

The odometer (whole km) and trip counter (km and tenths) are rolling drums
with mechanical carry. The total follows the car's odometer when the source
has one (the mod); otherwise (OutGauge) the browser adds up the distance from
the speed, starting from the last value it showed. The trip counts the
distance driven and wraps after 999.9; reset it with `T`, a click on it or the
settings dialog. Both values are kept in the browser's local storage
(`gaugeWeb.odometer`, `gaugeWeb.trip`), so each device has its own trip. When a
different car is spawned the total rolls quickly to that car's reading and the
trip is not affected.

### Fuel and temperature gauges

On the real car the fuel and temperature gauges share one round dial as two
sector gauges side by side. Here each is one half of that dial in its own
round face between the big dials, temperature at the top and fuel at the
bottom, in the real proportions: the needle pivots off to one side under a
large matte grey hub cap and reads on a short scale on the far side, a thin
arc between a broad mark at each end. The fuel gauge has its hub on the right,
E at the bottom and F at the top of the scale on the left, thin ticks at the
quarters and the pump pictogram at mid height; the temperature gauge is its
mirror image, with C and H, a short red mark just below H and the thermometer.

They work like the real thermal (bimetal) gauges: slow and heavily damped,
without overshoot. They are modelled as two lags in series (heater coil 1.0 s,
then bimetal and needle 1.8 s for the temperature; 2.0 s and 3.6 s for the
slower fuel gauge), so the temperature needle takes about 7 s and the fuel
needle about 14 s to cover most of a change. They are on the ignition circuit:
with the ignition off or no signal they sink slowly back, the fuel needle onto
E and the temperature needle onto its cold stop just below C, and climb slowly
to the reading when it comes on (an unknown ignition, as from OutGauge, counts
as on).

The temperature scale is deliberately not linear, like the original: the
needle stays on the cold stop below C up to 35 °C, reaches C at 55 °C, sits
nearly still a little below the middle across the normal 80-100 °C range,
passes the red mark at about 125 °C and reaches H at about 128 °C
(`TEMP_POINTS` in `styles/carina/tuning.js`).

### Warning and indicator lamps

| Lamp | Where | Colour | From | OutGauge |
| ---- | ----- | ------ | ---- | -------- |
| Turn signals / hazards | either side of the temperature gauge | green | `signalL`, `signalR` (hazards blink both) | yes |
| Front fog | top-left corner | green | `fog` | no |
| High beam | top-left corner | blue | `highBeam` | yes |
| Low beam (lights on) | top-left corner | green | `lowBeam` | no |
| Traction / stability control | top-right corner | amber | `tc` | yes |
| ABS | top-right corner | amber | `abs` | yes |
| Check engine | top-right corner | amber | `checkEngine` | no |
| Oil pressure | bottom-left corner | red | `oil` | yes |
| Charge (battery) | bottom-left corner | red | `battery` | yes |
| Brake (parking brake) | bottom-right corner | red | `handbrake` | yes |
| Low fuel | bottom-right corner | amber | `lowFuel`, else derived from the fuel level | derived |
| Glow plugs (6k only) | bottom-left corner, between oil and charge | amber | **synthesised** | synthesised only with a known ignition, so not with OutGauge |

The lamps are grouped by what they mean: headlamps top left, system faults
top right, the lamps that light from ignition-on until the engine runs bottom
left, and the parking brake and low fuel bottom right; the red warnings sit
in the two bottom corners.

The mod and the demo report every lamp bit; lamps a car does not have arrive
as unknown. Unknown lamps stay dark, except that an unknown low-fuel lamp is
derived from the fuel level (on below 10 %, off again above 13 %). The game has
no glow-plug signal, so that lamp (diesel cluster) is synthesised in the
browser: lit when the ignition is switched on with the engine stopped, for 8 s
at -10 °C coolant down to 0.8 s at 70 °C and above, and out as soon as the
engine runs or the ignition is switched off.

With the ignition off or at accessory only the turn signals / hazards and the
headlamp indicators can light, as on the real car; with no signal nothing
does. When the ignition is unknown (OutGauge) the lamp bits are shown as
given. Unlit lamps are almost invisible, like the dead-front panel of the
original. Lamps fade like incandescent bulbs, up in about 22 ms and down in
about 65 ms (time constants), so blinking indicators have soft edges.

### Illumination

`display.illumination` is `auto` (default), `on` or `off`. In `auto` the
dash is lit when the low or high beam is on; OutGauge reports only the high
beam, so with it the dash lights only with the high beam. Like the real panel lights it needs power:
with the ignition off or no signal it goes dark unless the setting is `on`.
Lit, the room goes dark, the print is back-lit in a green-tinted white and
stays sharp with only a faint glow under it, the needles glow like lit
orange plastic (a little more, brightest at the hub), the red zones stay red
and the counters are lit. The change fades over a few hundred milliseconds.
The glow is drawn once into bitmaps when the page loads, so it costs nothing
while the needles move; its strength is `GLOW` in the style's `lighting.js`.

### Toyota Avensis II (T25) style

Choose it under Display, Dashboard in the settings dialog
(`display.style: "avensis"`). Self-lit black faces with amber-orange
markings: the speedometer (0-240 km/h, both variants) on the left and the
tachometer on the right, with the fuel and temperature gauges in the real
cluster's proportions: each about half the size of a big dial, beside and
below it on the outer side, its inner part behind the big dial's rim and its
bottom level with the big dial's. The scale runs half way round the outer
side in sixteenths: on the fuel gauge from R at the bottom past 1/2 at
9 o'clock to 1/1 at the top, with the pump pictogram at the lower right;
on the temperature gauge, its mirror image, from cold at the bottom to H at
the top, with the thermometer at the lower left. That group spans the
stage's width, so the big dials are smaller than the Carina's (face radius
282 instead of 392 stage units) and the cluster leaves bands free above and
below. The variants differ in the tachometer: `6k` (diesel) 0-6 with red
ticks from 5, `8k` (petrol) 0-8 with red ticks from 6.5; the speedometer has
red ticks at 30 and 50 km/h and the temperature gauge three at H.

- **Lighting**: with the ignition off or no signal the cluster is dark
  (markings, needles and LCDs practically invisible). Switched on (or with a
  source that cannot report the ignition, such as OutGauge), the needles
  light first and the markings and LCDs fade up a moment later, 0.7 s in
  all; switched off, the same in reverse. Lit, it is always at full
  brightness: the headlamps and the illumination setting (`auto`, `on`,
  `off`) change nothing on this dashboard. The lit print stays sharp
  with only a faint glow under it (a little more round the needles, a soft
  halo round the LCDs), drawn once into bitmaps, so it costs nothing while
  the needles move; its strength is `GLOW` in `lighting.js`.
- **Needles**: stepper motors. The big dials' needles rest exactly at zero
  with no stop pin, move smoothly without overshoot or bounce (the
  tachometer quickly, the speedometer more calmly) and return to zero with
  the ignition off; the speedometer is electronic, so it needs the ignition
  too. The fuel and temperature needles move slowly (a few seconds across
  the scale) and, as on the real car, rest a little beyond the low end of
  their scale (12°, past R and past the last cold tick): with the ignition
  off or no signal, with an empty tank and with a cold engine. Switched on,
  they rise from there to their readings. The temperature needle stays at
  rest until the coolant reaches about 60 °C, then climbs through the cold
  end, settles in the middle across the normal running range (about
  82-104 °C) and reaches the red ticks only when the engine overheats. The
  fuel needle is on R at the reserve (a tenth of the tank, where the
  low-fuel lamp comes on), on 1/2 at half a tank and on 1/1 when full.
- **LCDs**: amber back-lit seven-segment panels, drawn as shapes. In the
  speedometer the outside temperature (`ambientTemp`, whole °C; dashes when
  the source cannot report it, e.g. OutGauge) and below it the odometer
  (ODO, whole km) or the trip counter (TRIP A, km and tenths). **Click or tap
  the speedometer LCD** to switch between ODO and TRIP A; the choice is kept
  in the browser (`gaugeWeb.avensis.readout`). `T` and the settings dialog
  still reset the trip. In the tachometer a 24-hour clock with this
  device's local time. The LCDs are off while the cluster is dark.

| Lamp | Where | Colour | From |
| ---- | ----- | ------ | ---- |
| Turn signals / hazards | above the gap between the dials, either side of the high beam | green | `signalL`, `signalR` |
| High beam | above the gap between the dials | blue | `highBeam` |
| Low beam (lights on), front fog | in the gap between the dials, top | green | `lowBeam`, `fog` |
| Brake (parking brake) | column through the gap below where the dials are closest | red | `handbrake` |
| ABS | column | amber | `abs` (and the bulb check) |
| Oil pressure, charge | column, side by side | red | `oil`, `battery` |
| Slip indicator (traction control) | column, bottom row, below the dials | amber | `tc` (and the bulb check) |
| VSC, TRC OFF | column, bottom row | amber | **synthesised** bulb check only |
| Seat belt, door open | above the fuel / temperature gauge | red | **synthesised** bulb check only |
| Check engine, airbag | tachometer face, right | amber / red | `checkEngine`; airbag **synthesised** bulb check only |
| Glow plugs (6k only) | tachometer face, upper left | amber | **synthesised** (as on the Carina) |
| Fuel filter, oil level (6k only) | tachometer face, upper left | amber | **synthesised** bulb check only |
| Low fuel | the pump on the fuel gauge lights up | amber | `lowFuel`, else derived from the fuel level |

The lamp rules are the Carina's (unknown lamps dark, low fuel derived, the
glow-plug lamp synthesised, only signals and headlamp indicators with the
ignition off), plus a **synthesised bulb check** like the real cluster's:
after the ignition is switched from off to on, the lamps the game has no
signal for (VSC, TRC OFF, airbag, seat belt, door, and on the diesel fuel
filter and oil level) light for 3 s (the airbag 6 s), as do ABS and the slip
indicator when the source reports those lamps. It needs a known ignition
change, so it never happens with OutGauge, and it ends early when the
ignition is switched off. Unlit lamps are invisible (dead front).

### Status line

When the page cannot reach the server, a dim "No connection to server" appears
below the tachometer; when the server is reachable but nothing sends
telemetry, it reads "Waiting for game data". It shows up only after the
problem has lasted 1.5 s and fades out as soon as data flows. While the demo
drive is the active source, a dim "DEMO" tag sits below the speedometer, so
simulated data is never mistaken for the game. (On the Avensis both are
just below the dials, either side of the warning lamps.)

### Settings dialog

Press `S` or the gear button. It has five sections:

- **Status** (live): server connection, active source, whether the mod and
  OutGauge listeners are listening (or the error, e.g. port already in use),
  the packet rate of each source, and the addresses this dashboard can be
  opened at.
- **Display**: dashboard (the cluster design: Toyota Carina E or Toyota
  Avensis II (T25)), dials
  (Auto / Diesel 6k / Petrol 8k) and illumination (Auto / On / Off; the
  Avensis does not use it, and a note under the choice says so). These
  apply at once, on every open dashboard; a new dashboard fades in.
- **Game connection**: OutGauge and the mod on/off and their UDP ports, the
  address the mod sends to with the matching install command, and demo mode.
- **Server**: web listen address and port. These take effect only after a
  restart; the dialog says so after saving.
- **Dashboard**: reset trip, fullscreen, the debug page and the keys.

The game connection and server sections have their own Save button (enabled
once something changed); a value the server rejects is reported next to the
button and the input is kept. Settings changed from another device while the
dialog is open update every field that has not been edited here.

### Keeping the screen awake

The page asks the browser for a screen wake lock, so the display does not
sleep while the dashboard is shown. Browsers only offer this in a secure
context (`https` or `localhost`), so over plain `http://<server-ip>:8500` from
another device it is usually unavailable; the Dashboard section of the
settings dialog says whether it is active. Otherwise keep the display awake on
the device itself; on a MacBook, run `caffeinate -d` in a terminal while
driving (Ctrl+C ends it) or turn off display sleep in System Settings (Lock
Screen / Displays, depending on the macOS version).

## Settings reference

Settings are stored in `data/settings.json` (override the directory with
`GAUGE_WEB_DATA_DIR`), validated, and pushed to every open dashboard when they
change. Change them with the settings dialog or the API.

| Setting | Default | Meaning | Applies |
| ------- | ------- | ------- | ------- |
| `http.host` | `0.0.0.0` | address the web server listens on | after restart |
| `http.port` | `8500` | web port | after restart |
| `outgauge.enabled` | `true` | listen for OutGauge packets | at once |
| `outgauge.port` | `4444` | OutGauge UDP port | at once |
| `mod.enabled` | `true` | listen for mod packets | at once |
| `mod.port` | `4445` | mod UDP port (must match the installed mod) | at once |
| `mod.targetHost` | `127.0.0.1` | address the installed mod sends to; only used to build the install command | re-run the install script |
| `demo` | `false` | run the demo drive | at once |
| `display.style` | `carina` | dashboard style: `carina` (Toyota Carina E) or `avensis` (Toyota Avensis II (T25)) | at once |
| `display.variant` | `auto` | `auto`, `6k` or `8k` | at once |
| `display.illumination` | `auto` | `auto`, `on` or `off` (Carina only; the Avensis ignores it) | at once |

The two UDP ports must differ while both are enabled. A UDP listener that
cannot open its port (e.g. another program uses it) reports the error in the
status and tries again when its settings change.

Command line (`node server/index.js --help`):

```sh
node server/index.js [--port <n>] [--host <addr>] [--demo]
```

`--port`, `--host` and the `PORT` environment variable override the HTTP
address for one run without changing the file; `--demo` runs the demo drive
regardless of the `demo` setting.

API:

- `GET /events` - Server-Sent Events: `settings` on connect and on change,
  `frame` up to 60 times a second (the frame format is documented in
  `server/telemetry.js`; fields a source cannot report are `null`, e.g.
  `ambientTemp`, the outside air temperature in deg C, from the mod and the
  demo only)
- `GET /api/status` - active source, per-source packet rates, listener
  states, uptime, URLs
- `GET /api/settings`; `PUT /api/settings` with a partial object, which is
  merged. Answers `{ settings, restartRequired }`, or 400 with `{ error }`
  when the result is invalid (nothing is changed then).

## Troubleshooting

- **Debug page**: `/debug.html` (key `D`, or the link in the settings dialog)
  shows every telemetry field, the lamp bits, each source's state and packet
  rate, the UDP listeners and the settings.
- **The page does not load from another device**: check the address printed
  by the server and that the firewall allows TCP 8500 (see Quick start).
- **"Waiting for game data"**: the server runs but nothing arrives. Check in
  the Status section that the listeners are listening, that the game is in a
  drive (not a menu), and for the mod that it is active and the third-party
  protocols option is on; for OutGauge that it is enabled with the right IP
  and port. When the game runs on another machine, the mod's target address
  (or OutGauge's IP) must be this server's address and that machine's UDP
  traffic must be allowed through this server's firewall.
- **Port already in use**: the listener shows "UDP port … is already in use".
  Pick another port in the settings (and in the game or the mod install to
  match); the listener rebinds at once, no restart needed. For the web port,
  start with `--port <n>` or change `http.port` and restart.
- **Wrong dial range with OutGauge**: choose Diesel 6k or Petrol 8k by hand.

## Security

The server has no authentication: anyone who can reach its port can watch the
telemetry and change its settings through the API. Run it only on a trusted
home network, and do not expose the port to the internet.

## Development

```sh
npm test                                       # node --test
npm run demo
node scripts/send-outgauge.js                  # fake OutGauge to 127.0.0.1:4444
node scripts/send-outgauge.js --host <server-ip> --port 4444 --hz 60
node scripts/send-mod.js                       # fake mod packets to 127.0.0.1:4445
```

The sender scripts send synthetic packets with slowly varying values (a
looping drive with the engine off for the first few seconds), so both UDP
paths can be tested without the game.

`test/mod.test.js` also runs the mod's Lua code through
`test/lua/gaugeweb_harness.lua` and checks its packets with the Node parser.
That needs LuaJIT (`luajit` on `PATH`, or set `LUAJIT=/path/to/luajit`); the
check is skipped without it.

### Static mode and URL parameters

URL parameters render a fixed state without opening the event stream, for
screenshots and layout work, e.g. `/?static=1&variant=6k&rpm=3200&speed=87`.
Static mode has no controls, status line or keys other than `D`.

| Parameter | Meaning |
| --------- | ------- |
| `static=1` | render once from the parameters, no live data |
| `style=<id>` | dashboard style, `carina` or `avensis` (unknown ids: the default; live, the setting replaces it once it arrives) |
| `variant=6k\|8k\|auto` | dial variant (default `auto`) |
| `maxRpm=<n>`, `fuelType=<s>` | inputs for `auto` variant selection |
| `rpm=<n>`, `speed=<km/h>` | needle values (clamped at the end stops) |
| `rest=1` | needles on their stop pins, as with no signal |
| `odometer=<km>`, `trip=<km>` | counter readings, e.g. `odometer=323166.4&trip=30.7` (fractions show drums mid-roll) |
| `fuel=<0..1>`, `temp=<deg C>` | small gauge readings (omitted: needle at rest) |
| `ignition=0\|1\|2\|3` | ignition position; below 2 the tachometer and small gauges rest (the Avensis also goes dark and rests its speedometer) (default: unknown, counts as on) |
| `lamps=<id,id,...>`, `lamps=all` | light these lamps: `signalL`, `signalR`, `lowBeam`, `highBeam`, `fog`, `handbrake`, `oil`, `battery`, `checkEngine`, `lowFuel`, `abs`, `tc`, `glow` (6k); on the Avensis also `airbag`, `vsc`, `trcOff`, `seatbelt`, `door`, `fuelFilter` (6k), `oilLevel` (6k) |
| `ambient=<deg C>` | outside air temperature (Avensis LCD; omitted: unknown, shown as dashes) |
| `clock=HH:MM` | fixed time for the Avensis clock, for reproducible screenshots (omitted: this device's time) |
| `lcd=odo\|trip` | what the Avensis speedometer LCD shows below the temperature (default `odo`) |
| `night=1` | illumination on (night look; no effect on the Avensis) |
| `slots=1` | outline the layout slots (works live too) |
| `devstyle=1` | also load the crude test style `dev` (`style=dev`; live, key `Y` toggles it), for checking style switching |

For example `/?static=1&variant=6k&rpm=2000&speed=60&fuel=0.6&temp=90&lamps=all`
shows every lamp lit, and adding `&night=1` the night look;
`/?static=1&style=avensis&variant=8k&rpm=2750&speed=94&fuel=0.62&temp=90&ignition=2&lamps=signalL,lowBeam&odometer=186420.6&ambient=14&clock=18:42`
gives the Avensis screenshot above.

`/?script=1` (not static) plays a looping scripted sequence of sharp steps
instead of live data, to review the needle physics: ignition on, cranking,
start, a blip, a speed step, an upshift, ignition off while rolling, the stop
and an ignition-unknown (OutGauge-like) stretch. Add `variant=6k` or `8k` to
pick the dial. It does not change the stored distances.

The print uses Helvetica Neue (on a Mac) or a metric-compatible clone such
as Arial, Liberation Sans, Nimbus Sans or TeX Gyre Heros; no font files are
shipped. The dial numerals are fitted to these metrics, so with any other
sans-serif they are narrowed slightly instead of running into the ticks.

### Code overview

- `server/`: `index.js` (start-up, CLI), `http.js` (static files, API, event
  stream), `settings.js` (schema, validation, persistence), `telemetry.js`
  (frame format and the hub that picks the active source),
  `sources/` (`mod.js`, `outgauge.js`, `demo.js`, and `udp.js`, the shared
  UDP listener).
- `mod/`: the BeamNG Lua mod; `scripts/install-mod.sh` installs it.
- `public/`: `index.html` (dashboard and settings dialog), `debug.html`,
  `js/stream.js` (event stream client with reconnect), `js/debug.js`, `css/`
  (`dash.css` for the page and the shared parts, `styles/<id>.css` per
  dashboard style).
- `public/js/dash/`, the core shared by every dashboard style:
  - page: `main.js` (stage, live, static and script modes, feeding the
    mounted style), `style-host.js` (mounting, teardown and fading between
    styles), `params.js`, `controls.js` (auto-hiding controls, key guard),
    `screen.js` (fullscreen, wake lock), `status-line.js` (connection status
    and DEMO tag), `settings-model.js` (pure settings form logic and the
    install command), `settings-dialog.js`, `script.js` (the `?script=1`
    sequence);
  - pure logic: `variants.js` (6k / 8k selection), `lamps.js` (lamp signals
    and rules: which lamps are lit, the synthesised ones, bulb fading, when
    the illumination is wanted), `odometer.js` (distance tracking, drum
    maths), `needle-physics.js` (needle and thermal gauge dynamics, ignition
    rules, the temperature mapping), `geometry.js` (dial maths), `palette.js`
    (palette blending), `stage.js` (the 1600 x 1000 stage);
  - building blocks for styles: `dial.js` (generic dial renderer and
    variant cross-fade), `needle.js`, `counters.js` (digit drums),
    `lamp-panel.js` (lamp pictograms and bulbs), `icons.js` (pictograms),
    `lcd.js` (seven-segment LCD maths) and `lcd-panel.js` (an LCD field as SVG shapes),
    `bake.js` (static effects pre-composed into bitmaps), `motion.js` (feeds
    frames through the needle and gauge physics with a style's tuning), `svg.js`.
- `public/js/dash/styles/`: `contract.js` (what a style provides and what
  the core does for it, as JSDoc types), `list.js` (style ids and labels,
  also read by the server), `registry.js`, and one folder per style:
  - `carina/`: `index.js` (builds the cluster), `layout.js` (dial centres
    and slots), `faces.js` (dial and small gauge faces of both variants),
    `lamps.js` (lamp placement), `palette.js` (day and night colours),
    `lighting.js` (day / night blend; glow strength), `tuning.js` (needle
    and thermal gauge tuning, temperature scale);
  - `avensis/`: `index.js` (builds the cluster), `layout.js` (dial and
    gauge centres from the real cluster's proportions, lamp cells),
    `faces.js` (dial and small gauge faces),
    `lamps.js` (lamp placement and the bulb check), `palette.js` (dark and
    lit colours), `power.js` (power-on sequence, pure),
    `lighting.js` (applies it; glow strength), `lcds.js` (the LCD panels),
    `readouts.js` (what they show, pure), `tuning.js` (needle tuning,
    temperature scale);
  - `dev/`: the `?devstyle=1` test style.

### Adding a dashboard style

A style is one cluster design. It draws everything on the stage and gets
frames, lamp states, the illumination wish and the distances from the core;
the contract is in `public/js/dash/styles/contract.js`. To add one:

1. `public/js/dash/styles/<id>/index.js`: a default export with `id`,
   `layout` and `mount(ctx)` returning a StyleInstance, optionally
   `lampRules` (e.g. a bulb check; `carina/` and `avensis/` are examples).
   Keep data and maths in DOM-free modules next to it.
2. `public/js/dash/styles/list.js`: add `{ id, label }` (and
   `illumination: false` if it ignores the illumination wish, so the
   settings dialog says so). The server then accepts
   `display.style: "<id>"` and the settings dialog offers it.
3. `public/js/dash/styles/registry.js`: import it and add it to `BUILT_IN`
   (`test/dash-styles.test.js` fails until the list and the registry agree).
4. `public/css/styles/<id>.css` with every rule scoped under `.style-<id>`,
   linked from `public/index.html` (also checked by the test).
5. Tests for its pure parts, and this README (settings reference).

## License

This project is released under the [MIT License](LICENSE).
