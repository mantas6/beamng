# BeamNG mods

Personal mods for BeamNG.drive, and the programs that go with them.

| Folder | Contents |
|---|---|
| [`mods/clean_hud`](#clean_hud) | Hides the instrument cluster, boost gauge, start/stop button, damage display and minimap |
| [`mods/describe`](#describe) | Describes the game in plain text over HTTP |
| [`mods/gaugeweb`](#gaugeweb) | Sends the instrument cluster, and the position and GPS route, to gauge-web |
| [`mods/gpslog`](#gpslog) | Logs the car's latitude and longitude once a minute |
| [`mods/small_fueltanks`](#small_fueltanks) | Small fuel tanks for the Covet (5 L and 10 L) and Burnside (10 L and 15 L) |
| [`gauge-web`](gauge-web) | The gauge-web server, dashboard and map page |
| `tests` | Tests for the mods, run outside the game |
| `nix` | Packaging used by `flake.nix` |

## Installing a mod

Each folder in `mods/` is one unpacked mod: copy it into the game's `mods/unpacked/` folder and it loads at the next start.

With Nix, each is also a zip for the game's `mods/` folder, as the flake package `mod-<folder>`:

```sh
nix build github:mantas6/beamng#mod-small_fueltanks
```

Use one or the other, not both, or the game loads the mod twice. A new folder in `mods/` becomes a package by itself. `nix flake check` builds every mod and runs the tests.

## clean_hud

Hides five things on screen while driving:

- the instrument cluster (tachometer and speedometer)
- the boost gauge of cars with a turbo or supercharger
- the engine start/stop button; the stability, differential and drive mode buttons around it stay
- the damage display, the car diagram that lights up damaged parts
- the minimap, with the labels above it (the place, or the coordinates in BeamNG.Earth) and below it (the distance to the GPS destination); the route on the road and the full-screen map stay

It works in every layout, including your own, and changes none of them: remove the mod and all five are back. The layout editor still shows them while you move an app. The split-screen display and the detailed damage and engine diagrams of the crash test missions are not covered.

To show one again, set its line at the top of [`index.js`](mods/clean_hud/ui/ui-vue/mods/clean_hud/index.js) to `false`.

Tests run outside the game with Node.js:

```sh
node --test tests/clean_hud/test.mjs
```

## describe

Describes the game in plain text over HTTP, for voice assistants and small models. It needs [BeamNG.Earth](https://github.com/tecnagamer/beamng.earth) and answers only on `127.0.0.1:29400`, so put a reverse proxy in front of it to reach it from the LAN.

| Path | Answer |
|---|---|
| `/describe` | The list of endpoints |
| `/describe/look` | Where the car is and what is around it within 300 m: street, town, speed and limit, weather, named places, buildings, other vehicles and water, and the highest hills within 5 km |
| `/describe/look/<metres>` | The same for 100 to 1000 m |
| `/describe/fuel` | The 5 nearest fuel and EV charging stations, by straight-line distance and direction |
| `/describe/fuel/<km>` | The nearest ones at least that far away (up to 24 km) |
| `/describe/gps` | The GPS destination, distance and time by road, stops on the way, and the next two turns |

Answers are plain sentences with directions relative to the car and rounded distances.

Tests run outside the game with mocks:

```sh
luajit tests/describe/test.lua mods/describe/lua/ge/extensions/gameDescribe.lua
```

## gaugeweb

Sends the car's instruments and lamps over UDP to [gauge-web](gauge-web), which shows them as a 1990s Toyota Carina E cluster in any browser on the LAN. With [BeamNG.Earth](https://github.com/tecnagamer/beamng.earth) it also sends the car's position and the GPS route, for gauge-web's map page. Setup, the NixOS module and the install script that sets the address are in [its README](gauge-web/README.md).

## gpslog

Logs the car's real-world latitude and longitude once a minute of real time. It needs [BeamNG.Earth](https://github.com/tecnagamer/beamng.earth), whose level is the only one with such coordinates: on other levels, without a vehicle, while the world loads or while its 3D map is open, nothing is logged.

The log is in the `gpslog/` folder of the game's user folder, one CSV file per month, such as `gpslog/2026-01.csv`:

```csv
time,lat,lon
2026-01-31T12:34:56Z,12.34567,-1.23456
```

Times are UTC, and the months follow UTC too. Five decimals are about 1 m. A parked car is logged as well, also while the game is paused.

An entry takes at most 42 bytes, which makes the log at most:

| Time played | Size |
|---|---|
| 1 hour | 2.5 kB |
| A year at 2 hours a day | 1.8 MB |
| A year without a break | 22 MB, or 1.9 MB a month |

Old files are never deleted by the mod. The game's own user folder clean-up does not keep `gpslog/`, so copy the files elsewhere before running it.

Tests run outside the game with mocks:

```sh
luajit tests/gpslog/test.lua mods/gpslog/lua/ge/extensions/gpsLog.lua "$(mktemp -d)"
```

## small_fueltanks

Adds 5 L and 10 L fuel tanks for the Ibishu Covet, and 10 L and 15 L ones for the Burnside Special, as alternatives in the Fuel Tank slot. Each is the stock tank with only the capacity and the fuel slider changed; the car carries only the fuel in the tank. The mid-engine Covet is not covered.

## License

`gauge-web/` and `mods/gaugeweb/` are released under the [MIT License](gauge-web/LICENSE).
