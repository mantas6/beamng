# The gauge-web server with its dashboard, run as `gauge-web [options]`
{
  lib,
  stdenvNoCC,
  makeWrapper,
  nodejs,
}: let
  pkg = lib.importJSON ../package.json;
in
  stdenvNoCC.mkDerivation {
    pname = pkg.name;
    inherit (pkg) version;

    src = lib.fileset.toSource {
      root = ../.;
      fileset = lib.fileset.unions [../package.json ../server ../public];
    };

    nativeBuildInputs = [makeWrapper];

    installPhase = ''
      runHook preInstall
      mkdir -p $out/share/gauge-web
      cp -r package.json server public $out/share/gauge-web/
      makeWrapper ${lib.getExe nodejs} $out/bin/gauge-web \
        --add-flags $out/share/gauge-web/server/index.js
      runHook postInstall
    '';

    meta = {
      inherit (pkg) description;
      license = lib.licenses.mit;
      mainProgram = "gauge-web";
      inherit (nodejs.meta) platforms;
    };
  }
