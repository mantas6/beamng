-- Runs the map page's sender (the game-engine extension gaugewebNav.lua)
-- outside the game, with a mock of BeamNG.Earth's API and of LuaSocket, and
-- prints the datagrams it sends. Needs LuaJIT, as the game uses.
--
--   luajit test/lua/gaugeweb_nav_harness.lua path/to/gaugewebNav.lua path/to/modScript.lua
--
-- Output, one per line:
--   scenario <name>              what the lines after it belong to
--   sent <ms> <ip> <port> <hex>  a datagram, and the mock's real time
--   mark <name>                  a point in the scenario
--   count <name> <n>             how often something was called
--   log <level> <message>
-- Used by test/nav-mod.test.js, which checks them.

local modulePath, modScriptPath = arg[1], arg[2]

local file = assert(io.open(modulePath, "rb"))
local source = file:read("*a")
file:close()

local function hex(s)
  return (s:gsub(".", function(c) return string.format("%02x", c:byte()) end))
end

local now    -- real time in ms since the scenario started
local calls  -- how often each function was called
local world  -- what the mocked API answers
local net    -- how the mocked LuaSocket behaves
local M

local function called(name) calls[name] = (calls[name] or 0) + 1 end
local function count(name) print("count " .. name .. " " .. (calls[name] or 0)) end
local function mark(name) print("mark " .. name) end

function log(level, _, msg) print("log " .. level .. " " .. msg) end

-- An API function that answers world[name], or runs it when it is a function
local function answer(name)
  return function()
    called(name)
    local value = world[name]
    if type(value) == "function" then return value() end
    return value
  end
end

local function newApi()
  return {
    version = function()
      called("version")
      return world.major or 1, 14
    end,
    inWorld = answer("inWorld"),
    rebasing = answer("rebasing"),
    pose = answer("pose"),
    gps = answer("gps"),
    gpsRoute = answer("gpsRoute"),
  }
end

local function newSocket()
  return {
    udp = function()
      called("udp")
      if net.noSocket then return nil, "too many open files" end
      return {
        settimeout = function(_, t) assert(t == 0, "the socket must not block") end,
        sendto = function(_, data, ip, port)
          called("sendto")
          if net.sendError then return nil, net.sendError end
          print(string.format("sent %d %s %d %s", now, ip, port, hex(data)))
          return #data
        end,
        close = function() called("close") end,
      }
    end,
    dns = {
      toip = function(host)
        called("toip")
        if net.toip then return net.toip(host) end
        error("not a host name to look up: " .. host)
      end,
    },
  }
end

-- A fresh copy of the extension; `host` as the install script writes it
local function start(name, host)
  print("scenario " .. name)
  now, calls, net = 0, {}, {}
  world = {
    inWorld = true, rebasing = false,
    pose = { lat = 12.3456784, lon = -1.2345678, heading = 271.46, speed = 13.94, camera = false },
  }
  beamngEarth_api = newApi()
  socket = newSocket()
  local text = source
  if host then
    local n
    text, n = text:gsub('\nlocal TARGET_HOST = "[^"]*"\n', '\nlocal TARGET_HOST = "' .. host .. '"\n')
    assert(n == 1)
  end
  M = assert(loadstring(text, "@gaugewebNav.lua"))()
end

-- Frames of `ms` real time; the simulation stands still, as when paused
local function frames(n, ms)
  for _ = 1, n do
    now = now + ms
    M.onUpdate(ms / 1000, 0, ms / 1000)
  end
end
local function ticks(n) frames(n, 100) end

-- The i-th point (from 0) of a test route, the same in nav-mod.test.js
local function pointsOf(n, lat0)
  local points = {}
  for i = 0, n - 1 do points[i + 1] = { (lat0 or 12) + i * 0.000125, -1 - i * 0.00025 } end
  return points
end

local function setRoute(version, points, extra)
  world.gps = { name = "Some place", lat = 12.4, lon = -1.3, remaining = 5321.04, eta = 412, off = 3.21,
    planning = false, queue = false, waypoints = {}, routeVersion = version }
  world.gpsRoute = { version = version, points = points, dist = 15234.5, dur = 912 }
  for k, x in pairs(extra or {}) do world.gpsRoute[k] = x end
