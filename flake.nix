{
  description = "Mods for BeamNG.drive, and the gauge-web instrument cluster";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = {nixpkgs, ...}: let
    inherit (nixpkgs) lib;
    systems = ["x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin"];
    forAllSystems = f: lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});

    # Every folder in mods/ as a zip, packages.mod-<folder>
    modNames = lib.attrNames (lib.filterAttrs (_: type: type == "directory") (builtins.readDir ./mods));
    modPackages = pkgs:
      lib.listToAttrs (map (name:
        lib.nameValuePair "mod-${name}" (pkgs.callPackage ./nix/mod.nix {inherit name;}))
      modNames);
  in {
    packages = forAllSystems (pkgs:
      modPackages pkgs
      // {
        gauge-web = pkgs.callPackage ./gauge-web/nix/package.nix {};
        # Takes the address it sends to
        mod-gaugeweb = pkgs.callPackage ./gauge-web/nix/mod.nix {};
      });

    checks = forAllSystems (pkgs:
      modPackages pkgs
      // {
        gauge-web = pkgs.callPackage ./gauge-web/nix/tests.nix {};
        clean_hud = pkgs.callPackage ./nix/clean-hud-tests.nix {};
        describe = pkgs.callPackage ./nix/describe-tests.nix {};
        gpslog = pkgs.callPackage ./nix/gpslog-tests.nix {};
      });

    nixosModules.gauge-web = ./gauge-web/nix/module.nix;

    formatter = forAllSystems (pkgs: pkgs.alejandra);
  };
}
