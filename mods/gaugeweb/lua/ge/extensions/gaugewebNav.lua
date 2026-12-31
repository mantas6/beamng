-- gauge-web: sends the car's real-world position and the planned GPS route to
-- the gauge-web server over UDP, for its map page. Both come from
-- BeamNG.Earth's modding API (beamngEarth_api); without it, or on another
-- level, nothing is sent. Datagram layout (all integers little-endian):
--
--   0  char[4]  "GWNV"
--   4  uint8    protocol version, 1
--   5  uint8    1 = state, 2 = route chunk
--   6  uint16   0
--
--   state, 10 times a second:     8  JSON text, see stateJson()
--   route chunk:                  8  uint32  route id, as in the state
--                                12  uint16  chunk index, from 0
--                                14  uint16  chunk count
--                                16  uint32  size of the whole route text
--                                20  a piece of the route text, see routeJson()

-- ==== destination (gauge-web/scripts/install-mod.sh rewrites these two lines) ====
local TARGET_HOST = "127.0.0.1"
local TARGET_PORT = 4445
-- ========================================================================

local M = {}

local LOG_TAG = "gaugewebNav"
local INTERVAL_S = 0.1

local HEADER_STATE = "GWNV\1\1\0\0"
local HEADER_CHUNK = "GWNV\1\2\0\0"
local CHUNK_SIZE = 1200
local MAX_CHUNKS = 60000 -- the count must fit 16 bits
local MAX_ID = 0x7fffffff
-- Chunks per tick until a new route was sent once; then one per tick, over
-- and over, for a server that started later or lost a datagram.
local BURST = 8
local MAX_POINTS = 6000

-- Limits of a name in the state: its bytes, and its bytes once escaped (a
-- control character takes six), so that a state always fits 1200 bytes.
local NAME_BYTES = 120
local NAME_ESCAPED_BYTES = 360

-- Seconds until a route that could not be read is asked for again
local ROUTE_RETRY_S = 1
-- Seconds until a host name that did not resolve is tried again. The lookup
-- holds up the game while it runs, so each failure doubles the wait.
local RESOLVE_RETRY_S, RESOLVE_RETRY_MAX_S = 5, 60

local clock = 0 -- real time, so neither pause nor slow motion changes the rate
local due = 0   -- when the next state is sent
local seq = 0

local udp
local address -- TARGET_HOST as an IP address
local resolveAt, resolveWait = 0, RESOLVE_RETRY_S
local logged = {}

-- The route being sent: { id, bytes, chunks (whole datagrams), next, burst }
local route
-- The route version last asked for, and when to ask again if that gave none
local askedVersion, askAgainAt
local lastId

local function logOnce(msg)
  if logged[msg] then return end
  logged[msg] = true
  log("E", LOG_TAG, msg)
end

-- JSON -----------------------------------------------------------------------

-- A number that can be sent, or nil (NaN, infinite, or beyond any real value)
local function finite(x)
  x = tonumber(x)
  if x and x > -1e12 and x < 1e12 then return x end
end

local function num(x, decimals)
  x = finite(x)
  return x and string.format("%." .. (decimals or 1) .. "f", x) or "null"
end

-- Both or neither: half a position is of no use
local function position(lat, lon)
  lat, lon = finite(lat), finite(lon)
  if lat and lon and math.abs(lat) <= 90 and math.abs(lon) <= 180 then return lat, lon end
end

local function bool(x) return x and "true" or "false" end

-- Bytes of the UTF-8 character at i, or nil where there is no valid one
local function charLength(s, i)
  local a, b = s:byte(i, i + 1)
  if a < 0x80 then return 1 end
  if a < 0xC2 or a > 0xF4 or not b then return nil end
  -- (overlong forms, surrogates and anything past U+10FFFF)
  local low = a == 0xE0 and 0xA0 or a == 0xF0 and 0x90 or 0x80
  local high = a == 0xED and 0x9F or a == 0xF4 and 0x8F or 0xBF
  if b < low or b > high then return nil end
  local n = a < 0xE0 and 2 or a < 0xF0 and 3 or 4
  for k = 2, n - 1 do
    local c = s:byte(i + k)
    if not c or c < 0x80 or c > 0xBF then return nil end
  end
  return n
end

local ESCAPES = { ['"'] = '\\"', ["\\"] = "\\\\", ["\n"] = "\\n", ["\r"] = "\\r", ["\t"] = "\\t" }

