-- Logs the car's real-world position once a minute, one CSV file per month (UTC) in the user folder:
--
--   gpslog/2026-01.csv
--     time,lat,lon
--     2026-01-31T12:34:56Z,12.34567,-1.23456
--
-- The position comes from BeamNG.Earth's modding API (beamngEarth_api). Where it gives none for a car (another
-- level, the world still loading, its 3D map open, no vehicle) nothing is written, and the next entry follows as
-- soon as there is one again.

local M = {}

local DIR = 'gpslog'
local HEADER = 'time,lat,lon\n'
local INTERVAL_S = 60

local checked -- os.time() of the last look at the position: once a second is enough
local logged  -- os.time() of the last entry

-- The car's latitude and longitude, or nil
local function position()
  local a = rawget(_G, 'beamngEarth_api')
  if not (a and a.version and a.version() == 1 and a.inWorld()) then return end
  local pose = a.pose()
  -- (camera: the free camera with no car, or the 3D map's target)
  if not pose or pose.camera then return end
  local lat, lon = tonumber(pose.lat), tonumber(pose.lon)
  -- (also false for NaN)
  if lat and lon and math.abs(lat) <= 90 and math.abs(lon) <= 180 then return lat, lon end
end

-- What a file needs before its next line: the header if it is new, a line end if the game closed in the middle of
-- a write. Reads one byte, however large the file is.
local function lead(path)
  local f = io.open(path, 'r')
  if not f then return HEADER end
  local size = f:seek('end')
  local last
  if size > 0 then
    f:seek('set', size - 1)
    last = f:read(1)
  end
  f:close()
  if size == 0 then return HEADER end
  return last == '\n' and '' or '\n'
end

local function append(now, lat, lon)
  local time = os.date('!%Y-%m-%dT%H:%M:%SZ', now)
  local path = DIR .. '/' .. time:sub(1, 7) .. '.csv'
  if not FS:directoryExists(DIR) then FS:directoryCreate(DIR, true) end
  local text = lead(path) .. string.format('%s,%.5f,%.5f\n', time, lat, lon)
  local f, err = io.open(path, 'a')
  if not f then
    log('E', 'gpsLog', 'cannot write ' .. path .. ': ' .. tostring(err))
    return
  end
  f:write(text)
  f:close()
end

function M.onUpdate()
  -- Real time, so neither pause nor slow motion changes the interval
  local now = os.time()
  if now == checked then return end
  checked = now
  -- (now < logged: the clock was set back)
  if logged and now >= logged and now - logged < INTERVAL_S then return end
  local lat, lon = position()
  if not lat then return end
  logged = now
  append(now, lat, lon)
end

-- Keep the interval over a Lua reload (Ctrl+L)
function M.onSerialize() return { logged = logged } end
function M.onDeserialize(data) logged = data and data.logged end

return M
