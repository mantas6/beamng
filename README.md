# BeamNG mods

Personal mods for BeamNG.drive. Each folder in `mods/` is one unpacked mod: copy it into the game's `mods/unpacked/` folder and it loads at the next start.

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

## small_fueltanks

Adds 5 L and 10 L fuel tanks for the Ibishu Covet and the Burnside Special, as alternatives in the Fuel Tank slot. Each is the stock tank with only the capacity and the fuel slider changed; the car carries only the fuel in the tank. The mid-engine Covet is not covered.
