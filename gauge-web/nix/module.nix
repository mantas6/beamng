# NixOS module: services.gauge-web
{
  config,
  lib,
  pkgs,
  utils,
  ...
}: let
  cfg = config.services.gauge-web;
  inherit (lib) literalExpression mkEnableOption mkIf mkOption types;
in {
  options.services.gauge-web = {
    enable = mkEnableOption "gauge-web, a web instrument cluster for BeamNG.drive";

    package = mkOption {
      type = types.package;
      default = pkgs.callPackage ./package.nix {};
      defaultText = literalExpression "gauge-web built from its flake";
      description = "The gauge-web package to run.";
    };

    host = mkOption {
      type = types.str;
      default = "0.0.0.0";
      description = "Address the dashboard listens on.";
    };

    port = mkOption {
      type = types.port;
      default = 8500;
      description = "Web port of the dashboard.";
    };

    modPort = mkOption {
      type = types.port;
      default = 4445;
      description = "UDP port for packets from the gauge-web mod. `modPackage` sends to it.";
    };

    outgaugePort = mkOption {
      type = types.port;
      default = 4444;
      description = "UDP port for BeamNG's OutGauge packets.";
    };

    openFirewall = mkOption {
      type = types.bool;
      default = false;
      description = ''
        Open the web port in the firewall. The UDP ports need opening only
        when the game runs on another machine.
      '';
    };

    modPackage = mkOption {
      type = types.package;
      readOnly = true;
      default = pkgs.callPackage ./mod.nix {targetPort = cfg.modPort;};
      defaultText = literalExpression "the mod zip, sending to 127.0.0.1:\${modPort}";
      description = ''
        The BeamNG mod as a zip, sending to `modPort` on 127.0.0.1, for a game
        on this machine. Place it in the `mods` folder of the game's user
        folder.
      '';
    };
  };

  config = mkIf cfg.enable {
    assertions = [
      {
        assertion = cfg.modPort != cfg.outgaugePort;
        message = "services.gauge-web: modPort and outgaugePort must be different";
      }
    ];

    systemd.services.gauge-web = {
      description = "gauge-web instrument cluster for BeamNG.drive";
      wantedBy = ["multi-user.target"];
      after = ["network.target"];
      environment.GAUGE_WEB_DATA_DIR = "/var/lib/gauge-web";
      serviceConfig = {
        ExecStart = utils.escapeSystemdExecArgs [
          (lib.getExe cfg.package)
          "--host"
          cfg.host
          "--port"
          cfg.port
          "--mod-port"
          cfg.modPort
          "--outgauge-port"
          cfg.outgaugePort
        ];
        DynamicUser = true;
        StateDirectory = "gauge-web";
        Restart = "on-failure";
        CapabilityBoundingSet = "";
        # AF_NETLINK: listing the network interfaces for the dashboard URLs
        RestrictAddressFamilies = ["AF_INET" "AF_INET6" "AF_NETLINK"];
        ProtectKernelTunables = true;
        ProtectKernelModules = true;
        ProtectControlGroups = true;
        SystemCallFilter = ["@system-service"];
      };
    };

    networking.firewall.allowedTCPPorts = mkIf cfg.openFirewall [cfg.port];
  };
}
