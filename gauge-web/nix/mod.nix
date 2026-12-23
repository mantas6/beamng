# The BeamNG mod as a zip for the game's mods folder: what
# scripts/install-mod.sh installs, sending to targetHost:targetPort. Change
# them with `.override { targetHost = "..."; targetPort = ...; }`.
{
  lib,
  runCommand,
  zip,
  targetHost ? "127.0.0.1",
  targetPort ? 4445,
}:
assert lib.assertMsg (builtins.match "[A-Za-z0-9.:-]+" targetHost != null) "gauge-web mod: invalid host \"${targetHost}\"";
assert lib.assertMsg (builtins.isInt targetPort && targetPort >= 1 && targetPort <= 65535) "gauge-web mod: invalid port ${toString targetPort}";
  runCommand "gaugeweb.zip" {nativeBuildInputs = [zip];} ''
    cp -r ${../mod} mod
    chmod -R u+w mod
    cd mod
    protocol=lua/vehicle/protocols/gaugeweb.lua
    sed -i \
      -e 's/^local TARGET_HOST = .*/local TARGET_HOST = "${targetHost}"/' \
      -e 's/^local TARGET_PORT = .*/local TARGET_PORT = ${toString targetPort}/' \
      $protocol
    grep -qx 'local TARGET_HOST = "${targetHost}"' $protocol
    grep -qx 'local TARGET_PORT = ${toString targetPort}' $protocol
    # Fixed times and order keep the zip reproducible
    find . -exec touch -t 198001010000 {} +
    find . -type f | sort | zip -qX $out -@
  ''
