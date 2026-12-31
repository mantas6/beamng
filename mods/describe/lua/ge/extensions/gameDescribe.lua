-- The game described in plain text, for voice assistants and small models, without auth.
-- Every path under /describe is answered here, on loopback only (put a reverse proxy in front for the LAN):
--
--   curl http://127.0.0.1:29400/describe               the endpoints
--   curl http://127.0.0.1:29400/describe/look          what is around the car within 300 m
--   curl http://127.0.0.1:29400/describe/look/800      100 to 1000 m
--   curl http://127.0.0.1:29400/describe/fuel          the nearest fuel stations
--   curl http://127.0.0.1:29400/describe/gps           the GPS destination and next turn
--
-- Built on BeamNG.Earth's modding API (beamngEarth_api). look: the street and town,
-- speed and limit, weather, named places (Overture, cached in the background as the car
-- moves), the buildings and the other vehicles nearby, water and higher ground. fuel: Overture's fuel places,
-- also cached in the background. gps: BeamNG.Earth's GPS and its route's maneuvers.
-- Directions are relative to the car, distances rounded, unknowns said out loud, so a
-- model has nothing to fill in.

local M = {}

-- The game binds to loopback whatever it is given; a reverse proxy can pass it on to the LAN
local HOST = '127.0.0.1'
local PORT = 29400
local ROUTE = '/describe'
local RANGE_DEFAULT, RANGE_MIN, RANGE_MAX = 300, 100, 1000
local MAX_ITEMS = 8

-- Places are asked for around a point and kept until the car is this far from it
local PLACES_RADIUS, PLACES_LIMIT, PLACES_MOVE_M, PLACES_MAX_AGE_S = 1000, 100, 200, 300
local TOWNS_RADIUS, TOWNS_MOVE_M = 20000, 2000
-- Fuel: a live search near the car, and one over the map cells already on disk further out
local FUEL_NEAR_M, FUEL_FAR_M, FUEL_MOVE_M, FUEL_MAX_AGE_S, FUEL_LIST = 3000, 25000, 500, 600, 5
-- The wide search's limit: enough to reach past a minimum distance in a city
local FUEL_FAR_LIMIT = 100
local REQUEST_TIMEOUT_S = 30
-- Hills: the ground's height in rings around a point, kept until the car is this far from it
local HILL_RINGS_M, HILL_DIRECTIONS, HILL_MOVE_M = { 500, 1000, 2000, 3000, 4000, 5000 }, 24, 250
-- Heights come a few frames after they are first asked for; ones still missing after the wait are left out,
-- and the rings tried again later
local HILL_POLL_S, HILL_WAIT_S, HILL_RETRY_S = 0.5, 10, 60
-- How far above the car the ground must rise to be called hills, and mountains
local HILL_MIN_M, MOUNTAIN_MIN_M = 50, 300
-- Faster than this (m/s, about 430 km/h) is a glitch, e.g. a car the world holds in place while it loads
local MAX_SPEED_MS = 120
-- Farther off the GPS route than this, its next turns no longer fit where the car is
local OFF_ROUTE_M = 40
-- Closer than this, a thing is "right here" rather than in a direction
local HERE_M = 15

local server
local clock = 0
local watchdog = 0

local placesCache = { list = nil, lat = nil, lon = nil, t = nil, pending = false, sentAt = nil }
local townsCache = { list = nil, lat = nil, lon = nil, pending = false, sentAt = nil }
local fuelCache = { near = nil, far = nil, lat = nil, lon = nil, t = nil, pendingNear = false, pendingFar = false,
  sentAt = nil }
local hillsCache = { top = nil, complete = false, lat = nil, lon = nil, t = nil, job = nil, polledAt = nil }

local function api()
  local a = rawget(_G, 'beamngEarth_api')
  if a and a.version and a.version() == 1 then return a end
end

-- Geometry -------------------------------------------------------------------

local function haversine(lat1, lon1, lat2, lon2)
  local r = math.rad
  local dlat, dlon = r(lat2 - lat1), r(lon2 - lon1)
  local h = math.sin(dlat / 2) ^ 2 + math.cos(r(lat1)) * math.cos(r(lat2)) * math.sin(dlon / 2) ^ 2
  return 2 * 6371000 * math.asin(math.min(1, math.sqrt(h)))
end

-- Degrees clockwise from the game's north (+y)
local function bearing(dx, dy) return (math.deg(math.atan2(dx, dy)) + 360) % 360 end

local COMPASS = { 'north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west' }
local function compass(deg) return COMPASS[math.floor(((deg % 360) + 22.5) / 45) % 8 + 1] end

-- Where something is, seen from the car facing `facing` (degrees); compass words without one
local function direction(deg, facing)
  if not facing then return 'to the ' .. compass(deg) end
  local rel = (deg - facing + 540) % 360 - 180
  local a, side = math.abs(rel), rel < 0 and 'left' or 'right'
  if a <= 20 then return 'straight ahead' end
  if a <= 70 then return 'ahead on your ' .. side end
  if a <= 110 then return 'on your ' .. side end
  if a <= 160 then return 'behind you on your ' .. side end
  return 'behind you'
end

-- The four sides buildings are grouped by
local function side(deg, facing)
  if not facing then return 'around you' end
  local rel = (deg - facing + 540) % 360 - 180
  local a = math.abs(rel)
  if a <= 45 then return 'ahead' end
  if a >= 135 then return 'behind you' end
  return rel < 0 and 'on your left' or 'on your right'
end

