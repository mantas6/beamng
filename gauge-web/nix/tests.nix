# The test suite (node --test), for `nix flake check`
{
  lib,
  runCommand,
  nodejs,
  luajit,
}:
runCommand "gauge-web-tests" {
  nativeBuildInputs = [nodejs luajit];
  src = lib.fileset.toSource {
    root = ../..;
    fileset = lib.fileset.unions [../package.json ../server ../public ../scripts ../test ../../mods/gaugeweb];
  };
} ''
  cp -r $src src
  chmod -R u+w src
  cd src/gauge-web
  patchShebangs scripts
  node --test
  touch $out
''
