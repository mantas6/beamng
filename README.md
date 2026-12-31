# BeamNG mods

Personal mods for BeamNG.drive, and the programs that go with them.

| Folder | Contents |
|---|---|
| [`mods/describe`](#describe) | Describes the game in plain text over HTTP |
| [`mods/gaugeweb`](#gaugeweb) | Sends the instrument cluster to gauge-web |
| [`mods/small_fueltanks`](#small_fueltanks) | Small fuel tanks for the Covet (5 L and 10 L) and Burnside (10 L and 15 L) |
| [`gauge-web`](gauge-web) | The gauge-web server and dashboard |
| `tests` | Tests for the mods, run outside the game |
| `nix` | Packaging used by `flake.nix` |

## Installing a mod

Each folder in `mods/` is one unpacked mod: copy it into the game's `mods/unpacked/` folder and it loads at the next start.

With Nix, each is also a zip for the game's `mods/` folder, as the flake package `mod-<folder>`:

```sh
nix build github:mantas6/beamng#mod-small_fueltanks
```

Use one or the other, not both, or the game loads the mod twice. A new folder in `mods/` becomes a package by itself. `nix flake check` builds every mod and runs the tests.

## describe

Describes the game in plain text over HTTP, for voice assistants and small models. It needs [BeamNG.Earth](https://github.com/tecnagamer/beamng.earth) and answers only on `127.0.0.1:29400`, so put a reverse proxy in front of it to reach it from the LAN.

| Path | Answer |
|---|---|
| `/describe` | The list of endpoints |
| `/describe/look` | Where the car is and what is around it within 300 m: street, town, speed and limit, weather, named places, buildings and other vehicles |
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

Sends the car's instruments and lamps over UDP to [gauge-web](gauge-web), which shows them as a 1990s Toyota Carina E cluster in any browser on the LAN. Setup, the NixOS module and the install script that sets the address are in [its README](gauge-web/README.md).

## small_fueltanks

Adds 5 L and 10 L fuel tanks for the Ibishu Covet, and 10 L and 15 L ones for the Burnside Special, as alternatives in the Fuel Tank slot. Each is the stock tank with only the capacity and the fuel slider changed; the car carries only the fuel in the tank. The mid-engine Covet is not covered.

## License

`gauge-web/` and `mods/gaugeweb/` are released under the [MIT License](gauge-web/LICENSE).
