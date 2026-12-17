-- gauge-web: sends instrument cluster data to the gauge-web server over UDP.
-- Loaded by the game's vehicle protocol loader when "third-party UDP
-- protocols" are enabled in the game options. Packet layout: see
-- getStructDefinition() below and server/sources/mod.js in gauge-web.

-- ==== destination (scripts/install-mod.sh rewrites these two lines) ====
local TARGET_HOST = "127.0.0.1"
local TARGET_PORT = 4445
-- ========================================================================

local ffi = require("ffi")

local M = {}

local VERSION = 2
local GEAR_SIZE = 6
local FUEL_TYPE_SIZE = 16
local VEHICLE_SIZE = 48

-- Bits of lampsAvailable / lampsOn. Servers that do not know a bit ignore
-- it, so new lamps take the next free bit without a new packet version.
local LAMP = {
  signalL = 1, signalR = 2, hazard = 4, lowBeam = 8, highBeam = 16, fog = 32,
  handbrake = 64, oil = 128, battery = 256, checkEngine = 512, lowFuel = 1024,
  abs = 2048, tc = 4096, cruise = 8192, oilLevel = 16384,
}

-- Bits of flags.
local FLAG_WHEELSPEED = 1
local FLAG_AIRSPEED = 2

local PSI_PER_BAR = 14.5038
local KELVIN_OFFSET = 273.15
-- Sent as ambientTemp when the outside temperature is unknown; the server
-- reads anything below -200 C as unknown.
local AMBIENT_UNKNOWN = -1000

-- Looked up once per vehicle on the first packet: the powertrain is not
-- built yet when protocols are initialised.
local vehicleInfo

local function init()
  vehicleInfo = nil
end

local function reset() end
local function getAddress()       return TARGET_HOST end
local function getPort()          return TARGET_PORT end
local function getMaxUpdateRate() return 60 end
local function isPhysicsStepUsed() return false end -- graphics step is plenty for a dashboard

local function getStructDefinition()
  -- Little-endian, natural alignment, no padding: 160 bytes (a multiple of 8,
  -- the alignment of the double). Version 1 ended after vehicle[] at 152.
  return [[
    char     magic[4];        // "GWEB"
    uint32_t version;         // 2
    double   odometer;        // m, negative = unknown
    float    wheelSpeed;      // m/s, valid when flags & 1
    float    airSpeed;        // m/s, valid when flags & 2
    float    rpm;
    float    maxRpm;          // rev limit, 0 = unknown
    float    idleRpm;         // 0 = unknown
    float    fuel;            // 0..1
    float    waterTemp;       // C
    float    oilTemp;         // C
    float    boost;           // bar
    float    throttle;        // 0..1
    float    brake;           // 0..1
    float    clutch;          // 0..1
    uint32_t lampsAvailable;
    uint32_t lampsOn;
    uint32_t flags;
    int32_t  gearIndex;       // < 0 reverse, 0 neutral
    int8_t   ignition;        // 0 off, 1 accessory, 2 on, 3 starting, -1 unknown
    int8_t   engineRunning;   // 0 / 1, -1 unknown
    char     gear[6];         // "R", "N", "1", "D", "M3", ...
    char     fuelType[16];    // "gasoline", "diesel", "electric", "" = unknown
    char     vehicle[48];     // "<model>" or "<model>/<config>", "" = unknown
    float    ambientTemp;     // outside air, C, -1000 = unknown (version 2+)
    float    reserved;        // 0, keeps the size a multiple of 8
  ]]
end

-- Electrics hold numbers, but some are booleans until the next electrics
-- update converts them.
local function isOn(x)
  return x == true or (type(x) == "number" and x ~= 0)
end

local function num(x, default)
  if type(x) == "number" and x == x then return x end
  return default
end