local function distance(m)
  if m < HERE_M then return 'right next to you' end
  if m < 100 then return string.format('%d m', math.floor(m / 10 + 0.5) * 10) end
  if m < 1000 then return string.format('%d m', math.floor(m / 50 + 0.5) * 50) end
  local km = math.floor(m / 100 + 0.5) / 10
  return (km == math.floor(km) and string.format('%d km', km) or string.format('%.1f km', km))
end

-- A list line's start: "Ahead on your left, 70 m", or "Right here" for something next to the car
local function whereLine(deg, facing, d)
  if d < HERE_M then return 'Right here' end
  local where = deg and direction(deg, facing) or 'nearby'
  return where:sub(1, 1):upper() .. where:sub(2) .. ', ' .. distance(d)
end

local function speedText(ms, unit)
  if unit == 'mph' then return string.format('%d mph', math.floor(ms * 2.23694 / 5 + 0.5) * 5) end
  return string.format('%d km/h', math.floor(ms * 3.6 / 5 + 0.5) * 5)
end

-- An Overture category as words: gas_station -> gas station, ev_charging_station -> EV charging station
local function categoryWords(category)
  return (tostring(category):gsub('_', ' '):gsub('^ev ', 'EV '))
end

local function article(word)
  return (word:match('^[aeiouAEIOU]') and 'an ' or 'a ') .. word
end

-- Game state -----------------------------------------------------------------

-- The car's speed in m/s, or nil when it is not believable
local function plausibleSpeed(ms)
  ms = tonumber(ms)
  if ms and ms >= 0 and ms <= MAX_SPEED_MS then return ms end
end

local function playerFacing(pose)
  local veh = getPlayerVehicle and getPlayerVehicle(0)
  if veh and not pose.camera then
    local ok, dir = pcall(function() return veh:getDirectionVector() end)
    if ok and dir and math.abs(dir.x) + math.abs(dir.y) > 1e-6 then return bearing(dir.x, dir.y), veh end
  end
  if core_camera and core_camera.getForward then
    local ok, f = pcall(core_camera.getForward)
    if ok and f and math.abs(f.x) + math.abs(f.y) > 1e-6 then return bearing(f.x, f.y), nil end
  end
  return nil, veh
end

local WEATHER = {
  { 0, 0, 'The sky is clear' }, { 1, 2, 'It is partly cloudy' }, { 3, 3, 'It is cloudy' },
  { 45, 48, 'It is foggy' }, { 51, 57, 'It is drizzling' }, { 61, 67, 'It is raining' },
  { 71, 77, 'It is snowing' }, { 80, 82, 'There are rain showers' }, { 85, 86, 'There are snow showers' },
  { 95, 99, 'There is a thunderstorm' },
}

local function weatherText(a)
  local w = a.weather and a.weather()
  if not w then return 'The weather is not known.' end
  local text
  if (w.snow or 0) > 0.05 then text = 'It is snowing'
  elseif (w.rain or 0) > 0.05 then text = (w.rain < 0.3) and 'It is raining lightly' or 'It is raining'
  elseif w.code then
    for _, r in ipairs(WEATHER) do
      if w.code >= r[1] and w.code <= r[2] then text = r[3] break end
    end
  end
  if not text then return 'The weather is not known.' end
  if w.visibilityM and w.visibilityM < 1000 then
    text = text .. ', and you can only see about ' .. distance(w.visibilityM)
  end
  return text .. '.'
end

-- BeamNG's time of day: 0 is noon, 0.5 midnight
local function daylight()
  local ok, tod = pcall(function() return core_environment.getTimeOfDay() end)
  local t = ok and type(tod) == 'table' and tonumber(tod.time)
  if not t then return nil end
  if t < 0.21 or t > 0.79 then return 'It is daytime.' end
  if t < 0.27 or t > 0.73 then return 'It is dusk or dawn.' end
  return 'It is night.'
end

local function vehicleKind(veh)
  local ok, name = pcall(function() return veh:getJBeamFilename() end)
  if not ok or not name then return 'vehicle' end
  local okM, info = pcall(function() return core_vehicles.getModel(name) end)
  local model = okM and type(info) == 'table' and info.model or nil
  local kind = model and tostring(model.Type or ''):lower() or ''
  if kind == 'truck' then return 'truck' end
  if kind == 'trailer' then return 'trailer' end
  if kind == 'prop' then return 'object' end
  if kind == 'car' then return 'car' end
  return 'vehicle'
end

local function eachVehicle(fn)
  if getAllVehicles then
    for _, v in ipairs(getAllVehicles()) do fn(v) end
  elseif be and be.getObjectCount then
    for i = 0, be:getObjectCount() - 1 do fn(be:getObject(i)) end
  end
end

-- Background caches ----------------------------------------------------------

