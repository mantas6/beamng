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
    root = ../.;
    fileset = lib.fileset.unions [../package.json ../server ../public ../mod ../scripts ../test];
  };
} ''
  cp -r $src src
  chmod -R u+w src
  cd src
  patchShebangs scripts
  node --test
  touch $out
''
