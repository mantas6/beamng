-- Mocks the game and beamngEarth_api, then prints every endpoint for a few scenes:
--   luajit tests/describe/test.lua mods/describe/lua/ge/extensions/gameDescribe.lua
local modPath = arg[1]
local function vec(x, y, z) return { x = x, y = y, z = z or 0 } end
_G.log = function(l, t, m) io.stderr:write(l .. ' ' .. t .. ' ' .. m .. '\n') end
local requests, responses = {}, {}
local srv = { isListening = function() return true end, enableHttpHandler = function() end,
  getHttpRequests = function() local r = requests; requests = {}; return r end,
  respondHttp = function(_, id, status, mime, body) responses[#responses + 1] = { id = id, status = status, body = body } end }
_G.BNGWebWSServer = { getOrCreate = function() return srv end, destroy = function() end }
_G.core_environment = { getTimeOfDay = function() return { time = 0.1 } end }
_G.core_vehicles = { getModel = function(n) return { model = { Type = n == 'us_semi' and 'Truck' or 'Car' } } end }

-- Scene: player at origin heading north (+y); 1 deg lat ~ 111 km, keep tiny offsets
local LAT0, LON0 = 46.3, -0.46
local function toGame(lat, lon) return (lon - LON0) * 111320 * math.cos(math.rad(LAT0)), (lat - LAT0) * 110540 end
local function geo(x, y) return LAT0 + y / 110540, LON0 + x / (111320 * math.cos(math.rad(LAT0))) end

local scene = {}
local player = { getDirectionVector = function() return vec(scene.dir[1], scene.dir[2]) end,
  getPosition = function() return vec(0, 0) end, getVelocity = function() return vec(scene.dir[1] * scene.speed, scene.dir[2] * scene.speed) end,
  getJBeamFilename = function() return 'covet' end }
local others = {}
_G.getPlayerVehicle = function() return scene.camera and nil or player end
_G.getAllVehicles = function() local l = { player }; for _, o in ipairs(others) do l[#l + 1] = o end; return l end
local function car(x, y, vx, vy, jb)
  return { getPosition = function() return vec(x, y) end, getVelocity = function() return vec(vx, vy) end,
    getJBeamFilename = function() return jb or 'pickup' end }
end

local placesCb, fuelNearCb, fuelFarCb
local api = {
  version = function() return 1 end, inWorld = function() return scene.inWorld end,
  ready = function() return scene.ready end, has = function() return true end,
  pose = function()
    if not scene.ready and not scene.poseWhileLoading then return nil end
    local lat, lon = geo(0, 0)
    return { lat = lat, lon = lon, x = 0, y = 0, z = 0, speed = scene.speed, heading = scene.heading, camera = scene.camera }
  end,
  place = function() return scene.place end, speedLimit = function() return scene.limit end,
  weather = function() return scene.weather end, toGame = function(lat, lon) return toGame(lat, lon) end,
  loadedBuildings = function() return scene.buildings end,
  places = function(lat, lon, opts, cb)
    if opts.categories then if opts.cachedOnly then fuelFarCb = cb else fuelNearCb = cb end else placesCb = cb end
    return 1
  end,
  gps = function() return scene.gps end, gpsRoute = function() return scene.route end,
  toGeo = function(x, y) return geo(x, y) end,
  groundHeight = function(x, y) if scene.ground then return scene.ground(x, y) end end,
  towns = function(lat, lon, opts, cb) cb({ towns = scene.towns or {} }); return 2 end,
}
_G.beamngEarth_api = api
_G.beamngEarth_core = { _state = function() return { anchorId = 1 } end }
package.loaded['beamngEarth/sea'] = {
  rivers = function() if scene.water then return scene.water.rivers, scene.water.anchorId or 1 end end,
  shores = function() if scene.water then return scene.water.shores, scene.water.anchorId or 1 end end,
}

local M = dofile(modPath)
M.onExtensionLoaded()

local function place(x, y, cat, name) local lat, lon = geo(x, y); return { lat = lat, lon = lon, category = cat, name = name, open = '' } end
local function get(title, p)
  M.onUpdate(0.1)
  requests = { { id = 1, method = 'GET', path = p } }
  M.onUpdate(0.1)
  local r = table.remove(responses)
  print('==== ' .. title .. ' GET ' .. p .. ' (HTTP ' .. r.status .. ')'); print(r.body)
end
local function show(title, range)
  M.onUpdate(0.1)
  requests = { { id = 1, method = 'GET', path = range and ('/describe/look/' .. range) or '/describe/look' } }
  M.onUpdate(0.1)
  local r = table.remove(responses)
  print('==== ' .. title .. ' (HTTP ' .. r.status .. ')'); print(r.body)
end

-- 1. Not in world
scene = { inWorld = false, ready = false, dir = { 0, 1 }, speed = 0 }
show('not in the Earth level')
-- 2. Loading
scene.inWorld = true
show('loading')
-- 3. City, driving north at 14 m/s, rain
scene = { inWorld = true, ready = true, dir = { 0, 1 }, speed = 14, heading = 45,
  place = { street = 'Rue Victor Hugo', place = 'Niort', country = 'France' },
  limit = { ms = 13.9, unit = 'kmh' }, weather = { rain = 0.2, code = 61 },
  buildings = { { x = 25, y = 5, dist = 20, height = 8 }, { x = 30, y = 40, dist = 25, height = 9 }, { x = 28, y = -20, dist = 22, height = 7 },
    { x = -60, y = 80, dist = 70, height = 30 }, { x = 0, y = -150, dist = 140, height = 6 } },
  towns = { { name = 'Niort', class = 'city', lat = LAT0, lon = LON0 }, { name = 'Chauray', class = 'town', lat = LAT0 + 0.03, lon = LON0 + 0.03 } } }
others = { car(0, -40, 0, 18), car(-5, 200, 0, 0, 'us_semi') }
show('city, places not answered yet')
placesCb({ places = { place(0, 120, 'gas_station', 'Total'), place(-40, 45, 'bakery', 'Le Fournil'),
  place(-200, 20, 'supermarket', 'Lidl'), place(500, 500, 'hotel', 'Far Away') }, pending = false })
show('city, places in')

-- Fuel
get('fuel before any answer', '/describe/fuel')
fuelNearCb({ places = { place(0, 1200, 'gas_station', 'Total'), place(-800, -300, 'gas_station', 'Esso') }, pending = true })
fuelFarCb({ places = { place(0, 1200, 'gas_station', 'Total'), place(9000, 2000, 'ev_charging_station', 'Ionity'),
  place(300, 300, 'gas_station', 'Gone') }, pending = false })
get('fuel, near still searching', '/describe/fuel')
get('fuel at least 1 km', '/describe/fuel/1')
get('fuel at least 5 km (near search no longer matters)', '/describe/fuel/5')
get('fuel at least 0 km (same as none)', '/describe/fuel/0')
get('fuel at least 99 km (clamped to 24)', '/describe/fuel/99')
get('fuel bad km', '/describe/fuel/abc')
fuelNearCb({ places = {}, pending = false }); fuelFarCb({ places = {}, pending = false })
get('fuel, none', '/describe/fuel')
get('fuel, none at least 3 km', '/describe/fuel/3')
fuelFarCb({ places = { place(0, 1200, 'gas_station', 'Total') }, pending = false, truncated = true })
get('fuel, far list truncated', '/describe/fuel/10')
-- GPS
get('no destination', '/describe/gps')
scene.gps = { name = 'Lidl Chauray', remaining = 3600, eta = 420, planning = false, waypoints = {}, off = 5, queue = false }
scene.route = { dist = 4000, steps = {
  { type = 'depart', offset = 0, leg = 1, name = 'Rue Victor Hugo' },
  { type = 'turn', modifier = 'right', offset = 650, leg = 1, name = 'Avenue de Paris' },
  { type = 'roundabout', exit = 2, offset = 1800, leg = 1, name = 'D611' },
  { type = 'arrive', offset = 4000, leg = 1, name = '' } } }
get('route, before the right turn', '/describe/gps')
scene.gps.remaining = 1000; scene.gps.eta = 100; scene.gps.off = 120
get('route, last stretch and off route', '/describe/gps')
scene.gps = { name = '', remaining = nil, planning = true, waypoints = { { name = 'Bakery' } }, queue = false }
scene.route = nil
get('planning with a stop', '/describe/gps')
scene.gps = { name = 'Confolens', remaining = 6100 - 900, eta = 400, planning = false, waypoints = {}, off = 3, queue = false }
scene.route = { dist = 6100, steps = {
  { type = 'depart', offset = 0, leg = 1, name = "Route d'Hiesse" },
  { type = 'turn', modifier = 'right', offset = 888, leg = 1, name = 'Route de Confolens' },
  { type = 'new name', modifier = 'straight', offset = 4667, leg = 1, name = 'Avenue Gambetta' },
  { type = 'continue', modifier = 'straight', offset = 5000, leg = 1, name = 'Avenue Gambetta' },
  { type = 'turn', modifier = 'left', offset = 5196, leg = 1, name = 'Rue Saint-Barthelemy' },
  { type = 'continue', modifier = 'slight left', offset = 5500, leg = 1, name = 'Rue Saint-Barthelemy' },
  { type = 'arrive', offset = 6100, leg = 1, name = '' } } }
get('route, passive steps skipped', '/describe/gps')
-- Fixes from the live test
scene.gps = { name = 'Avia', remaining = 7734 - 6400 + 20, eta = 200, planning = false, waypoints = {}, off = 20, queue = false }
scene.route = { dist = 7734, steps = {
  { type = 'depart', offset = 0, leg = 1, name = "Route d'Hiesse" },
  { type = 'new name', modifier = 'straight', offset = 6285, leg = 1, name = 'Allée de Blossac' },
  { type = 'roundabout', modifier = 'right', exit = 2, offset = 6528, leg = 1, name = 'Rue Saint-Barthélémy' },
  { type = 'exit roundabout', modifier = 'right', exit = 2, offset = 6554, leg = 1, name = 'Rue Saint-Barthélémy' },
  { type = 'turn', modifier = 'left', offset = 7686, leg = 1, name = '' },
  { type = 'arrive', offset = 7734, leg = 1, name = '' } } }
get('roundabout: no separate leave step; off 20 m not counted as progress (in 130 m)', '/describe/gps')
scene.gps.remaining, scene.gps.off = 7734 - 6540, 0
get('inside the roundabout: leave it', '/describe/gps')
scene.gps.remaining, scene.gps.off = 7734 - 6400 + 80, 80
get('80 m off the route', '/describe/gps')
scene.gps.off = 20; scene.ready = false
get('gps while the world loads, no pose', '/describe/gps')
get('fuel while no pose', '/describe/fuel')
scene.poseWhileLoading = true
show('loading collision but street known: describes', 100)
scene.speed = 83639
show('glitched speed', 100)
scene.speed = 0; scene.ready = true; scene.buildings = {}; others = {}
placesCb({ places = { place(3, 4, 'gas_station', 'Avia') }, pending = false })
show('a place right here, no buildings', 100)
placesCb({ places = {}, pending = false })
show('nothing at all', 100)
scene.buildings = { { x = 10, y = 30, dist = 32, height = 8 } }
show('one building ahead', 100)
-- Water and hills
scene.water = { rivers = { R1 = { kind = 'river', nodes = { { -120, -500, 0, 40, 5 }, { -120, 500, 0, 40, 5 } } },
    R2 = { kind = 'stream', nodes = { { -900, 900, 0, 4, 1 }, { 900, 900, 0, 4, 1 } } } },
  shores = { S1 = { kind = 'lake', nodes = { { 250, -50, 0 }, { 250, 50, 0 } } } } }
scene.ground = function() return 100 end
M.onUpdate(61)
show('river 100 m left, lake 250 m right, stream too far, flat land')
show('the stream too', 1000)
scene.buildings = {}
show('water only', 300)
scene.water.anchorId = 2
show("another origin's water is left out")
scene.water = { rivers = { R1 = { kind = 'river' } }, shores = {} }
show('water data in an unknown shape is left out')
scene.water = nil
-- A fresh copy of the mod each time: the heights are kept while the car stays
local function hills(title, ground)
  M = dofile(modPath)
  M.onExtensionLoaded()
  scene.ground = ground
  M.onUpdate(1)
  show(title .. ', first answer')
  M.onUpdate(11)
  show(title .. ', after the wait')
end
hills('a 650 m mountain 4 km ahead on the left', function(x, y)
  return 100 + math.max(0, 650 - math.sqrt((x + 2000) ^ 2 + (y - 3464) ^ 2) / 2)
end)
hills('a 120 m hill behind', function(x, y) return (y < -1500 and y > -2500 and math.abs(x) < 300) and 220 or 100 end)
hills('heights never answered', function() end)
hills('some heights missing, the rest flat', function(x) if x < 1000 then return 100 end end)
get('usage', '/describe')
