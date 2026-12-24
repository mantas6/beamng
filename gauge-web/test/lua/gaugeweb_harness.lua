-- Runs the gauge-web protocol module outside the game, with stubbed game
-- globals, and prints the raw packets it produces. Needs LuaJIT (ffi).
--
--   luajit test/lua/gaugeweb_harness.lua [path/to/gaugeweb.lua]
--
-- Output, one per line: "size <bytes>", then "<scenario> <hex packet>",
-- then "log <message>" for anything the module logged.
-- Used by test/mod.test.js to check the Lua struct against the Node parser.

local ffi = require("ffi")

local modulePath = arg[1] or "../mods/gaugeweb/lua/vehicle/protocols/gaugeweb.lua"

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
    getDevices = function() return devices end,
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

-- Drivetrain parts, keyed by name like the game's device list.
local function part(type, extra)
  local d = { type = type, deviceCategories = {} }
  for k, x in pairs(extra or {}) do d[k] = x end
  return d
end

-- The game's wheel list (indexed from 0) and the vehicle's pressure groups:
-- `list` holds { name, pressureGroup }; a group named in `groups` exists.
local function setWheels(list, groups)
  local rotators = {}
  for i, w in ipairs(list) do
    rotators[i - 1] = { name = w[1], pressureGroup = w[2], isPunctured = false }
  end
  wheels = { wheelRotators = rotators }
  v = v or {}
  v.data = { pressureGroups = {} }
  for _, g in ipairs(groups or {}) do v.data.pressureGroups[g] = {} end
  return rotators
end

-- The game's latch controllers (advancedCouplerControl), by name.
local function setLatches(names)
  local list = {}
  for _, name in ipairs(names) do list[#list + 1] = { name = name, typeName = "advancedCouplerControl" } end
  controller = {
    getControllersByType = function(typeName)
      if typeName == "advancedCouplerControl" then return list end
      return {}
    end,
  }
end

local FOUR_WHEELS = { { "FL", "tyre_FL" }, { "FR", "tyre_FR" }, { "RL", "tyre_RL" }, { "RR", "tyre_RR" } }
local FOUR_GROUPS = { "tyre_FL", "tyre_FR", "tyre_RL", "tyre_RR" }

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
  setWheels(FOUR_WHEELS, FOUR_GROUPS)
  electrics = { values = { watertemp = 80 } }
end }

scenarios[#scenarios + 1] = { "damageTrackerError", function()
  setPowertrain({ mainEngine = device("combustionEngine", { requiredEnergyType = "gasoline", thermals = {} }) })
  damageTracker = { getDamage = function() error("boom") end }
  v = {}
  setWheels(FOUR_WHEELS, FOUR_GROUPS)
  electrics = { values = { watertemp = 80 } }
end }

-- A car with none of the new features: wheels without air, no latches, a
-- plain two-wheel-drive drivetrain and no stability control.
scenarios[#scenarios + 1] = { "plain", function()
  setPowertrain({
    mainEngine = device("combustionEngine", { requiredEnergyType = "gasoline", thermals = {} }),
    gearbox = part("manualGearbox"),
    driveshaft = part("shaft", { availableModes = { "connected" }, mode = "connected" }),
    differential_R = part("differential", { mode = "open" }),
  })
  setDamage({ engine = { oilpanLeak = true, rodBearingsDamaged = true, exhaustBroken = true, engineDisabled = true } })
  v = {}
  setWheels({ { "FL" }, { "FR" }, { "RL" }, { "RR" } })
  setLatches({ "hood_coupler", "trunk_coupler" })
  electrics = { values = { watertemp = 80, hood_coupler_notAttached = 0, trunk_coupler_notAttached = 1 } }
end }

