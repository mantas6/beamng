{
  description = "Web instrument cluster for BeamNG.drive";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = {nixpkgs, ...}: let
    systems = ["x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin"];
    forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
  in {
    packages = forAllSystems (pkgs: {
      default = pkgs.callPackage ./nix/package.nix {};
      mod = pkgs.callPackage ./nix/mod.nix {};
    });

    checks = forAllSystems (pkgs: {
      tests = pkgs.callPackage ./nix/tests.nix {};
    });

    nixosModules.default = ./nix/module.nix;

    formatter = forAllSystems (pkgs: pkgs.alejandra);
  };
}