end

local NAN, INF = 0 / 0, 1 / 0
local function fails() error("broken") end

-- When nothing is sent ---------------------------------------------------------

start("noApi")
beamngEarth_api = nil
frames(100, 20)
count("udp")

start("otherLevel")
world.inWorld = false
frames(100, 20)
count("udp")
count("pose")
count("inWorld")

start("otherVersion")
world.major = 2
frames(100, 20)

start("rebase")
frames(1, 100)
world.rebasing = true
frames(10, 20) -- due after five of them
mark("rebased")
world.rebasing = false
frames(1, 20)

-- Pace ---------------------------------------------------------------------------

start("pace60fps")
for _ = 1, 60 do
  frames(1, 17)
  frames(2, 16.5)
end

start("pace5fps")
frames(10, 200)

start("oddTimes")
M.onUpdate(NAN)
M.onUpdate(nil)
M.onUpdate(0)
ticks(2)

-- Position -----------------------------------------------------------------------

start("poses")
ticks(1)
world.pose = nil
ticks(1)
world.pose = { lat = 1, lon = 2, heading = 3, speed = 4, camera = true }
ticks(1)
world.pose = { lat = -90, lon = 180, speed = -0.2, camera = false } -- no heading
ticks(1)
world.pose = { lat = 1, lon = 2, heading = 359.97, speed = 0, camera = false }
ticks(1)
world.pose = { lat = 1, lon = 2, heading = -90, speed = 0, camera = false }
ticks(1)
world.pose = { lat = NAN, lon = 2, heading = INF, speed = -INF, camera = false }
ticks(1)
world.pose = { lat = 91, lon = 2, heading = "x", speed = {}, camera = false }
ticks(1)

-- Destination ----------------------------------------------------------------------

start("gps")
world.gps = { name = "Some place", lat = 12.4, lon = -1.3, planning = true, routeVersion = 0 }
ticks(1)
setRoute(1, pointsOf(2))
world.gps.queue = true
world.gps.waypoints = { { 1, 2, name = "First stop" }, { 3, 4, name = "Second stop" } }
ticks(1)
world.gps.waypoints = { { 1, 2 } }
world.gps.name = nil
ticks(1)
world.gps = { lat = NAN, lon = 1, name = 7, remaining = NAN, eta = INF, off = -INF, planning = "x", waypoints = 3,
  routeVersion = NAN }
ticks(1)
world.gps = { lat = 1, lon = 1, remaining = 1e300, eta = 2e12 }
ticks(1)
world.gps = "text"
ticks(1)

-- Names ------------------------------------------------------------------------------

start("names")
local function named(name, stop)
  world.gps = { name = name, lat = -12.345678, lon = -123.456789, remaining = 123456789.1, eta = 123456789.1,
    off = 123456789.1, planning = false, queue = false, waypoints = { { name = stop } } }
  ticks(1)
end
named('a "quoted" \\ name/', "tab\tline\nreturn\rbell\7nul\0del\127")
named("Žvėryno g. 東京 😀", "a\255b\192\175c\237\160\128d\226\130")
named(("x"):rep(119) .. "é", ("x"):rep(118) .. "éé")
named(("😀"):rep(100), ("\1"):rep(500))
named(('"'):rep(500), ("\\"):rep(500))

-- The largest state there can be: long names beside a route
setRoute(9999999, pointsOf(6000))
world.pose = { lat = -12.345678, lon = -123.456789, heading = 271.5, speed = 1234.5 }
named(("\1"):rep(500), ("\2"):rep(500))
world.gps.routeVersion = 9999999
world.gps.planning, world.gps.queue = false, false
ticks(1)

-- Route ------------------------------------------------------------------------------

start("largeRoute")
setRoute(7, pointsOf(6000))
ticks(1)
mark("later")
ticks(300)
count("gpsRoute")
count("gps")

start("tooManyPoints")
setRoute(1, pointsOf(9001))
ticks(30)

