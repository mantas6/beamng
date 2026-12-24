# One of mods/ as a zip for the game's mods folder. `prepare` runs in a
# writable copy of the mod before it is packed.
{
  lib,
  runCommand,
  zip,
  name,
  prepare ? "",
}:
runCommand "${name}.zip" {nativeBuildInputs = [zip];} ''
  cp -r ${lib.fileset.toSource {
    root = ../mods + "/${name}";
    fileset = ../mods + "/${name}";
  }} mod
  chmod -R u+w mod
  cd mod
  ${prepare}
  # Fixed times and order keep the zip reproducible
  find . -exec touch -t 198001010000 {} +
  find . -type f | sort | zip -qX $out -@
''
