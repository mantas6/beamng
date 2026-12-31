# Runs mods/clean_hud against a mock of the page, for `nix flake check`
{
  lib,
  runCommand,
  nodejs,
}:
runCommand "clean-hud-tests" {
  nativeBuildInputs = [nodejs];
  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [../mods/clean_hud ../tests/clean_hud];
  };
} ''
  node --test $src/tests/clean_hud/test.mjs
  touch $out
''