start("steps")
setRoute(3, pointsOf(100), {
  steps = {
    { type = "depart", name = "", location = { 12, -1 }, distance = 100.04, duration = 9, offset = 0, leg = 1,
      lanes = { { valid = true, indications = { "left" } } }, bearingBefore = 1 },
    { type = "roundabout", modifier = "slight left", name = 'Main "Street"\\\n', ref = "A1", exit = 2,
      location = { lat = 12.3457, lon = -1.2345 }, distance = 310, offset = 420.54, leg = 1 },
    { name = NAN, location = { NAN, 1 }, distance = INF, offset = "x", leg = {}, exit = -INF },
    "not a step",
    { type = "arrive", name = "Ž😀\255", distance = 0, offset = 15234.5, leg = 2 },
  },
  dist = NAN,
})
ticks(1)

start("badPoints")
setRoute(3, { { 1, 2 }, { NAN, 1 }, { 1, INF }, "x", { 91, 0 }, { 0, 181 }, {}, { -3, -4 } }, { dur = "x", steps = 5 })
ticks(1)

start("routeChange")
setRoute(1, pointsOf(1000)) -- 19 chunks and a bit
ticks(2) -- in the middle of the burst
mark("replanned")
setRoute(2, pointsOf(300, 40))
ticks(3)
mark("removed")
world.gps, world.gpsRoute = nil, nil
ticks(2)
mark("again")
setRoute(2, pointsOf(300, 40)) -- the same version: BeamNG.Earth was reloaded
ticks(1)
mark("newDestination")
world.gps.routeVersion, world.gps.planning, world.gpsRoute = 0, true, nil
ticks(1)
mark("left")
world.inWorld = false
ticks(5)
mark("back")
world.inWorld = true
setRoute(2, pointsOf(300, 40))
ticks(1)
count("gpsRoute")

start("replanning")
setRoute(1, pointsOf(10))
ticks(1)
world.gps.planning = true -- the old route stays until the new one is there
ticks(1)
count("gpsRoute")

start("noPoints")
setRoute(1, {})
ticks(30)
count("gpsRoute")
world.gpsRoute.points = pointsOf(2)
ticks(11)

start("hugeRoute")
setRoute(1, pointsOf(2), { steps = { { type = "turn", name = ("x"):rep(60000 * 1200) } } })
ticks(30)
count("gpsRoute")

-- Failures ---------------------------------------------------------------------------

for _, name in ipairs({ "inWorld", "rebasing", "pose", "gps", "gpsRoute" }) do
  start("failing." .. name)
  setRoute(1, pointsOf(2))
  world[name] = fails
  ticks(3)
end

start("missingFunctions")
beamngEarth_api = { version = function() return 1, 0 end, inWorld = function() return true end }
ticks(2)
beamngEarth_api = { version = fails }
ticks(2)
beamngEarth_api = "text"
ticks(2)

start("noLuaSocket")
socket = nil
ticks(50)

start("requiredSocket")
package.preload.socket = newSocket
socket = nil
ticks(1)
package.preload.socket, package.loaded.socket = nil, nil

start("noUdp")
net.noSocket = true
ticks(50)
net.noSocket = false
ticks(1)

start("sendError")
net.sendError = "Network is unreachable"
ticks(50)
count("sendto")
net.sendError = nil
ticks(1)

start("hostName", "dash.example")
net.toip = function(host)
  assert(host == "dash.example")
  return "192.0.2.7", {}
end
ticks(20)
count("toip")
count("udp")

start("unknownHost", "dash.example")
net.toip = function() return nil, "host not found" end
ticks(1200) -- two minutes: looked up at 0, 5, 15, 35 and 75 s
count("toip")
net.toip = function() return "192.0.2.7" end
ticks(600)

start("unload")
ticks(2)
M.onExtensionUnloaded()
M.onExtensionUnloaded()
count("close")

-- The mod's start script -------------------------------------------------------------

print("scenario modScript")
settings = { getValue = function() return true end }
setExtensionUnloadMode = function(name, mode) print("mark " .. name .. " " .. mode) end
dofile(modScriptPath)
