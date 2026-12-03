-- gauge-web: the vehicle protocol in lua/vehicle/protocols/gaugeweb.lua is
-- only loaded when third-party UDP protocols are enabled in the game options.
-- Turn that option on when the mod is activated (if it is off).
local key = "protocols_others_enabled"
if settings.getValue(key) ~= true then
  settings.setValue(key, true)
  log("I", "gaugeweb", "Enabled the game option for third-party UDP protocols (" .. key .. ") so the gauge-web protocol can send data. To stop sending, deactivate the gaugeweb mod.")
end