local function copyString(dst, s, size)
  if type(s) ~= "string" then return end
  ffi.copy(dst, s, math.min(#s, size - 1))
end

local function findFuelType()
  local engine = powertrain.getDevice("mainEngine")
  if engine then
    if engine.type == "electricMotor" then return "electric" end
    return type(engine.requiredEnergyType) == "string" and engine.requiredEnergyType or ""
  end
  -- No "mainEngine": electric if every engine-like device is an electric motor.
  local engines = powertrain.getDevicesByCategory("engine")
  if #engines == 0 then return "" end
  for _, device in ipairs(engines) do
    if device.type ~= "electricMotor" then return "" end
  end
  return "electric"
end

local function findVehicleName()
  local model = type(v.vehicleDirectory) == "string" and v.vehicleDirectory:match("/vehicles/([^/]+)") or nil
  if not model then return "" end
  local configFile = v.config and v.config.partConfigFilename
  if type(configFile) == "string" then
    local _, configName = path.splitWithoutExt(configFile)
    if type(configName) == "string" and configName ~= "" then return model .. "/" .. configName end
  end
  return model
end

-- Whether the car has an engine with an oil system: the game gives every
-- combustion engine its own thermals module (device.thermals), which keeps the
-- oil reservoir; electric motors have none.
local function findOilSystem()
  for _, device in ipairs(powertrain.getDevicesByCategory("engine")) do
    if type(device.thermals) == "table" then return true end
  end
  local engine = powertrain.getDevice("mainEngine")
  return engine ~= nil and type(engine.thermals) == "table"
end

local function lookupVehicleInfo()
  local okFuel, fuelType = pcall(findFuelType)
  local okName, name = pcall(findVehicleName)
  local okOil, oilSystem = pcall(findOilSystem)
  return {
    fuelType = okFuel and fuelType or "",
    name = okName and name or "",
    oilSystem = okOil and oilSystem == true,
  }
end

-- The game's damage tracker; nil where it is missing.
local function damageApi()
  if type(damageTracker) == "table" and type(damageTracker.getDamage) == "function" then return damageTracker end
  return nil
end

-- Low engine oil level. The engine thermals raise the damage flag
-- engine/oilLevelCritical while the oil left in the engine is below its
-- minimum safe amount (by default 1 litre under the filled amount, like the
-- low mark of a dipstick) and clear it when the vehicle is reset. Oil only
-- drains through damage: a holed oil pan or oil cooler, damaged piston rings,
-- or running upside down.
local function oilLevelLow(api)
  local ok, low = pcall(api.getDamage, "engine", "oilLevelCritical")
  return ok and low == true
end

-- Outside air temperature in C, or nil. The powertrain keeps the environment
-- temperature in C, refreshed every graphics step; otherwise ask the vehicle
-- object, which reports Kelvin.
local function ambientCelsius()
  local c = num(powertrain and powertrain.currentEnvTemperatureCelsius, nil)
  if c then return c end
  local ok, kelvin = pcall(function() return obj:getEnvTemperature() end)
  kelvin = ok and num(kelvin, nil) or nil
  return kelvin and kelvin - KELVIN_OFFSET or nil
end

local function gearName(gear, gearIndex)
  if type(gear) == "string" and gear ~= "" then return gear end
  local n = num(gear, num(gearIndex, nil))
  if not n then return "" end
  if n < 0 then return "R" end
  if n == 0 then return "N" end
  return tostring(math.floor(n))
end

local function fill(o)
  local ev = electrics.values
  vehicleInfo = vehicleInfo or lookupVehicleInfo()

  ffi.copy(o.magic, "GWEB", 4)
  o.version = VERSION

  o.odometer = num(ev.odometer, -1)

  local flags = 0
  if num(ev.wheelspeed, nil) then
    o.wheelSpeed = ev.wheelspeed
    flags = bit.bor(flags, FLAG_WHEELSPEED)
  end
  if num(ev.airspeed, nil) then
    o.airSpeed = ev.airspeed
    flags = bit.bor(flags, FLAG_AIRSPEED)
  end
  o.flags = flags

  o.rpm = num(ev.rpm, 0)
  o.maxRpm = num(ev.maxrpm, 0)
  o.idleRpm = num(ev.idlerpm, 0)
  o.fuel = num(ev.fuel, 0)
  o.waterTemp = num(ev.watertemp, 0)
  o.oilTemp = num(ev.oiltemp, 0)
  o.boost = num(ev.boost, num(ev.turboBoost, 0)) / PSI_PER_BAR -- electrics are in psi
  o.throttle = num(ev.throttle, 0)
  o.brake = num(ev.brake, 0)
  o.clutch = num(ev.clutch, 0)

  o.gearIndex = math.floor(num(ev.gearIndex, 0))
  copyString(o.gear, gearName(ev.gear, ev.gearIndex), GEAR_SIZE)

  local ignition = num(ev.ignitionLevel, nil)
  local running = ev.engineRunning
  o.ignition = ignition and math.max(0, math.min(3, math.floor(ignition))) or -1
  if running == nil then o.engineRunning = -1 else o.engineRunning = isOn(running) and 1 or 0 end

  local available, on = 0, 0
  local function lamp(bitValue, hasIt, isLit)
    if not hasIt then return end
    available = bit.bor(available, bitValue)
    if isLit then on = bit.bor(on, bitValue) end
  end
  local electric = vehicleInfo.fuelType == "electric"
  -- Real dashes light the charge (and oil pressure) lamp with the ignition
  -- on and the engine stopped; the game has no charging model.
  local knowsEngine = ignition ~= nil and running ~= nil
  local stalled = knowsEngine and ignition >= 2 and not isOn(running)

  lamp(LAMP.signalL, ev.signal_L ~= nil, isOn(ev.signal_L))
  lamp(LAMP.signalR, ev.signal_R ~= nil, isOn(ev.signal_R))
  lamp(LAMP.hazard, ev.hazard ~= nil, isOn(ev.hazard))
  lamp(LAMP.lowBeam, ev.lowbeam ~= nil, isOn(ev.lowbeam))
  lamp(LAMP.highBeam, ev.highbeam ~= nil, isOn(ev.highbeam))
  lamp(LAMP.fog, ev.fog ~= nil, isOn(ev.fog))
  lamp(LAMP.handbrake, ev.parkingbrake ~= nil, isOn(ev.parkingbrake))
  lamp(LAMP.oil, not electric and (ev.oil ~= nil or knowsEngine), isOn(ev.oil) or stalled)
  lamp(LAMP.battery, knowsEngine, stalled)
  lamp(LAMP.checkEngine, ev.checkengine ~= nil, isOn(ev.checkengine))
  lamp(LAMP.lowFuel, ev.lowfuel ~= nil, isOn(ev.lowfuel))
  lamp(LAMP.abs, isOn(ev.hasABS), isOn(ev.absActive))
  lamp(LAMP.tc, isOn(ev.hasESC), isOn(ev.esc) or isOn(ev.tcs))
  -- The game's cruise control works on every car. Its extension sets
  -- cruiseControlActive when cruise control is set, resumed or cancelled;
  -- the value does not exist until it is first used, which means off.
  lamp(LAMP.cruise, true, isOn(ev.cruiseControlActive))
  -- getDamage answers false for flags that were never set, so whether the car
  -- can report its oil level comes from the engine, not from the flag.
  local damage = damageApi()
  lamp(LAMP.oilLevel, vehicleInfo.oilSystem and damage ~= nil, damage ~= nil and oilLevelLow(damage))
  o.lampsAvailable = available
  o.lampsOn = on

  copyString(o.fuelType, vehicleInfo.fuelType, FUEL_TYPE_SIZE)
  copyString(o.vehicle, vehicleInfo.name, VEHICLE_SIZE)

  o.ambientTemp = ambientCelsius() or AMBIENT_UNKNOWN
  o.reserved = 0
end

local loggedError = false

local function fillStruct(o, dtSim)
  if electrics.values.watertemp == nil then
    -- vehicle not fully initialised yet: leave the packet zeroed (no magic),
    -- the server drops it
    return
  end
  local ok, err = pcall(fill, o)
  if not ok then
    ffi.fill(o, ffi.sizeof(o))
    if not loggedError then
      loggedError = true
      log("E", "gaugeweb", "cannot fill packet, sending empty packets: " .. tostring(err))
    end
  end
end

M.init = init
M.reset = reset
M.getAddress = getAddress
M.getPort = getPort
M.getMaxUpdateRate = getMaxUpdateRate
M.getStructDefinition = getStructDefinition
M.fillStruct = fillStruct
M.isPhysicsStepUsed = isPhysicsStepUsed

return M