local function refreshPlaces(a, pose)
  local c = placesCache
  if c.pending and c.sentAt and clock - c.sentAt < REQUEST_TIMEOUT_S then return end
  local moved = c.lat and haversine(c.lat, c.lon, pose.lat, pose.lon) or math.huge
  if c.list and moved < PLACES_MOVE_M and clock - c.t < PLACES_MAX_AGE_S then return end
  if not (a.has and a.has('places')) then return end
  local lat, lon = pose.lat, pose.lon
  local id = a.places(lat, lon, { radius = PLACES_RADIUS, limit = PLACES_LIMIT }, function(res)
    -- Each answer replaces the last; a later one follows while res.pending
    if type(res.places) == 'table' and (#res.places > 0 or not res.pending) then
      c.list, c.lat, c.lon, c.t = res.places, lat, lon, clock
    end
    c.error = res.error
    c.pending = res.pending == true
  end)
  if id then c.pending, c.sentAt = true, clock end
end

local function refreshTowns(a, pose)
  local c = townsCache
  if c.pending and c.sentAt and clock - c.sentAt < REQUEST_TIMEOUT_S then return end
  local moved = c.lat and haversine(c.lat, c.lon, pose.lat, pose.lon) or math.huge
  if c.list and moved < TOWNS_MOVE_M then return end
  if not (a.has and a.has('towns')) then return end
  local lat, lon = pose.lat, pose.lon
  local id = a.towns(lat, lon, { radius = TOWNS_RADIUS, limit = 50 }, function(res)
    if type(res.towns) == 'table' then c.list, c.lat, c.lon = res.towns, lat, lon end
    c.pending = false
  end)
  if id then c.pending, c.sentAt = true, clock end
end

local function refreshFuel(a, pose)
  local c = fuelCache
  if (c.pendingNear or c.pendingFar) and c.sentAt and clock - c.sentAt < REQUEST_TIMEOUT_S then return end
  local moved = c.lat and haversine(c.lat, c.lon, pose.lat, pose.lon) or math.huge
  if c.t and moved < FUEL_MOVE_M and clock - c.t < FUEL_MAX_AGE_S then return end
  if not (a.has and a.has('places')) then return end
  local cats = { 'group:fuel' }
  c.lat, c.lon, c.t, c.sentAt = pose.lat, pose.lon, clock, clock
  -- Each list is kept until its next answer; distances are worked out from the car each time
  local idNear = a.places(pose.lat, pose.lon, { radius = FUEL_NEAR_M, categories = cats, limit = 20 }, function(res)
    if type(res.places) == 'table' and (#res.places > 0 or not res.pending) then c.near = res.places end
    c.pendingNear = res.pending == true
  end)
  c.pendingNear = idNear ~= nil
  if a.has('cachedPlaces') then
    local idFar = a.places(pose.lat, pose.lon, { radius = FUEL_FAR_M, categories = cats, limit = FUEL_FAR_LIMIT,
      cachedOnly = true }, function(res)
        if type(res.places) == 'table' then c.far, c.farTruncated = res.places, res.truncated == true end
        c.pendingFar = false
      end)
    c.pendingFar = idFar ~= nil
  end
end

-- The highest ground around: asked for in rings, polled until every height is there
local function refreshHills(a, pose)
  local c = hillsCache
  if not (a.has and a.has('groundHeight')) then return end
  if c.polledAt and clock - c.polledAt < HILL_POLL_S then return end
  c.polledAt = clock
  if c.job and haversine(c.job.lat, c.job.lon, pose.lat, pose.lon) > HILL_MOVE_M then c.job = nil end
  if not c.job then
    local moved = c.lat and haversine(c.lat, c.lon, pose.lat, pose.lon) or math.huge
    if moved < HILL_MOVE_M and (c.complete or clock - c.t < HILL_RETRY_S) then return end
    c.job = { lat = pose.lat, lon = pose.lon, t = clock }
  end
  local job = c.job
  -- From the latitude and longitude each time: the game's origin can move meanwhile
  local x, y = a.toGame(job.lat, job.lon)
  if not x then return end
  local here = a.groundHeight(x, y)
  local top, complete = nil, here ~= nil
  for _, r in ipairs(HILL_RINGS_M) do
    for i = 1, HILL_DIRECTIONS do
      local deg = math.rad(i * 360 / HILL_DIRECTIONS)
      local px, py = x + r * math.sin(deg), y + r * math.cos(deg)
      local z = a.groundHeight(px, py)
      if not z then complete = false
      elseif here and (not top or z - here > top.rise) then top = { x = px, y = py, rise = z - here } end
    end
  end
  if not complete and clock - job.t < HILL_WAIT_S then return end
  if top then top.lat, top.lon = a.toGeo(top.x, top.y) end
  c.top, c.complete, c.lat, c.lon, c.t, c.job = top, complete, job.lat, job.lon, clock, nil
end

-- The text -------------------------------------------------------------------

local NOT_READY = "I can't see anything yet: the area is still loading. I don't know the street, " ..
  "the town or what is nearby. Ask again in a few seconds."
local NO_POSITION = 'Where the car is is not known yet. Ask again in a few seconds.'

local function header(a, pose, facing, veh)
  local place = a.place and a.place() or {}
  local limit = a.speedLimit and a.speedLimit()
  local unit = limit and limit.unit or 'kmh'
  local where
  if place.street and place.place then where = ' on ' .. place.street .. ' in ' .. place.place
  elseif place.street then where = ' on ' .. place.street
  elseif place.place then where = ' in ' .. place.place
  else where = '' end
  if where ~= '' and place.country then where = where .. ', ' .. place.country end

  local lines = {}
  -- Along the ground only: a car dropping onto the world after a teleport is not driving
  local ground = pose.ve and pose.vn and math.sqrt(pose.ve ^ 2 + pose.vn ^ 2) or pose.speed
  local speed = plausibleSpeed(ground)
  local driving = not pose.camera and veh ~= nil
  if not driving then
    lines[#lines + 1] = 'You are not in a car right now.'
    if where ~= '' then lines[#lines + 1] = 'You are' .. where .. '.' end
  elseif not speed then
    lines[#lines + 1] = 'You are' .. (where ~= '' and where .. ',' or '') .. ' facing ' ..
      compass(pose.heading or facing or 0) .. '.'
  elseif speed < 1 then
    lines[#lines + 1] = 'You are standing still' .. where .. ', facing ' .. compass(pose.heading or facing or 0) .. '.'
  else
    lines[#lines + 1] = 'You are driving ' .. compass(pose.heading or facing or 0) .. where .. (where ~= '' and ',' or '')
      .. ' at about ' .. speedText(speed, unit) .. '.'
  end
  if where == '' then lines[#lines + 1] = 'The street and the town are not known yet.'
  elseif not place.street then lines[#lines + 1] = 'The street name is not known.'
  elseif not place.place then lines[#lines + 1] = 'The town is not known.' end

  if driving and limit and limit.ms then
    local over = speed and speed > limit.ms + 1.5 and ' You are going faster than that.' or ''
    lines[#lines + 1] = 'The speed limit is ' .. speedText(limit.ms, unit) .. '.' .. over
  elseif driving then
    lines[#lines + 1] = 'The speed limit is not known.'
  end

  local sky = weatherText(a)
  local day = daylight()
  lines[#lines + 1] = day and (sky .. ' ' .. day) or sky
  return table.concat(lines, ' ')
end

local function placeItems(a, pose, facing, range)
  local items = {}
  for _, p in ipairs(placesCache.list or {}) do
    local lat, lon = tonumber(p.lat), tonumber(p.lon)
    if lat and lon then
      local d = haversine(pose.lat, pose.lon, lat, lon)
      if d <= range then
        local x, y = a.toGame(lat, lon)
        local deg = x and bearing(x - pose.x, y - pose.y) or nil
        local what = categoryWords(p.category or 'place')
        local text = article(what)
        if type(p.name) == 'string' and p.name ~= '' then text = text .. ' called "' .. p.name .. '"' end
        if p.open == 'closed' then text = text .. ' (closed)' end
        if p.open ~= 'permanently_closed' then items[#items + 1] = { d = d, deg = deg, text = text, place = true } end
      end
    end
  end
  return items
end

local function vehicleItems(pose, facing, player, range)
  local items = {}
  local px, py, pz = pose.x, pose.y, pose.z or 0
  local pv = player and player:getVelocity() or nil
  if pv and not plausibleSpeed(math.sqrt(pv.x ^ 2 + pv.y ^ 2 + pv.z ^ 2)) then pv = nil end
  eachVehicle(function(v)
    if not v or v == player then return end
    local p = v:getPosition()
    local dx, dy = p.x - px, p.y - py
    local d = math.sqrt(dx * dx + dy * dy + (p.z - pz) ^ 2)
    if d > range then return end
    local kind = vehicleKind(v)
    if kind == 'trailer' or kind == 'object' then return end
    local vel = v:getVelocity()
    local own = math.sqrt(vel.x ^ 2 + vel.y ^ 2)
    local motion
    if own < 1 then
      motion = 'standing still'
    else
      local rvx, rvy = vel.x - (pv and pv.x or 0), vel.y - (pv and pv.y or 0)
      local closing = -(dx * rvx + dy * rvy) / math.max(d, 1)
      if closing > 2 then motion = 'getting closer'
      elseif closing < -2 then motion = 'moving away'
      else motion = 'keeping its distance' end
    end
    items[#items + 1] = { d = d, deg = bearing(dx, dy), text = article(kind) .. ', ' .. motion }
  end)
  return items
end

-- The buildings in one line: how many, on which sides, and the closest
local function buildingLines(a, pose, facing, range)
  local list = a.loadedBuildings and a.loadedBuildings(pose.x, pose.y, range, 2000)
  if not list then return {}, false end
  if #list == 0 then return {}, true end
  local present, n, nearest, nearSide, tall = {}, 0, math.huge, nil, 0
  for _, b in ipairs(list) do
    local s = side(bearing(b.x - pose.x, b.y - pose.y), facing)
    present[s], n = true, n + 1
    if (b.dist or 0) < nearest then nearest, nearSide = b.dist or 0, s end
    tall = math.max(tall, b.height or 0)
  end
  local sides = {}
  for _, s in ipairs({ 'ahead', 'on your left', 'on your right', 'behind you' }) do
    if present[s] then sides[#sides + 1] = s end
  end
  local where
  if present['around you'] or #sides == 4 then where = 'all around you'
  elseif #sides == 1 then where = sides[1]
  else where = table.concat(sides, ', ', 1, #sides - 1) .. ' and ' .. sides[#sides] end
  local tallText = tall >= 25 and (', ' .. (n == 1 and '' or 'one of them ') .. 'about ' ..
    math.floor(tall / 5 + 0.5) * 5 .. ' m tall') or ''
  if n == 1 then
    local near = nearest < HERE_M and 'right next to you' or distance(nearest) .. ' away'
    return { '- A building ' .. where .. ', ' .. near .. tallText .. '.' }, true
  end
  local what = n <= 4 and 'A few buildings' or n <= 15 and 'Several buildings' or 'Many buildings'
  local near = nearest < HERE_M and 'right next to you' or (distance(nearest) .. ' away' ..
    ((#sides > 1 and nearSide and nearSide ~= 'around you') and (' ' .. nearSide) or ''))
  return { '- ' .. what .. ' ' .. where .. ', the closest ' .. near .. tallText .. '.' }, true
end

-- BeamNG.Earth's water around the car, which its API does not have: read from its own module, so an update may take
-- it away. Rivers are centre lines ({x, y, z, width}), lakes and the sea shorelines ({x, y, z}); nil when not known.
local function waterShapes()
  local sea = package.loaded['beamngEarth/sea']
  local earthCore = rawget(_G, 'beamngEarth_core')
  if type(sea) ~= 'table' or not (sea.rivers and sea.shores and earthCore and earthCore._state) then return nil end
  local rivers, anchorId = sea.rivers()
  -- Another origin's coordinates (just teleported) say nothing about here
  if not rivers or anchorId ~= earthCore._state().anchorId then return nil end
  return { rivers, (sea.shores()) }
end

-- (Rivers over about 120 m wide have a shoreline of the lakes' kind)
local WATER = { river = 'a river', stream = 'a stream', canal = 'a canal', lake = 'a lake or a wide river',
  sea = 'the sea' }

-- The nearest water of each kind
local function waterItems(pose, range)
  local nearest = {}
  for _, shapes in ipairs(waterShapes() or {}) do
    for _, shape in pairs(shapes) do
      for i = 1, WATER[shape.kind] and #shape.nodes - 1 or 0 do
        local p, q = shape.nodes[i], shape.nodes[i + 1]
        local px, py, sx, sy = p[1] - pose.x, p[2] - pose.y, q[1] - p[1], q[2] - p[2]
        local len2 = sx * sx + sy * sy
        local t = len2 > 0 and math.max(0, math.min(1, -(px * sx + py * sy) / len2)) or 0
        local dx, dy = px + t * sx, py + t * sy
        -- To the bank, not the middle
        local width = (p[4] or 0) + t * ((q[4] or 0) - (p[4] or 0))
        local d = math.max(0, math.sqrt(dx * dx + dy * dy) - width / 2)
        local best = nearest[shape.kind]
        if d <= range and (not best or d < best.d) then
          nearest[shape.kind] = { d = d, deg = bearing(dx, dy), text = WATER[shape.kind] }
        end
      end
    end
  end
  local items = {}
  for _, it in pairs(nearest) do items[#items + 1] = it end
  table.sort(items, function(x, y) return x.d < y.d end)
  return items
end

local function hillLine(a, pose, facing)
  local c = hillsCache
  if not c.lat or haversine(c.lat, c.lon, pose.lat, pose.lon) > 2 * HILL_MOVE_M then return nil end
  local reach = distance(HILL_RINGS_M[#HILL_RINGS_M])
  local top = c.top
  if not top or top.rise < HILL_MIN_M then
    return c.complete and ('No hills rise much above here within ' .. reach .. '.') or nil
  end
  local x, y = a.toGame(top.lat, top.lon)
  if not x then return nil end
  return 'There are ' .. (top.rise >= MOUNTAIN_MIN_M and 'mountains ' or 'hills ') ..
    direction(bearing(x - pose.x, y - pose.y), facing) .. ', about ' ..
    distance(haversine(pose.lat, pose.lon, top.lat, top.lon)) .. ' away, rising about ' ..
    math.floor(top.rise / 50 + 0.5) * 50 .. ' m above here.'
end

local function townLine(a, pose, facing, here)
  local best
  for _, t in ipairs(townsCache.list or {}) do
    if t.class ~= '' and t.name and t.name ~= here then
      local d = haversine(pose.lat, pose.lon, t.lat, t.lon)
      if d > 500 and (not best or d < best.d) then best = { d = d, t = t } end
    end
  end
  if not best then return nil end
  local x, y = a.toGame(best.t.lat, best.t.lon)
  local where = x and (', ' .. direction(bearing(x - pose.x, y - pose.y), facing)) or ''
  return 'The nearest other town is ' .. best.t.name .. ', about ' .. distance(best.d) .. ' away' .. where .. '.'
end

-- The API, or nil and the sentence to answer with instead
local function earth()
  local a = api()
  -- (BeamNG.Earth missing, or its level not loaded: nothing the listener should spell out)
  if not a or not a.inWorld() then return nil, "I can't see anything right now." end
  return a
end

-- The API and the player, or nil and the sentence to answer with instead. Not api.ready(): that waits for the
-- ground's collision too, which can take minutes after a teleport while the street, the town and the buildings are
-- already there. needPlace: the street or the town must be known (what /look is about).
local function context(needPlace)
  local a, why = earth()
  if not a then return nil, why end
  local pose = a.pose()
  if not pose then return nil, needPlace and NOT_READY or NO_POSITION end
  if needPlace and not (a.place and a.place()) then return nil, NOT_READY end
  local facing, veh = playerFacing(pose)
  return { a = a, pose = pose, facing = facing, veh = veh }
end

local function cap(text) return text:sub(1, 1):upper() .. text:sub(2) end

function M.look(range)
  local ctx, why = context(true)
  if not ctx then return why end
  local a, pose, facing, veh = ctx.a, ctx.pose, ctx.facing, ctx.veh
  range = math.max(RANGE_MIN, math.min(tonumber(range) or RANGE_DEFAULT, RANGE_MAX))

  local out = { header(a, pose, facing, veh), '' }

  local items = placeItems(a, pose, facing, range)
  for _, v in ipairs(vehicleItems(pose, facing, veh, range)) do items[#items + 1] = v end
  table.sort(items, function(x, y) return x.d < y.d end)

  local buildings, buildingsKnown = buildingLines(a, pose, facing, range)
  local okWater, water = pcall(waterItems, pose, range)
  if not okWater then water = {} end
  local empty = #items == 0 and #buildings == 0 and #water == 0
  -- While the world loads (not api.ready()) no buildings may only mean none loaded yet
  if #buildings == 0 and not a.ready() then buildingsKnown = false end
  -- Places asked for round somewhere the car has since left (a teleport, before the next answer) don't count
  local c = placesCache
  local placesKnown = c.list and not c.pending and c.lat and
    haversine(c.lat, c.lon, pose.lat, pose.lon) <= 2 * PLACES_MOVE_M
  if empty and placesKnown and buildingsKnown then
    out[#out + 1] = 'There is nothing within ' .. distance(range) .. '.'
  elseif empty then
    out[#out + 1] = 'Nothing is known within ' .. distance(range) .. ' yet.'
  else
    out[#out + 1] = 'Nearby, within ' .. distance(range) .. ':'
  end
  for i = 1, math.min(#items, MAX_ITEMS) do
    local it = items[i]
    out[#out + 1] = '- ' .. whereLine(it.deg, facing, it.d) .. ': ' .. it.text .. '.'
  end
  for _, l in ipairs(buildings) do out[#out + 1] = l end
  for _, it in ipairs(water) do out[#out + 1] = '- ' .. whereLine(it.deg, facing, it.d) .. ': ' .. it.text .. '.' end

  if empty and placesKnown and buildingsKnown then
    -- (said once, above)
  else
    local named = false
    for _, it in ipairs(items) do named = named or it.place == true end
    if not named then
      out[#out + 1] = placesKnown and ('There are no shops or other named places within ' .. distance(range) .. '.')
        or 'Shops and other named places are not known yet.'
    end
  end
  if not buildingsKnown then out[#out + 1] = 'The buildings nearby are not known yet.' end

  local place = a.place and a.place() or {}
  local town = townLine(a, pose, facing, place.place)
  local hills = hillLine(a, pose, facing)
  if town or hills then out[#out + 1] = '' end
  if town then out[#out + 1] = town end
  if hills then out[#out + 1] = hills end
  return table.concat(out, '\n')
end

-- Fuel -------------------------------------------------------------------------

-- minM skips stations closer than that, e.g. to plan a stop further on; nil skips none
function M.fuel(minM)
  local ctx, why = context()
  if not ctx then return why end
  local a, pose, facing = ctx.a, ctx.pose, ctx.facing
  local c = fuelCache

  -- The near search and the wide one overlap: one entry per place
  local seen, stations = {}, {}
  for _, list in ipairs({ c.near or {}, c.far or {} }) do
    for _, p in ipairs(list) do
      local lat, lon = tonumber(p.lat), tonumber(p.lon)
      local key = p.id or (tostring(p.name) .. string.format('%.5f,%.5f', lat or 0, lon or 0))
      local d = lat and lon and haversine(pose.lat, pose.lon, lat, lon)
      if d and d <= FUEL_FAR_M and d >= (minM or 0) and not seen[key] and p.open ~= 'permanently_closed' then
        seen[key] = true
        local x, y = a.toGame(lat, lon)
        stations[#stations + 1] = { d = d, deg = x and bearing(x - pose.x, y - pose.y) or nil, p = p }
      end
    end
  end
  table.sort(stations, function(x, y) return x.d < y.d end)

  -- Past the near search's radius only the wide search counts
  local nearMatters = not minM or minM < FUEL_NEAR_M
  if #stations == 0 then
    if nearMatters and (not (c.near or c.far) or c.pendingNear) or not nearMatters and (not c.far or c.pendingFar) then
      return 'The fuel stations nearby are not known yet. Ask again in a few seconds.'
    end
    if not minM then return 'No fuel stations are known within ' .. distance(FUEL_FAR_M) .. '.' end
    if c.farTruncated then
      return 'There are too many fuel stations nearby to see ones ' .. distance(minM) ..
        ' or more away. Try a shorter distance.'
    end
    return 'No fuel stations are known between ' .. distance(minM) .. ' and ' .. distance(FUEL_FAR_M) .. ' away.'
  end

  local out = { 'The nearest fuel stations' .. (minM and (' at least ' .. distance(minM) .. ' away') or '') ..
    ', by straight-line distance:' }
  for i = 1, math.min(#stations, FUEL_LIST) do
    local st = stations[i]
    local what = article(categoryWords(st.p.category or 'fuel station'))
    if type(st.p.name) == 'string' and st.p.name ~= '' then what = what .. ' called "' .. st.p.name .. '"' end
    if st.p.open == 'closed' then what = what .. ' (closed)' end
    out[#out + 1] = '- ' .. whereLine(st.deg, facing, st.d) .. ': ' .. what .. '.'
  end
  if c.pendingNear and nearMatters then out[#out + 1] = 'Still searching nearby, so a closer one may turn up.' end
  return table.concat(out, '\n')
end

-- GPS --------------------------------------------------------------------------

local function duration(s)
  local m = math.max(1, math.floor(s / 60 + 0.5))
  if m < 60 then return m == 1 and '1 minute' or m .. ' minutes' end
  local h, rest = math.floor(m / 60), m % 60
  local hours = h == 1 and '1 hour' or h .. ' hours'
  if rest == 0 then return hours end
  return hours .. ' ' .. (rest == 1 and '1 minute' or rest .. ' minutes')
end

local function ordinal(n)
  local last2, last = n % 100, n % 10
  if last2 >= 11 and last2 <= 13 then return n .. 'th' end
  return n .. (last == 1 and 'st' or last == 2 and 'nd' or last == 3 and 'rd' or 'th')
end

local function sideOf(modifier)
  if type(modifier) ~= 'string' then return nil end
  if modifier:find('left') then return 'left' end
  if modifier:find('right') then return 'right' end
end

-- Steps that need no action from the driver: the start, the road changing name, and
-- carrying straight on
local function isPassive(st)
  local t, m = st.type, st.modifier
  if t == 'depart' or t == 'new name' or t == 'notification' then return true end
  return (t == 'continue' or t == 'use lane') and (m == nil or m == 'straight')
end

-- Leaving the roundabout that `before` already said which exit of
local function leavesRoundabout(st, before)
  local enters = before.type == 'roundabout' or before.type == 'rotary' or before.type == 'roundabout turn'
  return enters and (st.type == 'exit roundabout' or st.type == 'exit rotary')
end

-- One OSRM maneuver in words, e.g. "turn right onto Rue Victor Hugo"
local function maneuver(st, lastLeg, destName, nextStop)
  local t, m = st.type or 'turn', st.modifier
  local road = type(st.name) == 'string' and st.name ~= '' and st.name or (type(st.ref) == 'string' and st.ref ~= ''
    and st.ref) or nil
  local onto = road and (' onto ' .. road) or ''
  local side = sideOf(m)
  if t == 'arrive' then
    if st.leg and lastLeg and st.leg < lastLeg then
      return 'you reach your next stop' .. (nextStop and (', ' .. nextStop) or '')
    end
    return 'you arrive at ' .. destName
  elseif t == 'roundabout' or t == 'rotary' or t == 'roundabout turn' then
    if tonumber(st.exit) then return 'at the roundabout, take the ' .. ordinal(tonumber(st.exit)) .. ' exit' .. onto end
    return 'go through the roundabout' .. onto
  elseif t == 'exit roundabout' or t == 'exit rotary' then
    return 'leave the roundabout' .. onto
  elseif t == 'merge' then
    return 'merge' .. (side and (' to the ' .. side) or '') .. onto
  elseif t == 'on ramp' then
    return 'take the ramp' .. (side and (' on the ' .. side) or '') .. onto
  elseif t == 'off ramp' then
    return 'take the exit' .. (side and (' on the ' .. side) or '') .. onto
  elseif t == 'fork' then
    return 'keep ' .. (side or 'straight') .. ' at the fork' .. onto
  elseif t == 'end of road' then
    return 'at the end of the road, turn ' .. (side or 'as the road goes') .. onto
  end
  if m == 'uturn' then return 'make a U-turn' .. onto end
  if m == nil or m == 'straight' then return 'continue straight' .. onto end
  if m:find('slight') and side then return 'bear ' .. side .. onto end
  if m:find('sharp') and side then return 'turn sharp ' .. side .. onto end
  return 'turn ' .. (side or m) .. onto
end

-- Needs no loaded world: the GPS keeps its destination and route across loading
function M.gps()
  local a, why = earth()
  if not a then return why end
  local g = a.gps and a.gps()
  if not g then return 'No GPS destination is set.' end

  local destName = type(g.name) == 'string' and g.name ~= '' and g.name or 'your destination'
  local stops = g.waypoints or {}
  local nextStop = stops[1] and type(stops[1].name) == 'string' and stops[1].name ~= '' and stops[1].name or nil
  local out = {}

  -- With the maps' queue, remaining and the route go to the next stop, not the last one
  local target = g.queue and stops[1] and (nextStop or 'your next stop') or destName
  if g.remaining then
    local line = 'You are heading to ' .. target .. ', ' .. distance(g.remaining) .. ' away by road'
    if g.eta then line = line .. ', about ' .. duration(g.eta) end
    out[#out + 1] = line .. '.'
  elseif g.planning then
    out[#out + 1] = 'The GPS is still planning the route to ' .. target .. '.'
  else
    out[#out + 1] = 'You are heading to ' .. target .. '. The distance is not known yet.'
  end
  if g.queue and #stops > 1 then
    out[#out + 1] = 'After that, ' .. (#stops - 1) .. ' more stop' .. (#stops > 2 and 's' or '') .. ', the last is ' ..
      destName .. '.'
  elseif not g.queue and #stops > 0 then
    out[#out + 1] = 'On the way there ' .. (#stops == 1 and 'is 1 stop' or 'are ' .. #stops .. ' stops') ..
      (nextStop and (', the next is ' .. nextStop) or '') .. '.'
  end
  local off = tonumber(g.off) or 0
  if off > OFF_ROUTE_M then
    -- The GPS plans again only past its own, wider limit: until then its next turn may be one already missed
    out[#out + 1] = 'You are about ' .. distance(off) .. ' off the route, so there are no turn directions until ' ..
      'you get back on it or the GPS plans a new route.'
    return table.concat(out, ' ')
  end

  local r = a.gpsRoute and a.gpsRoute()
  if not (r and type(r.steps) == 'table' and #r.steps > 0 and g.remaining and r.dist) then
    if not g.planning then out[#out + 1] = 'The next turn is not known.' end
    return table.concat(out, ' ')
  end

  -- Steps carry their distance from the route's start; the car is remaining short of its end, where the GPS's
  -- remaining also counts the way back to the route
  local done = math.max(0, r.dist - (g.remaining - off))
  local lastLeg = 0
  for _, st in ipairs(r.steps) do lastLeg = math.max(lastLeg, tonumber(st.leg) or 0) end
  local nextSt, afterSt
  for _, st in ipairs(r.steps) do
    if not isPassive(st) and tonumber(st.offset) and st.offset > done + 5 then
      if not nextSt then nextSt = st
      elseif not leavesRoundabout(st, nextSt) then afterSt = st break end
    end
  end
  if not nextSt then
    out[#out + 1] = 'The next turn is not known.'
    return table.concat(out, ' ')
  end
  local toNext, gap = nextSt.offset - done, afterSt and afterSt.offset - nextSt.offset
  out[#out + 1] = (toNext < HERE_M and 'Now, ' or 'In ' .. distance(toNext) .. ', ') ..
    maneuver(nextSt, lastLeg, destName, nextStop) .. '.'
  if afterSt then
    out[#out + 1] = (gap < HERE_M and 'Right after that, ' or 'Then, ' .. distance(gap) .. ' later, ') ..
      maneuver(afterSt, lastLeg, destName, nextStop) .. '.'
  end
  return table.concat(out, ' ')
end

-- HTTP -----------------------------------------------------------------------

-- The endpoints under ROUTE: name -> function(arg) returning the text, arg the next
-- path segment (nil without one), or nil and why the request is wrong
local ENDPOINTS = {
  look = function(arg)
    if arg == nil then return M.look(RANGE_DEFAULT) end
    local range = tonumber(arg:match('^%d+$'))
    if not range then return nil, 'the range is a number of metres, as in /describe/look/800' end
    return M.look(range)
  end,
  fuel = function(arg)
    if arg == nil then return M.fuel() end
    local km = tonumber(arg:match('^%d+$'))
    if not km then return nil, 'the distance is a number of kilometres, as in /describe/fuel/5' end
    if km == 0 then return M.fuel() end
    return M.fuel(math.min(FUEL_FAR_M / 1000 - 1, km) * 1000)
  end,
  gps = function(arg)
    if arg ~= nil then return nil, 'gps takes nothing after it, as in /describe/gps' end
    return M.gps()
  end,
}

local USAGE = 'Use ' .. ROUTE .. '/look for what is around the car within ' .. RANGE_DEFAULT ..
  ' m, ' .. ROUTE .. '/look/<metres> for ' .. RANGE_MIN .. ' to ' .. RANGE_MAX .. ' m, ' .. ROUTE ..
  '/fuel for the nearest fuel stations, ' .. ROUTE .. '/fuel/<km> for those at least that many kilometres away (up to ' ..
  FUEL_FAR_M / 1000 - 1 .. '), or ' .. ROUTE .. '/gps for the GPS destination and the next turn.'

-- The engine matches the route as a prefix and hands Lua only the path, without the
-- query string, so arguments go in the path: ROUTE/<endpoint>[/<arg>]
local function route(path)
  if type(path) ~= 'string' then return nil, 404, 'Not found. ' .. USAGE end
  local rest = path:sub(#ROUTE + 1):gsub('/+$', '')
  if path:sub(1, #ROUTE) ~= ROUTE or (rest ~= '' and rest:sub(1, 1) ~= '/') then
    return nil, 404, 'Not found. ' .. USAGE
  end
  if rest == '' then return USAGE end
  local name, arg = rest:match('^/([^/]+)/?(.*)$')
  local fn = name and ENDPOINTS[name]
  if not fn or arg:find('/') then return nil, 404, 'Not found. ' .. USAGE end
  local text, err = fn(arg ~= '' and arg or nil)
  if not text then return nil, 400, 'Bad request: ' .. tostring(err) .. '.' end
  return text
end

local function startServer()
  watchdog = 0
  if server then return end
  server = BNGWebWSServer.getOrCreate(HOST, PORT, '', '', '', false, false)
  if not server then
    log('E', 'gameDescribe', 'failed to create the HTTP server on port ' .. PORT)
    return
  end
  server:enableHttpHandler(ROUTE)
  log('I', 'gameDescribe', 'listening on http://' .. HOST .. ':' .. PORT .. ROUTE)
end

local function stopServer()
  if server then BNGWebWSServer.destroy(server); server = nil end
end

function M.onUpdate(dtReal)
  clock = clock + (dtReal or 0)

  -- Recreate the listener if it stopped, as the game's MCP server does
  watchdog = watchdog + (dtReal or 0)
  if watchdog >= 5 then
    watchdog = 0
    if not (server and server:isListening()) then
      stopServer()
      startServer()
    end
  end

  local a = api()
  if a and a.inWorld() then
    local pose = a.pose()
    if pose then
      pcall(refreshPlaces, a, pose)
      pcall(refreshTowns, a, pose)
      pcall(refreshFuel, a, pose)
      pcall(refreshHills, a, pose)
    end
  end

  if not server then return end
  for _, req in ipairs(server:getHttpRequests()) do
    local status, text = 200, nil
    if req.method ~= 'GET' then
      status, text = 405, 'Method not allowed: use GET.'
    else
      local ok, res, errStatus, errText = pcall(route, req.path)
      if not ok then
        log('E', 'gameDescribe', tostring(req.path) .. ' failed: ' .. tostring(res))
        status, text = 500, "I can't see anything right now: something went wrong."
      elseif res then
        text = res
      else
        status, text = errStatus, errText
      end
    end
    server:respondHttp(req.id, status, 'text/plain; charset=utf-8', text .. '\n')
  end
end

function M.onExtensionLoaded() startServer() end
function M.onExtensionUnloaded() stopServer() end

-- Survive a Lua reload (Ctrl+L), which destroys the server with the VM
function M.onSerialize() return { active = server ~= nil } end
function M.onDeserialize(data) if data and data.active then startServer() end end

return M
