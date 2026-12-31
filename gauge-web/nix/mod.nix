# mods/gaugeweb as a zip for the game's mods folder: what
# scripts/install-mod.sh installs, sending to targetHost:targetPort. Change
# them with `.override { targetHost = "..."; targetPort = ...; }`.
{
  lib,
  callPackage,
  targetHost ? "127.0.0.1",
  targetPort ? 4445,
}:
assert lib.assertMsg (builtins.match "[A-Za-z0-9.:-]+" targetHost != null) "gauge-web mod: invalid host \"${targetHost}\"";
assert lib.assertMsg (builtins.isInt targetPort && targetPort >= 1 && targetPort <= 65535) "gauge-web mod: invalid port ${toString targetPort}";
  callPackage ../../nix/mod.nix {
    name = "gaugeweb";
    prepare = ''
      for sender in lua/vehicle/protocols/gaugeweb.lua lua/ge/extensions/gaugewebNav.lua; do
        sed -i \
          -e 's/^local TARGET_HOST = .*/local TARGET_HOST = "${targetHost}"/' \
          -e 's/^local TARGET_PORT = .*/local TARGET_PORT = ${toString targetPort}/' \
          $sender
        grep -qx 'local TARGET_HOST = "${targetHost}"' $sender
        grep -qx 'local TARGET_PORT = ${toString targetPort}' $sender
      done
    '';
  }
