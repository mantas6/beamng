-- Mocks the game and beamngEarth_api, writes to real files in an empty folder and checks what is logged:
--   luajit tests/gpslog/test.lua mods/gpslog/lua/ge/extensions/gpsLog.lua "$(mktemp -d)"
local modPath, root = arg[1], arg[2]

-- The user folder, as the game's io and FS see it
local open, opened = io.open, {}
io.open = function(path, mode)
  opened[#opened + 1] = mode
  return open(root .. '/' .. path, mode)
end
local dirs = {}
_G.FS = {
  directoryExists = function(_, path) return dirs[path] == true end,
  directoryCreate = function(_, path) dirs[path] = os.execute('mkdir -p "' .. root .. '/' .. path .. '"') ~= nil end,
}
local errors = {}
_G.log = function(level, _, msg) errors[#errors + 1] = level .. ' ' .. msg end

local now
os.time = function() return now end

local inWorld, pose = true, nil
local api = { version = function() return 1 end, inWorld = function() return inWorld end,
  pose = function() return pose end }
_G.beamngEarth_api = api

local M = dofile(modPath)

local function run(seconds)
  for _ = 1, seconds do
    now = now + 1
    M.onUpdate(0.5, 0.5, 0.5)
    M.onUpdate(0.5, 0.5, 0.5)
  end
end
local function read(path)
  local f = open(root .. '/' .. path, 'rb')
  if not f then return nil end
  local text = f:read('*a')
  f:close()
  return text
end
local function write(path, text)
  local f = assert(open(root .. '/' .. path, 'wb'))
  f:write(text)
  f:close()
end
local function check(what, got, want)
  if got ~= want then
    error(what .. ':\nexpected ' .. tostring(want) .. '\ngot      ' .. tostring(got), 2)
  end
  print('ok  ' .. what)
end

local JAN, FEB = 'gpslog/2026-01.csv', 'gpslog/2026-02.csv'
now = 1769903699 -- 2026-01-31T23:54:59Z

-- Nothing to log
_G.beamngEarth_api = nil
run(120)
_G.beamngEarth_api = api
inWorld, pose = false, { lat = 1, lon = 1 }
run(1)
inWorld, pose = true, nil
run(1)
pose = { lat = 1, lon = 1, camera = true }
run(1)
pose = { lat = 0 / 0, lon = 1 }
run(1)
check('no BeamNG.Earth, another level, world loading, no car, no number: no file', read(JAN), nil)

-- Once a minute
now = 1769903699
pose = { lat = 12.345678, lon = -1.234567 }
run(1)
local want = 'time,lat,lon\n2026-01-31T23:55:00Z,12.34568,-1.23457\n'
check('the first entry at once, with the header', read(JAN), want)
run(59)
check('nothing within the minute', read(JAN), want)
pose = { lat = -90, lon = -180 }
run(1)
want = want .. '2026-01-31T23:56:00Z,-90.00000,-180.00000\n'
check('the next after 60 s', read(JAN), want)

-- Gaps
pose = nil
run(90)
check('no entry without a position', read(JAN), want)
pose = { lat = 0, lon = 0 }
run(1)
want = want .. '2026-01-31T23:57:31Z,0.00000,0.00000\n'
check('the overdue entry as soon as there is one', read(JAN), want)

-- A Lua reload
local state = M.onSerialize()
M = dofile(modPath)
M.onDeserialize(state)
run(59)
check('a Lua reload keeps the interval', read(JAN), want)

-- The game closed in the middle of a write
write(JAN, want .. '2026-01-31T23:5')
run(1)
want = want .. '2026-01-31T23:5\n2026-01-31T23:58:31Z,0.00000,0.00000\n'
check('a cut-off line does not swallow the next', read(JAN), want)

-- The clock set back
now = now - 3600
run(1)
want = want .. '2026-01-31T22:58:32Z,0.00000,0.00000\n'
check('a clock set back does not stop the log', read(JAN), want)

-- A new month
now = 1769904000 - 1 + 300 -- 2026-02-01T00:04:59Z
run(1)
check('a new file each month', read(FEB), 'time,lat,lon\n2026-02-01T00:05:00Z,0.00000,0.00000\n')
check('the old one is left alone', read(JAN), want)
write(FEB, '')
run(60)
check('an empty file gets the header', read(FEB), 'time,lat,lon\n2026-02-01T00:06:00Z,0.00000,0.00000\n')

for _, mode in ipairs(opened) do assert(mode == 'r' or mode == 'a', 'opened a log file with mode ' .. mode) end
check('files are only read and appended to, without errors', #errors, 0)

-- The folder cannot be written
io.open = function() return nil, 'denied' end
run(120)
check('a failed write is reported once a minute', table.concat(errors, '\n'),
  'E cannot write gpslog/2026-02.csv: denied\nE cannot write gpslog/2026-02.csv: denied')