-- Faults read from the damage tracker and the tyres, all at once.
scenarios[#scenarios + 1] = { "faults", function()
  setPowertrain({ mainEngine = device("combustionEngine", { requiredEnergyType = "gasoline", thermals = {} }) })
  setDamage({ wheels = { brakeOverHeatRR = 0.71 }, engine = { headGasketDamaged = true } })
  v = {}
  setWheels(FOUR_WHEELS, FOUR_GROUPS)
  electrics = { values = { watertemp = 80, lowpressure = 1 } }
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

local function clearVehicle()
  wheels, controller, v, obj = nil, nil, nil, nil
end

for _, s in ipairs(scenarios) do
  clearVehicle()
  s[2]()
  M.init()
  ffi.fill(packet, size) -- as the game's loader does before every fill
  M.fillStruct(packet, 1 / 60)
  print(s[1] .. " " .. hex(packet))
end

-- Several packets in a row from one vehicle: `step(name)` sends one more
-- packet (dt seconds of game time after the last) and prints it as <name>
-- (nil: not printed).
local function step(name, dt)
  ffi.fill(packet, size)
  M.fillStruct(packet, dt or 1 / 60)
  if name then print(name .. " " .. hex(packet)) end
end

local function steps(n, dt) for _ = 1, n do step(nil, dt) end end

local sequences = {}

-- Door latch names from different vehicles: car doors, two-door cars, van
-- sliding doors, an armoured truck's latch and lock bolts, and latches that
-- are not cabin doors (hood, boot, tailgate, cargo and barn doors).
sequences[#sequences + 1] = function()
  setPowertrain({ mainEngine = device("combustionEngine", { requiredEnergyType = "gasoline", thermals = {} }) })
  setDamage({})
  v = {}
  local doors = { "door_FL_coupler", "door_RR_coupler", "door_L_coupler", "sidedoor_F_coupler", "sidedoor_coupler", "doorFLLatchCoupler" }
  local others = { "doorFLLockCoupler", "hood_coupler", "trunk_coupler", "tailgate_coupler", "rearDoorCoupler", "barndoor_R_coupler", "cargoDoorL_coupler", "sleeperDoorL_coupler" }
  local names = {}
  for _, n in ipairs(doors) do names[#names + 1] = n end
  for _, n in ipairs(others) do names[#names + 1] = n end
  setLatches(names)
  local ev = { watertemp = 80 }
  electrics = { values = ev }
  local function set(list, value) for _, n in ipairs(list) do ev[n .. "_notAttached"] = value end end
  set(names, 1) -- as spawned: every latch open, about to close
  M.init()
  step("doorsSpawn")
  ev.door_FL_coupler_notAttached = 0 -- one door latched, the others still closing
  step("doorsOneLatched")
  set(doors, 0)
  ev.doorFLLatchCoupler_notAttached = false -- a boolean before electrics converts it
  step("doorsClosed") -- the other latches stay open: not doors
  ev.sidedoor_F_coupler_notAttached = 1
  step("doorsSlidingOpen")
  ev.sidedoor_F_coupler_notAttached = 0
  ev.doorFLLatchCoupler_notAttached = true
  step("doorsArmouredOpen")
  ev.doorFLLatchCoupler_notAttached = 0
  ev.door_L_coupler_notAttached = 1
  step("doorsTwoDoorOpen")
  M.reset()
  set(names, 1) -- reset: all open again, closing
  step("doorsReset")
  set(doors, 0)
  step("doorsResetClosed")
end

-- The city bus reports its doors itself.
sequences[#sequences + 1] = function()
  setPowertrain({ mainEngine = device("combustionEngine", { requiredEnergyType = "diesel", thermals = {} }) })
  setDamage({})
  v = {}
  local ev = { watertemp = 80, dooropen = 0 }
  electrics = { values = ev }
  M.init()
  step("busClosed")
  ev.dooropen = 1
  step("busOpen")
end

-- Part-time four-wheel drive (transfer case with a front output shaft and a
-- range box, locking front hubs), then a truck whose range box is part of the
-- gearbox, then full-time all-wheel drive.
sequences[#sequences + 1] = function()
  local modes = { "connected", "disconnected" }
  local transfercase = part("splitShaft", { mode = "lowSpeed" })
  local rangebox = part("rangeBox", { mode = "high", children = { transfercase } })
  local front = part("shaft", { availableModes = modes, mode = "disconnected" })
  setPowertrain({
    mainEngine = device("combustionEngine", { requiredEnergyType = "gasoline", thermals = {} }),
    gearbox = part("manualGearbox", { children = { rangebox } }),
    rangebox = rangebox,
    transfercase = transfercase,
    transfercase_F = front,
    wheelaxleFL = part("shaft", { availableModes = modes, mode = "connected", connectedWheel = "FL" }),
    wheelaxleFR = part("shaft", { availableModes = modes, mode = "connected", connectedWheel = "FR" }),
    brokenshaft = part("shaft", { availableModes = modes, mode = "connected", isPhysicallyDisconnected = true }),
  })
  setDamage({})
  v = {}
  electrics = { values = { watertemp = 80 } }
  M.init()
  step("pickup2H")
  front.mode = "connected"
  step("pickup4H")
  rangebox.mode = "low"
  step("pickup4L")
  front.mode = "disconnected" -- the shaft broke: the game disconnects it
  step("pickupShaftBroken")

  local driveshaft = part("shaft", { availableModes = { "connected" }, mode = "connected" })
  setPowertrain({
    mainEngine = device("combustionEngine", { requiredEnergyType = "diesel", thermals = {} }),
    rangebox = part("rangeBox", { mode = "low", children = { driveshaft } }),
    driveshaft = driveshaft,
    differential_R = part("differential"),
  })
  M.init()
  step("truckRange")

  setPowertrain({
    mainEngine = device("combustionEngine", { requiredEnergyType = "gasoline", thermals = {} }),
    differential_C = part("differential", { mode = "open" }),
    driveshaft_F = part("shaft", { availableModes = { "connected" }, mode = "connected" }),
  })
  M.init()
  step("allWheelDrive")
end

-- The older stability control: esc flashes (0.15 s on, 0.15 s off) while it
-- intervenes and stays on while switched off or failed; traction control can
-- flash in turn with it.
sequences[#sequences + 1] = function()
  setPowertrain({ mainEngine = device("combustionEngine", { requiredEnergyType = "gasoline", thermals = {} }) })
  setDamage({})
  v = {}
  local ev = { watertemp = 80, hasESC = 1, esc = 0, tcs = 0 }
  electrics = { values = ev }
  M.init()
  for i = 1, 72 do
    ev.esc = (math.floor((i - 1) / 9) % 2 == 0) and 1 or 0
    step(i == 72 and "escFlashing" or nil)
  end
  for i = 1, 72 do
    local first = math.floor((i - 1) / 9) % 2 == 0
    ev.esc, ev.tcs = first and 1 or 0, first and 0 or 1
    step(i == 72 and "escTakingTurns" or nil)
  end
  ev.esc, ev.tcs = 1, 0
  steps(11)
  step("escOnBriefly") -- 0.2 s
  steps(18)
  step("escOff") -- 0.5 s
  ev.esc = 0
  step("escBackOn")
  ev.tcs = 1
  steps(2, 0.25)
  step("tcsOffSlowPackets")
  ev.tcs = 0
  ev.esc = 1
  steps(1, 0.5)
  step("escTwoSlowPackets") -- 1 s, but only two packets
  M.reset()
  step("escAfterReset")
end

-- The newer stability control (dseWarningPulse): flashing while it acts,
-- steady while degraded by damage or offline.
sequences[#sequences + 1] = function()
  setPowertrain({ mainEngine = device("combustionEngine", { requiredEnergyType = "gasoline", thermals = {} }) })
  setDamage({})
  v = {}
  local ev = { watertemp = 80, hasESC = 1, esc = 0, tcs = 0, dseWarningPulse = 0 }
  electrics = { values = ev }
  M.init()
  for i = 1, 72 do
    local on = (math.floor((i - 1) / 9) % 2 == 0) and 1 or 0
    ev.esc, ev.dseWarningPulse = on, on
    step(i == 72 and "dseActing" or nil)
  end
  ev.esc, ev.dseWarningPulse = 0, 1
  steps(29)
  step("dseDegraded")
end

-- Brakes and the engine failing, and tyres losing air, packet by packet.
sequences[#sequences + 1] = function()
  setPowertrain({ mainEngine = device("combustionEngine", { requiredEnergyType = "gasoline", thermals = {} }) })
  local flags = { wheels = {}, engine = {} }
  setDamage(flags)
  v = {}
  local rotators = setWheels({ { "FL", "tyre_FL" }, { "FR", "tyre_FR" }, { "RL", "tyre_RL" }, { "RR", "tyre_RR" }, { "R1" } }, FOUR_GROUPS)
  local ev = { watertemp = 80 }
  electrics = { values = ev }
  M.init()
  step("healthy")
  flags.wheels.brakeOverHeatFL = 0 -- fine
  flags.engine.oilpanLeak = true -- leaking: not for the check engine lamp
  step("leaking")
  flags.wheels.brakeFR = true -- molten
  flags.engine.pistonRingsDamaged = true
  step("brakeMolten")
  flags.wheels.brakeFR = false
  flags.engine.pistonRingsDamaged = false
  rotators[2].isPunctured = true -- a spike strip: losing air
  step("punctured")
end

for _, run in ipairs(sequences) do
  clearVehicle()
  run()
end

for _, line in ipairs(logged) do print("log " .. line) end