-- A JSON string, or null for anything else. Invalid UTF-8 is dropped, and
-- with `short` the text is cut to what a name in the state may take.
local function str(s, short)
  if type(s) ~= "string" then return "null" end
  if not (short and #s > NAME_BYTES) and not s:find('[%c"\\\128-\255]') then return '"' .. s .. '"' end
  local out, bytes, escaped = {}, 0, 0
  local i = 1
  while i <= #s do
    local n = charLength(s, i)
    if n then
      local c = s:sub(i, i + n - 1)
      local e = ESCAPES[c] or (c:byte() < 0x20 and string.format("\\u%04x", c:byte())) or c
      bytes, escaped = bytes + n, escaped + #e
      if short and (bytes > NAME_BYTES or escaped > NAME_ESCAPED_BYTES) then break end
      out[#out + 1] = e
    end
    i = i + (n or 1)
  end
  return '"' .. table.concat(out) .. '"'
end

-- BeamNG.Earth ---------------------------------------------------------------

-- What a function of the API returns; nil when it is missing or fails
local function ask(a, name)
  local f = a[name]
  if type(f) ~= "function" then return nil end
  local ok, result = pcall(f)
  if ok then return result end
end

local function askTable(a, name)
  local result = ask(a, name)
  return type(result) == "table" and result or nil
end

-- The API, or nil unless the BeamNG.Earth level is loaded
local function api()
  local a = rawget(_G, "beamngEarth_api")
  if type(a) == "table" and ask(a, "version") == 1 and ask(a, "inWorld") == true then return a end
end

-- Route ----------------------------------------------------------------------

local function pointsJson(points)
  local all = {}
  for _, p in ipairs(points) do
    if type(p) == "table" then
      local lat, lon = position(p[1], p[2])
      if lat then all[#all + 1] = string.format("[%.6f,%.6f]", lat, lon) end
    end
  end
  if #all <= MAX_POINTS then return all end
  -- (BeamNG.Earth keeps to the same limit; were it raised, an even selection)
  local some = {}
  for i = 0, MAX_POINTS - 1 do
    some[i + 1] = all[math.floor(i * (#all - 1) / (MAX_POINTS - 1) + 0.5) + 1]
  end
  return some
end

local function stepJson(s)
  -- (BeamNG.Earth gives { lat =, lon = })
  local at = type(s.location) == "table" and s.location or {}
  local lat, lon = position(at.lat or at[1], at.lon or at[2])
  return '{"type":' .. str(type(s.type) == "string" and s.type or "")
    .. ',"modifier":' .. str(s.modifier)
    .. ',"name":' .. str(type(s.name) == "string" and s.name or "")
    .. ',"ref":' .. str(s.ref)
    .. ',"exit":' .. num(s.exit, 0)
    .. ',"lat":' .. num(lat, 6) .. ',"lon":' .. num(lon, 6)
    .. ',"offset":' .. num(s.offset)
    .. ',"distance":' .. num(s.distance)
    .. ',"leg":' .. num(s.leg, 0) .. '}'
end

-- The route as the server gets it, or nil without a single point
local function routeJson(r)
  local points = type(r.points) == "table" and pointsJson(r.points) or {}
  if #points == 0 then return nil end
  local steps = {}
  for _, s in ipairs(type(r.steps) == "table" and r.steps or {}) do
    if type(s) == "table" then steps[#steps + 1] = stepJson(s) end
  end
  return '{"version":' .. num(r.version, 0) .. ',"dist":' .. num(r.dist) .. ',"dur":' .. num(r.dur)
    .. ',"points":[' .. table.concat(points, ",") .. '],"steps":[' .. table.concat(steps, ",") .. ']}'
end

local function u16(n) return string.char(n % 256, math.floor(n / 256) % 256) end
local function u32(n) return u16(n % 65536) .. u16(math.floor(n / 65536)) end

-- Ids differ from those before a Lua reload, so that a server does not take
-- the new route for one it has. (From the time: math.random gives the same
-- numbers after every start unless it is seeded.)
local function nextId()
  lastId = lastId and lastId + 1 or (os.time() * 1000003 + math.floor(os.clock() * 1000000)) % MAX_ID + 1
  if lastId > MAX_ID then lastId = 1 end
  return lastId
end

local function cutRoute(text)
  local count = math.ceil(#text / CHUNK_SIZE)
  if count > MAX_CHUNKS then
    log("W", LOG_TAG, "route too large to send: " .. #text .. " bytes")
    return nil
  end
  local id = nextId()
  local chunks = {}
  for i = 1, count do
    chunks[i] = HEADER_CHUNK .. u32(id) .. u16(i - 1) .. u16(count) .. u32(#text)
      .. text:sub((i - 1) * CHUNK_SIZE + 1, i * CHUNK_SIZE)
  end
  return { id = id, bytes = #text, chunks = chunks, next = 1, burst = true }
end

local function dropRoute() route, askedVersion = nil, nil end

-- Keep `route` that of the GPS. A route can have thousands of points, so it
-- is read and written out only when its version changes.
local function followRoute(a, gps)
  -- (0 while the first route to a destination is being planned)
  local version = gps and finite(gps.routeVersion)
  if not version or version == 0 then return dropRoute() end
  if version == askedVersion and (route or clock < askAgainAt) then return end
  route, askedVersion, askAgainAt = nil, version, clock + ROUTE_RETRY_S
  local r = askTable(a, "gpsRoute")
  local text = r and routeJson(r)
  if not text then return end
  route = cutRoute(text)
  if not route then askAgainAt = math.huge end
end

-- State ----------------------------------------------------------------------

local function gpsJson(gps)
  if not gps then return "null" end
  local lat, lon = position(gps.lat, gps.lon)
  local stops = type(gps.waypoints) == "table" and gps.waypoints or {}
  local nextStop = type(stops[1]) == "table" and stops[1].name or nil
  return '{"name":' .. str(gps.name, true)
    .. ',"lat":' .. num(lat, 6) .. ',"lon":' .. num(lon, 6)
    .. ',"remaining":' .. num(gps.remaining) .. ',"eta":' .. num(gps.eta) .. ',"off":' .. num(gps.off)
    .. ',"planning":' .. bool(gps.planning == true) .. ',"queue":' .. bool(gps.queue == true)
    .. ',"stops":' .. #stops .. ',"nextStop":' .. str(nextStop, true) .. '}'
end

local function stateJson(pose, gps)
  local camera = pose ~= nil and pose.camera == true
  local lat, lon, heading
  local speed = 0
  -- (camera: the free camera with no car, or the 3D map's target; no pose
  -- while the world is loading)
  if pose and not camera then
    lat, lon = position(pose.lat, pose.lon)
    heading = finite(pose.heading)
    -- (rounded first: 359.97 is 0.0, not 360.0)
    heading = heading and math.floor(heading * 10 + 0.5) / 10 % 360
    speed = finite(pose.speed or 0)
    speed = speed and math.max(0, speed)
  end
  return '{"seq":' .. seq
    .. ',"lat":' .. num(lat, 6) .. ',"lon":' .. num(lon, 6)
    .. ',"heading":' .. num(heading) .. ',"speed":' .. num(speed)
    .. ',"camera":' .. bool(camera)
    .. ',"gps":' .. gpsJson(gps)
    .. ',"route":' .. (route and string.format('{"id":%d,"bytes":%d,"chunks":%d}', route.id, route.bytes, #route.chunks)
      or "null") .. '}'
end

-- Sending --------------------------------------------------------------------

local function closeSocket()
  if udp then pcall(udp.close, udp) end
  udp = nil
end

-- sendto takes an IP address only. True once there is one.
local function resolve(socket)
  if address then return true end
  if TARGET_HOST:match("^%d+%.%d+%.%d+%.%d+$") or TARGET_HOST:find(":", 1, true) then
    address = TARGET_HOST
    return true
  end
  if clock < resolveAt then return false end
  local ok, ip = pcall(function() return (socket.dns.toip(TARGET_HOST)) end)
  if ok and type(ip) == "string" then
    address = ip
    return true
  end
  resolveAt, resolveWait = clock + resolveWait, math.min(resolveWait * 2, RESOLVE_RETRY_MAX_S)
  logOnce("cannot find the address of " .. TARGET_HOST .. ", will keep trying")
  return false
end

-- Whether there is a socket and an address to send with; gets them if not
local function canSend()
  if udp and address then return true end
  local socket = rawget(_G, "socket")
  if not socket then
    local ok, lib = pcall(require, "socket")
    socket = ok and lib or nil
  end
  if type(socket) ~= "table" then
    logOnce("cannot send: no LuaSocket")
    return false
  end
  if not resolve(socket) then return false end
  local ok, s, err = pcall(socket.udp)
  if not (ok and s) then
    logOnce("cannot open a UDP socket: " .. tostring(ok and err or s))
    return false
  end
  udp = s
  udp:settimeout(0)
  return true
end

local function send(datagram)
  local ok, err = udp:sendto(datagram, address, TARGET_PORT)
  if not ok then logOnce("cannot send to " .. address .. ":" .. TARGET_PORT .. ": " .. tostring(err)) end
end

local function sendChunks()
  local chunks = route.chunks
  for _ = 1, route.burst and BURST or 1 do
    send(chunks[route.next])
    route.next = route.next + 1
    if route.next > #chunks then
      route.next, route.burst = 1, false
      return
    end
  end
end

-- Hooks ----------------------------------------------------------------------

function M.onUpdate(dtReal)
  clock = clock + (finite(dtReal) or 0)
  if clock < due then return end
  local a = api()
  -- Between the two frames of an origin change the car's position is not
  -- right: send in the next frame that is.
  if a and ask(a, "rebasing") == true then return end
  -- (no catching up after a long frame)
  due = due + INTERVAL_S
  if due <= clock then due = clock + INTERVAL_S end

  if not a then return dropRoute() end
  if not canSend() then return end
  local gps = askTable(a, "gps")
  followRoute(a, gps)
  seq = seq + 1
  send(HEADER_STATE .. stateJson(askTable(a, "pose"), gps))
  if route then sendChunks() end
end

M.onExtensionUnloaded = closeSocket

return M
