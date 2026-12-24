-- gauge-web: sends instrument cluster data to the gauge-web server over UDP.
-- Loaded by the game's vehicle protocol loader when "third-party UDP
-- protocols" are enabled in the game options. Packet layout: see
-- getStructDefinition() below and gauge-web/server/sources/mod.js.

-- ==== destination (gauge-web/scripts/install-mod.sh rewrites these two lines) ====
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
  doorAjar = 32768, brakeFault = 65536, engineFault = 131072, tyre = 262144,
  fourWd = 524288, lowRange = 1048576, escOff = 2097152,
}

-- Bits of flags.
local FLAG_WHEELSPEED = 1
local FLAG_AIRSPEED = 2

local PSI_PER_BAR = 14.5038
local KELVIN_OFFSET = 273.15
-- Sent as ambientTemp when the outside temperature is unknown; the server
-- reads anything below -200 C as unknown.
local AMBIENT_UNKNOWN = -1000

-- Engine damage the game tracks that a real engine control unit would see
-- through its sensors and light the check engine lamp for: overheating
-- (coolant and oil temperature), misfire and compression loss (head gasket,
-- piston rings, valves hit by an over-rev, ignition faults after a hard knock
-- to the engine), a damaged turbo or supercharger (boost pressure) and the
-- engine's lost power. Purely mechanical faults the control unit cannot know
-- about (leaks, worn bearings, a broken exhaust) are left out, and so is what
-- the game's own check engine value already covers (a stopped, seized,
-- hydrolocked or melted engine, which it shows while the engine is disabled).
local ENGINE_FAULTS = {
  "coolantOverheating", "oilOverheating", "headGasketDamaged", "pistonRingsDamaged",
  "mildOverrevDamage", "impactDamage", "inductionSystemDamaged", "engineReducedTorque",
}

-- Latch couplers whose name contains "door" are doors, except these kinds:
-- cargo, barn and roll-up rear doors, storage lockers and second "lock"
-- latches that stay open on a closed door.
local NOT_CABIN_DOORS = { "barndoor", "cargodoor", "reardoor", "sleeperdoor", "cabinetdoor", "lock" }

-- The game's stability and traction warning values flash, toggling every
-- 0.15 s, while the system intervenes, and stay on while it is switched off
-- or has failed. Held on this long, over this many packets, they are steady.
local STEADY_TIME = 0.4
local STEADY_PACKETS = 3

-- Looked up once per vehicle on the first packet: the powertrain is not
-- built yet when protocols are initialised.
local vehicleInfo
-- The vehicle's wheels, doors and drivetrain parts, looked up on the first
-- packet after the vehicle is spawned or reset (the door latches start open
-- and latch again after every reset).
local fittings
-- How long each warning value has been on: { time, packets }.
local steady = { esc = { 0, 0 }, tcs = { 0, 0 }, dse = { 0, 0 } }

local function clearSteady()
  for _, s in pairs(steady) do
    s[1], s[2] = 0, 0
  end
end

local function init()
  vehicleInfo = nil
  fittings = nil
  clearSteady()
end

local function reset()
  fittings = nil
  clearSteady()
end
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

local function findCombustionEngine()
  for _, device in ipairs(powertrain.getDevicesByCategory("engine")) do
    if device.type == "combustionEngine" then return true end
  end
  return false
end

local function lookupVehicleInfo()
  local okFuel, fuelType = pcall(findFuelType)
  local okName, name = pcall(findVehicleName)
  local okOil, oilSystem = pcall(findOilSystem)
  local okEngine, combustion = pcall(findCombustionEngine)
  return {
    fuelType = okFuel and fuelType or "",
    name = okName and name or "",
    oilSystem = okOil and oilSystem == true,
    combustion = okEngine and combustion == true,
  }
end

