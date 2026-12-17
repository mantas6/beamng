-- Runs the gauge-web protocol module outside the game, with stubbed game
-- globals, and prints the raw packets it produces. Needs LuaJIT (ffi).
--
--   luajit test/lua/gaugeweb_harness.lua [path/to/gaugeweb.lua]
--
-- Output, one per line: "size <bytes>", then "<scenario> <hex packet>",
-- then "log <message>" for anything the module logged.
-- Used by test/mod.test.js to check the Lua struct against the Node parser.

local ffi = require("ffi")

local modulePath = arg[1] or "mod/lua/vehicle/protocols/gaugeweb.lua"

local logged = {}
function log(level, tag, msg) logged[#logged + 1] = level .. " " .. tag .. " " .. msg end

-- Minimal stand-in for the game's path helper.
path = {
  splitWithoutExt = function(p)
    local dir, file = p:match("^(.*/)([^/]*)$")
    return dir, (file or p):gsub("%.[^.]*$", ""), "pc"
  end,
}

local function device(type, extra)
  local d = { type = type, deviceCategories = { engine = true } }
  for k, x in pairs(extra or {}) do d[k] = x end
  return d
end

-- `env`: the environment temperature the powertrain keeps, in C (nil = not set).
local function setPowertrain(devices, env)
  powertrain = {
    currentEnvTemperatureCelsius = env,
    getDevice = function(name) return devices[name] end,
    getDevicesByCategory = function(category)
      local out = {}
      for _, d in pairs(devices) do
        if d.deviceCategories[category] then out[#out + 1] = d end
      end
      return out
    end,
  }
end

-- The game's damage tracker with the given flags ({ group = { name = value } });
-- like the real one, getDamage answers false for anything never set.
local function setDamage(data)
  damageTracker = {
    getDamage = function(group, name)
      return data[group] and (data[group][name] or false) or false
    end,
  }
end

local M = dofile(modulePath)

ffi.cdef("typedef struct protocol_gaugeweb_t {\n" .. M.getStructDefinition() .. "} protocol_gaugeweb_t;")
local packet = ffi.new("protocol_gaugeweb_t")
local size = ffi.sizeof(packet)
print("size " .. size)

local function hex(p)
  local s = ffi.string(p, size)
  return (s:gsub(".", function(c) return string.format("%02x", c:byte()) end))
end

local scenarios = {}

scenarios[#scenarios + 1] = { "petrol", function()
  setPowertrain({ mainEngine = device("combustionEngine", { requiredEnergyType = "gasoline", thermals = {} }) }, 14.5)
  setDamage({ engine = { oilpanLeak = true } }) -- leaking, but still above the minimum
  obj = nil
  v = { vehicleDirectory = "/vehicles/sedan/", config = { partConfigFilename = "vehicles/sedan/base_M.pc" } }
  electrics = { values = {
    wheelspeed = 25, airspeed = 24.5, rpm = 3500, maxrpm = 6500, idlerpm = 800,
    fuel = 0.5, watertemp = 88, oiltemp = 97, boost = 14.5038, turboBoost = 14.5038,
    throttle = 0.25, brake = 0.125, clutch = 0.375, odometer = 123456.5,
    gear = 3, gearIndex = 3, ignitionLevel = 2, engineRunning = 1,
    signal_L = 1, signal_R = 0, hazard = 0, lowbeam = 1, highbeam = 0, fog = 0,
    parkingbrake = 0, oil = 0, checkengine = 0, lowfuel = 0,
    hasABS = 1, absActive = 0,
    cruiseControlActive = 1, cruiseControlTarget = 27.8,
  } }
end }

scenarios[#scenarios + 1] = { "diesel", function()
  setPowertrain({ mainEngine = device("combustionEngine", { requiredEnergyType = "diesel", thermals = {} }) })
  setDamage({ engine = { oilLevelCritical = true } })
  -- no powertrain value: falls back to the vehicle object, in Kelvin
  obj = { getEnvTemperature = function() return 263.15 end }
  v = { vehicleDirectory = "/vehicles/truck/", config = {} }
  -- booleans as set by the vehicle controller before electrics converts them
  electrics = { values = {
    wheelspeed = -0.5, airspeed = 0.2, rpm = 0, maxrpm = 4000, idlerpm = 650,
    fuel = 0.05, watertemp = 40, oiltemp = 35, boost = 0,
    throttle = 0, brake = 1, clutch = 0, odometer = 0,
    gear = "R", gearIndex = -1, ignitionLevel = 2, engineRunning = 0,
    signal_L = 0, signal_R = 0, hazard = 1, lowbeam = 0, highbeam = 1, fog = true,
    parkingbrake = 1, oil = false, checkengine = true, lowfuel = true,
    hasABS = 0, absActive = 0, hasESC = true, esc = 0, tcs = 1,
    cruiseControlActive = false, cruiseControlTarget = 27.8,
  } }
end }

scenarios[#scenarios + 1] = { "electric", function()
  setPowertrain({
    rearMotor = device("electricMotor", { requiredEnergyType = "electricEnergy" }),
    frontMotor = device("electricMotor", { requiredEnergyType = "electricEnergy" }),
  })
  setDamage({}) -- the flag reads false, but there is no oil to report on
  obj = {} -- no temperature anywhere: sent as unknown
  v = { vehicleDirectory = "/vehicles/ev/", config = { partConfigFilename = "vehicles/ev/a_very_long_configuration_name_that_will_not_fit.pc" } }
  electrics = { values = {
    wheelspeed = 10, airspeed = 10, rpm = 2000, maxrpm = 0, idlerpm = 0,
    fuel = 0.8, watertemp = 0, oiltemp = 0, throttle = 0.5, brake = 0, clutch = 0,
    gear = "D", gearIndex = 1, ignitionLevel = 2, engineRunning = 1, odometer = 5000,
  } }
end }

scenarios[#scenarios + 1] = { "missing", function()
  setPowertrain({})
  damageTracker = nil
  obj = nil
  v = {}
  electrics = { values = { watertemp = 0 } }
end }

-- An engine with an oil system, but the damage tracker is missing or fails.
scenarios[#scenarios + 1] = { "noDamageTracker", function()
  setPowertrain({ mainEngine = device("combustionEngine", { requiredEnergyType = "gasoline", thermals = {} }) })
  damageTracker = nil
  v = {}
  electrics = { values = { watertemp = 80 } }
end }

scenarios[#scenarios + 1] = { "damageTrackerError", function()
  setPowertrain({ mainEngine = device("combustionEngine", { requiredEnergyType = "gasoline", thermals = {} }) })
  damageTracker = { getDamage = function() error("boom") end }
  v = {}
  electrics = { values = { watertemp = 80 } }
end }

scenarios[#scenarios + 1] = { "uninitialised", function()
  setPowertrain({ mainEngine = device("combustionEngine", { requiredEnergyType = "gasoline" }) })
  v = {}
  electrics = { values = { rpm = 1000 } }
end }

scenarios[#scenarios + 1] = { "broken", function()
  setPowertrain({})
  v = {}
  electrics = { values = setmetatable({ watertemp = 80 }, {
    __index = function(_, key) if key == "rpm" then error("boom") end end,
  }) }
end }

for _, s in ipairs(scenarios) do
  s[2]()
  M.init()
  ffi.fill(packet, size) -- as the game's loader does before every fill
  M.fillStruct(packet, 1 / 60)
  print(s[1] .. " " .. hex(packet))
end

for _, line in ipairs(logged) do print("log " .. line) end
