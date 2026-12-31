<img src="assets/icon.svg" width="64" height="64" alt="">

# gauge-web

A web dashboard that shows the current car's instrument cluster from
BeamNG.drive, styled after a 1990s Toyota Carina E cluster. A small Node.js
server receives telemetry from the game over UDP and streams it to any browser
on the local network, so the cluster can run full-screen on a second device
such as a laptop or tablet. A second page shows a [navigation map](#the-map-page)
with the route of BeamNG.Earth's GPS.

![The petrol (8k) cluster at night, with the low beam and a turn signal lit](docs/dashboard.png)

> Status: the server, demo drive, debug page, settings dialog, OutGauge input
> and the receiving side of the gauge-web mod work and are tested. **The mod
> itself and the in-game steps below have not yet been verified inside the
> game.** The mod was written against the game's Lua code and tested outside
> it with LuaJIT and stubbed game values. The map page has run in the game
> with BeamNG.Earth (API 1.14), the car parked and a route set: the position,
> the route and the turns arrive, and the car sits on its road on the map.
> Driving, a route planned again, level changes and long routes have been
> checked only with the demo drive, the test sender and the tests.

## Quick start

Requirements: Node.js 22 or newer. There are no npm dependencies and no
install or build step.

```sh
cd gauge-web          # this folder of the repo
npm start             # node server/index.js, listens on 0.0.0.0:8500
npm run demo          # same, with the built-in demo drive forced on
```

With Nix, `nix run github:mantas6/beamng#gauge-web` (add `-- --demo` for the
demo drive) runs it without a checkout or Node.js installed; on NixOS it can also
run as a service (see [NixOS](#nixos)).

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
| 8500 | TCP | dashboard, API and event stream (`--port`) |
| 4445 | UDP | packets from the gauge-web mod, the instruments and the map's position and route (`--mod-port`) |
| 4444 | UDP | BeamNG OutGauge packets (`--outgauge-port`) |

The ports are startup options of the server (see
[Command line](#command-line)), not settings: the settings dialog shows them
but does not change them.

### The gauge-web mod (recommended)

The mod (in [`mods/gaugeweb/`](../mods/gaugeweb)) adds a small UDP protocol to
the game that sends everything OutGauge lacks: the rev limit and idle rpm, the
odometer, the ignition position, the fuel type, the vehicle name, the outside
air temperature, the low beam, fog, hazard, check engine and low fuel lamps,
whether cruise control is engaged and whether the engine oil level is low, and,
from the game's damage and vehicle state, an open door, a failed or overheated
brake, engine damage, a flat or punctured tyre, engaged four-wheel drive and
low range, and stability control switched off or failed. Lamps a car does not
have (e.g. ABS, traction control, the oil level on an electric car, or 4WD on a
two-wheel-drive car) are reported as unknown instead of off. The charge and oil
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

It copies `mods/gaugeweb/` to `<user folder>/mods/unpacked/gaugeweb/` and
touches nothing else. Without `--user-dir` it looks for the native Linux build
and for the Windows build under Steam/Proton; if it finds none or several, it
asks for `--user-dir` (the game launcher's **Manage User Folder** shows the
folder). By hand: copy `mods/gaugeweb/` to that place and edit the two
constants at the top of `lua/vehicle/protocols/gaugeweb.lua`.

- **Address and port**: the mod sends to the host and port written into that
  file (default `127.0.0.1:4445`). The port must equal the server's
  `--mod-port`; the host is the machine running gauge-web (leave `127.0.0.1`
  when the game and the server share a machine). Re-run the script with
  `--host`/`--port` after changing either.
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
  leaves `ambientTemp` unknown, and one installed before the cruise control,
  oil level, door, brake and engine fault, tyre, 4WD, LOW or ESC OFF lamps
  were added never reports those: the lamps stay dark, and the brake and
  check engine lamps light only for the parking brake and the game's own
  check engine value. Those lamps took spare bits of the existing lamp bits
  without a new packet version, so a newer mod also works with an older
  gauge-web, which simply ignores the bits it does not know.

### OutGauge (no mod needed)

BeamNG.drive can send the standard OutGauge packet on its own:

1. In the game, open **Options** and find the **OutGauge** settings (in recent
   versions they are among the protocol / UDP output options; the exact menu
   location and labels may differ by game version).
2. Enable OutGauge.
3. Set the IP address to `127.0.0.1` when gauge-web runs on the same PC as the
   game, or to the server machine's address (e.g. `192.168.1.50`) if it runs
   elsewhere.
4. Set the port to the server's `--outgauge-port` (default `4444`).
5. Keep its update rate at 60 or higher. The game cannot send more often
   than it draws frames anyway, and the dashboard's handling of low frame
   rates expects a packet for every frame (see Dials).

OutGauge cannot provide:

- the rev limit, so choose the 6k or 8k dials by hand (`display.variant`)
- the odometer (the browser adds up the distance instead)
- the ignition state (only whether the engine runs), so there is no bulb
  check when the ignition comes on
- the outside air temperature (`ambientTemp` stays unknown)
- the low beam, fog, check engine and low fuel lamps (shown as unknown; low
  fuel is then derived from the fuel level), so `auto` illumination follows
  the high beam only
- cruise control (OutGauge has no bit for it), so the CRUISE lamp stays dark
- the engine oil level (no bit for it either), so the oil level lamp stays
  dark; the oil pressure lamp works
- open doors, brake and engine faults, tyre pressure, four-wheel drive, low
  range and stability control off, so the door, tyre, 4WD, LOW and ESC OFF
  lamps stay dark, and the brake and check engine lamps light only for what
  OutGauge has (the parking brake; it has no check engine bit)

## Using the dashboard

The dashboard is drawn on a fixed 16:10 stage that fills a 16:10 screen (such
as most MacBooks) and is letterboxed on other screens.

### Keys and controls

| Key | Action |
| --- | ------ |
| `S` | open the settings dialog (also the gear button) |
| `F` | toggle fullscreen (also the button next to the gear, or double-click the dashboard) |
| `T` | reset the trip counter (also click or tap the trip counter) |
| `D` | open the debug page |
| `M` | open the [map page](#the-map-page) (also the map button next to the gear) |
| `Esc` | close the settings dialog |

Keys do nothing while the settings dialog is open. The map, fullscreen and
gear buttons appear in the top-right corner when the mouse moves or the screen is
touched, and fade out (with the mouse cursor) after 3 s without activity.
Browsers without the Fullscreen API (e.g. Safari on iPhone) do not show the
fullscreen button; adding the page to the home screen opens it full-screen
there instead.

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

The game sends its readings once per graphics frame and smooths rpm and wheel
speed once per frame, so when its frame rate drops the readings come less
often and lag further behind the car: about four frames, 67 ms at 60
frames/s but 400 ms at 10. For the mod and OutGauge the dashboard undoes that
smoothing and glides the needles from one reading to the next, so at 10 to 30
frames/s they trail by about one reading interval instead of four or five;
from about 48 frames/s up the readings are used as they come. A car that
changes the game's default smoothing is corrected less exactly. When the game
stalls completely (e.g. while it loads terrain) nothing arrives: the needles
hold still and catch up when the readings resume.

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
with the ignition off or no signal they sink slowly back well past the bottom
mark, onto a stop beside E or C (18° below the mark), and climb slowly to the
reading when it comes on (an unknown ignition, as from OutGauge, counts as on).

The fuel level spreads evenly over a little more than the printed scale: a full
tank lies just over the letter F (18° past the mark), an empty one just under
the E, on the same stop as with the ignition off. Half a tank is mid-scale; the
needle passes F at about 84 % and E at about 16 % (`FUEL_POINTS` in
`styles/carina/tuning.js`).

The temperature scale is deliberately not linear, like the original: the
needle stays on the cold stop below C up to 30 °C, reaches C at 55 °C, sits
nearly still a little below the middle across the normal 80-100 °C range,
passes the red mark at about 125 °C and reaches H at about 128 °C
(`TEMP_POINTS` in `styles/carina/tuning.js`).

### Warning and indicator lamps

| Lamp | Where | Colour | From | OutGauge |
| ---- | ----- | ------ | ---- | -------- |
| Turn signals / hazards | either side of the temperature gauge | green | `signalL`, `signalR` (hazards blink both) | yes |
| CRUISE (cruise control engaged) | right of the right turn signal, over the speedometer | green | `cruise` | no |
| Front fog | top-left corner | green | `fog` | no |
| High beam | top-left corner | blue | `highBeam` | yes |
| Low beam (lights on) | top-left corner | green | `lowBeam` | no |
| 4WD (four-wheel drive engaged) | top edge, right of the headlamps | green | `fourWd` | no |
| LOW (low range) | top edge, right of 4WD | green | `lowRange` | no |
| Traction / stability control | top-right corner | amber | `tc` | yes |
| ABS | top-right corner | amber | `abs` | yes |
| Check engine | top-right corner | amber | `checkEngine` or `engineFault` | no |
| Low oil level | top edge, left of check engine | amber | `oilLevel` | no |
| ESC OFF (stability control off or failed) | top edge, left of the oil level | amber | `escOff` | no |
| Oil pressure | bottom-left corner | red | `oil` | yes |
| Door open | bottom-left corner | red | `doorAjar` | no |
| Charge (battery) | bottom-left corner | red | `battery` | yes |
| Brake (parking brake, brake failure) | bottom-right corner | red | `handbrake` or `brakeFault` | parking brake |
| Tyre pressure | bottom-right corner | amber | `tyre` | no |
| Low fuel | bottom-right corner | amber | `lowFuel`, else derived from the fuel level | derived |

The lamps are grouped by what they mean: the turn signals and the lettered
CRUISE indicator in a row at the top, headlamps top left with the green 4WD
and LOW legends beside them along the top edge, system faults top right
(with the oil level beside check engine, as on the real cluster, where the
two amber engine lamps sit side by side, and ESC OFF next in the row), the
lamps that light from ignition-on until the engine runs bottom left with the
door lamp between them, and the brake, tyre pressure and low fuel bottom
right; the red warnings sit in the two bottom corners.

CRUISE is a word legend in the lettering of the ABS lamp, in green, as on
Toyota clusters of the 1990s, which used the word rather than the later
speedometer pictogram. It lights while the game's cruise control holds a set
speed and goes out when that is cancelled (brake pedal or the cancel key).
The real lamp of that era followed the cruise main switch, which the game
does not have. Like the warning lamps it is on the ignition circuit.

The low oil level lamp (an oil can above a wavy line, amber) is separate from
the red oil pressure lamp. It follows the game's own low-oil warning: the
game keeps track of the oil in each combustion engine and flags it once the
oil has dropped below the engine's minimum safe amount, by default 1 litre
under the filled amount, much like the low mark on a dipstick. That leaves
warning time before the engine is harmed: lubrication fails only when the
oil is almost gone, although the engine is more prone to oil starvation in
hard corners on the way down. The game uses no oil in normal driving; the
level only drops through damage (a holed oil pan or oil cooler, damaged
piston rings, or a car left upside down), so in practice the lamp comes on
after a crash or a hard knock to the underside, and it goes out when the
vehicle is reset or repaired. Cars without a combustion engine report the
lamp as unknown, and it stays dark.

The mod reports the remaining signals as raw frame fields, each true, false
or unknown, and the dashboard combines them (the debug page shows them as
they arrive):

- **Door open** (`doorAjar`, red, a car seen from above with its doors open):
  lit while the latch of a cabin door is not closed, read from the game's
  door latches (which report each latch as attached or not). Doors are the
  latches named as doors, so car and van doors, sliding doors and the doors
  of trucks; hoods, boots, tailgates, cargo-box and barn doors, sleeper and
  storage lockers and the separate lock bolts of armoured doors are left
  out. After a spawn or reset every latch starts open and closes by itself
  a moment later; a door counts only once it has latched, so that does not
  flash the lamp. The city bus has no latches but reports its doors itself,
  which counts too. A car with no door latches (buggies, quad bikes, race
  trucks and the like) reports the lamp as unknown. Open a door in the game
  (for example with the open-latches action in the radial menu) to light it;
  it goes out when the door is shut, and a door torn off in a crash keeps it
  lit until the vehicle is reset.
- **Brake** (`brakeFault`, lights the red brake lamp): a brake has failed or
  is fading from heat. The game flags a brake as failed when it melts or is
  torn off with its wheel, and reports a brake fading while its efficiency
  has dropped from heat. Long downhill braking or repeated hard stops from
  high speed light it; fading clears once the brake cools, a failed brake
  only when the vehicle is reset or repaired. Unknown without wheels or the
  game's damage tracker. The game updates the fade only while the player
  sits in the car.
- **Check engine** (`engineFault`, lights the amber check engine lamp):
  engine damage a real engine control unit would see through its sensors:
  coolant or oil overheating, a damaged head gasket, damaged piston rings,
  valves damaged by an over-rev, ignition faults after a hard knock to the
  engine, a damaged turbocharger or supercharger, and the engine making less
  power from damage. Leaks, worn bearings and a broken exhaust are purely
  mechanical and left out; a stopped, seized, hydrolocked or melted engine
  and running out of fuel are what the game's own check engine value already
  shows. Overheating clears when the engine cools; the rest clears when the
  vehicle is repaired (head gasket and ring damage can survive a reset, as
  in the game). Overheat the engine or over-rev it with a missed
  downshift to light it. Unknown without a combustion engine.
- **Tyre pressure** (`tyre`, amber, the usual tyre-pressure symbol): a tyre
  has gone flat (the game's own low-pressure value, set when a tyre bursts
  or a slow puncture has let all the air out, and kept until the vehicle is
  reset) or is losing air after a spike strip. Unknown for cars whose tyres
  hold no air.
- **4WD** (`fourWd`, green legend): part-time four-wheel drive is engaged,
  that is the shaft the driver can connect from the transfer case to the
  front axle is connected (pickups, vans, off-roaders and trucks with a 4WD
  drive mode). Locking hubs do not count, and a front shaft broken in a crash
  disconnects it and puts the lamp out. Unknown on two-wheel-drive and
  full-time all-wheel-drive cars, whose front axle is always driven.
- **LOW** (`lowRange`, green legend): the transfer case's range box is in
  low range. Range boxes that are part of a truck gearbox (range groups)
  do not count. Unknown without a transfer case range box.
- **ESC OFF** (`escOff`, amber, the skidding-car symbol over OFF): stability
  control switched off (with the game's ESC mode key, a drive mode or a
  configuration without it) or failed (the older system after losing a wheel, the newer
  one with its sensors degraded by damage or shut down). The game's warning
  values flash while the system intervenes, which the traction / stability
  lamp shows, and stay on while it is off or failed; ESC OFF lights once one
  of them has stayed on for 0.4 s over at least three packets. Unknown on
  cars without stability control.

The mod and the demo report every lamp bit; lamps a car does not have arrive
as unknown. Unknown lamps stay dark (outside the bulb check below), except
that an unknown low-fuel lamp is derived from the fuel level (on below 10 %,
off again above 13 %).

With the ignition off or at accessory only the turn signals / hazards and the
headlamp indicators can light, as on the real car; with no signal nothing
does. When the ignition is unknown (OutGauge) the lamp bits are shown as
given. Unlit lamps are almost invisible, like the dead-front panel of the
original. A lit lamp is a bold, hard-edged pictogram with heavy, even strokes
and solid fills in a clean, saturated red, amber, green or blue, drawn crisp
over only a faint, tight halo (its strength is `LAMP_GLOW` in
`styles/carina/lighting.js`). Lamps fade like incandescent bulbs, up in
about 22 ms and down in about 65 ms (time constants), so blinking indicators
have soft edges.

When the ignition comes on, every lamp lights at once for 3 s as a bulb
check, unknown ones included; then each shows what the telemetry says, so
lamps that are really on (oil pressure and charge until the engine runs, the
parking brake) simply stay lit and the rest go out together. A real cluster
tests only its warning lamps; this one tests all of them, the turn signals,
headlamp indicators and CRUISE included. The check starts when the ignition
reaches on, or goes straight to starting, from off or accessory. Starting
the engine during it does not cut it short; turning the ignition back off
ends it at once, and turning it on again starts a new one. It needs the
change itself: opening or reloading the page, a reconnect or a change of
source with the ignition already on shows no check, and neither does an
unknown ignition, so there is none with OutGauge. A vehicle reset or a newly
spawned car in the game starts with the ignition the game's spawn setting
gives, by default on with the engine running, so that shows no check either;
with that setting at off or accessory the check runs when the ignition is
then turned on. The duration is `BULB_CHECK_MS` in `public/js/dash/lamps.js`;
the lamps it lights are `BULB_CHECK_LAMPS` in `styles/carina/lamps.js`.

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
while the needles move; its strength is `GLOW` in `styles/carina/lighting.js`.

### Status line

When the page cannot reach the server, a dim "No connection to server" appears
below the tachometer; when the server is reachable but nothing sends
telemetry, it reads "Waiting for game data". It shows up only after the
problem has lasted 1.5 s and fades out as soon as data flows. While the demo
drive is the active source, a dim "DEMO" tag sits below the speedometer, so
simulated data is never mistaken for the game.

### Settings dialog

Press `S` or the gear button. It has four sections:

- **Status** (live): server connection, active source, whether the mod and
  OutGauge listeners are listening (or the error, e.g. port already in use),
  the packet rate of each source, and the addresses this dashboard can be
  opened at.
- **Display**: dials (Auto / Diesel 6k / Petrol 8k) and illumination
  (Auto / On / Off). These apply at once, on every open dashboard.
- **Game connection**: OutGauge and the mod on/off, their UDP ports (shown,
  set when starting the server), the mod install command for the server's
  mod port, and demo mode.
- **Dashboard**: reset trip, fullscreen, the debug page and the keys.

The game connection section has its own Save button (enabled once something
changed); a value the server rejects is reported next to the button and the
input is kept. Settings changed from another device while the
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

## The map page

`/map.html` (key `M` on the dashboard) is a navigation display for a second
device next to the cluster. While you drive in
[BeamNG.Earth](https://github.com/tecnagamer/beamng.earth), whose level is
built from real-world map data, it shows a street map that follows the car,
the route planned by BeamNG.Earth's GPS, the next turn, and the distance and
time left. It only displays: the destination is set in the game.

![The map page in the demo: the 2nd exit of a roundabout in 150 m, 3.1 km and 6 minutes to go](docs/map.png)

It needs:

- the gauge-web mod, which sends the position and the route with the
  instruments (OutGauge has neither);
- BeamNG.Earth with its level loaded. On other levels the page says "Waiting
  for data from BeamNG.Earth" while the dashboard works as usual;
- internet access on the device showing the page, for the map itself (see
  [Security](#security)). Without it the page says so and still shows the
  turn, the distance and the time.

What it shows:

- **The car** as an arrow, moving smoothly between the ten positions a second
  the game sends.
- **The route** as BeamNG.Earth planned it: the part ahead in blue, the part
  driven greyed, the destination and the stops on the way as markers. When
  the GPS plans again after a wrong turn, the line follows.
- **The next turn** at the top: arrow, distance, road name, and the turn
  after it. More than about 40 m off the route it says "Off route" instead.
- **The trip** at the bottom: time and distance left, the destination, the
  stops still ahead, and the speed.

| Key | Action |
| --- | ------ |
| `N` | north up, or heading up (the default: the car points up the screen) |
| `L` | light or dark map |
| `+` `-` | zoom (also pinch or the mouse wheel) |
| `C` | back to the car after looking around |
| `F` | toggle fullscreen |
| `G` | back to the dashboard (also the dial button) |

The same actions are buttons at the right edge, which fade out after 3 s
without input. Going from one page to the other leaves fullscreen, as
browsers end it when a page is left. Dragging or pinching the map stops it following the car, and
the Recenter button, or 10 s without touching it, resumes. The zoom,
orientation and light or dark choice are kept per device; until it is chosen,
the map is light or dark as the device is.

A pill at the top right says what the page is waiting for: "No connection to
server", "Waiting for data from BeamNG.Earth", "Waiting for the car's
position" while the world loads, and "Free camera" while the game's free
camera or BeamNG.Earth's own 3D map is open (the car then stays where it
was). The demo drive also drives the map, around a loop in Monaco.

The map is drawn by [MapLibre GL JS](https://maplibre.org/) from
[OpenFreeMap](https://openfreemap.org/) tiles (© OpenMapTiles, data from
OpenStreetMap); the page shows that credit. The demo route was planned with
OSRM, © OpenStreetMap contributors (ODbL).

## Settings reference

Settings are stored in `data/settings.json` (override the directory with
`GAUGE_WEB_DATA_DIR`), validated, and pushed to every open dashboard when they
change. Change them with the settings dialog or the API.

| Setting | Default | Meaning | Applies |
| ------- | ------- | ------- | ------- |
| `outgauge.enabled` | `true` | listen for OutGauge packets | at once |
| `mod.enabled` | `true` | listen for mod packets | at once |
| `demo` | `false` | run the demo drive | at once |
| `display.style` | `carina` | dashboard style; `carina` (Toyota Carina E) is the only one. An id in the file that is not available is replaced by `carina` with a warning when the server starts | at once |
| `display.variant` | `auto` | `auto`, `6k` or `8k` | at once |
| `display.illumination` | `auto` | `auto`, `on` or `off` (the night look) | at once |

A UDP listener that cannot open its port (e.g. another program uses it)
reports the error in the status and tries again when its settings change.

Settings files of older versions also held the addresses and ports
(`http.host`, `http.port`, `outgauge.port`, `mod.port`, `mod.targetHost`).
They are ignored with a warning when the server starts and left out on the
next save; pass them as startup options instead.

### Command line

Addresses and ports are fixed for a run (`node server/index.js --help`, or
`gauge-web --help` when installed with Nix):

```sh
node server/index.js [--host <addr>] [--port <n>] [--mod-port <n>] [--outgauge-port <n>] [--demo]
```

| Option | Default | Meaning |
| ------ | ------- | ------- |
| `--host` | `0.0.0.0` | address the web server listens on |
| `--port` | `8500` | web port (also the `PORT` environment variable) |
| `--mod-port` | `4445` | UDP port for the mod; must match the installed mod |
| `--outgauge-port` | `4444` | UDP port for OutGauge; must differ from `--mod-port` |
| `--demo` | off | run the demo drive regardless of the `demo` setting |

With npm, pass them after `--`, e.g. `npm start -- --mod-port 5000`.

API:

- `GET /events` - Server-Sent Events: `settings` on connect and on change,
  `frame` up to 60 times a second on average, each as soon as its packet
  arrives (the frame format is documented in
  `server/telemetry.js`; fields a source cannot report are `null`, e.g.
  `ambientTemp`, the outside air temperature in deg C, from the mod and the
  demo only)
- `GET /events/nav` - Server-Sent Events for the map page: `nav` (position,
  heading, speed, the GPS destination) up to 10 times a second and at least
  once a second, `route` (the planned route and its turns, or `null`) on
  connect and when it changes. The formats are documented in `server/nav.js`
  and `server/sources/nav.js`
- `GET /api/nav` - the latest `nav` and `route` as one object
- `GET /api/status` - active source, per-source packet rates, listener
  states, the map data's state (`nav`), uptime, URLs
- `GET /api/settings`; `PUT /api/settings` with a partial object, which is
  merged. Answers `{ settings }`, or 400 with `{ error }`
  when the result is invalid (nothing is changed then).

## NixOS

The repo's flake provides the server (`packages.gauge-web`), the mod as a zip
(`packages.mod-gaugeweb`) and a NixOS module:

```nix
{
  inputs.beamng.url = "github:mantas6/beamng";

  # in the NixOS configuration
  imports = [ inputs.beamng.nixosModules.gauge-web ];
  services.gauge-web = {
    enable = true;
    openFirewall = true; # the web port; the UDP ports only for a game on another machine
    # host, port, modPort and outgaugePort set the startup options
  };
}
```

Settings changed in the dashboard are kept in `/var/lib/gauge-web`.

`services.gauge-web.modPackage` is the mod zip sending to `modPort` on
`127.0.0.1`, for a game on the same machine. Place it in the `mods` folder of
the game's user folder, e.g. with a home-file manager. For a game elsewhere,
build it for this server's address:
`packages.mod-gaugeweb.override { targetHost = "192.168.1.50"; targetPort = 4445; }`.
`nix flake check` runs the tests.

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
  Restart the server with another port (`--mod-port`, `--outgauge-port` or
  `--port`), and change the game's OutGauge port or re-run the mod install
  with `--port` to match.
- **Wrong dial range with OutGauge**: choose Diesel 6k or Petrol 8k by hand.
- **The map page waits for data while the dashboard works**: the position
  comes only from the mod, and only on the BeamNG.Earth level. Re-install the
  mod if it was installed before the map page existed, and restart the game
  or press Ctrl+L. `GET /api/status` shows under `nav` whether anything
  arrives.
- **The map stays empty**: the device showing it needs internet access.

## Security

The server has no authentication: anyone who can reach its port can watch the
telemetry and change its settings through the API. Run it only on a trusted
home network, and do not expose the port to the internet.

The map page loads MapLibre GL JS from `cdn.jsdelivr.net` (an exact version,
checked against a hash) and the map from `tiles.openfreemap.org`, straight
from the device showing it. Those services therefore see that device's
address and roughly which area it looks at. The server itself contacts
nothing, and the dashboard page loads nothing from outside.

## Development

```sh
npm test                                       # node --test
npm run demo
node scripts/send-outgauge.js                  # fake OutGauge to 127.0.0.1:4444
node scripts/send-outgauge.js --host <server-ip> --port 4444
node scripts/send-mod.js                       # fake mod packets to 127.0.0.1:4445
node scripts/send-mod.js --drive gears --fps 12 --jitter 0.3
node scripts/send-mod.js --fps 30 --hitch-every 3 --hitch-ms 250-400
node scripts/send-mod.js --oil-low             # with the oil level reported low
node scripts/send-mod.js --door-ajar --tyre    # also --brake-fault, --engine-fault, --4wd, --low-range, --esc-off
node scripts/send-mod.js --drive ignition      # parked key cycle, for the bulb check
node scripts/send-nav.js                       # fake position and route for the map page
node scripts/send-nav.js --no-route            # also --camera
```

The sender scripts send synthetic packets with slowly varying values (a
looping drive with the engine off for the first few seconds; the mod packets
also engage cruise control near the top speed until the brake comes on), so
both UDP paths can be tested without the game. The demo drive likewise sets
cruise control on its steady stretch and cancels it when braking. Neither
shows a fault: the oil level, door, brake fault, engine fault, tyre, 4WD,
LOW and ESC OFF lamps light from the mod packets only with their options,
and the demo never reports ABS, traction control, the oil level, an open
door, a fault, a flat tyre or ESC OFF as lit (its cars have no 4WD, so those
two are unknown); those light only in the dashboard's bulb check, which the
demo shows at the start of each loop as it turns the ignition from off
through accessory to on. The mod packets turn the ignition from accessory to
on at the start of each loop, so the bulb check shows there too, with the
engine starting during it.

They send the way the game does: at most one packet per graphics frame
(`--fps`, default 60, with `--jitter` as a share of the frame time), capped
at the update rate (`--hz`, default 60), with rpm and speed smoothed once per
frame like the game's electrics (`--raw` sends them unsmoothed). `--hitch-every
<s>` with `--hitch-ms <ms or min-max>` adds stalls like the game's while it
loads terrain. `--drive gears` replaces the slow loop with a 30 s run through
the gears (upshifts, speed waves, braking with rev-matched downshifts and a
blip in neutral) for watching the needles at low frame rates. `--drive
ignition` parks the car and turns the key on a 24 s loop: off, accessory, on
for 9 s with the engine stopped (the bulb check, then the lamps that stay
on), starting, idling and off; only the mod packets carry the ignition.
`--help` lists the options.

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
| `style=<id>` | dashboard style, `carina` (unknown ids: the default; live, the setting replaces it once it arrives) |
| `variant=6k\|8k\|auto` | dial variant (default `auto`) |
| `maxRpm=<n>`, `fuelType=<s>` | inputs for `auto` variant selection |
| `rpm=<n>`, `speed=<km/h>` | needle values (clamped at the end stops) |
| `rest=1` | needles on their stop pins, as with no signal |
| `odometer=<km>`, `trip=<km>` | counter readings, e.g. `odometer=323166.4&trip=30.7` (fractions show drums mid-roll) |
| `fuel=<0..1>`, `temp=<deg C>` | small gauge readings (omitted: needle at rest) |
| `ignition=0\|1\|2\|3` | ignition position; below 2 the tachometer and small gauges rest (default: unknown, counts as on) |
| `lamps=<id,id,...>`, `lamps=all` | light these lamps: `signalL`, `signalR`, `lowBeam`, `highBeam`, `fog`, `handbrake`, `oil`, `battery`, `checkEngine`, `lowFuel`, `abs`, `tc`, `cruise`, `oilLevel`, `doorAjar`, `tyre`, `fourWd`, `lowRange`, `escOff` |
| `bulbCheck=1` | show the bulb check as it looks while it runs: its lamps lit as well as those in `lamps=` (static mode never runs the check by itself) |
| `night=1` | illumination on (the night look) |
| `slots=1` | outline the layout slots (works live too) |
| `devstyle=1` | also load the crude test style `dev` (`style=dev`; live, key `Y` toggles it), for checking style switching |

For example `/?static=1&variant=6k&rpm=2000&speed=60&fuel=0.6&temp=90&lamps=all`
shows every lamp lit, and adding `&night=1` the night look;
`/?static=1&variant=8k&ignition=2&fuel=0.6&temp=40&bulbCheck=1` shows the
bulb check with the engine not yet started.

`/?script=1` (not static) plays a looping scripted sequence of sharp steps
instead of live data, to review the needle physics: ignition on (with the
bulb check, during which the engine starts), cranking, start, a blip, a
speed step, an upshift, ignition off while rolling, the stop
and an ignition-unknown (OutGauge-like) stretch. Add `variant=6k` or `8k` to
pick the dial. It does not change the stored distances.

The print uses Helvetica Neue (on a Mac) or a metric-compatible clone such
as Arial, Liberation Sans, Nimbus Sans or TeX Gyre Heros; no font files are
shipped. The dial numerals are fitted to these metrics, so with any other
sans-serif they are narrowed slightly instead of running into the ticks.

### Code overview

- `server/`: `index.js` (start-up), `config.js` (startup options), `http.js`
  (static files, API, event stream), `settings.js` (schema, validation,
  persistence), `telemetry.js`
  (frame format and the hub that picks the active source),
  `sources/` (`mod.js`, `outgauge.js`, `demo.js`, and `udp.js`, the shared
  UDP listener). For the map page: `nav.js` (position and route per source,
  and what the page is sent), `sources/nav.js` (the mod's position and route
  datagrams, and putting a route together from its pieces),
  `sources/demo-nav.js` and `demo-route.js` (the demo's drive and its route).
- `../mods/gaugeweb/`: the BeamNG Lua mod, `lua/vehicle/protocols/gaugeweb.lua`
  for the instruments and `lua/ge/extensions/gaugewebNav.lua` for the map
  page; `scripts/install-mod.sh` installs it.
- `nix/`: the packages, tests and NixOS module used by the repo's `flake.nix`.
- `public/`: `index.html` (dashboard and settings dialog), `debug.html`,
  `js/stream.js` (event stream client with reconnect), `js/debug.js`, `css/`
  (`dash.css` for the page and the shared parts, `styles/<id>.css` per
  dashboard style).
- `public/map.html` with `css/map.css` and `public/js/map/`, the map page:
  `main.js` (wiring), `map-view.js` (the map, the car and the route line),
  `maplibre.js` (loading the map library), `map-styles.js`, `panels.js`,
  `prefs.js`, and the pure logic: `route-line.js` (how far along the route
  the car is), `guidance.js` (the next turn and its wording, as the
  `describe` mod says it), `motion.js` (movement between positions),
  `places.js`, `format.js`, `geo.js`, `icons.js`, `status.js`.
- `public/js/dash/`, the core shared by every dashboard style:
  - page: `main.js` (stage, live, static and script modes, feeding the
    mounted style), `style-host.js` (mounting, teardown and fading between
    styles), `params.js`, `controls.js` (auto-hiding controls, key guard),
    `screen.js` (fullscreen, wake lock), `status-line.js` (connection status
    and DEMO tag), `settings-model.js` (pure settings form logic and the
    install command), `settings-dialog.js`, `script.js` (the `?script=1`
    sequence);
  - pure logic: `variants.js` (6k / 8k selection), `lamps.js` (lamp signals
    and rules: which lamps are lit, the derived low-fuel lamp, the bulb check
    when the ignition comes on, bulb fading, when the illumination is
    wanted), `odometer.js` (distance tracking, drum maths),
    `needle-physics.js` (needle and thermal gauge dynamics, ignition rules,
    the temperature mapping), `reconstruct.js` (rpm and speed between the
    readings of a slow stream from the game), `geometry.js` (dial maths),
    `palette.js` (palette blending), `stage.js` (the 1600 x 1000
    stage);
  - building blocks for styles: `dial.js` (generic dial renderer and
    variant cross-fade), `needle.js`, `counters.js` (digit drums),
    `lamp-panel.js` (lamp pictograms and bulbs), `icons.js` (pictograms),
    `bake.js` (static effects pre-composed into bitmaps), `motion.js` (feeds
    frames through the needle and gauge physics with a style's tuning), `svg.js`.
- `public/js/dash/styles/`: `contract.js` (what a style provides and what
  the core does for it, as JSDoc types), `list.js` (style ids and labels,
  also read by the server), `registry.js`, and one folder per style:
  - `carina/`: `index.js` (builds the cluster), `layout.js` (dial centres
    and slots), `faces.js` (dial and small gauge faces of both variants),
    `lamps.js` (lamp placement and the lamps of the bulb check),
    `palette.js` (day and night colours), `lighting.js` (day / night blend;
    glow strength of the print, needles and lamps), `tuning.js` (needle and
    thermal gauge tuning, temperature scale);
  - `dev/`: the `?devstyle=1` test style.

### Adding a dashboard style

A style is one cluster design. It draws everything on the stage and gets
frames, lamp states, the illumination wish and the distances from the core;
the contract is in `public/js/dash/styles/contract.js`. To add one:

1. `public/js/dash/styles/<id>/index.js`: a default export with `id`,
   `layout` and `mount(ctx)` returning a StyleInstance (`carina/` is the
   example), and optionally `lampRules` (the lamps its bulb check lights;
   without them it has none). Keep data and maths in DOM-free modules next
   to it.
2. `public/js/dash/styles/list.js`: add `{ id, label }`. The server then
   accepts `display.style: "<id>"`, and the settings dialog offers the
   choice (its Dashboard row appears once more than one style is listed).
3. `public/js/dash/styles/registry.js`: import it and add it to `BUILT_IN`
   (`test/dash-styles.test.js` fails until the list and the registry agree).
4. `public/css/styles/<id>.css` with every rule scoped under `.style-<id>`,
   linked from `public/index.html` (also checked by the test).
5. Tests for its pure parts, and this README (settings reference).

## License

gauge-web and its mod in `mods/gaugeweb/` are released under the [MIT License](LICENSE).