-- Every wheel and brake rotor, with the names of its damage flags built once:
-- <name> (axle broken, the wheel is lost), brake<name> (brake failed: molten,
-- or torn off with the wheel) and brakeOverHeat<name> (brake fading from heat:
-- its remaining efficiency, 0 when fine). A tyre that has a pressure group
-- holds air.
local function findWheels(f)
  local groups = v.data and v.data.pressureGroups
  for _, wd in pairs(wheels.wheelRotators) do
    if type(wd) == "table" and type(wd.name) == "string" then
      f.wheels[#f.wheels + 1] = { wd = wd, lost = wd.name, brake = "brake" .. wd.name, overheat = "brakeOverHeat" .. wd.name }
      if wd.pressureGroup ~= nil and groups ~= nil and groups[wd.pressureGroup] ~= nil then f.pressurised = true end
    end
  end
end

local function isCabinDoor(name)
  local n = name:lower()
  if not n:find("door", 1, true) then return false end
  for _, word in ipairs(NOT_CABIN_DOORS) do
    if n:find(word, 1, true) then return false end
  end
  return true
end

-- Door latches: the game's advancedCouplerControl controllers, one per latch
-- group, each setting electrics <name>_notAttached to 1 while its latch is
-- not closed (open, closing, or broken in a crash). A door only counts once
-- it has latched since the lookup, so the latches closing just after a
-- spawn or reset do not flash the lamp.
local function findDoors(f)
  for _, c in ipairs(controller.getControllersByType("advancedCouplerControl")) do
    if type(c) == "table" and type(c.name) == "string" and isCabinDoor(c.name) then
      f.doors[#f.doors + 1] = { key = c.name .. "_notAttached", latched = false }
    end
  end
end

local function feedsTorqueSplit(device)
  for _, child in pairs(device.children or {}) do
    if type(child) == "table" and (child.type == "differential" or child.type == "splitShaft") then return true end
  end
  return false
end

-- Part-time 4WD: a drive shaft the driver can disconnect that is not a wheel
-- hub (the transfer case output to the front axle; locking hubs carry a
-- wheel), connected in 4WD. Low range: a range box in front of a torque
-- split (the transfer case); range boxes that feed a plain shaft are the
-- gearbox's own range groups, as on trucks, and do not count.
local function findDrivetrain(f)
  for _, device in pairs(powertrain.getDevices()) do
    if type(device) == "table" then
      if device.type == "shaft" and device.connectedWheel == nil and not device.isPhysicallyDisconnected
        and type(device.availableModes) == "table" and #device.availableModes > 1 then
        f.shafts[#f.shafts + 1] = device
      elseif device.type == "rangeBox" and feedsTorqueSplit(device) then
        f.ranges[#f.ranges + 1] = device
      end
    end
  end
end

local function lookupFittings()
  local f = { wheels = {}, pressurised = false, doors = {}, shafts = {}, ranges = {} }
  pcall(findWheels, f)
  pcall(findDoors, f)
  pcall(findDrivetrain, f)
  -- Results of the damage flags, refreshed every packet.
  f.brakeFault, f.engineFault = false, false
  return f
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

-- The damage flags behind the brake and check engine lamps, into f.
local function readDamage(api, f)
  local get = api.getDamage
  local brake = false
  for i = 1, #f.wheels do
    local w = f.wheels[i]
    local overheat = get("wheels", w.overheat)
    if get("wheels", w.brake) == true or (type(overheat) == "number" and overheat > 0) then brake = true end
  end
  f.brakeFault = brake
  local engine = false
  for i = 1, #ENGINE_FAULTS do
    if get("engine", ENGINE_FAULTS[i]) == true then engine = true end
  end
  f.engineFault = engine
end

-- A door is open while its latch reports not attached; nil while no door can
-- tell (none fitted, or none latched yet since the spawn or reset).
local function doorOpen(f, ev)
  local known, open = false, false
  for i = 1, #f.doors do
    local d = f.doors[i]
    local state = ev[d.key]
    if state == 0 or state == false then d.latched = true end
    if d.latched then
      known = true
      if isOn(state) then open = true end
    end
  end
  -- The city bus has no latches but reports its doors itself.
  local bus = ev.dooropen
  if bus ~= nil then
    known = true
    if isOn(bus) then open = true end
  end
  if not known then return nil end
  return open
end

local function anyInMode(devices, mode)
  for i = 1, #devices do
    if devices[i].mode == mode then return true end
  end
  return false
end

local function anyPunctured(f)
  for i = 1, #f.wheels do
    if f.wheels[i].wd.isPunctured == true then return true end
  end
  return false
end

-- Whether a flashing warning value has stayed on long enough to be steady.
local function isSteady(s, on, dt)
  if on then
    s[1], s[2] = s[1] + dt, s[2] + 1
  else
    s[1], s[2] = 0, 0
  end
  return s[1] >= STEADY_TIME and s[2] >= STEADY_PACKETS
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

local lampsAvailable, lampsOn = 0, 0

local function lamp(bitValue, hasIt, isLit)
  if not hasIt then return end
  lampsAvailable = bit.bor(lampsAvailable, bitValue)
  if isLit then lampsOn = bit.bor(lampsOn, bitValue) end
end

local function fill(o, dt)
  local ev = electrics.values
  vehicleInfo = vehicleInfo or lookupVehicleInfo()
  fittings = fittings or lookupFittings()
  local f = fittings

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

  lampsAvailable, lampsOn = 0, 0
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

  -- Brake failure or fade and engine faults, from the damage tracker; the
  -- dashboard adds them to the brake and check engine lamps. Both clear when
  -- the vehicle is reset or repaired.
  if damage ~= nil and not pcall(readDamage, damage, f) then
    f.brakeFault, f.engineFault = false, false
  end
  lamp(LAMP.brakeFault, damage ~= nil and #f.wheels > 0, f.brakeFault)
  lamp(LAMP.engineFault, damage ~= nil and vehicleInfo.combustion, f.engineFault)
  local door = doorOpen(f, ev)
  lamp(LAMP.doorAjar, door ~= nil, door)
  -- The game's low tyre pressure value, set when a tyre has gone flat (and
  -- kept until the vehicle is reset), or a tyre punctured and losing air.
  lamp(LAMP.tyre, f.pressurised, isOn(ev.lowpressure) or anyPunctured(f))
  lamp(LAMP.fourWd, #f.shafts > 0, anyInMode(f.shafts, "connected"))
  lamp(LAMP.lowRange, #f.ranges > 0, anyInMode(f.ranges, "low"))
  -- Stability control off or failed: the game's warning values held steadily
  -- on (esc and tcs: the system or its traction control switched off, or the
  -- older system disabled by a lost wheel; dseWarningPulse: the newer
  -- system's sensors degraded or the system shut down). While they flash the
  -- system is intervening, which the traction control lamp shows.
  local escSteady = isSteady(steady.esc, isOn(ev.esc), dt)
  local tcsSteady = isSteady(steady.tcs, isOn(ev.tcs), dt)
  local dseSteady = isSteady(steady.dse, isOn(ev.dseWarningPulse), dt)
  lamp(LAMP.escOff, isOn(ev.hasESC), escSteady or tcsSteady or dseSteady)
  o.lampsAvailable = lampsAvailable
  o.lampsOn = lampsOn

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
  local ok, err = pcall(fill, o, num(dtSim, 0))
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
